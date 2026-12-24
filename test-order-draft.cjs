const assert=require('node:assert/strict');
const D=require('./order-draft.js'),G=require('./guide.js'),C=require('./engine.js');
const empty=()=>({id:'w',product:'椰汁',company:'椰树集团',spec:'',quantity:'',sale:'',materials:[],checks:{},receipt:'none'});
const evidence={id:'S1',title:'企业登记资料演示夹具',url:'https://example.org/evidence',detail:'演示用正式名称为椰树集团有限公司，需与本单主体核对。',level:'已获正文'};
const r={ok:true,subject:{product:'椰汁',company:'椰树集团'},sources:[evidence],companyCandidates:[{name:'同名无证股份有限公司',sourceIds:[]},{name:'椰树集团有限公司',sourceIds:['S1']}],processes:[{name:'榨汁',sourceIds:['S1']},{name:'灭菌灌装'}],materials:[{name:'椰肉',kind:'',sourceIds:['S1']},{name:'椰肉',kind:''}],flows:[{name:'从海南销往内地'}],conditions:[{name:'核对涉税措施'}],scenarioFields:{sale:95000,quantity:50,tariffRate:8},questions:['本批实际投入哪些料件？']};
assert.equal(D.flow('海南 → 宁波'),'mainland');
assert.equal(D.flow('海南 → 国内宁波'),'mainland');
assert.notEqual(D.flow('海南 → 国内海口'),'mainland');
const researchRow={headline:'页面列名与产品',scope:'该条仅证明公开记录',sourceIds:['S1','missing']};
const researched=D.install(empty(),{...r,researchRevision:'1.5.1',publicFindings:[researchRow,{headline:'无来源条目',sourceIds:['missing']}]});
assert.deepEqual(researched.draft.publicFindings,[{...researchRow,sourceIds:['S1']}]);
assert.equal(researched.draft.researchRevision,'1.5.1');
let o=empty(), installed=D.install(o,r),w=installed.order;
const field=(o,id)=>o.orderDraft.fields.find(f=>f.id===id);
const choose=(o,id,value)=>D.decide(o,id,{action:'choose',value});
const confirm=(o,id,extra={})=>D.decide(o,id,{action:'confirm',verified:true,...extra});
assert.ok(installed.ok);assert.deepEqual(o,empty());assert.equal(w.company,'椰树集团');
assert.equal(field(w,'company').value,'椰树集团有限公司');assert.ok(field(w,'company').recommendedFullName);
assert.equal(D.preview(w).scenarioOrder.company,'椰树集团有限公司');
assert.equal(field(w,'spec').value,'候选工序：榨汁、灭菌灌装');assert.deepEqual(field(w,'company').options[0].sourceIds,['S1']);
const startBlank={...empty(),company:'',product:''};
const coconutQuote='椰树集团进口椰子，在海南加工成椰汁，再卖到内地';
const withAlias=D.install(startBlank,{...r,subject:{company:'',product:'椰汁'}},D.capture(startBlank),{localCandidates:G.extract(coconutQuote,startBlank)}).order;
assert.equal(field(withAlias,'company').value,'椰树集团有限公司');assert.ok(field(withAlias,'company').options.some(x=>x.value==='椰树集团'&&x.quote));
const electronics={...r,subject:{company:'金盘科技',product:'变压器'},sources:[{...evidence,detail:'生产主体为海南金盘智能科技股份有限公司。'}],companyCandidates:[{name:'海南金盘智能科技股份有限公司',sourceIds:['S1']}]};
const tech={...empty(),company:'金盘科技',product:'变压器'};
assert.equal(field(D.install(tech,electronics,D.capture(tech),{localCandidates:G.extract('公司名称：金盘科技',tech)}).order,'company').value,'海南金盘智能科技股份有限公司');
assert.equal(field(D.install({...tech,company:'其他科技'},{...electronics,subject:{company:'其他科技',product:'变压器'}}).order,'company').value,'其他科技');
const spoken=D.install(o,{...r,materials:[{name:'椰子',kind:'import',provenance:'user',quote:'进口椰子'},{name:'瓶盖',kind:'import',provenance:'model'}]}).order;
assert.equal(field(spoken,'material:椰子').options[0].origin,'input');assert.equal(field(spoken,'material:椰子').options[0].quote,'进口椰子');assert.equal(field(spoken,'material:椰子').value.kind,'import');assert.equal(field(spoken,'material:瓶盖').value.kind,'');
assert.ok(!D.install(o,{...r,subject:{product:'止回阀'}}).ok);
assert.equal(field(w,'sale').value,null);assert.equal(field(w,'tariffRate').value,null);
assert.equal(D.preview(w).rate,null);assert.ok(D.preview(w).notes.some(x=>x.includes('100')&&x.includes('130')));
assert.deepEqual(C.calculate(w).tax,C.calculate(o).tax);
assert.ok(!D.decide(w,'company',{action:'confirm'}).ok);
const c=confirm(w,'company');assert.ok(c.ok);assert.equal(c.order.company,'椰树集团有限公司');
assert.equal(D.undo(c.order).order.company,'椰树集团');
assert.deepEqual(D.undo(c.order).order.orderDraft.audit.map(a=>a.action),['generate','confirm','undo']);
assert.ok(!D.undo({...c.order,company:'手工订正'}).ok);
assert.ok(!D.decide(c.order,'flow',{action:'pending',expectedRevision:w.orderDraft.revision}).ok);
assert.ok(!D.decide({...w,id:'other'},'flow',{action:'pending'}).ok);
const snapshot=D.capture(w);assert.ok(!D.install({...w,company:'更换企业'},r,snapshot).ok);
const modified=D.install({...w,sale:'4500'},r,snapshot);assert.equal(field(modified.order,'sale').status,'conflict');assert.equal(modified.order.sale,'4500');
const outdated=D.decide(w,'flow',{action:'pending'});assert.ok(!D.install(outdated.order,r,snapshot).ok);
const verifiedFlow=confirm(w,'flow');assert.equal(verifiedFlow.order.checks.salesFlow,'mainland');
assert.equal(D.undo(verifiedFlow.order).order.checks.salesFlow,undefined);
const materialId=field(w,'material:椰肉').id;
assert.equal(w.orderDraft.fields.filter(f=>f.path==='materials.+').length,1);assert.equal(field(w,materialId).value.kind,'');
assert.ok(!confirm(w,materialId).ok);
const named=confirm(w,materialId,{value:{name:'椰肉',kind:'import',amount:''}});
assert.deepEqual(named.order.materials,[{kind:'import',name:'椰肉',amount:''}]);
assert.equal(C.calculate(named.order).tax.rate,null);
assert.equal(D.undo(named.order).order.materials.length,0);
const mark=D.decide(named.order,materialId,{action:'pending'});assert.ok(mark.ok);assert.equal(mark.order.materials.length,0);
assert.deepEqual(D.undo(mark.order).order.materials,named.order.materials);
const duplicate=D.install({...o,materials:[{kind:'import',name:'椰肉',amount:'10000',hs:'TEST'}]},r).order;
assert.ok(confirm(duplicate,materialId,{value:{name:'椰肉',kind:'import',amount:''}}).ok);
assert.deepEqual(confirm(duplicate,materialId,{value:{name:'椰肉',kind:'import',amount:''}}).order.materials,duplicate.materials);
assert.ok(!confirm(duplicate,materialId,{value:{name:'椰肉',kind:'domestic',amount:''}}).ok);
const between={...w,materials:[{kind:'import',name:'椰肉',amount:'70000'}]};
assert.ok(!confirm(between,materialId,{value:{name:'椰肉',kind:'import',amount:''}}).ok);
assert.ok(!confirm(w,materialId,{value:{name:'椰肉',kind:'import',amount:500}}).ok);
assert.equal(confirm(w,materialId,{value:{name:'椰肉',kind:'import',amount:500},proof:'采购单 A'}).order.materials[0].amount,'500');
let scenario=w;
for(const [id,value] of [['sale',160000],['importTotal',100000],['domesticTotal',20000]])scenario=choose(scenario,id,value).order;
let preview=D.preview(scenario);
assert.equal(preview.rate.toFixed(2),'33.33');assert.equal(preview.targetSale,156000);
assert.equal(C.calculate(scenario).tax.rate,null);assert.equal(preview.actualTax.rate,null);assert.equal(scenario.sale,'');
assert.ok(!confirm(scenario,'sale').ok);
assert.equal(confirm(scenario,'sale',{proof:'本批成品成交单'}).order.sale,'160000');
let range=choose(scenario,'importTotal',{min:90000,max:110000}).order;
assert.deepEqual(D.preview(range).range.map(n=>n.toFixed(2)),['23.08','45.45']);
assert.equal(D.preview(range).rate,null);
assert.equal(D.preview({...w,sale:'5000'}).maxMaterial,3846.15);
assert.ok(D.preview({...w,sale:'5000'}).notes.some(x=>x.includes('3,846.15')));
const onlyCost=choose(choose(w,'importTotal','100000').order,'domesticTotal',0).order;
assert.equal(D.preview(onlyCost).targetSale,130000);
assert.equal(D.preview(choose(w,'importTotal','100000').order).targetSale,null);
const short=choose(scenario,'sale','150000').order;assert.equal(D.preview(short).gapSale,6000);
const complex={...scenario,cumulative:{enabled:true}};assert.equal(D.preview(complex).rate,null);assert.equal(D.preview(complex).maxMaterial,null);
const guides=G.extract('进口椰子10万元，境内包装2万元，整批内销价16万元',o);
const local=D.install(o,{...r,materials:[]},D.capture(o),{localCandidates:guides}).order;
assert.equal(local.sale,'');assert.deepEqual(local.materials,[]);assert.equal(D.preview(local).rate.toFixed(2),'33.33');
assert.ok(field(local,'sale').options[0].quote.includes('16万元'));assert.ok(field(local,'sale').options[0].sources.length===0);
const sameSelection=D.install(c.order,r,D.capture(c.order));assert.ok(sameSelection.ok);assert.equal(sameSelection.order.company,'椰树集团有限公司');assert.equal(field(sameSelection.order,'company').status,'confirmed');
assert.ok(!confirm(w,'flow',{value:'未知是否销往内地'}).ok);
const reviewed=confirm(w,'condition:核对涉税措施');assert.ok(reviewed.ok);assert.equal(reviewed.order.checks.exclusions,undefined);
const paid=choose(scenario,'tariffRate',5).order;assert.equal(paid.materials.length,0);assert.equal(paid.receipt,'none');
const rebound=D.restoreDraft(JSON.parse(JSON.stringify(c.order.orderDraft)),c.order.id,'reviewer-copy');
assert.equal(D.undo({...c.order,id:'reviewer-copy',orderDraft:rebound}).order.company,'椰树集团');
assert.equal(D.reviewSummary({...w,sale:'5000'}).candidateCompany,'椰树集团有限公司');assert.equal(D.reviewSummary({...w,sale:'5000'}).notes.some(x=>x.includes('3,846.15')),true);
assert.throws(()=>D.restoreDraft(w.orderDraft,'wrong-id'));
const damaged=JSON.parse(JSON.stringify(c.order.orderDraft));damaged.history[0].writes[0].write.path='receipt';assert.throws(()=>D.restoreDraft(damaged,c.order.id));
console.log('Public order draft passed: grounded name, multi-step processing, unknown inputs, conditional price bounds, scenarios, protected expert edits, undo, and no synthetic proof.');


