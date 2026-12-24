const assert=require('node:assert/strict');
const {test}=require('node:test');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');

const source=readFileSync(__dirname+'/harness/improve.mjs','utf8').replace(/^import .*$/gm,'');
const candidates=['domestic','含税采购','sale','filing'].map(id=>({id,title:id}));
async function simulate(text) {
  let output;
  await runInNewContext('(async()=>{'+source+'})()',{
    main:async run=>{output=await run({candidates});},
    readWithAgent:async options=>{
      assert.equal(options.toolName,'read_site_coverage');
      assert.equal(options.bindEvidence,true);
      assert.deepEqual(JSON.parse(options.evidence()),candidates);
      return JSON.parse(options.finish(text));
    }
  });
  return output;
}
test('planner can rank reviewed content or stop',async()=>{
  for(const targets of [['含税采购','sale'],[]]){
    const plan={targets,reason:'先核对价格口径。'};
    assert.deepEqual(await simulate(JSON.stringify(plan)),plan);
  }
});
test('untrusted or oversize plans produce an explicit format error',async()=>{
  for(const raw of ['bad json','null',...[['publish'],['sale','sale'],candidates.map(c=>c.id)].map(targets=>
    JSON.stringify({targets,reason:'test'})),JSON.stringify({targets:[],reason:'test',publish:true})]){
    await assert.rejects(simulate(raw),{message:'answer'});
  }
});
