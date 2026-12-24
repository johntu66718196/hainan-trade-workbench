'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {merge}=require('./desk-merge.js');
const script=file=>fs.readFileSync(require.resolve(file,{paths:[__dirname,process.cwd()]}),'utf8');
const documents=script('./document-quote.js'),store=script('./import-offers-store.js');
const key='hainan_trade_desk_v16';
const copy=x=>JSON.parse(JSON.stringify(x));
const sides=['A','B'],charges=['freight','insurance','port','truck'];
const sample=Object.freeze({item:'虚构验收件',qty:'1200',unit:'套',place:'虚构验收点',deadline:'20',
  common:'600',scope:'same',priceA:'62',daysA:'18',taxA:'1000',advanceA:'30',
  currencyB:'USD',fxB:'7.10',priceB:'8',taxB:'0',daysB:'22'});
const confirmed=Object.freeze({...sample,priceBasisA:'delivered',priceBasisB:'delivered'});
const book=offers=>({version:'1.6',active:'other',extra:{keep:true},orders:[
  {id:'X',checks:{salesFlow:'mainland'},voyage:{flow:'mainland',lineDrafts:'{}'},materials:[{amount:'88'}],
    importOffers:{...offers},exportQuote:{qty:'20'},updated:'原时间'},
  {id:'other',voyage:{flow:'mainland'},importOffers:{priceA:'19'}}]});

function fixture(initial=sample){
  let text=JSON.stringify(book(initial));
  const writes=[];
  const storage={
    getItem:name=>name===key?text:null,
    setItem(name,value){assert.equal(name,key);writes.push(JSON.parse(value));text=value;}
  };
  const page=()=>{
    const fail=()=>assert.fail('禁止外发');
    const env=vm.createContext({localStorage:storage,fetch:fail,XMLHttpRequest:fail,WebSocket:fail});
    vm.runInContext(documents,env);
    vm.runInContext(store,env);
    return env.HainanImportOffersStore;
  };
  const left=page(),right=page();
  const ok=result=>{assert.ok(result.ok,result.error);return copy(result.raw);};
  const read=()=>ok(left.read('X'));
  const save=(patch,expected=read())=>ok(left.write('X',Object.freeze(patch),{expected:Object.freeze(expected)}));
  const latest=()=>JSON.parse(text);
  function block(result){
    assert.equal(result.ok,false);
    assert.match(result.error,/[\u4e00-\u9fff]/u);
    assert.deepEqual(copy(result.raw),{});
  }
  function refuse(patch,expected){
    const before=text,count=writes.length;
    block(right.write('X',patch,{expected}));
    assert.equal(text,before);
    assert.equal(writes.length,count);
  }
  return {left,right,read,save,latest,refuse,block,writes,storage,replace:next=>{text=JSON.stringify(next);}};
}

test('旧单不补标记或四个零，切换与明确切回保留原价、空值、零值、扩展、其他订单和单据',()=>{
  for(const side of sides){
    const basis='priceBasis'+side;
    const initial={...sample,['insurance'+side]:'',['port'+side]:'0',['truck'+side]:'0.00'};
    const f=fixture({...initial,extension:{note:'原样保留'}});
    assert.deepEqual(f.read(),initial);
    assert.equal(f.writes.length,0);
    const combined=f.save({[basis]:'delivered'});
    assert.deepEqual(combined,{...initial,[basis]:'delivered'});
    assert.deepEqual(f.latest(),book({...combined,extension:{note:'原样保留'}}));
    assert.equal(f.writes.length,1);
    assert.deepEqual(f.save({[basis]:'delivered'}),combined);
    assert.equal(f.writes.length,1);
    const returned=f.save({[basis]:''});
    assert.deepEqual(returned,{...initial,[basis]:''});
    assert.equal(f.writes.length,2);
    assert.deepEqual(f.latest(),book({...returned,extension:{note:'原样保留'}}));
  }
});

