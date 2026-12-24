'use strict';
const assert=require('node:assert/strict');
const {inferFlow,preciseRate,whatIf,gates,classifySources,shortRef,margin,answers,selfCheck,amountText,amountReading}=require('./voyage-insight.js');

// 销售去向：只在描述明确写了内地去向、且没有改口或多种去向时预选。
for(const story of [
  '我是巧克力厂的采购，准备进口可可原料，在海南精磨、调温、浇模制成巧克力礼盒，再卖到北京。',
  '进口316L阀体，在海南组装成球阀销往内地','我想进口泵，到海南组装，再卖到深圳','在海南生产风扇，卖到成都。',
  '进口咖啡生豆，海南焙炒后内销到广东','把阀门从海南卖到内地'
])assert.equal(inferFlow(story),'mainland',story);
for(const story of [
  '','进口阀门','进口阀门，在海南组装后出口到越南','海南制作漆器，再卖到岛内。',
  '进口泵，卖到深圳或者出口','原来想卖到北京，现在改成转口','不卖到内地，只在海口销售','卖到香港','We import valve parts'
])assert.equal(inferFlow(story),'',story);

for(const story of ['无法销往内地','原本打算卖到上海现在取消了','卖到北京，不对，卖到海口',
  '这批不能直接卖给广东客户','海南组装，原计划卖到上海，但订单已撤回'])assert.equal(inferFlow(story),'',story);
// 去向还没定的说法不预选。
for(const story of ['在海南组装，卖到长沙还没确定','海南生产风扇，卖到北京，尚未确定','海南加工后卖到上海，客户待定','海南组装后卖到深圳，还没定'])assert.equal(inferFlow(story),'',story);
for(const story of ['在海南生产风扇，卖到黑龙江。','海南加工后卖到内蒙古'])assert.equal(inferFlow(story),'mainland',story);

// 未舍入精确比例：按分做整数运算，截断不进位，避免 29.9999% 被显示成 30%。
assert.equal(preciseRate('180000','125000'),'44.0000%');
assert.equal(preciseRate('500000','356000'),'40.4494%（截取）');
assert.equal(preciseRate('462800','356000'),'30.0000%');
assert.equal(preciseRate('462700','356000'),'29.9719%（截取）');
assert.equal(preciseRate('129999.99','100000'),'29.99999%');
// 截取或舍入到零时仍要保留盈亏方向。刚好相等与能精确写完的小数单独核对。
{
  const {formatValueAddedRate}=require('./engine.js');
  for(const [sale,direction] of [['1099999.99','略低于 0%'],['1100000.01','略高于 0%']]){
    const rate=(Number(sale)-1100000)*100/1100000;
    assert.equal(preciseRate(sale,'1100000'),direction);
    for(const compact of [true,false])assert.equal(formatValueAddedRate(rate,false,compact),direction);
  }
  assert.equal(preciseRate('1100000','1100000'),'0.0000%');
  assert.equal(preciseRate('999999.99','1000000'),'-0.000001%');
  assert.equal(preciseRate('1000000.01','1000000'),'0.000001%');
  assert.equal(formatValueAddedRate(0,false),'0.00%');
  assert.equal(formatValueAddedRate(-0,false,true),'0%');
  assert.equal(formatValueAddedRate(-0.006,false),'-0.01%');
  assert.equal(formatValueAddedRate(0.006,false),'0.01%');
}
assert.equal(preciseRate('100','0'),'');
assert.equal(preciseRate('','100'),'');
assert.equal(preciseRate('abc','100'),'');
assert.equal(preciseRate('180000','125000',44),'44.0000%');
assert.equal(preciseRate('129999.99','100000',29.99999),'29.99999%');
assert.equal(preciseRate('129999.99','100000',30),'','页面金额与引擎口径不一致时不另报一个比例');
assert.equal(preciseRate('180000','125000',null),'');

