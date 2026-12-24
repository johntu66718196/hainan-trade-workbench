// 两个标签按不同次序交回同源存储，测算页随后按订单逐个领取。
'use strict';
const assert = require('node:assert/strict');
const handoff = require('../route-handoff.js');
const oldKey = 'hainan-route-goto-v1';
const t0 = Date.parse('2026-12-05T20:00:00Z');
const ttl = 30 * 60000;

function memory() {
  const data = new Map();
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key)
  };
}

const orders = {
  A: { target: 'report', sale: '510000' },
  B: { target: 'conditions', sale: '520000' }
};
for (const write of ['AB', 'BA']) {
  for (const read of ['AB', 'BA']) {
    const store = memory();
    for (const id of write) {
      const { sale, target } = orders[id];
      assert.equal(handoff.savePending(store, id, { sale }, { sale: '500000' }, t0), true);
      assert.equal(handoff.requestConditions(store, id, t0, target), true);
    }
    assert.equal(handoff.takeGoto(store, 'C', t0), '');
    for (const id of read) {
      assert.equal(handoff.takeGoto(store, id, t0), orders[id].target, '写 ' + write + '，读 ' + read + '，订单 ' + id);
      assert.equal(handoff.takeGoto(store, id, t0), '');
      assert.equal(handoff.takePending(store, id).values.sale, orders[id].sale);
    }
    assert.equal(store.getItem(oldKey), null);
  }
}

const store = memory();
handoff.requestConditions(store, 'A', t0);
handoff.requestConditions(store, 'A', t0 + 1, 'report');
handoff.requestConditions(store, 'B', t0);
assert.equal(handoff.takeGoto(store, 'B', t0 + ttl + 1), '');
assert.equal(handoff.takeGoto(store, 'B', t0), '', '过期时已消费');
assert.equal(handoff.takeGoto(store, 'A', t0 + ttl + 1), 'report', '取最后一次，正好半小时仍有效');
assert.equal(handoff.takeConditions(store, 'A', t0 + ttl + 1), false);

const old = JSON.stringify({ id: 'A', at: t0, target: 'report' });
store.setItem(oldKey, old);
handoff.requestConditions(store, 'B', t0);
assert.equal(handoff.takeGoto(store, 'B', t0), 'conditions');
assert.equal(store.getItem(oldKey), old, '不同编号不能消费原单的旧键');
assert.equal(handoff.takeGoto(store, 'A', t0), 'report');
assert.equal(handoff.takeGoto(store, 'A', t0), '');
store.setItem(oldKey, old);
assert.equal(handoff.takeGoto(store, 'A', t0 + ttl + 1), '');
assert.equal(store.getItem(oldKey), null);

for (const delay of [0, ttl + 1]) {
  store.setItem(oldKey, old);
  handoff.requestConditions(store, 'A', t0 + 1);
  assert.equal(handoff.takeGoto(store, 'A', t0 + 1 + delay), delay ? '' : 'conditions');
  assert.equal(handoff.takeGoto(store, 'A', t0 + 2), '', '同单已有新去向，不能回放原记录');
  assert.equal(store.getItem(oldKey), null);
}

store.setItem(oldKey, '{');
handoff.requestConditions(store, 'B', t0, 'report');
assert.equal(handoff.takeGoto(store, 'B', t0), 'report');
assert.equal(handoff.takeGoto(store, 'A', t0), '');
assert.equal(store.getItem(oldKey), '{', '无法确认归属的记录保持原样');
const fail = () => { throw new Error('storage unavailable'); };
assert.equal(handoff.requestConditions({ setItem: fail }, 'A', t0), false);
assert.equal(handoff.takeGoto({ getItem: fail }, 'A', t0), '');
handoff.requestConditions(store, 'B', t0);
assert.equal(handoff.takeGoto({ ...store, removeItem: fail }, 'B', t0), '');
assert.equal(handoff.takeGoto(store, 'B', t0), 'conditions');
console.log('路线回程按单隔离通过，覆盖写读顺序、重复、超时、旧键兼容与存储异常。');
