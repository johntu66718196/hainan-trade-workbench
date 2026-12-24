'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const store=require('./import-offers-store.js');
const {currencies,calculate}=require('./document-quote.js');
assert.equal(globalThis.HainanImportOffersStore,store);

const key='hainan_trade_desk_v16', previous='hainan_trade_desk_v11';
const sample=Object.freeze({
  item:'6205-2RS 密封轴承',qty:'1200',unit:'套',place:'海口工厂收货区',deadline:'20',common:'600',scope:'same',
  labelA:'横滨交运',currencyA:'JPY',priceA:'1100',fxA:'0.047',freightA:'7200',insuranceA:'360',
  portA:'1200',truckA:'1500',taxA:'2100',daysA:'18',advanceA:'30',
  labelB:'含运保至洋浦',currencyB:'USD',priceB:'8',fxB:'7.10',freightB:'0',insuranceB:'0',
  portB:'900',truckB:'1600',taxB:'2600',daysB:'22',advanceB:'100'
});
function fixture(){
  return {version:'1.6',active:'另单',extra:{keep:true},orders:[
    {id:'本单',checks:{salesFlow:'mainland'},voyage:{flow:'export',lineDrafts:'原单据'},
      updated:'原时间',sale:'123',materials:[{amount:'45'}],exportQuote:{price:'99'},history:['PRIVATE']},
    {id:'另单',voyage:{flow:'mainland'},importOffers:{priceA:'88'}},
    {id:'出口',checks:{salesFlow:'export'},voyage:{flow:'mainland'}}
  ]};
}
const data=new Map();
const save=book=>data.set(key,JSON.stringify(book));
const latest=()=>JSON.parse(data.get(key));
const raw=()=>latest().orders.find(o=>o.id==='本单').importOffers;
function page(){
  const context=vm.createContext({localStorage});
  for(const file of ['./document-quote.js','./import-offers-store.js']){
    vm.runInContext(fs.readFileSync(require.resolve(file),'utf8'),context);
  }
  return context.HainanImportOffersStore;
}
function success(result){
  assert.equal(result.ok,true,result.error);
  assert.equal(result.error,'');
  return result.raw;
}
function failed(result,reason){
  assert.equal(result.ok,false);
  assert.deepEqual(Object.keys(result.raw),[]);
  assert.match(result.error,reason);
  assert.doesNotMatch(result.error,/PRIVATE|原单据/);
}
const write=(patch,expected={})=>store.write('本单',patch,{expected});
let passed=0;
function check(label,run){
  data.clear();
  save(fixture());
  globalThis.localStorage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
  run();
  console.log('通过',++passed,label);
}

check('旧单初读为空且不落盘，轴承两家报价原样读回，单据金额不含后段费用和税',()=>{
  const before=data.get(key);
  const expected=Object.freeze(success(store.read('本单')));
  assert.deepEqual(expected,{});
  assert.equal(data.get(key),before);
  assert.equal(store.validate(sample),'');
  assert.deepEqual(success(write(sample,expected)),sample);
  const book=fixture();
  book.orders[0].importOffers=sample;
  assert.deepEqual(latest(),book);
  const saved=success(store.read('本单'));
  assert.deepEqual(saved,sample);
  const amounts=['A','B'].map(side=>calculate('imported',{
    mode:'unit',quantity:saved.qty,unitPrice:saved['price'+side],currency:saved['currency'+side],exchange:saved['fx'+side],
    freightStatus:'extra',freightAmount:saved['freight'+side],freightCurrency:'CNY',
    insuranceStatus:'extra',insuranceAmount:saved['insurance'+side],insuranceCurrency:'CNY'
  }));
  assert.deepEqual(amounts,[6960000n,6816000n]);
  saved.qty='999';
  assert.equal(raw().qty,'1200');
});

check('空白与零分开，精度、长度和首付边界按原字符串保存',()=>{
  const limit={qty:'0.000001',unit:'件'.repeat(12),item:'字'.repeat(80),place:'点'.repeat(80),
    deadline:'99999',daysA:'0',daysB:'22',common:'999999999999.99',advanceA:'100.00',advanceB:'0.00',
    labelA:'甲'.repeat(36),priceA:'999999999999.999999',currencyA:'CAD',fxA:'0.000001',scope:'different',
    freightA:'0',insuranceA:'',portA:'0.00',taxB:'',truckB:'0',currencyB:'',labelB:'<b>乙</b>'};
  assert.deepEqual(success(write(limit)),limit);
  const clear={qty:'',scope:'',deadline:'',common:'',advanceA:'',taxB:'0',daysB:'',priceA:'',fxA:''};
  assert.deepEqual(success(write(clear,limit)),{...limit,...clear});
  for(const code of Object.keys(currencies))assert.equal(store.validate({currencyA:code,currencyB:code}),'',code);
});

