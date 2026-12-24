const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {test} = require('node:test');
const {runInNewContext} = require('node:vm');

// Exercise the worker's real plan/answer formatters without loading the DSH runtime.
const worker = readFileSync(__dirname + '/harness/turn.mjs', 'utf8').replace(/^import .*$/gm, '');

async function simulate(stage, input, output) {
  let result;
  await runInNewContext('(async () => {\n' + worker + '\n})()', {
    process:{argv:['node','turn.mjs',stage]},
    main:async handler => { result = await handler(input); },
    readWithAgent:async options => {
      assert.equal(options.bindEvidence, true);
      assert.equal(options.toolName, stage === 'plan' ? 'resolve_tariff_subject' : 'read_consult_evidence');
      assert.deepEqual(JSON.parse(options.evidence()), input);
      return JSON.parse(options.finish(JSON.stringify(output)));
    }
  });
  return result;
}

test('keep explicit choices for continuation and processing evidence, reject non-booleans', async () => {
  const topic = '海南椰壳炭加工后销往广州';
  const follow = await simulate('plan', {question:'那门槛是什么？', topic, repair:true},
    {action:'public', continuation:true, processingRule:true});
  assert.equal(follow.continuation, true);
  assert.equal(follow.processingRule, true);
  const change = await simulate('plan', {question:'那椰壳炭改在新加坡交货呢？', topic},
    {action:'public', continuation:false, processingRule:false});
  assert.equal(change.continuation, false);
  assert.equal(change.processingRule, false);
  const invalid = await simulate('plan', {question:'换个话题', topic},
    {action:'public', continuation:'false', processingRule:'true'});
  assert.equal(invalid.continuation, false);
  assert.equal('processingRule' in invalid, false);
});

test('P158 is citable only if actually bound to this answer', async () => {
  const reply = {answer:'加工增值达到30%后仍要核对相关条件。', cites:['P158']};
  const input = {question:'那门槛是什么？', sources:[{id:'P158', detail:'模拟门槛'}]};
  assert.deepEqual(await simulate('answer', input, reply), reply);
  await assert.rejects(simulate('answer', {...input, sources:[]}, reply), /answer/);
});
