// 只下载公共资料。查询词不入 URL、测算、助手记录或网络请求。
(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const labels={index:'海南产业和税则',industry:'全国产业目录',levy:'一线征税清单',companies:'企业和自产货物公告'};
  const files={index:'policy-index.json',industry:'policy-industry.json',levy:'policy-levy.json',companies:'public-company-notices.json'};
  const sections={encouraged:'全国鼓励类',restricted:'全国限制类',obsolete:'全国淘汰类',hainan:'海南新增鼓励类',foreign:'外商投资鼓励类'};
  const status={updated:'已更新',verified:'原件一致',review:'变更待核',error:'本次未取到'};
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
    }catch{return node('span','原文地址待核');}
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
      '<footer>查询只在本机进行，不改测算。结果用于初筛，不能替代主管部门认定。</footer>';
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
    output.replaceChildren(examples(),node('p','查行业鼓励与限制、企业转备案、海南自产货物和一线征税清单。没有订单也能查。'));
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
    const c=group('产业项目 · 相关条目 '+r.rows.length+' 条');
    if(r.valve)c.append(node('p',r.valve.note,'pm-note'));
    else c.append(node('p','请逐项核对工艺、用途、规模及除外条件。材料或零件相同，整项未必适用。'));
    if(r.rows.some(h=>h.doc.type==='foreign'))c.append(node('p','外商投资条目另有投资身份和地区要求，不能直接套用给内资项目。'));
    if(!r.rows.length)c.append(node('p','未匹配到直接相关条目。请补充品名和工序，或请项目所在地发展改革部门核对。'));
    for(const item of r.rows.slice(0,3))c.append(policyCard(item));
    if(r.rows.length>3){
      const more=group('另有 '+(r.rows.length-3)+' 条相关线索',true);
      for(const item of r.rows.slice(3))more.append(policyCard(item));
      c.append(more);
    }
    c.append(node('p','带工艺流程、产品规格书和用途说明向拟落地市县的产业主管部门核对具体条目。','pm-tip'));
    output.append(c);
  }
  function browseRegistry(kind,filter=''){
    const browse=node('button','浏览政府企业名录与原文 →','pm-link');
    browse.type='button';
    browse.dataset.openRegistry=kind;
    browse.dataset.registryFilter=filter;
    browse.setAttribute('aria-haspopup','dialog');
    return browse;
  }
  function showRegistry(query,lists){
    const result=window.HainanRegistry.describe(query,lists);
    const c=group('政府企业名录 · 已收录的公告');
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
    c.append(node('p','测算只使用订单中填写的资料，不会带入查询的企业或认定资格。','pm-tip'),next);
  }
  function showCompanies(data,r,q) {
    const c=group('企业公告 · 转备案与海南自产货物');
    const first=r.records[0];
    if(first?.shortName)c.append(node('p','两字简称可能重名，请用企业全称或信用代码核对。候选企业的历史公告不能证明当前享惠资格。','pm-tip'));
    for(const row of r.records) {
      const a=node('article',null,'pm-hit');
      const filing=row.scope==='filing';
      a.append(node('strong',(row.exact?'':row.goodsOnly?'同品名线索 · ':'相近名称候选 · ')+row.company));
      a.append(node('p',(filing?'试点转备案公告':'海南自产货物 · '+row.goods)+'　'+row.published+' 发布'+
        (row.effective?'，'+row.effective+' 生效':filing?'':'，生效日期待核')));
      let note=filing?'请核对当前备案凭证及本批料件、成品和工艺。公告不能证明本单免税。':
        row.future?'尚未到公告所列生效日期。':row.goodsMatch&&row.exact?'名称和品名都有线索，请核对信用代码、批次、标准和凭证后再考虑扣除。':
        '请核对本批实际采购品名，同一企业的其他货物不能据此扣除。';
      if(!row.exact&&!row.shortName)note='仅供查找，请用企业全称或信用代码核对。'+note;
      a.append(node('p',note),link('查看该批公告',row.sourceUrl,row.page));
      c.append(a);
    }
    if(!r.records.length)c.append(node('p','已收录公告未查到全称。请用营业执照上的名称再查，或向企业索取备案凭证。不能据此判定未备案。'));
    c.append(node('p','覆盖 '+data.companies.filing.length+' 批转备案和 '+data.companies.supplier.length+' 批自产公告。只反映已收录的历史批次。','pm-tip'));
    c.append(browseRegistry(first?.scope||'filing',first?.shortName?q:first?.goodsOnly?first.goods:first?.company||q));
    if(first&&!first.goodsOnly)offerJourney(c);
    if(!r.records.length||r.records.some(x=>!x.goodsOnly))c.append(node('p','另输入产品和工艺可查产业目录。企业名称不能用来认定生产项目。','pm-tip'));
    output.append(c);
  }
  function showTariff(data,tax) {
    const {code,review,row,goods,related}=tax;
    const c=group('一线进口征税清单'+(code?' · '+code:' · 名称线索'),!code);
    if(code&&goods)c.append(node('p',data.index.edition+' 年税则　'+goods[1].join(' / ')),link('税则第 '+goods[0]+' 页',data.index.tariff.url,goods[0]));
    else if(code)c.append(node('p','当期税则索引未找到这个八位税号，请复核归类及年度。'));
    if(review){
      const [old,codes,page]=review;
      c.append(node('p','跨年税号调整　原号 '+old+' 涉及 '+codes.join('、')+'。名称或范围可能已变，不能直接套用原号结论。','pm-note'),
        link('查看税目调整表',data.levy.tariffReview.sourceUrl,page));
    }
    const selected=review?data.levy.rows.find(v=>v[0]===review[0]):row;
    if(code&&!selected)c.append(node('p','所查税号未在本版附件查到。仍要查税目调整、贸易救济措施与主体条件，不能直接按零关税测算。'));
    for(const [tariff,name,page,no] of (selected?[selected]:related.slice(0,6))){
      c.append(node('p','附件第 '+no+' 项　'+tariff+'　'+name),link('征税清单第 '+page+' 页',data.levy.sourceUrl,page));
    }
    c.append(node('p','以八位税号核对原附件，十位编码取前八位。这里只查境外入岛的一线范围，不能用来判断二线加工增值资格。','pm-tip'));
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
    const title=first?'一线入岛和二线内销分开核对':'二线卖内地 · 满30%还要核对什么？';
    const c=group(priority.length?'先向哪里申请？':title,!r.ruleQuery);
    if(r.recognition)c.append(node('p','零关税享惠主体认定　通过海南国际贸易单一窗口申报。'));
    if(r.filing)c.append(node('p','加工增值首次申请　先向海南省商务厅指定单位提交材料。'));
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
    const extra=group(when?'资料核对 · '+when+' 北京时间'+(late?' · 更新延迟':'')+(warnings.length?' · '+warnings.length+' 项待核':''):'发布快照 · 尚未取得定期核对记录',true);
    extra.append(node('p','正式站每天检查已接入的政府文件，静态版使用发布资料。遇到改版或异常，保留上次可用资料，请以最新原文和主管部门答复为准。'));
    for(const state of states) {
      const line=node('p', (status[state.status]||'待核')+'　');
      line.append(link(state.title,state.url));extra.append(line);
    }
    for(const item of feed?.news||[])extra.append(link('待核公告 · '+item.title,item.url));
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
        output.append(node('p','部分公告需复核，以下沿用已收录资料。可在“资料核对”中查看来源。','pm-note'));
      if(data.levy&&r.tax.code)showTariff(data,r.tax);
      if(data.companies&&r.companyQuery)showCompanies(data,r,q);
      else if(data.companies&&!r.tax.code&&q.length>=2&&
        data.companies.supplier.some(b=>b.records.some(row=>row.goods.includes(q)))){
        // 只用整段输入做品名线索。咖啡机、咖啡因等不缩成咖啡，也不改精确匹配。
        showRegistry({q,scope:'supplier',term:q},data.companies);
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
