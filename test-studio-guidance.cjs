// Run the real read-only tool boundary with a model double. No SDK, credentials or network.
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const source=readFileSync(__dirname+'/harness/improve.mjs','utf8').replace(/^import .*$/gm,'');

const cash={id:'funding_cash',title:'手头的钱已经含首款，怎么填？',fields:['funds'],version:1,
  content:'手头资金填现在能用的合计。若其中已含首款，看‘不另加首款’这一行，避免算两次。',
  evidenceId:'CASH-01',evidenceReason:'虚构双屏核对中，首款是否另计会让周转结论从有余转为不足。不能据此推断真实用户频次。'};
const fx={id:'exchange_fixed',title:'这笔已到账的外币算确定了吗？',fields:['fixed'],version:1,
  content:'只有已换汇或已确定折算额的部分才填在这里。只是到账，汇率还没确定，就留在未定部分。',
  evidenceId:'FX-01',evidenceReason:'虚构分批折算复核中，已收未换与已换会得到不同的目标毛利结论。不能当作实际收款记录。'};
const packet={catalog:'guidance',candidates:[cash,fx]};
const choice={targets:[fx.id],reason:'先分清已到账与已确定折算额。'};

async function simulate(input,plan=choice,allowed=true){
  let result;
  await runInNewContext('(async()=>{'+source+'})()',{
    main:async (run,limit)=>{
      assert.equal(limit,28000);
      result=await run(input);
    },
    readWithAgent:async options=>{
      assert.ok(allowed,'invalid packet reached the planner');
      assert.equal(options.toolName,'read_site_coverage');
      assert.equal(options.bindEvidence,true);
      assert.deepEqual(JSON.parse(options.evidence()),input.candidates);
      assert.match(options.instructions,/零或一项/);
      assert.doesNotMatch(options.instructions,/三项/);
      assert.match(options.message,/定位/);
      assert.doesNotMatch(options.instructions+options.message,/#eq-|https?:\/\//);
      return JSON.parse(options.finish(typeof plan==='string'?plan:JSON.stringify(plan)));
    }
  });
  return result;
}

test('one approved target or a reason to hold, independent of candidate order',async()=>{
  assert.deepEqual(await simulate(packet),choice);
  assert.deepEqual(await simulate({...packet,candidates:[fx,cash]}),choice);
  assert.deepEqual(await simulate({...packet,candidates:[fx]}),choice);
  for(const plan of [{targets:[],reason:'暂缓。'},{targets:[cash.id],reason:'避免重复计算首款。'}]){
    assert.deepEqual(await simulate(packet,plan),plan);
  }
});

test('only the frozen version, seven fields and two approved evidence records reach the model',async()=>{
  const invalid=[{...packet,candidates:[]},{...packet,candidates:[cash,cash]},
    {...packet,candidates:Array(25).fill(cash)},{...packet,order:'private'},{candidates:[fx]},
    {...packet,catalog:'export'},{...packet,catalog:'other'},{...packet,candidates:[null]}];
  for(const change of [{id:'export_scope'},{id:'sale'},{version:2},{version:true},{fields:['fixed']},
    {fields:['funds','fixed']},{evidenceId:'FX-01'},{evidenceReason:''},{evidenceReason:'改写'},
    {title:'客户输入'},{content:'无关文字'},{selector:'#eq-funds'},{action:'focus'},{url:'https://example.invalid'}]){
    invalid.push({...packet,candidates:[{...cash,...change}]});
  }
  for(const input of invalid)await assert.rejects(simulate(input,choice,false),{message:'input'});
});

test('no two picks, replay of missing targets, publication, alternate text or navigation',async()=>{
  const invalid=['broken','null',{...choice,targets:[cash.id,fx.id]},{...choice,targets:[fx.id,fx.id]},
    {...choice,targets:['export_scope']},{...choice,targets:['publish']},{...choice,action:'focus'},
    {...choice,publish:true},{...choice,content:'代写'},{...choice,reason:' '},{...choice,reason:'长'.repeat(97)},
    {...choice,reason:'<img>'},{...choice,reason:'https://example.invalid'}];
  for(const plan of invalid)await assert.rejects(simulate(packet,plan),{message:'answer'});
  await assert.rejects(simulate({...packet,candidates:[cash]},choice),{message:'answer'});
});
