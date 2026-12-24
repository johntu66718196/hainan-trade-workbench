'use strict';
const assert=require('node:assert/strict');
const guide=require('./guide.js');
const route={hLogistics:'170000',compareMode:'mainland'};
const order={id:'TEST',route};
const refused=[
 '不要把海南方案的物流费改成18万元。','不用把海南的物流费调成18万元','禁止将海南物流改为18万元','取消海南物流费18万元的修改','海南物流费改成18万元吗','先别改，海南物流18万','海南物流费18万元可以吗？','我只想看看海南运费18万元会怎样','询问海南物流费18万元是否合理','如果把海南物流费改成18万元会怎样','海南物流费不是17万元而是18万元','海南物流费在现有15万元基础上增加2万元','海南物流费再加2万元','暂缓把海南物流费调整到18万元','海南物流费是18万元，不用修改','海南物流费18万元是假设','海南运费18万还没确认','“海南物流费18万元”只是例子','海南运费18万，保持原样','海南运费18万要不要改','海南物流费18万元行不行','撤回将海南物流费改为18万元','海南物流费先不要按18万元执行','海南物流费比昨天贵2万'
];
refused.push('海南物流费加2万元','海南物流费减两万元','海南方案物流费涨了800元','海南加工这批物流费多了2万元',
 '我在想海南物流费要调到18万元','海南方案物流费18万元（仅询价）','能把海南物流费改到18万元嘛',
 '请问海南方案的物流费改为18万元行吗','海南运费18万合适吗','把海南加工这批运费加上三万元','海南加工物流费下调1万元');
for(const text of refused){
  const r=guide.parseCostEdit(text,order);
  assert.ok(!r.key && !r.needsSide,text);
}
const blank={...order,route:{...route,hLogistics:'150000'}};
const positive='海南加工这批物流费总额17万元';
for(const text of ['海南加工这批不锈钢的物流费总额17万元','海南方案发往贵州物流费17万元','海南物流费总额不含税17万元']){
  const positivePreview=guide.parseCostEdit(text,blank);
  assert.deepEqual([positivePreview.key,positivePreview.value],['hLogistics','170000'],text);
}
const p=guide.parseCostEdit(positive,blank);
assert.deepEqual([p.key,p.before,p.value],['hLogistics','150000','170000']);
const changed=guide.applyCostEdit(blank,p);
assert.equal(changed.ok,true);
assert.equal(changed.order.route.hLogistics,'170000');
assert.equal(blank.route.hLogistics,'150000');
assert.equal(guide.applyCostEdit(order,p).ok,false);
assert.equal(guide.applyCostEdit({...blank,id:'second'},p).ok,false);
const financial={baseCost:2050000,hCost:1850000,costSaving:200000,dutySaving:200000};
assert.match(guide.complianceLimit(financial),/^\*\*新增合规费 200,000 元时持平。/);
assert.match(guide.complianceLimit({...financial,hCost:2050000,costSaving:0}),/^\*\*目前持平。/);
assert.match(guide.complianceLimit({...financial,hCost:2050001,costSaving:-1}),/^\*\*海南方案已经多花 1 元。/);
assert.equal(guide.complianceLimit({...financial,costSaving:null}),'');
const consult=(q,fig=financial)=>guide.complianceQuestion(q,fig);
assert.equal(consult('这笔订单能节省多少？如果追加合规成本，增加到多少元两种方案持平，超过多少就不划算？请给出算式和还需要核实的条件。'),null);
for(const [question,want] of [
 ['本批新增合规费20万元还能省吗？',/持平/],
 ['其他成本不变，如果额外合规费为200001元，本批比现行多花还是少花？',/多花 1 元/],
 ['海南另加合规费200,000.01元，省多少钱？',/多花 0\.01 元/],
 ['新增合规费用199999.99元还省多少？',/净省 0\.01 元/],
 ['额外合规费二十万元，还能省多少？',/持平/],
 ['本批再加合规成本0元差多少？',/净省 200,000 元/]
]){
  const r=consult(question);
  assert.match(r.answer,want);
  assert.match(r.answer,/1,850,000 元/);
  assert.match(r.answer,/2,050,000 元/);
}
const independent=consult('这是另一笔独立假设，不用本单。现行总成本60万元，海南方案50万元，另加合规费9万元，这批比现行多花还是少花？');
assert.ok(independent.independent);
assert.match(independent.answer,/净省 10,000 元/);
assert.doesNotMatch(independent.answer,/1,850,000|2,050,000/);
assert.match(consult('20万元是节税额还是净改善？').answer,/恰好相等/);
assert.match(consult('20万元是节税额还是净改善？',{...financial,dutySaving:230000}).answer,/30,000 元/);
assert.doesNotMatch(consult('20万元是节税额还是净改善？',{...financial,dutySaving:null}).answer,/恰好相等/);
for (const [q,want] of [
 ['其他成本不变，如果现行做法额外合规费为200001元，海南方案比现行多花还是少花？',/海南方案.*净省 400,001 元/],
 ['其他成本不变，现行方案本批新增合规费20万元，海南方案能省多少？',/海南方案.*净省 400,000 元/],
 ['本批按现行方案新增合规费0.01元，海南还能省吗？',/海南方案.*净省 200,000.01 元/],
 ['现行总成本比海南方案高，如果海南方案新增合规费20万元，能省多少？',/持平/],
 ['海南方案新增合规费2万元已经算进其他成本了，本批还能省吗？',/不要重复/],
 ['海南方案新增合规费20万元已包含在其他成本里，本批还能省吗？',/不要重复/],
 ['海南方案新增合规费2万元未包含在其他成本里，本批还能省多少？',/净省 180,000 元/],
 ['海南方案新增合规费2万元已在原报价中，本批还能省多少？',/不要重复/],
 ['海南方案本批新增合规费2万元由我方全额承担，本批还能省多少？',/净省 180,000 元/],
 ['海南方案本批新增合规费2万元，客户全额报销，最终净省多少？',/请明确/],
 ['海南方案每次新增合规费20万元，每批发生多次，目前这批还能省吗？',/请明确/],
 ['海南方案新增合规费20万元是全年总数，本批还能省吗？',/请明确/],
 ['海南方案新增合规费2万元尚未计入其他费用，本批还省多少？',/净省 180,000 元/],
 ['海南方案新增合规费2万元原来已经在本批其他费用里面了，本批还能省多少？',/不要重复/],
 ['两边都要新增合规费20万元，本批省多少？',/请明确/],
 ['新增合规费每月20万元，本批能省吗？',/请明确/],
 ['新增合规费20万元由现行方案承担，还能省多少？',/请明确/]
]) assert.match(consult(q).answer,want,q);
for(const q of ['合规费用每件20元，还省多少？','新增合规费300美元，能省吗？','新增合规费是3万到4万元，划算吗？',
 '独立假设增加合规成本3万元，多花多少？','新增合规费-3万元，能省吗？','现行方案新增合规费20万元，还省吗？',
 '本单合规费已经包括20万元，还省吗？','新增合规费20万元或22万元，划算吗？']){
  assert.doesNotMatch(consult(q)?.answer||'',/＝|1,850,000|2,050,000/,q);
}
for(const q of ['海南加工这批物流费总额17万元','合规成本的发票怎么开？','把海南方案的其他费用改为20万'])assert.equal(consult(q),null);
console.log('合规费用临界点、关税差与净改善、独立试算和不确定口径保护通过');
console.log('非修改意图',refused.length,'条；预览、确认、旧值、新编号通过');
