'use strict';
// 虚构报价和自核记录，不访问名录或真实订单。
const assert=require('node:assert/strict');
const calc=require('./engine.js');
const order={sale:'2000000',materials:[{kind:'import',amount:'1000000',rate:'5'}]};
const row={kind:'domestic',name:'虚构境内配件',amount:'565000',taxBasis:'gross',vatRate:'13',
  localAmount:'200000',batch:'测试批次',recognized:true,proof:'虚构认定码 TEST-033，模拟凭证 QA-033'};
function check(input,expected,deduction,net=500000){
  const line=calc.domesticLine(input);
  const t=calc.calculate({...order,materials:[...order.materials,input]}).tax;
  assert.equal(calc.formatValueAddedRate(t.rate,t.pass),expected,JSON.stringify(input));
  assert.equal(t.deducted,deduction);
  assert.equal(t.domesticPurchased,net);
  assert.equal(t.actualMaterial,net===null?null:1000000+net);
  assert.deepEqual(t.lines[1],line);
  assert.equal(line.counted,net===null?null:net-deduction);
  if(expected==='待核算')assert.deepEqual([t.pass,t.materialTotal],[null,null]);
  return line;
}
check(row,'53.85%',200000);
const dated={...order,id:'QA-033',company:'虚构公司',businessDate:'2026-12-10'};
const verified={...row,recognitionStamp:calc.domesticStamp(dated,row)};
const reading=(line,change={})=>calc.calculate({...dated,...change,materials:[...order.materials,line]}).tax;
for(const same of [{amount:'565000.00'},{localAmount:'200000.00'},{vatRate:'13.0'},{batch:' 测试批次 '},{registryStatus:'unknown'}]){
  assert.equal(reading({...verified,...same},{sale:'1900000'}).deducted,200000);
}
for(const changed of [{name:'另一个品项'},{proof:'另一份虚构凭证'},{batch:'新批号'},{amount:'678000'},
  {localAmount:'500000'},{vatRate:'9'},{taxBasis:'net'},{registryStatus:'notFound'}]){
  const line={...verified,...changed};
  const t=reading(line);
  assert.equal(t.deducted,0);
  assert.equal(t.lines[1].recognized,false);
  assert.match(t.lines[1].notice,/重新核对/);
  assert.deepEqual(calc.domesticLine(line,dated),t.lines[1]);
}
for(const change of [{businessDate:'2026-12-11'},{id:'另一虚构单'},{company:'另一企业'}]){
  assert.equal(reading(verified,change).deducted,0);
}
assert.equal(reading(row).deducted,200000,'历史自核记录没有核对快照，原数保留');
assert.equal(reading(verified).deducted,200000,'计算没有改写原自核勾选');
check({...row,localAmount:500000},'100.00%',500000);
for(const excess of ['500000.01','500001','600000','-1'])
  assert.ok(check({...row,localAmount:excess},'待核算',0).errors.localAmount);
for(const vatRate of ['',null,'未知','101','-1','13.0000001'])
  assert.ok(check({...row,vatRate},'待核算',0,null).errors.vatRate);
for(const taxBasis of ['unknown','',null,'bad'])
  assert.ok(check({...row,taxBasis},'待核算',0,null).errors.taxBasis);
check({...row,vatRate:0,amount:500000},'53.85%',200000);
check({...row,taxBasis:'net',amount:'500000'},'53.85%',200000);
check({...row,registryStatus:'notFound'},'53.85%',200000);
check({...row,proof:'名录查无。另附本批认定码 TEST-033'},'53.85%',200000);
for(const proof of ['','未查询到有效认定码','认定查无','查无认定','未找到','采购发票','只有海南采购发票','名录已匹配','名录查不到','无有效认定码','查无，不予扣除']){
  assert.ok(check({...row,proof,registryStatus:'matched'},'33.33%',0).notice);
}
check({...row,batch:''},'33.33%',0);
check({...row,recognized:false},'33.33%',0);
const crossing=(change={})=>reading({...row,...change},{sale:'1800000'});
for(const proof of ['仅占位，未取得认定码','认定码未取得','认定码已撤回','未取得本批认定码，待后补凭证',
  '名录已匹配，未取得本批认定码','认定码 X-23 已撤销','认定码暂未提供','过期凭证','已作废','待补认定材料',
  '认定码无效，但货款已付','名录查无，只有海南采购发票','实际未获认定，资料正在补办','仅有采购发票，暂无认定码',
  '认定码已失效；采购记录 A-12','本批不能扣除，凭证示例 QA-1','placeholder',{},true,
  '仅为示例，非真实凭证','纯测试数据，没有实际凭据','没有任何认定凭证','无实际认定材料','暂无任何有效凭证',
  '名录已命中','查到对应企业和品项','名录查到对应企业和品项','仅有名录记录','自述已匹配，未拿到认定码',
  '只有海南采购发票，其他凭证未收到','无认定码，已有电子认定凭证','电子认定凭证已失效，纸质件待补']){
  const t=crossing({proof});
  assert.deepEqual([t.rate,t.pass,t.deducted],[20,false,0],String(proof));
  assert.ok(t.lines[1].notice);
}
for(const batch of ['仅占位','占位','生产批号待补','批次未提供','暂无批号','未取得本批批号','N/A','???',{},false]){
  const t=crossing({batch});
  assert.deepEqual([t.rate,t.pass,t.deducted],[20,false,0],String(batch));
}
for(const change of [{proof:'查无名录记录。另附本批认定码 QA-033'},{proof:'名录未查询到，另有本批认定凭证 HN-03'},{batch:'A',proof:'demo receipt A'},{batch:'000028',proof:'TEST-ONLY 虚构批次凭证'}]){
  const t=crossing(change);
  assert.deepEqual([t.rate.toFixed(2),t.pass,t.deducted],['38.46',true,200000]);
}
for(const proof of ['本批未取得纸质原件，已有电子认定凭证','电子认定凭证 QA-E-03，尚未取得纸质件',
  '纸质件待补，电子认定凭证已取得，模拟流水 HN-100','已有电子认定凭证 QA-033，纸质件尚未取得']){
  assert.equal(crossing({proof}).deducted,200000,proof);
}
const legacy={kind:'domestic',amount:'500000'};
for(const old of [legacy,{...legacy,voyageAggregate:'domestic'},{...legacy,amount:'565000',vatRate:'13'}]){
  const before=JSON.stringify(old);
  assert.equal(check(old,'33.33%',0).legacy,true);
  assert.equal(JSON.stringify(old),before);
}
const other={kind:'domestic',taxBasis:'net',amount:'1000000'};
const many=calc.calculate({...order,materials:[...order.materials,other,{...row,localAmount:'500001'}]}).tax;
assert.deepEqual([many.rate,many.deducted,many.actualMaterial],[null,0,2500000]);
assert.equal(calc.domesticLine({...row,amount:'1.13',localAmount:'1.00'}).counted,0);
console.log('境内料件、含税换算、原值兼容、自核凭证和逐行上限通过');
