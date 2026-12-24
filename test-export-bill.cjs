'use strict';
const assert=require('node:assert/strict');
const {bill,draft}=require('./trade-correspondence.js');
const raw=Object.freeze({currency:'EUR',fx:'7.8',qty:'600',unit:'只',price:'20',goods:'75800',common:'1000',feeA:'4400',daysA:'16',deadline:'20',deposit:'20'});
const input=Object.freeze({billing:'box',perBox:'20',boxes:'30',offer:'400'});
const test=(patch={},order={})=>bill({...raw,...order},{...input,...patch});
const box=test(),each=test({billing:'unit',offer:'20'}),lot=test({billing:'lot',offer:'12000'});
for(const v of [box,each,lot]){
  assert.ok(v.ok,v.error);
  assert.equal(v.total,'12000.00');
  assert.equal(v.perItem,'20.00');
  assert.equal(v.result.revenue,'93600.00');
  assert.equal(v.result.options[0].profit,'12400.00');
  assert.equal(v.result.advance,'18720.00');
}
assert.equal(box.qty,'30');assert.equal(box.unit,'箱');
assert.equal(box.raw.qty,'30');assert.equal(raw.price,'20');
assert.equal(lot.qty,'1');assert.equal(lot.unit,'批');
assert.equal(each.qty,'600');assert.equal(each.unit,'只');
assert.equal(test({boxes:''}).qty,'30');
assert.equal(test({boxes:'1',perBox:'600'}).qty,'1');
assert.equal(test({offer:'400.01'}).perItem,null);
assert.equal(test({billing:'lot',offer:'12000.01'}).total,'12000.01');
assert.equal(test({billing:'lot',offer:'12000.01'}).perItem,null);
assert.equal(test({perBox:'0.125',boxes:'8'}, {qty:'1',unit:'吨'}).total,'3200.00');
assert.equal(test({}, {fx:''}).result.revenue,null);
assert.equal(test({offer:''}).total,null);
assert.match(test({}, {qty:'610'}).error,/尾箱/);
for(const perBox of ['','-20','-0','0','2.1111','2,0','1e1','2x','0.0','-1','1'.repeat(32)]){
  assert.equal(test({perBox}).ok,false,perBox);
}
for(const boxes of ['0','31','2a','-30','30.5','0.1','3,0'])assert.equal(test({boxes}).ok,false,boxes);
for(const offer of ['0','1e3','100.111','-10','abc','19.00元','0.001','100,00'])assert.equal(test({offer}).ok,false,offer);
for(const patch of [{unit:''},{qty:'0'},{qty:'1,20'},{currency:'X'},{unit:'只\n私密内容'},{qty:''}])assert.equal(test({},patch).ok,false);
assert.equal(test({billing:'unknown'}).ok,false);
assert.equal(test({perBox:'0.001',boxes:''},{qty:'999999999999'}).ok,false);
const letter={...input,kind:'customer',lang:'zh',item:'球阀',place:'裕廊仓',start:'收到预付款',until:'2033-01-02',via:'A',basis:'送仓',payment:'尾款交货后付'};
const send=(input={},order={})=>draft({...letter,...input},{...raw,...order},'2026-12-15');
for(const lang of ['zh','en']){
  const x=send({lang});
  assert.ok(x.ready,x.warning);
  assert.match(x.preview,/EUR 12,000\.00/);
  assert.match(x.preview,/30 (?:箱|cartons)/);
  assert.match(x.preview,/20 只/);
  assert.doesNotMatch(x.preview,/75800|93,600|毛利|成本|12,400|240,000/);
  assert.match(send({lang,billing:'lot',offer:'12000.01'}).preview,/EUR 12,000\.01/);
  assert.equal(send({lang},{qty:'610'}).ready,false);
  assert.equal(send({lang,boxes:'31'}).preview,'');
  assert.match(send({lang,offer:'10'}).warning,/亏损/);
  const courier=send({kind:'carrier',lang,origin:'工厂',pack:'30 cartons',perBox:'invalid',boxes:'1'});
  assert.ok(courier.ready);assert.doesNotMatch(courier.preview,/400|12000|EUR|付款|送仓/);
}
for(const [unit,meaning] of [['只','pcs'],['件','pcs'],['个','pcs'],['公斤','kg'],['米','m'],['桶','桶'],['pc','pc']]){
  const text=send({lang:'en',unitStyle:'en'},{unit}).preview;
  assert.ok(text.includes('600 '+meaning+' (30 cartons × 20 '+meaning+')'),text);
  assert.match(text,/EUR 400\.00 \/ carton/);
  const single=send({lang:'en',unitStyle:'en',billing:'unit',offer:'20'},{unit}).preview;
  assert.ok(single.includes('EUR 20.00 / '+meaning));
  assert.ok(single.includes('Total EUR 12,000.00'));
  assert.ok(send({lang:'en',unitStyle:'raw'},{unit}).preview.includes('600 '+unit));
  assert.ok(send({lang:'zh',unitStyle:'en'},{unit}).preview.includes('600 '+unit));
  assert.ok(send({kind:'carrier',lang:'en',unitStyle:'en',origin:'Origin'},{unit}).preview.includes('600 '+meaning));
}
for(let n=1;n<51;n++)for(const size of [1,2,7,24,1000]){
  const r=test({perBox:String(size),boxes:String(n),offer:'400.01'},{qty:String(size*n)});
  assert.equal(r.total,(n*400.01).toFixed(2));
  assert.equal(test({perBox:String(size),boxes:String(n+1)},{qty:String(size*n)}).ok,false);
}
console.log('出口计价单位、精确换算与中英文草稿通过，含 250 组装箱量和错误反例。');
