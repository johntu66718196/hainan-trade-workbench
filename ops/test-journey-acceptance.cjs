'use strict';
const assert = require('node:assert/strict');
const cases = require('./fixtures/journey-acceptance.json');
const money = require('../document-quote.js');
const {evaluateQuote} = require('../opportunity.js');
const {inspect} = require('../story-intake.js');
const opportunities = require('../opportunity-water.json');

for (const sample of cases.money) {
  const calculate = () => money.calculate(sample.kind, {...money.empty(), ...sample.row});
  if (sample.throws) {
    assert.throws(calculate, Error, sample.id);
  } else {
    assert.equal(calculate(), BigInt(sample.expectedCents), sample.id);
  }
}

for (const sample of cases.quotes) {
  assert.deepEqual(evaluateQuote(sample.input), sample.expected, sample.id);
}

for (const notice of opportunities) {
  assert.equal(inspect(notice.scenario).kind, 'ready', notice.id);
}
assert.equal(opportunities.find(o => o.id === 'gx-xj202612020018').budget, null);

console.log('12 个金额样本、14 个报价样本、2 条商机进入测算通过。对话样本另行调用助手验证。');
