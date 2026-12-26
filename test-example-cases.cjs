'use strict';
// 首页下拉框里的每个示例都要能把九步填完：三个金额、六项条件、成本页各栏都有数。
// 其中 12 个验证案例来自端到端验证，结论另用政策公式核算过，这里再和网站的计算引擎对一遍。
const assert=require('node:assert/strict');
const calc=require('./engine.js');
const guide=require('./guide.js');
const {inspect}=require('./story-intake.js');
const {inferFlow}=require('./voyage-insight.js');
const {cases}=require('./industry-cases.json');
const {presetValues,groupsOf,optionLabel,conditionNote}=require('./industry-cases.js');
calc.setClock(()=>Date.parse('2026-12-04T12:00:00+08:00'));
calc.setRuleEvidence({status:'verified',checkedAt:'2026-12-04T03:00:00Z'});

const ANSWERS={legal:['yes','no','unknown'],industry:['yes','no','unknown'],filing:['yes','no','unknown'],
  process:['make','pack','unknown'],exceptions:['clear','waived','hit','unknown'],regime:['bonded','zero','paid','unknown']};
const FIELDS={legal:'legal',industry:'industry',filing:'filingStatus',process:'process',exceptions:'exceptions',regime:'regime'};
const money=/^-?\d{1,12}(?:\.\d{1,2})?$/;

assert.equal(cases.length,16,'4 个行业示例 + 12 个验证案例');
// 不是示例的业务，什么都不带入：销售去向等仍由用户自己回答。
assert.deepEqual(presetValues(undefined),{});
assert.deepEqual(presetValues(null),{});
assert.equal(new Set(cases.map(c=>c.story)).size,cases.length,'业务描述各不相同，页面靠它认出所选示例');

// 步骤 07 只总结当前的条件行，不能沿用原题对免税与费用的判断。
const clear=Object.keys(ANSWERS).map(rule=>({rule,label:rule,fail:false,unknown:false}));
const marked=(rule,status)=>clear.map(row=>row.rule===rule?{...row,[status]:true}:row);
assert.match(conditionNote(clear),/6 项条件均符合。还需核对增值率和本批凭证/);
assert.match(conditionNote(marked('filing','unknown')),/1 项待核（filing）/);
assert.match(conditionNote(marked('filing','fail')),/1 项不符（filing）.*不计关税减免/);
assert.match(conditionNote(marked('exceptions','unknown').filter(row=>row.rule!=='regime')),/1 项待核（exceptions）.*进口料件金额为 0/);
assert.match(conditionNote(marked('industry','fail').map(row=>row.rule==='process'?{...row,unknown:true}:row)),/1 项不符（industry）.*1 项待核（process）/);
assert.doesNotMatch(conditionNote([]),/均符合|能免关税/);

// 下拉框分组：行业示例在最前，再是六类典型情形，每类两个。
const groups=groupsOf(cases);
assert.deepEqual(groups.map(g=>g.label),['行业示例','达标，走海南省钱','增值率不到 30%','卡在 30% 门槛上','比例够，但有条件不符','比例够，条件还不确定','能免关税，但不划算']);
assert.deepEqual(groups.map(g=>g.items.length),[4,2,2,2,2,2,2]);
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
