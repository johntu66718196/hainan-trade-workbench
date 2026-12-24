'use strict';
const assert=require('node:assert/strict');
const {evaluate}=require('./import-offers.js');
const raw={item:'测试',qty:'1',place:'工厂',unit:'套',common:'0',deadline:'20',scope:'same',
  currencyA:'CNY',priceA:'0.005',freightA:'0',insuranceA:'0',portA:'0',truckA:'0',taxA:'0',advanceA:'0',daysA:'20',
  currencyB:'CNY',priceB:'0.01',freightB:'0',insuranceB:'0',portB:'0',truckB:'0',taxB:'0',advanceB:'0',daysB:'0'};
for(const key of ['deadline','daysA','daysB']){
  const r=evaluate({...raw,[key]:'000020'});
  assert.ok(r.errors[key],key);
  assert.equal(r.timing,'unknown');
}
assert.equal(evaluate(raw).cheaper,'tie');
const tiny=evaluate({...raw,priceA:'0.004999'});
assert.equal(tiny.delta,null);
assert.match(tiny.errors.priceA,/分/);
assert.equal(tiny.A.document,null);
for(const key of ['freightB','insuranceB']){
  const big=evaluate({...raw,priceB:'999999999999',currencyB:'JPY',fxB:'9.5',[key]:'999999999999'});
  assert.equal(big.delta,null);
  assert.ok(big.errors[key]);
  assert.match(big.errors[key],/合计/);
}
console.log('进口时限、折合不足半分和运保合计均已核对');
