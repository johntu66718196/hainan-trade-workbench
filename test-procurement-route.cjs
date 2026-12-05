'use strict';
const assert=require('node:assert/strict');
const model=require('./procurement-route.js');
const assistant=require('./procurement-assistant.js');
const opportunity=require('./opportunity.js');
const lead={id:'route-a',title:'机电备件',routePreview:{origin:'新加坡工厂',via:'海口',destination:'深圳仓',scope:'同一托原厂备件交深圳仓',
  assumptions:['整托原包装转运。'],fees:{direct:'1000.04',toHainan:'300.01',fromHainan:'500.02',hainanExtra:'200.00'}}};
const calc=overrides=>model.evaluate(lead,overrides);
assert.equal(calc().deltaCents,1);
assert.equal(calc().state,'saving');
assert.equal(calc().directCents,100004);
assert.equal(calc().hainanCents,100003);
assert.equal(calc().conditional,false);
assert.equal(calc({direct:'1000.03'}).state,'even');
assert.equal(calc({direct:0}).state,'extra');
assert.equal(calc({fromHainan:''}).deltaCents,null);
assert.deepEqual(calc({fromHainan:''}).missing,['fromHainan']);
assert.equal(calc({taxSaving:''}).directCents,null);
assert.deepEqual(calc({taxSaving:50}).missing,['savingBasis']);
const tax=calc({taxSaving:1500,savingBasis:'待按同一票货的归类、税率和资格核定'});
assert.equal(tax.directCents,250004);
assert.equal(tax.hainanCents,100003);
assert.equal(tax.deltaCents,150001);
assert.equal(tax.conditional,true);
const explicit={...lead,routePreview:{...lead.routePreview,fees:{...lead.routePreview.fees,taxSaving:500},savingBasis:'此额度待核定'}};
assert.equal(model.evaluate(explicit).conditional,true);
assert.deepEqual(model.evaluate(explicit,{taxSaving:900}).missing,['savingBasis']);
for(const amount of ['-1',Infinity,NaN,{},true,'1e12','1.001','1000000000000.01']){
  assert.equal(calc({hainanExtra:amount}).deltaCents,null);
  assert.deepEqual(calc({hainanExtra:amount}).invalid,['hainanExtra']);
}
const max=Object.fromEntries(['direct','toHainan','fromHainan','hainanExtra','taxSaving'].map(k=>[k,'1000000000000']));
assert.equal(calc({...max,savingBasis:'待核定'}).hainanCents,300000000000000);
assert.deepEqual(model.evaluate({routePreview:{...lead.routePreview,destination:''}}).missing,['destination']);
assert(!model.evaluate({}).message.includes('持平'));
assert(model.exportText(lead,{fromHainan:200}).includes('海南至交付地运费：200 元（本单填写）'));
assert(model.exportText(lead).includes('经海南预计省 0.01 元'));
const state={};
model.setValue(state,'a','direct','150');
model.setValue(state,'b','direct','700');
assert.deepEqual(model.read(state,'a'),{direct:'150'});
assert.deepEqual(model.read(state,'b'),{direct:'700'});
assert.deepEqual(model.read({},'a'),{});
model.reset(state,'a');
assert.deepEqual(model.read(state,'a'),{});
assert.deepEqual(model.read(state,'b'),{direct:'700'});
const adopted={story:'同一批备件'};
model.setValue(adopted,'route-a','direct','765');
opportunity.select({...lead,scenario:adopted.story},opportunity.quoteFor(adopted,'route-a'));
opportunity.accept(adopted);
assert.deepEqual(model.read(adopted,'route-a'),{direct:'765'});
for(const question of [
  '比较酒店厨房设备和水务备件这两个商机。请给两个筛选依据，再告诉我首先向买方核实什么。',
  '做矿场皮带和港口装卸机的商机，第一通电话该问什么？',
  '做框架采购，怎样筛选值得跟进的商机？',
  '这个商机和另一个项目相比，先联系哪家供应商才值得？',
  '这两类售后服务哪个市场的实时行情更好？'
]){
  assert.equal(assistant.projectRequest(question),null,question);
  assert.equal(assistant.projectRequest(question,{selected:'route-a',prior:{procurementOp:'summary',procurementId:'route-a'}}),null,question);
}
for(const [q,query] of [['请查找阀门采购项目','阀门'],['最新的阀门招标公告','阀门'],['列出冷库相关商机','冷库'],['现在有哪些招标？',''],['商机','']]){
  assert.deepEqual(assistant.projectRequest(q),{operation:'search',query},q);
}
assert.equal(assistant.projectRequest('这单走海南省多少？',{selected:'route-a',forced:true}).operation,'routes');
assert.equal(assistant.projectRequest('如果运费1.1万呢',{prior:{procurementId:'route-a',procurementOp:'compare'}}).operation,'compare');
assert.equal(assistant.projectReply({operation:'routes',leadId:'route-a'},[lead]).answer,model.exportText(lead));
console.log('PASS currency cents, common endpoints, missing and zero, conditional tax basis, caps, project and order isolation, draft adoption and chat/export parity');
