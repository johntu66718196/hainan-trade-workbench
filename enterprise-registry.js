// 名单按政府公告批次展示。只传输公共数据，筛选词留在浏览器内。
(() => {
  'use strict';
  const root='https://dofcom.hainan.gov.cn/dofcom/0400/';
  const first='202511/b117436d52324a57a5d3b21a71ec8836';
  const pdf=root+first+'/files/3104ce2104a947e99c37ee825456df74.pdf';
  const firstDigest='cbcfaecc6f159f41a69360fa610cc2c56d8d91c7a0318c48f5cba6f783a6776b';
  // 即使索引暂时不可读，已核对过的原始文件仍可直接打开。
  const documents={
    filing:[['2025-11-17',pdf]],
    supplier:[
      ['2026-11-12',root+'202611/dbb1cc3bc0fb42d7a00ef8b874c7c462.shtml'],
      ['2026-01-07',root+'202601/cbad3f8f5f9244b0954900d87c5120f6.shtml'],
      ['2025-12-24',root+'202512/c87ca8f4560f4c0cb5be3be9822878fb.shtml']
    ]
  };
  const text=s=>typeof s==='string' && s.trim().length>0;
  const date=s=>typeof s==='string' && /^\d{4}-\d\d-\d\d$/.test(s) &&
    Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s;
  const norm=s=>s.normalize('NFKC').replace(/\s/g,'').toLowerCase();
  function source(url,kind) {
    if(!text(url)||!url.startsWith(root))return false;
    const match=/^(20\d\d(?:0[1-9]|1[0-2])\/[a-f0-9]{32})(\.shtml|\/files\/[a-f0-9]{32}\.pdf)$/.exec(url.slice(root.length));
    return Boolean(match && match[0]===url.slice(root.length) && (kind==='filing')===match[2].endsWith('.pdf'));
  }
  function valid(list,kind){
    if(!Array.isArray(list)||!list.length)return false;
    const urls=new Set();
    for(const batch of list){
      if(!batch||!source(batch.sourceUrl,kind)||urls.has(batch.sourceUrl)||!date(batch.published)||
         !/^[a-f0-9]{64}$/.test(batch.sha256)||!Array.isArray(batch.records)||!batch.records.length)return false;
      urls.add(batch.sourceUrl);
      if(!batch.records.every(r=>text(r?.company)&&(kind==='filing'?
        Number.isInteger(r.page)&&r.page>0:
        text(r.goods)&&/^[A-Z0-9]{18}$/.test(r.creditCode)&&(r.effective===null||date(r.effective)))))return false;
    }
    return documents[kind].every(([day,url])=>list.some(b=>b.sourceUrl===url&&b.published===day));
  }
  function groupRecords(batch,kind,filter){
    const grouped=new Map(),terms=norm(filter);
    const original=batch.sourceUrl===pdf&&batch.sha256===firstDigest;
    batch.records.forEach((row,index)=>{
      const id=row.creditCode||norm(row.company);
      if(!grouped.has(id)){
        const city=original?(index<19?'海口市':index<23?'儋州市':index===23?'琼海市':'乐东县'):'';
        grouped.set(id,{id,company:row.company,code:row.creditCode,no:index+1,page:row.page,city,items:[]});
      }
      const entry=grouped.get(id);
      entry.items.push(row);
    });
    return [...grouped.values()].filter(r=>{
      if(!terms||norm(r.company+r.id+r.city).includes(terms))return true;
      if(kind==='supplier')r.items=r.items.filter(item=>norm(item.goods).includes(terms));
      return kind==='supplier'&&r.items.length;
    });
  }
  // 只接管明确的公开名录查表。商品、主体和生效日均从实际公告行读取。
  function intent(question,{mixed=false}={}){
    let q=norm(question);
    if(!q||q.length>300)return null;
    const news=/新闻|报道|报导|媒体|资讯/.test(q);
    if(mixed){
      // 手续名称已由调用方隔开。不让另一问的关键词参与商品匹配或受理条件判断。
      q=q.split(/[?。!;]|另外|顺便|还有|此外|同时/).filter(s=>/名录|自产|本地产/.test(s))
        .map(s=>s.replace(/^(?:请|帮我)?查(?:查|一下)?/,'')).join('、');
      if(!q||/转备案|试点企业/.test(q))return null;
      return {q,news,scope:'supplier',mixed:true};
    }
    const supplier=/自产|本地产/.test(q),filing=/转备案|试点企业/.test(q);
    const catalogue=/名录|名单|入选|收录|上榜|列入|入围|纳入/.test(q);
    const coffee=/咖啡/.test(q);
    if(news&&/有限公司|有限责任公司|股份公司/.test(q))return {q,news,scope:'',named:true};
    if(!catalogue&&!supplier&&!filing)return null;
    if(!(supplier||filing||coffee||/政府企业|本站|收录|企业名录|货物名录/.test(q)))return null;
    if(!catalogue&&!news&&!/几家|哪些|哪几|几条|多少家|公告|查查|查询|哪家/.test(q))return null;
    if(!news&&!/几家|哪些|哪几|几条|多少|哪家|谁|列入|入选|收录|查|哪儿|哪里|名单|名录|上榜|公告/.test(q))return null;
    // 仅咨询办理条件、交易、具体测算时，仍走原有问答流程。
    if(/怎么办理|如何申请|怎么申请|怎么扣|如何扣|怎么计算|如何计算|认定条件|申请材料|申请资格|计入增值|计入加工增值/.test(q)&&
       !/哪几家|收录了|新闻|报道/.test(q))return null;
    return {q,news,scope:(supplier||coffee)&&!filing?'supplier':filing&&!supplier?'filing':''};
  }
  function searchTerm(query,lists){
    const {q}=query;
    const records=Object.values(lists).flatMap(list=>list.flatMap(b=>b.records));
    if(/分公司|分厂|子公司|办事处|曾用名|更名前|不是|并非/.test(q)&&/公司/.test(q))return null;
    for(const {company,creditCode} of records){
      if(q.includes(norm(company))||creditCode&&q.includes(norm(creditCode)))return company;
    }
    if(query.named)return null;
    // 保留品名中的修饰语。咖啡机、咖啡粉或不在名单中的咖啡企业不能退成“咖啡”。
    const subject=q.split(/[?。!;]/,1)[0].replace(/有没有|多少|公开|列入|入选|是否|没有|纳入|已经|现在|请问|请?列出|对应|查询|查一下|收录|相关|公司|商务厅/g,' ');
    const words=subject.replace(/海南省?|本站|目前|当前|政府|企业|生产|厂家|供应商|货物|产品|商品|转备案|加工增值|试点|自产|名录|名单|公示|报道|新闻|公告|相关|[的了有哪几家种些在中与和里上或是吗类第、,:"“”]/g,' ')
      .split(/\s+/).filter(w=>w.length>=2);
    const goods=[...new Set(records.map(r=>r.goods).filter(Boolean))];
    const hits=words.filter(w=>goods.some(t=>norm(t).includes(w))||records.some(r=>norm(r.company).includes(w)));
    if(hits.length>1){
      // 并列品名只有在共同前缀没有多带其他品种时才合并筛选。
      let prefix=hits[0];
      while(prefix.length>=2&&!hits.every(t=>t.startsWith(prefix)))prefix=prefix.slice(0,-1);
      if(prefix.length>=2&&goods.every(t=>!norm(t).includes(prefix)||hits.some(h=>norm(t).includes(h))))return prefix;
    }
    // 单独问名录“有没有某物”时可按完整品名查无结果。其他混问不拿残留的手续用语作筛词。
    if(query.mixed&&!hits.length&&words.length===1&&/(?:有没有|有无)/.test(q)){
      const requested=q.split(/有没有|有无/).at(-1).replace(/吗$/,'');
      if(requested===words[0])return requested;
    }
    if(query.mixed&&new Set(hits).size!==1)return null;
    if(hits.length)return hits[0];
    if(/(?:概览|总计|哪些.{0,6}名录)/.test(subject))return '';
    if(!words.length&&/(?:有没有|有无)([\u4e00-\u9fff])(?:吗|[?。!]|$)/.test(q))return q.match(/(?:有没有|有无)([\u4e00-\u9fff])/)[1];
    return words.find(w=>!(/^(?:收录|入选|列入|包括|包含|纳入|查询|请问|是否|没有|情况|可以|分别|什么|本地|查查|一下|查一下|企业|资料|怎么|来源|来自|具体|目前|统计|提供|全部|完整|说明|找找|哪里|报道|最新|展示|清单|哪些)$/.test(w)))||'';
  }
  // 只存媒体、日期与站外入口。展示名取自命中的公开名录，不摘录报道。
  const press=[
    {code:'91469035MA5TM19R3J',media:'海南日报',date:'2025-10-04',url:'https://news.hndaily.cn/html/2025-10/04/content_58464_18939701.htm'},
    {code:'91469036MA5T3BE32G',media:'海南日报',date:'2026-01-16',url:'https://news.hndaily.cn/html/2026-01/16/content_58468_19225177.htm'},
    {code:'91469034730082888F',media:'澎湃号·媒体',date:'2026-11-13',url:'https://www.thepaper.cn/newsDetail_forward_34475916'}
  ];
  function selectLists(base,updates){
    const result={};
    for(const k of ['filing','supplier']){
      if(valid(updates?.[k],k))result[k]=updates[k];
      else if(valid(base?.[k],k))result[k]=base[k];
    }
    return result;
  }
  function collect(batches,kind,term){
    const firms=new Set(),goods=new Set(),rows=new Map(),refs=[];
    let hits=0;
    for(const batch of batches){
      const matches=groupRecords(batch,kind,term);
      if(!matches.length)continue;
      refs.push({title:batch.published+(kind==='filing'?' 转备案公告附件':' 自产货物公告'),url:batch.sourceUrl});
      for(const entry of matches){
        firms.add(entry.id);
        for(const item of entry.items){
          hits++;
          if(item.goods)goods.add(item.goods);
          const key=JSON.stringify([entry.id,item.goods,item.effective]);
          if(!rows.has(key))rows.set(key,{...item,dates:[]});
          rows.get(key).dates.push(batch.published);
        }
      }
    }
    return {firms,goods,rows,refs,hits};
  }
  const scopeNote='这份名单可能不完整，也会更新。企业曾经上榜，今天不一定还有资格。报关前，请向海关确认这批货能不能免关税。';
  const dateNote=day=>day?'从 '+day+' 起生效':'公告表格里没写生效日期';
  function describe(query,lists){
    const term=query.mixed ? (lists.supplier?searchTerm(query,{supplier:lists.supplier}):'') : query.term??searchTerm(query,lists);
    if(query.mixed&&term===null)return {answer:'我还不确定你想查哪家企业或哪种货物。可以打开名录，输入企业全称或具体品名再查。',
      links:[],registry:{kind:'supplier',filter:''}};
    if(term?.length===1)return {answer:'只写一个字容易查错。请补充具体品名或企业全称，也可以直接看往期公告。名称相似，不能证明有资格。',links:[],registry:{kind:query.scope||'supplier',filter:term}};
    if(term===null)return {answer:(!Object.keys(lists).length?'名录暂时无法读取。':'还不能确定你说的和名单上的是同一家企业。')+
      (query.news?'本站暂未找到可核实的相关新闻。':'')+'可以打开政府企业名录，用企业全称再查。没查到也可能是本站还没收录。请不要发送订单、联系方式或交易细节。',links:[],registry:{kind:'supplier',filter:''}};
    const links=[],lines=[],found=new Map();
    let target=query.scope||'filing';
    for(const kind of query.scope?[query.scope]:['filing','supplier']){
      const title=kind==='supplier'?'海南自产货物':'加工增值试点转备案';
      if(!lists[kind]){
        lines.push((query.mixed?'这次没能查到名单。':'')+title+'名录暂时无法读取。请重新打开名录，或直接看公告。');
        for(const [day,url]of documents[kind])links.push({title:day+' '+title+'原文',url});
        continue;
      }
      const {firms,goods,rows,refs,hits}=collect(lists[kind],kind,term);
      if(!hits){
        if(query.scope)lines.push(title+'公告里未找到对应记录。可以换个品名或用企业全称再查。');
        continue;
      }
      if(term||query.scope)target=kind;
      const count=kind==='supplier'?'、'+hits+' 条货物记录'+(!term?'（同一种货物可能出现多次，共 '+goods.size+' 个不同品名）':''):'（公告只列企业，没列具体货物）';
      lines.push(title+' · '+firms.size+' 家企业、'+refs.length+' 份公告'+count+'。');
      if(term){
        for(const {company,creditCode,goods:name,dates,effective}of [...rows.values()].slice(0,6)){
          const state=kind==='supplier'?dateNote(effective):'';
          lines.push(company+(name?'（'+name+'）':'')+'。'+(state?state+'。':'')+
            (dates.length>1?'多份公告提到同一项，这里只列一次。':'')+'公告日期为 '+dates.join('、')+'。');
          if(creditCode)found.set(creditCode,company);
        }
        if(rows.size>6)lines.push('这里只列前 6 项，其余可打开名录查看。');
      }
      links.push(...refs);
    }
    if(!lines.length)lines.push('两份名单里都未找到对应记录。可以换个品名或用企业全称再查。');
    if(query.news){
      const matches=press.filter(x=>found.has(x.code));
      const stories=matches.map(({code,media,date,url})=>({title:media+' '+date+' · '+found.get(code),url}));
      const missing=[...found].filter(([code])=>!matches.some(s=>s.code===code)).map(([,name])=>name);
      const reports=stories.length?'相关新闻（下面的日期是报道发表的时间）\n'+stories.map(s=>s.title).join('\n')+
        (missing.length?'\n'+missing.join('、')+'在本站暂未找到可核实的相关新闻。':''):'本站暂未找到可核实的相关新闻。政府公告和新闻报道分开列出。';
      if(query.q.includes('公告')){lines.push(reports);links.push(...stories);}
      else{lines.unshift(reports);links.unshift(...stories);}
    }
    lines.push(scopeNote);
    if(/免税|免关税|享惠|扣除/.test(query.q))lines.push('买了名单上的货物，也要看这批货的凭证、备案、加工工序和例外规定。即使增值达到 30%，也不一定能免关税。');
    lines.push('如果打不开原文，可以在本站的政府企业名录里看名单。');
    return {answer:lines.join('\n'),links,registry:{kind:target,filter:term}};
  }
  if(typeof module==='object'&&module.exports){module.exports={groupRecords,source,valid,documents,intent,selectLists,describe,collect};return;}
  const el=(name,label,cls)=>{
    const n=document.createElement(name);
    if(label!=null)n.textContent=label;
    if(cls)n.className=cls;
    return n;
  };
  function link(label,url){
    const a=el('a',label);
    a.href=url;a.target='_blank';a.rel='noopener noreferrer';a.referrerPolicy='no-referrer';
    return a;
  }
  const $=id=>document.getElementById(id);
  let box,origin,kind,filter,results,sequence=0,base,feed,pending,direct=false;
  const pages=()=>Boolean($('pages-mode'));
  function create(){
    box=el('dialog',null,'pm-box');box.id='pm-registry';
    box.setAttribute('aria-labelledby','pm-registry-title');
    box.setAttribute('data-companion-exclude','');
    box.innerHTML='<header><h2 id="pm-registry-title">政府企业名录</h2><button type="button" data-close-registry aria-label="关闭政府企业名录">关闭</button></header>'+
      '<div class="reg-switch" role="group" aria-label="选择名录">'+
      '<button type="button" data-registry-kind="filing">加工增值转备案</button>'+
      '<button type="button" data-registry-kind="supplier">海南自产货物</button></div>'+
      '<input id="pm-registry-filter" type="search" autocomplete="off" maxlength="160" aria-label="筛选当前名录">'+
      '<div id="reg-summary" role="status"></div>'+
      '<div class="pm-scroll" id="reg-results" tabindex="0" role="region" aria-label="各批名单与文件"></div>'+
      '<footer>名单可能不全，也会变动。查到或没查到，都不能确定企业现在能否享受优惠。</footer>';
    document.body.append(box);
    filter=$('pm-registry-filter');results=$('reg-results');
    box.querySelector('[data-close-registry]').onclick=()=>box.close();
    filter.addEventListener('input',()=>render(true));
    box.addEventListener('keydown',e=>e.stopPropagation());
    for(const b of box.querySelectorAll('[data-registry-kind]'))b.onclick=()=>{
      if(kind===b.dataset.registryKind)return;
      select(b.dataset.registryKind,filter.value);
      if(direct)replaceRoute(kind);
    };
    box.addEventListener('close',()=>{
      sequence++;
      filter.value='';results.replaceChildren();
      if(direct)replaceRoute(null);
      if(origin?.isConnected)origin.focus({preventScroll:true});
    });
  }
  function replaceRoute(next){
    const url=new URL(location.href);
    if(next)url.searchParams.set('registry',next);
    else url.searchParams.delete('registry');
    history.replaceState(history.state,'',url);
  }
  function select(next,term=''){
    kind=next;filter.value=term;
    filter.placeholder=kind==='filing'?'筛选企业名称或市县':'输入企业名、品名或信用代码';
    for(const b of box.querySelectorAll('[data-registry-kind]'))b.setAttribute('aria-pressed',String(kind===b.dataset.registryKind));
    render(true);
  }
  async function read(path,budget=9500){
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),budget);
    try{
      const response=await fetch(path,{signal:controller.signal,cache:'no-cache',credentials:'omit',referrerPolicy:'no-referrer'});
      if(!response.ok)return null;
      return await response.json();
    }catch{return null;}
    finally{clearTimeout(timer);}
  }
  const publishedPath=()=>'public-company-notices.json?v='+encodeURIComponent(document.documentElement.dataset.release);
  async function snapshotLists(){
    // 日期与企业只取自名单。更新慢时用已发布的批次，不让在线问答覆盖明细。
    const [bundle,latest]=await Promise.all([read(publishedPath(),2200),pages()?null:read('api/policies/match-feed',1200)]);
    const snapshot=latest?.schema===1&&Array.isArray(latest.sources)?latest:null;
    const lists=selectLists(bundle,snapshot?.updates?.companies);
    const warning=!snapshot?.sources.length||!(Date.parse(snapshot.checkedAt)>Date.now()-36*3600000)||
       Object.keys(lists).length!==2||Object.keys(lists).some(k=>snapshot.updates?.companies?.[k]&&lists[k]!==snapshot.updates.companies[k])||
       snapshot.sources.some(s=>s?.url?.startsWith?.(root)&&!['updated','verified'].includes(s.status));
    return {lists,warning};
  }
  async function lookup(query){
    const {lists,warning}=await snapshotLists();
    const reply=describe(query,lists);
    reply.source='本机查往期公告 · 问题未外发'+(warning?' · 可能有更新':'');
    return reply;
  }
  window.HainanRegistry=Object.freeze({intent,lookup,describe,collect,scopeNote,dateNote,lists:async()=>(await snapshotLists()).lists,valid});
  function refresh(){
    const current=++sequence;
    base=null;feed=null;pending=pages()?1:2;
    const done=(key,data)=>{
      if(current!==sequence||!box.open)return;
      if(key==='static')base=data;
      else if(data?.schema===1&&Array.isArray(data.sources))feed=data;
      pending--;render(false);
    };
    render(true);
    read(publishedPath()).then(v=>done('static',v));
    if(!pages())read('api/policies/match-feed').then(v=>done('live',v));
  }
  function open(trigger,scope,standalone=false){
    if(!box)create();
    origin=trigger;direct=standalone;
    base=feed=null;pending=1;
    select(scope,trigger?.dataset.registryFilter||'');
    box.showModal();
    refresh();
  }
  function fileLinks(batch){
    const row=el('div',null,'reg-links'),url=batch.sourceUrl;
    if(kind==='filing'){
      row.append(link('查看公告原文 ↗',url.split('/files/')[0]+'.shtml'),link('打开名单 PDF ↗',url));
      if(url===pdf&&batch.sha256===firstDigest){
        const archive=link('下载本站存档','filing-20251117.pdf');
        archive.download='filing-20251117.pdf';
        row.append(archive);
      }
    }else row.append(link('查看公告原文及表格 ↗',url));
    return row;
  }
  function company(entry){
    const li=el('li',null,'reg-company');
    if(kind==='filing')li.append(el('span',String(entry.no).padStart(2,'0'),'reg-no'));
    const info=el('div');
    info.append(el('strong',entry.company));
    if(entry.code){
      info.append(el('small',entry.code));
      for(const row of entry.items){
        const goods=el('div',row.goods,'reg-goods');
        goods.append(el('span',dateNote(row.effective)));
        info.append(goods);
      }
    }
    li.append(info);
    if(kind==='filing')li.append(el('small',entry.city||'第 '+entry.page+' 页'));
    return li;
  }
  function render(reset){
    const previous=results.scrollTop;
    const update=feed?.updates?.companies?.[kind];
    const validUpdate=valid(update,kind);
    const list=validUpdate?update:valid(base?.[kind],kind)?base[kind]:null;
    const batches=list?[...list].sort((a,b)=>b.published.localeCompare(a.published)):
      documents[kind].map(([published,sourceUrl])=>({published,sourceUrl,sha256:sourceUrl===pdf?firstDigest:''}));
    const warning=feed?.sources.some(s=>s?.url?.startsWith?.(root)&&!['updated','verified'].includes(s.status));
    const status=el('div',null,'reg-status');
    const stale=!(Date.parse(feed?.checkedAt)>Date.now()-36*3600000);
    if(!list)status.append(el('span',pending?'正在读取企业名单…':'名单暂时无法读取，可先打开下方政府原文。'));
    else if(pages())status.append(el('span','这里是网站发布时保存的名单，可能有更新。'));
    else if(pending)status.append(el('span','正在核对更新…'));
    else if(!feed?.sources.length||stale||warning||(update&&!validUpdate))
      status.append(el('span','还没确认名单有没有更新。你可以先看以前的公告。'));
    if(!pending&&(!list||(!pages()&&!feed?.sources.length)||update&&!validUpdate)){
      const retry=el('button','重新加载','pm-link');retry.type='button';
      retry.onclick=()=>{filter.focus({preventScroll:true});refresh();};
      status.append(retry);
    }
    const fragment=document.createDocumentFragment(),people=new Set();
    let hits=0,shown=0;
    if(status.childElementCount)fragment.append(status);
    for(const batch of batches){
      const entries=list?groupRecords(batch,kind,filter.value):[];
      if(list&&!entries.length)continue;
      const section=el('section',null,'reg-batch');
      const firstBatch=batch.sourceUrl===pdf;
      const title=firstBatch?'首批试点转备案':kind==='filing'?'试点转备案':'自产货物名录';
      section.append(el('h3',batch.published+'　'+title),fileLinks(batch));
      if(entries.length){
        const rows=el('ol',null,'reg-rows');
        for(const entry of entries){
          people.add(entry.id);hits+=entry.items.length;
          rows.append(company(entry));
        }
        section.append(rows);shown++;
      }
      fragment.append(section);
    }
    if(list&&!hits){
      const clear=el('button','清空筛选','pm-link');clear.type='button';
      clear.onclick=()=>{filter.value='';render(true);filter.focus({preventScroll:true});};
      fragment.append(el('p','这份名单里没找到。换个关键词试试，或用同一个词查另一份名单。'),clear);
    }
    $('reg-summary').textContent=list?(filter.value.trim()?'筛选结果　':'已收录　')+people.size+' 家企业 · '+shown+' 份公告'+
      (kind==='supplier'?' · '+hits+' 条货物记录':''):'海南省商务厅公开资料';
    results.replaceChildren(fragment);
    results.scrollTop=reset?0:previous;
  }
  document.addEventListener('click',e=>{
    const trigger=e.target.closest('[data-open-registry]');
    if(!trigger||e.defaultPrevented||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey||e.button!==0)return;
    e.preventDefault();
    open(trigger,trigger.dataset.openRegistry==='supplier'?'supplier':'filing');
  });
  const route=new URL(location.href).searchParams, requested=route.get('registry');
  if(window.HainanPortal?.policyDirect&&route.get('policy')==='home'&&['filing','supplier'].includes(requested)){
    const trigger=document.querySelector('#policy-guide [data-open-registry]');
    if(trigger)open(trigger,requested,true);
  }
})();
