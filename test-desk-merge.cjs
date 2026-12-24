'use strict';
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const {merge}=require('./desk-merge.js');
const copy=value=>JSON.parse(JSON.stringify(value));
const sample=()=>({version:'1.6',active:'A',orders:[
  {id:'A',company:'虚构甲',sale:'50',materials:[],checks:{filing:'unknown'},updated:'2026-12-15T01:00:00.000Z',
    voyage:{exportMemo:'待核对',quoteCommonCost:'',lineDrafts:'{}',quoteModes:'{}'}},
  {id:'B',company:'虚构乙',materials:[{kind:'domestic',name:'零件',amount:'0'}]}
],extension:{old:true}});
let count=0;
function test(label,run){
  run();
  console.log('PASS',++count,label);
}
function frozen(value){
  if(value&&typeof value==='object')Object.values(value).forEach(frozen);
  return Object.freeze(value);
}
function success(base,local,latest){
  const inputs=[base,local,latest].map(frozen);
  const before=JSON.stringify(inputs);
  const {ok,book,error}=merge(...inputs);
  assert.equal(ok,true,error);
  assert.equal(error,'');
  assert.equal(JSON.stringify(inputs),before);
  assert.deepEqual(copy(book),book);
  return book;
}
function reject(...inputs){
  const {ok,book,error}=merge(...inputs);
  assert.equal(ok,false);
  assert.equal(book,null);
  assert.match(error,/[\u4e00-\u9fa5].*刷新.*核对/);
  assert.doesNotMatch(error,/私密资料/);
}

test('专业台只改公司名，保留整笔报价、备忘、共同成本、另一单与簿扩展',()=>{
  const base=sample(),local=sample(),latest=sample();
  local.orders[0].company='虚构甲修改';
  Object.assign(latest.orders[0],{exportQuote:{price:'120',feeA:'3000',currency:'EUR',fx:'7.80'}});
  Object.assign(latest.orders[0].voyage,{exportMemo:'已核对',quoteCommonCost:'580'});
  latest.orders[1].importOffers={currencyA:'JPY',priceA:'640',fxA:'0.048'};
  latest.orders.push({id:'C',product:'虚构新订单'});
  latest.extension.record='并行修改';
  const expected=copy(latest);
  expected.orders[0].company='虚构甲修改';
  const output=success(base,local,latest);
  assert.deepEqual(output,expected);
  output.orders[1].materials[0].amount='1';
  assert.equal(latest.orders[1].materials[0].amount,'0');
  assert.deepEqual(success(base,latest,local),expected);
});

test('同单不同子键、同值双改、未知扩展、时间戳与键序',()=>{
  const base=sample(),local=sample(),latest=sample();
  Object.assign(local.orders[0],{checks:{filing:'yes'},future:{x:0},updated:'2026-12-15T02:00:00Z'});
  Object.assign(latest.orders[0],{checks:{filing:'yes',process:'no'},future:{y:null},updated:'2026-12-15T03:00:00Z'});
  local.orders[0].voyage=Object.fromEntries(Object.entries(local.orders[0].voyage).reverse());
  local.orders[0].voyage.exportMemo='手工备忘';
  latest.orders[0].voyage.quoteCommonCost='0';
  local.extension.a='本页';
  latest.extension.b='另一页';
  const out=success(base,local,latest);
  assert.deepEqual(out.orders[0],{...latest.orders[0],future:{x:0,y:null},voyage:{...latest.orders[0].voyage,exportMemo:'手工备忘'}});
  assert.deepEqual(out.extension,{old:true,a:'本页',b:'另一页'});
});

test('明确清空和删除字段保留，0、空串、空格、null、false 不互换',()=>{
  for(const value of [0,'0','',' ',null,false]){
    const base=sample(),local=sample(),latest=sample();
    local.orders[0].sale=value;
    local.orders[0].voyage.exportMemo='';
    delete local.extension.old;
    latest.orders[0].company='另一页编辑';
    latest.extension.b=1;
    const out=success(base,local,latest);
    assert.equal(out.orders[0].sale,value);
    assert.equal(out.orders[0].voyage.exportMemo,'');
    assert.deepEqual(out.extension,{b:1});
  }
  const local=sample(),latest=sample();
  local.orders[0].sale=0;
  for(const other of ['0','',' ',null,false]){
    latest.orders[0].sale=other;
    reject(sample(),local,latest);
  }
  delete local.orders[0].sale;
  reject(sample(),local,latest);
});

