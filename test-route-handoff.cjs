'use strict';
const assert=require('node:assert/strict');
const handoff=require('./route-handoff.js');

function memory(){
  const data=new Map();
  return {getItem:k=>data.has(k)?data.get(k):null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k),size:()=>data.size};
}

// 路线页的条件直接读关税测算 6 道题的答案。
const blank=handoff.conditions({});
assert.equal(blank.verdict,'open');
assert.equal(blank.open,6);
assert.equal(blank.eligible,true,'还没核对时按条件都满足试算');
assert.deepEqual(blank.items.map(i=>i.key),['legal','industry','filing','process','exceptions','regime']);

const ok=handoff.conditions({legal:'yes',industry:'yes',filingStatus:'yes',process:'make',exceptions:'clear',regime:'bonded'});
assert.equal(ok.verdict,'ok');
assert.equal(ok.open,0);
assert.equal(ok.eligible,true);

const partial=handoff.conditions({legal:'yes',industry:'yes',filingStatus:'unknown',process:'make',exceptions:'clear',regime:''});
assert.equal(partial.verdict,'open');
assert.equal(partial.open,2);

const blocked=handoff.conditions({legal:'yes',industry:'yes',filingStatus:'yes',process:'pack',exceptions:'hit',regime:'bonded'});
assert.equal(blocked.verdict,'blocked');
assert.equal(blocked.eligible,false);
assert.deepEqual(blocked.blocked,['超出微小加工','四类贸易措施']);
assert.equal(handoff.conditions({regime:'paid'}).verdict,'blocked');
// 本单是否记录了排除凭证，决定“已全部获排除”能否作为本次估算的已答条件。
const stated={legal:'yes',industry:'yes',filingStatus:'yes',process:'make',regime:'bonded',exceptions:'waived'};
for(const [measures,expected] of [
  [undefined,'open'],[{},'open'],[{additional:'excluded',additionalProof:''},'open'],
  [{additional:'excluded',additionalProof:' 待补充 '},'open'],[{additional:'excluded',additionalProof:'N/A'},'open'],
  [{additional:'unknown',additionalProof:'虚构排除凭证-09'},'open'],
  [{additional:'excluded',additionalProof:'虚构排除凭证-09'},'open']
]){
  const summary=handoff.conditions(stated,{measures});
  assert.equal(summary.items.find(i=>i.key==='exceptions').state,expected,'排除条件按本单记录展示 '+JSON.stringify(measures));
  assert.equal(summary.verdict,expected);
  assert.equal(summary.eligible,expected==='ok','缺少排除凭证时不能把优惠收益视为本单已可得');
  assert.equal(summary.open,expected==='open'?1:0);
}
// 已主张排除与问卷的“不涉及”不一致时仍待核，其他独立阻断保留。
for(const [answer,expected] of [['clear','open'],['hit','blocked'],['unknown','open']]){
  assert.equal(handoff.conditions({...stated,exceptions:answer},{measures:{additional:'excluded',additionalProof:'虚构-09'}}).verdict,expected);
}
const blockedWithOpenProof=handoff.conditions({...stated,process:'pack'},{});
assert.equal(blockedWithOpenProof.verdict,'blocked','已知不符的加工条件仍然优先');
assert.equal(blockedWithOpenProof.eligible,false,'已知条件不符且凭证未补，辅助试算也不可计入优惠');
assert.equal(handoff.conditions({...stated,regime:'zero'},{}).verdict,'open','零关税进口也不能替代排除凭证');

