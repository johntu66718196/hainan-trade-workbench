'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const store = require('./export-quote-store.js');
const {evaluate} = require('./export-quote.js');
assert.equal(store, globalThis.HainanExportStore);

const key='hainan_trade_desk_v16', previous='hainan_trade_desk_v11';
const sample={currency:'USD',fx:'7.10',qty:'100',unit:'件',price:'120',goods:'70000',common:'2000',
  target:'15',deadline:'20',labelA:'海运',feeA:'3000',daysA:'22',labelB:'快船',feeB:'5000',daysB:'17'};
function fixture() {
  return {version:'1.6', active:'乙', extra:{retained:true}, orders:[
    {id:'甲', checks:{salesFlow:'export'}, voyage:{flow:'export',exportMemo:'本机备忘'}, updated:'原时间',
      sale:'398', route:{useRates:true}, materials:[{amount:'56'}], history:[{title:'原记录'}]},
    {id:'乙', checks:{salesFlow:'export'}, exportQuote:{currency:'HKD',price:'88'}},
    {id:'丙', checks:{salesFlow:'mainland'}, voyage:{flow:'export'}}
  ]};
}
const data=new Map();
const save=book=>data.set(key,JSON.stringify(book));
const latest=()=>JSON.parse(data.get(key));
const ok=raw=>({ok:true,raw,error:''});
function failed(result,reason) {
  assert.equal(result.ok,false);
  assert.deepEqual(result.raw,{});
  assert.match(result.error,reason);
  assert.doesNotMatch(result.error,/PRIVATE|本机备忘/);
}
let passed=0;
function check(label,run) {
  data.clear();
  save(fixture());
  globalThis.localStorage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
  run();
  console.log('通过',++passed,label);
}

check('未报价旧单只读不落盘，固定样例读回后可直接验算',()=>{
  const before=data.get(key);
  assert.deepEqual(store.read('甲'),ok({}));
  assert.equal(data.get(key),before);
  assert.deepEqual(store.write('甲',Object.freeze({...sample})),ok(sample));
  const expected=fixture();
  expected.orders[0].exportQuote=sample;
  assert.deepEqual(latest(),expected);
  const result=evaluate(store.read('甲').raw);
  assert.equal(result.revenue,'85200.00');
  assert.deepEqual(result.options.map(o=>[o.profit,o.floor,o.onTime]),[['10200.00','124.28',false],['8200.00','127.59',true]]);
});

check('同号旧页只改一个字段，保留最新订单、活动单和另一页的报价',()=>{
  const stale=store.read('甲').raw;
  const book=latest();
  book.active='丙';
  book.orders.unshift({id:'丁',checks:{salesFlow:'island'}});
  const first=book.orders.find(o=>o.id==='甲');
  first.voyage.exportMemo='另一页更新';
  first.exportQuote={price:'120.00',feeA:'1',future:{private:'PRIVATE'}};
  save(book);
  stale.feeA='0';
  const result=store.write('甲',{feeA:stale.feeA});
  assert.deepEqual(result,ok({price:'120.00',feeA:'0'}));
  first.exportQuote.feeA='0';
  assert.deepEqual(latest(),book);
  result.raw.price='99';
  assert.equal(store.read('甲').raw.price,'120.00');
  assert.deepEqual(store.write('乙',{daysB:'0'}),ok({currency:'HKD',price:'88',daysB:'0'}));
  assert.equal(store.read('甲').raw.daysB,undefined);
  assert.equal(latest().active,'丙');
});

check('明确 0、清空、千分位和汇率精度均保留原文',()=>{
  const raw={currency:'EUR',fx:'7.000001',qty:'0.125',price:'1.01',goods:'70,000.00',common:'0',deadline:'0',
    target:'0',feeB:'0',daysB:'0',labelB:'<b>虚构</b>'};
  for(const [name,value] of Object.entries(raw))assert.equal(store.write('甲',{[name]:value}).ok,true,name);
  assert.deepEqual(store.read('甲'),ok(raw));
  assert.deepEqual(store.write('甲',{common:'',price:''}),ok({...raw,common:'',price:''}));
  assert.equal(evaluate(store.read('甲').raw).options[1].cost,null);
});

