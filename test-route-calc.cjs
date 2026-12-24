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
assert.equal(compare({...base,imported:356000,sale:462800.01,tariffRate:12}).ratio.text,'略高于 30%');
for (const [sale,text,pass,gap] of [
  [2599999,'29.99995%',false,1], [2599999.99,'29.9999995%',false,.01],
  [2600000,'30%',true,0], [2600000.01,'30.0000005%',true,0], [2600001,'30.00005%',true,0],
]) {
  const result=compare({...base,imported:1000000,domestic:1000000,sale,tariffRate:20});
  assert.deepEqual([result.ratio.text,result.ratio.pass,result.ratio.gapSale],[text,pass,gap]);
  assert.equal(result.qualified.available,pass);
}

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
// 虚构税率只用于验证与主单的输入边界。300000 元 × 税率，最终税额取到分。
const singleRate={...beef,imported:'300000',sale:'500000',extraPerBatch:'0',fundRate:'0'};
// 两个乘积都恰好落在半分，不能在二进制浮点中把半分舍掉。
for(const [imported,tariffRate,expectedDuty] of [['25','1.14',0.29],['500','512.007',2560.04]]){
  const routes=compare({...singleRate,imported,tariffRate});
  assert.equal(routes.ready,true);
  assert.equal(routes.mainland.tariff,expectedDuty,imported+' 元 × '+tariffRate+'% 的关税四舍五入到分');
  assert.equal(routes.fallback.tariff,expectedDuty);
}
for(const [tariffRate,expectedDuty] of [
  ['0',0],['500',1500000],['600',1800000],['600.123456',1800370.37],
  ['999.999999',3000000],['1000',3000000],['1000.000000',3000000]
]){
  assert.equal(valid('tariffRate',tariffRate),true,'主单的有效单税率可带入路线：'+tariffRate);
  const routes=compare({...singleRate,tariffRate});
  assert.equal(routes.ready,true);
  assert.equal(routes.mainland.tariff,expectedDuty);
  assert.equal(routes.fallback.tariff,expectedDuty);
  assert.equal(routes.qualified.net,expectedDuty,'零费用、零利息且达标时仅节省关税');
}
assert.equal(compare({...singleRate,imported:'1000000',tariffRate:'0.000001'}).mainland.tariff,0.01);
for(const bad of ['', '-0.000001','1000.000001','1001','600.1234567','6e2','+600','600%']){
  assert.equal(valid('tariffRate',bad),false,'路线拒绝无效税率：'+bad);
  assert.deepEqual(compare({...singleRate,tariffRate:bad}).missing,['内地进口税率']);
}
for(const key of ['vatRate','fundRate']){
  assert.equal(valid(key,'100'),true);
  assert.equal(valid(key,'100.01'),false,key+' 自己的上限不随进口关税税率改变');
  assert.equal(valid(key,'1.001'),false,key+' 继续限两位小数');
}
// 资金利率为零时，能直接分辨少缴关税与每批费用节约各贡献多少。
const cheaper={...beef,fundRate:0,extraPerBatch:'-2000.01'};
const saving=compare(cheaper);
assert.equal(saving.ready,true,'海南每批少花的费用是有效差额');
assert.equal(saving.qualified.extra,-2000.01);
assert.equal(saving.qualified.funding,0);
assert.equal(saving.qualified.net,44720.01,'达标时少缴 42720 元关税，费用又少 2000.01 元');
const below=compare({...cheaper,sale:462700});
assert.equal(below.best,'fallback');
assert.equal(below.fallback.tariff,below.mainland.tariff);
assert.equal(below.fallback.funding,0);
assert.equal(below.hainanNet,2000.01,'不达标、没有利息收益，海南仍能靠费用差额省钱');
assert.equal(below.yearly,48000.24,'按 24 批累加费用节约');
assert.equal(compare({...cheaper,sale:462700,extraPerBatch:'0'}).hainanNet,0,'已知费用相同时差额为零');
assert.equal(compare({...cheaper,extraPerBatch:''}).ready,false,'费用留空时暂停试算');
for(const key of ['imported','domestic','sale','oneOff','tariffRate','vatRate','fundRate','batches','days']){
  assert.equal(valid(key,'-1'),false,key+' 继续拒绝负数');
}
assert.equal(valid('extraPerBatch','-999999999999.99'),true,'路线试算可收 12 位金额');
for(const bad of ['-1000000000000','-0.001','--2000','-2e3']){
  assert.equal(valid('extraPerBatch',bad),false,'错误费用差额 '+bad);
}
// 同一单的监管答案优先，清单勾选只给没有已知监管状态的试算选择进口方式。
const regimeCase={...beef,imported:300000,sale:500000,tariffRate:12,vatRate:13,days:90,fundRate:10,extraPerBatch:1000,oneOff:0,batches:24};
for(const eligible of [true,false]){
  for(const onList of [true,false]){
    const paid=compare({...regimeCase,regime:'paid',eligible,onList});
    assert.equal(paid.fallback.funding,0,'已缴税款没有推迟付款的利息收益');
    assert.equal(paid.qualified.available,false);
    assert.equal(paid.qualified.funding,0);
    assert.equal(paid.fallback.tariff,36000,'已缴状态不抹掉本页用于比较的税额估算');
    assert.equal(paid.fallback.vat,43680);
    assert.equal(paid.hainanNet,-1000);
    assert.equal(paid.hainanYearly,-24000);
    assert.equal(paid.best,'mainland');
    assert.equal(paid.paybackBatches,null);
    assert.equal(paid.atStake,0);
  }
}
for(const [extra,year] of [[-1000,24000],[0,0],[1000,-24000]]){
  const paid=compare({...regimeCase,regime:'paid',sale:350000,extraPerBatch:extra});
  assert.equal(paid.fallback.funding,0);
  assert.equal(paid.hainanYearly,year,'未过比例门槛时，已缴订单全年也只合计费用差额');
}
for(const [regime,onList,label] of [['bonded',false,'保税进口'],['zero',true,'零关税进口'],['unknown',true,'保税进口'],['',false,'零关税进口']]){
  const trial=compare({...regimeCase,regime,onList});
  assert.equal(trial.fallback.funding,1964.71);
  assert.equal(trial.fallback.entry,label);
  assert.equal(trial.qualified.entry,label);
}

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

