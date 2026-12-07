const assert = require('node:assert/strict');
const calc = require('./engine.js');
calc.setClock(()=>Date.parse('2026-12-04T12:00:00+08:00'));
calc.setRuleEvidence({status:'verified',checkedAt:'2026-12-04T03:00:00Z'});
const reviewedMeasures={quota:'clear',remedy:'clear',suspension:'clear',additional:'clear'};

const example = (i, d, s) => ({sale:s, materials:[{kind:'import',amount:i},{kind:'domestic',amount:d}]});
const result = o => calc.calculate(o).tax;
const official = [
  ['P1',356000,0,500000,40.45,true,0,0],
  ['P2',356000,0,462800,30,true,0,0],
  ['P3',356000,0,462700,29.97,false,100,76.93],
  ['P4',356000,50000,500000,23.15,false,27800,21384.62],
  ['V1',800000,120000,1250000,35.87,true,0,0],
  ['V2',600000,80000,850000,25,false,34000,26153.85],
  ['V3',400000,20000,600000,42.86,true,0,0],
];
for(const [id,i,d,s,r,pass,sg,cg] of official) {
  const tax=result(example(i,d,s));
  assert.deepEqual([Number(tax.rate.toFixed(2)),tax.pass,tax.gapSale,tax.gapCost],[r,pass,sg,cg],id);
}
const local=example(500000,200000,800000);
Object.assign(local.materials[1],{localAmount:100000,recognized:true,batch:'A',proof:'demo receipt A'});
assert.equal(result(local).rate.toFixed(2),'33.33');
assert.equal(result(local).actualMaterial,700000);
assert.equal(result(local).rateBefore.toFixed(2),'14.29');
delete local.materials[1].proof;
assert.equal(result(local).deducted,0);
const vat=example(450000,113000,700000);vat.materials[1].vatRate=13;
assert.deepEqual([result(vat).gapSale,result(vat).gapCost],[15000,11538.47]);
assert.equal(result(example(1000000,0,'1299999.99')).pass,false);
assert.equal(result(example(5,0,'6.50')).pass,true);
assert.equal(result(example(2,0,0)).gapSale,2.6);
assert.equal(result(example(0,0,1)).rate,null);
assert.deepEqual(result({...example(1000000,0,1300000),materialMin:980000,materialMax:1020000}).rateRange.map(x=>Number(x.toFixed(2))),[27.45,32.65]);
const onlyDomestic=result(example(100,50,70));
assert.equal(onlyDomestic.maxDomestic,-46.16);
const noDomestic={sale:130,noDomestic:true,materials:[{kind:'import',amount:100}]};
assert.equal(result(noDomestic).pass,true);
assert.equal(result({...noDomestic,noDomestic:false}).pass,null);
for (const [material,sale] of [[0.01,0.01],[13.11,16.17],[355923.07,462700],[94.63,88.15]]) {
  const t=result(example(material,0,sale));
  assert.equal(result(example(material,0,t.minSale)).pass,true);
  assert.equal(result(example(material,0,(t.minSale-0.01).toFixed(2))).pass,false);
  if(t.maxMaterial>0) {
    assert.equal(result(example(t.maxMaterial,0,sale)).pass,true);
    assert.equal(result(example((t.maxMaterial+0.01).toFixed(2),0,sale)).pass,false);
  }
}
assert.equal(result(example(' ',0,10)).pass,null);
assert.equal(result(example(-1,0,10)).pass,null);
assert.equal(result({...example(500000,200000,800000),checks:{process:'no'}}).review,'存在不符条件');
const chain={
  sale:8500000,
  materials:[{kind:'import',amount:800000},{kind:'domestic',amount:1200000},{kind:'domestic',amount:5500000,transfer:true}],
  cumulative:{enabled:true,eligible:true,jointFiling:'练习联合备案凭证',carryCode:'练习累计码',materials:[{kind:'import',amount:5000000},{kind:'domestic',amount:0}]}
};
assert.deepEqual([result(chain).rate.toFixed(2),result(chain).gapSale,result(chain).minSale],['21.43',600000,9100000]);
Object.assign(chain.materials[1],{localAmount:1200000,recognized:true,batch:'练习批次',proof:'认定和本批采购凭证'});
assert.deepEqual([result(chain).rate.toFixed(2),result(chain).actualMaterial],['46.55',7000000]);
delete chain.cumulative.carryCode;
assert.deepEqual([result(chain).pass,result(chain).conditionalRate.toFixed(2)],[null,'46.55']);
const fx={sale:130,materials:[{kind:'import',currency:'USD',originalAmount:'10.00',exchangeRate:'7.00'},{kind:'domestic',amount:30}]};
assert.equal(result(fx).pass,true);
fx.materials[0].exchangeRate='7.1';
assert.equal(result(fx).rate.toFixed(2),'28.71');
delete fx.materials[0].exchangeRate;
assert.equal(result(fx).pass,null);
const over=example(60,5,120);Object.assign(over.materials[1],{localAmount:10,recognized:true,batch:'A',proof:'doc'});over.materials.push({kind:'domestic',amount:35});
assert.equal(result(over).pass,null);
const routeOrder={quantity:1000,sale:300000,materials:[{kind:'import',name:'A',amount:100000,rate:0},{kind:'import',name:'B',amount:100000,rate:10},{kind:'domestic',amount:0}],route:{useRates:true,hDuty:0,baseProcessing:10000,hProcessing:10000,hLogistics:8000,baseLogistics:3000,hOther:0,baseOther:0}};
Object.assign(routeOrder.route,{hDutyBasis:'independent',hDutyProof:'该路线另项税额依据，测试用'});
assert.equal(calc.calculate(routeOrder).route.delta,5000);
assert.equal(calc.calculate(routeOrder).route.dutySaving,10000);
assert.equal(calc.calculate(routeOrder).route.perUnit,5);
const excluded={...routeOrder,sale:250000,checks:{enterprise:'yes',filing:'yes',process:'no',exclusions:'yes'}};
excluded.route={...routeOrder.route,hDutyBasis:'scenario'};
assert.equal(calc.calculate(excluded).route.delta,null);
assert.equal(calc.calculate({...excluded,route:{...excluded.route,hDutyBasis:'independent',hDutyProof:'已核实另项优惠凭证'}}).route.delta,5000);
const unconfirmed={...routeOrder,businessDate:'2026-12-04',receipt:'confirmed',checks:{enterprise:'yes',filing:'yes',process:'yes',exclusions:'yes',salesFlow:'mainland',importRegime:'bonded'},route:{...routeOrder.route,hDuty:''}};
unconfirmed.measures=reviewedMeasures;
assert.equal(calc.calculate(unconfirmed).route.hDuty,null);
assert.equal(calc.calculate({...unconfirmed,receiptProof:'企业提供的回执凭证'}).route.hDuty,0);
assert.equal(result({...example(100,0,130),bizDate:'2025-06-01'}).pass,null);
delete routeOrder.route.hLogistics;
assert.equal(calc.calculate(routeOrder).route.delta,null);
assert.equal(calc.calculate(routeOrder).route.breakEvenFreight,10000);
assert.equal(calc.calculate(routeOrder).route.breakEvenHLogistics,13000);
delete routeOrder.materials[1].rate;
assert.equal(calc.calculate(routeOrder).route.dutySaving,null);
const opt={consolidateAllowed:true,separateFreight:6000,combinedFreight:3900,packaging:600,penalty:0};
assert.equal(calc.calculate({...routeOrder,options:opt}).action.delta,1500);
assert.equal(calc.calculate({...routeOrder,options:{...opt,penalty:2400}}).action.delta,-900);
assert.equal(calc.calculate({...routeOrder,options:{...opt,combinedFreight:''}}).action.maxCombinedFreight,5400);
assert.equal(calc.calculate({...routeOrder,options:{...opt,consolidateAllowed:false}}).action.delta,null);
assert.equal(calc.future({principal:200000,days:90,annualRate:5,extraCost:0}).net,2465.75);
assert.equal(calc.future({principal:200000,days:90,annualRate:5,extraCost:''}).net,null);
assert.equal(calc.selfTest().filter(row=>row.passed).length,5);
console.log('PASS: calculation fixtures, threshold/rounding, local proof, route and alternative scenarios.');
