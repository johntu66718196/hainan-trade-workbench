'use strict';
const assert=require('node:assert/strict');
const {inferFlow,preciseRate,whatIf,gates,classifySources,shortRef}=require('./voyage-insight.js');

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

// 未舍入精确比例：按分做整数运算，截断不进位，避免 29.9999% 被显示成 30%。
assert.equal(preciseRate('180000','125000'),'44.0000%');
assert.equal(preciseRate('500000','356000'),'40.4494%');
assert.equal(preciseRate('462800','356000'),'30.0000%');
assert.equal(preciseRate('462700','356000'),'29.9719%');
assert.equal(preciseRate('129999.99','100000'),'29.9999%');
assert.equal(preciseRate('100','0'),'');
assert.equal(preciseRate('','100'),'');
assert.equal(preciseRate('abc','100'),'');
assert.equal(preciseRate('180000','125000',44),'44.0000%');
assert.equal(preciseRate('129999.99','100000',29.99999),'29.9999%');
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
console.log('去向预选、精确比例、试算沙盘、双门槛摘要、依据分组和报告短号已核对。');
