const assert = require('node:assert/strict');
const intake = require('./story-intake.js');
const procurement = require('./procurement-assistant.js');
const rows = [{id:'coffee', product:'咖啡', title:'医院咖啡配送项目',buyer:'某医院'},{id:'pump',product:'泵',title:'备件泵采购项目',buyer:'某工厂'}];
for(const [goods,q] of [['咖啡','我想从非洲进一批咖啡，到海南将后卖到内地'],['咖啡','我们打算从非洲进一批咖啡，到海南烘焙后卖到内地'],['泵','我从境外买一批泵，到海南组装后卖到广东']]){
  for(const context of [{rows},{rows,selected:'coffee',prior:{procurementId:'coffee',procurementOp:'summary'}}]){
    assert.equal(procurement.projectRequest(q,context),null,'个人业务不绑定公告 '+q);
  }
  const draft=intake.openingTurn(q)?.draft;
  assert.ok(draft?.includes(goods)&&draft.includes(q.split('，')[0])&&draft.includes(q.split('，')[1]),q);
}
for(const q of ['咖啡进口有哪些监管风险？','如果从非洲进一批咖啡，到海南加工后卖到内地，会有什么风险？']){
  assert.equal(procurement.projectRequest(q,{rows,selected:'coffee'}),null,q);
  assert.equal(intake.openingTurn(q)?.draft,undefined,q);
}
assert.deepEqual(procurement.projectRequest('查找咖啡招标',{rows}),{operation:'search',query:'咖啡'});
assert.deepEqual(procurement.projectRequest('医院咖啡配送项目的投标截止是什么时候？',{rows}),{operation:'summary',leadId:'coffee'});
assert.deepEqual(procurement.projectRequest('这单要供什么？',{rows,selected:'coffee',forced:true}),{operation:'summary',leadId:'coffee'});
console.log('dialogue ownership checks passed');
