'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {readFileSync}=require('node:fs');
const {createHash}=require('node:crypto');
const path=require('node:path');
const {runInNewContext}=require('node:vm');

const script=path.join(__dirname,'harness','turn.mjs');
const worker=readFileSync(script,'utf8').replace(/^import .*$/gm,'');
const file=path.join(__dirname,'assistant-site-index.json');
const rows=JSON.parse(readFileSync(file,'utf8')).filter(r=>r.capability);
const input={scene:'journey',kind:'resolve',question:'现在除了进口货物在海南加工再到内地以外，还有其他的功能么？'};
const pick={action:'site',features:['purchase','sale']};

// Real planning callbacks, in-memory directory and model. The old projection must stay intact.
async function simulate(request,output,contents=JSON.stringify(rows)){
  let value,packet,calls=0;
  await runInNewContext('(async()=>{'+worker+'\n})()',{
    process:{argv:['node',script,'plan']},createHash,dirname:path.dirname,resolve:path.resolve,
    readFileSync(filename){
      assert.equal(filename,file);
      if(contents===null)throw Object.assign(new Error('missing'),{code:'ENOENT'});
      return contents;
    },
    main:async run=>{value=await run(request);},
    readWithAgent:async options=>{
      calls++;
      assert.equal(options.toolName,'resolve_tariff_subject');
      assert.equal(options.bindEvidence,true);
      assert.ok(!options.web);
      packet=JSON.parse(options.evidence());
      if (packet.siteFeatures) assert.match(options.instructions,/siteFeatures/);
      return JSON.parse(options.finish(JSON.stringify(output)));
    }
  });
  assert.equal(calls,1);
  return {value,packet};
}

test('原问和八条核过的短说明同轮可见，顺序由模型选择',async()=>{
  const list=[{title:'其他条目',tip:'不交给规划器'},...rows.map(r=>({...r,keys:'不是模型证据'}))];
  const {value,packet}=await simulate(input,pick,JSON.stringify(list));
  assert.equal(rows.length,8);
  assert.deepEqual(value,pick);
  const siteFeatures=rows.map(({capability,title,path,tip})=>({capability,title,path,tip}));
  assert.deepEqual(packet,{...input,siteFeatures});
  for(const {capability} of rows){
    const single={action:'site',features:[capability]};
    const turn=await simulate({question:'说说怎么用',topic:'本站使用说明'},single,JSON.stringify([...rows].reverse()));
    assert.deepEqual(turn.value,single);
  }
});
test('只选一至两项，不允许模型添加文案、链接或操作',async()=>{
  for(const features of [[],null,'sale',['不在目录'],['sale','sale'],['sale','funds','timing'],[{}],['sale ']]){
    await assert.rejects(simulate(input,{action:'site',features}),/answer/);
  }
  for(const extra of [{answer:'代发'},{links:[]},{operation:'fill'},{topic:'客户业务'},{policyTools:['policy_watch']}]){
    await assert.rejects(simulate(input,{...pick,...extra}),/answer/);
  }
  for(const extra of [{siteFeatures:rows},{features:['sale']},{capability:'sale'}]){
    await assert.rejects(simulate({...input,...extra},pick),/input/);
  }
});
test('有完整说明时，公开咨询、比较、本单和澄清仍按原规则处理',async()=>{
  const prior={question:'我问的是进口许可，不是入口',previousQuestion:input.question,topic:'本站使用说明',repair:true};
  const policy={action:'public',direction:'import',policyTools:['licence_scope','invalid'],processingRule:false};
  const {packet,value}=await simulate(prior,policy);
  assert.deepEqual(packet.previousQuestion,input.question);
  assert.equal(packet.question,prior.question);
  assert.equal(packet.repair,true);
  assert.equal(value.processingRule,false);
  assert.deepEqual(value.policyTools,['licence_scope']);
  for(const [question,choice] of [
    ['这两种政策有什么区别？',{action:'compare',subjects:['加工增值','零关税']}],
    ['这单尾款到账前还差多少？',{action:'order'}],
    ['那这个呢？',{action:'clarify',clarification:'你想查看哪一步？'}]
  ]){
    const selected=await simulate({...input,question},choice);
    assert.equal(selected.value.action,choice.action);
    assert.ok(!('features' in selected.value || 'siteFeatures' in selected.value));
  }
  await assert.rejects(simulate(prior,{action:'clarify'}),/answer/);
});
test('缺失、重复或改写说明时关停本站选择，正常路由和纠错保留',async()=>{
  const bad=[null,'{','{}',JSON.stringify(rows.slice(1)),JSON.stringify([...rows,rows[0]]),
    JSON.stringify(rows.map((r,i)=>i?r:{...r,tip:'换成外部链接'}))];
  for(const contents of bad){
    await assert.rejects(simulate(input,pick,contents),/answer/);
    const prior={question:'我说的是原单',topic:'交货地点',repair:true,previousQuestion:'交货时要核对什么？'};
    const {value,packet}=await simulate(prior,{action:'order'},contents);
    assert.deepEqual(packet,prior);
    assert.equal(value.action,'order');
  }
});
