/* The cinematic intake and the detailed desk share one browser workbook.
 * Only scrubbed public descriptions and field names are sent to the research service. */
(function(root) {
  'use strict';
  const storageKey='hainan_trade_desk_v16', previousKey='hainan_trade_desk_v11';
  const jobs=new Map();
  const time=()=>new Date().toISOString();
  const date=()=>new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});
  const str=v=>typeof v==='string'?v.trim():'';
  const unique=()=>root.crypto?.randomUUID?.()||('voy-'+Date.now()+'-'+Math.random().toString(36).slice(2));
  const plainKeys=['procurement','procurementStage','opportunityQuotes','flowDate','flow','legal','industry','exceptions','regime','lineDrafts','quoteModes','dutyMode','dutyRows','story','company','product','publicSpec','material','origin','processDetail','filingStatus','compareMode','imported','domestic','sale','process','rate','paid','extra','baseline','exampleKeys','exampleDone',
    'triageShortcut','triageDetail','supplierName','supplierGoods','saleBasis','saleAlternatives','quoteCommonCost','quoteOrdinaryDuty','quoteReliefCost','quotePrefilled','quoteAutoDone'];
  const quoteLabels={imported:'进口料件',domestic:'境内采购',sale:'内销成交价'};
  const quoteFields={
    imported:{price:'单价',qty:'数量',fx:'计征汇率',fee:'运保费'},
    domestic:{price:'采购金额',vat:'价内增值税率',fee:'到厂运杂费'},
    sale:{price:'成交单价',qty:'销售数量',vat:'价内增值税率',rebate:'折扣或返利'}
  };
  function savedJSON(text,fallback){
    try{return JSON.parse(text)||fallback;}catch{return fallback;}
  }
  function units(value,places){
    const raw=String(value??'').trim();
    if(!/^\d{1,12}(?:\.\d+)?$/.test(raw))return null;
    const [whole,part='']=raw.split('.');
    return part.length>places?null:BigInt(whole+part.padEnd(places,'0'));
  }
  const round=(n,d)=>(2n*n+d)/(2n*d);
  const documentQuote=root.HainanDocumentQuote||(typeof require==='function'&&require('./document-quote.js'));
  function quoteLines(kind,lines){
    let total=0n;const scale=1000000n;
    for(const [i,line] of lines.entries()){
      const prefix=quoteLabels[kind]+'第 '+(i+1)+' 行';
      if(line?.documentVersion===1){
        try{total+=documentQuote.calculate(kind,line);}catch(error){return {message:prefix+'：'+error.message,total:null};}
        continue;
      }
      const values={};
      for(const [field,label] of Object.entries(quoteFields[kind])){
        const num=units(line?.[field],field==='fee'||field==='rebate'||kind==='domestic'&&field==='price'?2:6);
        if(num===null)return {message:prefix+'：请补充或核对'+label+'。',total:null};
        values[field]=num;
      }
      const {price,qty,fx,fee,vat,rebate}=values;
      if(kind==='imported'){
        if(!fx)return {message:prefix+'：计征汇率必须大于 0。',total:null};
        total+=round(price*qty*fx*100n,scale**3n)+fee;
      }else{
        if(vat>100n*scale)return {message:prefix+'：请核对增值税率。',total:null};
        const gross=kind==='domestic'?price:round(price*qty*100n,scale*scale)-rebate;
        if(gross<0n)return {message:prefix+'：折扣超过成交金额。',total:null};
        total+=round(gross*100n*scale,100n*scale+vat)+(kind==='domestic'?fee:0n);
      }
    }
    if(total>=10n**15n)return {message:'合计超过单票金额范围，请核对单位。',total:null};
    return {message:'',total:Number(total)/100};
  }
  function quoteStatus(s,key){
    const mode=savedJSON(s.quoteModes,{})[key];
    const raw=units(s[key],2),current=raw===null?null:Number(raw)/100;
    const lines=savedJSON(s.lineDrafts,{})[key];
    if(mode==='unknown')return {pending:true,total:null,message:quoteLabels[key]+'价格还没定，可先核对其他条件。'};
    if(mode==='total'||mode==='draft-total'||!Array.isArray(lines)||!lines.length)return {pending:false,total:current,message:''};
    if(lines.every(row=>row?.documentVersion===1&&!documentQuote.moved(row))&&current===null)return {pending:false,total:null,message:''};
    const result=quoteLines(key,lines);
    // Older orders have no record of which total was accepted. Reconcile the saved detail before using it.
    if(!result.message&&result.total===current&&mode!=='pending')return {...result,pending:false};
    return {...result,pending:true,message:result.message||quoteLabels[key]+'明细已更改，请合计并填入本页，或确认采用整批总额。'};
  }
  function dutyByLine(s){
    const parsed=savedJSON(s.dutyRows,[]);
    const input=Array.isArray(parsed)?parsed:[];
    const result={active:s.dutyMode==='lines',rows:[],total:null,duty:null,error:''};
    let base=0n,tax=0n;
    if(!input.length)result.error='请添加本批进口料件，填写各项计税金额与适用税率。';
    for(const [i,line] of input.entries()){
      const name=str(line?.name),basis=str(line?.basis),value=units(line?.amount,2),rate=units(line?.rate,6);
      const valid=name&&value!==null&&rate!==null;
      const duty=valid?round(value*rate,100n*1000000n):null;
      result.rows.push({name,basis,amount:value===null?null:Number(value)/100,rate:rate===null?null:Number(rate)/1e6,duty:duty===null?null:Number(duty)/100});
      if(!valid&&!result.error)result.error='第 '+(i+1)+' 项进口料件：请核对品名、人民币计税金额和从价税率。';
      if(valid){base+=value;tax+=duty;}
    }
    if(base>BigInt(Number.MAX_SAFE_INTEGER)||tax>BigInt(Number.MAX_SAFE_INTEGER))result.error='金额超出可核算范围。';
    const imported=quoteStatus(s,'imported');
    if(!result.error){
      result.total=Number(base)/100;
      if(imported.pending||imported.total===null)result.error='请先核对进口料件整批计税金额。';
      else if(base!==units(s.imported,2))result.error='分项计税金额之和须与本批进口料件总额一致；请核对漏项或重复计入。';
      else result.duty=Number(tax)/100;
    }
    return result;
  }
  const orderStorage = root.HainanOrderStorage || (typeof require === 'function' && require('./order-storage.js'));
  function book() {
    const {book:b,legacy} = orderStorage.read(storageKey,previousKey);
    if(legacy){
      for(const o of b.orders)if(o.route&&!o.route.compareMode&&str(o.route.baseLabel)){
        o.route.compareMode=/海南|岛内/.test(o.route.baseLabel)?(/现有|现行|原有|原方式|已在|享惠前|申请前|原待遇|日常/.test(o.route.baseLabel)?'island':''):'mainland';
      }
    }
    return b;
  }
  function recentAssessments(){return root.HainanOrderNavigation.summarizeAssessments(book().orders);}
  function find(b,s){return b.orders.find(o=>o.id===s.orderId);}
  function store(b) {
    b.version='1.6';
    try{orderStorage.write(storageKey,b);}
    catch{throw Error('这次测算没能保存在设备上，请检查浏览器存储空间。');}
  }
  function empty(story) {
    return {id:unique(),businessDate:date(),product:'',company:'',spec:'',destination:'',constraint:'',question:story,
      quantity:'',sale:'',demo:false,updated:time(),materials:[],checks:{enterprise:'unknown',filing:'unknown',process:'unknown',exclusions:'unknown'},
      receipt:'none',route:{compareMode:root.HainanGuide.suggestCompareMode(story)||'',useRates:root.HainanGuide.suggestCompareMode(story)!=='island'},options:{},future:{},tasks:[],history:[],
      draftComposer:{text:story,submittedText:story,tab:'draft',view:'draft'}};
  }
  function safeText(raw,o,limit,question=false) {
    // Discard entire clauses containing contacts, credentials or confidential business identifiers.
    const protectedTerms=/银行账号|身份证|信用代码|客户(?:是|名|叫|名称|编号)|客户底价|合同金额|https?:\/\/|[\w.+-]+@[\w.-]+|1[3-9]\d{9}/i;
    const publicClauses=String(raw||'').replace(/[^，；。！？;\n]+/g,clause=>protectedTerms.test(clause)?'':clause);
    return root.HainanDraftUI.scrubPublicText(publicClauses,o,{question})
      .replace(/(?:报价|售价|成本|预算|进价|货值|内销价|金额|花费|花了|运费|加工费)\s*(?:大约|约为|约|为|是|共计)?\s*[零〇一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟点]+(?:元|块钱|圆)?/g,'')
      .slice(0,limit);
  }
  function matchedOrigin(material,origin) {
    // A region, an uncertain country, or a description of several goods is only a lead.
    if (!/^[\w\u3400-\u9fff· （）()\-]{1,55}$/u.test(material) ||
        !/^[A-Za-z\u3400-\u9fff ·\-]{2,35}$/u.test(origin) ||
        /不知|可能|推测|待|未知|不确定|不清楚|采购|启运|发运|欧美|东南亚|东盟|欧盟|欧洲|亚洲|非洲/.test(origin)) return null;
    return {goods:material,country:origin};
  }
  function packet(s,o) {
    const material=safeText(s.material,o,75), origin=safeText(s.origin,o,60);
    const originFact=matchedOrigin(material,origin);
    const details=[safeText(s.publicSpec,o,200), material&&'进口料件：'+material,
      origin&&!originFact&&'原产地线索：'+origin, s.processDetail&&'岛内工序：'+safeText(s.processDetail,o,130)];
    return {company:/[（(]虚构[）)]$/.test(str(s.company))?'':safeText(s.company,o,90),product:safeText(s.product,o,85),spec:details.filter(Boolean).join('；').slice(0,200),
      scenario:safeText(s.story,o,600),destination:({mainland:'中国内地',island:'海南岛内',export:'境外'})[s.flow]||'',businessDate:s.flow==='island'?s.flowDate||'':o.businessDate,
      ...(originFact?{originFacts:[originFact]}:{})};
  }
  function confirmedField(o,path) {
    return !!o?.orderDraft?.fields?.some(f=>f.path===path&&f.status==='confirmed');
  }
  async function api(path,body,signal) {
    const headers={};
    if(body)headers['Content-Type']='application/json';
    if(path==='draft')headers['X-Hainan-Draft-View']='guidance-v1';
    const res=await fetch('api/'+path,{method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,
      headers,credentials:'same-origin',cache:'no-store',signal});
    let data;
    try{data=await res.json();}catch{throw Error('未收到工作台服务的答复，请重试。');}
    if(!res.ok||data.ok===false)throw Error(data.error||'调查未完成，可稍后重查。');
    return data;
  }
  function detailedMaterials(order, kind) {
    const rows=(order?.materials||[]).filter(row=>row.kind===kind);
    return rows.length && rows.every(row=>!row.voyageAggregate) ? rows.length : 0;
  }
  function writeFields(o,s) {
    const previous=o.voyage||{};
    const stage=Object.fromEntries(plainKeys.map(k=>[k,str(s[k])]));
    const same=plainKeys.every(k=>stage[k]===str(previous[k]));
    const pendingRow=kind=>o.materials.find(m=>m.voyageAggregate===kind);
    const actualSale=!Object.hasOwn(s,'saleBasis')||s.saleBasis==='agreed';
    const needsRepair=k=>quoteStatus(stage,k).pending&&(k==='sale'?actualSale&&!!o.sale:pendingRow(k==='domestic'?'domestic':'import')?.amount!=='');
    const repair=Object.keys(quoteLabels).some(needsRepair);
    if(same&&!repair)return false;
    const demoKeys=new Set(stage.exampleKeys.split(',').filter(Boolean));
    const priorDemo=new Set(str(previous.exampleKeys).split(',').filter(Boolean));
    const changed=k=>stage[k]!==str(previous[k])||demoKeys.has(k)!==priorDemo.has(k);
    const factual=k=>demoKeys.has(k)||quoteLabels[k]&&quoteStatus(stage,k).pending?'':stage[k];
    const quoteChanged=k=>changed(k)||needsRepair(k)||quoteStatus(stage,k).pending!==quoteStatus(previous,k).pending;
    if(changed('compareMode')&&['mainland','island'].includes(stage.compareMode)&&o.route.compareMode!==stage.compareMode){
      const {comparisonInputs={},...previousRoute}=o.route;
      const old=o.route.compareMode;
      if(old)comparisonInputs[old]=previousRoute;
      const fresh={useRates:stage.compareMode==='mainland',...(old?{}:previousRoute)};
      o.route={...fresh,...comparisonInputs[stage.compareMode],compareMode:stage.compareMode,comparisonInputs};
    }
    if(changed('company')&&!confirmedField(o,'company'))o.company=stage.company;
    if(changed('product')&&!confirmedField(o,'product'))o.product=stage.product;
    if(changed('filingStatus')&&!confirmedField(o,'checks.filing')){
      o.checks.filing=['yes','no'].includes(stage.filingStatus)?stage.filingStatus:'unknown';
    }
    if(changed('publicSpec')||changed('processDetail')){
      o.publicSpec=stage.publicSpec;
      if(!confirmedField(o,'spec'))o.spec=[stage.publicSpec,stage.processDetail].filter(Boolean).join('；');
    }
    if(changed('material')||changed('origin')){
      const current=matchedOrigin(stage.material,stage.origin);
      const former=matchedOrigin(str(previous.material),str(previous.origin));
      const facts=(o.draftComposer.originFacts||[]).filter(f=>!(former&&former.goods===f.goods&&former.country===f.country));
      if(current&&!facts.some(f=>f.goods===current.goods))facts.push(current);
      o.draftComposer.originFacts=facts;
    }
    if(actualSale&&(quoteChanged('sale')||changed('saleBasis')))o.sale=factual('sale');
    if(changed('process')&&!confirmedField(o,'checks.process')){
      // Choosing a manufacturing operation alone cannot establish legal qualification.
      o.checks.process=stage.process==='pack'?'no':'unknown';
    }
    if((changed('legal')||changed('industry'))&&!confirmedField(o,'checks.enterprise')){
      o.checks.enterprise=[stage.legal,stage.industry].includes('no')?'no':
        stage.legal==='yes'&&stage.industry==='yes'?'yes':'unknown';
    }
    if(changed('exceptions')&&!confirmedField(o,'checks.exclusions')){
      o.checks.exclusions=({clear:'yes',hit:'no',waived:'unknown'})[stage.exceptions]||'unknown';
    }
    if(changed('regime')&&!confirmedField(o,'checks.importRegime')){
      o.checks.importRegime=['bonded','zero','paid'].includes(stage.regime)?stage.regime:'unknown';
    }
    if(changed('story')){
      o.question=stage.story;
      o.draftComposer.text=o.draftComposer.submittedText=stage.story;
      const flow=root.HainanGuide.screenTrade(stage.story).flow;
      if(['mainland','island','export'].includes(flow))o.checks.salesFlow=flow;
    }
    if(stage.flow==='island'&&(changed('flow')||changed('flowDate'))){
      if(previous.flow!=='island')o.voyageBaseDate=o.businessDate;
      o.businessDate=stage.flowDate||'';
    }else if(previous.flow==='island'&&changed('flow')&&o.voyageBaseDate){
      o.businessDate=o.voyageBaseDate;delete o.voyageBaseDate;
    }
    if(changed('flow')&&!confirmedField(o,'checks.salesFlow'))o.checks.salesFlow=stage.flow||'unknown';
    for(const [key,kind,name] of [['imported','import','本批进口料件合计'],['domestic','domestic','本批境内采购料件合计']]){
      if(!quoteChanged(key)&&!(kind==='import'&&['rate','material','origin','dutyMode','dutyRows','compareMode'].some(changed)))continue;
      if(detailedMaterials(o,kind))continue;
      const idx=o.materials.findIndex(v=>v.voyageAggregate===kind);
      const amount=factual(key);
      if(!amount&&!quoteStatus(stage,key).pending&&!(kind==='import'&&stage.material)){if(idx>=0)o.materials.splice(idx,1);continue;}
      const row={...(idx>=0?o.materials[idx]:{}),kind,name,amount,voyageAggregate:kind};
      if(kind==='import'){
        row.name=stage.material||name;
        if(stage.dutyMode==='lines'&&stage.compareMode==='mainland'){
          row.voyageDutyRows=dutyByLine(stage).rows;row.rate='';
        }else if(changed('rate')||idx<0||row.voyageDutyRows){
          row.rate=factual('rate');delete row.voyageDutyRows;
        }
        if(changed('origin')||idx<0)row.origin=stage.origin;
      }
      if(idx>=0)o.materials[idx]=row;else o.materials.push(row);
    }
    if(repair||['compareMode','imported','rate','paid','extra','baseline','dutyMode','dutyRows','quoteModes','lineDrafts'].some(changed)){
      const byLine=o.route.compareMode!=='island'&&stage.dutyMode==='lines';
      const lineDuty=byLine?dutyByLine(stage):null;
      const pending=Object.keys(quoteLabels).some(k=>(k!=='sale'||actualSale)&&quoteStatus(stage,k).pending);
      o.draftComposer.dutyTrial={mode:byLine?'lines':o.route.compareMode==='island'?'paid':'rate',value:factual('imported'),rate:factual('rate'),paid:factual('paid'),extra:factual('extra'),base:factual('baseline'),
        ...(byLine?{estimate:pending||lineDuty.duty===null?'':String(lineDuty.duty),rows:lineDuty.rows}:{}),...(pending?{quotePending:true}:{})};
    }
    o.voyage=stage;o.updated=time();return true;
  }
  function activeCase(s) {
    const b=book(),story=str(s.story);
    let o=find(b,s);
    if(!o||o.voyage?.story!==story){
      const pending=s.openingDraftId&&b.orders.find(row=>row.id===s.openingDraftId&&row.openingDraft);
      if(pending){
        o=Object.assign(pending,empty(story),{id:pending.id});
        delete o.openingDraft;s.openingDraftId='';
      }else{o=empty(story);b.orders.unshift(o);}
      b.active=o.id;s.orderId=o.id;
      writeFields(o,s);store(b);
    }
    return o;
  }
  function sync(s) {
    const b=book(),o=find(b,s);
    // Edits on the first screen only become a new work order after the user proceeds.
    if(o&&str(s.story)===o.voyage?.story&&writeFields(o,s))store(b);
    return describe(s,o?.voyage?.story===str(s.story)?o:null);
  }
  function correctOpening(s) {
    const previous=str(s.acceptedStory);
    if(!previous||root.HainanStoryIntake.inspect(previous).kind==='ready'||root.HainanStoryIntake.inspect(s.story).kind!=='ready')return;
    const b=book(),o=find(b,s);
    if(o?.voyage?.story===previous && writeFields(o,s))store(b);
  }
  async function start(s,opts={}) {
    const intake=root.HainanStoryIntake.inspect(s.story);
    if(intake.kind!=='ready')throw Error(intake.hint);
    let o=activeCase(s);
    sync(s);
    const b=book();o=find(b,s);
    const p=packet(s,o),sig=JSON.stringify(p);
    if(!p.scenario&&!p.company&&!p.spec&&!p.product)throw Error('请提供可公开的品名、企业或业务方向。');
    const old=jobs.get(o.id);
    if(old?.sig===sig)return old.run;
    old?.controller.abort();
    const prior=o.draftComposer,stamp=Date.parse(prior.lastQueryAt||'');
    const previous=o.orderDraft;
    const needsCompanyReview=legacyPartyResearch(previous)||(previous?.subject?.company&&(!previous.evidenceStatus?.companyMessage||
      (previous.subject.product&&(previous.evidenceStatus?.medicalLookupVersion!==1||needsQualityLookup(previous)))));
    if(!opts.force&&!needsCompanyReview&&o.orderDraft&&sig===JSON.stringify(o.orderDraft.publicInput)&&Date.now()-stamp<86400000)return describe(s,o);
    const capture=root.HainanOrderDraft.capture(o),controller=new AbortController(),id=o.id;
    const token={sig,controller};jobs.set(id,token);
    prior.lastQueryState='pending';prior.notice='';store(b);
    token.run=(async()=>{
      const timeout=setTimeout(()=>controller.abort(),150000);
      try{
        const response=await api('draft',p,controller.signal);
        const bb=book(),now=bb.orders.find(v=>v.id===id);
        if(jobs.get(id)!==token||!now)return view(s);
        if(JSON.stringify(packet(now.voyage,now))!==sig)throw Error('企业或规格已更新，请按新资料重新核查。');
        const result=root.HainanOrderDraft.install(now,response,capture,{packet:p});
        if(!result.ok)throw Error(result.message);
        const updated=result.order;
        updated.orderDraft.publicInput=p;
        Object.assign(updated.draftComposer,{lastQueryState:response.mode||'partial',lastQueryAt:time(),lastPublicScenario:p.scenario,notice:response.notice||''});
        updated.updated=time();bb.orders[bb.orders.indexOf(now)]=updated;store(bb);
      }catch(err){
        if(jobs.get(id)===token){
          const bb=book(),now=bb.orders.find(v=>v.id===id);
          if(now){now.draftComposer.lastQueryState='failed';now.draftComposer.notice=err.name==='AbortError'?'本次核查超时，可以重试。':err.message;store(bb);}
        }
      }finally{clearTimeout(timeout);if(jobs.get(id)===token)jobs.delete(id);}
      return view(s);
    })();
    return token.run;
  }
  function rows(d) {
    if(!d)return [];
    const published=(d.publicFindings||[]).map(x=>{
      const source=d.sources.find(src=>x.sourceIds?.includes(src.id));
      return {label:'公开调查',value:x.headline,basis:x.scope,findingKind:x.kind,findingEntity:x.entity||'',
        findingProduct:x.product||'',findingModel:x.model||'',findingFreshness:x.freshness||source?.freshness||'',sourceUrl:source?.url,sourceTitle:source?.title,
        excerpt:source?.excerptType==='quote'?source.detail:'',kind:/^(medical|quality)_/.test(x.kind||'')?'已收录官方原件':'公开资料'};
    });
    const ids=['company','product','spec','checks.enterprise','checks.filing','checks.process','checks.salesFlow','checks.importRegime','checks.exclusions',
      'measures.quota','measures.remedy','measures.suspension','measures.additional'];
    const fields=ids.map(id=>d.fields.find(f=>f.id===id||f.path===id)).filter(Boolean)
      .concat(d.fields.filter(f=>f.path==='materials.+').slice(0,12));
    const result=fields.map(f=>{
      const opt=f.options.find(x=>x.id===f.selectedId),g=f.guidance,prov=root.HainanOrderDraft.provenance(f);
      const src=opt?.sources?.[0]||d.sources.find(x=>g?.sourceIds?.includes(x.id));
      return {fieldId:f.id,path:f.path,label:f.label,candidateValue:opt?.value??null,value:(f.touched?opt?.label:g?.headline||opt?.label)||'需要本批资料',
        basis:(f.touched?opt?.reason:g?.reason||opt?.reason)||g?.question||f.needed?.join('、')||'等待本批凭证',
        sourceUrl:src?.url||'',kind:f.confirmation?.verified?'本批已确认':f.touched?'已选工作假设':prov.origin,
        selectedId:f.selectedId,options:f.status==='confirmed'?[]:f.options.map(o=>({id:o.id,label:o.label}))};
    });
    return [...published,...result];
  }
  function plannedPlant(s, mode, flow, tax, trial, conflict) {
    if(mode!=='mainland'||flow!=='mainland')return null;
    if(s.legal!=='no'&&s.filingStatus!=='no')return null;
    const conditions=[];
    if(s.legal!=='yes')conditions.push('设立或确认海南独立法人生产主体');
    if(s.filingStatus!=='yes')conditions.push('完成或确认对应企业、料件、成品和工艺备案');
    const result={conditions,net:null,percent:null,duty:null,error:''};
    const projectedRisks=tax.risks.filter(r=>r.code==='filing'&&s.filingStatus==='no'||
      r.code==='enterprise'&&s.legal==='no'&&!/鼓励类/.test(r.quote));
    const accountedFor=new Set(projectedRisks.map(r=>r.label+'：'+r.quote));
    if(tax.pass===false)result.error='即使完成设立和备案，按当前料件及成交价仍未达到加工增值门槛。';
    else if(s.industry==='no'||s.process==='pack'||s.exceptions==='hit'||s.regime==='paid')
      result.error='这批货还有其他条件不满足。即使办好设立和备案，仍不能享受这项关税减免。';
    else if(conflict||tax.incompatible.some(issue=>!accountedFor.has(issue))||
      tax.risks.some(r=>r.code!=='receipt'&&!projectedRisks.includes(r)))
      result.error='这批货的资料有冲突，或有其他条件不满足。请先核对相应凭据。';
    else if(tax.pass!==true||s.industry!=='yes'||s.process!=='make'||s.exceptions!=='clear'||!['bonded','zero'].includes(s.regime))
      result.error='另需核对加工增值率、鼓励类项目、实际工序、贸易措施和进口监管方式。';
    else if(trial.error||!Number.isFinite(trial.net))
      result.error=trial.error||'补充进口料件税率和海南新增费用后，可计算这项假设下的净差额。';
    else Object.assign(result,{net:trial.net,percent:trial.percent,duty:trial.duty});
    return result;
  }
  function compute(s,o,d) {
    const scenario={...o,orderDraft:d||undefined,materials:[...(o.materials||[]).filter(m=>!m.voyageAggregate)],
      checks:{...o.checks},sale:o.sale||'',businessDate:s.flow==='island'?s.flowDate||'':o.businessDate||date()};
    const demo=new Set(str(s.exampleKeys).split(','));
    const attached=o.voyage||{};
    // Keep subsequently edited desk fields authoritative while allowing deliberate sample inputs in the scenario only.
    const indicativeSale=Object.hasOwn(s,'saleBasis')&&s.saleBasis!=='agreed';
    if(indicativeSale||demo.has('sale')||str(s.sale)!==attached.sale)scenario.sale=str(s.sale);
    for(const [name,kind] of [['imported','import'],['domestic','domestic']]){
      if(detailedMaterials(o,kind))continue;
      const real=o.materials?.find(m=>m.voyageAggregate===kind);
      const changed=str(s[name])!==attached[name];
      const val=demo.has(name)||changed?str(s[name]):real?.amount;
      if(val!==undefined&&val!=='')scenario.materials.push({...real,name:real?.name||name,kind,amount:val});
    }
    if(s.process==='pack')scenario.checks.process='no';
    const tax=root.HainanCalc.calculate(scenario).tax;
    const intent=root.HainanGuide.screenTrade(s.story,d?.tradeIntent);
    const flow=o.checks?.salesFlow||s.flow||intent.flow;
    // The island branch has a separate scope. Never infer its duty or cost delta using the mainland case.
    const islandScope=flow==='island';
    const excluded=['export','transit'].includes(flow)||(!islandScope&&tax.review==='存在不符条件');
    const blocked=excluded||tax.pass===false;
    const conflict=tax.conflicts?.length||d?.evidenceConflicts?.some(h=>!root.HainanCalc.isEvidenceResolved(o,h));
    const fullDraft=d?root.HainanOrderDraft.compareEligibility(o):null;
    const hold=conflict||fullDraft?.blocked&&!blocked;
    const mode=s.compareMode||o.route?.compareMode||root.HainanGuide.suggestCompareMode(s.story);
    const entry={mode:mode==='island'?'paid':'rate',value:s.imported,rate:s.rate,paid:s.paid,base:s.baseline,extra:s.extra};
    const lineDuty=dutyByLine(s);
    lineDuty.active=mode==='mainland'&&lineDuty.active;
    if(lineDuty.active)Object.assign(entry,{mode:'lines',estimate:lineDuty.duty===null?'':String(lineDuty.duty)});
    const trial=root.HainanGuide.compareDutyTrial(entry);
    const result=blocked?root.HainanGuide.compareDutyTrial({...entry,mode:'paid',paid:'0'}):trial;
    const error=(lineDuty.active&&!blocked&&lineDuty.error)||trial.error||result.error||'';
    const exclusionDocumented=o.measures?.additional==='excluded'&&root.HainanCalc.actualReference(o.measures?.additionalProof);
    const uncertainRegime=s.regime==='unknown'||s.exceptions==='waived'&&!exclusionDocumented;
    const available=flow==='mainland'&&tax.materialTotal>0&&(blocked||!uncertainRegime&&!hold&&tax.pass===true&&s.process==='make');
    const quoteIssues=Object.keys(quoteLabels).map(key=>({key,...quoteStatus(s,key)})).filter(q=>q.pending);
    if(quoteIssues.length)return {quoteIssues,lineDuty,rate:null,pass:null,scope:flow,net:null,duty:null,percent:null,confirmed:false,blocked:excluded,error:'',reason:quoteIssues[0].message};
    return {quoteIssues,lineDuty,rate:tax.rate,pass:tax.pass,minSale:tax.minSale,gap:tax.gapSale,gapCost:tax.gapCost,maxMaterial:tax.maxMaterial,materialTotal:tax.materialTotal,
      scope:flow,pendingRegime:uncertainRegime,exclusionDocumented,receiptRecorded:tax.receiptRecorded,duty:flow!=='mainland'||uncertainRegime?null:trial.duty??null,
      net:!error&&available?result.net:null,percent:!error&&available?result.percent:null,error,blocked,
      planned:plannedPlant(s,mode,flow,tax,trial,conflict),
      confirmed:!indicativeSale&&!!d&&!islandScope&&!uncertainRegime&&!blocked&&!hold&&tax.receiptRecorded&&tax.pass===true&&tax.review==='条件自述符合'&&tax.ruleEvidence.status==='verified',
      reason:islandScope?root.HainanCalc.islandPolicy(s.flowDate).detail:
        flow==='export'?'本票直接出口境外，不属于海南加工后进入内地的免关税路径。':
        s.legal==='no'?'本票生产主体未同时满足海南登记与独立法人条件。':
        s.industry==='no'?'企业自述本项目未满足鼓励类产业条件。':
        s.exceptions==='hit'?'本票涉及尚未排除的特殊贸易措施，按当前条件不享受本项减免。':
        excluded?(tax.incompatible?.[0]||(o.checks?.filing==='no'?'企业自述本票备案条件尚未满足。请核对企业与进口料件、成品及工艺的备案范围。':'当前选择或销售流向不符合本项优惠条件。')):tax.pass===false?'按所填料件与售价，加工增值未达到门槛。':
        uncertainRegime?'进口料件完税状态或加征关税排除凭证尚待逐项核对。':hold?'已有资料涉及例外或记录冲突，需先核对适用范围。':flow!=='mainland'?'需确认这票货经海南加工后销往内地。':''};
  }
  function reportTariffBasis(s,o) {
    const businessDate=str(o?.businessDate);
    const imported=(o?.materials||[]).filter(m=>m.kind==='import');
    const inputs=imported.length?imported:(s.material||s.origin?[{name:s.material,origin:s.origin}]:[]);
    const materials=inputs.map(m=>{
      const name=str(m.name),origin=str(m.origin),hs=str(m.hs),q=m.quotaLookup;
      const officialQuota=typeof q?.source==='string'&&/^https:\/\/gss\.mof\.gov\.cn\/[^?#]+\.pdf$/i.test(q.source);
      const quota=officialQuota&&q.hs===hs&&q.date===businessDate&&q.checkedAt&&['listed','unlisted'].includes(q.status)?
        {status:q.status,checkedAt:q.checkedAt,source:q.source}:null;
      const country=/未提供|不详|不明|未定|待核|待定|尚未|未确认|暂无|不确定|没有|多个|或|分别/.test(origin)?'':matchedOrigin(name,origin)?.country||'';
      return {name,hs,origin,country,quota};
    });
    // Only an explicit statement about this shipment can supply its actual customs date.
    const dates=new Set();
    for(const sentence of str(s.story).split(/[，,。；;\n]/)){
      const match=sentence.trim().match(/^(?:本批|本票|本单|这批|此次)(?:货物|料件)?(?:实际)?(?:进口)?(?:报关日期|申报日期|申报日)(?:是|为|[：:])?\s*(\d{4})[-年/](\d{1,2})[-月/](\d{1,2})日?$/);
      if(!match)continue;
      const iso=match[1]+'-'+match[2].padStart(2,'0')+'-'+match[3].padStart(2,'0');
      const parsed=new Date(iso+'T00:00:00Z');
      if(Number.isFinite(parsed.valueOf())&&parsed.toISOString().slice(0,10)===iso)dates.add(iso);
    }
    return {businessDate,materials,declarationDate:dates.size===1?[...dates][0]:''};
  }
  function legacyPartyResearch(draft){
    if(!draft?.publicInput||draft.evidenceStatus?.producerRoleVersion===1)return false;
    const story=draft.publicInput.scenario||'';
    return /委托|委外|外包|外协|受托|代工|代理销售|经销|找.{0,12}厂|(?:实际生产|加工|生产)(?:方|主体)|(?:只|仅)(?:负责|代理|是|做)|工厂(?:是|为)/.test(story)||
      (story.match(/有限公司|有限责任公司|股份公司|合作社/g)||[]).length>1;
  }
  function needsQualityLookup(draft){
    return !!(draft?.publicInput&&draft.subject?.company&&draft.subject?.product&&draft.evidenceStatus?.qualityLookupVersion!==3);
  }
  function describe(s,o) {
    const saved=o?.orderDraft, status=o?.draftComposer?.lastQueryState||'idle';
    const stale=legacyPartyResearch(saved)||needsQualityLookup(saved)||(!!saved?.publicInput && JSON.stringify(saved.publicInput)!==JSON.stringify(packet(s,o)));
    const d=stale?null:saved, calc=compute(s,o||{},d);
    const interrupted=status==='pending'&&!jobs.has(o?.id);
    const phase=interrupted?'failed':stale&&status!=='pending'&&status!=='failed'?'stale':status;
    return {status:phase,summary:interrupted?'上次核查被中断，可重新核查。':phase==='stale'?'企业、货物或工序已有变化，请按当前资料重新查证。':phase==='failed'?o.draftComposer.notice:d?.summary||'',
      items:rows(d),researchCompany:d?.subject?.company||'',companyMessage:d?.evidenceStatus?.companyMessage||'',producerRole:d?.evidenceStatus?.producerRole,qualityStatus:d?.evidenceStatus?.qualityLookupStatus,qualityMessage:d?.evidenceStatus?.qualityMessage||'',sources:d?.sources||[],suggestions:[...(d?.questions||[])],url:'desk.html#calc',
      flow:o?.checks?.salesFlow||s.flow||root.HainanGuide.screenTrade(s.story).flow,
      compareMode:o?.route?.compareMode||root.HainanGuide.suggestCompareMode(s.story)||'',
      product:o?.product||s.product||d?.subject?.product||'',company:o?.company||s.company||d?.subject?.company||'',
      material:s.material||'',origin:s.origin||'',publicSpec:s.publicSpec||'',processDetail:s.processDetail||'',tariffBasis:reportTariffBasis(s,o),
      recordedSale:String(o?.sale??''),detailedMaterials:{imported:detailedMaterials(o,'import'),domestic:detailedMaterials(o,'domestic')},
      filingStatus:o?.checks?.filing||'',filingLocked:confirmedField(o,'checks.filing'),
      processLocked:confirmedField(o,'checks.process'),calc,blocked:calc.blocked,reason:calc.reason,checkedAt:d?.checkedAt||'',confirmed:calc.confirmed};
  }
  function view(s) {
    const o=find(book(),s);
    return describe(s,o?.voyage?.story===str(s.story)?o:null);
  }
  function lookupGoods(s, page) {
    if(!s.acceptedStory||s.story.trim()!==s.acceptedStory||![1,2].includes(page))return {};
    const order=s.orderId&&find(book(),s);
    const saved=order?.voyage?.story===s.acceptedStory?order:null;
    if(page===1)return {name:s.product||saved?.product, spec:s.publicSpec, direction:s.flow==='export'?'export':'all'};
    const materials=(saved?.materials||[]).filter(m=>m.kind==='import'&&m.name!=='本批进口料件合计');
    const matching=s.material?materials.filter(m=>str(m.name)===s.material.trim()):materials;
    const names=[...new Set(matching.map(m=>str(m.name)).filter(Boolean))];
    const codes=[...new Set(matching.map(m=>str(m.hs)).filter(Boolean))];
    const name=s.material||(names.length===1?names[0]:'');
    return {name, hs:name&&codes.length===1?codes[0]:'', direction:'import'};
  }
  function choose(s,fieldId,optionId) {
    const b=book(),o=find(b,s);if(!o?.orderDraft)return view(s);
    if(o.voyage?.story!==str(s.story)||o.orderDraft.publicInput&&JSON.stringify(o.orderDraft.publicInput)!==JSON.stringify(packet(s,o)))return view(s);
    const f=o.orderDraft.fields.find(f=>f.id===fieldId);
    if(!f||f.status==='confirmed')return view(s);
    const changed=root.HainanOrderDraft.decide(o,fieldId,{action:'choose',optionId,expectedRevision:o.orderDraft.revision});
    if(!changed.ok)throw Error(changed.message);
    b.orders[b.orders.indexOf(o)]=changed.order;store(b);return describe(s,changed.order);
  }
  const pageKeys=['business','price','company','goods','process','eligibility','cost','report'];
  const topics=[
    ['general','product','destination'],['materials.0.amount','sale'],['company','checks.enterprise'],
    ['product','materials.0.name','materials.0.origin','spec','noDomestic'],['checks.process','spec'],
    ['checks.filing','checks.exclusions','checks.importRegime','checks.enterprise','receipt'],
    ['route','materials.0.rate','route.baseDuty','route.baseLogistics'],['general','route','checks.filing']
  ];
  const values={company:'company',product:'product',spec:'publicSpec',sale:'sale','materials.0.amount':'imported',
    'materials.0.name':'material','materials.0.origin':'origin','checks.process':'processDetail','checks.filing':'filingStatus',
    'materials.0.rate':'rate','route.baseDuty':'paid','route.baseLogistics':'extra',route:'compareMode'};
  function publicTurn(s,question){
    const saved=find(book(),s);
    const o=saved?.voyage?.story===str(s.story)?saved:{};
    const comparable=text=>str(text).normalize('NFKC').replace(/[\s，,；;。.!！?？]/g,'');
    function complete(value,limit){
      const clean=safeText(value,saved||{},limit,true);
      return clean&&comparable(clean)===comparable(value)?clean:'';
    }
    const product=s.product||o.product||root.HainanGuide?.screenTrade(s.acceptedStory||'')?.product||'';
    return {question:complete(question,300),orderProduct:complete(product,85)};
  }
  async function ask({scene,stage,field,question,state:s,signal,fieldHelp=false}) {
    const saved=find(book(),s);
    const o=saved?.voyage?.story===str(s.story)?saved:{};
    const q=publicTurn(s,question).question;
    if(!q){
      // Financial values are handled by the scene's local price editor.
      return {answer:'请把金额填在电子货单上。这里可以问公开的政策、产品或填法。',mode:'offline',sources:[],steps:[]};
    }
    const page=pageKeys.includes(stage)?pageKeys.indexOf(stage):Number.isInteger(scene)&&scene>=0&&scene<pageKeys.length?scene:0;
    const p=packet(s,o);
    const current=view(s), product=p.product||current.product||root.HainanGuide.screenTrade(p.scenario).product||'';
    const relevant=topics[page].filter(k=>k!=='route.baseDuty'||current.compareMode==='island')
      .filter(k=>k!=='materials.0.rate'||current.compareMode!=='island');
    const answered=k=>str(s[values[k]])!==''&&str(s[values[k]])!=='unknown';
    const missing=relevant.filter(k=>k!=='general'&&!answered(k));
    const focus=field&&topics.some(list=>list.includes(field))?field:missing[0]||relevant[0]||'general';
    const company=p.company&&'企业名称：'+p.company;
    // The scenario is an opening description. Later order facts and private
    // selections are available to the on-device order assistant only.
    const hint=[company,p.spec,p.scenario&&'原始业务设想：'+p.scenario].filter(Boolean).join('；').slice(0,200);
    const helpTip=fieldHelp?root.HainanQuestionHelp?.guide?.(question)?.tip:'';
    const fieldNote=helpTip?'当前栏填写说明：'+safeText(helpTip,{},160,true):'';
    return api('assist',{stage:pageKeys[page],field:focus,product:fieldHelp?'':safeText(product,o,85),spec:fieldHelp?fieldNote:hint,question:q,
      missing,context:{known:relevant.filter(k=>k!=='general'&&answered(k)),gaps:missing}},signal);
  }
  function restore(s) {
    const o=find(book(),s);
    if(!o?.voyage||str(s.story)!==o.voyage.story)return s;
    const stage=o.voyage, imported=(o.materials||[]).find(m=>m.voyageAggregate==='import'), domestic=(o.materials||[]).find(m=>m.voyageAggregate==='domestic');
    const trial=o.draftComposer?.dutyTrial||{}, demo=new Set(str(stage.exampleKeys).split(','));
    const copy=(key,value)=>{
      if(value===undefined||value===null||demo.has(key)||quoteLabels[key]&&quoteStatus(s,key).pending)return;
      const fresh=String(value);
      if(str(s[key])===str(stage[key]))s[key]=fresh;
    };
    for(const key of ['company','product','publicSpec'])copy(key,o[key]);
    if(!Object.hasOwn(s,'saleBasis')||s.saleBasis==='agreed'||!Object.hasOwn(stage,'saleBasis')&&!s.saleBasis)copy('sale',o.sale);
    copy('filingStatus',o.checks?.filing==='unknown'&&stage.filingStatus!=='unknown'?'':o.checks?.filing);
    const hasImport=detailedMaterials(o,'import'), hasDomestic=detailedMaterials(o,'domestic');
    const totals=(hasImport||hasDomestic)?root.HainanCalc.calculate(o).tax:{};
    if(hasImport)s.imported=String(totals.importTotal??'');else copy('imported',imported?.amount??'');
    if(hasDomestic)s.domestic=String(totals.domesticPurchased??'');else copy('domestic',domestic?.amount??'');
    if(imported&&imported.name!=='本批进口料件合计')copy('material',imported.name);
    if(imported)copy('origin',imported.origin);
    if(stage.dutyMode!=='lines'||stage.compareMode==='island'){copy('rate',trial.rate??imported?.rate);copy('paid',trial.paid);}
    copy('extra',trial.extra);copy('baseline',trial.base);
    copy('compareMode',o.route?.compareMode);
    return s;
  }
  // 条件总览和六道条件题（旧第 7–13 页）并成了一页，全程从 15 页变成 9 页。
  const pageLayout=2, lastPage=8, mergedPage=n=>n<=6?n:n<=12?6:n-6;
  function checkpoint(s,label) {
    if(!s.orderId || str(s.story)!==s.acceptedStory || s.assessLeadId&&s.step===0)return;
    const b=book(), o=find(b,s);
    if(!o || o.voyage?.story!==s.acceptedStory)return;
    const next={step:s.step,label,furthest:s.furthest,layout:pageLayout,modeInputs:s.modeInputs,mode:s.mode,split:s.split};
    if(JSON.stringify(o.voyageProgress)===JSON.stringify(next))return;
    o.voyageProgress=next;store(b);
  }
  function resume(id, current, defaults,matchProcurement=false) {
    const b=book(), o=b.orders.find(item=>item.id===id);
    if(!o)return {...defaults};
    if(b.active!==o.id){b.active=o.id;store(b);}
    if(o.openingDraft){
      const draft=current.openingDraftId===id?current:o.openingDraft;
      const s={...defaults};
      for(const [field,initial] of Object.entries(defaults))if(typeof draft[field]===typeof initial)s[field]=draft[field];
      if(s.orderId&&!b.orders.some(row=>row.id===s.orderId&&row.id!==id&&row.voyage?.story===s.acceptedStory)){
        s.orderId='';s.acceptedStory='';
      }
      return {...s,openingDraftId:id,step:0};
    }
    const restored=s=>{
      const actual=restore(s);
      return typeof o.assessmentStoryDraft==='string'?{...actual,story:o.assessmentStoryDraft,step:0,
        assessLeadId:savedJSON(o.voyage?.procurement,null)?.lead?.id||''}:actual;
    };
    // 首屏刚刚改写的描述单独保存在进度里，下一步才会成为新业务。刷新仍回到正在编辑的文字。
    if(current.orderId===id&&current.step===0&&current.acceptedStory===o.voyage?.story&&
      current.story!==current.acceptedStory&&!matchProcurement)return current;
    if(current.orderId===id && str(current.story)===current.acceptedStory && current.story){
      if(matchProcurement&&o.voyage?.procurement)current={...current,procurement:o.voyage.procurement,procurementStage:o.voyage.procurementStage||''};
      return restored(current);
    }
    const known=o.voyage, story=str(known?.story)||str(o.question)||str(o.product)||str(o.company);
    if(!story)return {...defaults};
    const s={...defaults,orderId:o.id,story,acceptedStory:story,company:str(o.company),product:str(o.product),
      sale:String(o.sale??''),publicSpec:str(o.publicSpec),flow:str(o.checks?.salesFlow)};
    if((known?.sale||o.sale)&&!known?.saleBasis)s.saleBasis='';
    if(known){
      for(const key of plainKeys)if(typeof known[key]==='string')s[key]=known[key];
    }else{
      // Establish the baseline without writing any fields into an existing detailed order.
      o.draftComposer??={text:story,submittedText:story,tab:'draft',view:'draft'};
      o.materials??=[];o.checks??={};o.route??={};
      o.voyage=Object.fromEntries(plainKeys.map(k=>[k,str(s[k])]));
      store(b);
    }
    const progress=o.voyageProgress||{};
    const place=progress.layout===pageLayout?n=>n:mergedPage;
    for(const k of ['step','furthest'])s[k]=Number.isInteger(progress[k])?Math.max(0,Math.min(lastPage,place(progress[k]))):1;
    s.furthest=Math.max(s.step,s.furthest);
    for(const k of ['modeInputs','mode','split'])if(typeof progress[k]==='string')s[k]=progress[k];
    return restored(s);
  }
  function procurementOrder(id,b=book()){
    return b.orders.filter(o=>!o.demo&&!o.openingDraft&&savedJSON(o.voyage?.procurement,null)?.lead?.id===id)
      .sort((a,c)=>String(c.updated).localeCompare(String(a.updated)))[0]?.id||'';
  }
  function persistOpening(s) {
    if(!s.openingDraftId)return;
    const b=book(),o=b.orders.find(row=>row.id===s.openingDraftId&&row.openingDraft);
    if(!o||JSON.stringify(o.openingDraft)===JSON.stringify(s))return;
    o.openingDraft={...s};o.question=s.story;o.updated=time();store(b);
  }
  function targetBid(value,quote) {
    if(quote.bidScope==='partial'||quote.currency&&quote.currency!=='CNY')return '';
    const amount=units(value,2);
    return amount!==null&&amount<=100000000000000n?String(value).trim():'';
  }
  function parkCurrent(b,s,consumedLead=''){
    let from='';
    const original=find(b,s);
    if(s.assessLeadId&&original&&!s.openingDraftId&&savedJSON(original.voyage?.procurement,null)?.lead?.id===s.assessLeadId){
      if(s.story!==s.acceptedStory)original.assessmentStoryDraft=s.story;
      else delete original.assessmentStoryDraft;
      from=original.id;
    }else if(original&&s.story.trim()===s.acceptedStory&&s.acceptedStory&&!s.openingDraftId){
      writeFields(original,s);from=original.id;
    }else if(s.story.trim()||s.openingDraftId||Object.keys(savedJSON(s.opportunityQuotes,{})).some(id=>id!==consumedLead)){
      let o=b.orders.find(row=>row.id===s.openingDraftId&&row.openingDraft);
      if(!o){o=empty(s.story);o.draftComposer.submittedText='';b.orders.unshift(o);}
      s.openingDraftId=o.id;
      o.question=s.story;o.openingDraft={...s,openingDraftId:o.id};o.updated=time();
      from=o.id;
    }
    return from;
  }
  function enterExample(current,preset){
    const b=book(),from=parkCurrent(b,{...current});
    const order=empty(preset.story),state={...preset,orderId:order.id};
    writeFields(order,state);
    b.orders.unshift(order);
    b.active=order.id;
    store(b);
    return {from,state};
  }
  function saveBeforeNew(s){
    const b=book();
    if(parkCurrent(b,{...s}))store(b);
  }
  function enterProcurement(s,defaults,lead,quote={}){
    const b=book(),from=parkCurrent(b,s);
    let id=procurementOrder(lead.id,b);
    if(!id){
      const story='准备给'+lead.buyer+'供货，采购项目为“'+lead.title+'”。实际货源、交付地点和加工方式待填写。';
      const next=empty(story);
      const state={...defaults,story,acceptedStory:story,orderId:next.id,step:1,furthest:1,sale:targetBid(quote.revenue,quote),saleBasis:'target',
        product:lead.product||lead.title,procurementStage:'company',procurement:JSON.stringify({lead,quote,checks:{}})};
      writeFields(next,state);
      next.voyageProgress={step:1,furthest:1,layout:pageLayout,label:'我的公司与交付'};
      b.orders.unshift(next);id=next.id;
    }else{
      const existing=b.orders.find(row=>row.id===id);
      const record=savedJSON(existing.voyage.procurement,null);
      record.lead={...record.lead,...lead};record.quote||={};record.checks||={};
      for(const [field,value] of Object.entries(quote)){
        if(record.quote[field]===undefined||record.quote[field]==='')record.quote[field]=value;
      }
      existing.voyage.procurement=JSON.stringify(record);
      if(!existing.voyage.procurementStage)existing.voyage.procurementStage=existing.voyageProgress?.furthest>1?'entered':'company';
    }
    b.active=id;store(b);
    return {id,from:from===id?'':from};
  }
  function assessmentRecord(b,id){
    return b.orders.find(o=>{
      if(o.demo||o.openingDraft&&o.openingDraft.assessLeadId!==id)return false;
      const lead=savedJSON(o.openingDraft?.procurement||o.voyage?.procurement,null)?.lead;
      return lead?.id===id&&!lead.userProvided;
    });
  }
  function savedAssessmentLead(id){
    const o=assessmentRecord(book(),id);
    return savedJSON(o?.openingDraft?.procurement||o?.voyage?.procurement,null)?.lead;
  }
  function assessmentOrderId(id){return id&&assessmentRecord(book(),id)?.id||'';}
  function routeEditsFor(id){
    const quote=state=>root.HainanOpportunity.quoteFor(state,id).routePreview;
    let progress;
    try{progress=JSON.parse(root.localStorage.getItem('hainan-trade-voyage-v20'));}catch{}
    const current=progress&&quote(progress);
    if(current)return {...current};
    const record=assessmentRecord(book(),id);
    return record?{...quote(record.openingDraft||record.voyage)}:{};
  }
  function saveRouteEdits(id,values){
    const b=book(),record=assessmentRecord(b,id);
    if(!record)return '';
    root.HainanOpportunity.setQuoteValue(record.openingDraft||record.voyage,id,'routePreview',values);
    record.updated=time();store(b);
    return record.id;
  }
  function assessmentResumePage(s){
    const progress=find(book(),s)?.voyageProgress;
    const step=progress?.step||progress?.furthest||1;
    return Number.isInteger(step)?Math.max(1,Math.min(lastPage,progress?.layout===pageLayout?step:mergedPage(step))):1;
  }
  // 从公告生成的业务描述。交付线索本身常以句号结尾，不再重复加句号。
  function leadStory(lead){
    const destination=String(lead.destination||'').trim().replace(/[。.；;，,\s]+$/u,'');
    return '我准备参与“'+lead.title+'”采购，向'+lead.buyer+'供应'+(lead.product||'公告所列货物')+'。'+
      (destination?'公告交付线索：'+destination+'。':'');
  }
  // 采购人在海南以外的公告，成品就是卖到内地；在海南的，留给用户选。
  function leadFlow(lead){
    return /海南|海口|三亚|儋州|洋浦|琼/.test(String(lead.region||'')+String(lead.buyer||''))?'':'mainland';
  }
  // 交付地点取公告的交付线索；用户已经填过的不改。
  function leadChecks(lead,checks){
    const destination=String(lead.destination||'').trim().replace(/[。.；;，,\s]+$/u,'');
    return destination&&!String(checks.destination||'').trim()?{...checks,destination}:checks;
  }
  function assessProcurement(s,defaults,lead,quote={}){
    const b=book(),from=parkCurrent(b,s,lead.id);
    let record=assessmentRecord(b,lead.id);
    if(!record){
      const story=leadStory(lead);
      record=empty(story);
      const {routePreview,scenario,...facts}=lead;
      record.draftComposer.submittedText='';
      record.openingDraft={...defaults,story,openingDraftId:record.id,assessLeadId:lead.id,product:lead.product||'',
        procurement:JSON.stringify({lead:facts,quote,checks:leadChecks(lead,{})}),procurementStage:'company',sale:targetBid(quote.revenue,quote),
        flow:leadFlow(lead)};
      b.orders.unshift(record);
    }
    b.active=record.id;store(b);
    const next=resume(record.id,s,defaults);
    next.assessLeadId=lead.id;next.step=0;
    if(typeof record.assessmentStoryDraft==='string'&&record.assessmentStoryDraft.trim())next.story=record.assessmentStoryDraft;
    // 这条公告的描述被清空过：重新按公告填上，不留一个空白输入框。
    if(!String(next.story||'').trim())next.story=leadStory(lead);
    // 公告里已经写明的，替用户填好：交付地点、卖到内地。用户只补自己公司、报价和怎样供货。
    if(!next.flow)next.flow=leadFlow(lead);
    const order=savedJSON(next.procurement,null);
    if(order?.lead?.id===lead.id){
      const checks=leadChecks(lead,order.checks||{});
      if(JSON.stringify(checks)!==JSON.stringify(order.checks||{}))next.procurement=JSON.stringify({...order,checks});
    }
    return {state:next,id:record.id,from:from===record.id?'':from};
  }
  function updateAssessmentStory(s,submit=false){
    if(!s.assessLeadId||!s.orderId||s.openingDraftId)return false;
    const b=book(),o=find(b,s);
    if(!o||savedJSON(o.voyage?.procurement,null)?.lead?.id!==s.assessLeadId)return false;
    if(submit){writeFields(o,s);delete o.assessmentStoryDraft;}
    else if(s.story!==s.acceptedStory)o.assessmentStoryDraft=s.story;
    else delete o.assessmentStoryDraft;
    store(b);return true;
  }
  function open(s){
    const b=book(),o=find(b,s);if(!o||o.voyage?.story!==str(s.story))throw Error('请先从舷窗确认这一笔业务。');
    writeFields(o,s);b.active=o.id;store(b);
    location.assign(root.HainanOrderNavigation?.deskUrl('calc',o.id)||'desk.html?order='+encodeURIComponent(o.id)+'#calc');
  }
  async function status() {
    const [connection,policies]=await Promise.allSettled([api('status'),api('policies')]);
    if(policies.status==='fulfilled')root.HainanCalc.setRuleEvidence(policies.value.monitor?.ruleEvidence||{status:'unverified'});
    if(connection.status==='rejected')throw connection.reason;
    return {...connection.value,modelAvailable:connection.value.hasKey===true};
  }
  root.VoyageData={recentAssessments,quoteStatus,quoteLines,dutyByLine,start,sync,view,lookupGoods,choose,publicTurn,ask,open,status,restore,checkpoint,resume,correctOpening,mergedPage,procurementOrder,enterExample,enterProcurement,saveBeforeNew,persistOpening,targetBid,assessProcurement,leadStory,savedAssessmentLead,assessmentOrderId,assessmentResumePage,updateAssessmentStory,routeEditsFor,saveRouteEdits};
})(globalThis);

