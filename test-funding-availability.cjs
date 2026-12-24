'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {existsSync,readFileSync}=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

// The isolated copy and the integrated suite load the same assistant beside this test.
const root=existsSync(path.join(__dirname,'export-quote-context.js'))?__dirname:path.resolve(__dirname,'../../..');
const T=Object.freeze({currency:'EUR',fx:'7.80',qty:'600',unit:'只',price:'20',goods:'72000',common:'2400',
  target:'12',deadline:'16',scopeA:'partial',feeA:'4200',daysA:'14',scopeB:'full',feeB:'6900',daysB:'16',
  deposit:'25',funds:''});
const before='客户预付25%，首款到之前我得把所有成本付清，我手上有6万元周转，这单能接吗？';
const counted='我手上有6万元，其中已包含客户预付款，这单资金够吗？';
const waiting='客户预付25%，还没到账，我手上有6万元周转，资金够吗？';
const unclear='我手上有6万元，客户首款已经到账了，够吗？';
const stale=/57,900|余 2,100|23,400|预付立即可用|可以(?:直接)?接单/;
const guessing=/21,300|57,900|23,400|余 2,100|62,580|差 2,580/;

function fixture(fields={}) {
  const fail=()=>assert.fail('no storage writes or external requests');
  const raw=Object.freeze({...T,...fields});
  const orders=['T','other'].map(id=>({id,checks:{salesFlow:'export'},exportQuote:raw}));
  const page=vm.createContext({fetch:fail,XMLHttpRequest:fail,WebSocket:fail,navigator:{sendBeacon:fail},
    addEventListener:()=>{},localStorage:{setItem:fail,getItem:key=>{
      assert.equal(key,'hainan_trade_desk_v16');
      return JSON.stringify({version:'1.6',orders});
    }}});
  for(const name of ['companion-context','export-quote','trade-correspondence','export-schedule','export-schedule-questions',
    'export-quote-store','export-receivable','export-receivable-store','export-quote-assistant','export-quote-context']) {
    const file=path.join(name==='export-quote-assistant'?__dirname:root,name+'.js');
    vm.runInContext(readFileSync(file,'utf8'),page,{filename:name+'.js'});
  }
  const result=page.HainanExportQuote.evaluate(raw);
  const direct=(q,history=[],input=raw)=>page.HainanExportAssistant.reply(q,input,
    input===raw?result:page.HainanExportQuote.evaluate(input),history);
  const turns=[];
  const ask=(question,orderId='T')=>{
    const answer=page.HainanExportDecision.reply(question,{orderId,flow:'export'},turns.slice(-3));
    turns.push({question,answer,status:'done',source:'本单出口试算 · 本机'});
    return answer;
  };
  return {ask,direct,orders,raw,result};
}
function checkGap(answer) {
  assert.match(answer,/(?:差|缺|缺口) *21,300\.00/);
  assert.match(answer,/81,300\.00/);
  assert.match(answer,/60,000\.00/);
  assert.doesNotMatch(answer,stale);
  assert.doesNotMatch(answer,/78,600|14 天|15,000/);
}

for(const question of [before,counted])test(question,()=>{
  for(const funds of ['','60000']) {
    const {ask,direct,raw,result}=fixture({funds});
    const snapshot=JSON.stringify({raw,result});
    const answer=ask(question);
    checkGap(answer);
    assert.match(answer,question===before?/到账前|首款到前/:/已含|已包|重复/);
    assert.match(answer,/协商|延后|推迟|补足/);
    assert.equal(answer,direct(question));
    assert.equal(JSON.stringify({raw,result}),snapshot);
    assert.equal(result.advance,'23400.00');
  }
});

test('pending is not the same as all costs falling due first',()=>{
  const {ask}=fixture();
  const question=ask(waiting);
  assert.doesNotMatch(question,guessing);
  assert.match(question,/到账前.*付.*多少/);
  checkGap(ask('所有成本都得先付清。'));
  checkGap(ask('客户预付能谈到30%呢？'));
});

test('already arrived is not evidence of an additional balance',()=>{
  for(const included of [true,false]) {
    const {ask}=fixture();
    const question=ask(unclear);
    assert.doesNotMatch(question,guessing);
    assert.match(question,/含|包括|算在/);
    const answer=ask(included?'已经算在里面了。':'不包含，首款可以马上用。');
    if(included)checkGap(answer);
    else assert.match(answer,/余 2,100/);
  }
});

test('independent usable cash keeps the established 20% and 25% quote scenarios',()=>{
  const {ask}=fixture({deposit:''});
  const initial=ask('我手头有六万元自有资金，不含客户预付款，客户预付20%可立即动用，资金够吗？');
  assert.match(initial,/差 2,580/);
  assert.match(ask('那25%呢？'),/余 2,100/);
  const same=fixture().ask('客户预付0%，我手上有6万元，这单资金够吗？');
  assert.match(same,/差 21,300/);
});

test('a known first outlay is distinct from the whole cost and the eventual peak',()=>{
  const {ask}=fixture();
  ask(waiting);
  for(const answer of [ask('先付3.6万元。'),fixture().ask('我手上有6万元，首款到账前只付36,000元，够吗？')]) {
    assert.match(answer,/36,000\.00/);
    assert.match(answer,/余 *24,000\.00|剩 *24,000\.00/);
    assert.match(answer,/下一笔|后续/);
    assert.doesNotMatch(answer,guessing);
  }
});

test('the latest explicit clarification controls the trial, never the saved quote',()=>{
  const {ask,raw}=fixture();
  checkGap(ask(before));
  checkGap(ask('那20%呢？'));
  assert.match(ask('现在首款已到账可用，6万元不含客户预付，资金呢？'),/差 2,580/);
  assert.equal(raw.deposit,'25');
  assert.equal(raw.funds,'');
});

