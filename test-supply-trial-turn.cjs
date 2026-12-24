'use strict';
const {turn,describe}=require('./import-offers-trial.js');
const assert=require('node:assert/strict');
const raw=Object.freeze({
  item:'轴承',qty:'1200',unit:'套',place:'工厂',scope:'same',deadline:'20',common:'600',
  currencyA:'JPY',priceA:'1100',fxA:'0.047',freightA:'7200',insuranceA:'360',portA:'1200',truckA:'1500',taxA:'2100',advanceA:'30',daysA:'18',
  currencyB:'USD',priceB:'8',fxB:'7.10',freightB:'0',insuranceB:'0',portB:'900',truckB:'1600',taxB:'2600',advanceB:'100',daysB:'22'
});
let previous;
const ask=(text,...expected)=>{
  const {answer,context}=turn(raw,text,previous);
  for(const item of expected)assert.ok(answer.includes(item),text+' 应含 '+item+'，实际 '+answer);
  previous=context;
  return answer;
};
ask('哪家能按时到厂，便宜多少？','甲','乙','1,140 元');
ask('首笔货款差多少？','18,612 元','68,160 元','49,548 元');
ask('乙加急得加1000元，能在第20天验收，和甲比还划算吗？','74,860 元','140 元','第 20 天','持平','1,140 元');
ask('改成加1500元呢？','75,360 元','360 元','第 20 天');
ask('如果晚到的违约金每天800元呢？','原交期','1,600 元','75,460 元','460 元','加急');
ask('合计里含了哪些费用？','货款','运费','保险','港杂','短驳','共同','税');
ask('改价了吗？','未改');
ask('我手头的现金能付吗？','可动用的现金','首笔');
ask('6万元','41,388 元','8,160 元','乙');
ask('乙要加急，能在第20天验收','加急费');
ask('一共 1,140 元','持平','75,000 元');
ask('如果乙加急，另外付0元呢？','73,860 元');
ask('乙加急要1000美元','人民币');
ask('乙加急要1000元，加急后第21天验收','晚 1 天','74,860 元');
ask('甲加急费也要 500 元','75,500 元','第几天');
ask('甲加急800元，能提前1天验收','第 17 天');
ask('这单我有7万元现金','51,388 元','1,840 元','首付');
ask('晚到每天赔500元，由供应商支付','责任');
assert.doesNotMatch(ask('加急 1000 元，甲乙能不能都赶上？'),/74,860/);
assert.doesNotMatch(ask('把乙的加急费改成 -100 元'),/73,960/);
assert.doesNotMatch(ask('乙加急1000元，另加500元，合计多少？'),/74,860|74,360/);
assert.doesNotMatch(ask('如果乙加急1.234元呢'),/73,861/);
assert.doesNotMatch(ask('如果是1500元呢？'),/75,360/);
assert.match(describe({...raw,taxA:''},{kind:'expedite',side:'B',fee:'1000',days:'20'}),/还缺/);
assert.doesNotMatch(describe({...raw,scope:'different'},{kind:'late',daily:'800'}),/75,460/);
assert.equal(raw.daysB,'22');assert.equal(raw.priceA,'1100');
console.log('到厂比价助手原句连续追问、责任、资金范围与上下文隔离通过。');
