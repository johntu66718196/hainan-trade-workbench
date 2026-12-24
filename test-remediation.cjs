const assert=require('node:assert/strict');
const E=require('./engine.js'),G=require('./guide.js'),A=require('./advice.js');
const time='2026-12-04T03:00:00Z',day=86400000;
let clock=Date.parse(time);
E.setClock(()=>clock);
const verify=()=>E.setRuleEvidence({status:'verified',checkedAt:new Date(clock).toISOString()});
verify();
const full={sale:160000,quantity:1000,businessDate:'2026-12-04',product:'成品',receipt:'confirmed',receiptProof:'本票业务测试编号 HT-321',
  materials:[{kind:'import',name:'粉料',amount:'100000',rate:8},{kind:'domestic',name:'包装',amount:'20000'}],
  checks:{enterprise:'yes',filing:'yes',process:'yes',exclusions:'yes',salesFlow:'mainland',importRegime:'bonded'},
  measures:{quota:'clear',remedy:'clear',suspension:'clear',additional:'clear'},
  route:{useRates:true,hProcessing:2000,baseProcessing:2000,hLogistics:2000,baseLogistics:3000,hOther:0,baseOther:0}};
const calc=o=>E.calculate(o);
function blocked(o,code) {
  for(const r of [o.route,{...o.route,hDuty:0},{...o.route,hDuty:0,hDutyBasis:'independent',hDutyProof:'另一项依据'}]){
    const out=calc({...o,route:r});
    assert.ok(out.remediation.cases.some(x=>x.code===code),code);
    assert.equal(out.route.hDuty,null,code);
    assert.equal(out.route.delta,null,code);
    assert.equal(out.route.dutySaving,null,code);
    assert.equal(out.tax.rate.toFixed(2),'33.33',code);
  }
}
assert.equal(calc(full).route.delta,9000);
{
  const trace=proof=>({...full,materials:[{...full.materials[0],proof},full.materials[1]]});
  for(const proof of ['已缴清进口税','该料件已完税','已办结进口税收缴纳手续']){
    const item=trace(proof);
    const target=calc(item);
    assert.equal(target.tax.risks.find(r=>r.code==='paid')?.state,'verify',proof);
    assert.ok(target.tax.conflicts.some(t=>t.includes('第1行')&&t.includes(proof)),proof);
    assert.equal(target.remediation.cases.find(c=>c.code==='paid')?.category,'本批待办');
    blocked(item,'paid');
  }
  for(const proof of ['已完税价格','本批未办结进口税收缴纳手续','没有已完税记录','进口税尚未缴清','上一批已缴清进口税','假如已缴清进口税','已缴清进口税吗？']){
    assert.equal(calc(trace(proof)).tax.risks.some(r=>r.code==='paid'),false,proof);
  }
  const mixed=trace('');
  mixed.materials.push({...mixed.materials[0],amount:'100',proof:'已缴清进口税'});
  const check=calc(mixed);
  const row=check.tax.risks.find(r=>r.code==='paid');
  assert.match(row.label,/第3行/);
  assert.equal(row.field,'materials.2.proof');
  assert.doesNotMatch(row.label,/本批已缴清/);
  mixed.materials[2].kind='domestic';
  assert.equal(calc(mixed).tax.risks.some(r=>r.code==='paid'),false);
}
for(const [text,id] of [['本批适用关税配额管理','quota'],['本批适用反倾销措施','remedy'],['本批适用中止关税减让义务措施','suspension'],['本批进口材料适用加征关税','additional'],['本批仅进行了更换外包装','process'],['本批从海南直接出口境外','flow'],['本次只在岛内销售','flow'],['本批进口原料已缴清进口税','paid'],['尚未完成企业、产品及料件备案','filing'],['生产企业未在海南注册','enterprise'],['本批尚未收到回执','receipt']]){
  const o={...full,spec:text};
  if(id==='receipt')assert.equal(calc(o).tax.risks[0].code,'receipt');
  blocked(o,id==='receipt'?'conflict':id);
}
for(const [id,title] of [['quota','配额'],['remedy','贸易救济'],['suspension','中止减让'],['additional','加征']]){
  blocked({...full,measures:{...full.measures,[id]:'applies'}},id);
  assert.match(calc({...full,measures:{...full.measures,[id]:'applies'}}).remediation.cases.find(c=>c.code===id).actions[0],new RegExp(title==='贸易救济'?'反倾销':title==='中止减让'?'中止':title));
}
for(const text of ['本票没有涉及关税配额','反倾销措施不适用本批','已核对配额管理与反倾销措施均不涉及','假设本批适用反倾销，能否免税？','本批是否适用关税配额？','目前待核反倾销措施','没有只更换包装，实际还进行焊接','本批并非不具备独立法人资格','并非仅换包装']){
  const t=calc({...full,spec:text});
  assert.deepEqual(t.tax.risks,[],text);assert.equal(t.route.hDuty,0,text);
}
const uncertain=calc({...full,spec:'尚不能排除涉及反倾销措施'});
assert.equal(uncertain.tax.risks[0].state,'verify');assert.equal(uncertain.route.hDuty,null);
for(const text of ['本批已适用反倾销措施还能免税吗？','本批反倾销税税率为25%','进口这批货须缴反倾销税','本批材料需缴反补贴税','本批适用反倾销措施是否还能享受免税？','本批反倾销税率为0.25％还能免关税吗？','本批适用贸易救济措施，反倾销税率为0%']){
  blocked({...full,spec:text},'remedy');
}
for(const text of ['本批反倾销税税率为0%','本批反倾销税率为0.00％','本批不必缴反倾销税','本批未被要求缴纳反倾销税','本批是否应缴反倾销税？','本批需缴反倾销税吗？','如果本批须缴反补贴税还能免税吗？','这批反倾销税税率为25%吗？','请问本批是否适用反倾销措施还能免税吗？']){
  const out=calc({...full,spec:text});assert.deepEqual(out.tax.risks,[],text);assert.equal(out.route.hDuty,0,text);
}
const waived={...full,measures:{...full.measures,additional:'excluded',additionalProof:'适用全部加征措施的本批排除文件 EX-9'}};
for(const text of ['本批不应缴反补贴税','本批需缴反倾销税吗','要是本批需缴反倾销税还能免税吗？']){
  assert.deepEqual(calc({...full,spec:text}).tax.risks,[],text);
}
blocked({...waived,spec:'本批涉及加征关税，全部已获准排除'},'additional');
blocked({...waived,spec:'本批未获得加征关税排除证明'},'additional');
blocked({...waived,spec:'本批涉及反倾销措施和加征关税，全部加征关税获准排除'},'remedy');
blocked({...waived,measures:{...waived.measures,additionalProof:''}},'additional');
for(const incomplete of [{},{quota:'clear'},{...full.measures,remedy:'made_up'}]){
  const out=calc({...full,measures:incomplete});
  assert.equal(out.route.hDuty,null);assert.equal(out.tax.review,'条件待核实');
}
const low={...full,sale:'150000',receipt:'none'},old=JSON.stringify(low);
const price=calc(low).remediation.cases.find(c=>c.code==='price');
assert.equal(price.simulation.base.rate,25);assert.equal(price.simulation.after.pass,true);
assert.ok(price.simulations.every(s=>!Object.hasOwn(s.patch,'sale')));
assert.equal(price.simulation.patch.materialChanges[0].amount,'95384.61');
assert.equal(calc({...low,businessLocks:{supplier:true}}).remediation.cases.find(c=>c.code==='price').simulations.length,0);
assert.equal(E.simulateChange(low,{sale:'155999.99'}).after.pass,false);
assert.equal(E.simulateChange(low,{materialChanges:[{index:0,amount:'95384.62'}]}).after.pass,false);
assert.equal(E.simulateChange(full,{sale:160001}).after.canUseExemption,false);
assert.equal(E.simulateChange(low,{receipt:'confirmed'}).ok,false);
assert.match(E.simulateChange({...low,spec:'本批仅换包装'},{sale:156000}).after.verdict,/冲突|不适用/);
assert.equal(JSON.stringify(low),old);
for(const key of ['salesFlow','importRegime','filing','process']){
  const bad={...low,checks:{...low.checks,[key]:({salesFlow:'island',importRegime:'paid',filing:'no',process:'no'})[key]}};
  assert.equal(E.simulateChange(bad,{sale:156000}).after.eligibleOnStatedFacts,false);
}
const p={id:'p',title:'一千件每件加价6元',revenue:'6',cost:'0',fixed:'0',feasibility:'yes',evidence:'客户报价'};
const opt=A.taxScenario(low,p);
assert.deepEqual([A.assess(low,p).delta,A.assess(low,p).ready,opt.ok],[0,false,false]);
assert.match(A.render({...low,businessPlans:[p]}),/旧方案含不同销售价/);
assert.equal(A.taxScenario(low,{...p,salesAttribution:'other'}).ok,false);
assert.equal(A.taxScenario(low,{...p,revenue:'0',cost:'-5'}).ok,false);
const cut={...p,revenue:'0',cost:'-5',materialIndex:0,materialKey:A.materialKey(low.materials[0])};
assert.equal(A.taxScenario(low,cut).patch.materialChanges[0].amount,'95000.00');
assert.equal(A.taxScenario({...low,materials:low.materials.slice().reverse()},cut).ok,false);
assert.equal(A.taxScenario(low,{...p,feasibility:'blocked'}).ok,false);
const draftRem=E.draftRemediation(full,{fields:[{path:'measures.remedy',status:'chosen',selectedId:'hit',options:[{id:'hit',value:'applies'}]}]});
assert.equal(draftRem.scope,'草稿假设');assert.ok(draftRem.cases.some(c=>c.code==='remedy'));assert.equal(calc(full).route.hDuty,0);
const stale=()=>new Date(clock-day).toISOString();
for(const status of ['changed','unverified','verified','snapshot']){
  E.setRuleEvidence(status==='snapshot'?null:{status,checkedAt:stale()});
  const out=calc(full);assert.equal(out.route.hDuty,null,status);assert.equal(out.route.dutySaving,null,status);
  assert.equal(G.assessment(full).state,'待核实',status);
  assert.equal(out.tax.rate.toFixed(2),'33.33',status);assert.ok(out.remediation.cases.some(c=>c.code==='policy'));
}
verify();
const row={...full.materials[0],hs:'10010000'};
const lookup={hs:row.hs,date:full.businessDate,status:'listed',checkedAt:time,source:'https://gss.mof.gov.cn/table',validFrom:'2026-01-01',validTo:'2026-12-31'};
const quota=(l,r=row,o=full)=>({...o,materials:[{...r,quotaLookup:l},full.materials[1]]});
assert.equal(calc(quota(lookup)).tax.risks[0].state,'listMatch');
assert.equal(calc(quota({...lookup,status:'unlisted'})).route.hDuty,0);
for(const mod of [{hs:'10010001'},{date:'2026-12-03'},{checkedAt:stale()},{source:'https://unknown.example.org/'},{status:'unverified'},{validTo:'2026-12-03'}]){
  const t=calc(quota({...lookup,...mod}));assert.equal(t.tax.risks[0].state,'stale',JSON.stringify(mod));assert.equal(t.route.hDuty,null);
}
clock+=day;verify();
assert.equal(calc(quota(lookup)).tax.risks[0].state,'stale');
assert.equal(calc({...full,businessDate:'2026-12-05'}).tax.dateState,'current');
assert.equal(calc({...full,businessDate:'2026-12-06'}).tax.dateState,'future');
assert.equal(calc({...full,businessDate:'2025-12-17'}).tax.dateState,'historical');
const parse=text=>{
  const o={materials:[],checks:{}},c=G.extract(text,o);return G.apply(o,c,c.filter(x=>x.status==='ready').map(x=>x.id)).order;
};
const ex=parse('我是椰树集团，进口东南亚椰子到海南加工椰子汁，再销往内地，能不能免税？');
assert.deepEqual([ex.company,ex.product,ex.destination,ex.materials.map(r=>r.name)],['椰树集团','椰子汁','内地',['东南亚椰子']]);
const ex2=parse('进口椰子到海南加工椰子汁，再内销到内地');
assert.deepEqual([ex2.product,ex2.destination,ex2.materials[0].name],['椰子汁','内地','椰子']);
assert.equal(parse('进口泰国椰子和进口越南椰子'.replace('和','，')).materials.length,2);
assert.equal(parse('进口东南亚椰子，进口椰子10万元').materials.length,1);
assert.equal(JSON.stringify(low),old);
E.setClock(null);E.setRuleEvidence(null);
console.log('PASS: cross-field conflicts, four measures, denials, authentic price changes, business plan tax replay, dated policy/HS evidence, draft isolation and parsers.');

