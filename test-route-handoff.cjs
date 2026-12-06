'use strict';
const assert=require('node:assert/strict');
const handoff=require('./route-handoff.js');

function memory(){
  const data=new Map();
  return {getItem:k=>data.has(k)?data.get(k):null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k),size:()=>data.size};
}

// 路线页的条件直接读关税测算 6 道题的答案。
const blank=handoff.conditions({});
assert.equal(blank.verdict,'open');
assert.equal(blank.open,6);
assert.equal(blank.eligible,true,'还没核对时按条件都满足试算');
assert.deepEqual(blank.items.map(i=>i.key),['legal','industry','filing','process','exceptions','regime']);

const ok=handoff.conditions({legal:'yes',industry:'yes',filingStatus:'yes',process:'make',exceptions:'clear',regime:'bonded'});
assert.equal(ok.verdict,'ok');
assert.equal(ok.open,0);
assert.equal(ok.eligible,true);

const partial=handoff.conditions({legal:'yes',industry:'yes',filingStatus:'unknown',process:'make',exceptions:'clear',regime:''});
assert.equal(partial.verdict,'open');
assert.equal(partial.open,2);

const blocked=handoff.conditions({legal:'yes',industry:'yes',filingStatus:'yes',process:'pack',exceptions:'hit',regime:'bonded'});
assert.equal(blocked.verdict,'blocked');
assert.equal(blocked.eligible,false);
assert.deepEqual(blocked.blocked,['超出微小加工','四类贸易措施']);
assert.equal(handoff.conditions({regime:'paid'}).verdict,'blocked');
assert.equal(handoff.conditions({exceptions:'waived',regime:'zero',legal:'yes',industry:'yes',filingStatus:'yes',process:'make'}).verdict,'ok');

// 结论的“两道门槛都过”用严格口径：零关税进口、加征已排除要另核凭证，金额会显示待算，不算双符合。
assert.equal(ok.allClear,true);
assert.equal(handoff.conditions({legal:'yes',industry:'yes',filingStatus:'yes',process:'make',exceptions:'waived',regime:'bonded'}).allClear,false);
assert.equal(handoff.conditions({legal:'yes',industry:'yes',filingStatus:'yes',process:'make',exceptions:'clear',regime:'zero'}).allClear,false);
assert.deepEqual(partial.items.filter(i=>!i.strict).map(i=>i.label),['企业、产品与料件备案','料件保税或零关税进口']);

// 只交回路线页上改过的金额，同时记下改之前主线里的值，回主线时用来判断有没有过期。
const journey={imported:'100000',domestic:'0',sale:'200000',rate:'10'};
assert.deepEqual(handoff.changed({imported:'356000',domestic:'0',sale:'200000',tariffRate:'12',extraPerBatch:'8000',oneOff:'300000',batches:'24'},journey),
  {imported:'356000',tariffRate:'12',extraPerBatch:'8000'},'和主线一样的不交回；成本假设里只有每批多花的钱交给报价页');
assert.deepEqual(handoff.changed({imported:'',sale:'200000'},journey),{imported:''},'清空也算改过');

const store=memory();
handoff.savePending(store,'o1',{imported:'356000',tariffRate:'12'},journey,Date.parse('2026-12-05T20:00:00Z'));
assert.deepEqual(handoff.readPending(store,'o1'),{imported:'356000',rate:'12'},'税率在主线里叫 rate');
assert.equal(handoff.readPending(store,'o2'),null,'别的业务拿不到');
handoff.savePending(store,'o1',{},journey);
assert.equal(handoff.readPending(store,'o1'),null,'都改回去了就清掉');
handoff.savePending(store,'',{imported:'1'},journey);
assert.equal(store.size(),0,'没有业务编号时不存');
store.setItem('hainan-route-pending-v1.o3','{坏的');
assert.equal(handoff.takePending(store,'o3'),null,'存坏的数据当作没有');

handoff.savePending(store,'o1',{imported:'356000',sale:'500000'},journey);
const record=handoff.takePending(store,'o1');
assert.deepEqual(record.values,{imported:'356000',sale:'500000'});
assert.deepEqual(record.base,{imported:'100000',sale:'200000'});
assert.equal(handoff.readPending(store,'o1'),null,'取走以后不再重复套用');

// 套用到测算主线：返回新对象；主线里这一栏没被别处改过才套用。
const before=Object.freeze({imported:'100000',domestic:'0',sale:'200000',rate:'10',saleBasis:'target',dutyMode:'lines',exampleKeys:'imported,extra,rate',other:'x'});
const applied=handoff.applyPending(before,{values:{imported:'356000',rate:'12'},base:{imported:'100000',rate:'10'}});
assert.notEqual(applied,before);
assert.equal(applied.imported,'356000');
assert.equal(applied.rate,'12');
assert.equal(applied.dutyMode,'single');
assert.equal(applied.saleBasis,'target','只改了进口料件，内销价口径不动');
assert.equal(applied.exampleKeys,'extra');
assert.equal(applied.other,'x');
assert.equal(handoff.applyPending(before,{values:{sale:'500000'},base:{sale:'200000'}}).saleBasis,'agreed','改了内销价才按实际成交价');
const stale=handoff.applyPending({...before,imported:'120000'},{values:{imported:'356000',domestic:'5000'},base:{imported:'100000',domestic:'0'}});
assert.equal(stale.imported,'120000','主线里已经改成别的数，路线页的旧数不覆盖');
assert.equal(stale.domestic,'5000','没冲突的那栏照常套用');
const odd=handoff.applyPending(before,{values:{imported:'-5',sale:'1.234',rate:'1200',domestic:'12345678901'},base:{imported:'100000',sale:'200000',rate:'10',domestic:'0'}});
assert.equal(odd,before,'主线不接受的金额一个都不套用');
assert.equal(handoff.applyPending(before,{values:{imported:''},base:{imported:'100000'}}).imported,'','路线页清空的，主线也清空');
assert.equal(handoff.applyPending(before,null),before);

