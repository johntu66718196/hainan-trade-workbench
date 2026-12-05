'use strict';
const assert=require('node:assert/strict');
const {inspect,supplement,openingTurn,asksToFillEstimate}=require('./story-intake.js');
assert.equal(asksToFillEstimate('毛料切削要损耗几公斤，按实际折算填上'),true);
assert.equal(asksToFillEstimate('包装费还不清楚，请帮我填到报价里'),true);
assert.equal(asksToFillEstimate('把已实际支付的包装费 1280 元填入表格'),false);
const cases=[
  ['ready',[
    '进口阀门','把阀门从海南卖到内地','我想进口泵，到海南组装，再卖到深圳',
    '进口316L阀体，在海南组装成球阀销往内地','316L阀体在海南热处理',
    '进口光源模组到海南，成品还没确定。','我想在海南生产风扇，卖到成都。',
    '我们进口气象站，在海南组装成天气预报设备','进口显微镜用来研究核酸',
    'We import valve parts, assemble in Hainan and sell to mainland China.','We import 3D printers.','import 100 steel valves',
    '阀门。卖到内地','从德国进口阀门，在海南组装','海南制作漆器，再卖到岛内。','卖到广东的泵',
    ...require('./industry-cases.json').cases.map(c=>c.story)
  ]],
  ['plan',['阀门','陶瓷茶杯','光源模组','titanium blanks','货物是钠离子电池']],
  ['goods',['进口','在海南加工，卖到内地','从德国进口，在海南加工，最后销往广东','帮我进口一些货物，我想销售到内地','阀门制造有限公司','DN50','848180','HS 848180','500万元','11231','１１２３１']],
  ['blocked',['！！！！','zzzzzzz','asdfghjkl','进口asdfghjkl','今天天气很好','我是学生，想在海南做作业','我要买机票去海南看海','帮我查进口关税政策','我想知道要交多少进口税','没想好要在海南做什么','海南天气如何？','海南进口？？？','hi','   ','我打算进口一点东西，然后卖到内地。','帮我评估一下加工增值免关税','怎么做海南免税，能免税吗','我想进口的东西不清楚，还能免吗','进口一个亿','组装测试后销往佛山','谢谢你']]
];
let tested=0;
for(const [want,stories] of cases)for(const story of stories){
  const result=inspect(story);
  if(want==='ready')assert.equal(result.kind,'ready',story);
  else if(want==='blocked')assert.notEqual(result.kind,'ready',story);
  else assert.equal(result.need,want,story);
  tested++;
}
assert.equal(supplement('阀门','内地'),'阀门。卖到内地');
assert.equal(inspect(supplement('卖到内地','减速机')).kind,'ready');
assert.equal(supplement('11231','叶轮'),'叶轮');
// 只说“做生意、做贸易、做进出口”，没有说做什么货，不能放行。
for(const vague of ['我想做点进出口生意','我想做进口生意','想做点贸易','我们想做外贸业务','想做点买卖'])
  assert.deepEqual([vague,inspect(vague).kind,inspect(vague).need],[vague,'partial','goods']);
assert.equal(inspect('进口巴西咖啡生豆，在海南烘焙成咖啡熟豆，再卖到浙江').kind,'ready');
assert.equal(inspect('我想做咖啡进口生意').kind,'ready','说了货物就放行');
console.log(tested+' 个首页输入及 3 个追问已核对。');

for(const [question,word] of [
  ['这些样例和练习题有什么用？','模拟生意'],
  ['选个案例试算有什么用？','选个案例试算'],
  ['换个案例这个按钮是做什么的？','首页和后面各页'],
  ['直接核对能否免税是做什么的？','直接核对能否免税'],
  ['先算走海南能多赚多少是做什么的？','先算走海南能多赚多少'],
  ['点测算这笔业务以后会发生什么？','成本'],
  ['能不能帮我填','这批货叫什么'],
  ['不太懂怎么写','这批货叫什么'],
  ['这两个入口，示例和练习题、开始试算，各自做什么？','成本']
]){
  const answer=openingTurn(question);
  assert.equal(answer.draft,undefined,question);
  assert.ok(answer.answer.includes(word),question);
}
for(const question of ['进口红宝石能不能免税？','是不是把生物反应器卖到成都就能免税？','假如我在海南装配潜水泵，再卖到南京，怎么报价？','帮我查买减压阀的公司']){
  assert.equal(openingTurn(question,'已填的业务',true)?.draft,undefined,question);
}
const first=openingTurn('能帮我填一下吗？我们在海南加工，卖到广州');
assert.equal(first.draft,'我们在海南加工，卖到广州');
assert.equal(first.answer.split('？').length-1,1);
const named=openingTurn('真空传感器',first.draft,true);
assert.equal(named.draft,'我们在海南加工，卖到广州。真空传感器');
assert.equal(inspect(named.draft).kind,'ready');
assert.equal(openingTurn('请把目的地改为厦门',named.draft).draft,'我们在海南加工，卖到厦门。真空传感器');
assert.equal(openingTurn('能不能帮我填加工卖到广州').draft,'加工卖到广州');
assert.equal(openingTurn('我进口光纤探头，你能帮我填吗？').draft,'我进口光纤探头');
for(const text of ['帮我填一下，进口显微镜能免税吗？','试算按钮是做什么的？'])assert.notEqual(inspect(text).kind,'ready',text);

