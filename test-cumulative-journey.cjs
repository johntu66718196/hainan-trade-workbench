'use strict';
const assert=require('node:assert/strict');
globalThis.window=globalThis;
globalThis.document={addEventListener(){}};
const calc=require('./engine.js');
require('./batch-money.js');
const chain=require('./cumulative-journey.js');
require('./voyage-report.js');
let tests=0;
function check(label,test){
  try{test();tests++;}
  catch(error){throw Error(label,{cause:error});}
}
const example=()=>({...chain.initial(),rows:[
  {imported:'100万',domestic:'20万',transfer:''},
  {imported:'0',domestic:'30万',transfer:'160万'}
],sale:'200万'});
const confirmed=()=>({...example(),bonded:'从事加工贸易的企业',linked:'是，已核对上下游工序',
  filing:'是，已核对备案资料',proof:'是，已核对凭证'});
const pct=r=>calc.formatValueAddedRate(r.rate,r.pass);
check('同批原始投入与误计转移价',()=>{
  const d=example(), before=JSON.stringify(d);
  const r=chain.assess(d);
  assert.equal(r.imported,1000000);
  assert.equal(r.domestic,500000);
  assert.equal(r.total,1500000);
  assert.equal(pct(r),'33.33%');
  assert.equal(r.pass,true);
  assert.equal(r.duplicate.materialTotal,2900000);
  assert.equal(pct(r.duplicate),'-31.03%');
  assert.equal(r.gaps.length,4);
  assert.equal(JSON.stringify(d),before);
});
check('转移价不干预原始投入',()=>{
  for(const transfer of ['0','0.01','1700000','300万','99.01万','', 'bad']){
    const d=confirmed();
    d.rows[1].transfer=transfer;
    const r=chain.assess(d);
    assert.equal(pct(r),'33.33%');
    assert.equal(r.gaps.length,['','bad'].includes(transfer)?1:0);
  }
});
check('按分判定而非按显示值判定',()=>{
  for(const [sale,pass,text] of [['1949999.99',false,'略低于 30%'],['195万',true,'30.00%'],['1950000.01',true,'略高于 30%']]){
    const r=chain.assess({...confirmed(),sale});
    assert.equal(r.pass,pass);assert.equal(pct(r),text);
  }
});
check('缺失、负数和格式不明都不充作零',()=>{
  for(const raw of ['',null,undefined,'—','-30000','1.001','1e7','12,34','1美元']){
    const d=confirmed();
    d.rows[1].imported=raw;
    const r=chain.assess(d);
    assert.equal(r.rate,null);
    assert.ok(r.gaps.some(x=>x.step===2));
  }
  for(const sale of ['','0','-2'])assert.equal(chain.assess({...example(),sale}).pass,null);
});
check('未办完进口纳税手续的保税进口必须单独核实',()=>{
  for(const key of ['bonded','linked','filing']){
    const d=confirmed();
    d[key]='no';assert.ok(chain.assess(d).blocks.length);
    d[key]='';assert.ok(chain.assess(d).gaps.length);
  }
  assert.equal(chain.assess({...confirmed(),proof:'no'}).gaps.length,1);
  assert.ok(chain.assess({...confirmed(),bonded:'随意捏造的认定'}).gaps.length);
  const d=confirmed();
  d.rows[0].imported='0';
  assert.ok(chain.assess(d).blocks.length);
  d.rows[0].domestic=d.rows[1].domestic='0';
  assert.equal(chain.assess(d).rate,null);
});
function deskTrial(patch={}){
  return calc.calculate({sale:'2000000',
    materials:[{kind:'import',amount:'0'},{kind:'domestic',amount:'300000'},{kind:'domestic',amount:'1600000',transfer:true}],
    cumulative:{enabled:true,eligible:true,jointFiling:'模拟联合001',carryCode:'模拟累计002',
      materials:[{kind:'import',amount:'1000000'},{kind:'domestic',amount:'200000'}],...patch}}).tax;
}
check('专业台累计凭证缺失、标注未取得或仅占位，保留缺证情景',()=>{
  const missing=['','无','未取得','备案待核','未提供','未知','TEST','ＴＥＳＴ','测试','—','n/a','请稍后补充',
    '待补充资料','未备案','没有取得上游累计码','假设','未发放','null','尚未取得',null,undefined,false,true,0,123,{},[]];
  for(const key of ['jointFiling','carryCode']){
    for(const value of missing){
      const t=deskTrial({[key]:value});
      assert.deepEqual([t.rate,t.pass,t.conditionalPass,t.conditionalRate?.toFixed(2)],
        [null,null,true,'33.33'],key+' '+JSON.stringify(value));
      assert.equal(t.minSale,null);
      assert.ok(t.issues.some(s=>s.includes('联合备案')&&s.includes('累计码')));
    }
  }
  assert.equal(deskTrial({eligible:false}).pass,null);
});
check('累计证明只能自述，切回单企业不校验累计凭证',()=>{
  const t=deskTrial();
  assert.equal(t.rate.toFixed(2),'33.33');
  assert.ok(t.issues.some(s=>s.includes('自述')&&s.includes('未')&&s.includes('核验')));
  const single=deskTrial({enabled:false,jointFiling:'待核',carryCode:'未取得'});
  assert.equal(single.rate.toFixed(2),'5.26');
  assert.ok(!single.issues.some(s=>s.includes('累计码')));
});
check('第三家与凭证自核失效',()=>{
  const d=confirmed();
  chain.edit(d,2,'domestic','30万');assert.ok(d.proof);
  chain.edit(d,2,'domestic','300000');assert.equal(d.proof,'');
  chain.resize(d,true);
  assert.equal(d.linked,'');assert.equal(d.filing,'');
  Object.assign(d.rows[2],{imported:'10000',domestic:'0',transfer:'1800000'});
  assert.equal(d.sale,'');assert.equal(chain.assess(d).rate,null);
  chain.edit(d,4,'sale','200万');
  assert.equal(pct(chain.assess(d)),'32.45%');
  chain.resize(d,false);
  assert.equal(pct(chain.assess(d)),'33.33%');
  chain.resize(d,true);
  assert.equal(d.rows[2].transfer,'1800000');
});
check('末家内销与交接价分开，恢复每家的原价或留空',()=>{
  const d=confirmed();
  chain.resize(d,true);
  Object.assign(d.rows[2],{imported:'0',domestic:'50万',transfer:'200万'});
  assert.equal(chain.assess(d).pass,null);
  chain.edit(d,4,'sale','300万');
  assert.equal(pct(chain.assess(d)),'50.00%');
  chain.resize(d,false);
  assert.equal(d.sale,'200万');assert.equal(pct(chain.assess(d)),'33.33%');
  chain.edit(d,3,'sale','');
  chain.resize(d,true);assert.equal(d.sale,'300万');
  chain.resize(d,false);assert.equal(d.sale,'');assert.equal(chain.assess(d).pass,null);
  assert.equal(d.proof,'');
});
check('旧草稿只沿用归属明确的售价，不能据旧凭证套到另一家',()=>{
  const d=confirmed();
  let raw=JSON.stringify(d);
  const storage={getItem:()=>raw,setItem:(key,value)=>{raw=value;}};
  assert.equal(chain.draftFor('A',storage).draft.sale,'200万');
  const third={imported:'0',domestic:'50万',transfer:'200万'};
  for(const legacy of [{...d,unused:[third]},{...d,rows:[...d.rows,third]}]){
    raw=JSON.stringify(legacy);
    const s=chain.draftFor('A',storage);
    assert.equal(s.draft.sale,'');assert.equal(s.draft.legacySale,'200万');
    assert.equal(s.draft.proof,'');assert.equal(chain.assess(s.draft).rate,null);
    assert.equal(raw,JSON.stringify(legacy));
    chain.edit(s.draft,s.draft.rows.length+1,'sale','255万');
    assert.equal(s.save(),'');
    const reloaded=chain.draftFor('A',storage).draft;
    assert.equal(reloaded.sale,'255万');assert.equal(reloaded.legacySale,'200万');
    chain.resize(reloaded,reloaded.rows.length===2);
    assert.equal(reloaded.sale,'');
  }
});
check('入口对两种比例与未核资格开放，境外与岛内不混入',()=>{
  for(const pass of [true,false,null]){
    const state={orderId:'synthetic',flow:'mainland'};
    assert.match(HainanVoyageReport.cumulativePath(state,{scope:'mainland',pass}),/data-chain-open="synthetic"/);
    for(const scope of ['island','export'])assert.equal(HainanVoyageReport.cumulativePath(state,{scope,pass}),'');
  }
  assert.doesNotMatch(chain.entry({orderId:'"><svg/onload=alert()>'},{scope:'mainland'}),/<svg/);
});
check('编号隔离、冲突与旧草稿保护',()=>{
  const book='hainan_trade_desk_v16';
  const original=JSON.stringify({orders:[{id:'A',cumulative:{enabled:true,materials:[{kind:'import',amount:'321'}]}}]});
  const rows=new Map([[book,original]]);
  const storage={getItem:k=>rows.get(k)??null,setItem:(k,v)=>rows.set(k,v)};
  const first=chain.draftFor('A',storage),other=chain.draftFor('A',storage);
  assert.equal(rows.size,1);
  Object.assign(first.draft,example());assert.equal(first.save(),'');
  other.draft.sale='3000';assert.match(other.save(),/另一标签/);
  assert.equal(chain.draftFor('A',storage).draft.sale,'200万');
  assert.equal(chain.draftFor('B',storage).draft.sale,'');
  assert.equal(rows.get(book),original);
  assert.equal(rows.size,2);
  assert.ok(chain.draftFor('',storage).save());
  assert.equal(rows.size,2);
});
check('存储拒绝与坏草稿仍可临时试算',()=>{
  for(const getItem of [()=>'{',()=>{throw Error('disabled');}]){
    const d=chain.draftFor('A',{getItem,setItem(){throw Error('unexpected write');}});
    assert.ok(d.warning);
    Object.assign(d.draft,example());
    assert.ok(d.save());assert.equal(pct(chain.assess(d.draft)),'33.33%');
  }
  const quota=chain.draftFor('B',{getItem:()=>null,setItem(){throw Error('full');}});
  assert.match(quota.save(),/未能保存/);
});
console.log('累计试算通过 '+tests+' 组，含转移价、临界分、3 家接续、草稿保护与原单隔离。');