// 排除凭证只说明加征一项。本单若另有明确适用记录，主报告与路线须选择相同分支。
{
  const engine=require('./engine.js'),route=require('./route-calc.js');
  const base={checks:{enterprise:'yes',filing:'yes',process:'yes',exclusions:'unknown',salesFlow:'mainland',importRegime:'bonded'},
    materials:[{kind:'import',amount:'300000'}],sale:'500000',measures:{additional:'excluded',additionalProof:'虚构本批排除-11',quota:'applies'}};
  const summary=handoff.conditions(stated,base);
  assert.equal(engine.calculate(base).tax.review,'存在不符条件');
  assert.equal(summary.verdict,'blocked','已有加征凭证不能覆盖本单关税配额适用');
  assert.equal(summary.items.find(i=>i.key==='exceptions').state,'no');
  assert.equal(summary.exclusionPending,true);
  assert.deepEqual(summary.measureReview,{labels:['关税配额管理'],conflict:false});
  const scenario={imported:'300000',domestic:'0',sale:'500000',tariffRate:'12',extraPerBatch:'1000',oneOff:'0',batches:'24',days:'45',fundRate:'0',vatRate:'13',regime:'bonded'};
  const pricing=route.compare({...scenario,eligible:summary.eligible});
  assert.deepEqual([pricing.qualified.available,pricing.hainanNet,pricing.hainanYearly],[false,-1000,-24000]);
  const incomplete={...base,measures:{...base.measures,additionalProof:''}};
  assert.equal(handoff.conditions(stated,incomplete).exclusionPending,true);
  assert.equal(handoff.conditions(stated,incomplete).verdict,'blocked','另有明确不符时，缺凭证不改变不享惠比较');
  const conflict={...base,checks:{...base.checks,exclusions:'yes'}};
  assert.equal(engine.calculate(conflict).tax.review,'条件待核实');
  const dispute=handoff.conditions({...stated,exceptions:'clear'},conflict);
  assert.deepEqual([dispute.verdict,dispute.eligible,dispute.allClear,dispute.measureReview.conflict],['open',false,false,true]);
  assert.equal(handoff.conditions({...stated,process:'pack'},conflict).verdict,'blocked');
  // 只读结构化的适用记录，不把未知、措施名称或凭证原文当成已判定适用。
  for(const [key,label] of [['quota','关税配额管理'],['remedy','贸易救济措施'],['suspension','中止关税减让义务'],['additional','加征关税措施']]){
    for(const value of ['applies','yes','hit']){
      const row={...base,measures:{[key]:value}};
      assert.deepEqual(handoff.conditions(stated,row).measureReview.labels,[label]);
      assert.equal(engine.calculate(row).tax.risks.some(r=>r.code===key&&r.state==='stated'&&!r.contradiction),true);
    }
  }
  const restored={...base,measures:{quota:'unknown',note:'关税配额适用',additional:'excluded',additionalProof:'虚构本批-11'}};
  assert.equal(handoff.conditions(stated,restored).verdict,'open');
  assert.deepEqual(handoff.conditions(stated,restored).measureReview.labels,[]);
}

// 交回路线试算的费用不能把另一订单的凭证带进本单，也不能改写自述答案。
{
  const pendingStore=memory(),origin={...stated,extra:'1000'};
  const measures={additional:'excluded',additionalProof:'虚构排除凭证-09'};
  assert.equal(handoff.savePending(pendingStore,'proof-a',{extraPerBatch:'1200'},origin),true);
  assert.equal(handoff.takePending(pendingStore,'proof-b'),null);
  const edited=handoff.applyPending(origin,handoff.takePending(pendingStore,'proof-a'));
  assert.equal(edited.extra,'1200');
  assert.equal(edited.exceptions,'waived');
  assert.equal(handoff.conditions(edited,{}).verdict,'open');
  assert.equal(handoff.conditions(edited,{measures}).verdict,'open');
}

// 结论的“两道门槛都过”用严格口径：零关税进口、缺少排除凭证时，不算双符合。
assert.equal(ok.allClear,true);
assert.equal(handoff.conditions({legal:'yes',industry:'yes',filingStatus:'yes',process:'make',exceptions:'waived',regime:'bonded'}).allClear,false);
assert.equal(handoff.conditions({legal:'yes',industry:'yes',filingStatus:'yes',process:'make',exceptions:'clear',regime:'zero'}).allClear,false);
assert.deepEqual(partial.items.filter(i=>!i.strict).map(i=>i.label),['企业、产品与料件备案','料件保税或零关税进口']);

