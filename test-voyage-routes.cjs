'use strict';
// 三条路线并排对比：同一批货，关税落在哪里、走海南多花多少、和基准比多赚多少，再把企业所得税算进去。
const assert=require('node:assert/strict');
globalThis.window=globalThis;
globalThis.document={addEventListener(){}};
require('./engine.js');require('./guide.js');require('./order-draft.js');require('./draft-ui.js');
const records=new Map();
globalThis.localStorage={getItem:k=>records.get(k)||null,setItem:(k,v)=>records.set(k,v)};
require('./voyage-data.js');require('./voyage-insight.js');
// 试算靠页面上的 input 事件驱动：把这个模块登记的监听函数留下来，后面用假页面驱动。
let onInput;
document.addEventListener=(type,fn)=>{if(type==='input')onInput=fn;};
const routes=require('./voyage-routes.js');
document.addEventListener=()=>{};
require('./voyage-report.js');
const {compare,yearly,yearLine,funding,fundLine,fundRows,afterTax,taxLine,taxRows}=routes;

// 达标且条件都自述符合：免关税那条路省下关税，减去少赚的费用。
const pass=compare({duty:42720,extra:8000,pass:true,blocked:false});
assert.equal(pass.ready,true);
assert.equal(pass.state,'assumed');
assert.deepEqual(pass.base,{duty:42720,extra:0,net:0});
assert.deepEqual(pass.exempt,{duty:0,extra:8000,net:34720});
assert.deepEqual(pass.taxed,{duty:42720,extra:8000,net:-8000});
assert.equal(pass.best,'exempt');
assert.equal(pass.landedNet,34720);
assert.equal(compare({duty:42720,extra:8000,pass:true,blocked:false,confirmed:true}).state,'confirmed');

// 没到 30%：免关税那条路走不了，这批货落在补税那条路上。
const short=compare({duty:42720,extra:8000,pass:false,blocked:true});
assert.equal(short.state,'ratio');
assert.equal(short.open,false);
assert.equal(short.best,'base');
assert.equal(short.landedNet,-8000);
// 比例够了但条件不符，同样走不了。
const barred=compare({duty:42720,extra:8000,pass:true,blocked:true});
assert.equal(barred.state,'conditions');
assert.equal(barred.best,'base');
// 走海南本身更便宜时，没达标也可能划算，但省的不是关税。
const cheaper=compare({duty:42720,extra:-2000,pass:false,blocked:true});
assert.equal(cheaper.best,'taxed');
assert.equal(cheaper.landedNet,2000);
// 关税本来就是 0：没有关税可省。
assert.equal(compare({duty:0,extra:8000,pass:true,blocked:false}).best,'base');
// 省下的关税刚好等于少赚的费用：持平，不说哪条更省。
assert.equal(compare({duty:8000,extra:8000,pass:true,blocked:false}).best,'base');
// 按分计算，不带浮点尾差。
assert.equal(compare({duty:1000.1,extra:0.3,pass:true,blocked:false}).exempt.net,999.8);
// 数字没齐时不出表，并说明缺哪一项。
assert.deepEqual(compare({duty:null,extra:8000,pass:true}).missing,['duty']);
assert.deepEqual(compare({duty:42720,extra:null,pass:true}).missing,['extra']);
assert.equal(compare({duty:NaN,extra:'8000'}).ready,false);
assert.equal(compare().ready,false);

// 按一年算：几批、合计、第几批回本。
assert.deepEqual(yearly({net:34720,batches:'24',oneOff:'300000'}),{batches:24,total:833280,once:300000,payback:9});
assert.deepEqual(yearly({net:34720,batches:'24',oneOff:''}),{batches:24,total:833280,once:0,payback:null});
for(const bad of ['','0','1e2','2.5','-3','100000'])assert.equal(yearly({net:34720,batches:bad,oneOff:''}),null,bad);
assert.deepEqual(yearly({net:34720,batches:'24',oneOff:'abc'}),{batches:24,total:833280,once:null,payback:null});
assert.deepEqual(yearly({net:-5,batches:'24',oneOff:'100'}),{batches:24,total:-120,once:100,payback:null});
for(const net of [0,0.004,-0.004])assert.deepEqual(yearly({net,batches:'24',oneOff:'100'}),{batches:24,total:0,once:100,payback:null});
for(const net of [null,undefined,NaN,Infinity,'']) {
  assert.equal(yearly({net,batches:'24'}),null);
  assert.match(yearLine({net,batches:'24'}),/每批差额.*核实/);
}
assert.match(yearLine({net:34720,batches:'24',oneOff:'300000'}),/合计多赚 833,280 元。.*未扣一次性投入.*300,000 元.*第 9 批回本/);
assert.match(yearLine({net:0.01,batches:'99999',oneOff:'999999999999.99'}),/合计多赚 999.99 元.*第 99,999,999,999,999 批回本/);
assert.match(yearLine({net:-999999999999.99,batches:'99999'}),/少赚 99,998,999,999,999,000.01 元/);
assert.ok(yearLine({net:10000,batches:'12',oneOff:'300000'}).includes('第 30 批回本，超过一年'));
assert.equal(yearLine({net:34720,batches:'',oneOff:''}),'填上一年做几批，就能看到一年合计。');
assert.ok(yearLine({net:34720,batches:'1e2',oneOff:''}).includes('1 到 99999'));

