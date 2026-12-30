(() => {
  'use strict';
  let panel, orderId, context, work, page=0, opener, closeTimer, openedFromLink=false, initialized=false;
  let returnHistory=false;
  const references=new Map();
  const requestsLookup = () => {
    const p = new URLSearchParams(location.search);
    return p.get('lookup')==='1' || p.get('trade')==='1';
  };
  const normalize = raw => String(raw || '').normalize('NFKC').trim();
  const hsCode = raw => {
    const code=normalize(raw).replace(/^(?:HS(?:编码)?|商品编码|税号)\s*[:：]?\s*/i,'').replace(/[.\s]/g,'');
    return /^(?:\d{4}|\d{6}|\d{8}|\d{10})$/.test(code)?code:'';
  };
  function publicTerm(raw) {
    const q=normalize(raw);
    if(q.length<2||q.length>60||!/^[\p{L}\p{N} ()·&/+._-]+$/u.test(q))return '';
    if(/公司|客户|供应商|买家|卖家|卖方|买方|底价|报价|合同|订单|工单|我的测算|测算记录|地址|电话|联系人|业务描述|身份证|银行|发票|送货|销往|卖到|卖给|交付至|来自|在海南.{0,10}(?:加工|组装)|我[们想司]|@|https?:|1[3-9]\d{9}|[\d零一二两三四五六七八九十百千万亿]\s*(?:千|万|亿|元|美元|美金|欧元|块钱)|\d{11,}/i.test(q))return '';
    if(/^\d+$/.test(q))return hsCode(q);
    return q;
  }
  function suggestion(target) {
    if(!context)return null;
    const goods=context(target)||{}, imported=target===2;
    const field=target===page?document.querySelector('#work [data-public="'+(imported?'material':'product')+'"]'):null;
    // 查询会立即提交。表单只用来否决过期的建议，不能补回资料层排除的订单字段。
    const name=normalize(goods.name), visible=normalize(field?.value);
    if(!Object.hasOwn(goods,'name')||visible&&visible!==name||!visible&&field?.hasAttribute('data-lookup-edited'))return null;
    const existingCode=hsCode(goods.hs);
    const markedCode=/\bHS(?:编码|\s*code)?\s*[:：]?\s*([\d.]{4,13})(?!\d)|(?:商品编码|税号)\s*[:：]?\s*([\d.]{4,13})(?!\d)/i.exec(imported?name:normalize(goods.spec));
    const term=existingCode||hsCode(markedCode?.[1]||markedCode?.[2])||publicTerm(name);
    if(!term||/^(?:未填写|待核实|未命名产品|需补信息)$/.test(term))return null;
    return {term, role:imported?'进口料件':'成品', direction:goods.direction||'all'};
  }
  const node = (tag, text, cls) => {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  function sourceLink(value, label) {
    try {
      const url = new URL(value);
      if (!['https:', 'http:'].includes(url.protocol) || !url.hostname.endsWith('.gov.cn')) return null;
      const a = node('a', label + ' ↗');
      a.href = url.href; a.target = '_blank'; a.rel = 'noopener noreferrer';
      return a;
    } catch { return null; }
  }
  function referenceKey() {
    return orderId && page>0 ? 'hainan-lookup-ref:'+encodeURIComponent(orderId)+':'+page : '';
  }
  function readReference(key) {
    if (!key) return null;
    try{return references.get(key)||JSON.parse(localStorage.getItem(key)||'null');}catch{return references.get(key);}
  }
  function storeReference(key,value) {
    if(!key)return;
    if(value)references.set(key,value);else references.delete(key);
    try{if(value)localStorage.setItem(key,JSON.stringify(value));else localStorage.removeItem(key);}catch{}
  }
  function showReference(){
    work?.querySelector('.trade-kept')?.remove();
    const key=referenceKey(), item=readReference(key);
    if(!work || !item || typeof item.title!=='string')return;
    const link=sourceLink(item.url,[item.code,item.title].filter(Boolean).join(' · '));
    if(!link)return;
    const kept=node('aside',undefined,'trade-kept');
    const remove=node('button','移除');remove.type='button';remove.setAttribute('aria-label','移除本步留存的目录参考');
    remove.addEventListener('click',()=>{storeReference(key,null);kept.remove();document.querySelector('[data-trade-launch]')?.focus();});
    kept.append(node('span','本步留存的目录参考'),link,remove);work.append(kept);
  }
  function freshText(value) {
    if (typeof value === 'string') return value;
    return value?.label || value?.status || '';
  }
  function reviewReader() {
    let pending;
    return () => {
      if(!pending)pending=fetch('api/evolution',{cache:'no-store',signal:AbortSignal.timeout(12000)})
        .then(response=>response.ok?response.json():null).catch(()=>null).finally(()=>{pending=null;});
      return pending;
    };
  }
  function tariffMaintenance(item,review) {
    if(item.sourceId!=='tariff')return false;
    // 全目录复核会选一个待查税号做样本，和用户正在查看的税目无关。
    const advice=normalize(review.nextStep);
    if(review.actionId==='regression-check'||/解析维护人员|补做回归核验/.test(advice))return true;
    const codes=advice.matchAll(/(?:税号|商品编码|HS)\s*[:：]?\s*(\d{8}(?:\d{2})?)(?!\d)/gi);
    return Array.from(codes).some(([,code])=>code!==hsCode(item.code));
  }
  function attachReview(row,item,sourceInfo,readReviews) {
    const digest=item.sourceDigest, sourceId=item.sourceId;
    if(!sourceId||!(/^[0-9a-f]{64}$/).test(digest||'')||sourceInfo?.id!==sourceId||sourceInfo.digest!==digest)return;
    const note=node('div',undefined,'journey-notes');
    row.append(note);
    let sequence=0;
    row.addEventListener('toggle',async()=>{
      const current=++sequence;
      note.replaceChildren();
      if(!row.open)return;
      const result=await readReviews();
      if(current!==sequence||!row.open||!row.isConnected||!result?.ok)return;
      const version=(result.sources||[]).find(source=>source.id===sourceId&&source.digest===digest);
      if(!version)return;
      const matching=(result.currentReviews||[]).filter(review=>review.sourceId===sourceId&&review.digest===digest&&
        review.current===true&&review.stored===true&&review.nextStep&&Number.isFinite(Date.parse(review.reviewedAt)));
      const review=matching.sort((a,b)=>Date.parse(b.reviewedAt)-Date.parse(a.reviewedAt))[0];
      if(!review)return;
      const log=node('details',undefined,'journey-details');
      log.append(node('summary','全目录复核记录'));
      if(tariffMaintenance(item,review)){
        log.append(node('p','本次复核针对整份税则目录。请打开上方官方原文，核对当前税号的品名、税率栏和注释。'));
      }else{
        log.append(node('p',review.nextStep),node('small','这条建议面向整份目录。当前商品的适用范围请查看上方原文。'));
      }
      log.append(node('p','复核日期 '+String(review.reviewedAt).slice(0,10)));
      note.append(log);
    });
  }
  function checkedTime(iso) {
    if (!iso || !Number.isFinite(Date.parse(iso))) return '';
    return new Date(iso).toLocaleString('zh-CN',{
      timeZone:'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit',
      hour:'2-digit', minute:'2-digit', hour12:false
    })+'（北京时间）';
  }
  function boundNotice(item) {
    const entry=item.noticeEvidence;
    return item.sourceId==='tariff-notices' && entry?.ref===item.ref && entry?.url===item.url
      && ['verified','failed'].includes(entry?.status) ? entry : null;
  }
  function noticeBody(item) {
    const box = node('div', undefined, 'journey-notes');
    const record = boundNotice(item);
    if (!record) {
      box.append(node('p','目前仅查到公告索引，可打开官方原文核对施行日期和适用范围。'));
      return box;
    }
    const verified = record.status === 'verified';
    const hasBody = Boolean(record.excerpt && record.versionId);
    const attempted = checkedTime(record.lastAttempt);
    if (verified && hasBody) box.append(node('strong','公告正文已核对'));
    else box.append(node('strong', hasBody ? '最近核对失败，以下为此前留存的正文' : '最近核对失败，尚无可用正文，目前只有公告索引'));
    const dates = [record.documentNo, record.publishedOn && '发布 '+record.publishedOn,
      attempted && '最近核对 '+attempted].filter(Boolean);
    if (dates.length) box.append(node('p', dates.join(' · ')));
    if (hasBody) {
      box.append(node('blockquote', record.excerpt));
      if (record.effectiveOn && record.effectiveQuote) {
        const dateLine=node('p');
        dateLine.append(node('strong','正文所载起始日 '+record.effectiveOn),' · 日期原文：“'+record.effectiveQuote+'”');
        box.append(dateLine);
      } else {
        box.append(node('p','尚未从正文提取明确起始日。请打开公告原文，核对何时生效。'));
      }
      const retained = checkedTime(record.fetchedAt);
      if (!verified && retained) box.append(node('small','留存正文取证时间 '+retained));
    }
    box.append(node('small','核对本票适用情况时，请把商品、原产地和申报日期与公告条件逐项对照。'));
    return box;
  }
  let activeEvidence=null, searchTerm='', searchDirection='all', searchCount=null, searchStatus='', openEvidenceRow=null;
  const refreshAssistant=()=>window.HainanCompanion?.refresh();
  function searchContext() {
    const row=activeEvidence, term=searchTerm;
    if (!row) return {
      key:'catalog:'+searchDirection+':'+term+':'+searchStatus, label:'商品税则与监管',
      intro:searchStatus || '输入商品名或税号。找到相近的条目后，先看用途和材质对不对。',
      suggestions:term?['这些结果怎么选？','下一步要核对什么？']:['我该用品名还是税号查询？'],
      term,status:searchStatus,count:searchCount
    };
    return {
      key:'record:'+searchDirection+':'+row.ref, label:[row.code,row.title].filter(Boolean).join(' · '),
      intro:row.kind+' · '+[row.edition,freshText(row.freshness)].filter(Boolean).join(' · '),
      suggestions:row.sourceId?.includes('licence')?['这条对哪类货物有效？','需要核对什么单据？']:['这条依据怎样用于我的商品？','可以据此判断能免关税吗？'],
      row, direction:searchDirection, candidateName:row.matchType==='candidate'?term:''
    };
  }
  function evidenceLinks(row) {
    const check=row.rateCheck;
    const candidates=[[row.pageUrl||row.url,row.title],[check?.annualUrl,'年度税则原件'],[check?.provisionalUrl,'进口暂定税率表']];
    const seen=new Set();
    return candidates.filter(([url])=>{
      if(seen.has(url)||!sourceLink(url,''))return false;
      seen.add(url);return true;
    }).map(([url,title])=>({url,title}));
  }
  function explainSnapshot(q,row) {
    const name=[row.code,row.title].filter(Boolean).join(' · ');
    const evidence=boundNotice(row);
    const record=evidence?.versionId?evidence:null, check=row.rateCheck;
    const details=check?'这个候选号列的最惠国税率为 '+check.mfn+'%，普通税率为 '+check.general+'%，进口暂定税率为 '+check.temporary+'%。':
      record?.excerpt?(record.status==='failed'?'最近未能复核，此前留存的正文记载「':'已核对的正文记载「')+record.excerpt.slice(0,200)+'」。':row.detail||'当前结果只收录了目录品名。';
    let next='先把货物的材质、用途和规格与条目及其限定义逐项比对，再按实际原产地和申报日核对适用措施。';
    if(row.sourceId?.includes('licence'))next='这是'+(row.sourceId==='licence-export'?'出口方向':row.sourceId==='licence-import'?'进口方向':'许可公告')+'的目录线索。按目录原文的品名、用途及备注核对货物，然后查看当期许可证要求。';
    else if(row.sourceId?.includes('notices'))next=record?.effectiveQuote?'实施时间的原句是「'+record.effectiveQuote+'」。请结合货物和申报日判断是否落入公告范围。':'请查看原件的适用对象、起止日期及附件。';
    if(/免|优惠|享惠/.test(q))next+=' 这条商品记录尚不能证明本批加工、企业备案和贸易措施等享惠条件。';
    return name+'。'+(row.matchBasis?row.matchBasis+' ':'')+details+'\n\n'+next;
  }
  async function askTrade(question,{signal,history,context:ctx}) {
    const row=ctx.row,q=normalize(question);
    if (/(?:选|填|查)进口(?:还是|或)出口|(?:查询方向|进口(?:和|或|还是)出口).{0,6}(?:怎么|如何|怎样).{0,4}(?:选|填|分)/.test(q)) {
      return {source:'当前目录',answer:'先看你要查哪一段。从境外买货进中国，选“进口”。从中国发货去境外，选“出口”。还没确定就选“全部”。如果你想知道海南加工后卖到内地能否免关税，可以回到这笔测算继续判断。'};
    }
    if (/(?:怎么|如何|怎样)用(?:商品名|品名)查|(?:不知道|不清楚|没有)税号.{0,8}(?:怎么|如何|能否|能不能)查/.test(q)) {
      return {source:'当前目录',answer:'可以直接输入商品名，比如“齿轮泵”。有好几条结果时，拿实物的用途、材质和规格逐项对一对，再打开最接近的那条看依据。'};
    }
    if(!row){
      const status=ctx.status||'输入商品名或 4、6、8、10 位商品编码。';
      return {source:'当前目录',answer: status+'\n\n'+(ctx.count>0?'打开最接近实物的那一条，看看它写的用途和材质跟你的货是否一样。':'有多个可能税号时，先用商品的具体名称检索，再用材质、功能和用途缩小范围。')};
    }
    const links=evidenceLinks(row),local=explainSnapshot(q,row);
    if(!q||q.length>480||globalThis.HainanContactPrivacy.has(q)||/[\w.+-]+@[\w.-]+|1[3-9]\d{9}|(?:银行账号|信用代码|客户名称|身份证)|有限公司|(?:我们(?:公司|这批|的订单)|本票|本批|这单).{0,24}(?:合同|采购价|报价|客户|底价)|(?:底价|报价|合同价|采购单价|成交价)\s*(?:为|是|[:：])?\s*\d/u.test(q))
      return {answer:'请用 480 字以内问公开品名、税号或依据。客户、合同及联系信息留在你自己的测算里。',source:'本机',links};
    const previous=history?.findLast(t=>t.scene==='trade' && t.key===ctx.key);
    const topics=[['exemption',/免税|减免|免关税|享惠/],['date',/日期|实施|生效/],['scope',/范围|适用|规格|用途|归类|编码/],['rate',/税率|最惠|暂定/],['licence',/许可|办证/]];
    const previousTopic=previous && topics.find(([,pattern])=>pattern.test(previous.question))?.[0];
    const packet={ref:row.ref,question:q,direction:ctx.direction};
    if(ctx.candidateName)packet.candidateName=ctx.candidateName;
    if(previousTopic)packet.previousTopic=previousTopic;
    try{
      const timeout=AbortSignal.timeout(65000);
      const response=await fetch('api/trade/explain',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(packet),signal:signal?AbortSignal.any([signal,timeout]):timeout});
      const data=await response.json();
      if(response.ok&&data.ok&&data.engine==='deepseek-harness'&&data.receipt?.id&&data.guidance)
        return {answer:data.guidance,source:'关税小助手 · '+(row.edition||'所选条目'),links,};
      if(response.status===404)return {answer:'这条依据已更新或撤下。请重新查询并展开当前版本，再判断适用性。',source:'资料版本已变更',links};
      if(response.status===400)return {answer:'请重新选择一条有效的公开记录，并使用公开的商品问题提问。',source:'请求提示',links};
      return {answer:local,source:({'billing_unavailable':'在线解读额度已用完','authentication_failed':'在线解读服务尚未就绪','rate_limited':'在线解读服务繁忙'}[data.providerStatus]||'在线解读暂不可用')+' · 当前已载入条目',links};
    }catch(error){
      if(signal?.aborted)throw error;
      return {answer:local,source:'在线助手暂未连通 · 当前已载入条目',links};
    }
  }
  window.HainanCompanion?.register('trade',{context:searchContext,ask:askTrade});
  function tradeRow(item, sourceInfo, readReviews) {
    const row = node('details', undefined, 'journey-details');
    const summary = node('summary', [item.code, item.title].filter(Boolean).join(' · '));
    if (item.matchBasis) summary.append(node('span', item.matchBasis, 'trade-match-basis'));
    row.append(summary);
    const meta = [item.kind, item.edition, item.page && '第 ' + item.page + ' 页', freshText(item.freshness),
      sourceInfo?.checkedAt && '该来源上次成功核对 ' + String(sourceInfo.checkedAt).slice(0, 10)].filter(Boolean);
    if (meta.length) row.append(node('p', meta.join(' · '), 'journey-notes'));
    if (item.detail) row.append(node('p', item.detail, 'journey-notes'));
    const opportunity = window.HainanOpportunityLink?.(item.code);
    if(opportunity){
      const next=node('a','看这个税号的加工方向和注意事项 →');
      next.href=opportunity;
      next.target='_blank';next.rel='noopener noreferrer';
      row.append(next);
    }
    if (item.sourceId === 'tariff-notices') row.append(noticeBody(item));
    if (item.rateCheck) {
      const check = item.rateCheck;
      const links = node('div',undefined,'journey-choices');
      for (const [url,label] of [[check.annualUrl,'查看官方原文 · 税则第 '+check.annualPage+' 页'],
                               [check.provisionalUrl,'暂定附表第 '+check.provisionalPage+' 页']]) {
        const a=sourceLink(url,label);
        if(a)links.append(a);
      }
      row.append(node('p','两份官方原件已逐列核对 · '+check.name,'journey-notes'),links);
    } else {
      const source = sourceLink(item.pageUrl||item.url, '查看官方原文');
      if (source) row.append(source);
    }
    if (!item.ref) {
      attachReview(row,item,sourceInfo,readReviews);
      return row;
    }
    function choose(){
      if(openEvidenceRow!==row && openEvidenceRow)openEvidenceRow.open=false;
      const changed=activeEvidence?.ref!==item.ref;
      openEvidenceRow=row;activeEvidence=item;refreshAssistant();
      if(changed)window.HainanContinuity?.observe(window.HainanCompanion?.scope?.(),{
        scene:'trade',key:item.ref,label:'商品税则与监管',kind:'lookup',field:item.kind||'商品条目',
        title:item.title,value:[item.code,item.title].filter(Boolean).join(' · '),
        code:item.code||'',url:evidenceLinks(item)[0]?.url||''
      });
    }
    row.addEventListener('toggle',()=>{
      if(row.open && row.isConnected)choose();
      else if(openEvidenceRow===row){openEvidenceRow=null;activeEvidence=null;refreshAssistant();}
    });
    const actions = node('div', undefined, 'journey-choices');
    if(referenceKey() && sourceLink(item.url,'')){
      const use=node('button','带此依据回本步');use.type='button';
      use.addEventListener('click',()=>{
        storeReference(referenceKey(),{code:item.code||'',title:item.title,url:item.pageUrl||item.url});
        showReference();requestClose();
      });
      actions.append(use);
    }
    const explain = node('button', '请关税小助手解读');
    explain.type = 'button';
    actions.append(explain);row.append(actions);
    explain.addEventListener('click',()=>{
      choose();window.HainanCompanion?.open('这条依据怎样用于我的商品？');
    });
    attachReview(row,item,sourceInfo,readReviews);
    return row;
  }
  function cargoMotion(canvas, box) {
    const ctx=canvas.getContext('2d'), image=new Image();
    const reduced=matchMedia('(prefers-reduced-motion: reduce)');
    let frame=0, elapsed=0, last=0;
    function tick(now) {
      frame=0;
      if (!box.open || document.hidden || reduced.matches || document.documentElement.dataset.voyageMotion==='paused' || !ctx) return;
      if (image.complete && image.naturalWidth && now-last>=50) {
        const width=canvas.clientWidth, height=canvas.clientHeight;
        if(width && height) {
          elapsed+=last?Math.min((now-last)/1000,.12):0;
          const scale=Math.min(devicePixelRatio||1,1.25,1680/width,1100/height);
          const w=Math.round(width*scale),h=Math.round(height*scale);
          if (canvas.width!==w || canvas.height!==h) {canvas.width=w;canvas.height=h;}
          ctx.setTransform(w/width,0,0,h/height,0,0);ctx.clearRect(0,0,width,height);
          window.VoyageSceneMotion?.draw(ctx,{scene:'cargo',page:2,time:elapsed,width,height,reduced:false});
        }
        last=now;
      }
      frame=requestAnimationFrame(tick);
    }
    function refresh() {
      cancelAnimationFrame(frame);last=0;
      if(box.open)frame=requestAnimationFrame(tick);
    }
    image.onload=()=>{window.VoyageSceneMotion?.prepare('cargo',image);refresh();};
    image.src='cargo.webp';
    reduced.addEventListener('change',refresh);
    document.addEventListener('visibilitychange',refresh);
    box.addEventListener('close',refresh);
    return refresh;
  }
  function build() {
    const box = node('dialog',undefined,'trade-branch');
    box.id='tariff-lookup';box.dataset.tradeLookup='';
    box.setAttribute('aria-labelledby','trade-branch-title');
    const scene=node('div',undefined,'trade-quay'), canvas=node('canvas');
    scene.setAttribute('aria-hidden','true');scene.append(canvas);
    const sheet=node('div',undefined,'trade-reading'), mast=node('header',undefined,'trade-mast');
    const back=node('button','← 回到本票','trade-return');
    back.type='button';back.dataset.tradeClose='';back.addEventListener('click',requestClose);
    const step=node('span');mast.append(back,step);
    const h=node('h2','这件货，按什么征税？');h.id='trade-branch-title';h.tabIndex=-1;
    const intro=node('p','用商品名或税号（商品编码）查官方目录，再核对用途、材质和规格。','trade-intro');
    const choices=node('div',undefined,'trade-terms');
    const form = node('form');
    const label = node('label', undefined, 'journey-field');
    label.append(node('span', '商品名或商品编码'));
    const input = node('input'); input.type = 'search'; input.maxLength = 80;
    input.placeholder = '例如：齿轮泵，或 84136021'; label.append(input);
    const scope = node('label', undefined, 'journey-field'); scope.append(node('span', '查询方向'));
    const direction = node('select');
    for (const [value, name] of [['all','全部'],['import','进口'],['export','出口']]) {
      const option = node('option', name); option.value = value; direction.append(option);
    }
    scope.append(direction);
    const fields = node('div', undefined, 'journey-fields'); fields.append(label, scope);
    const search = node('button', '查询 →','trade-submit');
    search.type = 'submit'; fields.append(search);
    const notice = node('p','','trade-status');
    notice.setAttribute('role', 'status');
    const list = node('div');
    list.dataset.tradeResults = '';form.append(choices,fields);
    const content=node('section',undefined,'trade-copy');
    content.append(h,intro,form,notice,list);
    sheet.append(content);box.append(scene,mast,sheet);document.body.append(box);
    window.HainanBranchQuestionHelp?.trade(input, direction);
    const move=cargoMotion(canvas,box);
    let searchNumber = 0, pending, contextKey='', selected;
    const initialNotice=notice.textContent;
    function stop() {
      ++searchNumber;
      if(pending){pending.abort();pending=null;notice.textContent=initialNotice;}
    }
    function clearResults(){
      stop();list.replaceChildren();notice.textContent=initialNotice;
      activeEvidence=null;openEvidenceRow=null;searchTerm='';searchCount=null;searchStatus='';refreshAssistant();
    }
    function markTerms() {
      for (const b of choices.children) b.setAttribute('aria-pressed',String(b.dataset.role===selected));
    }
    function select(term) {
      input.value=term.term;direction.value=term.direction;selected=term.role;markTerms();form.requestSubmit();
    }
    function enter(code) {
      const candidates=(page===2?[2,1]:[1,2]).map(suggestion).filter(Boolean);
      const key=JSON.stringify([orderId,page,candidates]);
      step.textContent=document.body.dataset.stage||'';
      if(step.textContent)step.textContent='本票 · '+step.textContent;
      choices.replaceChildren();
      for(const entry of candidates){
        const b=node('button',entry.role+' · '+entry.term);b.type='button';b.dataset.role=entry.role;
        b.addEventListener('click',()=>select(entry));choices.append(b);
      }
      if(code || contextKey!==key){
        clearResults();input.value='';direction.value='all';selected='';contextKey=key;
        if(code){input.value=code;form.requestSubmit();}
        else if(candidates.length)select(candidates[0]);
      } else if(input.value && !list.children.length && !notice.textContent)form.requestSubmit();
      markTerms();move();sheet.scrollTop=0;
      (input.value||matchMedia('(max-width:760px)').matches?h:input).focus({preventScroll:true});
    }
    input.addEventListener('input',()=>{clearResults();selected='';markTerms();});
    direction.addEventListener('change',()=>{clearResults();selected='';markTerms();});
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const q = input.value.normalize('NFKC').trim(), number = ++searchNumber;
      pending?.abort(); list.replaceChildren();
      activeEvidence=null;openEvidenceRow=null;searchTerm=publicTerm(q)?q:'';searchDirection=direction.value;searchCount=null;searchStatus='';refreshAssistant();
      if (!publicTerm(q)) {
        notice.textContent = '请输入至少两个字的商品名，或 4、6、8、10 位商品编码。'; input.focus(); return;
      }
      const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 18000);
      pending = controller; notice.textContent = '正在查询已收录的公开目录…';
      try {
        const params = new URLSearchParams({q, direction: direction.value});
        const response = await fetch('api/trade/search?' + params, {signal: controller.signal});
        if (!response.ok) throw Error();
        const data = await response.json();
        if (!data.ok || !Array.isArray(data.items)) throw Error();
        if (number !== searchNumber) return;
        const catalog = data.catalog || {};
        const sources = new Map((catalog.sources || []).map(source => [source.id, source]));
        const meta = [Number.isFinite(catalog.rows) && '已收录 ' + catalog.rows.toLocaleString('zh-CN') + ' 条',
          catalog.checkedAt && '目录上次核对 ' + String(catalog.checkedAt).slice(0, 10)].filter(Boolean);
        const hasCandidates = data.items.some(item => item.matchType === 'candidate');
        notice.textContent = hasCandidates ? '“' + q + '”有候选税号。先对照实物的用途、材质和规格，再点开税则原文核对。' : (data.items.length ? '查到 ' + data.items.length + ' 条与“' + q + '”有关的记录。点开相近的一条，核对商品用途和适用条件。' :
          '已收录的目录里还没找到“' + q + '”。换个具体品名或商品编码再查。税率和许可要求请核对申报当天的官方资料。') + (meta.length ? ' ' + meta.join(' · ') + '。' : '') + (data.notice ? ' ' + data.notice : '');
        searchStatus=notice.textContent;searchCount=data.items.length;refreshAssistant();
        const readReviews=reviewReader();
        const groups=[
          ['商品编码与税率',['tariff']],
          ['暂定税率及适用范围',['provisional']],
          ['许可证和政策公告',['licence-import','licence-export','licence-notices','tariff-notices']],
          ['投资与产业政策',['foreign','industry','national']],
          ['其他相关资料',[]]
        ];
        const sections=groups.map(()=>[]);
        for(const item of data.items){
          const i=groups.findIndex(([,ids])=>ids.includes(item.sourceId));
          sections[i<0?groups.length-1:i].push(item);
        }
        const content=document.createDocumentFragment();
        sections.forEach((rows,i)=>{
          if(!rows.length)return;
          content.append(node('h3',groups[i][0],'trade-result-heading'));
          for(const item of rows)content.append(tradeRow(item,sources.get(item.sourceId),readReviews));
        });
        list.replaceChildren(content);
      } catch (err) {
        if (number === searchNumber) notice.textContent = err.name === 'AbortError' ? '这次查询等得有点久。点“查询”再试一次。' : '暂时连不上商品目录。稍后再点“查询”，刚才输入的品名还在。';
      } finally { clearTimeout(timer); if(pending===controller){pending=null;searchStatus=notice.textContent;refreshAssistant();} }
    });
    box.addEventListener('cancel', e=>{e.preventDefault();requestClose();});
    box.addEventListener('keydown', e=>e.stopPropagation());
    return {box,enter,stop};
  }
  function closeVisual() {
    if (!panel?.box.open || panel.box.dataset.departing) return;
    panel.box.dataset.departing='true';
    const finish=()=>{
      if (!panel.box.dataset.departing)return;
      delete panel.box.dataset.departing;panel.stop();panel.box.close();refreshAssistant();
      const target=opener?.isConnected?opener:document.querySelector('[data-trade-launch],#title');
      target?.focus({preventScroll:true});
    };
    closeTimer=setTimeout(finish,matchMedia('(prefers-reduced-motion:reduce)').matches?0:250);
  }
  function requestClose(){
    if (!panel?.box.open || panel.box.dataset.departing) return;
    if (returnHistory && history.state?.tradeBranch===true) {
      closeVisual();history.back();return;
    }
    if(openedFromLink) {
      const url=new URL(location.href);
      ['lookup','trade','hs','from'].forEach(key=>url.searchParams.delete(key));
      history.replaceState(history.state,'',url);
    }
    closeVisual();
  }
  function open(options={}) {
    if (!panel)panel=build();
    clearTimeout(closeTimer);delete panel.box.dataset.departing;
    if(panel.box.open)return;
    opener=options.opener||document.querySelector('[data-trade-launch]')||document.activeElement;
    openedFromLink=requestsLookup();
    returnHistory=history.state?.tradeBranch===true;
    const code=hsCode(options.hs || (openedFromLink && new URLSearchParams(location.search).get('hs')));
    if(!openedFromLink){
      const url=new URL(location.href);url.searchParams.set('lookup','1');
      if(code)url.searchParams.set('hs',code);
      history.pushState({...history.state,tradeBranch:true},'',url);returnHistory=true;
    }
    panel.box.showModal();panel.enter(code);refreshAssistant();
  }
  window.addEventListener('popstate',()=>{
    if(requestsLookup())open();
    else closeVisual();
  });
  window.HainanTradeLookup={open,refresh(){
    // The branch reads live form values on entry. A background order update must not overwrite an open search.
    if(!panel?.box.open && work?.querySelector('.trade-kept'))showReference();
  },mount(host,currentPage,order,current){
    work=host;page=currentPage;orderId=order;context=current;showReference();
    if(!initialized){initialized=true;if(requestsLookup())queueMicrotask(()=>open());}
  }};
})();