// 只交回路线页上改过的金额，同时记下改之前主线里的值，回主线时用来判断有没有过期。
const journey={imported:'100000',domestic:'0',sale:'200000',rate:'10'};
assert.deepEqual(handoff.changed({imported:'356000',domestic:'0',sale:'200000',tariffRate:'12',extraPerBatch:'8000',oneOff:'300000',batches:'24'},journey),
  {imported:'356000',tariffRate:'12',extraPerBatch:'8000'},'和主线一样的不交回；成本假设里只有每批多花的钱交给报价页');
assert.deepEqual(handoff.changed({imported:'',sale:'200000'},journey),{imported:''},'清空也算改过');

const store=memory();
handoff.savePending(store,'o1',{imported:'356000',tariffRate:'12'},journey,Date.parse('2026-12-05T20:00:00Z'));
assert.deepEqual(handoff.readPending(store,'o1'),{imported:'356000',rate:'12'},'税率在主线里叫 rate');
assert.equal(handoff.readPending(store,'o2'),null,'别的业务拿不到');
handoff.savePending(store,'o1',{},journey);
assert.equal(handoff.readPending(store,'o1'),null,'都改回去了就清掉');
handoff.savePending(store,'',{imported:'1'},journey);
assert.equal(store.size(),0,'没有业务编号时不存');
store.setItem('hainan-route-pending-v1.o3','{坏的');
assert.equal(handoff.takePending(store,'o3'),null,'存坏的数据当作没有');

// 路线可以试算 12 位的金额，主线只收 10 位。不能把有效改价与超限金额一起存成一份主线不会采用的交接。
for(const tooLarge of ['10000000000','999999999999.99']){
  const isolated=memory();
  const saved=handoff.savePending(isolated,'A',{sale:'500001',imported:tooLarge},journey);
  assert.equal(handoff.readPending(isolated,'A'),null,'整组含超限金额，不能暂存：'+tooLarge);
  assert.equal(saved,false);
  assert.equal(handoff.acceptsAmount('imported',tooLarge),false);
}
for(const k of ['imported','domestic','sale','extraPerBatch']){
  assert.equal(handoff.acceptsAmount(k,'9999999999.99'),true,k+' 接受主线最大金额');
  assert.equal(handoff.acceptsAmount(k,''),true,k+' 可留空');
  assert.equal(handoff.acceptsAmount(k,'35,6万'),false,k+' 不接受含混的原始金额');
}
assert.equal(handoff.acceptsAmount('tariffRate','12.345678'),true);
assert.equal(handoff.acceptsAmount('tariffRate','1000.000001'),false);
const originalRate={rate:'600',dutyMode:'single'};
assert.deepEqual(handoff.changed({tariffRate:'600'},originalRate),{},'没有编辑的高税率不交回');
for(const tariffRate of ['0','0.000001','500','600.123456','999.999999','1000.000000','']){
  const isolated=memory();
  const edits=handoff.changed({tariffRate},originalRate);
  assert.equal(handoff.savePending(isolated,'rate',edits,originalRate),true);
  assert.equal(handoff.readPendingBase(isolated,'rate').rate,'600','重新打开路线可读回人工试算前的税率');
  assert.equal(handoff.readPendingBase(isolated,'different'),null,'其他编号没有这次试算的原值');
  const pending=handoff.takePending(isolated,'rate');
  assert.equal(handoff.applyPending(originalRate,pending).rate,tariffRate,'显式交回保留原精度或清空：'+tariffRate);
  const revised={rate:'650',dutyMode:'single'};
  assert.equal(handoff.applyPending(revised,pending),revised,'过期交接不覆盖主单新税率');
}
for(const bad of ['-0.000001','1000.000001','1001','600.1234567','6e2','+600','600%']){
  const isolated=memory();
  assert.equal(handoff.savePending(isolated,'rate',{tariffRate:bad,sale:'500000'},originalRate),false);
  assert.equal(handoff.readPending(isolated,'rate'),null,'含无效税率不能交回部分修改：'+bad);
}
assert.equal(handoff.acceptsAmount('oneOff','1'),false,'路线独用字段不交接');
assert.equal(handoff.savePending(store,'limit',{imported:'9999999999.99',domestic:''},journey),true);
assert.equal(handoff.readPending(store,'teaching-example'),null);
assert.deepEqual(handoff.takePending(store,'limit').values,{imported:'9999999999.99',domestic:''});
assert.equal(handoff.savePending({setItem(){throw new Error('storage unavailable');}},'limit',{sale:'1'},journey),false);

