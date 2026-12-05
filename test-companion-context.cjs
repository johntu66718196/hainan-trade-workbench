'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const script = fs.readFileSync(path.join(__dirname, 'companion-context.js'), 'utf8');
const data = new Map();
function reload() {
  const page = vm.createContext({URL, sessionStorage:{
    getItem:key=>data.get(key)??null, setItem:(key,value)=>data.set(key,value),removeItem:key=>data.delete(key)
  }});
  vm.runInContext(script,page);
  return page.HainanContinuity;
}
let app=reload();
const ownPump={scene:'journey',status:'done',question:'我刚好是做泵的，假如把泵从海南卖到内地怎么样？',answer:'假设在海南组装进口泵芯。'};
const ownSale={scene:'journey',status:'done',question:'我想卖到江苏。'};
assert.deepEqual(Array.from(app.formQuestions([ownPump,ownSale])),[ownPump.question,ownSale.question]);
assert.deepEqual(Array.from(app.formQuestions([ownPump,{...ownPump,suggested:true,question:'假如我要进口泵芯'},ownSale])),[ownPump.question,ownSale.question]);
for(const boundary of [{scene:'desk'},{scene:'trade'},{practice:true},{ownerOnly:true},{procurementId:'p1'},{procurementOp:'search'},{tenderPreview:true},{source:'课堂练习'}]){
  assert.deepEqual(Array.from(app.formQuestions([ownPump,{...ownPump,...boundary},ownSale])),[ownSale.question]);
}
assert.equal(app.formQuestions(Array(9).fill(ownSale)).length,6);
const guideContext=vm.createContext({});vm.runInContext(script,guideContext);
const guidance=guideContext.HainanAnswerGuide;
const rows=[{title:'内销成交价',tip:'填这批成品不含税的售价。',missing:true},{title:'运费',tip:'看货代给这批货的报价。',missing:true}];
assert.match(guidance.forForm('这一页你能帮我怎么填，我不懂',null,rows).tip,/内销成交价.*\n.*运费/s);
assert.match(guidance.forForm('这里填什么？我这单还缺什么？',rows[1],rows).tip,/货代.*还要补.*内销成交价/s);
assert.equal(guidance.forForm('海南航空',rows[1],rows),null);
assert.equal(guidance.recovery('厦门航空').choices.length,3);
assert.equal(guidance.recovery('宁波港').choices.length,3);
assert.deepEqual(Array.from(guidance.followups(['物料怎么归类？','物料怎么归类？',''])),['物料怎么归类？']);
assert.match(guidance.format('先找运输单。。请比较以下事项：1航材进口？2机上用品进口？3作为承运人要准备什么？'),/运输单。请.*\n1.*\n2.*\n3/s);
assert.equal(guidance.format('参考 1.25 元。'),'参考 1.25 元。');
for(const item of ['组装生物反应器','镶嵌首饰','制造食品封装设备']){
 const result=guidance.processingScenario('我如果'+item+'在海南卖出去就能免关税吗？','https://www.gov.cn/rule');
 assert.match(result.answer,/不能确定.*买家在哪里/s);assert.match(result.answer,/30%/);
 assert.equal(result.links.length,1);
}
assert.equal(guidance.processingScenario('我想了解新加坡加工免税怎么办？',''),null);
assert.equal(guidance.processingScenario('海南装配产品可以免关税吗？','').source,'查证指引');
const composite=guidance.recoveryForQuestions('阀门商品编码怎么查？另外，问运输费用要提供什么？',null,rows,'');
assert.match(composite.answer,/1、.*商品编码.*规格书.*2、.*运输费用.*重量/s);
const A='order:A', B='order:B', G='guest:tab123';
const opts=(orderId, extra={})=>({orderId,context:{scene:'journey',key:'3',label:'境内采购料件'},...extra});
const ask=(q,orderId=A,extra={})=>app.recall(q,opts(orderId,extra))?.answer;
const note=(orderId,patch)=>app.observe(orderId,{scene:'journey',kind:'input',key:'2',label:'进口料件',field:'进口料件金额',...patch});
const gold={scene:'classroom',kind:'lesson',key:'ingredient',label:'珠宝练习',field:'境内采购料件',title:'金托',value:'10000',unit:'元'};
assert.equal(ask('本地采购怎么填'),undefined);
assert.equal(ask('我想了解关税知识'),undefined);
note(G,{...gold});
assert.match(ask('刚才那一万元算在哪',G),/10,000 元.*境内采购料件/);
assert.match(ask('那一万元算在哪',G),/教学/);
assert.doesNotMatch(ask('刚才那一万元算在哪',B),/金托/);
note(A,{kind:'page',key:'1',label:'基本情况'});app.adoptDraft(G,A);
assert.match(ask('刚才那1万元算在哪'),/金托/);
assert.doesNotMatch(ask('那一万元算在哪',G),/金托/);
app=reload();
assert.match(ask('刚才的10,000元算在哪'),/金托/);
assert.equal(ask('那刚才那一万元算在哪',A,{context:{scene:'journey',key:'practice:ingredient',practice:'ingredient'}}),undefined);
assert.equal(ask('那刚才那一万元算在哪',A,{context:{scene:'classroom'}}),undefined);