assert.equal(yearLine({net:-5,batches:'24',oneOff:''}),'一年 24 批，合计少赚 120 元。');
assert.match(yearLine({net:0,batches:'24',oneOff:'2500'}),/持平.*差额为 0 元.*无法.*收回/);
assert.ok(yearLine({net:34874.85,basis:'算上资金占用',batches:'24',oneOff:''}).startsWith('算上资金占用，一年 24 批'));
assert.ok(yearLine({net:35512,basis:'缴完企业所得税',batches:'24',oneOff:''}).startsWith('缴完企业所得税，一年 24 批，合计多赚 852,288 元'));
// 没免成关税还多赚的，一年合计也要写明是按哪种结果算的。
assert.equal(yearLine({net:3200,basis:'缴完企业所得税',open:false,batches:'12',oneOff:''}),'缴完企业所得税，一年 12 批，合计多赚 38,400 元。这是按没免成关税算的。');

// 增值税和资金占用的试算。留在内地做，进口当天就要垫付关税和增值税；走海南，货进内地时才缴。
const beef={duty:42720,imported:356000,exemptNet:34720,taxedNet:-8000,open:true};
const fund=funding({...beef,vatRate:'9',days:'45',fundRate:'3.5'});
assert.deepEqual(fund.vat,{base:35884.8,exempt:32040,taxed:35884.8},'免了关税，增值税的计税基数也小了');
assert.deepEqual(fund.saved,{exempt:154.85,taxed:339.19},'达标只算增值税晚缴的利息，没达标关税也晚缴');
assert.deepEqual(fund.net,{exempt:34874.85,taxed:-7660.81});
assert.equal(fund.landedNet,34874.85);
assert.equal(fund.best,'exempt');
// 没达标时，这批货落在补税那条路上。
const fundShort=funding({...beef,open:false,vatRate:'9',days:'45',fundRate:'3.5'});
assert.equal(fundShort.landedNet,-7660.81);
assert.equal(fundShort.best,'base');
// 利息可能把一条原本略亏的路变成略省。
assert.equal(funding({duty:1000,imported:100000,exemptNet:-100,taxedNet:-1100,open:true,vatRate:'13',days:'90',fundRate:'6'}).best,'exempt');
// 隔 0 天或利率为 0：没有资金占用的差别。
assert.deepEqual(funding({...beef,vatRate:'9',days:'0',fundRate:'3.5'}).saved,{exempt:0,taxed:0});
// 三项要填规整的数字；留空、科学计数法、超范围都不算。
for(const bad of [{vatRate:''},{days:''},{fundRate:''},{vatRate:'1e1'},{vatRate:'101'},{days:'4000'},{days:'1.5'},{fundRate:'-1'},{fundRate:'100.001'}])
  assert.equal(funding({...beef,vatRate:'9',days:'45',fundRate:'3.5',...bad}),null,JSON.stringify(bad));
assert.equal(funding({...beef,imported:0,vatRate:'9',days:'45',fundRate:'3.5'}),null,'没有进口金额就算不了增值税');
assert.equal(fundLine({...beef,vatRate:'',days:'',fundRate:''}),'三项都填上，表里会多出增值税和资金占用几行。');
assert.ok(fundLine({...beef,vatRate:'9',days:'x',fundRate:'3.5'}).includes('0 到 3650'));
assert.equal(fundLine({...beef,vatRate:'9',days:'45',fundRate:'3.5'}),'算上晚缴税少占用的资金，走海南整批多赚 34,874.85 元。');
assert.equal(fundLine({...beef,open:false,vatRate:'9',days:'45',fundRate:'3.5'}),'算上晚缴税少占用的资金，走海南整批少赚 7,660.81 元。这是按没免成关税算的。');
const added=fundRows(fund,true,'exempt');
for(const text of ['进口环节增值税','35,884.8 元','32,040 元','晚缴税少占用的资金','省 154.85 元','省 339.19 元','算上资金占用，整批','多赚 34,874.85 元','少赚 7,660.81 元','试算'])assert.ok(added.includes(text),text);
assert.ok(fundRows(fundShort,false,'base').includes('data-off'),'走不了的那一列照样划掉');
assert.equal(fundRows(null,true,'exempt'),'');
// 试算行只标自己属于哪一列；哪一列赚得最多由整张表统一标，不在行里各说各的。
assert.ok(added.includes('data-col="exempt"'));
assert.ok(!added.includes('data-best'));

// 企业所得税的试算。内地一般 25%，海南鼓励类企业 15%；15% 有自己的条件，和增值率到没到 30% 无关，所以海南两列都按海南税率。
const tax=afterTax({profit:'60000',exemptNet:34720,taxedNet:-8000,open:true,mainRate:'25',hainanRate:'15'});
assert.deepEqual(tax.profit,{base:60000,exempt:94720,taxed:52000},'省下的关税变成利润');
assert.deepEqual(tax.tax,{base:15000,exempt:14208,taxed:7800});
assert.deepEqual(tax.net,{exempt:35512,taxed:-800},'税后多赚 = 海南税后利润 - 内地税后利润');
assert.deepEqual(tax.rates,{main:25,hainan:15});
assert.equal(tax.landedNet,35512);
assert.equal(tax.best,'exempt');
// 没达标时落在关税照缴那一列；利润够大时，所得税的差别能把少赚变成多赚。
const taxShort=afterTax({profit:'60000',exemptNet:34720,taxedNet:-8000,open:false,mainRate:'25',hainanRate:'15'});
assert.equal(taxShort.landedNet,-800);
assert.equal(taxShort.best,'base');
const taxFlip=afterTax({profit:'100000',exemptNet:34720,taxedNet:-8000,open:false,mainRate:'25',hainanRate:'15'});
assert.equal(taxFlip.landedNet,3200);
assert.equal(taxFlip.best,'taxed');
// 两边税率一样：多赚的部分照样要缴所得税。
assert.deepEqual(afterTax({profit:'60000',exemptNet:34720,taxedNet:-8000,open:true,mainRate:'25',hainanRate:'25'}).net,{exempt:26040,taxed:-6000});
// 亏损不缴所得税，也不算以后年度弥补。
const taxLoss=afterTax({profit:'-10000',exemptNet:34720,taxedNet:-8000,open:true,mainRate:'25',hainanRate:'15'});
assert.deepEqual(taxLoss.tax,{base:0,exempt:3708,taxed:0});
assert.deepEqual(taxLoss.net,{exempt:31012,taxed:-8000});
// 按分计算。
assert.deepEqual(afterTax({profit:'100.05',exemptNet:0.1,taxedNet:-0.1,open:true,mainRate:'25',hainanRate:'15'}).tax,{base:25.01,exempt:15.02,taxed:14.99});
// 利润和两个税率都要填规整的数字。
for(const bad of [{profit:''},{profit:'abc'},{profit:'1e5'},{profit:'1.234'},{profit:'--5'},{mainRate:''},{mainRate:'101'},{hainanRate:'-1'},{hainanRate:'1e1'}])
  assert.equal(afterTax({profit:'60000',exemptNet:34720,taxedNet:-8000,open:true,mainRate:'25',hainanRate:'15',...bad}),null,JSON.stringify(bad));
