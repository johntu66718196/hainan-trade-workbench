'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
// In staging point this test at the sibling team's isolated engine. In the release
// tree the production pair live side by side. No implicit fallback to fake math.
const engine=path.resolve(process.env.HAINAN_FX_MATH||path.join(__dirname,'export-exchange.js'));
const core=require(engine);
const fail=()=>assert.fail('Unexpected storage or network access');
const box=vm.createContext({fetch:fail,XMLHttpRequest:fail,WebSocket:fail,localStorage:{getItem:fail,setItem:fail},
  navigator:{sendBeacon:fail},HainanExportExchange:core});
vm.runInContext(fs.readFileSync(path.join(__dirname,'export-exchange-assistant.js'),'utf8'),box);
const {reply}=box.HainanExchangeAssistant;
const T=Object.freeze({"currency":"EUR","fx":"7.80","qty":"600","unit":"只","price":"20","goods":"72000","common":"2400","target":"12","deadline":"16","feeA":"4200","daysA":"14","scopeA":"partial","feeB":"6900","daysB":"16","scopeB":"full","deposit":"20","funds":"60000"});
const F=Object.freeze({"currency":"USD","fx":"7.10","qty":"100","unit":"件","price":"120","goods":"70000","common":"2000","target":"15","deadline":"20","feeA":"3000","daysA":"22","feeB":"5000","daysB":"17","deposit":"30"});
// Unedited questions from the product review. Real receipts are not test inputs.
const original={
  'T-original':'客户预付20%，我手上有6万元周转，这单能接吗？',
  'F-original':'如果客户只给每件 100 美元还能接吗？',
  'T-fx-abstract':'汇率变化对是否接单的影响',
  'T-all':'报价时欧元按7.80，收汇时只能按7.68，这单还能接吗？',
  'T-none':'汇率变了，这单还能接吗？',
  'T-received':'已收2400欧元但还没换，整笔都按7.68算，毛利率还能到12%吗？',
  'T-converted':'首款2400欧元已经按7.80换成人民币，剩下9600欧元按7.68算，毛利率还能到12%吗？',
  'T-fixed':'2400欧元已锁定折算率7.80，款还没收到，其余9600欧元按7.68算，这单毛利多少？',
  'T-fee':'首款2400欧元已经按7.80换了，尾款按7.68，另扣100元人民币手续费，这单毛利率还能到12%吗？',
  'T-undisclosed':'手续费已经扣过，这单毛利多少？',
  'T-threshold':'首款已换成人民币，这单余款最低按多少汇率才保本？达到目标毛利呢？',
  'F-all':'汇率按6.30，客户还是每件120美元，走B能接吗？',
  'F-converted':'首笔3600美元已经按7.10换了，余款按6.30换，B还赚钱吗？',
  'F-fixed':'首笔3600美元按7.10锁定，余款按7.60算，B能达到15%毛利吗？',
  'F-breakeven':'按原价走B，美元折人民币跌到多少才保本？',
  'F-receivable':'还有多少钱没收？',
  'T-receivable':'还有多少钱没收？',
};
const ask=(id)=>reply(original[id],id.startsWith('T-')?T:F);
const plain=result=>JSON.parse(JSON.stringify(result));
const digits=text=>text.replace(/[,，\s]/g,'');
function check(result,...parts) {
  assert.ok(result?.answer,'expected exchange answer');
  for(const part of parts)assert.ok(digits(result.answer).includes(part),part+' missing from '+result.answer);
  if(parts.includes('达到'))assert.doesNotMatch(result.answer,/未达/);
  if(result.request) {
    assert.deepEqual(Object.keys(result.request).sort(),['cny','fee','fixed','rate']);
    assert.ok(Object.values(result.request).every(x=>typeof x==='string'));
  }
}
function incomplete(result,pattern) {
  assert.match(result.answer,pattern);
  assert.equal(result.request,null);
  assert.doesNotMatch(result.answer,/毛利[ 为约]*-?[\d,]+元|已经到账|建议接单/);
}

test('4 unchanged controls belong to quote and receivable Q&A, including after FX',()=>{
  const {context}=ask('T-converted');
  for(const id of ['T-original','F-original','F-receivable','T-receivable']) {
    assert.equal(ask(id),null);
    assert.equal(reply(original[id],id[0]==='T'?T:F,context),null);
  }
});

