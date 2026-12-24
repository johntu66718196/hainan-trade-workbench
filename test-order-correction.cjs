'use strict';
const assert=require('node:assert/strict');
require('./order-context.js');
const {edit,editIssue,batchEdit}=global.HainanOrderContext;
const state={orderId:'test',story:'虚构本票',acceptedStory:'虚构本票',imported:'400000',domestic:'100000',sale:'700000'};
const correction='请把本票境内料件从十万元改为九万元。';
const wrong='请把本票境内料件从十二万元改为九万元。';
for(const q of ['把本单境内采购改为12万元','请把本批的境内采购金额改成12万元','将这单的境内料件调整为 120000 元']){
  assert.equal(batchEdit(q),true,q);
  assert.deepEqual(edit(q,state),{domestic:'120000'},q);
}
for(const q of ['不要把本单境内采购改为12万元','取消把本单境内采购改为12万元','不想把本单境内采购改为12万元','暂时不把本单境内采购改为12万元','把本单境内采购改为12万元可以吗','如果把本单境内采购改为12万元呢','把本单境内采购改为12万元的指令取消']){
  assert.ok(!edit(q,state)?.domestic,q);
}
const deal={...state,sale:'120000',saleBasis:'agreed'};
for(const q of ['把内销成交价改为 130000','请把本批内销成交价改为13万元']){
  assert.equal(batchEdit(q),true,q);
  assert.deepEqual(edit(q,deal),{sale:'130000'},q);
  assert.match(editIssue(q,{...deal,quoteModes:'{"sale":"lines"}'}),/单据/);
}
for(const q of ['如果把内销成交价改为 130000 呢？','把内销成交价改为13万美元','把内销成交价改为 130000 含税']){
  assert.ok(!edit(q,deal)?.sale,q);
}
for(const q of ['把进口料件改为 304 不锈钢','把进口料件改为304不锈钢','把进口料件改为316L 不锈钢','把进口料件改为 304 不锈钢板，境内料件改为 120000 元']){
  assert.deepEqual(edit(q,state),{},q);
  assert.equal(batchEdit(q),false,q);
}
for(const q of [correction,'把境内料件从 10 万改到 9 万','把本单境内采购由 100,000 元改成 90,000 元','把境内料件从10万元调整为9万元']){
  assert.equal(batchEdit(q),true,q);
  assert.equal(editIssue(q,state),'',q);
  assert.deepEqual(edit(q,state),{domestic:'90000'},q);
}
for(const s of [state,{...state,domestic:'0'},{...state,domestic:''}]){
  assert.deepEqual(edit(wrong,s),{});
  assert.match(editIssue(wrong,s),/核对/);
}
for(const q of ['把进口料件改为 -380000 元','把进口料件改为负38万元','把境内采购从10万元改成 -1 元','把进口料件改为 300000 元，境内料件改为 -10 元']){
  assert.deepEqual(edit(q,state),{},q);
  assert.match(editIssue(q,state),/负数/,q);
}
assert.deepEqual(edit('把进口料件改为 304 元',state),{imported:'304'});
assert.equal(batchEdit('把进口料件改为 304 元'),true);
for(const note of ['不含税','不含增值税','未含税']){
  const q='把境内采购料件改为9万元，'+note+'。';
  assert.equal(batchEdit(q),true,q);
  assert.deepEqual(edit(q,state),{domestic:'90000'},q);
}
const invoice='把境内采购料件改为11.3万元，含税13%，运保费已含。';
assert.equal(batchEdit(invoice),true);
assert.deepEqual(edit(invoice,state),{});
for(const mode of ['unknown','lines','draft-total']){
  const s={...state,quoteModes:JSON.stringify({imported:mode})};
  assert.match(editIssue('把进口料件改为 304 元',s),/核对/);
  assert.deepEqual(edit('把进口料件改为 304 元',s),{});
}
assert.deepEqual(edit('把进口料件改为 300000 元，境内料件改为 140000 元，内销价改为 800000 元',state),
  {imported:'300000',domestic:'140000',sale:'800000'});
assert.deepEqual(edit('把进口料件改为 300000 元，境内料件从十二万元改为九万元。',state),{});
assert.deepEqual(edit('把境内采购从0元改为10万元',{...state,domestic:'0'}),{domestic:'100000'});
assert.deepEqual(edit('把境内采购从0元改为10万元',{...state,domestic:''}),{});
assert.equal(edit('如果境内料件从十万元改为九万元，会怎样？',state),null);
assert.equal(edit('请把本票境内料件从十万元改为九万元。',{...state,story:'换单'}),null);
console.log('order correction ok');
