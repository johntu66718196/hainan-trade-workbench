const assert=require('node:assert/strict');
const E=require('./engine.js'), routes=require('./route-handoff.js');
const now='2026-12-23T04:00:00Z';
E.setClock(()=>Date.parse(now));
E.setRuleEvidence({status:'verified',checkedAt:now});
const order={id:'A',product:'虚构咖啡',sale:2000000,businessDate:'2026-12-20',
  materials:[{kind:'import',name:'咖啡豆',origin:'虚构产地',amount:800000,rate:12},{kind:'domestic',name:'包装',amount:100000}],
  measures:{quota:'clear',remedy:'clear',suspension:'clear',additional:'excluded'},
  checks:{enterprise:'yes',filing:'yes',process:'yes',exclusions:'yes',salesFlow:'mainland',importRegime:'bonded'},
  route:{useRates:true,hDuty:0},receipt:'none'};
const conditions={legal:'yes',industry:'yes',filingStatus:'yes',process:'make',regime:'bonded',exceptions:'waived'};
function check(o,state){
  const result=E.calculate(o);
  const review=E.exclusionReview(o);
  assert.equal(review.state,state);
  assert.equal(review.pending,true);
  assert.equal(result.tax.rate.toFixed(2),'122.22');
  assert.notEqual(result.tax.review,'条件自述符合');
  assert.equal(result.route.hDuty,null);
  assert.equal(result.route.scenarios.ifEligible,null);
  assert(result.remediation.cases.some(c=>c.code==='additional'&&c.category==='本批待办'));
  for(const exceptions of ['waived','clear','unknown']){
    const h=routes.conditions({...conditions,exceptions},o);
    assert.equal(h.eligible,false);
    assert.equal(h.allClear,false);
  }
}
const m=order.measures;
for(const proof of ['','甲','几字','TEST-ONLY：假设仅一项加征排除，其他措施未知，非真实凭证','本批获批 EX-12']){
  m.additionalProof=proof;
  check(order,'incomplete');
}
m.exclusionItems=[1,2].map(n=>({notice:'虚构公告'+n,goods:'虚构咖啡豆，虚构产地',from:'2026-01-01',to:'2026-12-20',reference:'模拟本批 EX-'+n,matched:true}));
function signSelf(){for(const row of m.exclusionItems)row.stamp=E.exclusionStamp(order,row);}
for(const choice of ['partial','unknown','all']){
  m.exclusionScope=choice;signSelf();check(order,choice==='all'?'self':'incomplete');
}
const original=m.additionalProof,ref=m.exclusionItems[1].reference;
for(const statement of ['TEST-ONLY：假设仅一项加征排除，其他措施未知，非真实凭证','本次只有部分排除','其余加征尚未排除']){
  m.additionalProof=statement;signSelf();check(order,'incomplete');
  assert.equal(E.exclusionReview(order).recorded,true);
  assert.match(E.exclusionReview(order).detail,/说明|自述/);
}
m.additionalProof=original;
m.exclusionItems[1].reference='EX-2，其他措施仍待核实';signSelf();check(order,'incomplete');
m.exclusionItems[1].reference=ref;signSelf();check(order,'self');
for(const change of [{id:'B'},{businessDate:'2026-12-19'},{product:'其他商品'},{materials:[{...order.materials[0],origin:'其他产地'},order.materials[1]]}]){
  check({...order,...change},'incomplete');
}
for(const field of ['notice','goods','from','to','reference','matched']){
  const partial=structuredClone(order);partial.measures.exclusionItems[1][field]='';check(partial,'incomplete');
}
for(const date of ['2026-02-29','2026-12-19','2025-11-01']){
  m.exclusionItems[1].to=date;signSelf();check(order,'incomplete');
}
m.exclusionItems[1].to='2027-01-01';signSelf();
check({...order,measures:{...m,exclusionItems:[...m.exclusionItems,{notice:'  '}]}},'self');
check({...order,measures:{...m,exclusionItems:[{}]}},'incomplete');
m.verified=true;m.official=true;m.exclusionItems[0].verified=true;
check({...order,receipt:'confirmed',receiptProof:'虚构确认编号'},'self');
for(const key of ['quota','suspension','remedy']){
  const both={...order,checks:{...order.checks,exclusions:'unknown'},measures:{...m,[key]:'applies'}};
  check(both,'self');
  assert.equal(E.calculate(both).tax.review,'存在不符条件');
  assert.equal(routes.conditions(conditions,both).verdict,'blocked');
}
assert.equal(E.calculate({...order,measures:{...m,additional:'clear'}}).tax.review,'条件自述符合');
console.log('加征排除逐项自述、同批匹配、日期边界、伪核验字段、多措施并存及报告保护通过');
