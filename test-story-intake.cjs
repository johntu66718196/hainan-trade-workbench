'use strict';
const assert=require('node:assert/strict');
const {inspect,supplement,openingTurn,asksToFillEstimate}=require('./story-intake.js');
assert.equal(asksToFillEstimate('毛料切削要损耗几公斤，按实际折算填上'),true);
assert.equal(asksToFillEstimate('包装费还不清楚，请帮我填到报价里'),true);
assert.equal(asksToFillEstimate('把已实际支付的包装费 1280 元填入表格'),false);
{
  const intake=require('./story-intake.js');
  const purchase='从日本进口6205-2RS密封轴承1200个，交到海口工厂，每个十二元。';
  for(const sentence of [purchase,purchase.replace('交到','送到'),purchase.replace('交到','交货到'),purchase.replace('海口','海口市')]){
    const {line,flow}=intake.recommendLine(sentence);
    assert.deepEqual([line,flow],['import',''],sentence);
  }
  assert.equal(intake.recommendLine(purchase+'成品卖到广东。').flow,'mainland');
  assert.equal(intake.recommendLine('我们生产压力表，成品交到海口工厂。').flow,'island');
  assert.equal(intake.recommendLine('我们生产压力表，成品交到广东工厂。').flow,'mainland');
}
{
  const {guidedFacts}=require('./story-intake.js');
  const original='从德国进口机芯，在海南组装压力表，成品直接出口新加坡。';
  const unresolved=original+'客户要100件吗？';
  const applied=[];
  function check(source,draft){
    applied.push(source);
    return source.includes('100件')&&!draft.includes('100件');
  }
  for(const [q,history] of [['帮我填表，'+unresolved,[]],['帮我填表',[original,unresolved]]]){
    applied.length=0;
    assert.deepEqual(guidedFacts(q,history,check),{needsConfirmation:true});
    assert.equal(applied.some(line=>line.includes('100件')),true);
  }
  const other=guidedFacts('帮我填表',[unresolved,original],check);
  assert.ok(other.story.includes('成品直接出口新加坡'));
  const clear=guidedFacts('帮我填表，'+original+'客户要100件。',[],check);
  assert.ok(clear.story.includes('客户要100件'));
}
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
  ['直接核对能否免税是做什么的？','逐项核对发运资料'],
  ['先算走海南能多赚多少是做什么的？','出海路线'],
  ['逐项核对发运资料会看什么？','发运资料'],
  ['查看本单出海路线有什么用？','出海路线'],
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
assert.doesNotMatch(named.answer,/直接核对能否免税|先算走海南能多赚多少/);
assert.doesNotMatch(openingTurn('我能自己测吗？').answer,/先算走海南能多赚多少/);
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

