'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');

// 虚构询单 F。B 原价毛利 8,200 元，改价后 13,880 元。原表全程只算到签收。
const base=Object.freeze({currency:'USD',fx:'7.10',qty:'100',unit:'件',price:'120',
  goods:'70000',common:'2000',target:'15',deadline:'20',feeA:'3000',daysA:'22',feeB:'5000',daysB:'17'});
const late='图纸晚了四天，交期还赶得上吗？';
const fixed='截止日不变，验收再用两天';
const offer='那客户愿意每件128美元，能接吗？';
const decide='那B方案能接吗？';
const source='本单出口试算 · 本机';

function session(changes={}){
  // 特意让活动单不是 F，另一单数字完全相同，检验隔离依据是订单编号。
  const orders=['F','other'].map(id=>({id,checks:{salesFlow:'export'},exportQuote:{...base,...changes}}));
  const snapshot=()=>JSON.stringify({version:'1.6',active:'other',orders});
  const effects=[];
  const block=()=>{effects.push('unexpected I/O');assert.fail('试算不能写入或发请求');};
  const page=vm.createContext({fetch:block,XMLHttpRequest:block,WebSocket:block,navigator:{sendBeacon:block},
    addEventListener:()=>{},localStorage:{getItem:key=>{
      assert.equal(key,'hainan_trade_desk_v16');
      return snapshot();
    },setItem:block,removeItem:block,clear:block}});
  for(const name of ['companion-context','export-quote','trade-correspondence','export-schedule',
    'export-schedule-questions','export-quote-store','export-quote-assistant','export-quote-context']){
    const file=name+'.js';
    vm.runInContext(readFileSync(__dirname+'/'+file,'utf8'),page,{filename:file});
  }
  const turns=[];
  function ask(question,orderId='F'){
    const before=snapshot();
    const answer=page.HainanExportDecision.reply(question,{flow:'export',orderId},turns.slice(-3));
    assert.equal(snapshot(),before);
    assert.deepEqual(effects,[]);
    assert.equal(typeof answer,'string');
    // 按 tariff-companion.js 的先后顺序传入真实原问与答复。非本机答复只标记边界。
    turns.push({question,answer,status:'done',source:answer?source:'其他来源'});
    return answer.replace(/[\s,，]/gu,'');
  }
  return {ask,turns,orders,read:()=>page.HainanExportDecision.read('F'),decision:page.HainanExportDecision};
}

test('首页已有出口描述但还没有编号，另一笔采购不能读到任何出口试算或使对话中断',()=>{
  const {decision}=session();
  const newOrder={flow:'export',story:'从德国进口机芯，在海南组装压力表，成品直接出口新加坡。'};
  for(const context of [newOrder,{...newOrder,orderId:''},{...newOrder,orderId:null}]){
    assert.equal(decision.reply('从日本进口6205-2RS密封轴承1200套，送到海口工厂收货区，确认订单后20天内验收。',context),'');
    assert.equal(decision.reply('余款再跌0.1呢？',context),'');
  }
});

const oldSlack=/(?:余|提前|富余|宽裕|缓冲(?:还有)?)3天|3天(?:缓冲|余量)/;
const lateThree=/(?:晚|迟|逾期|延误|超期|超出|推迟|还差)(?:了|约)?3天/;
const lateOne=/(?:晚|迟|逾期|延误|超期|超出|推迟|还差)(?:了|约)?1天/;
const newPrice=/128(?:\.00)?(?:美元|美金|\/件)|USD128|每件128|13880|15\.27%/i;
function priced(text){
  assert.match(text,newPrice);
  assert.doesNotMatch(text,/毛利率?(?:约|为)?(?:8200|9\.62%)/);
}
function acceptedLate(text){
  assert.match(text,/B/);
  assert.doesNotMatch(text,oldSlack);
  assert.match(text,lateThree);
  assert.match(text,/验收/);
}
function onOriginalTerms(text){
  assert.match(text,/120(?:\.00)?(?:美元|美金|\/件)|USD120|8200|9\.62%/i);
  assert.match(text,oldSlack);
  assert.doesNotMatch(text,newPrice);
  assert.doesNotMatch(text,lateThree);
}

test('F 原句：改价到每件 128 美元，不能把 B 晚 3 天验收说成余 3 天',()=>{
  const {ask}=session();
  assert.match(ask(late),/顺延/);
  acceptedLate(ask(fixed));
  const result=ask(offer);
  priced(result);
  acceptedLate(result);
});

