'use strict';
const assert=require('node:assert/strict');
require('./order-context.js');
const ctx=global.HainanOrderContext;
const state={story:'测试',acceptedStory:'测试',orderId:'test',imported:'400000',domestic:'100000',sale:'700000'};
const data='进口料件是 30 万，境内料件 14 万，内销价 80 万';
const request=data+'，帮我填一下';
assert.deepEqual(ctx.edit(request,state),{imported:'300000',domestic:'140000',sale:'800000'});
for(const text of [data,'如果'+request,request+'？',data+'，不要帮我填一下',request.replace('14 万','-14 万'),
  request.replace('14 万','14 万美元'),request.replace('80 万','金额未定'),request.replace('30 万','304 不锈钢')]){
  assert.equal(Object.keys(ctx.edit(text,state)||{}).length,0,text);
}
assert.match(ctx.editIssue(request,{...state,quoteModes:'{"sale":"lines"}'}),/单据|核对/);
console.log('PASS explicit batch edits');
