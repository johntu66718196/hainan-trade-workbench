'use strict';
// Only a fresh, in-memory order book is visible to these tests.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {test}=require('node:test');
const key='hainan_trade_desk_v16';
const sample=Object.freeze({currency:'EUR',total:'12000',ref:'T-001',basis:'acceptance',
  date:'2027-03-20',days:'45',asOf:'2027-05-10',advance:'2400',later:'3000'});
const revision=Object.freeze({...sample,later:'3500'});
const preset=Object.freeze({currency:'JPY',total:'120000',ref:'',basis:'fixed',date:'2027-05-10',
  days:'',asOf:'2027-05-01',advance:'0',later:'0'});
function fixture(){
  return {version:'1.6',active:'乙',extension:{keep:'PRIVATE'},orders:[
    {id:'甲',checks:{salesFlow:'export'},voyage:{flow:'export',memo:'PRIVATE'},
      exportQuote:{currency:'USD',price:'400',qty:'600',unit:'只',deposit:'25',funds:'60000'},
      sale:'999',updated:'原时间',materials:[{origin:'示例'}],future:{keep:[1,2]}},
    {id:'乙',checks:{salesFlow:'export'},exportReceivable:preset},
    {id:'丙',checks:{salesFlow:'mainland'},voyage:{flow:'export'}}
  ]};
}
function sandbox(){
  const state={text:JSON.stringify(fixture()),writes:0,reads:0};
  state.load=()=>JSON.parse(state.text);
  state.edit=change=>{
    const book=state.load();
    change(book);
    state.text=JSON.stringify(book);
  };
  state.storage={
    getItem(k){
      assert.equal(k,key);
      state.reads++;
      state.beforeRead?.(state.reads);
      return state.text;
    },
    setItem(k,text){
      assert.equal(k,key);
      state.writes++;
      state.text=text;
      state.afterWrite?.();
    }
  };
  return state;
}
const ok=record=>({ok:true,record});
function failed(result,reason=/[\u4e00-\u9fff]/){
  assert.equal(result.ok,false);
  assert.deepEqual(Object.keys(result).sort(),['error','ok']);
  assert.match(result.error,reason);
  assert.doesNotMatch(result.error,/PRIVATE|T-001|120000/);
}
function isolated(name,run){
  test(name,()=>{
    const state=sandbox();
    Object.defineProperty(globalThis,'localStorage',{configurable:true,value:state.storage});
    run(state);
  });
}
function newTab(storage,calculator){
  const env=vm.createContext({localStorage:storage});
  env.window=env;
  const load=file=>vm.runInContext(fs.readFileSync(file,'utf8'),env,{filename:file});
  if(calculator===undefined){
    load('export-quote.js');
    load('export-schedule.js');
    load('export-receivable.js');
  }
  else env.HainanReceivable=calculator;
  load('export-receivable-store.js');
  return env.window.HainanReceivableStore;
}
const store=require('./export-receivable-store.js');
const {assess}=require('./export-receivable.js');

isolated('原询单无快照，不能把报价或预付比例当作实际到账',s=>{
  const original=s.text;
  assert.deepEqual(store.read('甲'),ok(null));
  assert.deepEqual(store.read('乙'),ok(preset));
  assert.equal(s.text,original);
  assert.equal(s.writes,0);
  const saved=store.save('甲',sample,null);
  assert.deepEqual(saved,ok(sample));
  const book=fixture();
  book.orders[0].exportReceivable=sample;
  assert.deepEqual(s.load(),book);
  assert.equal(s.writes,1);
  const result=assess(store.read('甲').record);
  assert.deepEqual([result.balance,result.due,result.late,result.status],['6600.00','2027-05-04',6,'late']);
  saved.record.total='1';
  assert.deepEqual(store.read('甲'),ok(sample));
});

