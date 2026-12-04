const assert=require('node:assert/strict');
const guide=require('./guide.js');
const calc=require('./engine.js');
const blank=()=>({id:'ticket',sale:'',spec:'',materials:[],checks:{},receipt:'none'});
const ready=(text,order=blank())=>guide.extract(text,order).filter(p=>p.status==='ready');
function use(text,order=blank()) {
  const drafts=guide.extract(text,order);
  return guide.apply(order,drafts,drafts.filter(p=>p.status==='ready').map(p=>p.id));
}
const coconut='进口椰子10万元，境内包装2万元，整批内销价16万元';
const first=use(coconut);
assert.deepEqual(first.order.materials,[{kind:'import',name:'椰子',amount:'100000'},{kind:'domestic',name:'包装',amount:'20000'}]);
assert.equal(first.order.sale,'160000');
assert.equal(calc.calculate(first.order).tax.rate.toFixed(2),'33.33');
assert.equal(guide.assessment(first.order).state,'待核实');
assert.deepEqual(guide.revert(first.order,first.undo).order,blank());
const narrative=use('海岛演示集团进口椰子，在海南加工成椰汁，再卖到内地').order;
assert.deepEqual([narrative.company,narrative.product,narrative.spec,narrative.destination],['海岛演示集团','椰汁','在海南加工成椰汁','内地']);
assert.deepEqual(narrative.materials,[{kind:'import',name:'椰子',amount:''}]);
assert.equal(calc.calculate(narrative).tax.rate,null);
assert.ok(guide.assessment(narrative).next.includes('从海南销售进入内地的流向'));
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
for(const [path,value] of [['salesFlow','island'],['salesFlow','export'],['importRegime','paid'],['process','no'],['exclusions','no']]){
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

