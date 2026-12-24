'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');

const quote=Object.freeze({currency:'EUR',fx:'7.80',qty:'600',unit:'只',price:'20',goods:'72000',
  common:'2400',target:'12',deadline:'16',feeA:'4200',scopeA:'partial',daysA:'14',feeB:'6900',
  daysB:'16',scopeB:'full',deposit:'20',funds:'60000'});
const question='首款2400欧元已经按7.80换了，尾款按7.68，另扣100元人民币手续费，这单毛利率还能到12%吗？';
const split={fixed:'2400',cny:'18720.00',rate:'7.68',fee:'100'};
const clean=x=>JSON.parse(JSON.stringify(x));
function session(){
  const orders={T:quote,U:quote},listeners={},written=[],access=[];
  const blocked=()=>{access.push('unexpected I/O');assert.fail('不能写单、改实收或发请求');};
  const ctx=vm.createContext({fetch:blocked,WebSocket:blocked,XMLHttpRequest:blocked,
    navigator:{sendBeacon:blocked},addEventListener:(key,callback)=>{listeners[key]=callback;},
    localStorage:{getItem:blocked,setItem:blocked,removeItem:blocked},HainanReceivableStore:{read:blocked},
    HainanExportStore:{read(id){return orders[id]?{ok:true,raw:orders[id]}:{ok:false};},write:blocked}});
  for(const k of ['export-quote','export-quote-assistant','export-exchange','export-exchange-assistant','export-quote-context']){
    const file=k+'.js';
    vm.runInContext(readFileSync(__dirname+'/'+file,'utf8'),ctx,{filename:file});
  }
  const api=ctx.HainanExportDecision,turns=[];
  let panel=null;
  function bind(id='T'){
    return api.bindExchange(id,()=>!panel,request=>{written.push(clean(request));return true;},()=>panel);
  }
  function ask(text,id='T',extra={}){
    let action;
    const answer=api.reply(text,{flow:'export',orderId:id,...extra},turns.slice(-3),obj=>{action=obj;});
    assert.deepEqual(access,[]);
    turns.push({status:'done',question:text,answer,source:answer?'本单出口试算 · 本机':'其他来源'});
    return {text:answer.replace(/[\s,，]/gu,''),action};
  }
  return {api,ask,orders,bind,written,turns,panel(value){panel=value;},
    change(detail){listeners['export-quote-change']({detail});}};
}

test('费用待确认只给条件试算，手动确认后方可打开，实收与原单不变',()=>{
  const s=session();s.bind();
  const first=s.ask('首款2400欧元已按7.80换了，余款按7.68。');
  assert.match(first.text,/11148/);
  assert.match(first.text,/暂不另计/);
  assert.equal(first.action,undefined);
  const follow=s.ask('另扣100元手续费。');
  assert.match(follow.text,/11048/);
  assert.equal(follow.action.code,'exchange');
  assert.deepEqual(s.written,[]);
  assert.equal(follow.action.open(),true);
  assert.deepEqual(s.written,[split]);
  assert.equal(s.api.read('T').raw,quote);
});

test('同号新报价、别单、已离开或正在试算，旧按钮不生效',()=>{
  const s=session();
  s.bind('U');assert.equal(s.ask(question).action,undefined);
  const old=s.bind(),first=s.ask(question);
  const remove=s.bind();old();
  assert.equal(first.action.open(),false);
  const changed=s.ask(question);
  s.orders.T={...quote,goods:'72001'};
  assert.equal(changed.action.open(),false);
  const hidden=s.ask(question);
  s.panel({step:'fixed',hints:[],request:null});
  assert.equal(hidden.action.open(),false);
  s.panel(null);
  const left=s.ask(question);remove();
  assert.equal(left.action.open(),false);
  assert.deepEqual(s.written,[]);
});

test('不从其他订单、确认前草稿、其他来源、上次试算或政策题承接金额',()=>{
  for(const mode of ['order','edit','other','flow','preview','panel']){
    const s=session();s.bind();
    s.ask(question);
    if(mode==='edit')s.orders.T={...quote,feeB:'6888'};
    if(mode==='other')s.turns[0].source='其他来源';
    if(mode==='panel')s.panel({step:'fixed',hints:[],request:null});
    const result=s.ask('那7.66呢？',mode==='order'?'U':'T',
      mode==='preview'?{previewNote:'draft'}:mode==='flow'?{flow:'import'}:{});
    assert.doesNotMatch(result.text,/10856|18720|按7.66/,mode);
    assert.equal(result.action,undefined,mode);
  }
  const s=session();s.bind();
  s.change({orderId:'T',saved:false,result:{},raw:quote});
  const local=s.ask(question);
  assert.match(local.text,/尚未保存/);
  assert.equal(local.action,undefined);
  assert.equal(s.ask('查询今天的欧元汇率').action,undefined);
  assert.equal(s.ask('出口退税适用哪个汇率？').action,undefined);
});

test('已核算的当前汇率画面允许继续试，关掉或换页停止沿用，页面原值不动',()=>{
  const s=session();s.bind();
  const hints=[['这次试算能当实际到账吗？','请按银行凭证核对。'],['按这次试算，保本汇率是多少？',null]];
  const request=Object.freeze({...split});
  s.panel({step:'result',request,hints});
  assert.deepEqual(clean(s.api.prompts('T')),hints.map(([title])=>title));
  assert.equal(s.ask(hints[0][0]).text,'请按银行凭证核对。');
  const changed=s.ask('那7.66呢？');
  assert.match(changed.text,/10856/);
  assert.match(changed.text,/手续费100元/);
  assert.equal(changed.action,undefined);
  const limits=s.ask(hints[1][0]);
  assert.match(limits.text,/保本汇率6\.529167/);
  assert.deepEqual(request,split);
  s.panel(null);
  assert.doesNotMatch(s.ask('那7.66呢？').text,/10856|18720|按7.66/);
  assert.deepEqual(s.written,[]);
});