{
 clock=Date.parse(time);E.setClock(()=>clock);verify();
 const hit={key:'remedy',goods:'油菜籽',origin:'加拿大',sourceUrl:'https://www.mofcom.gov.cn/example',
   sourceDigest:'官方原文摘要测试标识',title:'反倾销税公告',checkedAt:new Date(clock).toISOString(),
   businessDate:'2026-12-04',effectiveFrom:'2026-03-01',effectiveTo:'2031-02-28'};
 const order=structuredClone(full);Object.assign(order,{id:'receipt-1',orderDraft:{orderId:'receipt-1',evidenceConflicts:[hit]}});
 order.materials[0]={...order.materials[0],name:'油菜籽',hs:'12059090',origin:'加拿大'};
 const route=()=>E.calculate(order).route.hDuty;
 assert.equal(route(),null,'known official hit cannot be displaced by persisted clear or receipt');
 for(const r of E.calculate(order).tax.risks)if(r.code==='remedy')assert.equal(r.contradiction,true);
 const resolution={orderId:order.id,confirmed:true,hs:'12059090',origin:'加拿大',proof:'批次核对文件第2页',note:'以主管海关对本批规格的确认意见复核',at:new Date(clock).toISOString(),stamp:E.evidenceStamp(order,hit)};
 hit.resolution={...resolution,proof:''};assert.equal(route(),null);
 hit.resolution=resolution;assert.equal(route(),0);
 const projection=structuredClone(order);projection.company='假设生产企业';
 E.bindEvidenceBasis(projection,order);assert.equal(E.calculate(projection).route.hDuty,0);
 const material=order.materials[0];material.origin='另一实际原产国';assert.equal(route(),null);
 material.origin='加拿大';hit.sourceDigest+='更新';assert.equal(route(),null);
}

E.setClock(null);E.setRuleEvidence(null);
