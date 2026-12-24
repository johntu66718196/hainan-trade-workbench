'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const source=name=>readFileSync(__dirname+'/'+name,'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function events(node={}){
  const listeners=new Map();
  return Object.assign(node,{
    addEventListener(kind,f){if(!listeners.has(kind))listeners.set(kind,[]);listeners.get(kind).push(f);},
    async emit(kind){for(const f of listeners.get(kind)||[])await f({type:kind});},
    dispatchEvent(e){return this.emit(e.type);}
  });
}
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

// 与 test-studio-export-ui.cjs 同一 DOM 替身。只返回内存里的站长清单和回执。
const funding={kind:'trade_guide',target:'funding_cash',version:1,fields:['funds'],evidenceId:'CASH-01',
  title:'手头的钱已经含首款，怎么填？',explanation:'手头资金填现在能用的合计。若其中已含首款，看‘不另加首款’这一行，避免算两次。',
  evidenceReason:'虚构双屏核对中，首款是否另计会让周转结论从有余转为不足。不能据此推断真实用户频次。'};
const fixed={kind:'trade_guide',target:'exchange_fixed',version:1,fields:['fixed'],evidenceId:'FX-01',
  title:'这笔已到账的外币算确定了吗？',explanation:'只有已换汇或已确定折算额的部分才填在这里。只是到账，汇率还没确定，就留在未定部分。',
  evidenceReason:'虚构分批折算复核中，已收未换与已换会得到不同的目标毛利结论。不能当作实际收款记录。'};
const draft=(exercise=funding)=>({id:'t-'+exercise.target,kind:'trade_guide',exercise,revision:1,status:'draft',validation:{ok:true}});
const receipt=(patch={})=>({catalog:'guidance',total:2,remaining:1,items:[draft()],mode:'harness',reason:'先核对重复计入首款的风险。',...patch});
const words=node=>node.all().map(n=>n.textContent).filter(Boolean).join('\n');
const toggle=async(node,open=true)=>{node.open=open;await node.emit('toggle');};
const summary='说明并定位',start='检查并起草引导',publish='发布这条引导';
async function owner(patch={}){
  const document=new NodeStub('document');
  document.createElement=tag=>new NodeStub(tag);
  const state={owner:true,guidanceReview:{total:2,remaining:2},items:[],...patch};
  const requests=[],responses=[],changes=[];
  let id=0;
  const app=events({document,location:{search:'',hash:''},URLSearchParams,URL,crypto:{randomUUID:()=>'req-'+(++id)},
    HainanCompanion:{refresh(){}},CustomEvent:class {constructor(type){this.type=type;}},
    async fetch(path,opts){
      assert.equal(opts.credentials,'same-origin');
      assert.equal(opts.cache,'no-store');
      const body=opts.body?JSON.parse(opts.body):undefined;
      requests.push([path,body]);
      const ok=data=>({ok:true,json:async()=>({ok:true,...data})});
      if(path==='api/studio/status')return ok({owner:state.owner});
      if(path==='api/owner/studio')return ok({items:state.items,exportReview:state.exportReview,guidanceReview:state.guidanceReview});
      if(path==='api/studio/logout'){state.owner=false;return ok({});}
      if(path==='api/owner/improve'){
        const data=await responses.shift();
        if(!data||data instanceof Error)throw Error('回执中断');
        if(data.error)return {ok:false,status:data.error,json:async()=>({ok:false})};
        return ok(data);
      }
      if(path==='api/owner/publish'||path==='api/owner/withdraw'){
        if(state.actionReply)return ok({item:state.actionReply});
        const before=state.items.find(i=>i.id===body.id);
        const item={...before,revision:before.revision+1,status:path.endsWith('publish')?'published':'withdrawn'};
        state.items=[item];
        return ok({item});
      }
      throw Error('未开放的请求');
    }});
  app.window=app;
  app.addEventListener('hainan:classroom-published',()=>changes.push('refresh'));
  runInNewContext(source('owner-studio.js'),app);
  await tick();
  const manager=document.byText('管理网站内容')?.parent;
  const open=async()=>{
    await toggle(manager);
    const group=document.byText(summary)?.parent;
    assert.equal(group?.tag,'details');
    assert.ok(!group.hidden);
    await toggle(group);
    return document.byText(start);
  };
  return {app,d:document,state,requests,responses,changes,manager,open};
}