test('13 original FX questions retain their business distinctions',()=>{
  for(const id of ['T-fx-abstract','T-none'])incomplete(ask(id),/多少|哪部分|汇率/);
  for(const id of ['T-all','T-received'])check(ask(id),'10860','11.78','1440','未达');
  for(const id of ['T-converted','T-fixed'])check(ask(id),'11148','12.06','1152','达到');
  assert.doesNotMatch(ask('T-fixed').answer,/已收款|已到账|可用资金/);
  assert.match(ask('T-fixed').answer,/锁定/);
  check(ask('T-fee'),'11048','11.95','未达');
  assert.deepEqual(plain(ask('T-fee').request),{fixed:'2400',cny:'18720.00',rate:'7.68',fee:'100'});
  incomplete(ask('T-undisclosed'),/扣费前|未扣费|扣过/);
  incomplete(ask('T-threshold'),/多少.*欧元|多少.*EUR|原币金额/);
  check(ask('F-all'),'方案B','亏','1400','9600');
  check(ask('F-converted'),'方案B','1480','6720');
  check(ask('F-fixed'),'方案B','12400','13.87','未达');
  check(ask('F-breakeven'),'6.416667');
  assert.equal(ask('F-breakeven').request,null);
});

test('both exact post-quote follow-ups work without a prior FX answer',()=>{
  check(reply('如果最后只能按7.68结汇呢？',T),'10860','11.78');
  check(reply('如果收款时美元只能按6.30折呢？',F),'方案B','亏','1400');
});

test('hypothetical zero cost never becomes a confirmed fee; follow-up uses only this scenario',()=>{
  const trial=ask('T-converted');
  assert.match(trial.answer,/不另计|暂不计|未另计/);
  assert.equal(trial.request,null);
  const before=JSON.stringify(trial.context);
  const added=reply('那另扣100元手续费呢？',T,Object.freeze(trial.context));
  check(added,'11048','未达');
  assert.equal(added.request.fee,'100');
  const reset=reply('没有额外手续费。',T,added.context);
  check(reset,'11148','达到');
  assert.equal(reset.request.fee,'0');
  const rate=reply('那余款按7.60呢？',T,reset.context);
  check(rate,'10380');
  assert.equal(rate.request.rate,'7.60');
  assert.equal(JSON.stringify(trial.context),before);
  assert.equal(reply('那7.60呢？',{...T,price:'19'},reset.context),null);
  assert.equal(reply('那7.60呢？',F,reset.context),null);
});

test('ask for just the missing fact, never infer settlement from the saved advance or an incoming payment',()=>{
  const first=reply('已收2400欧元，余款按7.68，能达标吗？',T);
  incomplete(first,/已换|换成|锁定|折算/);
  const stillOpen=reply('还没换，整批按7.68。',T,first.context);
  check(stillOpen,'10860');
  const partial=reply('首笔2400欧元已换，余款按7.68。',T);
  incomplete(partial,/人民币|汇率/);
  check(reply('按原报价汇率换了。',T,partial.context),'11148');
  check(reply('扣费前为18720元人民币。',T,partial.context),'11148');
  incomplete(reply('首笔已按7.80换，余款按7.68。',T),/多少|原币/);
  const start=ask('T-threshold');
  const next=reply('换了2400欧元。',T,start.context);
  incomplete(next,/人民币|汇率/);
  check(reply('按7.80换的。',T,next.context),'6.518750','7.673580');
});

test('one cent changes the target at a displayed 12.00%, all fixed has no remaining threshold',()=>{
  const {context}=ask('T-converted');
  check(reply('手续费54.24元。',T,context),'12.00%','达到');
  check(reply('手续费54.25元。',T,context),'12.00%','未达');
  const locked=reply('整笔12000欧元已按7.80结汇，无额外手续费。',T);
  check(locked,'12300');
  assert.equal(locked.request.rate,'');
  assert.doesNotMatch(locked.answer,/保本汇率|最低汇率/);
});

