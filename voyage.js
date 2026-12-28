/* The same order moves through nine pages; the six eligibility questions share one. */
(async () => {
  'use strict';
  const $ = id => document.getElementById(id);
  // 公开政策直达链接不恢复、保存或重新核查浏览器里上一张业务单。
  if (window.HainanPolicyGuide?.standalone) return;
  if (!window.HainanPolicyGuide && (document.documentElement.hasAttribute('data-policy-direct') ||
      (!window.HainanPortal && new URLSearchParams(location.search).has('policy')))) {
    document.body.dataset.policyOnly = '';
    document.body.dataset.policy = 'home';
    $('policy-guide').hidden = false;
    document.querySelector('.skip').href = '#policy-title';
    document.querySelector('[data-policy-entry]').setAttribute('aria-current','page');
    document.querySelector('.voyage-lines [href*="journey"]').removeAttribute('aria-current');
    window.HainanCompanion?.refresh();
    return;
  }
  // Deferred scripts have finished loading in document order by this point.
  // Keep the same history entry so a recovered load restores this order and step.
  if (!window.HainanCalc) {
    if (!history.state?.calculationLoadRetried) {
      try {
        history.replaceState({...history.state, calculationLoadRetried: true}, '');
        location.reload();
        return;
      } catch { /* The browser may restrict history writes. Offer a manual retry. */ }
    }
    const message = document.createElement('p');
    message.setAttribute('role', 'alert');
    message.textContent = '测算页面没有加载完整，请重新加载。';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'next';
    retry.textContent = '重新加载测算';
    retry.onclick = () => location.reload();
    $('work').replaceChildren(message, retry);
    return;
  }
  if (history.state?.calculationLoadRetried) {
    const restored = {...history.state};
    delete restored.calculationLoadRetried;
    history.replaceState(restored, '');
  }
  const orders = window.VoyageData;
  const coach = window.HainanJourneyCoach;
  const source = window.HainanCalc.processingRuleUrl;
  const stages = [
    ['业务描述',0,'这批货，','准备怎么走','？','写一句手上的业务，告诉我们货从哪里来、成品准备卖到哪里。','general','先说说你准备进口、生产或销售什么货。','能帮我填业务描述吗？'],
    ['卖到哪里',0,'这批货，','卖到哪里','？','先选成品最终卖到哪里。企业和产品可以写简称，也可以稍后补。','destination','先选成品最后卖到哪里。工厂还没建，企业名称可以先空着。','工厂还没建，能先算吗？'],
    ['进口料件',1,'进口的料件，','花了多少','？','按单据填这批货实际用掉的进口料件金额。外币由系统折算。运到境内输入地点、起卸前的运保费要算进去，货款已含的别再加。','materials.0.amount','知道总价就填总价，只有单价就填本批数量。','进口件应包括哪些运费？'],
    ['境内采购',1,'在境内采购，','花了多少','？','把这批货用掉的境内采购料件按送到工厂的价格加总，扣掉增值税。确实没用就填 0，金额还不清楚先留空。','materials.0.amount','包装材料等境内采购也要核对。','岛内买的原料都能扣除吗？'],
    ['内销价',1,'这批货，','整批卖多少钱','？','还在谈价可先选“客户目标价”，已成交就选“实际成交价”。填整批不含税金额，申报时还要核对税款、折扣和返利。','sale','客户只给了含税单价，也可以换算成整批价格。','含税单价该怎么换算？'],
    ['增值率',1,'算一算，','够 30%','吗？','用同一批货的内销成交价和计入的料件金额，算加工增值率。','sale','拿同一批货的售价和用掉的料件金额比，两边的数量要对得上。','差一点达标要看哪项成本？'],
    ['条件核对',2,'比例之外，','还要核对什么','？','逐项对照企业、工厂和报关资料。拿不准就选“不确定”，稍后按报告补查。','checks.filing','增值率够了，还要看谁生产、怎么加工，以及进口的货有没有特殊限制。','哪些条件可以先用公开资料核查？'],
    ['报价',3,'按这个价，','这单能留多少钱','？','按同一批货、同一客户的报价，扣掉这单要承担的直接成本。还没问到的费用先留空。','route','成本还没谈妥的项目可以留空。','这笔订单的直接成本包括什么？'],
    ['参考结论',3,'这票货的','参考结论','。','先看整批成本和适用条件，再按报告里的清单补资料。','route','先看这批货能多赚多少钱，再看哪条待确认的条件会改变结果。','什么变化会让这票货不再省钱？']
  ];
  const quotePages={imported:2,domestic:3,sale:4};
  // 条件总览和六道条件题合在一页，后面紧跟收益和参考结论。
  const conditionsStep=6, costStep=7, reportStep=8;
  const quoteKey=()=>Object.keys(quotePages).find(k=>quotePages[k]===state.step);
  const choices={
    legal:{label:'海南登记与独立法人',field:'legal',path:'checks.enterprise',ask:'生产企业，是海南独立法人吗？',hint:'核对实际生产主体是否在海南自由贸易港登记注册，并具有独立法人资格。',coach:'看实际生产那家公司的营业执照，登记地址和公司全称都在上面。',prompt:'集团名称和备案主体是同一家吗？',stage:'company',answers:[['yes','是'],['no','不是'],['unknown','不确定']]},
    industry:{label:'鼓励类产业项目',field:'industry',path:'checks.enterprise',ask:'这项业务，属于鼓励类产业吗？',hint:'按拟在海南开展的具体生产项目，对照业务日期适用的产业目录。',coach:'告诉我实际产品、规格和用途，就能更有针对性地找目录条目。',prompt:'我这款产品可能对应哪个产业条目？',stage:'eligibility',answers:[['yes','属于'],['no','不属于'],['unknown','不确定']]},
    filing:{label:'企业、产品与料件备案',field:'filingStatus',path:'checks.filing',ask:'这款产品和料件，已经备案了吗？',hint:'核对生产企业、本批产品、进口料件及加工工艺是否在有效备案范围。',coach:'先看备案清单中的产品、料件和工艺。',prompt:'手上没有备案回执怎么办？',stage:'eligibility',answers:[['yes','已纳入备案'],['no','还没有'],['unknown','不确定']]},
    process:{label:'实际加工超出微小处理',field:'process',path:'checks.process',ask:'在海南，只做简单处理吗？',hint:'例如仅换包装、贴标签或简单切割。请选择与你的实际工序最接近的一项。',coach:'说说原料进厂后到成品出厂之间做了什么。',prompt:'组装并试压算不算微小加工？',stage:'process',answers:[['make','另有生产加工'],['pack','仅简单处理'],['unknown','不确定']]},
    exceptions:{label:'四类贸易措施',field:'exceptions',path:'checks.exclusions',ask:'料件或成品，涉及特殊措施吗？',hint:'分别核对关税配额、贸易救济、中止关税减让义务和加征关税。',coach:'按商品归类、原产地和申报日期逐项排查。',prompt:'哪些措施会影响我这票货？',stage:'eligibility',answers:[['clear','均不涉及'],['waived','仅涉及加征且已全部获排除'],['hit','涉及且未排除'],['unknown','不确定']]},
    regime:{label:'进口料件的监管状态',field:'regime',path:'checks.importRegime',ask:'进口时，税款缴清了吗？',hint:'查看本票进口报关单的监管方式和税款记录。',coach:'先翻这批料件的进口报关单，看监管方式，再看有没有关税缴款凭证。',prompt:'有些料件已完税，有些保税，怎么处理？',stage:'eligibility',answers:[['bonded','保税进口'],['zero','零关税进口'],['paid','已全部缴清'],['unknown','部分已缴或不确定']]}
  };
  const defaults = {flowDate:'',flow:'',legal:'',industry:'',exceptions:'',regime:'',lineDrafts:'{}',quoteModes:'{}',dutyMode:'single',dutyRows:'[]',step:0,furthest:0,story:'',acceptedStory:'',orderId:'',company:'',product:'',material:'',origin:'',publicSpec:'',processDetail:'',filingStatus:'',imported:'',sale:'',domestic:'',process:'',rate:'',paid:'',extra:'',baseline:'',compareMode:'',modeInputs:'{}',mode:'both',split:'50',exampleKeys:''};
  const key='hainan-trade-voyage-v20', fifteenKey='hainan-trade-voyage-v19', priorKey='hainan-trade-voyage-v18', oldKey='hainan-trade-voyage-v1';
  const mergedPage=orders?.mergedPage||(n=>n);
  function restore() {
    const s={...defaults};
    try {
      const current=localStorage.getItem(key), fifteen=localStorage.getItem(fifteenKey), prior=localStorage.getItem(priorKey), raw=JSON.parse(current??fifteen??prior??localStorage.getItem(oldKey)??'null');
      if(!raw||typeof raw!=='object')return s;
      for(const k of Object.keys(s))if(typeof raw[k]===typeof s[k])s[k]=raw[k];
      if(!Object.hasOwn(raw,'saleBasis')&&String(raw.sale||'').trim())s.saleBasis='';
      // 更早的版本页数更少：先对到十五页时的页码，再并到现在的九页。
      const legacyPage=current!==null||fifteen!==null?null:(prior===null?[0,2,10,14]:[0,2,1,1,10,6,13,14]).map(mergedPage);
      const page=n=>legacyPage?(legacyPage[n]??0):Math.max(0,Math.min(stages.length-1,current===null?mergedPage(Math.trunc(n)):Math.trunc(n)));
      const past=Number.isInteger(s.furthest)?s.furthest:0;
      s.step=page(s.step);s.furthest=legacyPage?Math.max(s.step,...legacyPage.slice(0,past+1)):Math.max(s.step,page(past));
      if(!s.story.trim()){s.step=0;s.furthest=0;}
      if(s.orderId&&s.story.trim()===s.acceptedStory)orders?.restore?.(s);
    } catch {}
    return s;
  }
  defaults.intakePrompted=false;
  defaults.procurement='';
  defaults.procurementStage='';
  defaults.openingDraftId='';
  defaults.assessLeadId='';
  defaults.opportunityQuotes='{}';
  Object.assign(defaults,{saleBasis:'target',saleAlternatives:'{}',quoteCommonCost:'',quoteOrdinaryDuty:'',quoteReliefCost:'',quotePrefilled:'',quoteAutoDone:''});
  Object.assign(defaults,{triageShortcut:'',triageDetail:'',supplierName:'',supplierGoods:''});
  // 示例的整套数是否已带入：''（不是示例）、'wait'（示例清单还没载入，等它到了再带）、'1'（已带入，之后不再补）。
  defaults.exampleDone='';
  Object.assign(defaults,{browseLine:'',skipLineSuggestion:false,exportPort:'',exportMemo:''});
  const intake=window.HainanStoryIntake;
  const insight=window.HainanVoyageInsight;
  let state=restore();
  const entry=new URL(location.href);
  // 和路线页使用同一标签的编号。浏览公开资料期间，别的标签可能已提交另一笔业务。
  const tabScope=window.HainanCompanion?.scope?.() || '';
  const tabOrder=tabScope.startsWith('order:') ? tabScope.slice(6) : '';
  const hasProgress=Boolean(state.story.trim() || state.openingDraftId || state.orderId || tabOrder);
  if(hasProgress && window.HainanPolicyGuide?.welcomeBack()){
    window.HainanPortal?.rememberJourney?.(true);
    return;
  }
  const assessLead=entry.searchParams.get('assessLead');
  let assessmentOpened=false,assessmentNotice='';
  if(entry.searchParams.has('assessLead')){
    $('work').textContent='正在打开这笔采购…';
    try{
      const valid=/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(assessLead);
      const lead=valid&&(orders.savedAssessmentLead(assessLead)||await window.HainanLeads.getProject(assessLead));
      if(!lead||lead.id!==assessLead)assessmentNotice='找不到这条采购公告。可以返回公告列表，或继续填写手上的业务。';
      else{
        const open=()=>{
          const previous=restore(),quote=window.HainanOpportunity.quoteFor(previous,assessLead);
          const unbound=!previous.orderId&&!previous.openingDraftId;
          const result=orders.assessProcurement(previous,defaults,lead,quote);
          if(unbound&&result.from)window.HainanCompanion.adoptDraft(result.from,true);
          state=result.state;
          entry.searchParams.set('order',result.id);
          if(result.from)entry.searchParams.set('fromOrder',result.from);
          history.replaceState(history.state,'',entry);
          assessmentOpened=true;
        };
        if(navigator.locks)await navigator.locks.request('hainan-procurement-entry',open);else open();
      }
    }catch{assessmentNotice='这次未能打开该采购项目。可以刷新重试，或继续填写手上的业务。';}
  }else if (entry.searchParams.get('journey')!=='new') {
    const resumeTab=entry.searchParams.get('journey')==='1' && !entry.searchParams.has('resume') &&
      !entry.searchParams.has('bid') && tabOrder && tabOrder!==(state.openingDraftId||state.orderId);
    const requested=entry.searchParams.get('order') ?? (resumeTab ? tabOrder : '');
    if(requested){
      try{state=orders.resume(requested,state,defaults,entry.searchParams.get('procurement')==='1');}catch{state={...defaults};}
      if(state.orderId!==requested && state.openingDraftId!==requested){
        // 无效编号不能把另一单的进度改写成空白表单，也不能展示那单的对话。
        document.title='找不到这笔测算 · 海南税贸';
        $('title').textContent='找不到这笔测算';
        $('intro').textContent='请在原来填写的浏览器打开，或从本机记录中重新选择。';
        document.querySelector('.home-paths')?.remove();
        const choose=document.createElement('a');
        choose.href='desk.html?order=#orders';
        choose.className='next';
        choose.textContent='选择本机已保存的测算';
        $('controls').replaceChildren(choose);
        window.HainanCompanion?.setOrderProvider(()=> '');
        if($('tariff-companion'))$('tariff-companion').hidden=true;
        return;
      }
      if(entry.searchParams.get('procurement')==='1'&&state.orderId===requested&&state.procurement&&!state.step){
        state.step=Math.max(1,state.furthest);state.furthest=state.step;
      }
    }
    else if(entry.searchParams.get('resume')==='draft'&&state.orderId&&state.story.trim()===state.acceptedStory)state={...defaults};
  }
  // 直接打开首页（地址里没有任何参数）时，上次停在首页的招标草稿先收起来，从一张空白描述开始。
  // 否则在招标模式里写下自己的业务并提交，会把自己的业务绑到那条招标上。草稿仍在“我的测算”里。
  if(!entry.search&&!entry.hash&&state.assessLeadId&&state.openingDraftId&&state.step===0){
    try{orders.saveBeforeNew(state);state={...defaults};}catch{}
  }
  // 从招标页“返回招标”：回到首页的招标面板，不停在测算的中间页；已填到哪一步仍保留。
  if(entry.searchParams.has('bid')&&state.step>0){state.furthest=Math.max(state.furthest,state.step);state.step=0;}
  if(window.HainanPortal){
    const portal=window.HainanPortal;
    if(portal.standalone)return;
    if(portal.newJourney&&!entry.searchParams.has('assessLead')){
      try{orders.saveBeforeNew(state);state={...defaults};}
      catch{assessmentNotice='原业务暂时没能保存，请检查浏览器存储空间后再新开一笔。';}
      state.step=0;
      portal.finishNew();
    }
  }
  if(!state.assessLeadId&&(state.step>0||state.furthest>0||state.acceptedStory) && intake.inspect(state.story).kind!=='ready'){
    state.step=0;state.furthest=0;state.intakePrompted=true;
  }
  function save(){try{if(state.openingDraftId)orders.persistOpening(state);window.HainanOrderStorage.writeProgress(key,state);}catch{status('浏览器没能保存进度。请打开“我的测算”导出备份。');}}
  const esc = s => String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const yuan = n=>new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2}).format(n)+' 元';
  const pct = (n,net)=>window.HainanGuide.costPercentText(net,n)+'%';
  const tariffPct = n=>new Intl.NumberFormat('zh-CN',{maximumFractionDigits:6,useGrouping:false}).format(n)+'%';
  function nval(k){if(k==='rate')return window.HainanBatchMoney.tariffMicros(state.rate)===null?null:Number(state.rate);if(orders?.quoteStatus&&['imported','domestic','sale'].includes(k)&&orders.quoteStatus(state,k).pending)return null;const raw=window.HainanVoyageInsight.amountText(state[k],{negative:k==='extra'});if(!raw)return null;const n=Number(raw);return Number.isFinite(n)&&(k==='extra'||n>=0)?n:null;}
  const evidence=()=>state.orderId?orders?.view(state)||{}:{};
  window.HainanClassroomOrder={...window.HainanClassroomOrder,figures(){
    if(!state.orderId||state.story.trim()!==state.acceptedStory)return null;
    const c=evidence().calc;
    if(!c)return null;
    return {materialTotal:c.materialTotal,sale:nval('sale'),rate:c.rate,pass:c.pass,flow:c.scope,
      example:exampleStory(),samplePrices:Boolean(state.exampleKeys),estimated:state.saleBasis==='target'};
  }};
  function snapshot(){const v=evidence();return {v,c:v.calc||{},pair:comparison(v)};}
  function coachContext(){
    const {c,pair}=snapshot();
    const extra=nval('extra');
    const usable=!!pair.key&&c.scope==='mainland'&&Number.isFinite(c.net)&&(c.blocked||Number.isFinite(c.duty))&&extra!==null&&!state.exampleKeys;
    return {topic:coach?.observedTopic||(activeCondition()==='process'?'process':'cost'),hasOrder:!!state.orderId,
      cost:usable?{basis:'order',duty:c.blocked?0:c.duty,extra,base:nval('baseline'),blocked:c.blocked}:null};
  }
  function noteCostChange(previous){
    const next=nval('extra');
    if(next===null||previous===next)return;
    const c=snapshot().c,known=Number.isFinite(c.net);
    const change=previous===null?'本票新增费用已填 '+yuan(next):'本票新增费用由 '+yuan(previous)+' 调整为 '+yuan(next);
    const result=known?(c.net===0?'两种方案成本持平':c.net>0?'预计整批净省 '+yuan(c.net):'预计整批多花 '+yuan(-c.net)):
      '还需结合关税金额和享惠条件计算整批净差额';
    coach?.observe('cost',change+'，'+result+'。此次变动影响交付成本。',known?(c.net===0?'even':c.net>0?'saving':'loss'):'unknown');
    radio();
  }
  function noteProcessChange(value){
    if(!value)return;
    const pack=value==='pack';
    const note=pack?'你选了仅简单处理。即使增值率达到 30%，仅换包装或贴标的货物也不能按本项政策免进口关税。':
      value==='make'?'你选了另有生产加工。下一步核对具体工艺、备案及其他享惠条件。':'工序还不确定。可把海南工厂的作业步骤与公告中的微小处理逐项核对。';
    coach?.observe('process',note,pack?'blocked':value==='make'?'unconfirmed':'unknown');radio();
  }

  function parsePrices(value) {
    value=window.HainanBatchMoney.normalize(value);
    const digits='零一二三四五六七八九';
    function numeric(text) {
      const arabic=text.match(/^((?:\d{1,3}(?:[,，]\d{3})+|\d+)(?:\.\d+)?)(万|亿)?$/);
      if(arabic)return Number(arabic[1].replace(/[,，]/g,''))*({万:10000,亿:100000000}[arabic[2]]||1);
      if(!/^[零一二两三四五六七八九十百千万亿]+$/.test(text))return NaN;
      // “三万五”可能代表三万零五或三万五千，先让填报人说完整。
      if(/[千万亿百][一二两三四五六七八九]$/.test(text))return NaN;
      let result=0, section=0, digit=0;
      for (const char of text.replace(/两/g,'二')) {
        if (digits.includes(char)) {digit=digits.indexOf(char);continue;}
        if(char==='万'||char==='亿'){
          if(char==='万')result+=(section+digit)*10000;
          else result=(result+section+digit)*100000000;
          section=0;digit=0;continue;
        }
        const unit=({'十':10,'百':100,'千':1000})[char];
        if(!unit)return NaN;
        section+=(digit||1)*unit;digit=0;
      }
      return result+section+digit;
    }
    function get(prefix) {
      const pattern=prefix+'(?:是|为)?\\s*(?:大约|大概|约)?\\s*((?:\\d[\\d,，.]*\\d|\\d)\\s*[万亿]?|[零一二两三四五六七八九十百千万亿]+)(?![\\d.千万亿到至~～kKwW])';
      const match=value.match(new RegExp(pattern));
      if(!match)return null;
      // 只有完整金额可进入预览。“304不锈钢，原产地是日本”中的 304 属于牌号。
      const tail=value.slice(match.index+match[0].length).trimStart();
      if(!/^(?:$|元|块钱|[,，、；;。！!？?])/u.test(tail))return null;
      const amount=numeric(match[1].replace(/\s/g,''));
      return Number.isFinite(amount)?String(Math.round(amount*100)/100):null;
    }
    if (/[到至~～－—-]\s*[\d一二两三四五六七八九]/.test(value)) return {imported:null,sale:null};
    const labels=window.HainanBatchMoney.labels;
    return {imported:get(labels.imported),sale:get(labels.sale)||get('(?:整批卖|卖)'),domestic:get(labels.domestic),extra:get('(?:海南)?(?:额外|增加|新增)(?:非关税)?(?:成本|费用)?'),
      baseline:get('(?:现行|原来|原路线|内地)(?:整批|这批)?(?:综合|含税)?总?成本'),paid:get('(?:实缴|已缴)(?:的)?(?:基础)?(?:进口)?关税')};
  }




  const moneyKeys=['imported','sale','domestic','rate','paid','extra','baseline'];
  const moneyLabels={imported:'整批进口料件',sale:'整批内销价格',domestic:'整批境内采购料件',rate:'进口料件适用税率',paid:'现行实缴基础进口关税',extra:'享惠方案新增费用',baseline:'现行整批含税成本'};
  const publicLabels={company:'生产企业',product:'内销成品',material:'进口料件',origin:'料件原产地',publicSpec:'产品规格或用途',processDetail:'海南实际工序'};
  const fieldNames={imported:'materials.0.amount',sale:'sale',domestic:'materials.0.amount',company:'company',product:'product',material:'materials.0.name',origin:'materials.0.origin',publicSpec:'spec',processDetail:'checks.process',filingStatus:'checks.filing',compareMode:'route',rate:'materials.0.rate',paid:'route.baseDuty',extra:'route.baseLogistics',baseline:'route'};
  const action=(id,label,cls='choice')=>'<button type="button" class="'+cls+'" data-action="'+id+'">'+label+'</button>';
  const chosenExamples=(s=state)=>new Set(s.exampleKeys.split(',').filter(k=>moneyKeys.includes(k)));
  function clearExamples(keys){const set=chosenExamples();for(const k of keys)set.delete(k);state.exampleKeys=Array.from(set).join(',');}
  const modes={mainland:{key:'mainland',title:'拟在海南生产',base:'内地现行方案',plan:'海南加工方案'},island:{key:'island',title:'已在海南生产',base:'海南享惠前',plan:'海南享惠后'}};
  function comparison(v=evidence()){return modes[state.compareMode||v.compareMode||window.HainanGuide?.suggestCompareMode(state.story)]||{key:'',title:'尚未选定',base:'现行方案',plan:'享惠方案'};}
  function setComparison(next){
    const old=comparison().key;if(!modes[next]||old===next)return;
    let book={};try{book=JSON.parse(state.modeInputs)||{};}catch{}
    const keys=['extra','baseline','paid'];
    if(old){
      book[old]={values:Object.fromEntries(keys.map(k=>[k,state[k]])),demos:keys.filter(k=>chosenExamples().has(k))};
      for(const k of keys)state[k]=String(book[next]?.values?.[k]??'');
      clearExamples(keys);state.exampleKeys=[...new Set([...chosenExamples(),...(book[next]?.demos||[])])].join(',');
    }
    state.modeInputs=JSON.stringify(book);state.compareMode=next;sync();draw();
  }
  const sheet=(content,cls='')=>'<div class="scene-tool journey-sheet '+cls+'">'+content+'</div>';
  const notes=text=>'<p class="journey-notes">'+text+'</p>';
  const details=(heading,content,cls='',open=false,group='')=>'<details '+(open?'open ':'')+(group?'name="'+group+'" ':'')+'class="journey-details '+cls+'"><summary>'+heading+'</summary>'+content+'</details>';
  const options=(list,value)=>list.map(([v,label])=>'<option value="'+esc(v)+'" '+(value===v?'selected':'')+'>'+esc(label)+'</option>').join('');
  function selectMode(){
    const selected=comparison().key;
    return '<label class="journey-field"><span>你想比较哪种情况？</span><select data-compare-mode>'+(!selected?'<option value="" selected>还没确定</option>':'')+options([['mainland','拟在海南设厂，与内地生产比较'],['island','已在海南生产，比较享惠前后']],selected)+'</select></label>';
  }
  const amountMessage=k=>'请填金额，例如 356,000 元或 35.6 万元。小数用点，逗号只用于千分位。'+(k==='extra'?'费用降低填负数。':'金额不能为负数。');
  // 页面重画后，填错的金额仍然标出来，挡住“下一步”。
  const rateMessage='请填 0 到 1000 之间的税率，最多六位小数，不用加百分号。';
  function markRate(box){box.setCustomValidity(box.value&&window.HainanBatchMoney.tariffMicros(box.value)===null?rateMessage:'');}
  function markAmounts(){
    for(const box of document.querySelectorAll('[data-amount]'))box.setCustomValidity(window.HainanVoyageInsight.amountText(box.value,{negative:box.dataset.value==='extra'})===null?amountMessage(box.dataset.value):'');
    const rate=document.querySelector('[data-value="rate"]');if(rate)markRate(rate);
  }
  // 金额栏可以写 356000、356,000 或 35.6万；下面回显读法，帮助发现多打或少打一个零。税率栏仍是数字框。
  function readback(k){return '<small class="amount-readback" data-readback="'+k+'">'+esc(window.HainanVoyageInsight.amountReading(nval(k)??NaN))+'</small>';}
  function input(k,label,unit='元'){
    const pending=['imported','domestic','sale'].includes(k)&&orders?.quoteStatus(state,k).pending;
    if(k!=='rate')return '<input type="text" inputmode="'+(k==='extra'?'text':'decimal')+'" data-amount data-value="'+k+'" aria-label="'+esc(label)+'（'+unit+'，可写万）" value="'+esc(pending?'':state[k])+'" placeholder="可留空" autocomplete="off">';
    return '<input type="number" inputmode="'+(k==='extra'?'text':'decimal')+'" '+(k==='extra'?'min="-'+moneyCeiling+'"':'min="0"')+' max="'+(k==='rate'?'1000':moneyCeiling)+'" step="'+(k==='rate'?'0.000001':'0.01')+'" data-value="'+k+'" aria-label="'+esc(label)+'（'+unit+'）" value="'+esc(pending?'':state[k])+'" placeholder="可留空" autocomplete="off">';
  }
  function moneyField(k,name=moneyLabels[k]){const unit=k==='rate'?'%':'元';return '<label class="journey-field"><span>'+name+'（'+unit+'）</span>'+input(k,name,unit)+(k==='rate'?'':readback(k))+'</label>';}
  function safeUrl(value){
    try{
      const u=new URL(value);
      if(u.username||u.password)return '';
      return u.protocol==='https:'||(u.protocol==='http:'&&!u.port&&u.hostname.endsWith('.gov.cn'))?u.href:'';
    }catch{return '';}
  }
  function publicLink(url,label){const safe=safeUrl(url);return safe?'<a href="'+esc(safe)+'" target="_blank" rel="noopener noreferrer">'+esc(label)+' ↗</a>':'';}
  function publicField(k,placeholder){
    const label=publicLabels[k];
    const preview=state[k]?'':draftValue(k);
    return '<label class="journey-field"><span>'+label+' <small data-preview-for="'+k+'">'+(preview?'AI 草稿 · 待复核':'')+'</small></span><input data-public="'+k+'" maxlength="'+(k==='processDetail'||k==='publicSpec'?200:90)+'" autocomplete="off" aria-label="'+label+'" value="'+esc(state[k]||preview)+'" placeholder="'+esc(placeholder)+'"></label>';
  }
  function draftValue(key,v=evidence()){
    if(!v.items?.length||!['company','product','material','processDetail'].includes(key))return '';
    if(key==='material'){
      const choices=v.items.filter(x=>x.path==='materials.+'&&x.candidateValue?.kind==='import');
      return choices.length===1?choices[0].candidateValue.name:'';
    }
    const row=v.items.find(x=>x.path===(key==='processDetail'?'spec':key));
    const value=row?.candidateValue;
    if(typeof value!=='string'||!value.trim()||key==='processDetail'&&!/工序|焙炒|组装|加工|装配|灌装|试压|生产|榨取/.test(value))return '';
    return value;
  }
  function refreshPreviews(v){
    for(const input of document.querySelectorAll('[data-public]')){
      const key=input.dataset.public;
      if(state[key]||document.activeElement===input)continue;
      const preview=draftValue(key,v);input.value=preview;
      const label=document.querySelector('[data-preview-for="'+key+'"]');
      if(label)label.textContent=preview?'AI 草稿 · 待复核':'';
    }
  }
  function candidate(v,key,label){
    if(state[key])return '';
    const row=(v.items||[]).find(item=>item.fieldId===key);
    const value=v[key]||row?.value;
    if(!value||/^(待核实|待补|待填写|需要本批资料|未命名产品)$/.test(value))return '';
    const choose=row?.options?.length?'<label class="journey-field"><span>这次先按哪种情况算</span><select data-field-choice="'+esc(row.fieldId)+'">'+options([['','选择候选'],...row.options.map(o=>[o.id,o.label])],row.selectedId)+'</select></label>':'';
    return details('为什么推荐这个'+label+'？','<p class="journey-notes"><strong>'+esc(value)+'</strong> · '+esc(row?.kind||'公开线索')+'，需复核与本票的关系。</p>'+notes(esc(row?.basis||'本次业务描述提供了这条线索。'))+publicLink(row?.sourceUrl,'依据')+choose,'candidate-note');
  }
  function bridge(){
    const feedback=state.intakePrompted?intake.inspect(state.story).hint:'';
    const label=state.assessLeadId?'这单，贵公司打算怎么供货？':'我手上有一笔业务';
    const hint=state.assessLeadId?'可补充实际货源、交付安排和报价。':'';
    return '<form id="story-form" class="scene-tool bridge-entry glass-input"><label for="story">'+label+'</label><textarea id="story" aria-describedby="story-feedback story-keys" aria-invalid="'+Boolean(feedback)+'" enterkeyhint="go" rows="2" maxlength="1200" placeholder="例如：从越南买生豆，在海南烘焙成咖啡，再卖到新加坡。">'+esc(state.story)+'</textarea><div id="story-feedback" role="status" aria-live="polite">'+esc(feedback)+'</div><small id="story-keys" class="journey-notes">'+hint+'回车继续 · Shift + 回车换行</small>'+
      '<div id="story-change" role="status" hidden>描述已改，尚未提交。继续将另建一单，原单保留。<button type="button" class="quiet" data-undo-story>撤销修改，回到原单</button></div></form>'+
      '<section id="story-lines" class="story-lines" aria-label="进出口业务主线" hidden><div id="story-line-recommendation" role="status" aria-live="polite" aria-atomic="true"></div><div class="story-line-buttons" role="group" aria-label="手动切换业务主线">'+
      ['import','export'].map(k=>'<button type="button" data-story-line="'+k+'" aria-pressed="false">'+lineNames[k]+'线</button>').join('')+
      '<button type="button" data-action="auto-line" hidden>按描述推荐</button></div></section>';
  }
  const lineNames={import:'进口',export:'出口'};
  const flowLine=flow=>({mainland:'import',export:'export'})[flow]||'';
  function lineContext(){
    const rec=intake.recommendLine(state.story);
    const known=Boolean(state.orderId&&state.story.trim()===state.acceptedStory);
    const saved=known?state.flow:'';
    const manual=Object.hasOwn(lineNames,state.browseLine)?state.browseLine:'';
    // 新单可用自述的明确去向建单。旧单未答时，先在原编号核对，不能用推荐替它作答。
    return {rec,manual,known,saved,line:manual||(saved?flowLine(saved):rec.line),flow:known?saved:rec.flow};
  }
  function tradeFilm(){
    if(selectedHomeExample()||state.assessLeadId||state.procurementStage.startsWith('company'))return '';
    const home=state.step===0, {line,rec,known}=lineContext();
    const lane=home||lanePreview()?line:flowLine(state.flow);
    if(lane!=='export')return lane;
    const kind=home&&!known?rec.kind:insight.exportGuidance(state).kind;
    return ({transit:'export-direct',processing:'export-processed'})[kind]||'export';
  }
  function updateHomeLines(){
    const box=$('story-lines');if(!box)return;
    $('story-change').hidden=!pendingStory();
    box.hidden=!state.story.trim()||selectedHomeExample()||Boolean(state.assessLeadId);
    if(!box.hidden){
      const {rec,manual,saved,line}=lineContext();
      const title=manual?'已手选'+lineNames[line]+'线':saved?'本单去向已记为'+flowNames[saved]:rec.line?'建议走'+lineNames[rec.line]+'线':rec.flow==='island'?'先核对岛内销售':'先确认这批货的去向';
      const reason=manual?'只切换要看的业务。'+(saved?'本单仍记为'+flowNames[saved]+'。':rec.reason):saved?'可先看另一条线，原单的去向和报价会保留。':rec.reason;
      const html='<strong>'+esc(title)+'</strong><span>'+esc(reason)+'</span>';
      const msg=$('story-line-recommendation');if(msg.innerHTML!==html)msg.innerHTML=html;
      for(const b of box.querySelectorAll('[data-story-line]'))b.setAttribute('aria-pressed',String(line===b.dataset.storyLine));
      box.querySelector('[data-action="auto-line"]').hidden=!manual;
    }
    const actions=homeActions();if($('controls').innerHTML!==actions)$('controls').innerHTML=actions;
    window.Film?.setTradeLane?.(tradeFilm());
  }
  function lanePreview(){
    if(state.step!==1||state.skipLineSuggestion||state.procurementStage.startsWith('company')||selectedHomeExample())return '';
    const {line}=lineContext();
    return line&&line!==flowLine(state.flow)?line:'';
  }
  function exportNotes(){
    const fields=[['exportPort','目的港或交货地','可选，例如新加坡港'],['exportMemo','货代回复或待确认事项','可选，例如截关日、转运费、目的港所需单证']];
    return fields.map(([key,label,placeholder])=>'<label class="journey-field"><span>'+label+'</span><input type="text" data-shipment-note="'+key+'" maxlength="'+(key==='exportPort'?80:400)+'" value="'+esc(state[key])+'" placeholder="'+placeholder+'"></label>').join('');
  }
  function laneWorkbench(lane){
    const current=state.flow&&state.flow!=='unknown'?'本单已记为'+flowNames[state.flow]:'本单的销售去向待确认';
    const guidance=lane==='export'?insight.exportGuidance(state):null;
    const fields=guidance?notes(esc(guidance.summary))+notes(esc(guidance.tasks[0]))+exportNotes():
      notes('如果这票有进口料件，可先核对品名和原产地，再向报关方确认商品编码、监管方式和税款。没有进口的货可留空。')+publicField('material','填本批实际使用的进口料件')+publicField('origin','按原产地凭证填写');
    if(canInquireEarly(lane))return sheet('<section data-lane-workbench="import" data-early-inquiry>'+
      '<button type="button" class="next" data-offers-open>先写供应商询价信 →</button>'+
      details('核对成品销售去向',flowButtons())+details('补充料件和原产地（选填）',fields)+'</section>');
    return sheet('<section data-lane-workbench="'+lane+'"><h2>'+lineNames[lane]+'准备</h2>'+fields+notes(current+'。如需更正，请在下面选择本批成品的实际去向。')+flowButtons()+'</section>');
  }
  function canCompareAtCompany(){
    return state.step===1&&triageMode()==='producer'&&!lanePreview()&&!selectedHomeExample()&&
      !state.procurement&&!state.assessLeadId&&state.acceptedStory&&state.story.trim()===state.acceptedStory;
  }
  function canInquireEarly(lane){
    // 新单在本屏首次绘制之后才会分配编号，点击时再用实际编号绑定草稿。
    return lane==='import'&&(!state.flow||state.flow==='unknown');
  }
  function updateStoryFeedback(check){
    const feedback=$('story-feedback');
    if(feedback && feedback.textContent!==check.hint)feedback.textContent=check.hint;
    $('story')?.setAttribute('aria-invalid',String(Boolean(check.hint)));
  }
  const flowNames={mainland:'卖到内地',island:'海南岛内销售',export:'出口境外',unknown:'去向未定'};
  function salesFlow(v=evidence()){return state.flow||v.flow||'';}
  const islandSource='https://www.hainan.gov.cn/hainan/0101/202611/926377e2319c47eb8ff62e034689d5a0.shtml';
  function islandDateNote(){
    return window.HainanCalc.islandPolicy(state.flowDate).detail;
  }
  const processArticle=source;
  let editTriageProcess=false;
  function triageReply(text){
    if(state.step!==1||triageMode()!=='process')return '';
    const reply=text.trim().replace(/[。！!]$/u,'');
    if(/^(?:(?:我们|本批|这批货)?(?:在海南)?)?(?:仅|只)(?:做|是)?(?:更?换包装|包装|贴标(?:签)?)(?:(?:和|、|及)(?:更?换包装|贴标(?:签)?))*(?:等简单处理)?$/.test(reply))return 'pack';
    if(['还有其他生产工序','另有生产加工','还要组装','还有其他工序'].includes(reply))return 'make';
    return ['不确定','工序待确认','工序待核','不知道'].includes(reply)?'unknown':'';
  }
  function triageMode(){
    if(state.procurementStage.startsWith('company'))return 'procurement-company';
    if(state.flow!=='mainland')return 'destination';
    if(state.process==='pack')return 'pack';
    if(state.triageDetail==='requested')return 'detail';
    if(state.process==='make'||state.process==='unknown')return 'producer';
    const story=state.acceptedStory;
    const packing=/换包[装材]|重新包装|改包装|贴(?:标|签)|贴上标签|分装/.test(story);
    const namedProcess=/组装|装配|机加工|精加工|焙炒|烘焙|镶嵌|研磨抛光|提纯|制粒/.test(story);
    return !packing && namedProcess && !editTriageProcess?'producer':'process';
  }
  function triagePresentation(){
    const mode=triageMode();
    const preview=lanePreview();
    if(canInquireEarly(preview))return ['进口准备',0,'这批货，','先问价吗','？','确认货物和收货要求，就能拿到询价草稿。成品卖到哪里可以稍后再定。','destination','先向供应商问清单价、运保费和交期，回价后再比较。','收到报价要核对哪些费用？'];
    if(preview)return ['业务准备',0,'先看这票货的',lineNames[preview]+'准备','。','这里的资料可留在原单，切换主线不会改写销售去向。','destination','可以先记下手头资料，再确认这批成品实际卖到哪里。','这单还要向谁核对什么？'];
    if(mode==='procurement-company')return ['我的公司与交付',0,'这单，','贵公司怎么供货','？','按实际打算填写，还没谈妥的可以留空。','company','采购人和项目要求已放在本单资料里，下一步确认实际销售去向和加工方式。','正式报价前还要核对什么？'];
    if(mode==='destination'){
      if(state.flow==='export')return ['销售去向',0,'这单出口，','海南能帮在哪','？','成品卖到海外，可以直接看本单的出海报告。销售去向有变，也能在这里改。','destination','同样从海南出海，进口料件加工和内地成品发货要查的事不同。','我的产品卖到海外，海南对这单有什么帮助？'];
      if(state.flow==='island')return ['销售去向',0,'岛内销售，','准备哪天交货','？','请填这批货的销售日期，方便核对当时适用的政策。','destination','告诉我销售日期，我帮你核对。','岛内销售为什么要填日期？'];
      return stages[1];
    }
    if(mode==='pack')return ['加工初筛',0,'仅做简单处理，','按正常关税报价','。','你确认了在海南只做换包装、贴标等简单处理。这批货进入内地时，不能按加工增值政策免征进口关税。','checks.process','可以先按正常缴税估算这单赚多少。','只换包装为什么不能免进口关税？'];
    if(mode==='process')return ['加工初筛',0,'这批货在海南，','怎么处理','？','按工厂实际会做的事选一项。','checks.process','先确认在海南会做哪些工序，再决定是否需要算加工增值。','换包装以外还有装配，要核对什么？'];
    if(mode==='detail')return ['加工工序',0,'除了简单处理，','还做哪些工序','？','按先后顺序写工厂实际做的事，还在商量的可以稍后补。','checks.process','工艺和备案资料核对后，才能判断这批货是否符合条件。','哪些材料能说明工厂实际做了什么？'];
    return ['生产企业',0,'在海南，','由哪家工厂生产','？','写实际加工企业的名字。正在选厂或筹建，可以先试算。','company','企业资料可以后补。先按这批货估个价，备案情况留给凭证核对。','还没定下生产企业，怎么先报价？'];
  }
  function currentStage(i){
    if(i===reportStep&&state.flow==='export')return ['出海报告',3,'把产品','卖到海外','。','按这笔订单，看看海南可能帮在哪一步，以及报价前还要向谁核实。','destination','先看自己的走法，再看出境和目的国分别要查什么。','我的产品卖到海外，海南对这单有什么帮助？'];
    return i===1?triagePresentation():stages[i];
  }
  function flowButtons(){
    return '<div class="journey-choices" role="group" aria-label="销售去向">'+Object.entries(flowNames).map(([k,l])=>'<button type="button" data-flow="'+k+'" aria-pressed="'+(state.flow===k)+'">'+l+'</button>').join('')+'</div>';
  }
  function basics(){
    const mode=triageMode();
    const preview=lanePreview();if(preview)return laneWorkbench(preview);
    if(mode==='procurement-company'){
      const order=JSON.parse(state.procurement),l=order.lead;
      const field=(key,label,value,numeric=false)=>'<label class="journey-field"><span>'+label+'</span><input data-proc-company-field="'+key+'" '+(numeric?'type="number" min="0" step="0.01" max="1000000000000" inputmode="decimal"':'type="text" maxlength="200"')+' value="'+esc(value??'')+'"></label>';
      return sheet('<p>'+esc(l.title)+' · 采购人：'+esc(l.buyer)+' '+publicLink(l.url,'查看采购公告')+'</p>'+
        field('bidder','我的公司（拟投标或供货）',order.checks.bidder)+field('destination','实际交付地点',order.checks.destination)+
        field('revenue','我的整批拟报价（不含税，元）',order.quote.revenue,true)+notes('实际生产企业、工序和税费会在后续步骤核对。'));
    }
    const quick=canCompareAtCompany();
    const options=quick?'<div data-sale-options></div>':'';
    const correction=details('销售去向 · '+flowNames.mainland+(quick?' · 对外报价':''),flowButtons()+options);
    if(mode==='pack')return sheet(publicLink(processArticle,'查看海关总署第 158 号公告第十一条')+
      '<p>'+action('correct-process','重新确认加工工序','quiet')+'</p>'+correction);
    if(mode==='process')return sheet('<div class="journey-choices" role="group" aria-label="实际加工工序">'+
      '<button type="button" data-triage-process="pack">只换包装、贴标签等简单处理</button>'+
      '<button type="button" data-triage-process="make">还有其他生产工序</button>'+
      '<button type="button" data-triage-process="unknown">工序待确认</button></div>'+correction);
    if(mode==='detail')return sheet(publicField('processDetail','例如：加工阀体、组装阀门，最后试压')+
      details('补充生产企业和成品',publicField('company','可填企业全称')+'<div data-filing-evidence data-company="'+esc(state.company)+'"></div>'+
      '<div id="company-research" aria-live="polite">'+companyResearch(evidence())+'</div>'+publicField('product','准备交付给客户的成品'))+
      notes(action('correct-process','重新选工序','quiet'))+correction);
    if(mode==='producer'){
      const noted=state.process==='unknown'?'已记下工序待确认。':state.process==='make'?'已记下还有其他生产工序。':'';
      return sheet(publicField('company','可填企业全称；还在选厂可留空')+'<div data-filing-evidence data-company="'+esc(state.company)+'"></div>'+
        '<div id="company-research" aria-live="polite">'+companyResearch(evidence())+'</div>'+
        details('核对成品和工序',publicField('product','准备交付给客户的成品')+publicField('processDetail','例如：组装阀体并试压')+
        notes(noted+' '+action('correct-process','重新选工序','quiet')))+correction+
        (quick?'<button type="button" class="quiet" data-offers-quick>询价或比两家到厂价 →</button>':''));
    }
    const selected=state.flow;
    const branch=selected==='island'?notes(editLink(reportStep,'先查看本次适用范围','')):'';
    const island=selected==='island'?'<label class="journey-field"><span>岛内销售日期</span><input type="date" data-flow-date value="'+esc(state.flowDate)+'"></label>'+notes(islandDateNote())+publicLink(islandSource,'查看海南省政府政策原文'):'';
    const flowEdit=selected==='export'||selected==='island'?details('销售去向 · '+flowNames[selected],flowButtons()):flowButtons();
    return sheet(island+branch+(selected==='export'?details('记录本单发运资料（可选）',exportNotes()):'')+flowEdit+details('补充企业和成品',publicField('company','可以稍后补充')+publicField('product','准备交付的成品')));
  }
  function companyResearch(v){
    if(!v.companyMessage)return '';
    const items=(v.items||[]).filter(x=>x.label==='公开调查');
    return notes(esc(v.companyMessage))+(items.length?details('查看公开原文与本票待核事项',evidenceItems({items}),'candidate-note'):'');
  }
  let supplierLookup=null,supplierPending=null;
  function supplierKey(){return JSON.stringify([state.orderId,state.supplierName.trim(),state.supplierGoods.trim()]);}
  function supplierPanel(){
    const field=(key,label,placeholder)=>'<label class="journey-field"><span>'+label+'</span><input data-supplier-field="'+key+'" maxlength="100" value="'+esc(state[key])+'" placeholder="'+placeholder+'"></label>';
    return details('核对海南自产供应商和货物',
      '<div class="journey-fields">'+field('supplierName','供货企业','公司全称或统一社会信用代码')+
      field('supplierGoods','本批采购货物','填写原料名称和形态')+'</div>'+
      action('supplier-match','查这家企业的这项货物')+'<div id="supplier-result" aria-live="polite">'+supplierMessage()+'</div>');
  }
  function supplierMessage(){
    if(supplierLookup?.key!==supplierKey())return '';
    const result=supplierLookup.result;
    if(!result)return notes('正在核对公开名录…');
    const rows=(result.records||[]).slice(0,8).map(row=>{
      const archive=row.archiveUrl||row.sourceUrl||'';
      const local=/^\/?api\/policies\/library\/[a-f0-9]{64}\.pdf(?:#page=\d+)?$/.test(archive);
      const href=local?archive.replace(/^\//,''):safeUrl(row.sourceUrl);
      const label=esc([row.supplier,row.goods,row.published].filter(Boolean).join(' · '));
      return '<li>'+label+(href?' <a href="'+esc(href)+'" target="_blank" rel="noopener">查看原文'+(local&&row.page?' · 第 '+esc(row.page)+' 页':'')+' ↗</a>':'')+'</li>';
    });
    return notes(esc(result.message))+(rows.length?'<ul class="journey-notes">'+rows.join('')+'</ul>':'')+
      (result.coverage?details('这次查了哪些批次',notes(esc(result.coverage))):'');
  }
  function refreshSupplierMessage(){const box=$('supplier-result');if(box)box.innerHTML=supplierMessage();}
  async function lookupSupplier(){
    supplierPending?.abort();
    const key=supplierKey(), supplier=state.supplierName.trim(),goods=state.supplierGoods.trim();
    sync();
    if(!supplier||!goods){
      supplierLookup={key,result:{message:'请填供货企业和本次采购的货物。也可以先按普通境内采购试算。'}};
      refreshSupplierMessage();return;
    }
    const controller=new AbortController();
    supplierPending=controller;supplierLookup={key,result:null};refreshSupplierMessage();
    try{
      const result=await window.HainanPublicNotices.match('supplier',supplier,goods);
      if(!result.ok||typeof result.message!=='string')throw Error('unavailable');
      if(controller.signal.aborted||key!==supplierKey())return;
      supplierLookup={key,result};
      if(companion)window.HainanContinuity?.observe(companion.scope(),{scene:'journey',key:String(state.step),label:'境内采购',field:'自产货物核对',kind:'select',
        value:result.message});
    }catch{
      if(controller.signal.aborted||key!==supplierKey())return;
      supplierLookup={key,result:{message:'本次没有查到名录结果。可以继续报价，拿到本批认定凭证后再核对。'}};
    }finally{
      if(supplierPending===controller)supplierPending=null;
      refreshSupplierMessage();
    }
  }
  function saleBasisField(){
    const basis=state.saleBasis||(String(state.sale||'').trim()?'':'target');
    const entries=[['target','客户目标价'],['agreed','实际成交价']];
    if(basis==='agreed'&&chosenExamples().has('sale'))entries[1][1]='模拟售价（改填后按实际成交价保存）';
    if(!basis)entries.unshift(['','已有售价，口径待确认']);
    return '<label class="journey-field"><span>这次按哪种价格算？</span><select data-sale-basis>'+options(entries,basis)+'</select></label>';
  }
  function switchSaleBasis(next){
    if(!['target','agreed'].includes(next)||state.saleBasis===next)return;
    // 归档本口径以前，先取回另一标签可能已经保存的成交价和销售明细。
    sync();if(state.saleBasis===next){draw();return;}
    let saved={};try{saved=JSON.parse(state.saleAlternatives)||{};}catch{}
    let flags={};try{flags=JSON.parse(state.quoteModes)||{};}catch{}
    const book=lineBook(),old=state.saleBasis;
    if(old){
      saved[old]=orders.saleAlternative(state);
      const alternate=saved[next]||{}, recorded=next==='agreed'?evidence().recordedSale:'';
      // A later edit in the detailed record takes priority over a cached agreed price.
      const useRecorded=next==='agreed'&&(!alternate.demo||recorded!=='')&&!['pending','unknown'].includes(alternate.mode);
      state.sale=useRecorded?recorded??'':alternate.value??'';
      if(alternate.rows)book.sale=alternate.rows;else delete book.sale;
      if(useRecorded&&state.sale!==alternate.value)flags.sale='total';
      else if(alternate.mode)flags.sale=alternate.mode;else delete flags.sale;
      if(alternate.beforeUnknown!==undefined)flags.saleBeforeUnknown=alternate.beforeUnknown;else delete flags.saleBeforeUnknown;
      state.lineDrafts=JSON.stringify(book);state.quoteModes=JSON.stringify(flags);
      clearExamples(['sale']);if(alternate.demo&&!useRecorded)state.exampleKeys=[...chosenExamples(),'sale'].join(',');
    }
    state.saleAlternatives=JSON.stringify(saved);state.saleBasis=next;sync(['saleBasis']);draw();
  }
  function amountPage(k){
    const chain=k==='domestic'&&state.flow==='mainland'
      ?window.HainanVoyageReport.cumulativePath(state,{scope:'mainland'}):'';
    const compareOffers=k==='imported'&&['mainland','unknown'].includes(state.flow)&&state.orderId?
      '<button type="button" class="quiet" data-offers-open>'+
      (state.flow==='unknown'?'先向供应商询价':'询价或比较两家到厂报价')+' →</button>':'';
    const count=k==='sale'?0:evidence().detailedMaterials?.[k];
    if(count){
      const value=nval(k);
      const url=window.HainanOrderNavigation.deskUrl('calc',state.orderId);
      return sheet(chain+'<dl class="report-metrics">'+metric(moneyLabels[k],value===null?'还有料件待填金额':yuan(value))+'</dl>'+
        notes('本单已有 '+count+' 行料件明细，合计随明细更新。')+
        '<a class="quiet" href="'+esc(url)+'">查看或修改料件明细 →</a>'+compareOffers+(k==='domestic'?supplierPanel():''),'manifest');
    }
    const label=k==='sale'?'整批内销价格（不含税）':moneyLabels[k];
    const rows=currentLines(k), mode=quoteMode(k), doc=rows[0]?.documentVersion===1;
    const active=doc&&mode!=='total'&&mode!=='unknown';
    const field=(k==='sale'?saleBasisField():'')+'<label class="manifest-line"><span class="manifest-label">'+label+'（人民币）</span><span class="money-entry">'+input(k,label).replace('<input ',active||mode==='unknown'?'<input readonly ':'<input ')+'<span class="unit">元</span></span>'+readback(k)+'</label>';
    const issues={},openingAmounts=window.HainanGuide.intakeAmounts(state.acceptedStory,issues);
    const fromStory=state[k]&&openingAmounts[k]===state[k]?notes('已带入你在首页说明的整批人民币金额，可在这里核对或更改。'):
      !state[k]&&issues[k]?notes(issues[k]):'';
    const material=k==='imported'?details('补充料件与原产地','<div class="journey-fields">'+publicField('material','例如：咖啡生豆')+publicField('origin','例如：越南')+'</div>'+notes('要核对料件能否从境外进入海南，可按品名或用途查看禁限清单和对应目录。')+'<a href="api/policies/library/a9946a3aa85cb9d6267d3815cbd603dc2b76b84557ff6599e529054f1cdbe9b3.pdf#page=3" target="_blank" rel="noopener">查看进口禁限清单 ↗</a>'):'';
    const legacy=rows.some(row=>row.documentVersion!==1&&Object.keys(row).length);
    const controls='<div class="journey-choices">'+[['total','我有单据总价'],['unit','我有单价'],['unknown','价格还没定']].map(([value,text])=>'<button type="button" data-document-mode="'+value+'" aria-pressed="'+String(value==='unknown'?mode==='unknown':active&&rows[0].mode===value)+'">'+text+'</button>').join('')+(active?action('direct-cny','直接填人民币合计','quiet'):'')+'</div>';
    const editor=legacy?details('查看已有报价明细',lineEditor(k),'line-editor'):active?'<div class="line-editor" data-document-editor>'+lineEditor(k)+'</div>':'';
    if(active&&!legacy){
      const total=k==='sale'?details('查看已填内销价或换价格口径',field):field;
      const note=k==='sale'?notes('采用不含税口径。'+window.HainanVoyageReport.ruleLink('第四条第一项')):'';
      const supplier=k==='domestic'?supplierPanel()+notes('扣除自产货物采购额时，请核对本批认定码、批次和原始采购额。'):'';
      const alternatives='<details data-doc-options><summary>换一种填法</summary>'+controls+compareOffers+'</details>';
      return sheet(chain+editor+'<div data-quote-warning role="status">'+quoteWarning(k)+'</div>'+total+fromStory+note+alternatives+material+supplier,'manifest');
    }
    return sheet(chain+field+fromStory+controls+compareOffers+(k==='sale'?notes('报价试算采用不含税口径。内销申报以实际成交价格为基础，按适用规定核定。 '+window.HainanVoyageReport.ruleLink('第四条第一项')):'')+'<div data-quote-warning role="status">'+quoteWarning(k)+'</div>'+editor+material+(k==='domestic'?supplierPanel()+notes('扣除自产货物采购额时，还要在测算明细里核对本批认定码、批次和原始采购额。'):''),'manifest');
  }
  function quoteMode(k,s=state){try{return JSON.parse(s.quoteModes||'{}')[k]||'';}catch{return '';}}
  function setQuoteMode(k,mode,s=state){
    let flags={};try{flags=JSON.parse(s.quoteModes)||{};}catch{}
    flags[k]=mode;s.quoteModes=JSON.stringify(flags);
  }
  function quoteWarning(k){
    const q=orders.quoteStatus(state,k);
    if(quoteMode(k)==='unknown')return notes(esc(q.message))+action('resume-quote','继续填写这笔金额','quiet');
    const rows=currentLines(k);
    if(rows[0]?.documentVersion===1&&quoteMode(k)!=='total'){
      const any=rows.some(window.HainanDocumentQuote.moved);
      const independent=rows[0].independentTotal;
      const selected=quoteMode(k)==='lines'&&!q.pending;
      const draft=orders.quoteLines(k,rows);
      const difference=independent!==undefined&&independent!==''&&draft.total!==null?
        ' 单据合计 '+yuan(draft.total)+'，与原填总价相差 '+yuan(Math.abs(draft.total-Number(independent)))+'。':'';
      const status=quoteMode(k)==='draft-total'?'本次仍按原填总价 '+yuan(q.total)+' 测算。'+difference:
        selected?'本页已采用单据合计 '+yuan(q.total)+'。':q.pending&&any?esc(q.message):'';
      const saved=independent!==undefined&&independent!==''?action('use-independent','改用原填总价 '+esc(yuan(Number(independent))),'quiet'):'';
      return (status?notes(status):'')+saved;
    }
    return q.pending?notes(esc(q.message)+' 当前明细未用于测算。')+(state[k]?action('use-total','另有整批凭据，采用 '+esc(yuan(Number(state[k]))),'quiet'):''):'';
  }
  function documentExit(k){
    if(!k||k!==quoteKey()||!$('work').querySelector('[data-document-editor]'))return;
    const button=$('controls').querySelector('[data-action="next"]');
    if(!button)return;
    const quote=orders.quoteStatus(state,k);
    const adopted=!quote.pending&&quote.total!==null;
    const independent=adopted&&quoteMode(k)==='draft-total';
    const target={imported:'填境内采购',domestic:'填内销价',sale:adopted?'看增值率':'核对缺项'}[k];
    button.dataset.docExit=independent?'original':adopted?'ready':'defer';
    button.textContent=(independent?'按原总价，':adopted?'':'稍后补，')+target+' →';
  }
  function refreshQuoteWarning(k){
    documentExit(k);
    const el=document.querySelector('[data-quote-warning]');if(el)el.innerHTML=quoteWarning(k);
    const x=document.querySelector('[data-value="'+k+'"]');if(x&&orders.quoteStatus(state,k).pending)x.value='';
    const reading=document.querySelector('[data-readback="'+k+'"]');
    if(reading)reading.textContent=window.HainanVoyageInsight.amountReading(nval(k)??NaN);
  }
  function lineBook(s=state){try{return JSON.parse(s.lineDrafts)||{};}catch{return {};}}
  const docs=window.HainanDocumentQuote;
  const rateURL='https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
  let quoteFocus=null,rateLoad=null;
  function observeQuoteField(input){
    const index=Number(input.dataset.lineNum),key=input.dataset.lineKey,row=currentLines(key)[index]||{};
    quoteFocus={order:state.orderId,key,index};focusedField=key;
    const field=input.dataset.lineField;
    const currency=field.startsWith('freight')?row.freightCurrency:field.startsWith('insurance')?row.insuranceCurrency:row.currency;
    window.dispatchEvent(new CustomEvent('hainan:quote-focus',{detail:{field,label:input.dataset.quoteLabel,currency,value:input.value,tip:input.dataset.quoteTip}}));
  }
  function documentEditor(k,rows){
    const labels={imported:'进口料件',sale:'内销成品',domestic:'境内料件'};
    const body=rows.map((row,i)=>{
      const fields=docs.fields(k,row);
      if(rows.length>1)fields.unshift({name:'mode',label:'这项怎么报价？',tip:'按这项单据的金额形式选。',choices:[['total','整批总价'],['unit','单价和数量']]});
      const html=fields.map(({name,label,tip,choices})=>{
        const id='quote-'+k+'-'+i+'-'+name;
        const attr=' id="'+id+'" data-line-num="'+i+'" data-line-key="'+k+'" data-line-field="'+name+'" data-quote-label="'+esc(label)+'" data-quote-tip="'+esc(tip)+'"';
        const field=choices?'<select'+attr+'>'+options(choices,row[name]||'')+'</select>':'<input type="text" inputmode="'+(name==='unit'?'text':'decimal')+'" maxlength="24" autocomplete="off"'+attr+' value="'+esc(row[name]??'')+'">';
        const fx=['exchange','freightFx','insuranceFx'].includes(name);
        const source=row[name+'Source']==='ECB'?'<a target="_blank" rel="noopener" href="'+rateURL+'">欧洲央行</a>':'手填汇率';
        const rate=fx?'<button type="button" class="quiet" data-doc-rate="'+name+'" data-doc-row="'+i+'">取参考汇率</button>'+(row[name+'Date']?notes(source+' · '+esc(row[name+'Date'])+' · 报价试算'):''):'';
        // 帮助按钮晚于单据挂载。提前关联标签，插入提示时就不会移动已获得焦点的输入框。
        return '<div><div class="journey-field"><label for="'+id+'">'+esc(label)+'</label>'+field+'</div>'+rate+'</div>';
      }).join('');
      let subtotal='';
      try{subtotal=yuan(Number(docs.calculate(k,row))/100);}catch{}
      return '<fieldset class="journey-fields"><legend>'+labels[k]+(rows.length>1?' '+(i+1):'')+'</legend>'+html+
        '<p class="journey-notes" data-doc-subtotal="'+i+'">'+(subtotal?'本行折合 '+esc(subtotal):'')+'</p>'+
        (rows.length>1?'<button type="button" class="quiet" data-line-remove="'+i+'">移除本行</button>':'')+'</fieldset>';
    }).join('');
    return body+'<div class="journey-choices">'+action('add-line','增加一项')+action('use-lines','采用单据合计')+
      (rows[0]?.oldRows?action('restore-old-quote','恢复原有单据明细','quiet'):'')+'</div><p data-line-error role="status"></p>';
  }
  function selectDocument(k,mode){
    quoteFocus=null;
    if(mode==='unknown'){
      if(quoteMode(k)!=='unknown')setQuoteMode(k+'BeforeUnknown',quoteMode(k));
      setQuoteMode(k,'unknown');sync([k]);draw();return;
    }
    const was=quoteMode(k)==='unknown'?quoteMode(k+'BeforeUnknown'):quoteMode(k);
    let rows=currentLines(k);
    if(rows[0]?.documentVersion!==1){
      const fresh=docs.empty(mode);
      if(was==='total'||(!was&&!rows.some(row=>Object.keys(row).length))){
        fresh.independentTotal=state[k];
        if(mode==='total')fresh.documentTotal=state[k];
      }
      if(rows.some(row=>Object.keys(row).length)){
        fresh.oldRows=rows;fresh.oldTotal=state[k];fresh.oldMode=was;
      }
      rows=[fresh];
    }else{
      if(was==='total')rows[0].independentTotal=state[k];
      rows[0]={...rows[0],mode};
    }
    rememberLines(k,rows);draw();
  }
  function editDocumentValue(k,i,field,value){
    const rows=currentLines(k),row=rows[i];
    if(row?.documentVersion!==1)return;
    rows[i]=docs.update(row,field,value);
    rememberLines(k,rows);
    const cell=document.querySelector('[data-doc-subtotal="'+i+'"]');
    if(cell){try{cell.textContent='本行折合 '+yuan(Number(docs.calculate(k,rows[i]))/100);}catch{cell.textContent='';}}
  }
  async function loadQuoteRate(k,i,fx){
    const ref=document.querySelector('[data-line-num="'+i+'"][data-line-field="'+fx+'"]');
    const codeField=({exchange:'currency',freightFx:'freightCurrency',insuranceFx:'insuranceCurrency'})[fx];
    const row=currentLines(k)[i],code=row?.[codeField],previous=row?.[fx];
    if(!ref||!codeField||!code)return;
    const msg=document.querySelector('[data-line-error]');
    msg.textContent='正在读取欧洲央行参考汇率…';
    try{
      if(!rateLoad)rateLoad=fetch('api/quote-rates',{signal:AbortSignal.timeout(9000)}).then(r=>{if(!r.ok)throw Error();return r.json();}).finally(()=>{rateLoad=null;});
      const data=await rateLoad;
      if(!ref.isConnected)return;
      const rows=currentLines(k),dest=rows[i];
      if(!dest||dest[codeField]!==code||dest[fx]!==previous)return;
      if(!data.ok||!data.rates?.[code]||!/^\d{4}-\d{2}-\d{2}$/.test(data.date))throw Error();
      dest[fx]=data.rates[code];dest[fx+'Source']='ECB';dest[fx+'Date']=data.date;
      rememberLines(k,rows);showLines(k);
      document.querySelector('[data-line-error]').textContent='已采用 '+data.date+' 的欧洲央行参考汇率。申报时请再核计征汇率。';
    }catch{if(ref.isConnected)msg.textContent='没有取得该币种的参考汇率。可以手填本单汇率，或稍后再试。';}
  }
  function freightChange({amount,currency,trial}={}){
    const k=quoteKey();
    if(!['imported','domestic'].includes(k)||!Object.hasOwn(docs.currencies,currency)||!/^\d{1,12}(?:\.\d{1,6})?$/.test(String(amount)))return {ok:false,message:'请先打开这笔料件单据，确认运费金额和币种。'};
    const rows=currentLines(k);
    const i=rows.length===1?0:quoteFocus?.order===state.orderId&&quoteFocus?.key===k?quoteFocus.index:-1;
    if(rows[i]?.documentVersion!==1||!document.querySelector('[data-document-editor]'))return {ok:false,message:'请先点这笔料件的“我有单据总价”或“我有单价”，再选要改运费的那一项。'};
    const next=docs.update(rows[i],'freightCurrency',currency);
    next.freightStatus='extra';next.freightAmount=String(amount);
    const changed=rows.slice();changed[i]=next;
    const result=orders.quoteLines(k,changed);
    const basis=quoteMode(k)==='draft-total'?' 本次测算仍采用独立填入的人民币总价，点“采用单据合计”可切换。':'';
    const target='第 '+(i+1)+' 项运费',price=amount+' '+docs.currencies[currency];
    const summary=result.message||'单据合计 '+yuan(result.total)+'。';
    if(trial)return {ok:true,message:'假如'+target+'为 '+price+'，'+summary+' 原单据仍按原金额。'};
    const before=rows[i].freightStatus==='extra'?rows[i].freightAmount+' '+rows[i].freightCurrency:
      rows[i].freightStatus==='included'?'已含或无此费用':'待核对';
    const message=reviewOrder([k],[target+'：'+before+' → '+price,summary+basis],()=>{
      if(!document.querySelector('[data-document-editor]')||JSON.stringify(currentLines(k))!==JSON.stringify(rows))
        return '单据已经变化，请核对后再改。';
      rememberLines(k,changed);showLines(k);
      return '已将'+target+'改为 '+price+'，'+summary+basis;
    });
    return {ok:true,message};
  }
  window.HainanQuoteActions={freight:freightChange};
  function lineEditor(k){
    const book=lineBook(), lines=book[k]?.length?book[k]:[{}];
    if(lines[0].documentVersion===1)return documentEditor(k,lines);
    const fields=(k==='imported'?[['price','原单据单价'],['qty','本批耗用数量'],['fx','原单据采用的人民币汇率'],['fee','另付运保费合计（人民币元）']]:k==='sale'?[['price','成品单价（元）'],['qty','本批销售数量'],['vat','单价内含增值税率（%，不含填 0）'],['rebate','整批折扣或返利（元，单价含税时这里也含税，没有填 0）']]:[['price','本批采购金额（元）'],['vat','金额内含增值税率（%，不含填 0）'],['fee','另付不含税到厂运杂费（元，无则填 0）']]);
    const list=lines.map((row,i)=>'<fieldset class="journey-fields"><legend>'+(['进口料件','内销成品','境内料件'][k==='imported'?0:k==='sale'?1:2])+(lines.length>1?' '+(i+1):'')+'</legend>'+fields.map(([name,label])=>'<label class="journey-field"><span>'+label+'</span><input type="text" inputmode="decimal" maxlength="22" autocomplete="off" data-line-key="'+k+'" data-line-num="'+i+'" data-line-field="'+name+'" value="'+esc(row[name]||'')+'"></label>').join('')+(lines.length>1?'<button type="button" class="quiet" data-line-remove="'+i+'">移除本行</button>':'')+'</fieldset>').join('');
    return list+'<div class="journey-choices">'+action('add-line','增加一行')+action('use-lines','合计并填入本页')+'</div><p data-line-error role="status"></p>';
  }
  function rememberLines(k,lines){
    const book=lineBook(), previous=quoteMode(k)==='unknown'?quoteMode(k+'BeforeUnknown'):quoteMode(k);
    book[k]=lines;state.lineDrafts=JSON.stringify(book);
    const independent=lines[0]?.independentTotal;
    const keepOriginal=independent!==undefined&&independent!==''&&['','total','draft-total'].includes(previous);
    const converted=lines[0]?.documentVersion===1&&!keepOriginal?orders.quoteLines(k,lines):null;
    const apply=converted&&converted.total!==null;
    setQuoteMode(k,keepOriginal?'draft-total':apply?'lines':'pending');
    if(apply){
      state[k]=converted.total.toFixed(2);clearExamples([k]);
      const input=document.querySelector('[data-value="'+k+'"]');if(input)input.value=state[k];
    }
    refreshQuoteWarning(k);sync([k]);
  }
  function currentLines(k){const rows=lineBook()[k];return rows?.length?rows:[{}];}
  function showLines(k,requested){const panel=document.querySelector('.line-editor');if(!panel)return;
    if(panel.hasAttribute('data-document-editor')){
      panel.innerHTML=lineEditor(k);
      delete panel.dataset.docReady;
      window.HainanDocumentSteps?.mount(panel,state.orderId,k,requested);
      return;
    }
    panel.outerHTML=details('查看已有报价明细',lineEditor(k),'line-editor',true);}
  function useLines(k){
    const rows=currentLines(k), result=orders.quoteLines(k,rows);
    if(result.message){
      document.querySelector('[data-line-error]').textContent=result.message;
      refreshQuoteWarning(k);return;
    }
    writeLocal({[k]:result.total.toFixed(2)},'lines');
    refreshQuoteWarning(k);const editor=document.querySelector('.line-editor');if(editor?.tagName==='DETAILS')editor.open=false;
    status('已按 '+rows.length+' 行换算并填入 '+yuan(result.total)+'。');
  }
  function chainDestination(){
    const url=new URL(window.HainanOrderNavigation.deskUrl('calc',state.orderId));
    url.searchParams.set('review','chain');
    return {url:url.href,title:'到专业台核对上下游保税累计'};
  }
  function chainLink(){
    const target=chainDestination();
    return '<a href="'+esc(target.url)+'">'+esc(target.title)+' →</a>';
  }
  function basisQuestion(q,policyAnswer){
    if(!state.orderId||!/(?:本单|本票|本批|这批|这笔|这单)/.test(q)||
       !/(?:增值|计入|累计|分母|原始投入|30[%％]|缺哪些凭证)/.test(q)||
       window.HainanOrderContext?.isScenario(q)||/(?:假设|独立|举例|修改|调到|换成|改为|改成|填入|更正|记到|更新为)/.test(q))return null;
    const {c}=snapshot(),b=c.basis;
    if(!b||c.scope!=='mainland')return null;
    const headline=(b.awaiting?'缺证的累计情景':'按本单计入金额，增值率为 ')+rateText(c)+'。';
    const rows=[headline+insight.basisText(c)];
    if(b.awaiting)rows.push(insight.chainGap(c,yuan),c.reason);
    else if(b.chain)rows.push('累计资料按企业自述，本机未核验凭证。'+judgment(c));
    if(b.chain)rows.push(c.chainHold,'到专业台的“上下游保税累计”核对各家原始投入、联合备案及上游累计码。');
    if(!policyAnswer&&/税种|免税|增值税|消费税|免.{0,5}关税|所有税/.test(q))rows.push(window.HainanProcessingConsult?.relief);
    return {answer:rows.filter(Boolean).join('\n\n'),source:'本单计入明细 · 本机试算',links:b.chain?[chainDestination()]:[]};
  }
  function thresholdPage(){
    const c=snapshot().c, missing=Object.keys(quotePages).filter(k=>nval(k)===null);
    const basis=c.basis?notes(esc(insight.basisText(c))):'';
    if(c.quoteIssues?.length)return sheet(notes(c.quoteIssues.map(x=>esc(x.message)).join(' '))+c.quoteIssues.map(x=>editLink(quotePages[x.key],'核对'+moneyLabels[x.key],x.key)).join(' '));
    if(c.basis?.awaiting)return sheet('<dl class="report-metrics">'+metric('缺证的累计情景',rateText(c))+'</dl>'+
      notes(esc(c.reason))+basis+notes(esc(insight.chainGap(c,yuan)))+notes(chainLink())+
      notes(editLink(reportStep,'查看本单资料与待办',''))+window.HainanVoyageReport.cumulativePath(state,c));
    if(missing.length)return sheet(notes('还缺'+missing.map(k=>moneyLabels[k]).join('、')+'。')+missing.map(k=>editLink(quotePages[k],'去填'+moneyLabels[k],k)).join(' '));
    if(!Number.isFinite(c.rate))return sheet(notes('现在算不出增值率。先看进口料件和境内料件加起来是否大于零，再检查填的售价是不是同一批成品的。'));
    const pass=c.pass===true;
    const exact=insight?.preciseRate(money2(nval('sale')),money2(c.materialTotal),c.rate)||'';
    // The gap is worked out only when the page's sale price matches the engine's ratio, so every figure describes the same order.
    const room=exact&&insight.margin({rate:c.rate,pass:c.pass,sale:nval('sale'),materialTotal:c.materialTotal,minSale:c.minSale,maxMaterial:c.maxMaterial,gapSale:c.gap,gapCost:c.gapCost});
    if(room&&chosenExamples().has('sale'))room.text=room.text.replace(/成交价/g,'模拟售价');
    else if(room&&state.saleBasis!=='agreed')room.text=room.text.replace(/成交价/g,'所填售价');
    return sheet('<dl class="report-metrics">'+metric(state.saleBasis==='agreed'?'本批加工增值率':'按所填售价试算的增值率',rateText(c))+'</dl>'+(state.saleBasis==='target'?notes('目前按客户目标价试算，成交后可切到实际成交价重算。'):'')+notes(pass?'已达到 30% 的数值门槛，接下来核对适用条件。'+(room?' '+room.text:''):room&&room.text?room.text+' '+room.caution:'按所填售价，计入料件至少需少 '+yuan(c.gapCost)+' 才到门槛。')+basis+notes(window.HainanVoyageReport.ruleLink('ratio'))+notes(editLink(reportStep,'直接看这票货的参考结论',''))+window.HainanVoyageReport.cumulativePath(state,c)+details('查看计算过程与临界值','<dl class="report-metrics">'+metric('内销价',yuan(nval('sale')))+metric('计入料件合计',yuan(c.materialTotal))+metric('同等料件下的最低内销价',yuan(c.minSale))+metric('现行售价下料件上限',yuan(c.maxMaterial))+(exact?metric('增值率（按原金额判定）',exact):'')+'</dl>'+notes('基本公式为（内销价 − 计入料件合计）÷ 计入料件合计。是否达到 30% 按未舍入的金额比较。以上临界值用于核对真实业务。'))+(exact?trialPanel(nval('sale'),c.materialTotal):'')+selfCheckPanel());
  }
  function selfCheckPanel(){
    const check=window.HainanVoyageReport.selfCheck?.();
    return check?details(esc(check.heading),check.html,'self-check-panel'):'';
  }
  function choiceValue(name,v){
    const x=choices[name];
    if(name==='filing'&&v.filingLocked)return v.filingStatus;
    return state[x.field]||'';
  }
  function measureNote(v){
    const review=v.measureReview;
    if(!review?.labels.length)return '';
    return '本单专业台记录'+review.labels.join('、')+'适用。'+(review.conflict?'贸易措施总项同时记录为符合，请核对本批资料后再判断。':'按这项记录，本批不适用加工增值免进口关税。');
  }
  function checkRows(v=evidence()){
    const rows=Object.entries(choices).map(([name,x])=>{
      let id=choiceValue(name,v), value=x.answers.find(a=>a[0]===id)?.[1]||'尚未回答';
      if(name==='regime'&&nval('imported')===0)value='本批进口料件金额为 0，需核计价或确认无此项';
      const inapp=['no','pack','hit','paid'].includes(id);
      const current=(v.items||[]).find(row=>row.path===x.path);
      if(name==='exceptions'&&v.measureReview?.labels.length){
        const {labels,conflict}=v.measureReview;
        return {rule:name,label:x.label,value:labels.join('、')+(conflict?'适用记录有冲突，待核':'适用，本批不符'),
          source:'本单专业台“资格与办理状态”。问卷原答为“'+value+'”。',page:conditionsStep,fail:!conflict,unknown:conflict};
      }
      if(name==='exceptions'&&v.calc?.measureHold&&!inapp){
        return {rule:name,label:x.label,value:'加征排除待核，不能按免税报价',source:v.calc.measureHold,
          page:conditionsStep,fail:false,unknown:true};
      }
      return {rule:name,label:x.label,value,source:id?(String(state.story).startsWith('模拟询单｜')?'练习中的选择，实际凭证待核':name==='filing'&&v.filingLocked?'这批货已有复核记录':'企业自述，待用本票资料复核'):(current?.kind||'待补本票资料'),page:conditionsStep,fail:inapp,unknown:!id||id==='unknown'||(name==='exceptions'&&id==='waived'&&!v.calc?.exclusionDocumented)};
    });
    // 条件核对表只列六项适用条件。申报确认编号要实际成单、申报后才有，测算阶段不列为条件，只在待办事项里提醒。
    return rows;
  }
  // 助手和提示跟着“正在答的那一项”走：用户刚碰过的那一行，否则是第一项还没答的。
  let conditionFocus='';
  const skipsRegime=name=>name==='regime'&&nval('imported')===0;
  function nextCondition(v=evidence()){return Object.keys(choices).find(name=>!skipsRegime(name)&&!choiceValue(name,v))||'';}
  function activeCondition(){return state.step===conditionsStep?(choices[conditionFocus]?conditionFocus:nextCondition()):'';}
  function conditionSource(name,v){
    const map={'checks.enterprise':['checks.enterprise'], 'checks.exclusions':['checks.exclusions','measures.quota','measures.remedy','measures.suspension','measures.additional']};
    const x=choices[name],related=(v.items||[]).filter(row=>(map[x.path]||[x.path]).includes(row.path));
    return related.length?details('查看助手依据与工作假设',evidenceItems({items:related})):'';
  }
  function conditionRow(name,v,current){
    const x=choices[name],value=choiceValue(name,v);
    let answers='',more='',alert='';
    if(skipsRegime(name))alert='<div class="condition-alert">'+notes('本票进口料件填了 0 元。若含免费供料，先核对其计价；若确无进口料件，本项没有可减免的料件关税。')+editLink(2,'核对进口金额','imported')+'</div>';
    else{
      const locked=name==='filing'&&v.filingLocked;
      let extra='';
      if(name==='process')extra=window.HainanVoyageReport.minorProcessDetails()+details('补充实际工序',publicField('processDetail','例如焙炒、研磨、密封灌装'));
      if(name==='exceptions'){
        extra=notes('加征关税全部依法排除时，请核对本批排除凭证。关税配额、贸易救济和中止关税减让义务须分别核实。');
        if(measureNote(v))alert='<div class="condition-alert">'+notes(esc(measureNote(v)))+'</div>';
      }
      if(name==='industry')extra=details('补充产品规格或用途',publicField('publicSpec','例如型号、原料、用途'));
      if(name==='filing'&&['no','unknown'].includes(value))alert='<div class="journey-notes condition-alert"><strong>请关务同事核对</strong><ol><li>核对实际生产主体是否已办理加工增值业务备案。</li><li>核对本票进口料件、成品和工艺是否在清单内。</li><li>如未纳入，向主管部门确认首次备案或变更手续，办妥后再更新本票。</li></ol></div>';
      if(name==='filing')extra+='<div data-filing-evidence data-company="'+esc(state.company)+'"></div>';
      const choicesHtml=x.answers.map(([key,label])=>'<button type="button" data-condition="'+name+'" data-answer="'+key+'" aria-pressed="'+(value===key)+'" '+(locked?'disabled':'')+'>'+label+'</button>').join('');
      answers='<div class="journey-choices" role="group" aria-label="'+x.label+'">'+choicesHtml+'</div>';
      more=(locked?notes('这批货的复核记录已保存在测算明细里。'):'')+extra+notes(window.HainanVoyageReport.ruleLink(name));
    }
    // 只显示本题。保留其他答案和凭证节点，回看同一单不重复录入。
    const original=name==='process'?(state.processDetail||state.acceptedStory||''):'';
    const context=original?'<p class="journey-notes condition-context">'+(state.processDetail?'已填工序':'本单原话')+' · '+esc(original)+'</p>':'';
    return '<li class="condition-row" data-condition-row="'+name+'"'+(current?' data-current="true"':' hidden')+'><h3 tabindex="-1">'+x.ask+'</h3>'+context+answers+alert+'<p class="journey-notes">'+x.hint+'</p><div class="condition-more">'+more+'<div data-condition-source="'+name+'">'+conditionSource(name,v)+'</div></div></li>';
  }
  // 标出正在答的那一行（不重画，免得按钮在点击中途移位），课堂和教练按它选主题。
  function markCondition(){
    const name=activeCondition();
    document.body.dataset.condition=name;
    for(const row of document.querySelectorAll('[data-condition-row]')){
      row.hidden=row.dataset.conditionRow!==name;
      if(row.dataset.conditionRow===name)row.dataset.current='true';else row.removeAttribute('data-current');
    }
    const jump=$('work').querySelector('[data-condition-jump]');
    if(jump){
      jump.open=!name;
      for(const button of jump.querySelectorAll('[data-condition-open]')){
        if(button.dataset.conditionOpen===name)button.setAttribute('aria-current','step');
        else button.removeAttribute('aria-current');
      }
    }
  }
  function focusCondition(name){
    if(!choices[name]||skipsRegime(name)||name===activeCondition())return;
    conditionFocus=name;markCondition();radio();
  }
  function showCurrentCondition(){
    const target=$('work').querySelector('[data-condition-row][data-current] h3')||
      $('work').querySelector('[data-condition-jump] > summary');
    target?.focus({preventScroll:true});
    if(target && (target.getBoundingClientRect().top<80||target.getBoundingClientRect().top>innerHeight-280)){
      target.scrollIntoView({block:'center',behavior:'instant'});
    }
  }
  function conditionsPage(v,rows){
    const current=activeCondition(), names=Object.keys(choices);
    const required=names.filter(name=>!skipsRegime(name));
    const count=required.filter(name=>choiceValue(name,v)).length;
    const labels={legal:'生产主体',industry:'产业项目',filing:'备案',process:'加工工序',exceptions:'贸易措施',regime:'监管状态'};
    const list=rows.map(item=>{
      const k=item.rule;
      if(skipsRegime(k))return editLink(2,'进口金额为 0，核对料件金额','imported');
      const flag=item.fail?'不符 · ':item.unknown&&choiceValue(k,v)?'待核 · ':'';
      return '<button type="button" data-condition-open="'+k+'"><span>'+labels[k]+'</span><b>'+flag+esc(item.value)+'</b></button>';
    }).join('');
    const jump='<details class="journey-details" data-condition-jump'+(current?'':' open')+'><summary>查看或修改 · 已答 '+count+' / '+required.length+' 项</summary><div>'+list+'</div></details>';
    const warnings=rows.filter(row=>row.fail||row.rule==='exceptions'&&v.measureReview?.conflict);
    const warning=warnings.length?notes('需复核'+warnings.map(row=>labels[row.rule]).join('、')+'。请先查看核对清单。'):'';
    const policy=details('了解核对依据与待补资料',notes('没答或选了“不确定”的项目，报告会提示找谁核对。请另查办理资料，核实确认编号和其他应税情形。')+'<section id="policy-evidence">'+policyBody(v)+'</section>');
    return sheet('<ol class="condition-list">'+names.map(name=>conditionRow(name,v,name===current)).join('')+'</ol>'+warning+jump+policy);
  }
  const labels={idle:'尚未开始查证',stale:'资料已更新，可重新查证',pending:'助手正在查公开资料',live:'已查询公开资料',partial:'已取得部分资料',offline:'本地资料',failed:'本次查询未完成'};
  let researchRun=0,researchError='';
  function investigation(v){return esc(researchError||labels[v.status]||'尚未开始查证');}
  function evidenceItems(v){
    if(!(v.items||[]).length)return notes(esc(v.summary||'取得可引用的资料后，相关依据会显示在这里。'));
    return '<ul class="paper-findings">'+v.items.map(row=>{
      const choose=row.fieldId&&row.options?.length?'<label class="journey-field"><span>更改工作假设</span><select data-field-choice="'+esc(row.fieldId)+'">'+options([['','选择候选'],...row.options.map(o=>[o.id,o.label])],row.selectedId)+'</select></label>':'';
      return '<li><span class="paper-meta">'+esc(row.label)+' · '+esc(row.kind||'查证记录')+'</span><strong>'+esc(row.value||'尚缺本票依据')+'</strong><p>'+esc(row.basis||'')+'</p>'+(row.excerpt?'<p>“'+esc(row.excerpt)+'”</p>':'')+publicLink(row.sourceUrl,row.sourceTitle||'依据')+choose+'</li>';
    }).join('')+'</ul>';
  }
  function policyBody(v){
    const policyRows=(v.items||[]).filter(x=>String(x.fieldId||'').startsWith('checks.')||String(x.fieldId||'').startsWith('measures.'));
    return '<div class="policy-status" role="status">'+investigation(v)+'</div>'+notes(esc(v.researchNotice||v.summary||'按本票生产主体、工序、进口料件和销售流向核对适用条件。'))+details('查看逐项条件与依据',evidenceItems({...v,items:policyRows.length?policyRows:v.items}))+((v.status==='failed'||v.status==='stale'||v.status==='partial'||v.status==='offline'||researchError)?action('research','重新查证','quiet'):'');
  }
  function dutyRows(){
    try{const rows=JSON.parse(state.dutyRows);return Array.isArray(rows)&&rows.length?rows:[{}];}catch{return [{}];}
  }
  const dutyColumns=[['name','进口料件品名'],['amount','本项计税金额（元）'],['rate','本项从价税率（%）'],['basis','税率依据，如税号、原产地、日期或资料页（选填）']];
  function lineDutyForm(stepped=false){
    const rows=dutyRows();
    const active=stepped&&document.querySelector('[data-duty-row][open]')?.dataset.dutyRow;
    const items=rows.map((row,i)=>{
      const label='进口料件'+(rows.length>1?' '+(i+1):'');
      const inputs=dutyColumns.map(([k,text])=>
        '<label class="journey-field"><span>'+text+'</span><input type="text" '+(['amount','rate'].includes(k)?'inputmode="decimal" maxlength="22"':'maxlength="160"')+' data-duty-index="'+i+'" data-duty-field="'+k+'" value="'+esc(row?.[k]||'')+'"></label>');
      const remove=rows.length>1?'<button type="button" class="quiet" data-duty-remove="'+i+'">移除本项</button>':'';
      if(!stepped)return '<fieldset class="journey-fields"><legend>'+label+'</legend>'+inputs.join('')+remove+'</fieldset>';
      return '<details class="journey-details" name="compare-part" data-duty-row="'+i+'" '+(active===String(i)?'open':'')+'><summary>'+label+
        ' <span data-duty-name>'+esc(row?.name||'')+'</span></summary><div class="journey-fields">'+inputs.slice(0,3).join('')+'</div>'+
        details('记录税率依据（选填）',inputs[3],'quote-basis')+remove+
        '<button type="button" class="paper-secondary" data-compare-return>返回方案费用</button></details>';
    });
    return items.join('')+action('add-duty','增加一种料件','quiet')+'<p class="journey-notes" data-duty-status role="status">'+esc(dutyStatus())+'</p>';
  }
  function dutyStatus(){
    const d=orders.dutyByLine(state);
    return d.error||'各项基础进口关税合计 '+yuan(d.duty)+'；请按本批税号、原产地及有效日期复核。';
  }
  function dutyModeField(){
    const multi=state.dutyMode==='lines';
    return '<label class="journey-field"><span>关税怎么估算？</span><select data-duty-mode>'+options([['single','本批用同一税率'],['lines','各料件分别计税']],multi?'lines':'single')+'</select></label>';
  }
  function tariffEntry(){
    return dutyModeField()+(state.dutyMode==='lines'?lineDutyForm():moneyField('rate'));
  }
  const orderCostLabels={quoteCommonCost:'材料、生产和交付等直接成本',quoteOrdinaryDuty:'普通纳税的基础进口关税',quoteReliefCost:'享惠另需的费用'};
  function quoteEstimateNote(){
    const estimated=state.quotePrefilled.split(',').filter(k=>String(state[k]||'').trim());
    const lines=evidence().calc?.lineDuty;
    const source=estimated.includes('quoteOrdinaryDuty')?(lines?.desk?'基础进口关税取自专业台逐项税额合计。':lines?.active?'基础进口关税按各项计税金额和税率分别计算后合计。':'基础进口关税已按进口料件 × 税率估算。'):'';
    return (lines?.desk&&lines.error?notes(lines.error):'')+(estimated.length?notes(source+(estimated.includes('quoteReliefCost')?'享惠另需的费用沿用“海南比内地多花的费用”。':'')+(estimated.includes('extra')?'“海南比内地多花的费用”暂用路线比较里的参考值。':'')+'请对照这批货的实际费用修改。'):'');
  }
  function quoteSaleHeading(){
    const amount=nval('sale');
    return window.HainanVoyageReport.priceBasis(state)+' '+(amount===null?'待填写':yuan(amount))+' · 调整';
  }
  function quoteSaleField(c=evidence().calc){
    const quick=state.triageShortcut==='normal'&&state.process==='pack';
    const saleInput=saleBasisField()+moneyField('sale','整批内销价格（不含税）');
    const previous=document.querySelector('.quote-sale');
    const open=previous?previous.open:quick||nval('sale')===null;
    const cost=c?.chainHold?'':'<button type="button" class="paper-secondary" data-quote-cost>核对这批货的费用 →</button>';
    return details(esc(quoteSaleHeading()),saleInput+cost,'quote-sale',open,'quote-part');
  }
  function revealQuoteField(field){
    if(!field)return;
    const sale=document.querySelector('details.quote-sale'), compare=document.querySelector('details.quote-compare');
    if(field.closest('[data-quote-expenses],.quote-sale,.quote-compare')){
      if(sale)sale.open=sale.contains(field);
      if(compare)compare.open=compare.contains(field);
      if(compare?.contains(field))for(const panel of compare.querySelectorAll('details')){
        panel.open=panel.contains(field);
      }
    }
    for(let p=field.parentElement;p;p=p.parentElement)if(p.tagName==='DETAILS')p.open=true;
  }
  function quoteComparison(p){
    const factory=p.key==='mainland', lines=evidence().calc?.lineDuty, desk=factory&&lines?.desk;
    const multi=factory&&(desk||state.dutyMode==='lines');
    const context=p.title+(factory?(multi?' · 分项计税':' · 同一税率'):'');
    const settings=details(context+' · 切换',selectMode()+(factory&&!desk?dutyModeField():'')+
      (p.key?'<button type="button" class="paper-secondary" data-compare-return>核对方案费用 →</button>':''),
      'quote-method',!p.key||document.querySelector('.quote-method')?.open,'compare-part');
    const tariff=desk?notes(lines.error||'专业台分项基础进口关税合计 '+yuan(lines.duty)+'。')+
      '<a class="quiet" href="'+esc(window.HainanOrderNavigation.deskUrl('calc',state.orderId))+'">核对各项料件与税率 →</a>':multi?lineDutyForm(true):'';
    const fields=p.key?'<div data-compare-expenses>'+(multi?'':moneyField(factory?'rate':'paid'))+
      moneyField('extra',factory?'海南比内地多花的费用':'申请享惠多花的费用')+
      moneyField('baseline',p.base+'整批含税成本')+notes('两种方案按同一售价比较。少花 500 元，费用差额填 -500。')+
      '<button type="button" class="paper-secondary" data-compare-close>返回本单报价</button></div>':'';
    return details('比较两种生产方案的成本',settings+tariff+fields,'quote-compare',document.querySelector('.quote-compare')?.open,'quote-part');
  }
  function quoteForm(c,compare){
    const report=window.HainanVoyageReport, calc=report.contribution(state,c);
    const price='<div data-quote-price>'+quoteSaleField(c)+'</div>';
    if(c.chainHold){
      const parts=report.contributionParts(state,c,yuan);
      return price+'<div data-quote-result><div data-quote-summary><div data-quote-figures aria-live="polite">'+parts.metrics+
        '</div><div data-step-actions></div><div data-quote-notes>'+parts.notes+'</div></div><div data-quote-estimates></div></div>'+
        notes('原单厂报价保留，未用于累计收益估算。')+chainLink();
    }
    const expenses='<div class="journey-fields" data-quote-expenses>'+moneyField('quoteCommonCost',orderCostLabels.quoteCommonCost)+
      moneyField('quoteOrdinaryDuty',orderCostLabels.quoteOrdinaryDuty)+
      (calc.blocked?'':moneyField('quoteReliefCost',orderCostLabels.quoteReliefCost))+'</div>';
    const hint='直接成本按料件、加工、检测、运费和两种方案都要承担的税费加总，扣除可抵扣的增值税。单独填写的进口关税和享惠费用别再算进来。';
    const prefillNote='<div data-quote-estimates>'+quoteEstimateNote()+'</div>';
    const parts=report.contributionParts(state,c,yuan);
    return price+expenses+compare+'<div data-quote-result><div data-quote-summary>'+
      '<div data-quote-figures aria-live="polite" aria-atomic="true">'+parts.metrics+'</div>'+
      '<div data-step-actions></div><div data-quote-notes>'+parts.notes+'</div></div>'+prefillNote+'</div>'+details('怎么核对这几个金额？',notes(hint)+notes('查这批货的报关单，或问报关方，确认正常纳税要交多少基础进口关税。确认不用交才填 0。两种方案的消费税、不可抵扣增值税等金额如有差异，请分别核实后再定价。'));
  }
  function costPage(){
    quoteVersion=orders?.reportSnapshot?.(state)?.version||'';
    const p=comparison();
    if(['export','island'].includes(salesFlow()))return sheet(notes(salesFlow()==='export'?'本票出口境外，不套用进入内地的节省额。':islandDateNote()+' 岛内交易的原税负与计税方式应另行核实，此处仅提供本票增值率。'));
    const flow=salesFlow();
    if(flow==='mainland')return sheet(quoteForm(evidence().calc||{},state.triageShortcut==='normal'&&state.process==='pack'?'':quoteComparison(p)));
    const open=!flow||flow==='unknown'?notes('销售去向还没确定。金额可以先填，选定去向后才算得出节省额。 '+editLink(1,'去选销售去向','flow')):'';
    const compare=selectMode()+(p.key?'<div class="journey-fields">'+(p.key==='island'?moneyField('paid'):tariffEntry())+moneyField('extra',p.key==='island'?'申请享惠多花的费用':'海南比内地多花的费用')+'</div>'+notes('两种方案按同一售价比较。少花 500 元，费用差额填 -500。')+moneyField('baseline',p.base+'整批含税成本'):'');
    return sheet(open+compare);
  }


  const moneyCeiling='9999999999.99';
  const money2=n=>Number.isFinite(n)&&n>=0?n.toFixed(2):'';
  function trialSummary(result){
    return result?'内销价 '+yuan(result.sale)+'，计入料件 '+yuan(result.material)+'：增值率 '+result.rate+'，'+(result.pass?'达到 30%。':'未达到 30%。'):'这组变动算不出比例。';
  }
  // The trial only reads the two totals. It never writes to the order.
  function trialPanel(sale,material){
    const base={sale:money2(sale),material:money2(material)},start=insight?.whatIf(base,0,0);
    if(!start)return '';
    const slider=(key,label)=>'<label class="journey-field trial-row"><span>'+label+' <output data-trial-out="'+key+'">0%</output></span><input type="range" min="-30" max="30" step="1" value="0" data-trial-range="'+key+'" aria-label="'+label+'百分比"></label>';
    return details('拖动试算：售价或料件变了会怎样','<div class="trial" data-trial data-trial-sale="'+esc(base.sale)+'" data-trial-material="'+esc(base.material)+'">'+
      notes('这里只是试算，不会改动你填的金额。')+slider('sale','内销价变动')+slider('material','计入料件变动')+
      '<p class="trial-result" data-trial-result data-pass="'+start.pass+'" role="status" aria-live="polite">'+esc(trialSummary(start))+'</p>'+
      '<button type="button" class="quiet" data-trial-reset>归零</button></div>','trial-details');
  }
  function updateTrial(box){
    if(!box||!insight)return;
    const moved=Object.fromEntries(['sale','material'].map(k=>[k,Number(box.querySelector('[data-trial-range="'+k+'"]')?.value||0)]));
    const result=insight.whatIf({sale:box.dataset.trialSale,material:box.dataset.trialMaterial},moved.sale,moved.material);
    for(const [k,n] of Object.entries(moved)){
      const out=box.querySelector('[data-trial-out="'+k+'"]');
      if(out)out.textContent=(n>0?'+':'')+n+'%';
    }
    const line=box.querySelector('[data-trial-result]');
    if(line){line.textContent=trialSummary(result);line.dataset.pass=result?String(result.pass):'';}
  }
  function rateText(c){
    if(c.basis?.awaiting){
      const {conditionalRate:r,conditionalPass:pass}=c.basis;
      return Number.isFinite(r)?HainanCalc.formatValueAddedRate(r,pass,true)+'（仅情景，待核凭证）':'待补累计料件金额';
    }
    if(!Number.isFinite(c.rate)){
      const missing=['imported','sale','domestic'].filter(k=>nval(k)===null);
      if(missing.length===1)return '缺'+({imported:'进口料件金额',sale:'内销成交价',domestic:'境内料件金额'})[missing[0]];
      if(!missing.length)return '当前料件口径无法计算';
      return '还缺 '+missing.length+' 项金额';
    }
    const standard=HainanCalc.formatValueAddedRate(c.rate,c.pass,true);
    if(Math.abs(c.rate-30)<0.005 && c.rate!==30){
      const precise=insight?.preciseRate(money2(nval('sale')),money2(c.materialTotal),c.rate);
      if(precise)return precise;
    }
    return standard;
  }
  // 结论的状态：两道门槛都过（绿）、比例够但条件待核（琥珀）、不适用（砖红）；金额没齐时不上色。
  function conditionAnswers(v=evidence()){
    return window.HainanRouteHandoff?.conditions({legal:choiceValue('legal',v),industry:choiceValue('industry',v),filingStatus:choiceValue('filing',v),
      process:choiceValue('process',v),exceptions:choiceValue('exceptions',v),regime:choiceValue('regime',v)});
  }
  // 按客户目标价、示例金额或模拟询单算出来的，条件都符合也只算“按试算数通过”，不给绿色。
  function provisional(){return state.saleBasis==='target'||!!state.exampleKeys||String(state.story||'').startsWith('模拟询单｜');}
  function verdictTone(c){if(c.blocked)return 'no';if(c.scope!=='mainland'||c.pass!==true||c.reason||c.error||c.conflicts?.length||nval('imported')===0)return '';if(c.confirmed)return provisional()?'trial':'ok';return conditionAnswers()?.allClear?(provisional()?'trial':'ok'):'wait';}
  function judgment(c){
    if(['island','export'].includes(c.scope)&&c.reason)return c.reason;
    if(c.basis?.chain?c.basis.imported===0:nval('imported')===0)return '本票填报的进口料件金额为零，按此口径没有可减免的进口料件关税。';
    if(state.process==='pack')return '仅换包装或贴标，本票不适用加工增值免进口关税。';
    if(c.reason)return c.reason;
    if(c.pass===false)return '按目前填写的料件和内销价格，加工增值率未达到 30%。';
    if(c.confirmed&&!state.exampleKeys&&!exampleStory())return '你提供的办理回执和已核对的条件，支持这批货免征进口关税。';
    if(c.pass===true&&c.scope==='mainland'){
      const answers=conditionAnswers();
      // 申报确认编号要实际成单、申报后才有，测算阶段不作为判定条件。
      if(answers?.allClear)return provisional()?'按目前的试算数，比例和 6 项条件都符合；请用实际成交金额再确认。':'比例和 6 项条件都符合。';
      const open=answers?.items.filter(i=>!i.strict).map(i=>choices[i.key]?.label||i.label)||[];
      if(open.length)return '比例已达标，还需核对：'+open.join('、')+'。';
    }
    if(c.pass===true)return '增值率达到门槛，还需核对适用条件。';
    if(!state.process||state.process==='unknown')return '工序尚未确定，可先按计划试算，再核对实际加工。';
    const missing=['imported','sale','domestic'].filter(k=>nval(k)===null);
    return missing.length?'本批增值率还缺'+missing.map(k=>moneyLabels[k]).join('、')+'。'+(missing.includes('domestic')?'确无境内采购时填 0 元。':''):'请核对本批料件计价与办理条件。';
  }
  function metric(label,value){return '<div><dt>'+esc(label)+'</dt><dd>'+esc(value)+'</dd></div>';}
  function reportMarkup(){
    const {v,c:recorded,pair}=snapshot();
    const c=state.saleBasis==='target'?{...recorded,confirmed:false}:recorded;
    const delta=pair.key&&Number.isFinite(c.percent)?Math.abs(c.percent):null;
    const net=pair.key&&Number.isFinite(c.net)?c.net:null;
    const saving=net===null?'成本差额待算':net===0?'持平':(net>0?'少花 ':'多花 ')+yuan(Math.abs(net));
    const change=delta===null?'降幅待算':(net<0?'上升 ':net>0?'下降 ':'变动 ')+pct(delta,net);
    const limit=c.scope==='island'?'岛内税负另核':c.scope==='export'?'本路径不适用':c.blocked?'0 元':pair.key&&Number.isFinite(c.duty)?'若享惠，最多 '+yuan(c.duty):'金额待核';
    const missing=[];
    const compareHere=!['export','island'].includes(c.scope);
    if(!c.scope||c.scope==='unknown')missing.push([1,'确认本批销售去向','flow']);
    if(c.scope==='island'&&!state.flowDate)missing.push([1,'补充岛内销售日期','flowDate']);
    if(c.scope==='mainland'&&!c.chainHold){
      const quote=window.HainanVoyageReport.contribution(state,c);
      for(const [key,value] of [['quoteCommonCost',quote.cost],['quoteOrdinaryDuty',quote.duty],...(!quote.blocked?[['quoteReliefCost',quote.fee]]:[])]){
        if(value===null)missing.push([costStep,'补'+orderCostLabels[key],key]);
      }
    }
    for(const k of ['imported','domestic','sale'])if(c.scope!=='export'&&nval(k)===null)missing.push([quotePages[k],'补'+moneyLabels[k]+(k==='domestic'?'（确无采购填 0）':''),k]);
    if(compareHere&&(!state.process||state.process==='unknown'))missing.push([conditionsStep,'补充拟在海南完成的工序','processDetail']);
    if(pair.key&&compareHere&&!c.chainHold){
      const taxKey=pair.key==='island'?'paid':'rate';
      const costKeys=[...(!c.blocked&&!c.lineDuty?.active?[taxKey]:[]),'extra','baseline'];
      if(!c.blocked&&c.lineDuty?.active&&c.lineDuty.error)missing.push([costStep,c.lineDuty.error,'dutyMode']);
      // 此处链接到生产方案比较，不能把它写成本单享惠必须再付的费用。
      const comparisonLabels={extra:pair.key==='mainland'?'海南比内地多花的费用':'申请享惠多花的费用',baseline:pair.base+'整批含税成本'};
      for(const k of costKeys)if(nval(k)===null)missing.push([costStep,'补'+(comparisonLabels[k]||moneyLabels[k]),k]);
      if(c.error&&c.error!==c.lineDuty?.error)missing.push([costStep,'核对费用与含税成本','baseline']);
    }
    const advice=[];
    if(c.blocked&&state.process==='pack')advice.push('按现行税负报价。若企业本就计划在岛内增加加工，请先核对工序和履约成本，再分别试算。');
    else if(c.pass===false)advice.push('在现有售价下，核对实际采购成本及有凭据的自产料件扣除，比较离门槛还有多少。');
    if(!c.blocked&&Number.isFinite(c.duty))advice.push('假设足额享惠，新增加工、物流等费用达到 '+yuan(c.duty)+' 时会抵消基础关税优势。');
    if(state.filingStatus==='no')advice.push('先核对生产主体、拟备案的成品与进口料件，并按主管部门要求办理备案。');
    const sources=(v.sources||[]).map(s=>publicLink(s.url,s.title||'公开来源')).filter(Boolean);
    const interpretation=(c.scope==='island'?islandDateNote():c.scope==='export'?'此票为出口流向，未采用内地销售税负作为比较基准。':c.measureHold||c.error||((!c.blocked&&!c.confirmed)?'按同一售价交付，金额以其余享惠条件均成立作试算。':'按所填工序和成本比较。'));
    const checks=checkRows(v);
    const documents=[];
    for(const k of Object.keys(quotePages)){
      const rows=lineBook()[k],mode=quoteMode(k);
      if(!Array.isArray(rows))continue;
      rows.forEach((row,i)=>{
        if(row.documentVersion!==1||!docs.moved(row))return;
        const use=mode==='lines'?'本次采用':'草稿，本次未采用';
        documents.push('<li>'+esc(moneyLabels[k]+' · '+use+' · 第 '+(i+1)+' 项：'+docs.describe(k,row))+'</li>');
      });
    }
    const documentHtml=documents.length?'<h3>原始报价与折算凭据</h3><ul>'+documents.join('')+'</ul>':'';
    const ctx={state:{...state},view:v,calc:c,pair,moneyLabels,checks,missing,advice,saving,change,limit,documentHtml,chainLink:c.basis?.chain?chainLink():'',
      rate:rateText(c),verdict:judgment(c),tone:verdictTone(c),interpretation,escape:esc,yuan,evidenceHtml:evidenceItems(v),sourcesHtml:sources.join(' '),sourceLinks:v.sources||[],costPage:costStep,conditionsPage:conditionsStep,linkTo:editLink};
    const report=window.HainanVoyageReport;
    return {lead:report.brief(ctx),doc:report.render(ctx)};
  }
  let reportVersion='',quoteVersion='';
  const openSections=new Set(),reportTrials=new Map();
  function report(){
    openSections.clear();reportTrials.clear();
    reportVersion=orders?.reportSnapshot?.(state)?.version||'';
    const {lead,doc}=reportMarkup();
    const brief=lead?'<section data-report-brief aria-label="整批报价核对">'+lead+'</section><div data-step-actions></div>':'';
    return sheet(brief+'<section id="results" aria-label="本票报告">'+doc+'</section>','journey-report');
  }
  function editLink(page,label,key){
    return '<button type="button" class="quiet" data-go="'+page+'" data-target="'+key+'">'+label+' ↗</button>';
  }
  const pages=[bridge,basics,()=>amountPage('imported'),()=>amountPage('domestic'),()=>amountPage('sale'),thresholdPage,
    conditionsPage,costPage,report];
  const assistantStages=['business','company','price','price','price','eligibility','eligibility','cost','report'];
  // 条件核对页上，提示、追问和助手的口径取自正在答的那一项。
  const pageHint=()=>choices[activeCondition()]?.coach||currentStage(state.step)[7];
  const cue=kind=>window.Film?.cue(kind);
  function syncFilm(previous=state.step){
    document.body.style.setProperty('--split',state.split+'%');
    window.Film?.setTradeLane?.(tradeFilm());
    window.Film?.set({step:stages[state.step][1],previous:stages[previous][1],process:state.process||'unknown',split:Number(state.split),route:state.mode,amounts:Object.fromEntries(moneyKeys.map(k=>[k,nval(k)])),net:evidence().calc?.net??null});
  }
  function status(msg){$('notice').textContent=msg;}
  let observedState={...state},syncedState={...state};
  function rememberOrderInputs(){
    const fields={story:'业务描述',...moneyLabels,...orderCostLabels,...publicLabels,flow:'销售去向',flowDate:'业务日期',compareMode:'比较对象',
      supplierName:'海南自产料件的供应商',supplierGoods:'向这家供应商采购的货物',saleBasis:'这次按哪种内销价格算'};
    for(const item of Object.values(choices))fields[item.field]=item.label;
    const examples=chosenExamples();
    for(const [key,field] of Object.entries(fields)){
      if(state[key]===observedState[key]||examples.has(key))continue;
      const choice=Object.values(choices).find(c=>c.field===key);
      const display=raw=>choice?.answers.find(a=>a[0]===raw)?.[1]||
        (key==='flow'?flowNames[raw]:key==='compareMode'?modes[raw]?.title:key==='saleBasis'?({target:'客户目标价',agreed:'实际成交价'})[raw]:'')||raw||'已清空';
      if(companion)window.HainanContinuity?.observe(companion.scope(),{
        scene:'journey',key:String(state.step),label:currentStage(state.step)[0],field,
        kind:(choice||key==='flow'||key==='compareMode'||key==='saleBasis')?'select':'input',
        value:display(state[key]),previous:observedState[key]?display(observedState[key]):'',
        unit:moneyLabels[key]||orderCostLabels[key]?(key==='rate'?'%':'元'):''
      });
    }
    observedState={...state};
  }
  function sync(edited=[],typing=false){
    const fields=Array.isArray(edited)?edited:[];
    const previous=syncedState;
    if(!typing)rememberOrderInputs();
    try{
      if(state.orderId&&state.story.trim()===state.acceptedStory){
        const quotePage=state.step===costStep||state.step===reportStep;
        const price=state.step===costStep?[state.sale,state.saleBasis,nval('sale')]:null;
        const v=orders?.sync(state,previous,fields,quotePage?()=>refreshAutoQuote(state.step===costStep&&fields.length>0):undefined);
        // 输入逐字保存，助手在失焦时只记录一次完整的改动。
        const before=observedState;
        observedState={...state};
        if(typing)for(const k of fields)observedState[k]=before[k];
        if(price)showQuotePreview(fields,v,price[0]!==state.sale||price[1]!==state.saleBasis||price[2]!==nval('sale'));
      }
      syncedState={...state};
    }catch(err){status(err.message||'这次测算没能保存。');}
    save();
  }
  document.addEventListener('hainan-role-sources-ready',()=>{
    if(state.step===reportStep&&$('results'))refreshResearch();
  });
  function refreshResearch(){
    const v=evidence();
    refreshPreviews(v);
    window.HainanTradeLookup?.refresh();
    const researchBox=$('company-research');
    if(researchBox&&!researchBox.contains(document.activeElement)){
      const open=researchBox.querySelector('details')?.open;
      researchBox.innerHTML=companyResearch(v);
      if(open)researchBox.querySelector('details')?.setAttribute('open','');
    }
    const candidateBox=document.querySelector('[data-candidates]');
    if(candidateBox){const k=candidateBox.dataset.candidates;candidateBox.innerHTML=candidate(v,k,k==='company'?'企业':'成品');}
    const active=document.activeElement;
    if($('policy-evidence')&&!$('policy-evidence').contains(active)){
      const wasOpen=$('policy-evidence').querySelector('details')?.open;
      $('policy-evidence').innerHTML=policyBody(v);if(wasOpen)$('policy-evidence').querySelector('details')?.setAttribute('open','');
    }
    for(const box of document.querySelectorAll('[data-condition-source]')){
      if(box.contains(active))continue;
      const open=box.querySelector('details')?.open;
      box.innerHTML=conditionSource(box.dataset.conditionSource,v);
      if(open)box.querySelector('details')?.setAttribute('open','');
    }
    if($('results')&&!$('results').contains(active))replaceReport(false);
  }
  function replaceReport(force){
    const results=$('results'),active=document.activeElement;
    const headings=()=>[...results.querySelectorAll('details')];
    // 贸易措施待核时会暂时收起三个经营试算区。按各自标题找回，不能按旧序号误开别区。
    const title=d=>d.querySelector('summary')?.textContent.trim();
    const trialInputs=()=>[...results.querySelectorAll('[data-report-routes] input')];
    const trialKey=el=>el.getAttributeNames().find(n=>n.startsWith('data-routes-'));
    for(const d of headings())d.open?openSections.add(title(d)):openSections.delete(title(d));
    const focused=headings().find(d=>d.querySelector('summary')===active);
    let selection;
    for(const el of trialInputs()){
      const k=trialKey(el);
      if(!k)continue;
      if(el.value!==el.defaultValue)reportTrials.set(k,el.value);else reportTrials.delete(k);
      if(el===active)selection=[k,el.selectionStart,el.selectionEnd,el.selectionDirection];
    }
    const command=active?.dataset?.reportCommand;
    const {lead,doc}=reportMarkup();
    const brief=$('work').querySelector('[data-report-brief]');
    if(brief&&(force||!brief.contains(active)))brief.innerHTML=lead;
    results.innerHTML=doc;
    // 同号刷新和打印前同步只替换报告正文，不经过整页 draw。
    bindRouteLinks(results);
    headings().forEach(d=>d.open=openSections.has(title(d)));
    let restored=false;
    for(const el of trialInputs()){
      const k=trialKey(el);
      if(reportTrials.has(k)){el.value=reportTrials.get(k);restored=true;}
      if(selection&&selection[0]===k){
        el.focus({preventScroll:true});
        el.setSelectionRange(...selection.slice(1));
      }
    }
    if(restored)window.HainanVoyageRoutes?.refreshTrial?.(results.querySelector('[data-report-routes]'));
    if(command)results.querySelector('[data-report-command="'+command+'"]')?.focus({preventScroll:true});
    else if(focused)headings().find(d=>title(d)===title(focused))?.querySelector('summary')?.focus({preventScroll:true});
  }
  function syncReport(){
    if(state.step!==reportStep||!state.orderId||!$('results')||state.flow==='export')return;
    const snapshot=orders?.reportSnapshot?.(state);
    if(!snapshot||snapshot.version===reportVersion)return;
    // 不调用 draw 或 sync，避免把只读报告的旧值再次保存，或重置助手里的草稿。
    Object.assign(state,snapshot.fresh);
    refreshAutoQuote(false);
    observedState={...state};syncedState={...state};
    replaceReport(true);
    reportVersion=snapshot.version;
    companion?.refresh();
    status('同一编号的资料已更新，参考结论已重新核算。');
  }
  function syncOpenQuote(){
    if(state.step!==costStep||!state.orderId||!$('work').querySelector('[data-quote-summary]'))return;
    const snapshot=orders?.reportSnapshot?.(state);
    if(!snapshot||snapshot.version===quoteVersion||snapshot.fresh.flow!=='mainland')return;
    const work=$('work'),active=document.activeElement;
    const sale=state.sale,basis=state.saleBasis;
    const key=work.contains(active)&&active.dataset.value;
    const editing=key&&active instanceof HTMLInputElement?
      {value:active.value,saved:state[key],range:[active.selectionStart,active.selectionEnd,active.selectionDirection]}:null;
    // 同号专业台可以切换累计或改用多行税额。整套报价字段须同时切换，保留本页草稿和导航。
    Object.assign(state,snapshot.fresh);
    refreshAutoQuote(false);
    observedState={...state};syncedState={...state};
    const view=evidence();
    // 同一累计链的转移价或凭证变化只更新结果，避免打断正在输入的售价。
    if(view.calc?.chainHold&&!work.querySelector('[data-quote-expenses]')){
      showQuotePreview([],view,sale!==state.sale||basis!==state.saleBasis);
      quoteVersion=snapshot.version;
      companion?.refresh();
      status('同一编号的累计资料已更新，已重新核对本批金额。');
      return;
    }
    const markup=costPage();
    const controls=$('controls');
    if(work.contains(controls))work.after(controls);
    const template=document.createElement('template');
    template.innerHTML=markup;
    work.querySelector('.journey-sheet').replaceWith(template.content);
    work.querySelector('[data-step-actions]')?.append(controls);
    const replacement=editing&&[...work.querySelectorAll('input[data-value]')].find(el=>el.dataset.value===key);
    if(replacement&&editing.saved===state[key])replacement.value=editing.value;
    markAmounts();
    if(replacement&&replacement.getClientRects().length){
      replacement.focus({preventScroll:true});
      if(editing.saved===state[key]&&editing.range[0]!=null)replacement.setSelectionRange(...editing.range);
    }
    companion?.refresh();
    status('同一编号的资料已更新，报价按最新记录核对。');
  }
  async function research(force=false){
    if(!orders||!state.acceptedStory||state.acceptedStory!==state.story.trim()||intake.inspect(state.story).kind!=='ready')return;
    queried=publicSignature();
    const run=++researchRun;researchError='';
    try{
      const priorId=state.orderId,openingId=state.openingDraftId;
      const pending=orders.start(state,{force,previousView:syncedState});
      if(!priorId&&state.orderId&&state.orderId!==openingId)companion?.adoptDraft(state.orderId);
      // 新建时先绘制下一步，start 才分配编号。新标签只能依靠链接本身定位这笔业务。
      bindOrderLinks();
      if(state.orderId&&window.HainanOrderNavigation){
        const address=new URL(location.href);
        if(address.searchParams.has('order')||address.searchParams.has('resume')||state.step>0){
          address.searchParams.set('journey','1');address.searchParams.set('order',state.orderId);address.searchParams.delete('resume');
          history.replaceState(history.state,'',address);
        }
      }
      save();refreshResearch();
      await pending;
    }catch(err){if(run===researchRun)researchError=err?.message||'公开资料暂未取回，可以重查。';}
    if(run!==researchRun)return;
    save();refreshResearch();
  }


  
  let radioOpen=false,request=null,seq=0,arriveTimer=0,focusedField='',queried='';
  const publicSignature=()=>JSON.stringify([state.story,state.flow,state.flowDate,...Object.keys(publicLabels).map(k=>state[k])]);
  function prompt(){
    if(publicLabels[focusedField])return '帮我查这票货的'+publicLabels[focusedField]+'线索。';
    if(moneyLabels[focusedField])return moneyLabels[focusedField]+'该从哪张单据取数？';
    if(focusedField==='filingStatus')return '哪些凭证能说明本票已备案？';
    if(focusedField==='compareMode')return '我的情况适合比较哪种方案？';
    return choices[activeCondition()]?.prompt||currentStage(state.step)[8];
  }
  const companion=window.HainanCompanion;
  const sourcesByMode={live:'公开资料解读',partial:'公开资料 · 依据待补',offline:'本页指引',data:'本票已录入',order:'按这批货试算',research:'本票企业公开资料',error:'服务提示'};
  function radio(){
    if(!companion)return;
    companion.refresh();
    const extras=$('companion-extras');
    if(!extras)return;
    if(!$('coach-panel')){
      const node=document.createElement('section');
      node.id='coach-panel';node.setAttribute('aria-label','情景练习');
      extras.append(node);
    }
    coach?.refresh(coachContext().topic);
  }
  function append(q,answer,mode,hasSource=false){
    const links=Array.isArray(hasSource)?hasSource.map(s=>typeof s==='string'?{url:s,title:'查看原文'}:s):hasSource?[{url:source,title:'政策依据'}]:[];
    cue('question');
    return {answer,source:sourcesByMode[mode]||'本页指引',links};
  }
  function title(i){
    const h=$('title');
    const chapter=i===1?String(i)+triageMode()+state.flow+lanePreview():i===reportStep?String(i)+state.flow:String(i);
    if(h.dataset.chapter!==chapter){
      h.dataset.chapter=chapter;
      const [lead,accent,tail]=currentStage(i).slice(2,5);
      h.innerHTML='<span class="lead">'+lead+'</span><strong class="accent">'+Array.from(accent,(g,k)=>'<span class="glyph" style="--i:'+k+'">'+g+'</span>').join('')+'</strong><span class="tail">'+tail+'</span>';
    }
  }
  function animateEntry(){
    const voyage=$('voyage');voyage.classList.remove('arriving');void voyage.offsetHeight;voyage.classList.add('arriving');
    clearTimeout(arriveTimer);arriveTimer=setTimeout(()=>voyage.classList.remove('arriving'),1850);
  }
  function nextStepLabel(i){
    if(i===conditionsStep)return activeCondition()?'稍后补齐，先看报价':'继续看报价';
    if(i===costStep)return '生成这批货的报告';
    if(i!==1)return '下一步';
    if(lanePreview())return canInquireEarly(lanePreview())?'继续测算':'回到本单去向';
    if(triageMode()==='procurement-company')return '继续核对实际业务';
    if(state.flow==='export')return '看本单出海报告';
    return {pack:'按正常关税算报价',process:'工序待核，先试算',producer:'继续试算',detail:'继续试算'}[triageMode()]||'下一步';
  }

  function selectedHomeExample(){
    const story=state.story.trim();
    return !state.assessLeadId && story.startsWith('模拟询单｜') && (
      state.exampleDone==='1'&&story===state.acceptedStory || Boolean(window.HainanRoleJourney?.referenceFor(story))
    );
  }
  function homeActions(){
    if(selectedHomeExample())return action('routes','比较示例路线 →','next')+'<button class="quiet" type="submit" form="story-form" data-action="next">逐项核对示例关税 →</button>';
    if(state.assessLeadId)return action('routes','比较这笔采购的路线 →','next')+'<button class="quiet" type="submit" form="story-form" data-action="next">填写供货安排 →</button>';
    const {line,flow}=lineContext();
    const name=line==='export'?(flow==='export'?'查看本单出海路线':'进入出口准备'):line==='import'?(flow==='mainland'?'比较两地加工成本':'进入进口准备'):flow==='island'?'核对岛内销售':'继续核对本单去向';
    const other=line==='export'?'逐项核对发运资料':line==='import'?(flow==='mainland'?'询价比价或逐项核对':'逐项核对进口业务'):'逐项填写本单';
    return '<button class="next" type="button" data-action="routes">'+name+' →</button><button class="quiet" type="submit" form="story-form" data-action="next">'+other+' →</button>';
  }

  function draw(previous=state.step,arrive=false,preview=false){
    const i=state.step,stage=currentStage(i);
    // 刷新、按单恢复和路线直接进报告都可能跳过报价页。只核对有自动标记的栏。
    if((i===costStep||i===reportStep)&&refreshAutoQuote(false))sync();
    document.body.dataset.step=String(stage[1]);document.body.dataset.page=String(i);
    document.body.dataset.helpStage=i===1?({process:'process',pack:'process',detail:'process',producer:'company',destination:state.flow==='island'?'flowDate':'flow'})[triageMode()]:'';
    document.body.dataset.stage=stage[0];
    $('intro').textContent=stage[5];title(i);
    // 出口只走业务、去向和报告。保留真实页号，切回内销可接续原单。
    const exportSteps=state.flow==='export'&&[1,reportStep].includes(i);
    $('progress').innerHTML=stages.map(([label],k)=>'<button type="button" data-step="'+k+'" '+(exportSteps&&k>1&&k<reportStep?'hidden ':'')+(k===i?'disabled aria-current="step"':k>state.furthest?'disabled':'')+'><span>'+String(exportSteps&&k===reportStep?3:k+1).padStart(2,'0')+'</span> '+(k===1||k===reportStep?currentStage(k)[0]:label)+'</button>').join('');
    if($('work').contains($('controls')))$('work').after($('controls'));
    // 模拟单提示和核对清单使用同一份结果，包括专业台已确认的备案和贸易措施。
    const conditionView=i===conditionsStep?evidence():null;
    const rows=conditionView&&checkRows(conditionView);
    $('work').innerHTML=pages[i](conditionView,rows);markCondition();markAmounts();
    $('work').querySelector('[data-step-actions]')?.append($('controls'));
    if(quoteKey())window.HainanDocumentSteps?.mount($('work').querySelector('[data-document-editor]'),state.orderId,quoteKey());
    if(i===0)fitStoryField();
    window.HainanTradeLookup?.mount($('work'),i,state.orderId,(target=i)=>orders?.lookupGoods(state,target)||{});
    const shortcutReport=i===reportStep&&state.triageShortcut==='normal'&&state.process==='pack'&&state.flow==='mainland';
    const next=i===0?homeActions():i===reportStep?(exportSteps?'<a class="next" href="routes.html">查看本单出海路线，算报价和交期 →</a>':shortcutReport?'':action('workorder',state.exampleKeys?'打开实单工作台 →':'查看测算明细 →','next')):action('next',nextStepLabel(i)+' →','next');
    const companyLink=i&&state.procurementStage==='entered'?action('procurement-company','修改我的公司与交付','quiet'):'';
    $('controls').innerHTML=(i?action('back','← 上一步','back'):'')+next+companyLink;
    documentExit(quoteKey());
    if(i===0)updateHomeLines();
    window.HainanRoleJourney?.mount($('work'), state, applyIllustration, selectExample, rows?.filter(row=>!skipsRegime(row.rule)));
    window.HainanLeads?.mount($('work'), state, sync);
    const newOrder=document.querySelector('[data-new-order]');
    if(newOrder)newOrder.hidden=!(state.orderId||state.openingDraftId||state.story.trim());
    radio();syncFilm(previous);if(!preview)save();status('');
    bindOrderLinks();
    try{if(!preview && (i || intake.inspect(state.story).kind==='ready'))orders?.checkpoint?.(state,stage[0]);}catch{status('本机暂时无法保存这一步的进度。');}
    if(arrive){animateEntry();$('title').focus({preventScroll:true});window.scrollTo({top:0,behavior:'instant'});}
    // A jewelry display cabinet or a stone-cutting machine is an equipment order.
    // Test the finished product first; use the description only until it is supplied.
    const productDescription=String(state.product||state.acceptedStory||state.story||'')
      .replace(/(?:珠宝|首饰|玉石|宝石)(?:加工|生产|检测|切割|镶嵌|销售|零售|展示|包装|收纳|展览)*(?:设备|机器|机械|机床|仪器|展柜|货柜|柜|盒|箱|展架)/g,'')
      .replace(/(?:不是|并非|不做|不生产)(?:珠宝|首饰|戒指|项链|耳环|手镯|吊坠|宝石|翡翠|金托|配石)/g,'');
    window.dispatchEvent(new CustomEvent('hainan:journey-render',{detail:{
      jewelryOrder:/珠宝|首饰|戒指|项链|耳环|手镯|吊坠|宝石|翡翠|金托|配石/.test(productDescription)
    }}));
  }
  // 重画当前页，用户展开的说明保持展开。
  function redraw(){
    const mark=d=>(d.closest('[data-condition-row]')?.dataset.conditionRow||'')+'|'+(d.querySelector('summary')?.textContent||'');
    const opened=new Set([...$('work').querySelectorAll('details[open]')].map(mark));
    draw();
    for(const d of $('work').querySelectorAll('details'))if(opened.has(mark(d)))d.open=true;
  }
  function backStep(){
    if(state.step===reportStep&&state.flow==='export')return 1;
    return state.step===costStep&&state.triageShortcut==='normal'&&state.process==='pack'&&state.flow==='mainland'?1:state.step-1;
  }
  async function startFromHome(preferRoutes){
    if(state.step!==0)return;
    const entry=state, story=state.story.trim();
    if(story.startsWith('模拟询单｜')&&!state.assessLeadId){
      if(state.exampleDone==='1'&&story===state.acceptedStory){if(preferRoutes)compareRoutes();else navigate(1);return;}
      const cases=window.HainanRoleJourney;
      if(cases){
        try{await cases.load();}
        catch{
          if(state===entry&&state.step===0&&state.story.trim()===story)status('案例数据暂时未载入，再点一次可重试。');
          return;
        }
        if(state!==entry||state.step!==0||state.story.trim()!==story)return;
        const role=cases.referenceFor(story);
        if(role){
          if(state.orderId&&story===state.acceptedStory)ensureExample();
          else if(!selectExample(role))return;
          if(preferRoutes)compareRoutes();else navigate(1);
          return;
        }
      }
    }
    const {line,flow}=lineContext();
    if(preferRoutes&&(state.assessLeadId||line&&line===flowLine(flow)))compareRoutes();else navigate(1);
  }
  // 先比路线：照常提交业务描述、建立这笔业务，再打开路线比较。被打断的公开核查，回到主线时会自动补做。
  function compareRoutes(){
    if(state.step!==0)return;
    // 这笔业务已经建好时直接去路线页，不动它在关税测算里填到哪一步；新写的描述先照常接受、建单。
    const known=()=>Boolean(state.orderId)&&state.story.trim()===state.acceptedStory;
    if(!known()){navigate(1);if(state.step===0)return;}
    if(known())location.assign(routesUrl());
    else status('这笔业务暂时未能保存。请核对本机存储后重试，或从业务描述逐项填写。');
  }
  const acceptedOrder=()=>state.acceptedStory&&state.story.trim()===state.acceptedStory?state.orderId:'';
  const pendingStory=()=>Boolean(state.step===0&&state.orderId&&state.acceptedStory&&!state.assessLeadId&&!acceptedOrder());
  const routesUrl=()=>acceptedOrder()?'routes.html?order='+encodeURIComponent(state.orderId):
    pendingStory()?'routes.html?resume=draft':'routes.html';
  function bindOrderLinks(){
    bindRouteLinks(document);
    if(!window.HainanOrderNavigation)return;
    const id=acceptedOrder();
    const ordersLink=document.querySelector('.ship-orders');
    const journeyLink=document.querySelector('.voyage-lines a[href*="journey"]');
    if(ordersLink)ordersLink.href=HainanOrderNavigation.deskUrl('orders',id);
    if(journeyLink)journeyLink.href=HainanOrderNavigation.journeyUrl(id);
  }
  function bindRouteLinks(root){
    const url=routesUrl();
    for(const link of root.querySelectorAll('a[href^="routes.html"]'))link.setAttribute('href',url);
  }
  // 从路线比较回来：先套用那边改过的金额，按要求停在条件核对。
  function takeRouteHandoff(){
    const handoff=window.HainanRouteHandoff;
    if(!handoff||!state.orderId||state.story.trim()!==state.acceptedStory)return;
    let store;try{store=localStorage;}catch{return;}
    const pending=handoff.takePending(store,state.orderId);
    const target=handoff.takeGoto(store,state.orderId);
    if(!pending&&!target)return;
    orders.restore(state,{routeReturn:true});
    const flow=evidence().flow||state.flow;
    const outside=handoff.outsideMainland(flow);
    if(pending&&!outside){
      state=handoff.applyPending(state,pending,{mode:window.HainanGuide?.suggestCompareMode(state.story)||'',flow});
      // 路线页按常用假设填的“每批多花的钱”，在报价页标明是假设。
      if(pending.assumed?.includes('extra')&&state.extra===pending.values.extra)state.quotePrefilled=[...new Set([...state.quotePrefilled.split(',').filter(Boolean),'extra'])].join(',');
      sync();
    }
    if(outside&&target==='report'){
      state.step=reportStep;state.furthest=Math.max(state.furthest,reportStep);save();
    }else if(target&&!outside&&!state.triageShortcut){
      // 销售去向还没答就先回第二页补上，不跳过它直接核对条件；条件都符合时去看参考结论。
      const page=!salesFlow()?1:target==='report'?reportStep:conditionsStep;
      state.step=page;state.furthest=Math.max(state.furthest,page);save();
    }
  }
  // 进报价页时，能算出来的先带出来，都可以改：比较对象按“拟在海南设厂，与内地生产比较”；
  // 基础进口关税＝进口料件×税率；享惠另需的费用沿用“海南比内地多花的费用”。
  function prefillQuote(){
    if(salesFlow()!=='mainland')return;
    if(!comparison().key)state.compareMode='mainland';
    refreshAutoQuote(true);
  }
  function refreshAutoQuote(allowNew,v=evidence()){
    if(salesFlow(v)!=='mainland'||v.calc?.chainHold)return false;
    const examples=exampleStory()?new Set():chosenExamples(), mainland=comparison(v).key==='mainland';
    const imported=nval('imported'), extra=nval('extra');
    const lines=v.calc?.lineDuty;
    const duty=lines?.active?lines.duty:imported===null?null:window.HainanGuide.dutyExposure({mode:'rate',value:imported,rate:state.rate});
    const estimates={
      quoteOrdinaryDuty:duty!==null&&mainland&&!examples.has('imported')&&(lines?.active||state.dutyMode!=='lines'&&!examples.has('rate'))?String(duty):null,
      quoteReliefCost:extra!==null&&extra>=0&&mainland&&!examples.has('extra')?String(extra):null
    };
    return orders.refreshQuoteEstimates(state,estimates,allowNew);
  }
  function showQuotePreview(edited=[],v,priceRestored=false){
    const box=document.querySelector('[data-quote-summary]');
    if(!box)return;
    if(priceRestored)document.querySelector('[data-quote-price]').innerHTML=quoteSaleField();
    else if(edited.includes('sale')){
      const summary=document.querySelector('.quote-sale > summary');
      if(summary)summary.textContent=quoteSaleHeading();
    }
    for(const key of [...Object.keys(orderCostLabels),'rate','extra']){
      if(edited.includes(key))continue;
      const field=document.querySelector('[data-value="'+key+'"]');
      if(field&&field.value!==state[key]){
        // 金额支持“2.7万”等输入。在编辑框内保留当前写法，失焦后沿用原有格式化。
        if(field===document.activeElement&&key!=='rate'&&insight.amountText(field.value,{negative:key==='extra'})===state[key])continue;
        field.value=state[key];
        if(key==='rate'){markRate(field);continue;}
        field.setCustomValidity(insight.amountText(field.value,{negative:key==='extra'})===null?amountMessage(key):'');
        document.querySelector('[data-readback="'+key+'"]').textContent=insight.amountReading(nval(key)??NaN);
      }
    }
    document.querySelector('[data-quote-estimates]').innerHTML=v?.calc?.chainHold?'':quoteEstimateNote();
    // 更新报价时保留生成报告按钮及其焦点，朗读顺序与页面一致。
    const parts=window.HainanVoyageReport.contributionParts(state,(v||evidence()).calc||{},yuan);
    box.querySelector('[data-quote-figures]').innerHTML=parts.metrics;
    box.querySelector('[data-quote-notes]').innerHTML=parts.notes;
  }
  window.HainanClassroomOrder={...window.HainanClassroomOrder,reviewCurrent(){
    const orderId=state.orderId;
    if(!orderId||state.story.trim()!==state.acceptedStory)return {
      emptyLabel:'回到我的业务描述',open(){if(state.step!==0)navigate(0);$('story')?.focus();}
    };
    return {open(target){
      if(state.orderId!==orderId)return;
      navigate(target.step,false,true);
      if(state.step!==target.step)return;
      const k=target.field;
      if(Object.hasOwn(choices,k)){
        focusCondition(k);
        $('work').querySelector('[data-condition-row="'+k+'"] summary,[data-condition-row="'+k+'"] button')?.focus();
      }else if(k){
        const field=k==='dutyMode'?$('work').querySelector('[data-duty-mode]'):
          k==='compareMode'?$('work').querySelector('[data-compare-mode]'):
          $('work').querySelector('[data-value="'+CSS.escape(k)+'"],[data-public="'+CSS.escape(k)+'"]');
        revealQuoteField(field);
        field?.focus();
      }else $('title')?.focus();
    }};
  }};
  function navigate(i,keepObservation=false,fromLesson=false){
    if(!Number.isInteger(i)||i<0||i>=stages.length||i===state.step)return;
    const previous=state.step;
    if(previous===1&&i===2&&lanePreview()){
      state.browseLine='';state.skipLineSuggestion=true;draw(previous,true);return;
    }
    if(!fromLesson&&previous===1&&i===2&&triageMode()==='procurement-company'){
      const invalid=$('work').querySelector('[data-proc-company-field]:invalid');
      if(invalid){invalid.reportValidity();return;}
      const target=Number(state.procurementStage.split(':')[1])||1;
      state.procurementStage='entered';state.step=target;sync();draw(previous,true);
      if(queried!==publicSignature())research();
      return;
    }
    if(!fromLesson&&previous===1&&i===2){
      if(state.flow==='export'){state.triageShortcut='export';i=reportStep;}
      else if(triageMode()==='pack'){state.triageShortcut='normal';i=costStep;}
      else if(triageMode()==='process'&&!state.process)state.process='unknown';
    }
    if(i>previous){
      if(previous===0){
        const check=intake.inspect(state.story);
        if(check.kind!=='ready'){
          state.intakePrompted=true;updateStoryFeedback(check);save();$('story')?.focus();return;
        }
      }
      const invalid=$('work').querySelector('input:invalid');
      if(invalid){revealQuoteField(invalid);invalid.reportValidity();return;}
    }
    if(request){request.controller.abort();request=null;}
    let submitted=false;
    if(previous===0&&i>0){
      const story=state.story.trim();
      const boundAssessment=Boolean(state.assessLeadId);
      if(state.assessLeadId&&state.orderId&&!state.openingDraftId){
        if(i===1)i=orders.assessmentResumePage(state);
        orders.updateAssessmentStory(state,true);
      }else if(state.acceptedStory&&state.acceptedStory!==story && intake.inspect(state.acceptedStory).kind==='ready'){
        ++researchRun;researchError='';
        state={...defaults,story,browseLine:state.browseLine,openingDraftId:state.openingDraftId};observedState={...defaults};syncedState={...defaults};editTriageProcess=false;supplierPending?.abort();supplierLookup=null;i=1;
      }
      submitted=!state.orderId||state.acceptedStory!==story;
      if(submitted && state.orderId && state.acceptedStory)orders?.correctOpening?.(state);
      state.intakePrompted=false;
      state.story=story;state.acceptedStory=story;
      if(state.assessLeadId||new URL(location.href).searchParams.has('assessLead')){
        state.assessLeadId='';
        const address=new URL(location.href);
        address.searchParams.delete('assessLead');
        if(address.hash==='#story')address.hash='';
        history.replaceState(history.state,'',address);
      }
      if(!boundAssessment)window.HainanOpportunity?.accept(state);
      if(submitted){
        if(!state.product)state.product=window.HainanGuide.intakeProduct(story);
        if(!state.flow)state.flow=intake.recommendLine(story).flow;
        const opening=window.HainanGuide.intakeQuote(story);
        for(const [key,value] of Object.entries(opening.amounts)){
          if(state[key])continue;
          state[key]=value;
          if(key==='sale'&&opening.saleBasis==='agreed'&&!quoteMode('sale'))state.saleBasis='agreed';
        }
        ensureExample();
      }
    }
    focusedField='';conditionFocus='';if(!keepObservation)coach?.reset();
    if(i===costStep&&!fromLesson)prefillQuote();
    sync();
    state.step=i;state.furthest=Math.max(i,state.furthest);draw(previous,true);
    if(previous===0&&i===1&&triageMode()==='procurement-company')$('work').querySelector('[data-proc-company-field="bidder"]')?.focus({preventScroll:true});
    if(keepObservation&&coach?.note)status(coach.note);
    const v=evidence();
    if(submitted||queried!==publicSignature()||v.status==='stale'||((i===conditionsStep||i===reportStep)&&(!state.orderId||v.status==='idle')))research();
  }
  // Only the explicit role-play choice may supply example amounts on the current page.
  function applyIllustration(values){
    const quote=quoteKey();
    const allowed=quote?[quote]:state.step===costStep?(comparison().key==='island'?['paid','extra','baseline']:comparison().key==='mainland'?['extra','baseline']:[]):[];
    const examples=chosenExamples();
    let changed=false;
    for(const field of allowed){
      if(!Object.hasOwn(values||{},field)||String(state[field]??'').trim())continue;
      const raw=String(values[field]).trim();
      if(!/^-?\d{1,12}(?:\.\d{1,2})?$/.test(raw)||(field!=='extra'&&Number(raw)<0))continue;
      if(quote&&orders?.quoteStatus?.(state,field)?.pending)continue;
      state[field]=raw;
      if(quote)setQuoteMode(field,'total');
      examples.add(field);
      changed=true;
    }
    if(changed){state.exampleKeys=[...examples].join(',');sync();draw();}
    return changed;
  }
  // 选了现成示例：开始时把整套示例数带入还空着的栏，每一页都能直接下一步。带入的金额都标成示例，结论只算“按试算数”。
  function applyExample(role,s=state){
    if(!role)return;
    const values=window.HainanRoleJourney?.presetValues?.(role)||{};
    const examples=chosenExamples(s),auto=new Set(s.quotePrefilled.split(',').filter(Boolean)),done=new Set(s.quoteAutoDone.split(','));
    for(const [k,v] of Object.entries(values)){
      if(!Object.hasOwn(defaults,k)||k==='saleBasis'||String(s[k]??'').trim())continue;
      if(Object.hasOwn(orderCostLabels,k)&&done.has(k))continue;
      if(['imported','domestic','sale'].includes(k)){
        if(orders?.quoteStatus?.(s,k)?.pending)continue;
        setQuoteMode(k,'total',s);
        if(k==='sale')s.saleBasis=values.saleBasis||s.saleBasis;
      }
      s[k]=v;
      if(moneyKeys.includes(k))examples.add(k);
      // 示例可能晚于用户输入载入。只标记这次由示例实际写入的报价。
      if(values.compareMode==='mainland'&&['quoteOrdinaryDuty','quoteReliefCost'].includes(k))auto.add(k);
    }
    s.exampleKeys=[...examples].join(',');
    s.quotePrefilled=[...auto].join(',');
  }
  function selectExample(role){
    if(state.step!==0||!role?.story)return false;
    const story='模拟询单｜'+role.story;
    if(state.story===story&&state.acceptedStory===story&&state.exampleDone==='1')return true;
    const preset={...defaults,story,acceptedStory:story,exampleDone:'1'};
    applyExample(role,preset);
    let result;
    try{result=orders.enterExample(state,preset);}
    catch(error){status(error.message);return false;}
    if(!state.orderId&&!state.openingDraftId&&result.from)companion?.adoptDraft(result.from,true);
    const address=new URL(location.href);
    const from=exampleStory()&&state.story===state.acceptedStory?address.searchParams.get('fromOrder'):result.from;
    state=result.state;observedState={...state};syncedState={...state};
    ++researchRun;researchError='';queried='';
    request?.controller.abort();request=null;coach?.reset();
    editTriageProcess=false;supplierPending?.abort();supplierLookup=null;quoteFocus=null;
    focusedField='';conditionFocus='';
    for(const key of ['assessLead','fromOrder','procurement','resume','journey','cases'])address.searchParams.delete(key);
    address.searchParams.set('order',state.orderId);
    if(from)address.searchParams.set('fromOrder',from);
    if(address.hash==='#story')address.hash='';
    history.replaceState(history.state,'',address);
    showReturnOrder(from);
    draw();
    return true;
  }
  function exampleStory(){return String(state.acceptedStory||state.story||'').startsWith('模拟询单｜');}
  // 示例的整套数只带入一次。示例清单是异步载入的：开始得太快时先记下，清单到了再补上。
  function ensureExample(){
    if(state.exampleDone==='1'||!exampleStory())return false;
    const role=window.HainanRoleJourney?.referenceFor(state.acceptedStory);
    if(!role){state.exampleDone='wait';return false;}
    applyExample(role);state.exampleDone='1';
    return true;
  }
  document.addEventListener('hainan-role-sources-ready',()=>{
    if(state.step===0&&selectedHomeExample())$('controls').innerHTML=homeActions();
    if(state.exampleDone==='wait'&&state.step>0&&ensureExample()){sync();draw();}
  });
  function writeLocal(values,quoteMode='total'){
    const previousExtra=nval('extra');
    for(const [k,v] of Object.entries(values)){
      state[k]=String(v);
      orders.noteQuoteEdit(state,k);
      if(['sale','domestic','imported'].includes(k)){setQuoteMode(k,quoteMode);refreshQuoteWarning(k);}
      const input=document.querySelector('[data-value="'+k+'"],[data-public="'+k+'"]');
      if(input)input.value=state[k];
    }
    clearExamples(Object.keys(values));sync(Object.keys(values));cue('record');
    if('product' in values||'material' in values||'publicSpec' in values)window.HainanTradeLookup?.refresh();
    if('extra' in values)noteCostChange(previousExtra);
  }
  function selectProcess(value){
    if(!['make','pack','unknown'].includes(value))return;
    const previous=state.process;state.process=value;state.triageDetail='';
    if(value!=='pack')state.triageShortcut='';
    for(const b of document.querySelectorAll('[data-process]'))b.setAttribute('aria-pressed',String(b.dataset.process===value));
    sync();if(state.step===conditionsStep)redraw();cue('pick');
    if(previous!==value)noteProcessChange(value);
  }
  function setTriageAnswer(value){
    editTriageProcess=false;
    if(value==='make'){
      state.triageDetail='requested';state.triageShortcut='';state.process='unknown';
      sync();cue('pick');
    }else selectProcess(value);
    draw();
  }


  const packOnly=/^(?:在海南|我们|我司|这批货|本批|本票|本单)?(?:仅|只)(?:做|是)?(?:换包装|贴标|贴标签)(?:[、，和及同时也]*(?:换包装|贴标|贴标签))*[。！!]?$/u;
  const filingReply=/^(?:本票|本批|本单|这批货)?(已|未|尚未)(?:纳入)?备案[。！!]?$/u;
  const isQuestion=/[？?]|是否|怎么|如何|为什么|多少钱|能否|能不能|要不要|假如|假设|如果|举例|帮我查|请查|帮我找/;
  const privateInput=/(?:人民币|美元|欧元|￥|¥)\s*[\d〇零一二两三四五六七八九十]|[\d一二两三四五六七八九十百千]+(?:\.\d+)?\s*(?:万元?|亿元?|元|块钱)|\d[\d,.]*\s*块|(?:[〇零一二两三四五六七八九壹贰叁肆伍陆柒捌玖]+[十百千万亿拾佰仟]|十)[〇零一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟]*[多余来几]?\s*块|(?:报价|成本|进口件|料件|卖价|售价|货款|成交价|采购价)\s*(?:约|为|是)?\s*\d|[\w.+-]+@[\w.-]+|1[3-9]\d{9}|合同(?:号|编号)|银行账号|身份证/;
  function domesticGuard(replacingDocument=false){
    if(!state.orderId||state.story.trim()!==state.acceptedStory)return '请先打开要填写的那笔测算。';
    if(evidence().detailedMaterials?.domestic)return '本单已有境内料件明细，合计随明细更新。请到测算明细核对原记录。';
    // A different tab may have adopted a document since this form was opened.
    const latest=orders.restore({...state});
    for(const s of [state,latest]){
      const mode=quoteMode('domestic',s);
      if(mode==='unknown')return '境内采购价格还没定。请先在境内采购页点“继续填写这笔金额”。';
      if((mode&&mode!=='total')||replacingDocument&&lineBook(s).domestic?.length)
        return '境内采购已有单据或明细，请在原单据核对。要改用未税合计，请先点“直接填人民币合计”。这次保留原记录。';
    }
    if(latest.domestic!==state.domestic)return '这笔境内采购刚有变化，请刷新后核对最新记录。';
    return '';
  }
  const priceReply=(answer,saved=false)=>({answer,mode:saved?'data':'offline'});
  function sameOrderFields(order,keys){
    const saved=order?.voyage;
    if(!saved||order.id!==state.orderId||state.story.trim()!==state.acceptedStory||saved.story!==state.acceptedStory)return false;
    const latest=orders.restore({...saved,orderId:order.id});
    return keys.every(k=>String(latest[k]??'')===String(state[k]??'')&&
      (k!=='sale'||latest.saleBasis===state.saleBasis)&&
      quoteMode(k,latest)===quoteMode(k)&&JSON.stringify(lineBook(latest)[k])===JSON.stringify(lineBook()[k]));
  }
  function reviewOrder(keys,lines,commit,checkIdentity=false){
    const prepare=window.HainanPageActions?.prepareEdit;
    if(!prepare)return '没有载入修改确认，请在金额页核对后填写。';
    const page=state.step;
    return prepare(lines,commit,order=>page===state.step&&sameOrderFields(order,keys),checkIdentity);
  }
  function reviewProcess(question){
    const edit=window.HainanOrderContext?.processEdit?.(question,state);
    if(!edit)return null;
    if(!edit.value)return edit.text;
    if(evidence().processLocked)return '这批货的工序已有核对凭据。可以打开测算明细，把实际工序和原记录对照一下。';
    const label=value=>choices.process.answers.find(item=>item[0]===value)?.[1]||'未填写';
    if(edit.value===state.process)return '本票工序已是“'+label(edit.value)+'”，没有修改。';
    return reviewOrder(['process','processDetail'],['加工工序：'+label(state.process)+' → '+label(edit.value)],()=>{
      if(state.step===1&&state.flow==='mainland'){
        setTriageAnswer(edit.value);
        if(edit.value==='make')return '记下了，还有其他加工。请写一下工厂实际会做的工序，我会放进本次测算。';
      }else{
        selectProcess(edit.value);
        if(state.step===1)draw();else if(state.step===reportStep)redraw();
      }
      return edit.text;
    });
  }
  function reviewTotals(values,commit){
    if(Object.hasOwn(values,'rate')&&evidence().calc?.lineDuty?.desk)return '本单按专业台进口料件分项计税。请在专业台核对各行税率。';
    const keys=Object.keys(values), format=(k,n)=>String(n??'').trim()===''?'空白':k==='rate'?tariffPct(Number(n)):yuan(Number(n));
    for(const k of keys){
      if(evidence().detailedMaterials?.[k]||quoteMode(k)&&quoteMode(k)!=='total')
        return moneyLabels[k]+'有明细或待核对的金额，请先在原金额页核对。';
    }
    return reviewOrder(keys,keys.map(k=>moneyLabels[k]+'：'+format(k,state[k])+' → '+format(k,values[k])),commit);
  }
  function reviewDescription(values){
    const keys=Object.keys(values).filter(k=>values[k]!==state[k]);
    if(!keys.length)return '这几项与本单一致，没有改动。';
    if(keys.some(k=>values[k].length>(['processDetail','publicSpec'].includes(k)?200:90)))return '内容太长，请在各栏分别填写。';
    const review=orders.identityReview(state,keys);
    if(review?.message)return review.message;
    if(review&&keys.some(k=>!values[k].trim()))return '本单已有核对依据，请直接填写更正后的名称。另一笔业务可以新算一批货。';
    const changes=keys.map(k=>publicLabels[k]+' '+(state[k]||'空白')+' → '+values[k]);
    return reviewOrder(keys,changes,()=>{
      writeLocal(Object.fromEntries(keys.map(k=>[k,values[k]])));
      refreshResearch();
      return '已更新本单的'+changes.join('、')+'。';
    },!!review);
  }
  function recordDomesticDocument(input){
    const blocked=domesticGuard(true);
    if(blocked)return priceReply(blocked);
    if(state.domestic&&!input.replace)return priceReply('本单已有境内采购合计。要换成这张单据，请明确说“改为”，或点“我有单据总价”核对。');
    const row={...docs.empty(),documentTotal:input.documentTotal,taxBasis:'gross',taxRate:input.taxRate,
      freightStatus:'included',insuranceStatus:'included',independentTotal:state.domestic};
    const result=orders.quoteLines('domestic',[row]);
    if(result.message)return priceReply(result.message);
    const before=state.domestic?yuan(Number(state.domestic)):'空白';
    return priceReply(reviewOrder(['domestic'],['境内采购未税合计：'+before+' → '+yuan(result.total),
      '采用含税单据 '+yuan(Number(row.documentTotal))+'，税率 '+row.taxRate+'%，运保费已含。'],
      ()=>saveDomesticDocument(row,result).answer));
  }
  function saveDomesticDocument(row,result){
    state.lineDrafts=JSON.stringify({...lineBook(),domestic:[row]});
    writeLocal({domestic:result.total.toFixed(2)},'lines');
    redraw();
    const saved=orders.restore({...state,domestic:'',lineDrafts:'{}',quoteModes:'{}'});
    if(quoteMode('domestic',saved)!=='lines'||orders.quoteStatus(saved,'domestic').total!==result.total||
       JSON.stringify(lineBook(saved).domestic)!==JSON.stringify([row]))
      return priceReply('未能核实境内采购的保存结果，请刷新核对单据。');
    return priceReply('已按境内采购单据填写。含税总价 '+yuan(Number(row.documentTotal))+'，增值税率 '+row.taxRate+'%，运费和保险费已含。计入本批的不含税金额为 '+yuan(result.total)+'。',true);
  }
  function recordPrices(q){
    const quote=!!quoteKey(), p=comparison().key;
    const keys=quote?['imported','sale','domestic']:p==='island'?['paid','extra','baseline']:['rate','extra','baseline'];
    const moneyText=window.HainanBatchMoney;
    const reason=moneyText.entryIssue(q);
    if(reason)return priceReply(reason);
    if(/美元|欧元|美金/.test(q))return priceReply('请提供这票货换算后整批人民币金额。');
    let txt=q;
    const lower=!quote&&/(?:成本|费用)减少|(?:额外|新增)(?:费用|成本)?\s*(?:为|是)?\s*[负−-]/.test(q);
    if(lower)txt=q.replace(/(?:成本|费用)减少|(?:额外|新增)(?:费用|成本)?\s*(?:为|是)?\s*[负−-]/,'额外成本');
    const parsed=parsePrices(txt);
    if(lower&&parsed.extra!=null)parsed.extra=String(-Number(parsed.extra));
    const rate=txt.match(/(?:税率\s*(?:是|为)?\s*|^)(\d+(?:\.\d+)?)\s*[%％]/);
    if(rate)parsed.rate=rate[1];
    const values=Object.fromEntries(keys.filter(k=>parsed[k]!=null).map(k=>[k,parsed[k]]));
    if(!Object.keys(values).length&&/^(?:大概|大约|约)?\s*[负−-]?\s*(?:[\d,，.]+\s*[万亿]?|[零一二两三四五六七八九十百千万亿]+)\s*元?[。！]?$/u.test(moneyText.normalize(q))){
      const target=keys.includes(focusedField)?focusedField:quote?quoteKey():'';
      if(!target)return priceReply('请带上金额的名称，例如“新增费用三千元”。');
      if(target==='rate')return priceReply('税率请带百分号，例如“税率 4%”。');
      const negative=/^[负−-]/.test(q), amount=parsePrices('进口件'+q.replace(/^[负−-]/,'')).imported;
      if(amount==null||negative&&target!=='extra')return priceReply('请写明整批人民币金额，费用减少可以填负数。');
      values[target]=String(Number(amount)*(negative?-1:1));
    }
    if(!Object.keys(values).length)return null;
    if(Object.hasOwn(values,'domestic')){
      const blocked=domesticGuard();
      if(blocked)return priceReply(blocked);
    }
    if(Object.hasOwn(values,'rate')&&window.HainanBatchMoney.tariffMicros(values.rate)===null)return priceReply(rateMessage);
    const savePrices=()=>{
      writeLocal(values);
      return '已填入'+Object.entries(values).map(([k,n])=>moneyLabels[k]+' '+(k==='rate'?tariffPct(Number(n)):yuan(Number(n)))).join('、')+'。';
    };
    return priceReply(reviewTotals(values,savePrices));
  }
  function selectFromMessage(q){
    if(state.step!==conditionsStep)return null;
    const text=q.trim().replace(/[。！!]$/,'');
    const filing=filingReply.exec(text);
    const read=key=>{
      const c=choices[key];if(!c||skipsRegime(key))return '';
      if(filing)return key!=='filing'?'':filing[1]==='已'?'yes':'no';
      const yes=/^(是|是的|符合)$/.test(text),no=/^(否|不是|不符合)$/.test(text);
      return c.answers.find(([,label])=>label===text)?.[0]||(/^(不清楚|不了解|不确定|不知道)$/.test(text)?'unknown':
        ['legal','industry','filing'].includes(key)?(yes?'yes':no?'no':''):
        key==='process'&&/^(仅|只)(?:更换|换)?(?:包装|贴标|贴标签)$/.test(text)?'pack':
        key==='exceptions'&&text==='不涉及'?'clear':'');
    };
    // 先按正在答的那一项理解（“是”“不确定”这类通用回答都记到那里）；那一项用不上，再看是否只有一项有这个选项。
    const active=activeCondition();
    const named=Object.keys(choices).filter(name=>read(name)&&choices[name].answers.some(([,label])=>label===text));
    const key=filing?'filing':read(active)?active:named.length===1?named[0]:'',c=choices[key],value=key?read(key):'';
    if(!value)return null;
    if(key==='filing'&&evidence().filingLocked)return '这批货已有复核记录，请核对相应的备案凭证。';
    if(key==='process'&&evidence().processLocked)return '本批已有工序复核记录，请在测算明细中核对。';
    const previous=state[c.field],label=v=>c.answers.find(a=>a[0]===v)?.[1]||'未填写';
    if(previous===value)return c.label+'已是“'+label(value)+'”，没有改动。';
    return reviewOrder([c.field],[c.label+' '+label(previous)+' → '+label(value)],()=>{
      state[c.field]=value;
      if(key==='process'){state.triageDetail='';if(value!=='pack')state.triageShortcut='';}
      conditionFocus='';sync([c.field]);redraw();
      if(key==='process')noteProcessChange(value);
      return '“'+c.label+'”已记下你的回答：“'+label(value)+'”。'+(value==='unknown'?'结论书会列出这项缺口。':'按企业自述记录。');
    });
  }
  function localEntry(q){
    if(isQuestion.test(q))return null;
    const selection=selectFromMessage(q);if(selection)return priceReply(selection);
    const page=state.step;
    // 先区分完整的单项品名和金额，禁止从牌号或规格中截取金额。
    const describeItem=/^(?:本批|整批)?(?:进口料件|原料|进口零件)(?:品名|名称)?(?:是|为)\s*([^，,；;。]+?)[。！!]?$/u;
    const parts=q.split(/[，,；;。]/).map(s=>s.trim()).filter(Boolean);
    const item=parts.map(part=>describeItem.exec(part)).find(Boolean);
    if(item){
      const price=window.HainanPageActions?.materialPrice(item[1]);
      if(price?.issue)return price.issue;
      if(!price){
        if(page!==2)return '请到进口料件页核对品名。未修改金额。';
        const origin=parts.map(part=>/^(?:原产地|原产国)(?:是|为)\s*([\p{L}· ]{2,35})$/u.exec(part)).find(Boolean);
        if(parts.length!==(origin?2:1)||/^\d+(?:\.\d+)?\s*(?:千克|公斤|件|吨|套|箱|克)$/u.test(item[1]))
          return '请把料件品名和整批金额分开填写，原产地可随品名一起核对。没有改动本单。';
        return priceReply(reviewDescription({material:item[1].trim(),...(origin?{origin:origin[1].trim()}:{})}));
      }
    }
    if(quoteKey()||page===costStep){const entered=recordPrices(q);if(entered)return entered;}
    if(privateInput.test(q))return null;
    if((page===1&&['process','detail'].includes(triageMode()))||page===conditionsStep){
      const detail=intake.statedProcessDetail(q);
      if(detail){
        if(evidence().processLocked)return '工序已有核对记录，请在测算明细中核对。';
        return priceReply(reviewDescription({processDetail:detail}));
      }
    }
    if(page===conditionsStep&&packOnly.test(q)){
      if(evidence().processLocked)return '本批已有工序复核记录，请在测算明细中核对。';
      return priceReply(reviewOrder(['process','processDetail'],['工序 '+(state.processDetail||'未说明')+' → '+q,'本单按仅简单处理核对。'],()=>{
        selectProcess('pack');writeLocal({processDetail:q});return '已记录仅换包装或贴标，报告将按这项工序判断。';
      }));
    }
    const named=[
      ['company',/^(?:生产企业(?:是|为)|公司(?:是|叫)|我们(?:是|叫)|我是)(.{2,85})$/u],['product',/^(?:成品|最终产品|内销产品)(?:是|为|叫)(.+)$/u]
    ];
    const patterns=page===1?named:page===2?[['material',/^(?:进口料件|原料|进口零件)(?:是|为)(.+)$/u],['origin',/^(?:原产地|原产国)(?:是|为)(.+)$/u]]:
      page===conditionsStep?[...named,['publicSpec',/^(?:规格|用途)(?:是|为)(.+)$/u]]:[];
    const values={};
    for(const part of q.split(/[，,；;。]/).map(s=>s.trim()).filter(Boolean)){
      const match=patterns.find(([,re])=>re.test(part));
      if(match){
        const value=match[0]==='product'?window.HainanGuide.intakeProduct(q):part.match(match[1])[1].trim();
        if(value)values[match[0]]=value;
      }
      else if((page===1||page===conditionsStep)&&/^.{2,45}(?:有限公司|集团|工厂)$/.test(part))values.company=part;
    }
    if(Object.keys(values).length){
      return priceReply(reviewDescription(values));
    }
    return null;
  }
  // 金额与政策同问时只在副本试算，不把问句前半段当成填写指令。
  function priceQuestion(q){
    if(![2,3,4,costStep].includes(state.step)||!isQuestion.test(q)||/如果|假[如设]|比方|举例|例如|比如|假定|要是|可能|大概在|不确定|没有|并非|不是|(?:到|至|~|～|—)\s*[\d零一二两三四五六七八九十]/.test(q))return null;
    const parts=q.split(/(?<!\d)[,，]|[,，](?!\d)|[。；;]/u).map(s=>s.trim()).filter(Boolean);
    if(parts.length<2)return null;
    const question=parts.pop();
    if(!isQuestion.test(question)||!parts.every(s=>/^(?:整批进口|进口(?:件|料件|零件)?|境内采购|境内料件|内销|整批卖|卖价|售价|新增成本|额外成本|实缴|已缴|税率|现行整批)/.test(s)&&!/[不没？?]|是否|怎么|能否|上下|左右到/.test(s)))return null;
    // A final question may still qualify the preceding price (“含13%增值税怎么换算？”).
    if(window.HainanBatchMoney.taxIncluded(question))return null;
    return Object.values(parsePrices(parts.join('，'))).some(value=>value!=null);
  }
  const pastBenefitKinds=['past_shipment','past_benefit','past_admission'];
  function asksAboutThisShipment(q){
    if(/进口环节增值税|消费税|所得税|出口退税|另一家|别的公司|同行的|举例|公式|如何计算|怎么算|计算方法/.test(q))return false;
    return /(?:能不能|可不可以|能否|是否|可否|会不会|能|可以|能够)(?:申请|享受|享用)?(?:加工增值)?(?:减免(?:(?:进口)?关税)?|免(?:征)?(?:进口)?(?:关税|税)?|享惠|关税减免|申请)(?:资格)?(?:呢|么|吗|[？?。！!，,]|$)/.test(q)||
      /(?:申请|申报|享惠|免税|减免)(?:这项优惠|这个优惠)?(?:到底)?(?:有戏|有希望|有机会|可行)(?:吗|么|呢|[？?]|$)/.test(q);
  }
  function refersToOrder(q,v){
    if(/我们|我司|我厂|咱们|本(?:票|批|单|企业|公司)|这(?:一)?(?:票|批|单)|这款|这个项目/.test(q))return true;
    if([state.company,v.company,state.product,v.product].some(x=>x&&q.includes(x)))return true;
    return /^(?:那|那么|所以|请问|到底|现在|最终|这次|这样|到底)*\s*(?:能|可|是否|会不会|申请|申报|免税|享惠|减免)/.test(q);
  }
  const publicName=s=>String(s||'').normalize('NFKC').replace(/\s+/g,'');
  function currentEnterpriseFacts(v){
    const company=state.company||v.company||v.researchCompany;
    const match=!!company&&!!v.researchCompany&&publicName(v.researchCompany)===publicName(company);
    const publicRows=(v.items||[]).filter(r=>r.label==='公开调查'&&r.sourceUrl&&r.value);
    const rows=publicRows.filter(r=>{
      if(!company)return false;
      if(publicName(r.findingEntity)===publicName(company))return true;
      if(!match)return false;
      if(!r.findingEntity)return r.value.includes(company);
      if(/(?:有限公司|股份公司|集团公司|合作社|合伙企业)$/.test(company))return false;
      // The back end resolves documented aliases; a different legal name cannot be substituted here.
      return r.findingEntity.includes(company)||[r.excerpt,...(v.sources||[]).map(x=>x.detail)].some(text=>
        String(text||'').includes(r.findingEntity)&&['以下简称','简称','公司简称','证券简称'].some(mark=>
          String(text).replace(/[“”「」"（(：:\s]/g,'').includes(mark+company)));
    });
    // An aggregate or ambiguous name can yield several companies. Never merge their facts.
    const entities=new Set(rows.map(r=>r.findingEntity).filter(Boolean));
    const scoped=entities.size>1?rows.filter(r=>publicName(r.findingEntity)===publicName(company)):rows;
    return {rows:scoped,match};
  }
  function enterpriseAdvice(v){
    if(v.producerRole&&!v.producerRole.company)return {text:v.producerRole.message,links:[]};
    const {rows,match}=currentEnterpriseFacts(v),product=state.product||v.product;
    const historyRows=rows.filter(r=>pastBenefitKinds.includes(r.findingKind));
    const history=historyRows.find(r=>r.findingProduct===product)||historyRows.find(r=>r.findingProduct)||historyRows[0];
    const medical=rows.find(r=>r.findingKind?.startsWith('medical_')&&publicName(r.findingProduct)===publicName(product));
    const quality=rows.find(r=>r.findingKind?.startsWith('quality_')&&publicName(r.findingProduct)===publicName(product));
    const catalog=rows.filter(r=>['product_registration','product_inspection','product_activity'].includes(r.findingKind));
    const item=medical||quality||catalog.find(r=>r.findingProduct===product)||catalog[0];
    const used=[history,item].filter(Boolean);
    if(!used.length&&rows.length)used.push(rows[0]);
    if(!used.length)return {text:match&&v.companyMessage&&!v.items?.some(r=>r.label==='公开调查')?v.companyMessage:
      v.status==='pending'?'正在核对生产企业的公开原文。':(state.company||v.company?'还没有查到能对应这家生产企业的公开原文。':'还缺实际生产企业全称，暂时无法对应企业公开记录。'),links:[]};
    const statements=used.map(r=>r===quality&&v.qualityMessage?v.qualityMessage:
      (r.findingFreshness&&r.findingFreshness!=='live'?'此前留存的记录：':'')+r.value.replace(/[。；]+$/,'')+'。');
    if(medical)statements.push(medical.basis);
    if(item===quality&&quality&&!v.qualityMessage)statements.push(quality.basis);
    if(product){
      const same=used.find(r=>r.findingProduct===product);
      const different=used.find(r=>r.findingProduct&&r.findingProduct!==product);
      const bothNamed=same&&different&&same.value.includes(product)&&different.value.includes(different.findingProduct);
      if(different)statements.push(bothNamed?'两份原文所列商品不同。':(different===history?'历史享惠':'产品')+'原文列的是“'+different.findingProduct+'”，本票填的是“'+product+'”。');
      if(same)statements.push(bothNamed?'本票品名与产品记录相同，仍须核对本批海关备案。':(same===history?'历史业务':'产品记录')+'的原文列名与本票“'+product+'”相同，仍要比对型号、进口用料和备案清单。');
      else statements.push('这些记录还不能确认本票“'+product+'”在加工增值备案范围内。');
    }
    if(!product)statements.push('填入本票成品名称后，才能比对公开记录里的货物。');
    return {text:statements.join(''),links:used.map(r=>({url:r.sourceUrl,title:r.sourceTitle}))};
  }
  const blockedAdvice={
    legal:'本票所填生产企业不具备海南独立法人条件。先确认或设立实际承担加工的海南法人。',
    industry:'本项目填为不属于鼓励类。请按具体产品、用途与实际生产项目找适用目录条目。',
    filing:'本票填为尚未备案。请让关务核对主体、成品、进口料件和工艺清单，办理所需备案后再申报。',
    process:'本票只做微小加工，按当前工序无法享惠。若计划在海南增加实际生产环节，请凭工艺流程和真实成本重新测算。',
    exceptions:'本票填有尚未排除的特殊贸易措施。请按受影响料件及成品的税号、原产地与日期核对措施和排除凭证。',
    regime:'本票所填进口料件已全部完税，这部分没有尚待减免的进口关税。先与进口税单逐项对账。'
  };
  const nextChecks={
    filing:'让关务在备案清单核对本票成品、进口料件和工艺',process:'请生产负责人列出在海南实际完成的工序',
    legal:'核对实际生产企业的海南登记及独立法人身份',industry:'按该产品用途核对鼓励类项目条目',
    exceptions:'用税号、原产地和申报日期筛查四类措施',regime:'按进口报关单核对保税、零关税或完税状态'
  };
  function describedRoute(){
    if(state.flow||/不(?:再|会|在|做|打算|考虑|计划)?(?:在)?(?:海南|海口|三亚|洋浦|内销|销往|卖到)|改(?:在|到|成)|另一批|转口|转运|出口|岛内销售|或者|还是/.test(state.story))return '';
    const factory=/(?:在|到)(海南|海口|三亚|洋浦|儋州|文昌|琼海|万宁|澄迈|定安)(?:市|县|港|工厂|厂区)?(?:进行|负责)?(?:加工|组装|装配|制造|生产|制作|焙炒|精炼)/.exec(state.story);
    const market=/(?:销往|卖到|卖往|售往|销至|内销到)(内地|中国内地|大陆|北京|天津|上海|重庆|广州|深圳|佛山|杭州|宁波|南京|苏州|成都|武汉|长沙|青岛|厦门|福州|西安|郑州|沈阳|昆明|广东|浙江|江苏|四川|山东)/.exec(state.story);
    return factory&&market?'按你的描述，拟在'+factory[1]+'加工后卖到'+market[1]+'，属于这里测算的内地销售路径。':'';
  }
  function thisShipmentAdvice(v,q){
    const c=v.calc||{},facts=enterpriseAdvice(v);
    const links=[...facts.links,{url:source,title:'加工增值免关税征管办法'}];
    const inapp=['export','transit','island'].includes(c.scope);
    const activeChecks=checkRows(v).slice(0,Object.keys(choices).length);
    const blockers=Object.keys(choices).filter((_,i)=>activeChecks[i].fail);
    const missing=['imported','domestic','sale'].filter(k=>nval(k)===null);
    let result='', threshold='';
    if(inapp)result=c.reason||'这次填的销售去向不属于海南加工后进入内地的路径。';
    else if(nval('imported')===0)result='本票进口料件填了 0 元。若确无进口料件，本项没有可减免的料件关税；若有免费供料，请先核定其进口计税价格。';
    else if(blockers.length)result='按已填条件，这票目前不能按加工增值免进口关税。'+blockers.map(k=>k==='exceptions'&&measureNote(v)?measureNote(v):blockedAdvice[k]).join('');
    else if(v.measureReview?.conflict)result=measureNote(v);
    else if(c.pass===false)result='按当前报价，这票尚未达到免进口关税的加工增值门槛。';
    else if(c.blocked)result=c.reason||'这批货有不符合的条件，请对照已保存的办理凭据核实。';
    else if(c.confirmed&&!state.exampleKeys&&!exampleStory())result=judgment(c);
    else if(c.pass===true)result=c.scope==='mainland'&&!c.reason?'这票已过增值率门槛，可以继续核办免进口关税。':'这票已过增值率门槛，是否能免进口关税还取决于本票其他条件。';
    else result='根据你目前填写的信息，还不能确定这批货能否免进口关税。';
    if(!inapp&&nval('imported')!==0){
      if(c.quoteIssues?.length)threshold=c.quoteIssues.map(x=>x.message).join(' ');
      else if(Number.isFinite(c.rate)){
        threshold=(chosenExamples().has('sale')?'按模拟售价试算，':state.exampleKeys?'部分项目用模拟值试算，':'按本票金额，')+'加工增值率'+rateText(c)+'。';
        if(c.pass===false&&Number.isFinite(c.gapCost))threshold+='客户成交价不变，计入料件成本至少还要降低 '+yuan(c.gapCost)+'。';
      }else if(missing.length)threshold='先补'+missing.map(k=>moneyLabels[k]).join('、')+'，才能判断是否达到 30%。';
    }
    let next='';
    if(!inapp&&!blockers.length&&!c.blocked&&!c.confirmed&&nval('imported')!==0){
      if(c.reason&&!c.quoteIssues?.length)next=c.reason.includes('需确认这票货经海南加工后销往内地')?(describedRoute()||c.reason):c.reason;
      const gaps=Object.keys(nextChecks).filter(k=>activeChecks[Object.keys(choices).indexOf(k)].unknown).slice(0,2);
      if(gaps.length)next+='下一步：'+gaps.map(k=>nextChecks[k]).join('，并')+'。';
    }
    if(!inapp&&/多少|能省|节省|成本/.test(q)&&Number.isFinite(c.net)&&!state.exampleKeys){
      const saving=c.net===0?'整批成本持平':('整批'+(c.net>0?'少花 ':'多花 ')+yuan(Math.abs(c.net)));
      next+=(c.blocked?'按已填不符条件及费用，':c.confirmed?'按当前记录与所填费用，':'若其余享惠条件满足，按已填成本，')+saving+(Number.isFinite(c.percent)?'，成本'+(c.net===0?'变动 ':c.net>0?'下降 ':'上升 ')+pct(c.percent,c.net):'')+'。';
    }
    return {text:[result,threshold,facts.text,next].filter(Boolean).join(' '),links};
  }
  async function ask(q,{signal,history=[],decision,fieldHelp=false}={}){
    q=q.trim();if(!q)return;
    if(request){request.controller.abort();request=null;}
    if(pendingStory())return append(q,'新描述还未提交。请先继续另建一单，或撤销修改回到原单，再核对这笔业务。');
    const earlyProcess=triageReply(q);
    if(earlyProcess&&!evidence().processLocked){
      setTriageAnswer(earlyProcess);
      return append(q,earlyProcess==='pack'?'记下了，你在海南只做简单处理。这批货按正常关税报价，接着填客户想出的价格就行。':earlyProcess==='make'?'还做哪几步？可以写“工序是……”，我会记到这次测算里。':'工序先留待确认，你可以继续试算。','order',earlyProcess==='pack'?[{url:processArticle,title:'第 158 号公告第十一条'}]:[]);
    }
    const transit=window.HainanTransitAdvice?.answer(q,state,history);
    if(transit)return transit;
    const context=window.HainanOrderContext;
    if(!asksAboutThisShipment(q) && /^(?:那|那么|所以|回到)?\s*(?:换成|放到|换到|套在)?\s*(?:我(?:们)?|咱们|本)(?:的)?(?:这|那|这一|自己这)?(?:一)?(?:批|票|单|笔|家)(?:货|产品|料件|订单|业务|公司|企业)?(?:到底|又|能怎么办|怎么样|怎么算|怎么判断|如何|呢|呐|呀|吗|能免吗|能免税吗|能免关税吗)*[？?。！!\s]*$/.test(q)){
      if(!state.orderId)return append(q,'先在业务描述里写下你准备进口什么、在海南做什么、最后卖到哪里，我就能按你这批货的情况判断。','order');
      const actual=snapshot().c, previous=history.at(-1);
      const known=['imported','domestic','sale'].filter(k=>nval(k)!==null).map(k=>moneyLabels[k]+' '+yuan(nval(k)));
      const missing=['imported','domestic','sale'].filter(k=>nval(k)===null);
      const teaching=previous&&(previous.scene==='classroom'||String(previous.key).startsWith('practice'));
      const prefix=(teaching?'刚才课堂里的金额属于练习。':'')+'回到'+(state.product?'你这批'+state.product:'你这批货')+'。';
      const amount=known.length?'本单已填'+known.join('、')+'。':'本单还没有录入整批金额。';
      const next=missing.length?'要算这批的加工增值率，还需要'+missing.map(k=>moneyLabels[k]).join('和')+'。':'按现有金额，加工增值率为'+rateText(actual)+'。';
      return append(q,prefix+'\n\n'+amount+next+'\n\n'+judgment(actual),'order');
    }
    const processEdit=reviewProcess(q);
    if(processEdit)return append(q,processEdit,'order');
    const trialPrice=priceQuestion(q);
    const localFirst=trialPrice||context?.isScenario?.(q)||context?.hasItemRates?.(q);
    const purchase=!localFirst&&quoteKey()==='domestic'&&window.HainanBatchMoney.domesticDocument(q);
    if(purchase){
      const result=recordDomesticDocument(purchase);
      return append(q,result.answer,result.mode);
    }
    const moneyEdit=!localFirst&&/(?:改|换|调|设|写|填)[成为到入]/.test(q)&&/(?:进口|采购|料件|内销|售价|费用)/.test(q);
    const editIssue=!localFirst&&(context?.editIssue?.(q,state)||moneyEdit&&window.HainanBatchMoney.entryIssue(q));
    if(editIssue)return append(q,editIssue,'order');
    const edit=!localFirst&&context?.edit(q,state);
    if(edit&&Object.keys(edit).length){
      if(Object.hasOwn(edit,'domestic')){
        const blocked=domesticGuard();
        if(blocked)return append(q,blocked,'order');
      }
      const proposal=reviewTotals(edit,()=>{
        writeLocal(edit);
        if(state.step===5)$('work').innerHTML=thresholdPage();
        refreshResearch();
        return '已更新本票：'+Object.entries(edit).map(([k,v])=>moneyLabels[k]+' '+yuan(Number(v))).join('、')+'。';
      });
      return append(q,proposal,'order');
    }
    const reply=(answer,mode,sources)=>append(q,answer,mode,sources);
    const v=evidence();
    const simpleEligibility=asksAboutThisShipment(q)&&(!localFirst||/会不会/.test(q)&&!/假[如设定]|如果|要是|变成|改[为成]|调[至到]|的话|若/.test(q));
    if(simpleEligibility&&refersToOrder(q,v)){
      if(!state.orderId||state.story.trim()!==state.acceptedStory){return reply('先在首页写下这笔业务，按回车开始。','order');}
      const named=/(?:生产主体|生产企业|我们|我司|我)(?:改为|换成|是|叫|为)\s*[“「"]?([\u3400-\u9fffA-Za-z0-9（）()·]{2,65}?(?:有限责任公司|股份有限公司|有限公司|集团公司|合作社))/.exec(q);
      if(named&&![state.company,v.company,v.researchCompany].includes(named[1])){
        return reply('你提到的生产主体是“'+named[1]+'”。先到“卖到哪里”这一步核对企业名称，也可以用这家企业另算一批货。','order');
      }
      const answer=thisShipmentAdvice(v,q);
      return reply(answer.text,'order',answer.links);
    }
    const local=!localFirst&&localEntry(q);
    if(local)return typeof local==='string'?reply(local,'data'):reply(local.answer,local.mode);
    const thisCompany=/我们|我司|本(?:企业|公司|票|单)|这(?:家|个)(?:公司|企业|厂家)/.test(q)||v.company&&q.includes(v.company);
    if(/药监|械注准|医疗器械注册|注册证|注销过|产品注册/.test(q)&&
       (thisCompany||refersToOrder(q,v)||/这(?:个|款)(?:器械|产品)/.test(q))){
      if(v.producerRole&&!v.producerRole.company){return reply(v.producerRole.message,'order');}
      const product=state.product||v.product,company=state.company||v.company||v.researchCompany;
      const matched=currentEnterpriseFacts(v).rows.filter(r=>r.findingKind?.startsWith('medical_')&&publicName(r.findingProduct)===publicName(product));
      const generic=publicName(q).replace(publicName(company),'').replace(publicName(product),'')
        .replace(/请问|帮我|核对|查看|查一下|查到|看看|查询|我们|本票|我司|公司|这个|这款|本单|该|这批|有无|是否|有没有|有|产品|医疗器械|器械|药监|注册证书|注册证号|注册证|注销|注册|证号|公开|记录|原文|公告|目前|现在|有效|能否|怎样|状态|情况|什么|多少|了|过|的|吗|呢|是|还|在|已|[,，。？?\s]/g,'');
      if(matched.length&&!generic){
        const found=matched[0];
        return reply(found.value+'。'+found.basis,'research',matched.slice(0,3).map(r=>({url:r.sourceUrl,title:r.sourceTitle})));
      }
      if(!generic&&!matched.length&&v.producerRole?.company){
        return reply('本票生产企业是「'+v.producerRole.company+'」。现有原文中尚未取得该企业与「'+product+'」对应的药监注册或注销记录。请按该厂全称、成品名和证号核对。','research');
      }
    }
    const sampleQuestion=/抽查|抽检/.test(q)||(/(?:历史|曾经|过去|以前|有没有|有无).{0,6}不合格(?:记录|项目)/.test(q)&&v.qualityStatus);
    if(sampleQuestion&&!/检疫|备案申请|海关抽/.test(q)){
      if(v.producerRole&&!v.producerRole.company){return reply(v.producerRole.message,'order');}
      const product=state.product||v.product,company=state.company||v.company||v.researchCompany;
      const query=publicName(q).replace(publicName(company),'').replace(publicName(product),'');
      const model=/(?:规格型号|规格|型号|尺码)(?:是|为|:)?([A-Za-z0-9][A-Za-z0-9._/-]{0,47})/.exec(query);
      const remainder=(model?query.replace(model[0],''):query)
        .replace(/请问|帮我|查一下|能查到|查到|我们|本次|本票|我司|我厂|这个|这家公司|这款|本单|该|这批|有无|是否|有没有|有|产品|质量|监督|抽查|抽检|被检|生产企业|标称|生产者|受检|主体|公司|企业|公开|记录|原文|公告|目前|历史|以前|过去|之前|曾经|发现|样品|不合格|合格|结果|情况|项目|什么|怎么样|怎样|如何|哪些|过|的|吗|呢|是|还|在|谁|了|[,，。？?\s]/g,'');
      if(remainder){
        return reply('我用你填写的生产企业和成品全称查了已收录的质量抽查表。要查其他企业、产品或批次，请先核对名称和公告原表。','order');
      }
      const rows=currentEnterpriseFacts(v).rows.filter(r=>r.findingKind?.startsWith('quality_')&&
        publicName(r.findingEntity)===publicName(company)&&publicName(r.findingProduct)===publicName(product));
      if(model){
        const exact=rows.filter(r=>r.findingModel&&publicName(r.findingModel)===model[1]);
        if(!exact.length){return reply('在这批货查到的公开记录里，没有找到型号正好是「'+model[1]+'」的样品。可在规格栏核实该型号后重新查询。','research');}
        return reply(exact.slice(0,4).map(r=>r.value).join('；')+'。这些记录对应所列样品及所检项目，本批关税资格仍需单独核对。','research',
          [...new Map(exact.map(row=>[row.sourceUrl,{url:row.sourceUrl,title:row.sourceTitle}])).values()].slice(0,4));
      }
      if(rows.length){
        const found=rows[0];
        return reply(v.qualityMessage||found.value+'。'+found.basis,'research',
          [...new Map(rows.map(row=>[row.sourceUrl,{url:row.sourceUrl,title:row.sourceTitle}])).values()].slice(0,4));
      }
      return reply(v.qualityStatus==='unavailable'?'质量抽查资料库暂不可用，请稍后重新核查。':
        (v.qualityStatus==='no_exact_record'?'本次已收录范围没有匹配当前标称生产企业和品名的抽查记录。缺少记录不能判断样品是否合格。':'请先核对本单生产企业和成品全称，再查对应的抽查公告。'),'research');
    }
    const historyQuestion=/(?:以前|曾(?:经)?|历史|以往|之前|过往).{0,12}(?:享惠|免税|免关税|减免)|(?:享惠|减免|免过关税).{0,5}(?:过|案例|先例|记录)/.test(q);
    if(thisCompany&&v.companyMessage&&(historyQuestion||/(?:企业|公司|我们|我司).{0,18}公开(?:情况|资料|证据|信息|记录)/.test(q))){
      const facts=(v.items||[]).filter(row=>row.label==='公开调查');
      const historic=facts.filter(row=>pastBenefitKinds.includes(row.findingKind));
      const selected=historyQuestion&&historic.length?historic:facts;
      const message=historyQuestion&&!historic.length&&facts.length?'本次未取得该企业历史享惠的原文。'+v.companyMessage:v.companyMessage;
      return reply(message,'research',selected.slice(0,3).map(row=>({url:row.sourceUrl,title:row.sourceTitle})));
    }
    const orderReply=window.HainanOrderContext?.answer(trialPrice?'假设'+q:q,{state,calc:snapshot().c,compareMode:comparison().key,
      lastQuestion:history.filter(turn=>turn.scene==='journey'&&/^\d+$/.test(turn.key)).at(-1)?.question,focusedAmount:quoteKey(),
      trial:changes=>{const trial={...state,...changes},flags=JSON.parse(state.quoteModes||'{}');for(const k of ['imported','domestic','sale'])if(k in changes)flags[k]='total';trial.quoteModes=JSON.stringify(flags);return orders.view(trial).calc;},judgment,fields:choices,conditionsPage:conditionsStep});
    if(orderReply){
      const result=reply(orderReply.text,'order',orderReply.sources);
      if(orderReply.coach&&coach){coach.observe(orderReply.coach.topic,'这批货 · '+(orderReply.coach.topic==='cost'?'成本比较':orderReply.coach.topic==='process'?'最新工序选择':'辅料案例'),orderReply.coach.outcome);}
      radio();return result;
    }
    if(decision?.localOnly||privateInput.test(q)){
      const ambiguous=[2,3,4,costStep].includes(state.step)&&/假[如设]|如果|举例|比如|不是|不确定|(?:到|至|~|～|—)\s*[\d零一二两三四五六七八九十]/.test(q);
      return reply(ambiguous?'这段金额涉及假设、否定或区间。要写入本票，请说一个确定值或明确采用的估计值，例如“本批进口料件四十万”。':'金额和私人信息保存在本机。可以改问公开政策、归类或填法。','offline');
    }
    if(!orders){return reply('暂时无法连接公开问答。'+pageHint(),'offline');}
    const i=state.step,id=++seq,controller=new AbortController();
    request={id,scene:i,controller};cue('transmit');
    const cancel=()=>controller.abort();
    if(signal?.aborted)cancel();else signal?.addEventListener('abort',cancel,{once:true});
    const timer=setTimeout(()=>controller.abort(),90000);
    try{
      const topic=choices[activeCondition()];
      const x=await orders.ask({scene:i,stage:topic?.stage||(i===1&&['process','pack','detail'].includes(triageMode())?'process':assistantStages[i]),field:fieldNames[focusedField]||topic?.path||currentStage(i)[6],question:q,state,signal:controller.signal,fieldHelp});
      if(request?.id!==id||state.step!==i)return;
      request=null;
      return reply(x.answer||'本次未取得答复，可以重试。',x.mode||'partial',x.sources);
    }catch(error){
      if(signal?.aborted)throw error;
      return reply('这次没有取到在线答复。'+pageHint(),'offline');
    }finally{if(request?.id===id)request=null;signal?.removeEventListener('abort',cancel);clearTimeout(timer);}
  }


  let extraBeforeEdit=null;
  window.addEventListener('hainan:field-help',e=>{
    if(Object.hasOwn(fieldNames,e.detail?.field)) focusedField=e.detail.field;
    if(state.step===conditionsStep)focusCondition(e.detail?.field);
  });
  document.addEventListener('focusin',e=>{
    const t=e.target;
    // 在某一行里填补充说明或展开依据，就是在答这一项。
    // 键盘移到某一行的按钮，或在行里填写、展开，就是在答这一项。鼠标按下不算：等点击生效再换行。
    const inRow=t.closest('[data-condition-row]')?.dataset.conditionRow;
    if(inRow&&(t.matches('input, summary')||t.matches(':focus-visible')))focusCondition(inRow);
    if(t.dataset.quoteLabel)observeQuoteField(t);
    const key=t.dataset.public||t.dataset.value||(t.hasAttribute('data-filing-status')?'filingStatus':t.hasAttribute('data-compare-mode')?'compareMode':t.dataset.process?'processDetail':'');
    if(key==='extra')extraBeforeEdit=nval('extra');
    if(key&&key!==focusedField){
      focusedField=key;
      companion?.refresh();
    }
  });
  // 正在改名时只让草稿留在输入框。用户选定同一批货之前，不写入进度或交给查证。
  const identityField=t=>state.orderId&&['product','material','origin','company'].includes(t.dataset.public);
  function finishIdentity(input,review){
    const key=input.dataset.public,next=input.value.trim(),before=state[key];
    input.value=before;
    if(next===before)return;
    if(review.message||!next){
      status(review.message||'这项已有核对依据。请直接填写更正后的名称，或新算一批货。');return;
    }
    const dialog=document.createElement('dialog');
    dialog.dataset.identityReview='';dialog.dataset.companionExclude='';
    dialog.setAttribute('aria-labelledby','identity-title');
    dialog.innerHTML='<h2 id="identity-title">这还是同一批货吗？</h2><p></p>';
    dialog.querySelector('p').textContent=publicLabels[key]+' '+before+' → '+next;
    const action=document.createElement('button'),cancel=document.createElement('button');
    action.type=cancel.type='button';
    action.dataset.identityConfirm='';action.textContent='确认更正';
    cancel.dataset.identityCancel='';cancel.textContent='保留原记录';
    window.HainanPageActions.identityOptions(dialog,action);
    dialog.append(cancel,action);
    cancel.onclick=()=>dialog.close();
    action.onclick=()=>{
      if(action.disabled)return;
      dialog.close();
      const current=orders.identityReview(state,[key]);
      if(!input.isConnected||before!==state[key]||JSON.stringify(current?.order)!==JSON.stringify(review.order)){
        status('本单资料已变化，未保存更正。请重新打开核对。');return;
      }
      writeLocal({[key]:next});refreshResearch();
      status('已按同批更正保存。请按本批实际资料核对申报。');
    };
    dialog.addEventListener('close',()=>{dialog.remove();if(input.isConnected)input.focus({preventScroll:true});},{once:true});
    document.body.append(dialog);dialog.showModal();cancel.focus({preventScroll:true});
  }
  document.addEventListener('input',e=>{
    const t=e.target;
    if(identityField(t))return;
    if(t.hasAttribute('data-proc-company-field')){
      const field=t.dataset.procCompanyField;
      const order=window.HainanOpportunity.current();
      if(!order||!['bidder','destination','revenue'].includes(field))return;
      if(field==='revenue'&&state.saleBasis==='target'&&(!state.sale||state.sale===String(order.quote.revenue??''))){
        state.sale=orders.targetBid(t.value,order.quote);
      }
      (field==='revenue'?order.quote:order.checks)[field]=t.value;
      state.procurement=JSON.stringify(order);
      sync();return;
    }
    if(t.id==='coach-fee'||t.id==='coach-process'){coach?.rememberInput(t);return;}
    if(t.id==='story'){
      if(state.orderId&&state.story.trim()===state.acceptedStory&&t.value.trim()!==state.acceptedStory)state.browseLine='';
      const previousOrder=acceptedOrder();
      state.story=t.value;
      if(previousOrder!==acceptedOrder()){bindOrderLinks();companion?.refresh();}
      fitStoryField();
      state.skipLineSuggestion=false;updateHomeLines();
      const newOrder=document.querySelector('[data-new-order]');
      if(newOrder)newOrder.hidden=!(state.orderId||state.openingDraftId||state.story.trim());
      if(state.intakePrompted)updateStoryFeedback(intake.inspect(t.value));
      if(state.assessLeadId&&state.orderId&&!state.openingDraftId)orders.updateAssessmentStory(state);
      save();return;
    }
    if(t.dataset.shipmentNote&&['exportPort','exportMemo'].includes(t.dataset.shipmentNote)){
      state[t.dataset.shipmentNote]=t.value;sync();return;
    }
    if(t.dataset.trialRange){updateTrial(t.closest('[data-trial]'));return;}
    if(['supplierName','supplierGoods'].includes(t.dataset.supplierField)){
      state[t.dataset.supplierField]=t.value;supplierPending?.abort();supplierLookup=null;refreshSupplierMessage();save();return;
    }
    if(t.dataset.dutyField){
      const rows=dutyRows(),i=Number(t.dataset.dutyIndex);if(!rows[i])return;
      rows[i][t.dataset.dutyField]=t.value;state.dutyRows=JSON.stringify(rows);sync();
      const name=t.closest('[data-duty-row]')?.querySelector('[data-duty-name]');
      if(name&&t.dataset.dutyField==='name')name.textContent=t.value;
      const hint=document.querySelector('[data-duty-status]');if(hint)hint.textContent=dutyStatus();return;
    }
    if(t.dataset.lineField){
      const k=t.dataset.lineKey, rows=currentLines(k), i=Number(t.dataset.lineNum);
      if(t.dataset.quoteLabel){if(t.tagName!=='SELECT'){editDocumentValue(k,i,t.dataset.lineField,t.value);observeQuoteField(t);}return;}
      if(rows[i]){rows[i][t.dataset.lineField]=t.value;rememberLines(k,rows);}return;
    }
    if(t.hasAttribute('data-flow-date')){state.flowDate=t.value;save();return;}
    const key=t.dataset.public||t.dataset.value;
    const quoteCost=Object.hasOwn(orderCostLabels,key);
    if(!Object.hasOwn(publicLabels,key)&&!moneyKeys.includes(key)&&!quoteCost)return;
    if(key==='sale'&&!state.saleBasis&&!String(state.sale||'').trim())state.saleBasis='target';
    if(t.hasAttribute('data-amount')){
      const parsed=window.HainanVoyageInsight.amountText(t.value,{negative:key==='extra'});
      t.setCustomValidity(parsed===null?amountMessage(key):'');
      state[key]=parsed===null?t.value:parsed;
      const reading=document.querySelector('[data-readback="'+key+'"]');
      if(reading)reading.textContent=window.HainanVoyageInsight.amountReading(parsed?Number(parsed):NaN);
    }else {state[key]=t.value;if(key==='rate')markRate(t);}
    // 自动带出的金额，用户一改就不再标“已估算”。
    orders.noteQuoteEdit(state,key);
    if(['sale','domestic','imported'].includes(key)){setQuoteMode(key,'total');refreshQuoteWarning(key);}
    if(t.dataset.public){
      const badge=document.querySelector('[data-preview-for="'+key+'"]');
      if(badge)badge.textContent='';
      if(['product','material','publicSpec'].includes(key)){t.dataset.lookupEdited='';window.HainanTradeLookup?.refresh();}
    }
    if(key==='sale'&&chosenExamples().has('sale')){
      const field=document.querySelector('[data-sale-basis] option[value="agreed"]');
      if(field)field.textContent='实际成交价';
    }
    if(moneyKeys.includes(key))clearExamples([key]);
    if(key==='sale'||key==='domestic'||state.step===costStep&&(quoteCost||['rate','extra'].includes(key))){
      sync([key],true);return;
    }
    save();
  });
  // 离开金额栏时，把“35.6万”这类写法换成以元计的数字。
  document.addEventListener('change',e=>{
    const t=e.target;
    if(t?.hasAttribute?.('data-amount')){const parsed=window.HainanVoyageInsight.amountText(t.value,{negative:t.dataset.value==='extra'});if(parsed&&parsed!==t.value)t.value=parsed;}
  });
  document.addEventListener('change',e=>{
    const t=e.target;
    if(t.tagName==='SELECT'&&t.dataset.quoteLabel){
      const k=t.dataset.lineKey,i=Number(t.dataset.lineNum),f=t.dataset.lineField;
      editDocumentValue(k,i,f,t.value);showLines(k);
      document.querySelector('[data-line-num="'+i+'"][data-line-field="'+f+'"]')?.focus({preventScroll:true});return;
    }
    if(['supplierName','supplierGoods'].includes(t.dataset.supplierField)){sync();return;}
    if(t.hasAttribute('data-sale-basis')){switchSaleBasis(t.value);return;}
    if(t.hasAttribute('data-flow-date')){sync();draw();return;}
    if(t.hasAttribute('data-duty-mode')){state.dutyMode=t.value==='lines'?'lines':'single';sync();draw();return;}
    if(t.hasAttribute('data-compare-mode')){setComparison(t.value);return;}
    if(t.hasAttribute('data-filing-status')&&!evidence().filingLocked){state.filingStatus=t.value;sync(['filingStatus']);refreshResearch();return;}
    if(t.dataset.fieldChoice&&t.value){try{orders.choose(state,t.dataset.fieldChoice,t.value);save();refreshResearch();status('已作为工作假设保存在本票。');}catch(err){status(err.message||'此项资料已更新，请重新选择。');}return;}
    if(identityField(t)){
      // 失焦时重新读同号单。另一标签可能在输入期间补了凭据。
      const review=orders.identityReview(state,[t.dataset.public]);
      if(review){finishIdentity(t,review);return;}
      const badge=document.querySelector('[data-preview-for="'+t.dataset.public+'"]');
      if(badge)badge.textContent='';
      writeLocal({[t.dataset.public]:t.value});refreshResearch();return;
    }
    if(t.dataset.public||t.dataset.value){sync();if(t.dataset.public)refreshResearch();cue('record');if(t.dataset.value==='extra')noteCostChange(extraBeforeEdit);}
  });
  document.addEventListener('submit',e=>{
    if(e.target.id==='story-form'){e.preventDefault();if(!composing&&state.step===0)startFromHome(false);}
  });
  document.addEventListener('click',e=>{
    const row=e.target.closest?.('[data-condition-row]');
    if(row&&state.step===conditionsStep&&!e.target.closest('button,input,select,textarea,summary,a,label,details')){focusCondition(row.dataset.conditionRow);return;}
    const b=e.target.closest('button');if(!b||b.disabled)return;
    if(b.hasAttribute('data-undo-story')&&pendingStory()){
      const field=$('story');
      field.value=state.acceptedStory;
      field.dispatchEvent(new Event('input',{bubbles:true}));
      field.focus();
      return;
    }
    if(b.hasAttribute('data-compare-return')){
      const panel=b.closest('details');
      panel.open=false;
      panel.querySelector('summary').focus();
      return;
    }
    if(b.hasAttribute('data-quote-cost')||b.hasAttribute('data-compare-close')){
      const field=$('work').querySelector('[data-quote-expenses] input');
      revealQuoteField(field);
      field?.focus({preventScroll:true});
      return;
    }
    if(b.dataset.conditionOpen&&state.step===conditionsStep){
      focusCondition(b.dataset.conditionOpen);
      markCondition();showCurrentCondition();
      return;
    }
    if(b.hasAttribute('data-offers-open')&&canInquireEarly(lanePreview())){
      const id=state.orderId;
      if(!id){status('还未取得本单编号，请先检查浏览器存储，再重试。');return;}
      if(!window.HainanImportView){status('供应商询价没有加载，请刷新页面。');return;}
      window.HainanImportView.open({id,story:state.acceptedStory,inquireOnly:true,fromStart:true,
        stillHere:()=>id===state.orderId&&canInquireEarly(lanePreview())});
      return;
    }
    const atCompany=b.hasAttribute('data-offers-quick')&&canCompareAtCompany();
    if(atCompany||b.hasAttribute('data-offers-open')&&quoteKey()==='imported'&&['mainland','unknown'].includes(state.flow)){
      const id=state.orderId;
      if(!id){status('还未取得本单编号，请先检查浏览器存储，再重试。');return;}
      if(!window.HainanImportView){status('到厂比价没有加载，请刷新页面。');return;}
      if(state.flow==='unknown'){
        window.HainanImportView.open({id,story:state.acceptedStory,inquireOnly:true,
          stillHere:()=>state.orderId===id&&state.step===2&&state.flow==='unknown'});
        return;
      }
      window.HainanImportView.open({id,story:state.acceptedStory,fromCompany:!!atCompany,adopt:(raw,side)=>{
        if(state.orderId!==id||!(atCompany?canCompareAtCompany():state.step===2))return {ok:false,error:'已切换本单，请重新核对。'};
        const result=orders.adoptImportOffer(state,raw,side);
        if(result.ok){
          syncedState={...state};observedState={...state};
          // 询价和比价期间留在原页，只有手动确认带入后才展示对应单据。
          if(atCompany&&state.step!==2)navigate(2);
          else draw();
          status('已采用进口单据 '+yuan(result.amount)+'。港后费用和另列税款未带入。');
        }
        return result;
      }});
      return;
    }
    if(b.dataset.documentMode&&quoteKey()){selectDocument(quoteKey(),b.dataset.documentMode);return;}
    if(b.dataset.action==='direct-cny'&&quoteKey()){
      const k=quoteKey(),q=orders.quoteStatus(state,k);
      const amount=currentLines(k)[0]?.independentTotal;
      writeLocal({[k]:amount!==undefined&&amount!==''?amount:(q.total!==null&&!q.pending?String(q.total):'')});
      draw();document.querySelector('[data-value="'+k+'"]')?.focus();return;
    }
    if(b.dataset.docRate&&quoteKey()){loadQuoteRate(quoteKey(),Number(b.dataset.docRow),b.dataset.docRate);return;}
    if(b.dataset.action==='resume-quote'&&quoteKey()){const k=quoteKey();setQuoteMode(k,quoteMode(k+'BeforeUnknown'));sync([k]);draw();return;}
    if(b.dataset.action==='use-independent'&&quoteKey()){
      const k=quoteKey(),amount=currentLines(k)[0]?.independentTotal;
      if(amount!==undefined&&amount!==''){writeLocal({[k]:amount});draw();}return;
    }
    if(b.dataset.action==='restore-old-quote'&&quoteKey()){
      const k=quoteKey(),saved=currentLines(k)[0];if(!saved.oldRows)return;
      const book=lineBook();book[k]=saved.oldRows;state.lineDrafts=JSON.stringify(book);state[k]=saved.oldTotal;
      setQuoteMode(k,saved.oldMode);sync([k]);draw();return;
    }
    if(b.dataset.coach&&coach){
      coach.command(b.dataset.coach,coachContext());companion.refresh();
      if(b.dataset.coach==='dismiss')$('companion-question')?.focus({preventScroll:true});
      else if(!b.isConnected)$('coach-panel').querySelector('.coach-actions button, #coach-fee, #coach-process')?.focus({preventScroll:true});
      return;
    }
    if(b.dataset.action==='supplier-match'){lookupSupplier();return;}
    if(b.dataset.action==='correct-process'){
      if(evidence().processLocked){status('已有核对凭据，请在测算明细中更正对应工序。');return;}
      state.process='';state.triageShortcut='';state.triageDetail='';editTriageProcess=true;sync();draw();$('title').focus({preventScroll:true});return;
    }
    if(b.dataset.triageProcess){
      if(evidence().processLocked){status('已有核对凭据，请在测算明细中更正对应工序。');return;}
      setTriageAnswer(b.dataset.triageProcess);$('title').focus({preventScroll:true});return;
    }
    if(state.step===0&&(Object.hasOwn(lineNames,b.dataset.storyLine)||b.dataset.action==='auto-line')){
      state.browseLine=b.dataset.storyLine||'';state.skipLineSuggestion=false;updateHomeLines();save();return;
    }
    if(b.dataset.flow&&Object.hasOwn(flowNames,b.dataset.flow)){
      const known=evidence();
      if(known.flowLocked&&known.flow!==b.dataset.flow){status('本单销售去向已在测算明细确认。如需更正，请先到本单明细核对原记录。');return;}
      state.flow=b.dataset.flow;state.browseLine='';state.skipLineSuggestion=true;state.triageShortcut='';sync();draw();return;
    }
    if(b.hasAttribute('data-trial-reset')){const box=b.closest('[data-trial]');for(const range of box?.querySelectorAll('[data-trial-range]')||[])range.value='0';updateTrial(box);return;}
    if(b.dataset.condition){
      const name=b.dataset.condition,c=choices[name],selected=b.dataset.answer;
      if(!c||!c.answers.some(a=>a[0]===selected)||name==='filing'&&evidence().filingLocked)return;
      state[c.field]=state[c.field]===selected?'':selected;
      if(name==='process'){state.triageDetail='';if(state[c.field]!=='pack')state.triageShortcut='';}
      // 回看已记录的条件时允许撤回。尚未回答的题仍按原顺序继续。
      conditionFocus='';
      sync([c.field]);redraw();showCurrentCondition();
      if(name==='process'&&state[c.field])noteProcessChange(state[c.field]);
      if(name==='process'&&!state[c.field]){coach?.reset();radio();}
      return;
    }
    if(b.dataset.dutyRemove!==undefined||b.dataset.action==='add-duty'){
      const rows=dutyRows();
      if(b.dataset.dutyRemove!==undefined)rows.splice(Number(b.dataset.dutyRemove),1);
      else rows.push({});
      state.dutyRows=JSON.stringify(rows);sync();draw();
      if(b.dataset.action==='add-duty'){
        const field=$('work').querySelector('[data-duty-row="'+(rows.length-1)+'"] input');
        if(field){revealQuoteField(field);field.focus();}
      }
      return;
    }
    if(b.dataset.action==='use-total'){
      const k=quoteKey();if(k&&state[k]){setQuoteMode(k,'total');sync([k]);draw();status('已采用独立核对的整批总额。');}return;
    }
    if(b.dataset.lineRemove!==undefined){const k=quoteKey();if(k){const rows=currentLines(k),i=Number(b.dataset.lineRemove);
      const original=rows[0];rows.splice(i,1);
      if(i===0&&original.documentVersion===1&&rows.length)for(const n of ['oldRows','oldTotal','oldMode','independentTotal'])if(original[n]!==undefined)rows[0][n]=original[n];
      quoteFocus=null;rememberLines(k,rows);showLines(k);}return;}
    if(b.dataset.action==='add-line'||b.dataset.action==='use-lines'){
      const k=quoteKey();if(!k)return;
      if(b.dataset.action==='use-lines')useLines(k);else{const rows=currentLines(k);rows.push(rows[0]?.documentVersion===1?docs.empty(rows.at(-1).mode):{});rememberLines(k,rows);showLines(k,(rows.length-1)+':mode');}return;
    }
    if(b.dataset.step!==undefined){navigate(Number(b.dataset.step));return;}
    if(b.dataset.go!==undefined||b.dataset.briefEdit!==undefined){
      const target=Number(b.dataset.go??b.dataset.briefEdit);navigate(target);
      const k=b.dataset.target;
      if(k==='policy-evidence'&&target===conditionsStep){
        const panel=$('policy-evidence')?.closest('details');
        if(panel){panel.open=true;panel.querySelector('summary')?.focus();}
        return;
      }
      if(b.dataset.briefEdit!==undefined&&k==='sale'&&quoteKey()===k&&$('work').querySelector('[data-document-editor]')){
        // Recheck the live order after returning from the report; the saved document may have changed.
        const issue={key:k,...orders.quoteStatus(state,k)};
        const row=window.HainanVoyageReport.missingSaleQuantity(state,issue)?.index;
        if(Number.isInteger(row)){
          showLines(k,row+':quantity');
          const field=$('quote-sale-'+row+'-quantity');
          if(field&&field.getClientRects().length){
            field.focus();
            return;
          }
        }
      }
      if(k){
        const field=k==='dutyMode'?document.querySelector('[data-duty-mode]'):k==='compareMode'?document.querySelector('[data-compare-mode]'):k==='flow'?document.querySelector('[data-flow]'):k==='flowDate'?document.querySelector('[data-flow-date]'):document.querySelector('[data-value="'+k+'"],[data-public="'+k+'"]');
        revealQuoteField(field);
        field?.focus();
      }
      return;
    }
    if(b.dataset.process){selectProcess(b.dataset.process);return;}
    switch(b.dataset.action){
      case 'procurement-company':
        state.procurementStage='company:'+state.step;state.step=1;sync();draw();$('work').querySelector('[data-proc-company-field="bidder"]')?.focus();break;
      case 'next': if(state.step!==0)navigate(state.step+1);break;
      case 'routes': startFromHome(true);break;
      case 'back': navigate(backStep());break;
      case 'research': research(true);break;
      case 'workorder': if(orders&&state.orderId){sync();orders.open(state);}else status('这台设备上还没有这次测算，请回到业务描述页再提交一次。');break;
    }
  });
  let composing=false,compositionEnded=-Infinity;
  document.addEventListener('compositionstart',()=>{composing=true;});
  document.addEventListener('compositionend',()=>{composing=false;compositionEnded=performance.now();});
  document.addEventListener('keydown',e=>{
    if (window.HainanPolicyGuide?.current()) return;
    if(e.target.closest?.('#tariff-companion')||document.querySelector('dialog[open]'))return;
    if(e.key==='Escape'&&radioOpen){companion.close();return;}
    if(!composing&&!e.isComposing&&!radioOpen&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&!e.target?.closest?.('input,textarea,select,details,button,a,[contenteditable=true]')){
      const direction=({ArrowLeft:-1,ArrowRight:1,PageUp:-1,PageDown:1})[e.key];
      if(direction){e.preventDefault();navigate(direction<0?backStep():state.step+1);return;}
    }
    if(e.key!=='Enter'||e.isComposing||composing||e.keyCode===229)return;
    if((e.target.id==='story'||e.target.id==='asktext')&&performance.now()-compositionEnded<70){e.preventDefault();return;}
    if(e.target.id==='story'&&!e.shiftKey&&!e.ctrlKey&&!e.metaKey&&!e.altKey){e.preventDefault();if(!e.repeat)$('story-form').requestSubmit();}
  });
  const confirmInquiry='还没填到首页。为免漏掉交易条件，请把要采用的完整询盘贴到首页的业务描述里。';
  let guidedPage=null;
  function guideTarget(){
    if(state.step===0)return ['#story',intake.inspect(state.story).hint||'要按首页这段业务继续吗？'];
    if(state.step===1){
      if(triageMode()==='destination'&&state.flow!=='export')return state.flow==='island'?['[data-flow-date]','这批货准备哪天在岛内销售？']:['[data-flow]','这批货最后卖到内地、海南岛内，还是境外？'];
      if(triageMode()==='process')return ['[data-triage-process]','这批货在海南只换包装、贴标签，还是会组装或做其他加工？'];
      if(triageMode()==='detail')return ['[data-public="processDetail"]','海南工厂具体做哪几道工序？'];
      if(triageMode()==='producer')return ['[data-public="company"]','哪家工厂负责在海南生产？还没选定，可以说“待定”。'];
      if(triageMode()==='procurement-company')return ['[data-proc-company-field="bidder"]','哪家公司准备给这个采购项目供货？'];
    }
    const quote=quoteKey();
    if(quote){
      const basis=orders.quoteStatus(state,quote), mode=quoteMode(quote);
      if(mode==='unknown')return ['#title','这笔金额还没定。可以先往下走，拿到报价后再回来补。'];
      if(basis.pending)return ['#title',basis.message||'这张单据还没填齐。暂时没确认的费用可以留空。'];
      const next={imported:'下一步核对境内采购。',domestic:'下一步核对内销价格。',sale:'下一步看本批增值率。'}[quote];
      if(basis.total!==null){
        const source=mode==='lines'?'已采用单据合计':mode==='draft-total'?'仍按原填合计':moneyLabels[quote]+'已填';
        const note=chosenExamples().has(quote)?'这是演示金额，请换成本单数字。':next;
        return ['#title',source+' '+yuan(basis.total)+'。'+note];
      }
      return ['[data-value="'+quote+'"]',quote==='imported'?'这批进口料件的整批金额是多少？请带上币种。':quote==='domestic'?'这批货在境内采购的料件一共多少钱？确实没有可以填 0。':'整批卖到内地的价格是多少？请按不含税金额填写。'];
    }
    const item=state.step===conditionsStep&&activeCondition();
    if(item)return ['[data-condition="'+item+'"]',choices[item].ask];
    if(state.step===costStep){
      // Chrome 对折叠的 details 内控件仍可能返回布局矩形，提示必须跟随可操作步骤。
      const visible=el=>!el.closest('details:not([open])')&&!el.disabled&&!el.readOnly&&el.getClientRects().length;
      const missing=[...$('work').querySelectorAll('[data-value]')].find(el=>visible(el)&&!el.value.trim());
      if(missing)return ['[data-value="'+missing.dataset.value+'"]', (orderCostLabels[missing.dataset.value]||moneyLabels[missing.dataset.value])+'是多少？'];
      if($('work').querySelector('.quote-sale[open]'))return ['#title',evidence().calc?.chainHold?'确认最终内销价后，到专业台核对各家原始投入和转移凭证。':'确认整批不含税售价后，可以继续核对费用。'];
      if($('work').querySelector('.quote-compare[open]')){
        if($('work').querySelector('.quote-method[open]'))return ['#title','这批货是在海南生产，还是准备把生产移到海南？'];
        const row=$('work').querySelector('[data-duty-row][open]');
        if(row)return ['#title',row.querySelector('.quote-basis[open]')?'税率依据可以写明税号、原产地和日期。':'请按同一项进口料件核对品名、计税金额和税率。'];
        return ['#title','核对完这两种方案，可以返回本单报价。'];
      }
    }
    return ['#title',state.step===reportStep?'本批测算已到参考结论。':'这页可以继续，进入'+(stages[state.step+1]?.[0]||'下一步')+'。'];
  }
  // Browsers with native field sizing already react to edits, case changes and wrapping.
  function fitStoryField(){
    if(window.CSS?.supports('field-sizing','content'))return;
    const field=$('story');
    if(!field)return;
    field.style.height='auto';
    field.style.height=(field.scrollHeight+field.offsetHeight-field.clientHeight)+'px';
  }
  if(!window.CSS?.supports('field-sizing','content')){
    window.addEventListener('resize',fitStoryField);
    document.fonts?.ready.then(fitStoryField);
  }

  function guideForm(question,history=[]){
    const command=intake.guideIntent(question),scope=companion.scope();
    const active=guidedPage?.scope===scope&&guidedPage.step===state.step&&guidedPage.story===state.story;
    if(coach?.active||!command&&!active)return null;
    if(command==='review'){
      const fields=Object.entries(publicLabels).filter(([key])=>state[key]).map(([key,label])=>label+'：'+state[key]);
      if(state.flow)fields.push('销售去向：'+flowNames[state.flow]);
      for(const choice of Object.values(choices)){
        const selected=choice.answers.find(([value])=>value===state[choice.field]);
        if(selected)fields.push(choice.label+'：'+selected[1]);
      }
      const amounts=chosenExamples();
      for(const key of moneyKeys){
        const value=nval(key);
        if(value!==null)fields.push(moneyLabels[key]+'：'+(key==='rate'?tariffPct(value):yuan(value))+(amounts.has(key)?'（示例）':''));
      }
      const c=snapshot().c;
      const lines=[state.story?'业务描述：'+state.story:'',...fields].filter(Boolean);
      if(lines.length&&/增值率|达标|比例|免税|免关税|享惠/u.test(question)){
        const missing=['imported','domestic','sale'].filter(key=>nval(key)===null);
        if(missing.length)lines.push('增值率还缺'+missing.map(key=>moneyLabels[key]).join('、')+'。');
        else lines.push('按已填金额，加工增值率：'+rateText(c)+'。');
        if(/免税|免关税|享惠/u.test(question))lines.push(missing.length&&!c.blocked?'还不能凭现有资料确认这批货是否免关税。':judgment(c));
      }
      return {answer:lines.length?'本单当前填写的是：\n'+lines.join('\n'):'这张表还没有填写业务或金额。',source:'本单表单',guide:true,scopeAfter:scope};
    }
    const answer=(message,ask=false)=>{
      const [selector,prompt]=guideTarget();
      if(ask)$('work').querySelector(selector)?.focus({preventScroll:true});
      guidedPage={scope:companion.scope(),step:state.step,story:state.story};
      return {answer:[message,ask?prompt:''].filter(Boolean).join(' '),source:'本页测算',guide:true,scopeAfter:guidedPage.scope};
    };
    if(command==='stop'){
      if(!active)return null;
      guidedPage=null;
      return {answer:'好，接下来由你自己填。',source:'本页测算',guide:true,scopeAfter:scope};
    }
    if(command==='next'&&!active&&state.step!==0)return null;
    const next=(message='')=>{
      const before=state.step;
      if(before<reportStep)navigate(before+1);
      if(state.step===before&&before!==reportStep)return answer([message,$('notice').textContent||'这一步还需要补充资料。'].filter(Boolean).join(' '),true);
      return answer(message,true);
    };
    if(state.step===0){
      if(!command&&isQuestion.test(question))return null;
      const field=$('story');
      if(!field||field.value!==state.story)return answer('表单内容刚有变化，请按现在的业务继续。');
      const facts=command?intake.guidedFacts(question,command==='start'?history:[],orders?.wouldExposeOpening):null;
      if(facts?.needsConfirmation)return answer(confirmInquiry);
      const previous=state.story.trim();
      if(previous&&facts&&!previous.includes(facts.story)&&!facts.story.includes(previous)){
        return answer('首页已有另一笔业务。要算原来的，请说“按当前业务继续”。要另算，可以点“新算一批货”。');
      }
      if(state.assessLeadId&&facts&&!previous.includes(facts.story))return answer('这页正在填采购公告。要单算自己的货，请打开“新算一批货”。');
      const partial=!command&&active&&!facts?intake.openingTurn(question,previous,true,{project:!!state.assessLeadId}):null;
      const draft=facts?(previous.includes(facts.story)?previous:facts.story):partial?.draft;
      if(!command&&draft===undefined)return null;
      if(partial&&orders?.wouldExposeOpening?.(question,draft))return answer(confirmInquiry);
      if(draft!==undefined&&draft!==previous){
        if(draft.length>field.maxLength)return answer('业务描述太长，请缩短后再试。');
        field.value=draft;field.dispatchEvent(new Event('input',{bubbles:true}));
        if(field.value!==draft||state.story!==draft)return answer('业务描述还没写进表单，请再试一次。');
        if(facts?.product&&!state.product)state.product=facts.product;
        if(facts?.material&&!state.material)state.material=facts.material;
      }
      if(intake.inspect(state.story).kind!=='ready'){state.intakePrompted=true;save();return answer(draft?'已填入你说的内容。':'',true);}
      return next(draft&&draft!==previous?'已填入「'+draft+'」。':'按首页的业务继续。');
    }
    if(intake.asksToFillEstimate(question)){
      return answer('这项还缺实际数据。取得记录或报价后告诉我，我会按你的数填写。',true);
    }
    if(command==='start')return answer('',true);
    if(!command&&isQuestion.test(question))return null;
    const text=question.trim().replace(/[。！!]+$/u,'');
    if(command==='next'){
      const quote=quoteKey();
      const missing=quote&&nval(quote)===null||state.step===1&&(!state.flow||triageMode()==='process'||triageMode()==='detail'&&!state.processDetail)||
        state.step===conditionsStep&&activeCondition()||state.step===costStep&&guideTarget()[0]!=='#title';
      if(missing)return answer('',true);
      return next();
    }
    if(state.step===1){
      const mode=triageMode();
      const detail=intake.statedProcessDetail(text,true);
      if(mode==='process'){
        const value=triageReply(text)||(detail&&triageReply(detail));
        if(!value){
          if(!detail)return null;
          if(evidence().processLocked)return answer('工序已有核对记录，请在测算明细中核对。');
          writeLocal({processDetail:detail});
          return answer('已记录工序「'+detail+'」。',true);
        }
        const control=$('work').querySelector('[data-triage-process="'+value+'"]');
        if(!control||evidence().processLocked)return answer('工序已有核对记录，请在测算明细中核对。');
        control.click();
        if(value==='pack'&&state.process==='pack')return next('已记录仅简单处理。');
        if(value==='make'&&state.processDetail&&triageMode()==='detail')return next('已保留你说明的工序「'+state.processDetail+'」。');
        return answer('工序选择已记录。',true);
      }
      if(mode==='destination'){
        const flow=({'内地':'mainland','中国内地':'mainland','海南':'island','岛内':'island','海南岛内':'island','境外':'export','出口':'export'})[text]||intake.recommendLine(text).flow;
        if(flow){$('work').querySelector('[data-flow="'+flow+'"]')?.click();return state.flow===flow?answer('已选择'+flowNames[flow]+'。',true):answer('销售去向还没写入。',true);}
        if(/客户|买方|买家|付款|代付|注册地|收货|签收|交[货付]|转运|中转|去向|未定|待定/u.test(text))
          return answer('还不能确定本批成品的实际交货地。请写在哪里交给收货人，例如“成品在广州交货”。');
      }
      if(mode==='detail'&&detail){
        if(evidence().processLocked)return answer('工序已有核对记录，请在测算明细中核对。');
        writeLocal({processDetail:detail});
        if(state.processDetail!==detail)return answer('工序还没写入。',true);
        return next('已记录工序「'+detail+'」。');
      }
      if(mode==='producer'){
        if(/^(?:待定|还没选定|尚未确定|先跳过|暂不填)$/u.test(text))return next('企业名称留待确认。');
        if(!state.company&&/^[\p{L}\d（）()· ]{2,75}(?:公司|工厂|合作社)$/u.test(text)){
          const name=text.replace(/^(?:我们是|公司(?:是|叫)|生产企业是)/u,'');
          writeLocal({company:name});
          return state.company===name?next('已填入生产企业「'+name+'」。'):answer('企业名称还没写入。',true);
        }
      }
    }
    const quote=quoteKey();
    if(quote){
      const field=$('work').querySelector('[data-value="'+quote+'"]');
      if(!field||field.readOnly)return null;
      // A complete invoice needs the same source and stale-order checks as a full chat turn.
      if(quote==='domestic' && window.HainanBatchMoney.domesticDocument(question)){
        guidedPage=null;
        return null;
      }
      if(/美元|欧元|美金|港币|日元|USD|EUR|HKD|JPY/i.test(text))return answer('这格按整批人民币合计。可点“我有单据总价”选择单据币种和汇率。');
      const issue=window.HainanBatchMoney.entryIssue(text);
      if(issue)return answer(issue);
      const number=insight.amountText(text.replace(/^人民币\s*/u,''),{negative:false});
      if(number===null||number==='')return null;
      if(state[quote]!==number){
        const first=!state[quote];
        const proposal=reviewTotals({[quote]:number},()=>{
          if(!field.isConnected||field.readOnly)return '当前金额栏已变化，请重新核对。';
          field.value=number;field.dispatchEvent(new Event('input',{bubbles:true}));
          if(!field.checkValidity()||state[quote]!==number)return '这个金额没有被表单接受。';
          const result='已填入'+moneyLabels[quote]+' '+yuan(Number(number))+'。';
          return first?next(result).answer:result;
        });
        return {answer:proposal,guide:true,scopeAfter:scope};
      }
      return next(moneyLabels[quote]+'已是 '+yuan(Number(number))+'。');
    }
    if(state.step===conditionsStep){
      const recorded=selectFromMessage(text);
      if(recorded)return {answer:recorded,guide:true,scopeAfter:scope};
    }
    return null;
  }
  companion?.setOrderProvider(()=>pendingStory()?'':state.openingDraftId||state.orderId||'');
  if(assessmentOpened)companion?.adoptProjectPreview(assessLead,state.openingDraftId||state.orderId);
  companion?.register('journey',{
    measureContext:scope=>orders?.measureContext?.(state,scope),
    guideForm,
    reviewDescription,
    basisQuestion,
    reviewChoice(el){
      const key=quoteKey();
      if(!key||el.dataset.documentMode!=='unknown')return;
      const {pending,total}=orders.quoteStatus(state,key);
      const before=pending?'原明细待核对':total===null?'未填金额':yuan(total);
      return moneyLabels[key]+' '+before+' → 价格待定。本次不再计入这笔金额，可点“继续填写这笔金额”恢复填写。';
    },
    reviewField(el,order){
      const key=el.dataset.documentMode?quoteKey():el.dataset.value||el.dataset.public||el.dataset.condition;
      return !key||sameOrderFields(order,[key]);
    },
    reviewProcess:question=>coach?.active?null:reviewProcess(question),
    fieldStep:control=>{
      if(state.step!==costStep||control.disabled||!$('work').contains(control)||
        !control.matches('input[data-value],select[data-sale-basis]')||
        !control.closest('[data-quote-expenses],.quote-sale'))return null;
      return ()=>revealQuoteField(control);
    },
    lineHelp(question){
      if(coach?.active||selectedHomeExample()||state.assessLeadId||state.step!==0&&!lanePreview())return null;
      const {rec,line,manual,saved}=lineContext();
      const progressQuestion=lanePreview()&&/^(?:请问|那|这单|本单|这票货|现在|我)?(?:下一步|还要|需要|要|先).{0,5}(?:查|核对|准备|补|问|做什么)/u.test(question);
      if(!progressQuestion&&!/(?:建议|推荐|应该|该|要|适合|为什么)(?:我|这单|这票货|先|选|走|看|用|选了|选的是){0,4}(?:哪条(?:业务)?线|进[出]?口线|出口线)|(?:进口|出口)(?:线)?还是(?:出口|进口)(?:线)?[？?]?$/u.test(question))return null;
      const fact=saved?'本单已记为'+flowNames[saved]+'。':'';
      const choice=manual?'你手选了'+lineNames[manual]+'线。切换只影响浏览。':'';
      const direction=rec.line?'按你的描述，建议走'+lineNames[rec.line]+'线。':'';
      if(progressQuestion){
        const next=line==='export'?insight.exportGuidance(state).tasks[0]:'先核对进口料件的品名与原产地，再向报关方核对商品编码和监管方式。';
        return choice+fact+next;
      }
      return choice+fact+direction+rec.reason+(state.step===0?'还可以在业务描述下面手动切换。':'如需更改实际去向，请使用本页的销售去向选项。');
    },
    exportContext(){
      if(coach?.active||selectedHomeExample()||state.assessLeadId)return null;
      const home=state.step===0?lineContext():null;
      const browsing=home?home.manual:lanePreview(),fact=home?home.saved:state.flow;
      const business=home&&!home.known?{story:state.story}:state;
      if(browsing==='export'&&fact!=='export')return {...business,flow:'export',previewNote:'你现在查看的是出口准备。'+(fact?'本单仍记为'+flowNames[fact]+'。':'本单的销售去向仍待确认。')+'下面按出口方案说明。'};
      if(home&&!home.known)return {story:state.story,flow:home.flow};
      return state.flow==='export'?state:null;
    },
    interactionPrompt(control) {
      if(coach?.active)return null;
      const [selector,question]=guideTarget();
      const target=document.querySelector(selector);
      const canReply=Boolean(target && !target.readOnly && !target.disabled &&
        (target.id==='story'||target.matches('[data-value="imported"],[data-value="domestic"],[data-value="sale"],[data-flow],[data-triage-process],[data-public="processDetail"],[data-public="company"],[data-condition]')) &&
        (!control||target===control));
      return {question,begin:canReply?()=>{
        if(target!==document.querySelector(guideTarget()[0]))return false;
        guidedPage={scope:companion.scope(),step:state.step,story:state.story};
        return true;
      }:null};
    },
    cancelGuide(){guidedPage=null;},
    thresholdContext:()=>({
      calc:evidence().calc,flow:state.flow,estimated:state.saleBasis==='target'||Boolean(state.exampleKeys),
      missing:[['imported','进口料件金额'],['domestic','境内采购料件金额'],['sale','整批内销价']]
        .filter(([key])=>nval(key)===null).map(([,label])=>label)
    }),
    company:()=>state.company,
    companyFocused:()=>focusedField==='company',
    publicTurn:question=>orders?.publicTurn(state,question),
    openingTurn(question){
      if(state.step!==0||coach?.active)return null;
      const plan=intake.openingTurn(question,state.story,state.intakePrompted,{project:Boolean(state.assessLeadId),example:selectedHomeExample()});
      return orders?.wouldExposeOpening?.(question,plan?.draft)?{answer:confirmInquiry}:plan;
    },
    applyOpeningTurn(plan,previousStory){
      const field=$('story');
      if(state.step!==0||!field||state.story!==previousStory)return '页面上的描述刚刚变了。要按现在这段继续填吗？';
      if(plan.draft!==undefined){field.value=plan.draft;field.dispatchEvent(new Event('input',{bubbles:true}));}
      if(plan.draft!==undefined||plan.prompted){
        state.intakePrompted=Boolean(plan.prompted);updateStoryFeedback(intake.inspect(state.story));save();
      }
      return plan.answer;
    },
    formReply(question){
      // Reading back a value the visitor typed stays with this order on this device.
      if(/(?:我(?:们)?|刚|之前|上一步|前面).{0,14}(?:填的|填过的?|输入的|录入的).{0,24}(?:金额|数字|价格|成本|数量|税率|数据)/u.test(question))return true;
      if(isQuestion.test(question))return false;
      if(triageReply(question)||((state.step===1&&['process','detail'].includes(triageMode())||state.step===conditionsStep)&&intake.statedProcessDetail(question)))return true;
      if(state.step===0&&state.intakePrompted&&intake.inspect(question).kind!=='invalid'&&
        (/^(?:我(?:们|司)?(?:想|准备|要|打算|计划|做|在|进口|采购)|货物是|产品是|准备|打算|卖给|卖到|销往)/.test(question)||
         /^(?:内地|境外|岛内|海南|国外|出口|内销)[。！! ]*$/.test(question)))return true;
      const text=question.trim().replace(/[。！!]$/,'');
      return state.step===conditionsStep&&Object.values(choices).some(choice=>choice.answers.some(([,label])=>label===text)) ||
        filingReply.test(text)||/^(?:是|是的|否|符合|不符合|不涉及|不清楚|不确定|不知道)$/.test(text) ||
        state.step===conditionsStep&&packOnly.test(question.trim()) ||
        /^(?:生产企业|公司|成品|最终产品|内销产品|进口料件|原料|进口零件|原产地|原产国|规格|用途|工序)(?:是|为|叫|包括)/.test(text);
    },
    context:()=>coach?.active&&coach.discussion?coach.discussion():({
      key:String(state.step),label:currentStage(state.step)[0],intro:coach?.note||pageHint(),
      suggestions:[prompt(),[1,2,costStep].includes(state.step)&&window.HainanTransitAdvice?.suggestion(state),
        ...(state.step===reportStep&&state.flow==='export'?window.HainanExportDecision?.prompts(state.orderId)||[]:[])].filter(Boolean),orderId:pendingStory()?'':state.orderId
    }),
    askOrder:ask,
    ask:(question,options)=>coach?.active&&coach.askPractice?coach.askPractice(question,options):ask(question,options)
  });
  function refreshExportReview(event){
    if(event.type==='storage'&&event.key&&!['hainan_trade_desk_v16','hainan_trade_desk_v11'].includes(event.key))return;
    syncOpenQuote();syncReport();
    const summary=document.querySelector('[data-export-summary]');
    if(!summary||state.flow!=='export'||state.step!==reportStep)return;
    summary.textContent=window.HainanExportDecision.summary(state.orderId);
    companion?.refresh();
  }
  window.addEventListener('storage',refreshExportReview);
  window.addEventListener('pageshow',refreshExportReview);
  window.addEventListener('beforeprint',syncReport);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden){syncOpenQuote();syncReport();}});
  document.addEventListener('click',event=>{
    if(event.target.closest('[data-report-command]'))syncReport();
  },true);
  window.addEventListener('hainan:companion-toggle',event=>{
    radioOpen=event.detail.open;
  });
  window.HainanProcurementEntry={existing:id=>Boolean(id&&orders?.procurementOrder(id))};
  let openingProcurement=false;
  window.addEventListener('hainan:route-company',async event=>{
    const id=event.detail?.leadId;
    const lead=window.HainanLeads?.projects?.().find(row=>row.id===id);
    if(!lead||openingProcurement)return;
    openingProcurement=true;
    try{
      const enter=()=>{
        const quote=window.HainanOpportunity.quoteFor(state,id);
        const result=orders.enterProcurement(state,defaults,lead,quote);
        const target=new URL(window.HainanOrderNavigation.journeyUrl(result.id));
        target.searchParams.set('procurement','1');
        if(result.from){
          const original=window.HainanOrderNavigation.journeyUrl(result.from);
          history.replaceState(history.state,'',original);
          target.searchParams.set('fromOrder',result.from);
        }else if(entry.searchParams.get('fromOrder'))target.searchParams.set('fromOrder',entry.searchParams.get('fromOrder'));
        location.assign(target.href);
      };
      if(navigator.locks)await navigator.locks.request('hainan-procurement-entry',enter);else enter();
    }catch(error){openingProcurement=false;status(error.message||'这次没能保存本机测算，请核对浏览器的存储空间。');}
  });
  function showReturnOrder(fromOrder){
    document.querySelector('[data-return-assessment]')?.remove();
    if(!fromOrder||fromOrder===state.orderId)return;
    const back=document.createElement('a');
    back.dataset.returnAssessment='';back.textContent='回到刚才填写的业务';
    back.href=window.HainanOrderNavigation.journeyUrl(fromOrder);
    document.querySelector('.voyage-records')?.append(back);
  }
  if(state.procurement||exampleStory())showReturnOrder(entry.searchParams.get('fromOrder'));
  window.addEventListener('pagehide',()=>{
    window.HainanPortal?.rememberJourney?.(Boolean(state.story.trim() || state.orderId || state.openingDraftId));
  });
  // 看公告只临时展示首屏，不能吃掉路线回程或把原单的停留步骤记成业务描述。
  const previewBoard=entry.hash==='#lead-title' && !entry.searchParams.has('order') && !assessLead;
  if(previewBoard)state.step=0;
  else takeRouteHandoff();
  draw(state.step,true,previewBoard);
  if(assessmentOpened){
    const story=$('story');
    story.focus({preventScroll:true});story.scrollIntoView({block:'center',behavior:'instant'});
    const scroll=window.scrollY;
    const keepVisible=()=>requestAnimationFrame(()=>{
      if(document.activeElement!==story||window.scrollY!==scroll)return;
      const box=story.getBoundingClientRect();
      if(box.top<0||box.bottom>window.innerHeight)story.scrollIntoView({block:'center',behavior:'instant'});
    });
    window.HainanLeads.getProject(assessLead).then(keepVisible,keepVisible);
  }
  if(assessmentNotice)status(assessmentNotice);
  if(state.step===1&&triageMode()==='procurement-company')$('work').querySelector('[data-proc-company-field="bidder"]')?.focus({preventScroll:true});
  if(entry.searchParams.get('procurement')==='1'){
    const address=new URL(location.href);address.searchParams.delete('procurement');history.replaceState(history.state,'',address);
  }
  const requestedCoach=new URLSearchParams(location.search).get('coach');
  if(coach&&['1','ingredient'].includes(requestedCoach)){
    const context=coachContext();
    const topic=requestedCoach==='ingredient'?'ingredient':context.topic;
    if(!coach.active||coach.discussion?.().practice!==topic)coach.start(topic,context,requestedCoach==='ingredient'?'branch':'teach');
    radio();companion?.open();
  }
  if(orders&&state.step>0&&state.acceptedStory&&triageMode()!=='procurement-company')research();
})();
