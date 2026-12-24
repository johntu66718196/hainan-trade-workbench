const assert=require('node:assert/strict');
const guide=require('./guide.js');
const calc=require('./engine.js');
calc.setClock(()=>Date.parse('2026-12-04T12:00:00+08:00'));
calc.setRuleEvidence({status:'verified',checkedAt:'2026-12-04T03:00:00Z'});
const blank=()=>({id:'ticket',sale:'',spec:'',materials:[],checks:{},receipt:'none'});
const ready=(text,order=blank())=>guide.extract(text,order).filter(p=>p.status==='ready');
function use(text,order=blank()) {
  const drafts=guide.extract(text,order);
  return guide.apply(order,drafts,drafts.filter(p=>p.status==='ready').map(p=>p.id));
}
const coconut='进口椰子10万元，境内包装2万元，整批内销价16万元';
for(const price of ['内销成交价12万元','整批成交价12万元','本单实际成交价12万元','销售成交价人民币120,000元']){
  assert.deepEqual(guide.intakeQuote(price),{amounts:{sale:'120000'},saleBasis:'agreed'},price);
}
for(const price of ['内销成交价约12万元','内销成交价12万元，内销价13万元','例如内销成交价12万元','内销成交价12万美元','内销成交价12万元，含13%增值税']){
  assert.deepEqual(guide.intakeQuote(price),{amounts:{},saleBasis:''},price);
}
for(const price of ['内销价12万元','进口已经成交，整批销售价12万元','内销价12万元，成交后支付尾款']){
  assert.deepEqual(guide.intakeQuote(price),{amounts:{sale:'120000'},saleBasis:'target'},price);
}
assert.deepEqual(guide.intakeAmounts('温州阀门厂拟到海南设厂。整批进口料件20万元，境内采购5万元，内销价35万元。'),{imported:'200000',domestic:'50000',sale:'350000'});
assert.deepEqual(guide.intakeAmounts('进口零件，在海南加工成温控柜，销往内地。本批进口料件20万元，境内料件5万元，整批内销价35万元。'),{imported:'200000',domestic:'50000',sale:'350000'});
assert.deepEqual(guide.intakeAmounts('进口零件用于配电单元，整批进口料件20万元。'),{imported:'200000'});
for(const uncertain of ['本批进口料件20万美元','本批进口料件单价20万元','假设本批进口料件20万元','本批进口料件20万元，进口料件21万元','本批进口料件20万元，进口料件5万美元','本批进口料件200，进口料件20万元']){
  assert.deepEqual(guide.intakeAmounts('进口零件，在海南组装。'+uncertain),{});
}
assert.deepEqual(guide.intakeAmounts('进口料件人民币100,000.50元、境内采购0元、整批成交价14.5万元'),{imported:'100000.5',domestic:'0',sale:'145000'});
assert.deepEqual(guide.intakeAmounts('进口阀体10万元、进口阀座2万元，每只成品售价50元，进口料件20万美元，境内采购约5万元'),{});
assert.deepEqual(guide.intakeAmounts('整批进口料件20万元，进口料件21万元，境内采购2万元'),{domestic:'20000'});
assert.deepEqual(guide.intakeAmounts('例如进口料件20万元，境内采购5万元，内销价35万元'),{});
assert.deepEqual(guide.intakeAmounts('假设：进口料件20万元，境内采购5万元，内销价35万元'),{});
assert.deepEqual(guide.intakeAmounts('本单没有境内采购料件，整批卖价12万元'),{domestic:'0',sale:'120000'});
const first=use(coconut);
assert.deepEqual(first.order.materials,[{kind:'import',name:'椰子',amount:'100000'},{kind:'domestic',name:'包装',amount:'20000'}]);
assert.equal(first.order.sale,'160000');
assert.equal(calc.calculate(first.order).tax.rate.toFixed(2),'33.33');
assert.equal(guide.assessment(first.order).state,'待核实');
assert.deepEqual(guide.revert(first.order,first.undo).order,blank());
const narrative=use('椰树集团进口椰子，在海南加工成椰汁，再卖到内地').order;
assert.deepEqual([narrative.company,narrative.product,narrative.spec,narrative.destination],['椰树集团','椰汁','在海南加工成椰汁','内地']);
assert.deepEqual(narrative.materials,[{kind:'import',name:'椰子',amount:''}]);
assert.equal(calc.calculate(narrative).tax.rate,null);
assert.ok(guide.assessment(narrative).next.includes('从海南销售进入内地的流向'));
// All three entry points must consume the full amount before changing a price.
require('./order-context.js');
const activeEdit={orderId:'test',story:'本批',acceptedStory:'本批'};
for(const amountText of ['40万5千','40万零5千','40万5000']){
  assert.deepEqual(guide.intakeAmounts('境内采购'+amountText),{domestic:'405000'});
  assert.deepEqual(global.HainanOrderContext.edit('把进口料件改成'+amountText,activeEdit),{imported:'405000'});
  assert.equal(ready('整批内销价'+amountText)[0].value,'405000');
}
for(const ambiguous of ['40万5','1,23万','1e3元','0.001元','四万五']){
  assert.deepEqual(guide.intakeAmounts('进口料件'+ambiguous),{});
  assert.deepEqual(global.HainanOrderContext.edit('把进口料件改成'+ambiguous,activeEdit),{});
  assert.deepEqual(ready('整批内销价'+ambiguous),[]);
}
assert.deepEqual(guide.intakeAmounts('进口料件 35.6 万，境内采购 5 万，内销价 50 万'),{imported:'356000',domestic:'50000',sale:'500000'});
for(const suffix of ['，含税','，价税合计','（含增值税）','，该价已含增值税']){
  assert.deepEqual(guide.intakeAmounts('进口料件20万元，内销价130元'+suffix),{imported:'200000'});
  assert.deepEqual(ready('内销价130元'+suffix),[]);
}
assert.deepEqual(guide.intakeAmounts('采购价20万元'),{});
const no=use('产品：碳化硅密封环；规格：DN50；交付数量1000套；进口碳化硅粉10万元；确认无境内采购料件；整批内销价13万元').order;
const focusedPrice=guide.extract('16万元',blank(),'sale');
assert.deepEqual([focusedPrice[0].path,focusedPrice[0].value,focusedPrice[0].quote],['sale','160000','16万元']);
assert.equal(ready('16万元').length,0);
assert.equal(guide.extract('800件',blank(),'quantity')[0].value,'800');
assert.equal(guide.extract('800件',blank(),'sale').filter(p=>p.status==='ready').length,0);
const focusedMat=guide.extract('10万元',no,'materials.0.amount');
assert.deepEqual([focusedMat[0].path,focusedMat[0].value,focusedMat[0].quote],['materials.0.amount','100000','10万元']);
for(const txt of ['单价16万元','16万元/件','大约16万元','16万~20万','16万美元'])assert.equal(guide.extract(txt,no,'sale').filter(p=>p.status==='ready').length,0);
const original={...blank(),checks:{filing:'unknown',salesFlow:'unknown'}};
const declaration='本批从海南销往内地，本批进口料件全部是保税货物';
const confirmedFacts=use(declaration,original);
assert.deepEqual(confirmedFacts.order.checks,{filing:'unknown',salesFlow:'mainland',importRegime:'bonded'});
assert.ok(confirmedFacts.applied.every(p=>declaration.includes(p.quote)&&p.displayValue&&p.reason.includes('自述')));
assert.deepEqual(guide.revert(confirmedFacts.order,confirmedFacts.undo).order,original);
const partialFacts=guide.apply({...original,checks:{...original.checks,salesFlow:'export'}},confirmedFacts.applied,confirmedFacts.applied.map(p=>p.id));
assert.deepEqual([partialFacts.conflicts.length,partialFacts.order.checks.salesFlow,partialFacts.order.checks.importRegime],[1,'export','bonded']);
const editedFacts={...confirmedFacts.order,checks:{...confirmedFacts.order.checks,importRegime:'paid'}};
assert.equal(guide.revert(editedFacts,confirmedFacts.undo).order.checks.importRegime,'paid');
for(const [txt,path,v] of [['本批进口料件为保税进口','checks.importRegime','bonded'],['本批进口料件全部是零关税货物','checks.importRegime','zero'],['本批进口料件均已缴清进口税','checks.importRegime','paid'],['本批在海南岛内销售','checks.salesFlow','island'],['本批从海南直接出口到新加坡','checks.salesFlow','export'],['本批仅换包装','checks.process','no'],['尚未完成企业、产品及料件备案','checks.filing','no'],['我已核对本企业、产品及料件备案，都符合','checks.filing','yes'],['我已核对本企业和实际鼓励类项目，均符合','checks.enterprise','yes'],['我已核对本批实际加工工序，符合要求','checks.process','yes'],['我已逐项核对本批贸易措施及排除项，均不涉及','checks.exclusions','yes'],['本批已提交加工增值申报，尚未收到回执','receipt','submitted']]){
  const a=guide.extract(txt,original,path);assert.ok(a.some(p=>p.path===path && p.value===v && p.quote===txt),txt);
  assert.ok(!guide.extract(txt,original,path,{scope:'public'}).some(p=>p.status==='ready' && p.path===path),txt);
  assert.equal(guide.validateCandidates(txt,original,[{quote:txt,path,value:v}]).length,0,txt);
}
const unknown=guide.extract('不清楚',confirmedFacts.order,'checks.salesFlow');
assert.equal(guide.apply(confirmedFacts.order,unknown,[unknown[0].id]).order.checks.salesFlow,'unknown');
assert.equal(ready('不清楚').length,0);
for(const doubtful of ['是否本批从海南销往内地？','听说本批进口料件为保税进口','本批部分进口料件是保税货物','我猜本批已完成企业备案','我在海南注册，应该符合鼓励类','如果本批仅换包装','例如我已取得并核对本批确认编号为HN0001']) {
  assert.ok(!guide.extract(doubtful,original,'checks.filing').some(p=>p.status==='ready' && /^(checks\.|receipt)/.test(p.path)),doubtful);
}
const receiptText='我已取得并核对本批内销免征进口关税确认编号为HN2026-005';
const proof=guide.extract(receiptText,original);
assert.deepEqual(use(receiptText,original).order.receiptProof,'HN2026-005');
assert.equal(use(receiptText,original).order.receipt,'confirmed');
assert.equal(guide.apply(original,proof,[proof.find(p=>p.path==='receipt').id]).conflicts.length,1);
assert.equal(use('本批确认编号为HN2026-005',original).order.receipt,'none');
assert.deepEqual([no.product,no.spec,no.quantity,no.noDomestic,no.materials[0].name],['碳化硅密封环','DN50','1000',true,'碳化硅粉']);
assert.equal(calc.calculate(no).tax.pass,true);
assert.equal(use('进口退磁线圈、境内包装').order.materials[0].amount,'');
assert.equal(use('进口轴承100,000.10元').order.materials[0].amount,'100000.1');
assert.equal(use('进口橡胶十万元').order.materials[0].amount,'100000');
assert.equal(use('进口铜箔2.55万元').order.materials[0].amount,'25500');
assert.equal(use('进口新材料100.001元').applied.length,0);
const ranged=use('整批内销价16万元，预计整批料件合计11万到13万元').order;
assert.deepEqual([ranged.sale,ranged.materialMin,ranged.materialMax,ranged.materials.length],['160000','110000','130000',0]);
assert.deepEqual(calc.calculate(ranged).tax.rateRange.map(n=>n.toFixed(2)),['23.08','45.45']);
assert.equal(calc.calculate(ranged).tax.pass,null);
for(const text of ['拟报价整批内销价16万元','预计单价6到8元','进口椰子10万美元','进口烘焙粉单价10元/公斤','例如进口椰子10万，整批内销价16万元','如果进口椰子10万，销售总价16万','进口铜箔10万元？','进口椰子10万元，进口椰子11万元','进口椰子8到12万元','整批内销价8','材料税率13%','备案已完成，回执编号123456','已核对关税税率8%','进口成品不是10万元','预计整批料件合计13万到11万元','没有境内辅料','国产包装2万元','香港运来的配件5港元','去年进口椰子10万元','进口轴承-500元','本批无境内料件，境内纸箱100元']) {
  assert.equal(ready(text).length,0,text);
}
const old={...blank(),materials:[{kind:'import',name:'进口椰子',amount:'60000',hs:'ABC'},{kind:'domestic',name:'包装',amount:'100'}]};
const drafts=ready(coconut,old);
assert.deepEqual(drafts.map(p=>p.path),['materials.0.amount','materials.1.amount','sale']);
const one=guide.apply(old,drafts,[drafts[0].id]);
assert.deepEqual(one.order,{...old,materials:[{...old.materials[0],amount:'100000'},old.materials[1]]});
assert.equal(old.materials[0].amount,'60000');
assert.deepEqual(guide.revert(one.order,one.undo).order,old);
const manual=structuredClone(old);manual.materials[0].amount='80000';manual.sale='9000';
const affected=guide.apply(manual,drafts,drafts.map(p=>p.id));
assert.deepEqual([affected.conflicts.length,affected.applied.length,affected.order.materials[0].amount,affected.order.sale],[2,1,'80000','9000']);
const edited=structuredClone(one.order);edited.materials[0].amount='71000';
assert.equal(guide.revert(edited,one.undo).conflicts.length,1);
const swapped=structuredClone(old);swapped.materials.reverse();
assert.equal(guide.apply(swapped,drafts,[drafts[0].id]).conflicts.length,1);
assert.equal(guide.apply({...old,id:'different'},drafts,[drafts[0].id]).conflicts.length,1);
assert.equal(ready('进口椰子100元',{...old,materials:[...old.materials,old.materials[0]]}).length,0);
assert.equal(ready('成品：椰汁，进口椰子10万元，整批内销价16万元',{...old,product:'碳化硅密封环'}).length,0);
assert.equal(ready('整批内销价16万元，以上只是示例').length,0);
assert.equal(ready('进口椰子10万元，不是这单').length,0);
assert.equal(ready('确认无境内采购',old).length,0);
assert.equal(ready('进口料件合计10万元',old).length,0);
assert.equal(ready('进口椰子10万元，进口料件合计10万元').length,0);
assert.equal(ready('境内纸箱300元',no).length,0);
assert.equal(ready('进口椰子10万元',{...old,materials:[{...old.materials[0],currency:'USD'}]}).length,0);
for(const p of drafts)assert.ok(coconut.includes(p.quote));
assert.equal(guide.validateCandidates(coconut,old,[{quote:'境内包装2万元',path:'materials.1.amount',value:'20000'}]).length,1);
assert.equal(guide.validateCandidates(coconut,old,[{quote:'境内包装2万元',path:'materials.1.amount',value:'30000'},{quote:'境内包装2万元',path:'checks.filing',value:'yes'},{quote:'生成的假条目',path:'sale',value:'160000'}]).length,0);
assert.equal(guide.validateCandidates('进口椰子',blank(),[{quote:'进口椰子',path:'materials.+',value:{kind:'import',name:'椰子',amount:''}}]).length,1);
assert.match(guide.fieldInfo('materials.0.localAmount',old).evidence,/仅|只能/);
assert.match(guide.fieldInfo('checks.process',old).how,/换包装/);
const all={...first.order,businessDate:'2026-12-04',checks:{enterprise:'yes',process:'yes',exclusions:'yes',filing:'yes',salesFlow:'mainland',importRegime:'bonded'}};
all.measures={quota:'clear',remedy:'clear',suspension:'clear',additional:'clear'};
assert.equal(guide.assessment(all).state,'预计符合');
const confirmed={...all,receipt:'confirmed',receiptProof:'已核本批编号 demo-test'};
assert.equal(guide.assessment(confirmed).state,'已记录回执');
assert.equal(calc.calculate(confirmed).route.hDuty,0);
const unproven={...confirmed,receiptProof:''};
assert.equal(guide.assessment(unproven).state,'预计符合');
assert.equal(calc.calculate(unproven).route.hDuty,null);
assert.equal(calc.calculate({...confirmed,receiptProof:'暂无回执'}).route.hDuty,null);
assert.equal(guide.assessment({...confirmed,receiptProof:'暂无回执'}).state,'预计符合');
const invoiceOnly={...confirmed,materials:[confirmed.materials[0],{...confirmed.materials[1],localAmount:'20000',batch:'B1',recognized:true,proof:'只有海南采购发票'}]};
assert.equal(calc.calculate(invoiceOnly).tax.deducted,0);
assert.equal(calc.calculate(invoiceOnly).tax.rate.toFixed(2),'33.33');
for(const [path,value] of [['salesFlow','export'],['importRegime','paid'],['process','no'],['exclusions','no']]){
  const wrong={...confirmed,checks:{...all.checks,[path]:value}};
  assert.equal(guide.assessment(wrong).state,'不符合',path);
  assert.equal(calc.calculate(wrong).route.hDuty,null,path);
  assert.equal(calc.calculate(wrong).tax.rate.toFixed(2),'33.33',path);
}
for(const field of ['salesFlow','importRegime']){
  const legacy={...confirmed,checks:{...confirmed.checks}};delete legacy.checks[field];
  assert.equal(guide.assessment(legacy).state,'待核实');
  assert.equal(calc.calculate(legacy).route.hDuty,null);
}
const localSale={...confirmed,spec:'本批实际在海南岛内销售',checks:{...all.checks,salesFlow:'island'}};
for(const [businessDate,state] of [['2026-11-01','prior'],['2026-11-02','inForce'],['2026-12-04','inForce'],['','undated'],['2026-11-31','undated']]){
  const o={...localSale,businessDate,route:{useRates:true,hDuty:8000}}, result=calc.calculate(o);
  assert.equal(result.tax.islandScope.state,state);
  assert.deepEqual(result.tax.risks,[]);
  assert.deepEqual(result.tax.incompatible,[]);
  assert.equal(result.tax.rate.toFixed(2),'33.33');
  assert.equal(guide.assessment(o).state,'待核实');
  assert.equal(result.route.scenarios.ifEligible,null);
  assert.equal(result.route.baseDuty,null);
  assert.equal(result.route.hDuty,null);
  assert.equal(result.route.costSaving,null);
  assert.equal(result.remediation.cases.find(c=>c.code==='flow').category,'本批待办');
}
const independentIsland=calc.calculate({...localSale,route:{baseDuty:8000,hDuty:2000,hDutyBasis:'independent',hDutyProof:'本单岛内税款单据 XY123'}});
assert.equal(independentIsland.route.dutySaving,6000);
assert.equal(independentIsland.route.scenarios.ifEligible,null);
const domestic={...confirmed,materials:[{kind:'import',name:'',amount:0},{kind:'domestic',name:'纸箱',amount:100000}]};
assert.equal(calc.calculate(domestic).tax.rate,60);assert.equal(guide.assessment(domestic).state,'不符合');
assert.equal(calc.calculate(domestic).route.hDuty,null);
for(const patch of [{businessDate:'2026-02-30'},{businessDate:'2027-01-01'},{businessDate:''},{spec:'仅换包装'},{spec:'本批只做贴标'},{noDomestic:true}]) {
  const o={...confirmed,...patch};
  assert.equal(guide.assessment(o).state,'待核实',JSON.stringify(patch));
  assert.equal(calc.calculate(o).route.hDuty,null,JSON.stringify(patch));
}
const historical={...confirmed,businessDate:'2025-10-01'};
assert.equal(calc.calculate(historical).tax.pass,null);
assert.equal(calc.calculate(historical).tax.mathRate.toFixed(2),'33.33');
assert.equal(guide.assessment(historical).state,'不符合');
assert.equal(guide.assessment({...confirmed,spec:'并非仅换包装，还经过发酵、精制'}).state,'已记录回执');
assert.equal(guide.assessment({...confirmed,spec:'如果只做贴标，情况会怎样？'}).state,'已记录回执');
assert.equal(guide.assessment({...confirmed,materials:[{kind:'import',amount:''},{kind:'domestic',amount:'15000'}]}).state,'待核实');
console.log('Guide passed: verbatim drafts, monetary ambiguity, ranges, selected apply/undo, stale edits, batch eligibility, receipts, dates and route exceptions.');