// 试算沙盘：只改变比例，不改原始输入；门槛判断用整数交叉相乘。
const base={sale:'180000',material:'125000'};
assert.deepEqual(whatIf(base,0,0),{sale:180000,material:125000,rate:'44.0000%',pass:true});
assert.equal(whatIf(base,-10,0).pass,false);            // 162000 < 162500
assert.equal(whatIf(base,-10,0).rate,'29.6000%');
assert.equal(whatIf(base,0,10).pass,true);              // 料件 137500，上限 138461.53
assert.equal(whatIf(base,0,11).pass,false);
assert.equal(whatIf({sale:'462800',material:'356000'},0,0).pass,true);
assert.equal(whatIf({sale:'462799.99',material:'356000'},0,0).pass,false);
assert.equal(whatIf({sale:'',material:'1'},0,0),null);
assert.equal(whatIf(base,999,0),null);                  // 超出滑块范围

// 双门槛摘要
const checks=[{label:'a',value:'是'},{label:'b',value:'属于'},{label:'c',unknown:true},{label:'d',fail:true},{label:'e',unknown:true}];
assert.deepEqual(gates({rate:44,pass:true,precise:'44.0000%'},checks),{
  ratio:{state:'ok',text:'44.0000%，达到 30%'},
  terms:{state:'no',text:'5 项中 2 项已按自述符合，2 项待核，1 项不符'}});
assert.equal(gates({rate:28,pass:false,precise:'28.0000%'},[]).ratio.state,'no');
assert.equal(gates({rate:NaN,pass:null,precise:''},checks.slice(0,3)).ratio.text,'还算不出，先补齐并核对金额');
assert.equal(gates({rate:44,pass:true,precise:'44.0000%'},checks.slice(0,3)).terms.state,'wait');
assert.equal(gates({rate:44,pass:true,precise:'44.0000%'},checks.slice(0,2)).terms.state,'ok');

// 依据分组与去重
const refs=[
  {title:'海关总署公告 2025 年第 158 号 · 征管暂行办法',url:'https://policy.mofcom.gov.cn/claw/clawContent.shtml?id=103436'},
  {title:'海关总署公告2025年第158号 · 加工增值免关税税收征管暂行办法',url:'https://www.mofcom.gov.cn/zcfb/art/2026/art_5f.html'},
  {title:'“业务谈得嗓子都哑了！” 巧克力企业在海南尝鲜“加工增值”红利',url:'https://jdxq.haikou.gov.cn/xinwen/2026/show-10417.html'},
  {title:'年度税则 · 18010000',url:'https://gss.mof.gov.cn/gzdt/zhengcefabu/202512/P020251231607833453633.pdf#page=224'},
  {title:'美国加征10%关税实施细节公布！',url:'https://www.dg.gov.cn/zwgk/content/mpost_4335629.html'},
  {title:'行业博客',url:'https://example.com/post'},
  {title:'坏链接',url:'javascript:alert(1)'},{title:'空',url:''},null,
  {title:'年度税则 · 18010000',url:'https://gss.mof.gov.cn/gzdt/zhengcefabu/202512/P020251231607833453633.pdf#page=224'}
];
const grouped=classifySources(refs);
assert.deepEqual(grouped.official.map(r=>r.title),['海关总署公告 2025 年第 158 号 · 征管暂行办法','年度税则 · 18010000']);
assert.deepEqual(grouped.leads.map(r=>r.url),['https://jdxq.haikou.gov.cn/xinwen/2026/show-10417.html','https://www.dg.gov.cn/zwgk/content/mpost_4335629.html','https://example.com/post']);
assert.deepEqual(classifySources(undefined),{official:[],leads:[]});

