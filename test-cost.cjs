/* Locked customer price, cash costs and a comparison with one explicit baseline. */
const assert = require('node:assert/strict');
const engine = require('./engine.js');
engine.setClock(() => Date.parse('2026-12-04T03:30:00Z'));
engine.setRuleEvidence({status:'verified', checkedAt:'2026-12-04T03:00:00Z'});

function batch() {
  return {
    sale:1400000, businessDate:'2026-12-04', noDomestic:true,
    materials:[{kind:'import', amount:800000, rate:10}],
    checks:{enterprise:'yes',filing:'yes',process:'yes',exclusions:'yes',salesFlow:'mainland',importRegime:'bonded'},
    measures:{quota:'clear',remedy:'clear',suspension:'clear',additional:'clear'},
    receipt:'none',
    route:{compareMode:'mainland', baseDuty:80000, hDuty:80000, hRevenue:1450000, baseRevenue:1400000,
      hProcessing:100000, baseProcessing:100000, hLogistics:10000, baseLogistics:10000, hOther:10000,baseOther:10000}
  };
}
const calculate = order => engine.calculate(order).route;
const order = batch();
const original = JSON.stringify(order);
let r = calculate(order);
assert.deepEqual([r.hCost,r.baseCost,r.costSaving,r.costPercent],[1000000,1000000,0,0]);
assert.equal(r.hProfit,r.baseProfit);
assert.equal(JSON.stringify(order),original);
order.route.hProcessing=60000;
r=calculate(order);
assert.deepEqual([r.costSaving,r.costPercent],[40000,4]);
order.route.hProcessing=150000;
r=calculate(order);
assert.deepEqual([r.costSaving,r.costPercent],[-50000,-5]);
order.sale='';
assert.equal(calculate(order).costSaving,-50000,'cost comparison must not depend on sale');

const freight=batch();
delete freight.route.hLogistics;
freight.route.hProcessing=60000;
r=calculate(freight);
assert.deepEqual([r.costSaving,r.costPercent,r.freightThreshold,r.knownCostSaving],[null,null,40000,40000]);
assert.deepEqual(r.costMissing,['海南：物流成本']);
delete freight.route.baseProcessing;
assert.equal(calculate(freight).freightThreshold,null);

const awaiting=batch();
awaiting.route.hDuty='';
r=calculate(awaiting);
assert.equal(r.costSaving,null);
assert.equal(r.scenarios.ifEligible.costSaving,80000);
assert.equal(r.scenarios.asIs.hCost,null,'ordinary Hainan tax is unknown without a quote');
awaiting.sale=900000;
assert.equal(calculate(awaiting).scenarios.ifEligible,null,'cannot assume 30% above fixed customer price');
awaiting.sale=1400000;
awaiting.checks.process='no';
assert.equal(calculate(awaiting).scenarios.ifEligible,null,'ineligible process');
awaiting.checks.process='yes';
awaiting.spec='本批仅换包装';
assert.equal(calculate(awaiting).scenarios.ifEligible,null,'conflicting narrative');

const island=batch();
island.route={compareMode:'island',useRates:true,baseDuty:5000,baseProcessing:6000,baseLogistics:3000,baseOther:0,hOther:1000};
r=calculate(island);
assert.equal(r.baseDuty,5000,'current Hainan tax instead of a mainland import rate');
assert.equal(r.costParts['加工成本'].hainan,6000,'reuse the same operating costs unless changed');
assert.equal(r.scenarios.ifEligible.costSaving,4000);
assert.equal(r.scenarios.asIs.costSaving,-1000);
delete island.route.baseOther;
assert.equal(calculate(island).baseCost,null,'a new filing fee is not the existing order cost');
assert.equal(calculate(island).costParts['其他实际承担成本及税费'].baseline,null);
island.route.baseOther=0;
delete island.route.baseDuty;
assert.equal(calculate(island).baseCost,null);
const empty={route:{hMaterial:0,baseMaterial:0,hDuty:0,baseDuty:0,hDutyBasis:'independent',hDutyProof:'本票独立零税额凭据',
  hProcessing:0,baseProcessing:0,hOther:0,baseOther:0,hLogistics:0,baseLogistics:0}};
r=calculate(empty);
assert.deepEqual([r.hCost,r.baseCost,r.costSaving,r.costPercent],[0,0,0,null]);
const historical=batch();
historical.businessDate='2025-12-15';
assert.equal(calculate(historical).scenarios.ifEligible,null);
const pending=batch();
pending.receipt='none'; pending.route.hDuty='0';
assert.equal(calculate(pending).scenarios.asIs.hCost,null);
pending.route.hDutyBasis='independent'; pending.route.hDutyProof='本票独立计税文件';
assert.equal(calculate(pending).scenarios.asIs.costSaving,80000);
const incompleteMaterial=batch();
incompleteMaterial.materials.push({name:'分类尚未确认的辅件',amount:10000});
assert.equal(calculate(incompleteMaterial).hCost,null,'unclassified costs must not silently disappear from the total');
incompleteMaterial.route.hMaterial=810000;
assert.equal(calculate(incompleteMaterial).hCost,1010000,'a separately documented full material quotation remains usable');
const changedBase=batch();
Object.assign(changedBase.route,{baseMaterial:900000,useRates:true});
r=calculate(changedBase);
assert.equal(r.baseDuty,null,'overridden quote cannot reuse the tax for the old 800,000 taxable base');
assert.equal(r.costSaving,null);
assert.ok(r.costWarnings.some(message=>message.includes('现行')));
changedBase.route.useRates=false;
changedBase.route.baseDuty=90000;
assert.equal(calculate(changedBase).baseDuty,90000);
changedBase.route.useRates=true;
changedBase.route.baseMaterial='800000.00';
assert.equal(calculate(changedBase).baseDuty,80000);
changedBase.route.baseMaterial=900000;
changedBase.noDomestic=false;
assert.equal(calculate(changedBase).baseDuty,null,'the overridden baseline must match a complete BOM');

const changedHainan=batch();
changedHainan.receipt='confirmed';changedHainan.receiptProof='原料件方案确认编号';
Object.assign(changedHainan.route,{hMaterial:1300000,hDuty:''});
r=calculate(changedHainan);
assert.equal(r.hDuty,null,'old receipt cannot justify zero on a changed materials quote');
assert.equal(r.scenarios.ifEligible,null);
assert.ok(r.costWarnings.some(message=>message.includes('海南方案')));
changedHainan.route.hDuty=0;
assert.equal(calculate(changedHainan).hDuty,null,'a manual zero alone must not override the mismatch');
Object.assign(changedHainan.route,{hDutyBasis:'independent',hDutyProof:'新料件本票独立计税文件'});
assert.equal(calculate(changedHainan).hDuty,0);
assert.equal(calculate(changedHainan).scenarios.ifEligible,null);
Object.assign(changedHainan.route,{hMaterial:'',baseMaterial:1300000,hDuty:'',compareMode:'island'});
assert.equal(calculate(changedHainan).scenarios.ifEligible,null,'also guard inherited island material overrides');
console.log('PASS: fixed price, comparative batch totals, explicit scenarios, missing freight and baselines.');