assert.equal(afterTax({profit:'60000',exemptNet:null,taxedNet:-8000,open:true,mainRate:'25',hainanRate:'15'}),null);
// 利润带千分位照样认；填 -0 不显示成“-0 元”。
assert.equal(afterTax({profit:'60,000',exemptNet:34720,taxedNet:-8000,open:true,mainRate:'25',hainanRate:'15'}).landedNet,35512);
assert.ok(Object.is(afterTax({profit:'-0',exemptNet:34720,taxedNet:-8000,open:true,mainRate:'25',hainanRate:'15'}).profit.base,0));
const beefTax={exemptNet:34720,taxedNet:-8000,open:true,mainRate:'25',hainanRate:'15'};
assert.equal(taxLine({...beefTax,profit:''}),'填上留在内地做这批货的税前利润，表里会多出企业所得税几行。');
assert.ok(taxLine({...beefTax,profit:'六万'}).includes('亏损填负数'));
assert.ok(taxLine({...beefTax,profit:'60000',hainanRate:''}).includes('0 到 100'));
assert.equal(taxLine({...beefTax,profit:'60000'}),'缴完企业所得税，走海南整批多赚 35,512 元。');
assert.equal(taxLine({...beefTax,profit:'60000',open:false}),'缴完企业所得税，走海南整批少赚 800 元。这是按没免成关税算的。');
assert.equal(taxLine({...beefTax,profit:'100000',open:false}),'缴完企业所得税，走海南整批多赚 3,200 元。这是按没免成关税算的。');
const taxed=taxRows(tax,true,'exempt');
for(const text of ['这批货的税前利润','60,000 元','94,720 元','52,000 元','企业所得税','内地按 25%，海南按 15%','15,000 元','14,208 元','7,800 元','缴完企业所得税，整批','多赚 35,512 元','少赚 800 元','试算','data-col="taxed"'])assert.ok(taxed.includes(text),text);
assert.ok(taxRows(taxLoss,true,'exempt').includes('亏 10,000 元'),'亏损写成亏多少');
assert.ok(taxRows(taxShort,false,'base').includes('data-off'));
assert.ok(!taxed.includes('data-best'));
assert.equal(taxRows(null,true,'exempt'),'');

// 接进报告：数字取自报告已有的测算，和“整批多赚多少”那一行必须一致。
const simple={orderId:'test-pump',story:'在海南组装供水设备销往内地。',flow:'mainland',material:'电动齿轮泵',origin:'未知',
  imported:'80000',domestic:'20000',sale:'130000',rate:'6',extra:'500',baseline:'125000',compareMode:'mainland',process:'make'};
const totals=[{voyageAggregate:'import',type:'import',name:'电动齿轮泵',amount:'80000'},{voyageAggregate:'domestic',type:'domestic',name:'管件',amount:'20000'}];
function report(changes={},checks=[]){
  const s={...simple,...changes};
  const o={id:'test-pump',checks:{salesFlow:s.flow,...(s.regime?{importRegime:s.regime}:{})},materials:totals,businessDate:'2026-11-20',sale:s.sale,
    route:{compareMode:s.compareMode},draftComposer:{},voyage:{...s},receipt:'none'};
  records.set('hainan_trade_desk_v16',JSON.stringify({active:o.id,orders:[o]}));
  const before=records.get('hainan_trade_desk_v16');
  const view=VoyageData.view(s);
  const html=HainanVoyageReport.render({state:s,view,calc:view.calc,pair:{key:s.compareMode,base:'基准',plan:'海南'},
    yuan:n=>n.toLocaleString('zh-CN')+' 元',checks,missing:[],advice:[],saving:'试算',change:'试算',limit:'参考',rate:'30%',
    costPage:7,linkTo:(page,label)=>'<button data-go="'+page+'">'+label+'</button>'});
  assert.equal(records.get('hainan_trade_desk_v16'),before,'出对比表不改工单实录');
  return {html,calc:view.calc};
}
const ok=report();
for(const sale of ['129999.99','130000','130000.01']){
  const {html}=report({sale,extra:'0'});
  const row=html.match(/走海南多花的费用<\/th>.*?<\/tr>/)?.[0];
  assert.ok(row,'报告应列出三条路线的费用');
  assert.equal((row.match(/>0 元<\/td>/g)||[]).length,3,'不把零费用显示为负零');
}
assert.equal(ok.calc.net,4300,'报告原有的整批净额');
for(const text of ['data-report-routes="assumed"','同一批货，走海南能多赚多少钱','data-routes-answer','走海南，这批货比留在内地多赚 4,300 元。','少花的钱就是多赚的钱','aria-label="三条路线的整批对比"','留在内地做','在海南做，达标','在海南做，没达标',
  '4,800 元','多赚 4,300 元','少赚 500 元','这条赚得最多','按其余条件都满足试算','data-routes-year','data-net="4300"',
  'data-routes-fund','data-duty="4800"','data-imported="80000"','data-exempt="4300"','data-taxed="-500"','data-open="1"','data-lead="exempt"','data-official="exempt"','<tbody data-routes-fund-rows></tbody>',
  '增值税、资金占用和企业所得税可在下面试算',
  'data-routes-tax','<tbody data-routes-tax-rows></tbody>','data-routes-profit','data-routes-main','value="25"','data-routes-hainan','value="15"',
  '财税〔2020〕31号','财税〔2025〕3号','2027 年 12 月 31 日','省下的利息也并进利润','内地税率也请按实际填','主营业务收入占收入总额 60% 以上','实质性运营','不构成税务意见',
  'https://fgk.chinatax.gov.cn/zcfgk/c102416/c5202204/content.html'])assert.ok(ok.html.includes(text),text);
