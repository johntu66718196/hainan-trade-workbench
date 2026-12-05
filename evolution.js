(() => {
  'use strict';
  if(new URLSearchParams(location.search).get('evolution')!=='1')return;
  document.documentElement.classList.add('show-evolution');
  const make = (tag, text, cls) => {
    const el = document.createElement(tag);
    if (text != null) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  const link = (text, href) => Object.assign(make('a',text),{href});
  function officialUrl(url) {
    try {
      const value=new URL(url);
      if(value.protocol==='https:'&&value.hostname.endsWith('.gov.cn')&&!value.username&&!value.password)return value.href;
    } catch { /* Records can predate source links. */ }
  }
  function officialLink(host, url) {
    const href=officialUrl(url);
    if(!href)return;
    const a=link('查看官方原文 ↗',href);
    a.target='_blank';a.rel='noopener noreferrer';host.append(a);
  }
  const date = value => {
    const t = new Date(value);
    return !value || Number.isNaN(t.getTime()) ? '尚无记录' :
      t.toLocaleString('zh-CN', {timeZone:'Asia/Shanghai', hour12:false});
  };
  function panel(parent, name) {
    const el=make('section',null,'evo-section');
    el.append(make('h2',name)); parent.append(el);
    return el;
  }
  function readableError(value) {
    const text=String(value||'');
    return !text||/deepseek|harness|\bdsh\b|postgres|traceback|sqlstate|timed out|failed to fetch|load failed/i.test(text)
      ?'本次未能读取核对结果，可以重试或查看已列出的官方原文。':text;
  }
  async function request(url, init = {}) {
    const response = await fetch(url,{...init,signal:AbortSignal.timeout(55000)});
    const data = await response.json();
    if (!response.ok || !data.ok) throw Error(data.error || '当前未取得核对记录，请稍后再试。');
    return data;
  }
  function reviewView(review, saved) {
    const box=make('div',null,'evo-review');
    if(!saved&&review.title)box.append(make('strong',review.title));
    if(review.evidence)box.append(make('p',review.evidence));
    if(review.nextStep)box.append(make('p','建议下一步：'+review.nextStep));
    officialLink(box,review.url);
    const receipt=make('details');
    receipt.append(make('summary',saved ? '查看正式复核回执' : '查看本次试运行回执'));
    if(review.edition)receipt.append(make('p','所据资料版次 '+review.edition));
    if(review.reviewedAt)receipt.append(make('p',date(review.reviewedAt)+'（北京时间）'));
    if(typeof review.current==='boolean')receipt.append(make('p',review.current?'对应当前资料库快照。':'对应较早的资料库快照。'));
    if(!saved)receipt.append(make('p','此次访客试运行单独展示，未写入正式复核记录。'));
    box.append(receipt);
    return box;
  }
  function renderHistory(area,data){
    const all=Array.isArray(data.recentReviews)?data.recentReviews:[data.lastReview];
    const seen=new Set();
    const records=all.filter(r=>{
      if(!r||r.stored===false||!r.reviewedAt||!r.receipt?.id||seen.has(r.receipt.id))return false;
      seen.add(r.receipt.id);return true;
    });
    const section=panel(area,'最近的正式复核');
    if(!records.length){section.append(make('p','资料库尚未保存正式复核回执。'));return;}
    section.append(make('p','最近 '+records.length+' 次复核（北京时间）。每条引用当时留存的证据和建议。'));
    if (!records.some(r=>r.current===true)){
      section.append(make('p','当前资料库已经更新，下方是此前成功完成的复核。新数据可通过上面的官方原页查证。','evo-diff'));
    }
    for(const [i,review] of records.entries()){
      const card=make('details',null,'evo-history');
      card.dataset.reviewId=review.receipt.id;card.open=i===0;
      const summary=make('summary');
      const time=make('time',date(review.reviewedAt));time.dateTime=review.reviewedAt;
      summary.append(time,make('span',review.title||'公开资料复核'));
      card.append(summary);
      const older=records.slice(i+1).find(r=>review.sourceId&&r.sourceId===review.sourceId&&review.candidateId&&r.candidateId===review.candidateId);
      if(older&&review.digest&&older.digest){
        if(older.digest!==review.digest)card.append(make('p','与下方同项记录相比，所引官方原件的版本已变化。','evo-diff'));
        else if(review.evidence&&older.evidence)card.append(make('p',review.evidence===older.evidence?'与下方同项记录相比，原件版本和核查结果相同。':'原件版本相同，两次回执记载的核查结果有变化。','evo-diff'));
      }
      card.append(reviewView(review,true));section.append(card);
      watchRecord(card,reviewRecord(review));
    }
  }
  const states={verified:'已核对',failed:'核对失败，保留既有资料',changed:'原件有变化，待复核',
    snapshot:'存档待核对',pinned:'使用指定的历史版本'};
  const sourceNames={
    tariff:'年度税则',provisional:'暂定税率',industry:'海南鼓励类',foreign:'外商投资',national:'产业结构调整',
    'licence-import':'进口许可证','licence-export':'出口许可证','licence-notices':'许可证公告','tariff-notices':'关税司公告'
  };
  let catalog, catalogState='loading', selected, sourceList;
  const catalogRecords=new Map();
  const sourceTitle=s=>s.title||sourceNames[s.id]||'未命名来源';
  function sourceRecord(s) {
    return {id:'source:'+s.id,title:sourceTitle(s),url:s.url,body:[
      '收录版次 '+(s.edition||'未列明')+'，'+(states[s.status]||'核对状态未列明')+'。',
      '最近一次尝试核对为 '+date(s.lastAttempt)+'，最近成功核对为 '+date(s.checkedAt)+'（北京时间）。'
    ].join('\n')};
  }
  function reviewRecord(r) {
    const time=r.reviewedAt ? date(r.reviewedAt)+'（北京时间）。' : '回执尚未列出复核时间。';
    const validity=r.current===true?'此回执对应当前资料快照。':r.current===false?'此回执对应历史快照。':'回执与当前快照的关系尚未列明。';
    return {id:'review:'+r.receipt.id,title:r.title||'资料复核回执',url:r.url,body:[
      (r.stored===false?'访客试运行，':'正式复核，')+time+' '+validity,r.evidence,
      r.edition?'所据资料版次 '+r.edition+'。':null,r.nextStep?'建议下一步：'+r.nextStep:null
    ].filter(Boolean).join('\n')};
  }
  function setRecord(record) {
    selected=record;
    window.HainanCompanion?.refresh();
  }
  function watchRecord(details,record) {
    catalogRecords.set(record.id,{record,element:details});
    details.querySelector('summary').addEventListener('click',()=>{
      if(!details.open)setRecord(record);
      else if(selected?.id===record.id)setRecord(null);
    });
  }
  function openSource(record) {
    const entry=catalogRecords.get(record?.id);
    const target=entry?.element||sourceList;
    if(!target)return;
    for(let el=target;el;el=el.parentElement)if(el.tagName==='DETAILS')el.open=true;
    target.scrollIntoView({block:'center'});
  }
  function catalogReply(question) {
    const source='本页资料库记录';
    if(!catalog) return {source,answer:catalogState==='failed'?'此次未读取到资料库。点击本页的“重新读取”，成功后可查看具体来源、版次和核对时间。':'正在读取资料库，读到核对记录后即可查看时间和出处。'};
    const recent=catalog.recentReviews||[catalog.lastReview];
    const latest=recent.find(r=>r?.stored!==false&&r?.receipt?.id&&r.reviewedAt);
    const namedSource=(catalog.sources||[]).find(s=>question.includes(s.title||s.id)||
      (sourceNames[s.id]&&question.includes(sourceNames[s.id])));
    const named=catalogRecords.get('source:'+namedSource?.id)||
      [...catalogRecords.values()].find(entry=>question.includes(entry.record.title));
    let r=named?.record||selected;
    const asksLatestReview=/最近一次正式复核|最新.{0,4}回执/.test(question);
    if(asksLatestReview) {
      if(!latest)return {source,answer:'当前资料库还没有已保存的正式复核回执。'};
      r=reviewRecord(latest);
    }
    const open=/展开|定位/.test(question);
    if(open)openSource(r);
    const aboutRecord=named||asksLatestReview||/这(条|份|项|个)|它的|本条/.test(question)
      || /^(请问|请|帮我|请帮我)?(何时|什么时间|什么时候|哪天|展开|定位|核对时间|原文在哪|来源在哪|依据在哪)/.test(question);
    if(r&&aboutRecord&&!/能免|能否免|能省|能节省|适用税率|税率是多少|可以减免|免税资格/.test(question)){
      const href=officialUrl(r.url);
      return {source,answer:r.title+'\n'+r.body+(href?'':'\n这条记录尚未附可打开的官方原文。'),links:href?[{title:'查看官方原文 · '+r.title,url:href}]:[]};
    }
    if(/公告.*(正文|多少)|多少.*(公告|正文)/.test(question)&&catalog.noticeEvidence){
      const n=catalog.noticeEvidence;
      return {source,answer:'本版收录 '+n.total+' 条公告索引，其中 '+n.verified+' 篇已核对正文，'+n.pending+' 条仍待补正文。最近成功取得正文的时间为 '+date(n.lastVerified)+'（北京时间）。'};
    }
    if(/本页|资料库|官方来源|资料范围|哪些资料|哪些来源/.test(question)){
      const sources=catalog.sources||[];
      return {source,answer:sources.length?'本次读到 '+sources.length+' 个来源，包含'+sources.map(sourceTitle).join('、')+'。各来源单独记录核对时间。展开“逐项查看来源、版次与核对时间”可以查看每一项的最近成功时间与官方原件。':'本次快照没有返回已收录的官方来源。'};
    }
    return {source,answer:'当前页提供资料版本、复核回执和官方原件。我没有找到能直接回答这个问题的已读记录。可展开一条相关公告或正式复核，再问“这条的依据是什么”；具体商品税率可在随单税则查询中核对。'};
  }
  function registryPanel(area,data) {
    if (!data) return;
    const section=panel(area,'从企业名称查到产品注册公告');
    if (!data.activeDigest) {
      section.append(make('p','海南省药监局近期医疗器械公告尚未取得可展示的批次。'));
      return;
    }
    section.append(make('p','海南省药监局 · 本批核对 '+data.sourceCount+' 份原件，查到 '+data.approvalCount+
      ' 条批准注册记录、'+data.cancellationCount+' 条注销记录。最近一次成功取证为 '+date(data.lastSuccessfulAt)+'（北京时间）。'));
    if(data.unreadChanges) section.append(make('p','本次窗口另有 '+data.unreadChanges+' 份较早的异动公告未读。'));
    if(data.status==='failed') section.append(make('p','最近一次取证未完成，下方展示上次保存的官方记录。'));
    section.append(make('p',data.scope));
    const example=data.example;
    if (example?.company && example?.product) {
      const lane=make('div',null,'evo-source');
      lane.append(make('strong',example.company+' · '+example.product));
      const go=make('button','核对这条注册公告'),box=make('div');
      go.type='button';box.setAttribute('role','status');
      go.addEventListener('click',async()=>{
        go.disabled=true; box.textContent='正在从本批资料读取企业、品名和证号…';
        try{
          const run=await request('api/medical/tool',{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({company:example.company,product:example.product,edition:data.activeDigest})});
          box.replaceChildren();
          for(const record of run.records||[]){
            const block=make('div',null,'evo-source');
            block.append(make('strong',record.event==='cancelled'?'公告记载注销':'公告记载批准注册'),
              make('p',record.company+' · '+record.product+' · '+record.certificate),
              make('small','原文发布日期 '+record.source.publishedAt+(record.rowNumber?' · 表中第 '+record.rowNumber+' 行':'')));
            officialLink(block,record.source.url);
            box.append(block);
          }
          if(run.status==='review_original')box.append(make('p','同号、异动或原文存在需要核对的情况，请查看原件。'));
          const details=make('details');
          details.append(make('summary','此次核对的资料范围'),make('p',data.scope),make('p','最近成功取得公告 '+date(data.lastSuccessfulAt)+'（北京时间）。'));
          box.append(details);
        }catch(error){box.textContent=readableError(error.message);}
        finally{go.disabled=false;}
      });
      lane.append(go,box);section.append(lane);
    }
    if (data.sources?.length) {
      const list=make('details');
      list.append(make('summary','本次读取的 '+data.sources.length+' 份官方原件'));
      for(const doc of data.sources){
        const row=make('p',doc.title+' · '+doc.publishedAt+' ');officialLink(row,doc.url);list.append(row);
      }
      section.append(list);
    }
  }
  function specimenField(value) {
    const raw = String(value || '').trim();
    return !raw || /^[\s／/—–-]+$/.test(raw) ? '公告未列明' : raw;
  }
  function inspectionPanel(area, data) {
    if (!data) return;
    const section = panel(area, '核对生产企业的产品抽查记录');
    section.id = 'inspection';
    if (data.lastFailure && data.lastFailedAt) {
      const failed=make('details',null,'evo-history');
      failed.open = data.status === 'failed';
      failed.append(make('summary',data.status === 'failed' ? '本轮尚未核齐的原件' : '查看上一次未核齐的原件'),
        make('small',date(data.lastFailedAt)+'（北京时间）'));
      const docs=data.lastFailure.failedDocuments || [];
      for(const doc of docs){
        const line=make('p',doc.title+' · '+doc.reason+
          (typeof doc.attempts==='number' ? '（尝试 '+doc.attempts+' 次）' : '')+' ');
        officialLink(line,doc.url);failed.append(line);
      }
      if(!docs.length) failed.append(make('p',readableError(data.lastFailure.error)));
      section.append(failed);
    }
    if (!data.activeDigest) {
      section.append(make('p','尚无可读取的产品质量抽查批次。'));
      return;
    }
    section.append(make('p','海南省市场监管局 · 已收录 '+data.sourceCount+' 篇公告、'+data.recordCount+
      ' 行产品记录。上次成功核对 '+date(data.lastSuccessfulAt)+'（北京时间）。'), make('p',data.scope));
    const last = data.coverage?.lastRun;
    if (last) {
      const delta = Number(last.netRows);
      const change = delta === 0 ? '有效样品行数持平' : (delta > 0 ? '净增 ' : '净减 ')+Math.abs(delta)+' 行样品';
      section.append(make('p','上次成功取证核了 '+last.checkedSources+' 篇，新增 '+last.addedSources+
        ' 篇，修订 '+last.revisedSources+' 篇，'+change+'。'));
    }
    const rotation = data.coverage?.rotation;
    if (rotation && Number.isInteger(rotation.remainingUnattempted))
      section.append(make('small','当前栏目首页还有 '+rotation.remainingUnattempted+' 篇可轮查公告尚未尝试。'));
    if (data.status === 'failed') section.append(make('p','最近一次核查未完成，以下查询使用上次保存的原件。'));
    if (data.recentChanges?.length) {
      const history = make('details',null,'evo-history');
      history.append(make('summary','查看历次补入的样品和原件'));
      for (const batch of data.recentChanges) {
        const item = make('div',null,'evo-source');
        const stamp = make('time',date(batch.recordedAt));
        stamp.dateTime = batch.recordedAt;
        const net = Number(batch.netRows);
        item.append(stamp,make('strong','累计 '+batch.recordCount+' 行 · 本次'+
          (net > 0 ? '增加 '+net+' 行' : net < 0 ? '减少 '+Math.abs(net)+' 行' : '行数持平')));
        for (const src of (batch.sources || [])) {
          const action = {added:'新收录',revised:'原件修订',reparsed:'重新解析'}[src.change] || '已核对';
          const point = make('p',action+' · '+src.title+' ');
          officialLink(point,src.url);
          item.append(point);
        }
        history.append(item);
      }
      section.append(history);
    }
    const form = make('form', null, 'inspection-form');
    const field = (caption, limit) => {
      const label = make('label',caption);
      const input = make('input');
      input.required = true;
      input.maxLength = limit;
      label.append(input);
      form.append(label);
      return input;
    };
    const company = field('生产企业全称',80);
    const product = field('公告中的产品名称',180);
    const buttons = make('div',null,'inspection-buttons');
    const go = make('button','按企业和产品核对抽查原表');
    go.type = 'submit';
    buttons.append(go);
    const out = make('div', null, 'inspection-result');
    out.setAttribute('role','status');
    const example = data.example;
    if (example?.producer && example?.product) {
      const fill = make('button','填入一条已收录的记录');
      fill.type = 'button';
      fill.addEventListener('click',() => {
        company.value = example.producer;
        product.value = example.product;
        out.replaceChildren();
        go.focus();
      });
      buttons.append(fill);
    }
    form.append(buttons);
    form.addEventListener('input',() => out.replaceChildren());
    const labels = {conforming:'该批样品的所检项目符合公告所列标准',nonconforming:'该批样品被列入不合格表',not_stated:'该行未明确列出抽查结论'};
    form.addEventListener('submit',async event => {
      event.preventDefault();
      if (go.disabled) return;
      for (const input of form.elements) input.disabled = true;
      out.textContent = '正在按生产企业和产品名称核对原表…';
      try {
        const receipt = await request('api/quality/tool',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({company:company.value.trim(),product:product.value.trim(),edition:data.activeDigest})});
        out.replaceChildren();
        if (receipt.status === 'review_original' && receipt.sources) {
          out.append(make('strong',receipt.message));
          for (const src of receipt.sources) {
            const ref=make('p',src.title+' · '+src.publishedAt+' ');
            officialLink(ref,src.url);
            out.append(ref);
          }
          return;
        }
        for (const item of receipt.records || []) {
          const row = make('div',null,'evo-source');
          row.append(make('strong',labels[item.result] || '请核对原文'), make('p',item.producer+' · '+item.product));
          if (item.producerAttribution && item.producerSourceText) row.append(make('p',item.producerAttribution+' · '+item.producerSourceText));
          row.append(make('p','规格型号 '+specimenField(item.model)));
          row.append(make('p','批次或生产日期 '+specimenField(item.batch)));
          if (item.sampledEntity) row.append(make('p','受检单位 '+item.sampledEntity));
          if (item.result === 'nonconforming' && item.failedItems) row.append(make('p','公告列示的不合格项目 '+item.failedItems));
          row.append(make('small',item.source.title+' · '+item.source.publishedAt+' · 表中第 '+item.rowNumber+' 行'));
          officialLink(row,item.source.url);
          out.append(row);
        }
        const detail = make('details');
        detail.append(make('summary','此次核对的资料范围'),make('p',data.scope),make('p','仅适用于表中列出的产品和批次。最近成功取得原件 '+date(data.lastSuccessfulAt)+'（北京时间）。'));
        out.append(detail);
      } catch(error) {
        out.textContent = readableError(error.message);
      } finally {
        for (const input of form.elements) input.disabled = false;
      }
    });
    section.append(form,out);
    if (location.hash === '#inspection') requestAnimationFrame(() => section.scrollIntoView({block:'start'}));
  }

  function renderCatalog(area, data) {
    catalog=data;
    catalogState='ready';
    selected=null;
    sourceList=null;
    catalogRecords.clear();
    area.replaceChildren();
    for(const item of (data.improvements || [])){
      const change=panel(area,'哪些税率现在可以直接查到？');
      change.append(make('p',item.edition+' 年版税则原有 '+item.before.toLocaleString('zh-CN')+' 项提示“须查原页”。'
        +'经过原页与暂定税率附表逐项比对，已补核 '+item.verified+' 项，当前还剩 '+item.remaining.toLocaleString('zh-CN')+' 项。'),
        make('p','试查商品编码 '+item.sampleCode+'，可以看到同一税号下最惠国、普通和暂定税率的不同列。'),
        link('查这一项 →','?lookup=1&hs='+encodeURIComponent(item.sampleCode)));
      if (item.newlyCovered > 0 && /^\d{8}$/.test(item.additionalSampleCode || '')) {
        const latest=make('div',null,'evo-source');
        latest.append(make('strong','数据库补齐了哪些税号？'),
          make('p','此前的版本已核对 '+item.previouslyVerified+' 项。本次逐项比对财政部两份原件，又补齐 '+item.newlyCovered+
            ' 项的税率列。含范围限定、跨页或税额结构不清的项目继续保留原页入口。'),
          link('查看新增税号 '+item.additionalSampleCode+' 的两份原页 →','?lookup=1&hs='+item.additionalSampleCode));
        if(item.lastPublishedAt) latest.append(make('small','本批依据入库于 '+date(item.lastPublishedAt)+'（北京时间）'));
        change.append(latest);
      }
      const proof=make('details');
      proof.append(make('summary','核对示例的两份原件'));
      for(const [label,url] of [['年度税则',item.annualUrl],['暂定税率附表',item.provisionalUrl]]){
        const line=make('p',label+' · ');officialLink(line,url);proof.append(line);
      }
      change.append(proof);
    }
    renderHistory(area,data);
    const notices=data.noticeEvidence;
    if (notices?.total) {
      const articles=panel(area,'从公告标题查到原文');
      articles.append(make('p','平台当前收录财政部关税司 '+notices.total+' 条公告索引，已核对正文 '+notices.verified+' 篇，另有 '+notices.pending+' 条待补正文。'));
      const progress=make('progress');
      progress.max=notices.total; progress.value=notices.verified; progress.setAttribute('aria-label','已取得正文的公告');
      articles.append(progress);
      if(notices.lastVerified) articles.append(make('p','最近一次取得正文 '+date(notices.lastVerified)+'（北京时间）'));
      if(notices.failed) articles.append(make('p','最近核对失败 '+notices.failed+' 条，可从各条记录查看已有版本。'));
      for(const record of (notices.recent || []).slice(0,3)){
        const article=make('details',null,'evo-source');
        article.append(make('summary',record.title));
        if(record.documentNo) article.append(make('strong',record.documentNo));
        article.append(make('p',record.excerpt),make('small','官网发布日期 '+record.publishedOn+' · '+(record.effectiveOn ? '正文明确的适用日期 '+record.effectiveOn : '生效时间请按公告条款核对')));
        if(record.effectiveQuote) article.append(make('p',record.effectiveQuote));
        if(record.status==='failed') article.append(make('small','最近一次复查失败，当前显示之前取得的原文。'));
        officialLink(article,record.url);
        articles.append(article);
        watchRecord(article,{id:'notice:'+record.ref,title:record.title,url:record.url,body:[
          record.excerpt,'官方发布日期 '+(record.publishedOn||'未列明')+'。'+
          (record.effectiveOn?'正文列出的适用日期为 '+record.effectiveOn+'。':'本条摘录未给出明确适用日期。'),
          record.status==='failed'?'最近复查失败，此处引用上次保存的正文。':'最近取得本版正文 '+date(record.fetchedAt)+'（北京时间）。'
        ].filter(Boolean).join('\n')});
      }
      articles.append(make('p','每日任务分批核对原文，保留正文变更记录。即使当天目录没有新增，也可继续补齐已有公告。'));
    }
    inspectionPanel(area,data.qualityInspection);
    registryPanel(area,data.medicalRegistry);
    const summary=panel(area,'官方资料更新记录');
    const sources=data.sources || [], rows=sources.reduce((n,s)=>n+Number(s.rows||0),0);
    summary.append(make('p',sources.length+' 个来源 · '+rows.toLocaleString('zh-CN')+' 条资料','evo-lead'));
    const details=make('details');
    sourceList=details;
    details.append(make('summary','逐项查看来源、版次与核对时间'));
    details.querySelector('summary').addEventListener('click',()=>setRecord(null));
    for (const source of sources) {
      const line=make('div',null,'evo-source');
      line.append(make('strong',sourceTitle(source)),make('span',(source.edition || '待建档')+' · '+(states[source.status]||'尚未核查')),
        make('small','最近尝试 '+date(source.lastAttempt)+' ｜ 最近成功 '+date(source.checkedAt)));
      officialLink(line,source.url);
      details.append(line);
      const fact=sourceRecord(source);
      catalogRecords.set(fact.id,{record:fact,element:line});
      if(window.HainanCompanion){
        const ask=make('button','问这项资料');
        ask.type='button';
        ask.setAttribute('aria-label','询问'+fact.title+'的版次和核对时间');
        ask.addEventListener('click',()=>{setRecord(fact);window.HainanCompanion.open('这项资料是什么版次，什么时候核过？');});
        line.append(ask);
      }
    }
    summary.append(details,make('p','公告与许可证目录从官网重新发现资料。年度税则与产业目录按已收录版次核对；原件变化时会标记待复核，并保留上次可查版本。'));
    const audit=panel(area,'请关税小助手复核一项资料');
    audit.append(make('p','选一份资料，看看哪些条目已经核过原件，还有哪些适用条件需要核对。'));
    const candidates=data.candidates || [];
    if (!candidates.length) { audit.append(make('p','本轮没有生成新的复核候选。')); return; }
    const label=make('label','选择要复核的资料');
    const select=make('select');
    const choose=()=>{
      const c=candidates.find(item=>item.sourceId===select.value);
      if(!c)return;
      const entry=catalogRecords.get('source:'+c.sourceId);
      const next=c.actions?.find(item=>item.id==='source-check')?.text;
      const fact={id:'candidate:'+c.id,title:c.title,url:c.url,body:[c.evidence,entry?.record.body,next?'建议下一步：'+next:null].filter(Boolean).join('\n')};
      catalogRecords.set(fact.id,{record:fact,element:entry?.element||label});
      setRecord(fact);
    };
    for (const candidate of candidates) {
      const option=make('option',candidate.title); option.value=candidate.sourceId; select.append(option);
    }
    select.addEventListener('focus',choose);
    select.addEventListener('change',choose);
    label.append(select);
    const go=make('button','让助手建议下一步怎么查'), result=make('div');
    go.type='button';result.setAttribute('role','status');
    go.addEventListener('click',async()=>{
      select.disabled=go.disabled=true; result.textContent='正在读取所选资料并核对版本…';
      try {
        const payload=await request('api/evolution/review',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({sourceId:select.value})});
        result.replaceChildren(reviewView(payload.review,false));
        if(payload.review?.receipt?.id){
          const fact=reviewRecord({...payload.review,stored:false});
          catalogRecords.set(fact.id,{record:fact,element:result.querySelector('details')});
          setRecord(fact);
        }
      } catch(e) { result.textContent=readableError(e.message); }
      finally { select.disabled=go.disabled=false; }
    });
    audit.append(label,go,result);
  }
  function rules(parent) {
    const section=panel(parent,'用三道边界题检查当前规则');
    const button=make('button','运行三道自检'),results=make('ol');
    results.setAttribute('aria-live','polite');button.type='button';
    button.addEventListener('click',()=>{
      results.replaceChildren();
      const calc=window.HainanCalc;
      if (!calc) {results.append(make('li','测算组件尚未就绪，请刷新。'));return;}
      const cases=[
        ['料件 100 万元，内销价 130 万元','1300000.00',{},r=>r.pass===true,'恰好达到价格门槛'],
        ['内销价少一分钱','1299999.99',{},r=>r.pass===false,'低于门槛'],
        ['价格达标，当地仅更换包装','1300000.00',{process:'no'},r=>r.pass===true&&r.review==='存在不符条件','工序条件不满足']
      ];
      for (const [title,sale,checks,accept,reason] of cases) {
        const t=calc.calculate({sale,materials:[{kind:'import',amount:'1000000'},{kind:'domestic',amount:'0'}],checks}).tax;
        results.append(make('li',title+' → '+(accept(t)?reason+'（通过）':'与预期不符，请复核此版本')));
      }
    });
    section.append(make('p','这三题直接调用本站测算程序。它们检验价格边界与微小加工规则，不能代表所有企业的判断准确率。'),button,results);
  }
  function boot(){
    const shell=make('main',null,'evo-shell');
    const old=document.getElementById('voyage'); if(old)old.hidden=true;
    const header=make('header');header.append(link('← 回到这笔测算','./'),make('span','海南工贸'));
    const paper=make('article'), title=make('h1','这条结论，依据更新了吗？');
    paper.append(title,make('p','查看最近的核对时间、所用版次和官方原文。','evo-intro'));
    const status=make('div');
    paper.append(status);rules(paper);
    const plugins=panel(paper,'接下来想查什么？');
    const examples=[
      ['这批货能否享惠','继续测算这批货，看看料件、成交价和加工条件如何影响结果。','打开加工内销测算 →','?journey=1'],
      ['这个商品适用哪项税则','按商品名称或编码查找条目，核对官方出处和适用范围。','查商品税则 →','?lookup=1'],
      ['怎样读懂商品编码','用一笔业务练习商品归类，看看不同选择会带来什么变化。','试一节商品归类课 →','?classroom=1&lesson=hs']
    ];
    for(const [name,description,action,href] of examples){
      const row=make('div',null,'evo-source');
      row.append(make('strong',name),make('p',description),link(action,href));
      plugins.append(row);
    }
    shell.append(header,paper);document.body.append(shell);
    window.HainanCompanion?.register('evolution',{
      context:()=>({
        key:selected?.id||'catalog',label:selected?'资料复核 · '+selected.title:'资料更新与复核',
        intro:selected?'你正在看“'+selected.title+'”。可以问我这条记录查到了什么、什么时候核过。':'可以问我哪些资料已收录、最近核对了什么，或展开一条回执来问。',
        suggestions:selected?['这条记录查到了什么？','展开这条的官方依据']:['本页有哪些资料？','最近一次正式复核查了什么？','展开官方来源']
      }),ask:catalogReply
    });
    async function refresh(){
      catalog=null;catalogState='loading';setRecord(null);
      status.replaceChildren(make('p','正在读取资料库的核对记录…'));
      try {renderCatalog(status,await request('api/evolution'));}
      catch(e) {catalog=null;catalogState='failed';const retry=make('button','重新读取');retry.onclick=refresh;status.replaceChildren(make('p',readableError(e.message)),retry);}
      window.HainanCompanion?.refresh();
    }
    refresh();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true});else boot();
})();