test('只给已登录站长按需展开，展开不发起检查，旧服务和异常计数不接入',async()=>{
  const guest=await owner({owner:false});
  assert.equal(guest.manager,undefined);
  assert.deepEqual(guest.requests,[['api/studio/status',undefined]]);
  for(const guidanceReview of [undefined,null,{total:2,remaining:-1},{total:2,remaining:'1'},{total:3,remaining:2},{total:2,remaining:0}]){
    const {d,manager}=await owner({guidanceReview});
    await toggle(manager);
    assert.ok(!d.byText(summary)||d.byText(summary).parent.hidden);
    assert.ok(d.byText('检查并起草'));
  }
  const {d,manager,requests}=await owner();
  assert.ok(!manager.open);
  await toggle(manager);
  const group=d.byText(summary).parent;
  assert.equal(group.parent,manager);
  assert.ok(!group.open);
  await toggle(group);
  assert.match(words(group),/最多.*一条.*暂缓/);
  assert.match(words(group),/访客.*改值.*发布.*你决定/);
  assert.equal(d.byText(funding.title),undefined);
  assert.equal(d.byText(fixed.title),undefined);
  assert.deepEqual(requests.map(r=>r[0]),['api/studio/status','api/owner/studio','api/owner/studio']);
});

test('暂缓、空计划、全部有记录分别说明原因，主目录空计划也不宣称已选出',async()=>{
  const {d,responses,open,requests}=await owner();
  const control=await open();
  for(const [mode,reason] of [['hold','暂时没有可用规划。'],['harness','两项都需要更多依据。'],['complete','全部已有记录。']]){
    responses.push(receipt({mode,reason,items:[],remaining:mode==='complete'?0:2}));
    await control.emit('click');
    const text=words(d.byText(summary).parent);
    assert.ok(text.includes(reason));
    assert.doesNotMatch(text,/已选出|已接入/);
    if(mode!=='complete')assert.match(text,/暂缓/);
    assert.equal(d.querySelectorAll('[data-studio-preview]').length,0);
  }
  assert.ok(control.hidden);
  responses.push({items:[],mode:'harness',reason:'本次不选。',total:11,remaining:11});
  await d.byText('检查并起草').emit('click');
  assert.doesNotMatch(words(d),/已选出/);
  assert.deepEqual(requests.filter(([p])=>p==='api/owner/improve').map(r=>r[1]),[
    {requestId:'req-1',catalog:'guidance'},{requestId:'req-2',catalog:'guidance'},
    {requestId:'req-3',catalog:'guidance'},{requestId:'req-4'}]);
});

for(const [exercise,label,where] of [[fixed,'回到已确定的外币金额','换汇'],[funding,'回到手头资金','垫资']]){
  test(exercise.target+' 按实际选择预览字段、说明与依据，发布和撤回均须另点',async()=>{
    const {d,open,state,responses,requests,changes}=await owner();
    const control=await open();
    const item=draft(exercise);
    state.items=[item];state.guidanceReview.remaining=1;
    responses.push(receipt({items:[item],reason:'核对本次试算的差异。'}));
    await control.emit('click');
    const previews=d.querySelectorAll('[data-studio-preview]');
    assert.equal(previews.length,1);
    const box=previews[0],content=words(box);
    assert.equal(box.closest('details').open,true);
    for(const phrase of [exercise.title,exercise.explanation,exercise.evidenceId,exercise.evidenceReason,label,where])
      assert.ok(content.includes(phrase),phrase);
    assert.match(content,/只定位.*不改值.*不跳页.*不存单/);
    assert.match(words(d),/核对本次试算的差异/);
    assert.equal(box.byText(label)?.tag==='button',false);
    assert.equal(d.byText('发布到关税小课堂'),undefined);
    assert.equal(d.byText('发布到出口助手'),undefined);
    assert.deepEqual(requests.filter(([,b])=>b),[['api/owner/improve',{requestId:'req-1',catalog:'guidance'}]]);
    const publishButton=box.byText(publish);
    await publishButton.emit('click');
    assert.match(words(d),/引导已发布/);
    await d.byText('撤回发布').emit('click');
    assert.match(words(d),/引导已撤回/);
    assert.equal(d.byText(publish),undefined);
    await publishButton.emit('click');
    assert.deepEqual(changes,['refresh','refresh']);
    assert.deepEqual(requests.filter(([,b])=>b).slice(1),[
      ['api/owner/publish',{id:item.id,revision:1,requestId:item.id+'.1.publish'}],
      ['api/owner/withdraw',{id:item.id,revision:2,requestId:item.id+'.2.withdraw'}]]);
  });
}

