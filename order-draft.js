/* Public proposals and the enterprise ledger have separate storage. No network or persistence in this module. */
(function (root, factory) {
  const calc=typeof module==='object' && module.exports ? require('./engine.js') : root.HainanCalc;
  const guide=typeof module==='object'&&module.exports?require('./guide.js'):root.HainanGuide;
  const api=factory(calc,guide);
  if(typeof module==='object' && module.exports)module.exports=api;
  root.HainanOrderDraft=api;
})(globalThis,function(calc,guide){
  'use strict';
  const clone=v=>v===undefined?undefined:JSON.parse(JSON.stringify(v));
  const obj=v=>v&&typeof v==='object'&&!Array.isArray(v)?v:{};
  const list=v=>Array.isArray(v)?v:[];
  const str=(v,n=240)=>typeof v==='string'?v.trim().slice(0,n):'';
  const norm=v=>str(v).normalize('NFKC').toLowerCase().replace(/\s+/g,'');
  const present=v=>v!==undefined && v!==null && v!=='' && v!=='unknown';
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const measureKeys=['quota','remedy','suspension','additional'];
  const assessmentLabels={'checks.enterprise':'企业与鼓励类项目','checks.filing':'企业、产品及料件备案','checks.process':'加工实质性','checks.importRegime':'进口监管方式','checks.exclusions':'综合例外排查','measures.quota':'关税配额','measures.remedy':'贸易救济措施','measures.suspension':'中止关税减让义务','measures.additional':'加征关税','receipt':'加工增值申报回执'};
  const statusValues={unknown:'待核实',yes:'符合',no:'不符合',bonded:'保税进口',zero:'零关税进口',paid:'进口税已缴清',domesticOnly:'全部为境内流通料件，无保税或零关税投入',mixedEligible:'仅含已核实的保税及零关税料件',mixedUnknown:'多种来源、监管待核',applies:'该措施适用',clear:'已排查且不适用',excluded:'有排除加征依据',none:'本票尚无可核回执',submitted:'已提交申报',confirmed:'已核对回执'};
  const allowedValues=p=>p==='checks.importRegime'?['unknown','bonded','zero','paid','domesticOnly','mixedEligible','mixedUnknown']:p.startsWith('measures.')?['unknown','applies','clear',...(p==='measures.additional'?['excluded']:[])]:p==='receipt'?['none']:['unknown','yes','no'];
  const get=(o,p)=>p.includes('.')?o[p.split('.')[0]]?.[p.split('.')[1]]:o[p];
  const put=(o,p,v)=>{
    const [group,leaf]=p.split('.'),target=leaf?(o[group]??={}):o,key=leaf||group;
    if(v===undefined)delete target[key];else target[key]=clone(v);
  };
  const scalar=new Set(['company','product','spec','destination','checks.salesFlow','sale','quantity',...Object.keys(assessmentLabels).filter(p=>p!=='receipt')]);
  const numeric=new Set(['sale','quantity','importTotal','domesticTotal','materialMin','materialMax','tariffRate']);
  const flowName={mainland:'从海南进入内地',island:'海南岛内销售',export:'从海南直接出口'};
  const digits=v=>typeof v==='number'||typeof v==='string'?String(v).trim():'';
  const cents=v=>/^\d{1,13}(?:\.\d{1,2})?$/.test(digits(v));
  const clean=v=>String(Number(v));
  const materialName=r=>norm(r?.name).replace(/^(?:境内采购|进口|国内采购)/,'');
  function relatedName(full,alias){
    const name=norm(full),short=norm(alias);if(!short)return true;
    if(name.includes(short))return true;
    // Market abbreviations often omit a qualifier between the distinctive brand and the industry.
    const parts=/^(.{2,})(科技|集团|智能|电气|食品|医药|电子|材料|工业|制造|重工|机械|控股|股份)$/.exec(short);
    if(!parts||/^(?:海南|中国|广东|集团|股份|有限|企业|公司)$/.test(parts[1]))return false;
    const at=name.indexOf(parts[1]);return at>=0&&name.indexOf(parts[2],at+parts[1].length)>=0;
  }
  const namesEntity=o=>o&&typeof o.value==='string'&&/(?:有限公司|有限责任公司|股份公司|集团公司|合作社|总厂)$/.test(o.value)&&list(o.sources).some(s=>norm(s.detail).includes(norm(o.value)));
  const stamp=()=>new Date().toISOString();
  function token(){return globalThis.crypto?.randomUUID?.() || Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);}
  function realSource(s){
    try{const u=new URL(s.url);if(!['http:','https:'].includes(u.protocol)||u.username||u.password)return null;
      return {id:str(s.id,64),url:u.href,title:str(s.title),detail:str(s.detail||s.quote,1200),quote:str(s.quote||s.excerpt||(s.excerptType==='quote'?s.detail:''),1000),excerptType:str(s.excerptType),level:str(s.level),checkedAt:str(s.checkedAt,50),freshness:str(s.freshness),scope:str(s.scope),publishedAt:str(s.publishedAt||s.publicationDate,50),effectiveFrom:str(s.effectiveFrom,50),effectiveTo:str(s.effectiveTo,50),expiresAt:str(s.expiresAt,50)};
    }catch{return null;}
  }
  function capture(o={}) {
    const facts={};for(const path of scalar)facts[path]=clone(get(o,path));
    facts.materials=clone(list(o.materials));facts.noDomestic=o.noDomestic===true;
    return {orderId:o.id??null,facts,draftId:o.orderDraft?.id??null,revision:o.orderDraft?.revision??null};
  }
  function flow(s){
    s=str(s);
    if(flowName[s])return s;
    if(/是否|如果|待定|或|待确认|可能|未明确/.test(s))return '';
    if(/海南.{0,16}(?:生产|组装|装配|加工|制造).{0,10}内销.{0,6}(?:二线|出岛|入内地)/.test(s)&&!/(?:不|未|拒绝)(?:再)?内销|出口|岛内销售/.test(s))return 'mainland';
    if(/(?:岛内|海南岛内|海南省内)(?:销售|交付|流转|零售|销售至|销往)?$/.test(s))return 'island';
    if(/(?:销往|进入|卖到|卖往|运往|运至|交付|销售至|销至|内销到|→|至)\s*(?:中国|国内)?(?:内地|大陆|广东|上海|北京|天津|重庆|江苏|浙江|山东|福建|四川|安徽|江西|湖北|湖南|河南|河北|陕西|山西|甘肃|广西|贵州|云南|辽宁|吉林|黑龙江|青海|宁夏|新疆|西藏|内蒙古|深圳|广州|南京|杭州|宁波|成都|武汉)/.test(s))return 'mainland';
    if(/从海南.*(?:内地|大陆)|(?:二线|加工后)(?:进入|销往)内地|海南.{0,6}[→至].{0,2}内地/.test(s))return 'mainland';
    if(/(?:在海南)?岛内(?:流转|销售|交付)/.test(s))return 'island';
    if(/从海南.*(?:直接)?出口|直接出口境外/.test(s))return 'export';
    return '';
  }
  function numericValue(v,id) {
    if(v && typeof v==='object'){
      const lo=v.min??v.low,hi=v.max??v.high;
      if(!cents(lo)||!cents(hi)||Number(lo)>Number(hi)||(id==='quantity'&&(!/^\d+$/.test(digits(lo))||!/^\d+$/.test(digits(hi))||Number(lo)<1)))return null;
      return Number(lo)===Number(hi)?clean(lo):{min:clean(lo),max:clean(hi)};
    }
    if(!cents(v)||(id==='quantity'&&(!/^\d+$/.test(digits(v))||Number(v)<1)))return null;
    return clean(v);
  }
  function candidates(arr){return list(arr).map(x=>typeof x==='string'?{name:x}:obj(x)).filter(x=>str(x.name));}
  function guidanceFor(raw,path){
    const input=obj(raw), valid=allowedValues(path);
    if(!str(input.headline,220))return null;
    return {kind:str(input.kind,32),headline:str(input.headline,260),reason:str(input.reason,650),
      question:str(input.question,280),consequence:str(input.consequence,550),scope:str(input.scope,400),
      checkedAt:str(input.checkedAt,80),priority:input.priority,scenarioValue:valid.includes(input.scenarioValue)?input.scenarioValue:null,
      choices:list(input.choices).filter(c=>c&&valid.includes(c.value)).map(c=>({value:c.value,label:str(c.label,200)})),
      queries:list(input.queries).map(q=>str(q,220)).filter(Boolean).slice(0,8),
      sourceIds:list(input.sourceIds).map(id=>str(id,90)).filter(Boolean)};
  }
  function originMap(raw){
    return list(raw).filter(x=>x&&str(x.goods,100)&&str(x.country,80)).slice(0,10).map(x=>({goods:str(x.goods,100),country:str(x.country,80)}));
  }
  function evidenceBasis(order,packet={}){
    return {company:str(order.company),product:str(order.product),spec:str(order.spec,600),businessDate:str(packet.businessDate||order.businessDate,30),
      materials:list(order.materials).map(m=>({kind:str(m?.kind),name:str(m?.name),origin:str(m?.origin),hs:str(m?.hs)})),
      originFacts:originMap(packet.originFacts||order.draftComposer?.originFacts)};
  }
  function evidenceHits(order,response,packet,sources){
    const result=[],basis=evidenceBasis(order,packet);
    for(const a of list(response.assessments)){
      if(!a||!a.path?.startsWith('measures.')||!measureKeys.includes(a.path.slice(9)))continue;
      const g=obj(a.guidance),raw=obj(a.scopeEvidence);
      const explicit=raw.scopeMatch===true,matching=explicit||(!Object.hasOwn(raw,'scopeMatch')&&g.kind==='public_hit'&&g.scenarioValue==='applies');
      if(!matching)continue;
      const ids=list(explicit?raw.sourceIds:g.sourceIds);
      const refs=sources.filter(v=>ids.includes(v.id)&&v.freshness==='live'&&(v.quote||v.detail)&&(()=>{try{return /(?:^|\.)gov\.(?:cn|hk)$/.test(new URL(v.url).hostname);}catch{return false;}})());
      if(!refs.length)continue;
      const src=refs[0];
      result.push({path:a.path,key:a.path.slice(9),goods:str(raw.goods||response.subject?.product),origin:str(raw.origin),businessDate:str(raw.businessDate||g.businessDate||basis.businessDate,30),
        effectiveFrom:str(raw.effectiveFrom,30),effectiveTo:str(raw.effectiveTo,30),sourceIds:refs.map(v=>v.id),
        title:str(raw.title||g.headline||src.title),reason:str(raw.reason||g.reason||src.detail,700),sourceDigest:str(raw.sourceDigest||src.quote||src.detail,1600),sourceUrl:src.url,checkedAt:str(src.checkedAt,80),
        basis:clone(basis),carried:false});
    }
    return result;
  }
  function create(order={},response={},packet={}) {
    const subject=obj(response.subject), sources=list(response.sources).map(realSource).filter(Boolean);
    const fields=[];
    function option(value,label,raw={},reason=''){
      return {id:'',value:clone(value),label:str(label)||String(value),reason:str(raw.reason||reason,500),sourceIds:list(raw.sourceIds).filter(id=>sources.some(s=>s.id===id)),
        sources:sources.filter(s=>list(raw.sourceIds).includes(s.id)),origin:raw.provenance==='user'&&raw.quote?'input':raw.origin||'public',scope:str(raw.scope,420),needed:list(raw.needed).map(v=>str(v,180)).filter(Boolean),level:str(raw.level),quote:str(raw.quote,460),checkedAt:str(response.checkedAt,50)};
    }
    function field(id,path,label,opts,config={}) {
      const used=new Set();opts=opts.filter(o=>{const k=JSON.stringify(o.value);if(used.has(k))return false;used.add(k);return true;});
      opts.forEach((o,i)=>{o.id='v'+(i+1);});
      const selected=opts[0];const baseline=scalar.has(path)?clone(get(order,path)):null;
      fields.push({id,path,label,status:selected?'suggested':'pending',options:opts,selectedId:selected?.id||null,value:clone(selected?.value??null),baseline,...config});
    }
    function personal(v){
      if(!str(v))return [];
      const documents=[...Object.values(obj(packet)),order.company,order.product,order.spec,order.destination,order.publicQuestion,order.publicSpec].filter(t=>typeof t==='string');
      const text=documents.find(t=>norm(t).includes(norm(v)));
      return [option(str(v),str(v),{origin:text?'input':'inference',quote:text?str(v):'',reason:text?'用户提供了这项业务描述，仍需按本票资料核对。':'来自对公开业务描述的识别，需核对与本批的关系。'})];
    }
    function names(arr){return candidates(arr).map(r=>option(str(r.name),r.name,r,'根据公开信息整理，待核本批。'));}
    const companies=names(response.companyCandidates),short=norm(order.company||subject.company);
    const provenFull=o=>namesEntity(o)&&relatedName(o.value,short);
    // Compare freshness only among candidates that actually match the user's entity.
    // A new mention of a different company cannot displace an exact name supplied on the order.
    const sourceRank=o=>Math.max(0,...o.sources.map(s=>({live:4,cached:3,archived:2,stale:1}[s.freshness]||0)));
    const preferred=companies.filter(provenFull).sort((a,b)=>
      Number(norm(b.value)===short)-Number(norm(a.value)===short)||sourceRank(b)-sourceRank(a));
    field('company','company','实际企业',[...preferred,...personal(subject.company),...companies],{recommendedFullName:preferred.length>0&&!!short&&norm(preferred[0].value)!==short});
    field('product','product','实际成品',personal(subject.product));
    const steps=candidates(response.processes),stepNames=[...new Set(steps.map(r=>str(r.name,100)))];
    const processOptions=names(response.processes);
    if(stepNames.length>1){
      const combined='候选工序：'+stepNames.join('、');
      processOptions.unshift(option(combined,'整套候选工序 · '+stepNames.join('、'),{sourceIds:[...new Set(steps.flatMap(r=>list(r.sourceIds)))],reason:'这些步骤来自本次调查，请确认实际采用的步骤、顺序及生产工单。'}));
    }
    field('spec','spec','产品规格与加工工序',[...personal(subject.spec),...processOptions]);
    field('destination','destination','交付目的地',personal(subject.destination));
    field('flow','checks.salesFlow','货物流向',candidates(response.flows).map(r=>option(flow(str(r.value||r.name))||str(r.name),r.name,r)));
    for(const [path,label] of Object.entries(assessmentLabels)){
      const raw=list(response.assessments).find(a=>a?.path===path)||{};
      const valid=allowedValues(path),guidance=guidanceFor(raw.guidance,path);
      const preferred=raw.suggestedValue??guidance?.scenarioValue??raw.value;
      const aggregateHypothesis=path.startsWith('measures.')&&preferred==='clear'&&['scoped_no_match','uncovered','order_choice','inference'].includes(guidance?.kind);
      const given=valid.includes(preferred)&&!aggregateHypothesis?preferred:valid[0];
      const original=path==='receipt'?(['confirmed','submitted'].includes(order.receipt)?order.receipt:null):
        valid.includes(get(order,path))&&get(order,path)!=='unknown'?get(order,path):null;
      const opts=[];
      if(original)opts.push(option(original,statusValues[original],{origin:'ledger',reason:'来自这笔业务已填写的资料，可用原始单证复核。'}));
      const allowed=path==='receipt'?['none']:valid;
      for(const val of [...new Set([given,...allowed])]){
        if(!allowed.includes(val))continue;
        const proposal=list(raw.options).find(o=>o.value===val)||{};
        const wording=guidance?.choices.find(o=>o.value===val)?.label||proposal.label||statusValues[val];
        const info=val===given?raw:proposal;
        opts.push(option(val,wording,{...info,sourceIds:[...new Set([...list(info.sourceIds),...list(guidance?.sourceIds)])],origin:val==='unknown'||val==='none'?'gap':'public-assumption',reason:info.reason||(val==='unknown'?'公开资料不足以认定本批情况，需核对企业单证。':'可选择这一条件做情景测算，需另核本批依据。')}));
      }
      field(path,path,label,opts,{guidance,sensitive:true,draftOnly:path==='receipt',needed:list(raw.needed).filter(v=>typeof v==='string'),scope:str(raw.scope,420)});
    }
    const seenMaterials=new Map();
    for(const raw of candidates(response.materials)){
      const name=str(raw.name,100),id='material:'+norm(name);
      const kind=raw.provenance==='user'&&str(raw.quote)&&['import','domestic'].includes(raw.kind)?raw.kind:'';
      const opt=option({name,kind,amount:''},name,raw,'请核对实际使用、采购来源、批次和成本。');
      if(!seenMaterials.has(id)){seenMaterials.set(id,[]);}
      seenMaterials.get(id).push(opt);
    }
    for(const [id,opts] of seenMaterials){
      field(id,'materials.+',opts[0].value.name,opts,{baseline:clone(list(order.materials).filter(r=>materialName(r)===materialName(opts[0].value)))});
    }
    const seenConditions=new Set();
    for(const raw of candidates(response.conditions)){
      const name=str(raw.name),id='condition:'+norm(name);if(seenConditions.has(id))continue;seenConditions.add(id);
      field(id,'condition',name,[option(name,name,raw)],{draftOnly:true});
    }
    for(const [id,label] of [['sale','整批内销价（元）'],['quantity','整批交付数量'],['importTotal','整批进口料件合计（元）'],['domesticTotal','整批境内料件净额（元）'],['materialMin','预计料件合计下限（元）'],['materialMax','预计料件合计上限（元）'],['tariffRate','假设基准从价税率（%）']]){
      const raw=obj(response.scenarioFields?.[id]),v=numericValue(raw.value??raw,id);
      // Raw web quotes may be per unit, in another currency or for another buyer. Never import them as this order's price.
      const allowed=v!==null && raw.scope==='batch' && str(raw.basis) && list(raw.sourceIds).some(id=>sources.some(src=>src.id===id)) && (id==='quantity'||id==='tariffRate'||raw.currency==='CNY');
      field(id,id,label,allowed?[option(v,typeof v==='object'?v.min+' 至 '+v.max:v,{...raw,reason:raw.basis,origin:'public-assumption'})]:[],{numeric:true,draftOnly:!['sale','quantity'].includes(id)});
    }
    const publicSubject={};for(const k of ['company','product','spec','destination','scenario'])if(str(subject[k]))publicSubject[k]=str(subject[k],500);
    const classifications=list(response.classificationCandidates).filter(x=>x&&str(x.goods)&&/^\d{4,10}$/.test(String(x.code||''))).slice(0,36).map(x=>({
      goods:str(x.goods,140),role:str(x.role,40),code:String(x.code),label:str(x.label,260),reason:str(x.reason,650),page:str(String(x.page||''),40),
      provisionalRates:list(x.provisionalRates).filter(r=>r&&typeof r.percent==='number'&&Number.isFinite(r.percent)&&r.percent>=0).slice(0,15).map(r=>({
        percent:r.percent,mfn:r.mfn,scope:str(r.scope,400),year:Number(r.year),ex:!!r.ex,sourceUrl:str(r.sourceUrl,1500),referenceStatus:str(r.referenceStatus,50)
      })),url:str(x.url,1500),sourceIds:list(x.sourceIds).map(id=>str(id,90)),quotaStatus:str(x.quotaStatus,50),quotaAnswer:str(x.quotaAnswer,650)}));
    const publicFindings=list(response.publicFindings).slice(0,8).map(item=>({
      headline:str(item?.headline,260),scope:str(item?.scope,280),...(item?.kind?{kind:str(item.kind,40)}:{}),
      ...Object.fromEntries(['entity','product','model','role','recordNo','freshness'].filter(k=>str(item?.[k],120)).map(k=>[k,str(item[k],120)])),
      sourceIds:list(item?.sourceIds).filter(id=>sources.some(source=>source.id===id))
    })).filter(item=>item.headline && item.sourceIds.length);
    const followup=obj(response.trace?.followup);
    const followupNames=list(followup.derivedNames).map(n=>str(n,100)).filter(Boolean);
    const followupChecks=Number.isInteger(followup.completedSearches)?Math.max(0,followup.completedSearches):0;
    const followupDocs=Number.isInteger(followup.readDocuments)?Math.max(0,followup.readDocuments):0;
    return {schema:1,tradeIntent:clone(obj(response.tradeIntent)),...(response.productionDecision && typeof response.productionDecision==='object' && response.productionDecision.product===publicSubject.product?{productionDecision:clone(response.productionDecision)}:{}),...(Array.isArray(response.projectScreens)?{projectScreens:clone(response.projectScreens.slice(0,4))}:{}),publicFindings,followupNames,followupChecks,followupDocs,researchRevision:str(response.researchRevision,32),analysisVersion:list(response.assessments).some(a=>a?.guidance?.headline)?'1.5':'',classificationCandidates:classifications,originFacts:originMap(packet.originFacts),originEvidence:list(response.originEvidence).filter(x=>str(x?.goods)&&str(x.place)).map(x=>({goods:str(x.goods),place:str(x.place),meaning:str(x.meaning)})),evidenceConflicts:evidenceHits(order,response,packet,sources),id:token(),revision:1,orderId:order.id??null,subject:publicSubject,summary:str(response.summary,1400),mode:str(response.mode),notice:str(response.notice,400),
      checkedAt:str(response.checkedAt,64),evidenceStatus:clone(obj(response.evidenceStatus)),scenarioOptions:list(response.scenarioOptions).filter(x=>x?.scope==='normalized'&&x.materialIndex===100&&x.minimumSaleIndex===130).map(x=>({label:str(x.label),basis:str(x.basis),sourceIds:list(x.sourceIds).filter(id=>sources.some(s=>s.id===id))})),sources,questions:list(response.questions).map(q=>str(q,360)).filter(Boolean),fields,history:[],audit:[]};
  }
  function install(order,response,initial=capture(order),options={}){
    const now=capture(order),fail=message=>({ok:false,order,draft:order.orderDraft||null,message});
    if(response?.ok===false || !response || typeof response!=='object')return fail('未生成有效草稿。');
    if(initial.orderId!==now.orderId || initial.draftId!==now.draftId || initial.revision!==now.revision)return fail('查询期间，已填资料或草稿有更新，请重新生成。');
    for(const p of ['product','company','spec','destination'])if(!same(initial.facts[p],now.facts[p]))return fail('公开调查所用的企业、成品、规格或目的地已改变。');
    if(present(order.product) && str(response.subject?.product) && norm(order.product)!==norm(response.subject.product))return fail('这条调查结果属于另一种成品，请在对应产品的测算中使用。');
    const draft=create(order,response,options.packet);
    if(order.orderDraft){
      const old=order.orderDraft;
      for(const oldHit of list(old.evidenceConflicts)){
        if(!oldHit||!measureKeys.includes(oldHit.key)||!str(oldHit.sourceUrl))continue;
        const fresh=draft.evidenceConflicts.find(hit=>hit.path===oldHit.path&&hit.sourceUrl===oldHit.sourceUrl&&hit.goods===oldHit.goods&&hit.origin===oldHit.origin);
        if(!fresh)draft.evidenceConflicts.push({...clone(oldHit),carried:true});
        else if(fresh.sourceDigest===oldHit.sourceDigest&&oldHit.resolution)fresh.resolution=clone(oldHit.resolution);
      }
      // Refresh supplies new candidates but keeps all explicit expert choices and their evidence.
      for(const f of draft.fields){
        const prior=list(old.fields).find(a=>a.id===f.id);
        if(prior && (prior.status!=='suggested' && (prior.touched||prior.status==='confirmed'))){
          const retained=clone(prior);
          // Preserve the selected evidence and its audit history. Show today's investigation alongside it.
          retained.guidance=f.guidance?clone(f.guidance):null;
          for(const o of f.options)if(!retained.options.some(a=>same(a.value,o.value))){o.id='v-'+token();retained.options.push(o);}
          Object.assign(f,retained);
        }
      }
      for(const f of list(old.fields))if(f.touched && !draft.fields.some(a=>a.id===f.id))draft.fields.push(clone(f));
      draft.history=clone(list(old.history));draft.audit=clone(list(old.audit));draft.id=old.id;draft.revision=old.revision+1;
    }
    for(const f of draft.fields){
      const changed=scalar.has(f.path)?!same(initial.facts[f.path],now.facts[f.path]):f.path==='materials.+'&&!same(initial.facts.materials,now.facts.materials);
      if(changed && !f.touched){f.status='conflict';f.conflict='生成期间实票被手改，请重新核对这一项。';}
    }
    localInputs(order,draft,options.localCandidates);
    draft.audit.push({revision:draft.revision,action:order.orderDraft?'refresh':'generate',at:stamp(),fieldLabel:'整单草稿',status:'suggested'});
    return {ok:true,order:{...order,orderDraft:draft},draft,message:'整单草稿已生成，实票保留原值。'};
  }
  function localInputs(order,draft,proposals) {
    const add=(f,value,p)=>{
      if(!f||f.touched||f.status==='conflict')return;
      const selected={id:'local-'+token(),value:clone(value),label:typeof value==='object'?value.name||'本机输入':String(value),origin:'private-input',quote:str(p.quote,500),reason:'来自本机输入的本批原句，仍待核对。',sources:[],sourceIds:[]};
      const full=f.path==='company'&&typeof value==='string'&&f.options.find(o=>namesEntity(o)&&relatedName(o.value,value));
      if(full&&norm(full.value)!==norm(value)){
        f.recommendedFullName=true;f.options.push(selected);f.selectedId=full.id;f.value=full.value;return;
      }
      f.options.unshift(selected);f.selectedId=selected.id;f.value=clone(value);f.status='suggested';f.privateInput=true;
    };
    for(const p of list(proposals)){
      if(p?.status!=='ready'||p.source!=='user'||!str(p.quote)||p.orderId!==undefined&&p.orderId!==(order.id??null))continue;
      let value=p.value,id=p.path;
      if(id==='noDomestic' && value===true){id='domesticTotal';value='0';}
      if(/^materials\.\d+\.amount$/.test(id)){
        const old=list(order.materials)[Number(id.split('.')[1])];
        if(!old || p.anchor?.row&&!same(old,p.anchor.row))continue;
        value={name:old.name,kind:old.kind,amount:value};id='materials.+';
      }
      if(id==='materials.+'){
        if(!str(value?.name)||!['import','domestic'].includes(value.kind)||present(value.amount)&&!cents(value.amount))continue;
        if(/^(?:(?:进口|境内采购|国内采购)?(?:原料|原材料|料件|材料|用料)(?:合计|总额)?|采购合计)$/.test(value.name)&&cents(value.amount)){
          id=value.kind==='import'?'importTotal':'domesticTotal';value=clean(value.amount);
        }else{
          let f=draft.fields.find(f=>f.path==='materials.+'&&materialName(f.value)===materialName(value));
          if(!f&&value.kind==='import'&&p.materialIdentity?.origin&&guide?.materialIdentity){
            const identity=p.materialIdentity,alternates=draft.fields.filter(q=>q.path==='materials.+'&&(!q.value.kind||q.value.kind==='import')&&guide.materialIdentity(q.value.name).base===identity.base);
            const facts=list(order.materials).filter(r=>r.kind==='import'&&guide.materialIdentity(r.name).base===identity.base);
            const related=list(proposals).filter(q=>q.path==='materials.+'&&q.value?.kind==='import'&&guide.materialIdentity(q.value.name).base===identity.base);
            if(alternates.length===1&&facts.length===0&&related.length===1&&!guide.materialIdentity(alternates[0].value.name).origin){f=alternates[0];f.label=value.name;}
          }
          if(!f){f={id:'material:'+norm(value.name),path:'materials.+',label:str(value.name),options:[],baseline:clone(list(order.materials).filter(r=>materialName(r)===materialName(value)))};draft.fields.push(f);}
          add(f,{name:str(value.name),kind:value.kind,amount:present(value.amount)?clean(value.amount):'',...(p.materialIdentity?.origin?{origin:p.materialIdentity.origin}:{})},p);continue;
        }
      }
      if(numeric.has(id)){
        const num=numericValue(value,id);if(num!==null)add(draft.fields.find(f=>f.id===id),num,p);
      }else if(id==='checks.salesFlow'&&flowName[value])add(draft.fields.find(f=>f.id==='flow'),value,p);
      else if(assessmentLabels[id]&&id!=='receipt'&&allowedValues(id).includes(value))add(draft.fields.find(f=>f.id===id),value,p);
      else if(['spec','destination','company','product'].includes(id)&&str(value))add(draft.fields.find(f=>f.id===id),str(value),p);
    }
  }
  function validOption(field,raw){
    if(field.numeric)return numericValue(raw,field.id);
    if(field.id==='flow')return flow(raw)||null;
    if(assessmentLabels[field.path])return allowedValues(field.path).includes(raw)?raw:null;
    if(field.path==='materials.+'){
      if(!str(raw?.name,100)||!['','import','domestic'].includes(raw.kind??'')||present(raw.amount)&&!cents(raw.amount))return null;
      return {name:str(raw.name,100),kind:raw.kind??'',amount:present(raw.amount)?clean(raw.amount):'',...(str(raw.origin)?{origin:str(raw.origin)}:{})};
    }
    return str(raw,field.path==='spec'?600:240)||null;
  }
  function mutate(o,write,reverse=false){
    if(!write)return true;
    const before=reverse?write.after:write.before,after=reverse?write.before:write.after;
    if(write.type==='scalar'){
      if(!same(get(o,write.path),before))return false;
      put(o,write.path,after);
      if(reverse&&write.path.includes('.')&&!write.hadGroup&&!write.hadChecks){const group=write.path.split('.')[0];if(!Object.keys(o[group]||{}).length)delete o[group];}
      return true;
    }
    const rows=o.materials??=[],matches=rows.map((r,i)=>({r,i})).filter(x=>materialName(x.r)===write.key);
    if(before==null){if(matches.length)return false;rows.splice(Math.min(write.index,rows.length),0,clone(after));return true;}
    if(matches.length!==1||!same(matches[0].r,before))return false;
    if(after==null)rows.splice(matches[0].i,1);else rows[matches[0].i]=clone(after);
    return true;
  }
  function resolveWrite(o,f,request,selected){
    if(f.draftOnly||f.path==='condition')return {write:null};
    if(f.path==='materials.+'){
      const v=selected.value;if(!['import','domestic'].includes(v.kind))return {error:'请确认本单实际使用该料件，并选择进口或境内采购。'};
      if(v.kind==='domestic' && o.noDomestic===true)return {error:'现有实票已确认无境内料件，请先核对原记录。'};
      if(present(v.amount)&&!str(request.proof))return {error:'写入实际采购金额前请填本批订单、采购或报价依据；金额可先留空。'};
      const rows=list(o.materials),key=materialName(v),matches=rows.map((r,i)=>({r,i})).filter(x=>materialName(x.r)===key);
      if(matches.length>1)return {error:'实票存在同名多批料件，请在明细中核对对应批号。'};
      if(!same(matches.map(x=>x.r),f.baseline))return {error:'实票料件在草稿生成后已变化，请保留手工修改并重新生成。'};
      if(matches.length){
        const {r,i}=matches[0];
        if(r.kind!==v.kind)return {error:'现有同名料件的采购来源不同，请在实票核对。'};
        if(!present(v.amount)||present(r.amount)&&Number(r.amount)===Number(v.amount))return {write:null};
        if(present(r.amount)&&request.replaceExisting!==true)return {error:'现有料件已有金额，须明确选择替换原值。'};
        if(present(r.currency)&&!['CNY','RMB'].includes(String(r.currency).toUpperCase()))return {error:'原明细以外币计价，请在本批原币和汇率处核实。'};
        return {write:{type:'material',key,index:i,before:clone(r),after:{...clone(r),amount:v.amount}}};
      }
      return {write:{type:'material',key,index:rows.length,before:null,after:clone(v)}};
    }
    if(assessmentLabels[f.path]&&(!str(request.proof)||selected.value==='unknown'))return {error:'请先核实该批业务，并填入可回查的凭据或单号。'};
    if(!scalar.has(f.path))return {error:'该字段只能在草案中留作待办。'};
    if(!same(get(o,f.path),f.baseline))return {error:'原值在草稿生成后已变动；请重新生成或保留实票值。'};
    if(f.path==='checks.salesFlow'&&!flowName[selected.value])return {error:'请明确选择进入内地、岛内销售或直接出口。'};
    if(f.numeric&&(typeof selected.value==='object'||!str(request.proof)))return {error:'请提供本批单一数值和可回查的订单依据，再写入实票。'};
    if(same(get(o,f.path),selected.value))return {write:null};
    const confirmedExpansion=f.path==='company'&&f.recommendedFullName&&namesEntity(selected)&&relatedName(selected.value,get(o,f.path));
    if(present(get(o,f.path))&&request.replaceExisting!==true&&!confirmedExpansion)return {error:'实票已有企业填写的值，请明确确认替换或保留原值。'};
    if(f.path==='product'&&present(o.product)&&norm(o.product)!==norm(selected.value))return {error:'这是另一种成品，请为它另开一笔测算。'};
    return {write:{type:'scalar',path:f.path,before:clone(get(o,f.path)),after:clone(selected.value),hadGroup:f.path.includes('.')?!!o[f.path.split('.')[0]]:false}};
  }
  function decide(order,fieldId,request={}){
    const original=order.orderDraft,fail=message=>({ok:false,order,draft:original,message});
    if(!original||original.orderId!==(order.id??null))return fail('请先为这笔业务生成草稿。');
    if(request.expectedRevision!=null&&request.expectedRevision!==original.revision)return fail('草稿已有更新，请先查看最新版本。');
    if(request.action==='undo')return undo(order,fieldId,request.expectedRevision);
    const result=clone(order),d=result.orderDraft,f=d.fields.find(f=>f.id===fieldId);
    if(!f||!['choose','confirm','pending'].includes(request.action))return fail('无法识别此草稿操作。');
    const old=clone(f),writes=[];
    let selected=f.options.find(x=>x.id===(request.optionId||f.selectedId));
    if(request.optionId&&!selected)return fail('该候选已经变化，请重新选择。');
    if(request.value!==undefined){
      const value=validOption(f,request.value);if(value===null)return fail('请核对字段值、单位和区间。');
      if(!selected||!same(selected.value,value)){
        const entry={id:'edit-'+token(),label:typeof value==='object'?value.name||value.min+' 至 '+value.max:String(value),value,origin:'expert-input',reason:str(request.reason)||'专家编辑的本批工作假设。',quote:str(request.quote,500),sourceIds:[],sources:[]};
        if(selected){entry.basedOn={label:selected.label,value:clone(selected.value),sources:clone(selected.sources)};}
        f.options.unshift(entry);selected=entry;
      }
    }
    if(selected&&f.id==='flow'&&flow(selected.value)&&selected.value!==flow(selected.value)){selected.value=flow(selected.value);}
    if(request.action!=='pending'&&!selected)return fail('请先选择候选或输入本批数据。');
    if(request.action==='confirm'&&request.verified!==true)return fail('确认前请明确核对本单事实。');
    if(f.commit){
      if(!mutate(result,f.commit,true))return fail('已写入的字段后来被手工修改，保留现值。');
      writes.push({write:clone(f.commit),reverse:true});delete f.commit;
    }
    f.status={choose:'chosen',confirm:'confirmed',pending:'pending'}[request.action];
    f.selectedId=selected?.id||null;f.value=clone(selected?.value??null);f.touched=true;
    delete f.conflict;delete f.confirmation;
    if(request.action==='confirm'){
      const resolved=resolveWrite(result,f,request,selected);if(resolved.error)return fail(resolved.error);
      if(resolved.write){
        if(!mutate(result,resolved.write))return fail('本批值发生变化，保留原来的实票。');
        writes.push({write:clone(resolved.write),reverse:false});f.commit=clone(resolved.write);
      }
      f.confirmation={at:stamp(),proof:str(request.proof,440),kind:f.draftOnly?'审阅草案':'企业自述核实',sourceIds:clone(selected.sourceIds),verified:true};
    }
    d.revision++;
    const event={id:token(),fieldId:f.id,action:request.action,at:stamp(),before:old,after:clone(f),writes};
    d.history=[...list(d.history),event];
    const picked=selected||{};
    (d.audit??=[]).push({revision:d.revision,action:request.action,at:event.at,fieldId:f.id,fieldLabel:f.label,status:f.status,previousStatus:old.status,selected:picked.label||'',quote:picked.quote||'',proof:f.confirmation?.proof||'',sources:clone(list(picked.sources))});
    return {ok:true,order:result,draft:d,message:request.action==='confirm'?(f.draftOnly?'已审核这项草案；实票保持原记录。':'已记录本批确认。'):request.action==='pending'?'已标记待查。':'工作草稿已更新。'};
  }
  function undo(order,fieldId=null,expectedRevision=null){
    const original=order.orderDraft,fail=message=>({ok:false,order,draft:original,message});
    if(!original||original.orderId!==(order.id??null)||expectedRevision!=null&&expectedRevision!==original.revision)return fail('撤销记录对应的业务或版本与当前记录不一致。');
    const result=clone(order),d=result.orderDraft;
    const idx=d.history.map(h=>h.fieldId).lastIndexOf(fieldId||d.history.at(-1)?.fieldId);
    if(idx<0)return fail('没有可撤销的专家操作。');
    const event=d.history[idx],i=d.fields.findIndex(f=>f.id===event.fieldId);
    const state=f=>[f.status,f.selectedId,f.value,f.confirmation,f.commit];
    if(i<0||!same(state(d.fields[i]),state(event.after)))return fail('该项候选已经变化，保留现状。');
    for(const w of [...event.writes].reverse())if(!mutate(result,w.write,!w.reverse))return fail('实票发生人工修改，原记录未被覆盖。');
    d.fields[i]=clone(event.before);d.history.splice(idx,1);d.revision++;
    (d.audit??=[]).push({revision:d.revision,action:'undo',at:stamp(),fieldId:event.fieldId,fieldLabel:event.before.label,status:event.before.status,undid:event.id});
    return {ok:true,order:result,draft:d,message:'已撤销本次专家操作。'};
  }
  function preview(order={},draft=order.orderDraft){
    const real=calc.calculate(order),activeDraft=draft&&draft.orderId===(order.id??null)?draft:null;
    const choices=list(activeDraft?.fields).filter(f=>!['pending','conflict'].includes(f.status) && f.value!=null);
    const byId=new Map(choices.map(f=>[f.id,f]));
    const notes=[],complex=order.cumulative?.enabled===true||list(order.materials).some(r=>Number(r.localAmount)>0||present(r.currency)&&r.currency!=='CNY'||r.transfer===true||present(r.vatRate));
    const numericChoice=(id,edge)=>{const raw=byId.get(id)?.value;if(raw==null)return null;return typeof raw==='object'?raw[edge]:raw;};
    function project(saleEdge,materialEdge){
      const o=clone(order);
      if(activeDraft?.evidenceConflicts?.length)o.orderDraft={orderId:order.id,subject:clone(activeDraft.subject),evidenceConflicts:clone(activeDraft.evidenceConflicts)};
      else delete o.orderDraft;
      o.materials=clone(list(order.materials));
      // A hypothetical quote, recipe or route is never covered by an old batch receipt.
      o.receipt='none';delete o.receiptProof;delete o.receiptNote;
      for(const f of choices){
        if(['company','product','spec','destination'].includes(f.path)){
          if(!present(get(o,f.path))||f.touched===true&&f.status==='chosen'||f.recommendedFullName)put(o,f.path,f.value);
        }else if(f.path==='checks.salesFlow'){
          const code=flow(f.value);if(code&&(!present(get(o,f.path))||f.status==='chosen'))put(o,f.path,code);
        }else if(assessmentLabels[f.path]&&f.path!=='receipt'&&allowedValues(f.path).includes(f.value)&&(!present(get(o,f.path))||f.status==='chosen')){
          put(o,f.path,f.value);
        }
      }
      for(const id of ['sale','quantity','materialMin','materialMax']){
        if((id==='sale'||id==='quantity')&&present(order[id]))continue;
        const v=numericChoice(id,id==='sale'?saleEdge:materialEdge),f=byId.get(id);if(v!==null&&(!present(o[id])||!f||same(f.baseline,get(order,id))||f.touched&&f.status==='chosen'))o[id]=v;
      }
      for(const f of choices.filter(f=>f.path==='materials.+')){
        const v=f.value;if(!v?.name)continue;
        const matching=o.materials.filter(r=>materialName(r)===materialName(v));
        if(matching.length===0)o.materials.push({kind:v.kind||'unknown',name:v.name,amount:v.amount??'',...(v.origin?{origin:v.origin}:{})});
        else if(matching.length===1){
          const r=matching[0];if(present(v.amount) && (!present(r.amount)||f.status==='chosen') && (!r.currency||r.currency==='CNY'))r.amount=v.amount;
        }
      }
      const imports=numericChoice('importTotal',materialEdge),domestic=numericChoice('domesticTotal',materialEdge);
      if(!complex&&(imports!==null||domestic!==null)){
        if(imports!==null&&domestic!==null)o.materials=[];
        if(imports!==null){o.materials=o.materials.filter(r=>r.kind!=='import');o.materials.push({kind:'import',name:'情景进口计入总额',amount:imports});}
        if(domestic!==null){o.materials=o.materials.filter(r=>r.kind!=='domestic');o.materials.push({kind:'domestic',name:'情景境内计入净额',amount:domestic});o.noDomestic=Number(domestic)===0;}
      }
      const assumedRate=numericChoice('tariffRate',materialEdge),imported=o.materials.filter(r=>r.kind==='import');
      if(assumedRate!==null && imported.length===1 && !present(imported[0].rate))imported[0].rate=assumedRate;
      return calc.bindEvidenceBasis?calc.bindEvidenceBasis(o,order):o;
    }
    const scenarioOrder=project('min','max'),conservative=calc.calculate(scenarioOrder),upper=calc.calculate(project('max','min'));
    const ranges=choices.some(f=>f.numeric&&f.value&&typeof f.value==='object'&&(!['sale','quantity'].includes(f.id)||!present(order[f.id])));
    const rate=ranges?null:conservative.tax.rate;
    let range=conservative.tax.rateRange||null;
    if(ranges&&conservative.tax.rate!==null&&upper.tax.rate!==null)range=[conservative.tax.rate,upper.tax.rate];
    const gapSale=ranges?null:conservative.tax.gapSale,targetSale=complex&&conservative.tax.rate===null?null:conservative.tax.minSale;
    const maxMaterial=complex&&conservative.tax.rate===null?null:conservative.tax.maxMaterial;
    const fmt=n=>Number(n).toLocaleString('zh-CN',{maximumFractionDigits:2});
    if(range)notes.push('在给定金额上下限内，增值率的条件区间为 '+range.map(x=>calc.formatValueAddedRate(x)).join(' 至 ')+'。');
    else if(rate!==null)notes.push('按本单所填金额试算，草稿增值率'+calc.formatValueAddedRate(rate,conservative.tax.pass)+'。办理前请核实本批价格、资格和单证。');
    if(maxMaterial!==null && !complex)notes.push('按 '+fmt(Number(scenarioOrder.sale))+' 元整批内销价，计入料件合计最多 '+fmt(maxMaterial)+' 元才可能达到 30%。');
    if(targetSale!==null&&maxMaterial===null)notes.push('请核对客户已接受的实际整批内销价，再按同一成交条件复算。');
    if(!complex&&maxMaterial===null&&targetSale===null)notes.push('用每 100 元计入料件作参照，整批内销价至少需要 130 元；这是比例关系，尚未得到本批价格。');
    if(complex)notes.push('本批涉及累计、自产扣除、含税或外币等特殊口径，先逐料核对原始凭证，概算合计不会覆盖明细。');
    if(byId.has('tariffRate'))notes.push('假设税率只用于单一从价进口项的基准测算；本批归类、原产地及适用税率须另核。');
    const status=range?'草稿区间试算':rate!==null?'草稿条件试算':maxMaterial!==null||targetSale!==null?'已算出 30% 门槛的反推边界':'等待本批计价资料';
    return {scenarioOrder,tax:conservative.tax,route:conservative.route,actualTax:real.tax,actualRoute:real.route,rate,range,gapSale,targetSale,maxMaterial,status,notes};
  }
  function compareEligibility(order){
    const base=preview(order).scenarioOrder;
    const conditional=clone(base);
    const assumed=[];
    function assume(path,value,label){
      const old=get(conditional,path);
      if(old===undefined||old===null||old===''||old==='unknown'){
        put(conditional,path,value);assumed.push(label);
      }
    }
    assume('checks.salesFlow','mainland','在海南加工后销往内地');
    assume('checks.importRegime','bonded','所用境外料件按保税进口且尚未完税');
    assume('checks.enterprise','yes','实际加工企业和项目符合鼓励类条件');
    assume('checks.filing','yes','备案覆盖本批主体、产品、料件和工序');
    assume('checks.process','yes','在岛内实际完成符合要求的工序');
    for(const key of measureKeys)assume('measures.'+key,'clear',assessmentLabels['measures.'+key]+'已按本批排除');
    assume('checks.exclusions','yes','已核清本批其他例外');
    if(calc.bindEvidenceBasis)calc.bindEvidenceBasis(conditional,order);
    const scenario=calc.calculate(conditional).tax;
    const stop=list(base.orderDraft?.evidenceConflicts).some(h=>!calc.isEvidenceResolved?.(order,h))||scenario.review==='存在不符条件'||scenario.conflicts?.length||scenario.risks?.some(r=>r.code!=='receipt')||conditional.checks?.salesFlow==='export'||conditional.checks?.importRegime==='paid';
    const guard=scenario.ruleEvidence?.status!=='verified'||scenario.dateState!=='current';
    const status=stop?'当前选择仍有不适用条件，不能据此预计免税。':scenario.islandScope?scenario.islandScope.detail:list(scenario.outstanding).length?'当前已选条件仍须核对：'+scenario.outstanding.join('、')+'。':scenario.pass===false?'其他条件即使成立，当前增值率也低于门槛。':guard?'已按现有规则作情景测算，业务日适用规则还需核对。':scenario.pass===true?'按这组假设已达到增值门槛，可准备申报免征进口关税。':'上述条件若均成立，实际增值达到 30% 时可准备申报免征进口关税。';
    return {assumed,status,blocked:!!stop,rate:scenario.rate};
  }
  function provenance(f){
    const o=list(f?.options).find(v=>v.id===f.selectedId);
    const aggregate=o?.origin==='private-input'||o?.origin==='input';
    const scoped=o?.origin==='ledger'?'本票已录入':aggregate?'用户自述':!o||o.origin==='gap'?'资料待补':o.origin==='expert-input'?'用户工作假设':o.origin==='public-assumption'?'条件试算假设':f.path==='company'&&namesEntity(o)?'公开具名事实':'推测';
    const reviewed=!!(f.touched||f.confirmation?.verified);
    const review=f.status==='conflict'?'手填值待复核':f.confirmation?.verified?(f.draftOnly?'草案已审':'本票已确认'):reviewed?(f.status==='pending'?'已标待查':'已选工作假设'):'尚未复核';
    return {origin:scoped,review,reviewed,sensitive:!!f.sensitive||['spec','flow','sale','importTotal','domesticTotal','materialMin','materialMax','tariffRate'].includes(f.id)||f.path==='materials.+'||f.path==='condition',noCitation:!list(o?.sources).some(s=>s.detail||s.quote)};
  }
  function reviewSummary(order){
    const d=order.orderDraft;if(!d)return null;
    const pr=preview(order),company=d.fields.find(f=>f.id==='company');
    return {revision:d.revision,checkedAt:d.checkedAt,product:order.product||d.subject?.product||'',actualCompany:order.company||'',candidateCompany:company?.value||'',actualRate:pr.actualTax.rate,projectedRate:pr.rate,range:pr.range,
      status:pr.status,notes:pr.notes,questions:list(d.questions),reviewed:d.fields.filter(f=>provenance(f).reviewed).length,confirmed:d.fields.filter(f=>f.confirmation?.verified&&!f.draftOnly).length,fieldCount:d.fields.length,ruleVersion:calc.ruleVersion};
  }
  function restoreDraft(raw,originalId,newId=originalId){
    if(!raw || raw.schema!==1 || raw.orderId!==originalId || !Array.isArray(raw.fields) || !Array.isArray(raw.history) || !Number.isInteger(raw.revision)||raw.revision<1)throw Error('草稿的版本、字段结构或所属业务不匹配。');
    const d=clone(raw),paths=new Set([...scalar,...numeric,'materials.+','condition','receipt']);
    const simple=v=>v==null||typeof v==='string'||typeof v==='number';
    const safeWrite=w=>w && (w.type==='scalar'?scalar.has(w.path)&&simple(w.before)&&simple(w.after):w.type==='material'&&typeof w.key==='string'&&Number.isInteger(w.index)&&w.index>=0);
    const safeField=f=>f&&typeof f.id==='string'&&paths.has(f.path)&&Array.isArray(f.options)&&f.options.every(o=>o&&typeof o.id==='string'&&Array.isArray(o.sources)&&Array.isArray(o.sourceIds))&&(!f.commit||safeWrite(f.commit));
    if(!Array.isArray(d.sources)||!Array.isArray(d.questions)||!d.fields.every(safeField)||new Set(d.fields.map(f=>f.id)).size!==d.fields.length||!d.history.every(h=>h&&d.fields.some(f=>f.id===h.fieldId)&&safeField(h.before)&&safeField(h.after)&&Array.isArray(h.writes)&&h.writes.every(w=>safeWrite(w.write))))throw Error('草稿复核字段或撤销记录不完整，请使用完整工作台导出的文件。');
    d.orderId=newId;
    return d;
  }
  return {capture,create,install,decide,undo,preview,compareEligibility,reviewSummary,restoreDraft,provenance,statusValues,flow,assessmentLabels};
});