// Provenance and acts of review are independent, including drafts saved by V1.3.
const spokenSale=field(local,'sale');assert.equal(D.provenance(spokenSale).origin,'用户自述');
assert.equal(D.provenance({...spokenSale,status:'chosen'}).reviewed,false);assert.equal(D.reviewSummary(local).reviewed,0);
assert.equal(D.provenance(field(w,'company')).origin,'公开具名事实');assert.equal(D.provenance(field(w,'spec')).origin,'推测');
const restricted={...r,assessments:[{path:'checks.process',value:'unknown',suggestedValue:'no',needed:['本批工艺单']},{path:'checks.importRegime',value:'unknown',suggestedValue:'paid'},{path:'receipt',value:'confirmed'},{path:'measures.quota',value:'unknown',needed:['本批税号']}],sources:[{...evidence,excerptType:'summary',freshness:'stale',expiresAt:'2026-01-16'}]};
const guarded=D.install(o,restricted).order;
assert.equal(guarded.checks.process,undefined);assert.equal(D.preview(guarded).scenarioOrder.checks.process,'no');
assert.equal(D.preview(guarded).scenarioOrder.checks.importRegime,'paid');assert.equal(D.preview(guarded).scenarioOrder.receipt,'none');
assert.equal(field(guarded,'receipt').value,'none');assert.equal(field(guarded,'checks.process').options[0].origin,'public-assumption');
assert.equal(confirm(guarded,'checks.process').ok,false);assert.equal(confirm(guarded,'checks.process',{proof:'本批工艺单A-3'}).order.checks.process,'no');
assert.equal(D.provenance(field(confirm(guarded,'checks.process',{proof:'工艺单'}).order,'checks.process')).review,'本票已确认');
const selectedIsland=choose(w,'flow','岛内销售');assert.equal(D.preview(selectedIsland.order).scenarioOrder.checks.salesFlow,'island');assert.equal(w.checks.salesFlow,undefined);
assert.equal(D.flow('海南 → 广东'),'mainland');assert.equal(D.flow('在海南岛内销售'),'island');assert.equal(D.flow('是否经海南销往内地'),'');
const raw='我是椰树集团，进口东南亚椰子到海南加工椰子汁，再销往内地，能不能免税？';
const fruitOrder={...empty(),product:'',company:''};
const merged=D.install(fruitOrder,{...r,materials:[{name:'椰子',kind:'',sourceIds:['S1']}]},D.capture(fruitOrder),{localCandidates:G.extract(raw,fruitOrder),packet:{scenario:raw}}).order;
const fruits=merged.orderDraft.fields.filter(f=>f.path==='materials.+');assert.equal(fruits.length,1);assert.equal(fruits[0].value.origin,'东南亚');assert.ok(fruits[0].options.some(o=>o.sourceIds.includes('S1')));
const noEvidencePrice={scope:'batch',currency:'CNY',value:'12345',basis:'未经引用的网上估值',sourceIds:[]};
assert.equal(field(D.install(o,{...r,scenarioFields:{sale:noEvidencePrice}}).order,'sale').value,null);

