'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');

// No DOM, order store, user profile or network. Use the same evaluator as the form.
const unavailable = () => assert.fail('unexpected I/O');
const page = vm.createContext({fetch:unavailable, WebSocket:unavailable, XMLHttpRequest:unavailable,
  navigator:{sendBeacon:unavailable}, localStorage:{getItem:unavailable, setItem:unavailable}});
for (const file of ['companion-context.js','export-quote.js','export-quote-assistant.js']) {
  vm.runInContext(readFileSync(__dirname+'/'+file,'utf8'),page,{filename:file});
}
const {reply,prompts,brief} = page.HainanExportAssistant;
const {evaluate} = page.HainanExportQuote;
const base = Object.freeze({currency:'USD',fx:'7.10',qty:'100',unit:'件',price:'120',goods:'70000',common:'2000',
  target:'15',deadline:'20',feeA:'3000',daysA:'22',feeB:'5000',daysB:'17'});
function ask(q, changes={}) {
  const raw=Object.freeze({...base,...changes});
  return reply(q,raw,evaluate(raw));
}

test('fixed offer, whole-batch money, both time gaps and both unit price floors', () => {
  const text=ask('客户还价到这个价能接吗？');
  for (const part of ['100 件','USD 120','7.10','85,200.00','10,200.00','8,200.00','11.97%','9.62%',
    '105.64','108.46','124.28','127.59','20 天','晚 2 天','余 3 天','未达目标']) assert.ok(text.includes(part),part);
  assert.match(text,/货代/);
  assert.doesNotMatch(text,/已确认交期|保证交货|净赚/);
});

test('commercial follow-ups reach the local calculation and suggestions can be clicked', () => {
  for (const question of ['这单能接吗？','本单利润多少？','客户压价后要亏多少？','这两条路哪条交期赶得上？',
    '这两条路每批差多少？','那 B 呢？','最低报多少？','保本价是多少？','本单出口报价还缺哪些条件？']) {
    assert.ok(ask(question),question);
  }
  for (const raw of [base,{}, {...base,price:''},{...base,qty:'-1'},{...base,daysB:'',feeB:''}]) {
    const computed=evaluate(raw),choices=prompts(raw,computed);
    assert.ok(choices.length>0 && choices.length<=3);
    assert.equal(new Set(choices).size,choices.length);
    assert.ok(brief(raw,computed).length>0 && brief(raw,computed).length<=180);
    for (const question of choices) assert.ok(reply(question,raw,computed),question);
  }
});

test('policy, general export guidance, editing and unrelated subjects stay with the existing assistant', () => {
  for (const question of ['这笔出口订单，海南能帮什么？','产品出海，走海南到底划算吗？','出口也要达到30%吗？',
    '先准备什么资料？','出境也要报关吗？','货从海南走，目的国会按哪个原产地收税？','报价时能把退税算成利润吗？',
    '内地直发和经海南发，运费和交期怎么比？','如何向货代询价？','出口需要哪些许可证？','出口报关影响交期吗？',
    '这笔订单为什么没有路线收益？','帮我找招标报价','打开报价页','把销售去向改成出口','其他订单的报价是多少？',
    '什么是毛利率？','请解释原产地证','今天怎么样？','我要查出口压力表报价','如何向货代要报价？',
    '这笔进口采购按哪家报价算？','出口报价时海南提供什么便利？','这单出口报价，海南有什么帮助？','']) assert.equal(ask(question),'',question);
  assert.equal(reply('能接吗？',null,null),'');
  assert.equal(ask('能接吗？',{flow:'mainland'}),'');
});

test('blank price preserves floors, blank common cost and FX cannot produce invented profit', () => {
  const noPrice=ask('本单要报多少？',{price:''});
  assert.match(noPrice,/客户单价/);
  assert.match(noPrice,/105\.64/);
  assert.match(noPrice,/127\.59/);
  assert.doesNotMatch(noPrice,/亏损|毛利 0\.00/);
  for(const [change,reason] of [[{fx:''},/汇率/],[{common:''},/共同费用/],[{feeA:'',feeB:''},/另付费用/]]) {
    const text=ask('这单报价能接吗？',change);
    assert.match(text,reason);
    assert.doesNotMatch(text,/127\.59|8,200\.00|10,200\.00|毛利 0\.00/);
  }
});