check('拒绝非法枚举、类型、负数、精度或整数位超限，整组不部分保存',()=>{
  const before=data.get(key);
  const invalid=[{scope:'unknown'},{scope:' same '},{currencyA:'usd'},{currencyB:'XYZ'},{fxA:'1'},
    {currencyA:'CNY',fxA:'1'},{currencyB:'USD',fxB:'0'},{currencyB:'USD',fxB:'7.1234567'},
    {qty:'0'},{qty:'1.0000001'},{qty:1},{priceA:'0.000000'},{priceB:'1.2e2'},{priceA:'-10'},
    {deadline:'100000'},{daysA:'1.1'},{daysB:'-1'},{daysB:'100000'},{advanceA:'100.01'},{advanceB:'2.333'},
    {taxA:'1.001'},{portB:'-0.01'},{truckA:'NaN'},{freightA:'1,2'},{insuranceB:'1234567890123'},
    {common:'1e3'},{labelB:'名'.repeat(37)},{unit:'箱'.repeat(13)},{item:'字'.repeat(81)},
    {place:'址'.repeat(81)},{taxB:null},{labelA:['甲']},{daysA:false},{tax:'1'},{other:'PRIVATE'}];
  for(const patch of invalid){
    assert.match(store.validate(patch),/[\u3400-\u9fff]/,JSON.stringify(patch));
    failed(write({freightB:'1',...patch}),/[\u3400-\u9fff]/);
    assert.equal(data.get(key),before);
  }
});

check('原型键、继承字段和非常规对象不能进入补丁或核对依据',()=>{
  const before=data.get(key);
  const suspicious=JSON.parse('{"__proto__":{"polluted":"PRIVATE"},"priceA":"5"}');
  const inherited=Object.assign(Object.create({qty:'2'}),{priceA:'2'});
  const fake=Object.assign(Object.create(Object.assign(Object.create(null),{qty:'2'})),{priceA:'2'});
  const accessor=Object.defineProperty({},'priceA',{enumerable:true,get(){throw Error('PRIVATE');}});
  for(const value of [suspicious,inherited,fake,accessor,{constructor:'PRIVATE'},{prototype:'1'},{toString:'2'},[],null,1,'',new Date()]){
    assert.ok(store.validate(value));
    failed(write(value),/[\u3400-\u9fff]/);
    failed(write({qty:'2'},value),/[\u3400-\u9fff]/);
    assert.equal(data.get(key),before);
  }
  failed(write({}),/保存|填写|字段/);
  failed(store.write('本单',{qty:'2'}),/读取|核对|刷新/);
  failed(store.write('本单',{qty:'2'},Object.create({expected:{}})),/读取|核对|刷新/);
  assert.equal({}.polluted,undefined);
  assert.equal(data.get(key),before);
});

check('必须按唯一编号定位，开场草稿、出口、待核及已改去向均不回退到活动单',()=>{
  const book=fixture();
  book.orders.push({id:'开场',openingDraft:{},voyage:{flow:'mainland'}},{id:'未填'});
  save(book);
  for(const id of [undefined,null,{},0,'',' ','本单 ','缺单','开场','未填','出口']){
    failed(store.read(id),/编号|测算|内地|去向|草稿/);
    failed(store.write(id,{qty:'100'},{expected:{}}),/编号|测算|内地|去向|草稿/);
    assert.deepEqual(latest(),book);
  }
  book.orders[0].voyage.flow='mainland';
  for(const flow of ['island','unknown','export',false,null,0]){
    book.orders[0].checks.salesFlow=flow;
    save(book);
    failed(write({qty:'100'}),/去向|内地/);
    assert.deepEqual(latest(),book);
  }
  book.orders[0].checks.salesFlow='';
  save(book);
  assert.deepEqual(success(store.read('本单')),{});
  book.orders.push({...book.orders[0]});
  save(book);
  failed(write({qty:'100'}),/重复|编号/);
  assert.deepEqual(latest(),book);
});

