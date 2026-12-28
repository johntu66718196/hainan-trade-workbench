// Node 内的同一助手、真实政策题库与隐私检查。fetch 是纯内存替身。
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {cases, sources, checked} = require('../policy-cases.js');

class Element {
  constructor() {
    this.attrs = {};
    this.dataset = {};
    this.events = {};
    this.children = [];
    this.value = '';
    this.scrollTop = this.scrollHeight = this.clientHeight = 0;
    this.style = {setProperty(){}, removeProperty(){}};
  }
  setAttribute(k,v) { this.attrs[k] = v; }
  hasAttribute(k) { return Object.hasOwn(this.attrs,k); }
  addEventListener(k,fn) { this.events[k] = fn; }
  dispatch(k) { return this.events[k]({preventDefault(){}}); }
  append(...children) {
    for (const el of children) {
      if (typeof el === 'object') el.parentNode = el.parentElement = this;
      this.children.push(el);
    }
  }
  get lastElementChild() { return this.children.at(-1); }
  replaceChildren(...els) { this.children = []; this.append(...els); }
  replaceWith(el) {
    el.parentNode = el.parentElement = this.parentNode;
    this.parentNode.children[this.parentNode.children.indexOf(this)] = el;
  }
  remove() { this.parentNode.children.splice(this.parentNode.children.indexOf(this),1); }
  querySelector(selector) {
    return this.children.find(child => selector === '.' + child.className?.split(' ')[0]) || null;
  }
  getBoundingClientRect() { return {top:0}; }
  focus() {}
}

function fixture({business=false,store=new Map()}={}) {
  let current = null, request, order = 'private-order';
  let dialog;
  const packets = [], visits = [], parts = new Map();
  const body = new Element(), panel = new Element();
  panel.querySelector = name => {
    if (!parts.has(name)) {
      const el = new Element();
      parts.set(name,el);
      panel.append(el);
    }
    return parts.get(name);
  };
  const context = vm.createContext({
    URL, URLSearchParams, AbortSignal, AbortController, performance, crypto:require('node:crypto'), queueMicrotask, setTimeout:()=>1,clearTimeout(){},
    CustomEvent:class{}, MutationObserver:class{observe(){}}, matchMedia:()=>({matches:false}),
    addEventListener(){}, dispatchEvent(){},
    location:new URL('https://example.invalid/?policy=home&private=SECRET'),
    document:{body,baseURI:'https://example.invalid/',querySelector:()=>null,querySelectorAll:()=>dialog?[dialog]:[],addEventListener(){},removeEventListener(){},
      createElement:tag=>tag==='aside'?panel:new Element()},
    sessionStorage:{getItem:key=>store.get(key),setItem:(key,value)=>store.set(key,value)},
    HainanPolicyGuide:{current:()=>current,go:(id,variant)=>{visits.push({id,variant});return true;}},
    HainanPageActions:{mount:()=>({sceneChanged(){},perform(){if(!business)assert.fail('表单收到政策问题');}})},
    fetch:async (url,options)=>{
      packets.push({url,options,body:JSON.parse(options.body)});
      assert.ok(request,'发生预期外的请求');
      return request();
    }
  });
  context.window = context;
  for (const name of ['companion-context','trade-fact-hints','voyage-data','tariff-companion','processing-consult','policy-cases','policy-companion']) {
    const js = fs.readFileSync(require.resolve('../'+name+'.js'),'utf8');
    vm.runInContext(js,context,{filename:name+'.js'});
  }
  const app = context.HainanCompanion, field = parts.get('#companion-question');
  app.setOrderProvider(()=>order);
  app.register('journey',{context:()=>({key:'0',intro:'SECRET'}),ask(){assert.fail('误入订单助手');}});
  const scene = value => {current = value;app.refresh();};
  return {app,context,store,panel,packets,visits,field,
    modal:id=>{dialog=id?Object.assign(new Element(),{id}):null;app.refresh();},
    scene, select:(id,variant=0)=>scene({id,variant,group:''}),
    order:id=>{order=id;app.refresh();},
    draft:text=>{field.value=text;field.dispatch('input');},
    send:text=>{field.value=text;parts.get('form').dispatch('submit');},
    preview:()=>parts.get('#companion-panel').querySelector('.companion-policy-review'),
    suggestions:()=>parts.get('.companion-suggest').children,
    label:()=>parts.get('.companion-scene').textContent,
    history:()=>parts.get('.companion-log').children,
    response:fn=>{request=fn;},
    turn:()=>{
      const rendered = parts.get('.companion-log').lastElementChild;
      assert.ok(rendered);
      const textOf = el => typeof el==='string'?el:el.textContent || el.children.map(textOf).join('');
      const example=rendered.children[3].querySelector('.companion-policy-example');
      const linkOwner=example||rendered;
      const status=rendered.querySelector('.companion-status-line');
      return {question:rendered.children[1].textContent,source:status.querySelector('.companion-source').textContent,example,
        answer:textOf(rendered.children[3]),urls:linkOwner.children.find(el=>el.className==='companion-links')?.children.map(li=>li.children[0].href) || [],
        button:status.querySelector('.companion-retry')||rendered.children.find(el=>el.className==='companion-retry')};
    }
  };
}

const settle = () => new Promise(resolve=>setImmediate(resolve));
const reply = (data={},status=200) => ({ok:status===200,status,json:async()=>({
  ok:true,action:'public',answer:'替身在线答复',source:'替身来源',receipt:{runId:'stub'},
  links:[{title:'文件',url:'https://example.invalid/public'}, {title:'非法链接',url:'javascript:alert(1)'}],
  ...data
})});