test('a single route is usable; days and zero fees are independent of a missing target', () => {
  const text=ask('这条路线能按时交货吗？',{deadline:'0',daysA:'0',feeA:'0',common:'0',daysB:'',feeB:'',target:''});
  assert.match(text,/0 天/);
  assert.match(text,/缓冲|余量/);
  assert.doesNotMatch(text,/方案 B|未达目标|达到所填/);
  assert.match(ask('那保本价呢？',{target:'',feeB:'',daysB:''}),/105\.64/);
  assert.match(ask('交期呢？',{deadline:''}),/可用天数/);
  assert.match(ask('这单利润多少？',{price:'100'}),/亏损 6,000\.00/);
  assert.match(ask('这单能接吗？',{target:'0',price:'110'}),/达到所填毛利目标|达标/);
});

test('unready numbers and rounded margin do not pass', () => {
  for (const [key,value,name] of [['qty','0','数量'],['currency','CAD','币种'],['price','12.345','单价'],
    ['fx','0','汇率'],['target','100','毛利率'],['daysA','1.1','天数'],['goods','1e6','货物成本']]) {
    const text=ask('这单能接吗？',{[key]:value});
    assert.ok(text.includes(name),text);
    assert.doesNotMatch(text,/可接单|127\.59|8,200\.00|达到所填/);
  }
  const close=ask('毛利达标了吗？',{currency:'CNY',qty:'1',price:'10000',goods:'8500.01',common:'0',feeA:'0',target:'15',daysA:'20',feeB:'',daysB:''});
  assert.match(close,/未达/);
  assert.match(close,/10,000\.02/);
  assert.doesNotMatch(close,/7\.10|USD/);
});

test('same-order refresh and switching orders never reuse the other quote', () => {
  const one=ask('这单还能赚多少？');
  const two=ask('这单还能赚多少？',{price:'130'});
  const other=ask('这单还能赚多少？',{currency:'EUR',qty:'0.125',fx:'7.000001',unit:'吨',price:'1.01',labelA:'海运'});
  assert.match(one,/8,200\.00/);
  assert.match(two,/15,300\.00/);
  assert.match(other,/0\.125 吨/);
  assert.match(other,/EUR/);
  assert.match(other,/海运/);
  assert.doesNotMatch(other,/USD|8,200\.00/);
  assert.equal(ask('这单还能赚多少？'),one);
});

test('unsafe labels, instructions and private fields are not copied to messages', () => {
  const raw={...base,labelA:'<img src=x onerror=bad>',labelB:'联系人 13800000000',unit:'<script>',memo:'保密资料',orderId:'PRIVATE-ID'};
  const computed=evaluate(raw);
  const texts=[brief(raw,computed),...prompts(raw,computed),reply('本单利润多少？',raw,computed),reply('本单报价还缺什么？',raw,computed)];
  for (const text of texts) assert.doesNotMatch(text,/img|script|13800000000|保密资料|PRIVATE-ID|[<>]/);
  assert.match(ask('把本单报价发给客户'),/没有发送|未发送|不会发送/);
});

test('a single explicit counteroffer or available time is a local what-if only', () => {
  const next=ask('如果客户只给每件 100 美元还能接吗？');
  assert.match(next,/试算.*未改/);
  assert.match(next,/亏损 6,000\.00/);
  assert.doesNotMatch(next,/8,200\.00/);
  assert.match(ask('客户还到 USD 127.58，能接吗？'),/未达/);
  assert.match(ask('客户还到 USD 127.59，能接吗？'),/达到所填毛利目标|达标/);
  assert.match(ask('交期只剩 16 天，还能接吗？'),/晚 1 天/);
  assert.match(ask('这单能接吗？'),/8,200\.00/);
  for(const q of ['客户每件 100 欧元，能接吗？','每件100美元，交期10天，能接吗？','客户还到-100美元能接吗？',
    '客户只给整批100美元能接吗？','每箱100美元，这单能接吗？']) {
    const text=ask(q);
    assert.match(text,/核对|确认|分开/);
    assert.doesNotMatch(text,/8,200\.00|6,000\.00/);
  }
});

