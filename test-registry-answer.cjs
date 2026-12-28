'use strict';
const assert=require('node:assert/strict');
const registry=require('./enterprise-registry.js');
const notices=require('./public-company-notices.json');
const text='海南自产货物名录里有哪些咖啡产品和企业？哪里能看相关的新闻或公告？请给来源，并说明是否完整。';
const news='海南自产货物名录里的咖啡企业，有哪些相关新闻？请给出处和日期。';
const summary='目前本站收录了哪些海南政府企业和货物名录？分别有多少企业、货物记录和公告？这些数字能否代表政策覆盖总数？请说明范围和来源。';
const lookup=(q,data=notices)=>registry.describe(registry.intent(q),data);
for(const q of [text,news,'海南自产货物名单中咖啡企业有哪些？','海南有哪些咖啡产品列入自产货物名录？有没有报道？','咖啡在海南自产名录里有几家公司？','哪些咖啡企业入选了海南自产货物名录？能直接免税吗？']){
  const a=lookup(q);
  for(const s of ['3 家','3 份','4 条','福氏咖啡','农垦母山','畅佳农旅','咖啡生豆','2025-12-18','2026-01-06','2026-11-12','公告表格里没写生效日期','名单可能不完整','今天不一定还有资格','向海关确认这批货能不能免关税','多份公告提到同一项，这里只列一次'])assert.ok(a.answer.includes(s),q+' 缺 '+s+' '+a.answer);
  assert.equal(a.links.filter(l=>l.url.includes('dofcom')).length,3);
  if(q===news||q===text)assert.deepEqual(a.links.filter(l=>l.url.includes('hndaily')).map(x=>x.url),['https://news.hndaily.cn/html/2025-10/04/content_58464_18939701.htm','https://news.hndaily.cn/html/2026-01/16/content_58468_19225177.htm']);
}
for(const q of [summary,'本站有哪些名录？','目前收录的企业和货物名录分别有多少？']){
  const a=lookup(q);
  for(const s of ['25 家','1 份','9 家','3 份','22 条','10 个','完整'])assert.ok(a.answer.includes(s),q+' '+s+' '+a.answer);
}
for(const q of ['请列出咖啡对应的海南自产货物公告和企业。','海南自产货物名录里的咖啡相关新闻，出处和日期？']){
  assert.equal(lookup(q).registry.filter,'咖啡',q);
}
const chang=lookup('海南畅佳农旅科技有限公司有哪些相关新闻？请给出处和日期；找不到请明确说明。');
assert.ok(chang.answer.includes('咖啡生豆')&&chang.answer.includes('2026-11-13')&&chang.answer.includes('2026-11-12')&&chang.answer.includes('公告表格里没写生效日期'));
assert.ok(chang.links.length===2&&chang.links[0].url==='https://www.thepaper.cn/newsDetail_forward_34475916');
assert.equal(lookup(news).links.length,6);
assert.doesNotMatch(chang.answer,/2026-11-12.{0,3}生效|原表未列|生效日待核/);
assert.match(lookup(text).answer,/海南福氏咖啡文化有限责任公司（咖啡豆）。从 2025-12-18 起生效。多份公告提到同一项，这里只列一次。公告日期为 2025-12-24、2026-01-07。/);
assert.match(lookup(text).answer,/海南畅佳农旅科技有限公司（咖啡生豆）。公告表格里没写生效日期。公告日期为 2026-11-12。/);
const newsLinks=lookup(news).links.filter(l=>!l.url.includes('dofcom'));
assert.equal(newsLinks.length,3);
assert.deepEqual(newsLinks.map(l=>l.title),[
  '海南日报 2025-10-04 · 海南福氏咖啡文化有限责任公司',
  '海南日报 2026-01-16 · 海南农垦母山咖啡有限公司',
  '澎湃号·媒体 2026-11-13 · 海南畅佳农旅科技有限公司'
]);
for(const link of newsLinks)assert.deepEqual(Object.keys(link).sort(),['title','url']);
const lesson=require('./policy-cases.js');
const rubber=lesson.cases.find(x=>x.id==='processing').evidence;
assert.deepEqual(rubber.refs.map(k=>new URL(lesson.sources[k].url).hostname),
  ['www.chinanews.com.cn','www.hndnews.com','www.xinhuanet.com']);