assert.ok(ok.html.indexOf('data-routes-answer')<ok.html.indexOf('<table'),'先回答多赚多少，再列表');
assert.ok(ok.html.includes('<span data-crown="exempt">这条赚得最多。</span>'));
assert.ok(ok.html.includes('<span data-crown="taxed" hidden>'));
assert.ok(!/<details[^>]*data-(?:best|lead)/.test(ok.html),'试算面板不带最划算的标记，免得被当成最划算的一列上色');
assert.ok(ok.html.indexOf('data-report-gates')<ok.html.indexOf('data-report-routes'),'对比表排在双门槛之后');
// 报告最上面那句总结论和首页问的是同一句话：多赚多少；成本变化那一行照旧写少花多花。
assert.ok(ok.html.includes('按本票输入，整批多赚 4,300 元'));
assert.ok(!ok.html.includes('按本票输入，整批试算'));
assert.ok(ok.html.indexOf('data-report-routes')<ok.html.indexOf('一、基本情况'),'对比表排在正文之前');

// 差一分钱没到 30%：中间那条路标明走不了，净额与报告原有口径一致。
const below=report({sale:'129999.99'});
assert.equal(below.calc.net,-500);
for(const text of ['data-report-routes="ratio"','增值率没到 30%，走不了','少赚 500 元','达标以后，整批能多赚 4,300 元','data-routes-fund','data-open="0"'])assert.ok(below.html.includes(text),text);
assert.ok(below.html.includes('走海南，这批货比留在内地少赚 500 元。这是按没免成关税算的。'));
assert.ok(below.html.includes('data-lead="base"'));
assert.ok(below.html.includes('按本票输入，整批少赚 500 元'));
assert.ok(below.html.includes('data-routes-tax'),'没到 30% 也可能适用 15% 所得税，照样能试算');
assert.ok(below.html.includes('data-routes-year'),'所得税可能把少赚变成多赚，所以一年合计的入口留着');
assert.ok(!/data-crown="\w+">/.test(below.html),'留在基准时哪一列都不标');
// 比例没到、条件也不符：不说“达标以后能多赚”。
const both=report({sale:'129999.99'},[{label:'实际工序',value:'仅换包装',fail:true}]);
assert.ok(both.html.includes('另有条件不符'));
assert.ok(!both.html.includes('达标以后，整批能多赚'));

