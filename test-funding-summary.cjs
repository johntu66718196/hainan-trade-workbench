'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {fundingSummary,evaluate}=require('./export-quote.js');
const T=Object.freeze({qty:'600',unit:'只',currency:'EUR',price:'20',fx:'7.80',
  goods:'72000',common:'2400',deadline:'16',scopeA:'partial',feeA:'4200',daysA:'14',
  scopeB:'full',feeB:'6900',daysB:'16',deposit:'25',funds:'60000'});
test('本单实收和报价不因资金先后对照改变',()=>{
  const original=evaluate(T);
  assert.match(fundingSummary(T),/B.*首款先到时资金余 2,100\.00 元.*不另加首款时资金还差 21,300\.00 元/);
  assert.match(fundingSummary({...T,deposit:'20'}),/还差 2,580\.00 元.*还差 21,300\.00 元/);
  assert.match(fundingSummary({...T,deposit:'0'}),/还差 21,300\.00 元/);
  assert.doesNotMatch(fundingSummary({...T,deposit:'0'}),/先到时|另加/);
  assert.match(fundingSummary({...T,funds:'81300'}),/不另加首款时正好够用/);
  assert.match(fundingSummary({...T,funds:''}),/需自筹 57,900\.00 元.*需自筹 81,300\.00 元/);
  assert.match(fundingSummary({...T,deposit:''}),/请先确认/);
  assert.match(fundingSummary({...T,deposit:'101'}),/不能超过/);
  assert.doesNotMatch(fundingSummary({...T,scopeB:'unknown'}),/首款先到时|资金余/);
  assert.deepEqual(evaluate(T),original);
  assert.equal(original.advance,'23400.00');
});
test('两条完整路线各核一次，成本为零不误报，若收到超额预付款仍以自有资金为上限',()=>{
  const both={...T,scopeA:'full',feeA:'7600',daysA:'17'};
  assert.match(fundingSummary(both),/A.*1,400\.00.*22,000\.00.*B.*2,100\.00.*21,300\.00/);
  assert.match(fundingSummary({...T,deposit:'100'}),/资金余 60,000\.00.*21,300\.00/);
  assert.match(fundingSummary({...T,goods:'0',feeB:'0',common:'0',funds:'0'}),/正好够用/);
  assert.match(fundingSummary({...T,goods:'0',feeB:'.',common:'0'}),/费用/);
});
test('逐分对比到账先后，现金缺口最多等于尚需付出的成本',()=>{
  const show=v=>v===0?'正好够用':(v<0?'资金还差 ':'资金余 ')+(Math.abs(v)/100).toLocaleString('en-US',{minimumFractionDigits:2})+' 元';
  for(const fee of [0,1000,6900,8100,20000])for(const pct of [0,1,20,25,40,80,100]){
    for(const funds of [0,1,57900,60000,81300,120000]){
      const input={...T,feeB:String(fee),deposit:String(pct),funds:String(funds)};
      const summary=fundingSummary(input);
      const late=(funds-74400-fee)*100;
      const early=Math.min(funds*100,late+93600*pct);
      assert.ok(summary.includes(show(early)),summary);
      assert.ok(summary.includes(show(late)),summary);
    }
  }
});
