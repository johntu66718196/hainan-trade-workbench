'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {draft}=require('./trade-correspondence.js');
const {pricing}=require('./trade-reply-check.js');

const raw=Object.freeze({currency:'EUR',fx:'7.80',qty:'600',unit:'只',price:'20',goods:'72000',common:'2400',
  target:'12',deadline:'16',feeA:'4200',daysA:'14',scopeA:'partial',feeB:'6900',daysB:'16',scopeB:'full',deposit:'25',funds:'60000'});
const customer=Object.freeze({kind:'customer',via:'B',lang:'zh',item:'不锈钢球阀',place:'新加坡裕廊仓',
  until:'2027-03-03',payment:'预付25%，签收后45天付清',start:'收妥预付款'});
const english=Object.freeze({lang:'en',item:'Stainless steel ball valves',place:'Jurong warehouse',unitStyle:'en',
  payment:'25% advance, balance within 45 days of receipt',start:'advance payment'});
const prices={unit:{offer:'20'},box:{offer:'400',perBox:'20',boxes:'30'},lot:{offer:'12000'}};
function check(billing,basis,ready,change={},order=raw){
  const input=Object.freeze({...customer,billing,...prices[billing],basis,...change});
  const result=draft(input,order,'2027-03-01');
  const message=JSON.stringify({billing,basis,...result});
  assert.equal(result.ready,ready,message);
  if(!ready){
    assert.equal(result.preview,'',message);
    assert.match(result.warning,/计价|单价|单位|装箱量|每箱数量/,message);
    assert.ok(pricing(input,order),message);
    return result.warning;
  }
  assert.equal(pricing(input,order),'',message);
  assert.ok(result.preview.includes(basis),message);
  assert.match(result.preview,/(?:合计|Total) EUR 12,000\.00/,message);
  assert.doesNotMatch(result.preview,/资金|成本|毛利|81,300|93,600|57,900|2,100/);
  return result.preview;
}

// 保留 T 中主动选错分母时输入的价格，不能靠改价让断言通过。
for(const [id,billing,change,basis] of [
  ['guard-high','unit',{offer:'400'},'按箱计价，每箱20只，含送仓'],
  ['same-high','unit',{offer:'400'},'单价按箱计价，每箱20只，含送仓'],
  ['guard-low','box',{offer:'20'},'货物按只计价，每箱20只，含送仓'],
  ['same-low','box',{offer:'20'},'单价按只计价，每箱20只，含送仓'],
  ['guard-English','unit',{...english,offer:'400'},'Price per carton, 20 pcs per carton, shipping included.'],
  ['same-English','unit',{...english,offer:'400'},'Unit price per carton, 20 pcs per carton, shipping included.']
])test('T 冲突不出稿 '+id,()=>check(billing,basis,false,change));

test('T 三种等价报价原句，正文必须保留原分母与原说明',()=>{
  assert.match(check('unit','按只计价，国内运费按箱计价',true),/EUR 20\.00 \/ 只/);
  assert.match(check('box','按箱计价，每箱20只，含送仓',true),/EUR 400\.00 \/ 箱/);
  assert.match(check('lot','按整批计价，含送仓',true),/EUR 12,000\.00 \/ 批/);
  assert.match(check('unit','Unit price per piece, 20 pcs per carton',true,english),/EUR 20\.00 \/ pcs/);
  assert.match(check('box','Unit price per carton, 20 pcs per carton',true,english),/EUR 400\.00 \/ carton/);
  assert.match(check('lot','Unit price per lot, delivery included',true,english),/EUR 12,000\.00 \/ lot/);
});

const expressions={
  unit:['按只计价','单价按只计价','本批货物按只结算','货物单价：按只报价','单价按只',
    '按本单单位计价','单价按本单单位计价','Unit price per piece','Quoted per pc','Goods priced per unit','Unit price: per pcs'],
  box:['按整箱计价','单价按箱报价','商品单价按箱计价','单价按箱','单价 按 箱 计价',
    '货物单价每箱400欧元','每箱单价400欧元','Unit price EUR 400 / carton','Single unit price per carton',
    'Unit price per carton','Product price per box','QUOTED PER CARTON','Goods priced per carton'],
  lot:['按整批计价','单价按批结算','货物按整批回价','单价按整批',
    'Unit price per lot','Price per batch','Goods priced per lot','Product price per lot']
};
for(const selected of Object.keys(prices))test('中英三种说明逐一对照，选择 '+selected,()=>{
  for(const [mode,clauses] of Object.entries(expressions)){
    for(const clause of clauses){
      const en=/^[a-z]/iu.test(clause);
      const text=en?'Delivery included. '+clause+', 20 pcs per carton.':'含送仓；'+clause+'，每箱20只';
      check(selected,text,selected===mode,en?english:{});
    }
  }
});

