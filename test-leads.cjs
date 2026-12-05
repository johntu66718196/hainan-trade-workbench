'use strict';
const assert=require('node:assert/strict');
const {money,countdown,safeUrl,cardHtml,detailHtml,pick,headHtml}=require('./leads.js');
const {inspect}=require('./story-intake.js');
const {inferFlow}=require('./voyage-insight.js');
const book=require('./leads-snapshot.json');

// 金额按万元读，不丢掉零头。
assert.equal(money(1500000),'150 万元');
assert.equal(money(15225905.3),'1,522.6 万元');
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
assert.match(cardHtml(hostile,now),/data-lead-use="x"/);
assert.match(detailHtml(hostile,now),/预算金额：&lt;b&gt;150&lt;\/b&gt; 万元/);
assert.match(detailHtml(hostile,now),/&lt;img/);
assert.doesNotMatch(detailHtml(hostile,now),/href=/,'没有官方链接就不出链接');
assert.match(detailHtml({...hostile,url:official},now),/href="https:\/\/www\.ccgp\.gov\.cn\/cggg/);
// 没有可带入的产品时，不出“带入测算”。
assert.doesNotMatch(cardHtml({...hostile,scenario:''},now),/data-lead-use/);

// 栏目名是“这单走海南”，下面一行交代来路和要做的事。
const head=headHtml({source:'中国政府采购网<b>',checkedAt:'2026-12-05T18:55:00+08:00'});
assert.match(head,/<h2 id="lead-title">这单走海南<\/h2>/);
assert.match(head,/中国政府采购网&lt;b&gt;.*12 月 5 日读取原文/);
assert.match(head,/走海南/);
assert.doesNotMatch(headHtml({source:'中国政府采购网',checkedAt:''}),/undefined|NaN| 0 月/);

// 首页先放还能投、且能带入测算的线索。
const order=pick([{id:'closed',scenario:'x',deadline:{at:'2026-12-01T09:00'}},{id:'no-route',scenario:'',deadline:{at:'2026-12-20T09:00'}},{id:'no-date',scenario:'x'},
  {id:'a',scenario:'x',deadline:{at:'2026-12-20T09:00'}},{id:'b',scenario:'x',deadline:{at:'2026-12-10T09:00'}}],now,2).map(l=>l.id);
assert.deepEqual(order,['a','b']);

// 快照里每条线索的业务描述都能直接开始测算，并且识别为卖到内地。
assert.ok(book.leads.length>=3);
for(const lead of book.leads){
  assert.equal(safeUrl(lead.url),lead.url,lead.title);
  assert.equal(inspect(lead.scenario).kind,'ready',lead.scenario);
  assert.equal(inferFlow(lead.scenario),'mainland',lead.scenario);
  assert.match(cardHtml(lead,now),/万元/);
}
console.log('leads ok');
