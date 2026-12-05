'use strict';
const assert=require('node:assert/strict');
const {money,countdown,safeUrl,cardHtml,detailHtml,pick,headHtml}=require('./leads.js');
const {inspect}=require('./story-intake.js');
const {inferFlow}=require('./voyage-insight.js');
const book=require('./leads-snapshot.json');

// 金额按万元读，不丢掉零头。
assert.equal(money(1500000),'150 万元');
assert.equal(money(15225905.3),'15,225,905.3 元');
assert.equal(money(97617),'97,617 元');
assert.equal(money(323986),'323,986 元');
assert.equal(money(112000),'11.2 万元');
assert.equal(money(8600),'8,600 元');
assert.equal(money(null),'金额见原文');

// 截止时间按北京时间算。
const now=Date.parse('2026-12-06T09:00:00+08:00');
assert.deepEqual(countdown('2026-12-28T09:00',now),{open:true,text:'12 月 28 日截止，还有 22 天'});
assert.deepEqual(countdown('2026-12-06T17:00',now),{open:true,text:'今天 17:00 截止'});
assert.deepEqual(countdown('2026-12-01T09:00',now),{open:false,text:'12 月 1 日已截止'});
assert.deepEqual(countdown('',now),{open:true,text:'截止时间见原文'});

// 只链接到官方公告正文。
const official='https://www.ccgp.gov.cn/cggg/dfgg/gkzb/202612/t20261205_27824402.htm';
assert.equal(safeUrl(official),official);
const beijing='https://ggzyfw.beijing.gov.cn/jyxxcggg/20261203/5810228.html';
assert.equal(safeUrl(beijing),beijing);
assert.equal(safeUrl(beijing.replace('5810228','5810229')),'');
for(const bad of ['javascript:alert(1)','http://www.ccgp.gov.cn/cggg/x.htm','https://www.ccgp.gov.cn.evil.example/a','https://evil.example/?https://www.ccgp.gov.cn/',''])assert.equal(safeUrl(bad),'',bad);

// 公告里的文字原样显示，不当成标记执行。
const hostile={id:'x',url:'javascript:alert(1)',title:'<img src=x onerror=alert(1)>',buyer:'"><script>x</script>',published:'2026-12-05',
  budget:{yuan:1500000,quote:'预算金额：<b>150</b> 万元'},deadline:{at:'2026-12-28T09:00',quote:'并于2026年12月28日 09:00'},
  clauses:[{kind:'import',label:'不允许进口',quote:'备注：不允许进口。<i>'}],reading:[{point:'<u>要点</u>',quote:'原文'}],
  product:'咖啡',scenario:'进口咖啡生豆，在海南烘焙成咖啡熟豆，再卖到浙江',advice:{call:'ask',label:'先问清楚',why:'公告写明不允许进口。'},
  source:'中国政府采购网',fetchedAt:'2026-12-05T18:53:34+08:00',digest:'a'.repeat(64),method:'程序提取'};