check('损坏的已存字段、订单簿、仅旧版记录均原样保留',()=>{
  const previousBook=JSON.stringify(fixture());
  data.set(previous,previousBook);
  const invalid=[null,'PRIVATE',[],{qty:2},{common:'-1'},{scope:'wrong'},{fxA:'1'},
    {priceB:'0'},{currencyA:'NOT'},{deadline:'123456'},JSON.parse('{"__proto__":{"taxA":"1"}}')];
  for(const text of [null,'{bad','null','{}','{"orders":[null]}','{"orders":[{"id":0}]}',
    ...invalid.map(importOffers=>JSON.stringify({orders:[{...fixture().orders[0],importOffers}]}))]){
    data.set(key,text);
    failed(store.read('本单'),/[\u3400-\u9fff]/);
    failed(write({qty:'1'}),/[\u3400-\u9fff]/);
    assert.equal(data.get(key),text);
    assert.equal(data.get(previous),previousBook);
  }
});

check('两个页面分改甲、乙，异号及未知字段、最新活动单与原有单据均保留',()=>{
  const a=page(), b=page();
  const seenA=success(a.read('本单')), seenB=success(b.read('本单'));
  success(a.write('本单',{priceA:'1100'},{expected:seenA}));
  const book=latest(), order=book.orders[0];
  order.importOffers.future={private:'PRIVATE'};
  order.voyage.lineDrafts='另一页的单据';
  book.active='出口';
  book.orders.reverse();
  save(book);
  const merged=success(b.write('本单',{priceB:'8'},{expected:seenB}));
  assert.deepEqual({...merged},{priceA:'1100',priceB:'8'});
  order.importOffers.priceB='8';
  assert.deepEqual(latest(),book);
  const other=success(a.read('另单'));
  success(a.write('另单',{priceA:'89'},{expected:other}));
  book.orders[1].importOffers.priceA='89';
  assert.deepEqual(latest(),book);
});

check('相同栏冲突拒绝整组，空白、零和曾经未填写也参与核对，重读后可改',()=>{
  const a=page(), b=page();
  const prior=success(a.read('本单'));
  const first=success(b.write('本单',{freightB:'0',scope:'same'},{expected:{}}));
  failed(a.write('本单',{freightB:'',taxA:'10'},{expected:prior}),/另一页|更新|核对/);
  assert.deepEqual(raw(),{freightB:'0',scope:'same'});
  const current=success(a.read('本单'));
  success(a.write('本单',{freightB:'',scope:'different'},{expected:current}));
  failed(b.write('本单',{freightB:'360'},{expected:first}),/另一页|更新|核对/);
  failed(b.write('本单',{scope:''},{expected:first}),/另一页|更新|核对/);
  assert.deepEqual(raw(),{freightB:'',scope:'different'});
});

check('逐一覆盖全部 29 栏的旧读数冲突，无一回退或覆盖',()=>{
  const revised={item:'新规格',qty:'1201',unit:'件',place:'新地点',deadline:'21',common:'0',scope:'different',
    labelA:'甲改',currencyA:'EUR',priceA:'1101',fxA:'0.046',freightA:'1',insuranceA:'1',
    portA:'1',truckA:'1',taxA:'1',daysA:'19',advanceA:'31',
    labelB:'乙改',currencyB:'GBP',priceB:'9',fxB:'7.20',freightB:'1',insuranceB:'1',
    portB:'1',truckB:'1',taxB:'1',daysB:'23',advanceB:'99'};
  assert.equal(Object.keys(revised).length,29);
  for(const [name,value] of Object.entries(revised)){
    const book=fixture();
    book.orders[0].importOffers={...sample,[name]:value};
    save(book);
    failed(write({[name]:sample[name]},sample),/更新|核对|另一页/);
    assert.deepEqual(latest(),book,name);
  }
});

check('两家独立切币，只清本方汇率，旧页不能用旧币种填单价、填汇率或清空',()=>{
  const initial=success(write(sample));
  let writes=0;
  localStorage.setItem=(k,v)=>{writes++;data.set(k,v);};
  assert.deepEqual(success(write({currencyA:'JPY'},initial)),sample);
  assert.equal(writes,0);
  const changed=success(write(Object.freeze({currencyA:'EUR'}),initial));
  assert.deepEqual(changed,{...sample,currencyA:'EUR',fxA:''});
  assert.equal(writes,1);
  for(const patch of [{fxA:'0.048'},{fxA:''},{priceA:'2'},{currencyA:'CNY'},{fxA:'7',daysB:'0'}]){
    failed(write(patch,initial),/币种|核对|更新/);
  }
  assert.equal(writes,1);
  assert.deepEqual(success(write({fxB:'7.20'},initial)),{...changed,fxB:'7.20'});
  const eur=success(write({fxA:'7.10'},changed));
  failed(write({currencyA:'GBP'},changed),/汇率|更新|核对/);
  assert.equal(raw().fxA,'7.10');
  assert.deepEqual(success(write({currencyB:'CNY'},eur)),{...eur,currencyB:'CNY',fxB:''});
  assert.equal(raw().fxA,'7.10');
  assert.equal(initial.fxA,'0.047');
});

