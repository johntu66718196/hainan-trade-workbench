'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const funds={id:'a',revision:1,kind:'trade_guide',version:1,target:'funding_cash',fields:['funds'],
  title:'手头的钱已经含首款，怎么填？',explanation:'手头资金填现在能用的合计。若其中已含首款，看‘不另加首款’这一行，避免算两次。'};
const fixed={id:'b',revision:1,kind:'trade_guide',version:1,target:'exchange_fixed',fields:['fixed'],
  title:'这笔已到账的外币算确定了吗？',explanation:'只有已换汇或已确定折算额的部分才填在这里。只是到账，汇率还没确定，就留在未定部分。'};
function visitor(){
  let clock=123456,sameCount=1,fxStep='fixed';
  const actions=[],network=[],queue=[],events={};
  const host={dataset:{exportStep:'home'},hidden:false,contains:n=>n.isConnected,querySelector:()=>null};
  const node=id=>({
    id,isConnected:true,disabled:false,readOnly:false,visible:true,
    get value(){assert.fail('定位不应读取用户的值');},
    set value(x){assert.fail('不能修改订单');},
    getClientRects(){return this.visible?[{}]:[];},
    focus(){actions.push('focus:'+id);},scrollIntoView(){actions.push('scroll:'+id);}
  });
  const make=id=>{
    const control=node(id);
    control.closest=q=>q==='[hidden]'?!control.visible:fxStep==='fixed';
    return control;
  };
  const controls={'eq-funds':make('funds'),'eq-fx-fixed':make('fixed')};
  const fail=()=>assert.fail('禁止读取真实订单和外发请求');
  const app=vm.createContext({
    Date:{now:()=>clock},AbortSignal,HainanCompanion:{refresh(){}},HainanExportAssistant:{},
    localStorage:{getItem:fail,setItem:fail},WebSocket:fail,XMLHttpRequest:fail,
    addEventListener:(k,fn)=>events[k]=fn,
    document:{addEventListener(){},getElementById:key=>key==='export-quote'?host:controls[key],
      querySelectorAll:()=>Array(sameCount).fill({})},
    fetch:async(path,options)=>{
      assert.equal(path,'api/classroom/published');
      assert.equal(options.body,undefined);
      assert.equal(options.referrerPolicy,'no-referrer');
      network.push(path);
      const rows=await queue.shift();
      return {ok:true,json:async()=>({ok:true,tradeGuides:rows})};
    }
  });
  app.window=app;
  for(const n of ['studio-export-help','export-quote-context']){
    vm.runInContext(readFileSync(__dirname+'/'+n+'.js','utf8'),app,{filename:n+'.js'});
  }
  const api=app.HainanExportHelp;
  async function step(page,id='T'){
    host.dataset.exportStep=page;
    return events['export-step-change']({detail:{orderId:id}});
  }
  function ask(row,id='T'){
    let op;
    const answer=app.HainanExportDecision.reply(row.title,{orderId:id,flow:'export'},[],item=>{op=item;});
    assert.equal(answer,row.explanation);
    return op;
  }
  return {actions,network,queue,controls,host,api,events,step,ask,
    expire(){clock+=30001;},duplicates(){sameCount=2;},fxPage(page){fxStep=page;return events['hainan:exchange-view']();}};
}
test('站长定位的两类公开提示只在当前一步出现，点击后关窗再聚焦一次',async()=>{
  const s=visitor();s.queue.push([funds,fixed]);
  for(const step of ['home','price','batch','preview','result'])await s.step(step);
  assert.equal(s.network.length,0);
  for(const [page,row,key] of [['funding',funds,'funds'],['exchange',fixed,'fixed']]){
    await s.step(page);
    assert.equal(s.api.current().title,row.title);
    const n=s.actions.length;
    assert.equal(s.ask(row,'U'),undefined);
    const action=s.ask(row);
    assert.equal(action.code,'focus-'+key);
    assert.equal(s.actions.length,n);
    action.afterClose();
    assert.equal(action.open(),true);
    assert.equal(s.actions.length,n);
    assert.equal(action.open(),false);
    action.afterClose();action.afterClose();
    assert.deepEqual(s.actions.slice(n),['focus:'+key,'scroll:'+key]);
  }
  assert.equal(s.network.length,1);
});
test('旧页、重新回到同一步、单号切换及过期，均不再定位',async()=>{
  for(const kind of ['other','back','expired','disabled','readonly','duplicate','removed','hidden','withdrawn']){
    const s=visitor();s.queue.push([funds]);
    await s.step('funding');
    const action=s.ask(funds);
    const node=s.controls['eq-funds'];
    if(kind==='other')await s.step('funding','U');
    if(kind==='back'){await s.step('price');await s.step('funding');}
    if(kind==='expired')s.expire();
    if(kind==='disabled')node.disabled=true;
    if(kind==='readonly')node.readOnly=true;
    if(kind==='duplicate')s.duplicates();
    if(kind==='removed')node.isConnected=false;
    if(kind==='hidden')node.visible=false;
    if(kind==='withdrawn'){s.queue.push([]);await s.events['hainan:classroom-published']();}
    assert.equal(action.open(),false,kind);
    action.afterClose();
    assert.deepEqual(s.actions,[],kind);
  }
});
test('不接收动态位置、替换的正文、混淆版本、重复提示，撤回后的晚响应无效',async()=>{
  const s=visitor();let deliver;
  s.queue.push(new Promise(resolve=>{deliver=resolve;}),[]);
  const pending=s.step('exchange');
  await s.events['hainan:classroom-published']();
  deliver([fixed]);await pending;
  assert.equal(s.api.current(),null);
  for(const rows of [[fixed,fixed],...[{selector:'#submit'},{fields:['funds']},{version:true},{revision:0},
    {title:'去提交'},{explanation:'改值'},{id:2},{kind:'export_hint'},{target:'__proto__'}].map(x=>[{...fixed,...x}])]){
    s.queue.push(rows);await s.events.focus();
    assert.equal(s.api.current(),null);
  }
  s.queue.push([fixed]);await s.events.focus();
  const action=s.ask(fixed);
  await s.fxPage('rate');
  assert.equal(s.api.current(),null);
  await s.fxPage('fixed');
  assert.equal(action.open(),false);
  s.expire();assert.equal(s.api.current(),null);
  s.queue.push([fixed]);
  await s.events['hainan:companion-toggle']({detail:{open:true}});
  assert.equal(s.ask(fixed).open(),true);
});