const {recommendLine}=require('./story-intake.js');
const lineCases=[
  ['我们从广东采购包装好的咖啡成品，经海南发到新加坡，把产品卖到海外','export','export','transit'],
  ['进口越南生豆，在海南烘焙成咖啡熟豆，成品卖到新加坡','export','export','processing'],
  ['越南生豆在海南烘焙，成品卖往新加坡','export','export','processing'],
  ['从内地采购成品茶叶，经海南装船发往马来西亚','export','export','transit'],
  ['从境外进口料件，在海南组装后把成品卖到广东','import','mainland','unknown'],
  ['进口巧克力原料，只在海南岛内销售','','island','unknown'],
  ['进口阀门配件，成品只在海口销售','','island','unknown'],
  ['进口阀门配件，成品只卖给海口客户','','','unknown'],
  ['进口咖啡生豆运到海南，在海南烘焙','','','unknown'],
  ['想先核对咖啡生豆的进口手续','import','','unknown'],
  ['从日本进口6205-2RS密封轴承1200套，送到海口工厂收货区，确认订单后20天内验收。只想向供应商补询，暂时还没有报价。','import','','unknown'],
  ['从日本进口6205-2RS密封轴承1200套，送到海口工厂收货区，确认订单后20天内验收。在海南组装成水泵，成品卖到广东。我有两张人民币到仓价，今天想知道哪家划算。','import','mainland','unknown'],
  ['从国外进口钢带，送到海口工厂收货区，成品在海南岛内销售','','island','unknown'],
  ['从国外进口钢带，送到海口工厂收货区，成品销往海外','export','export','unknown'],
  ['进口茶叶，成品送到海口工厂收货区','','island','unknown'],
  ['想先了解咖啡成品的出口报关手续','export','','unknown'],
  ['泵在海南组装，成品销往海外','export','export','unknown'],
  ['泵不出口，只卖到广东','import','mainland','unknown'],
  ['不在内地销售咖啡，成品出口新加坡','export','export','unknown'],
  ['咖啡不出口，销售地还没定','','','unknown'],
  ['咖啡还没决定出口还是内销','','','unknown'],
  ['咖啡一半卖到深圳，一半卖到新加坡','','','unknown'],
  ['准备把咖啡卖到广东和新加坡','','','unknown'],
  ['咖啡卖到国内外市场','','','unknown'],
  ['如果把咖啡卖到新加坡，费用是多少？','','','unknown'],
  ['公告里写着咖啡销往新加坡','','','unknown'],
  ['咖啡原来准备卖到内地，出口计划也在考虑','','','unknown'],
  ['咖啡准备发到海外，后来取消了','','','unknown'],
  ['咖啡从新加坡采购，运到海南烘焙，成品未确定去向','','','unknown'],
  ['成品卖到新加坡，在海南不加工，是否用进口料件还不清楚','export','export','unknown'],
  ['一部分咖啡内销，一部分出口','','','unknown'],
  ['产品面向海外市场和内地市场','','','unknown'],
  ['本票卖到广东，下一批才出口','','','unknown'],
  ['我想做出口，暂无销售去向','export','','unknown'],
  ['咖啡客户还没定，想先核对进口手续','import','','unknown'],
  ['我想出口一批咖啡豆','export','export','unknown'],
  ['咖啡从海南发到海外，目的国税率还没确定','export','export','unknown'],
  ['越方把原料出口到海南，在海南组装成水泵，成品销往内地','import','mainland','unknown'],
  ['咖啡在海南制作，海外销售','export','export','unknown'],
  ['内地成品从海南发到新加坡','export','export','transit'],
  ['我们从海南发到广东的是原料，成品只在岛内销售','','island','unknown'],
  ['我想看看出口退税如何办理','export','','unknown'],
  ['咖啡卖到内地，假如改卖海外能免税吗？','','','unknown'],
  ['成品从海南运到上海港，随后出口到韩国','export','export','unknown'],
  ['海南发往广东港口，转船去日本，成品卖到日本','export','export','unknown'],
  ['采购泵从海南运到上海港转运，后续去向未定','','','unknown'],
  ['咖啡有一部分在内地卖，另一部分准备卖海外','','','unknown'],
  ['咖啡暂时只打算先运到上海保税仓中转','','','unknown'],
  ['咖啡运到上海铁路货站等转车','','','unknown'],
  ['把冻鱼送到深圳国际机场候机','','','unknown'],
  ['成品发到新加坡港口仓库，等货代通知','','','unknown'],
  ['本批从海南运往上海保税区仓库，再发到越南，成品卖给越南客户','export','export','unknown'],
  ['咖啡样品先发到新加坡，成品去向还没有确定','','','unknown'],
  ['咖啡样品发往日本，成品卖到广州','import','mainland','unknown'],
  ['样机准备先出口，批量成品尚未决定去向','','','unknown'],
  ['咖啡计划一半卖给广州客户，另一半由新加坡买家采购','','','unknown'],
  ['泵分两批，首批卖到内地，其余由境外客户自提','','','unknown'],
  ['咖啡卖到内地的方案还在讨论','','','unknown'],
  ['我们正考虑把咖啡发到日本','','','unknown'],
  ['想把咖啡卖到新加坡，但没谈妥','','','unknown'],
  ['进口咖啡，还有材料卖到广东，成品还没有确定去向','','','unknown'],
  ['海南生产的咖啡发到上海铁路中转，货代还在排下一程','','','unknown'],
  ['本批咖啡一半卖给广州客户。另一半由新加坡买家采购','','','unknown'],
  ['从越南进口咖啡生豆，在海南烘焙成咖啡豆，成品直接出口新加坡','export','export','processing'],
  ['从广东采购已经包装好的咖啡豆成品，从海南直接出口新加坡，不在海南加工','export','export','transit'],
  ['这批咖啡豆成品从海南直接出口新加坡，货源和生产安排暂未确定','export','export','unknown'],
  ['咖啡成品出口新加坡，目的地的运费还没定','export','export','unknown'],
  ['咖啡成品出口新加坡，目前还不确定货源及加工工序','export','export','unknown'],
  ['咖啡从海南发到海外，工序与成品去向同时未定','','','unknown'],
  ['咖啡从海南发到海外，原料与目的地暂未确定','','','unknown'],
  ['咖啡从海南发到海外，货源和最终销售市场都未确定','','','unknown'],
  ['咖啡从海南发到海外，目的地和运费还没有定','','','unknown'],
  ['','','','unknown']
];
for(const [story,line,flow,kind] of lineCases){
  const rec=recommendLine(story);
  assert.deepEqual([rec.line,rec.flow,rec.kind],[line,flow,kind],story);
  assert.ok(typeof rec.reason==='string' && rec.reason.trim(),story);
}
console.log(lineCases.length+' 个首页主线建议与成品去向用例已核对。');

