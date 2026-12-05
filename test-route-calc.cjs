'use strict';
// 路线比较的算账规则。金额单位是元，判定 30% 用整数分比较，判定前不做舍入。
const assert=require('node:assert/strict');
const {compare}=require('./route-calc.js');
const {fieldGuide,rateFromExampleDuty}=require('./route-calc.js');
assert.equal(rateFromExampleDuty('80000','4500'),'5.625');
assert.equal(rateFromExampleDuty('356000','42720'),'12');
assert.equal(rateFromExampleDuty('356000','0'),'0');
for(const [base,paid] of [['','1000'],['0','1000'],['356000',''],['100000000','0.01']]){
  assert.equal(rateFromExampleDuty(base,paid),'','缺少数据或还原不到分时不推算税率');
}
for(const key of ['imported','domestic','sale','tariffRate','extraPerBatch','oneOff','batches','days','fundRate','vatRate']){
  const item=fieldGuide(key);
  assert.ok(item.title && item.tip && item.example, key+' has actionable instructions');
}
assert.match(fieldGuide('sale').tip,/不含增值税/);
assert.match(fieldGuide('extraPerBatch').tip,/差额/);
assert.equal(fieldGuide('unknown'),null);

const base={domestic:0,vatRate:9,onList:true,eligible:true,days:60,fundRate:4,extraPerBatch:5000,oneOff:200000,batches:24};

// 练习表 P1：冻牛肉 35.6 万元，最惠国税率 12%，成品 50 万元。
const p1=compare({...base,imported:356000,sale:500000,tariffRate:12});
assert.equal(p1.ratio.pass,true);
assert.equal(p1.ratio.text,'40.45%');
assert.equal(p1.mainland.tariff,42720,'内地直接进口要缴的关税');
assert.equal(p1.mainland.vat,35884.8,'进口环节增值税按完税价格加关税计');
assert.equal(p1.qualified.available,true);
assert.equal(p1.qualified.tariff,0);
assert.equal(p1.qualified.vat,32040,'免关税后增值税只按料件价格计');
assert.equal(p1.qualified.funding,235.95,'增值税晚缴 60 天少占用的资金利息');
assert.equal(p1.qualified.net,37955.95,'省下的关税加利息，减去每批新增成本');
assert.equal(p1.qualified.entry,'保税进口','清单内的货只能以保税方式进来');
assert.equal(p1.fallback.tariff,42720,'不达标时按进口料件补缴同样的关税');
assert.equal(p1.fallback.funding,516.85,'关税和增值税都晚缴 60 天');
assert.equal(p1.fallback.net,-4483.15);
assert.equal(p1.best,'qualified');
assert.equal(p1.yearly,910942.8);
assert.equal(p1.paybackBatches,6);

// 练习表 P3：差 100 元不达标，免关税这条路走不通。
const p3=compare({...base,imported:356000,sale:462700,tariffRate:12});
assert.equal(p3.ratio.pass,false);
assert.equal(p3.ratio.text,'29.97%');
assert.equal(p3.ratio.gapSale,100);
assert.equal(p3.qualified.available,false);
assert.equal(p3.qualified.reason,'ratio');
assert.equal(p3.best,'mainland','走海南只剩晚缴税的利息，抵不过新增成本');
assert.equal(p3.atStake,37955.95,'达标后每批能多赚的钱');

// 练习表 P2：恰好 30% 算达标。
assert.equal(compare({...base,imported:356000,sale:462800,tariffRate:12}).ratio.pass,true);
// 不达标但四舍五入后是 30.00% 的，不能写成 30%。
assert.equal(compare({...base,imported:356000,sale:462799.99,tariffRate:12}).ratio.text,'略低于 30%');

// 条件不符：比例够了也不能免。
const blocked=compare({...base,imported:356000,sale:500000,tariffRate:12,eligible:false});
assert.equal(blocked.qualified.available,false);
assert.equal(blocked.qualified.reason,'conditions');
// 走不了免关税那条路时，“走海南差多少钱”只能按补税那条路算。
assert.equal(blocked.hainanNet,-4483.15);
assert.equal(p1.hainanNet,37955.95);
assert.equal(p3.hainanNet,-4483.15);

// 椰壳炭：暂定税率已经是 0，没有关税可省。
const charcoal=compare({...base,imported:300000,domestic:20000,sale:450000,tariffRate:0,vatRate:13,onList:false});
assert.equal(charcoal.mainland.tariff,0);
assert.equal(charcoal.qualified.entry,'零关税进口');
assert.equal(charcoal.qualified.net,-4743.56);
assert.equal(charcoal.best,'mainland');
assert.equal(charcoal.paybackBatches,null,'不赚钱就谈不上回本');

// 金额没填齐时不下结论。
assert.equal(compare({...base,imported:356000,sale:'',tariffRate:12}).ready,false);
assert.equal(compare({...base,imported:0,sale:500000,tariffRate:12}).ready,false);
// —— 审查后补的用例 ——
const {valid}=require('./route-calc.js');
const beef={...base,imported:356000,sale:500000,tariffRate:12};
// 批数和天数留空要算“没填”，不能当成 0 去算。
assert.equal(compare({...beef,batches:''}).ready,false);
assert.deepEqual(compare({...beef,days:''}).missing,['间隔天数']);
// 页面会标红的写法，算账时也不收；两边用同一套规则。
for(const bad of ['1e2','+5','.5','0x10','-1'])assert.equal(compare({...beef,tariffRate:bad}).ready,false,bad);
assert.equal(compare({...beef,days:4000}).ready,false);
assert.equal(valid('days','4000'),false);
assert.equal(valid('days','3650'),true);
assert.equal(valid('tariffRate','1e2'),false);
assert.equal(valid('imported','0'),false,'进口料件必须大于 0');
assert.equal(valid('domestic','0'),true);
assert.equal(valid('batches',''),false);
assert.equal(valid('nothing','1'),false);
// 条件不符时，价格抬到 30% 也免不了关税，不能再说“达标以后能多赚”。
const both=compare({...beef,sale:400000,eligible:false});
assert.equal(both.qualified.reason,'ratio');
assert.equal(both.eligible,false);
assert.equal(both.atStake,0);
assert.equal(p3.eligible,true);
// 达标和没达标是走海南的两种结果，不是两个选项：达标了就不拿补税那条路来比。
const extreme=compare({...beef,fundRate:100,days:1000});
assert.equal(extreme.best,'qualified');
assert.equal(extreme.hainanNet,extreme.qualified.net);
// 页面上牛肉干这个例子的默认假设（每批多花 8000 元，隔 45 天，年利率 3.5%）。
// 这两个数和网站参考结论里的三条路线对比是同一批货，test-voyage-routes.cjs 里核对的也是它们。
const shown=compare({...base,imported:356000,sale:500000,tariffRate:12,extraPerBatch:8000,oneOff:300000,days:45,fundRate:3.5});
assert.equal(shown.qualified.net,34874.85);
assert.equal(shown.fallback.net,-7660.81);
assert.equal(shown.yearly,836996.4);
assert.equal(shown.paybackBatches,9);
const site=require('node:fs').readFileSync(__dirname+'/test-voyage-routes.cjs','utf8');
assert.ok(site.includes('34,874.85')&&site.includes('7,660.81'),'两处核对的是同一组数');

console.log('route comparison ok');