isolated('快照相同不重写，字段顺序无关，允许同日检查后更正',s=>{
  assert.deepEqual(store.save('甲',sample,null),ok(sample));
  const reversed=Object.fromEntries(Object.entries(sample).reverse());
  assert.deepEqual(store.save('甲',reversed,sample),ok(sample));
  assert.equal(s.writes,1);
  const correction={...sample,ref:'更正-02',currency:'USD',advance:'0',later:'0'};
  assert.deepEqual(store.save('甲',correction,reversed),ok(correction));
  assert.equal(s.writes,2);
  const later={...correction,asOf:'2027-05-11',later:'12000'};
  assert.deepEqual(store.save('甲',later,correction),ok(later));
  failed(store.save('甲',correction,later),/早|日期|截至/);
  assert.deepEqual(store.read('甲'),ok(later));
  assert.equal(s.writes,3);
});

isolated('明确传入上次快照，不能漏传、伪造、当作空白覆盖或重放旧值',s=>{
  failed(store.save('甲',sample));
  failed(store.save('甲',sample,undefined));
  failed(store.save('甲',sample,{}));
  failed(store.save('甲',sample,preset));
  assert.equal(s.writes,0);
  assert.deepEqual(store.save('甲',sample,null),ok(sample));
  for(const expected of [null,undefined,{},[],{...sample,extra:'x'},{...sample,advance:2400}]){
    failed(store.save('甲',revision,expected));
  }
  for(const key of Object.keys(sample)){
    failed(store.save('甲',revision,{...sample,[key]:sample[key]+'0'}));
  }
  failed(store.save('甲',sample,null));
  assert.equal(s.writes,1);
  assert.deepEqual(store.read('甲'),ok(sample));
});

isolated('两页同号同时打开，旧页不覆盖新快照，另一编号独立',s=>{
  const a=newTab(s.storage),b=newTab(s.storage);
  const first=a.read('甲').record,stale=b.read('甲').record;
  assert.equal(first,null);
  assert.equal(a.save('甲',sample,first).ok,true);
  failed(b.save('甲',revision,stale),/重读|重新读取|另一|变化|更新/);
  const old=b.read('甲').record;
  assert.equal(a.save('甲',revision,a.read('甲').record).ok,true);
  failed(b.save('甲',{...sample,asOf:'2027-05-15'},old));
  assert.equal(b.save('乙',{...preset,later:'100'},b.read('乙').record).ok,true);
  assert.deepEqual(store.read('甲'),ok(revision));
  assert.deepEqual(store.read('乙'),ok({...preset,later:'100'}));
  assert.equal(s.load().active,'乙');
  assert.equal(s.writes,3);
});

isolated('其他页改过报价、未知字段、订单顺序和活动单，保留最新内容',s=>{
  assert.deepEqual(store.save('甲',sample,null),ok(sample));
  const prior=store.read('甲').record;
  const otherEdit=book=>{
    book.orders[0].exportQuote.unit='箱';
    book.orders[0].future.more={value:42};
    book.orders[1].sale='300';
    book.active='丙';
    book.orders.reverse();
  };
  s.reads=0;
  s.beforeRead=n=>{if(n===2)s.edit(otherEdit);};
  assert.deepEqual(store.save('甲',revision,prior),ok(revision));
  const book=fixture();
  otherEdit(book);
  book.orders[2].exportReceivable=revision;
  assert.deepEqual(s.load(),book);
});

isolated('写前同一快照被改、去向变化、重号或丢失，立即终止提交',s=>{
  for(const edit of [
    b=>{b.orders[0].exportReceivable=revision;},
    b=>{b.orders[0].checks.salesFlow='island';},
    b=>b.orders.push({...b.orders[0]}),
    b=>{b.orders=b.orders.slice(1);}
  ]){
    s.reads=0;
    s.text=JSON.stringify(fixture());
    s.beforeRead=n=>{if(n===2)s.edit(edit);};
    failed(store.save('甲',sample,null));
    const latest=fixture();
    edit(latest);
    assert.deepEqual(s.load(),latest);
  }
  assert.equal(s.writes,0);
});