{
 const archived='椰树集团甲有限公司',live='椰树集团乙有限公司';
 const sources=[{...evidence,id:'history',detail:archived,freshness:'archived'},
                {...evidence,id:'live',detail:live,freshness:'live'}];
 const result={...r,sources,companyCandidates:[{name:archived,sourceIds:['history']},{name:live,sourceIds:['live']}]};
 assert.equal(D.create(empty(),result).fields.find(f=>f.id==='company').value,live);
 assert.equal(D.create({...empty(),company:archived},result).fields.find(f=>f.id==='company').value,archived);
}

{
 const order=empty();
 const sample={...r,assessments:[
   {path:'checks.filing',value:'unknown',guidance:{kind:'order_choice',headline:'凭本批备案明细选择',question:'备案是否覆盖这批椰汁、原料和工序？',choices:[{value:'yes',label:'三项均覆盖'},{value:'no',label:'有一项未备案'}]}},
   {path:'measures.quota',suggestedValue:'clear',guidance:{kind:'scoped_no_match',headline:'候选税号未列入年度配额表',question:'是否有其他税号？',scenarioValue:'clear'}}
 ],classificationCandidates:[{goods:'椰子',role:'import',code:'08011200',label:'示例',quotaAnswer:'候选税号未列入本表'}]};
 let updated=D.install(order,sample).order;
 assert.equal(updated.orderDraft.analysisVersion,'1.5');
 assert.equal(updated.orderDraft.fields.find(f=>f.path==='measures.quota').value,'unknown');
 assert.equal(updated.orderDraft.classificationCandidates[0].code,'08011200');
 const pick=updated.orderDraft.fields.find(f=>f.path==='checks.filing').options.find(o=>o.value==='no');
 updated=D.decide(updated,'checks.filing',{action:'choose',optionId:pick.id}).order;
 const comp=D.compareEligibility(updated);
 assert.equal(comp.blocked,true);assert.equal(updated.checks.filing,undefined);
 const next=D.install(updated,sample).order.orderDraft.fields.find(f=>f.path==='checks.filing');
 assert.equal(next.value,'no');assert.equal(next.touched,true);
}