for(const html of [cardHtml(hostile,now),detailHtml(hostile,now)]){
  assert.doesNotMatch(html,/<img|<script|<b>|<i>|<u>|javascript:/);
  assert.match(html,/&lt;script&gt;/);
}
assert.match(cardHtml(hostile,now),/150 万元/);
assert.doesNotMatch(detailHtml(hostile,now),/data-lead-use/);
assert.match(detailHtml({...hostile,url:official},now),/data-lead-use="x"/);
assert.match(detailHtml(hostile,now),/预算金额：&lt;b&gt;150&lt;\/b&gt; 万元/);
assert.match(detailHtml(hostile,now),/&lt;img/);
const scanNotice=detailHtml({...hostile,url:beijing,budget:{yuan:660000,column:'分包最高限价（人民币万元）',quote:'66'},requirement:'医用扫描仪营业资质',destination:'医院内',delivery:'合同生效30日内交货'},now);
assert.match(scanNotice,/分包最高限价（人民币万元） 66/);
assert.match(scanNotice,/投标前要核对.*医用扫描仪营业资质.*交货时间.*30日内交货.*送到哪里.*医院内/);
assert.doesNotMatch(detailHtml(hostile,now),/href=/,'没有官方链接就不出链接');
assert.match(detailHtml({...hostile,url:official},now),/href="https:\/\/www\.ccgp\.gov\.cn\/cggg/);
// 没有可带入的产品时，不出“带入测算”。
assert.doesNotMatch(detailHtml({...hostile,scenario:''},now),/data-lead-use/);

// 订单列表直接说明公告来源和读取日期。
const head=headHtml({source:'中国政府采购网<b>',checkedAt:'2026-12-05T18:55:00+08:00'});
assert.match(head,/<h2 id="lead-title">正在招标的订单<\/h2>/);
assert.match(head,/中国政府采购网&lt;b&gt;.*12 月 5 日读取原文/);
assert.match(head,/查看全部招标/);
assert.doesNotMatch(headHtml({source:'中国政府采购网',checkedAt:''}),/undefined|NaN| 0 月/);

// 首页先放还能投、且能带入测算的线索。
const seed={...book.leads[0],deadline:{at:'2026-12-20T09:00'}};
const order=pick([{id:'closed',deadline:{at:'2026-12-01T09:00'}},{id:'no-route',scenario:''},{id:'no-date',deadline:null},
  {id:'missing',budget:null},{id:'zero',budget:{yuan:0,quote:'0 元'}},{id:'unsourced',budget:{yuan:100,quote:''}},
  {id:'awarded',status:'awarded'},{id:'exercise',demo:true},{id:'unverified',url:'https://example.org'},
  {id:'already-enrolled-only',advice:{label:'已领文件才可跟进'}},{id:'a'},{id:'b',deadline:{at:'2026-12-10T09:00'}}].map(l=>({...seed,...l})),now,2).map(l=>l.id);
assert.deepEqual(order,['a','b']);
// 没有金额的公告不上首页推荐，只留在全部列表里。
assert.deepEqual(pick([{id:'x',scenario:'x',deadline:{at:'2026-12-20T09:00'}}],now),[]);

// 快照里每条线索的业务描述都能直接开始测算，并且识别为卖到内地。
assert.ok(book.leads.length>=3);
for(const lead of book.leads){
  assert.equal(safeUrl(lead.url),lead.url,lead.title);
  assert.equal(inspect(lead.scenario).kind,'ready',lead.scenario);
  assert.equal(inferFlow(lead.scenario),'mainland',lead.scenario);
  assert.ok(cardHtml(lead,now).includes(money(lead.budget.yuan)));
}
const {checkBidCeiling,evaluateQuote,result:orderResult}=require('./opportunity.js');
const evidence={id:'demo-package-4',budget:{label:'最高限价',quote:'66',column:'分包最高限价（人民币万元）',yuan:660000,kind:'ceiling',scope:'wholeBid',currency:'CNY'}};
const quote={revenue:'800000',cost:'440000',freight:'8000'};
assert.equal(checkBidCeiling(evidence,quote).overBy,140000);
assert.equal(evaluateQuote(quote).profit,352000);
assert.match(orderResult({lead:evidence,checks:{},quote}),/^不含税报价已超出本包限价 14 万元.*352,000 元/);
assert.equal(checkBidCeiling(evidence,{revenue:'660000'}).state,'at');
assert.equal(checkBidCeiling(evidence,{revenue:'660000.01'}).overBy,0.01);
assert.match(checkBidCeiling(evidence,{revenue:'599900'}).message,/核对税费、运输和安装/);
for (const changed of [{kind:'budget'},{currency:'USD'},{scope:'wholeProject'},{quote:''},{yuan:0}])
  assert.equal(checkBidCeiling({...evidence,budget:{...evidence.budget,...changed}},quote),null);
for (const changed of [{bidScope:'partial'},{currency:'USD'},{revenue:''}])
  assert.equal(checkBidCeiling(evidence,{...quote,...changed}),null);
assert.equal(checkBidCeiling({...evidence,userProvided:true},quote),null);
assert.equal(checkBidCeiling({budget:{yuan:660000,label:'最高限价'}},quote),null);
console.log('leads ok');
