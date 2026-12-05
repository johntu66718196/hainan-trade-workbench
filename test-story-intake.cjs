'use strict';
const assert=require('node:assert/strict');
const {inspect,supplement}=require('./story-intake.js');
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
console.log(tested+' 个首页输入及 3 个追问已核对。');