check('即使切币前后汇率都为空也要核对所见币种，人民币不得存入外币汇率',()=>{
  const yen=success(write({currencyA:'JPY'}));
  const usd=success(write({currencyA:'USD'},yen));
  failed(write({fxA:'0.04'},yen),/币种|核对/);
  failed(write({currencyA:'EUR',fxA:'7.20'},usd),/币种|汇率/);
  const cny=success(write({currencyA:''},usd));
  failed(write({fxA:'7.10'},cny),/币种|人民币/);
  assert.deepEqual(raw(),{currencyA:'',fxA:''});
});

check('临写前重新核对，另一页改同栏、换币、改去向或删除本单时不重放',()=>{
  for(const edit of ['same','currency','flow','missing','other']){
    const book=fixture();
    book.orders[0].importOffers={...sample};
    save(book);
    let reads=0;
    localStorage.getItem=k=>{
      if(k===key&&++reads===2){
        const order=book.orders[0];
        if(edit==='same')order.importOffers.fxA='0.050';
        if(edit==='currency')order.importOffers.currencyA='USD';
        if(edit==='flow')order.checks.salesFlow='island';
        if(edit==='missing')book.orders=book.orders.slice(1);
        if(edit==='other')order.importOffers.daysB='16';
        save(book);
      }
      return data.get(k)??null;
    };
    const result=write({fxA:'0.048'},sample);
    if(edit==='other'){
      book.orders[0].importOffers.fxA='0.048';
      assert.deepEqual(success(result),book.orders[0].importOffers);
    }else failed(result,/核对|去向|内地|找不到|编号|更新|币种/);
    assert.deepEqual(latest(),book);
  }
});

check('连续变更时有界退出，写后同栏变更不重试，异栏变更返回最新值',()=>{
  let reads=0;
  localStorage.getItem=k=>{
    const book=latest();
    book.orders[0].updated=String(++reads);
    if(reads>20)throw Error('读取次数异常');
    save(book);
    return data.get(k);
  };
  failed(write({priceB:'81'}),/更新|冲突|其他页面/);
  assert.equal(raw(),undefined);
  localStorage.getItem=k=>data.get(k)??null;
  let writes=0;
  localStorage.setItem=(k,v)=>{
    const book=JSON.parse(v);
    book.orders[0].importOffers.priceB=writes===0?'88':'89';
    writes++;
    save(book);
  };
  failed(write({priceB:'82'}),/保存|更新|核对/);
  assert.equal(writes,1);
  assert.deepEqual(success(write({priceA:'8'})),{priceA:'8',priceB:'89'});
});

check('禁用读取、空间不足、静默丢写或币种表未就绪均有提示',()=>{
  const before=data.get(key), original=localStorage;
  const error=()=>{throw Error('PRIVATE');};
  globalThis.localStorage={getItem:error,setItem:error};
  failed(store.read('本单'),/读取|浏览器/);
  failed(write({qty:'1'}),/读取|浏览器/);
  for(const setItem of [error,()=>{}]){
    globalThis.localStorage={...original,setItem};
    failed(write({qty:'1'}),/保存|核对/);
  }
  const context=vm.createContext({localStorage:original});
  vm.runInContext(fs.readFileSync(require.resolve('./import-offers-store.js'),'utf8'),context);
  failed(context.HainanImportOffersStore.write('本单',{currencyB:'USD'},{expected:{}}),/币种|刷新|加载/);
  Object.defineProperty(context,'localStorage',{get:error});
  failed(context.HainanImportOffersStore.read('本单'),/读取|浏览器/);
  assert.equal(data.get(key),before);
});
check('静默丢写显式空值或默认人民币时也不能报成功',()=>{
  localStorage.setItem=()=>{};
  failed(write({taxA:''}),/保存|核对/);
  failed(write({currencyB:'CNY'}),/保存|核对/);
  assert.equal(raw(),undefined);
});