test('a missing fee, inconsistent remainder or unsettled receipt cannot be silently confirmed next turn',()=>{
  const first=reply('已收2400欧元，余款按7.68，能达标吗？',T);
  const pending=reply('没有手续费。',T,first.context);
  incomplete(pending,/换|锁定/);
  const fixed=reply('已经按7.80换了。',T,pending.context);
  check(fixed,'11148');
  assert.equal(fixed.request.fixed,'2400');
  const bad=reply('首款2400欧元按7.80锁定，余款9800欧元按7.68算。',T);
  incomplete(reply('没有手续费。',T,bad.context),/核对/);
  const askFee=reply('汇率按7.68，手续费还不知道，利润是多少？',T);
  incomplete(askFee,/费/);
  check(reply('手续费100元。',T,askFee.context),'10760');
  for(const q of ['汇率按7.68，另扣100元手续费吗？','汇率按7.68，手续费已经扣了100元。',
    '首款2400欧元已经按7.80换了吗？余款按7.68，无手续费。'])incomplete(reply(q,T),/核对|确认|费|吗/);
});

test('explicit gross amount, receipt correction and old rate reference',()=>{
  const converted=reply('整笔12000欧元已换成93600元人民币，手续费100元。',T);
  check(converted,'12200');
  assert.equal(converted.request.rate,'');
  const old='首笔2400欧元已按原报价汇率锁定，余款按7.68，无手续费。';
  const first=reply(old,T);
  check(first,'11148');
  assert.equal(first.request.cny,'18720.00');
  incomplete(reply(old,{...T,fx:''}),/原报价/);
  check(reply('不是，首款还没锁也没换，整批按7.68。',T,first.context),'10860');
  assert.equal(reply('余款什么时候到期？',T,first.context),null);
  assert.equal(reply('当前汇率是多少？',T,first.context),null);
});

test('an explicit converted share has a denominator; a prepayment percentage alone has none',()=>{
  const all=reply('汇率变了，这单还能接吗？',T);
  check(reply('整笔按7.68算。',T,all.context),'10860');
  const partial=reply('整批的20%已经按7.80结汇，余款按7.68，另扣100元手续费。',T);
  check(partial,'11048');
  assert.equal(partial.request.fixed,'2400');
  incomplete(reply('预付20%，余款按7.68结汇，能接吗？',T),/比例|确认/);
  incomplete(reply('整批的20%已经按7.80结汇，余款按7.68。',{...T,qty:'1',price:'0.01'}),/原币|核对/);
  incomplete(reply('首笔12000欧元已经按7.80结汇，余款按7.68，无手续费。',T),/余款|核对/);
  const pending=reply('已收2400欧元但还没换，余款按7.68试算，无手续费。',T);
  incomplete(pending,/整笔|整批|全部/);
  check(reply('整批都按7.68。',T,pending.context),'10860');
  assert.equal(reply('客户还欠多少余款？',T,pending.context),null);
});

test('other exchange rates and a different lot use this order only, preserve minor units and omit missing comparison',()=>{
  const other=Object.freeze({...T,currency:'GBP',price:'80',qty:'5',fx:'',target:'',goods:'1600',common:'150',feeB:'100'});
  const x=reply('首款100英镑已按8.25换了，余款按8.28，另扣59元手续费。',other);
  check(x,'1400');
  assert.deepEqual(plain(x.request),{fixed:'100',cny:'825.00',rate:'8.28',fee:'59'});
  assert.doesNotMatch(x.answer,/目标|比原报价/);
  incomplete(reply('首款100.01英镑已按8.253换了，余款按8.28，另扣59元手续费。',other),/人民币/);
  const yen={...other,price:'8000',currency:'JPY'};
  const y=reply('首款10000日元按0.05锁定，余款按0.06，无手续费。',yen);
  check(y,'450');
  assert.equal(y.request.cny,'500.00');
  incomplete(reply('首款10000.50日元按0.06锁定，余款按0.06，无手续费。',yen),/日元/);
});

