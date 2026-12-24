'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {evaluate,documentLine,labelOf}=require('./import-offers.js');
const brief=require('./import-offers-brief.js');
const trial=require('./import-offers-trial.js');
const doc=require('./document-quote.js');

const sample=Object.freeze({
  item:'样件',qty:'1200',unit:'套',place:'样品厂',scope:'same',common:'600',deadline:'20',
  currencyA:'CNY',priceA:'62',priceBasisA:'delivered',taxA:'1000',advanceA:'30',daysA:'22',
  currencyB:'CNY',priceB:'62',freightB:'0',insuranceB:'0',portB:'0',truckB:'0',taxB:'1000',advanceB:'30',daysB:'18'
});
const fees=['freight','insurance','port','truck'];
const zeros={freightA:'0',insuranceA:'00',portA:'0.00',truckA:'0.0'};
const compare=patch=>evaluate(Object.freeze({...sample,...patch}));

test('同批同价，甲含费只算一次，乙逐项仍能带入进口料件',()=>{
  const r=evaluate(sample);
  assert.deepEqual(r.errors,{});
  assert.deepEqual(r.A.missing,[]);
  assert.deepEqual([r.A.gross,r.A.subtotal,r.A.total,r.A.perUnit,r.A.advance],[7440000,7500000,7600000,6333,2232000]);
  assert.deepEqual([r.delta,r.subtotalDelta,r.advanceDelta,r.cheaper,r.timing],[0,0,0,'tie','B']);
  assert.equal(r.A.document,null);
  assert.equal(documentLine(sample,'A'),null);
  assert.equal(r.B.document,7440000);
  assert.equal(doc.calculate('imported',documentLine(sample,'B')),7440000n);
  assert.deepEqual(compare(zeros),r);
  assert.deepEqual(compare({portA:'',insuranceA:'0.00'}),r);
  for(const key of fees)assert.ok(!Object.hasOwn(sample,key+'A'));
});

test('切回逐项须补齐四项，空标记与旧单同算，两个方向互不影响',()=>{
  const {priceBasisA,...old}=sample;
  assert.deepEqual(compare({priceBasisA:''}),evaluate(old));
  assert.deepEqual(evaluate(old).A.missing,fees.map(k=>k+'A'));
  const raw={...old,...zeros,priceBasisB:'delivered'};
  const r=evaluate(raw);
  assert.deepEqual([r.A.document,r.B.document,r.delta],[7440000,null,0]);
  assert.equal(doc.calculate('imported',documentLine(raw,'A')),7440000n);
  assert.equal(documentLine(raw,'B'),null);
  assert.deepEqual(compare({priceBasisB:'delivered'}).B,{...r.B,document:null});
  assert.equal(compare({priceB:'60',freightB:'300',insuranceB:'80',portB:'30',truckB:'90'}).delta,190000);
});

test('共同费和另列税款的空白与明确填零不同，首付不含这两项',()=>{
  const r=compare({taxA:''});
  assert.deepEqual([r.A.subtotal,r.A.total,r.subtotalDelta,r.delta,r.A.advance],[7500000,null,0,null,2232000]);
  assert.deepEqual(r.A.missing,['taxA']);
  assert.match(brief.describe({...sample,taxA:''}).checks,/甲.*另列税款/);
  const noCommon=compare({common:''});
  assert.deepEqual([noCommon.A.subtotal,noCommon.A.total,noCommon.A.advance],[null,null,2232000]);
  assert.deepEqual(noCommon.A.missing,['common']);
  assert.equal(compare({taxA:'0',common:'0'}).A.total,7440000);
  assert.equal(compare({advanceA:''}).A.advance,null);
  assert.equal(compare({advanceA:'0'}).A.advance,0);
  assert.equal(compare({taxA:'-1'}).A.total,null);
  assert.equal(compare({common:false}).A.subtotal,null);
});

test('含费外币按整批折算后舍入到分，继续执行汇率、单价和上限校验',()=>{
  const jpy={priceA:'1250.001',currencyA:'JPY',fxA:'0.05'};
  const r=compare(jpy);
  assert.deepEqual([r.A.gross,r.A.total,r.A.advance,r.A.document],[7500006,7660006,2250002,null]);
  assert.deepEqual(compare({...jpy,fxA:''}).A.missing,['fxA']);
  for(const patch of [{...jpy,fxA:''},{currencyA:'BAD'},{qty:'1',priceA:'0.004999'},{priceA:'999999999999'},
    {priceA:''},{priceA:'0'},{priceA:62},{priceA:'-1'}]){
    const bad=compare(patch);
    assert.deepEqual([bad.A.gross,bad.A.total,bad.A.advance,bad.A.document,bad.delta],[null,null,null,null,null]);
    assert.equal(documentLine({...sample,...patch},'A'),null);
  }
});