handoff.savePending(store,'o1',{imported:'356000',sale:'500000'},journey);
const record=handoff.takePending(store,'o1');
assert.deepEqual(record.values,{imported:'356000',sale:'500000'});
assert.deepEqual(record.base,{imported:'100000',sale:'200000'});
assert.equal(handoff.readPending(store,'o1'),null,'取走以后不再重复套用');

// 同一编号在另一标签改为分项，旧整批交接不能改掉进口计税金额、税率或分项方式。
{
  const s=memory(),id='line-demo',single={imported:'300000',rate:'12',extra:'1000',dutyMode:'single'};
  const rows=JSON.stringify([{name:'甲',amount:'100000',rate:'5'},{name:'乙',amount:'200000',rate:'10'}]);
  const lineState={...single,dutyMode:'lines',dutyRows:rows};
  const create=()=>handoff.savePending(s,id,{imported:'310000',tariffRate:'15',extraPerBatch:'800'},single,123,['extraPerBatch']);
  create();
  const result=handoff.applyPending(lineState,handoff.takePending(s,id));
  assert.deepEqual([result.dutyMode,result.imported,result.rate,result.dutyRows,result.extra],['lines','300000','12',rows,'800'],'分项优先，只接收不冲突的费用');
  for(const protectedEdits of [{imported:'310000'},{tariffRate:'15'}]){
    assert.equal(handoff.savePending(s,id,protectedEdits,lineState),true);
    assert.equal(handoff.readPending(s,id),null,'分项的来源金额与税率不暂存');
  }
  create();
  handoff.savePending(s,'other',{tariffRate:'9'},single);
  assert.equal(handoff.discardLinePending(s,id),true);
  assert.deepEqual(handoff.takePending(s,id),{values:{extra:'800'},base:{extra:'1000'},assumed:['extra'],at:123});
  assert.deepEqual(handoff.readPending(s,'other'),{rate:'9'},'保留其他编号的路线试算');
  handoff.savePending(s,id,{tariffRate:'9'},single);
  assert.equal(handoff.discardLinePending(s,id),true);
  assert.equal(handoff.readPending(s,id),null);
}

// 套用到测算主线：返回新对象；主线里这一栏没被别处改过才套用。
{
  const sample={sale:'1564168',saleBasis:'agreed',exampleKeys:'sale,extra',extra:'8000'};
  assert.match(handoff.locked(sample,{materials:[],sale:'1600000'}).sale,/模拟售价/);
  const result=handoff.applyPending(sample,{values:{sale:'1410000',extra:'9000'},base:{sale:'1564168',extra:'8000'}});
  assert.deepEqual([result.sale,result.exampleKeys,result.extra],['1564168','sale','9000'],'旧路线草稿不可将模拟售价写成实单，其他有效费用照常带回');
}
const before=Object.freeze({imported:'100000',domestic:'0',sale:'200000',rate:'10',saleBasis:'target',dutyMode:'single',exampleKeys:'imported,extra,rate',other:'x'});
const applied=handoff.applyPending(before,{values:{imported:'356000',rate:'12'},base:{imported:'100000',rate:'10'}});
assert.notEqual(applied,before);
assert.equal(applied.imported,'356000');
assert.equal(applied.rate,'12');
assert.equal(applied.dutyMode,'single');
assert.equal(applied.saleBasis,'target','只改了进口料件，内销价口径不动');
assert.equal(applied.exampleKeys,'extra');
assert.equal(applied.other,'x');
assert.equal(handoff.applyPending(before,{values:{sale:'500000'},base:{sale:'200000'}}).saleBasis,'agreed','改了内销价才按实际成交价');
const stale=handoff.applyPending({...before,imported:'120000'},{values:{imported:'356000',domestic:'5000'},base:{imported:'100000',domestic:'0'}});
assert.equal(stale.imported,'120000','主线里已经改成别的数，路线页的旧数不覆盖');
assert.equal(stale.domestic,'5000','没冲突的那栏照常套用');
const odd=handoff.applyPending(before,{values:{imported:'-5',sale:'1.234',rate:'1200',domestic:'12345678901'},base:{imported:'100000',sale:'200000',rate:'10',domestic:'0'}});
assert.equal(odd,before,'主线不接受的金额一个都不套用');
assert.equal(handoff.applyPending(before,{values:{imported:''},base:{imported:'100000'}}).imported,'','路线页清空的，主线也清空');
assert.equal(handoff.applyPending(before,null),before);

