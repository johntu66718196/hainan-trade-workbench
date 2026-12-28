'use strict';

const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {compileFunction} = require('node:vm');

const code = readFileSync(join(__dirname, 'shipping-practice-data.js'), 'utf8');
assert.doesNotMatch(code, /https?:|fetch\s*\(|WebSocket|XMLHttpRequest|localStorage|document\.|Date\s*[.(]|\d{4}[-年/]\d/);
const window = {};
compileFunction(code, ['window'])(window);
assert.deepEqual(Object.keys(window), ['YangpuPracticeData']);
const {cases} = window.YangpuPracticeData;
assert.ok(Object.isFrozen(cases));
assert.deepEqual(cases.map(item => item.id), [
  'ready', 'unknown', 'zero', 'expired', 'closed', 'empty', 'error',
  'missDeadline', 'missClosing', 'onlyCapacity', 'zeroNoPrice', 'mixed', 'differ', 'renewed'
]);

const byId = Object.fromEntries(cases.map(item => [item.id, item]));
const first = id => byId[id].offers[0];
const fare = '两柜基础海运费 1,360 美元';
for (const item of cases) {
  assert.ok(item.label && item.lesson && Object.isFrozen(item));
  assert.match(item.scenario, /^虚构练习 · 洋浦 → 海防 · 2 个 40 尺高柜。.+？$/);
  const count = ['empty', 'error'].includes(item.id) ? 0 :
    ['mixed', 'differ', 'renewed'].includes(item.id) ? 2 : 1;
  assert.equal(item.offers.length, count, item.id);
  assert.ok(Object.isFrozen(item.offers));
  assert.equal(new Set(item.offers.map(row => row.name)).size, count);
  for (const row of item.offers) {
    assert.ok(Object.isFrozen(row));
    for (const field of ['name', 'stock', 'rate', 'validity', 'cutoff', 'detail']) {
      assert.ok(typeof row[field] === 'string' && row[field].trim(), item.id + '.' + field);
    }
    if (/\d/.test(row.rate)) assert.equal(row.rate, fare);
  }
}
assert.equal(first('ready').rate, fare);
assert.match(first('ready').detail, /680 美元.*附加费.*目的港费用/);
assert.match(first('ready').stock, /3 个柜.*未锁舱/);
assert.match(first('unknown').stock, /没说/);
assert.equal(first('unknown').rate, fare);
assert.match(first('zero').stock, /0 个柜/);
assert.equal(first('zero').rate, fare);
assert.match(first('expired').validity, /已经到期/);
assert.match(first('expired').cutoff, /未截止/);
assert.match(first('closed').cutoff, /已经截止/);
assert.match(first('closed').validity, /未到期/);
for (const id of ['expired', 'closed']) {
  assert.doesNotMatch(JSON.stringify(first(id)), /\d+|美元/);
}
assert.match(byId.empty.lesson, /没有匹配记录/);
assert.match(byId.error.lesson, /没收到答复/);
assert.match(first('missDeadline').validity, /没写/);
assert.match(first('missDeadline').stock, /3 个柜/);
assert.doesNotMatch(first('missDeadline').rate, /美元|过期/);
assert.match(first('missClosing').cutoff, /没写/);
assert.match(first('missClosing').stock, /3 个柜/);
assert.equal(first('missClosing').rate, fare);
assert.match(first('onlyCapacity').stock, /3 个柜/);
assert.match(first('zeroNoPrice').stock, /0 个柜/);
for (const id of ['onlyCapacity', 'zeroNoPrice']) {
  assert.equal(first(id).rate, '未提供运费');
}
for (const [id, sources] of Object.entries({
  mixed: ['onlyCapacity', 'unknown'], differ: ['zero', 'ready'], renewed: ['expired', 'ready']
})) {
  byId[id].offers.forEach((offer, i) => {
    const {name, ...actual} = offer;
    const {name: ignored, ...expected} = first(sources[i]);
    assert.deepEqual(actual, expected, id+' reply '+i);
  });
}
assert.match(byId.mixed.lesson, /不能拿甲的舱位配乙的价格/);
assert.match(byId.differ.lesson, /不要把箱数相加/);
assert.match(byId.renewed.lesson, /只有乙的价格可供估算/);
console.log('14 cases verified, including 3 independent reply pairs and 2 empty states.');