async function checkOnePublicFollowup() {
  const f=fixture();
  const first='不在岛内卖了，进口零件原样出口到越南，要先办什么手续？';
  const next='那边的进口商还要准备哪些材料？';
  f.app.open();
  f.draft('SECRET 原单草稿');
  f.select('resale',1);
  f.response(()=>reply({answer:'SECRET 替身回复'}));
  for(const [i,q] of [first,next,'换成出口到马来西亚呢？'].entries()){
    f.send(q);await settle();
    assert.equal(f.preview(),null);
    assert.equal(f.packets.length,i+1);
    assert.deepEqual(f.packets.at(-1).body,{scene:'other',kind:'resolve',question:q.normalize('NFKC')});
    assert.doesNotMatch(f.packets.at(-1).options.body,/SECRET|private-order|上次问/);
  }
  f.scene(null);
  assert.equal(f.field.value,'SECRET 原单草稿');
}

async function checkLocalProcedures(){
  const f=fixture();
  f.app.open();f.scene({id:'',group:''});
  f.response(()=>reply({},503));
  const pair='零关税享惠主体认定和加工增值备案是一回事吗？示例海桐贸易有限公司，金额234567元。';
  const follow='只说上面两项公开手续，分别到哪里申请？请给政策依据。';
  const vague='那需要办理什么手续？';
  for(const [q,rule] of [
    ['加工后出口也要达到30%吗？',/直接出口/],[vague,/主管海关/],
    ['零关税享惠主体认定去哪里办？',/国际贸易单一窗口/],
    [pair,/未核验/],[follow,/省商务厅指定单位/],
    ['零关税享惠主体认定怎么办？',/每月前15日/],['加工增值备案在哪里办理？',/海口海关评估/],
    ['订单号 ABCDEF，想了解享惠主体申请条件。',/单一窗口/]]){
    f.send(q);await settle();
    assert.equal(f.preview(),null,q);
    assert.equal(f.packets.length,0,q);
    const t=f.turn();
    assert.match(t.answer,rule);
    assert.doesNotMatch(t.answer+JSON.stringify(t.urls),/海桐|234567|ABCDEF/);
    if(q===follow)assert.equal(t.urls.length,3);
    if(q===vague)assert.match(t.answer,/出口.*申报|出口.*报关/);
  }
  f.select('reexport',0);
  f.send(follow);await settle();
  assert.doesNotMatch(f.turn().answer,/每月前15日|要分开办/);
  assert.ok(f.packets.every(p=>p.body.question===follow.normalize('NFKC')));
  f.scene({id:'',group:''});
  f.send(pair);await settle();
  f.send('外国人可以来海南参展吗？');await settle();
  f.send(vague);await settle();
  assert.doesNotMatch(f.turn().answer,/每月前15日|要分开办/);
  assert.doesNotMatch(JSON.stringify(f.packets),/海桐|234567|ABCDEF|private-order/);
}

async function checkLocalReceipt() {
  const f=fixture({business:true}),key='hainan-tariff-companion-v1.turns.order:private-order';
  const history=()=>JSON.parse(f.store.get(key));
  const answers=[],pending=[],limits=[];
  f.context.document.getElementById=()=>null;
  f.context.AbortSignal={any:signals=>AbortSignal.any(signals),timeout:ms=>{
    limits.push(ms);return AbortSignal.timeout(ms);
  }};
  f.app.register('journey',{
    context:()=>({key:'0',intro:'本地试算'}),
    guideForm:q=>q==='下一步'?{guide:true,answer:'已到下一步'}:null,
    ask(q){answers.push(q);return {answer:'本机已算 '+q,source:'本机'};}
  });
  f.app.open();
  f.response(()=>new Promise(resolve=>pending.push(resolve)));
  const first='如果把售价改为195万元，会怎样？',next='如果把售价改为196万元，会怎样？';
  f.send(first);await settle();
  assert.equal(f.turn().answer,'本机已算 '+first,'本机试算不能被回执阻塞');
  assert.equal(f.packets.length,1);
  assert.deepEqual(f.packets[0].body,{scene:'journey',kind:'local'});
  assert.equal(f.packets[0].options.referrerPolicy,'origin');
  assert.ok(limits[0]>0 && limits[0]<=5000);
  f.send(next);await settle();
  assert.deepEqual(answers,[first,next]);
  f.draft('保留这个问题');
  pending[1](reply({action:'local',receipt:{runId:'second'}}));await settle();
  assert.equal(history().at(-1).receipt,'second');
  const saved=f.store.get(key);
  pending[0](reply({action:'local',receipt:{runId:'late'}}));await settle();
  assert.equal(f.store.get(key),saved);
  assert.equal(f.turn().answer,'本机已算 '+next);
  assert.equal(f.field.value,'保留这个问题');
  f.send('下一步');await settle();
  assert.equal(f.turn().answer,'已到下一步');
  assert.equal(pending.length,3);
  assert.equal(limits[2],limits[0]);
  f.order('replacement');f.draft('另一笔测算');
  const before=f.store.get(key);
  pending[2](reply({action:'local',receipt:{runId:'old-order'}}));await settle();
  assert.equal(f.store.get(key),before);
  assert.equal(f.field.value,'另一笔测算');
  assert.equal(f.history().length,0);
  f.order('private-order');
  for(const status of [503,429,402]){
    f.response(()=>reply({},status));
    f.send(first);await settle();
    assert.equal(f.turn().answer,'本机已算 '+first);
    assert.equal(history().at(-1).receipt,undefined);
  }
  assert.equal(f.packets.length,6);
  assert.equal(answers.length,5);
  f.response(()=>new Promise(resolve=>pending.push(resolve)));
  f.send('暂时进境货物需要哪些手续？');await settle();
  const pub=f.packets.at(-1);
  assert.equal(pub.body.kind,'resolve');
  assert.equal(pub.options.referrerPolicy,'origin');
  assert.ok(pub.options.headers['X-Hainan-Turn-Id']);
  assert.ok(pub.options.headers['X-Hainan-Session-Id']);
  assert.ok(limits.at(-1)>100000);
  assert.equal(history().at(-1).status,'pending');
  pending[3](reply());await settle();
  assert.equal(f.turn().answer,'替身在线答复');
  assert.equal(f.packets.length,7);
}

