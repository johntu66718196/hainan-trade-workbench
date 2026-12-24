// 真目录与查找脚本，DOM、脚本加载和导航都由本机替身接管。
'use strict';
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const book = require('../policy-cases.js');
const catalog = require('../assistant-site-index.json');
const code = fs.readFileSync(require.resolve('../companion-actions.js'),'utf8');

function fixture({base='/',page='desk.html',preload=false,standalone=false}={}) {
  const events={}, scripts=[], fetches=[], opened=[], visits=[];
  let scope='order:LOCAL-ORDER', identity='desk:home', closed=0;
  const location=new URL('https://preview.invalid'+base+page+'?order=PRIVATE-ORDER&lead=PRIVATE-BID#orders');
  location.assign=()=>assert.fail('不应自动跳转');
  class Node {
    constructor(tag) {
      this.tagName=tag.toUpperCase();
      this.children=[];this.events={};this.dataset={};this.attrs={};this.value='';
      this.hidden=false;this.textContent='';
    }
    set innerHTML(value) {
      assert.ok(value.includes('data-site-toggle'));
      this.toggle=new Node('button');this.area=new Node('div');
      this.area.hidden=true;
      this.toggle.nextElementSibling=this.area;
      this.append(this.toggle,this.area);
      this.area.search=new Node('input');this.area.list=new Node('div');this.area.status=new Node('p');
      this.area.append(this.area.search,this.area.list,this.area.status);
    }
    get firstElementChild(){return this.children[0];}
    get lastElementChild(){return this.children.at(-1);}
    get childElementCount(){return this.children.length;}
    append(...values){
      for(const v of values){if(typeof v==='object')v.parentElement=this;this.children.push(v);}
    }
    hasChildNodes(){return this.children.length>0 || !!this.textContent;}
    insertBefore(child,before){
      this.children=this.children.filter(v=>v!==child);
      this.children.splice(this.children.indexOf(before),0,child);
    }
    after(box){panel.box=box;panel.append(box);}
    replaceChildren(...values){this.children=[];this.textContent='';this.append(...values);}
    addEventListener(kind,fn){this.events[kind]=fn;}
    dispatch(kind){const e={target:this,currentTarget:this,isTrusted:true};this.events[kind]?.(e);this['on'+kind]?.(e);}
    click(){
      if(this.tagName==='A')opened.push({href:this.href,rel:this.rel,target:this.target,referrerPolicy:this.referrerPolicy});
      else this.dispatch('click');
    }
    setAttribute(k,v){this.attrs[k]=v;}
    contains(el){return el===this || this.children.some(v=>v?.contains?.(el));}
    closest(){return null;}
    querySelector(name){
      return {'#companion-panel':panel,'[data-companion-scroll]':scroll,'input':this.search,
        '[data-site-results]':this.list,'#companion-question':draft}[name]||null;
    }
    focus(){document.activeElement=this;}
  }
  const body=new Node('body'),root=new Node('aside'),panel=new Node('section'),scroll=new Node('div'),draft=new Node('textarea');
  body.append(root);root.append(panel);panel.append(scroll,draft);
  draft.value='未发业务稿 PRIVATE-DRAFT';
  const document={body,head:{append:el=>scripts.push(el)},documentElement:{dataset:{release:'1.18.38'}},
    createElement:tag=>new Node(tag),createTextNode:text=>text,querySelectorAll:()=>[],
    querySelector:()=>null,getElementById:()=>null,activeElement:null};
  const context=vm.createContext({
    document,location,URL,URLSearchParams,
    history:{replaceState(){}},addEventListener:(event,fn)=>{events[event]=fn;},
    requestAnimationFrame:fn=>{fn();return 1;},cancelAnimationFrame(){},setTimeout:fn=>fn(),
    fetch:async(url,options={})=>{
      fetches.push({url,options});
      assert.equal(url,'assistant-site-index.json');
      return {ok:true,json:async()=>[...catalog,{id:'routes',title:'路线费用参考',path:'路线',keys:'测试字段'}]};
    },
    HainanPolicyCases:preload?book:null,
    HainanPolicyGuide:standalone?{standalone:true,go:(id,index)=>{visits.push({id,index});return true;}}:undefined
  });
  context.window=context;
  vm.runInContext(code,context,{filename:'companion-actions.js'});
  const app=context.HainanPageActions.mount({root,current:()=>({identity,scene:standalone?'policy':'desk'}),scope:()=>scope,
    open(){panel.hidden=false;},close(){closed++;panel.hidden=true;},ask:()=>assert.fail('查找不应发问')});
  const {area,toggle}=panel.box;
  const {list,search,status}=area;
  return {context,events,panel,area,toggle,app,list,search,status,draft,fetches,opened,visits,scripts,location,
    closed:()=>closed,order:()=>{scope='order:second';},change:()=>{identity='other';},
    input:value=>{search.value=value;search.dispatch('input');},
    policy:id=>list.children.find(row=>row.dataset.sitePolicy===id),
    ready:()=>{context.HainanPolicyCases=book;scripts.at(-1).dispatch('load');}};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));
