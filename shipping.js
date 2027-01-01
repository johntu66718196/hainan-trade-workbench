(() => {
  'use strict';
  const el = name => document.getElementById('ship-'+name);
  const node = (tag,text) => {
    const child=document.createElement(tag);
    if(text)child.textContent=text;
    return child;
  };
  // The optional static-host banner wraps to more than one row on narrow displays.
  const banner=document.getElementById('pages-mode');
  if(banner) {
    const positionLauncher=()=>document.body.style.setProperty('--ship-banner',banner.offsetHeight+'px');
    positionLauncher();
    if(window.ResizeObserver)new ResizeObserver(positionLauncher).observe(banner);
  }
  const data=window.HainanShippingData;
  if(!data?.routes?.length) {
    el('start-note').textContent='没能加载港口和航线资料。请检查网络，再试一次。';
    return;
  }
  const {routes}=data;
  const buttons=new Map(), forms=new Map();
  // Drafts are route-local. Only changes to that route may invalidate its dependent tools.
  const reviews=new Map(), cargoChoices=new Map();
  function invalidateInquiry(routeId){
    for(const tool of reviews.get(routeId)||[])tool.invalidateInquiry?.();
  }
  const requested=new URLSearchParams(location.search).get('line');
  const product=window.HainanShippingOpportunity?.resolve(location.search,routes);
  let selected=product?.route||routes.find(r=>r.id===requested)||routes[0], globe;
  if(product){
    const back=el('product-back');
    back.href=product.back;
    back.textContent=product.hs?'← 回看税号 '+product.hs:'← 回看'+product.label+'的运输方案';
    el('opportunity').hidden=false;
    for(const hint of [el('services-product'),el('inquiry-product')]){
      hint.textContent=product.label+' · '+product.question+' 能否承运请先确认。'+
        (product.hs?'如发加工成品，请重新核对品名和税号。':'');
      hint.hidden=false;
    }
  }
  const questions=['船现在在哪里？','经停哪些港口？','询价要问什么？','有余舱和运价吗？'];
  function routeAdvice(route) {
    // Keep the archive's fruit example out of unrelated product questions.
    if(product && route.id==='thai-in')return '请确认林查班出发的船名、航次和抵达洋浦的时间，再问何时能提货。';
    return route.ask;
  }
  let finder, draftFor, pendingInquiryType='';
  const companions=window.HainanCompanion;
  const dialog=el('dialog');
  const directions=[...el('groups').querySelectorAll('button')];
  const lastChoice=new Map();
  for(const button of directions) {
    const group=button.dataset.shippingGroup;
    button.addEventListener('click',()=>select(lastChoice.get(group)||routes.find(r=>r.group===group),true));
  }
  for(const route of routes) {
    const button=node('button',route.tag);
    button.type='button';
    button.dataset.shippingRoute=route.id;
    button.setAttribute('aria-label',route.tag+' · '+route.title);
    button.addEventListener('click',()=>select(route,true));
    buttons.set(route.id,button);
    el('routes').append(button);
  }
  // Keep the chosen route and any open drafts while only the renderer is retried.
  let renderer, lastView, linkPicker=null;
  globe={
    available:()=>Boolean(renderer?.available()),
    mark:value=>{if(value)linkPicker?.close(false);renderer?.mark(value);},
    canPick:()=>Boolean(renderer?.canPick()),
    pick:name=>renderer?.pick(name),
    choose:name=>renderer?.choose(name),
    show(route){lastView=route;renderer?.show(route);}
  };
  const map=el('globe').closest('.ship-map');
  function showMapNotice(message,retryable) {
    const status=el('loading');
    map.classList.add('ship-no-map');
    status.hidden=false;
    status.replaceChildren(message+' 仍可选航线、看沿途港口和拟询价函。');
    if(!retryable)return;
    const retry=node('button','重试加载地球');
    retry.type='button';
    retry.addEventListener('click',()=>{
      retry.disabled=true;
      retry.textContent='正在重试…';
      // 几何和地表脚本先于渲染器执行，只补载缺失的
      const missing=[!window.HainanGlobePath&&'path',!window.HainanGlobeSurface&&'surface'].filter(Boolean);
      const sources=[...document.querySelectorAll('script[data-ship-globe]')].filter(s=>missing.some(name=>s.src.includes('globe-'+name)));
      for(const source of [...sources,el('renderer')]){
        const script=document.createElement('script');
        script.async=false;
        script.src=source.src;
        if(source===el('renderer'))script.onload=script.onerror=startMap;
        document.head.append(script);
      }
    },{once:true});
    status.append(retry);
  }
  function startMap(){
    if(!window.HainanShippingGlobe?.mount||!window.HainanGlobePath){
      showMapNotice('地球没加载出来。',true);
      return;
    }
    map.classList.remove('ship-no-map');
    try{
      renderer=window.HainanShippingGlobe.mount(data,{onTap:hit=>linkPicker?.tap(hit)});
      if(lastView){renderer.show(lastView);if(!linkPicker)mountLinks();}
    }catch{
      renderer=null;
      showMapNotice('这次没能画出地球。请稍后刷新，刷新前请先复制要保留的内容。',false);
    }
  }
  startMap();

  const tracker=window.HainanShippingPosition?.mount(globe);
  const ports=window.HainanPorts?.mount(globe, tracker);
  const log=window.HainanFreightLog?.mount(el,()=>el('departures').click());
  let combined=null;
  /* 按港口查航线。地图没有画出时不提供；重试成功后再装上 */
  function mountLinks(){
    linkPicker=window.HainanShippingLinks?.mount({globe,routes,
      show:route=>select(route,true),
      enter(){
        closeReplay();leaveChain();tracker?.clear();
        el('history-card').hidden=true;el('services-open').hidden=true;el('play').hidden=true;
        el('title').textContent='按港口查航线';
      },
      changed:()=>companions?.refresh(),
      leave(){
        el('history-card').hidden=!el('port-card').hidden;
        el('services-open').hidden=false;el('play').hidden=!el('unmark').hidden;
        if(el('port-card').hidden)el('title').textContent='洋浦进出港航线';
        companions?.refresh();
      }})||null;
  }
  mountLinks();
  const chainElement=id=>document.getElementById('chain-'+id);
  const plainLabel=el('globe').getAttribute('aria-label');
  const replay=el('replay'),caseStart=el('case-start');
  let scene=null;
  function closeReplay(focus=false){
    if(!scene)return;
    scene=null;
    replay.hidden=true;replay.replaceChildren();
    el('history-card').hidden=false;el('services-open').hidden=false;
    el('play').hidden=false;el('title').textContent='洋浦进出港航线';
    el('globe').setAttribute('aria-label',plainLabel);
    globe?.show(selected);
    companions?.refresh();
    if(focus){caseStart.focus({preventScroll:true});caseStart.scrollIntoView({block:'nearest'});}
  }
  function openReplay(){
    if(!window.HainanStory||selected.mode!=='intermodal')return;
    leaveChain();linkPicker?.close(false);tracker?.clear();
    const north=selected.id==='north';
    const ocean=routes.find(r=>r.id===(north?'vietnam':'thai-out'));
    const way=north?[...ocean.way,...selected.way.slice(1)]:['chongqing',...selected.way.slice(1),...ocean.way.slice(1)];
    el('history-card').hidden=true;el('services-open').hidden=true;
    el('title').textContent='一票货过两港';
    el('play').hidden=true;replay.hidden=false;
    window.HainanStory.mount(replay,selected.id,step=>{
      // 林查班只有假设班次。即使讲到终点，最后一份货物回报仍在洋浦。
      const point=({vietnam:'caimep','thai-in':'yangpu'})[step]||step;
      const place=data.ports[point][0];
      scene={step,place,point};
      const caption='虚构回放。最近回报在'+place+'。图线只示意方向，非实时船位。'+
        (north?'':'洋浦之后为备选，未确认本批装船。');
      el('globe').setAttribute('aria-label',caption);
      globe?.show({...selected,combined:true,id:'example-'+selected.id,story:scene,way,center:[108,20],zoom:2.5});
      companions?.refresh();
      if(window.innerWidth<=880&&replay.getBoundingClientRect().top<0)replay.scrollIntoView({block:'start'});
    },()=>closeReplay(true));
    const title=replay.querySelector('h2');
    if(title){title.tabIndex=-1;title.focus({preventScroll:true});}
    const hint=node('p',north?'地球亮圈对应本幕货物回报。实线示意海运，白色虚线示意铁路。':
      '亮圈对应本幕最后一份货物回报。洋浦之后的浅色点线仅作备选，途经南沙为历史线路信息。');
    hint.className='ship-hint';
    replay.append(hint);
    if(window.innerWidth<=880)replay.scrollIntoView({block:'start'});
    else window.scrollTo({top:0,behavior:'instant'});
  }
  caseStart.addEventListener('click',openReplay);
  el('ports-open').addEventListener('click',()=>closeReplay(),true);
  function throughInquiry(north,sea,rail,title){
    const international=sea.title+'。本周是否挂洋浦、哪些港要换船？请给船名、船型、航次、可接载量和预计离港、抵港时刻。';
    const domestic=rail.title+'。请列钦州换装场站、铁路车次、船名航次、同批交接单证和预计到发时刻。';
    const handover='洋浦由谁接货？请列卸箱、查验、转场及等待时长，下一程最晚交接时刻和时区，错过衔接如何改配？';
    return ['您好！请核实能否全程承运 '+title+'，经'+(north?'洋浦、广西钦州':'广西钦州、洋浦')+'。目前只询方案，未订舱。',
      '货品、件重尺、备货日待补。请复核实际路线与可订班次。',
      ...(north?[international,handover,domestic]:[domestic,handover,international]),
      '能否出具全程运输单证？请明确分段责任和异常联系方。请分列境内、国际、换装与港杂费用，注明已含项目、币种及有效期，避免重复计费。'].join('\n\n');
  }
  chainElement('request').addEventListener('toggle',()=>{
    if(chainElement('request').open){
      const letter=chainElement('letter');
      letter.setSelectionRange(0,0);
      letter.scrollTop=0;
      if(letter.getBoundingClientRect().bottom>innerHeight)letter.scrollIntoView({block:'center'});
    }
  });
  chainElement('copy').addEventListener('click',async()=>{
    if(!combined)return;
    const ticket=combined,button=chainElement('copy'),field=chainElement('letter'),note=chainElement('note');
    button.disabled=true;
    try{
      await navigator.clipboard.writeText(field.value);
      if(combined===ticket)note.textContent='已复制，尚未发送。请补齐本批信息后自行联系货代。';
    } catch {
      if(combined!==ticket)return;
      note.textContent='自动复制失败，请长按文字或按 Ctrl+C 手动复制。';
      if(chainElement('request').open){field.focus();field.select();}
    } finally {if(combined===ticket)button.disabled=false;}
  });
  function leaveChain(){
    if(!combined)return;
    combined=null;el('chain').hidden=true;
    chainElement('letter').value='';
    chainElement('request').open=false;
    el('history-card').hidden=false;
    el('services-open').hidden=false;
    el('title').textContent='洋浦进出港航线';
    el('globe').setAttribute('aria-label',plainLabel);
    globe?.show(selected);companions?.refresh();
  }
  function resumeConnection(){
    leaveChain();
    el('departures').click();
    const panel=el('timetable').querySelector('.ship-bridge');
    if(!panel)return;
    panel.open=true;
    panel.querySelector('select').focus({preventScroll:true});
    panel.scrollIntoView({block:'start'});
  }
  el('bridge-open').addEventListener('click',resumeConnection);
  chainElement('resume').addEventListener('click',resumeConnection);
  chainElement('back').addEventListener('click',()=>{
    leaveChain();el('bridge-open').focus({preventScroll:true});
  });
  chainElement('sea').addEventListener('click',()=>{
    if(!combined)return;
    const sea=combined.sea;
    select(sea,true);buttons.get(sea.id).focus({preventScroll:true});
    el('groups').scrollIntoView({block:'nearest'});
  });
  el('ports-open').addEventListener('click',leaveChain,true);
  el('ports-open').addEventListener('click',()=>linkPicker?.close(),true);
  el('window').addEventListener('hainan-connection',event=>{
    if(!el('window').open||selected.mode!=='intermodal'||event.detail?.direction!==selected.id)return;
    const north=selected.id==='north';
    const sea=routes.find(r=>r.id===event.detail.sea&&r.group===(north?'in':'out'));
    if(!sea)return;
    const [first,last]=north?[sea,selected]:[selected,sea];
    if(first.way.at(-1)!=='yangpu'||last.way[0]!=='yangpu')return;
    const stops=[...first.stops,...last.stops.slice(1)];
    combined={...selected,combined:true,id:'joined-'+selected.id+'-'+sea.id,sea,stops,
      title:stops[0]+' → '+stops.at(-1),way:[...first.way,...last.way.slice(1)],
      center:[sea.center[0],Math.max(12,sea.center[1])],zoom:Math.min(1.45,sea.zoom)};
    el('window').close();tracker?.clear();
    chainElement('name').textContent=combined.title;
    el('chain').querySelector('.ship-meta').textContent=event.detail.demo?'洋浦接国际段　/　虚构演练':'洋浦接国际段　/　自主组合';
    chainElement('stops').textContent=stops.join(' → ');
    const qinzhou='钦州换装。核对同一批次箱号、车次、船名航次与两段交接时刻。';
    const yangpu='洋浦接续。核对卸箱、查验、转场用时和下一段最晚接货时间。';
    chainElement('check').replaceChildren(...[
      ...(north?[yangpu,qinzhou]:[qinzhou,yangpu]),
      '分开问价。确认两份报价各自包含的港杂和转运费，避免重复计费。'
    ].map(text=>node('li',text)));
    chainElement('copy').disabled=false;
    chainElement('note').textContent='';
    chainElement('letter').value=throughInquiry(north,sea,selected,combined.title);
    chainElement('sea').textContent='另查国际段 · '+sea.title;
    el('chain').hidden=false;el('history-card').hidden=true;el('services-open').hidden=true;
    el('title').textContent='看洋浦接续';
    el('globe').setAttribute('aria-label','组合假设，未确认开行。'+stops.join('，'));
    globe?.show(combined);companions?.refresh();
    chainElement('resume').focus({preventScroll:true});
    // 组合图可从很长的弹窗进入，顶部还要留出返回首页和助手的位置。
    window.scrollTo({top:0,behavior:'instant'});
  });
  if (!tracker)el('locate').hidden=true;
  const handoff={
    north:['在洋浦向联运方索取箱号、船名、航次，以及能证明后续运输是同一批货的编号。','在广西钦州，核对船何时到港、何时卸箱和转场，再问铁路何时接收、最晚几点交货。','核对铁路运单和实际车次，再查在重庆哪个站下货、实际几点到站。'],
    south:['在重庆核对这批货的铁路运单、始发站、车次和实际发车时间。','在广西钦州核对到站、卸车和交给港口的时间。再查驳船最晚几点收货、实际几点装船和离港。','核对洋浦卸箱回执。如果要接国际航线，请索取同一批货的交接凭证和下一班船的船名、航次。']
  };
  function guides(route) {
    for(const d of el('window').querySelectorAll('.ship-resource'))d.open=false;
    if(route.mode==='intermodal'){
      el('rail-steps').replaceChildren(...handoff[route.id].map(text=>node('li',text)));
      return;
    }
    if(route.mode==='river')return; // 班轮船期表不适用于江海直达线
    const inbound=route.group==='in';
    const port=inbound?'目的港':'始发港';
    el('search-note').textContent='查询 '+route.title+'，把洋浦（Yangpu，中国海南）选为'+port+'，再指定另一港和日期范围。一家查不到，可以换一家再查。';
    el('table-example').textContent=inbound?
      '来港读表示例 · ECX1（2026-11-22 更新版）第一列 OOCL DAFFODIL，ODF/006，盖梅 08-30 至 08-31、洋浦 09-02 至 09-03。':
      '出海读表示例 · SC1（2026-11-03 更新版）第一列 COSCO ITALY，TLY/084，洋浦 09-09 至 09-10、海防 09-10 至 09-11。';
    el('loop').href='https://www.oocl.com/SiteCollectionDocuments/OOCL/eServices/Sailing%20Schedule%20by%20Service/'+(inbound?'ECX1_LT':'SC1%20_LT')+'.pdf#page=1';
    el('loop').textContent='东方海外 '+(inbound?'ECX1':'SC1')+' 船期表示例 · 本批船期另查 ↗';
  }
  function select(route,updateAddress,cargoType='') {
    closeReplay();
    leaveChain();
    linkPicker?.close(false);
    if(route!==selected)tracker?.clear();
    selected=route;
    if(updateAddress)history.replaceState(null,'',product?product.address(route):'?line='+route.id);
    lastChoice.set(route.group,route);
    for(const direction of directions)direction.setAttribute('aria-pressed',String(direction.dataset.shippingGroup===route.group));
    for(const item of routes) {
      const button=buttons.get(item.id);
      button.hidden=item.group!==route.group;
      button.setAttribute('aria-pressed',String(item===route));
    }
    const rail=route.mode==='intermodal';
    if(product){
      el('product-note').textContent=(product.hs?product.label+'。':'')+'历史线路仅供参考，能否接货要问承运人。'+(rail?
        '查船期只看海运段，另问钦州换装和班列时间。':product.question);
    }
    caseStart.hidden=!rail||!window.HainanStory;
    caseStart.textContent=route.id==='north'?'看虚构回放 · 这批货怎样接上重庆班列？':'看虚构回放 · 为什么到港也可能赶不上船？';
    el('bridge-open').hidden=!rail||!window.HainanBridge||!window.ShippingWindow;
    el('bridge-open').textContent=route.id==='north'?'从海外到洋浦，能接上去重庆的船吗？ →':'经洋浦出海，怎样接国际船？ →';
    guides(route);
    const river=route.mode==='river';
    el('schedules').hidden=rail||river;
    el('transfer').hidden=!rail;
    el('departures').textContent=rail?'核对始发进场和钦州换装':river?'核对最晚到港装货时间':'查船期与进场时间';
    const serviceTitle=route.group==='out'?'找出海服务':route.group==='in'?'找到港服务':river?'找江海联运服务':'找联运服务';
    el('services-open').querySelector('strong').textContent=serviceTitle;
    el('services-title').textContent=serviceTitle;
    el('meta').textContent=route.region+'　/　'+route.kind+' · 历史线路';
    el('dest').textContent=route.title;
    el('stops').replaceChildren(...route.stops.map(stop=>node('li',stop)));
    el('event').textContent=route.date+'　'+route.event;
    const dossier=window.HainanFreightFacts?.[route.id];
    const timeline=el('arrivals');
    timeline.replaceChildren();
    const transit=rail?[['广西钦州港',route.id==='north'?'海运转铁路 · 卸箱、交接和发车时刻待核':'铁路转驳船 · 到站、交接和离港时刻待核']]:[];
    if(dossier)for(const [place,time] of [[dossier.origin,dossier.departure],...transit,[dossier.destination,dossier.arrival]]){
      const leg=node('p');leg.append(node('b',place),node('span',time));timeline.append(leg);
    }
    const facts=dossier?[
      ['船名船型',dossier.vesselType],['额定运力',dossier.capacity],[dossier.loadLabel||'当批货量',dossier.loaded+
        (['vietnam','thai-out'].includes(route.id)?'。装卸量不能推算余舱。':'')],
      ['本航次','请向承运方确认船名、班次和剩余舱位']
    ]:[
      ['历史配船',route.ship],['货量与运力',route.capacity],
      ['本航次配船','待承运方确认'],['船期与舱位','须向承运方确认']
    ];
    el('facts').replaceChildren(...facts.flatMap(([key,value])=>[node('dt',key),node('dd',value)]));
    el('evidence').replaceChildren(node('p',route.boundary),node('p',routeAdvice(route)),
      ...(dossier?.details||[]).map(d=>node('p',d.place+'　'+d.text)),
      ...(dossier?.sources||route.sources).map(([source,date,title,url],i)=>{
      const use=dossier?.sourceUses?.[i];
      const link=node('a',(use?use+' ｜ ':'')+source+' · '+date+'《'+title+'》 ↗');
      return Object.assign(link,{href:url,rel:'noopener noreferrer',target:'_blank'});
    }));
    el('ask').textContent=routeAdvice(route);
    el('source').open=false;
    if(log)log.route(route);
    if(cargoType){
      if(cargoChoices.get(route.id)!==cargoType)invalidateInquiry(route.id);
      cargoChoices.set(route.id,cargoType);
    }
    finder?.select(route,cargoType);
    pendingInquiryType=finder?.cargoLabel()||'';
    globe?.show(route);
    companions?.refresh();
    const scope=document.getElementById('companion-scope');
    if(scope)scope.textContent='只根据本页的航线资料回答，问题不会发到外站。';
    const field=document.getElementById('companion-question');
    if(field)field.placeholder='问这条线路，请省去业务信息…';
  }

  const tradeGuides={
    out:['小包直发，还是先备货到海外仓？',
      '用同一批订单询两份价。小包直发要问每件按多重计费、派送和退件各多少钱。海外仓要加上运到海外仓的运费、出入库费、仓租和滞销退运费，再按预计售出的件数分摊。'],
    in:['货到洋浦，谁负责清关、入仓和派送？',
      '先问到港后的申报、提箱、配送和退件由谁负责，分开核实报关费、堆存费、入仓费和末端派送费。货到港不代表已放行。'],
    rail:['这段联运要接国际段吗？',
      '这里只比较洋浦经钦州往返重庆的境内运费。还要跨境运输时，先问在洋浦哪里交货、要等多久、谁办单证。国际运输、海外仓和退件另行询价。'],
    canal:['货到洋浦后还要出海吗？',
      '这里只询南宁经平陆运河到洋浦的江海直达运费。到洋浦后还要转国际航线的，先问在洋浦怎样交接、要等多久、谁办单证。国际运输、海外仓和退件另行询价。']
  };
  const needs=[...el('needs').querySelectorAll('button')];
  let need='ecommerce';
  function chooseService(key) {
    need=key;
    for(const item of needs) {
      item.setAttribute('aria-pressed',String(item.dataset.need===key));
      if(item.dataset.need===key)el('add-service').textContent='把“'+item.textContent+'”加入询价函 →';
    }
    for(const section of el('service-details').children)section.hidden=section.dataset.service!==key;
    window.HainanExport?.render(document.getElementById('export-aid'),selected,key);
  }
  document.getElementById('export-aid').addEventListener('hainan-export-change',event=>{
    invalidateInquiry(event.detail?.routeId);
    forms.get(event.detail?.routeId)?.editor.checkSupplement();
  });
  for(const item of needs)item.addEventListener('click',()=>chooseService(item.dataset.need));
  el('services-open').addEventListener('click',()=>{
    el('services-route').textContent='询价方向　'+selected.title;
    const [heading,description]=tradeGuides[selected.group];
    el('ecommerce-question').textContent=heading;
    el('ecommerce-guide').textContent=description;
    chooseService(need);
    el('services').showModal();
    el('services').scrollTop=0;
  });
  el('services-close').addEventListener('click',()=>el('services').close());

  // Detach each draft with its route. A change of destination must never repurpose a quote.
  if(window.ShippingInquiry) {
    el('inquire').disabled=false;
    function startInquiry(service) {
      if(!forms.has(selected.id)) {
        const host=node('div');
        const routeId=selected.id;
        const editor=window.ShippingInquiry.mount(host,()=>invalidateInquiry(routeId));
        editor.setRoute(selected);
        forms.set(selected.id,{host,editor});
      }
      const {host,editor}=forms.get(selected.id);
      // A selection can introduce a draft once. Reopening it normally must not replay an old conflict.
      editor.setCargoHint?.(pendingInquiryType);
      editor.checkSupplement();
      if(service && !editor.addService?.(service)) {
        el('add-service').textContent='暂时无法加入，请在询价函中勾选';
        return;
      }
      pendingInquiryType='';
      if(service)el('services').close();
      // Keep the direction in view when a long inquiry is scrolled to its last lines.
      el('dialog-title').textContent='询价 · '+selected.title;
      el('form').replaceChildren(host);
      dialog.showModal();dialog.scrollTop=0;
    }
    el('inquire').addEventListener('click',()=>startInquiry());
    if(product){
      el('product-inquire').hidden=false;
      el('product-inquire').addEventListener('click',()=>startInquiry());
    }
    draftFor=()=>startInquiry();
    el('add-service').disabled=false;
    el('add-service').addEventListener('click',()=>startInquiry(need));

  } else el('hint').textContent='询价工具未载入，请参考上方提示自行联系承运方。';
  el('close').addEventListener('click',()=>dialog.close());
  // Native dialogs restore the actual opener. Do not send keyboard users to a second,
  // usually offscreen, copy of the action at the bottom of the archive.
  function restoreIfLost(panel,fallback){
    if(!panel.open && (document.activeElement===document.body||panel.contains(document.activeElement))){
      fallback.focus({preventScroll:true});
    }
  }
  dialog.addEventListener('close',()=>restoreIfLost(dialog,el('inquire')));

  // Each tool retains a separate, in-memory form per direction until the page is left.
  function attachTool(triggerId,panelId,bodyId,tool) {
    const hosts=new Map(), panel=el(panelId), button=el(triggerId);
    const refresh=()=>{ if(panel.open)hosts.get(selected.id)?.view?.refresh?.(); };
    window.addEventListener('pageshow',refresh);
    window.addEventListener('focus',refresh);
    document.addEventListener('visibilitychange',refresh);
    button.hidden=false;
    button.addEventListener('click',()=>{
      if(tool) {
        if(!hosts.has(selected.id)) {
          const host=node('div');
          const view=tool.mount(host,selected);
          hosts.set(selected.id,{host,view});
          if(view?.invalidateInquiry){
            if(!reviews.has(selected.id))reviews.set(selected.id,[]);
            reviews.get(selected.id).push(view);
          }
        }
        const entry=hosts.get(selected.id);
        entry.view?.refresh?.();
        el(bodyId).replaceChildren(entry.host);
      }
      panel.showModal();
      refresh();
      panel.scrollTop=0;
    });
    el(panelId+'-close').addEventListener('click',()=>panel.close());
    panel.addEventListener('close',()=>restoreIfLost(panel,button));
  }
  attachTool('departures','window','timetable',window.ShippingWindow);
  if(window.ShippingOffers)attachTool('compare','offers','prices',window.ShippingOffers);

  finder=window.HainanFreightSearch?.mount(routes,(route,cargo)=>{
    tracker?.clear();
    select(route,true,cargo);
    if(!el('log').hidden)el('archive').click();
  },()=>draftFor?.());
  if(product && finder?.sailing){
    el('calls').onclick=()=>finder.sailing(...window.HainanShippingOpportunity.ports(selected));
  }

  if (companions) {
    function mapView(){
      if(scene)return {key:'example/'+scene.step,label:'两港联运 · 虚构回放',marked:true,
        description:'本幕最后一份模拟回报在'+scene.place+'，不是实时船位。'};
      if(combined)return {key:combined.id,label:combined.title,marked:true,
        description:'正在看洋浦接续假设，未确认同批或班次。'};
      const link=linkPicker?.view();
      if(link){
        const leg=link.calc;
        const description=leg ? link.from+'与'+link.to+'之间预计约'+leg.nm.toLocaleString('zh-CN')+'海里，航行'+window.HainanSeaPorts.daysText(leg.days)+
          (leg.via.length?'，途经'+(window.HainanGlobeLinks.ISLES.includes(link.from)?leg.via:[...leg.via].reverse()).join('、'):'')+'。不含等泊和中转时间。':
          link.from+'关联的港口中，'+link.reported+'个有历史报道，'+link.estimated+'个只能估算距离。';
        return {key:'link/'+link.from+'/'+(link.to||'')+'/'+(leg?.nm||''),label:leg?link.from+' — '+link.to:link.from+'的港口资料',marked:true,link:true,
          description,guide:leg?.code?'点“查航线运价”核对进口方向、箱型和箱数，再点“拟询价函”。如需出口，请另向货代询价。':
            leg?'点“查航线运价”，补选境外起运港，再核对海南到内地这一段的费用。':'先选一个港口。打开测算线路后可查进口运价、拟询价函。'};
      }
      const source=el('globe').dataset.portSource;
      if(source&& !el('port-card').hidden)return {key:'port/'+source+'/'+document.getElementById('ports-ship').textContent,
        label:el('title').textContent,description:el('stamp').textContent,marked:true};
      if(!el('unmark').hidden)return {key:'manual',label:'自填回报',marked:true,
        description:'地球标的是你自填的回报，未向承运方验证。'+el('stamp').textContent.split('，')[0]+'。'};
      return {key:el('log').hidden?'archive':'tracking/'+el('log').dataset.sheet,label:selected.title,marked:false};
    }
    function context(){
      const view=mapView();
      return {key:'shipping/'+selected.id+'/'+view.key,label:view.label,route:selected,
        intro:view.marked?view.description+'可返回线路核对资料。':!el('log').hidden?
          (el('log').dataset.sheet==='sample'?'当前是虚构演练。':'按本页自填记录核对。')+'我能帮你看预计到达和缺少的回报。':
          '我可以帮你核对到港和离港记录，分清船能装多少、实际装了多少。最新船期和剩余舱位请问承运人。',
        suggestions:view.link?['测算线路有船在开吗？','怎么查运价和询价？']:scene?['这票货最后报到哪里？','哪些还要向货代确认？']:combined?['这条线能直接订吗？','哪里需要换装？','怎么回到航线？']:view.marked?['船现在在哪里？','这艘船运的是我的货吗？','怎么回到航线？']:
          !el('log').hidden?['这批货还差哪些回报？','何时能到？','询价要问什么？']:questions};
    }
    const refreshScope=()=>{
      companions.refresh();
      const field=document.getElementById('companion-question');
      if(field)field.placeholder='问当前线路或到发记录…';
    };
    const observer=new MutationObserver(refreshScope);
    for(const id of ['log','unmark','port-card'])observer.observe(el(id),{attributes:true,attributeFilter:['hidden','data-sheet']});
    observer.observe(el('stamp'),{childList:true});
    // Use the public, order-isolated scope. This page has no order provider and does not send prompts.
    companions.register('policy',{
      context,
      fieldList:()=>[],
      ask(question,{context}) {
        const route=context.route;
        const view=mapView();
        if(scene)return {answer:view.description+'\n'+(scene.step==='thai-in'?
          '林查班仅是备选终点。请向货代核实是否获准补收或已改配，索取实际接收与装船回执。':
          '请核对同批回执、实际到发和交接时刻。接收、装船、启运、签收需要各自的凭证。')+'回到线路可自填本批记录。',
          source:'虚构回放 · 本机未外发',noQuery:true,links:[]};
        if(combined)return {answer:'组合示意，未确认开行。'+combined.stops.join(' → ')+'。\n'+
          '请向联运方核对同批次交接凭证、钦州换装和洋浦转运，两个窗口都需要留足时间。点“问货代能否全程承运”整理两段问题。点“回到洋浦交接试算”核对，或点“回到境内联运”恢复原线路。',
          source:'组合假设 · 本机未外发',noQuery:true,links:[]};
        if(view.link)return {answer:view.description+'\n'+view.guide+'历史报道和里程估算都不能证明现在有船。船期、舱位和运价请向船公司或货代确认。点击“返回航线档案”可回到所选线路。',
          source:'航线对照 · 本机未外发',noQuery:true,links:[]};
        if(view.marked)return {answer:view.description+'\n请核对本航次的船名、航次号与承运人的装船回执。单凭船位不能判断这批货是否在船上。点“返回线路”再看港序和到发。',source:'地图核对 · 本机未外发',noQuery:true,links:[]};
        const dossier=window.HainanFreightFacts?.[route.id];
        const ship=dossier?[dossier.vesselType,dossier.capacity,dossier.loaded].join('。')+'。':route.ship+'。'+route.capacity+'。';
        const position='本线路未核实当前配船。'+'历史线路的移动箭头只演示方向。'+(ports?'点“查港口船位”可找到三个港口的外部查询入口。船在港口附近，不代表船上有这批货。':'')+'请向承运方索取本航次船名、航次号和 IMO 或 MMSI 编号。';
        const history='线路参考港序　'+route.stops.join(' → ')+'。'+(dossier?dossier.departure+'。'+dossier.arrival+'。':route.date+'，'+route.event)+'\n历史配船与货物资料　'+ship+' '+route.boundary;
        const times=route.mode==='river'
          ? '向承运方确认装船作业区、最晚到港装货时间和预计航程。点“核对最晚到港装货时间”试算余量，试算不保证装船。'
          : route.mode==='intermodal'
          ? '向联运方确认本批是否在钦州换装。点“核对始发进场和钦州换装”，可分开算两次交接。换装要问清抵达时刻、含等待的作业总时长和下一段最晚交接时刻，不能拿发车或开船时间代替。'
          : '点“查船期与进场时间”，核对最晚进场时间。进场试算不保证装船。';
        const ask=(product?product.label+' · '+product.question+' 请先确认能否接货。':'')+routeAdvice(route)+' 点“拟询价函”，填写货品、货量和备货日，核对后再自行发送。拿到两份报价后，先确认双方报的是同一段运输、包含相同的费用，再比较总价和交期。';
        const market=finder?.answer()||'本班航次、余舱、运价待确认。';
        const answers=[position+'\n历史资料　'+ship+'本航次配船仍需确认。',history+'\n'+times,market+'\n'+ask+'\n'+times,market];
        const index=questions.indexOf(question);
        const progress=log?.brief();
        const answer=progress?progress+'\n'+(index===2?ask:route.mode==='intermodal'?'请按本批铁路运单和船名航次分段核实。':'请按本批船名航次核实，历史到发记录不能代替本批回报。'):
          index>=0?answers[index]:market+'\n历史线路　'+history+'\n'+position+'\n'+times+'\n'+ask;
        return {answer,source:'航运试点 · 本机未外发',noQuery:true,
          links:progress?[]:(dossier?.sources||route.sources).map(([source,date,title,url],i)=>({url,title:[dossier?.sourceUses?.[i],source,date,title].filter(Boolean).join(' · ')}))};
      }
    });
  }
  select(selected,false);
  el('start').hidden=true;
  el('main').hidden=false;
  if (location.hash==='#search'&&!el('find').hidden)el('find').click();
  function openScheduleFromLink(){
    if (location.hash==='#sailings' && el('calls') && !el('calls').hidden && !document.querySelector('dialog[open]')) el('calls').click();
  }
  openScheduleFromLink();
  window.addEventListener('hashchange',openScheduleFromLink);
  if (location.hash==='#replay'&&!caseStart.hidden)openReplay();
  if (location.hash==='#connect'&&!el('bridge-open').hidden)resumeConnection();
  if (location.hash==='#ports') ports?.open();
  if (location.hash==='#track') {log?.open();el('follow').scrollIntoView({block:'center'});}
  if (location.hash==='#export' || (!location.hash && product?.services)) el('services-open').click();
})();