check('另一页刚重报原币价格，旧页不能直接改写该报价的计价币种',()=>{
  const expected=success(write(sample));
  const revised=success(write({priceB:'8.55'},expected));
  failed(write({currencyB:'EUR'},expected),/币种|核对/);
  assert.deepEqual(raw(),revised);
  const updated=success(write({currencyB:'EUR'},revised));
  assert.deepEqual(updated,{...revised,currencyB:'EUR',fxB:''});
});
const basisChanges={item:'6206-2RS 密封轴承',qty:'2400',unit:'箱',place:'三亚收货区'};
check('首次可整组确认，已确认后四项任一改值或清空都在同一次写入中取消确认',()=>{
  const writes=[];
  localStorage.setItem=(k,v)=>{
    writes.push(JSON.parse(v).orders[0].importOffers);
    data.set(k,v);
  };
  for(const [name,value] of Object.entries(basisChanges)){
    for(const next of [value,'']){
      save(fixture());
      const confirmed=success(write(sample));
      assert.deepEqual(confirmed,sample);
      const count=writes.length;
      const expected={...sample,[name]:next,scope:''};
      assert.deepEqual(success(write(Object.freeze({[name]:next}),confirmed)),expected);
      assert.deepEqual(writes.slice(count),[expected]);
      assert.deepEqual(raw(),expected);
    }
  }
});

check('未改动范围和单独改费用或期限均保留确认，范围已不同也不覆盖用户选择',()=>{
  const initial=success(write(sample));
  for(const name of Object.keys(basisChanges)){
    assert.deepEqual(success(write({[name]:sample[name]},initial)),sample);
  }
  const extra={deadline:'15',common:'1200',priceA:'1120',daysB:'19',advanceA:'31'};
  const changed=success(write(extra,initial));
  assert.deepEqual(changed,{...sample,...extra});
  const different=success(write({scope:'different'},changed));
  assert.deepEqual(success(write({place:basisChanges.place},different)),{...different,place:basisChanges.place});
});

check('另一页改了任一范围依据，即使确认栏仍为空，旧页也不得确认或夹带价格',()=>{
  const a=page(),b=page();
  for(const [name,value] of Object.entries(basisChanges)){
    save(fixture());
    const before=success(a.write('本单',{...sample,scope:''},{expected:{}}));
    const current=success(b.write('本单',{[name]:value},{expected:success(b.read('本单'))}));
    const stable=data.get(key);
    failed(a.write('本单',{scope:'same',priceA:'12'},{expected:before}),/范围|核对/);
    assert.equal(data.get(key),stable);
    assert.deepEqual(success(write({scope:'same'},current)),{...current,scope:'same'});
    failed(a.write('本单',{scope:'same'},{expected:sample}),/范围|核对/);
  }
});

check('报价已确认后，改数量夹带旧确认仍须清空，重新核对后才可再确认',()=>{
  const first=success(write(sample));
  const updated=success(write({qty:'2400',scope:'same'},first));
  assert.deepEqual(updated,{...sample,qty:'2400',scope:''});
  assert.equal(success(write({scope:'same'},updated)).scope,'same');
});

check('保存前另一页刚确认或改地点，重试时依最新记录取消确认或拒绝过期确认',()=>{
  const pending={...sample,scope:''};
  for(const action of ['confirm','move']){
    const book=fixture();
    book.orders[0].importOffers={...pending};
    save(book);
    let reads=0;
    localStorage.getItem=k=>{
      if(k===key&&++reads===2){
        if(action==='confirm')book.orders[0].importOffers.scope='same';
        else book.orders[0].importOffers.place=basisChanges.place;
        save(book);
      }
      return data.get(k)??null;
    };
    if(action==='confirm'){
      assert.deepEqual(success(write({unit:'箱'},pending)),{...pending,unit:'箱'});
    }else{
      failed(write({scope:'same'},pending),/范围|核对/);
      assert.deepEqual(latest(),book);
    }
  }
});

check('保存后若只写入数量而未清空范围，回执不得报成功',()=>{
  const first=success(write(sample));
  localStorage.setItem=(k,v)=>{
    const book=JSON.parse(v);
    book.orders[0].importOffers.scope='same';
    save(book);
  };
  failed(write({qty:'2400'},first),/保存|核对/);
});
console.log('进口双报价本机存储通过',passed,'项');
