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
    approve:(key='current')=>{
      const section=parts.get('#companion-panel').querySelector('.companion-policy-review');
      assert.ok(section,'未先显示实际外发内容');
      const target=section.lastElementChild.children.find(e=>e.dataset.policySubmit===key);
      assert.ok(target);
      target.dispatch('click');
    },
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
  const merged='上次问「'+first.normalize('NFKC')+'」 这次问「'+next.normalize('NFKC')+'」';
  const toggle=()=>f.preview().children.find(el=>el.dataset.policyAppend!==undefined);
  const shown=()=>f.preview().children[2].textContent;
  const ask=q=>{f.draft(q);f.send(q);};
  f.app.open();
  f.draft('SECRET 原单草稿');
  f.select('resale',1);
  f.response(()=>reply({answer:'SECRET 替身回复'}));
  ask(first);
  assert.equal(toggle(),undefined);
  f.approve('alone');await settle();
  ask(next);
  assert.equal(shown(),next.normalize('NFKC'));
  const stale=f.preview().lastElementChild.children[0];
  assert.ok(toggle(),'应允许用户主动补入刚确认的公开问题');
  toggle().dispatch('click');
  assert.equal(shown(),merged);
  stale.dispatch('click');
  toggle().dispatch('click');
  assert.equal(shown(),next.normalize('NFKC'));
  toggle().dispatch('click');
  assert.equal(f.packets.length,1);
  f.approve('alone');await settle();
  assert.equal(f.packets.length,2);
  assert.equal(f.packets[1].body.question,merged);
  assert.equal(f.packets[1].body.topic,'');
  assert.deepEqual(Object.keys(f.packets[1].body).sort(),['kind','question','scene','topic']);
  assert.doesNotMatch(f.packets[1].options.body,/SECRET|private-order/);
  ask('换成出口到马来西亚呢？');
  assert.equal(toggle(),undefined,'不能连续附上整段历史');
  f.approve('current');await settle();
  ask(next);
  const old=toggle();
  f.order('second-order');
  old.dispatch('click');
  assert.equal(f.preview(),null);
  assert.equal(f.packets.length,3);
  f.order('private-order');
  ask(next);
  assert.equal(toggle(),undefined);
  f.scene(null);
  assert.equal(f.field.value,'SECRET 原单草稿');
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
  prior.approve();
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
  refreshed.approve();
  await until(()=>refreshed.turn().answer==='替身在线答复');
  assert.equal(refreshed.packets.length,1);
  const replay=refreshed.packets[0].options;
  for(const h of [session,id])assert.equal(replay.headers[h],original.headers[h]);
  assert.equal(replay.body,original.body);
  assert.equal(refreshed.field.value,'拟继续核对，先不发送');
  assert.equal(contains(refreshed.store),false,'成功后移除临时标记');
  const separate=init(new Map(prior.store));
  separate.response(()=>reply());
  separate.turn().button.dispatch('click');
  separate.approve('alone');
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
  assert.ok(f.preview());
  assert.equal(f.packets.length,0);
  f.approve('alone');
  await settle();
  assert.equal(f.packets.length,1);
  const t=f.turn();
  assert.match(t.source,/在线未完成 · 本机政策资料/);
  for(const part of ['仅免征进口关税','消费税','进口环节增值税','鼓励类','微小加工','还未核实'])assert.ok(t.answer.includes(part),part+' '+t.answer);
  assert.ok(t.button);
  assert.equal(f.visits.length,0);
}