async function checkPublicReload(){
  const question='不在岛内卖了，进口零件原样出口到越南，要先办什么手续？';
  const init=store=>{
    const f=fixture({store});
    f.context.TextEncoder=TextEncoder;
    f.app.open();
    f.select('resale',1);
    return f;
  };
  async function until(ready){
    const limit=Date.now()+2500;
    while(!ready() && Date.now()<limit)await settle();
    assert.ok(ready(),'公开提问未抵达预期状态');
  }
  const prior=init();
  prior.response(()=>reply({},503));
  prior.send(question);
  assert.equal(prior.preview(),null);
  await until(()=>prior.packets.length===1&&prior.turn().button);
  const original=prior.packets[0].options;
  const session='X-Hainan-Session-Id',id='X-Hainan-Turn-Id';
  const contains=store=>[...store.values()].some(v=>v.includes(original.headers[session]));
  assert.ok(contains(prior.store));
  const refreshed=init(new Map(prior.store));
  refreshed.response(()=>reply());
  refreshed.draft('拟继续核对，先不发送');
  refreshed.turn().button.dispatch('click');
  assert.equal(refreshed.packets.length,0);
  assert.equal(refreshed.preview(),null);
  await until(()=>refreshed.turn().answer==='替身在线答复');
  assert.equal(refreshed.packets.length,1);
  const replay=refreshed.packets[0].options;
  for(const h of [session,id])assert.equal(replay.headers[h],original.headers[h]);
  assert.equal(replay.body,original.body);
  assert.equal(refreshed.field.value,'拟继续核对，先不发送');
  assert.equal(contains(refreshed.store),false,'成功后移除临时标记');
  const separate=init(new Map(prior.store));
  separate.response(()=>reply());
  separate.send('售后配件是否要申报？');
  await until(()=>separate.turn().answer==='替身在线答复');
  assert.equal(separate.packets.length,1);
  assert.notEqual(separate.packets[0].options.body,original.body);
  for(const h of [session,id])assert.notEqual(separate.packets[0].options.headers[h],original.headers[h]);
}
async function checkFactoryScreening(){
  const f=fixture();
  f.app.open();
  f.scene({id:'',group:''});
  for (const [question,parts] of [
    ['温州的阀门厂想去海南，进口阀体装成阀门，可能卖内地，也可能出口。还没订单，值得先去设厂吗？先查什么？',['内地','出口','原厂','工序','运费']],
    ['进口阀体组装成阀门直接卖到越南，也要凑够30%吗？能不能拿原产地证，在越南少交税？',['不要求先达到','商品归类','原产证明','进口商']],
    ['只在海南租个厂房，主要人员还在温州，能享受15%的企业所得税吗？先找谁问、准备什么？',['15%','60%','实质性运营','主管税务机关','收入构成']],
    ['虚构试验有限公司出口泵要30%吗？只贴标签就能拿原产地证吗？',['不要求先达到','原产资格']]
  ]){
    f.send(question);
    await settle();
    assert.equal(f.preview(),null);
    assert.equal(f.packets.length,0);
    const t=f.turn();
    assert.match(t.source,/本机政策资料 · 未外发/);
    for(const part of parts)assert.ok(t.answer.includes(part),part+' '+t.answer);
    assert.doesNotMatch(t.answer,/虚构试验有限公司|温州|阀体/);
    assert.ok(t.urls.length>0);
    assert.ok(!t.button);
  }
  const question='进口阀体在海南装配、试压，再卖到内地。加工增值正好30%，就肯定能免税吗？增值税呢？';
  f.response(()=>reply({},503));
  f.send(question);
  assert.equal(f.preview(),null);
  await settle();
  assert.equal(f.packets.length,1);
  const t=f.turn();
  assert.match(t.source,/在线未完成 · 本机政策资料/);
  for(const part of ['仅免征进口关税','消费税','进口环节增值税','鼓励类','微小加工','还未核实'])assert.ok(t.answer.includes(part),part+' '+t.answer);
  assert.ok(t.button);
  assert.equal(f.visits.length,0);
}