assert.match(rubber.text,/360 吨.*成品.*原料.*教学.*背景/);
assert.doesNotMatch(rubber.text,/每吨.{0,4}\d+\s*元/);
const noNews=lookup('海南莺歌海盐场有限责任公司有哪些相关新闻？请给出处和日期；找不到请明确说明。');
assert.match(noNews.answer,/暂未找到可核实的相关新闻/);
assert.ok(noNews.answer.includes('精制盐')&&noNews.links.every(r=>r.url.includes('dofcom')));
assert.ok(lookup('海南农垦母山咖啡有限公司上海分公司有什么新闻？').links.length===0);
assert.ok(lookup('虚构名称有限公司有哪些新闻？').links.length===0);
const newer=structuredClone(notices.supplier);
newer[0].records.push({...newer[0].records[0],company:'虚构样本甲（仅供测试）',goods:'咖啡豆',creditCode:'TESTONLY0000000000'});
const active=registry.selectLists(notices,{supplier:newer});
assert.match(lookup(text,active).answer,/4 家企业、3 份公告、5 条/);
newer[0].sourceUrl='https://example.invalid/wrong';
assert.deepEqual(registry.selectLists(notices,{supplier:newer}).supplier,notices.supplier);
const exact=lookup('海南自产货物名录中有哪些咖啡生豆？');
assert.equal(lookup('哪些企业的咖啡豆或咖啡生豆上了海南自产货物名单？').registry.filter,'咖啡');
assert.match(lookup('海南自产货物名录中有没有豆？').answer,/补充具体品名/);
assert.ok(exact.answer.includes('畅佳农旅')&&!exact.answer.includes('福氏咖啡'));
assert.equal(exact.links.length,1);
assert.match(lookup('海南自产货物名录有红毛丹吗？').answer,/七仙影/);
assert.match(lookup('海南农垦母山咖啡有限公司在海南自产名录里吗？').answer,/农垦母山/);
assert.ok(!lookup('海南农垦母山咖啡有限公司在海南自产名录里吗？').answer.includes('福氏咖啡'));
for(const item of ['太阳岛咖啡','咖啡机','咖啡因','咖啡味饼干','咖啡粉','虚构食品']){
  const a=lookup('海南自产货物名录中有没有'+item+'？有相关新闻吗？');
  assert.ok(!a.answer.includes('福氏咖啡')&&a.answer.includes('未找到'),item+' '+a.answer);
}
assert.match(lookup(text,{}).answer,/读取/);
const mixed=(q,data=notices)=>registry.describe(registry.intent(q,{mixed:true}),data);
const combined='红毛丹加工的手续?请给依据。另请查看海南自产货物名录里有哪些咖啡产品和企业？请附公告。';
const isolated=mixed(combined);
assert.equal(isolated.registry.filter,'咖啡');
assert.match(isolated.answer,/福氏咖啡/);
assert.doesNotMatch(isolated.answer,/红毛丹/);
assert.match(mixed(combined,active).answer,/4 家企业、3 份公告、5 条/);
assert.equal(mixed(combined+'相关报道呢？').links.length,6);
assert.equal(mixed('海南自产货物名录中有哪些咖啡生豆？').registry.filter,'咖啡生豆');
for(const word of ['咖啡机','咖啡粉','太阳岛咖啡','咖啡因']){
  const incomplete=mixed('手续?另外海南自产货物名录里有哪些'+word+'产品和企业？');
  assert.match(incomplete.answer,/还不确定你想查哪家企业或哪种货物.*输入企业全称或具体品名再查/);
  assert.doesNotMatch(incomplete.answer,/福氏咖啡|未找到对应记录/);
}
for(const data of [{},registry.selectLists(null,{supplier:newer})]){
  const missing=mixed(combined,data);
  assert.match(missing.answer,/这次没能查到名单.*无法读取.*直接看公告/);
  assert.equal(missing.registry.filter,'');
  assert.equal(missing.links.length,3);
}
for(const q of ['加工增值备案怎么申请','咖啡豆进口税率','新闻里有没有咖啡价格？','用海南自产货物如何计入加工增值？','海南自产货物认定条件有哪些？','我符合海南自产货物名录申请资格吗？'])assert.equal(registry.intent(q),null,q);
console.log('registry lookup, scope, sources, unavailable and negative controls passed');
