'use strict';
// The four practice cases of the T001 data pack are offered on the opening page. Each must carry the pack's
// figures, reach the pack's verdict in the real engine, and say that verdict on its button.
const assert=require('node:assert/strict');
const calc=require('./engine.js');
const guide=require('./guide.js');
const {inspect}=require('./story-intake.js');
const {inferFlow}=require('./voyage-insight.js');
const {cases}=require('./industry-cases.json');
calc.setClock(()=>Date.parse('2026-12-04T12:00:00+08:00'));
calc.setRuleEvidence({status:'verified',checkedAt:'2026-12-04T03:00:00Z'});

// 首页金额（元）。P1–P3 补入境内采购，课堂的原始竞赛题单独保留。
const pack=[
  ['P1',356000,20000,528092,40.45,true,0,0],
  ['P2',356000,20000,488800,30,true,0,0],
  ['P3',356000,20000,488700,29.97,false,100,76.93],
  ['P4',356000,50000,500000,23.15,false,27800,21384.62],
];
const practice=cases.filter(c=>c.kind==='practice');
assert.deepEqual(practice.map(c=>c.code),pack.map(p=>p[0]),'首页按 P1 到 P4 的顺序列出四道练习题');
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
for(const [code,imported,domestic,sale,rate,pass,gapSale,gapCost] of pack){
  const item=practice.find(c=>c.code===code);
  // The loader rejects the whole file when one case lacks these.
  assert.ok(item.id&&item.story&&item.role&&item.quotes&&item.sources?.length&&Array.isArray(item.terms)&&item.customerHints,code+' 字段齐全');
  assert.equal(item.role,code+' 牛肉干');
  assert.match(item.quotes.domestic.label,/盐、糖、香辛料和包装袋/);
  if(code!=='P4')assert.match(item.prototype,/境内采购按 0 元计.*原练习表上补了 20,000 元/);
  assert.deepEqual([item.quotes.imported.value,item.quotes.domestic.value,item.quotes.sale.value],[imported,domestic,sale],code+' 金额与练习表一致');
  assert.equal(item.cost?.mode,'island',code+' 成本页有比较对象可读');
  assert.match(item.company,/（虚构）$/,code+' 题目中的企业是虚构的，名字里写明，不套用真实企业名');
  assert.deepEqual(item.terms,[],code+' 不为真实订单提供行业提示');
  for(const s of item.sources)assert.equal(new URL(s.url).protocol,'https:',code+' 出处可点开');
  assert.match(item.prototype,/虚构|假设|练习/,code+' 写明数字的性质');

  const story='模拟询单｜'+item.story;
  assert.equal(inspect(story).kind,'ready',code+' 描述能直接开始');
  assert.equal(inferFlow(story),'mainland',code+' 预选卖到内地');
  // Amounts come only from the practice table, so the description must not be read as stating its own.
  assert.deepEqual(guide.intakeAmounts(story),{},code+' 描述里的数字不被当成用户自报金额');

  const tax=calc.calculate({sale,materials:[{kind:'import',amount:imported},{kind:'domestic',amount:domestic}]}).tax;
  assert.deepEqual([Number(tax.rate.toFixed(2)),tax.pass,tax.gapSale,tax.gapCost],[rate,pass,gapSale,gapCost],code+' 引擎结果与练习表一致');
  assert.equal(/不达标/.test(item.shows),!pass,code+' 按钮上的结局与引擎一致');
  assert.ok(pass?/达标/.test(item.shows):true);
  assert.ok(item.shows.includes(rate===30?'30%':rate.toFixed(2)+'%'),code+' 按钮写出比例');
  assert.ok(item.expect.includes(rate===30?'30%':rate.toFixed(2)+'%'),code+' 增值率页的对照说明写出比例');
}
// P3 is the rounding trap: the page must never present it as 30%.
const p3=practice.find(c=>c.code==='P3');
assert.match(p3.shows,/100 元/);
assert.match(p3.expect,/四舍五入/);
// The earlier industry examples keep their place and are not turned into practice cases.
assert.deepEqual(cases.filter(c=>!c.kind).map(c=>c.id),['chocolate','pearl','pharma','special-vehicle']);
console.log('practice cases ok');
