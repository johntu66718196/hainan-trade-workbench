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
function render(changes={},override={},checks=[]){
  const s={...simple,...changes};
  const o={...order,voyage:{...s},...override};
  records.set('hainan_trade_desk_v16',JSON.stringify({active:o.id,orders:[o]}));
  const before=records.get('hainan_trade_desk_v16');
  const view=VoyageData.view(s);
  const report=HainanVoyageReport.render({state:s,view,calc:view.calc,pair:{key:s.compareMode,base:'基准',plan:'海南'},
    yuan:n=>n.toLocaleString('zh-CN')+' 元',checks,missing:[],advice:[],saving:'试算',change:'试算',limit:'参考',rate:'30%',
    linkTo:()=>'',title:'报告'});
  assert.equal(records.get('hainan_trade_desk_v16'),before,'出报告不改工单实录');
  return report;
}
{
  const batch={...simple,saleBasis:'agreed',sale:'2000000',imported:'800000',domestic:'100000',rate:'5',quoteCommonCost:'1000000',
    quoteOrdinaryDuty:'40000',quoteReliefCost:'0',legal:'yes',industry:'yes',regime:'bonded',filingStatus:'yes',exceptions:'clear'};
  const materials=[{voyageAggregate:'import',kind:'import',amount:batch.imported},{voyageAggregate:'domestic',kind:'domestic',amount:batch.domestic}];
  for(const [additional,proof,scope] of [['excluded','','incomplete'],['excluded','甲','incomplete'],
    ['excluded','TEST-ONLY：假设仅一项加征排除，其他措施未知，非真实凭证','incomplete'],['applies','','conflict']]){
    const o={materials,sale:batch.sale,checks:{salesFlow:'mainland',exclusions:additional==='applies'?'yes':'unknown'},
      measures:{additional,additionalProof:proof}};
    const doc=render(batch,o),calc=VoyageData.view(batch).calc;
    assert.equal(calc.pass,true);
    assert.equal(calc.net,null);
    assert.equal(calc.duty,null);
    assert.equal(calc.ordinaryDuty,40000);
    assert.ok(doc.includes('800,000 元 × 5% = 40,000 元'));
    assert.ok(doc.includes('基础关税试算不代表本批可减免金额'));
    assert.equal(calc.confirmed,false);
    assert.ok(calc.measureHold,scope);
    const notes=doc.match(/data-report-tasks>([\s\S]*?)<\/div>/)[1];
    assert.match(notes,/加征/);
    const output=doc+HainanVoyageReport.brief({state:batch,calc,rate:'122.22%',yuan:n=>n.toLocaleString('zh-CN')+' 元'});
    assert.doesNotMatch(output,/报价可以先谈|按自述条件，可以申请|多留 40,000|若本项关税全免，可留/);
    assert.match(output,/960,000 元/);
    assert.match(output,/不能按免税报价/);
  }
  const combined=render(batch,{materials,sale:batch.sale,measures:{additional:'excluded',remedy:'applies'},checks:{salesFlow:'mainland',exclusions:'unknown'}});
  assert.match(combined,/贸易救济措施适用，本批不符合.*加征排除另待核实/);
  assert.doesNotMatch(combined,/报价可以先谈|按自述条件，可以申请|多留 40,000/);
}
{
  const query=(status,notice,source=false,summary='')=>render({},{
    draftComposer:{lastQueryState:status,notice},
    orderDraft:source?{summary,fields:[],sources:[{url:'https://www.gov.cn/test-report-040',title:'留存的公开资料'}]}:null
  });
  for(const msg of ['未收到工作台服务的答复，请重试。','本次核查超时，可以重试。','Failed to fetch','服务细节 TEST-040 不得进入报告']){
    const html=query('failed',msg);
    assert.ok(!html.includes(msg),'运行提示不能作为报告依据');
    assert.match(html,/公开资料查证未完成/);
    assert.ok(html.includes('海关总署公告 2025 年第 158 号'));
  }
  const failed=query('failed','通知不属于依据',true,'上次成功返回的摘要');
  assert.match(failed,/上次留存/);
  assert.ok(failed.includes('留存的公开资料'));
  assert.doesNotMatch(failed,/通知不属于依据|上次成功返回的摘要/);
  assert.match(query('pending',''),/公开资料查证未完成/,'刷新后中断的记录');
  assert.doesNotMatch(query('pending',''),/可重新核查/);
  assert.match(query('partial',''),/未取得可引用的公开来源/);
  assert.doesNotMatch(query('partial',''),/仅取得部分公开资料/);
  for(const [phase,mark] of [['partial','部分'],['offline','本地'],['live','已查询']]){
    const html=query(phase,'后台操作通知',true,'公开调查摘要<T>');
    assert.ok(html.includes(mark)&&html.includes('公开调查摘要&lt;T&gt;'));
    assert.ok(!html.includes('后台操作通知'));
  }
  assert.doesNotMatch(query('other','接口消息',true,'来源不明'),/来源不明|接口消息/);
  const version=status=>{
    query(status,'');
    return VoyageData.reportSnapshot({...simple,acceptedStory:simple.story}).version;
  };
  assert.notEqual(version('pending'),version('failed'),'打印前应察觉仅查证状态发生的变化');
}
const normalOnly=render({triageShortcut:'normal',process:'pack'});
{
  const s={...simple,process:'make',saleBasis:'agreed',sale:'2000000',imported:'1000000',domestic:'300000',rate:'5',extra:'8000',
    quoteCommonCost:'1900000',quoteOrdinaryDuty:'50000',quoteReliefCost:'0',quotePrefilled:'quoteOrdinaryDuty',
    legal:'yes',industry:'yes',regime:'bonded',filingStatus:'yes',exceptions:'clear'};
  const show=n=>n.toLocaleString('zh-CN')+' 元';
  for(const transfer of ['1600000','1800000',''])for(const complete of [false,true]){
    const materials=[{kind:'import',amount:'0',voyageAggregate:'import',rate:'5'},{kind:'domestic',amount:'300000',voyageAggregate:'domestic'},
      {kind:'domestic',amount:transfer,transfer:true}];
    const cumulative={enabled:true,eligible:true,jointFiling:complete?'模拟联合001':'',carryCode:'模拟累计002',
      materials:[{kind:'import',amount:'1000000'},{kind:'domestic',amount:'200000'}]};
    const doc=render(s,{materials,cumulative,sale:s.sale}),c=VoyageData.view(s).calc;
    assert.equal(c.basis.awaiting,!complete);
    assert.equal(c.materialTotal,1500000);
    assert.equal(c.basis.downstream,transfer?Number(transfer)+300000:null);
    assert.equal(c.duty,null);
    assert.equal(c.net,null);
    assert.equal(c.confirmed,false);
    assert.equal(c.planned,null);
    assert.equal(HainanVoyageReport.contribution(s,c).normal,null);
    const brief=HainanVoyageReport.brief({state:s,calc:c,rate:'33.33%',yuan:show,chainLink:'去核对'});
    for(const text of [doc,brief]){
      assert.ok(text.includes('分企业核对'));
      assert.ok(text.includes('1,500,000 元'));
      assert.ok(text.includes('末家'));
      if(transfer)assert.ok(text.includes(show(Number(transfer)+300000)));
      else assert.ok(text.includes('转移价待核'));
      assert.doesNotMatch(text,/若本项关税全免|可以先谈|多留 50,000|整批多赚|可以申请免征|1,000,000 元 × 5%/);
      if(transfer==='1800000')assert.ok(text.includes('比售价高 100,000 元'));
    }
  }
}
{
  const manual={...simple,quoteCommonCost:'60000',quoteOrdinaryDuty:'2700',quoteReliefCost:'500',quoteAutoDone:'quoteOrdinaryDuty',
    legal:'yes',industry:'yes',regime:'bonded',filingStatus:'yes',exceptions:'clear'};
  const materials=[{kind:'import',name:'泵头',rate:'2',amount:'20000'},{kind:'import',name:'泵体',rate:'4',amount:'60000'}];
  for(const [rate,expected] of [['4','按分项税率估算 2,800 元'],['','分项税额待核'],['0','按分项税率估算 400 元']]){
    const doc=render(manual,{materials:[materials[0],{...materials[1],rate}]});
    const calc=VoyageData.view(manual).calc;
    const brief=HainanVoyageReport.brief({state:manual,calc,rate:'30%',yuan:n=>n.toLocaleString('zh-CN')+' 元'});
    for(const html of [doc,brief]){
      assert.ok(html.includes('本批报价按手填关税 2,700 元'));
      assert.ok(!html.includes('报价可以先谈'));
      assert.ok(html.includes(expected),expected);
      assert.ok(html.includes('67,300 元'));
    }
  }
  assert.ok(!render({...manual,quotePrefilled:'quoteOrdinaryDuty',quoteOrdinaryDuty:'2800'},{materials}).includes('按手填关税'));
  for(const [rate,expected] of [['0','生产方案按整批税率估算 0 元'],['','生产方案的整批税额待核'],['5','生产方案按整批税率估算 4,000 元']]){
    const doc=render({...manual,rate});
    assert.ok(doc.includes('本批报价按手填关税 2,700 元'));
    assert.ok(doc.includes(expected),expected);
    assert.ok(!doc.includes('报价可以先谈'));
  }
  assert.ok(!render({...manual,rate:'0',compareMode:'island',paid:'6500'}).includes('整批税率估算'));
  assert.ok(!render({...manual,rate:'0',regime:'paid'}).includes('整批税率估算'));
}
assert.ok(normalOnly.includes('只做测算练习，不构成报关或税务意见'));
assert.ok(normalOnly.includes('第十一条第二项'));
const unknown=render();
assert.ok(unknown.includes('只做测算练习，不构成报关或税务意见'));
assert.ok(unknown.includes('本批事实来源') && unknown.includes('规则出处'));
assert.ok(unknown.includes(globalThis.HainanCalc.processingRuleUrl));
const bondedChain={regime:'bonded', process:'make', legal:'yes', industry:'yes', filingStatus:'yes', exceptions:'clear'};
const belowThreshold={scope:'mainland',pass:false};
assert.match(HainanVoyageReport.cumulativePath(bondedChain,belowThreshold),/第五条、第七条/);
for(const [field,value] of [['regime','zero'],['process','pack'],['exceptions','hit'],['legal','no']]){
  assert.equal(HainanVoyageReport.cumulativePath({...bondedChain,[field]:value},belowThreshold),'');
}
assert.equal(HainanVoyageReport.cumulativePath(bondedChain,{scope:'export',pass:false}),'');
assert.equal(HainanVoyageReport.cumulativePath(bondedChain,{scope:'mainland',pass:true}),'');
assert.ok(render({exampleKeys:'imported,sale'}).includes('80,000 元（模拟）'));
for(const text of ['80,000 元 × 6% = 4,800 元','企业填报的试算税率','核实电动齿轮泵的实际原产国',
  '用本票进口报关单核对实际申报日期','2026-11-20','待核本票适用条件'])assert.ok(unknown.includes(text),text);