// 报告编号：短号便于口头和邮件引用。
assert.equal(shortRef('532b29ed-4386-4459-9b06-fa9bdbe26d4a'),'HN-532B29ED');
assert.equal(shortRef(''),'HN-草稿');
assert.equal(shortRef(null),'HN-草稿');
// 去向预选：出现第二个去向、境外或港澳台市场时，不替人选。
for(const story of [
  '成品不卖给广东','暂不发往广州','这批货不会售往上海','海南加工的货未运往北京',
  '成品销往广州和香港','成品销往北京、迪拜','先销往上海，再转卖到美国','产品销往国内外市场','这批货卖到北京以外的地区','成品销往广东或者留在岛内',
])assert.equal(inferFlow(story),'',story);
for(const story of [
  '原料运往海南加工，成品销往上海','从越南进口咖啡豆，在海口烘焙后卖到广东省的门店',
])assert.equal(inferFlow(story),'mainland',story);
// 依据去重：不同机关的同号公告各自保留；报道提到公告号时，不能把官方原文挤掉。
const sameNumber=classifySources([
  {url:'https://www.example-news.com/a',title:'重磅！2025年第158号公告来了'},
  {url:'https://www.customs.gov.cn/1',title:'海关总署公告2025年第158号'},
  {url:'https://www.mof.gov.cn/2',title:'财政部公告2025年第158号'},
  {url:'https://hainan.customs.gov.cn/3',title:'海关总署公告 2025 年第 158 号 · 征管暂行办法'},
]);
assert.deepEqual(sameNumber.official.map(x=>x.url),['https://www.customs.gov.cn/1','https://www.mof.gov.cn/2']);
assert.deepEqual(sameNumber.leads.map(x=>x.url),['https://www.example-news.com/a']);
// 四个模拟询单都写明了内地买家，第二步应当已选好。
for(const {story} of require('./industry-cases.json').cases)assert.equal(inferFlow(story),'mainland',story);
assert.equal(inferFlow('原料交给海南工厂加工'),'');
// 「交给」只在后面跟着买家时才算销售去向：交给内地工厂代工、交给代理转卖都不是。
for(const story of ['料件交给上海工厂做包装后回海南','成品交给内地代理转卖东盟','样品交给北京检测机构'])assert.equal(inferFlow(story),'',story);
// 差距逆算：不达标时两个方向的缺口都报，并提醒成交价不能为凑比例而改；达标时报余量。
const short={rate:29.9719,pass:false,sale:462700,materialTotal:356000,minSale:462800,maxMaterial:355923.07,gapSale:100,gapCost:76.93};
assert.deepEqual(margin(short),{state:'short',
  text:'按现行成交价，计入料件至少需少 76.93 元。料件不变时，成交价至少需高 100 元，达到 462,800 元。',
  caution:'这两个数只是算术边界。成交价须是真实成交价，不能为凑 30% 改价。'});
const over={rate:44,pass:true,sale:180000,materialTotal:125000,minSale:162500,maxMaterial:138461.53,gapSale:0,gapCost:0};
assert.deepEqual(margin(over),{state:'over',text:'成交价比门槛价高 17,500 元，计入料件还能多 13,461.53 元。',caution:''});
assert.deepEqual(margin({rate:30,pass:true,sale:462800,materialTotal:356000,minSale:462800,maxMaterial:356000}),{state:'over',text:'正好在门槛上，没有余量。',caution:''});
assert.equal(margin({rate:null,pass:null}),null);
assert.equal(margin(undefined),null);
assert.equal(margin({rate:29.9,pass:false,sale:129900,materialTotal:100000,minSale:130000,maxMaterial:99923.07,gapSale:null,gapCost:76.93}).text,'按现行成交价，计入料件至少需少 76.93 元。');
// 三问结论：能不能免、差多少、怎么办。条件不符优先于比例达标；金额未齐时不下结论。
const okChecks=[{label:'独立法人',value:'是'},{label:'本批备案',value:'已纳入'}];
assert.deepEqual(answers(over,okChecks),{state:'ok',can:'按自述条件，可以申请免征进口关税',gap:'成交价比门槛价高 17,500 元',next:'留存本批单证，向主管海关确认办理手续'});
assert.deepEqual(answers(short,okChecks),{state:'no',can:'比例未到 30%，按现有金额不能免',gap:'计入料件少 76.93 元，或成交价高 100 元',
  next:'核对真实采购报价能否降到料件上限以内。成交价须是真实成交价，不能为凑比例改价'});