const edgeOrder={...empty(),sale:'462799.99',noDomestic:true,materials:[{kind:'import',amount:'356000'}]};
assert.match(D.preview(edgeOrder).notes[0],/略低于 30%/);
const boundaryRange={...edgeOrder,materialMin:'355999.99',materialMax:'356000'};
assert.match(D.preview(boundaryRange).notes[0],/略低于 30% 至 略高于 30%/);
assert.doesNotMatch(D.preview(boundaryRange).notes[0],/30\.00%/);

// 同一编号返回测算摘要。旧问卷的一档税率不可替代专业台后来补录的逐项税额。
{
 globalThis.document={addEventListener(){}};
 require('./draft-ui.js');
 const primary={kind:'import',voyageAggregate:'import',name:'冻牛腱',amount:'300000',rate:'12'};
 const other={kind:'import',name:'冻牛筋',amount:'80000',rate:'7.5'};
 const t={mode:'rate',value:'380000',rate:'12',extra:'1000'};
 const order={...empty(),id:'mix',noDomestic:true,sale:'500000',businessDate:'2026-12-25',
  checks:{salesFlow:'mainland'},materials:[primary,other],route:{compareMode:'mainland',useRates:true},
  voyage:{quoteOrdinaryDuty:'27000'},draftComposer:{dutyTrial:t}};
 function summary(overrides={}){
   const o={...order,...overrides},before=JSON.stringify(o);
   const html=HainanDraftUI.businessAnswer(o);
   assert.equal(JSON.stringify(o),before);
   return html;
 }
 const result=summary();
 assert.match(result,/基础进口关税合计 42,000 元/);
 assert.match(result,/整批净省 41,000 元/);
 assert.doesNotMatch(result,/44,600|45,600|data-duty-mode|data-duty-field/);
 assert.match(summary({materials:[primary,{...other,rate:'0'}]}),/整批净省 35,000 元/);
 for(const missing of [{rate:''},{amount:''},{dutyType:'specific'},{dutyType:'unknown'}]){
   const pending=summary({materials:[primary,{...other,...missing}]});
   assert.match(pending,/待核/);
   assert.doesNotMatch(pending,/整批净省|最多可少缴|45,600/);
 }
 const group={...primary,rate:'',voyageDutyRows:[{name:'生豆甲',amount:100000,rate:5},{name:'生豆乙',amount:200000,rate:10}]};
 const grouped={materials:[group,{...other,name:'生豆丙',amount:'60000',rate:'10'}],draftComposer:{dutyTrial:{...t,mode:'lines',estimate:'25000'}}};
 assert.match(summary(grouped),/基础进口关税合计 31,000 元/);
 assert.match(summary(grouped),/整批净省 30,000 元/);
 assert.doesNotMatch(summary({...grouped,materials:[{...group,amount:'310000'},other]}),/整批净省|最多可少缴/);
 const chain=summary({cumulative:{enabled:true}});
 assert.match(chain,/分企业/);
 assert.doesNotMatch(chain,/整批净省|最多可少缴|data-duty-mode|data-duty-field/);
 assert.match(summary({materials:[primary]}),/data-duty-mode/);
}