async function checkRegistrationComparison(){
  const original='零关税享惠主体认定和加工增值备案是一回事吗？请分别说明办理条件、渠道和依据原文。';
  const questions=[original,
    '零关税享惠主体和加工增值备案是一回事吗？',
    '零关税主体资格等于加工增值备案吗？',
    '加工增值备案与零关税享惠主体认定有何区别？分别找谁办理？',
    '海南“零关税”享惠主体资格认定，跟加工增值备案是同一个手续吗？',
    '请问，零关税主体认定与加工增值备案是同一件事吗？',
    '海南零关税享惠主体认定和加工增值备案分别由谁受理?申请材料有什么不同?请列出政策依据。',
    '办了零关税享惠主体认定，是否还需要办理加工增值备案？',
    '一线零关税享惠主体条件、渠道、时间和资料，与加工增值备案的区别？',
    '请对比一下享惠主体认定和加工增值免关税备案的申请条件与办理渠道。'];
  for(const scene of ['policy','journey']){
    const f=fixture();
    const orderRead=()=>assert.fail('公开手续比较不应读取订单');
    f.app.register('journey',{context:()=>({key:'8',label:'参考结论'}),ask:orderRead,
      publicTurn:orderRead,measureContext:orderRead,costQuestion:orderRead,basisQuestion:orderRead});
    f.app.open();
    if(scene==='policy')f.scene({id:'',group:''});
    assert.equal(f.panel.dataset.scene,scene);
    const refs=f.context.HainanProcessingConsult.registration(original).links.map(x=>x.url);
    assert.equal(refs.length,3);
    for(const [i,q] of questions.entries()){
      f.response(()=>i%2?reply({},503):reply({answer:'无关的商品流向',source:'已核对公开资料',receipt:{runId:'stub',mode:'agent-loop'}}));
      f.send(q);await settle();
      assert.ok(!f.preview(),'已有公开手续对比不应弹出在线发送确认 '+q);
      assert.equal(f.packets.length,0,q);
      const t=f.turn();
      assert.equal(t.question,q);
      assert.match(t.source,/本机政策资料.*未外发/);
      assert.doesNotMatch(t.answer,/无关的商品流向|SECRET|private-order/);
      for(const mark of ['要分开办','海南登记的独立法人','经营（活动）异常名录','国际贸易单一窗口','每月前15日',
        '收到补正资料后5个工作日','省商务厅指定单位','海口海关评估','鼓励类产业','比例门槛'])assert.ok(t.answer.includes(mark),mark+' '+q);
      assert.deepEqual([...t.urls],[...refs]);
    }
  }
  for(const q of ['零关税政策和加工增值有什么区别？',
    '零关税享惠主体认定和加工增值备案的文件原文在哪里？',original+'请联网核对最新公告。',original+'另外企业所得税怎么算？',
    original+'企业所得税的办理条件也请说明。',original+'我这票符合条件吗？',
    '零关税享惠主体认定和加工增值备案是否能免所有税？',
    '零关税享惠主体认定与加工增值备案有何区别，办理后是否能免所有税？',
    '这批进口零件加工后卖回内地，零关税享惠主体认定和加工增值备案是一回事吗？']){
    const f=fixture();f.app.open();f.scene({id:'',group:''});f.response(()=>reply());f.send(q);await settle();
    assert.equal(f.preview(),null);
    assert.deepEqual(f.packets.map(p=>p.body),[{scene:'other',kind:'resolve',question:q.normalize('NFKC')}],q);
  }
  const online=fixture();online.app.open();online.scene({id:'',group:''});
  const verify=original+'请在线核实。';
  online.response(()=>reply({answer:'已按明确请求核对'}));online.send(verify);
  assert.equal(online.preview(),null);await settle();
  assert.equal(online.turn().answer,'已按明确请求核对');
  assert.equal(online.packets.length,1);
  assert.deepEqual(online.packets[0].body,{scene:'other',kind:'resolve',question:verify.normalize('NFKC')});
  for(const extra of ['虚构测试有限公司','订单号 ABC123','货款 100 万元','联系人叫测试员，电话00000000000','电话1XX-XXXX-XXXX','金额 234567 元。','示例海桐贸易有限公司，订单 QA049-FAKE，联系人 buyer@qa.invalid。','货款 100 万元。另请查自产咖啡名录。']){
    const f=fixture();f.app.open();f.scene({id:'',group:''});f.send(original+extra);await settle();
    assert.equal(f.packets.length,0);
    assert.ok(!f.preview());
    const t=f.turn();
    assert.doesNotMatch(t.answer,/虚构测试|ABC123|100 万元|00000000000|1XX-XXXX-XXXX|1[3-9]\d{9}|示例海桐|234567|QA049|buyer@|卖内地/);
    assert.match(t.answer,/要分开办/);
    assert.match(t.answer,/单一窗口/);
    assert.match(t.answer,/海口海关评估/);
    assert.match(t.answer,/未核验/);
    assert.match(t.source,/本机.*未外发/);
    assert.deepEqual([...t.urls],[...f.context.HainanProcessingConsult.registration(original).links.map(x=>x.url)]);
    assert.ok(!t.button);
    assert.equal(f.panel.querySelector('.companion-log').lastElementChild.querySelector('.companion-status-line').querySelector('.pm-entry'),null);
    if(extra.includes('名录'))assert.match(t.answer,/名录.*未查/);
  }
  for(const q of ['示例海桐贸易有限公司，零关税享惠主体认定和加工增值备案去哪里办？',
    '我司金额二十万元，零关税享惠主体认定怎么办理？','申请加工增值备案需要哪些材料？金额 234567 元。']){
    const f=fixture();f.app.open();f.scene({id:'',group:''});f.send(q);await settle();
    assert.ok(!f.preview()&&!f.turn().button);
    assert.equal(f.packets.length,0);
    assert.match(f.turn().answer,/未核验/);
    assert.match(f.turn().answer,q.includes('享惠主体')?/单一窗口/:/海口海关评估/);
    assert.doesNotMatch(f.turn().answer,/示例海桐|二十万元|234567|卖内地/);
  }
}