test('只讲包装、运费或其他费用不能切换货物单价',()=>{
  for(const text of ['货物按箱包装，每箱20只','国内运费按箱计价','包装费单价按箱计价','运费：按箱报价',
    '每箱运费单价已包含','每箱包装单价另计','按箱计价的是运费',
    '包装按箱计价，国内运费单价按箱计价','按箱计价的运费已含','共30箱，每箱装20只，运费按整批报价',
    '20 pieces per carton, 30 cartons','Freight unit price per carton','Domestic shipping priced per box',
    'Packing price per lot','Price per carton for freight','Unit price per carton for shipping only']){
    for(const mode of Object.keys(prices))check(mode,text,true);
  }
  check('unit','Unit price per piece, freight priced per carton',true,english);
  check('unit','运费按箱计价，单价按整批计价',false);
  check('unit','Freight priced per carton. Unit price per lot.',false,english);
  check('box','单价按箱计价，每箱10只',false);
});

test('矛盾及未选定的货物计价说明须核对，不能默认取第一种',()=>{
  for(const basis of ['单价按只或按箱计价','货物按箱计价，单价按只计价','单价按箱还是按只？','单价按箱/整批计价',
    'Unit price per carton or per piece','Unit price per carton / lot','Unit price per piece. Quoted per lot.',
    '单价按箱计价？','Price per carton?','单价按只计价并按箱计价','Unit price per piece (or per carton)']){
    for(const mode of Object.keys(prices))assert.match(check(mode,basis,false),/核对|确认|更正/);
  }
});

test('装箱量、运费分母和一般结算说明不是另一种货物价格',()=>{
  for(const basis of ['单价按只计价（20只/箱）','本批货物单价按只计价（装箱20只/箱）',
    '单价按只计价且运费另按箱计价','Unit price per piece (20 pieces per carton)',
    'Unit price per piece including shipping per carton','Unit price per piece and shipping charged per carton']){
    check('unit',basis,true);
    check('box',basis,false);
  }
  for(const basis of ['货物按箱包装（运费按箱计价）','运费按箱计价，按实际发生额结算','按合同约定结算','按客户要求报价']){
    for(const mode of Object.keys(prices))check(mode,basis,true);
  }
});

test('分隔符后的包装数量与另一种计价单位分开处理',()=>{
  check('box','单价按箱计价 / 每箱20只',true);
  check('box','Unit price per carton / 20 pcs per carton',true,english);
  for(const mode of Object.keys(prices)){
    check(mode,'单价按箱计价，或按只计价',false);
    check(mode,'Unit price per carton, or per piece',false,english);
    check(mode,'货物按托盘计价',false);
  }
});

test('本单本就按箱或按批、英文计件、其他计量单位均以本单为准',()=>{
  for(const [unit,qty,offer,basis,bad] of [
    ['箱','30','400','单价按箱计价','单价按只计价'],['carton','30','400','Price per carton','Unit price per lot'],
    ['批','1','12000','单价按整批计价','按箱计价'],['lot','1','12000','Unit price per lot','Price per piece'],
    ['pcs','600','20','单价按只计价','按批报价'],['套','600','20','产品按套计价','按只计价'],
    ['公斤','600','20','单价按公斤计价','Unit price per piece']
  ]){
    const order=Object.freeze({...raw,unit,qty});
    check('unit',basis,true,{offer},order);
    check('unit',bad,false,{offer},order);
  }
});

test('货代询价独立于客户报价，修正后再预览不沿用旧冲突',()=>{
  const basis='单价按箱计价，每箱20只，含送仓';
  check('unit',basis,false,{offer:'400'});
  const carrier=draft({...customer,kind:'carrier',origin:'海口',pack:'30 箱，每箱20只',basis,offer:'400'},raw,'2027-03-01');
  assert.ok(carrier.ready);
  assert.doesNotMatch(carrier.preview,/EUR|400|预付|按箱计价/);
  check('box',basis,true);
  check('unit',basis,false,{offer:'400'});
  assert.equal(raw.price,'20');
  assert.equal(raw.qty,'600');
});
