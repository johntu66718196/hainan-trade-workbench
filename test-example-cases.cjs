'use strict';
// 首页下拉框里的每个示例都要能把九步填完：三个金额、六项条件、成本页各栏都有数。
// 其中 12 个验证案例来自端到端验证，结论另用政策公式核算过，这里再和网站的计算引擎对一遍。
const assert=require('node:assert/strict');
const calc=require('./engine.js');
const guide=require('./guide.js');
const {inspect}=require('./story-intake.js');
const {inferFlow}=require('./voyage-insight.js');
const {cases}=require('./industry-cases.json');
const {presetValues,groupsOf,optionLabel}=require('./industry-cases.js');
calc.setClock(()=>Date.parse('2026-12-04T12:00:00+08:00'));
calc.setRuleEvidence({status:'verified',checkedAt:'2026-12-04T03:00:00Z'});

const ANSWERS={legal:['yes','no','unknown'],industry:['yes','no','unknown'],filing:['yes','no','unknown'],
  process:['make','pack','unknown'],exceptions:['clear','waived','hit','unknown'],regime:['bonded','zero','paid','unknown']};
const FIELDS={legal:'legal',industry:'industry',filing:'filingStatus',process:'process',exceptions:'exceptions',regime:'regime'};
const money=/^-?\d{1,12}(?:\.\d{1,2})?$/;

assert.equal(cases.length,23,'3 个考题真实案例 + 8 个原有示例 + 12 个验证案例');
// 不是示例的业务，什么都不带入：销售去向等仍由用户自己回答。
assert.deepEqual(presetValues(undefined),{});
assert.deepEqual(presetValues(null),{});
assert.equal(new Set(cases.map(c=>c.story)).size,cases.length,'业务描述各不相同，页面靠它认出所选示例');

// 下拉框分组：考题给的真实案例在最前，练习题、行业示例其次，再是六类典型情形，每类两个。
const groups=groupsOf(cases);
assert.deepEqual(groups.map(g=>g.label),['考题真实案例','比赛练习题','行业示例','达标，走海南省钱','增值率不到 30%','卡在 30% 门槛上','比例够，但有条件不符','比例够，条件还不确定','能免关税，但不划算']);
assert.deepEqual(groups.map(g=>g.items.length),[3,4,4,2,2,2,2,2,2]);
for(const item of cases){
  const label=optionLabel(item);
  assert.ok(label.includes(item.role)&&label.includes(item.shows),item.id+' 选项写明名称和看点');
}

for(const item of cases){
  const id=item.id, values=presetValues(item);
  assert.ok(Number(values.domestic)>0,id+' 首页示例有境内采购');
  if(!item.kind)assert.equal(item.role,item.public.product,id+' 按商品命名');
  if(item.kind==='verified')assert.match(item.quotes.domestic.label,/到厂价（品项为练习假设）/);
  // 描述能直接开始，预选卖到内地，描述里的字不会被当成金额。
  const story='模拟询单｜'+item.story;
  assert.equal(inspect(story).kind,'ready',id+' 描述能直接开始');
  assert.equal(inferFlow(story),'mainland',id+' 预选卖到内地');
  assert.deepEqual(guide.intakeAmounts(story),{},id+' 描述里的数字不被当成用户自报金额');

  // 三个金额。
  for(const k of ['imported','domestic','sale'])assert.match(values[k],money,id+' '+k+' 有数');
  assert.equal(values.saleBasis,'agreed',id+' 内销价按已定的成交价');
  assert.equal(values.flow,'mainland');
  // 各页的说明栏。生产方是虚构的，名字里写明，不套用真实企业。
  for(const k of ['company','product','material','origin','processDetail','publicSpec'])assert.ok(values[k]&&values[k].length<=60,id+' '+k+' 有内容');
  assert.match(values.company,/（虚构）$/,id+' 生产方写明是虚构的');
  // 六项条件。
  for(const [name,field] of Object.entries(FIELDS))assert.ok(ANSWERS[name].includes(values[field]),id+' 条件 '+name+' 有答案');
  // 成本页：比较对象、关税（税率或已缴金额）、多花的费用、现行成本，以及报价表三栏。
  assert.ok(['mainland','island'].includes(values.compareMode),id+' 比较对象已选');
  assert.match(values[values.compareMode==='island'?'paid':'rate'],money,id+' 关税一栏有数');
  for(const k of ['extra','baseline','quoteCommonCost','quoteOrdinaryDuty','quoteReliefCost'])assert.match(values[k],money,id+' '+k+' 有数');
  const duty=Number(values.quoteOrdinaryDuty), materials=Number(values.imported)+Number(values.domestic);
  if(values.compareMode==='mainland')assert.equal(duty,Math.round(Number(values.imported)*Number(values.rate))/100,id+' 关税 = 进口料件 × 税率');
  else assert.equal(duty,Number(values.paid),id+' 关税取已缴金额');
  assert.equal(Number(values.quoteReliefCost),Number(values.extra),id+' 享惠另需的费用与多花的费用一致');
  assert.equal(Math.round((Number(values.quoteCommonCost)+duty)*100),Math.round(Number(values.baseline)*100),id+' 直接成本 + 关税 = 现行成本');
  assert.ok(Number(values.quoteCommonCost)>=materials,id+' 直接成本不低于料件合计');
  assert.ok(Number(values.baseline)<Number(values.sale),id+' 现行成本低于售价');
  // 页面上的提示都在。
  assert.ok(item.conditions?.overview&&item.costNote&&item.expect&&item.route,id+' 各页提示齐全');
  for(const s of item.sources)assert.equal(new URL(s.url).protocol,'https:',id+' 出处可点开');
  if(item.kind)assert.match(item.prototype,/虚构|假设|练习/,id+' 写明数字的性质');
}