test('同批两家可各自确认，缺少另列税与共同费用不被补零，未知依据或损坏备份不可读写',()=>{
  const f=fixture({});
  const both={...confirmed,taxA:'',common:''};
  assert.deepEqual(f.save(both),both);
  assert.deepEqual(f.read(),both);
  for(const side of sides){
    const basis='priceBasis'+side,price='price'+side;
    for(const mode of ['unknown',' delivered ','DELIVERED','itemized',1,false,null,{},[]]){
      const bad={...sample,[basis]:mode};
      assert.ok(f.left.validate(bad));
      f.replace(book(bad));
      f.block(f.left.read('X'));
      f.refuse({daysB:'0'},sample);
    }
    for(const val of ['',undefined,'0','-1','1e2',false]){
      const bad={...confirmed,[price]:val};
      assert.ok(f.left.validate(bad));
      f.replace(book(bad));
      f.block(f.left.read('X'));
    }
    f.replace(book({...sample,[price]:''}));
    f.refuse({[basis]:'delivered'},f.read());
  }
});

test('含费确认与任一另付费用冲突均不部分落盘，零保持原字符串',()=>{
  for(const side of sides)for(const charge of charges){
    const name=charge+side,basis='priceBasis'+side;
    const f=fixture();
    for(const value of ['0.01','1','-1','0.000','0e0',' 0','1,000',false,null]){
      const bad={...sample,[basis]:'delivered',[name]:value};
      assert.ok(f.left.validate(bad));
      f.refuse({[basis]:'delivered',[name]:value},sample);
      f.replace(book(bad));
      f.block(f.left.read('X'));
      f.replace(book(sample));
    }
    const extra=f.save({[name]:'5'});
    f.refuse({[basis]:'delivered'},extra);
    const noCharge=f.save({[name]:'00.00'});
    const combined=f.save({[basis]:'delivered'},noCharge);
    assert.equal(combined[name],'00.00');
    f.refuse({[name]:'1',common:'500'},combined);
    const returned=f.save({[basis]:''});
    assert.equal(f.save({[name]:'5'},returned)[name],'5');
  }
});

test('任一共同条件实改或清空时同步取消同范围确认，两家含费改待核；夹带原确认也不保留',()=>{
  for(const [field,change] of Object.entries({item:'新品',qty:'600',unit:'个',place:'其他地点'})){
    for(const value of [change,'']){
      const f=fixture(confirmed);
      const next=f.save({[field]:value,scope:'same',priceBasisA:'delivered'});
      assert.deepEqual(next,{...confirmed,[field]:value,scope:'',priceBasisA:'review',priceBasisB:'review'});
      assert.deepEqual(f.writes,[book(next)]);
      assert.deepEqual(f.read(),next);
      assert.deepEqual(f.save({priceBasisA:''}),{...next,priceBasisA:''});
      assert.deepEqual(f.save({priceBasisB:'delivered'}),{...next,priceBasisA:'',priceBasisB:'delivered'});
    }
    const f=fixture({...sample,priceBasisA:'delivered',scope:'different'});
    assert.deepEqual(f.save({[field]:change}),{...sample,[field]:change,priceBasisA:'review',scope:'different'});
  }
});

test('本方实改价格或切币只重核本方；清空报价保留待核，切回逐项不改数字',()=>{
  for(const side of sides){
    const basis='priceBasis'+side,price='price'+side,currency='currency'+side,fx='fx'+side;
    for(const patch of [{[price]:'61'},{[price]:''},{[currency]:'EUR'}]){
      const f=fixture(confirmed);
      const changes=Object.hasOwn(patch,currency)?{...patch,[fx]:''}:patch;
      const next={...confirmed,...changes,[basis]:'review'};
      assert.deepEqual(f.save(patch),next);
      assert.deepEqual(f.writes,[book(next)]);
      if(!next[price])f.refuse({[basis]:'delivered'},next);
      assert.deepEqual(f.save({[basis]:''}),{...next,[basis]:''});
    }
    const f=fixture(confirmed);
    const updated=f.save({[price]:'66',[basis]:'delivered'});
    assert.equal(updated[basis],'review');
    assert.equal(f.save({[price]:'67'})[basis],'review');
    assert.equal(f.save({[basis]:'delivered'})[basis],'delivered');
  }
});

