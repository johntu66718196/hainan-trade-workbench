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
  if(typeof module==='object'&&module.exports){module.exports={groupRecords,source,valid,documents};return;}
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
      '<footer>只展示已收录的历史公告。查到或未查到，都不能据此判定当前享惠资格。</footer>';
    document.body.append(box);
    filter=$('pm-registry-filter');results=$('reg-results');
    box.querySelector('[data-close-registry]').onclick=()=>box.close();
    filter.addEventListener('input',()=>render(true));
    box.addEventListener('keydown',e=>e.stopPropagation());
    for(const b of box.querySelectorAll('[data-registry-kind]'))b.onclick=()=>{
      if(kind===b.dataset.registryKind)return;
      select(b.dataset.registryKind);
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
  function select(next){
    kind=next;filter.value='';
    filter.placeholder=kind==='filing'?'筛选企业名称或市县':'筛选企业、货物或信用代码';
    for(const b of box.querySelectorAll('[data-registry-kind]'))b.setAttribute('aria-pressed',String(kind===b.dataset.registryKind));
    render(true);
  }
  async function read(path){
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),9500);
    try{
      const response=await fetch(path,{signal:controller.signal,cache:'no-cache',credentials:'omit',referrerPolicy:'no-referrer'});
      if(!response.ok)return null;
      return await response.json();
    }catch{return null;}
    finally{clearTimeout(timer);}
  }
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
    read('public-company-notices.json?v='+encodeURIComponent(document.documentElement.dataset.release)).then(v=>done('static',v));
    if(!pages())read('api/policies/match-feed').then(v=>done('live',v));
  }
  function open(trigger,scope,standalone=false){
    if(!box)create();
    origin=trigger;direct=standalone;
    base=feed=null;pending=1;
    select(scope);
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
        goods.append(el('span',row.effective?row.effective+' 生效':'原表未列生效日'));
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
    else if(pages())status.append(el('span','静态版展示发布时的公告。'));
    else if(pending)status.append(el('span','正在核对更新…'));
    else if(!feed?.sources.length||stale||warning||(update&&!validUpdate))
      status.append(el('span','部分来源待核，以下为已收录公告。'));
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
      fragment.append(el('p','当前名录没有匹配记录。可换个关键词，或切换另一类名录。'),clear);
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