// 主线里这一栏不是一个简单数字时（按明细合计、按工作台料件行、价格未定、按客户目标价、分料件计税），
// 路线页改的只用于试算，不交回主线，免得冲掉主线里的明细或口径。
assert.deepEqual(handoff.locked({},{}),{});
{
  const route=require('./route-calc.js');
  const ref={kind:'import',voyageAggregate:'import',amount:'1000000',rate:'10'};
  const home={kind:'domestic',voyageAggregate:'domestic',amount:'500000',taxBasis:'net'};
  const declared={...home,localAmount:'200000',batch:'QA-1',proof:'认定码 QA-2',recognized:true};
  const o={sale:'1800000',materials:[ref,declared]};
  const input={imported:'1000000',domestic:'500000',sale:o.sale,tariffRate:'10',vatRate:'13',fundRate:'0',
    batches:'24',oneOff:'0',extraPerBatch:'0',days:'0',eligible:true};
  const run=(order,changes={})=>route.compare({...input,...changes,materials:handoff.materialBasis(order)});
  assert.equal(handoff.materialBasis({materials:[ref,home]}),null);
  const self=run(o);
  assert.equal(self.ratio.text,'38.46%');
  assert.equal(self.ratio.minSale,1690000);
  assert.equal(self.mainland.tariff,100000);
  assert.equal(self.materials.purchased,500000);
  assert.equal(self.materials.deducted,200000);
  assert.equal(run(o,{sale:'1950000'}).ratio.text,'50%');
  assert.equal(run(o,{sale:'1689999.99'}).ratio.pass,false);
  assert.equal(run(o,{sale:'1690000.00'}).ratio.pass,true);
  assert.equal(run(o,{sale:'1690000.01'}).ratio.pass,true);
  assert.ok(handoff.locked({},o).domestic);
  const edited=run(o,{sale:'1950000',domestic:'550000'});
  assert.equal(edited.ratio.text,'25.81%');
  assert.equal(edited.detached,true);
  assert.equal(declared.amount,'500000');
  assert.equal(declared.recognized,true);
  assert.equal(run(o,{tariffRate:''}).ratio.text,'38.46%');
  for(const proof of ['无认定码','认定码撤回','仅占位',''])assert.equal(run({...o,materials:[ref,{...declared,proof}]}).ratio.text,'20%');
  for(const change of [{taxBasis:'unknown'},{localAmount:'500000.01'}]){
    const invalid=run({...o,materials:[ref,{...declared,...change}]});
    assert.ok(invalid.materialIssue);
    assert.equal(invalid.ratio,null);
    assert.equal(invalid.ready,false);
  }
  const gross={kind:'domestic',amount:'565000',taxBasis:'gross',vatRate:'13'};
  const mixed={materials:[ref,{...home,amount:'0'},gross]};
  assert.equal(handoff.materialBasis(mixed).purchased,500000);
  assert.ok(handoff.locked({},mixed).domestic);
  const group={sale:'2000000',materials:[{...ref,amount:'0'},{...home,amount:'300000'},{...gross,taxBasis:'net',amount:'1600000',transfer:true}],
    cumulative:{enabled:true,eligible:true,materials:[{kind:'import',amount:'1000000'},{kind:'domestic',amount:'200000'}]}};
  for(const transfer of ['1600000','1800000']){
    group.materials[2].amount=transfer;
    const test=run(group,{sale:group.sale});
    assert.equal(test.ratio.text,'33.33%');
    assert.equal(test.ready,false);
    assert.match(test.materialIssue,/联合备案/);
    assert.equal(test.yearly,undefined);
  }
  Object.assign(group.cumulative,{jointFiling:'虚构联合备案 J-1',carryCode:'虚构累计码 C-2'});
  assert.match(run(group,{sale:group.sale}).materialIssue,/累计/);
  group.cumulative.materials[0].amount='1300000';
  assert.equal(run(group,{sale:group.sale,imported:'1300000'}).ratio.text,'11.11%');
  group.cumulative.materials=[];
  assert.equal(run(group).ratio,null);
}
const lines=JSON.stringify({imported:[{price:'1',qty:'1',fx:'7',fee:'0'}],domestic:[{price:'1'}]});
assert.deepEqual(Object.keys(handoff.locked({lineDrafts:lines},{})),['imported','domestic']);
assert.deepEqual(handoff.locked({lineDrafts:lines,quoteModes:JSON.stringify({imported:'total',domestic:'draft-total'})},{}),{},'确认用整批总额的不算明细');
assert.deepEqual(Object.keys(handoff.locked({quoteModes:JSON.stringify({sale:'unknown'})},{})),['sale']);
assert.deepEqual(handoff.locked({saleBasis:'target',sale:''},{}),{},'主线里还没有内销价（新业务默认按目标价），照常交回');
assert.deepEqual(Object.keys(handoff.locked({saleBasis:'target',sale:'480000'},{})),['sale'],'主线里已有客户目标价，不冲掉');
assert.deepEqual(Object.keys(handoff.locked({dutyMode:'lines'},{})),['imported','tariffRate']);
assert.deepEqual(Object.keys(handoff.locked({},{materials:[{kind:'import',amount:'1'},{kind:'domestic',amount:'2',voyageAggregate:'domestic'}]})),['imported'],'工作台里逐行录的料件');
assert.ok(Object.values(handoff.locked({saleBasis:'target',sale:'1',dutyMode:'lines'},{})).every(reason=>typeof reason==='string'&&reason.length>2),'每一栏都说明原因');

