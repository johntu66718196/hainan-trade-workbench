'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {sale,purchase}=require('./trade-note.js');
const privateBits=Object.freeze({story:'内部备注MAYBE',contact:'小张13800000002',ref:'银行付款编号',labelA:'账号2222',labelB:'客户李总',id:'客户合同',notes:'needSECRET'});
const I=Object.freeze({...privateBits,item:'6205-2RS 密封轴承 联系小张',qty:'1200',unit:'套',place:'海口收货人',scope:'same',deadline:'20',common:'600',
  currencyA:'JPY',priceA:'1100',fxA:'0.047',freightA:'7200',insuranceA:'360',portA:'1200',truckA:'1500',taxA:'2100',advanceA:'30',daysA:'18',
  currencyB:'USD',priceB:'8',fxB:'7.10',freightB:'0',insuranceB:'0',portB:'900',truckB:'1600',taxB:'2600',advanceB:'100',daysB:'22'});
const T=Object.freeze({...privateBits,currency:'EUR',fx:'7.80',qty:'600',unit:'只',price:'20',goods:'72000',common:'2400',
  target:'12',deadline:'16',feeA:'4200',daysA:'14',scopeA:'partial',feeB:'6900',daysB:'16',scopeB:'full',deposit:'20',funds:'60000'});
const F=Object.freeze({...privateBits,currency:'USD',fx:'7.10',qty:'100',unit:'件',price:'120',goods:'70000',common:'2000',target:'15',
  deadline:'20',feeA:'3000',daysA:'22',feeB:'5000',daysB:'17'});
const date=Object.freeze({ready:'2027-03-05',due:'2027-03-21',point:'acceptance',acceptDays:'2'});
function verified(parts){
  assert.equal(parts.length,4);
  for(const item of parts)assert.ok(item.length&&!/[\n\r]/u.test(item),item);
  const text=parts.join('|').replace(/[,\s]/gu,'');
  assert.doesNotMatch(text,/MAYBE|小张|13800000002|付款编号|2222|李总|客户合同|SECRET|收货人|undefined|NaN|null|同意下单|已批准/);
  return text;
}
test('采购只比较同范围整批，到厂总额和加急假设分开',()=>{
  const original=verified(purchase(I));
  for(const value of ['1200套','75000元','73860元','晚2天','49548元','1140元'])assert.ok(original.includes(value),value);
  const rush=Object.freeze({kind:'expedite',side:'B',fee:'1000',days:'20'});
  // 页面可以先看加急后的差额，内部交付依据还需要供应商报出新的验收日。
  for(const days of ['',undefined])assert.equal(purchase(I,{...rush,days}),null);
  assert.match(verified(purchase(I,{...rush,days:'0'})),/第0天验收/);
  const first=verified(purchase(I,rush));
  for(const value of ['假设','73860元','74860元','140元','1140元','第20天','49548元'])assert.ok(first.includes(value),value);
  const next=verified(purchase(I,{...rush,fee:'1500'}));
  assert.match(next,/贵360元/);
  assert.doesNotMatch(next,/74860/);
  assert.equal(verified(purchase(I)),original);
  assert.match(verified(purchase(I,{kind:'cash',funds:'50000'})),/还差18160元/);
  assert.match(verified(purchase(I,{kind:'late',daily:'600'})),/75060元/);
});
test('缺税与不同交付范围、待重核的含费单均不过度判断',()=>{
  const missing=verified(purchase({...I,taxB:''}));
  assert.match(missing,/71260元/);
  assert.match(missing,/税/);
  assert.doesNotMatch(missing,/73860|便宜|少1140|持平/);
  const other=verified(purchase({...I,scope:'different'}));
  assert.doesNotMatch(other,/49548|1140|便宜|优先[甲乙]|只有甲/);
  assert.match(other,/范围/);
  const bundled={...I,priceBasisA:'delivered',priceA:'62',currencyA:'CNY',fxA:'',freightA:'',insuranceA:'',portA:'',truckA:'',taxA:'1000'};
  assert.match(verified(purchase(bundled)),/76000元/);
  assert.match(verified(purchase(bundled)),/拆分/);
  assert.doesNotMatch(verified(purchase({...bundled,priceBasisA:'review'})),/76000元|75000元|持平/);
  assert.equal(purchase({...I,scope:''},{kind:'expedite',side:'B',fee:'1',days:'20'}),null);
  assert.equal(purchase({item:'询价',qty:'1200',unit:'套'}),null);
});
test('转运单剔除到港价，首款金额不能添加两次',()=>{
  const base=verified(sale(T));
  for(const value of ['600只','EUR20','93600元','81300元','12300元','13.14%','12%','到港','16天','2580元','21300元','60000元','20%'])assert.ok(base.includes(value),value+' / '+base);
  assert.doesNotMatch(base,/14天|78600元|交期宽裕|已收到/);
  const changed=verified(sale({...T,deposit:'25'}));
  assert.match(changed,/余2100元/);
  assert.match(changed,/差21300元/);
  const missing=verified(sale({...T,deposit:''}));
  assert.doesNotMatch(missing,/余2100|差2580|已到账/);
  assert.match(missing,/预付|首款/);
});
test('客户交期只采用本次核对节点，不能把旧的运输余量当成验收余量',()=>{
  const result=verified(sale(F,{calendar:date}));
  for(const value of ['USD120','77000元','9.62%','127.59','2027-03-05','2027-03-21','2027-03-22','2027-03-24','验收','晚3天'])assert.ok(result.includes(value),value+' / '+result);
  assert.doesNotMatch(result,/余3天|提前3天|按期/);
  const bumped=verified(sale({...F,price:'128'},{calendar:date}));
  assert.match(bumped,/15.27%/);
  assert.match(bumped,/晚3天/);
  for(const point of ['included','receipt','shipment']){
    const calendar={ready:date.ready,due:date.due,point};
    if(point==='shipment'){calendar.shipA='2027-03-10';calendar.shipB='2027-03-11';}
    const check=verified(sale(F,{calendar}));
    assert.ok(check.includes({included:'验收',receipt:'签收',shipment:'装运'}[point]));
  }
  const unconfirmed=verified(sale({...F,daysB:''}));
  assert.match(unconfirmed,/交期待核|交付天数待核/);
  assert.equal(sale(F,{calendar:{...date,acceptDays:''}}),null);
  assert.equal(sale({}),null);
});
test('换汇只带这次已核算输入，不套用原报价垫资',()=>{
  const exchange={fixed:'2400',cny:'18720.00',rate:'7.68',fee:'100'};
  const text=verified(sale(T,{exchange}));
  for(const value of ['2400','18720','7.68','100元','11048元','11.95%','未达','假设','1252元'])assert.ok(text.includes(value),value+' / '+text);
  assert.doesNotMatch(text,/2580元|21300元|已收款|已到账/);
  assert.equal(sale(T,{calendar:date,exchange}),null);
  assert.equal(sale(T,{exchange:{...exchange,fee:''}}),null);
  assert.doesNotMatch(verified(sale(T)),/11048元/);
});
test('访客可输入文本不透传，禁止混入两张单或隐藏毛利为负',()=>{
  assert.equal(sale({...T,qty:'-1'}),null);
  assert.equal(purchase({...I,advanceA:'200'}),null);
  const loss=verified(sale({...T,unit:'只\n账号2222',price:'12'}));
  assert.match(loss,/亏损/);
  assert.doesNotMatch(loss,/达到12%|可以承诺/);
  const noFx=verified(sale({...T,fx:''}));
  assert.doesNotMatch(noFx,/93600元|12300元|已达标|差2580元/);
});