const button=row=>row.children.at(-1).firstElementChild;
const topic=id=>book.cases.find(row=>row.id===id);

async function run() {
  for(const base of ['/','/hainan-trade/']) {
    for(const page of ['desk.html','routes.html','compare.html']) {
      const f=fixture({base,page});
      assert.equal(f.scripts.length,0);
      f.toggle.click();
      await settle();
      assert.equal(f.scripts.length,0,'打开空查找不加载题库');
      f.input('  ');
      assert.equal(f.scripts.length,0);
      f.input('PRIVATE-QUERY');
      f.input('白云机场');
      assert.equal(f.scripts.length,1,'连续输入只需一个静态资源');
      const script=f.scripts[0],src=new URL(script.src,f.location);
      assert.equal(src.href,'https://preview.invalid'+base+'policy-cases.js?v=1.18.38');
      assert.equal(script.referrerPolicy,'no-referrer');
      assert.equal(f.fetches.length,1);
      assert.equal(f.fetches[0].options.referrerPolicy,'no-referrer');
      assert.doesNotMatch(JSON.stringify(f.fetches),/PRIVATE-|LOCAL-ORDER/);
      f.ready();
      await settle();
      const row=f.policy('visits');
      assert.ok(row);
      assert.match(row.children[1].textContent,/经广州白云机场中转/);
      assert.equal(f.opened.length,0);
      assert.equal(button(row).textContent,'新页看政策');
      button(row).events.click({isTrusted:false});
      assert.equal(f.opened.length,0);
      button(row).click();
      assert.deepEqual(f.opened,[{href:'https://preview.invalid'+base+'?policy=visits&case=2',
        target:'_blank',rel:'noopener noreferrer',referrerPolicy:'no-referrer'}]);
      assert.equal(f.draft.value,'未发业务稿 PRIVATE-DRAFT');
      assert.equal(f.closed(),0);
    }
  }
  const f=fixture({preload:true,page:'index.html'});
  f.toggle.click();
  await settle();
  for(const row of book.cases) {
    for(const query of [row.short,row.title,row.scope]) {
      f.input(query);
      const result=f.policy(row.id);
      assert.ok(result,query);
      assert.equal(f.list.children.filter(el=>el.dataset.sitePolicy===row.id).length,1);
    }
    for(const [index,variant] of row.variants.entries()) {
      f.input(variant.label);
      const result=f.policy(row.id);
      assert.ok(result,variant.label);
      button(result).click();
      const url=new URL(f.opened.at(-1).href);
      assert.equal(url.search,'?policy='+row.id+(index?'&case='+(index+1):''));
      assert.equal(url.hash,'');
    }
  }
  assert.equal(f.opened.length,45);
  assert.equal(f.scripts.length,0);
  const guides=catalog.filter(row=>row.capability);
  assert.equal(guides.length,8);
  for(const entry of guides) {
    f.input(entry.title);
    const feature=f.list.children.find(row=>row.dataset.siteFeature===entry.capability);
    assert.ok(feature,entry.title);
    assert.deepEqual(feature.children.at(-1).children.map(b=>b.textContent),['说明']);
  }
  f.input('零件 岛内普通客户');
  assert.ok(f.policy('resale'),'题目和情形可以一起查找');
  assert.match(f.policy('resale').children[1].textContent,/岛内普通客户/);
  f.input('广州 中转');
  assert.ok(f.policy('visits'),'多个词可以命中同一个情形');
  assert.match(f.policy('visits').children[1].textContent,/经广州白云机场中转/);
  for(const privateText of ['海南合盛橡胶','64,650.12','申报价格未在报道中列明','PRIVATE-ORDER',
    '未发业务稿','海南赞邦制药',book.sources.tax.url]) {
    f.input(privateText);
    assert.equal(f.list.children.filter(row=>row.dataset.sitePolicy).length,0);
  }
  assert.equal(f.app.perform('打开经广州白云机场中转'),null);
  assert.equal(f.app.perform('经广州白云机场中转可以吗？'),null);
  assert.equal(f.opened.length,45);

  for(const change of [x=>x.order(),x=>x.change(),x=>x.input('退货'),x=>x.toggle.click(),
    x=>{x.search.value='等待重绘';},x=>{x.panel.hidden=true;}]) {
    const state=fixture({preload:true});
    state.toggle.click();state.input('白云机场');
    const old=button(state.policy('visits'));
    change(state);
    old.click();
    assert.equal(state.opened.length,0);
  }
  const attached=fixture({preload:true,standalone:true,page:'index.html'});
  attached.toggle.click();
  attached.input('改去佛山或驻场');
  button(attached.policy('visits')).click();
  assert.deepEqual(attached.visits,[{id:'visits',index:2}]);
  assert.equal(attached.opened.length,0);
  assert.equal(attached.closed(),1);
  const unavailable=fixture();
  unavailable.toggle.click();await settle();
  unavailable.input('路线费用参考');
  unavailable.scripts[0].dispatch('error');
  await settle();
  assert.ok(unavailable.list.children.some(el=>el.children[0].textContent==='路线费用参考'));
  unavailable.input('白云机场');
  assert.equal(unavailable.scripts.length,2,'失败后再次主动搜索允许重试');
  unavailable.ready();await settle();
  assert.ok(unavailable.policy('visits'));
  const failed=fixture();
  failed.toggle.click();failed.input('白云机场');
  failed.scripts.at(-1).dispatch('error');await settle();
  assert.match(failed.status.textContent,/政策题库暂未载入/);
  failed.input('路线比较');
  assert.ok(failed.list.children.some(el=>el.children[0].textContent==='路线比较'));
  const stale=fixture();
  stale.toggle.click();stale.input('白云机场');stale.order();stale.ready();
  await settle();
  assert.equal(stale.policy('visits'),undefined);
  stale.input('白云机场');
  assert.ok(stale.policy('visits'));
  const tampered=fixture({preload:true});
  tampered.context.HainanPolicyCases={cases:[{...topic('visits'),id:'visits&order=PRIVATE-ORDER'},null]};
  tampered.toggle.click();tampered.input('白云机场');
  assert.equal(tampered.list.children.length,0);
  const blocked=fixture();
  blocked.context.document.head.append=()=>{throw Error('模拟脚本被阻止');};
  blocked.toggle.click();blocked.input('白云机场');await settle();
  assert.match(blocked.status.textContent,/政策题库暂未载入/);
  blocked.input('路线费用参考');
  assert.ok(blocked.list.children.some(el=>el.children[0].textContent==='路线费用参考'));
  const focused=fixture();
  focused.toggle.click();await settle();
  focused.input('路线比较');
  const first=focused.list.children[0];
  button(first).focus();
  focused.ready();await settle();
  assert.equal(focused.list.children[0],first,'延迟加载不能替换正在操作的结果');

  const delayed=fixture();
  delayed.toggle.click();delayed.input('白云机场');
  delayed.toggle.click();
  delayed.ready();await settle();
  assert.equal(delayed.area.hidden,true);
  assert.equal(delayed.opened.length,0);

  const explicit=fixture();
  assert.equal(explicit.app.perform('海外仓滞销、退货怎么办？'),null);
  assert.equal(explicit.scripts.length,0);
  explicit.app.perform('全站搜索白云机场');
  assert.equal(explicit.scripts.length,1);
  explicit.ready();await settle();
  assert.ok(explicit.policy('visits'));
  assert.equal(explicit.opened.length,0);
  const restored=fixture();
  restored.location.search='?assistantFind=PRIVATE-RESTORE';
  restored.events.load();
  assert.equal(restored.scripts.length,0);
  assert.equal(restored.opened.length,0);
  console.log('全站查找通过。根路径与子路径三类业务页、15 个题名与范围、45 个情形、主动打开和迟到结果保护。Node 内存替身。');
}
run().catch(error=>{console.error(error);process.exitCode=1;});
