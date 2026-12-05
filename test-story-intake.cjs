'use strict';
const assert=require('node:assert/strict');
const {inspect,supplement,openingTurn}=require('./story-intake.js');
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