assert.ok(!unknown.includes('可比订单实缴基础进口关税'));
// 双门槛摘要、未舍入比例、短编号和依据分组随报告一起输出。
const totals={materials:[{voyageAggregate:'import',type:'import',name:'电动齿轮泵',amount:'80000'},{voyageAggregate:'domestic',type:'domestic',name:'管件',amount:'20000'}]};
const priced=render({},totals);
for(const sale of ['129999.99','130000','130000.01','135555.55']){
  const appendix=render({sale},{...totals,sale}).split('附件一　计算过程')[1]?.split('附件二')[0];
  assert.ok(appendix,'须有附件一的计算过程');
  assert.equal((appendix.match(/增值率/g)||[]).length,1,'同一计算过程不重复列示两个比例');
  assert.match(appendix,/加工增值率（按原金额判定）/);
}
for(const text of ['data-report-gates','门槛一 · 增值比例','30.0000%，达到 30%','门槛二 · 适用条件','增值率（按原金额判定）','>HN-TESTPUMP<','（北京时间）','data-report-sources="official"'])assert.ok(priced.includes(text),text);
assert.ok(!priced.includes('背景线索'),'没有报道类来源时不出现线索分组');
assert.ok(render({sale:'129999.99'},{...totals,sale:'129999.99'}).includes('29.99999%，未达到 30%'));
assert.ok(!render({sale:'129999.99'},totals).includes('增值率（按原金额判定）'),'页面金额与工单口径不一致时只报引擎结果');
for(const text of ['data-report-answers','<dt>能不能免</dt>','<dt>差多少</dt>','<dt>怎么办</dt>','正好在门槛上，没有余量'])assert.ok(priced.includes(text),text);
assert.ok(priced.indexOf('data-report-answers')<priced.indexOf('data-report-gates'),'三问在双门槛之前');
// 签约后按实际成交价重算是报价待办，不属于六项适用条件。
{
  const six=['登记','产业','备案','工序','贸易措施','监管状态'].map(label=>({label}));
  const pending=six.map(row=>({...row,unknown:true}));
  for(const saleBasis of ['target','agreed','']){
    const trial=saleBasis!=='agreed';
    for(const [checks,count] of [[pending,6],[[...six.slice(0,5),pending[5]],1],[six,0]]){
      const html=render({saleBasis},totals,checks);
      const first=html.match(/data-report-answers="(.*?)">([\s\S]*?)<\/dl>/);
      assert.equal(first[1],trial||count?'wait':'ok');
      assert.equal(first[2].includes('实际成交价重算'),trial);
      assert.equal(first[2].includes('可以申请免征'),!trial&&!count);
      if(count)assert.ok(first[2].includes(count+' 项条件待核')&&html.includes(count+' 项待核'));
      else assert.doesNotMatch(first[2],/项条件待核/);
    }
    const failed=render({saleBasis},totals,[...six.slice(0,5),{label:'监管状态',fail:true}]);
    assert.match(failed,/data-report-answers="no"[\s\S]*?1 项条件不符，不能免/);
  }
}
const below=render({sale:'129999.99'},{...totals,sale:'129999.99'});
for(const text of ['data-report-answers="no"','比例未到 30%，按现有金额不能免','成交价高 0.01 元','不能为凑比例改价'])assert.ok(below.includes(text),text);
assert.ok(!render({sale:'129999.99'},totals).includes('成交价比门槛价高'),'页面金额与工单口径不一致时不报余量');
assert.ok(render({},{}).includes('金额未齐，暂不下结论'));
const packed=render({process:'pack',sale:'150000'},{...totals,sale:'150000'});
assert.ok(packed.includes('data-report-answers="no"')&&!packed.includes('条件待核</dd>'),'仅换包装时三问不说“待核”');
assert.ok(!render({flow:'export'},{...totals,checks:{salesFlow:'export'}}).includes('data-report-answers'),'出口不套用内销免税的三问');
for(const [kind,story] of [
  ['processing','从越南进口咖啡生豆，在海南烘焙成咖啡豆，成品直接出口新加坡'],
  ['transit','从广东采购已经包装好的咖啡豆成品，从海南直接出口新加坡，不在海南加工'],
  ['unknown','泵卖到海外，具体怎么生产和发货还没定']
]){
  const input={flow:'export',story,process:'',saleBasis:'target',sale:'999999.99',quoteOrdinaryDuty:'8888'};
  const offshore=render(input,{...totals,checks:{salesFlow:'export'}});
  assert.ok(offshore.includes('data-export-kind="'+kind+'"'),kind);
  for(const text of ['一线','内地成品','单一窗口','原产地','商品编码','口岸','出口报关','出口关税',
    '财关税〔2025〕12号','第159号','data-report-tasks','data-report-sources="official"'])assert.ok(offshore.includes(text),text);
  for(const wrong of ['六项条件核对','重算增值率','第 158 号','基础进口关税的三问','data-report-routes','收益估算','8,888','999,999.99'])assert.ok(!offshore.includes(wrong),wrong);
}
assert.ok(unknown.includes('还算不出，先补齐并核对金额')&&!unknown.includes('增值率（按原金额判定）'),'算不出比例时不显示精确值');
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