isolated('整簿持续变化，有限次重新核对后提示，不能强行落盘',s=>{
  s.beforeRead=n=>{
    if(n>16)throw Error('PRIVATE');
    s.edit(book=>{book.other=n;});
  };
  failed(store.save('甲',sample,null),/页面|变化|更新/);
  assert.ok(s.reads<=16);
  assert.equal(s.writes,0);
  assert.equal(s.load().other,s.reads);
});

isolated('写后读回已被替换，不重放旧提交',s=>{
  s.afterWrite=()=>s.edit(book=>{book.orders[0].exportReceivable=revision;});
  failed(store.save('甲',sample,null),/核对|保存|更新/);
  assert.equal(s.writes,1);
  assert.deepEqual(store.read('甲'),ok(revision));
});

isolated('写后别页仅换活动单或其他字段，保留真实读回结果',s=>{
  s.afterWrite=()=>s.edit(book=>{book.active='丙';book.orders[0].sale='333';});
  assert.deepEqual(store.save('甲',sample,null),ok(sample));
  assert.equal(s.load().active,'丙');
  assert.equal(s.load().orders[0].sale,'333');
  assert.equal(s.writes,1);
});

isolated('去向优先取专业台，旧问卷可回读，未确认、草稿与无效编号拒绝',s=>{
  s.edit(book=>{
    const extra={checks:{salesFlow:'export'}};
    book.orders.push({id:'缺去向'},{id:'未建单',...extra,openingDraft:{}},
      {id:'旧问卷',voyage:{flow:'export'}},{id:'重号',...extra},{id:'重号',...extra});
  });
  for(const id of ['',undefined,null,{},3,' ',' 甲','甲 ','未建单','重号','缺去向','不存在','丙']){
    failed(store.read(id));
    failed(store.save(id,sample,null));
  }
  assert.equal(s.writes,0);
  assert.deepEqual(store.save('旧问卷',sample,null),ok(sample));
  for(const flow of ['island','unknown','mainland',false,null,0]){
    s.edit(book=>{book.orders[0].checks.salesFlow=flow;});
    failed(store.read('甲'),/出口|去向/);
    failed(store.save('甲',sample,null));
  }
  s.edit(book=>{book.orders[0].checks.salesFlow='export';book.orders[0].voyage.flow='mainland';});
  assert.deepEqual(store.read('甲'),ok(null));
  assert.equal(s.writes,1);
});

isolated('只读当前版本，不回退旧簿、不补建、不修复损坏内容',s=>{
  const seen=new Set();
  const read=s.storage.getItem;
  s.storage.getItem=k=>{seen.add(k);return read(k);};
  for(const text of [null,'','{bad','null','{}','[]',...[
    {orders:fixture().orders}, {...fixture(),version:'1.5.1'}, {...fixture(),version:'2.0'},
    {...fixture(),orders:{}}, {...fixture(),orders:[...fixture().orders,null]},
    {...fixture(),orders:[...fixture().orders,{id:'   '}]}
  ].map(x=>JSON.stringify(x))]){
    s.text=text;
    failed(store.read('甲'));
    failed(store.save('甲',sample,null));
    assert.equal(s.text,text);
  }
  assert.deepEqual([...seen],[key]);
  assert.equal(s.writes,0);
});

isolated('拒绝损坏和无法识别的既有快照，不能把异常当作未保存',s=>{
  for(const invalid of [null,false,[],1,'PRIVATE',{}, {...sample,later:''},{...sample,date:'2027-02-29'},
    {...sample,advance:2400},{...sample,extension:{private:'PRIVATE'}}]){
    s.edit(book=>{book.orders[0].exportReceivable=invalid;});
    const before=s.text;
    failed(store.read('甲'));
    failed(store.save('甲',sample,null));
    assert.equal(s.text,before);
  }
  assert.equal(s.writes,0);
});