test('six currencies, explicit target, bad trial input, and no FX assumption', () => {
  for(const [currency,name] of Object.entries({CNY:'元',USD:'美元',EUR:'欧元',HKD:'港元',JPY:'日元',GBP:'英镑'})) {
    const text=ask('客户还到125'+name+'能接吗？',{currency});
    assert.ok(text.includes('客户价 '+currency+' 125/件'),text);
  }
  assert.match(ask('目标毛利率变成0%，还能接吗？'),/目标毛利率 0\.00%/);
  assert.match(ask('每件100美元，这单能接吗？',{fx:''}),/汇率/);
  assert.match(ask('每件100.007美元，这单能接吗？'),/试算条件有误.*未改动/);
  assert.doesNotMatch(ask('客户还到100加元，能接吗？'),/8,200|6,000/);
});

test('time questions do not repeat private margins; a route comparison gives a real gap', () => {
  assert.doesNotMatch(ask('那交期呢？'),/8,200|毛利|客户价/);
  assert.match(ask('两条路线成本差多少？'),/2,000\.00/);
  assert.match(ask('这单毛利有多少？',{daysA:'17',daysB:'22'}),/方案 A.*124\.28/);
  assert.match(ask('本单还缺什么？',{fx:''}),/汇率/);
  assert.match(ask('这单还价能接吗？',{labelA:'海运到港',labelB:'空运到仓'}),/到港.*到仓|同一交货点/);
  for(const q of ['本单哪条路线更划算？','哪条路线更便宜？','A和B哪条更省费用？'])assert.match(ask(q),/2,000\.00/);
  assert.match(ask('报价还缺什么？',{price:''}),/客户单价/);
  assert.match(ask('这单赶得及吗？'),/晚 2 天/);
  const onlyB=ask('我走 B，毛利有多少？');
  assert.match(onlyB,/8,200\.00/);
  assert.doesNotMatch(onlyB,/方案 A|10,200\.00/);
});

function bridge(...orders) {
  const listeners={};
  const browser=vm.createContext({fetch:unavailable,XMLHttpRequest:unavailable, WebSocket:unavailable,
    addEventListener:(name,fn)=>{listeners[name]=fn;},
    localStorage:{setItem:unavailable,getItem:key=>{
      assert.equal(key,'hainan_trade_desk_v16');
      return JSON.stringify({orders});
    }}});
  for(const file of ['companion-context.js','export-quote.js','export-quote-store.js','export-quote-assistant.js','export-quote-context.js']) {
    vm.runInContext(readFileSync(__dirname+'/'+file,'utf8'),browser,{filename:file});
  }
  return {decision:browser.HainanExportDecision,listeners};
}

test('the page bridge reads only the active export ID, with a draft confined to that order', () => {
  const order={id:'fake-one',checks:{salesFlow:'export'},exportQuote:base};
  const other={id:'fake-two',voyage:{flow:'export'},exportQuote:{currency:'CNY',qty:'10',unit:'箱',price:'101',
    goods:'700',common:'0',labelA:'海运丙',feeA:'0',target:'0',deadline:'0',daysA:'0'}};
  const {decision,listeners}=bridge(order,other);
  const read=(id,patch={})=>decision.reply('客户只肯按这个单价，哪条路线能按期交付，至少报多少钱？',
    {orderId:id,flow:'export',...patch});
  assert.match(read(order.id),/127\.59/);
  order.exportQuote={...base,price:'130'};
  assert.match(read(order.id),/15,300\.00/);
  const draft={...base,price:'100'};
  listeners['export-quote-change']({detail:{orderId:order.id,raw:draft,result:evaluate(draft),saved:false}});
  assert.match(read(order.id),/尚未保存.*亏损 6,000\.00/);
  assert.match(read(other.id),/CNY 70\.00/);
  assert.doesNotMatch(read(other.id),/USD|127\.59|尚未保存/);
  assert.equal(read(order.id,{flow:'mainland'}),'');
  assert.equal(read(order.id,{previewNote:'出口准备'}),'');
  assert.equal(read('not-found'),'');
  listeners['export-quote-change']({detail:{orderId:order.id,saved:true}});
  order.checks.salesFlow='island';
  assert.equal(read(order.id),'');
});

const transit=Object.freeze({currency:'EUR',qty:'600',unit:'只',price:'20',fx:'7.80',goods:'72000',common:'2400',
  deadline:'16',target:'12',labelA:'深圳直发',scopeA:'partial',feeA:'4200',daysA:'14',
  labelB:'海南集拼',scopeB:'full',feeB:'6900',daysB:'16',deposit:'20',funds:'60000'});

