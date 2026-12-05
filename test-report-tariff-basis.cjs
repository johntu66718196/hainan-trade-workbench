'use strict';
const assert=require('node:assert/strict');
globalThis.window=globalThis;
globalThis.document={addEventListener(){}};
require('./engine.js');require('./guide.js');require('./order-draft.js');require('./draft-ui.js');
const records=new Map();
globalThis.localStorage={getItem:k=>records.get(k)||null,setItem:(k,v)=>records.set(k,v)};
require('./voyage-data.js');require('./voyage-insight.js');require('./voyage-report.js');

const simple={orderId:'test-pump',story:'在海南组装供水设备销往内地。',flow:'mainland',material:'电动齿轮泵',origin:'未知',
  imported:'80000',domestic:'20000',sale:'130000',rate:'6',extra:'500',baseline:'125000',compareMode:'mainland',process:'make'};
const order={id:'test-pump',checks:{salesFlow:'mainland'},materials:[],businessDate:'2026-11-20',sale:simple.sale,
  route:{compareMode:'mainland'},draftComposer:{},voyage:{...simple},receipt:'none'};
function render(changes={},override={}){
  const s={...simple,...changes};
  const o={...order,voyage:{...s},...override};
  records.set('hainan_trade_desk_v16',JSON.stringify({active:o.id,orders:[o]}));
  const before=records.get('hainan_trade_desk_v16');
  const view=VoyageData.view(s);
  const report=HainanVoyageReport.render({state:s,view,calc:view.calc,pair:{key:s.compareMode,base:'基准',plan:'海南'},
    yuan:n=>n.toLocaleString('zh-CN')+' 元',checks:[],missing:[],advice:[],saving:'试算',change:'试算',limit:'参考',rate:'30%',
    linkTo:()=>'',title:'报告'});
  assert.equal(records.get('hainan_trade_desk_v16'),before,'出报告不改工单实录');
  return report;
}
const unknown=render();
for(const text of ['80,000 元 × 6% = 4,800 元','企业填报的试算税率','核实电动齿轮泵的实际原产国',
  '用本票进口报关单核对实际申报日期','2026-11-20','待核本票适用条件'])assert.ok(unknown.includes(text),text);
assert.ok(!unknown.includes('可比订单实缴基础进口关税'));
// 双门槛摘要、未舍入比例、短编号和依据分组随报告一起输出。
const totals={materials:[{voyageAggregate:'import',type:'import',name:'电动齿轮泵',amount:'80000'},{voyageAggregate:'domestic',type:'domestic',name:'管件',amount:'20000'}]};
const priced=render({},totals);
for(const text of ['data-report-gates','门槛一 · 增值比例','30.0000%，达到 30%','门槛二 · 适用条件','未舍入精确值','>HN-TESTPUMP<','（北京时间）','data-report-sources="official"'])assert.ok(priced.includes(text),text);
assert.ok(!priced.includes('背景线索'),'没有报道类来源时不出现线索分组');
assert.ok(render({sale:'129999.99'},{...totals,sale:'129999.99'}).includes('29.9999%，未达到 30%'));
assert.ok(!render({sale:'129999.99'},totals).includes('未舍入精确值'),'页面金额与工单口径不一致时只报引擎结果');
assert.ok(unknown.includes('还算不出，先补齐并核对金额')&&!unknown.includes('未舍入精确值'),'算不出比例时不显示精确值');
assert.ok(render({imported:''}).includes('待补完税价格 × 6% = 待算'));
assert.ok(render({exampleKeys:'rate'}).includes('演示税率'));
const source='https://gss.mof.gov.cn/sample.pdf';
const material={kind:'import',name:'电动齿轮泵',hs:'84136021',origin:'德国',rate:'6',amount:'80000',voyageAggregate:'import',
  quotaLookup:{hs:'84136021',date:'2026-11-20',checkedAt:'2026-11-21',status:'unlisted',source}};
const exact=render({story:simple.story+'本票实际进口申报日期为2026年11月19日。'},{materials:[material]});
for(const text of ['填报原产地为德国','企业填报为 2026-11-19','这次测算保存的公开配额表核对记录','配额表未列该税号',source])assert.ok(exact.includes(text),text);
assert.ok(!exact.includes('实际进口申报日待核'));
const stale=render({story:simple.story+'可比订单的进口申报日期为2026年11月19日。'},
  {materials:[{...material,quotaLookup:{...material.quotaLookup,hs:'84136022'}}]});
assert.ok(!stale.includes(source));assert.ok(stale.includes('实际进口申报日待核'));
const unrelated=render({},{materials:[{...material,quotaLookup:{...material.quotaLookup,source:'https://example.com/claim.pdf'}}]});
assert.ok(!unrelated.includes('公开配额表核对记录'));
for(const story of ['拟于2026年12月8日报关','本票进口申报日为2026年2月30日','本票进口申报日为2026年11月9日；本票进口申报日为2026年12月9日']){
  assert.ok(render({story:simple.story+story+'。'}).includes('实际进口申报日待核'));
}
const paid=render({compareMode:'island',paid:'3100',rate:'99'});
assert.ok(paid.includes('3,100 元'));assert.ok(paid.includes('企业填报的可比订单实缴额'));assert.ok(!paid.includes('99%'));
const multi=render({dutyMode:'lines',dutyRows:JSON.stringify([{name:'泵头',amount:'20000',rate:'2',basis:'纸质归类意见（企业提供）'},
  {name:'泵体',amount:'60000',rate:'4'}])});
for(const text of ['泵头','泵体','400 元','2,400 元','2,800 元','企业提供，待核对','企业试算假设，待核对'])assert.ok(multi.includes(text),text);
assert.ok(!multi.includes('可比订单实缴基础进口关税'));
console.log('报告单税率、分项、实缴、实际申报日、未知原产地、配额凭据绑定和只读回归通过。');

