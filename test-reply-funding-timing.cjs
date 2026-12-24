'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {draft,bill}=require('./trade-correspondence.js');
const {funding}=require('./trade-reply-check.js');
const receivable=require('./export-receivable.js');

const order=Object.freeze({currency:'EUR',qty:'600',unit:'只',price:'20',fx:'7.80',goods:'72000',common:'2400',
  deadline:'16',target:'12',deposit:'20',funds:'60000',feeA:'7600',daysA:'17',feeB:'6900',daysB:'16',
  labelA:'内部路线一',labelB:'内部路线二'});
const message=Object.freeze({kind:'customer',lang:'zh',item:'球阀',place:'裕廊仓',via:'B',offer:'20',
  until:'2033-01-02',start:'收到预付款并签图',basis:'按只计价，送仓',payment:'预付20%，验收后45天付清尾款'});
function quote(edit={},facts={}){
  return draft(Object.freeze({...message,...edit}),Object.freeze({...order,...facts}),'2026-12-15');
}
function both(note,early,late){
  assert.doesNotMatch(note,/[\r\n]|已收款|已到账|内部路线/);
  const first=note.match(/首款立即可用且手头资金不含首款，([^。]+)/u);
  const second=note.match(/首款不可用或手头资金已含首款，([^。]+)/u);
  assert.ok(first&&second&&first.index<second.index,note);
  assert.ok(first[1].includes(early)&&second[1].includes(late),note);
  assert.doesNotMatch(note.slice(0,first.index),/元|缺|余|刚好够/);
  assert.match(note,/尾款前付清成本/);
}
function unique(note,value){
  const amounts=note.match(/[\d,]+(?:\.\d+)?(?= 元)/g)||[];
  assert.equal(amounts.filter(amount=>amount===value).length,1,note);
}

test('复核后的同一条内部提示先说前提，再逐一给出两种缺口',()=>{
  const {ready,warning,preview}=quote();
  assert.ok(ready);
  assert.match(warning,/正文预付 20%/);
  both(warning,'尚缺 2,580 元','尚缺 21,300 元');
  for(const amount of ['2,580','21,300','62,580'])unique(warning,amount);
  assert.match(preview,/EUR 12,000\.00/);
  assert.doesNotMatch(preview,/手头|资金|尚缺|自筹|预付立即可用|内部路线|2,580|21,300|62,580|81,300/);
});

test('正文预付与原试算不一致时按正文算，不把25%的试谈带进20%的回信',()=>{
  const original=quote();
  const mismatch=quote({},{deposit:'25'});
  assert.equal(mismatch.preview,original.preview);
  both(mismatch.warning,'尚缺 2,580 元','尚缺 21,300 元');
  assert.match(mismatch.warning,/正文预付 20%.*原试算 25%.*原单未改/);
  assert.doesNotMatch(mismatch.warning,/57,900|2,100/);
  const negotiated=quote({payment:'预付25%，验收后45天付清尾款'});
  both(negotiated.warning,'还余 2,100 元','尚缺 21,300 元');
  assert.match(negotiated.warning,/正文预付 25%.*原试算 20%/);
  assert.doesNotMatch(negotiated.preview,/20%|2,100|21,300|试算/);
  assert.equal(order.deposit,'20');
  assert.equal(order.funds,'60000');
});

test('按件、箱与整批共用报价折算，切报价、币种、路线均按当前单重算',()=>{
  for(const change of [{},{offer:'400',billing:'box',perBox:'20',boxes:'30',basis:'每箱20只，按箱计价，送仓'},
    {offer:'12000',billing:'lot',lang:'en',basis:'Price per lot',payment:'20% advance, balance after receipt'}]){
    const out=quote(change);
    assert.ok(out.ready,out.warning);
    both(out.warning,'尚缺 2,580 元','尚缺 21,300 元');
    assert.match(out.preview,/EUR 12,000\.00/);
  }
  both(quote({offer:'21'}).warning,'尚缺 1,644 元','尚缺 21,300 元');
  both(quote({via:'A'}).warning,'尚缺 3,280 元','尚缺 22,000 元');
  assert.match(quote({via:'A'}).warning,/超过客户要求的交期/);
  both(quote({},{currency:'USD',fx:'7.10'}).warning,'尚缺 4,260 元','尚缺 21,300 元');
  both(quote({offer:'156'},{currency:'CNY',fx:''}).warning,'尚缺 2,580 元','尚缺 21,300 元');
  both(quote({offer:'3120'},{currency:'JPY',fx:'0.05'}).warning,'尚缺 2,580 元','尚缺 21,300 元');
});