test('partial and unknown quotes cannot compete for delivery, profit or funds', () => {
  for(const scopeA of ['partial','unknown']) {
    const raw={...transit,scopeA};
    for(const q of ['本单交期呢？','哪条路线更便宜？','这单两条路线的交期和毛利都能达标吗？','那 A 呢？','只到港这条能算吗？']) {
      const text=ask(q,raw);
      assert.match(text,scopeA==='partial'?/到港/:/范围/);
      assert.doesNotMatch(text,/14 天|15,000|78,600|19\.09|2,700|余 2 天|少花/);
    }
    const single=ask('那 A 呢？',raw);
    assert.doesNotMatch(single,/12,300|62,580|2,580/);
    assert.match(single,/全程|末段/);
    assert.match(ask('只到港该怎么处理？',{...raw,feeA:'',daysA:'',labelA:''}),/交货点/);
    const incomplete=ask('尾款前要垫多少钱？',{...raw,scopeB:'unknown'});
    assert.doesNotMatch(incomplete,/62,580|2,580|余 2,100|能接单/);
    assert.match(incomplete,/全程|范围/);
  }
});

test('trade sample, verified prepayment transition, restored quote and completed first route', () => {
  const order={id:'terms-only',checks:{salesFlow:'export'},exportQuote:transit};
  const {decision}=bridge(order);
  const read=q=>decision.reply(q,{orderId:order.id,flow:'export'});
  const initial=read('客户预付20%，我手上有6万元周转，这单能接吗？');
  for(const term of ['到港','18,720','62,580','2,580','12,300','没有缓冲'])assert.ok(initial.includes(term),initial);
  assert.match(initial,/谈|协商/);
  assert.doesNotMatch(initial,/可以接单|建议接单|14 天/);
  for(const q of ['预付比例从20%提高到25%，还差多少？','如果客户预付25%呢？','预收从20到25，垫资够不够？',
    '客户预付款谈到25%呢？','预收由20%改成25%，资金缺口还有吗？']) {
    const changed=read(q);
    for(const term of ['试算','未改','23,400','57,900','2,100'])assert.ok(changed.includes(term),changed);
    assert.doesNotMatch(changed,/2,580|62,580/);
  }
  assert.equal(order.exportQuote.deposit,'20');
  assert.match(read('尾款前要垫多少钱？'),/62,580/);
  order.exportQuote={...transit,scopeA:'full',feeA:'7600',daysA:'17'};
  const complete=read('这两条路线成本差多少，交期呢？');
  assert.match(complete,/方案 B 每批少花 700\.00/);
  assert.match(complete,/晚 1 天/);
  assert.doesNotMatch(complete,/只到港/);
});

test('advance, available cash and scope may independently be missing or zero', () => {
  const cash=changes=>ask('尾款到账前还要自筹多少？',{...transit,...changes});
  assert.match(cash({deposit:''}),/预付比例/);
  assert.doesNotMatch(cash({deposit:''}),/81,300|62,580|2,580/);
  assert.match(cash({deposit:'0'}),/81,300/);
  assert.match(cash({deposit:'100'}),/自筹 0\.00/);
  assert.match(cash({funds:''}),/62,580.*可用资金/s);
  assert.match(cash({funds:'0'}),/差 62,580/);
  assert.match(cash({funds:'62580'}),/刚好够|刚好覆盖/);
  assert.match(cash({price:''}),/客户单价/);
  assert.match(cash({fx:''}),/汇率/);
  assert.match(cash({deposit:'101'}),/不能超过|预付比例/);
  assert.match(cash({funds:'-1'}),/资金/);
  for(const q of ['预付从15%改为25%够吗？','预付20%，手上有5万周转，能接吗？','预付-25%呢？','供应商要求预付25%，我们还差多少？',
    '预付比例25元吗？','预收三成资金够吗？','我们自己只有三万元，要垫多少？','预付20%，手上有6万美元周转，能接吗？',
    '预付改为25%，可用资金变成5万','如果预付多5个百分点，资金够吗？']) {
    const text=ask(q,transit);
    assert.match(text,/核对|确认|比例/);
    assert.doesNotMatch(text,/57,900|62,580|2,100/);
  }
});