// 主线里这一栏不是一个简单数字时（按明细合计、按工作台料件行、价格未定、按客户目标价、分料件计税），
// 路线页改的只用于试算，不交回主线，免得冲掉主线里的明细或口径。
assert.deepEqual(handoff.locked({},{}),{});
const lines=JSON.stringify({imported:[{price:'1',qty:'1',fx:'7',fee:'0'}],domestic:[{price:'1'}]});
assert.deepEqual(Object.keys(handoff.locked({lineDrafts:lines},{})),['imported','domestic']);
assert.deepEqual(handoff.locked({lineDrafts:lines,quoteModes:JSON.stringify({imported:'total',domestic:'draft-total'})},{}),{},'确认用整批总额的不算明细');
assert.deepEqual(Object.keys(handoff.locked({quoteModes:JSON.stringify({sale:'unknown'})},{})),['sale']);
assert.deepEqual(handoff.locked({saleBasis:'target',sale:''},{}),{},'主线里还没有内销价（新业务默认按目标价），照常交回');
assert.deepEqual(Object.keys(handoff.locked({saleBasis:'target',sale:'480000'},{})),['sale'],'主线里已有客户目标价，不冲掉');
assert.deepEqual(Object.keys(handoff.locked({dutyMode:'lines'},{})),['tariffRate']);
assert.deepEqual(Object.keys(handoff.locked({},{materials:[{kind:'import',amount:'1'},{kind:'domestic',amount:'2',voyageAggregate:'domestic'}]})),['imported'],'工作台里逐行录的料件');
assert.ok(Object.values(handoff.locked({saleBasis:'target',sale:'1',dutyMode:'lines'},{})).every(reason=>typeof reason==='string'&&reason.length>2),'每一栏都说明原因');

// 路线页的“走海南每批多花的钱”交给报价页的“海南比内地多花的费用”，并把比较对象定为“拟在海南设厂，与内地生产比较”。
assert.deepEqual(handoff.changed({extraPerBatch:'8000'},{extra:''}),{extraPerBatch:'8000'});
handoff.savePending(store,'o5',{extraPerBatch:'8000',tariffRate:'12'},{extra:'',rate:''});
assert.deepEqual(handoff.readPending(store,'o5'),{extra:'8000',rate:'12'});
const withExtra=handoff.applyPending({extra:'',compareMode:'',rate:''},handoff.takePending(store,'o5'));
assert.deepEqual([withExtra.extra,withExtra.compareMode,withExtra.rate],['8000','mainland','12']);
assert.equal(handoff.applyPending({extra:'',compareMode:'island'},{values:{extra:'5000'},base:{extra:''}}).compareMode,'island','用户选过的比较对象不改');
assert.equal(handoff.applyPending({extra:''},{values:{extra:'-2000'},base:{extra:''}}).extra,'-2000','费用降低可以是负数');
assert.deepEqual(Object.keys(handoff.locked({compareMode:'island'},{})),['extraPerBatch'],'已在海南生产时，多花的费用口径不同，不交回');

// 用户没动过的常用假设也交过去（两边的钱才对得上），但标明是假设；
// 比较对象已选或按描述推断是“已在海南生产”、或者出口时，不改比较对象，也不带每批多花的钱。
handoff.savePending(store,'o6',{extraPerBatch:'8000'},{extra:''},Date.now(),['extraPerBatch']);
const assumedRecord=handoff.takePending(store,'o6');
assert.deepEqual(assumedRecord.assumed,['extra']);
assert.deepEqual(handoff.applyPending({extra:'',compareMode:''},assumedRecord,{mode:'island'}),{extra:'',compareMode:''});
assert.equal(handoff.applyPending({extra:'',compareMode:'',flow:'export'},assumedRecord).compareMode,'');
assert.equal(handoff.applyPending({extra:'',compareMode:''},assumedRecord,{mode:''}).compareMode,'mainland');
assert.equal(handoff.applyPending({imported:'1'},{values:{imported:'99999999999'},base:{imported:'1'}}).imported,'1','超过上限不套用');

// 从路线页去核对条件：只对同一笔业务、只在半小时内、只用一次。
const t0=Date.parse('2026-12-05T20:00:00Z');
handoff.requestConditions(store,'o1',t0);
assert.equal(handoff.takeConditions(store,'o2',t0),false);
assert.equal(handoff.takeConditions(store,'o1',t0+60000),true);
assert.equal(handoff.takeConditions(store,'o1',t0+60000),false);
handoff.requestConditions(store,'o1',t0);
assert.equal(handoff.takeConditions(store,'o1',t0+31*60000),false,'过了半小时就不再跳');
// 回到关税测算时停在哪一页：条件没核完去条件页，都符合了去参考结论。
handoff.requestConditions(store,'o1',t0,'report');
assert.equal(handoff.takeGoto(store,'o1',t0+1000),'report');
assert.equal(handoff.takeGoto(store,'o1',t0+1000),'');
handoff.requestConditions(store,'o1',t0);
assert.equal(handoff.takeGoto(store,'o1',t0+1000),'conditions');
handoff.requestConditions(store,'o1',t0,'elsewhere');
assert.equal(handoff.takeGoto(store,'o1',t0+1000),'conditions','不认识的去向按条件页处理');
console.log('route handoff ok');