test('未变的价格、简称、税款、汇率、期限、首付及共同费用不重置含费确认',()=>{
  const f=fixture(confirmed);
  const patch={item:sample.item,qty:sample.qty,priceA:sample.priceA,currencyA:'CNY',labelA:'甲',labelB:'乙',
    common:'0',taxA:'',taxB:'15',deadline:'35',daysA:'33',advanceB:'99.5',fxB:'7.15'};
  assert.deepEqual(f.save(patch),{...confirmed,...patch});
  assert.deepEqual(f.save({labelA:'复核甲',labelB:''}),{...confirmed,...patch,labelA:'复核甲',labelB:''});
});

test('确认与切回按同号整份快照核对，另一方、空值和零、同号不同栏变更也拦截',()=>{
  for(const [from,to] of [['','delivered'],['review','delivered'],['delivered',''],['review','']]){
    for(const patch of [{labelB:'乙新'},{taxA:'0'},{taxB:''},{deadline:'1'},{daysA:'15'},{advanceA:''},
      {priceB:'9'},{common:'0'},{fxB:'7.20'},{scope:'different'},{priceA:'63'},{unit:'件'},{portA:'0'}]){
      const f=fixture({...sample,priceBasisA:from});
      const stale=f.read();
      f.save(patch);
      f.refuse({priceBasisA:to},stale);
      assert.equal(f.save({priceBasisA:to}).priceBasisA,to);
    }
  }
  const f=fixture();
  f.save({taxA:''});
  f.refuse({priceBasisA:'delivered'},sample);
  const stable=f.read();
  const other=f.latest();
  other.orders[1].importOffers.priceA='77';
  other.active='X';
  f.replace(other);
  const next=f.save({priceBasisA:'delivered'},stable);
  other.orders[0].importOffers=next;
  assert.deepEqual(f.latest(),other);
});

test('旧页不能跨含费确认写入同方费用、价格、币种或批次，另一家费用与独立字段可保存',()=>{
  for(const side of sides){
    const basis='priceBasis'+side;
    for(const [from,to] of [['','delivered'],['delivered',''],['review',''],['review','delivered']]){
      const f=fixture({...sample,[basis]:from});
      const stale=f.read();
      f.save({[basis]:to});
      for(const name of charges){
        for(const value of ['','0','50'])f.refuse({[name+side]:value},stale);
      }
      for(const patch of [{['price'+side]:'65'},{['currency'+side]:'GBP'},{qty:'98'},{item:'改型号'}])f.refuse(patch,stale);
      assert.equal(f.save({['freight'+(side==='A'?'B':'A')]:'1'},stale)[basis],to);
      assert.equal(f.save({labelB:'乙改'},stale)[basis],to);
    }
  }
});

test('同方四项费用交叉写入不得拼接，两家分开改可以合并',()=>{
  for(const side of sides)for(const name of charges){
    const f=fixture(),stale=f.read(),other=side==='A'?'B':'A';
    const first=f.save({[name+side]:'101'});
    for(const charge of charges)f.refuse({[charge+side]:'5'},stale);
    assert.deepEqual(f.save({['port'+other]:'25'},stale),{...first,['port'+other]:'25'});
  }
});

test('不可借确认含费把已录另付费一并清零；待核返回分项必须保留原数',()=>{
  for(const side of sides)for(const cost of charges){
    const basis='priceBasis'+side,name=cost+side;
    const review={...sample,[basis]:'review',[name]:'15.50'};
    const f=fixture(review);
    for(const amount of ['','0','0.00'])f.refuse({[basis]:'delivered',[name]:amount},review);
    const split=f.save({[basis]:''});
    assert.deepEqual(split,{...review,[basis]:''});
    f.refuse({[basis]:'delivered',[name]:'0'},split);
    const cleared=f.save({[name]:'0'});
    assert.equal(f.save({[basis]:'delivered'},cleared)[basis],'delivered');
  }
});

test('旧页初读无标记，另一页确认含费再明确切回，旧费用输入仍要核对',()=>{
  const f=fixture();
  const old=f.read();
  f.save({priceBasisA:'delivered'});
  f.save({priceBasisA:''});
  f.refuse({portA:'18'},old);
  assert.equal(f.save({portA:'18'}).portA,'18');
});

