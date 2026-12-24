'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');

const raw=Object.freeze({currency:'EUR',qty:'600',unit:'只',price:'20',fx:'7.80',goods:'72000',common:'2400',
  deadline:'16',target:'12',labelA:'深圳直发',scopeA:'partial',feeA:'4200',daysA:'14',
  labelB:'海南集拼',scopeB:'full',feeB:'6900',daysB:'16',deposit:'20',funds:'60000'});
const opening='客户按箱还价，每箱400欧元，能接吗？';
const follow='每箱20只，一共30箱';
const story='这批球阀 600 只，30 箱，一箱 20 只。客户按箱还价，每箱 400 欧元，我怎么回？';
const turn=question=>({question,status:'done',source:'本单出口试算 · 本机'});

function fixture() {
  const orders=['one','two'].map(id=>({id,checks:{salesFlow:'export'},exportQuote:raw}));
  const fail=()=>assert.fail('unexpected write or external request');
  const page=vm.createContext({fetch:fail,XMLHttpRequest:fail,WebSocket:fail,navigator:{sendBeacon:fail},
    addEventListener:()=>{},localStorage:{setItem:fail,getItem:key=>{
      assert.equal(key,'hainan_trade_desk_v16');
      return JSON.stringify({orders});
    }}});
  for(const file of ['companion-context','export-quote','export-quote-store','export-quote-assistant',
    'export-quote-context','trade-correspondence']) {
    vm.runInContext(readFileSync(__dirname+'/'+file+'.js','utf8'),page,{filename:file+'.js'});
  }
  const direct=(question,history=[],input=raw)=>page.HainanExportAssistant.reply(
    question,input,page.HainanExportQuote.evaluate(input),history);
  const ask=(question,prior=[],orderId='one')=>page.HainanExportDecision.reply(question,{orderId,flow:'export'},prior);
  return {direct,ask,orders,page};
}

function expectTerms(text,...parts) {
  for(const part of parts)assert.ok(text.includes(part),part+' missing in '+text);
}
function noPhantomPrice(text) {
  assert.doesNotMatch(text,/240,?000|1,?872,?000|1,?790,?700|400(?:\.00)?\s*\/只/);
}

test('original two turns use the shared bill and the real same-order bridge',()=>{
  const {ask,page,orders}=fixture();
  const initial=JSON.stringify(orders),calls=[];
  const bill=page.HainanTradeCorrespondence.bill;
  page.HainanTradeCorrespondence.bill=(order,input)=>{calls.push({...input});return bill(order,input);};
  const first=ask(opening);
  assert.match(first,/每箱.*(?:多少|几).*只/);
  assert.doesNotMatch(first,/93,600|毛利|预计|按时/);
  const next=ask(follow,[turn(opening)]);
  expectTerms(next,'试算','未改','600 只','30 箱','EUR 400','EUR 20.00/只','EUR 12,000.00',
    '93,600.00','12,300.00','2,580','没有缓冲','到港');
  noPhantomPrice(next);
  assert.ok(calls.some(c=>c.billing==='box'&&c.perBox==='20'&&c.boxes==='30'&&c.offer==='400'));
  assert.equal(JSON.stringify(orders),initial);
  assert.match(ask('原单客户价能接吗？'),/EUR 20\/只/);
});

test('the sales quotation, separate packaging and price correction all use the same quantity',()=>{
  const {direct}=fixture();
  for(const [q,prior] of [[story,[]],['客户每箱给 EUR 400，每箱20只，能接吗？',[]],
    ['20 只 × 30 箱',[opening]],['每箱20只',[opening]],['20只',[opening]],['20只/箱，共30箱',[opening]],
    ['每箱装20只，30箱，按EUR 400/箱报价',[]]]) {
    const text=direct(q,prior);
    expectTerms(text,'30 箱','EUR 12,000.00','93,600.00');
    noPhantomPrice(text);
  }
  for(const q of ['客户改成每箱390欧元呢？','客户还到390欧元能接吗？','那 EUR 390 呢？']) {
    const changed=direct(q,[opening,follow]);
    expectTerms(changed,'EUR 11,700.00','EUR 19.50/只','91,260.00','9,960.00','未达标');
    assert.doesNotMatch(changed,/12,000\.00|93,600|12,300|1,825,200/);
  }
  assert.match(direct('客户每只20欧元，能接吗？',[opening,follow]),/93,600\.00/);
  assert.match(direct('交期只剩15天，能接吗？',[opening,follow]),/晚 1 天/);
  assert.match(direct('交期改成15天，能接吗？',[opening,follow]),/晚 1 天/);
  assert.match(direct('客户还到11900欧元呢？',['客户整批报价12000欧元，能接吗？']),/EUR 11,900\.00/);
  const each=direct('每只20欧元，整批报价多少？',[opening,follow]);
  expectTerms(each,'EUR 12,000.00','93,600.00');
  assert.doesNotMatch(each,/整批收入 156|EUR 400/);
});

test('inconsistent counts, nonintegral cartons, and missing offer never reuse the item price',()=>{
  const {direct}=fixture();
  for(const [q,delta,reason] of [[follow,{qty:'610'},/尾箱/],['每箱20只，31箱',{},/不符|核对箱数/],
    ['每箱0只，一共30箱',{},/每箱|大于零/],['每箱20只，一共30箱',{},/箱价|每箱.*价|单价/],
    ['客户按箱还价400欧元能接吗？',{},/每箱.*多少/],['客户按箱还价，每箱400欧元，能接吗？',{pack:'30箱，每箱20只'},/每箱.*多少/],
    [story,{qty:'620'},/核对|不符/],['每箱20件，一共30箱',{},/只|核对/]]) {
    const text=direct(q,q===follow && !delta.qty?[]:[opening],Object.freeze({...raw,...delta}));
    assert.match(text,reason,q+' '+text);
    assert.doesNotMatch(text,/12,000\.00|93,600|12,300|按时/);
    noPhantomPrice(text);
  }
});