assert.deepEqual(answers(over,[{label:'独立法人',value:'是'},{label:'加工工序',value:'仅简单处理',fail:true},{label:'本批备案',unknown:true}]),
  {state:'no',can:'比例够了，但有 1 项条件不符，不能免',gap:'成交价比门槛价高 17,500 元',next:'先解决：加工工序'});
assert.deepEqual(answers(over,[{label:'独立法人',value:'是'},{label:'本批备案',unknown:true},{label:'四类措施',unknown:true}]),
  {state:'wait',can:'比例够了，还有 2 项条件待核',gap:'成交价比门槛价高 17,500 元',next:'先核对：本批备案'});
assert.deepEqual(answers(over,[]),{state:'wait',can:'比例够了，适用条件尚未核对',gap:'成交价比门槛价高 17,500 元',next:'逐项核对适用条件'});
assert.deepEqual(answers({rate:null,pass:null},okChecks),{state:'wait',can:'金额未齐，暂不下结论',gap:'缺少金额，算不出差多少',next:'补齐进口料件、境内采购和内销价后再算'});
assert.equal(answers(undefined,undefined).state,'wait');
assert.equal(answers({rate:null,pass:null,blocked:true},[]).state,'no');
assert.equal(answers({rate:null,pass:null},[{label:'加工工序',fail:true}]).can,'按已填条件，这批货不适用');
const fractionalFloor={rate:30.00699930006999,pass:true,sale:130.02,minSale:130.02,materialTotal:100.01,maxMaterial:100.01};
assert.equal(margin(fractionalFloor).text,'已是按分计价的最低达标售价。');
assert.equal(answers(fractionalFloor,[]).gap,'已是按分计价的最低达标售价');
assert.equal(inferFlow('样品不会交给广州客户'),'');
// 报告的结论句还会因为进口料件为零、仅换包装等原因判定不适用；三问必须跟着说不能免。
assert.deepEqual(answers({...over,blocked:true},[{label:'本批备案',unknown:true}]),
  {state:'no',can:'比例够了，但按所填条件不适用',gap:'成交价比门槛价高 17,500 元',next:'先核对结论里写明的不适用原因'});
assert.equal(answers({...over,blocked:true},[{label:'加工工序',fail:true}]).next,'先解决：加工工序');
// 已记录回执并核对过条件的订单，不再说“还有几项待核”。
assert.deepEqual(answers({...over,confirmed:true},[{label:'其他应征进口关税情形',unknown:true}]),
  {state:'ok',can:'按已记录的回执和已核对条件，可以免征进口关税',gap:'成交价比门槛价高 17,500 元',next:'留存本批单证，申报前再核对一次'});
