// 只下载公共资料。查询词不入 URL、测算、助手记录或网络请求。
(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const labels={index:'海南产业和税则',industry:'全国产业目录',levy:'一线征税清单',companies:'企业和自产货物公告'};
  const files={index:'policy-index.json',industry:'policy-industry.json',levy:'policy-levy.json',companies:'public-company-notices.json'};
  const sections={encouraged:'全国鼓励类',restricted:'全国限制类',obsolete:'全国淘汰类',hainan:'海南新增鼓励类',foreign:'外商投资鼓励类'};
  const status={updated:'已更新',verified:'和原文一致',review:'文件有变化，内容还没确认',error:'上次没能打开原文'};
  const sources=['gov.cn','mofcom.gov.cn','ndrc.gov.cn','mof.gov.cn','hainan.gov.cn','sanya.gov.cn'];
  let box, input, output, generation=0, book, loading, checked=0, caller;
  function node(tag,text,cls) {
    const n=document.createElement(tag);
    if (text!=null)n.textContent=text;
    if (cls)n.className=cls;
    return n;
  }
  function link(label,href,page) {
    try {
      const u=new URL(href);
      if(u.protocol!=='https:'||u.username||u.password||u.port||!sources.some(h=>u.hostname===h||u.hostname.endsWith('.'+h)))throw Error('source');
      if(page)u.hash='page='+Number(page);
      const a=node('a',label+' ↗');a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';a.referrerPolicy='no-referrer';return a;
    }catch{return node('span','暂时无法确认原文链接');}
  }
  function group(title,detail=false) {
    const section=node(detail?'details':'section',null,'pm-group');
    if(detail)section.setAttribute('data-pm-more','');
    section.append(node(detail?'summary':'h3',title));return section;
  }
  function action(text,fn) {
    const b=node('button',text,'pm-link');b.type='button';b.addEventListener('click',fn);return b;
  }
  async function get(url) {
    const c=new AbortController(), timer=setTimeout(()=>c.abort(),12500);
    try{
      const r=await fetch(url,{cache:'no-cache',credentials:'omit',referrerPolicy:'no-referrer',signal:c.signal});
      if(!r.ok)throw Error('source');
      return await r.json();
    }finally{clearTimeout(timer);}
  }
  const valid={
    index:x=>x?.projects?.length===176&&x?.foreignProjects?.length===721&&x?.rules?.length===5&&x.goods,
    industry:x=>x?.rows?.length===1005&&x.rows.every(r=>sections[r[0]]&&Array.isArray(r[3])&&r[3].length),
    levy:x=>x?.rows?.length===2323&&x.rows.every(r=>/^\d{8}$/.test(r[0])),
    companies:x=>['supplier','filing'].every(k=>window.HainanRegistry?.valid(x?.[k],k))
  };
  async function load() {
    if(book&&Date.now()-checked<300000)return book;
    if(loading)return loading;
    loading=(async()=>{
      const data={}, missing=[];
      const snapshot=byId('pages-mode')?Promise.resolve(null):get('api/policies/match-feed').catch(()=>null);
      await Promise.all(Object.entries(files).map(async([name,path])=>{
        try {
          const result=await get(path+'?v='+encodeURIComponent(document.documentElement.dataset.release));
          if(!valid[name](result))throw Error('invalid');
          data[name]=result;
        } catch {missing.push(name);}
      }));
      const feed=await snapshot;
      if(feed?.schema===1&&Array.isArray(feed.sources)) {
        const changes=feed.updates||{};
        for(const name of ['industry','levy','companies']) {
          if(valid[name](changes[name])){
            data[name]=changes[name];
            if(missing.includes(name))missing.splice(missing.indexOf(name),1);
          }
        }
        if(data.index){
          if(changes.projects?.length===176)data.index.projects=changes.projects;
          if(changes.foreign?.length===721)data.index.foreignProjects=changes.foreign;
        }
        data.feed=feed;
      }
      data.missing=missing;
      data.query=window.HainanPolicySearch.create(data);
      if(!missing.length){book=data;checked=Date.now();}
      return data;
    })();
    try{return await loading;}finally{loading=null;}
  }
  function examples() {
    const examples=node('div',null,'pm-examples');
    examples.append(node('span','试试'));
    for(const term of ['WCB 碳钢球阀 PN16','齐鲁制药','08011100'])
      examples.append(action(term,()=>{input.value=term;search();}));
    return examples;
  }
  function create() {
    box=node('dialog',null,'pm-box');box.setAttribute('aria-labelledby','pm-heading');
    box.setAttribute('data-companion-exclude','');
    box.innerHTML='<header><h2 id="pm-heading">我的产品能用哪些政策？</h2><button type="button" aria-label="关闭政策匹配" data-close-policy-match>关闭</button></header>'+
      '<form id="pm-query" autocomplete="off"><input type="search" id="policy-match-input" maxlength="360" required aria-label="查产品、企业或税号" placeholder="输入产品与规格、企业全称或税号"><button id="policy-match-submit">智能匹配</button></form>'+
      '<div class="pm-scroll"><div id="policy-match-result" tabindex="-1" aria-live="polite"></div></div>'+
      '<footer>输入的内容只在这台设备上查找，不会修改你的测算。能否享受优惠，请向主管部门确认。</footer>';
    document.body.append(box);
    input=byId('policy-match-input');output=byId('policy-match-result');
    input.addEventListener('input',()=>{generation++;output.replaceChildren(examples(),node('p','补充材质、用途或工艺，可以缩小匹配范围。'));});
    byId('pm-query').addEventListener('submit',e=>{e.preventDefault();search();});
    box.querySelector('[data-close-policy-match]').onclick=()=>box.close();
    box.addEventListener('keydown',e=>e.stopPropagation());
    box.addEventListener('close',()=>{
      generation++;input.value='';output.replaceChildren();
      if(caller?.isConnected)caller.focus({preventScroll:true});
    });
  }
  function open(origin,query) {
    if(!box)create();
    caller=origin;
    input.value=query.slice(0,360);
    output.replaceChildren(examples(),node('p','查产品可以看哪些行业受鼓励或限制，查企业可以看政府名单。想查进口征税清单，请输入税号。'));
    box.showModal();
    if(query.trim())search();else input.focus();
  }
  function policyCard(hit) {
    const {doc,words}=hit;
    const article=node('article',null,'pm-hit');
    article.dataset.kind=doc.type;
    const label=node('div',null,'pm-label');
    label.append(node('strong',sections[doc.type]),node('span',doc.title));
    article.append(label);
    // 长条文在命中处给出带上下文的节选，保留整条原文以便核对共享限定条件。
    const text=doc.text,lower=text.toLowerCase();
    const points=words.map(w=>lower.indexOf(w)).filter(n=>n>=0);
    const best=points.slice().sort((a,b)=>density(b)-density(a))[0]||0;
    function density(x){return points.reduce((s,v)=>s+(Math.abs(v-x)<32?1:0),0);}
    const start=text.length>154?Math.max(0,best-34):0;
    const end=text.length>154?Math.min(start+138,text.length):text.length;
    const para=node('p');
    if(start)para.append('…');
    const word=words.find(w=>lower.indexOf(w)===best);
    if(word)para.append(text.slice(start,best),node('mark',text.slice(best,best+word.length)),text.slice(best+word.length,end));
    else para.append(text.slice(start,end));
    if(end<text.length)para.append('…');
    article.append(para);
    if(start||end<text.length){
      const full=node('details');full.setAttribute('data-pm-more','');
      full.append(node('summary','展开本项完整条文'),node('p',text));
      article.append(full);
    }
    let offset=0;
    const ref=doc.parts.find(part=>{offset+=part[1].length;return offset>best;})||doc.parts[0];
    article.append(link('查看目录第 '+ref[0]+' 页',doc.source,ref[0]));
    return article;
  }
  function showProjects(r) {
    const c=group(r.rows.length?'产业目录里找到 '+r.rows.length+' 条相关内容':'产业目录里还没找到相关项目');
    if(r.valve)c.append(node('p',r.valve.note,'pm-note'));
    else if(r.rows.length)c.append(node('p','先看目录里写的生产方式、用途和规模，再看有没有例外。只提到了你的原料或零件，不一定包括你做的产品。'));
    if(r.rows.some(h=>h.doc.type==='foreign'))c.append(node('p','外商投资项目还要看谁投资、项目在哪里。内资企业不能直接套用。'));
    if(!r.rows.length)c.append(node('p','没找到直接相关的项目。试试写清产品名称和加工步骤，也可以咨询项目所在地的发展改革部门。'));
    for(const item of r.rows.slice(0,3))c.append(policyCard(item));
    if(r.rows.length>3){
      const more=group('另有 '+(r.rows.length-3)+' 条相关线索',true);
      for(const item of r.rows.slice(3))more.append(policyCard(item));
      c.append(more);
    }
    c.append(node('p','准备好工艺流程、产品规格书和用途说明，向准备设厂的市县产业主管部门确认项目属于哪一项。','pm-tip'));
    output.append(c);
  }
  function browseRegistry(kind,filter=''){
    const browse=node('button','看企业名单和公告原文 →','pm-link');
    browse.type='button';
    browse.dataset.openRegistry=kind;
    browse.dataset.registryFilter=filter;
    browse.setAttribute('aria-haspopup','dialog');
    return browse;
  }
  function showGoods(q,batches){
    // 与助手共用同一套名录和去重规则。每种货物只列一次，原始公告仍全部可查。
    const {collect,dateNote,scopeNote}=window.HainanRegistry;
    const {firms,rows,hits,refs}=collect(batches,'supplier',q);
    const c=group('海南自产货物名单里有 '+firms.size+' 家相关企业');
    c.append(node('p','准备在海南买原料？先看生产企业和品名是否都对得上，再向供应商要这批货的凭证。'));
    for(const item of [...rows.values()].slice(0,6)){
      const row=node('article',null,'pm-goods');
      row.append(node('strong',item.goods),node('span',item.company));
      const dates=node('div',dateNote(item.effective),'pm-tip');
      if(item.dates.length>1)dates.append('，见于 '+item.dates.length+' 份公告');
      row.append(dates);
      c.append(row);
    }
    if(rows.size>6)c.append(node('p','这里只列出前 6 项。打开企业名单可以看全部。'));
    c.append(node('p',scopeNote,'pm-tip'));
    c.append(browseRegistry('supplier',q));
    const files=group('查看 '+refs.length+' 份公告（共 '+hits+' 条货物记录）',true);
    const links=node('div',null,'pm-file-links');
    for(const ref of refs)links.append(link(ref.title,ref.url));
    files.append(links,node('p','打不开原文？点上面的企业名单，也能看到每份公告里的记录。','pm-tip'));
    c.append(files);
    output.append(c);
  }
  function showRegistry(query,lists){
    const result=window.HainanRegistry.describe(query,lists);
    const c=group('政府公告里有哪些企业？');
    for(const line of result.answer.split('\n'))c.append(node('p',line));
    c.append(browseRegistry(result.registry.kind,result.registry.filter));
    for(const item of result.links){
      if(item.url.startsWith('https://news.hndaily.cn/')||item.url==='https://www.thepaper.cn/newsDetail_forward_34475916'){
        const a=node('a',item.title+' ↗');
        Object.assign(a,{href:item.url,target:'_blank',rel:'noopener noreferrer',referrerPolicy:'no-referrer'});
        c.append(a);
      }else c.append(link(item.title,item.url));
    }
    output.append(c);
  }
  function offerJourney(c){
    const entry=document.querySelector('#policy-guide [data-home-tools] a');
    if(!entry||!caller?.closest('[data-pm-home]'))return;
    const next=node('a',entry.textContent.replace(' ↓','')+' →','pm-link');
    next.href=entry.getAttribute('href');
    next.addEventListener('click',()=>box.close());
    c.append(node('p','测算时要重新填写订单。这里查到的企业和资格不会自动填进去。','pm-tip'),next);
  }
  function showCompanies(data,r,q) {
    const c=group('这些企业在政府公告里出现过吗？');
    const first=r.records[0];
    if(first?.shortName)c.append(node('p','两字简称容易重名。请对照营业执照上的企业全称或统一社会信用代码。','pm-tip'));
    for(const row of r.records) {
      const a=node('article',null,'pm-hit');
      const filing=row.scope==='filing';
      a.append(node('strong',(row.exact?'':row.goodsOnly?'品名相同 · ':'名字相近 · ')+row.company));
      a.append(node('p',(filing?'试点转备案公告':'海南自产货物 · '+row.goods)+'　'+row.published+' 发布'+
        (row.effective?'，'+row.effective+' 生效':filing?'':'，公告表格里没写生效日期')));
      let note=filing?'请看现在的备案凭证，确认这批货的原料、成品和加工工艺都在备案范围内。单靠公告不能确定免税。':
        row.future?'还没到公告写的生效日期。':row.goodsMatch&&row.exact?'企业和品名都对得上。算加工增值时，还要对照信用代码、批次、标准和凭证，才能判断这笔采购款能否扣除。':
        '采购前，请看公告里的品名和你买的是否一致。同一家企业的其他产品不能凭这条公告扣除采购款。';
      if(!row.exact&&!row.shortName)note='请用企业全称或信用代码确认是不是同一家。'+note;
      a.append(node('p',note),link('查看该批公告',row.sourceUrl,row.page));
      c.append(a);
    }
    if(!r.records.length)c.append(node('p','没有在本站的公告里找到这个全称。试试营业执照上的名称，或请企业提供备案凭证。没查到也可能是本站还没收录。'));
    c.append(node('p','本站收录了 '+data.companies.filing.length+' 份转备案公告和 '+data.companies.supplier.length+' 份自产货物公告。名单会变，过去上过榜不能证明现在仍有资格。','pm-tip'));
    c.append(browseRegistry(first?.scope||'filing',first?.shortName?q:first?.goodsOnly?first.goods:first?.company||q));
    if(first&&!first.goodsOnly)offerJourney(c);
    if(!r.records.length||r.records.some(x=>!x.goodsOnly))c.append(node('p','想看你的项目是否属于鼓励类？试试输入产品和加工方式。','pm-tip'));
    output.append(c);
  }
  function showTariff(data,tax) {
    const {code,review,row,goods,related}=tax;
    const c=group('从境外进口到海南，要查哪些税？'+(code?' · '+code:'（按品名查找）'),!code);
    if(code&&goods)c.append(node('p',data.index.edition+' 年税则　'+goods[1].join(' / ')),link('税则第 '+goods[0]+' 页',data.index.tariff.url,goods[0]));
    else if(code)c.append(node('p','这版税则里没找到这个八位税号。请确认商品归类和税则年份。'));
    const opportunity=goods&&window.HainanOpportunityLink?.(code);
    if(opportunity){
      const next=node('a','看这个税号的加工方向和注意事项 →','pm-link');
      next.href=opportunity;
      c.append(next,node('p','筛选用的是最惠国税率。原料进海南和成品卖内地，税款要分开核对。','pm-tip'));
    }
    if(review){
      const [old,codes,page]=review;
      c.append(node('p','跨年税号调整　原号 '+old+' 涉及 '+codes.join('、')+'。名称或范围可能已变，不能直接套用原号结论。','pm-note'),
        link('查看税目调整表',data.levy.tariffReview.sourceUrl,page));
    }
    const selected=review?data.levy.rows.find(v=>v[0]===review[0]):row;
    if(code&&!selected)c.append(node('p','这版征税清单附件里没查到这个税号。先别按零关税算，还要查税号有没有调整、是否涉及贸易救济措施，以及企业是否符合条件。'));
    for(const [tariff,name,page,no] of (selected?[selected]:related.slice(0,6))){
      c.append(node('p','附件第 '+no+' 项　'+tariff+'　'+name),link('征税清单第 '+page+' 页',data.levy.sourceUrl,page));
    }
    c.append(node('p','一线指从境外进入海南。请用八位税号查进口征税清单，十位编码取前八位。货物从海南卖到内地走二线，能否享受加工增值优惠要另查。','pm-tip'));
    output.append(c);
  }
  function showRules(data,r,q) {
    const list=data.index?.rules;
    if(!list)return;
    const first=/零关税|一线|失信|征税目录/.test(q)||r.tax.code;
    const ids=first?['duty','moft','forty','reg','sanya']:r.records.some(t=>t.scope==='supplier')?['sanya','reg','moft','duty','forty']:['reg','moft','duty','forty','sanya'];
    const priority=[];
    if(r.recognition)priority.push('forty');
    if(r.filing)priority.push('reg');
    const title=first?'从境外进海南和从海南卖到内地，交税有什么不同？':'加工后卖到内地，增值满 30% 就能免关税吗？';
    const c=group(priority.length?'先向哪里申请？':title,!r.ruleQuery);
    if(r.recognition)c.append(node('p','要申请零关税享惠主体认定，请通过海南国际贸易单一窗口申报。'));
    if(r.filing)c.append(node('p','第一次申请加工增值备案，请先向海南省商务厅指定的单位交材料。'));
    for(const key of new Set([...priority,...ids])){
      const rule=list.find(x=>x.id===key);
      const row=node('article',null,'pm-hit');
      row.append(link(rule.title,rule.url),node('p',rule.summary));
      if(rule.limit)row.append(node('p',rule.limit));
      c.append(row);
    }
    output.append(c);
  }
  function info(data) {
    const {feed}=data;
    const states=feed?.sources||[];
    const warnings=states.filter(t=>['error','review'].includes(t.status));
    const time=feed?.checkedAt&&Date.parse(feed.checkedAt);
    const late=time&&Date.now()-time>129600000;
    const when=time?new Date(time).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'';
    const extra=group(when?'上次检查时间（北京） '+when+(late?' · 更新延迟':'')+(warnings.length?' · '+warnings.length+' 项还没确认':''):'资料更新到哪天？暂时查不到检查记录',true);
    extra.append(node('p','官网每天检查已收录的政府文件。如果原文有变化或打不开，会保留上次的内容。离线版只提供发布时的资料，办理前请查看最新原文或咨询主管部门。'));
    for(const state of states) {
      const line=node('p', (status[state.status]||'还没确认')+'　');
      line.append(link(state.title,state.url));extra.append(line);
    }
    for(const item of feed?.news||[])extra.append(link('尚未确认的新公告 · '+item.title,item.url));
    output.append(extra);
  }
  async function search(){
    const q=input.value.trim(),serial=++generation;
    if(!q){output.replaceChildren(examples(),node('p','请输入品名、企业或八位税号。'));input.focus();return;}
    output.replaceChildren(node('p','正在读取公开目录…'));
    input.blur();output.parentElement.scrollTop=0;
    try{
      const digits=window.HainanPolicySearch.codeDigits(q);
      if(/^\d{2,7}$/.test(digits)){
        const c=group('请补充完整税号');
        c.append(node('p','目前输入了 '+digits.length+' 位。请补到八位税号，也可输入十位商品编码，本站按前八位查找。'),
          node('p','不知道完整编码时，可先输入具体品名和加工方式。仅凭这几位无法判断税率或优惠。'),
          action('继续填写',()=>input.focus()));
        output.replaceChildren(c);output.focus({preventScroll:true});return;
      }
      const registry=window.HainanRegistry;
      const intent=registry?.intent(q);
      if(intent){
        const lists=await registry.lists();
        if(generation!==serial||!box.open)return;
        output.replaceChildren();
        showRegistry(intent,lists);
        output.focus({preventScroll:true});
        return;
      }
      const data=await load();
      if(generation!==serial||!box.open)return;
      const r=data.query(q);
      output.replaceChildren();
      if(data.missing.length)output.append(node('p',data.missing.map(k=>labels[k]).join('、')+'暂时无法读取，结果不完整。','pm-note'),action('重新加载',search));
      if(data.feed?.sources.some(s=>s.status==='review')||data.feed?.news?.length)
        output.append(node('p','有些公告可能有更新。这里先显示之前的内容，页面下方可以查看来源。','pm-note'));
      if(data.levy&&r.tax.code)showTariff(data,r.tax);
      if(!r.tax.code&&!r.companyQuery){
        // A name may describe several different inputs. Do not turn a family name into a ruling.
        const title=Object.entries(window.HainanPriority||{}).find(([,v])=>v.name===q);
        const family=Object.entries(window.HainanCatalogTerms||{}).find(([,term])=>term===q);
        const path=title?window.HainanOpportunityLink?.(title[0]):family?'opportunities.html?find='+family[0]:'';
        if(path){
          const jump=node('a',title?'看这个品名的加工设想和运费核对 →':'按原料看加工商机和运输 →','pm-link');
          jump.href=path;output.append(jump);
        }
      }
      if(data.companies&&r.companyQuery)showCompanies(data,r,q);
      else if(data.companies&&!r.tax.code&&q.length>=2&&
        data.companies.supplier.some(b=>b.records.some(row=>row.goods.includes(q)))){
        // 只用整段输入做品名线索。咖啡机、咖啡因等不缩成咖啡，也不改精确匹配。
        showGoods(q,data.companies.supplier);
      }
      if(r.ruleQuery&&!r.valve)showRules(data,r,q);
      if(r.rows.length||r.valve||(!r.companyQuery&&!r.tax.code&&!r.ruleQuery))showProjects(r);
      if(data.levy&&!r.tax.code&&r.tax.related.length)showTariff(data,r.tax);
      if(!r.ruleQuery||r.valve)showRules(data,r,q);
      info(data);
      output.focus({preventScroll:true});
    }catch{
      if(serial===generation){book=null;output.replaceChildren(node('p','资料暂时无法加载，已保留输入。请稍后重试。'),action('重新加载',search));}
    }
  }
  // Only accept a public eight-digit code. Never reuse company names, form fields, or chat text.
  const entry=new URLSearchParams(location.search);
  if(entry.get('policy')==='home' && entry.size===2 && window.HainanOpportunityLink?.(entry.get('material'))){
    const origin=document.querySelector('[data-pm-home] button');
    if(origin)open(origin,entry.get('material'));
  }
  document.addEventListener('submit',e=>{
    if(!e.target.matches('[data-pm-home]'))return;
    e.preventDefault();open(e.target.querySelector('button'),e.target.querySelector('input').value);
  });
  document.addEventListener('click',e=>{
    const trigger=e.target.closest('[data-open-policy-match]');
    if(!trigger||trigger.closest('[data-pm-home]'))return;
    const original=trigger.closest('.companion-turn')?.querySelector('.companion-question');
    open(trigger,original?.textContent||(trigger.closest('#tariff-companion')?byId('companion-question')?.value||'':''));
  });
})();