isolated('金额未知、异币、日期无效与额外字段整组拒绝，不读取访问器',s=>{
  let accesses=0;
  const getter=Object.defineProperty({...sample},'total',{enumerable:true,get(){accesses++;return '1';}});
  const inherited=Object.create(sample);
  const broken=[null,undefined,[],{},false,'PRIVATE',inherited,getter,
    {...sample,bank:'PRIVATE'},{...sample,[Symbol('unknown')]:'extra'},
    {...sample,currency:'CAD'},{...sample,basis:'other'},{...sample,basis:'fixed'},
    {...sample,ref:'a\nb'},{...sample,ref:'甲'.repeat(61)},{...sample,date:'2027-02-29'},
    {...sample,asOf:'2027-02-01'},{...sample,days:'-2'},{...sample,total:'0'},
    {...sample,advance:''},{...sample,later:''},{...sample,later:'1.001'},
    {...sample,total:12000},{...sample,total:'1e4'},{...preset,later:'1.2'}];
  for(const record of broken)failed(store.save('甲',record,null));
  assert.equal(accesses,0);
  assert.equal(s.writes,0);
  assert.deepEqual(s.load(),fixture());
});

isolated('整日元与实收零值原样保存，固定日和参考号未填按空串',s=>{
  const {days,ref,...optional}=preset;
  assert.deepEqual(store.save('甲',optional,null),ok(preset));
  const changed={...preset,later:'120001',asOf:'2027-05-02'};
  assert.deepEqual(store.save('甲',changed,preset),ok(changed));
  assert.equal(assess(store.read('甲').record).status,'overpaid');
  assert.deepEqual(s.load().orders[1].exportReceivable,preset);
});

isolated('参考号不能用来存放电话或银行账号，普通合同号仍可记录',s=>{
  for(const ref of ['电话 000-00000000','银行账号 0000000000000000']){
    failed(store.save('甲',{...sample,ref},null));
  }
  assert.equal(s.writes,0);
  assert.deepEqual(store.save('甲',sample,null),ok(sample));
});

isolated('已读快照必须完整传回，不能推定旧参考号或旧天数为空',s=>{
  const {ref,days,...partial}=store.read('乙').record;
  for(const prior of [partial,{...partial,ref},{...partial,days}]){
    failed(store.save('乙',{...preset,later:'500'},prior));
  }
  assert.equal(s.writes,0);
  assert.deepEqual(s.load(),fixture());
});

isolated('相同值也需核对写入前的最新状态，不能误报已保存',s=>{
  s.beforeRead=n=>{
    if(n===2)s.edit(book=>{book.orders[1].exportReceivable={...preset,later:'10'};});
  };
  failed(store.save('乙',preset,preset));
  assert.equal(s.writes,0);
  assert.equal(s.load().orders[1].exportReceivable.later,'10');
});

isolated('专业台去向结构损坏时不能直接沿用旧问卷',s=>{
  for(const checks of ['export',true,[]]){
    s.edit(book=>{book.orders[0].checks=checks;});
    failed(store.read('甲'));
    failed(store.save('甲',sample,null));
  }
  assert.equal(s.writes,0);
});

isolated('浏览器禁用、空间不足、静默写入失败及读回失败不得回执成功',s=>{
  const deny=()=>{throw Error('PRIVATE');};
  const original=s.text;
  Object.defineProperty(globalThis,'localStorage',{configurable:true,get:deny});
  failed(store.read('甲'),/本机|读取|浏览器/);
  failed(store.save('甲',sample,null));
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:s.storage});
  const set=s.storage.setItem;
  for(const setItem of [deny,()=>{}]){
    s.storage.setItem=setItem;
    failed(store.save('甲',sample,null),/保存|存储|核对/);
    assert.equal(s.text,original);
  }
  s.storage.setItem=set;
  s.afterWrite=()=>{s.storage.getItem=deny;};
  failed(store.save('甲',sample,null),/核对|读取|保存/);
  assert.equal(s.writes,1);
  assert.deepEqual(s.load().orders[0].exportReceivable,sample);
});

isolated('计算工具缺失或异常时不写快照，错误回执不带内部信息',s=>{
  for(const calculator of [null,{}, {assess(){throw Error('PRIVATE');}}]){
    const tab=newTab(s.storage,calculator);
    failed(tab.save('甲',sample,null));
    failed(tab.read('乙'));
  }
  assert.equal(s.writes,0);
});