test('三册各自重试，乱序和跨册回执、无效模式、伪造模板都不能生成预览',async()=>{
  const next={kind:'export_hint',target:'export_scope',version:1,title:'旧提示',evidenceReason:'测试依据'};
  const {d,responses,open,requests}=await owner({exportReview:{next}});
  const control=await open(),legacy=d.byText('检查出口步骤并起草');
  responses.push(Error(),Error(),receipt(),receipt());
  await control.emit('click');
  await legacy.emit('click');
  await legacy.emit('click');
  await d.byText('检查并起草').emit('click');
  assert.deepEqual(requests.filter(([,b])=>b).map(r=>r[1]),[
    {requestId:'req-1',catalog:'guidance'},{requestId:'req-2',catalog:'export'},{requestId:'req-2',catalog:'export'},{requestId:'req-3'}]);
  assert.equal(d.byText(publish),undefined);
  const malformed=[{catalog:'export'},{mode:'local'},{mode:'hold'},{mode:'complete'},{total:11},{remaining:-1},
    {reason:''},{items:[draft(),draft(fixed)]},{items:[{...draft(),kind:'export_hint'}]},{items:[{...draft(),revision:0}]},
    {items:[{...draft(),validation:{ok:false}}]},{items:[{...draft(),id:'"]'}]}];
  for(const change of [{target:'__proto__'},{kind:'exercise'},{version:2},{fields:['fixed']},{fields:['funds','fixed']},
    {title:'另一题'},{explanation:'改值'},{evidenceId:'FX-01'},{evidenceReason:'未核对'},{url:'invalid'}]){
    malformed.push({items:[draft({...funding,...change})]});
  }
  for(const patch of malformed){
    responses.push(receipt(patch));
    await control.emit('click');
    assert.equal(control.textContent,'重试检查',JSON.stringify(patch));
    assert.equal(d.querySelectorAll('[data-studio-preview]').length,0);
    assert.deepEqual(requests.at(-1)[1],{requestId:'req-1',catalog:'guidance'});
  }
  responses.push(receipt({mode:'hold',items:[],remaining:2,reason:'证据不足。'}));
  await control.emit('click');
  assert.match(words(d),/证据不足/);
  assert.doesNotMatch(words(d),/已选出/);
});

test('旧服务、会话失效和退出均清空引导状态，晚回执不能复活',async()=>{
  const {d,open,state,responses,requests,manager}=await owner();
  const control=await open();
  let resolve;
  responses.push(new Promise(done=>{resolve=done;}));
  const pending=control.emit('click');
  state.guidanceReview=undefined;
  await toggle(manager,false);await toggle(manager);
  resolve(receipt());await pending;
  assert.ok(!d.byText(summary)||d.byText(summary).parent.hidden);
  assert.equal(d.byText(publish),undefined);
  state.guidanceReview={total:2,remaining:2};
  await toggle(manager,false);await toggle(manager);
  responses.push({error:401});
  await d.byText(start).emit('click');
  assert.equal(d.byText('管理网站内容'),undefined);
  assert.deepEqual(requests.at(-1)[1],{requestId:'req-2',catalog:'guidance'});
  const second=await owner();
  const check=await second.open();
  second.responses.push(new Promise(done=>{resolve=done;}));
  const wait=check.emit('click');
  await second.d.byText('退出').emit('click');
  resolve(receipt());await wait;
  assert.equal(second.d.byText(summary),undefined);
  assert.equal(second.d.byText(publish),undefined);
  assert.equal(second.app.HainanStudio.isActive(),false);
});

test('撤回后迟到的同号草稿和错误版次都不能恢复发布按钮',async()=>{
  const withdrawn={...draft(),revision:3,status:'withdrawn'};
  const {d,open,state,responses,manager}=await owner({items:[withdrawn],guidanceReview:{total:2,remaining:1}});
  const control=await open();
  responses.push(receipt());
  await control.emit('click');
  assert.equal(d.byText(publish),undefined);
  assert.match(words(d),/已撤回/);
  for(const revision of [3,4]){
    state.items=[{...draft(),revision}];
    await toggle(manager,false);await toggle(manager);
    assert.equal(d.byText(publish),undefined);
  }
});

test('发布回执仍是草稿时重读状态，不误报发布或撤回',async()=>{
  const {d,open,requests}=await owner({items:[draft()],guidanceReview:{total:2,remaining:1},
    actionReply:{...draft(),revision:2}});
  await open();
  await d.byText(publish).emit('click');
  assert.equal(requests.at(-1)[0],'api/owner/studio');
  assert.doesNotMatch(words(d),/引导已发布|引导已撤回/);
  assert.match(words(d),/目前是第 1 版.*草稿/);
});

test('旧服务不展示残留的引导清单，字段损坏、未知版本及错题内容不能回落到课堂',async()=>{
  for(const row of [draft({...fixed,version:2}),draft({...fixed,fields:['funds']}),draft({...funding,explanation:fixed.explanation}),
    {...draft(),kind:'exercise'},{...draft(),status:['draft']},draft({...fixed,script:'invalid'})]){
    const {d,manager}=await owner({items:[row]});
    await toggle(manager);
    assert.equal(d.querySelectorAll('[data-studio-preview]').length,0);
  }
  const {d,manager,state}=await owner({items:[draft()]});
  await toggle(manager);
  assert.ok(d.byText(publish));
  state.guidanceReview=null;
  await toggle(manager,false);await toggle(manager);
  assert.equal(d.querySelectorAll('[data-studio-preview]').length,0);
  assert.ok(!d.byText(summary)||d.byText(summary).parent.hidden);
});