test('inquiry copy remains separate from internal pricing and unrelated questions', () => {
  const raw={...transit,labelA:'内部路线编号QA78',labelB:'<img src=x>',memo:'私密备忘'};
  for(const q of ['帮我写一段给货代的补询','这条只到港，该怎么跟货代询价？','请把本单货代询价发给对方',
    '帮我写一份给货代的询价单']) {
    const draft=ask(q,raw);
    assert.match(draft,/未发送|没有发送/);
    assert.match(draft,/600 只/);
    assert.match(draft,/全程/);
    assert.match(draft,/末段|派送/);
    assert.match(draft,/天数|交期|到货日/);
    assert.doesNotMatch(draft,/毛利|底价|成本|资金|预付|内部|<img|私密|QA78|EUR|60,000|2,580|4,200/);
  }
  const result=evaluate(raw);
  const suggestions=prompts(raw,result);
  assert.ok(suggestions.length<=3);
  assert.match(suggestions.join(''),/垫|资金/);
  assert.match(suggestions.join(''),/询|货代/);
  for(const q of [...suggestions,'本单还缺什么？'])assert.doesNotMatch(reply(q,raw,result),/<img|私密/);
  assert.doesNotMatch(brief(raw,result),/<img|私密/);
  for(const q of ['帮我查另一家公司阀门报价','查一下新加坡某公司交期和单价','帮我找一家货代询价',
    '请给星港公司询价，问交期和单价','向浙江厂家询价，确定交期','帮我向外部公司问一下产品单价','如何向货代询价？',
    '这单出口的预付款需要什么材料？','目的国对预付款有什么要求？','帮我询价阀门的单价和交期',
    '预付款影响出口退税吗？','出口到港怎么报关？','自贸港对这单出口有何帮助？','怎么查这家公司的资金情况？']) {
    assert.equal(ask(q,raw),'',q);
  }
});

test('draft scope and funds are read from the active order only and stay intact through a trial', () => {
  const order={id:'draft',checks:{salesFlow:'export'},exportQuote:transit};
  const other={...order,id:'untouched',exportQuote:base};
  const {decision,listeners}=bridge(order,other);
  const read=(q,id=order.id)=>decision.reply(q,{orderId:id,flow:'export'});
  const edited=Object.freeze({...transit,scopeA:'unknown',funds:'62,580.00'});
  listeners['export-quote-change']({detail:{orderId:order.id,raw:edited,result:evaluate(edited),saved:false}});
  const text=read('客户预付从20%到25%，还要垫多少钱？');
  for(const part of ['尚未保存','试算','未改动','范围','57,900','4,680'])assert.ok(text.includes(part),text);
  assert.match(read('本单资金够吗？'),/刚好够/);
  assert.match(read('那这单能接吗？',other.id),/垫资尚未评估/);
  assert.doesNotMatch(read('本单资金够吗？',other.id),/尚未保存|62,580|4,680|到港|海南集拼/);
  listeners['export-quote-change']({detail:{orderId:order.id,saved:true}});
  assert.match(read('本单资金够吗？'),/到港[\s\S]*差 2,580/);
  assert.equal(read('本单预付从20%到25%时，出口退税还算吗？'),'');
});

test('an explicit route or scope never borrows the other route’s figures', () => {
  for(const q of ['只到港这条要垫多少？','只到港这条有利润吗？','深圳直发的垫资呢？','那深圳直发呢？']) {
    const answer=ask(q,transit);
    assert.match(answer,/全程/);
    assert.doesNotMatch(answer,/海南集拼|12,300|62,580|2,580/);
  }
  const b=ask('海南集拼尾款前要垫多少？',transit);
  assert.match(b,/62,580/);
  assert.doesNotMatch(b,/方案 A|到港|深圳直发/);
  assert.match(ask('本单预付改为25%，毛利变了吗？',transit),/12,300/);
  const both=ask('两条路线分别垫资多少？',transit);
  assert.match(both,/到港/);
  assert.match(both,/62,580/);
  assert.doesNotMatch(ask('这条只到港，14天能交仓吗？',{...transit,scopeA:'full'}),/按时|余 2|14 天/);
});

const first='客户预付20%，我手上有6万元周转，这单能接吗？';
const next='客户预付能谈到25%呢？';
const unfunded=Object.freeze({...transit,deposit:'',funds:''});
const turn=question=>({question,status:'done',source:'本单出口试算 · 本机'});
const dialogue=(q,history=[],raw=unfunded)=>reply(q,raw,evaluate(raw),history);