async function run() {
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
    '合同编号ABC-SAMPLE','联系人张女士','交付地点在样本镇','数量两台','电话一三八零零零零一二三四',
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
    '货款账期6个月，退运还有优惠吗？','2027年1月出口两千多套能退税吗']) {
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
  function sendReviewed(text,key='current'){
    const count=packets.length;
    f.send(text);
    assert.equal(packets.length,count);
    assert.equal(f.field.value,text);
    assert.equal(f.preview()?.children[2].textContent,text.normalize('NFKC'),text);
    f.approve(key);
    assert.equal(f.preview(),null);
  }
  sendReviewed(q,'edit');
  assert.equal(f.field.value,q);
  f.send(q);
  const stale=f.preview().lastElementChild.children[0];
  f.select('visits');
  stale.dispatch('click');
  assert.equal(packets.length,0);
  f.select(row.id,1);
  assert.equal(f.field.value,q);
  assert.equal(f.preview(),null);
  f.send(q);
  assert.equal(packets.length,0);
  f.approve();
  await settle();
  assert.equal(packets.length,1);
  const packet = packets[0];
  assert.equal(packet.url,'api/assistant/turn');
  assert.equal(packet.options.referrerPolicy,'no-referrer');
  assert.deepEqual(Object.keys(packet.body).sort(),['kind','question','scene','topic']);
  assert.equal(packet.body.scene,'other');
  assert.equal(packet.body.kind,'resolve');
  assert.equal(packet.body.question,q.normalize('NFKC'));
  assert.ok(packet.body.topic.includes(row.title));
  assert.ok(packet.body.topic.includes(variant.label));
  assert.doesNotMatch(packet.options.body,/SECRET|private-order|未发稿|单价/);
  assert.equal(f.turn().answer,'替身在线答复');
  assert.deepEqual(f.turn().urls,['https://example.invalid/public']);
  assert.equal(f.turn().button,undefined);
  sendReviewed('进口零件转卖时谁来补税？');
  await settle();
  assert.equal(packets.length,2);
  assert.equal(packets.at(-1).body.question,'进口零件转卖时谁来补税?');
  assert.equal(f.turn().answer,'替身在线答复');
  f.response(()=>reply({action:'clarify',answer:'请明确买方。',links:[]}));
  sendReviewed(q);
  await settle();
  assert.equal(f.turn().answer,'请明确买方。');
  assert.deepEqual(f.turn().urls,[]);
  f.response(()=>reply({},503));
  sendReviewed('换个问题，国外客户可以去佛山看厂吗？','alone');
  await settle();
  assert.equal(packets.at(-1).body.topic,'');
  assert.equal(f.turn().example,null);
  assert.ok(!f.turn().answer.includes(variant.next));
  assert.deepEqual(f.turn().urls,[]);
  f.turn().button.dispatch('click');
  f.approve('edit');
  assert.equal(f.field.value,'换个问题，国外客户可以去佛山看厂吗？');
  for (const question of ['保税仓库和普通仓库有什么区别？','什么是账期？','加工增值满30%免什么税？',
    '如果2027年1月从广州中转去海南看厂，可以吗？','听说有81国和108国两种说法，区别是什么？',
    '给公司注册一个海南地址就够了吗？','海外仓退运享受的6个月期限是怎么计算的？',
    '茶叶卖给海南综保区里的企业，送到仓门口就能退税吗？',
    '在海南加工卖到内地，增值刚好满30%，进口增值税还要交吗？',
    '从深圳发到海外仓的货滞销了，退运的6个月是从报关还是从离境算？',
    '我们是小工厂，设立海南公司有什么条件？','设立海南分公司能享受所得税优惠吗？']) {
    sendReviewed(question,'edit');
  }
  for (const fallback of [()=>reply({},503),()=>reply({},429),()=>reply({},402),()=>reply({receipt:{}}),
    ()=>reply({action:'order'}),()=>reply({answer:''}),()=>{throw Error('断网');}]) {
    f.response(fallback);
    sendReviewed(q);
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
  sendReviewed(q);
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
  f.approve();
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
      sendReviewed('换个条件还适用吗？');
      await settle();
      assert.equal(f.turn().answer,'替身在线答复');
      const {body} = packets.at(-1);
      assert.equal(body.topic,c.title+' · '+v.label);
      assert.ok(body.topic.length<=80);
      assert.deepEqual(Object.keys(body).sort(),['kind','question','scene','topic']);
    }
  }
  assert.equal(packets.length,count+45);
  console.log('政策助手通过。45 情形 / 135 个快捷问题，4 目录，本机隐私、公开请求、延迟回包、草稿与订单隔离。仅使用 Node 替身。');
}
run().catch(error=>{console.error(error);process.exitCode=1;});