test('旧页面不得靠省略标记恢复分项，自动待核时仍可并入独立资料',()=>{
  const original=book(confirmed);
  conflict(original,original,book(sample));
  const changed=book({...confirmed,priceBasisA:'review',priceA:'77'});
  const renamed=book({...confirmed,labelA:'新简称',taxB:'201'});
  const expected=book({...confirmed,priceBasisA:'review',priceA:'77',labelA:'新简称',taxB:'201'});
  assert.deepEqual(merge(original,changed,renamed).book,expected);
  assert.deepEqual(merge(original,renamed,changed).book,expected);
  conflict(original,changed,book({...confirmed,freightA:'0'}));
});

test('临写前复读和写后回执都核对依据，失败不重放',()=>{
  for(const before of [true,false]){
    const f=fixture();
    let reads=0;
    const get=f.storage.getItem,set=f.storage.setItem;
    function change(){
      const changed=f.latest();
      changed.orders[0].importOffers.taxB='56';
      f.replace(changed);
    }
    if(before)f.storage.getItem=name=>{if(++reads===2)change();return get(name);};
    else f.storage.setItem=(k,v)=>{set(k,v);change();};
    f.block(f.left.write('X',{priceBasisA:'delivered'},{expected:sample}));
    assert.equal(f.writes.length,before?0:1);
    assert.equal(f.read().taxB,'56');
  }
  const f=fixture(confirmed);
  const set=f.storage.setItem;
  f.storage.setItem=(k,v)=>{
    const partial=JSON.parse(v);
    partial.orders[0].importOffers.priceBasisA='delivered';
    set(k,JSON.stringify(partial));
  };
  f.block(f.left.write('X',{priceA:'76'},{expected:confirmed}));
  assert.equal(f.writes.length,1);
});

function conflict(base,a,b){
  for(const args of [[base,a,b],[base,b,a]]){
    const before=JSON.stringify(args);
    const result=merge(...args);
    assert.equal(result.ok,false,before);
    assert.equal(result.book,null);
    assert.match(result.error,/核对|确认/);
    assert.equal(JSON.stringify(args),before);
  }
}

test('专业台双向并单禁止拼接确认、分项、另付费用和新批次',()=>{
  for(const side of sides){
    const basis='priceBasis'+side;
    for(const [from,to] of [['','delivered'],['review','delivered'],['delivered',''],['review','']]){
      const raw={...sample,[basis]:from};
      for(const patch of [{['freight'+side]:'0'},{['price'+side]:'66'},{qty:'1000',scope:''},{labelB:'改名'},{taxA:'500'}]){
        conflict(book(raw),book({...raw,[basis]:to}),book({...raw,...patch}));
      }
    }
    conflict(book(sample),book({...sample,[basis]:'delivered'}),book({...sample,['port'+side]:'50'}));
    conflict(book(sample),book({...sample,['truck'+side]:'30'}),book({...sample,['port'+side]:'40'}));
  }
});

test('专业台拒绝损坏的含费快照，保留相同确认、独立订单、公司资料及两家正常分改',()=>{
  for(const patch of [{priceBasisA:'broken'},{priceBasisB:null},{priceBasisA:'delivered',portA:'15'},
    {priceBasisB:'delivered',priceB:''},{priceBasisA:'delivered',insuranceA:'0e0'}]){
    const damaged=book({...sample,...patch});
    conflict(damaged,damaged,damaged);
  }
  const chosen=book(confirmed);
  assert.deepEqual(merge(book(sample),chosen,chosen).book,chosen);
  const independent=book(sample);
  independent.orders[0].company='甲公司';
  independent.orders[1].importOffers.priceA='21';
  const expected=copy(independent);
  expected.orders[0].importOffers=confirmed;
  assert.deepEqual(merge(book(sample),chosen,independent).book,expected);
  const left=book({...sample,portA:'1'}),right=book({...sample,portB:'2'});
  assert.deepEqual(merge(book(sample),left,right).book,book({...sample,portA:'1',portB:'2'}));
});