const baseCostOrder={id:'abc',route:{compareMode:'mainland',hLogistics:'9000',baseLogistics:'8000'},sale:'120000'};
const shippingEdit=guide.parseCostEdit('海南这批运费改为1.8万元',baseCostOrder);
assert.deepEqual([shippingEdit.key,shippingEdit.value,shippingEdit.basis],['hLogistics','18000','estimate']);
const confirmedCost=guide.applyCostEdit(baseCostOrder,shippingEdit);
assert.deepEqual([confirmedCost.ok,confirmedCost.order.sale,confirmedCost.order.route.hLogistics,confirmedCost.order.route.baseLogistics],[true,'120000','18000','8000']);
assert.equal(baseCostOrder.route.hLogistics,'9000');
assert.equal(guide.parseCostEdit('货代刚报了1.8万元，把运费换掉',baseCostOrder).needsSide,true);
assert.equal(guide.parseCostEdit('货代刚报了1.8万元，把运费换掉',baseCostOrder,'base').basis,'quote');
assert.equal(guide.parseCostEdit('现行方案加工费实际支付 8500 元',baseCostOrder).basis,'actual');
const namedCostOrder={...baseCostOrder,route:{...baseCostOrder.route,baseLabel:'宁波现有工厂'}};
assert.equal(guide.parseCostEdit('宁波整批运费 5000 元',namedCostOrder).key,'baseLogistics');
assert.equal(guide.parseCostEdit('上海整批运费 5000 元',namedCostOrder).needsSide,true);
assert.equal(guide.parseCostEdit('海南和宁波两边运费都是5000元',namedCostOrder).needsSide,true);
assert.equal(guide.parseCostEdit('海南运费报价1000到2000元',baseCostOrder).value,undefined);
assert.equal(guide.parseCostEdit('海南运费减少2000元',baseCostOrder).value,undefined);
assert.equal(guide.parseCostEdit('海南运费100美元',baseCostOrder).value,undefined);
assert.equal(guide.parseCostEdit('海南这批运费每件5元',baseCostOrder).value,undefined);
assert.equal(guide.parseCostEdit('海南实际是17000元运费，之前开价18000元',baseCostOrder).value,undefined);
assert.equal(guide.applyCostEdit({...baseCostOrder,route:{...baseCostOrder.route,hLogistics:'20000'}},shippingEdit).ok,false);
assert.equal(guide.suggestCompareMode('我是海南吉而顺物资有限公司，进口阀门零件在海南组装发往宁波'),null);
assert.equal(guide.suggestCompareMode('目前已经在海南加工咖啡并卖到内地，想知道该不该申请'), 'island');
assert.equal(guide.suggestCompareMode('我想在海南新建工厂，进口阀门零件后组装卖到内地'), 'mainland');
assert.equal(guide.suggestCompareMode('我们目前在宁波组装阀门，想比较进口相同零件在海南组装，再交到宁波的成本。'), 'mainland');
assert.match(guide.parseCostEdit('海南路线物流费2万元',{}).message,/比较对象/);