test('反向：先改价，再核延期与验收，第四问取满三轮，价格和交期都保留',()=>{
  const {ask}=session();
  priced(ask(offer));
  assert.match(ask(late),/顺延/);
  acceptedLate(ask(fixed));
  const result=ask(decide);
  priced(result);
  acceptedLate(result);
});

test('改为签收时撤销额外验收两天，改价仍按 B 签收晚 1 天',()=>{
  const {ask}=session();
  ask(late);
  acceptedLate(ask(fixed));
  assert.match(ask('改按签收算'),lateOne);
  const result=ask(offer);
  assert.doesNotMatch(result,oldSlack);
  assert.match(result,lateOne);
  assert.match(result,/签收/);
  assert.doesNotMatch(result,lateThree);
});

test('签收改回验收只加一次，改价不能恢复签收口径',()=>{
  const {ask}=session();
  ask(late);
  assert.match(ask('截止日不变，按签收算'),lateOne);
  acceptedLate(ask('客户改成验收，签收后再用2天'));
  const result=ask(offer);
  acceptedLate(result);
  assert.doesNotMatch(result,lateOne);
});

test('客户明确顺延同样四天，B 第 19 天验收只余 1 天',()=>{
  const {ask}=session();
  ask(late);
  const ahead=/(?:提前|余|剩|缓冲(?:还有)?)1天|1天(?:余量|缓冲)/;
  assert.match(ask('客户同意顺延四天，验收再用两天'),ahead);
  const result=ask(offer);
  assert.doesNotMatch(result,oldSlack);
  assert.match(result,ahead);
  assert.match(result,/验收/);
  assert.doesNotMatch(result,lateThree);
});

test('单价明确也不能代替客户确认顺延',()=>{
  const {ask}=session();
  assert.match(ask(late),/顺延/);
  const result=ask(offer);
  assert.match(result,/顺延|截止日.*(?:核实|确认|不变|调整)/);
  assert.doesNotMatch(result,/按时还余3天|赶得上交期|可以直接接/);
});

test('B 只到港，改价不能把它算到验收，也不能漏掉 A 验收晚 8 天',()=>{
  const {ask}=session({scopeB:'partial'});
  ask(late);
  const status=ask(fixed);
  assert.match(status,/晚8天/);
  assert.match(status,/全程|到港|待核/);
  const result=ask(offer);
  assert.match(result,/全程|到港|待核/);
  assert.doesNotMatch(result,/B预计|13880|15\.27%|晚3天|余3天/);
  assert.match(result,/(?:晚|迟|逾期|超期|还差)(?:了|约)?8天/);
});

test('换订单，即便数字完全相同也不能接上旧单的试算',()=>{
  const {ask}=session();
  ask(offer);ask(late);ask(fixed);
  onOriginalTerms(ask(decide,'other'));
});

test('同编号另一页改过报价，按最新原单重算，旧试算到此结束',()=>{
  const {ask,orders}=session();
  ask(offer);ask(late);ask(fixed);
  orders[0].exportQuote={...base,price:'130',deadline:'24'};
  const result=ask(decide);
  assert.match(result,/USD130|130美元|15300|16\.58%/);
  assert.match(result,/(?:提前|余|剩)7天|7天(?:余量|缓冲)/);
  assert.doesNotMatch(result,newPrice);
  assert.doesNotMatch(result,lateThree);
});

test('出口政策问句交回原入口，之后不从过往对话捞回报价和延期假设',()=>{
  const {ask}=session();
  ask(offer);ask(late);ask(fixed);
  assert.equal(ask('出口报关影响交期吗？'),'');
  onOriginalTerms(ask(decide));
});

test('非本机来源不能凭相同原问续接，即使同单同数字也停止',()=>{
  const {ask,turns}=session();
  ask(offer);ask(late);ask(fixed);
  turns.at(-1).source='本页业务指引';
  onOriginalTerms(ask(decide));
});

test('连续试算只读，通过助手读回的原报价、截止日和全程天数仍是原值',()=>{
  const {ask,orders,read}=session();
  ask(late);ask(fixed);ask(offer);
  assert.deepEqual(orders.map(order=>order.exportQuote),[base,base]);
  const {raw,local}=read();
  assert.equal(local,false);
  assert.deepEqual([raw.price,raw.deadline,raw.daysA,raw.daysB],['120','20','22','17']);
});