// 已在海南生产的比较对象，换一套列名。
const island=report({compareMode:'island',paid:'4800',rate:''});
for(const text of ['照现在这样做','申请享惠，达标','申请了，没达标','多赚 4,300 元','进口环节增值税、消费税另按规定核算'])assert.ok(island.html.includes(text),text);
assert.ok(!island.html.includes('data-routes-fund '),'已在海南生产时，缴税时间没有差别，不出资金占用试算');
assert.ok(!island.html.includes('data-routes-tax '),'已在海南生产时，两边所得税率一样，不出所得税试算');
for(const text of ['同一批货，申请享惠能多赚多少钱','申请享惠，这批货比现在多赚 4,300 元。'])assert.ok(island.html.includes(text),text);
// 已在海南生产也能按批累计，即使申请方案不多赚。
assert.ok(report({compareMode:'island',paid:'4800',rate:'',sale:'129999.99'}).html.includes('data-routes-year'));
// 持平时不说多赚少赚。
const even=report({extra:'4800'}).html;
assert.ok(even.includes('走海南，这批货和留在内地赚得一样多。'));
assert.ok(even.includes('按本票输入，整批持平'));
// 关税或少赚的费用没填：不出表，给出去填的入口。
const blank=report({extra:''});
assert.ok(blank.html.includes('data-report-routes="missing"'));
assert.ok(blank.html.includes('data-go="7"'),'“去填成本”回到第 8 页（序号 7）');
assert.ok(!blank.html.includes('这条赚得最多'));
// 报告没给出整批净额的时候（工序还没定），不替它列数字，只说明原因。
const open=report({process:''});
assert.equal(open.calc.net,null);
assert.ok(open.html.includes('data-report-routes="withheld"'));
for(const text of ['多赚 ','少赚 ','这条赚得最多','data-routes-year','data-routes-tax'])assert.ok(!open.html.slice(open.html.indexOf('data-report-routes'),open.html.indexOf('一、基本情况')).includes(text),text);
// 少赚的费用带千分位：报告认，这里也认，两边数字一致。
const comma=report({extra:'1,000'});
assert.equal(comma.calc.net,3800);
for(const text of ['data-report-routes="assumed"','多赚 3,800 元','少赚 1,000 元'])assert.ok(comma.html.includes(text),text);
// 走海南反而便宜：少赚的费用是负数。
const saver=report({extra:'-200'});
for(const text of ['省 200 元','多赚 5,000 元','多赚 200 元'])assert.ok(saver.html.includes(text),text);
const cheaperBelow=report({sale:'129999.99',extra:'-2000.01'});
assert.equal(cheaperBelow.calc.net,2000.01,'没有免关税时，少花的费用仍能增加净收益');
for(const text of ['data-report-routes="ratio"','走海南，这批货比留在内地多赚 2,000.01 元。这是按没免成关税算的。','按本票输入，整批多赚 2,000.01 元'])assert.ok(cheaperBelow.html.includes(text),text);
// 进口金额的明细还没合计：沿用报告自己的说明，不叫人去补已经填过的税率。
const quoted=report({lineDrafts:JSON.stringify({imported:[{price:'1',qty:'2',fx:'1',fee:'0'}]}),quoteModes:JSON.stringify({imported:'pending'})});
assert.ok(quoted.html.includes('data-report-routes="withheld"'));
assert.ok(!quoted.html.includes('去填成本'));
// 没到 30% 而且税率没填：只缺关税这一项。
const norate=report({sale:'129999.99',rate:''});
assert.ok(norate.html.includes('data-report-routes="missing"'));
assert.ok(norate.html.includes('补上基础进口关税，'));
// 对比模块出错时，报告照常输出。
const real=globalThis.HainanVoyageRoutes.render;
globalThis.HainanVoyageRoutes.render=()=>{throw new Error('boom');};
assert.ok(report().html.includes('一、基本情况'));
globalThis.HainanVoyageRoutes.render=real;
// 进口料件的税已经全部缴清：没有晚缴一说，不出资金占用试算。
const settled=report({regime:'paid'});
assert.equal(settled.calc.net,-500);
const routeLink=html=>/<a href="routes\.html">([^<]+)<\/a>/.exec(html)?.[1];
assert.match(routeLink(settled.html),/一年合计/);
assert.doesNotMatch(routeLink(settled.html),/资金占用|晚缴|节息/,'已缴订单的链接不能邀请试算晚缴收益');
const fundingPanel=/<details\b[^>]*\bdata-routes-fund(?:\s|>)/;
assert.doesNotMatch(settled.html,fundingPanel);
assert.doesNotMatch(settled.html,/data-routes-fund-rows|data-routes-vat|省下的利息也并进利润/);
const bondedReport=report({regime:'bonded'}).html;
assert.match(bondedReport,fundingPanel);
assert.match(routeLink(bondedReport),/资金占用/);
// 出口和岛内销售不比较这三条路。
assert.ok(!report({flow:'export'}).html.includes('data-report-routes'));
// 没有加载对比模块时，报告照常输出。
const kept=globalThis.HainanVoyageRoutes;delete globalThis.HainanVoyageRoutes;
assert.ok(!report().html.includes('data-report-routes'));
globalThis.HainanVoyageRoutes=kept;
// 页面上的试算：资金占用、所得税、一年合计一层接一层；哪一列赚得最多、开头那句话都跟着最后一层的结果走。
function page(data,values={}){
  const keys=['data-routes-fund','data-routes-tax','data-routes-year','data-routes-fund-rows','data-routes-tax-rows','data-routes-fund-result','data-routes-tax-result',
    'data-routes-result','data-routes-answer','data-routes-vat','data-routes-days','data-routes-rate','data-routes-profit','data-routes-main','data-routes-hainan','data-routes-batches','data-routes-once'];
  const nodes=Object.fromEntries(keys.map(k=>[k,{value:values[k]??'',innerHTML:'',textContent:''}]));
  const crowns=['exempt','taxed'].map(k=>({dataset:{crown:k},hidden:true}));
  const sheet={dataset:{...data},querySelector:sel=>nodes[sel.slice(1,-1)]??null,querySelectorAll:sel=>sel==='[data-crown]'?crowns:[]};
  const type=(key,value)=>{nodes[key].value=value;onInput({target:{closest:()=>sheet}});};
  return {sheet,type,crowned:()=>crowns.filter(c=>!c.hidden).map(c=>c.dataset.crown),text:k=>nodes[k].textContent,rows:k=>nodes[k].innerHTML};
}
assert.equal(typeof onInput,'function');
const rates={'data-routes-main':'25','data-routes-hainan':'15'};
const p1=page({exempt:'34720',taxed:'-8000',open:'1',official:'exempt',lead:'exempt',net:'34720',duty:'42720',imported:'356000'},rates);
p1.type('data-routes-profit','60000');
assert.ok(p1.rows('data-routes-tax-rows').includes('多赚 35,512 元'));
assert.equal(p1.text('data-routes-answer'),'缴完企业所得税，走海南，这批货比留在内地多赚 35,512 元。');
assert.deepEqual(p1.crowned(),['exempt']);
p1.type('data-routes-batches','24');
assert.ok(p1.text('data-routes-result').startsWith('缴完企业所得税，一年 24 批，合计多赚 852,288 元'));
p1.type('data-routes-vat','9');p1.type('data-routes-days','45');p1.type('data-routes-rate','3.5');
assert.ok(p1.rows('data-routes-fund-rows').includes('多赚 34,874.85 元'));
assert.ok(p1.rows('data-routes-tax-rows').includes('多赚 35,643.62 元'),'所得税接着资金占用的结果算');
assert.ok(p1.text('data-routes-result').includes('855,446.88 元'));
// 资金占用清掉一项：那几行撤掉，所得税回到只按关税算的数。
p1.type('data-routes-days','');
assert.equal(p1.rows('data-routes-fund-rows'),'');
assert.ok(p1.rows('data-routes-tax-rows').includes('多赚 35,512 元'));
// 利润清掉：所得税几行撤掉，开头那句话和一年合计回到表里原来的数。
p1.type('data-routes-profit','');
assert.equal(p1.rows('data-routes-tax-rows'),'');
assert.equal(p1.text('data-routes-answer'),'走海南，这批货比留在内地多赚 34,720 元。');
assert.equal(p1.text('data-routes-result'),'一年 24 批，合计多赚 833,280 元。');
assert.equal(p1.sheet.dataset.lead,'exempt');
// 内地税率反而更低：缴完所得税走海南少赚，就不能再标“这条赚得最多”。
const low=page({exempt:'4300',taxed:'-500',open:'1',official:'exempt',lead:'exempt',net:'4300',duty:'4800',imported:'80000'},{'data-routes-main':'15','data-routes-hainan':'25'});
low.type('data-routes-profit','100000');
assert.equal(low.sheet.dataset.lead,'base');
assert.deepEqual(low.crowned(),[]);
assert.equal(low.text('data-routes-answer'),'缴完企业所得税，走海南，这批货比留在内地少赚 6,775 元。');
// 没到 30%，但所得税省得多：标到关税照缴那一列，并写明是按没免成关税算的。
const flip=page({exempt:'34720',taxed:'-8000',open:'0',official:'base',lead:'base',net:'-8000',duty:'42720',imported:'356000'},rates);
flip.type('data-routes-profit','100000');flip.type('data-routes-batches','12');
assert.equal(flip.sheet.dataset.lead,'taxed');
assert.deepEqual(flip.crowned(),['taxed']);
assert.equal(flip.text('data-routes-answer'),'缴完企业所得税，走海南，这批货比留在内地多赚 3,200 元。这是按没免成关税算的。');
assert.equal(flip.text('data-routes-result'),'缴完企业所得税，一年 12 批，合计多赚 38,400 元。这是按没免成关税算的。');
// 已在海南生产的报告没有这两处试算：只更新一年合计，别的不碰。
const plain={dataset:{net:'4300',open:'1',official:'exempt',lead:'exempt'},querySelectorAll:()=>[]};
const yearNode={value:'',textContent:''},batchNode={value:'2'};
plain.querySelector=sel=>({'[data-routes-result]':yearNode,'[data-routes-batches]':batchNode})[sel]??null;
onInput({target:{closest:()=>plain}});
assert.equal(yearNode.textContent,'一年 2 批，合计多赚 8,600 元。');
assert.equal(plain.dataset.lead,'exempt');
onInput({target:{closest:()=>null}});