// 验证案例：引擎的比例、是否达标与独立核算一致；看点文字与结论一致。
// 考题给的三个真实案例：报道里有的数照用，报道没有的（境内采购、内销价等）按合理假设补齐并写明。
const reported=cases.filter(c=>c.kind==='reported');
assert.deepEqual(reported.map(c=>c.id),['real-beef','real-pearl','real-coconut']);
const sheet={'real-beef':[356000,12,'海南红焱食品有限公司'],'real-pearl':[83600,21,'海南京润珍珠有限公司'],'real-coconut':[1296000,5,'海南臻格食品有限责任公司']};
for(const item of reported){
  const [imported,rate,company]=sheet[item.id], v=presetValues(item);
  assert.equal(item.quotes.imported.value,imported,item.id+' 进口料件用报道里的数');
  assert.equal(item.reportedCompany,company,item.id+' 记下报道里的企业');
  assert.doesNotMatch(v.company,new RegExp(company),item.id+' 表单里的生产方是虚构的，不把补的数安到真实企业头上');
  assert.equal(Number(v.paid),Math.round(imported*rate)/100,item.id+' 基础关税 = 报道的进口额 × 报道的税率');
  assert.match(item.quotes.imported.label,/报道/,item.id+' 进口料件标明出自报道');
  for(const k of ['domestic','sale'])assert.match(item.quotes[k].label,/补充假设|报道/,item.id+' '+k+' 标明是报道的数还是补的');
  assert.match(item.prototype,/报道/);assert.match(item.prototype,/没有披露|未披露/,item.id+' 写明哪些数报道没有给');
  assert.ok(item.sources.some(s=>/people\.com\.cn|chinanews\.com/.test(s.url)),item.id+' 附考题给的原文链接');
  const tax=calc.calculate({sale:Number(v.sale),materials:[{kind:'import',amount:Number(v.imported)},{kind:'domestic',amount:Number(v.domestic)}]}).tax;
  assert.equal(tax.pass,true,item.id+' 报道里是享惠案例，补齐后的示例也应达标');
  assert.ok(item.shows.includes(tax.rate.toFixed(2).replace(/\.?0+$/,'')+'%'),item.id+' 看点写出的比例与引擎一致：'+tax.rate.toFixed(2));
}
const verified=cases.filter(c=>c.kind==='verified');
assert.equal(verified.length,12);
for(const item of verified){
  const v=presetValues(item), sale=Number(v.sale), imported=Number(v.imported), domestic=Number(v.domestic);
  const tax=calc.calculate({sale,materials:[{kind:'import',amount:imported},{kind:'domestic',amount:domestic}]}).tax;
  assert.equal(tax.pass,item.check.pass,item.id+' 是否达标与独立核算一致');
  assert.ok(Math.abs(tax.rate-Number(item.check.ratio))<0.0001,item.id+' 增值率与独立核算一致');
  assert.equal(/不达标/.test(item.shows),!item.check.pass,item.id+' 选项上的结局与结论一致');
  const duty=Number(v.quoteOrdinaryDuty), favourable=['legal','industry','filing','process','exceptions','regime'].every(k=>({legal:['yes'],industry:['yes'],filing:['yes'],process:['make'],exceptions:['clear','waived'],regime:['bonded','zero']})[k].includes(item.answers[k]));
  if(item.check.status==='可享惠'){
    assert.ok(item.check.pass&&favourable);
    assert.equal(Math.round((duty-Number(v.extra))*100),Math.round(Number(item.check.net)*100),item.id+' 整批少花 = 关税 − 多花的费用');
  }else if(item.check.status==='不能享惠')assert.equal(Math.round(-Number(v.extra)*100),Math.round(Number(item.check.net)*100),item.id+' 不能免时只剩多花的费用');
  else assert.ok(Object.values(item.answers).includes('unknown'),item.id+' 待核的案例有一项不确定');
  assert.match(item.prototype,/随机生成/,item.id+' 写明是随机生成的验证数据');
}
// 门槛上的两个：一个差 1 分钱不达标，一个正好达标。
const edge=verified.filter(c=>c.group==='卡在 30% 门槛上').map(c=>[c.check.ratio,c.check.pass]);
assert.deepEqual(edge,[['29.9999',false],['30.0000',true]]);
console.log('example cases ok');