test('已采用的进口单据、试算、问卷和对应料件行完整保留，两个明细类别并存',()=>{
  const base=sample(),local=sample(),latest=sample();
  const original={kind:'import',voyageAggregate:'import',amount:'123.40'};
  const row={documentVersion:1,price:'123.40',qty:'1',name:'进口件'};
  const saleRow={price:'50',qty:'1'};
  Object.assign(latest.orders[0],{materials:[original],draftComposer:{dutyTrial:{value:'123.40',rate:'6'}},
    importOffers:{priceA:'123.40',currencyA:'CNY'}});
  Object.assign(latest.orders[0].voyage,{imported:'123.40',lineDrafts:JSON.stringify({imported:[row]}),quoteModes:'{"imported":"lines"}'});
  local.orders[0].checks.filing='yes';
  const same=success(base,copy(local),copy(latest)).orders[0];
  assert.deepEqual(same,{...latest.orders[0],checks:{filing:'yes'}});
  Object.assign(local.orders[0].voyage,{sale:'50',lineDrafts:JSON.stringify({sale:[saleRow]}),quoteModes:'{"sale":"lines"}'});
  const out=success(base,local,latest).orders[0];
  assert.deepEqual(out.materials,[original]);
  assert.deepEqual(out.importOffers,latest.orders[0].importOffers);
  assert.deepEqual(out.draftComposer,latest.orders[0].draftComposer);
  assert.equal(out.voyage.imported,'123.40');
  assert.deepEqual(JSON.parse(out.voyage.lineDrafts),{imported:[row],sale:[saleRow]});
  assert.deepEqual(JSON.parse(out.voyage.quoteModes),{imported:'lines',sale:'lines'});
});

test('按编号核对新增、切单及重排，禁止重复、删单和冲突重排',()=>{
  const base=sample(),local=sample(),latest=sample();
  local.orders.unshift({id:'L1'},{id:'L2'});
  local.active='L1';
  latest.orders.splice(1,0,{id:'R'});
  latest.orders.push({id:'R2'});
  assert.deepEqual(success(base,local,latest),{...base,active:'L1',orders:[...local.orders.slice(0,2),...latest.orders]});
  const swapped=sample();
  swapped.orders.reverse();
  swapped.orders[0].company='改乙';
  const edit=sample();
  edit.orders[0].company='改甲';
  assert.deepEqual(success(base,edit,swapped).orders.map(o=>o.company),['改乙','改甲']);
  reject(base,local,copy(local));
  reject(base,sample(),{...base,orders:[base.orders[0]]});
  reject(base,{...base,orders:[base.orders[0]]},sample());
  const three={...base,orders:[...base.orders,{id:'C'}]};
  const [a,b,c]=three.orders;
  reject(three,{...three,orders:[b,a,c]},{...three,orders:[a,c,b]});
  const moved={...three,orders:[c,a,b]},inserted={...three,orders:[a,{id:'X'},b,c]};
  assert.deepEqual(success(three,moved,inserted).orders.map(o=>o.id),['C','A','X','B']);
  reject(three,{...three,orders:[b,a,c]},inserted);
  reject(three,{...three,active:'B'},{...three,active:'C'});
  const empty={version:'1.6',active:'',orders:[]};
  assert.deepEqual(success(empty,base,empty),base);
});

test('同字段、无法对齐的材料与单据行、跨页拆分金额与明细、币种依据冲突均拒绝',()=>{
  for(const [left,right] of [
    [{company:'私密资料'},{company:'另一页'}],
    [{exportQuote:{price:'18'}},{exportQuote:{price:'19'}}],
    [{materials:[{amount:'10'}]},{materials:[{amount:'11'}]}],
    [{voyage:{lineDrafts:'{"sale":[{"qty":"1"}]}'}},{voyage:{lineDrafts:'{"sale":[{"qty":"2"}]}'}}],
    [{voyage:{imported:'120'}},{voyage:{lineDrafts:'{"imported":[{"price":"130"}]}'}}],
    [{sale:'42'},{voyage:{lineDrafts:'{"sale":[{"price":"50"}]}'}}],
    [{materials:[{voyageAggregate:'import',amount:'50'}]},{voyage:{imported:'40'}}],
    [{draftComposer:{dutyTrial:{value:'50'}}},{voyage:{imported:'40'}}],
    [{exportQuote:{currency:'EUR'}},{exportQuote:{fx:'7.2'}}],
    [{importOffers:{currencyA:'USD'}},{importOffers:{priceA:'200'}}],
    [{voyage:{exportMemo:'{"x":1}'}},{voyage:{exportMemo:'{"y":1}'}}],
    [{updated:'非法时间'},{updated:'另一时间'}]
  ]){
    const base=sample(),local=sample(),latest=sample();
    Object.assign(local.orders[0],left);
    Object.assign(latest.orders[0],right);
    const input=[base,local,latest].map(frozen);
    const before=JSON.stringify(input);
    reject(...input);
    assert.equal(JSON.stringify(input),before);
  }
});