// Identical goods and trade verbs can occur in a research request, a quotation, or an owner's statement.
for(const text of [
  '我想查德国压力表的进口要求','帮我看看进口泵芯的税率','这个案例里写的是锂电池，跟我司无关',
  '麻烦核对进口红外探头所需的许可证','查一下球轴承，在海南加工，然后卖到南京',
  '他们说光模块在海南组装','我们不进口卡尺','明白了','「灭菌袋」','不是我们公司的产品',
]){
  assert.equal(openingTurn(text,'',true)?.draft,undefined,text);
}
for(const text of ['我们准备从德国进口压力表','铂电阻在海南装配成温度探头','进口泵芯','我司生产锂电池','我们进口“微型泵”','光学传感器']){
  assert.equal(openingTurn(text,'',true).draft,text,text);
}
const tender='公告原话。\n我方安排待补。';
for(const text of ['样例和练习题做什么','我能自己测吗','能不能帮我填','请把销售去向改成广州'])
  assert.equal(openingTurn(text,tender,false,{project:true}).draft,undefined,text);
assert.equal(openingTurn('帮我填，我们从厦门发货',tender,false,{project:true}).draft,tender+'\n我方补充：我们从厦门发货');

const {guideIntent,guidedFacts}=require('./story-intake.js');
assert.match(openingTurn('点先算走海南能多赚多少会怎样？','',false,{example:true}).answer,/进入案例第二页/);
for(const command of ['带我一步一步算','你可以直接帮我填好吗？','麻烦按刚才说的一步一步测算','帮我填表，进口巧克力到海南分装']){
  assert.equal(guideIntent(command),'start',command);
}
for(const text of ['能免税吗？','开始试算按钮有什么用？','我想知道怎么一步一步算','不要帮我填好','能不能帮我找填表指南？']){
  assert.notEqual(guideIntent(text),'start',text);
}
const {statedProcessDetail}=require('./story-intake.js');
for(const [text,detail] of [
  ['实际工序是车削、滚丝，然后逐批检测成品','车削、滚丝，然后逐批检测成品'],
  ['我们厂的工艺为激光刻蚀、显影','激光刻蚀、显影'],
  ['本批加工步骤：预浸润，然后冷固化。','预浸润，然后冷固化'],
  ['实际工序是车削吗',''],['工序不是滚丝',''],['实际工序是客户说的车削',''],
  ['听说他们的实际工序是车削',''],['实际工序是如果达标就滚丝',''],['实际工序是还没确定',''],
]) assert.equal(statedProcessDetail(text),detail,text);
const pump='我刚好是做泵的，假如把泵从海南卖到内地怎么样？';
assert.deepEqual(guidedFacts('带我一步一步算',[pump]),{story:'拟把泵从海南卖到内地',product:'泵'});
assert.deepEqual(guidedFacts('直接帮我填好',['我是做滤芯的，假如把滤芯从海南销往广州如何？']),{story:'拟把滤芯从海南销往广州',product:'滤芯'});
assert.deepEqual(guidedFacts('带我一步步算',['我是做泵的，如果在海南生产然后卖到内地，能省多少钱？']),{story:'泵，拟在海南生产然后卖到内地',product:'泵'});
assert.deepEqual(guidedFacts('带我一步步算',['我们是做风机的','如果把它从海南卖到内地怎么样？']),{story:'拟把风机从海南卖到内地',product:'风机'});
assert.equal(guidedFacts('带我一步步算',['我们是做风机的','如果把轴承从海南卖到内地怎么样？']),null);
assert.equal(guidedFacts('直接帮我填好',['公告里写着进口滤芯，从海南卖到广州','我举个例子，如果把泵从海南卖到北京怎么样？']),null);
assert.equal(guidedFacts('直接帮我填好',['想查进口泵的税率']),null);
assert.equal(guidedFacts('直接帮我填好',['我是做风机的，假如把水泵从海南卖到内地怎么样？']),null);
assert.equal(guidedFacts('直接帮我填好',['我准备进口芒果，在海南烘干后卖到杭州']).story,'我准备进口芒果，在海南烘干后卖到杭州');
const materialTurn='原料钛合金棒材是从境外进口的，运到海南岛内加工成紧固件再卖到内地，你按加工增值这个路子帮我把信息填进去。';
require('./guide.js');
const firstTurn='我是海南一家加工厂，做的产品是航空级钛合金紧固件，成品销往内地市场，先帮我判断一下这种情况走什么政策最合适。';
assert.equal(guidedFacts('带我一步步算',['我们厂做钛合金紧固件，从境外进口棒材，在海南生产成品再卖到内地']).product,'钛合金紧固件');
assert.equal(guidedFacts('带我一步步算',['进口棒材，在海南生产成品再卖到内地']).product,'');
assert.equal(guidedFacts('带我一步步算',['我们做成品，从境外进口棒材，在海南做成品再卖到内地']).product,'');
assert.equal(guideIntent(materialTurn),'start');
assert.deepEqual(guidedFacts(materialTurn,[firstTurn]),{
  story:'原料钛合金棒材是从境外进口的，运到海南岛内加工成紧固件再卖到内地',
  product:'航空级钛合金紧固件',material:'钛合金棒材'
});
assert.deepEqual(guidedFacts('进口玻璃管，在海南加工成滤芯后卖到内地，请你把这些资料录入表里。',[firstTurn]),{
  story:'进口玻璃管，在海南加工成滤芯后卖到内地',product:'滤芯'
});
for(const prompt of ['能核对已经填写的内容吗？','最后帮我把已填的内容过一遍，重点核对增值率算得对不对。','刚才表里填了哪些内容？'])assert.equal(guideIntent(prompt),'review');
for(const prompt of ['帮我看看另一笔订单已填的内容','告诉我核对已填内容的按钮有什么用','假如我填了这些，你会核对已填内容吗？'])assert.notEqual(guideIntent(prompt),'review');