test('a question, conflicting facts or an unclear payment date cannot be treated as a confirmed receipt',()=>{
  for(const q of ['我手上有6万元，已经包含客户预付款了吗？','客户首款还没到账，我手头有6万元，其中含首款，资金够吗？',
    '我手上有6万元，不含客户预付款，资金够吗？','首款到账前要付多少？我手头有6万元。','首款到账前先付3.6万美元，资金够吗？']) {
    const answer=fixture({funds:'60000'}).ask(q);
    assert.doesNotMatch(answer,guessing,q);
    assert.match(answer,/核对|确认|多少|何时|吗|能否/,q);
  }
});

test('only the relevant complete route is used, with signed cent precision and no invented funds',()=>{
  const {direct}=fixture({funds:'60,000.01',feeB:'6900.02',deposit:''});
  assert.match(direct('首款到账前必须付清全部成本，资金够吗？'),/差 21,300\.01/);
  assert.doesNotMatch(direct('方案A首款到账前必须付清全部成本，资金够吗？'),/21,300|78,600/);
  assert.match(fixture({funds:'81300'}).direct('首款到账前我要先付清全部成本，资金够吗？'),/刚好/);
  assert.match(fixture().direct('首款到账前我要先付清全部成本，资金够吗？'),/多少|未填/);
  assert.doesNotMatch(fixture({feeB:''}).direct(counted),guessing);
});

test('the order, quote and continuity boundary invalidate earlier cash statements',()=>{
  for(const mode of ['switch','edit','topic']) {
    const {ask,orders}=fixture();
    checkGap(ask(counted));
    if(mode==='edit')orders[0].exportQuote={...T,feeB:'6901'};
    if(mode==='topic')assert.equal(ask('预付款会影响出口退税吗？'),'');
    assert.doesNotMatch(ask('客户预付能谈到25%呢？',mode==='switch'?'other':'T'),/21,30[01]|60,000|余 2,100/);
  }
});

test('a shorter acceptance question or a negotiation limit cannot silently restore immediate availability',()=>{
  for(const q of ['那这单能接吗？','那客户至少要预付百分之几才够？','钱还够吗？']) {
    const {ask}=fixture({funds:'60000'});
    checkGap(ask(before));
    const answer=ask(q);
    checkGap(answer);
    assert.doesNotMatch(answer,/22\.76%/);
  }
  const {ask}=fixture();
  checkGap(ask(counted));
  checkGap(ask('那20%呢？'));
  assert.doesNotMatch(ask('现在首款已到账，5万元不含预付，够吗？'),guessing);
});

test('a payment promise does not demonstrate availability, and a final payment is not the advance',()=>{
  for(const q of ['我手上有6万元，客户已经付了预付款，资金够吗？','我手头有6万元，预付25%后天到账，资金够吗？']) {
    const answer=fixture().ask(q);
    assert.doesNotMatch(answer,guessing);
    assert.match(answer,/到账前|到账并|是否|包含/);
  }
  const {direct}=fixture();
  assert.match(direct('尾款到账前要垫多少钱，资金够吗？',['客户预付25%，手上有6万元。']),/余 2,100/);
});

test('first half of the goods price excludes freight, unknown fractions must be clarified',()=>{
  const q='客户首款还没到，我手上有6万元，D0只付一半货款，资金够吗？';
  const answer=fixture().ask(q);
  assert.match(answer,/36,000\.00/);
  assert.match(answer,/余 24,000\.00/);
  assert.doesNotMatch(answer,guessing);
  for(const goods of ['','72000.01']) {
    const text=fixture({goods}).ask(q);
    assert.doesNotMatch(text,/24,000|36,000|21,300|2,100/);
    assert.match(text,/核对|多少|补齐/);
  }
});

test('payment order and the amount already counted survive rephrasing',()=>{
  for(const q of ['客户首款没到，我必须先付全部成本，手上有6万元够吗？','客户预付25%，这6万里已含客户首款，能接吗？',
    '我手头有6万元，客户预付25%，这笔钱里已经包含了，资金够吗？']) {
    const {ask}=fixture();
    checkGap(ask(q));
    checkGap(ask('那我还要垫多少钱？'));
  }
});

test('unconfirmed outlays stay open and cannot turn into a positive balance',()=>{
  for(const q of ['客户首款没到，我得先付3万元还是5万元？','首款到账前我得先付一半货款吗？','客户首款到账前先付3万元？',
    '手头有6万元，不含预付款，首款不能立即动用，资金够吗？','客户首款何时能用还不清楚，资金够吗？',
    '首款到账前不用付清全部成本，资金还差多少？','我手上有6万元，客户首款能不能算进去？']) {
    const answer=fixture({funds:'60000'}).ask(q);
    assert.doesNotMatch(answer,/21,300|余 |24,000|23,400|57,900/,q);
    assert.match(answer,/核对|确认|多少|吗|能否/);
  }
});

test('cash balance uses full route expenses, independent of FX, margin or the nominal rate',()=>{
  const {direct}=fixture();
  let count=0;
  for(const deposit of ['','0','20','25','99.99','100'])for(const funds of ['0','81300','85000.01']) {
    for(const feeB of ['7000.01','6900','0']) {
      const order={...T,deposit,funds,feeB,price:'10.01',fx:'8.20'};
      const expected=7440000+Math.round(Number(feeB)*100)-Math.round(Number(funds)*100);
      const target=expected===0?'刚好':(expected>0?'差 ':'余 ')+(Math.abs(expected)/100).toFixed(2);
      const ans=direct('现款已含首款，资金够吗？',[],order).replaceAll(',','');
      assert.ok(ans.includes(target),ans+' expected '+target);
      count++;
    }
  }
  assert.equal(count,54);
});