test('非法簿、异常编号、非 JSON、访问器及原型污染均不得绕过校验',()=>{
  const base=sample();
  const malformed=[
    null,[],{}, {...base,version:null}, {...base,active:'找不到'}, {...base,orders:{}},
    {...base,orders:[base.orders[0],base.orders[0]]},
    ...[null,[],{},{id:''},{id:' '},{id:1},{id:' A '},{id:'B',materials:{}},{id:'B',voyage:[]},
      {id:'B',importOffers:null},{id:'B',exportQuote:'错误'}].map(o=>({...base,orders:[base.orders[0],o]}))
  ];
  const cycle={};cycle.self=cycle;
  let reads=0;
  const getter=Object.defineProperty({},'value',{get(){reads++;return '私密资料';},enumerable:true});
  class CustomArray extends Array {toJSON(){reads++;return ['私密资料'];}}
  for(const x of [cycle,undefined,1n,Symbol(),()=>1,NaN,Infinity,new Date(),Array(1),getter,Object.create({x:1}),
    JSON.parse('{"__proto__":{"polluted":1}}'),{constructor:{prototype:{polluted:1}}},new CustomArray()])malformed.push({...base,x});
  for(const voyage of [{lineDrafts:'{'},{lineDrafts:'{"imported":{}}'},{quoteModes:'[]'},{dutyRows:'{}'}]){
    malformed.push({...base,orders:[{...base.orders[0],voyage},base.orders[1]]});
  }
  for(const value of malformed){
    reject(value,base,base);
    reject(base,value,base);
    reject(base,base,value);
  }
  assert.equal(reads,0);
  assert.equal({}.polluted,undefined);
  const mapped={version:'1.6',active:'__proto__',orders:[{id:'__proto__'},{id:'toString'}]};
  assert.deepEqual(success(mapped,mapped,mapped),mapped);
});

test('主单改报价而另一页改备案时保留双方，兼容字段名与对象原型方法重名',()=>{
  const base=sample(),local=sample(),latest=sample();
  local.orders[0].exportQuote={price:'100',feeA:'0'};
  latest.orders[0].checks.filing='no';
  latest.orders[0].voyage.filingStatus='no';
  latest.orders[0].voyage.quoteCommonCost='500';
  local.extension.toString='样本';
  latest.extension.hasOwnProperty=false;
  const out=success(base,local,latest);
  assert.deepEqual(out.orders[0],{...latest.orders[0],exportQuote:local.orders[0].exportQuote});
  assert.deepEqual(out.extension,{old:true,toString:'样本',hasOwnProperty:false});
});

test('字段缺失、清空和原始值的三方组合均遵守同一规则',()=>{
  const values=[undefined,null,false,true,'',' ','0',0,1,'已核对'];
  function input(value){
    const book=sample();
    if(value!==undefined)book.orders[0].extra=value;
    return book;
  }
  for(const b of values)for(const l of values)for(const r of values){
    const args=[b,l,r].map(input);
    if(l!==b&&r!==b&&l!==r)reject(...args);
    else assert.deepEqual(success(...args),input(l===b?r:l));
  }
});

test('浏览器全局接口由隔离 VM 核对，模块加载及成功失败路径都不读取存储',()=>{
  let reads=0;
  const context=vm.createContext({});
  Object.defineProperty(context,'localStorage',{get(){reads++;throw Error('不可读写');}});
  vm.runInContext('globalThis.window=globalThis;',context);
  vm.runInContext(fs.readFileSync(require.resolve('./desk-merge.js'),'utf8'),context);
  const api=context.window.HainanDeskMerge;
  assert.equal(typeof api.merge,'function');
  const out=api.merge(sample(),sample(),sample());
  assert.equal(out.ok,true,out.error);
  assert.deepEqual(copy(out.book),sample());
  assert.equal(api.merge(sample(),null,sample()).ok,false);
  assert.equal(reads,0);
});
console.log('PASS desk-merge',count,'groups');
