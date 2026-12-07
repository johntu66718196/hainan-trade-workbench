'use strict';
const assert=require('node:assert/strict');
const {cases}=require('./industry-cases.json');
assert(!cases.some(r=>['reported','practice'].includes(r.kind)));
assert.equal(new Set(cases.map(c=>c.story)).size,cases.length,'每个示例的业务描述各不相同，页面靠它认出所选示例');
assert.equal(new Set(cases.map(c=>c.id)).size,cases.length);

// 六项条件合在一页（序号 6），收益 7、报告 8：模拟业务的条件提示按条件名存，页面提示只用新页码。
const conditionNames=['overview','legal','industry','filing','process','exceptions','regime'];
for(const item of cases){
  for(const k of Object.keys(item.conditions||{}))assert.ok(conditionNames.includes(k),item.id+' 条件提示按条件名存：'+k);
  for(const k of Object.keys(item.customerHints||{}))assert.ok(/^[1-8]$/.test(k),item.id+' 页面提示用九页的页码：'+k);
}
const vehicle=cases.find(c=>c.conditions?.process);
assert.ok(vehicle,'至少一个模拟业务带逐项条件提示');
assert.deepEqual(cases.filter(c=>!c.kind).map(c=>c.id),['chocolate','pearl','pharma','special-vehicle']);
console.log('practice cases ok');