async function checkPublicProcedures(){
  const original='零关税享惠主体认定和加工增值备案是一回事吗？请分别说明办理条件、渠道和依据原文。';
  const combined=original+'另外咖啡名录有哪些企业？';
  const registry=require('../enterprise-registry.js');
  const notices=require('../public-company-notices.json');
  function prepare(scene){
    const f=fixture();
    const orderRead=()=>assert.fail('公开手续或名录不应交给订单处理');
    f.app.register('journey',{context:()=>({key:'8',label:'参考结论'}),ask:orderRead,
      publicTurn:orderRead,measureContext:orderRead,costQuestion:orderRead,basisQuestion:orderRead});
    f.context.HainanRegistry={intent:registry.intent,lookup:intent=>registry.describe(intent,notices)};
    f.app.open();
    if(scene==='policy')f.scene({id:'',group:''});
    assert.equal(f.panel.dataset.scene,scene);
    return f;
  }
  const mixed=prepare('policy');
  const button=f=>f.history().at(-1).children[2].children.find(el=>el.dataset?.openRegistry);
  mixed.send(combined);await settle();
  assert.equal(mixed.packets.length,0);
  assert.equal(mixed.turn().question,combined);
  assert.match(mixed.turn().answer,/福氏咖啡/);
  const coffee='海南自产货物名录里有哪些咖啡产品和企业？请附公告。';
  const expected=registry.describe(registry.intent(coffee),notices);
  const refs=mixed.context.HainanProcessingConsult.registration(original).links.map(x=>x.url);
  const rewrite='加工增值免关税备案和零关税享惠主体认定能互相替代吗？各要满足哪些条件、去哪里办？请附政策原文。';
  const subject='零关税享惠主体认定有哪些条件？在哪里申报？请给依据原文。';
  const filing='加工增值备案首次申请向谁提交？需要符合什么条件？请附依据原文。';
  for(const scene of ['policy','journey']){
    const f=prepare(scene);
    for(const q of [combined,original+'另外，'+coffee,coffee+original,coffee+'另外，'+original,
      '零关税享惠主体认定跟加工增值备案是一回事吗，分别要啥条件、去哪办、依据在哪，海南自产货物名录里又有哪些咖啡企业和产品？',
      '零关税享惠主体认定和加工增值备案是一回事吗请分别说明办理条件渠道和依据原文另外咖啡名录有哪些企业',
      '海南自产货物名录有哪些咖啡产品和企业零关税主体资格等于加工增值备案吗',
      '零关税主体资格等于加工增值备案吗 咖啡名录有哪几家',rewrite+'顺便查查咖啡名录有哪些企业？']){
      f.send(q);await settle();
      assert.ok(!f.preview(),q);
      assert.equal(f.packets.length,0);
      const t=f.turn();
      assert.equal(t.question,q);
      assert.match(t.source,/本机.*未外发/);
      for(const text of ['要分开办','省商务厅指定单位','海口海关','国际贸易单一窗口','3 家企业、3 份公告、4 条货物记录',
        '福氏咖啡','农垦母山','畅佳农旅','咖啡豆','咖啡生豆','公告表格里没写生效日期','名单可能不完整','今天不一定还有资格','向海关确认这批货能不能免关税'])
        assert.ok(t.answer.includes(text),q+' 缺 '+text+' '+t.answer);
      assert.doesNotMatch(t.answer,/未找到对应记录/);
      assert.deepEqual([...t.urls],[...refs,...expected.links.map(x=>x.url)]);
      assert.equal(button(f)?.dataset.openRegistry,'supplier');
      assert.equal(button(f)?.dataset.registryFilter,'咖啡');
      assert.equal(button(f)?.textContent,'查看名录与原文');
    }
    for(const q of [rewrite,subject,filing]){
      f.send(q);await settle();
      assert.equal(f.packets.length,0);
      assert.ok(!f.preview(),q);
      const t=f.turn();
      assert.match(t.source,/本机.*未外发/);
      if(q!==filing){
        assert.match(t.answer,/独立法人/);
        assert.match(t.answer,/国际贸易单一窗口/);
        assert.deepEqual([...t.urls],[...refs]);
      }
      if(q!==subject){
        assert.match(t.answer,/商务厅指定单位/);
        assert.match(t.answer,/海口海关/);
        assert.match(t.answer,/鼓励类产业/);
        assert.ok(t.urls.includes(refs[2]));
      }
      if(q===filing)assert.doesNotMatch(t.answer,/每月前15日/);
      assert.equal(button(f),undefined);
    }
    f.send('两手续是否同一、条件渠道依据，自产咖啡企业产品');await settle();
    assert.match(f.turn().answer,/你想比较哪两项手续[\s\S]*福氏咖啡/);
    assert.doesNotMatch(f.turn().answer,/要分开办|未找到/);
    assert.deepEqual([...f.turn().urls],expected.links.map(x=>x.url));
    for(const product of ['咖啡机','太阳岛咖啡']){
      f.send(original+'另外，海南自产货物名录里有没有'+product+'？有的话请附公告。');await settle();
      assert.match(f.turn().answer,/要分开办[\s\S]*未找到对应记录/);
      assert.doesNotMatch(f.turn().answer,/福氏|农垦母山|畅佳/);
      assert.deepEqual([...f.turn().urls],[...refs]);
    }
    f.send(original+'另外，海南自产货物名录里的咖啡生豆有哪些企业？请附公告。');await settle();
    assert.match(f.turn().answer,/要分开办[\s\S]*畅佳/);
    assert.doesNotMatch(f.turn().answer,/福氏|农垦母山/);
    assert.equal(f.turn().urls.length,4);
    assert.equal(button(f)?.dataset.registryFilter,'咖啡生豆');
    assert.equal(f.packets.length,0);
    const unavailable=prepare(scene);
    unavailable.context.HainanRegistry.lookup=async()=>{throw Error('isolated');};
    unavailable.send(combined);await settle();
    assert.match(unavailable.turn().answer,/要分开办[\s\S]*这次没能查到名单/);
    assert.deepEqual([...unavailable.turn().urls],[...refs]);
    assert.equal(unavailable.packets.length,0);
    assert.equal(button(unavailable)?.dataset.openRegistry,'supplier');
    assert.equal(button(unavailable)?.dataset.registryFilter,'');
    const partial=prepare(scene);
    partial.context.HainanProcessingConsult.registration=()=>null;
    partial.send(combined);await settle();
    assert.match(partial.turn().answer,/暂时打不开办理手续的文件，我还不能确认怎么办[\s\S]*福氏咖啡/);
    assert.deepEqual([...partial.turn().urls],expected.links.map(x=>x.url));
    assert.equal(partial.packets.length,0);
    const slow=prepare(scene);
    let finish;
    slow.context.HainanRegistry.lookup=()=>new Promise(resolve=>{finish=resolve;});
    slow.send(combined);await settle();
    if(scene==='policy')slow.scene(null);else slow.order('new-private-order');
    finish(expected);await settle();
    assert.equal(slow.history().length,0,'已切换页面或编号，不得收到上一轮名录结果');
    assert.equal(slow.packets.length,0);
  }
  const key='hainan-tariff-companion-v1.turns.order:private-order';
  const base={scene:'journey',independent:true,status:'done',question:'历史对话',answer:'历史说明'};
  for(const data of [{registry:{kind:'filing',filter:''}},{registry:{kind:'supplier',filter:1}},
    {independent:false,registry:{kind:'supplier',filter:'咖啡'}},{registry:{kind:'supplier',filter:'文'.repeat(301)}}]){
    const history=fixture({store:new Map([[key,JSON.stringify([{...base,...data}])]])});
    history.app.open();
    assert.equal(button(history),undefined);
  }
  for(const q of [subject,filing]){
    const review=prepare('policy');
    review.response(()=>reply({answer:'明确要求在线核对'}));
    review.send(q+'请联网核实最新政策。');await settle();
    assert.equal(review.preview(),null);
    assert.equal(review.packets.length,1);
    assert.equal(review.turn().answer,'明确要求在线核对');
  }
}

