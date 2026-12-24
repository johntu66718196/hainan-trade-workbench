'use strict';
const assert=require('node:assert/strict');
const {draft}=require('./trade-correspondence.js');
const order={currency:'USD',qty:'100',unit:'pcs',price:'120',fx:'7.10',goods:'70000',common:'2000',target:'15',
  feeA:'3000',daysA:'22',feeB:'5000',daysB:'17',deadline:'20',labelA:'CONFIDENTIAL',labelB:'INTERNAL',deposit:'30',funds:'10000'};
const input=Object.freeze({kind:'customer',lang:'en',item:'Pressure gauge Ø63',origin:'Hainan',place:'Jurong warehouse',
  basis:'Delivery to warehouse, buyer unloads',offer:'128',via:'B',payment:'30% advance, balance within 30 days after receipt',
  start:'receipt of deposit and drawings',until:'2027-01-02'});
const build=(change={},facts={})=>draft({...input,...change},{...order,...facts},'2026-12-15');
const first=build();
assert.equal(first.ready,true);
for(const part of ['USD 128.00','USD 12,800.00','100 pcs','17','Jurong warehouse','Pressure gauge','2027-01-02','buyer unloads'])assert.ok(first.preview.includes(part),part);
assert.match(first.warning,/资金|垫资/);
const banned=/CONFIDENTIAL|INTERNAL|127[.]59|124[.]28|120[.]00|7[.]10|70,?000|8,?200|资金|垫资|毛利|底价|成本|12,?000/;
for(const lang of ['zh','en']){
  const quote=build({lang});
  assert.doesNotMatch(quote.preview,banned);
  const carrier=build({lang,kind:'carrier'});
  assert.equal(carrier.ready,true);
  assert.doesNotMatch(carrier.preview,banned);
  assert.doesNotMatch(carrier.preview,/128|30%|buyer unloads|USD|2027-01-02/);
  assert.match(carrier.preview,/到仓|送达|delivery/i);
  assert.match(carrier.preview,/未含|另付|excluded|exclusions/i);
}
assert.equal(build({via:'A'}).ready,true);
assert.match(build({via:'A'}).warning,/晚|超|赶不上/);
assert.match(build({offer:'100'}).warning,/亏|低于/);
assert.match(build({offer:'122'}).warning,/目标/);
assert.equal(build({offer:'127.59'}).preview.includes('127.59'),true);
assert.equal(build({}, {scopeB:'partial'}).ready,false);
assert.equal(build({}, {scopeB:'unknown'}).ready,false);
assert.equal(build({}, {qty:'0'}).ready,false);
assert.equal(build({}, {qty:'0.125',price:'9.991'}).preview.includes('USD 16.00'),true);
assert.equal(build({}, {qty:'1.005',price:''}).preview.includes('USD 128.64'),true);
assert.equal(build({until:'2026-12-14'}).ready,false);
assert.equal(build({until:'2027-02-29'}).ready,false);
assert.equal(build({until:'2026-12-15'}).ready,true);
assert.equal(build({item:'x\nunexpected'}).ready,false);
for(const key of ['item','place','basis','payment','start','until','offer','via'])assert.equal(build({[key]:''}).ready,false,key);
for(const key of ['currency','qty','unit'])assert.equal(build({}, {[key]:'invalid'.repeat(3)}).ready,false,key);
assert.equal(build({kind:'carrier'}, {qty:'',unit:'',price:'',fx:''}).ready,false);
assert.equal(build({kind:'carrier'}, {price:'',currency:'',fx:'',daysB:'',scopeA:'partial'}).ready,true);
assert.equal(build({kind:'carrier',origin:''}).ready,false);
assert.equal(build({kind:'carrier',pack:'3 pallets'}).preview.includes('3 pallets'),true);
assert.equal(build({kind:'carrier',offer:'100',basis:'NEVER'},{unit:'pcs\nCONFIDENTIAL'}).ready,false);
assert.equal(build({kind:'unexpected'}).ready,false);
console.log('客户报价及货代补询双语、费用范围、金额与隔离通过');
