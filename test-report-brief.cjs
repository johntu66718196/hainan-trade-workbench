'use strict';
const assert=require('node:assert/strict');
globalThis.window=globalThis;
globalThis.document={addEventListener(){}};
require('./voyage-report.js');
const base={sale:'120000',saleBasis:'agreed',quoteCommonCost:'96000',quoteOrdinaryDuty:'6960',quoteReliefCost:'1000',process:'make',imported:'69600',domestic:'20000'};
const yuan=n=>n.toLocaleString('zh-CN',{maximumFractionDigits:2})+' 元';
function inspect(input={},calc={},other={}){
  const state={...base,...input};
  const ctx={state,calc:{scope:'mainland',pass:true,rate:33.93,minSale:116480,...calc},
    costPage:7,missing:[],yuan,rate:'33.93%',verdict:'比例和 6 项条件都符合。',...other};
  return HainanVoyageReport.brief(ctx);
}
const text=src=>src.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
const main=inspect();
for(const v of ['已成交价','17,040 元','23,000 元','多留 5,960 元','33.93%','高 3,520 元'])assert.ok(text(main).includes(v),v);
assert.doesNotMatch(main,/data-brief-edit|净利润|多赚/);
assert.ok(inspect({saleBasis:'target'}).includes('客户目标价'));
assert.ok(inspect({exampleKeys:'imported'}).includes('模拟'));
assert.ok(inspect({story:'模拟询单｜演示'}).includes('模拟'));
assert.ok(inspect({quoteReliefCost:'6960'}).includes('持平'));
assert.ok(inspect({quoteReliefCost:'6960.01'}).includes('少留 0.01 元'));
assert.ok(inspect({quoteCommonCost:'120000'}).includes('缺口'));
assert.ok(inspect({quoteCommonCost:'0',quoteOrdinaryDuty:'0',quoteReliefCost:'0'}).includes('120,000 元'));
for(const key of ['sale','quoteCommonCost','quoteOrdinaryDuty','quoteReliefCost']){
  const b=inspect({[key]:''});
  assert.equal(b.match(/data-brief-edit/g)?.length,1,key);
  assert.ok(b.includes('data-target="'+key+'"'));
  assert.doesNotMatch(b,/多留|少留|持平|NaN|undefined/);
}
const issue=inspect({}, {quoteIssues:[{key:'sale',message:'<svg>'}]},
  {missing:[[4,'核对售价','sale']]});
assert.match(issue,/data-brief-edit="4"/);
assert.doesNotMatch(issue,/17,040 元|3,520 元|<svg>/);
for(const blocked of [inspect({process:'pack'}), inspect({}, {blocked:true}), inspect({}, {pass:false}),inspect({imported:'0'})]){
  assert.doesNotMatch(blocked,/23,000 元|多留|少留|若本项关税全免/);
  assert.match(blocked,/17,040 元/);
}
assert.match(inspect({}, {minSale:120000.01,pass:false}),/低 0.01 元/);
assert.match(inspect({}, {minSale:120000}),/正好/);
assert.match(inspect({}, {pass:false}, {verdict:'<img src=x onerror=evil>'}),/&lt;img/);
for(const scope of ['export','island','unknown'])assert.equal(inspect({},{scope}),'');
console.log('报告首屏通过正常、亏损、触线、阻断、草稿和金额来源对照。');

for(const saleBasis of ['agreed','target','']){
  const simulated=inspect({saleBasis,exampleKeys:'imported,sale'});
  assert.match(text(simulated),/模拟售价 120,000 元 · 未采用工作台成交价/);
  assert.doesNotMatch(simulated,/已成交价|客户目标价/);
}
assert.match(text(inspect({saleBasis:'agreed',exampleKeys:'imported'})),/已成交价/);
assert.match(text(inspect({saleBasis:'target',exampleKeys:'rate'})),/客户目标价/);