check('旧单按问卷去向兼容，专业台已明确或待核时以最新记录为准',()=>{
  const book=latest(), order=book.orders[0];
  order.checks={};
  save(book);
  assert.deepEqual(store.write('甲',{price:'10'}),ok({price:'10'}));
  const changed=latest();
  for(const flow of ['mainland','island','unknown','transit',null,false,0]){
    changed.orders[0].checks.salesFlow=flow;
    save(changed);
    failed(store.read('甲'),/出口|去向/);
    failed(store.write('甲',{price:'11'}),/出口|去向/);
    assert.deepEqual(latest(),changed);
  }
  changed.orders[0].checks.salesFlow='export';
  changed.orders[0].voyage.flow='mainland';
  save(changed);
  assert.deepEqual(store.read('甲'),ok({price:'10'}));
});

check('空编号、缺单、重号及无去向的旧单都不转写活动单',()=>{
  const book=latest();
  book.orders.push({...book.orders[0]}, {id:'待填'}, {id:'草稿',openingDraft:{},checks:{salesFlow:'export'}});
  save(book);
  for(const id of [undefined,null,1,{},'',' ','甲 ','不存在','甲','待填','丙','草稿']){
    failed(store.read(id),/编号|测算|出口|去向/);
    failed(store.write(id,{goods:'1'}),/编号|测算|出口|去向/);
    assert.deepEqual(latest(),book);
  }
});

check('拒绝非法字段、非字符串和失真输入，整组不部分保存',()=>{
  const before=data.get(key);
  for(const patch of [null,undefined,'100',[],{}, {sale:'100'}, {qty:2}, {feeB:null}, {daysB:['2']},
    JSON.parse('{"__proto__":{"price":"1"}}'), {constructor:'x'}, {unit:'件'.repeat(13)}, {labelA:'甲'.repeat(37)},
    {currency:'CAD'}, {qty:'0'}, {qty:'1.0001'}, {goods:'7,00'}, {price:'1e3'}, {target:'100'}, {common:'NaN'},
    {feeA:'1.235'}, {daysB:'1.5'}, {deadline:'-1'}, {fx:'0'}, {fx:'1.0000001'}, {price:'100',goods:'-1'}]){
    failed(store.write('甲',patch),/[\u3400-\u9fff]/);
    assert.equal(data.get(key),before);
  }
});

check('损坏订单簿、损坏报价或仅有旧版记录时不覆盖、不迁移',()=>{
  const old=JSON.stringify(fixture());
  data.set(previous,old);
  for(const text of [null,'{bad','null','{}','{"orders":[null]}','{"orders":[{"id":3}]}',
      ...[null,[],1,'PRIVATE',{price:120}].map(exportQuote=>JSON.stringify({orders:[{...fixture().orders[0],exportQuote}]}))]){
    data.set(key,text);
    failed(store.read('甲'),/旧版|读取|格式|损坏|报价/);
    failed(store.write('甲',{price:'11'}),/旧版|读取|格式|损坏|报价/);
    assert.equal(data.get(key),text);
    assert.equal(data.get(previous),old);
  }
});

check('存储禁用、空间不足或写入未生效时不报成功',()=>{
  const before=data.get(key), original=localStorage;
  const error=()=>{throw Error('PRIVATE');};
  globalThis.localStorage={getItem:error,setItem:error};
  failed(store.read('甲'),/读取|浏览器/);
  failed(store.write('甲',{price:'99'}),/读取|浏览器/);
  for(const setItem of [error,()=>{}]){
    globalThis.localStorage={...original,setItem};
    failed(store.write('甲',{price:'99'}),/保存|核对/);
    assert.equal(data.get(key),before);
  }
});

check('相同值不会重复写整本，读写结果不附带订单内容',()=>{
  const before=data.get(key);
  localStorage.setItem=()=>assert.fail('不应重写未变动的订单簿');
  assert.deepEqual(store.write('乙',{price:'88'}),ok({currency:'HKD',price:'88'}));
  assert.equal(data.get(key),before);
});

