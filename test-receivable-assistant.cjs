'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {assess,letter,answer} = require('./export-receivable.js');
const {merge} = require('./desk-merge.js');

const record=Object.freeze({currency:'EUR',total:'12000',ref:'TX-027-019',basis:'acceptance',
  date:'2027-03-20',days:'45',asOf:'2027-05-10',advance:'2400',later:'3000'});
const read=()=>({ok:true,record});
test('询价与到账分开，未成交不引入草稿预付',()=>{
  assert.equal(answer('预付20%够周转吗？',()=>assert.fail('不应读取回款')),'');
  assert.match(answer('尾款逾期了吗？',()=>({ok:true})),/还没有.*实收.*不能代替到账/);
  assert.equal(answer('尾款逾期了吗？',()=>({ok:false,error:'请重读'})),'请重读');
});
test('已存、未存覆盖失配、新来款都不相加猜测',()=>{
  const saved=answer('这单应收还差多少，怎么算的？',read);
  for(const part of ['最近保存','EUR 6,600.00','EUR 12,000.00','2400','3000','2027-03-20 验收','45 个自然日','2027-05-04','逾期 6 天'])
    assert.ok(saved.includes(part),part+' / '+saved);
  const review=answer('尾款到账了吗',()=>({ok:true,local:true,record:{...record,later:'3150.50'}}));
  assert.match(review,/尚未保存.*6,449\.50/);
  assert.doesNotMatch(review,/6,600/);
  assert.match(answer('又收到3000，尾款还欠多少？',read),/6,600\.00.*是否已经包含/);
  assert.match(answer('尾款到账了吗',()=>({ok:true,local:true,record:{...record,later:''}})),/其他实收/);
  assert.equal(read().record.later,'3000');
});
test('电话与账号不能作为参考号进入任一语言的客户对账单',()=>{
  for(const ref of ['Tel. 000-00000000','电话 000-00000000','Bank 00000000000','账号00000000000','０００００００００００']){
    assert.equal(assess({...record,ref}).need,'ref');
    for(const lang of ['zh','en'])assert.ok(!letter({...record,ref},lang),ref);
  }
});
const book=(ar={},extra={})=>({active:'A',version:'1',orders:[
  {id:'A',exportReceivable:{...record,...ar},...extra},{id:'B',exportReceivable:{...record,ref:'TX-027-020'}}]});
test('同号对账整份冲突，不能在专业台拼接两份日期与金额',()=>{
  const base=book(),a=book({later:'4000'}),b=book({asOf:'2027-05-11'});
  for(const args of [[a,b],[b,a]]){
    const result=merge(base,...args);
    assert.equal(result.book,null);
    assert.match(result.error,/回款记录/);
  }
  assert.deepEqual(merge(base,a,book({}, {exportQuote:{qty:'901'}})).book,book({later:'4000'},{exportQuote:{qty:'901'}}));
  assert.deepEqual(merge(base,b,b).book,b);
  const other=book();
  other.orders[1].exportReceivable.later='3970';
  const combined=merge(base,a,other);
  assert.equal(combined.book.orders[0].exportReceivable.later,'4000');
  assert.deepEqual(combined.book.orders[1],other.orders[1]);
  assert.deepEqual(base,book());
});