// 路线页的“走海南每批多花的钱”交给报价页的“海南比内地多花的费用”，并把比较对象定为“拟在海南设厂，与内地生产比较”。
assert.deepEqual(handoff.changed({extraPerBatch:'8000'},{extra:''}),{extraPerBatch:'8000'});
handoff.savePending(store,'o5',{extraPerBatch:'8000',tariffRate:'12'},{extra:'',rate:''});
assert.deepEqual(handoff.readPending(store,'o5'),{extra:'8000',rate:'12'});
const withExtra=handoff.applyPending({extra:'',compareMode:'',rate:''},handoff.takePending(store,'o5'));
assert.deepEqual([withExtra.extra,withExtra.compareMode,withExtra.rate],['8000','mainland','12']);
assert.equal(handoff.applyPending({extra:'',compareMode:'island'},{values:{extra:'5000'},base:{extra:''}}).compareMode,'island','用户选过的比较对象不改');
assert.equal(handoff.applyPending({extra:''},{values:{extra:'-2000'},base:{extra:''}}).extra,'-2000','费用降低可以是负数');
const confirmedFee={extra:'-2000',compareMode:'mainland'};
assert.deepEqual(handoff.changed({extraPerBatch:'-2000'},confirmedFee),{},'原单费用不动时没有交接');
for(const next of ['-2500.50','3500','0','']){
  const edited=handoff.changed({extraPerBatch:next},confirmedFee);
  assert.equal(handoff.savePending(store,'fee',edited,confirmedFee),true);
  const pending=handoff.takePending(store,'fee');
  assert.deepEqual(pending.base,{extra:'-2000'});
  assert.deepEqual(pending.assumed,[],'主动编辑的金额不标为假设');
  assert.equal(handoff.applyPending(confirmedFee,pending).extra,next,'负、正、零及清空按原意交回');
  const changedElsewhere={...confirmedFee,extra:'-2100'};
  assert.equal(handoff.applyPending(changedElsewhere,pending),changedElsewhere,'保护已在主线变更的费用');
}
assert.equal(handoff.acceptsAmount('extraPerBatch','-9999999999.99'),true);
assert.equal(handoff.acceptsAmount('extraPerBatch','-10000000000'),false);
for(const key of ['imported','domestic','sale','tariffRate']) assert.equal(handoff.acceptsAmount(key,'-1'),false);
assert.deepEqual(Object.keys(handoff.locked({compareMode:'island'},{})),['extraPerBatch'],'已在海南生产时，多花的费用口径不同，不交回');