// Only a destination for this batch can select its route. A trading party, a sample
// address and a forwarder's stop may each legitimately be in another jurisdiction.
for(const [description,flow] of [
  ['成品卖给新加坡客户，实际收货地址是广东省广州市，本批货物不出境','mainland'],
  ['成品卖给新加坡客户，实际收货地址是海口，整批货物不出岛','island'],
  ['成品卖给广东客户，最终收货地址是新加坡，本批货物由我们负责从海南运出境','export'],
  ['由境外客户代付，成品在广州交货','mainland'],
  ['新加坡公司下单，成品海口交货','island'],
  ['成品由广东买方付款，货物由我们发货至新加坡','export'],
  ['成品先经香港中转，最终收货地址是广州','mainland'],
  ['成品先送到深圳中转，再送到海口交货','island'],
  ['合同买方在广州，成品由买家在海南自提','island'],
  ['成品只卖给内地经销商',''],
  ['本批成品的买方注册地是新加坡',''],
  ['本批货款由新加坡公司代付',''],
  ['原料收货地址是广州，成品卖给新加坡客户',''],
  ['样品的最终收货地点是海口，成品最终收货地址是广州','mainland'],
  ['成品的最终收货地址是海口，成品的最终收货地址是新加坡',''],
  ['成品的最终收货地址是广州，合同又写成品在深圳交货',''],
  ['成品最终收货地址是广州和新加坡',''],
  ['本批成品实际交货地是广州，货物不出岛',''],
  ['本批成品实际交货地是新加坡，货物不出境',''],
  ['成品实际交货地是广州，本批成品直接出口',''],
  ['成品实际交货地是海口，由海外买家付款','island'],
  ['只知道买方在境外，交货地址还没确定',''],
  ['成品最终收货地址不是新加坡，买方是新加坡公司',''],
  ['本批成品实际收货地址是国内',''],
  ['本批成品最终收货地址是广州，原料收货地址还没确定','mainland'],
  ['成品收货地址是广州，付款人还没确定','mainland'],
  ['成品送到海口做包装，最后发往新加坡','export'],
  ['成品卖到广州，只是货款由新加坡公司汇出','mainland'],
  ['成品最终收货地址写的是海口，是否享惠还不清楚','island'],
  ['原料来自越南，实际收货地址是海口，成品只卖给新加坡买方',''],
  ['成品运到海口加工后卖到广州','mainland'],
  ['成品在广州港中转后交到海口','island'],
  ['成品先送到广州，然后中转到新加坡，最终在新加坡交货','export'],
  ['成品实际交货地址是新加坡港口仓库，仅作中转，最终在广州交货','mainland'],
  ['本批实际交货地点是广东省广州市和新加坡',''],
  ['成品最终在海南交货，实际收货地址是海口','island'],
  ['最终收货地址是海口，买方注册地还没确定','island'],
  ['成品交货地是广州，原产地不确定','mainland'],
  ['成品在海口交给境外买家，买家提货后自行运往广州','island'],
  ['本批货送到广东买家在新加坡的仓库','export'],
  ['成品送到新加坡客户在广州的仓库','mainland'],
  ['成品在广州交货，买家随后自行转运到新加坡','mainland'],
  ['成品在广州交货，买方是否负责出口报关尚未确定','mainland'],
  ['不出境，还不知道本批成品最终交货地点',''],
  ['原料地址是海口，成品最终交货地是一个尚未收录的地点',''],
  ['成品卖给广东客户，预计可能在广州交货',''],
  ['成品未确认交货地址，客户希望新加坡交货',''],
  ['本批交货地址待确认，买方倾向在新加坡交货',''],
  ['成品在海口交货，由境外买家安排海运发往新加坡','island'],
  ['交货地点是海口，买方会自行运到广东','island'],
  ['货物由我们送到三亚给新加坡客户','island'],
  ['新加坡客户希望在广州交货',''],
  ['成品实际收货地址是广州，最终收货地址是伦敦',''],
  ['成品实际收货地址是广州，交货地址不是广州',''],
  ['交货地点并非海口，成品最终在海口交货',''],
  ['成品送到广州，实际收货地址不是广州',''],
  ['成品实际收货地址是广州，交货地址不是深圳','mainland'],
  ['成品实际收货地址是国内，成品在广州交货','mainland'],
  ['成品在海口交货，实际交货地址不是海南',''],
  ['成品收货地在英国伦敦，最后送往英国','export'],
  ['成品最终收货地址是伦敦，本批成品从海南直接出口','export'],
  ['成品实际收货地址是广州，原料收货地址是伦敦','mainland'],
]){
  const rec=recommendLine('从越南进口咖啡生豆，在海南烘焙。'+description);
  assert.deepEqual([rec.flow,rec.line],[flow,({mainland:'import',export:'export'})[flow]||''],description);
}