check('写前订单簿变化，按最新版本重新合并',()=>{
  let reads=0;
  localStorage.getItem=k=>{
    if(k===key&&++reads===2){
      const changed=latest();
      changed.orders[0].exportQuote={price:'150'};
      changed.active='丙';
      save(changed);
    }
    return data.get(k)??null;
  };
  assert.deepEqual(store.write('甲',{common:'0'}),ok({price:'150',common:'0'}));
  assert.equal(latest().active,'丙');
});

check('写前已改去向，终止本次报价',()=>{
  let reads=0;
  localStorage.getItem=k=>{
    if(k===key&&++reads===2){
      const changed=latest();
      changed.orders[0].checks.salesFlow='island';
      save(changed);
    }
    return data.get(k)??null;
  };
  failed(store.write('甲',{price:'123'}),/去向|出口/);
  assert.equal(latest().orders[0].checks.salesFlow,'island');
  assert.equal(latest().orders[0].exportQuote,undefined);
});

check('持续冲突时停止覆盖，保留另一页最后一次记录',()=>{
  let updates=0;
  localStorage.getItem=k=>{
    const book=latest();
    book.orders[0].voyage.exportMemo='模拟更新'+(++updates);
    save(book);
    if(updates>20)throw Error('读取次数异常');
    return data.get(k);
  };
  failed(store.write('甲',{price:'120'}),/其他页面|更新|冲突/);
  assert.equal(latest().orders[0].voyage.exportMemo,'模拟更新'+updates);
  assert.equal(latest().orders[0].exportQuote,undefined);
});

check('写后另一页只改其他栏，回执直接返回并存的最新报价',()=>{
  localStorage.setItem=(k,v)=>{
    const book=JSON.parse(v);
    book.orders[0].exportQuote.daysA='18';
    save(book);
  };
  assert.deepEqual(store.write('甲',{price:'120'}),ok({price:'120',daysA:'18'}));
});

check('实际写后被其他页面重报价格，不反复回写旧值',()=>{
  localStorage.setItem=(k,v)=>{
    const book=JSON.parse(v);
    book.orders[0].exportQuote.price='135';
    save(book);
  };
  failed(store.write('甲',{price:'120'}),/保存|核对|更新/);
  assert.equal(store.read('甲').raw.price,'135');
});

function page(){
  const context=vm.createContext({localStorage});
  for(const file of ['./export-quote.js','./export-quote-store.js']){
    vm.runInContext(fs.readFileSync(require.resolve(file),'utf8'),context);
  }
  return context.HainanExportStore;
}
check('两页独立加载脚本，共用订单簿，交替改价和交期不会串单',()=>{
  const a=page(), b=page();
  assert.notEqual(a,b);
  assert.equal(b.read('甲').ok,true);
  assert.equal(a.write('甲',{price:'120',currency:'USD',fx:'7.10'}).ok,true);
  assert.equal(b.write('甲',{deadline:'20'}).raw.price,'120');
  assert.equal(b.write('乙',{price:'103'}).raw.currency,'HKD');
  assert.equal(a.write('甲',{price:'125'}).raw.deadline,'20');
  assert.equal(b.read('甲').raw.price,'125');
  assert.equal(a.read('乙').raw.price,'103');
  assert.equal(latest().active,'乙');
});