// 用户没动过的常用假设也交过去（两边的钱才对得上），但标明是假设；
// 比较对象已选或按描述推断是“已在海南生产”、或者出口时，不改比较对象，也不带每批多花的钱。
handoff.savePending(store,'o6',{extraPerBatch:'8000'},{extra:''},Date.now(),['extraPerBatch']);
const assumedRecord=handoff.takePending(store,'o6');
assert.deepEqual(assumedRecord.assumed,['extra']);
assert.deepEqual(handoff.applyPending({extra:'',compareMode:''},assumedRecord,{mode:'island'}),{extra:'',compareMode:''});
assert.equal(handoff.applyPending({extra:'',compareMode:'',flow:'export'},assumedRecord).compareMode,'');
// 旧路线页可能在去向变更前暂存过整组金额。即使金额仍匹配原值，非内销单也不收。
const mainlandEdits={values:{imported:'123',sale:'222',rate:'14',extra:'8000'},
  base:{imported:'100000',sale:'200000',rate:'10',extra:''},assumed:['extra']};
for(const flow of ['export','island','transit']){
  const original=Object.freeze({...before,flow,extra:'',quotePrefilled:''});
  assert.equal(handoff.applyPending(original,mainlandEdits),original,flow+' 返回时保留金额、计价依据和示例标记');
  const staleChoice={...original,flow:'mainland'};
  assert.equal(handoff.applyPending(staleChoice,mainlandEdits,{flow}),staleChoice,'受保护的已保存去向优先');
}
for(const flow of ['mainland','unknown','']){
  const original={...before,flow,extra:''};
  assert.equal(handoff.applyPending(original,mainlandEdits).rate,'14','可用的路线交接仍被接收');
}
assert.equal(handoff.applyPending({...before,flow:'export'},mainlandEdits,{flow:'mainland'}).sale,'222','同单已经改回内销，按当前有效去向交接');
assert.equal(handoff.applyPending({extra:'',compareMode:''},assumedRecord,{mode:''}).compareMode,'mainland');
assert.equal(handoff.applyPending({imported:'1'},{values:{imported:'99999999999'},base:{imported:'1'}}).imported,'1','超过上限不套用');

// 从路线页去核对条件：只对同一笔业务、只在半小时内、只用一次。
const t0=Date.parse('2026-12-05T20:00:00Z');
assert.equal(handoff.requestConditions(store,'o1',t0),true);
assert.equal(handoff.requestConditions(store,'',t0),false,'没有订单时不能记录去向');
assert.equal(handoff.requestConditions({setItem(){throw new Error('storage unavailable');}},'o2',t0),false,'写入失败时通知按钮');
assert.equal(handoff.takeConditions(store,'o2',t0),false);
assert.equal(handoff.takeConditions(store,'o1',t0+60000),true);
assert.equal(handoff.takeConditions(store,'o1',t0+60000),false);
handoff.requestConditions(store,'o1',t0);
assert.equal(handoff.takeConditions(store,'o1',t0+31*60000),false,'过了半小时就不再跳');
// 回到关税测算时停在哪一页：条件没核完去条件页，都符合了去参考结论。
handoff.requestConditions(store,'o1',t0,'report');
assert.equal(handoff.takeGoto(store,'o1',t0+1000),'report');
assert.equal(handoff.takeGoto(store,'o1',t0+1000),'');
handoff.requestConditions(store,'o1',t0);
assert.equal(handoff.takeGoto(store,'o1',t0+1000),'conditions');
handoff.requestConditions(store,'o1',t0,'elsewhere');
assert.equal(handoff.takeGoto(store,'o1',t0+1000),'conditions','不认识的去向按条件页处理');
console.log('route handoff ok');
