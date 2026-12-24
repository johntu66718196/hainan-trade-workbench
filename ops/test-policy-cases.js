// 只核对本地静态内容和公开链接目标，不向网站发请求。
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const content = require('../policy-cases.js');
const {cases, sources, channels, checked} = content;
const sandbox = {window: {}};
vm.runInNewContext(fs.readFileSync(require.resolve('../policy-cases.js'), 'utf8'), sandbox);
assert.deepEqual(Object.keys(sandbox.window), ['HainanPolicyCases']);
assert.deepEqual(JSON.parse(JSON.stringify(sandbox.window.HainanPolicyCases)), content);
assert.equal(checked, '2026-12-20');
const ids = ['supply','equipment','used-machines','resale','warehouse','processing','partners',
  'island','reexport','transit','repair','returns','offshore','income','visits'];
assert.deepEqual(cases.map(c => c.id), ids);
const urls = new Set();
const used = new Set();
const labels = new Set();
const text = (value, max, name) => {
  assert.equal(typeof value, 'string', name);
  assert.ok(value.trim() && value === value.trim() && Array.from(value).length <= max, name);
  assert.doesNotMatch(value, /[<>\u0000-\u001f\ufffd]|https?:\/\/|待补内容|TODO/, name);
};
function checkRefs(refs, where) {
  assert.ok(Array.isArray(refs) && refs.length && new Set(refs).size === refs.length, where);
  for (const key of refs) {
    assert.ok(Object.hasOwn(sources, key), where + ' ' + key);
    used.add(key);
  }
}
for (const [key, source] of Object.entries(sources)) {
  text(source.label, 36, key);
  const url = new URL(source.url);
  assert.equal(url.protocol, 'https:');
  assert.equal(url.username + url.password + url.port, '');
  assert.ok((key === 'selfUse' && url.href === 'https://www.hiipb.com/news/show-28323.html') ||
    url.hostname.endsWith('.gov.cn') || ['news.shm.com.cn', 'www.xinhuanet.com',
    'cngold.org.cn', 'www.gdeto.gov.hk', 'www.tid.gov.hk', 'ftpri.hainanu.edu.cn'].includes(url.hostname), key);
  assert.notEqual(url.pathname, '/');
  urls.add(url.href);
}
assert.equal(urls.size, 44);
assert.equal(urls.size, Object.keys(sources).length);
assert.equal(Object.keys(channels).length,5);
for (const channel of Object.values(channels)) {
  const url = new URL(channel.url);
  assert.ok(url.protocol==='https:' && url.hostname.endsWith('.gov.cn') && !url.username && !url.password);
  assert.match(channel.number,/^(?:12360|12366|12367|0898-12345|0898-12366)$/);
}
assert.equal(cases.flatMap(c=>c.variants).filter(v=>v.channel && channels[v.channel]).length,42);
assert.equal(content.singleWindow.url,'https://www.singlewindow.hn.cn/hnsw-portal/index');
assert.deepEqual(cases.filter(t=>t.variants.some(v=>v.singleWindow)).map(t=>t.id),['equipment','processing','partners']);
for (const c of cases) {
  text(c.short, 18, c.id);
  text(c.title, 24, c.id);
  text(c.scope, 30, c.id);
  text(c.lead, 65, c.id);
  assert.ok(c.short.endsWith('？') && c.title.endsWith('？'), c.id);
  labels.add(c.short);
  assert.ok(ids.includes(c.related) && c.id !== c.related, c.id);
  assert.equal(c.variants.length, 3);
  for (const field of ['label', 'verdict', 'detail', 'next', 'prepare', 'ask']) {
    assert.equal(new Set(c.variants.map(v => v[field])).size, 3, c.id + ' ' + field);
  }
  for (const v of c.variants) {
    text(v.label, 12, c.id);
    text(v.verdict, 36, c.id);
    text(v.detail, 100, c.id);
    text(v.next, 55, c.id);
    text(v.prepare, 40, c.id);
    text(v.contact, 25, c.id);
    text(v.ask, 68, c.id);
    assert.ok(v.ask.endsWith('？'));
    if (v.timing) text(v.timing, 75, c.id);
    assert.doesNotMatch(v.next, /上传|输入金额|填写成本|提交订单|提供账目|填写营业额/);
    checkRefs(v.refs, c.id + ' ' + v.label);
  }
  text(c.evidence.label, 32, c.id);
  text(c.evidence.teaser, 16, c.id);
  if (c.evidence.scenario) assert.ok(c.variants.some(v => v.label === c.evidence.scenario));
  text(c.evidence.text, 130, c.id);
  checkRefs(c.evidence.refs, c.id + ' 公开依据');
}
assert.equal(used.size, urls.size);
assert.equal(labels.size, ids.length);