async function run() {
  await checkLocalProcedures();
  await checkPublicProcedures();
  await checkRegistrationComparison();
  await checkFactoryScreening();
  await checkPublicReload();
  await checkLocalReceipt();
  await checkOnePublicFollowup();
  const f = fixture(), {app,packets} = f;
  app.open();
  f.draft('业务未发稿 SECRET');
  const keys = new Set();
  for (const row of cases) {
    for (const [index,v] of row.variants.entries()) {
      f.select(row.id,index);
      assert.equal(f.panel.dataset.scene,'policy');
      assert.equal(f.field.value,'');
      assert.equal(f.history().length,0);
      assert.ok(f.label().includes(v.label));
      assert.equal(f.suggestions().length,3);
      const draft = '未发稿 '+row.id+'/'+index;
      f.draft(draft);
      for (const [n,chip] of f.suggestions().entries()) {
        chip.dispatch('click');
        await settle();
        const result = f.turn();
        const expected = n===0?v.detail:n===1?row.evidence.text:v.next;
        assert.ok(result.answer.includes(expected), expected);
        assert.ok(result.answer.includes(row.scope) && result.answer.includes(row.lead));
        if(v.timing) assert.ok(result.answer.includes(v.timing));
        if(n===2) assert.ok(result.answer.includes(v.ask) && result.answer.includes(v.contact));
        if(n===2 && v.channel) {
          const desk = require('../policy-cases.js').channels[v.channel];
          assert.ok(result.answer.includes(desk.number) && result.urls.includes(desk.url), v.label);
        }
        if(n===1 && row.evidence.scenario && row.evidence.scenario!==v.label)
          assert.ok(result.answer.includes('另一个情形 · '+row.evidence.scenario));
        assert.ok(result.source.includes(checked));
        assert.equal(result.question,chip.textContent);
        for (const ref of n===1?row.evidence.refs:v.refs) assert.ok(result.urls.includes(new URL(sources[ref].url).href));
        assert.equal(f.field.value,draft);
        assert.equal(packets.length,0);
      }
      keys.add(draft);
    }
  }
  assert.equal(keys.size,45);
  f.select(cases[0].id);
  assert.equal(f.field.value,'未发稿 '+cases[0].id+'/0');
  assert.equal(f.history().length,3);
  f.order('second-order');
  assert.equal(f.history().length,0);
  assert.equal(f.field.value,'');
  f.order('private-order');
  f.scene(null);
  assert.equal(f.field.value,'业务未发稿 SECRET');
  assert.equal(f.history().length,0);
  assert.equal(f.store.get('hainan-tariff-companion-v1.active'),'order:private-order');
  for(const group of ['','buy','make','operate']) {
    f.scene({id:'',group,variant:0});
    assert.equal(f.suggestions().length,3);
    f.suggestions()[0].dispatch('click');
    await settle();
    assert.ok(f.turn().urls.length);
    assert.ok(f.turn().button);
    assert.equal(f.visits.length,0);
  }
  f.turn().button.dispatch('click');
  assert.equal(f.visits.length,1);
  assert.equal(packets.length,0);
  app.open();
  f.scene({id:'',group:'',variant:0});
  for(const item of cases) {
    f.send(item.short.replace(/\s|？/gu,''));
    await settle();
    assert.equal(packets.length,0);
    for(const v of item.variants) assert.ok(f.turn().answer.includes(v.verdict),item.short);
  }
  const row = cases.find(item=>item.id==='resale'), variant = row.variants[1];
  f.select(row.id,1);
  f.send('下一步');
  await settle();
  assert.equal(packets.length,0);
  assert.ok(f.turn().answer.includes(variant.next));
  for(const question of ['我的客户是样本','公司是虚构测试有限公司','单价十二元','口头报价是十万元',
    '合同编号ABC-SAMPLE','联系人张女士','交付地点在样本镇','数量两台','电话零零零零零零零零零零零',
    '设备型号Y-213','邮件abc@example.invalid','我实收十万','银行账号保密','运费十元怎么办',
    '进口零件单价三万元','总共一百零件','零件一共两件','进口零件数量零件',
    '公司叫虚构样本','供应商名称为虚构厂家','联系人是测试先生','客户底价是三十万',
    '我们是海口虚构纸舟机械厂，可以做吗？','每月出口三柜烤箱，能享惠吗？','货值三十万，需要许可吗？',
    '两千多套能在岛内转卖吗','两百多吨进口原料','厂址是虚构北街甲栋','合同总额九十万',
    '保税仓库的地址是虚构小镇，退运条件是什么','加工增值满30%，运费十万怎么办',
    '送到虚构白鹭仓门口就能退税吗？','退运的6个月是从哪天算？货值三十万。',
    '退运的6个月是从哪天算？采购6个月饼可以吗？','增值刚好满30%，采购合同先付30%行吗？',
    '合同约定先付30%，境外货款怎么结？','每月要发半柜','设备采购要付八千',
    '海口虚构纸舟机械厂进口设备自用要先办什么？','海南地址是虚构纸舟园甲栋',
    '货款账期6个月，退运还有优惠吗？','2027年1月出口两千多套能退税吗',
    '我司是星河公司，怎么申报零关税？','订单 ABXQ 办理进口手续？','星海企业从外地来琼要做什么？','客户订单 T E S T 该怎么报关？',
    '客户为甲方海棠，能享惠吗？','本单金额二百元，能不能报关？','合 同 号 A B C 要做哪些手续？','联系人测试员，申请资格？',
    '我司名为假设海棠，出口手续？','海棠电子公司想做出口，需要什么资料？','合同价壹佰万元，手续是什么？',
    '我司简称海桐贸易，想进口货物，在海南要办什么手续？','海桐公司办理进口手续，需要到哪申请？','订单 QANOVEL',
    '我司海桐贸易，怎么报关？','虚构企业星海阀门，如何享惠？','公司简称福氏，办理手续？','单号：京海丙，手续？',
    '合同号是青铜，申报要注意什么？','我们叫青铜进出口，在哪里登记？','企业全称为试验室，想出口',
    '海桐公司，办理手续？','企 业 简 称 为 海 桐，怎么出口？','本公司星海贸易，该怎么报关？','货款叁拾万元，怎么办？','我们是海桐贸易，进口货物需要办哪些手续？',
    '这笔订单是 QANOVEL，要先办哪些手续？','请核对我公司青铜贸易的手续','我们公司海桐贸易，报关怎么办？',
    '我的订单是 QANOVEL，对方还要做什么？','订单为 QANOVEL，能出口吗？','企业简称蓝桉，需要什么资料？',
    '企业：蓝桉，能进货吗？','我们的公司是蓝桉，下一步怎么办？','公司是海桐贸易，出口怎么办？']) {
    f.send(question);
    await settle();
    assert.equal(packets.length,0,question);
    assert.equal(f.preview(),null,question);
    assert.ok(f.turn().example && !f.turn().example.open,question);
    assert.ok(f.turn().answer.includes(variant.verdict));
    assert.match(f.turn().source,/本机/);
  }
  const q = '如果转卖给另一家企业呢？';
  f.response(()=>reply({next:{code:'malicious',label:'操作'}}));
  function sendOnce(text){
    f.send(text);
    assert.equal(f.preview(),null);
    assert.equal(f.field.value,'');
  }
  f.draft(q);
  f.select('visits');
  assert.equal(packets.length,0);
  f.select(row.id,1);
  assert.equal(f.field.value,q);
  sendOnce(q);await settle();
  assert.equal(packets.length,1);
  const packet = packets[0];
  assert.equal(packet.url,'api/assistant/turn');
  assert.equal(packet.options.referrerPolicy,'no-referrer');
  assert.deepEqual(Object.keys(packet.body).sort(),['kind','question','scene']);
  assert.equal(packet.body.scene,'other');
  assert.equal(packet.body.kind,'resolve');
  assert.equal(packet.body.question,q.normalize('NFKC'));
  assert.equal(packet.body.topic,undefined);
  assert.doesNotMatch(packet.options.body,/SECRET|private-order|未发稿|单价/);
  assert.equal(f.turn().answer,'替身在线答复');
  assert.deepEqual(f.turn().urls,['https://example.invalid/public']);
  assert.equal(f.turn().button,undefined);
  sendOnce('进口零件转卖时谁来补税？');
  await settle();
  assert.equal(packets.length,2);
  assert.equal(packets.at(-1).body.question,'进口零件转卖时谁来补税?');
  assert.equal(f.turn().answer,'替身在线答复');
  f.response(()=>reply({action:'clarify',answer:'请明确买方。',links:[]}));
  sendOnce(q);
  await settle();
  assert.equal(f.turn().answer,'请明确买方。');
  assert.deepEqual(f.turn().urls,[]);
  f.response(()=>reply({},503));
  sendOnce('换个问题，国外客户可以去佛山看厂吗？');
  await settle();
  assert.equal(packets.at(-1).body.topic,undefined);
  assert.doesNotMatch(f.turn().answer,/替身在线答复/);
  assert.equal(f.turn().example,null);
  assert.ok(f.turn().button);
  f.response(()=>reply());
  for (const question of ['保税仓库和普通仓库有什么区别？','什么是账期？','加工增值满30%免什么税？',
    '如果2027年1月从广州中转去海南看厂，可以吗？','听说有81国和108国两种说法，区别是什么？',
    '给公司注册一个海南地址就够了吗？','海外仓退运享受的6个月期限是怎么计算的？',
    '茶叶卖给海南综保区里的企业，送到仓门口就能退税吗？',
    '在海南加工卖到内地，增值刚好满30%，进口增值税还要交吗？',
    '从深圳发到海外仓的货滞销了，退运的6个月是从报关还是从离境算？',
    '我们是小工厂，设立海南公司有什么条件？','设立海南分公司能享受所得税优惠吗？']) {
    const n=packets.length;sendOnce(question);await settle();
    assert.equal(packets.length,n+1,question);
    assert.deepEqual(packets.at(-1).body,{kind:'resolve',scene:'other',question:question.normalize('NFKC')});
  }
  for (const fallback of [()=>reply({},503),()=>reply({},429),()=>reply({},402),()=>reply({receipt:{}}),
    ()=>reply({action:'order'}),()=>reply({answer:''}),()=>{throw Error('断网');}]) {
    f.response(fallback);
    sendOnce(q);
    await settle();
    const local = f.turn();
    assert.ok(local.example && !local.example.open);
    assert.ok(local.answer.includes(variant.verdict));
    assert.ok(local.answer.includes(variant.next));
    assert.match(local.source,/本机/);
    assert.ok(local.urls.includes(new URL(sources[variant.refs[0]].url).href));
    assert.ok(!local.urls.includes('https://example.invalid/public'));
  }
  const other = row.variants[0];
  const countBefore = packets.length;
  f.draft('未发送的补充问题');
  const alternatives = f.history().at(-1).children.find(el=>el.className==='companion-followups');
  assert.equal(alternatives.children.length,2);
  assert.ok(alternatives.children[0].textContent.includes(other.label));
  alternatives.children[0].dispatch('click');
  await settle();
  assert.equal(packets.length,countBefore);
  assert.equal(f.field.value,'未发送的补充问题');
  assert.ok(f.turn().answer.includes(other.verdict));
  assert.ok(f.turn().answer.includes(other.next));
  assert.equal(f.visits.length,1);
  assert.ok(f.turn().button.textContent.includes(other.label));
  f.select('visits');
  alternatives.children[1].dispatch('click');
  await settle();
  assert.equal(packets.length,countBefore,'过时的追问按钮不能自动向新情形发问');
  f.select(row.id,1);
  f.modal('tariff-classroom');
  assert.equal(f.panel.dataset.scene,'classroom');
  assert.equal(f.field.value,'');
  f.draft('课堂稿');
  f.modal(null);
  assert.equal(f.field.value,'未发送的补充问题');
  assert.equal(f.panel.dataset.scene,'policy');
  let fulfil;
  f.response(()=>new Promise(resolve=>{fulfil=resolve;}));
  sendOnce(q);
  const prior = packets.at(-1);
  f.select(row.id,2);
  assert.ok(prior.options.signal.aborted);
  fulfil(reply({answer:'已失效的旧回复'}));
  await settle();
  assert.ok(!f.turn().answer.includes('已失效的旧回复'));
  f.select(row.id,1);
  assert.match(f.turn().answer,/切换|中断/);
  f.draft('重试期间的新稿');
  f.response(()=>reply());
  f.turn().button.dispatch('click');
  assert.equal(f.field.value,'重试期间的新稿');
  assert.equal(f.preview(),null);
  await settle();
  assert.equal(f.turn().answer,'替身在线答复');
  assert.equal(f.field.value,'重试期间的新稿');
  assert.ok(prior.options.headers['X-Hainan-Session-Id']);
  assert.ok(prior.options.headers['X-Hainan-Turn-Id']);
  assert.equal(packets.at(-1).options.headers['X-Hainan-Turn-Id'],prior.options.headers['X-Hainan-Turn-Id']);
  assert.equal(packets.at(-1).options.headers['X-Hainan-Session-Id'],prior.options.headers['X-Hainan-Session-Id']);
  const count = packets.length;
  for (const dependency of ['HainanContactPrivacy','VoyageData','HainanTradeHints']) {
    const original = f.context[dependency];
    f.context[dependency] = undefined;
    f.send(q);
    await settle();
    assert.equal(packets.length,count);
    assert.ok(f.turn().answer.includes(variant.verdict));
    f.context[dependency] = original;
  }
  f.select('private-from-url',100);
  f.send(q);
  await settle();
  assert.equal(packets.length,count);
  f.scene(null);
  assert.equal(f.field.value,'业务未发稿 SECRET');
  assert.equal(f.history().length,0);
  assert.equal(f.visits.length,1);
  f.response(()=>reply({action:'compare'}));
  for(const c of cases) {
    for(const [i,v] of c.variants.entries()) {
      f.select(c.id,i);
      sendOnce('换个条件还适用吗？');
      await settle();
      assert.equal(f.turn().answer,'替身在线答复');
      const {body} = packets.at(-1);
      assert.equal(body.topic,undefined);
      assert.equal(body.question,'换个条件还适用吗?');
      assert.deepEqual(Object.keys(body).sort(),['kind','question','scene']);
    }
  }
  assert.equal(packets.length,count+45);
  console.log('政策助手通过。45 情形 / 135 个快捷问题，4 目录，本机隐私、公开请求、延迟回包、草稿与订单隔离。仅使用 Node 替身。');
}
run().catch(error=>{console.error(error);process.exitCode=1;});