test('count first still asks for a box price; a later price cannot silently switch back to pieces',()=>{
  const {direct}=fixture();
  assert.match(direct(follow),/每箱单价/);
  for(const q of ['客户还到390欧元能接吗？','客户还到390欧元，交期能赶到吗？','390欧元','EUR 390']) {
    const answer=direct(q,[follow]);
    expectTerms(answer,'EUR 11,700.00','EUR 19.50/只','91,260.00');
    assert.doesNotMatch(answer,/1,825,200|EUR 390\/只/);
  }
  assert.match(direct('20只一箱',[opening]),/EUR 12,000\.00/);
  assert.match(direct('每只20欧元呢？',[opening,follow]),/EUR 12,000\.00/);
  assert.doesNotMatch(direct('客户还到390欧元，交期只剩15天能接吗？',[opening,follow]),/91,260|1,825,200/);
  assert.match(direct('那客户预付能谈到25%呢？',[opening,follow]),/57,900/);
});

test('lot price and box price keep the exact foreign total without a rounded item price',()=>{
  const {direct}=fixture();
  for(const q of ['客户整批报价12,000欧元，能接吗？','客户只给整批12000欧元能接吗？','整批 EUR 12000 怎么回？']) {
    const answer=direct(q);
    expectTerms(answer,'整批','EUR 12,000.00','EUR 20.00/只','93,600.00','12,300.00');
  }
  const lot=direct('整批报价 EUR 12000.01，能接吗？',[opening,follow]);
  expectTerms(lot,'EUR 12,000.01','93,600.08');
  assert.doesNotMatch(lot,/EUR 20\.00\/只|30 箱/);
  const text=direct('每箱399.99欧元，每箱20只，能接吗？');
  expectTerms(text,'EUR 11,999.70','93,597.66');
  assert.doesNotMatch(text,/EUR 20\.00\/只/);
});

test('different currencies, incomplete FX and delivery, and unrelated questions stay isolated',()=>{
  const {direct}=fixture();
  const foreign=direct('每箱400美元，每箱20只，能接吗？');
  assert.match(foreign,/币种|汇率/);
  assert.doesNotMatch(foreign,/93,600|12,300/);
  const noFx=direct(follow,[opening],{...raw,fx:''});
  expectTerms(noFx,'EUR 12,000.00','汇率');
  assert.doesNotMatch(noFx,/93,600|12,300|62,580/);
  assert.match(direct(story,[],{...raw,deadline:''}),/交期未定/);
  for(const q of ['每箱400欧元，交期只剩15天，能接吗？','按箱还价400欧元，汇率改成7.9呢？',
    '每箱-400欧元，每箱20只','每箱400欧元还是410欧元？','每箱0欧元，每箱20只，能接吗？',
    '按箱还价，每箱20只，客户EUR400美元能接吗？','每箱20只，客户先给400欧元预付，能接吗？']) {
    const text=direct(q,[opening,follow]);
    assert.match(text,/核对|确认|分开/);
    assert.doesNotMatch(text,/93,600|12,300/);
    noPhantomPrice(text);
  }
  for(const q of ['每箱400欧元影响出口退税吗？','帮我查别家公司的箱价','报关时按箱还是按只？','查一家货代整批报价',
    '货代按箱还价400欧元能接吗？'])
    assert.equal(direct(q,[opening]),'',q);
  const inquiry=direct('帮我写给货代的询价，每箱20只',[opening]);
  assert.match(inquiry,/未发送/);
  assert.doesNotMatch(inquiry,/EUR|400|毛利|12,000/);
});

test('price never crosses order, form edit, unrelated response, or time-limited history',()=>{
  for(const mode of ['switch','new-qty','source','status','other','history']) {
    const {ask,direct,orders}=fixture();
    const prior=turn(opening);
    ask(opening);
    if(mode==='new-qty')orders[0].exportQuote={...raw,qty:'620'};
    if(mode==='source')prior.source='其他助手';
    if(mode==='status')prior.status='pending';
    if(mode==='other')ask('出口退税和报关资料呢？',[prior]);
    const response=mode==='history'?direct(follow,[opening,'那交期呢？','那B呢？','还有吗？']):
      ask(follow,[prior],mode==='switch'?'two':'one');
    assert.doesNotMatch(response,/EUR 400|12,000|93,600|12,300/,mode);
  }
});

test('other currencies, fractional packs and orders already counted in boxes',()=>{
  const {direct}=fixture();
  for(const [currency,name] of Object.entries({JPY:'日元',USD:'美元',GBP:'英镑',EUR:'欧元',CNY:'元',HKD:'港币'})) {
    const input=Object.freeze({...raw,currency,unit:'千克',qty:'2',price:'38',fx:currency==='CNY'?'':'1.25'});
    const price='客户每箱12.50'+name+'，能接吗？';
    const answer=direct('每箱0.25千克，共8箱',[price],input);
    expectTerms(answer,'2 千克','8 箱',currency+' 100.00',currency+' 50.00/千克',
      '整批收入 '+(currency==='CNY'?'100.00':'125.00')+' 元');
    assert.equal(input.price,'38');
  }
  const cartons={...raw,unit:'箱',qty:'30'};
  expectTerms(direct('每箱400欧元，一共30箱，能接吗？',[],cartons),'EUR 12,000.00','93,600.00');
  const conflict=direct('每箱400欧元，一共31箱，能接吗？',[],cartons);
  assert.match(conflict,/不符|核对/);
  assert.doesNotMatch(conflict,/12,000|93,600/);
});
