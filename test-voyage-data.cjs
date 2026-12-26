'use strict';
const assert=require('node:assert/strict');
globalThis.document={addEventListener(){}};
require('./engine.js');require('./guide.js');require('./order-draft.js');require('./draft-ui.js');
const data=new Map();globalThis.localStorage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
let opened,requests=[];
globalThis.location={assign:v=>opened=v};
globalThis.fetch=async(url,init)=>{
  const body=init.body?JSON.parse(init.body):null;requests.push([url,body]);
  const response=url==='api/assist'?{mode:'live',answer:'需要按本票核对工序。'}:{ok:true,mode:'partial',subject:{product:body?.product||'阀门'},sources:[],summary:'测试源',tradeIntent:{flow:'mainland',basis:'stated'}};
  return {ok:true,json:async()=>response};
};
const handoff=require('./route-handoff.js');
require('./story-intake.js');require('./voyage-data.js');
const v=globalThis.VoyageData;
const state={story:'想进口阀门零件，在海南组装，再卖到内地。报价400000元，电话00000000000',company:'',publicSpec:'',orderId:'',sale:'700000',imported:'400000',domestic:'100000',rate:'6',extra:'3000',baseline:'650000',process:'make',exampleKeys:''};
const order=(s=state)=>JSON.parse(data.get('hainan_trade_desk_v16')).orders.find(o=>o.id===s.orderId);
{
 const key='hainan_trade_desk_v16';
 const s={...state,orderId:'mock-mix',acceptedStory:state.story,imported:'1000000',domestic:'0',sale:'1800000',
   flow:'mainland',process:'make',legal:'yes',product:'虚构品名',saleBasis:'agreed',compareMode:'mainland',dutyMode:'single'};
 const o={id:s.orderId,voyage:{...s},sale:s.sale,product:s.product,checks:{salesFlow:'mainland',process:'unknown',enterprise:'unknown'},
   materials:[{kind:'import',voyageAggregate:'import',amount:'1000000',rate:'12'},
     {kind:'domestic',voyageAggregate:'domestic',amount:'0'},
     {kind:'domestic',taxBasis:'gross',amount:'565000',vatRate:'13'}]};
 const save=()=>data.set(key,JSON.stringify({active:o.id,orders:[o]}));
 save();
 assert.ok(v.identityReview(s,['product'])?.order,'组合主体条件待核时，单独填写的法人信息也不能默认为另一产品适用');
 assert.equal(v.restore({...s}).domestic,'500000');
 assert.equal(v.view(s).detailedMaterials.domestic,2);
 assert.equal(v.view(s).calc.rate,20);
 o.materials[1].amount='100000';
 o.materials.push({kind:'import',amount:'200000',rate:'10',name:'虚构部件'});
 save();
 const before=data.get(key);
 for(const fresh of [v.restore({...s}),v.routeDutyBasis(o),v.reportSnapshot(s).fresh]){
   assert.equal(fresh.imported,'1200000');
   assert.equal(fresh.domestic,'600000');
   assert.equal(v.view(fresh).calc.rate,0);
 }
 assert.equal(data.get(key),before);
 const two={...s,rate:'12',imported:'1200000',domestic:'600000'};
 o.materials[0].name='第一批次';
 save();
 const original=JSON.stringify(o);
 const priced=v.view(two).calc;
 assert.equal(priced.duty,140000,'100 万 × 12% 和另 20 万 × 10%，不得把首项税率套给全批');
 assert.ok(priced.lineDuty.desk);
 assert.equal(priced.lineDuty.total,1200000);
 assert.equal(JSON.stringify(order(s)),original);
 o.materials[3].rate='0';save();
 assert.equal(v.view(two).calc.duty,120000);
 o.materials[3].rate='';save();
 assert.equal(v.view(two).calc.duty,null);
 assert.match(v.view(two).calc.lineDuty.error,/税率/);
 o.materials[3].rate='10';o.materials[0].rate='';
 o.materials[0].voyageDutyRows=[{name:'甲',amount:'800000',rate:'12'},{name:'乙',amount:'200000',rate:'6'}];
 save();
 assert.equal(v.view(two).calc.duty,128000);
 o.materials[0].voyageDutyRows[1].amount='300000';save();
 assert.equal(v.view(two).calc.duty,null);
 o.materials[2].taxBasis='unknown';save();
 assert.equal(v.restore({...s}).domestic,'');
 assert.equal(v.view(s).calc.rate,null);
 data.delete(key);
}
{
 const q={quoteOrdinaryDuty:'36000',quoteReliefCost:'1000',quotePrefilled:'extra,quoteOrdinaryDuty,quoteReliefCost',quoteAutoDone:''};
 const refresh=(duty,fee,allowNew=true)=>v.refreshQuoteEstimates(q,{quoteOrdinaryDuty:duty,quoteReliefCost:fee},allowNew);
 refresh('24000','5000');
 assert.deepEqual([q.quoteOrdinaryDuty,q.quoteReliefCost],['24000','5000']);
 refresh(null,null);assert.deepEqual([q.quoteOrdinaryDuty,q.quoteReliefCost],['','']);
 refresh('0','0');assert.deepEqual([q.quoteOrdinaryDuty,q.quoteReliefCost],['0','0']);
 v.noteQuoteEdit(q,'quoteOrdinaryDuty'); // 即使手填的金额恰好等于原估算，也归用户所有。
 q.quoteReliefCost='';v.noteQuoteEdit(q,'quoteReliefCost');
 refresh('12000','600');assert.deepEqual([q.quoteOrdinaryDuty,q.quoteReliefCost,q.quotePrefilled],['0','','extra']);
 const blank={quoteOrdinaryDuty:'',quoteReliefCost:'',quotePrefilled:'',quoteAutoDone:''};
 const estimates={quoteOrdinaryDuty:'30',quoteReliefCost:'0'};
 v.refreshQuoteEstimates(blank,estimates,false);assert.equal(blank.quoteReliefCost,'','只复核已有自动金额时不新填');
 blank.quoteOrdinaryDuty='20';v.noteQuoteEdit(blank,'quoteOrdinaryDuty');
 blank.quoteOrdinaryDuty='';v.noteQuoteEdit(blank,'quoteOrdinaryDuty');
 v.refreshQuoteEstimates(blank,estimates,true);assert.deepEqual([blank.quoteOrdinaryDuty,blank.quoteReliefCost],['','0']);
 const old={...blank,quoteOrdinaryDuty:'44',quoteAutoDone:''};
 v.refreshQuoteEstimates(old,estimates,true);assert.equal(old.quoteOrdinaryDuty,'44','没有来源标记的已有报价按人工值保留');
 v.noteQuoteEdit(old,'quoteCommonCost');
 assert.ok(old.quoteAutoDone.split(',').includes('quoteCommonCost'),'共同成本主动清空后，延迟载入的教学金额也须跳过');
}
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
 assert.doesNotMatch(JSON.stringify(requests[0][1]),/400000|00000000000|1[3-9]\d{9}|700000/);
 const first=state.orderId;await v.start(state);assert.equal(requests.length,1);assert.equal(state.orderId,first);
 {
   const duty='quoteOrdinaryDuty',fee='quoteReliefCost',cost='quoteCommonCost';
   const alpha={...state,story:'虚构泵件在海南组装后销往内地。',orderId:'',[duty]:'36000',[fee]:'1000',[cost]:'400000',
     rate:'12',extra:'1000',quotePrefilled:[duty,fee,'extra'].join(','),quoteAutoDone:[duty,fee].join(',')};
   Object.assign(alpha,v.enterExample({story:''},alpha).state);
   const stale={...alpha};
   const write=(s,k,n,base)=>{s[k]=n;v.noteQuoteEdit(s,k);v.sync(s,base);};
   write(alpha,duty,'27000',stale);
   const beta={...stale};
   write(beta,cost,'410000',stale);
   assert.deepEqual([beta[duty],beta[fee],order(beta).voyage[duty],order(beta).voyage[cost]],['27000','1000','27000','410000'],'旧标签只改共同成本，必须保留甲手填的关税');
   assert.deepEqual(new Set(beta.quotePrefilled.split(',')),new Set([fee,'extra']));
   assert.ok(beta.quoteAutoDone.split(',').includes(cost));
   const last={...beta};
   write(alpha,fee,'',stale);
   beta.rate='8';v.refreshQuoteEstimates(beta,{[duty]:'24000',[fee]:'5000'},true);v.sync(beta,last);
   assert.deepEqual([beta[duty],beta[fee],beta[cost]],['27000','','410000'],'一栏的自动更新不能撤销另一标签的主动清空');
   assert.ok(!beta.quotePrefilled.split(',').includes(fee));
   const restored=v.restore({...stale},{routeReturn:true});
   assert.deepEqual([restored[duty],restored[fee],restored[cost]],['27000','','410000'],'同编号路线返回读取本单报价');
   v.saveBeforeNew({...stale,step:7,acceptedStory:stale.story});
   assert.deepEqual([order(alpha).voyage[duty],order(alpha).voyage[fee],order(alpha).voyage[cost]],['27000','','410000'],'从旧标签另开一笔，不反写旧报价');
   assert.equal(order(alpha).voyage.rate,'8','旧报价标签另开一笔时，原单估算依据也不回滚');
 }
 {
   const key='hainan_trade_desk_v16';
   const a=v.enterExample({story:''},{...state,story:'虚构咖啡企业在海南加工内销。',flow:'mainland',rate:'5',compareMode:'mainland',
     imported:'1000000',domestic:'300000',sale:'2000000',quoteOrdinaryDuty:'50000',quotePrefilled:'quoteOrdinaryDuty',quoteModes:'{}',lineDrafts:'{}'}).state;
   const opened={...a,acceptedStory:a.story};
   const update=(amount,rate)=>{
     const book=JSON.parse(data.get(key)),o=book.orders.find(v=>v.id===a.orderId);
     Object.assign(o.materials.find(row=>row.voyageAggregate==='import'),{amount,rate});
     data.set(key,JSON.stringify(book));
   };
   update('0','5');
   const snapshot=v.reportSnapshot(opened).fresh;
   assert.equal(snapshot.imported,'0');
   v.sync(snapshot,{...snapshot},[],()=>v.refreshQuoteEstimates(snapshot,{quoteOrdinaryDuty:String(Number(snapshot.imported)*.05)},false));
   assert.deepEqual([snapshot.imported,snapshot.quoteOrdinaryDuty,order(a).voyage.imported],['0','0','0'],'专业台的零额不能在报价进入报告时回退');
   update('1000000','0');
   const edited={...snapshot,quoteCommonCost:'1900000'};
   v.sync(edited,snapshot,['quoteCommonCost']);
   assert.deepEqual([edited.imported,edited.rate],['1000000','0'],'改无关费用须沿用本单合计行和明确的零税率');
   update('300000','');
   assert.equal(v.reportSnapshot(edited).fresh.rate,'','税率空白与零须区分');
   v.sync(edited,{...edited},['imported','rate']);
   const row=order(a).materials.find(r=>r.voyageAggregate==='import');
   assert.deepEqual([row.amount,row.rate],['1000000','0'],'明确改回问卷原值仍生效');
 }
 {
   const a=v.enterExample({story:''},{...state,story:'虚构企业在海南装配并内销。',domestic:'0',quoteModes:'{}',lineDrafts:'{}'}).state;
   const old={...a},lines=[{price:'100000',vat:'0',fee:'0'}];
   Object.assign(a,{domestic:'100000',quoteModes:'{"domestic":"lines"}',lineDrafts:JSON.stringify({domestic:lines})});
   v.sync(a,old,['domestic']);
   const stale={...old,quoteCommonCost:'410000'};
   v.sync(stale,old,['quoteCommonCost']);
   assert.deepEqual([stale.domestic,JSON.parse(stale.lineDrafts).domestic,JSON.parse(stale.quoteModes).domestic],['100000',lines,'lines']);
   for(const routeReturn of [false,true])assert.equal(v.restore({...old},{routeReturn}).domestic,'100000');
   v.saveBeforeNew({...old,acceptedStory:old.story,step:3});
   assert.equal(order(a).voyage.domestic,'100000');
   let book=JSON.parse(data.get('hainan_trade_desk_v16')),o=book.orders.find(x=>x.id===a.orderId);
   o.materials.find(m=>m.voyageAggregate==='domestic').amount='120000';data.set('hainan_trade_desk_v16',JSON.stringify(book));
   const desk=v.restore({...old});assert.equal(desk.domestic,'120000');assert.equal(JSON.parse(desk.quoteModes).domestic,'total');
   v.sync(a,{...a},['domestic']);
   assert.equal(order(a).materials.find(m=>m.voyageAggregate==='domestic').amount,'100000');
   book=JSON.parse(data.get('hainan_trade_desk_v16'));o=book.orders.find(x=>x.id===a.orderId);
   o.materials=o.materials.filter(m=>m.kind!=='domestic').concat([{kind:'domestic',name:'虚构配件',amount:'65000'}]);
   data.set('hainan_trade_desk_v16',JSON.stringify(book));
   v.sync(stale,old,['domestic']);
   assert.deepEqual([stale.domestic,order(a).materials.filter(m=>m.kind==='domestic')],['65000',[{kind:'domestic',name:'虚构配件',amount:'65000'}]]);
 }
 {
   const alpha=v.enterExample({story:''},{...state,story:'虚构企业进口泵件在海南加工后内销。',filingStatus:'yes',quoteCommonCost:'400000'}).state;
   const read=()=>[order(alpha).voyage.filingStatus,order(alpha).checks.filing];
   const before={...alpha};
   for(const answer of ['no','yes','unknown','']){
     const stale={...alpha},old={...alpha};
     alpha.filingStatus=answer;v.sync(alpha,old,['filingStatus']);
     const cost={...stale,quoteCommonCost:'410000'};
     v.sync(cost,stale,['quoteCommonCost']);
     assert.deepEqual(read(),[answer,answer||'unknown'],'旧标签只改成本，保留问卷原答与专业台记录');
     assert.equal(cost.filingStatus,answer,'继续填写时本标签也要读到本单最新回答');
     for(const routeReturn of [false,true])assert.equal(v.restore({...stale},{routeReturn}).filingStatus,answer);
     assert.equal(order(alpha).voyage.quoteCommonCost,'410000');
     v.saveBeforeNew({...stale,step:6,acceptedStory:stale.story});
     assert.deepEqual(read(),[answer,answer||'unknown'],'从旧标签暂存离开不应撤销已提交的备案回答');
   }
   v.sync({...before},before,['filingStatus']);
   assert.deepEqual(read(),['yes','yes'],'助手明确重答本标签原值时，也是真实编辑');
   const storeKey='hainan_trade_desk_v16',records=JSON.parse(data.get(storeKey));
   records.orders.find(o=>o.id===alpha.orderId).checks.filing='no';
   data.set(storeKey,JSON.stringify(records));
   const reopened=v.restore({...alpha});
   assert.equal(reopened.filingStatus,'no','重新进入同号时显示专业台当前记录');
   v.sync({...reopened,filingStatus:'yes'},reopened,['filingStatus']);
   assert.deepEqual(read(),['yes','yes'],'明确重答与旧问卷相同时，也应更新未锁定的专业台备案');
   assert.equal(v.restore({...alpha}).filingStatus,'yes');
 }
 state.company='甲有限公司';await v.start(state);assert.equal(state.orderId,first);assert.equal(requests.length,2);
 const radio=await v.ask({scene:2,state,question:'在海南组装阀门，算实质性加工吗？'});assert.equal(radio.mode,'live');
 assert.doesNotMatch(JSON.stringify(requests.at(-1)[1]),/400000|00000000000|1[3-9]\d{9}|700000/);
 const count=requests.length;await v.ask({scene:1,state,question:'报价400000元可以吗？'});assert.equal(requests.length,count);
 state.compareMode='island';state.paid='12000';let island=v.sync(state);
 assert.equal(order().route.compareMode,'island');assert.equal(order().draftComposer.dutyTrial.paid,'12000');
 assert.equal(island.calc.net,9000);state.paid='';assert.equal(v.sync(state).calc.net,null);
 state.compareMode='mainland';assert.equal(v.sync(state).calc.net,21000);
 state.process='pack';let result=v.sync(state);assert.equal(result.calc.net,-3000);
 state.exampleKeys='imported,rate,sale';state.process='make';result=v.sync(state);
 assert.equal(order().sale,'700000','将售价切到模拟口径须保留之前填写的实单成交价');
 assert.equal(order().materials.some(x=>x.kind==='import'),false);assert.equal(result.calc.rate,40);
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
 assert.equal(v.restore({...eight},{routeReturn:true}).filingStatus,'no','已在明细确认的备案优先于旧进度');
 restored.filingStatus='yes';v.sync(restored,undefined,['filingStatus']);
 assert.deepEqual([restored.filingStatus,order(restored).voyage.filingStatus,order(restored).checks.filing],['no','no','no']);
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
 // 原标签留下的页面进度是旧整批，另一个标签已在同一订单保存本批分项。
 const staleReturn={...mixed,acceptedStory:mixed.story,dutyMode:'single',rate:'12',dutyRows:'[]',imported:'99000'};
 const resumed=v.resume(mixed.orderId,staleReturn,{});
 const received=handoff.applyPending(resumed,{values:{rate:'15',extra:'800'},base:{rate:'12',extra:mixed.extra}});
 v.sync(received);
 assert.deepEqual([received.dutyMode,received.imported,received.dutyRows,order(received).draftComposer.dutyTrial.estimate],
   ['lines','80000',JSON.stringify(rows),'3900'],'同单返回以已保存分项为准，过期进度加旧交接不能写回整批');
 const partlyFilled={...mixed,dutyRows:JSON.stringify([rows[0],{...rows[1],rate:''}])};
 v.sync(partlyFilled);
 const sameMode=v.resume(mixed.orderId,{...mixed,acceptedStory:mixed.story},{});
 assert.equal(v.dutyByLine(sameMode).duty,null,'同为分项时，较早完整的页面快照不能复活已经清空的税率');
 v.sync(mixed);
 const currentDraft={...mixed,imported:'75000',quoteModes:JSON.stringify({imported:'unknown',domestic:'total'}),extra:'700'};
 assert.equal(v.restore({...currentDraft}).imported,'75000','普通刷新不丢尚未确认的同口径金额');
 const routed=v.restore({...currentDraft},{routeReturn:true});
 assert.deepEqual([routed.imported,JSON.parse(routed.quoteModes),routed.extra],['80000',{domestic:'total'},'700'],
   '从路线返回时，进口额及其单据依据来自当前编号，其他本地草稿不动');
 const deskBook=JSON.parse(data.get('hainan_trade_desk_v16')),deskRow=deskBook.orders.find(x=>x.id===mixed.orderId).materials.find(x=>x.voyageAggregate==='import');
 deskRow.amount='79000';data.set('hainan_trade_desk_v16',JSON.stringify(deskBook));
 const savedDesk=deskBook.orders.find(x=>x.id===mixed.orderId);
 const beforeDesk=JSON.stringify(savedDesk);
 const deskBasis=v.restore({...mixed},{routeReturn:true});
 assert.equal(v.routeDutyBasis(savedDesk).imported,deskBasis.imported,'路线和返回使用同一来源');
 const detailed={...savedDesk,materials:[{kind:'import',name:'甲',amount:'60000'},{kind:'import',name:'乙',amount:'19000'}]};
 assert.equal(v.routeDutyBasis(detailed).imported,'79000','采用专业台逐行录入的进口合计');
 assert.equal(JSON.stringify(savedDesk),beforeDesk,'获取路线来源不改写订单');
 assert.deepEqual([deskBasis.imported,v.dutyByLine(deskBasis).duty],['79000',null],'专业台改变本单进口额后，旧分项合计不再有效');
 deskRow.amount='80000';data.set('hainan_trade_desk_v16',JSON.stringify(deskBook));
 // 整批改分项再改回，即使期间没打开路线页，旧的整批税率或进口金额也不能重新出现。
 const roundTrip={...mixed,dutyMode:'single',rate:'12'};
 v.sync(roundTrip);
 handoff.savePending(localStorage,mixed.orderId,{tariffRate:'14',imported:'79000',extraPerBatch:'800'},roundTrip,123);
 v.sync(mixed);
 v.sync({...roundTrip,rate:'9'});
 const restoredSingle=v.resume(mixed.orderId,{...mixed,acceptedStory:mixed.story},{});
 assert.deepEqual([restoredSingle.dutyMode,restoredSingle.rate],['single','9'],'切回整批以已保存的税率为准');
 const otherDraft={...restoredSingle,extra:'600',company:'未确认草稿'};
 assert.deepEqual(v.restore({...otherDraft},{routeReturn:true}),otherDraft,'整批返回只处理交接，其他草稿保持原样');
 assert.deepEqual(handoff.readPending(localStorage,mixed.orderId),{extra:'800'},'保留待交接的其他金额');
 // 同一整批计税方式下刷新和编辑不会丢掉本次真实暂存。
 handoff.savePending(localStorage,mixed.orderId,{tariffRate:'14'},{...roundTrip,rate:'9'});
 v.sync({...roundTrip,rate:'9',extra:'750'});
 assert.deepEqual(handoff.readPending(localStorage,mixed.orderId),{rate:'14'});
 assert.equal(v.quoteLines('domestic',[{price:'113',vat:'13',fee:'0'}]).total,100);
 assert.equal(v.quoteLines('sale',[{price:'113',qty:'2',vat:'13',rebate:'0'}]).total,200);
 assert.match(v.quoteLines('sale',[{price:'1',qty:'2',vat:'0',rebate:'3'}]).message,/折扣/);
 // 第 7–13 页并成一页后全程 9 页：旧记录里按 15 页存的页码要换算过来。
 const blank={step:0,furthest:0,story:'',acceptedStory:'',orderId:''};
 const ownDraft={...blank,story:'我准备进口泵，在海南组装，最后卖到广东。',openingDraftId:''};
 const pharma=require('./industry-cases.json').cases.find(row=>row.id==='pharma');
 const preset=require('./industry-cases.js').presetValues(pharma),exampleStory='模拟询单｜'+pharma.story;
 const example={...blank,...preset,story:exampleStory,acceptedStory:exampleStory,exampleDone:'1',exampleKeys:'imported,domestic,sale,paid,extra,baseline'};
 const selection=v.enterExample(ownDraft,example);
 assert.ok(selection.from);assert.notEqual(selection.from,selection.state.orderId);
 assert.equal(ownDraft.openingDraftId,'');
 assert.equal(v.resume(selection.from,selection.state,blank).story,ownDraft.story,'未提交的自写业务可找回');
 const reopenedExample=v.resume(selection.state.orderId,ownDraft,blank);
 for(const [field,value] of Object.entries(preset))assert.equal(reopenedExample[field],value,'案例恢复 '+field);
 assert.equal(reopenedExample.filingStatus,'unknown','明确待核不应在恢复时变成没有回答');
 const editedExample={...selection.state,story:ownDraft.story};
 assert.equal(v.resume(editedExample.orderId,editedExample,blank).story,ownDraft.story,'刷新保留手工改写的首页描述');
 assert.equal(order(selection.state).sale,'','演示金额不覆盖正式成交额');
 const selection2=v.enterExample({...eight,acceptedStory:eight.story},example);
 assert.equal(selection2.from,eight.orderId,'已提交业务独立保存');
 assert.equal(order(eight).voyage.story,eight.story);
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
 {
   const rows=[{price:'180000',qty:'2',vat:'0',rebate:'0'}];
   const common={...priced,story:'虚构压缩机在海南完成加工后售往内地。',sale:'500000',saleBasis:'agreed',
     quoteModes:'{"imported":"total","sale":"total"}',saleAlternatives:'{}',lineDrafts:'{}',exampleKeys:''};
   // 从目标价返回旧的模拟分支时，模拟值不能抹掉工作台已录入的成交价。
   const demo=v.enterExample({story:''},{...common,exampleKeys:'sale'}).state;
   const store=JSON.parse(data.get('hainan_trade_desk_v16'));
   store.orders.find(o=>o.id===demo.orderId).sale='1600000';
   data.set('hainan_trade_desk_v16',JSON.stringify(store));
   const start={...demo};
   Object.assign(demo,{saleBasis:'target',sale:'1500000',exampleKeys:''});
   v.sync(demo,start,['saleBasis']);
   const target={...demo};
   Object.assign(demo,{saleBasis:'agreed',sale:'1564168',exampleKeys:'sale'});
   v.sync(demo,target,['saleBasis']);
   assert.equal(order(demo).sale,'1600000');
   assert.equal(v.restore(demo).sale,'1564168');
   const alpha=v.enterExample({story:''},common).state,before={...alpha};
   Object.assign(alpha,{sale:'360000',quoteModes:'{"imported":"total","sale":"lines","saleBeforeUnknown":"total"}',
     lineDrafts:JSON.stringify({sale:rows})});
   v.sync(alpha,before,['sale']);
   const beta={...before,quoteCommonCost:'410000',quoteModes:'{"imported":"total","domestic":"total","sale":"total"}'};
   v.sync(beta,before,['quoteCommonCost']);
   assert.deepEqual([beta.sale,order(alpha).sale,order(alpha).voyage.sale,JSON.parse(beta.lineDrafts).sale,
     JSON.parse(beta.quoteModes)],['360000','360000','360000',rows,{imported:'total',domestic:'total',sale:'lines',saleBeforeUnknown:'total'}],
     '仅改共同成本应读回同单最新售价、单据及原采用口径，保留其他栏目的明细状态');
   const agreed={...alpha};
   Object.assign(alpha,{sale:'350000',saleBasis:'target',saleAlternatives:JSON.stringify({agreed:{value:'360000',mode:'lines',rows}}),
     exampleKeys:'sale',quoteModes:'{"sale":"total"}',lineDrafts:'{}'});
   v.sync(alpha,agreed,['saleBasis']);
   for(const routeReturn of [true,false]){
     const back=v.restore({...before},{routeReturn});
     assert.deepEqual([back.sale,back.saleBasis,back.saleAlternatives,back.exampleKeys,JSON.parse(back.quoteModes).sale,
       JSON.parse(back.lineDrafts).sale],['350000','target',alpha.saleAlternatives,'sale','total',undefined]);
   }
   const stale={...before,quoteCommonCost:'420000'};v.sync(stale,before,['quoteCommonCost']);
   assert.deepEqual([stale.sale,stale.saleBasis,order(stale).sale],['350000','target','360000'],'示例目标价不得写成已成交');
   const original={...stale};Object.assign(stale,{sale:'',saleBasis:'agreed',exampleKeys:''});v.sync(stale,original,['sale']);
   assert.deepEqual([order(stale).voyage.sale,order(stale).sale],['',''],'明确清空实际成交价生效');
   for(const [mine,theirs] of [['agreed','target'],['target','agreed']]){
     const active=v.enterExample({story:''},{...common,saleBasis:mine}).state,old={...active};
     Object.assign(active,{saleBasis:theirs,sale:'360000',quoteModes:'{"sale":"unknown","saleBeforeUnknown":"lines"}',
       lineDrafts:JSON.stringify({sale:rows}),saleAlternatives:JSON.stringify({[mine]:{value:'500000',mode:'total'}})});
     v.sync(active,old,['saleBasis']);
     const explicit={...old,sale:'375000'};v.sync(explicit,old,['sale']);
     const kept=JSON.parse(order(explicit).voyage.saleAlternatives)[theirs];
     assert.deepEqual(kept,{value:'360000',mode:'unknown',beforeUnknown:'lines',rows,demo:false},
       '旧标签明确更改本口径，保留另一口径当前的价格、未定状态、原采用方式及其单据');
   }
 }
 const waiver={story:'虚构订单进口阀门零件，在海南组装阀门，销往广东。',flow:'mainland',compareMode:'mainland',
   legal:'yes',industry:'yes',filingStatus:'yes',process:'make',regime:'bonded',exceptions:'waived',
   imported:'300000',domestic:'0',sale:'500000',saleBasis:'agreed',rate:'12',extra:'1000'};
 await v.start(waiver);
 for(const [additional,proof,expected] of [['excluded','',null],['excluded',' 待补充 ',null],
   ['unknown','虚构排除凭证-09',null],['excluded','虚构排除凭证-09',null]]){
   const rows=JSON.parse(data.get('hainan_trade_desk_v16'));
   rows.orders.find(o=>o.id===waiver.orderId).measures={additional,additionalProof:proof};
   data.set('hainan_trade_desk_v16',JSON.stringify(rows));
   const calc=v.view(waiver).calc;
   assert.equal(calc.net,expected,'主报告按本单措施与凭证记录给出待算或估算');
   assert.equal(calc.confirmed,false,'只记录凭证不会认定享惠或产生海关回执');
 }
 const oldTab={...waiver,exceptions:'clear'},lastSeen={...oldTab};
 const returned=v.restore({...oldTab},{routeReturn:true});
 assert.equal(returned.exceptions,'waived','旧标签返回须取当前编号保存的措施答案');
 const quotaBook=JSON.parse(data.get('hainan_trade_desk_v16'));
 const quotaOrder=quotaBook.orders.find(o=>o.id===waiver.orderId);
 quotaOrder.measures.quota='applies';
 data.set('hainan_trade_desk_v16',JSON.stringify(quotaBook));
 oldTab.extra='1200';
 const withFee=v.sync(oldTab,lastSeen);
 assert.deepEqual([order(waiver).voyage.exceptions,order(waiver).checks.exclusions,withFee.calc.net],
   ['waived','unknown',-1200],'旧标签仅保存费用时，不能把明确不符改回另一份问卷答案');
 assert.deepEqual(withFee.measureReview,{labels:['关税配额管理'],conflict:false},'条件表及助手取本单专业台记录');
 assert.equal(oldTab.exceptions,'waived','继续编辑时使用与已保存订单相同的答案');
 const beforeAnswer={...oldTab};oldTab.exceptions='clear';
 const disputed=v.sync(oldTab,beforeAnswer);
 assert.deepEqual([order(waiver).voyage.exceptions,order(waiver).measures.quota,disputed.calc.net],
   ['clear','applies',null],'用户主动改问卷保留原意，专业台记录不变，总项与明确措施矛盾则待核');
 assert.deepEqual(disputed.measureReview,{labels:['关税配额管理'],conflict:true});
 const costOrder={...waiver,story:'虚构订单进口密封件，在海南组装泵卖到内地。',orderId:'',exceptions:'clear',baseline:'400000',exampleKeys:''};
 await v.start(costOrder);
 for(const baseline of ['10000','','0','400000']){
   const stale={...costOrder},previous={...costOrder};
   costOrder.baseline=baseline;v.sync(costOrder,previous);
   const back=v.restore({...stale},{routeReturn:true});
   assert.equal(back.baseline,baseline,'从路线返回同编号时，不可带回另一标签已经更正的综合成本');
   stale.extra='1200';
   v.sync(stale,previous);
   assert.equal(order(costOrder).voyage.baseline,baseline,'只改费用时保留同单最新的成本基准，包括主动清空');
   costOrder.extra='1200';
 }
 const alternate={...costOrder,compareMode:'island',baseline:'99'};
 assert.equal(v.restore(alternate,{routeReturn:true}).baseline,'99','不同参照方案之间不移用整批基准');
 const laneOrder={story:'本批咖啡直接出口还是只在海南岛内销售，尚未确定',flow:'',browseLine:'export',exportPort:'虚构目的港甲',exportMemo:'明早向虚构货代核对截关日'};
 await v.start(laneOrder);
 assert.equal(order(laneOrder).checks.salesFlow,'unknown','并列的去向和手选浏览偏好不能登记成订单事实');
 assert.equal(order(laneOrder).voyage.exportPort,laneOrder.exportPort,'出口准备资料留在这笔单');
 assert.equal(order(laneOrder).voyage.exportMemo,laneOrder.exportMemo);
 assert.equal(order(laneOrder).voyage.browseLine,undefined,'工作簿的事实字段不收录浏览选择');
 assert.doesNotMatch(JSON.stringify(requests.at(-1)),/虚构目的港甲|虚构货代/,'本机出海备忘不进公开研究包');
 const beforePreview={...laneOrder},previewTab={...laneOrder,browseLine:'import'};
 Object.assign(laneOrder,{flow:'export',exportPort:'虚构目的港乙',exportMemo:'已向货代核对'});
 v.sync(laneOrder,beforePreview);
 v.sync({...previewTab,material:'虚构生豆'},beforePreview);
 assert.deepEqual([order(laneOrder).voyage.flow,order(laneOrder).voyage.exportPort,order(laneOrder).voyage.exportMemo],['export','虚构目的港乙','已向货代核对'],'另一个标签只填写进口资料时，应保留本单新确认的去向和发运资料');
 // 专业台确认的是实际去向；先浏览另一条主线、旧页签和报告返回都不能改写这项事实。
 const desk={story:'虚构咖啡成品从海南卖到广东',flow:'export',exportMemo:'保留备忘',quoteOrdinaryDuty:'27000'};
 await v.start(desk);
 desk.acceptedStory=desk.story;
 const setDeskFlow=(flow,status)=>{
   const key='hainan_trade_desk_v16',store=JSON.parse(data.get(key)),row=store.orders.find(o=>o.id===desk.orderId);
   row.checks.salesFlow=flow;
   row.orderDraft.fields.find(f=>f.path==='checks.salesFlow').status=status;
   data.set(key,JSON.stringify(store));
 };
 setDeskFlow('mainland','confirmed');
 assert.equal(v.restore({...desk}).flow,'mainland','旧进度问卷去向不能盖过专业台确认值');
 assert.equal(v.restore({...desk},{routeReturn:true}).flow,'mainland','路线返回按专业台已确认去向');
 assert.equal(v.resume(desk.orderId,{},{flow:'',step:0,furthest:0}).flow,'mainland','从另一笔单打开同编号');
 assert.equal(v.view(desk).flow,'mainland');
 assert.equal(v.view(desk).flowLocked,true);
 const staleDesk={...desk,flow:'island'};
 const locked=v.sync(staleDesk,desk);
 assert.deepEqual([staleDesk.flow,locked.flow,locked.flowLocked,order(desk).voyage.flow,order(desk).checks.salesFlow],
   ['mainland','mainland',true,'mainland','mainland'],'问卷尝试更改专业台已确认去向时，上下两层保持一致');
 assert.deepEqual([order(desk).voyage.quoteOrdinaryDuty,order(desk).voyage.exportMemo],['27000','保留备忘']);
 setDeskFlow('unknown','confirmed');
 assert.equal(v.view(staleDesk).flowLocked,false,'待核去向可以继续确认');
 staleDesk.flow='export';v.sync(staleDesk);
 assert.deepEqual([order(desk).voyage.flow,order(desk).checks.salesFlow],['export','export']);
 const lastDraft=order(desk).orderDraft;
 assert.ok(lastDraft);
 for(const empty of [{},[],null,'',true,{ok:true}]){
   globalThis.fetch=async()=>({ok:true,json:async()=>empty});
   await v.start(desk,{force:true});
   assert.equal(order(desk).draftComposer.lastQueryState,'failed','成功状态但没有查证内容');
   assert.deepEqual(order(desk).orderDraft,lastDraft,'空响应不能替换上次查证');
 }
 console.log('八页同单数据、字段问答、历史恢复、核查有效性、已确认项保护和成本比较通过。');
}
run().catch(err=>{console.error(err);process.exitCode=1;});