test('policy, external rates, new unit prices, conflicting currencies and amounts, net proceeds and scope',()=>{
  for(const q of ['出口退税适用哪个汇率？','帮我查询今天的欧元汇率','欧元最近走势如何？','海关公布的折算率是多少？',
    '今天的汇率是多少？','帮我给客户发汇率报价','什么是锁汇？','客户预付20%可以接吗？','那7.68呢？'])assert.equal(reply(q,T),null,q);
  for(const q of ['汇率7.68，单价改成18欧元，毛利多少？','首笔2400美元按7.80换了，剩余按7.68。','汇率按7.68还是7.80？',
    '首款2400欧元按7.80锁定，余款9800欧元按7.68算。','汇率按-7.68算。','汇率改成7.68%，行吗？',
    '汇率7.68，另扣100美元手续费。','汇率按7.68，手续费已经扣过，净额18720元。','首款已按原报价汇率锁定，余款按7.68。']) {
    incomplete(reply(q,T),/请|核对|多少|确认|吗|费|本单/);
  }
  assert.doesNotMatch(reply('走A，整单汇率按7.68算。',T).answer,/10860|10,860|方案 B/);
  for(const patch of [{currency:'CNY'},{price:''},{qty:'0'},{qty:'0.001',price:'0.01'}]){
    const x=reply('汇率改为7.68，毛利多少？',{...T,...patch});
    assert.ok(x?.answer);assert.equal(x.request,null);
  }
});

test('CommonJS and browser return the same answer with the same real engine',()=>{
  const previous=globalThis.HainanExportExchange;
  globalThis.HainanExportExchange=core;
  try {
    const local=require('./export-exchange-assistant.js');
    for(const [id,question] of Object.entries(original)){
      const actual=local.reply(question,id[0]==='T'?T:F);
      assert.deepEqual(plain(actual),plain(ask(id)),id);
      if(process.env.HAINAN_FX_LOG)console.log(JSON.stringify({id,question,answer:actual?.answer,request:actual?.request}));
    }
  } finally {globalThis.HainanExportExchange=previous;}
});

const opening='先换2400欧元按7.8，余款按7.68试算。';
const lower='那余款再跌0.1呢？';
const split=Object.freeze({fixed:'2400',cny:'18720',rate:'7.68',fee:'100'});
const allFixed=Object.freeze({fixed:'12000',cny:'93600',rate:'',fee:'100'});
const fromTrial=(raw,request)=>box.HainanExchangeAssistant.fromTrial(raw,request);

test('a rate delta has a base and a direction, while 跌到 denotes an absolute rate',()=>{
  const down=reply('汇率再跌0.1，利润还剩多少？',T);
  check(down,'7.70','11100');
  assert.equal(down.request,null);
  check(reply('比7.8低0.12',T),'7.68','10860');
  check(reply('汇率比7.8低0.12，利润多少？',T),'7.68','10860');
  check(reply('汇率跌到7.68，利润还剩多少？',T),'7.68','10860');
  check(reply('汇率涨了0.12，利润多少？',T),'7.92','13740');
  check(reply('那再涨0.12呢？',T,down.context),'7.82','12540');
  check(reply('比7.8低0.12',T,down.context),'7.68','10860');
});

test('the quoted split and the drop work in one question and in two adjacent turns',()=>{
  const first=reply(opening,T);
  check(first,'18720','7.68','11148');
  for(const result of [reply(opening+lower,T),reply(lower,T,first.context),reply(lower,T,ask('T-converted').context)]) {
    check(result,'18720','9600','7.58','10188');
    assert.equal(result.context.fixed,'2400');
    assert.equal(result.request,null);
    assert.doesNotMatch(result.answer,/亏损|61,620/);
  }
});

test('ambiguous movements, nonpositive results, unknown units and missing bases never produce a preview',()=>{
  for(const q of ['汇率再跌0.1%呢？','汇率下降10个基点，利润多少？','汇率再跌一点，利润呢？',
    '汇率再涨约0.1呢？','汇率再跌0.10到0.20呢？','汇率再跌0.1000001呢？','汇率比7.8低7.8呢？',
    '汇率下调0.2还是0.3？','汇率再跌0.1个百分点？','汇率再跌0.1美元？','汇率先跌0.1再涨0.2呢？']) {
    const result=reply(q,T);
    incomplete(result,/汇率|人民币|按多少|核对/);
    assert.doesNotMatch(result.answer,/亏损|毛利率|比原报价/);
  }
  incomplete(reply('汇率再跌0.1，利润还剩多少？',{...T,fx:''}),/汇率|人民币/);
  check(reply('比7.8低0.12',{...T,fx:''}),'7.68','10860');
});

