'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const source=name=>readFileSync(__dirname+'/'+name,'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const scope={id:'hint1',revision:2,version:1,kind:'export_hint',target:'export_scope',fields:['scopeA','scopeB'],
  title:'报价只到港，怎么选范围？',explanation:'补齐到约定交货点的费用和天数后，再按全程比较。'};
const paid={...scope,id:'hint2',target:'export_received',fields:['advance','later'],
  title:'预付比例能当作已收款吗？',explanation:'实收按到账记录填。'};
function events(node={}){
  const listeners=new Map();
  return Object.assign(node,{
    addEventListener(kind,f){if(!listeners.has(kind))listeners.set(kind,[]);listeners.get(kind).push(f);},
    async emit(kind){for(const f of listeners.get(kind)||[])await f({type:kind});},
    dispatchEvent(e){return this.emit(e.type);}
  });
}
function visitor(){
  const host={hidden:false,dataset:{exportStep:'home'},received:false,querySelector(selector){
    assert.equal(selector,'#eq-receivable:not([hidden])[data-ar-page="received"]');
    return this.received;
  }};
  const replies=[],reads=[];
  const document=events({getElementById:id=>id==='export-quote'?host:null});
  const app=events({document,AbortSignal,HainanCompanion:{refresh(){}},HainanExportAssistant:{},
    async fetch(path,opt){
      reads.push([path,opt]);
      const result=await replies.shift();
      return {ok:true,json:async()=>result};
    }});
  app.window=app;
  runInNewContext(source('studio-export-help.js'),app);
  runInNewContext(source('export-quote-context.js'),app);
  return {app,host,replies,reads,current:app.HainanExportHelp.current,
    step:async k=>{host.dataset.exportStep=k;await app.emit('export-step-change');}};
}
test('访客只在相应一步看到一个已发布问题，打开回款核对不碰实收数据',async()=>{
  const {app,host,replies,reads,current,step}=visitor();
  for(const name of ['home','cost','time','price','funding','result'])await step(name);
  assert.equal(reads.length,0);
  replies.push({ok:true,exportHints:[scope,{...scope,title:'重复版本'},paid]});
  await step('routeA');
  assert.equal(current().title,scope.title);
  const reply=q=>app.HainanExportDecision.reply(q,{orderId:'private-order',flow:'export'});
  assert.equal(reply(scope.title),scope.explanation);
  await step('routeB');
  assert.equal(current().title,scope.title);
  await step('receivable');
  assert.equal(current(),null);
  host.received=true;
  await app.emit('hainan:receipt-view');
  assert.equal(reply(paid.title),paid.explanation);
  assert.equal(reply(scope.title),'');
  host.received=false;
  await app.emit('hainan:receipt-view');
  assert.equal(current(),null);
  assert.equal(reads.length,1);
  const [path,options]=reads[0];
  assert.equal(path,'api/classroom/published');
  assert.deepEqual(Object.keys(options).sort(),['cache','credentials','referrerPolicy','signal']);
  assert.equal(options.referrerPolicy,'no-referrer');
  assert.equal(options.body,undefined);
  assert.equal(options.cache,'no-store');
});
test('撤回、空回包、错位置、无效版次和旧请求迟到，都不会复活旧提示',async()=>{
  const {app,host,replies,step,current}=visitor();
  let resolve;
  replies.push(new Promise(f=>{resolve=f;}),{ok:true,exportHints:[]});
  const pending=step('routeA');
  await app.emit('hainan:classroom-published');
  resolve({ok:true,exportHints:[scope]});
  await pending;
  assert.equal(current(),null);
  for(const bad of [{version:2},{target:'__proto__'},{fields:['advance']},{revision:0},{id:1},{kind:'field_note'},{title:' '}]){
    replies.push({ok:true,exportHints:[{...scope,...bad}]});
    await app.emit('focus');
    assert.equal(current(),null);
  }
  for(const empty of [{ok:true},{ok:false,exportHints:[scope]},null]){
    replies.push({ok:true,exportHints:[scope]},empty);
    await app.emit('focus');
    assert.equal(current().title,scope.title);
    host.hidden=true;
    assert.equal(current(),null);
    host.hidden=false;
    await app.emit('hainan:classroom-published');
    assert.equal(current(),null);
  }
});
class NodeStub{
  constructor(tag){this.tag=tag;this.children=[];this.dataset={};events(this);}
  append(...nodes){for(const node of nodes){node.parent=this;this.children.push(node);}}
  prepend(node){node.parent=this;this.children.unshift(node);}
  replaceChildren(...nodes){this.children=[];this.append(...nodes);}
  replaceWith(node){node.parent=this.parent;this.parent.children[this.parent.children.indexOf(this)]=node;}
  remove(){this.parent.children=this.parent.children.filter(x=>x!==this);}
  closest(tag){return this.tag===tag?this:this.parent?.closest(tag);}
  setAttribute(k,v){this[k]=v;}
  all(){return [this,...this.children.flatMap(x=>x.all())];}
  querySelectorAll(s){
    if(s==='[data-studio-preview]')return this.all().filter(x=>x.dataset.studioPreview);
    if(s==='[data-studio-inventory]')return [];
    return [];
  }
  querySelector(s){
    if(s==='#tariff-companion [data-companion-scroll]')return this;
    const id=s.match(/^\[data-studio-preview="([^"]+)"\]$/)?.[1];
    return id?this.all().find(n=>n.dataset.studioPreview===id):null;
  }
  byText(t){return this.all().find(n=>n.textContent===t);}
}
async function owner(allowed=true,legacy=false){
  const document=new NodeStub('document');
  document.createElement=tag=>new NodeStub(tag);
  const requests=[];
  let id=0,fail=true,item;
  const next={...scope,evidenceId:'EXP-SCOPE-01',evidenceReason:'只到港缺少末段。'};
  const inventory=()=>({items:item?[item]:[],...legacy?{}:{exportReview:{next:item?null:next,total:2,remaining:item?1:2}}});
  const app=events({document,location:{search:'',hash:''},URLSearchParams,URL,crypto:{randomUUID:()=>'test-'+(++id)},
    HainanCompanion:{refresh(){}},CustomEvent:class {constructor(type){this.type=type;}},
    async fetch(path,opts){
      const body=opts.body?JSON.parse(opts.body):undefined;
      requests.push([path,body]);
      const ok=data=>({ok:true,json:async()=>({ok:true,...data})});
      if(path==='api/studio/status')return ok({owner:allowed});
      if(path==='api/owner/studio')return ok(inventory());
      if(path==='api/owner/improve'){
        if(!body.catalog)return ok({items:[],total:11,remaining:11,mode:'harness',reason:'本次暂缓。'});
        if(fail){fail=false;throw Error('回执中断');}
        item={id:'only',kind:'export_hint',revision:1,status:'draft',exercise:next,validation:{ok:true}};
        return ok({catalog:'export',items:[item],remaining:1,total:2,mode:'harness',reason:'先看报价范围。'});
      }
      if(path==='api/owner/publish'||path==='api/owner/withdraw'){
        item={...item,revision:item.revision+1,status:path.endsWith('publish')?'published':'withdrawn'};
        return ok({item});
      }
      throw Error(path);
    }});
  app.window=app;
  runInNewContext(source('owner-studio.js'),app);
  await tick();
  return {app,document,requests};
}
test('站长展开仅读，分册失败重试沿用原号，预览与发布、撤回独立',async()=>{
  const {document:d,requests}=await owner();
  const group=d.byText('管理网站内容').parent;
  group.open=true;
  await group.emit('toggle');
  assert.deepEqual(requests.map(r=>r[0]),['api/studio/status','api/owner/studio','api/owner/studio']);
  assert.ok(d.all().some(n=>n.textContent?.includes('只到港缺少末段')));
  const control=d.byText('检查出口步骤并起草');
  await control.emit('click');
  assert.equal(control.textContent,'重试检查');
  await d.byText('检查并起草').emit('click');
  await control.emit('click');
  assert.deepEqual(requests.filter(r=>r[0]==='api/owner/improve').map(r=>r[1]),[
    {requestId:'test-1',catalog:'export'},{requestId:'test-2'},{requestId:'test-1',catalog:'export'}]);
  assert.ok(!requests.some(r=>r[0]==='api/owner/publish'));
  assert.ok(d.byText(scope.explanation));
  assert.ok(!d.byText('发布到关税小课堂'));
  await d.byText('发布到出口助手').emit('click');
  await d.byText('撤回发布').emit('click');
  assert.deepEqual(requests.slice(-2),[
    ['api/owner/publish',{id:'only',revision:1,requestId:'only.1.publish'}],
    ['api/owner/withdraw',{id:'only',revision:2,requestId:'only.2.withdraw'}]]);
  assert.equal(control.hidden,true);
});
test('旧版站长服务不显示出口入口，普通访客不读取库存',async()=>{
  const old=await owner(true,true);
  assert.equal(old.document.byText('检查出口步骤并起草').parent.hidden,true);
  const guest=await owner(false);
  assert.equal(guest.document.byText('管理网站内容'),undefined);
  assert.deepEqual(guest.requests,[['api/studio/status',undefined]]);
});
