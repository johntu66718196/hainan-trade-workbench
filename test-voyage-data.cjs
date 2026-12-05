'use strict';
const assert=require('node:assert/strict');
globalThis.document={addEventListener(){}};
require('./engine.js');require('./guide.js');require('./order-draft.js');require('./draft-ui.js');
const data=new Map();globalThis.localStorage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
let opened,requests=[];
globalThis.location={assign:v=>opened=v};
globalThis.fetch=async(url,init)=>{
  const body=init.body?JSON.parse(init.body):null;requests.push([url,body]);
  const response=url==='api/assist'?{mode:'live',answer:'需要按本票核对工序。'}:{ok:true,mode:'partial',subject:{product:body?.product||'阀门'},sources:[],summary:'测试源',tradeIntent:{flow:'mainland',basis:'stated'}};
  return {ok:true,json:async()=>response};
};
require('./story-intake.js');require('./voyage-data.js');
const v=globalThis.VoyageData;
const state={story:'想进口阀门零件，在海南组装，再卖到内地。报价400000元，电话13812345678',company:'',publicSpec:'',orderId:'',sale:'700000',imported:'400000',domestic:'100000',rate:'6',extra:'3000',baseline:'650000',process:'make',exampleKeys:''};
const order=(s=state)=>JSON.parse(data.get('hainan_trade_desk_v16')).orders.find(o=>o.id===s.orderId);
async function run(){
 for(const story of ['11231','！！！！','阀门','在海南加工后内销']){
   await assert.rejects(v.start({story}),/货|处理/);
   assert.equal(requests.length,0);
   assert.equal(data.has('hainan_trade_desk_v16'),false,'无效描述不能产生已开始记录');
 }
 const initial=v.start(state);assert.ok(state.orderId);const d=await initial;
 assert.equal(d.status,'partial');assert.equal(d.product,'阀门');
 assert.equal(d.calc.rate,40);assert.equal(d.calc.pass,true);assert.equal(d.calc.duty,24000);assert.equal(d.calc.net,21000);assert.equal(d.calc.percent,3.23);
 assert.equal(order().sale,'700000');
 assert.doesNotMatch(JSON.stringify(requests[0][1]),/400000|13812345678|700000/);
 const first=state.orderId;await v.start(state);assert.equal(requests.length,1);assert.equal(state.orderId,first);
 state.company='甲有限公司';await v.start(state);assert.equal(state.orderId,first);assert.equal(requests.length,2);
 const radio=await v.ask({scene:2,state,question:'在海南组装阀门，算实质性加工吗？'});assert.equal(radio.mode,'live');
 assert.doesNotMatch(JSON.stringify(requests.at(-1)[1]),/400000|13812345678|700000/);
 const count=requests.length;await v.ask({scene:1,state,question:'报价400000元可以吗？'});assert.equal(requests.length,count);
 state.compareMode='island';state.paid='12000';let island=v.sync(state);
 assert.equal(order().route.compareMode,'island');assert.equal(order().draftComposer.dutyTrial.paid,'12000');
 assert.equal(island.calc.net,9000);state.paid='';assert.equal(v.sync(state).calc.net,null);
 state.compareMode='mainland';assert.equal(v.sync(state).calc.net,21000);
 state.process='pack';let result=v.sync(state);assert.equal(result.calc.net,-3000);
 state.exampleKeys='imported,rate,sale';state.process='make';result=v.sync(state);
 assert.equal(order().sale,'');assert.equal(order().materials.some(x=>x.kind==='import'),false);assert.equal(result.calc.rate,40);
 v.open(state);assert.ok(opened.includes(encodeURIComponent(first)));
 state.story='进口咖啡豆在海南烘焙再卖到内地';await v.start(state);assert.notEqual(state.orderId,first);assert.ok(JSON.parse(data.get('hainan_trade_desk_v16')).orders.some(x=>x.id===first));
 const eight={story:'进口椰子，在海南加工成椰汁，再卖到内地。',product:'椰子汁',material:'椰子',origin:'越南',
     publicSpec:'植物蛋白饮料',processDetail:'破壳、研磨、过滤、灭菌',filingStatus:'no',compareMode:'mainland',
     company:'海南公开企业',sale:'700000',imported:'400000',domestic:'100000',rate:'4',extra:'3000',baseline:'600000',process:'make'};
 await v.start(eight);
 const plant={story:'温州企业拟到海南设厂生产阀门，海南工厂尚未备案，内销至广东。',legal:'no',filingStatus:'no',industry:'yes',
   flow:'mainland',compareMode:'mainland',process:'make',exceptions:'clear',regime:'bonded',imported:'200000',domestic:'50000',sale:'350000',rate:'3.6',extra:'1700',baseline:'300000'};
 await v.start(plant);
 const projection=v.view(plant).calc;
 assert.equal(projection.net,-1700);assert.equal(projection.planned.net,5500);assert.equal(projection.planned.percent,1.83);
 assert.equal(order(plant).checks.enterprise,'no');assert.equal(order(plant).checks.filing,'no');
 plant.process='pack';assert.equal(v.sync(plant).calc.planned.net,null);
 plant.process='make';plant.exceptions='hit';assert.equal(v.sync(plant).calc.planned.net,null);
 plant.exceptions='clear';plant.sale='300000';assert.equal(v.sync(plant).calc.planned.net,null);
 plant.compareMode='island';assert.equal(v.sync(plant).calc.planned,null);
 await v.start(eight,{force:true});
 const publicPacket=requests.at(-1)[1],official=order(eight);
 assert.deepEqual(publicPacket.originFacts,[{goods:'椰子',country:'越南'}]);
 assert.equal(publicPacket.product,'椰子汁');assert.match(publicPacket.spec,/灭菌/);
 assert.doesNotMatch(JSON.stringify(publicPacket),/400000|700000|3000|600000/);
 assert.equal(official.product,'椰子汁');assert.equal(official.materials[0].name,'椰子');
 assert.equal(official.checks.filing,'no');assert.equal(v.view(eight).calc.blocked,true);
 eight.filingStatus='yes';
 const corrected=v.sync(eight);
 assert.equal(corrected.confirmed,false);assert.equal(corrected.calc.blocked,false);
 assert.equal(corrected.calc.net,13000);
 eight.product='椰浆';v.sync(eight);
 assert.equal(v.view(eight).status,'stale');assert.equal(v.view(eight).sources.length,0);
 eight.origin='东南亚';await v.start(eight);
 assert.equal(requests.at(-1)[1].originFacts,undefined);assert.match(requests.at(-1)[1].spec,/原产地线索：东南亚/);
 for (const [index,stage] of ['business','price','company','goods','process','eligibility','cost','report'].entries()) {
   await v.ask({scene:index,state:eight,question:'这一步我该先核对什么？'});
   const sent=requests.at(-1)[1];
   assert.equal(sent.stage,stage);assert.doesNotMatch(JSON.stringify(sent),/400000|700000|3000|600000/);
 }
 const workbook=JSON.parse(data.get('hainan_trade_desk_v16')), amended=workbook.orders.find(o=>o.id===eight.orderId);
 amended.sale='800000';amended.checks.filing='no';
 amended.orderDraft.fields.push({path:'checks.filing',status:'confirmed'});
 data.set('hainan_trade_desk_v16',JSON.stringify(workbook));
 const restored={...eight};v.restore(restored);
 assert.equal(restored.sale,'800000');assert.equal(restored.filingStatus,'no');assert.equal(v.view(restored).filingLocked,true);
 restored.filingStatus='yes';v.sync(restored);assert.equal(order(restored).checks.filing,'no');
 // An earlier version lacks every newly introduced key; upgrading blank input must preserve facts.
 const oldBook=JSON.parse(data.get('hainan_trade_desk_v16')),prior=oldBook.orders.find(o=>o.id===first);
 delete prior.voyage.product;prior.product='已在专业工单核对的阀门';
 data.set('hainan_trade_desk_v16',JSON.stringify(oldBook));
 const migrated={...prior.voyage,orderId:first,product:''};
 v.sync(migrated);assert.equal(order(migrated).product,'已在专业工单核对的阀门');
 v.restore(migrated);assert.equal(migrated.product,'已在专业工单核对的阀门');
 // A V1.13 order may contain a previous subtotal and a second unfinished row.
 const oldQuote={story:'咖啡机厂进口水泵和加热芯，在海南装配后销往内地。',flow:'mainland',compareMode:'mainland',orderId:'',imported:'50000.00',domestic:'20000',sale:'117000',process:'make',rate:'3',extra:'500',baseline:'125000'};
 await v.start(oldQuote);
 const known={price:'500',qty:'100',fx:'1',fee:'0'}, unfinished={price:'',qty:'100',fx:'1',fee:'0'};
 oldQuote.lineDrafts=JSON.stringify({imported:[known,unfinished]});
 const legacyBook=JSON.parse(data.get('hainan_trade_desk_v16'));
 const savedOrder=legacyBook.orders.find(x=>x.id===oldQuote.orderId);
 savedOrder.voyage.lineDrafts=oldQuote.lineDrafts;
 delete savedOrder.voyage.quoteModes;
 data.set('hainan_trade_desk_v16',JSON.stringify(legacyBook));
 v.restore(oldQuote);
 assert.equal(oldQuote.imported,'50000.00');
 assert.equal(v.view(oldQuote).calc.pass,null);
 assert.match(v.view(oldQuote).calc.reason,/第 2 行.*单价/);
 v.open(oldQuote);
 assert.equal(order(oldQuote).materials.find(x=>x.voyageAggregate==='import').amount,'');
 assert.equal(v.view(oldQuote).calc.net,null);
 assert.equal(order(oldQuote).draftComposer.dutyTrial.quotePending,true);
 // A separately verified aggregate is authoritative without deleting historic evidence.
 oldQuote.quoteModes=JSON.stringify({imported:'total'});v.sync(oldQuote);
 assert.equal(v.view(oldQuote).calc.pass,true);
 oldQuote.quoteModes='';
 oldQuote.lineDrafts=JSON.stringify({imported:[known,{...unfinished,price:'400'}]});
 assert.match(v.view(oldQuote).calc.reason,/明细已更改/);
 oldQuote.imported='90000';v.sync(oldQuote);
 assert.equal(v.view(oldQuote).calc.pass,false);
 assert.equal(v.view(oldQuote).calc.rate.toFixed(2),'6.36');
 const rows=[{name:'光源',amount:'50000',rate:'3',basis:'示例依据'},{name:'驱动板',amount:'30000',rate:'8',basis:''}];
 const mixed={...oldQuote,exampleKeys:'',story:'进口光源与驱动板生产舞台灯，在海南加工后销往内地。',orderId:'',lineDrafts:'{}',sale:'130000',imported:'80000',dutyMode:'lines',dutyRows:JSON.stringify(rows)};
 await v.start(mixed);
 let calc=v.view(mixed).calc;
 assert.equal(calc.pass,true);assert.equal(calc.duty,3900);assert.equal(calc.net,3400);assert.equal(calc.percent,2.72);
 assert.equal(HainanCalc.calculate(order(mixed)).route.baseDuty,3900,'详细工单须按同一组分项税率计税');
 const exported=order(mixed).draftComposer.dutyTrial;
 assert.equal(exported.mode,'lines');assert.equal(exported.estimate,'3900');assert.equal(exported.paid,'');assert.equal(exported.rows[0].basis,'示例依据');
 assert.equal(HainanGuide.dutyExposure(exported),3900);
 assert.equal(HainanGuide.dutyExposure({...exported,quotePending:true}),null);
 assert.equal(v.dutyByLine({...mixed,dutyRows:JSON.stringify([{...rows[0],rate:'0'},rows[1]])}).duty,2400);
 assert.match(v.dutyByLine({...mixed,dutyRows:JSON.stringify([rows[0]])}).error,/一致/);
 assert.equal(v.view({...mixed,dutyRows:JSON.stringify([rows[0]])}).calc.net,null);
 assert.equal(v.dutyByLine({...mixed,dutyRows:JSON.stringify([{...rows[0],rate:''},rows[1]])}).duty,null);
 assert.equal(v.dutyByLine({...mixed,imported:'0.02',dutyRows:JSON.stringify([{name:'甲',amount:'0.01',rate:'50'},{name:'乙',amount:'0.01',rate:'50'}])}).duty,0.02);
 assert.equal(v.quoteLines('domestic',[{price:'113',vat:'13',fee:'0'}]).total,100);
 assert.equal(v.quoteLines('sale',[{price:'113',qty:'2',vat:'13',rebate:'0'}]).total,200);
 assert.match(v.quoteLines('sale',[{price:'1',qty:'2',vat:'0',rebate:'3'}]).message,/折扣/);
 // 第 7–13 页并成一页后全程 9 页：旧记录里按 15 页存的页码要换算过来。
 const blank={step:0,furthest:0,story:'',acceptedStory:'',orderId:''};
 const keep=progress=>{const book=JSON.parse(data.get('hainan_trade_desk_v16'));book.orders.find(o=>o.id===first).voyageProgress=progress;data.set('hainan_trade_desk_v16',JSON.stringify(book));};
 for(const [was,now] of [[5,5],[6,6],[7,6],[10,6],[12,6],[13,7],[14,8]]){
   keep({step:was,label:'旧页',furthest:14});
   const back=v.resume(first,blank,blank);
   assert.equal(back.step,now,'旧第 '+(was+1)+' 页回到新第 '+(now+1)+' 页');assert.equal(back.furthest,8);
 }
 const onCost=v.resume(first,blank,blank);onCost.step=7;onCost.furthest=7;v.checkpoint(onCost,'收益');
 assert.equal(v.resume(first,blank,blank).step,7,'按新页码存的进度不再换算');
 keep({step:99,furthest:99,layout:2});assert.equal(v.resume(first,blank,blank).step,8,'越界的页码收回到最后一页');
 const priced={story:'进口阀门部件，在海南装配后卖到内地。',flow:'mainland',imported:'400000',domestic:'100000',orderId:'',saleBasis:'target',sale:'650000'};
 await v.start(priced);
 assert.equal(order(priced).sale,'','目标报价不能写成已成交');
 assert.equal(v.view(priced).calc.rate,30);
 priced.saleBasis='agreed';priced.sale='700000';v.sync(priced);
 assert.equal(order(priced).sale,'700000');
 priced.saleBasis='target';priced.sale='650000';v.sync(priced);
 assert.equal(order(priced).sale,'700000');assert.equal(v.restore(priced).sale,'650000');
 assert.equal(v.view(priced).calc.rate,30);assert.equal(v.view(priced).calc.confirmed,false);
 const reopened=v.resume(priced.orderId,{},{});assert.equal(reopened.sale,'650000');assert.equal(reopened.saleBasis,'target');
 const oldPricingBook=JSON.parse(data.get('hainan_trade_desk_v16')),oldPricing=oldPricingBook.orders.find(o=>o.id===priced.orderId);
 delete oldPricing.voyage.saleBasis;oldPricing.voyage.sale=oldPricing.sale;
 data.set('hainan_trade_desk_v16',JSON.stringify(oldPricingBook));
 const historic=v.resume(priced.orderId,{},{saleBasis:'target'});
 assert.equal(historic.saleBasis,'');assert.equal(historic.sale,'700000');
 historic.sale='680000';v.sync(historic);
 assert.equal(order(historic).sale,'700000');assert.equal(v.restore(historic).sale,'680000');
 console.log('八页同单数据、字段问答、历史恢复、核查有效性、已确认项保护和成本比较通过。');
}
run().catch(err=>{console.error(err);process.exitCode=1;});