const mixed={story:'模拟询单｜虚构测试',sale:'1600000',saleBasis:'agreed',exampleKeys:'imported,rate'};
const fromDesk=render(mixed,{sale:'1600000.00'});
assert.match(fromDesk,/采用工作台已成交价/);
assert.match(fromDesk,/其他项目含模拟值/);
assert.doesNotMatch(fromDesk,/模拟报价|模拟售价|未采用工作台/);
assert.match(fromDesk,/80,000 元（模拟）/);
assert.doesNotMatch(render(mixed,{sale:'900000'}),/采用工作台已成交价/);
assert.doesNotMatch(render({...mixed,saleBasis:'target'},{sale:'1600000'}),/采用工作台已成交价|模拟报价/);
assert.doesNotMatch(render({saleBasis:'agreed'},{sale:simple.sale}),/模拟询单|模拟报价|含模拟值/);
for(const saleBasis of ['agreed','target']){
 const report=render({saleBasis,exampleKeys:'imported,sale',sale:'1564168'},{sale:'1600000'});
 assert.match(report,/模拟售价（整批不含税）/);
 assert.match(report,/模拟售价（不含税）/);
 assert.match(report,/未采用工作台成交价/);
 assert.match(report,/1,564,168 元（模拟）/);
 assert.doesNotMatch(report,/已成交价|1,600,000|1600000/);
}