// 同单改用分项后直接用每项舍入后的税额合计，不受表单残留整批税率影响。
const batch={...regimeCase,regime:'bonded',fundRate:0};
const lineDuty={active:true,total:300000,duty:25000,error:''};
for(const tariffRate of [12,'']){
  const result=compare({...batch,tariffRate,lineDuty});
  assert.equal(result.mainland.tariff,25000,'本单采用分项关税合计');
  assert.equal(result.fallback.tariff,25000);
  assert.equal(result.mainland.vat,null,'分项关税资料没有每项进口增值税率');
  assert.equal(result.qualified.vat,null);
  assert.equal(result.hainanNet,24000);
  assert.equal(result.hainanYearly,576000);
}
for(const incomplete of [{...lineDuty,duty:null,error:'请补第二项税率'},{...lineDuty,total:299999},{...lineDuty,duty:null},{...lineDuty,duty:-1}]){
  const result=compare({...batch,lineDuty:incomplete});
  assert.equal(result.ready,false,'分项不完整或与进口基数不符时，旧 12% 不得参与计算');
  assert.equal(result.yearly,undefined);
}
const huge=compare({...batch,lineDuty:{...lineDuty,duty:999999999999.99},batches:99999});
assert.equal(huge.ready,false,'全年分项金额超出整数分安全范围时停算');
assert.match(huge.lineIssue,/范围/);
const multiFunding=compare({...batch,fundRate:3.5,lineDuty});
assert.equal(multiFunding.ready,false);
assert.match(multiFunding.lineIssue,/分项|各料件/);
assert.equal(compare({...batch,fundRate:3.5,days:0,lineDuty}).hainanNet,24000);
assert.equal(compare({...batch,fundRate:3.5,regime:'paid',lineDuty}).hainanNet,-1000);
assert.equal(compare({...batch,lineDuty:{...lineDuty,duty:0}}).hainanNet,-1000);
assert.equal(compare({...batch,lineDuty:{...lineDuty,duty:0.01}}).mainland.tariff,0.01);
assert.equal(compare({...batch,regime:'paid',lineDuty}).hainanYearly,-24000);
assert.equal(compare({...batch,lineDuty:{active:false,duty:25000}}).mainland.tariff,36000);
// 这里传的是同量、同交付条件的内地综合成本，不是报价页的共同成本或手填税款。
for(const [source,duty] of [[{},36000],[{lineDuty},25000]]){
  const trial={...batch,...source};
  for(const baseline of ['10000','0',String(duty-0.01)]){
    for(const eligible of [true,false]){
      const result=compare({...trial,baseline,eligible});
      assert.equal(result.ready,false,'关税超过已填综合成本时，本单不能报告差额');
      assert.match(result.baselineIssue,/基础关税超过现行整批综合成本/);
      assert.equal(result.ratio.text,'66.67%','成本基准冲突不影响独立的增值比例');
      assert.equal(result.hainanYearly,undefined);
    }
  }
  for(const baseline of ['',undefined,String(duty),'400000']){
    const result=compare({...trial,baseline});
    assert.equal(result.hainanNet,duty-1000,'未填成本基准可以比较所列税费，关税等于基准也有效');
    assert.equal(result.hainanYearly,(duty-1000)*24);
  }
  assert.match(compare({...trial,baseline:String(duty),extraPerBatch:'-0.01'}).baselineIssue,/低于零/);
}
console.log('route comparison ok');
