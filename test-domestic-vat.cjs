const assert=require('node:assert/strict');
const money=require('./batch-money.js');
const guide=require('./guide.js');
require('./order-context.js');
const edit={orderId:'test',story:'境内采购',acceptedStory:'境内采购'};
const reply='境内采购料件11.3万元含13%增值税，运保费已含。';
for(const suffix of ['含13%增值税','，含 13 ％ 增值税','，含税13%','（含税）','，价税合计','，含增值税','，其中含增值税','，增值税已含','，含13%','，增值税率13%','，包含13%增值税']){
  const input='境内采购料件11.3万元'+suffix;
  assert.match(money.entryIssue(input),/单据/,input);
  assert.deepEqual(guide.intakeAmounts(input),{},input);
  assert.deepEqual(global.HainanOrderContext.edit(input.replace('11.3','改为11.3'),edit),{},input);
}
for(const q of [reply,'境内采购料件 113,000 元，已含增值税13%，运费和保险费已含。',
                '把境内采购料件改为11.3万元，含税13%，运保费已含。',
                '本批国内材料１１３０００元含１３％增值税，已含运保费。']){
  assert.deepEqual(money.domesticDocument(q),{documentTotal:'113000',taxRate:'13',replace:q.startsWith('把')},q);
}
for(const q of ['如果'+reply, '请不要改'+reply, reply+'另付150元。',reply.replace('运保费','运费'),
                reply.replace('运保费已含','运费另付'),reply.replace('13%',''),reply.replace('13%','113%'),
                reply.replace('11.3万元','11.3万美元'),reply.replace('万元','万元/台'),reply.replace('境内','进口'),reply.replace('13%','1 3%'),
                reply.replace('已含','未含'),reply.replace('含13%增值税','不含增值税')]){
  assert.equal(money.domesticDocument(q),null,q);
}
assert.equal(money.entryIssue('境内采购料件10万元，不含增值税。'),'');
assert.deepEqual(guide.intakeAmounts('进口料件30万元，境内料件11.3万元，含13%增值税，内销价52万元。'),{imported:'300000',sale:'520000'});
assert.deepEqual(guide.intakeAmounts('境内料件10万元，不含税，内销价52万元，含13%增值税。'),{domestic:'100000'});
assert.deepEqual(global.HainanOrderContext.edit('把境内采购料件改为10万元，不含增值税。',edit),{domestic:'100000'});
console.log('境内含税单据与未税合计分开核对通过。');