// HTML 首屏和载入后的标题一致，先问业务流向，内销报价仍沿用原有步骤。
const fs=require('node:fs'),read=f=>fs.readFileSync(require('node:path').join(__dirname,f),'utf8');
assert.ok(read('index.html').includes('<h1 id="title" tabindex="-1">这批货，准备怎么走？</h1>'));
const voyage=read('voyage.js');
assert.ok(voyage.includes("['业务描述',0,'这批货，','准备怎么走','？','写一句手上的业务，告诉我们货从哪里来、成品准备卖到哪里。','general'"),'副题应提示货源和成品去向');
// 第 8 页已改为按报价算这单能留多少钱（V1.18.8）。
assert.ok(voyage.includes("['报价',3,'按这个价，','这单能留多少钱','？'"));
assert.ok(voyage.includes('costPage:costStep'),'报告把报价页的位置交给对比表');
assert.ok(!voyage.includes("'能免关税','吗？'"));
// 名称统一为海南税贸：页面标题、页头、报告抬头、专业工作台、小课堂都不再出现旧名；三处标志和浏览器图标用同一个图形。
const sources=['index.html','desk.html','app.js','classroom.js','evolution.js','order-navigation.js','voyage-report.js','server.py','research.py','README.md','harness/coach.mjs','harness/evolution.mjs'];
assert.ok(read('.gitignore').includes('海南税贸-*.json'),'导出的记录文件按新名称也不进仓库');
for(const f of sources)assert.ok(!read(f).includes('海南工贸'),f+' 还留着旧名称');
assert.ok(read('index.html').includes('<title>海南税贸 · 关税工作台</title>'));
assert.ok(read('index.html').includes('<strong>海南税贸</strong>'));
assert.ok(read('desk.html').includes('<title>海南税贸 · 整批成本测算工作台</title>'));
assert.ok(read('voyage-report.js').includes('海南税贸工作台'));
for(const f of sources)assert.ok(!read(f).includes('海南税\u8302'),f+' 还留着上一个名称');
// 路线比较页是网站的一页：首页页头有入口，页面带站名和回首页的链接，服务器放行这两个文件。
// 页头保留测算工具，进出口业务主线在描述下选择。
{const home=/<nav class="voyage-lines" aria-label="政策与测算">([\s\S]*?)<\/nav>/.exec(read('index.html'));
  const route=/<nav class="voyage-lines" aria-label="测算工具">([\s\S]*?)<\/nav>/.exec(read('routes.html'));
  assert.ok(home&&route,'首页和路线页都有测算工具导航');
  assert.match(home[1],/<a href="\.\/\?policy=home" data-policy-entry>封关政策<\/a>/);
  assert.match(home[1],/<a href="routes\.html"[^>]*>路线比较<\/a>[\s\S]*<a href="\.\/\?journey=1"[^>]*>关税测算<\/a>/);
  assert.match(route[1],/<a href="routes\.html" aria-current="page"[^>]*>路线比较<\/a>[\s\S]*<a [^>]*data-journey-link[^>]*>关税测算<\/a>/);
  assert.doesNotMatch(/<nav class="voyage-tools"[\s\S]*?<\/nav>/.exec(read('index.html'))[0],/路线比较/,'路线比较不再混在辅助工具里');}
