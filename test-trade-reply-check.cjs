'use strict';
const assert=require('node:assert/strict');
const {draft}=require('./trade-correspondence.js');
const raw=Object.freeze({currency:'EUR',qty:'600',unit:'只',price:'20',fx:'7.8',goods:'72000',common:'2400',
  target:'15',deposit:'25',funds:'60000',daysB:'16',deadline:'16',feeB:'6900'});
const base=Object.freeze({kind:'customer',lang:'zh',item:'球阀',place:'裕廊仓',via:'B',offer:'400',until:'2027-03-04',
  start:'款图齐备',basis:'每箱20只，按箱计价，送仓',payment:'预付20%，验收后45天付清尾款'});
const write=(input={},record={})=>draft({...base,...input},{...raw,...record},'2027-03-01');
const box={billing:'box',perBox:'20',boxes:'30'};
for(const mismatch of [{},{billing:'lot'},{...box,perBox:'10',boxes:'60'},
    {...box,basis:'按整批计价，交货到仓'}, {...box,basis:'按只计价，送仓'},
    {basis:'20 pieces per carton, priced per carton, delivery to warehouse',lang:'en'}]){
  const trial=write(mismatch);
  assert.equal(trial.ready,false,JSON.stringify(mismatch));
  assert.equal(trial.preview,'');assert.match(trial.warning,/箱|单位|计价/);
}
for(const change of [{...box},{...box,lang:'en',basis:'20 pieces per carton, priced per carton',
    payment:'20% advance, balance within 45 days of acceptance'},
    {offer:'20',basis:'按只计价，国内运费按箱计价'},{offer:'20',basis:'按只计价，送仓'},
    {billing:'lot',offer:'12000',basis:'按整批计价，送仓'}]){
  const trial=write(change);
  assert.ok(trial.ready,trial.warning);
  for(const part of ['20%','25%','62,580','2,580'])assert.ok(trial.warning.includes(part),part+' '+trial.warning);
  assert.match(trial.preview,/EUR 12,000.00/);
  assert.doesNotMatch(trial.preview,/2,580|62,580|25%|融资|资金|毛利|成本/);
}
assert.equal(raw.deposit,'25');assert.equal(raw.funds,'60000');
assert.ok(write({},{unit:'箱',qty:'30',price:'400'}).ready);
assert.ok(write({...box,payment:'20% deposit, balance due within 45 days'}).warning.includes('2,580'));
assert.ok(write({...box,payment:'预付0%，到货结清'}).warning.includes('21,300'));
assert.ok(write({...box,payment:'预付100%'}).warning.includes('60,000'));
assert.doesNotMatch(write({...box,payment:'预付25%'}).warning,/2,580/);
assert.doesNotMatch(write({...box,payment:'尾款20%，到货结清'}).warning,/2,580/);
assert.doesNotMatch(write({...box,payment:'预付20%或预付25%'}).warning,/2,580/);
assert.doesNotMatch(write({...box,payment:'不预付20%，改为发货前付清'}).warning,/2,580/);
assert.doesNotMatch(write({...box},{fx:''}).warning,/2,580/);
const carrier=write({kind:'carrier',origin:'海口',pack:'30 箱'});
assert.ok(carrier.ready);assert.doesNotMatch(carrier.preview,/400|60000|预付|付款|EUR|2,580/);
console.log('对外回价冲突检查通过，按箱错填、整批、预付变化、未知实际到账、客户和货代隔离。');