check('浏览器拒绝访问存储或计算模块未就绪时给出提示',()=>{
  const context=vm.createContext({localStorage});
  vm.runInContext(fs.readFileSync(require.resolve('./export-quote-store.js'),'utf8'),context);
  const before=data.get(key);
  const blocked=context.HainanExportStore.write('甲',{price:'10'});
  assert.equal(blocked.ok,false);
  assert.match(blocked.error,/刷新|加载/);
  Object.defineProperty(context,'localStorage',{get(){throw Error('PRIVATE');}});
  const unavailable=context.HainanExportStore.read('甲');
  assert.equal(unavailable.ok,false);
  assert.match(unavailable.error,/浏览器|读取/);
  assert.doesNotMatch(unavailable.error,/PRIVATE/);
  assert.equal(data.get(key),before);
});
check('切换外币和人民币只写一次，同币保留汇率，切币留原单价',()=>{
  assert.deepEqual(store.write('甲',sample),ok(sample));
  const writes=[];
  localStorage.setItem=(k,v)=>{
    writes.push(JSON.parse(v).orders[0].exportQuote);
    data.set(k,v);
  };
  assert.deepEqual(store.write('甲',{currency:'USD'}),ok(sample));
  assert.equal(writes.length,0);
  const eur={...sample,currency:'EUR',fx:''};
  assert.deepEqual(store.write('甲',Object.freeze({currency:'EUR'})),ok(eur));
  assert.deepEqual(writes,[eur]);
  assert.equal(evaluate(store.read('甲').raw).revenue,null);
  assert.deepEqual(store.write('甲',{fx:'7.80'},{expectedCurrency:'EUR'}),ok({...eur,fx:'7.80'}));
  assert.equal(store.write('甲',{currency:'EUR'}).raw.fx,'7.80');
  assert.deepEqual(store.write('甲',{currency:'CNY'}),ok({...eur,currency:'CNY'}));
  assert.equal(writes.length,3);
  failed(store.write('甲',{fx:'7.81'}),/人民币|币种/);
  assert.deepEqual(store.write('甲',{currency:'USD'}),ok({...sample,fx:''}));
  assert.deepEqual(latest().orders[1],fixture().orders[1]);
});

check('另一页已切到欧元，旧页不能写入或清空美元汇率',()=>{
  const a=page(), b=page();
  assert.equal(a.write('甲',sample).ok,true);
  const prior=a.read('甲').raw.currency;
  assert.equal(b.write('甲',{currency:'EUR'}).raw.fx,'');
  assert.equal(b.write('甲',{fx:'7.80'},{expectedCurrency:'EUR'}).ok,true);
  const before=data.get(key);
  for(const value of ['7.02','']){
    const result=a.write('甲',{fx:value});
    assert.equal(result.ok,false);
    assert.match(result.error,/币种/);
  }
  assert.equal(a.read('甲').raw.currency,'EUR');
  for(const value of ['7.02','']){
    const result=a.write('甲',{fx:value,price:'200'},{expectedCurrency:prior});
    assert.equal(result.ok,false);
    assert.match(result.error,/币种/);
  }
  assert.equal(a.write('甲',{currency:prior,fx:'7.02'}).ok,false);
  assert.equal(a.write('甲',{currency:prior,fx:''}).ok,false);
  assert.equal(data.get(key),before);
  assert.equal(a.write('甲',{fx:''},{expectedCurrency:'EUR'}).ok,true);
  assert.deepEqual(latest().orders[0].exportQuote,{...sample,currency:'EUR',fx:''});
});

check('重试时核对最新币种，另一页已切好并填新汇率时保留新值',()=>{
  const eur={...sample,currency:'EUR',fx:'7.80'};
  for(const patch of [{fx:'7.11'},{currency:'EUR'}]){
    const book=fixture();
    book.orders[0].exportQuote=sample;
    save(book);
    assert.equal(store.read('甲').raw.currency,'USD');
    let reads=0;
    localStorage.getItem=k=>{
      if(k===key&&++reads===2){
        book.orders[0].exportQuote=eur;
        save(book);
      }
      return data.get(k)??null;
    };
    localStorage.setItem=()=>assert.fail('不应重写已更新的欧元报价');
    if(patch.fx)failed(store.write('甲',patch,{expectedCurrency:'USD'}),/币种/);
    else assert.deepEqual(store.write('甲',patch),ok(eur));
    assert.deepEqual(latest(),book);
  }
});