// 首页使用同一笔业务描述，随选择提供对应路线与资料入口。
for(const label of ['查看本单出海路线','进入出口准备','比较两地加工成本','进入进口准备','逐项核对发运资料','逐项核对进口业务','询价比价或逐项核对','询价或比两家到厂价'])
  assert.ok(voyage.includes(label),label);
// 路线页读关税测算的条件答案，改的金额交回同一笔业务，并能直接去核对 6 项条件。
const releaseVersion = /data-release="([^"]+)"/.exec(read('index.html'))[1];
// 每个脚本的 rev 都由自身的 Git 源码生成。Windows 检出时可能换成 CRLF。
function versionedScript(file) {
  const source = read(file).replace(/\r\n/g, '\n');
  const digest = require('node:crypto').createHash('sha256').update(source).digest('hex').slice(0,12);
  return file+'?v='+releaseVersion+'&amp;rev='+digest;
}
assert.ok(read('index.html').includes('<script defer src="'+versionedScript('voyage.js')+'"></script>'));
assert.ok(read('routes.html').includes('<script src="'+versionedScript('route-handoff.js')+'"></script>'));
assert.ok(read('routes.html').includes('window.HainanRouteHandoff'));
for(const call of ['.conditions(','.savePending(','.requestConditions('])assert.ok(read('routes.html').includes('handoff'+call),'路线页用到 '+call);
// 主线里按明细、目标价或分料件计税的栏，不交回主线。指定订单、无编号及过期链接由浏览器回归覆盖。
assert.match(read('routes.html'),/handoff\.locked\(stage, order\)/);
assert.match(read('routes.html'),/filter\(k => !lockedFields\[k\]\)/);
assert.doesNotMatch(read('routes.html'),/id="confirmed"/,'不再要求先勾“已核对”才给结果');
assert.match(read('routes.html'),/data-route-check[^>]*>[^<]*核对/);
assert.ok(read('voyage.js').includes('window.HainanRouteHandoff'));
for(const call of ['.takePending(','.takeGoto('])assert.ok(read('voyage.js').includes('handoff'+call),'测算主线用到 '+call);
assert.ok(read('index.html').includes('<script defer src="'+versionedScript('route-handoff.js')+'"></script>'));
// 关税测算的结论页能回到路线比较看完整对比。
assert.match(read('voyage-routes.js'),/href="routes\.html"[^>]*>[^<]*路线比较/);
assert.match(read('routes.html'),/<title>这批货走哪条路最划算 · 海南税贸<\/title>/);
// 四个站名都回业务首页，沿用同一开场的站内返回规则。专业台另有精确回单的入口。
assert.match(read('routes.html'),/<a class="home" href="\.\/\?intro=0" aria-label="海南税贸首页">[\s\S]*?<strong>海南税贸<\/strong>/);
for(const file of ['index.html','compare.html'])assert.ok(read(file).includes('href="./?intro=0" aria-label="海南税贸首页"'),file);
assert.ok(read('order-navigation.js').includes("link('海南税贸','./?intro=0')"));
assert.ok(read('order-navigation.js').includes("'继续测算':'回到业务描述',journeyUrl(id)"));
assert.ok(read('opening-film.js').includes("url.searchParams.get('intro') !== '0'"));
// 这一页用网站自己的配色和字体：深海蓝底、米白纸面、同一套界面字体；不再带演示页那套灰蓝和荧光黄。
assert.ok(read('routes.html').includes('data-release="'+releaseVersion+'"'));
assert.ok(read('routes.html').includes('<link rel="stylesheet" href="typography.css?v='+releaseVersion+'">'));
for(const color of ['#132b37','#f8f6ed','#b27b53','#e3ede4'])assert.ok(read('routes.html').includes(color),'用到网站的颜色 '+color);
for(const stale of ['#eef2f4','#ffe27a','harmonyos'])assert.ok(!read('routes.html').toLowerCase().includes(stale),'演示页的样式已换掉 '+stale);
// 脚本画出来的每一种格子都有对应的样式。
{const style=/<style>([\s\S]*?)<\/style>/.exec(read('routes.html'))[1];
  for(const cls of ['best','off','gain','cost','nil','words','total','why','now','gauge'])assert.match(style,new RegExp('[.]'+cls+'[^a-z-]'),'有 .'+cls+' 的样式');
  assert.match(read('routes.html'),/<main>[\s\S]*<div class="sheet">[\s\S]*<\/main>/);}