test('the original QA turns work with blank and prefilled funds, without writing either form', () => {
  for(const raw of [unfunded,transit]) {
    const order={id:'qa',checks:{salesFlow:'export'},exportQuote:raw};
    const {decision}=bridge(order);
    const ctx={orderId:order.id,flow:'export'};
    const before=JSON.stringify(decision.read(order.id).raw);
    const one=decision.reply(first,ctx,[]);
    const two=decision.reply(next,ctx,[turn(first)]);
    for(const term of ['海南集拼','62,580','差 2,580','没有缓冲','12,300'])assert.ok(one.includes(term),one);
    for(const term of ['海南集拼','试算','未改动','57,900','余 2,100','没有缓冲'])assert.ok(two.includes(term),two);
    for(const answer of [one,two])assert.doesNotMatch(answer,/78,600|15,000|14 天|已谈妥|可以直接接单/);
    assert.equal(JSON.stringify(decision.read(order.id).raw),before);
    assert.equal(JSON.stringify(order.exportQuote),JSON.stringify(raw));
  }
});

test('money from the question uses the existing parser, latest clear assumptions and a bounded history', () => {
  for(const money of ['6万元','６万元','60,000元','六万元','6万']) {
    const question='我手头有'+money+'周转，客户预收20%，尾款前还要垫多少？';
    assert.match(dialogue(question),/差 2,580/);
    assert.match(dialogue(next,[question]),/余 2,100/);
  }
  const alternate='客户预付15%，本单可用资金为58,000元，够吗？';
  assert.match(dialogue(next,[alternate]),/余 100\.00 元/);
  assert.match(dialogue('那25%呢？',[first]),/余 2,100/);
  assert.match(dialogue('那25%呢？',['那25%呢？',first]),/余 2,100/);
  assert.match(dialogue('那25%呢?',['那25%呢?',first]),/余 2,100/);
  assert.match(dialogue('尾款前还差多少钱？',[first,next]),/余 2,100/);
  assert.match(dialogue(next,[first,'客户预付22%呢？','资金够吗？']),/余 2,100/);
  assert.match(dialogue('客户预付20%，手上有0元周转，够吗？'),/差 62,580/);
  assert.doesNotMatch(dialogue(next,[first,'资金够吗？','资金够吗？','资金够吗？']),/余 2,100/);
  assert.doesNotMatch(dialogue('那25%呢？',[]),/57,900|2,100/);
  assert.doesNotMatch(dialogue(next,[first,'客户还到18欧元能接吗？']),/余 2,100/);
  assert.doesNotMatch(dialogue(next,[first,'我手上有6万元吗？']),/余 2,100/);
  assert.match(dialogue(next,[]),/可用资金未填/);
  assert.equal(dialogue('客户预付25%影响出口退税吗？',[first]),'');
});

test('unverified balances and payment questions cannot be upgraded to facts', () => {
  for(const q of ['我手上有6万元吗？','我手上有6万元？','我手上有6万元周转吗？','客户预付已经谈到25%了吗？','我什么时候说过预付25%？',
    '客户预付20%，我手上有6万美元周转，能接吗？','客户预付20%，我手上有6万还是7万？',
    '客户预付20%，手上有-6万元，够吗？','供应商要求预付25%，我有6万元周转，够吗？']) {
    const text=dialogue(q,[first]);
    assert.doesNotMatch(text,/已确认|已谈妥|57,900|62,580|2,100|2,580/);
    assert.doesNotMatch(dialogue(next,[q]),/余 2,100/);
  }
});

test('the actual handoff discards history after switching order, editing, or leaving local quote Q&A', () => {
  for(const mode of ['switch','edit','source','status','question','draft']) {
    const order={id:'one',checks:{salesFlow:'export'},exportQuote:unfunded};
    const {decision,listeners}=bridge(order,{...order,id:'two'});
    const ctx={orderId:'one',flow:'export'},past=turn(first);
    assert.match(decision.reply(first,ctx),/差 2,580/);
    if(mode==='switch')ctx.orderId='two';
    if(mode==='edit')order.exportQuote={...unfunded,common:'2500'};
    if(mode==='source')past.source='其他助手';
    if(mode==='status')past.status='pending';
    if(mode==='question')past.question='这单资金够吗？';
    if(mode==='draft')listeners['export-quote-change']({detail:{orderId:'one',raw:unfunded,result:evaluate(unfunded),saved:false}});
    const answer=decision.reply(next,ctx,[past]);
    assert.match(answer,/可用资金未填/,mode);
    assert.doesNotMatch(answer,/2,100|2,000|60000/);
  }
});