const plantQuestion='我是一家浙江温州做阀门的公司，经常要进口欧美的零件，组装阀门以后再内销，假如我去海南建厂，能享受关税减免么？能减免多少？';
assert.equal(guide.screenTrade(plantQuestion).flow,'mainland');
for (const [story, product] of [
  ['进口光源模组，在海南加工成商用舞台灯，然后卖到苏州。','商用舞台灯'],
  ['在海南加工成工业 LED 舞台灯再卖到苏州','工业 LED 舞台灯'],
  ['在海南装配成无菌包装机，卖到深圳','无菌包装机'],
  ['进口咖啡生豆，烘焙后研磨成咖啡粉并灌装，再内销。','咖啡粉'],
  ['进口无纺布，在海南加工布料，再裁切成过滤片发往武汉。','过滤片'],
  ['进口铜材，成品是保温杯。','保温杯'],
  ['我们厂做钛合金紧固件，从境外进口棒材，在海南生产成品再卖到内地','钛合金紧固件'],
  ['我司制造光纤准直器，在海南做成品再发往内地','光纤准直器'],
  ['在海南生产成品再卖到内地',''],['进口棒材，在海南加工成品',''],['我们厂做成品',''],
  ['在海南生产成品油再卖到内地','成品油'],['我们厂做泵，从境外进口棒材','泵'],
  ['我们厂不做钛合金紧固件，在海南加工成品',''],
  ['我们厂做钛合金紧固件吗？',''],['客户说，成品是钛合金紧固件',''],
  ['听说在海南加工成钛合金紧固件',''],
  ['我们厂做泵，如果去海南生产别的货，需要提供哪些资料？','泵'],
  ['进口光源模组到海南，成品还没确定',''],
  ['在海南加工金属毛坯，成品还没确定',''],
  ['想了解在海南加工成本和运费',''],
  ['进口钢材，暂未确定要加工成什么产品',''],
  ['考虑加工成钢梁或钢板',''],
  ['不打算加工成商用舞台灯，只了解政策',''],
]) assert.equal(guide.intakeProduct(story),product,story);
assert.equal(guide.screenTrade(plantQuestion).basis,'planned');
assert.equal(guide.screenTrade('计划在海南加工后出口到德国').flow,'export');
assert.equal(guide.screenTrade('我只经海南转运，原样卖到内地').flow,'transit');
assert.notEqual(guide.screenTrade('在温州制造，暂不去海南建厂，再内销').flow,'mainland');
assert.equal(guide.screenTrade(plantQuestion,{basis:'unclear',flow:'unknown'}).flow,'unknown');
assert.equal(guide.dutyExposure({mode:'rate',value:'100,000',rate:'4'}),4000);
assert.equal(guide.dutyExposure({mode:'rate',value:'100000',rate:'0'}),0);
// 虚构输入验算主单单税率，乘积恰好半分时也只在最终税额上舍入一次。
for(const [value,rate,expected] of [
  ['25','1.14',0.29],['500','512.007',2560.04],
  ['300,000','600.123456',1800370.37],['300000','1000.000000',3000000],
  ['1,000,000','0.000001',0.01]
]){
  const input={mode:'rate',value,rate,extra:'0'};
  assert.equal(guide.dutyExposure(input),expected,value+' 元 × '+rate+'% 计税到分');
  assert.equal(guide.compareDutyTrial(input).net,expected,'零费用差额时净收益等于节省的关税');
}
for(const rate of ['1000.000001','600.1234567','-0.000001','6e2','+600','600%']){
  const input={mode:'rate',value:'300000',rate,extra:'0'};
  assert.equal(guide.dutyExposure(input),null,'无效单税率不生成税额：'+rate);
  assert.match(guide.compareDutyTrial(input).error,/税率/,'无效单税率应提示核对：'+rate);
}
assert.equal(guide.dutyExposure({paid:0}),0);
for(const value of ['', '-1','不确定','NaN','Infinity'])assert.equal(guide.dutyExposure({paid:value}),null);
assert.equal(guide.dutyExposure({mode:'rate',value:'20000',rate:''}),null);

const costScenario={mode:'rate',value:'100,000',rate:'4',extra:'2,500',base:'200,000'};
assert.deepEqual(guide.compareDutyTrial(costScenario),{duty:4000,extra:2500,net:1500,base:200000,percent:.75});
assert.equal(guide.compareDutyTrial({...costScenario,extra:'4000'}).net,0);
assert.equal(guide.compareDutyTrial({...costScenario,extra:'6000'}).percent,-1);
assert.equal(guide.compareDutyTrial({...costScenario,extra:'-1000'}).net,5000);
assert.equal(guide.compareDutyTrial({...costScenario,extra:''}).net,null);
assert.equal(guide.compareDutyTrial({...costScenario,base:''}).percent,null);
assert.equal(guide.compareDutyTrial({...costScenario,extra:'0'}).net,4000);
assert.deepEqual(guide.compareDutyTrial({paid:0,extra:0,base:0}),{duty:0,extra:0,net:0,base:0,percent:null});
assert.match(guide.compareDutyTrial({paid:4000,extra:900,base:2000}).error,/关税超过/);
assert.match(guide.compareDutyTrial({paid:'1,23'}).error,/有效/);
assert.match(guide.compareDutyTrial({paid:1000,extra:'-1001',base:2000}).error,/低于零/);