note(A,{key:'1',label:'业务去向',kind:'select',field:'销售去向',value:'海南加工、销往内地'});
note(A,{value:400000,unit:'元'});note(A,{value:410000,unit:'元'});note(A,{value:410000,unit:'元'});
assert.match(ask('我上一页选了什么'),/销售去向.*内地/);
assert.equal(ask('刚才我选的海南工序是什么？它对这票免税有什么影响？'),undefined);
assert.equal(ask('我选的销售去向是什么？'),undefined);
assert.match(ask('刚才我改了什么'),/400000.*410000/);
note(A,{key:'3',label:'实际采购',field:'境内采购料件',value:'10000',unit:'元'});
assert.match(ask('那一万元算在哪'),/练习.*这批货.*哪一项/);
assert.match(ask('刚才练习里的1万元该填哪'),/只用于教学/);
assert.match(ask('刚才工单里那1万元算在哪'),/你给这批货填过/);
note(A,{scene:'trade',kind:'lookup',key:'first',label:'税则',title:'泵零件',code:'84139100',url:'javascript:alert(0)'});
let result=app.recall('刚才我查的税号是什么？',opts(A));assert.match(result.answer,/84139100/);assert.equal(result.links.length,0);
note(A,{scene:'trade',kind:'lookup',key:'second',title:'齿轮泵',code:'84136021',url:'https://gss.mof.gov.cn/source.pdf'});
result=app.recall('刚才我查的税号是什么？',opts(A));assert.match(result.answer,/84136021/);assert.equal(result.links.length,1);
app.observe(A,{scene:'trade',kind:'lookup',code:''});assert.match(ask('之前查的税号？'),/84136021/);
assert.doesNotMatch(ask('之前查的税号？',B),/84136021/);
assert.equal(ask('怎么查商品税号？'),undefined);
assert.match(ask('刚才那个是什么？'),/哪一项/);
const h=[{scene:'classroom',label:'珠宝练习',question:'金托是指什么？',answer:'这道题的 1 万元是本批用掉的金托货款，计入境内采购料件。'},
  {orderId:'order:someone-else',question:'私人报价',answer:'其他工单'}];
assert.match(ask('刚才问了什么？',B,{history:h}),/金托是指什么/);
assert.match(ask('我这笔工单的关注点有哪些？',B,{history:h}),/练习.*金托/);
assert.doesNotMatch(ask('我这笔工单的关注点有哪些？',B,{history:h}),/私人报价/);
assert.match(ask('那一万元算在哪',B,{history:h}),/境内采购料件/);
note(B,{field:'进口料件金额',value:'2000',unit:'元'});
note('guest:other',{value:'9800',unit:'元'});
app.adoptDraft('guest:other',B);
assert.match(ask('刚才输入了什么',B),/2000/);
assert.doesNotMatch(ask('刚才输入了什么',B),/9800/);
assert.equal(app.prepare('这个字段怎么填？',opts(A,{context:{publicFieldLabel:'业务日期'}})),'“业务日期”应如何填写？');
assert.equal(app.prepare('介绍一下海关',opts(A)),'介绍一下海关');
assert.match(ask('刚才查过哪个商品？'),/齿轮泵/);
assert.match(ask('刚才学了什么练习？'),/珠宝练习/);
note(A,{key:'0',label:'业务描述',field:'业务描述',value:'进口叶轮，在海南制造工业泵，再销往内地'});
assert.match(ask('还记得我最初说的业务吗？'),/进口叶轮/);
assert.doesNotMatch(ask('还记得我最初说的业务吗？',B),/进口叶轮/);
assert.match(ask('刚才在哪一页？'),/业务描述/);
console.log('PASS scoped and refreshable notes, precise tax-code recall, lesson isolation, cost ambiguity, edited fields, prior questions, guest migration and current-scene handoff.');