test('含费与另付冲突或金额损坏时停止本方测算，不静默丢弃原值',()=>{
  for(const side of ['A','B'])for(const key of fees)for(const value of ['0.01','-1','0.000','abc',' ',null,0,false,undefined]){
    const raw=Object.freeze({...sample,...zeros,['priceBasis'+side]:'delivered',[key+side]:value});
    const r=evaluate(raw),row=r[side];
    assert.deepEqual([row.gross,row.advance,row.document,row.subtotal,row.total,r.delta],Array(6).fill(null),key+side+String(value));
    assert.ok(r.errors['priceBasis'+side]||r.errors[key+side]);
    assert.equal(documentLine(raw,side),null);
    assert.equal(r[side==='A'?'B':'A'].total,7600000);
  }
});

test('复核与异常计价范围优先定位本方运保步，不能因四项已录零而放行',()=>{
  for(const side of ['A','B'])for(const value of ['review','other',' delivered ',' ',null,false,0,undefined,{}]){
    const key='priceBasis'+side;
    const raw={...sample,...zeros,[key]:value,['tax'+side]:''};
    const r=evaluate(raw),row=r[side];
    assert.equal(row.missing[0],key);
    assert.equal(labelOf(key),'计价范围');
    assert.equal(documentLine(raw,side),null);
    assert.deepEqual([row.gross,row.advance,row.document,row.subtotal,row.total,row.perUnit,r.subtotalDelta,r.advanceDelta,r.delta],Array(9).fill(null));
    assert.equal(r.cheaper,'');
    if(value!=='review')assert.ok(r.errors[key]);
  }
  assert.deepEqual(compare({priceBasisA:'review'}).A.missing,['priceBasisA']);
  assert.equal(compare({priceBasisA:'review',priceA:'',qty:'',common:''}).A.missing[0],'priceBasisA');
  for(const raw of [null,undefined,[],false])assert.equal(documentLine(raw,'A'),null);
  assert.equal(documentLine(sample,'C'),null);
});

test('同一个助手说明哪家含哪些费用、首付依据和拆分单据的下一步',()=>{
  const b=brief.describe(sample);
  assert.match(b.detail,/甲.*国际运费.*保险.*港杂.*短驳/);
  assert.match(b.headline,/甲.*含费价.*拆分/);
  assert.ok(b.headline.length<b.detail.length);
  assert.doesNotMatch(b.headline,/国际运费|短驳/);
  assert.match(b.payment,/甲.*含费.*首付比例/);
  assert.match(b.payment,/预估|预计/);
  assert.match(b.payment,/另列税款.*共同费用/);
  assert.match(b.payment,/22,320/);
  assert.doesNotMatch(b.payment,/已付|已支付/);
  for(const text of [b.detail,b.checks,brief.answer(sample,brief.ask[0]),trial.turn(sample,'两家还缺什么？').answer]){
    assert.match(text,/先.*拆分/);
    assert.match(text,/进口单据|进口料件/);
    assert.equal(text.split('拆分').length,2);
  }
  assert.equal(trial.turn(sample,'首付怎么算').answer,b.payment);
  const review=brief.describe({...sample,priceBasisB:'review'});
  assert.match(review.checks,/乙.*运保.*计价范围/);
  assert.match(review.detail,/乙.*运保.*计价范围/);
  assert.doesNotMatch(review.detail,/费用还没填齐/);
  assert.match(review.payment,/乙.*待补/);
  assert.doesNotMatch(review.detail,/持平|合计少/);
  assert.doesNotMatch(brief.describe({...sample,priceBasisA:'delivered',portA:'20'}).detail,/甲已含/);
});

test('两家均含费或均需重核时，提示覆盖双方，问答不重复催填',()=>{
  const both={...sample,priceBasisB:'delivered'};
  assert.match(brief.describe(both).detail,/甲、乙.*已含/);
  assert.match(brief.describe(both).payment,/甲、乙.*含费报价.*首付比例/);
  const wait={...sample,priceBasisA:'review',priceBasisB:'review',taxB:''};
  const answer=brief.answer(wait,brief.ask[0]);
  assert.match(answer,/甲、乙.*运保页.*计价范围/);
  assert.match(answer,/乙还需核对另列税款/);
  assert.equal(answer.split('运保页').length,2);
  assert.doesNotMatch(brief.describe(wait).payment,/预计两家首笔货款相同|22,320/);
});

test('现金、加急和逾期只读已确认结果，复核时不沿用旧合计与旧首付',()=>{
  const cash={kind:'cash',funds:'23000'},rush={kind:'expedite',side:'A',fee:'300',days:'19'},late={kind:'late',daily:'40'};
  assert.equal(trial.calculate(sample,cash).A.remaining,68000);
  assert.equal(trial.calculate(sample,rush).A.total,7630000);
  assert.equal(trial.calculate(sample,late).A.total,7608000);
  const pending={...sample,...zeros,priceBasisA:'review'};
  assert.equal(trial.calculate(pending,cash).A.remaining,null);
  assert.equal(trial.calculate(pending,rush).ok,false);
  assert.equal(trial.calculate(pending,late).ok,false);
});