// 页面金额与引擎口径对不上时，不能把负的余量说成“正好在门槛上”。
const odd={rate:30,pass:true,sale:120,materialTotal:100,minSale:130,maxMaterial:92.3};
assert.equal(margin(odd).text,'比例已过门槛。');
assert.equal(answers(odd,okChecks).gap,'比例已过门槛');
// 内置校验：五组算例经现行引擎重算，页面只展示引擎的实算结果。
{
  const engine=require('./engine.js');
  const check=selfCheck(engine);
  assert.equal(check.total,5);
  assert.equal(check.passed,5,'五组算例全部与预期一致');
  assert.deepEqual(check.rows.map(r=>r.id),['V1','V2','V3','V4','V5']);
  for(const r of check.rows){assert.ok(r.label,r.id+' 有场景说明');assert.match(r.actual,/^\d+\.\d{2}%$/);assert.equal(r.actual,r.expected,r.id+' 实算与预期一致');assert.equal(r.ok,true);}
  const row=id=>check.rows.find(r=>r.id===id);
  // 三组对照说明口径改变了什么，数字都由引擎现算。
  const [v3,v4,v5]=['V3','V4','V5'].map(id=>check.contrasts.find(x=>x.id===id));
  assert.match(v3.after,/不能免/,'比例达标但属微小加工，结论是不能免');
  assert.match(v3.before,/^42\.8571%/);
  assert.match(v4.before,/^14\.2857%.*不达标/);assert.match(v4.after,/^33\.3333%.*达标/);assert.doesNotMatch(v4.after,/不达标/);
  assert.match(v5.before,/^24\.3339%/);assert.match(v5.after,/^27\.2727%/);
  for(const x of check.contrasts)assert.ok(x.title&&['process','ratio'].includes(x.rule),x.id+' 写明口径和条款');
  // 对照用的金额与引擎内置算例是同一组：换算或扣除后的比例必须等于该算例的实算值。
  for(const x of [v4,v5])assert.equal(Number(parseFloat(x.after).toFixed(2)).toFixed(2)+'%',row(x.id).actual,x.id);
  // 引擎不可用或算例不符时如实报告，不显示“全部通过”。
  assert.equal(selfCheck(null),null);
  const broken={...engine,selfTest:()=>engine.selfTest().map((r,k)=>k?r:{...r,passed:false})};
  assert.equal(selfCheck(broken).passed,4);
}
// 两项办理手续（申报确认编号、其他应征情形）和 6 项资格条件分开计数，条件都符合时不再显示“待核”。
{const six=['独立法人','鼓励类','备案','工序','四类措施','监管状态'].map(label=>({label,value:'是'}));
  const steps=[{label:'进入内地前的申报确认编号',unknown:true,procedure:true},{label:'其他应征进口关税情形',unknown:true,procedure:true}];
  assert.deepEqual(gates({rate:44,pass:true,precise:'44.0000%'},[...six,...steps]).terms,{state:'ok',text:'6 项条件已按自述符合；另有 2 项办理手续待办'});
  assert.deepEqual(gates({rate:44,pass:true,precise:'44.0000%'},[...six.slice(0,5),{label:'监管状态',unknown:true},...steps]).terms,
    {state:'wait',text:'6 项条件中 5 项已按自述符合，1 项待核；另有 2 项办理手续待办'});
  const over={rate:44,pass:true,sale:500000,minSale:462800};
  assert.deepEqual(answers(over,[...six,...steps]),{state:'ok',can:'比例和条件都够了，还差 2 项办理手续',gap:'成交价比门槛价高 37,200 元',next:'先办：进入内地前的申报确认编号'});
  assert.equal(answers(over,[...six.slice(0,5),{label:'监管状态',unknown:true},...steps]).can,'比例够了，还有 1 项条件待核');}
// 金额可以按“万”填写，并回显读法，避免多打或少打一个零。
assert.deepEqual(['356000','35.6万','35.6 万','0.5万','1,200','-3000','-0.3万','abc','35.6万元','1e5','','12.345'].map(t=>amountText(t)),
  ['356000','356000','356000','5000','1200','-3000','-3000',null,'356000',null,'',null]);
assert.equal(amountText('-3000',{negative:false}),null,'不能为负的栏不收负数');
for(const text of ['35,6万','35，6万','1,2.50','1,234,56','1,,234',',123','123,','12.3,45',
  '3 5.6万','1, 234','- 1','，','元','万元','100%','$100','0.0000001万']){
  assert.equal(amountText(text),null,'不能推测金额：'+text);
}
for(const [text,expected] of [['  ',''],[' 35.6 万元 ','356000'],['356,000元','356000'],
  ['1，234，567.89 元','1234567.89'],['0.000001万','0.01'],['-0.3 万元','-3000']]){
  assert.equal(amountText(text),expected,text);
}
assert.equal(amountText('-1,200.50',{negative:false}),null);
assert.deepEqual([356000,5000,9999,0,-3000,123456789.5,null].map(n=>amountReading(n)),
  ['合 35.6 万元','合 0.5 万元','合 0.9999 万元','','合 -0.3 万元','合 12,345.67895 万元','']);