for (const [story,line] of [
  ['想先核对咖啡生豆的进口手续','import'],
  ['想先了解咖啡成品的出口报关手续','export'],
]){
  assert.equal(inspect(story).kind,'ready',story);
  assert.deepEqual([recommendLine(story).line,recommendLine(story).flow],[line,''],story);
}
for (const bare of ['想先核对进口手续','想先了解成品的出口报关手续','只想了解进出口政策','这个口岸的进口手续','只想看看自贸港的出口政策']){
  assert.notEqual(inspect(bare).kind,'ready',bare);
}

// 首页空白时直接对同一助手说原话，不加代填口令。
const {test}=require('node:test');
const {suggest}=require('./trade-fact-hints.js');
const {proposal}=require('./trade-step-fill.js');
const factory='从德国进口机芯，在海南组装压力表，成品直接出口新加坡。客户要 100 件，20 天内交到裕廊仓，要求我们按每件 120 美元成交。';
const purchase='从日本进口6205-2RS密封轴承1200套，送到海口工厂收货区，确认订单后20天内验收。';
for(const [question,line,flow,steps] of [
  [factory,'export','export',{batch:'100 件',price:'USD 120 / 件',time:'20 个自然日'}],
  [factory.replace('100 件','１００ 件'),'export','export',{batch:'100 件',price:'USD 120 / 件',time:'20 个自然日'}],
  [purchase,'import','',{batch:'6205-2RS密封轴承，1200 套',goal:'海口工厂收货区，20 个自然日'}],
  ['我们生产温度计，成品直接出口新加坡。\n客户要 42 只，12天内交到裕廊仓，每只 8.50 欧元。','export','export',
    {batch:'42 只',price:'EUR 8.50 / 只',time:'12 个自然日'}]
]){
  test('普通助手保留本轮整段陈述与每一步的核对依据 '+steps.batch+(/[０-９]/.test(question)?' 全角':''),()=>{
    assert.equal(guideIntent(question),'');
    const turn=openingTurn(question);
    assert.equal(turn.draft,question);
    assert.equal(turn.prompted,false);
    assert.equal(turn.otherQuestion,'');
    assert.equal(recommendLine(turn.draft).line,line);
    assert.equal(recommendLine(turn.draft).flow,flow);
    const facts=suggest(turn.draft,line);
    assert.deepEqual(facts,suggest(question,line));
    assert.ok(turn.answer.includes(facts.qty+' '+facts.unit));
    assert.ok(turn.answer.includes(line==='export'?'算报价和毛利':'供应商询价'));
    for(const [step,label] of Object.entries(steps)){
      const previous=step==='price'?{qty:facts.qty,unit:facts.unit}:{};
      assert.equal(proposal(line,step,facts,previous)?.label,label);
    }
    assert.equal(proposal(line,'batch',facts,{qty:'',unit:'',item:''}),null);
  });
}
test('提问、假设、操作和冲突不能把一部分询盘写成已确认的描述',()=>{
  for(const q of [
    '从广东采购600只不锈钢球阀成品，不在海南加工，经海南转运出口新加坡，客户还价每只20欧元，要求16天内送到裕廊仓，预付20%，这单能接吗？',
    '如果'+factory, '他们说'+purchase, '例如'+purchase, '请帮我查'+purchase,
    factory+'能免税吗？', factory+'不要填。', purchase+'打开报价页。', purchase+'不要发送给客户。',
    factory+'客户又要 200 件。',factory+'另报每件 140 美元。',factory+'成品卖到内地。',
    factory+'成品直接出口德国。',factory.replace('客户要','客户要不超过'),factory.replace('客户要','请代发'),
    purchase+'送到上海工厂收货区。',purchase+'也可能是30天内验收。',purchase+'上一单也是20天。'
  ])assert.equal(openingTurn(q)?.draft,undefined,q);
});
test('不合并到已有业务、不替换公告或案例，明确带填仍使用原路径',()=>{
  for(const previous of ['阀芯','我们从日本进口阀芯，成品卖到广州。']){
    assert.equal(openingTurn(purchase,previous,true)?.draft,undefined);
  }
  assert.equal(openingTurn(factory,tender,false,{project:true})?.draft,undefined);
  assert.equal(openingTurn(purchase,'模拟询单｜进口咖啡豆',false,{example:true})?.draft,undefined);
  assert.equal(guideIntent('请帮我直接填表，'+factory),'start');
  assert.deepEqual(suggest(guidedFacts('请帮我直接填表，'+factory).story,'export'),suggest(factory,'export'));
});