check('切币写入未清汇率或汇率写后币种被换，即使数值相同也不报成功',()=>{
  assert.equal(store.write('甲',sample).ok,true);
  localStorage.setItem=(k,v)=>{
    const book=JSON.parse(v);
    book.orders[0].exportQuote.fx='7.10';
    save(book);
  };
  failed(store.write('甲',{currency:'EUR'}),/核对|更新/);
  localStorage.setItem=(k,v)=>{
    const book=JSON.parse(v);
    book.orders[0].exportQuote.currency='GBP';
    save(book);
  };
  failed(store.write('甲',{fx:'7.80'},{expectedCurrency:'EUR'}),/币种|核对/);
  assert.equal(latest().orders[0].exportQuote.currency,'GBP');
});

const terms={currency:'EUR',fx:'7.80',qty:'600',unit:'只',price:'20',goods:'72000',common:'2400',
  target:'12',deadline:'16',feeA:'4200',daysA:'14',scopeA:'partial',feeB:'6900',daysB:'16',
  scopeB:'full',deposit:'20',funds:'60000'};
check('只到港原数留存且不参与到仓比较，预付和可用资金按读回值验算',()=>{
  assert.deepEqual(store.write('甲',Object.freeze(terms)),ok(terms));
  assert.deepEqual(store.read('甲'),ok(terms));
  const result=evaluate(store.read('甲').raw), [a,b]=result.options;
  assert.equal(result.advance,'18720.00');
  for(const name of ['cost','profit','days','onTime','funding','headroom'])assert.equal(a[name],null,name);
  assert.deepEqual([b.onTime,b.profit,b.funding,b.headroom],[true,'12300.00','62580.00','-2580.00']);
  const other=page();
  assert.equal(other.read('甲').raw.deposit,'20');
  assert.equal(store.write('甲',{scopeA:'unknown'}).raw.feeA,'4200');
  assert.equal(other.write('甲',{deposit:'25'}).raw.scopeA,'unknown');
  const updated=evaluate(store.read('甲').raw).options[1];
  assert.deepEqual([updated.funding,updated.headroom],['57900.00','2100.00']);
  assert.equal(store.write('甲',{scopeA:'full'}).raw.daysA,'14');
  const completed=store.write('甲',{feeA:'7600',daysA:'17'});
  assert.deepEqual(completed,ok({...terms,scopeA:'full',deposit:'25',feeA:'7600',daysA:'17'}));
  assert.deepEqual(evaluate(store.read('甲').raw).options.map(x=>[x.cost,x.onTime]),[['82000.00',false],['81300.00',true]]);
});

check('空白、零、百分之百与人民币千分位各自保存，两路范围互不影响',()=>{
  assert.equal(store.write('甲',terms).ok,true);
  const empty={scopeA:'',scopeB:'unknown',deposit:'',funds:''};
  assert.deepEqual(store.write('甲',empty),ok({...terms,...empty}));
  const blank=evaluate(store.read('甲').raw);
  assert.equal(blank.advance,null);
  assert.equal(blank.options[0].funding,null);
  assert.equal(blank.options[1].cost,null);
  assert.equal(store.write('甲',{deposit:'0',funds:'0',scopeB:'partial'}).raw.daysB,'16');
  const zero=evaluate(store.read('甲').raw);
  assert.deepEqual([zero.advance,zero.options[0].headroom],['0.00','-78600.00']);
  const full={scopeA:'',scopeB:'',deposit:'100.00',funds:'60,000.00'};
  assert.deepEqual(store.write('甲',full),ok({...terms,...full}));
  assert.deepEqual(evaluate(store.read('甲').raw).options.map(x=>x.funding),['0.00','0.00']);
});

check('交货范围或垫资输入失效时拒绝整组，不更改已填费用和币种',()=>{
  assert.equal(store.write('甲',terms).ok,true);
  const before=data.get(key);
  for(const patch of [{scopeA:'port'},{scopeB:'all'},{scopeB:' partial '},{currency:' USD '},{scopeA:false},{deposit:'-1'},{deposit:'100.01'},
    {deposit:'1.001'},{deposit:0},{funds:null},{funds:'-0.01'},{funds:'2.345'},{funds:'60,00'}]){
    failed(store.write('甲',{currency:'USD',feeA:'0',...patch}),/范围|字段|预付|资金/);
    assert.equal(data.get(key),before);
  }
});
console.log('出口报价存储通过',passed,'项');