assert.deepEqual([2599999,2600000,2600001,2599999.99,2600000.01,-2600000.01].map(n=>amountReading(n)),
  ['合 259.9999 万元','合 260 万元','合 260.0001 万元','合 259.999999 万元','合 260.000001 万元','合 -260.000001 万元']);
// 金额上限与主线一致：不超过 9999999999.99 元。
assert.deepEqual(['9999999999.99','99999999999','999999.9999万','1000000万','-9999999999.99'].map(t=>amountText(t)),
  ['9999999999.99',null,'9999999999',null,'-9999999999.99']);
  for (const [raw, value] of [['10,000,000,000 元','10000000000'],['1000000万','10000000000'],
    ['999,999,999,999.99','999999999999.99'],['100000000万',null],['35,6万',null]]) {
    assert.equal(amountText(raw,{negative:false,maxDigits:12}),value,'路线试算金额：'+raw);
  }
console.log('去向预选、精确比例、试算沙盘、双门槛摘要、依据分组和报告短号已核对。');
// 业务描述只决定先展示哪一条提示。无法区分、假设或相互矛盾时并列两条。
{
  const guide=require('./voyage-insight.js').exportGuidance;
  for(const story of [
    '不是内地成品，仅经海南转运','我们在海南加工，但不知道料件来源',
    '不从越南进口咖啡生豆，想在海南烘焙成咖啡豆，再出口新加坡',
    '一批进口生豆在海南烘焙，另一批广东成品直接经海南发新加坡',
    '是不是从越南进口生豆，在海南加工再出口？',
    '内地成品先在海南加工，然后从海南港直接出口',
    '越南生豆在海南烘焙后出口，原料在内地买的'
  ])assert.equal(guide({story}).kind,'unknown',story);
  assert.equal(guide({story:'广东包装成品直接经海南发新加坡'}).kind,'transit');
  const sourceStory='从越南进口生豆，在海南加工后出口';
  assert.match(guide({story:sourceStory,regime:'paid'}).summary,/已缴清进口税/);
  assert.match(guide({story:sourceStory,regime:'bonded'}).summary,/本单填报料件采用保税进口/);
  assert.equal(guide({story:'广东成品从海南直接出口，不在海南加工',process:'make'}).kind,'unknown');
  const saved={question:sourceStory,checks:{importRegime:'domesticOnly'}};
  const snapshot=JSON.stringify(saved);
  assert.equal(guide(saved).kind,'unknown');
  assert.equal(JSON.stringify(saved),snapshot);
}
const orderGuide=require('./voyage-insight.js').exportGuidance;
for (const [story,expected] of [
  ['我们从广东采购包装好的咖啡成品，经海南发到新加坡，把产品卖到海外','transit'],
  ['越南生豆在海南烘焙，成品卖往新加坡','processing'],
  ['境外生豆并非从越南进口，在海南加工后出口','unknown'],
  ['内地成品经海南装船发往新加坡，海南还要加工成新产品','unknown'],
  ['广东成品经海南分装后发新加坡','unknown'],
  ['发往越南的原料在海南加工后出口，没有说明谁进口','unknown'],
  ['海南烘焙咖啡后来卖到巴西，原料待核','unknown'],
  ['海南需要烘焙咖啡，越南原料是否进口还没定','unknown'],
  ['计划进口生豆，如果在海南烘焙，成品再出口','unknown'],
  ['广东成品从海南发到新加坡','transit'],
  ['卖给广东客户，成品从海南发到新加坡','unknown'],
  ['进口生豆，只在海南换包装，成品再出口','unknown'],
  ['进口境外咖啡生豆，不在海南烘焙，直接发到新加坡','unknown'],
  ['海南烘焙越南生豆出口，原料在内地买的','unknown']
])assert.equal(orderGuide({story}).kind,expected,story);