test('未填手头金额只列两笔所需资金，明确填零才算缺口，不重复同一金额',()=>{
  for(const funds of ['',undefined]){
    const {warning}=quote({},{funds});
    both(warning,'需自筹 62,580 元','需自筹 81,300 元');
    assert.doesNotMatch(warning,/尚缺|刚好够|还余/);
    assert.match(warning,/核对可动用的资金/);
  }
  const zero=quote({},{funds:'0'}).warning;
  both(zero,'尚缺 62,580 元','尚缺 81,300 元');
  for(const n of ['62,580','81,300'])unique(zero,n);
});

test('刚好够、结余和相反方向的相同数值不混淆，按分保留零头',()=>{
  for(const [funds,early,late] of [
    ['62,580.00','现款刚好够','尚缺 18,720 元'],['81300','还余 18,720 元','现款刚好够'],
    ['100000.09','还余 37,420.09 元','还余 18,700.09 元'],['71940','还余 9,360 元','尚缺 9,360 元'],
    ['62579.99','尚缺 0.01 元','尚缺 18,720.01 元']]){
    both(quote({},{funds}).warning,early,late);
  }
  both(quote({payment:'预付100%'}).warning,'还余 60,000 元','尚缺 21,300 元');
});

test('零预付、首款舍入为零或成本为零时，两种口径相同只列一次',()=>{
  const noAdvance=quote({payment:'预付0%'},{deposit:'0'}).warning;
  unique(noAdvance,'21,300');
  assert.doesNotMatch(noAdvance,/首款立即可用/);
  const noCash=quote({payment:'预付0%'},{funds:''}).warning;
  unique(noCash,'81,300');
  const tiny=quote({payment:'预付0.01%',offer:'0.01'},{qty:'1',currency:'CNY',fx:''}).warning;
  unique(tiny,'21,300');
  const free=quote({},{goods:'0',common:'0',feeB:'0'}).warning;
  unique(free,'60,000');
  assert.doesNotMatch(free,/尚缺/);
});

test('无有效折算或成本不全不报余额，未定比例、尾款和拒绝预付不推算首款',()=>{
  for(const facts of [{fx:''},{fx:'0'},{goods:''},{common:''},{feeB:''}]){
    const out=quote({},facts);
    assert.match(out.warning,/核对垫资/);
    assert.doesNotMatch(out.warning,/尚缺|还余|需自筹|刚好够/);
  }
  for(const facts of [{scopeB:'partial'},{scopeB:'unknown'},{currency:'INVALID'}])assert.equal(quote({},facts).ready,false);
  for(const payment of ['尾款20%','不预付20%','预付20%或预付25%','预付20%，预付25%','预付101%']){
    assert.equal(funding({...message,payment},order),'');
  }
});

test('回价资金只进内部提示，客户信、货代信和回款对账均保持独立',()=>{
  const record=Object.freeze({currency:'EUR',total:'12000',basis:'acceptance',date:'2027-03-20',days:'45',
    asOf:'2027-05-10',advance:'0',later:'3000'});
  const before=receivable.assess(record);
  assert.equal(before.received,'3000.00');
  for(const lang of ['zh','en']){
    const balance=receivable.letter(record,lang);
    const customer=quote({lang});
    const carrier=quote({lang,kind:'carrier',origin:'工厂'});
    assert.equal(customer.preview,quote({lang},{deposit:'25',funds:'0',feeB:'9900'}).preview);
    assert.ok(carrier.ready);
    assert.ok(balance.includes('EUR 9,000.00'));
    for(const text of [balance,customer.preview,carrier.preview,carrier.warning]){
      assert.doesNotMatch(text,/资金|成本|尚缺|自筹|手头|内部路线|2,580|21,300|62,580|81,300/);
    }
    assert.equal(receivable.letter(record,lang),balance);
  }
  assert.deepEqual(receivable.assess(record),before);
  const estimate=bill(order,message);
  assert.equal(funding(message,estimate.raw),quote().warning);
});