// 每题至少有一组相反或不同的适用条件，避免三次切换仍读出同一条规则。
const contrasts = {
  supply: [/不能凭进岛运单/, /报关入区/, /由持牌经营商申请/],
  equipment: [/享惠认定/, /不能按经销商生产自用/, /监管 3 年/],
  'used-machines': [/最终用户/, /不得在岛内流转/, /不能直接套给新机/],
  resale: [/免于补缴/, /14 日内向海关申报/, /不重复补缴/],
  warehouse: [/未发生流转/, /已经发生流转/, /加工、检测、维修、混兑/],
  processing: [/增值税、消费税照章征收/, /25%.*不能/, /微小加工也不免/],
  partners: [/不能把两个百分数相加/, /不能自动变成上下游累计/, /自产货物价值可.*扣除/],
  island: [/岛内生产.*30%/, /不能用加工增值/, /无须以加工增值/],
  reexport: [/直接出口不要求/, /改内销.*重新核税/, /全国加工贸易/],
  transit: [/可能更早申报/, /不能凭换船多退税/, /原产地规则/],
  repair: [/修后复运出境/, /内地综合保税区/, /不能.*直接改成内销/],
  returns: [/9810.*预退/, /1210 从出区离境起算/, /不能把长期使用/],
  offshore: [/始终未实际进出我国关境/, /不能套用/, /应使用人民币/],
  income: [/只有注册地址.*不能/, /至少 60%/, /183 天.*90 天/],
  visits: [/2026 年 12 月 18 日.*81 个/, /2027 年 2 月 1 日.*24 小时/, /佛山也不在广州市/]
};
const byId = Object.fromEntries(cases.map(c => [c.id, c]));
assert.equal(byId.returns.variants[0].channel,'taxation');
assert.match(byId.processing.variants[0].next,/指定单位.*审核同意.*单一窗口/);
assert.match(byId.partners.variants[0].next,/联合.*审核同意.*海口海关/);
assert.equal(byId.offshore.variants[2].channel,undefined);
assert.equal(byId.visits.variants[1].channel,'immigration');
assert.equal(byId.income.variants[2].channel,'hainantax');
assert.equal(byId.returns.evidence.scenario, '滞销或退货运回');
assert.equal(byId.island.evidence.scenario, '加工成品在岛内卖');
assert.match(byId.processing.lead, /进口料件全部已完税.*不能.*退回原关税/);
assert.match(byId.island.lead, /已全部完税.*不能.*退回原关税/);
assert.match(byId.equipment.variants[2].next, /合格.*申请转让/);
assert.match(byId['used-machines'].evidence.text, /烘烤箱.*灌装机还要单独核/);
assert.match(byId.resale.variants[0].detail, /四类措施.*可能要补税/);
assert.match(byId.returns.variants[0].detail, /仍未售出.*全额缴回.*重新申报/);
assert.match(byId.returns.variants[0].timing,/次月 1 日.*次年 4 月 30 日/);
assert.match(byId.returns.variants[1].timing,/出口申报期.*2027 年 12 月 31 日/);
assert.match(byId.visits.variants[0].timing, /2026 年 12 月 18 日/);
assert.match(byId.visits.variants[1].timing, /2027 年 2 月 1 日/);
for (const id of ids) {
  byId[id].variants.forEach((v, i) => assert.match(v.verdict + v.detail, contrasts[id][i], id));
}
assert.match(byId.processing.variants[0].detail, /80 万元.*20 万元.*130 万元.*30%/);
assert.equal((130 - 80 - 20) / (80 + 20), 0.30);
assert.match(byId.partners.evidence.text, /125 万元.*100 万元.*25%.*5 万元.*95 万元/);
assert.ok(byId.partners.evidence.text.includes(((125 - 95) / 95 * 100).toFixed(2) + '%'));
assert.match(byId.island.evidence.text, /53\.95 万元.*2,356 元/);
assert.ok(byId.island.evidence.text.includes((2356 / 539500 * 100).toFixed(2) + '%'));
assert.match(byId.transit.evidence.text, /64,650\.12 元.*2 至 6 天.*6%.*365 天/);
const gain = days => Math.round(64650.12 * 0.06 * days / 365);
assert.ok(byId.transit.evidence.text.includes(gain(2) + ' 至 ' + gain(6) + ' 元'));
assert.match(byId.offshore.evidence.text, /10 万美元.*4,000 美元/);
assert.ok(byId.offshore.evidence.text.includes((100000 - 4000) / 10000 + ' 万美元'));
assert.match(byId.visits.evidence.text, /81 国.*108 国/);
for (const id of ['island','warehouse']) {
  assert.match(byId[id].scope, /2026 年 11 月 2 日起/);
  assert.ok([byId[id].variants[0], byId[id].evidence].some(v => v.refs.includes('isle')));
}
assert.match(byId.partners.variants[2].detail, /名录.*逐批.*认定码/);
console.log('PASS 企业政策 15 题、45 个条件及核问、44 个公开依据与例子、5 类咨询、单一窗口、5 组算例');