assert.ok(read('routes.html').includes(/<svg viewBox="0 0 48 48"[^>]*><path d="([^"]+)"/.exec(read('index.html'))[1]),'页头用同一个标志');
assert.ok(read('routes.html').includes('<script src="'+versionedScript('route-calc.js')+'"></script>'));
assert.doesNotMatch(read('routes.html'),/海南工贸|演示用|· 演示/);
for(const name of ['routes.html','route-calc.js','route-handoff.js'])assert.ok(read('server.py').includes('"'+name+'"'),name+' 在放行名单里');
const mark=/<path d="([^"]+)"\/>/.exec(read('favicon.svg'))?.[1];
assert.ok(mark&&mark.length>80,'浏览器图标里有新标志的图形');
for(const f of ['index.html','desk.html','classroom.js'])assert.ok(read(f).includes(mark),f+' 用的是同一个标志');
for(const f of ['desk.html','classroom.js','order-navigation.js'])assert.ok(!read(f).includes('✳'),f+' 不再用旧的星芒符号');
assert.ok(read('order-navigation.js').includes("querySelector('.brandmark svg')"),'工作台顶栏沿用页面里的同一个标志');
// 参考结论按状态上色并配文字：两道门槛都过（绿）、比例够但条件待核（琥珀）、不适用（砖红）。
// 申报确认编号要实际成单、申报后才有，结论里不再把它当作还差的条件。
assert.ok(read('voyage.js').includes("'比例和 6 项条件都符合。'"));
assert.doesNotMatch(read('voyage.js'),/还需取得海关申报确认编号|请取得本票内销申报确认编号/);
assert.ok(read('voyage.js').includes("'比例已达标，还需核对：'"));
assert.ok(!read('voyage.js').includes('增值率达到门槛，仍需核对企业备案、实际工序及货物例外。'),'不再笼统地说仍需核对备案和工序');
assert.match(read('voyage.js'),/tone:verdictTone\(c\)/);
assert.match(read('voyage-report.js'),/concl-verdict"'\+\(ctx\.tone\?' data-tone="'/);
// 用客户目标价、示例金额或模拟询单时，条件都符合也只给琥珀色的“按试算数通过”；回执、比例、去向、冲突都要先过。
assert.match(read('voyage.js'),/function verdictTone\(c\)\{[^}]*c\.scope!=='mainland'\|\|c\.pass!==true\|\|c\.reason\|\|c\.error/);
assert.match(read('voyage.js'),/allClear\?\(provisional\(\)\?'trial':'ok'\)/);
assert.ok(read('voyage.js').includes('按目前的试算数，比例和 6 项条件都符合'));
for(const label of ['两道门槛均已通过 · 按企业自述','比例已达标 · 条件待核','按试算数通过 · 待确认'])assert.ok(read('voyage-report.js').includes(label),label);
for(const [tone,color] of [['ok','#2f7d5b'],['wait','#b9812c'],['trial','#b9812c'],['no','#a8432f']])assert.match(read('spatial.css'),new RegExp('concl-verdict\\[data-tone="'+tone+'"\\][^}]*'+color));
// 体验走查的修复：路线页预填常用成本假设；先比路线和商机进来的业务按实际成交价；报价页自动带出基础关税和享惠费用；
// 结论里两项办理手续单独标出；金额可按“万”填写并回显读法。
assert.match(read('routes.html'),/: edits\[key\] \?\? item\[key\] \?\? costs\[key\] \?\? ''/);
assert.match(read('routes.html'),/vatRate: '13'/);
assert.ok(read('routes.html').includes('常用假设'));
// 去路线比较不改这笔业务在关税测算里的内销价口径和进度：两个入口进来，同样的数得到同样性质的结论。
{const body=/function compareRoutes\(\)\{[\s\S]*?\n  \}/.exec(read('voyage.js').replace(/\r\n/g,'\n'))[0];
  assert.doesNotMatch(body,/saleBasis/);
  assert.match(body,/if\(!known\(\)\)\{navigate\(1\)/,'已经建好的业务不再被置回第二页');}
// 从路线页回来：销售去向没答先回第二页；条件都符合去参考结论，否则去条件核对。
assert.match(read('voyage.js'),/!salesFlow\(\)\?1:target==='report'\?reportStep:conditionsStep/);
assert.match(read('routes.html'),/checks\.verdict === 'ok' \? 'report' : 'conditions'/);
// 关税测算里按客户目标价填的内销价，路线页也带过来。
assert.doesNotMatch(read('routes.html'),/key === 'sale' && stage\.saleBasis === 'target'\) continue/);
assert.match(read('voyage.js'),/function prefillQuote\(\)/);
assert.match(read('voyage.js'),/i===costStep&&!fromLesson\)prefillQuote\(\)/);
// 条件核对表只列六项适用条件，不再列申报确认编号和其他应征情形两行。
assert.equal((read('voyage.js').match(/procedure:true/g)||[]).length,0);
assert.doesNotMatch(read('voyage.js'),/进入内地前的申报确认编号|其他应征进口关税情形/);
assert.match(read('voyage-report.js'),/二、六项条件核对/);
assert.match(read('voyage.js'),/HainanVoyageInsight\.amountText\(/);
assert.match(read('voyage.js'),/data-readback="/);
// 路线页金额栏也认“万”，并回显读法。
assert.ok(read('routes.html').includes('<script src="'+versionedScript('voyage-insight.js')+'"></script>'));
assert.match(read('routes.html'),/insight\.amountText\(raw, \{ negative: key === 'extraPerBatch', maxDigits: 12 \}\)/);
assert.equal((read('routes.html').match(/<small class="reading" id="reading-/g)||[]).length,5);
// 审查修复：金额读取用同一个解析规则；页面重画后仍标出填错的金额；报价页自动带出的只填一次、上游变了就跟着更新；
// 这两个标记随业务保存；路线页把“用户没动过的常用假设”标出来交接；交接时考虑按描述推断的比较对象。
assert.match(read('voyage.js'),/function nval\(k\)\{[^}]*HainanVoyageInsight\.amountText/);
assert.match(read('voyage.js'),/function markAmounts\(\)/);
assert.match(read('voyage.js'),/quoteAutoDone/);
assert.match(read('voyage-data.js'),/'quotePrefilled','quoteAutoDone'/);
assert.match(read('routes.html'),/handoff\.savePending\(store, order\.id, edited\(\), journeyValues, Date\.now\(\), assumed\(\)\)/);
assert.match(read('voyage.js'),/applyPending\(state,pending,\{mode:/);
console.log('voyage routes ok');
