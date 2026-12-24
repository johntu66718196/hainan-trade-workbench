'use strict';
const assert=require('node:assert/strict');
const engine=require('./engine.js'), advice=require('./advice.js');
function order(){
  return {id:'simulated',product:'模拟产品',quantity:'10000',constraint:'相同交付地点和时间',
          options:{consolidateAllowed:true,separateFreight:'100000',combinedFreight:'70000',
                   packaging:'5000',penalty:'10000',freightProof:'虚构交接报价 A'},history:[]};
}
function record(o){
  const action=engine.calculate(o).action;
  o.adopted={title:action.title,ruleVersion:engine.ruleVersion,result:action.delta,
             options:{...o.options},freightBasis:advice.freightBasis(o)};
  o.history.push({title:'采纳方案',after:o.adopted});
}
const checks=[];
function check(name,run){run();checks.push(name);}
check('adoption and changed terms',()=>{
  for(const change of [
    o=>{o.options.consolidateAllowed=false;},
    o=>{o.options.consolidateAllowed=null;},
    o=>{o.options.separateFreight='105000';o.options.combinedFreight='75000';},
    o=>{o.options.packaging='5500';o.options.penalty='9500';},
    o=>{o.options.freightProof='虚构交接报价 B';},
    o=>{o.options.penalty='';},
    o=>{o.businessLocks={delivery:true,deliveryNote:'按月签收'};},
    o=>{o.quantity='10100';},
    o=>{o.destination='变更交付地';},
    o=>{o.constraint='更改责任边界';},
  ]){
    const o=order();record(o);
    assert.equal(o.adopted.result,15000);
    assert.equal(advice.freightStatus(o).fresh,true);
    const prior=JSON.stringify(o.history[0]);
    change(o);
    assert.equal(advice.freightStatus(o).fresh,false);
    advice.reviewSelections(o);
    assert.equal(o.history.length,2);
    assert.equal(JSON.stringify(o.history[0]),prior);
    assert.ok(o.adopted.reviewAt);
    advice.reviewSelections(o);
    assert.equal(o.history.length,2);
  }
});
check('cannot silently revive',()=>{
  const o=order();record(o);
  o.options.consolidateAllowed=false;advice.reviewSelections(o);
  assert.match(advice.freightStatus(o).text,/禁止合运/);
  o.options.consolidateAllowed=true;
  assert.equal(advice.freightStatus(o).fresh,false);
  const stored=JSON.parse(JSON.stringify(o));
  assert.equal(advice.freightStatus(stored).fresh,false);
  record(stored);assert.equal(advice.freightStatus(stored).fresh,true);
  assert.equal(stored.history[0].after.result,15000);
});
check('legacy and missing snapshot',()=>{
  const o=order();record(o);
  o.adopted.freightBasis=undefined;
  assert.equal(advice.freightStatus(o).fresh,false);
  const before=JSON.stringify(o);
  advice.reviewSelections(o);assert.equal(JSON.stringify(o),before);
  o.adopted=null;assert.equal(advice.freightStatus(o).text,'尚未采纳');
});
check('valid baseline and restrictions',()=>{
  const o=order();
  const p={id:'A',title:'虚拟工艺试验',cost:'-1.2',fixed:'3000',evidence:'待复核'};
  o.businessPlans=[p];
  const a=advice.assess(o,p);
  assert.deepEqual([a.status,a.delta,a.perUnit,a.evenWhole,a.ready],['条件待核',9000,0.9,2500,false]);
  p.feasibility='yes';
  o.appliedBusinessPlan={id:p.id,stamp:advice.fingerprint(o,p)};
  assert.equal(advice.applied(o).fresh,true);
  o.businessLocks={supplier:true,delivery:true,supplierNote:'<script>模拟材料</script>',deliveryNote:'模拟分批运输要求'};
  advice.reviewSelections(o);
  assert.equal(advice.applied(o).fresh,false);
  p.changeSupplier=p.changeDelivery=true;
  assert.equal(advice.assess(o,p).status,'约束冲突');
  const html=advice.render(o);
  assert.doesNotMatch(html,/客户锁定了|<script>|关税条件试算|data-bp-use=/);
  assert.match(html,/模拟分批运输要求/);
  assert.equal((html.match(/须变更供应商或材料/g)||[]).length,1);
});
check('other calculations do not invalidate freight',()=>{
  const o=order();record(o);
  o.businessLocks={supplier:true};
  o.options.packaging='5000.00';
  o.route={hOther:'500000'};
  assert.equal(advice.freightStatus(o).fresh,true);
});
console.log('通过 '+checks.length+' 组经营方案和合运采纳检查。');
