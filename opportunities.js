(() => {
  'use strict';
  const el=id=>document.getElementById(id);
  const products=window.HainanProducts, market=window.HainanMarket, table=window.OpportunityRates;
  if(!products||!market||!table||!window.OpportunityMath)return;
  const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const outside=(url,text)=>'<a href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">'+esc(text)+' ↗</a>';
  const tabs={market:'市场行情',case:'同行案例',supply:'寻找货源',buyer:'寻找客户',calc:'投资测算',route:'海南落地'};
  const discovery=window.HainanDiscovery;
  const keyFor=p=>p.byCode?'hs='+p.hs:'product='+p.id;
  const url=(p,tab)=>'opportunities.html?'+keyFor(p)+'&amp;tab='+tab;
  const tabLink=(p,tab,label)=>'<a data-next="'+tab+'" href="'+url(p,tab)+'">'+label+' →</a>';
  const action=(p,flow,label,suffix='')=>'<a class="secondary" data-flow="'+flow+'" href="shipping.html?'+keyFor(p)+'&amp;flow='+flow+suffix+'">'+label+' →</a>';
  const tariffYear='2026 年税则';
  const notice='https://gss.mof.gov.cn/gzdt/zhengcefabu/202512/t20251231_3981044.htm';
  const policy='https://www.gov.cn/gongbao/2025/issue_12226/202508/content_7036967.html';
  const beefNotice='https://www.mofcom.gov.cn/zcfb/zgdwjjmywg/art/2026/art_eb20ffdc45374e469571312d1498beda.html';
  const beefCodes=new Set(['02011000','02012000','02013000','02021000','02022000','02023000']);
  const risk={
    beef:'2026 至 2028 年进口牛肉涉及保障措施。先核实原产国、配额和措施是否适用，不能照搬以往减免案例。',
    wine:'单做灌装或贴标有微小加工风险。先把完整工艺交主管部门核对，再考虑投资。',
    valve:'先看阀门材质、设计压力和用途，再核对项目是否受限。还要问客户能否变更生产地。',
    pearl:'先区分养殖裸珠与已加工珍珠，再核对税号。首饰成品不能套用裸珠的税号。',
    rubber:'天然胶乳和固体橡胶的税号不同。先拿成分和状态说明，再问进口成本。',
    fish:'冷鲜、冷冻和烟熏的税号可能不同，先核对进口状态和冷链用时。',
    coffee:'已有协定优惠的生豆，实际要交的关税可能很少。先看原产地证明。',
    cocoa:'可可膏、可可豆和成品巧克力分开报价，避免用成品税率算原料。'
  };
  const facts={pearl:'海南加工案例',rubber:'海南加工案例',coffee:'海南内销和出口',cocoa:'海南内销案例',
    beef:'措施调整前的案例',fish:'外省出口参考',wine:'外省出口参考',valve:'海南设备进口参考'};
  function rateText(code) {
    const [mfn,,temp]=table.rows[code];
    return (mfn==null?'最惠国税率待查':'最惠国 '+mfn+'%')+
      (temp!=null?' · 暂定 '+temp+'%':'')+(beefCodes.has(code)?' · 查保障措施':'');
  }
  function links(code){
    const [,page,,extra]=table.rows[code];
    return '<div class="sources"><a href="./?trade=1&amp;hs='+code+'">查税号 '+code+'</a>'+
      outside(table.annual+'#page='+page,'税则第 '+page+' 页')+(extra?outside(table.provisional+'#page='+extra,'暂定税率表第 '+extra+' 页'):'')+
      (beefCodes.has(code)?outside(beefNotice,'商务部公告'):'')+'</div>';
  }
  function matches(code,filter){
    const [rate]=table.rows[code];
    if(!filter)return true;
    if(filter==='unknown')return rate===null;
    if(rate===null)return false;
    if(filter==='above')return rate>10;
    return filter==='high'?rate>=10:filter==='low'&&rate<10;
  }
  let selected=null, tab='market', mode=discovery?'high':'products', goods=null, busy=false, failed=false, page=0;
  let picks=false, visibleCodes=[], returnCode='', firstView=true;
  const state=new Map(), size=15;
  const progress=key=>{if(!state.has(key))state.set(key,{});return state.get(key);};
  const search=el('search'), industry=el('industry'), rate=el('rate');
  const originalBands=Array.from(rate.options,o=>[o.text,o.value]);
  function filters(){
    const high=mode==='high';
    industry.hidden=mode==='codes';
    industry.replaceChildren(new Option('全部行业',''));
    if(high)for(const [id,[label]] of Object.entries(discovery.groups))industry.add(new Option(label,id));
    else for(const group of new Set(products.map(p=>p.group)))industry.add(new Option(group,group));
    const bands=high?[['10% 及以上',''],['恰好 10%','exact'],['高于 10%','above'],['15% 及以上','15'],['20% 及以上','20']]:originalBands;
    rate.replaceChildren(...bands.map(([label,value])=>new Option(label,value)));
    el('picks').hidden=!high;
    for(const b of el('mode').children)b.setAttribute('aria-pressed',String(b.dataset.mode===mode));
    search.placeholder=mode==='codes'?'输入品名或税号，例如 0901':high?'搜原料、成品、客户或税号':'搜咖啡、阀门、原料或税号';
  }
  function productCard(p) {
    return '<a class="product" data-product="'+p.id+'" href="'+url(p,'market')+'"><h3>'+p.name+'</h3>'+
      '<span>'+p.input+' → '+p.output+'</span><span class="rate">'+rateText(p.hs)+'</span>'+
      '<p>'+risk[p.id]+'</p><div class="foot">'+facts[p.id]+'<strong>看案例、运输和成本 →</strong></div></a>';
  }
  function codeCard([code,[,names]]){
    const p=products.find(item=>item.hs===code);
    return '<div class="code"><b>'+code+'　'+esc(names.at(-1))+'</b>'+
      '<p class="muted">'+esc(names.slice(0,-1).join(' › '))+'</p><span class="rate">'+rateText(code)+'</span>'+
      links(code)+(discovery?.item(code)?materialLink(code):'')+
      (p?'<a data-product="'+p.id+'" href="'+url(p,'market')+'">看'+p.name+'案例 →</a>':'')+'</div>';
  }
  async function getGoods(){
    if(goods||busy)return;
    busy=true; failed=false; renderList();
    try{
      const res=await fetch('policy-index.json',{credentials:'omit',referrerPolicy:'no-referrer'});
      if(!res.ok)throw Error('index');
      const data=await res.json(), rows=Object.entries(data.goods);
      if(data.tariff?.sha256!==table.digest || rows.length!==Object.keys(table.rows).length ||
        rows.some(([code,[page,names]])=>!Array.isArray(names)||table.rows[code]?.[1]!==page))throw Error('index mismatch');
      goods=rows.sort(([a],[b])=>a.localeCompare(b));
    }catch{failed=true;}
    finally{busy=false;if(mode==='codes')renderList();}
  }
  function renderList(){
    const codes=mode==='codes', term=search.value.trim().toLowerCase().replace(/\s+/g,'');
    const query=/^\d{10}$/.test(term)?term.slice(0,8):term;
    el('related').replaceChildren();
    el('download').hidden=true;
    if(mode==='high'){highList(query,term!==query);return;}
    el('basis').innerHTML='按进口原料的 2026 年最惠国税率筛选。10% 只是找产品的起点。实际交多少要看进口日期、原产地和适用税率。'+
      (codes?'本站收录 8,972 个税号，1,085 项税率待查。只标出已核对的 12 项暂定税率，其他税号也可能有优惠。':'')+
      (term!==query?'已按前 8 位 '+query+' 查找。':'')+' '+outside(notice,'看税率调整公告');
    el('page').innerHTML='';
    const results=el('results');
    if(codes && !goods){
      el('summary').textContent=failed?'税目资料没能打开':'正在打开税目…';
      results.innerHTML=failed?'<button class="secondary" data-retry>重新加载</button> 或切回“看加工案例”继续。':'';
      return;
    }
    const included=text=>text.toLowerCase().replace(/\s+/g,'').includes(query);
    const items=codes?goods.filter(([code,[,names]])=>matches(code,rate.value)&&
      (/^\d+$/.test(query)?code.startsWith(query):names.some(included))):
      products.filter(p=>(!industry.value||industry.value===p.group)&&matches(p.hs,rate.value)&&
        (/^\d+$/.test(query)?p.hs.startsWith(query):[p.name,p.input,p.output,p.process,...p.tags,...(p.aliases||[])].some(included)));
    if(!codes && !query)items.sort((a,b)=>Number(matches(b.hs,'high'))-Number(matches(a.hs,'high')));
    el('summary').textContent=items.length+(codes?' 个税目':' 个加工方向');
    results.className=codes?'':'grid';
    results.innerHTML=items.slice(page*size,page*size+size).map(codes?codeCard:productCard).join('');
    if(!items.length)results.innerHTML='<div class="code">这个范围里没有找到。可换个原料名或税号，也可以放宽筛选。<div class="actions">'+
      (!codes?'<button class="secondary" data-mode="codes">去全部税目里找</button>':'')+'<button class="plain" data-reset>清除筛选</button></div></div>';
    if(items.length>size)el('page').innerHTML=(page?'<button class="secondary" data-move="-1">上一页</button>':'')+
      '　第 '+(page+1)+' / '+Math.ceil(items.length/size)+' 页　'+((page+1)*size<items.length?'<button class="secondary" data-move="1">下一页</button>':'');
  }
  function changeMode(next){
    if(next==='high'&&!discovery)return;
    mode=next;page=0;picks=false;filters();
    if(mode==='codes'&&!goods)getGoods();
    else renderList();
  }
  const reset=()=>{search.value=industry.value=rate.value='';page=0;picks=false;renderList();search.focus();};
  for(const f of [search,rate,industry])f.addEventListener('input',()=>{page=0;renderList();});
  el('catalog').addEventListener('click',e=>{
    const b=e.target.closest('button');if(!b)return;
    if(b.dataset.mode)changeMode(b.dataset.mode);
    else if(b.hasAttribute('data-shortlist')){picks=!picks;page=0;renderList();}
    else if(b.id==='download')download();
    else if(b===el('reset')||b.hasAttribute('data-reset'))reset();
    else if(b.hasAttribute('data-retry'))getGoods();
    else if(b.dataset.move){page+=Number(b.dataset.move);renderList();el('summary').scrollIntoView();}
  });
  const highSize=24;
  const currentFilter=()=>({query:search.value.trim().replace(/\s/g,'').replace(/^(\d{8})\d\d$/,'$1'),group:industry.value,band:rate.value,picks});
  function materialLink(code){
    const p=discovery.item(code);
    return '<a class="hs-next" data-hs="'+code+'" href="'+url(p,'market')+'">'+(p.onlyReview?'核对准入':p.topic?'看加工方向和成本':'核对原料和成本')+' →</a> ';
  }
  function materialCard(code){
    const p=discovery.item(code);
    const sub=p.onlyReview?'先查准入，暂不试算':p.blocked?'进口牛肉保障措施需核实':p.topic?esc(p.topic.make):'查规格、税率和适用条件';
    return '<a class="hs-row" data-hs="'+code+'" href="'+url(p,'market')+'">'+
      '<span class="hs-item"><b>'+esc(p.name)+'</b><small>'+code+'　'+esc(discovery.groups[p.group][0])+'</small></span>'+
      '<span class="hs-pct">'+p.mfn+'%'+(p.temp!=null?'<small>暂定 '+p.temp+'%</small>':'')+'</span>'+
      '<span class="hs-target">'+sub+'</span><span aria-hidden="true">→</span></a>';
  }
  function highList(query,tenDigit){
    const sub=el('picks').querySelector('button');
    sub.setAttribute('aria-pressed',String(picks));
    sub.textContent=picks?'已选优先调研 · 显示全部':'只看优先调研的 100 项';
    sub.disabled=!window.HainanPriority;
    const list=visibleCodes=discovery.find(currentFilter());
    if(page*highSize>=list.length)page=0;
    el('basis').innerHTML=(tenDigit?'已按前 8 位 '+query+' 查找。':'')+
      '按 2026 年进口最惠国税率筛选。实付税率可能更低，能否免税还要核实。 '+outside(notice,'税率依据');
    const related=query?products.filter(p=>[p.name,p.input,p.output,...p.tags,...(p.aliases||[])].some(s=>s.includes(query))||p.hs===query):[];
    el('related').innerHTML=related.length?'<p class="sources">另看案例'+related.map(p=>
      '<a data-product="'+p.id+'" href="'+url(p,'market')+'">'+p.name+' · '+p.hs+'（'+rateText(p.hs)+'） →</a>').join('')+'</p>':'';
    el('summary').textContent=list.length.toLocaleString('zh-CN')+' 个税号';
    const results=el('results');
    results.className='hs-results';
    el('download').hidden=!list.length;
    if(list.length){
      results.innerHTML='<div class="hs-row hs-head"><span>进口商品与税号</span><span>最惠国税率</span><span>可以先研究什么</span><span></span></div>'+
        list.slice(page*highSize,(page+1)*highSize).map(materialCard).join('');
    }else{
      results.innerHTML='<div class="code">当前范围没有找到。也可能是税率较低、尚未收录税率，或品名不同。<div class="actions">'+
        '<button class="secondary" data-mode="codes">去全部税目查</button><button class="plain" data-reset>清除筛选</button></div></div>';
    }
    el('page').innerHTML=list.length<=highSize?'':(page?'<button class="secondary" data-move="-1">上一页</button>':'')+
      '　第 '+(page+1)+' / '+Math.ceil(list.length/highSize)+' 页　'+((page+1)*highSize<list.length?'<button class="secondary" data-move="1">下一页</button>':'');
  }
  function download(){
    if(mode!=='high'||!visibleCodes.length)return;
    const blob=new Blob([discovery.csv(visibleCodes)],{type:'text/csv;charset=utf-8'});
    const a=document.createElement('a');
    a.href=URL.createObjectURL(blob);a.download='海南选品-2026最惠国税率-'+visibleCodes.length+'项.csv';
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
  function restoreList(code){
    const v=discovery?.recall(code);
    if(!v)return;
    search.value=v.query;industry.value=v.group;rate.value=v.band;picks=v.picks;
    page=Math.floor(discovery.find(v).indexOf(code)/highSize);
    returnCode=code;
  }
  function highPanel(p){
    const study=p.topic;
    const path='<p class="muted">税则原文层级　'+esc(p.path)+'</p>';
    const known=market[p.hs]||(p.exact&&market[p.exact.id]);
    return '<h2>'+ (p.onlyReview?'先核实能否进口':study?'这项原料可以怎么用？':'先确认原料和用途')+'</h2>'+
      (study?'<p class="lead">'+esc(study.make)+'</p><p><strong>可以先问</strong>　'+esc(study.buyer)+'</p><p>'+esc(study.check)+'</p>':
        p.onlyReview?'':'<p>这个税号还没有核实具体加工方向。先拿原料规格、样品和拟生产的成品清单，核实能否加工及试产损耗。</p>')+
      (study?'<p class="muted">这是调研建议。买方需求、加工可行性和订单均待确认。</p>':'')+
      '<hr><h3>进口时实际交多少税？</h3><p class="rate">'+p.hs+'　'+rateText(p.hs)+'</p>'+
      '<p class="note">'+p.guard+'</p>'+path+links(p.hs)+
      '<div class="sources"><a href="./?policy=home&amp;material='+p.hs+'">核对进海南的征税清单 →</a>'+
      '<a href="./?policy=processing">看加工后卖内地的条件 →</a></div>'+
      (p.onlyReview?'':'<hr><h3>有没有市场？</h3>'+(known?'<p>'+known.what+'</p><p>'+known.limit+'</p><div class="sources">'+
        outside(known.url,known.publisher+' · '+known.date)+'</div>':
        '<p>尚未收录与这项原料相符的进口规模或成交价。先问买家每月用量、交货地和能接受的到货价，再向供应商问成本。</p>')+
      '<div class="actions">'+tabLink(p,'buyer','准备给买家的问题')+tabLink(p,'calc','算到海南值不值')+tabLink(p,'route','查洋浦运输')+'</div>');
  }
  function investigate(p){
    if(p.exact)return casePanel(p.exact,p);
    const extra=market[p.hs];
    return '<h2>这个税号在海南办过减免吗？</h2><p>本站还没有核实同一税号、相同工艺的减免案例。</p>'+
      (extra?'<p>'+extra.what+extra.limit+'</p><div class="sources">'+outside(extra.url,extra.publisher+' · '+extra.date)+'</div>':'')+
      '<p>先让加工厂确认能否按你的规格试产，再核对成品税号、备案范围和实际工序。</p>'+
      '<p class="note">即使增值达到 30%，也要核实主体、备案、料件和排除情形。仅凭进口税号不能认定享惠。</p>'+
      '<div class="sources">'+outside(policy,'海关总署 2025 年第 158 号公告')+
      '<a href="./?policy=home&amp;registry=filing">查看历史转备案公告 →</a></div>'+
      '<div class="actions">'+tabLink(p,'supply','写给供应商')+tabLink(p,'route','核对加工和运输')+'</div>';
  }
  function marketPanel(p){
    const m=market[p.id];
    return '<h2>这类生意有多大？</h2><div class="stat">'+m.figure+'</div><p>'+m.what+'</p><p>'+m.limit+'</p>'+
      '<div class="sources">'+outside(m.url,m.publisher+' · '+m.date)+'</div><hr>'+
      '<h2>进口什么，做成什么？</h2><p>'+p.input+' → '+p.output+'</p><p>'+p.process+'。</p>'+
      '<p class="rate">'+tariffYear+' · '+rateText(p.hs)+'</p><p class="note">'+risk[p.id]+'</p>'+
      (p.id==='coffee'&&discovery?.item('21011100')?'<p>如果直接进口咖啡浓缩精汁，要另查税号。</p>'+materialLink('21011100'):'')+
      '<p class="muted">这里选了一种可能用到的原料。具体税号和实际税率，请按进口时的规格、原产地和政策确认。本站只列出部分暂定税率。</p>'+
      links(p.hs)+'<div class="actions">'+tabLink(p,'case','看同行怎么做')+tabLink(p,'route','到洋浦怎么运')+'</div>';
  }
  function casePanel(p,destination=p){
    const x=p.example;
    return '<h2>'+facts[p.id]+'</h2><p>'+x.text+'</p><div class="sources">'+outside(x.url,x.title+' · '+x.date)+'</div>'+
      '<hr><h2>换成你的工厂，先查什么？</h2><p>'+risk[p.id]+'</p><p>'+p.landing+'</p>'+
      '<p class="note">准备卖到内地，先查企业、备案、料件和工序是否符合要求。有些货物或工序即使增值达到 30%，也不能免进口关税。出口另看目的地要求。</p>'+
      '<div class="sources">'+outside(policy,'海关总署 2025 年第 158 号公告')+
      '<a href="./?policy=home&amp;registry=filing">查历史转备案名单 →</a></div><div class="actions">'+
      tabLink(destination,'supply','接下来问原料商')+tabLink(destination,'calc','先算一笔账')+'</div>';
  }
  function contacts(p,kind){
    const buy=kind==='supply';
    const suggestion=buy?p.sourcing:p.buyer;
    const key=p.id+'/'+kind, draft=progress(key);
    const sample=buy?'我想采购'+p.input+'，在海南加工。请按相同规格列出产地、可提供的原产地证明、最小订货量、样品费、最早发货日及报价有效期。请分别报出厂价和运到洋浦的价格，写明币种、单位和没包含的费用。':
      (p.byCode?'我们在评估用'+p.input+'在海南加工。'+(p.topic?'初步考虑'+p.process+'。':'想了解你们需要的成品。'):'我们准备在海南生产'+p.output+'，想先送样。')+
      '请问你们对规格、检测、产地和包装有什么要求？首批能试多少、送到哪里、目标到仓价和付款周期是多少？如需出口，谁负责进口清关和当地认证？';
    return '<h2>'+(buy?'找谁买，怎么问价？':'先找谁试销？')+'</h2><p>'+suggestion+'</p>'+
      '<p class="muted">这是找'+(buy?'供应商':'客户')+'的建议。还没有核实哪家正在'+(buy?'供货':'下单')+'。</p>'+
      '<h3><label for="draft">可以这样问</label></h3><textarea id="draft" spellcheck="false" maxlength="2400">'+esc(draft.text??sample)+'</textarea>'+
      '<div class="actions"><button class="secondary" type="button" id="copy">复制这段话</button><span class="muted" id="copy-state" role="status">只在此页编辑，不会发送。离开前请复制。</span></div><hr>'+
      (buy?'<p>'+p.freight+'</p><div class="actions">'+action(p,'in','问进港运费')+
        '<a href="./?policy=home&amp;registry=supplier">查海南自产货物名单 →</a></div>':
        '<p>内销要问到仓价，出口还要问平台佣金、尾程配送和退货费用。两条路分开算。</p><div class="actions">'+action(p,'out','查洋浦出海路线')+tabLink(p,'calc','比较多赚多少')+'</div>')+
      '<div class="actions">'+action(p,'services',buy?'找集采、拼箱和代办':'找跨境电商物流和代办')+'</div>';
  }
  const routes=[
    ['in','vietnam','原料进海南','越南盖梅 → 洋浦'],
    ['rail','north','海南卖往西南','洋浦 → 广西钦州 → 重庆'],
    ['rail','south','西南经海南出海','重庆鱼嘴 → 广西钦州 → 洋浦'],
    ['out','thai-out','海南发往海外','洋浦 → 南沙 → 泰国林查班']
  ];
  function routePanel(p){
    const history=p.hs==='08011200'?'<section class="flow"><h3>椰子曾从印尼帕鲁港直达洋浦</h3>'+
      '<p>据 2025 年 10 月报道，当年 5 月这条椰子专线已按周运行。报道提到的约 7 天运输时间只供回看。当前班次、承运条件和抵港时间需再问船公司。</p>'+
      '<div class="sources">'+outside('https://m.12371.gov.cn/content/2025-10/07/content_500005.html','新华社客户端 · 七一网转载 · 2025-10-07')+'</div>'+
      '<p class="muted">本页下方的进港示例从越南出发，不能代替帕鲁航线报价。</p></section>':'';
    const lines=routes.map(([flow,id,purpose,title])=>{
      const line=window.HainanShippingData?.routes?.find(r=>r.id===id);
      const detail=line?'<details><summary>看历史到发、船型和货量</summary><p>'+line.date+'　'+line.event+'</p>'+
        '<p>'+line.kind+' · '+line.ship+'。'+line.capacity+'。</p><p class="muted">'+line.boundary+'</p>'+
        '<div class="sources">'+line.sources.map(([name,date,,url])=>outside(url,name+' · '+date)).join('')+'</div></details>':
        '<p>运输记录暂时打不开，请进货运页重试。</p>';
      return '<section class="flow"><h3>'+purpose+'</h3><p>'+title+'</p>'+detail+
        action(p,flow,flow==='rail'?'看换装和问价':'查船期和问价',id==='south'?'&amp;line=south':'')+'</section>';
    }).join('');
    return '<h2>在海南先做一小批</h2><p>'+p.landing+'</p><p>'+p.freight+'</p>'+
      '<div class="actions">'+action(p,'services','找跨境电商物流、集采、拼箱和代办')+'</div><hr>'+
      '<h2>货怎么走？</h2><p class="note">以下用过去跑过的线路举例，不能证明承运人会接你的'+p.name+'。当前船期、余舱、运价要再问承运人。本站未接入实时船位。</p>'+
      history+lines+'<div class="actions">'+tabLink(p,'calc','拿到运费后重新算')+'</div>';
  }
  const labels={base:'全年进口原料计税金额',rate:'现行方案实际关税率（%）',gain:'全年新增毛利（可填负数）',transport:'每年多花的物流费',
    operate:'每年多花的厂房和人工费',other:'每年其他新增费用',setup:'一次性投入'};
  const examples={domestic:{base:'5000000',rate:'8',transport:'125000',operate:'160000',other:'35000',setup:'240000'},
    export:{gain:'350000',transport:'150000',operate:'120000',other:'90000',setup:'240000'}};
  const money=v=>(v<0n?'−':'')+(Number(v<0n?-v:v)/100).toLocaleString('zh-CN',{maximumFractionDigits:2})+' 元';
  function outcome(p,mode,values){
    const result=window.OpportunityMath.evaluate(p.id,mode,values);
    if(result.error)return result;
    const {net,gross,first,threshold,cost,months}=result;
    const change=(v,word)=>v===0n?'收支持平':(v>0n?'多'+word:'少'+word)+money(v<0n?-v:v);
    const domestic=mode==='domestic';
    const back=months==null?'按这个结果，没有每年结余可用于回本。':months===0n?'没有一次性投入。':'约需 '+months+' 个月收回投入，按每月收益相同估算，未计资金成本。';
    return {html:'<strong class="'+(net<0n?'loss':'accent')+'">'+(domestic?'若全免进口关税，':'')+'每年'+change(net,'赚')+'</strong>'+
      '<p>'+(domestic?'假设能省的进口关税':'出口新增毛利')+' '+money(gross)+'，减去每年新增费用 '+money(cost)+'。</p>'+
      '<p>计入一次性投入，第一年'+change(first,'留')+'。'+back+'</p>'+
      (domestic?'<p>若不能免税，每年还要多付 '+money(cost)+' 的新增费用。要抵消这些费用，实际减免额至少要达到原料计税金额的 '+(threshold/10000n)+'.'+String(threshold%10000n).padStart(4,'0')+'%（向上取到小数点后四位）。</p>':'')};
  }
  function calculator(p) {
    const mode=progress(p.id).mode||'domestic', domestic=mode==='domestic';
    const d=progress(p.id+'/'+mode), fields=Object.keys(examples[mode]);
    const head='<h2>换到海南，每年多赚多少？</h2><div class="modes">'+[['domestic','加工后卖内地'],['export','从海南出口']].map(([id,name])=>
      '<button type="button" data-direction="'+id+'" class="'+(id===mode?'primary':'secondary')+'" aria-pressed="'+(id===mode)+'">'+name+'</button>').join('')+'</div>';
    if((p.id==='beef'||p.blocked)&&domestic)return head+'<p class="note">'+risk.beef+' 这里先不计算内销减免。</p><div class="sources">'+outside(beefNotice,'看商务部公告和产品范围')+'</div>';
    return head+'<p>'+(domestic?'假设销售额和原料用量不变，对比现有方案与海南加工后符合条件、免进口关税的情况。只算进口关税差额，增值税和消费税另核。':
      '以你原来的出口方案为基准。填入全年销售收入和进货成本变化带来的毛利差额，下面列出的费用不要重复扣。这里不套用内销 30% 的条件。')+'</p>'+
      (domestic?'<p class="note">'+(p.byCode?p.guard+' '+(p.exact?risk[p.exact.id]:''):risk[p.id])+' 请按实付税率填写。</p>':'')+
      '<p class="muted">金额都用人民币元。没有这项填 0，没问清先留空。只在当前页面试算，不写入订单。</p>'+
      '<form id="math" novalidate autocomplete="off"><div class="calc-grid">'+fields.map(k=>
        '<label>'+labels[k]+'<input name="'+k+'" id="f-'+k+'" inputmode="'+(k==='gain'?'text':'decimal')+'" maxlength="18" value="'+esc(d.values?.[k]??'')+'"></label>').join('')+'</div>'+
      '<div class="actions"><button type="submit" class="primary">算一下</button><button class="plain" id="example" type="button">填入虚构示例</button>'+
      '<button class="plain" id="clear" type="button">清空本表</button></div><p class="muted" id="sample"></p><div id="estimate" role="status"></div></form>'+
      '<div class="actions">'+tabLink(p,'route','查运费和出海服务')+(domestic?'<a href="./?journey=new">另开一单核对 30% 条件 →</a>':'')+'</div>';
  }
  function bindCalc(p){
    const box=el('math'); if(!box)return;
    const mode=progress(p.id).mode||'domestic', d=progress(p.id+'/'+mode);
    const sample=()=>{el('sample').textContent=d.demo?'本表用了虚构示例，修改后也请逐项核对。':'';};
    function change(){
      d.values=Object.fromEntries(new FormData(box));sample();
      el('estimate').textContent='';
      for(const input of box.querySelectorAll('input')){
        input.removeAttribute('aria-invalid');
        input.removeAttribute('aria-describedby');
      }
      for(const hint of box.querySelectorAll('.field-error'))hint.remove();
    }
    box.oninput=change;
    for(const id of ['example','clear'])el(id).onclick=()=>{
      d.demo=id==='example';
      for(const field of box.querySelectorAll('input'))field.value=d.demo?examples[mode][field.name]:'';
      change();
    };
    box.onsubmit=event=>{
      event.preventDefault();change();
      const r=outcome(p,mode,d.values);
      if(r.error){
        el('estimate').textContent=(labels[r.field]||'')+'　'+r.error;
        const input=box.elements.namedItem(r.field);
        if(input){
          input.setAttribute('aria-invalid','true');
          input.setAttribute('aria-describedby','estimate');
          const hint=document.createElement('span');
          hint.className='loss field-error';
          hint.textContent=r.error;
          input.after(hint);input.focus();
        }
      }else{
        el('estimate').innerHTML=r.html;
        el('estimate').scrollIntoView({block:'nearest'});
      }
    };
    sample();
  }
  function bindDraft(p){
    const draft=el('draft');if(!draft)return;
    const d=progress(p.id+'/'+tab), status=el('copy-state');
    draft.oninput=()=>{d.text=draft.value;status.textContent='已在此页修改。离开前请复制。';};
    el('copy').onclick=async()=>{
      const original=draft.value;
      if(!original.trim()){status.textContent='请先写下要复制的话。';return;}
      try{await navigator.clipboard.writeText(original);
        if(draft.value===original)status.textContent='已复制，没有发送。';
      }catch{draft.focus();draft.select();status.textContent='已选中，请手动复制。';}
    };
  }
  function show(scroll=true){
    const q=new URLSearchParams(location.search);
    const code=q.get('hs');
    if(firstView&&q.size===1&&Object.hasOwn(window.HainanCatalogTerms||{},q.get('find'))){
      search.value=window.HainanCatalogTerms[q.get('find')];
    }
    const pure=[...q.keys()].every(k=>['hs','product','tab'].includes(k)&&q.getAll(k).length===1);
    selected=!pure||q.has('hs')&&q.has('product')?null:q.has('hs')?discovery?.item(code):products.find(p=>p.id===q.get('product'));
    if(firstView&&selected?.byCode)restoreList(code);
    firstView=false;
    tab=Object.hasOwn(tabs,q.get('tab'))?q.get('tab'):'market';
    if(selected?.onlyReview)tab='market';
    el('catalog').hidden=!!selected;
    const view=el('detail');view.hidden=!selected;
    const p=selected;
    if(p){
      const panels={market:p.byCode?highPanel:marketPanel,case:p.byCode?investigate:casePanel,supply:contacts,buyer:contacts,calc:calculator,route:routePanel};
      const navigation=p.onlyReview?{market:'准入核对'}:p.byCode?{...tabs,market:'选品分析',case:'案例与条件'}:tabs;
      view.innerHTML='<section class="hero"><div class="wrap"><a data-list href="opportunities.html">← 返回选品</a><h1 tabindex="-1">'+esc(p.name)+'</h1>'+
        '<p>'+(p.byCode?p.hs+'　'+rateText(p.hs)+'　·　'+discovery.groups[p.group][0]:p.input+' → '+p.output)+'</p><nav class="tabs" aria-label="产品详情">'+
        Object.entries(navigation).map(([key,name])=>'<a data-tab="'+key+'" href="'+url(p,key)+'"'+(tab===key?' aria-current="page"':'')+'>'+name+'</a>').join('')+
        '</nav></div></section><section class="wrap sheet">'+panels[tab](p,['supply','buyer'].includes(tab)?tab:undefined)+'</section>';
      bindCalc(p);bindDraft(p);
    }else{
      view.innerHTML='';renderList();
      if(q.has('hs')||q.has('product'))el('related').textContent='这个链接里的产品无法确认。请重新选择产品或税号。';
    }
    document.title=(p?p.name+' · '+tabs[tab]:'哪些产品值得在海南加工？')+' · 海南税贸';
    if(scroll){
      (p?view:el('catalog')).querySelector('h1').focus({preventScroll:true});
      const back=!p&&returnCode&&el('results').querySelector('[data-hs="'+returnCode+'"]');
      if(back){back.focus({preventScroll:true});back.scrollIntoView({block:'center'});}
      else window.scrollTo(0,0);
    }
    window.HainanCompanion?.refresh();
  }
  document.querySelector('main').addEventListener('click',e=>{
    const dir=e.target.closest('[data-direction]');
    if(dir){progress(selected.id).mode=dir.dataset.direction;show(false);el('detail').querySelector('[aria-pressed=true]').focus();return;}
    const anchor=e.target.closest('a[data-product],a[data-hs],a[data-tab],a[data-list],a[data-next]');
    if(!anchor||e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;
    e.preventDefault();
    if(anchor.dataset.hs||anchor.dataset.product){
      returnCode=anchor.dataset.hs||'';
      if(mode==='high'&&returnCode)discovery.remember(returnCode,currentFilter());
    }
    history.pushState(null,'',anchor.href);show();
  });
  window.addEventListener('popstate',()=>show());
  function topics(p){
    if(p?.byCode){
      const title=p.hs+' '+p.name+'。';
      const evidence={url:table.annual+'#page='+table.rows[p.hs][1],title:'核对 2026 年税则第 '+table.rows[p.hs][1]+' 页'};
      if(p.onlyReview)return [['先确认什么？',title+p.guard,evidence]];
      return [
        ['可以加工成什么？',title+(p.topic?'可研究'+p.topic.make+'。先问'+p.topic.buyer+'。'+p.topic.check:p.landing),evidence],
        ['能直接按这个税率算吗？',rateText(p.hs)+'。'+p.guard+' 先确认现行实际税率和增值条件，再用投资测算比较净收益。',evidence],
        ['走洋浦先问什么？',p.freight+' 在“海南落地”里分开确认船期、运费和换装时间。历史报道不能确认今天可订。']
      ];
    }
    if(!p)return [
      ['关税低于 10% 还值得看吗？','值得。先看全年进口金额和实际交税多少，再减去多出的运输、加工和合规费用。还要看能否多卖货。'],
      ['从海南出口要算什么？','点开产品的投资测算，切到“从海南出口”。比较售价、进货成本、平台费用、运费和退货损失，再看能否收回投入。'],
      ['怎么找洋浦到重庆的路线？','打开产品的“海南落地”，看洋浦经广西钦州到重庆的换装和问价入口。船期与铁路到站要分开确认。']
    ];
    return [
      ['有同行做过吗？',p.example.text,{url:p.example.url,title:p.example.title}],
      ['这批货能省多少？',risk[p.id]+' 先在投资测算里填现行实际税率和新增成本。出口另算。若要核对内销资格，再开一单测算。'],
      ['怎么从洋浦发货？',p.freight+' 点“海南落地”查看历史路线和出海服务。实际装船和运价请向承运人确认。']
    ];
  }
  function assistant(){
    const adapter=window.HainanCompanion;
    if(!adapter)return;
    adapter.register('policy',{
      fieldList:()=>[],
      context:()=>({key:'opportunities/'+(selected?.id||'list')+'/'+tab,label:selected?.name||'加工机会',
        intro:'我能帮你看案例、算成本、找运输方向。这里只查本页资料，不发送问题。',suggestions:topics(selected).map(t=>t[0])}),
      ask(q){
        const codes=discovery?.mentioned(q)||[];
        const focused=selected||(mode==='high'&&visibleCodes.length===1?discovery.item(visibleCodes[0]):null);
        // An explicit new code may be below the filter, absent, or one of several inputs.
        // Never give it the rate of the item that happens to be on screen.
        const named=codes.length===1?discovery.item(codes[0]):null;
        if(codes.length&&(!named||codes.length>1)){
          const lines=[],refs=[];
          for(const code of codes.slice(0,6)){
            const row=table.rows[code];
            if(!row){lines.push('有一个税号不在本站索引里，请到全部税目核对。');continue;}
            const name=discovery.item(code)?.name||products.find(item=>item.hs===code)?.input||'';
            lines.push(code+' '+name+'　'+(row[0]===null?'本站没查到税率，不能按 0% 算。':rateText(code)));
            refs.push({url:table.annual+'#page='+row[1],title:code+' · 税则第 '+row[1]+' 页'});
          }
          const extra=codes.length>1?'不同原料先分别核对计税金额和适用税率，再把税额相加。':'实际税率要按原产地、规格和进口日期确认。';
          return {answer:lines.join('\n')+'\n'+extra+(codes.length>6?'本次只列前六项，其他税号请继续查。':''),links:refs,source:'2026 年税则 · 未外发',noQuery:true};
        }
        const p=named||focused;
        const hit=topics(p).find(t=>q.trim()===t[0]);
        if(p?.byCode){
          const info=hit||topics(p)[0];
          const answer=hit||p.onlyReview?info[1]:info[1]+'\n'+rateText(p.hs)+'。'+p.guard+'\n'+p.freight+' 当前可订条件还需向承运人确认。';
          return {answer,links:info[2]?[info[2]]:[],source:'本页资料 · 未外发',noQuery:true};
        }
        const answer=hit?hit[1]:p?'本页还不能直接核实这个问题。关于'+p.name+'，可以先核对这两点。\n'+p.landing+'\n'+p.freight:
          '请选择一个产品，或在“查全部税目”中输入原料名。我只能查本页收录的案例和运输建议，不能确认实际成交和资格。';
        return {answer,links:hit?.[2]?[hit[2]]:[],source:'本页资料 · 未外发',noQuery:true};
      }
    });
    const scope=el('companion-scope');
    if(scope)scope.textContent='只看本页公开资料，不读取订单，不向外发送。';
  }
  filters();show(false);assistant();el('fallback').hidden=true;
  search.disabled=false;
  for(const b of el('mode').children)b.disabled=b.dataset.mode==='high'&&!discovery;
})();