test('verified form values only, no injected state, no mutation, CommonJS parity',()=>{
  const request=Object.freeze({...split,key:'other',side:'A',lockedRate:'9.20',threshold:true,remark:'private'});
  const prior=fromTrial(T,request);
  assert.deepEqual(Object.keys(prior).sort(),['cny','fee','fixed','key','rate']);
  assert.equal(typeof prior.key,'string');
  assert.deepEqual(plain(prior),require('./export-exchange-assistant.js').fromTrial(T,request));
  Object.freeze(prior);
  const lowerRate=reply('那7.66呢？',T,prior);
  check(lowerRate,'10856','手续费100');
  assert.deepEqual(plain(lowerRate.request),{...split,rate:'7.66'});
  const delta=reply(lower,T,prior);
  check(delta,'10088','7.58');
  assert.deepEqual(plain(delta.request),{...split,rate:'7.58'});
  assert.equal(prior.rate,'7.68');
  assert.equal(reply('那7.66呢？',{...T,price:'19'},prior),null);
  assert.equal(reply('那7.66呢？',F,prior),null);
  for(const bad of [null,{},Object.create(split),{...split,fee:''},{...split,cny:'0'},
    {...split,rate:7.68},{...split,rate:'7.6800001'},{...split,fixed:'15000'},{...allFixed,rate:'7.60'}])
    assert.equal(fromTrial(T,bad),null);
  assert.equal(fromTrial({...T,price:''},split),null);
  assert.equal(fromTrial({...T,flow:'import'},split),null);
});

test('no balance can be invented after a complete conversion, fees still apply once',()=>{
  for(const fixed of ['12000','12,000.00']) {
    const prior=fromTrial(T,{...allFixed,fixed});
    assert.ok(prior);
    for(const q of ['那7.66呢？',lower,'汇率再跌0.1，利润还剩多少？','余款按7.60呢？','整批汇率改成7.66，手续费还是100元。']) {
      const answer=reply(q,T,prior);
      incomplete(answer,/全额|整批|没有.*余款/);
      assert.equal(answer.context.rate,'');
      assert.doesNotMatch(answer.answer,/保本汇率|7\.66|7\.58/);
    }
    check(reply('手续费改成120元。',T,prior),'12180');
  }
});

test('plain payment questions never become exchange calculations',()=>{
  for(const prior of [null,ask('T-fee').context])for(const q of ['客户已付预付款和余款','客户已付余款',
    '余款还要收多少？','还有多少余款？','余款已收9600欧元','客户预付款收到了吗？','剩下多少天交货？','客户还价每只18欧元，利润多少？'])
    assert.equal(reply(q,T,prior),null,q);
});

test('a number near the word rate is not proof of an absolute quote',()=>{
  const prior=fromTrial(T,split);
  for(const q of ['汇率再降0.1，利润呢？','汇率再低0.1呢？'])check(reply(q,T,prior),'7.58','10088');
  check(reply('汇率比上次高0.02',T,prior),'7.70','11240');
  check(reply('比报价汇率低0.12',T,prior),'7.68','11048');
  assert.equal(reply('汇率下跌0.000001，毛利？',T,prior).request.rate,'7.679999');
  for(const q of ['汇率变动0.1','汇率波动10BP','那余款再跌一点呢？','汇率按10个点算','汇率约7.65，能接吗？'])
    incomplete(reply(q,T,prior),/汇率|人民币|按多少|核对/);
});

test('when the entire balance is open, the next turn still uses the form rate and confirmed fee',()=>{
  const prior=fromTrial(T,{fixed:'0.00',cny:'0.00',rate:'7.68',fee:'0'});
  const next=reply('余款按7.66呢？',T,prior);
  check(next,'10620');
  assert.equal(next.request.fixed,'0');
  assert.equal(next.request.fee,'0');
  for(const q of ['整批再跌0.1呢？',lower])check(reply(q,T,prior),'7.58','9660');
  check(reply('汇率从7.8降到7.68，利润多少？',T,prior),'10860');
});
