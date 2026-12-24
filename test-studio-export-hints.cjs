// Exercise the real planner callbacks with an in-memory agent, never import the model runtime.
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');

const source=readFileSync(__dirname+'/harness/improve.mjs','utf8').replace(/^import .*$/gm,'');
const scope={id:'export_scope',title:'报价只到港，怎么选范围？',fields:['scopeA','scopeB'],
  content:'只报到港就选“只到港或中转点”。补齐到约定交货点的费用和天数后，再按全程比较。',
  version:1,evidenceId:'EXP-SCOPE-01',evidenceReason:'到港价和到港天数都缺少末段，直接按送仓全程比较会低估费用和时间。'};
const received={id:'export_received',title:'预付比例能当作已收款吗？',fields:['advance','later'],
  content:'预付比例只用于试算，实收按到账记录填。确认没收到填 0，尚未核实先留空。其余实收不含预付。',
  version:1,evidenceId:'EXP-RECEIVED-01',evidenceReason:'约定预付比例不能证明已到账，后续实收再加上已填预付会重复计入。'};
const packet={catalog:'export',candidates:[scope,received]};
const pick={targets:[received.id,scope.id],reason:'先核对实收，再解释交货范围。'};

async function simulate(input,plan=pick,expectCall=true) {
  let result;
  await runInNewContext('(async()=>{'+source+'})()',{
    main:async (run,limit)=>{
      assert.equal(limit,28000);
      result=await run(input);
    },
    readWithAgent:async options=>{
      assert.ok(expectCall,'malformed evidence must stop before agent execution');
      assert.equal(options.toolName,'read_site_coverage');
      assert.equal(options.bindEvidence,true);
      assert.deepEqual(JSON.parse(options.evidence()),input.candidates);
      assert.match(options.message,/出口/);
      return JSON.parse(options.finish(JSON.stringify(plan)));
    }
  });
  return result;
}

test('select one, rank two or hold, using only the approved evidence',async()=>{
  for(const plan of [pick,{targets:[],reason:'先不补说明。'},{targets:[scope.id],reason:'优先确认报价范围。'}]){
    assert.deepEqual(await simulate(packet,plan),plan);
  }
  const partial={targets:[received.id],reason:'先核对到账。'};
  assert.deepEqual(await simulate({...packet,candidates:[received]},partial),partial);
});

test('reject mismatched fields, unknown catalogues and attached private data before planning',async()=>{
  const invalid=[{...packet,order:'private'},{catalog:'other',candidates:[scope]},
    {candidates:[scope]},{catalog:null,candidates:[scope]}, {...packet,candidates:[scope,scope]},
    {...packet,candidates:[]},{...packet,candidates:Array(25).fill(scope)}];
  for(const changes of [{id:'sale'},{id:'toString'},{evidenceId:received.evidenceId},{version:true},
      {fields:['scopeA']},{fields:received.fields},{fields:['scopeA','scopeB','orderId']},
      {order:'private'},{content:null},{evidenceReason:''},{title:'<b>'}]){
    invalid.push({...packet,candidates:[{...scope,...changes}]});
  }
  for(const input of invalid)await assert.rejects(simulate(input,pick,false),{message:'input'});
});

test('planner cannot publish, supply text, cross catalogues or repeat a target',async()=>{
  const one={...packet,candidates:[scope]};
  for(const change of [{publish:true},{content:'写入'}, {targets:['sale']},{targets:[received.id]},
      {targets:[scope.id,scope.id]},{targets:['publish']},{targets:[scope.id,scope.id,scope.id,scope.id]},
      {reason:'长'.repeat(97)},{reason:''}]){
    await assert.rejects(simulate(one,{...pick,targets:[scope.id],...change}),{message:'answer'});
  }
});
