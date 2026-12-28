'use strict';
const assert = require('node:assert/strict');
const {evaluate,questions} = require('./shipping-fit');
const at = Date.parse('2031-01-05T09:00:00+08:00');
let checks = 0;
function eq(actual, expected, reason) {
  assert.equal(actual, expected, reason);
  checks++;
}
function sample() {
  const base = {from:'洋浦',to:'海防',depart:'2031-01-08 16:00',arrive:'2031-01-11 23:30',
    gate:'2031-01-07 13:10',si:'2031-01-07 00:45',vgm:'2031-01-07 10:00',source:'虚构计划',updated:'2031-01-05'};
  const make = i => ({
    source:'虚构回复 '+i, row:{...base,ship:'虚构船 '+i, voyage:'NO-'+i},
    price:i?'710':'680', capacity:i?'4':'3', extra:i?'10':'40', document:i?'70':'90', bills:'1',
    currency:'USD', until:i?'2031-01-06T13:00':'2031-01-06T12:00', scope:'port', tax:'net',
    submit:'2031-01-07T00:50', weigh:'2031-01-07T09:45', ready:'2031-01-07T13:00', hours:'12'
  });
  return {box:'40HQ',qty:'4',delivery:'2031-01-12T10:00',confirmed:true,quotes:[make(0),make(1)]};
}
const base=sample();
const result=evaluate(base,at);
eq(result.rows[0].total,'2970.00');
eq(result.rows[1].total,'2950.00');
eq(result.difference,'20.00');
eq(result.rows[0].shortage,1);
eq(result.rows[0].deliveryMinutes,-90);
eq(result.rows[0].times[0].margin,-5);
eq(result.rows[0].times[1].margin,15);
eq(result.rows[0].times[2].margin,10);
eq(evaluate({...base,confirmed:false},at).difference,null);
eq(evaluate({...base,quotes:base.quotes.slice().reverse()},at).difference,'-20.00');
for(const [k,v] of [['tax','gross'],['scope','door'],['extraCurrency','CNY'],['currency','CNY'],
      ['extra',''],['price','-4'],['price','0.001'],['bills',''],['until','2031-02-29T00:00'],['source','']]) {
  const d=sample();d.quotes[0][k]=v;
  eq(evaluate(d,at).difference,null,k+' must block comparison');
}
for(const [k,v] of [['capacity',''],['capacity','0'],['capacity','8']]) {
  const d=sample();d.quotes[0][k]=v;
  eq(evaluate(d,at).rows[0].capacityState, v===''?'unknown':v==='0'?'none':'enough');
}
for(const [k,v] of [['VNHPH','20.00'],['Hai Phong','20.00'],['海防港','20.00'],['林查班',null]]) {
  const d=sample();d.quotes[1].row.to=k;
  eq(evaluate(d,at).difference,v);
}
const noon=Date.parse('2031-01-06T12:00:00+08:00');
eq(evaluate(base,noon-1).difference,'20.00');
eq(evaluate(base,noon).rows[0].capacityState,'expired');
eq(evaluate(base,noon).rows[1].total,'2950.00');
eq(evaluate(base,noon).difference,null);
const big=sample();big.qty='120';
big.quotes.forEach((q,i)=>Object.assign(q,{price:i?'80000000':'90000000',currency:'VND',extra:'0',document:'0',bills:''}));
eq(evaluate(big,at).difference,'1200000000.00');
const uncertain=sample();uncertain.quotes[0].row.arrive='2031-01-11';
eq(evaluate(uncertain,at).rows[0].deliveryMinutes,null);
// A freight rate, space hold and delivery estimate have independent lifetimes.
const split=sample();
const offer=split.quotes[0];
offer.splitValidity=true;
offer.spaceUntil='2031-01-05T09:00';
const rateOnly=evaluate(split,at).rows[0];
eq(rateOnly.total,'2970.00');
eq(rateOnly.capacityState,'expired');
eq(rateOnly.deliveryMinutes,-90);
eq(rateOnly.shortage,null);
eq(evaluate(split,at-1).rows[0].capacityState,'short');
offer.spaceUntil='';
eq(evaluate(split,at).rows[0].capacityState,'unknown');
offer.spaceUntil='2031-01-07T10:00';
const holdOnly=evaluate(split,noon).rows[0];
eq(holdOnly.capacityState,'short');
eq(holdOnly.shortage,1);
eq(holdOnly.total,null);
eq(holdOnly.deliveryMinutes,-90);
eq(evaluate(split,noon).difference,null);
offer.boundSource=offer.source;
offer.source='另一家虚构货代';
const pending=evaluate(split,at).rows[0];
eq(pending.total,null);
eq(pending.capacityState,'unknown');
eq(pending.deliveryMinutes,-90);
eq(pending.changedSource,true);
offer.boundSource=offer.source;
eq(evaluate(split,at).difference,'20.00');
function draft(input, index = 0, clock = at) {
  return questions(input.quotes[index],evaluate(input,clock).rows[index],input.qty,input.box,input.delivery,input.example);
}
const follow = sample();
const firstDraft = draft(follow);
for (const phrase of ['虚构示例','需要 4 个40 尺高柜','预计晚 5 分钟','还差 1 个柜','送仓会晚 90 分钟','另列送仓费','NO-0']) {
  eq(firstDraft.includes(phrase),true,phrase);
}
eq(/NO-1|虚构回复|710|680|2950|2970/.test(firstDraft),false);
eq(/NO-0|还差 1 个柜/.test(draft(follow,1)),false);
const one = follow.quotes[0];
one.row.si = '';
eq(draft(follow).includes('请补充交提单资料的截止时间'),true);
one.splitValidity = true;
one.spaceUntil = '2031-01-04T12:00';
eq(draft(follow).includes('原舱位保留期已过'),true);
eq(draft(follow).includes('原报价已过期'),false);
one.spaceUntil = '2031-01-06T13:00';
one.until = '2031-01-04T12:00';
eq(draft(follow).includes('原报价已过期'),true);
eq(/原舱位保留期已过|现价只到目的港/.test(draft(follow)),false);
one.boundSource = 'other';
eq(draft(follow).includes('按这批货重新确认'),true);
eq(/还差|现价只到目的港/.test(draft(follow)),false);
one.row.updated = '2030-11-01';
eq(draft(follow).includes('最新船期'),true);
eq(/送仓会晚|另列送仓费/.test(draft(follow)),false);
console.log(checks+' shipping quote checks passed');
