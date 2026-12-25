(() => {
  'use strict';
  if (window.HainanCompanion || document.body?.hasAttribute('data-companion-disabled')) return;

  const adapters = new Map();
  const sessions = new Map();
  // 导航仅来自本页已挂载的工具。历史消息、远端回答和存储内容均不能创建可执行操作。
  const tradeActions=new WeakMap();
  // 只允许紧接着补全刚发起的本机假设。刷新、切单、过往聊天及模型输出都不能提供缺项。
  const scenarios=new WeakMap();
  const prefix = 'hainan-tariff-companion-v1.';
  const labels = { journey:'免关税测算', policy:'海南封关政策', trade:'商品税则与监管', classroom:'关税小课堂', evolution:'资料更新与复核', desk:'专业工作台' };
  const MAX_TURNS = 40;
  let root, field, log, launcher, panel, hint, sceneLabel, chips, extras, send, announcement;
  let provider, scope = '', view, inFlight, expanded = false, restoreFocus, readingPosition;
  let pendingRender = false, compositionEnded = 0, ownerVisible = false;
  let focusedControl, focusedQuote, fieldScope = '';
  let interaction, actions, policyReview;
  let policyFollow = {}; // 只记本次打开、当前情形最近一次已获答复的公开问题，不读取聊天记录。
  const tips=window.HainanAnswerGuide;

  function read(key) {
    try { return sessionStorage.getItem(prefix + key) || ''; } catch { return ''; }
  }
  function write(key, value) {
    try { sessionStorage.setItem(prefix + key, value); } catch { /* This tab still has its in-memory history. */ }
  }
  const drafts = new Map();
  function rememberDraft(identity, text) {
    drafts.set(identity,text);
    write('draft.' + identity,text);
  }
  function currentField() {
    if (fieldScope !== fieldPage(view)) return null;
    if (focusedQuote) return focusedQuote;
    if (!focusedControl?.isConnected) return null;
    const spec=view.adapter?.fieldSpec?.(focusedControl)||window.HainanQuestionHelp?.forControl?.(focusedControl);
    if (!spec) return null;
    return {...spec, label:spec.title||focusedControl.labels?.[0]?.textContent.trim()||'',
      value:focusedControl.value};
  }
  function fieldPage(v) {
    return v && JSON.stringify([selectScope(),v.scene,v.data.page||v.key]);
  }
  function pageFields(v) {
    if (v.adapter?.fieldList) return v.adapter.fieldList();
    const host=currentDialog()||document;
    return Array.from(host.querySelectorAll('input,select,textarea'))
      .filter(el=>!el.closest('#tariff-companion')&&el.getClientRects().length)
      .map(el=>{
        const spec=window.HainanQuestionHelp?.forControl?.(el);
        return spec&&{...spec,title:spec.title||el.labels?.[0]?.textContent.trim(),missing:!el.value.trim()};
      }).filter(Boolean);
  }
  document.addEventListener('focusin',e=>{
    const el=e.target;
    if (!el.matches?.('input,select,textarea') || el.closest('#tariff-companion')) return;
    focusedControl=el;
    focusedQuote=null;
    fieldScope=fieldPage(view);
  },true);
  window.addEventListener('hainan:quote-focus',e=>{
    if (!e.detail?.tip) return;
    fieldScope=fieldPage(view);
    focusedQuote={...e.detail};
  });
  const newId = () => globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2);
  const newGuest = () => 'guest:' + newId();
  const isNewJourney = new URLSearchParams(location.search).get('journey') === 'new';
  let guest = isNewJourney ? newGuest() : read('guest') || newGuest();
  write('guest', guest);
  if (isNewJourney) write('active', guest);
  const orderScope = id => 'order:' + String(id);
  function selectScope() {
    if (typeof provider === 'function') {
      const id = provider();
      return id ? orderScope(id) : guest;
    }
    return read('active') || guest;
  }
  function rows(id) {
    if (sessions.has(id)) return sessions.get(id);
    let turns = [];
    try {
      const saved = JSON.parse(read('turns.' + id) || '[]');
      if (Array.isArray(saved)) turns = saved.filter(t => t && typeof t.question === 'string').slice(-MAX_TURNS);
    } catch { /* Start with an empty transcript if storage is unavailable or unreadable. */ }
    turns.forEach(t => {
      if(!t.id)t.id=newId();
      if (t.status === 'pending') interruptTurn(t,'这次回答已中断，可以重新提问。');
    });
    sessions.set(id, turns);
    return turns;
  }
  function save(id) { write('turns.' + id, JSON.stringify(rows(id))); }
  function publicCopy(value) {
    // Migrate older saved captions at display time. Questions remain exactly as typed.
    return String(value || '')
      .replace(/(?:DeepSeek(?:[\s-]+Harness)?|\bHarness\b|\bdsh\b)(?:\s+v?\d+(?:\.\d+)+)?/gi,'关税小助手')
      .replace(/关税助手/g,'关税小助手')
      .replace(/「我的工单」/g,'「我的测算」')
      .replace(/这笔工单的对话与操作记录/g,'这笔测算的记录')
      .replace(/当前工单和对话均已保留/g,'你填的数据和聊天记录都还在')
      .replace(/(?:后台|已启用|已加载)?插件/g,'工具')
      .replace(/(?:大)?模型调用(?:次数)?[\s：:为]*\d+\s*次?/g,'')
      .replace(/\d+\s*次(?:大)?模型调用/g,'')
      .replace(/(?:[ ·|｜]+)$/g,'').trim();
  }
  function currentDialog() {
    let dialogs;
    try { dialogs = document.querySelectorAll('dialog:modal:not([data-companion-exclude])'); } catch { /* Older browsers only expose the open attribute. */ }
    if (!dialogs?.length) dialogs = document.querySelectorAll('dialog[open]:not([data-companion-exclude])');
    return dialogs[dialogs.length - 1];
  }
  function getScene(dialog) {
    if (dialog?.id === 'supply-compare') return 'offers';
    if (dialog?.id === 'tariff-classroom') return 'classroom';
    if (dialog?.id === 'tariff-lookup') return 'trade';
    if (new URLSearchParams(location.search).get('evolution') === '1' || document.querySelector('.evo-shell')) return 'evolution';
    if (location.pathname.endsWith('/desk.html')) return 'desk';
    if (!dialog && (window.HainanPolicyGuide?.current?.() || document.body.hasAttribute?.('data-policy-only'))) return 'policy';
    return 'journey';
  }
  function currentView(dialog) {
    const scene = getScene(dialog);
    const adapter = adapters.get(scene);
    const data = adapter?.context?.() || (scene === 'policy' ?
      {intro:'政策问答暂时没有载入。可以先看本页依据和核对单，刷新后再问。'} : {});
    const key = String(data.key ?? scene);
    const label = publicCopy(data.label || labels[scene]);
    // 政策切换条件时旧答复也要一并收起。不能让咨询进入原订单的对话或草稿。
    const active = selectScope();
    const conversation = scene==='policy' ? 'policy:'+JSON.stringify([active,key]) : active;
    return {scene,adapter,key,label,data,conversation,identity:JSON.stringify([conversation,scene,key])};
  }
  function element(tag, className, value) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (value != null) el.textContent = String(value);
    return el;
  }
  // A brass compass, a pilot's cap and a lit visor form the same face on every route.
  const robotFace = `<svg id="tariff-pilot-face" viewBox="0 0 64 64" focusable="false">
    <defs>
      <linearGradient id="tc-ceramic" x2=".24" y2="1" gradientUnits="objectBoundingBox">
        <stop stop-color="#fff8db"/><stop offset=".53" stop-color="#f1e4be"/><stop offset="1" stop-color="#b5c6b5"/>
      </linearGradient>
      <linearGradient id="tc-glass" x2=".23" y2="1" gradientUnits="objectBoundingBox">
        <stop stop-color="#356368"/><stop offset=".54" stop-color="#173f43"/><stop offset="1" stop-color="#0d3137"/>
      </linearGradient>
    </defs>
    <circle cx="32" cy="32" r="31" fill="#143d3f"/>
    <circle cx="32" cy="32" r="28.4" fill="none" stroke="#83a99e" stroke-width=".85"/>
    <g fill="none" stroke="#a6c3ae" stroke-width="1.1" stroke-linecap="round">
      <path d="M32 3.8v2.6M60.2 32h-2.6M32 60.2v-2.6M3.8 32h2.6M12.3 12.3l1.8 1.8m35.8 35.8 1.8 1.8m0-39.4-1.8 1.8M14.1 49.9l-1.8 1.8"/>
      <g class="pilot-orbit"><path d="M5 25a28 28 0 0 1 13-17" stroke="#e0af76" stroke-width="2.3"/><circle cx="5" cy="25" r="1.8" fill="#ffcf89" stroke="none"/></g>
    </g>
    <g class="pilot-head">
      <path d="M14 30c0-9 7-16 18-16s18 7 18 16v6c0 9-6 17-18 17s-18-8-18-17z" fill="url(#tc-ceramic)" stroke="#14383a" stroke-width="1.2"/>
      <path d="M12 32q-2 0-2 3v5q0 3 3 3h2V32Zm39 0q3 0 3 3v5q0 3-3 3h-2V32Z" fill="#c89160" stroke="#244747" stroke-width="1.3"/>
      <path d="M16 22c2-7 8-11 16-11s14 4 16 11l-3 3H19z" fill="#eddbaf"/>
      <path d="M19 19q13-7 26 0l2 4q-15-5-30 0z" fill="#c27953"/>
      <path d="M14 24q18-6 36 0l-3 3q-15-4-30 0z" fill="#294f4e"/>
      <path d="m32 14 2.1 2.7L32 19l-2.1-2.3z" fill="#ffdf91"/>
      <rect x="16" y="26" width="32" height="18" rx="8.5" fill="url(#tc-glass)" stroke="#718e81" stroke-width="1"/>
      <path d="M20 29.9q4-2.9 12-2.2" fill="none" stroke="#b4d9c6" stroke-opacity=".54" stroke-linecap="round"/>
      <g class="pilot-gaze"><g class="pilot-blink" fill="#c8ffe6">
        <rect x="23" y="31" width="4.9" height="7.1" rx="2.45"/><rect x="36.1" y="31" width="4.9" height="7.1" rx="2.45"/>
      </g></g>
      <path class="pilot-grin" d="M28 40.4q4 3.1 8 0" fill="none" stroke="#9de3c5" stroke-width="1.6" stroke-linecap="round"/>
      <path d="M42.8 46.2q-1.3 3-6.6 3" fill="none" stroke="#987955" stroke-width="1.5" stroke-linecap="round"/><rect x="32" y="47.5" width="6" height="2.9" rx="1.4" fill="#526e65"/>
    </g>
    <g class="pilot-ping"><circle cx="32" cy="32" r="24" fill="none" stroke="#9debc9" stroke-width="1.6"/></g>
  </svg>`;
  let replyGlow;
  function init() {
    if (root || !document.body) return;
    root = element('aside');
    root.id = 'tariff-companion';
    root.setAttribute('aria-label','关税小助手');
    root.innerHTML = '<button type="button" data-companion-toggle aria-label="打开关税小助手" aria-expanded="false" aria-controls="companion-panel"><span class="companion-face" aria-hidden="true">' + robotFace + '</span><span class="companion-meter" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span><span class="companion-brand">关税小助手</span><span class="companion-scene"></span><span class="companion-chevron" aria-hidden="true">⌃</span></button><section id="companion-panel" aria-label="和关税小助手对话" hidden><div data-companion-scroll><p class="companion-intro"></p><button class="pm-entry" type="button" data-open-policy-match>查产品、企业和税号 →</button><div class="companion-log" role="log" aria-label="这笔测算的聊天记录" aria-live="off"></div><div id="companion-extras"></div></div><div class="companion-suggest" aria-label="可以这样问"></div><form class="companion-compose"><textarea id="companion-question" rows="1" aria-label="向关税小助手提问" placeholder="问一句，或补充这一步的信息…" autocomplete="off"></textarea><button type="submit" data-companion-send aria-label="发送问题">发送</button></form></section><span class="companion-sr" role="status" aria-live="polite" aria-atomic="true"></span>';
    launcher = root.querySelector('[data-companion-toggle]');
    panel = root.querySelector('#companion-panel');
    sceneLabel = root.querySelector('.companion-scene');
    field = root.querySelector('#companion-question');
    hint = root.querySelector('.companion-intro');
    chips = root.querySelector('.companion-suggest');
    log = root.querySelector('.companion-log');
    extras = root.querySelector('#companion-extras');
    send = root.querySelector('[data-companion-send]');
    announcement = root.querySelector('[role=status]');
    document.body.append(root);
    window.HainanCompanionWindow?.mount(root, launcher);
    // On-screen keyboards can reduce the visual viewport without resizing the layout viewport.
    function sizeForKeyboard() {
      const viewport = window.visualViewport;
      const editing = viewport && document.activeElement === field && viewport.scale <= 1.01;
      const inset = editing ? Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop)) : 0;
      root.style.setProperty('--tc-keyboard', inset + 'px');
      if (editing) root.style.setProperty('--tc-visible-height', viewport.height + 'px');
      else root.style.removeProperty('--tc-visible-height');
    }
    window.visualViewport?.addEventListener('resize',sizeForKeyboard);
    window.visualViewport?.addEventListener('scroll',sizeForKeyboard);
    field.addEventListener('focus',sizeForKeyboard);
    field.addEventListener('blur',sizeForKeyboard);
    launcher.addEventListener('click', () => expanded ? close() : open());
    function submitReply(){
      if(!field.value.trim() || inFlight)return;
      if(!expanded)interaction?.engage();
      ask(field.value);
    }
    root.querySelector('form').addEventListener('submit', e => {e.preventDefault(); submitReply();});
    field.addEventListener('input', () => {
      if (!field.value.trim()) policyFollow.restored=false;
      dismissPolicyReview();
      if (view) rememberDraft(view.identity,field.value);
      updateSend();
    });
    field.addEventListener('compositionend', () => {compositionEnded = Date.now();});
    field.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229 || Date.now()-compositionEnded < 80) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) submitReply();
    });
    root.addEventListener('keydown', e => {
      if (e.key==='Escape' && policyReview && !e.isComposing && e.keyCode!==229) {
        e.preventDefault(); e.stopPropagation(); dismissPolicyReview(); field.focus(); return;
      }
      if (e.key === 'Escape' && expanded && !e.isComposing && e.keyCode !== 229) {e.preventDefault(); e.stopPropagation(); close();}
    });
    const observer = new MutationObserver(() => { if (!pendingRender) {
      pendingRender = true;
      queueMicrotask(() => {pendingRender = false; refresh();});
    }});
    observer.observe(document.body, {subtree:true, attributes:true, attributeFilter:['open']});
    interaction = window.HainanInteraction?.mount({
      root, launcher, refresh, current:()=>view, open,
      askSuggestion(question,projectId) {
        open();
        if(inFlight || field.value.trim())return;
        ask(question,{suggested:true,projectId});
      },
      showIntro:text=>{ hint.textContent=text; }
    });
    actions=window.HainanPageActions?.mount({root,current:()=>view,scope:selectScope,open,close,ask});
    window.addEventListener('pageshow', refresh);
    window.addEventListener('pagehide', resetPolicyFollow);
    window.addEventListener('popstate', refresh);
    refresh();
  }

  function updateSend() {
    send.disabled = !field.value.trim() || Boolean(inFlight);
    if (inFlight) root.dataset.pilot = 'thinking';
    else if (field.value.trim()) root.dataset.pilot = 'listening';
    else root.dataset.pilot = replyGlow ? 'answered' : 'idle';
  }
  function linkList(items) {
    if (!Array.isArray(items)) return [];
    const seen=new Set();
    return items.flatMap(item => {
      try {
        const archive = typeof item.url==='string' && /^\/api\/policies\/library\/[a-f0-9]{64}\.pdf#page=[1-9]\d*$/.test(item.url);
        const url = archive ? new URL(item.url.slice(1), document.baseURI) : new URL(item.url);
        if (!/^https?:$/.test(url.protocol)) return [];
        const key=url.origin+url.pathname+url.search+(url.pathname.includes('/api/policies/library/') ? url.hash : '');
        if (seen.has(key)) return [];
        seen.add(key);
        return [{url:url.href,title:String(item.title || url.hostname)}];
      } catch { return []; }
    });
  }
  function formatAnswer(answer,value) {
    answer.replaceChildren();
    // Interpret only simple emphasis. Provider text and headings never become HTML.
    for (const [i,line] of (tips?.format(publicCopy(value))??publicCopy(value)).split('\n').entries()) {
      if (i) answer.append('\n');
      const heading = line.match(/^#{1,6}\s+(.+)$/);
      const host = heading ? element('strong') : answer;
      for (const part of (heading ? heading[1] : line).split(/(\*\*[^*\n]+\*\*)/g)) {
        if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) host.append(element('strong','',part.slice(2,-2)));
        else host.append(part);
      }
      if (heading) answer.append(host);
    }
  }
  // 仅在当前页保留响应中的匿名编号和计时，不随聊天历史、备份或重试请求保存。
  const turnTiming = new WeakMap();
  function showTiming(pair,turn){
    const span=turnTiming.get(turn);
    if(!span?.trace || span.ms===undefined || turn.status==='pending')return;
    const detail=element('details','companion-policy-example');
    detail.dataset.turnTiming='';
    const seconds=ms=>ms<100?'不足 0.1 秒':(ms/1000).toFixed(1)+' 秒';
    const lines=['浏览器等待 '+seconds(span.ms)];
    if(Number.isFinite(span.service))lines.push('服务处理 '+seconds(span.service));
    if(span.hidden)lines.push('等待期间页面曾切到后台，计时可能包含后台停留。');
    lines.push('排查编号 '+span.trace,'反馈时只需提供编号，无需发送问题或订单。');
    detail.append(element('summary','','查看本次等待时间'),element('div','',lines.join('\n')));
    detail.addEventListener('toggle',()=>{
      if(!detail.open || !detail.isConnected)return;
      // 只滚动对话记录，避免为了查看编号把整张订单推离当前字段。
      const box=log.parentElement, bounds=box.getBoundingClientRect(), row=detail.getBoundingClientRect();
      box.scrollTop+=Math.max(0,Math.min(row.top-bounds.top,row.bottom-bounds.bottom)+4);
    });
    pair.append(detail);
  }
  function turnNode(t) {
    const pair = element('article','companion-turn');
    const meta = element('div','companion-meta',publicCopy(t.label) + ' · 你问');
    const question = element('p','companion-question',t.question);
    question.setAttribute('aria-label','我的提问');
    const origin = element('div','companion-source',t.status === 'pending' ? (t.pendingText||'正在回答…') : publicCopy(t.source) || '关税小助手');
    const statusLine=element('div','companion-status-line');
    statusLine.append(origin);
    if(t.scene==='policy'&&!t.suggested&&t.status!=='pending'){
      const find=element('button','pm-entry','用原问题查目录');
      find.type='button';
      find.setAttribute('data-open-policy-match','');
      statusLine.append(find);
    }
    if(t.status==='pending')statusLine.dataset.waiting='';
    const answer = element('div','companion-answer radio-answer');
    formatAnswer(answer,t.answer);
    if(t.supplement?.body && t.supplement.title){
      const detail=element('details','companion-policy-example');
      const explanation=element('div');
      formatAnswer(explanation,t.supplement.body);
      detail.append(element('summary','',t.supplement.title),explanation);
      answer.append(detail);
    }
    answer.setAttribute('aria-label','关税小助手回复');
    pair.append(meta,question,statusLine,answer);
    let linkHost=pair;
    if(t.scene==='policy' && t.example?.text && t.example.label) {
      const detail=element('details','companion-policy-example');
      const explanation=element('div');
      formatAnswer(explanation,t.example.text);
      detail.append(element('summary','','仅看本页示例 · '+t.example.label),explanation);
      answer.append(detail);
      linkHost=detail;
    }
    if(t.choices?.length){
      const next=element('div','companion-followups');
      const policyScope=t.scene==='policy' ? scope : null;
      for(const choice of tips?.followups(t.choices)||[]){
        const button=element('button','companion-retry',choice);
        button.type='button';
        button.addEventListener('click',()=>{
          if(policyScope){
            refresh();
            if(scope!==policyScope)return;
          }
          ask(choice,{followupTopic:t.topic,suggested:true});
        });
        next.append(button);
      }
      pair.append(next);
    }
    const links = linkList(t.links);
    if (links.length) {
      const items = element('ul','companion-links');
      for (const item of links) {
        const li = element('li');
        const a = element('a','',publicCopy(item.title));
        Object.assign(a,{href:item.url,target:'_blank',rel:'noopener noreferrer'});
        li.append(a); items.append(li);
      }
      linkHost.append(items);
    }
    if(t.status==='pending' && inFlight?.turn===t && inFlight.stopWaiting){
      const stop=element('button','companion-retry','停止等待');
      stop.type='button';
      stop.dataset.stopWaiting='';
      stop.addEventListener('click',inFlight.stopWaiting);
      statusLine.append(stop);
    }
    if(!t.retried && (t.status==='interrupted' || t.status==='failed' || t.status==='unavailable')){
      const restoreScope=scope, restoreKey=JSON.stringify([scope,t.scene,t.key]);
      const retry=element('button','companion-retry','重试原问题');
      retry.type='button';
      retry.addEventListener('click',()=>{
        refresh();
        if(scope!==restoreScope || inFlight || t.retried || t.ownerOnly&&!ownerVisible)return;
        if(view.identity===restoreKey){
          ask(t.question,{projectId:t.procurementId,suggested:t.scene==='policy'||t.suggested,retryOf:t});
          return;
        }
        const note='请回到“'+publicCopy(t.label)+'”的原选项后再点重试。问题已保留，不会自动发送。';
        announcement.textContent=note;
        retry.textContent=note;
      });
      statusLine.append(retry);
      if(t.status==='failed'&&t.scene==='journey'&&String(t.key)==='0'&&
        !t.practice&&!t.ownerOnly&&t===rows(scope).at(-1)&&actions?.showGuides){
        const guide=element('button','companion-retry','看看本站能做什么');
        guide.type='button';
        guide.dataset.siteGuides='';
        guide.addEventListener('click',()=>{
          if(scope===restoreScope&&!inFlight&&view.identity===restoreKey)actions.showGuides();
        });
        const options=element('div','companion-offline-options');
        options.append(retry,guide);
        pair.append(options);
      }
    }
    const next=tradeActions.get(t);
    if(next&&(!next.valid||next.valid())&&t===rows(scope).at(-1)&&t.status==='done'){
      const go=element('button','companion-retry',next.label+' →');
      go.type='button';
      go.dataset.tradeNext=next.code;
      go.addEventListener('click',()=>{
        refresh();
        const active=tradeActions.get(t)===next&&t===rows(scope).at(-1)&&
          view.identity===next.identity&&!inFlight;
        tradeActions.delete(t);
        if(active&&next.open()){
          go.remove();
          close();
          next.afterClose?.();
        }else{
          const note=element('p','companion-source','本页已经变化，请按当前内容重新提问。');
          go.replaceWith(note);
          announcement.textContent=note.textContent;
        }
      });
      pair.append(go);
    }
    const action=!next&&!t.independent&&t.scene!=='policy'&&window.HainanOrderNavigation?.nextAction(t,scope);
    if(action&&!links.some(item=>item.url===action.url)){
      const go=element('a','companion-order-action',action.label+' →');
      go.href=action.url; pair.append(go);
    }
    showTiming(pair,t);
    if(t.ownerOnly && ownerVisible)window.HainanStudio?.attach?.(pair,{...t,orderScope:scope});
    return pair;
  }
  function paintHistory() {
    log.replaceChildren(...rows(scope).filter(t=>!t.ownerOnly||ownerVisible).map(turnNode));
  }
  // 长问题不挤掉当前状态或结论。短问题仍和回答一起出现。
  function revealTurn(node){
    const box=log.parentElement;
    const clipped=node.querySelector('.companion-answer').getBoundingClientRect().top-node.getBoundingClientRect().top+58>box.clientHeight;
    // 状态行可能已经吸附到容器上缘，以问题下沿计算它原来的位置。
    const top=clipped?node.querySelector('.companion-question').getBoundingClientRect().bottom:node.getBoundingClientRect().top;
    box.scrollTop+=top-box.getBoundingClientRect().top-(clipped?16:5);
  }
  function readingLocal(task){
    return task.reference&&Number.isFinite(task.startScroll)&&Math.abs(log.parentElement.scrollTop-task.startScroll)>24;
  }
  function replaceReading(pair,next,task){
    const box=log.parentElement;
    const reading=expanded&&readingLocal(task);
    const y=reading&&pair.querySelector('.companion-answer').getBoundingClientRect().top;
    const focused=pair.querySelector('[data-stop-waiting]')===document.activeElement;
    pair.replaceWith(next);
    if(reading)box.scrollTop+=next.querySelector('.companion-answer').getBoundingClientRect().top-y;
    else if(expanded&&task.reference){
      revealTurn(next);
      task.startScroll=box.scrollTop;
    }
    if(focused)next.querySelector('.companion-retry')?.focus({preventScroll:true});
  }
  function interruptTurn(turn,message){
    const local=turn.answer;
    Object.assign(turn,{status:'interrupted',source:local?'在线核对中断 · 本机政策资料':'会话提示',
      answer:message+(local?'\n\n'+local:'')});
  }
  function stopRequest() {
    if (!inFlight) return;
    const task = inFlight;
    task.clearWait?.();
    inFlight = null;
    task.controller.abort();
    interruptTurn(task.turn,'你已切换到另一项内容。回到原处可以重新提问。');
    save(task.scope);
  }
  function refresh() {
    if (!root) {init(); return;}
    const dialog = currentDialog();
    const host = dialog || document.body;
    const moved=root.parentNode !== host;
    if (moved) host.append(root);
    const next = currentView(dialog);
    const nextScope = next.conversation;
    const sameScope = scope===nextScope;
    const authorized=Boolean(window.HainanStudio?.isActive?.());
    const ownerChanged=authorized!==ownerVisible;
    ownerVisible=authorized;
    const changed = !view || next.identity !== view.identity;
    if (changed) {
      readingPosition=undefined;
      if(view)tradeActions.delete(rows(scope).at(-1));
      if (view) rememberDraft(view.identity,field.value);
      if (scope!==nextScope || !inFlight?.canFinishAcrossPages) stopRequest();
      clearTimeout(replyGlow); replyGlow = null;
      scope = nextScope;
      if(next.scene!=='policy')write('active', scope);
      log.setAttribute('aria-label',next.scene==='policy'?'本情形的政策问答':'这笔测算的聊天记录');
      field.placeholder=next.scene==='policy'?'问公开政策，请省去业务资料…':'问一句，或补充这一步的信息…';
      field.value = drafts.get(next.identity) ?? read('draft.'+next.identity);
      announcement.textContent = '';
      paintHistory();
    }
    if(ownerChanged && !changed){
      if(!ownerVisible && inFlight?.turn.ownerOnly)stopRequest();
      announcement.textContent='';
      paintHistory();
    }
    if (changed || moved) interaction?.viewChanged(!moved && sameScope && view?.scene===next.scene);
    if (changed || moved) resetPolicyFollow();
    view = next;
    if(moved || !sameScope || changed)actions?.sceneChanged();
    root.dataset.scene = view.scene;
    sceneLabel.textContent = view.label;
    sceneLabel.title = view.label;
    extras.hidden = view.scene !== 'journey';
    const description = interaction?.intro() || publicCopy(view.data.intro || '可以问我这一步怎么看，或告诉我你已经知道的情况。');
    if (hint.textContent !== description) hint.textContent = description;
    const choices = (Array.isArray(view.data.suggestions) ? view.data.suggestions : []).filter(s => typeof s === 'string' && s.trim()).slice(0,3).map(publicCopy);
    const identity = JSON.stringify([choices, Boolean(view.data.practice)]);
    if (chips.dataset.choices !== identity) {
      chips.dataset.choices = identity;
      chips.replaceChildren(...choices.map(s => {
        const b = element('button','',s);
        b.type = 'button';
        b.addEventListener('click', () => ask(s,{suggested:true}));
        return b;
      }));
      if(view.data.practice){
        const resume=element('button','','回到题目');
        resume.type='button';
        resume.addEventListener('click',()=>{
          const target=extras.querySelector('.coach-question')||extras.querySelector('h3');
          if(target){target.tabIndex=-1;target.focus({preventScroll:true});target.scrollIntoView({block:'nearest'});}
        });
        chips.append(resume);
      }
    }
    for (const button of chips.children) button.disabled = Boolean(inFlight);
    updateSend();
  }
  function setExpanded(value) {
    if (!value) resetPolicyFollow();
    expanded = value;
    interaction?.toggle(value);
    root.dataset.open = String(value);
    launcher.setAttribute('aria-expanded', String(value));
    launcher.setAttribute('aria-label', value ? '收起关税小助手' : '打开关税小助手');
    panel.hidden = !value;
    window.dispatchEvent(new CustomEvent('hainan:companion-toggle',{detail:{open:value,scene:view.scene}}));
  }
  function open(question) {
    init();
    refresh();
    if (!expanded) {
      restoreFocus = document.activeElement;
      setExpanded(true);
      const scroll = log.parentElement;
      const recent=log.lastElementChild;
      // 同一段回答保留阅读位置。等待结束换了回答或需要重试时，先露出状态和结论。
      if(recent && !inFlight && recent===readingPosition?.node && !recent.querySelector('.companion-retry')){
        scroll.scrollTop=readingPosition.top;
      }else if(recent&&(inFlight||readingPosition||recent.querySelector('.companion-status-line')?.children.length>1)){
        revealTurn(recent);
        if(inFlight?.reference)inFlight.startScroll=scroll.scrollTop;
      }else scroll.scrollTop=scroll.scrollHeight;
      readingPosition=undefined;
      if (matchMedia('(pointer:fine)').matches) field.focus({preventScroll:true});
      else launcher.focus({preventScroll:true});
    }
    if (typeof question === 'string' && question.trim()) return ask(question,{suggested:true});
  }
  function openHelp(question,control) {
    if (typeof question !== 'string' || !question.trim()) return;
    open();
    if (control?.isConnected) restoreFocus=control;
    const draft=field.value;
    if(inFlight){
      const waiting=inFlight.helpQuestions ||= [];
      if(!waiting.includes(question)) waiting.push(question);
      announcement.textContent='等这条回答结束，小助手会接着回答你点的问题。';
      return;
    }
    const reply=ask(question,{fieldHelp:true});
    if(draft && !field.value){
      field.value=draft;
      field.dispatchEvent(new Event('input',{bubbles:true}));
    }
    return reply;
  }
  function close() {
    if (!root || !expanded) return;
    readingPosition=log.lastElementChild && !policyReview
      ? {node:log.lastElementChild,top:log.parentElement.scrollTop} : undefined;
    setExpanded(false);
    const target = restoreFocus?.isConnected && restoreFocus !== document.body && !panel.contains(restoreFocus) && (!currentDialog() || currentDialog().contains(restoreFocus)) ? restoreFocus : launcher;
    target.focus({preventScroll:true});
  }
  // A repair may also clarify one previously accepted public question.
  // All order values, the transcript and the browser's scope ID stay here.
  function publicText(value,max,{policy=false}={}){
    const text=String(value||'').normalize('NFKC').trim();
    if(!text||text.length>max)return '';
    const sensitive= /@|https?:\/\/|身份证|银行账号|统一社会信用代码|客户(?:叫|是|名称|全称|底价)|供应商(?:叫|是)|[￥¥$€£]/i;
    const actualAmount=/[零〇一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟点\d,.]+\s*(?:元|块钱|美元|人民币|欧元|件|台|套|吨|箱|千克|公斤)|(?:[〇零一二两三四五六七八九壹贰叁肆伍陆柒捌玖]+[十百千万亿拾佰仟]|十)[〇零一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟]*[多余来几]?\s*块|(?:金额|价格|内销价|进价|料件|货款|报价|数量|单价|成本|成交价|运费|售价|采购价|预算|税率|供应量)\s*(?:为|是|约|有|从|改成|改为|调到|达到|[:=])?\s*[负零〇一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟\d]/;
    // 政策问答常问“进口零件”。只排除单独命中的这个词，仍检查同句其他金额和数量。
    const hasAmount=policy ? [...text.matchAll(new RegExp(actualAmount,'g'))].some(m=>m[0]!=='零件') : actualAmount.test(text);
    if(globalThis.HainanContactPrivacy.has(text)||sensitive.test(text)||hasAmount)return '';
    // A bare number may be a quote, quantity or a private identifier. Recognize
    // only explicitly identified public tariff codes and policy references.
    const withoutRefs=text.replace(/(?:HS(?:编码|税号|编号|\s*code)?|(?:商品|海关)(?:编码|编号)|税号|税则号列)\s*[:：]?\s*\d{4,10}(?!\d)|(?:第\s*\d+\s*[号条款]|\d{4}\s*年第\s*\d+\s*号)|30\s*%/gi,'');
    const remaining=policy ? withoutRefs.replace(/(?<![\d.])(?:20(?:25|26|27)年(?:0?[1-9]|1[0-2])月|(?:81|108)国|6个月)/g,'') : withoutRefs;
    if(/\d/.test(remaining))return '';
    return text;
  }
  function previousTopic(transcript){
    const turn=transcript.slice().reverse().find(t=>t.status==='done'&&!t.ownerOnly&&Object.hasOwn(t,'topic'));
    return publicText(turn?.topic,80);
  }
  function localTaxQuestion(input, business, useOrder) {
    const q=input.normalize('NFKC');
    if (/新加坡|迪拜|出口退税|所得税|利润率|增值税率|汇率|运费|添加|发布|撤回/.test(q)) return null;
    const url=window.HainanCalc?.processingRuleUrl;
    const reply=(answer,article,onlineFirst=false)=>({answer,onlineFirst,source:onlineFirst?'已收录规则参考':'本机测算',links:url?[{url,title:'海关总署 2025 年第 158 号公告 · '+article}]:[]});
    if (/(?:仅(?:仅)?|只)(?:是|做|进行)?(?:更换包装|换包装|重新包装|贴标|粘贴标签)/.test(q) && /免关税|免税|加工增值/.test(q) && !/并?不(?:是)?(?:仅|只)|除.{0,10}还|还(?:有|要|会)|再加工|再制造/.test(q)) {
      return reply('按你说的工序，只换包装或贴标签属于微小加工，这批货不能靠这道工序享受加工增值免进口关税。','第十一条',true);
    }
    if (/拟设厂|还没(?:有)?(?:设厂|注册|成立公司)|准备设厂/.test(q) && /先算|测算|试算/.test(q)) {
      return {source:'本页提示',answer:'可以先算。企业名称可以暂时留空，先按计划填写原料、加工工序和销售去向。以后拿到实际报价和备案信息，再回来核对。'};
    }
    if (/四舍五入|凑整|进位|取整|约等于/.test(q) && /30|增值率|增值比例|门槛|达标/.test(q)) {
      const values=Array.from(q.matchAll(/(-?[0-9]+(?:\.[0-9]+)?)\s*%/g), match=>match[1]);
      const stated=values.find(value=>Number(value)!==30)||values[0];
      const under=stated!==undefined && (stated.startsWith('-') || BigInt(stated.split('.')[0])<30n);
      const example=stated===undefined?'':stated+'%'+(under?'低于 30%，比例未达标。':'已达到 30% 的比例门槛。');
      return reply(example+'判定时用这批货的原始金额计算，直接和 30% 比较。页面显示的小数位只方便阅读。','第三、四条');
    }
    if (/境内采购|国内采购|岛内采购|境内买的/.test(q) &&
        /算不算|算在哪|计不计|要算|要计|算入|计入|算进|放哪|怎么算|记哪|要加|算料件/.test(q) &&
        !/进口金托|改成|改为|假设|另一批/.test(q)) {
      return reply('先看这批成品实际用了哪些料件。在境内买、用于这批生产的料件，采购金额通常计入分母。符合政策认定的海南自产货物可以按对应金额扣除；只有岛内采购发票，还要核对本批认定和数量。','第四条',true);
    }
    if (!/(?:还差|差多少|离(?:门槛|30%|达标).{0,8}差|(?:门槛|达标).{0,6}差多少)/.test(q)
        || /如果|假如|假设|要是|换成|改成|比上批|运价|利润|净赚|成本差/.test(q)) return null;
    if(!useOrder)return null;
    const local=business?.thresholdContext?.();
    if (!local) return reply('要算离 30% 差多少钱，请打开这批货的测算，填入进口料件、境内采购料件和整批内销价。确实没有境内采购就填 0。','第四条');
    const {calc,missing,estimated,flow}=local;
    if (flow==='export'||flow==='island') return reply('这条 30% 门槛用于在海南加工后进入内地的货物。请先核对成品的实际销售去向。','第二、三条');
    if (!Number.isFinite(calc?.gap)||typeof calc.pass!=='boolean') {
      return reply(missing.length?'要算这批货离门槛差多少，还缺'+missing.join('、')+'。确实没有境内采购就填 0。':'目前算不出可靠差额。请核对料件分项、单位和整批成交金额。','第四条');
    }
    const yuan=n=>Number(n).toLocaleString('zh-CN',{maximumFractionDigits:2})+' 元';
    const basis=estimated?'按这笔测算中的估价，':'按这笔测算录入的金额，';
    const answer=calc.pass?'本批已经达到 30% 的数值门槛。':'在料件金额不变时，整批内销价距离门槛还差 '+yuan(calc.gap)+'。成交价须按真实交易填报。';
    return reply(basis+answer+' 企业条件、实际工序和本批办理材料还要分别核对。','第三、四条');
  }

  function parseFreightRequest(question) {
    const text=question.normalize('NFKC').replace(/[,，](?=\d{3}(?:\D|$))/g,'').trim();
    const readOnly=/(?:[,，]\s*)?(?:别|不要)(?:改|动)(?:我的|原来?的?)?(?:单据?|报价|记录)[。！!\s]*$/;
    const command=text.replace(readOnly,'').trim();
    const match=/^(假如|如果|假设|要是|只)?\s*(?:请|帮我|先)?(?:把|将)?(?:本行|这行|本批|这批|这段|另付的)?(?:的)?(?:运输费|运费)\s*(改为|改成|改到|调至|调到|设为|填为|涨到|降到|试成|试为|为|是)\s*(\d+(?:\.\d{1,6})?)\s*([\p{L}]{1,12}?)\s*(?:的话|呢|会怎样|结果如何)?[？?。！!\s]*$/iu.exec(command);
    if (!match || (!match[1]&&/^(?:为|是|涨到|降到)$/.test(match[2]))) return null;
    const currency=quoteCurrency(match[4]);
    if (!currency) return null;
    const trial=Boolean(match[1]&&match[1]!=='只')||match[2].startsWith('试')||readOnly.test(text)||/(?:的话|呢|会怎样|结果如何|[？?])/.test(text);
    return {trial,amount:match[3],currency};
  }
  function quoteCurrency(value) {
    const currencies=window.HainanDocumentQuote?.currencies||{};
    const code=({元:'CNY',RMB:'CNY',美金:'USD',港币:'HKD'})[value.toUpperCase()]||value.toUpperCase();
    return Object.hasOwn(currencies,code)?code:Object.keys(currencies).find(k=>currencies[k]===value);
  }
  function fieldAnswer(question,field) {
    if (!field) return null;
    const direct=/^(?:请问|那|请问一下|请教一下|我想问|想问下|我想知道)?\s*(?:这里|这个|这格|这一格|这一项|这项|这行|这一行|这一栏|这栏|这个数|这个单位|这一步|这页|这一页|该栏)?\s*(?:该|应该|要|到底|可以)?(?:怎么填(?:写)?|填什么|填哪个|填多少|能留空吗|怎么选|是什么意思|是啥意思|从哪(?:里|张单据)?(?:取数|抄|找)|能空着吗)[呢啊吗呀？?。！!\s]*$/;
    if (direct.test(question)||/^(?:这页|这一页|这里|这格|这一栏)?(?:我)?(?:还)?(?:不太懂|不清楚|不知道)(?:要|该|应该)?怎么填[呢啊吗呀？?。！!\s]*$/.test(question)) {
      if(field.field==='quantity' && field.value)
        return {...field,tip:'本批耗用数量填的是 '+field.value+'。'+field.tip};
      return field;
    }
    if (/本批耗用|本批用量|实际耗用|领用数量/.test(field.label||field.tip)) {
      if (/实际(?:用|领)(?:了)?多少|实际(?:耗用|领用)(?:数量|是多少)/.test(question)) {
        return {tip:field.value?'这笔明细里，本批耗用数量填的是 '+field.value+'。要核对实际用量，请对照这批领料记录。':'本批耗用数量还没填。可以先看这批领料单，确认实际用了多少。'};
      }
      const consumed=/(?:这批|本批|这次|实际|本次|本单|这单|只)[^，。！？?\d]{0,6}(?:用|领)(?:掉|了|用|取|走)?\s*(\d+(?:[,，]\d{3})*(?:\.\d+)?)\s*(件|个|台|公斤|千克|克|吨|米|套|只|箱|颗|粒|张|瓶|包|支|(?=[，,。？?\s]|$))/.exec(question);
      if (consumed && /填|数量|用量|算哪|算多|哪个|呢[？?]?$/.test(question)) {
        return {tip:'按你说的本批实际用量，填 '+consumed[1]+' '+consumed[2]+'。可以用这批的领料记录再核对一次。'};
      }
    }
    if (/^(?:那|我)?(?:刚才|现在|目前|这格|这一格|这里|这栏).{0,8}(?:填了什么|填的什么|填了多少|是什么数|填的数是多少)[？?。\s]*$/.test(question)) {
      return {tip:field.value?'这里已填“'+field.value+'”'+(field.currency?'，币种是 '+field.currency:'')+'。':'这里还空着。'+field.tip};
    }
    return null;
  }
  function feeCurrencyAnswer(question) {
    const match=/(保费|保险(?:费|单)?|运费)(?:单据?|报价|上)?(?:写的|写着|用的|是|用)?\s*([\p{L}]{1,10}?)[,，。\s]+.{0,8}(?:币种|货币)/u.exec(question);
    const code=match&&quoteCurrency(match[2]);
    if(!code)return null;
    const fee=match[1]==='运费'?'运费':'保险费';
    return {tip:fee+'按单据选“'+window.HainanDocumentQuote.currencies[code]+'（'+code+'）”。如果是另付的，就填在“'+fee+'”这一项；货款仍按货款单据上的币种填。'};
  }
  // 只给公开咨询计时。浏览器停止等待不代表服务器已撤销作答。
  const publicLimit=100000;
  const localReceiptLimit=3500;
  // 支持安全上下文时仅为一条公开提问生成临时去重标记。重载后也要核对完整请求。
  // 只随原问题保存随机值和摘要，不保留第二份明文，更不把业务编号当作标记。
  const pageNonce=globalThis.crypto?.randomUUID?.();
  async function publicRetryScope(task,payload){
    const {turn,controller}=task;
    const previous=turn.retryScope;
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(payload));
    const digest=Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('');
    if(controller.signal.aborted||task!==inFlight)throw Error('request interrupted');
    if(previous&&(previous.digest!==digest||typeof previous.nonce!=='string'||!/^[a-f0-9-]{36}$/i.test(previous.nonce)))
      throw Object.assign(Error('context changed'),{changed:true});
    turn.retryScope={nonce:previous?.nonce||crypto.randomUUID(),digest};
    save(task.scope);
    return turn.retryScope.nonce;
  }
  // 已经在翻看本机资料时保留原段落。缺少直接依据的说明不能盖过可核对的条文。
  function completeReference(task,result){
    const {turn,reference}=task;
    const analysis=result.action==='public'&&typeof result.answer==='string'?result.answer.trim():'';
    const online=Boolean(analysis)&&result.receipt?.mode==='agent-loop'&&!result.fallbackReason&&result.evidenceMode!=='local-extract';
    const sources=linkList(result.links);
    const supported=online&&sources.length>0&&['已核对公开资料','联网查到的官方原文'].includes(result.source);
    const limited=['尚缺直接依据','一般说明 · 依据待核','背景资料 · 适用要求待核','未核实'].includes(result.source);
    const box=log.lastElementChild;
    const reading=scope!==task.scope||!expanded||!box||readingLocal(task);
    const primary=supported&&!reading;
    const label=online?'在线分析':'资料摘录';
    const origin=result.fallbackReason?fallbackSource(result):primary?label+' · '+result.source:
      '本机政策资料'+(analysis?' · '+(limited?result.source:label):'');
    let answer=reference.answer,supplement;
    if(primary){
      const reminder=typeof reference.reminder==='function'?reference.reminder(analysis):reference.reminder;
      answer=analysis+(reminder?'\n\n**办前核对**\n'+reminder:'');
      supplement={title:'本机资料 · '+reference.more,body:reference.answer};
    }else if(analysis){
      if(analysis.length>100||limited||result.fallbackReason)
        supplement={title:'展开'+(limited?'未核实的说明':label),body:analysis};
      else answer+='\n\n'+label+'\n'+analysis;
    }
    Object.assign(turn,{topic:publicText(result.topic,80)||reference.topic,status:result.fallbackReason?'unavailable':'done',
      source:origin,answer,supplement,links:linkList([...reference.links,...sources]),receipt:result.receipt.runId,publicConsult:true});
  }
  function watchPublicAnswer(task){
    if(task.clearWait)return;
    const started=Date.now(), monotonic=performance.now();
    const elapsed=()=>Math.max(Date.now()-started,performance.now()-monotonic);
    const span={hidden:document.hidden};
    turnTiming.set(task.turn,span);
    let timer;
    function finish(timedOut){
      if(task!==inFlight || task.turn.status!=='pending')return;
      task.clearWait();
      const message=timedOut?'已等 100 秒，未收到完整在线答复。':'已停止等待，后台可能仍在处理。';
      const local=task.reference;
      Object.assign(task.turn,{status:'failed',source:local?message+'本机政策资料':'等待提示',
        answer:local?local.answer+'\n\n原问题已保留，不会自动重发。':message+'原问题已保留，不会自动重发。'});
      inFlight=null;
      task.controller.abort();
      save(task.scope);
      if(scope===task.scope){
        replaceReading(log.lastElementChild,turnNode(task.turn),task);
        refresh();
        announcement.textContent=message+'可手动重试原问题。';
      }
    }
    function update(){
      clearTimeout(timer);
      if(inFlight!==task || task.turn.status!=='pending')return;
      const ms=elapsed();
      if(document.hidden)span.hidden=true;
      if(ms>=publicLimit){finish(true);return;}
      const progress=ms>=60000?'已等 1 分钟，100 秒时停止等待。':
        ms>=30000?'已等 30 秒。可先继续填单，问题已保留。':
        ms>=8000?'还在等在线答复，不用重复发送。':'正在等待在线答复…';
      const note=task.reference?'先看本机政策资料。'+progress:progress;
      if(ms>=8000)task.stopWaiting=()=>finish(false);
      if(task.turn.pendingText!==note){
        task.turn.pendingText=note;
        const pair=log.lastElementChild;
        if(pair && scope===task.scope)replaceReading(pair,turnNode(task.turn),task);
        announcement.textContent=note;
      }
      const next=[8000,30000,60000,publicLimit].find(v=>v>ms);
      timer=setTimeout(update,Math.max(1,Math.ceil(next-ms)));
    }
    task.clearWait=()=>{
      span.ms??=elapsed();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange',update);
    };
    task.checkDeadline=()=>{if(elapsed()>=publicLimit)finish(true);};
    document.addEventListener('visibilitychange',update);
    update();
  }
  function fallbackSource(result){
    const reason=result.fallbackReason==='deadline'?'在线答复超时':'在线核对未完成';
    return result.evidenceMode==='partial'?'分项答复 · 部分'+reason:reason+' · 本机政策资料';
  }
  async function requestTurn(body,signal){
    const task=body.kind==='resolve'&&inFlight?.controller.signal===signal?inFlight:null;
    const headers={'Content-Type':'application/json'};
    const payload=JSON.stringify(body);
    if(task){
      watchPublicAnswer(task);
      const canCheck=pageNonce&&globalThis.crypto?.subtle&&globalThis.TextEncoder;
      if(!canCheck&&task.turn.retryScope)throw Object.assign(Error('context changed'),{changed:true});
      const nonce=canCheck?await publicRetryScope(task,payload):pageNonce;
      if(nonce)headers['X-Hainan-Session-Id']=nonce;
      headers['X-Hainan-Turn-Id']=task.turn.inReplyTo||task.turn.id;
    }
    const timeout=body.kind==='local'?localReceiptLimit:task?publicLimit+1500:180000;
    const requestSignal=AbortSignal.any([signal,AbortSignal.timeout(timeout)]);
    const response=await fetch('api/assistant/turn',{method:'POST',credentials:'same-origin',
      referrerPolicy:body.scene==='other'?'no-referrer':'origin',
      headers,body:payload,signal:requestSignal});
    if(task && !requestSignal.aborted){
      const trace=response.headers?.get?.('X-Hainan-Trace-Id')||'';
      const span=turnTiming.get(task.turn);
      if(span && /^[0-9a-f]{16}$/.test(trace)){
        span.trace=trace;
        const total=/(?:^|,)\s*total;dur=(\d{1,6}(?:\.\d+)?)\s*(?=,|$)/i.exec(response.headers.get('Server-Timing')||'');
        if(total)span.service=Number(total[1]);
      }
    }
    if(response.status===409)throw Object.assign(Error('context changed'),{changed:true});
    if(response.status===504)throw Object.assign(Error('reply deadline'),{deadline:true});
    const result=await response.json();
    task?.checkDeadline();
    if(requestSignal.aborted)throw requestSignal.reason;
    if(response.status===402||result.providerStatus==='billing_unavailable'||/额度已用完|账户余额不足/.test(result.error||''))
      throw Object.assign(Error('billing unavailable'),{billing:true});
    if(response.status===429)throw Object.assign(Error('assistant limited'),{limited:true,message:typeof result.error==='string'?result.error:'提问较多，请稍后再试。'});
    if(!response.ok||!result.ok||!result.receipt?.runId)throw Error('assistant unavailable');
    const actions=body.kind==='resolve'?['public','compare','clarify','order']:[body.kind];
    if(!actions.includes(result.action))throw Error('unknown assistant action');
    return result;
  }
  function requestLocalReceipt(task,scene){
    // 本机操作无需模型结果。只提交原有调度标记一次，回执缺失时不重试、不重放操作。
    task.localReceipt??=requestTurn({scene,kind:'local'},task.controller.signal)
      .then(result=>result.receipt.runId,()=>null);
  }
  function dismissPolicyReview(){
    if (!policyReview) return;
    policyReview.remove();
    policyReview=undefined;
    delete panel.dataset.policyReview;
  }

  function resetPolicyFollow(){
    dismissPolicyReview();
    policyFollow={restored:Boolean(field.value.trim())};
  }

  function reviewPolicyQuestion(candidate,question,start,suggested,pair,retryOf){
    // 不写入历史，也不把确认状态留给下一题、下次打开面板或旧的重试按钮。
    const box=element('section','companion-policy-review');
    const draft=field.value;
    box.setAttribute('aria-label','核对在线提问');
    const fresh=candidate.topic && !suggested && !policyFollow.restored && draft.trim()===question;
    const previous=pair?.previous || (fresh && policyFollow.last);
    policyFollow.last=undefined;
    const joined=Boolean(pair?.joined);
    const visible=joined ? pair.joined : candidate;
    const title=element('strong','','发送前看一眼');
    title.tabIndex=-1;
    box.append(title,element('p','','请删去企业名、单号、价格和数量。不会附带订单或其他对话。'),
      element('blockquote','',visible.text));
    if(candidate.topic)box.append(element('p','','本页情形 · '+candidate.topic));
    let append;
    if(previous && previous!==candidate.text){
      append=element('button','companion-retry',joined?'移除上一问':'加入上一问（先预览）');
      append.type='button';
      append.dataset.policyAppend='';
      append.addEventListener('click',()=>{
        refresh();
        if(policyReview!==box || view.identity!==start.identity || !expanded)return;
        if(field.value!==draft){dismissPolicyReview(); field.focus(); return;}
        const text='上次问「'+previous+'」 这次问「'+candidate.text+'」';
        const next=joined ? null : view.adapter?.review?.(text,view.data,publicText);
        if(!joined && (!next || next.topic!==candidate.topic || next.text!==text)){
          append.textContent=text.length>300?'两问超过 300 字，请先缩短':'暂时无法合并，请分别核对提问';
          announcement.textContent=append.textContent;
          append.disabled=true;
          title.focus();
          return;
        }
        dismissPolicyReview();
        reviewPolicyQuestion(candidate,question,start,suggested,{previous,joined:next});
        announcement.textContent=joined?'已移除上一问。':'已加入上一问，尚未发送。';
      });
      box.append(append);
    }
    const controls=element('div','companion-policy-options');
    const option=(key,label)=>{
      const button=element('button','',label);
      button.type='button';
      button.dataset.policySubmit=key;
      button.addEventListener('click',()=>{
        refresh();
        if(policyReview!==box || start.identity!==view.identity || !expanded)return;
        dismissPolicyReview();
        if(key==='edit' || draft!==field.value) {
          if(key==='edit' && draft===field.value && (joined || !field.value)) {
            field.value=joined?visible.text:question;
            policyFollow.restored=true;
            rememberDraft(view.identity,field.value);
            updateSend();
          }
          field.focus();
          return;
        }
        // 重试也要逐次确认。更换公开背景后是新问题，不能复用前一份答复。
        const topic=key==='alone'?'':visible.topic;
        const repeat=!joined && retryOf?.policyTopic===topic && retryOf?.question===question;
        ask(joined?visible.text:question,{suggested:suggested && (!!retryOf||draft.trim()!==question),
          retryOf:repeat?retryOf:undefined,
          approval:{...visible,alone:key==='alone',reuse:fresh && !joined ? policyFollow : null}});
        launcher.focus({preventScroll:true});
      });
      controls.append(button);
    };
    if(candidate.topic)option('current','结合本页发送');
    option('alone',joined?'只发这两句':'只发这句话');
    option('edit',draft && draft.trim()!==question?'保留现稿':'返回修改');
    box.append(controls);
    policyReview=box;
    panel.dataset.policyReview='true';
    panel.append(box);
    panel.scrollTop=0;
    const toggleVisible=pair && append.getBoundingClientRect().bottom<=panel.getBoundingClientRect().bottom;
    (toggleVisible?append:title).focus({preventScroll:true});
  }
  async function ask(value,{fieldHelp=false,projectId,followupTopic,suggested=false,approval,retryOf}={}) {
    refresh();
    const question = String(value || '').trim();
    if (!question || inFlight || !expanded || policyReview || actions?.reviewingEdit?.()) return;
    const start = view;
    const policy = start.scene==='policy';
    if (policy && (fieldHelp || projectId)) return;
    if (policy && !approval) {
      const review=start.adapter?.review?.(question,start.data,publicText);
      if(review)return reviewPolicyQuestion(review,question,start,suggested,undefined,retryOf);
    }
    // Explicit scenarios must never enter an editor or inherit an earlier order/topic.
    const canRead=!policy&&!projectId&&!fieldHelp&&!ownerVisible&&!start.data.practice&&!currentDialog()&&
      ['journey','desk'].includes(start.scene);
    const consult=window.HainanProcessingConsult;
    const prior=canRead&&scenarios.get(rows(scope).at(-1));
    const policyAnswer=canRead&&consult?.answer(question,start.adapter?.measureContext?.(start.conversation),prior?.scope===scope?prior.data:undefined);
    // 含税采购、扣除与累计都可能带来本单明细。核算过程不能盖掉同一句中的税种、工序或例外问题。
    const facts=canRead&&!policyAnswer?.independent&&
      (start.adapter?.costQuestion?.(question)||start.adapter?.basisQuestion?.(question,policyAnswer));
    const readOnly=policyAnswer&&facts?{...policyAnswer,answer:policyAnswer.answer+'\n\n'+facts.answer,
      links:[...(policyAnswer.links||[]),...(facts.links||[])],source:'本单试算 · 本机政策资料'}:facts||policyAnswer;
    const filing=canRead&&!readOnly&&consult?.reference(question);
    const existingEdit=!readOnly&&!filing&&start.adapter?.guideForm && !currentDialog() &&
      (question==='下一步'||window.HainanOrderContext?.batchEdit?.(question)||parseFreightRequest(question));
    const localAction=readOnly||filing||!policy&&!fieldHelp&&!projectId&&!suggested&&!existingEdit && actions?.perform(question);
    // Read the visible order only. An export explanation must not become a form edit or send the story online.
    const exportContext=!localAction&&!existingEdit&&!projectId&&!fieldHelp&&!ownerVisible&&!currentDialog()&&
      start.scene==='journey'&&!start.data.practice&&start.adapter?.exportContext?.();
    const lineAnswer=!localAction&&!existingEdit&&!projectId&&!fieldHelp&&!ownerVisible&&!currentDialog()&&
      start.scene==='journey'&&!start.data.practice&&start.adapter?.lineHelp?.(question);
    let exportNext;
    const exportDecision=!lineAnswer&&exportContext&&window.HainanExportDecision?.reply(question,exportContext,rows(scope).slice(-3),next=>{exportNext=next;});
    const exportTopic=!lineAnswer&&!exportDecision&&exportContext&&window.HainanVoyageInsight?.exportGuidance&&tips?.exportTopic(question,exportContext.flow);
    let guided;
    if(!localAction&&!exportTopic&&!exportDecision&&!lineAnswer&&start.scene==='journey'&&!currentDialog()&&!start.data.practice&&!fieldHelp&&!projectId&&!suggested&&!ownerVisible&&start.adapter?.guideForm){
      // Execute on the visible page before any network routing. Starting a
      // journey may synchronously adopt the guest transcript under a new order.
      const history=window.HainanContinuity?.formQuestions(rows(scope))||[];
      try{guided=start.adapter.guideForm(question,history);}
      catch{guided={guide:true,answer:'这一步没有完成。请核对页面上的内容，再告诉我你想填哪一项。',source:'本页填写'};}
      if(guided?.guide){
        refresh();
        if(guided.scopeAfter&&scope!==guided.scopeAfter){
          announcement.textContent='你已切换测算。请核对当前这笔业务后继续。';
          return;
        }
      }
    }
    const requestScope = scope;
    const transcript = rows(scope);
    const studio=window.HainanStudio;
    const id=newId();
    const turn = {id,ownerOnly:!policy&&ownerVisible,scene:start.scene,key:start.key,label:start.label,question,status:'pending',answer:'',source:''};
    if(retryOf){
      retryOf.retried=true;
      turn.inReplyTo=retryOf.inReplyTo||retryOf.id;
      if(retryOf.retryScope){
        turn.retryScope=retryOf.retryScope;
        delete retryOf.retryScope;
      }
    }
    if (policy && approval) turn.policyTopic=approval.alone?'':approval.topic;
    if (policy && approval?.alone) turn.label='单独提问';
    if (policy) {
      policyFollow.last=undefined;
      if(!suggested)policyFollow.restored=false;
    }
    if(suggested||fieldHelp)turn.suggested=true;
    if(start.data.practice)turn.practice=true;
    transcript.push(turn);
    if (transcript.length > MAX_TURNS) transcript.shift();
    if (!retryOf && (!policy || !suggested)) {
      field.value = '';
      rememberDraft(start.identity,'');
    }
    const task = {controller:new AbortController(),turn,scope:requestScope};
    if(filing){
      task.reference=filing;
      task.canFinishAcrossPages=true;
      Object.assign(turn,{answer:filing.answer,links:filing.links,pendingText:'本机资料已列出，正在核对在线答复…'});
    }
    const policyUrl=window.HainanCalc?.processingRuleUrl||'https://policy.mofcom.gov.cn/claw/clawContent.shtml?id=103436';
    const multiple=/[？?；;]\s*[^？?；;\s]/.test(question);
    const compoundFallback=!policy&&multiple&&tips?.recoveryForQuestions(question,currentField(),pageFields(start),policyUrl);
    const policyFallback=!policy&&tips?.processingScenario(question,policyUrl);
    let afterReply;
    // 修改建议和回调只留在当前页面。历史记录中的文字不能重新提交修改。
    function reviewEdit(value){
      const edit=actions?.reviewEdit?.(value);
      if(!edit)return false;
      Object.assign(turn,{status:'done',guide:true,topic:'',answer:edit.preview,source:'本单修改'});
      afterReply=()=>{
        if(!expanded || view.identity!==start.identity)return;
        edit.show(message=>{
          turn.answer=message;
          save(requestScope);
          if(scope!==requestScope || view.identity!==start.identity)return;
          paintHistory();
          log.parentElement.scrollTop=log.parentElement.scrollHeight;
          announcement.textContent=message;
        });
      };
      return true;
    }
    inFlight = task;
    paintHistory();
    refresh();
    log.parentElement.scrollTop = log.parentElement.scrollHeight;
    if(filing){
      revealTurn(log.lastElementChild);
      task.startScroll=log.parentElement.scrollTop;
    }
    announcement.textContent = '已收到问题，正在回答。';
    save(requestScope);
    try {
      if(policy){
        if(!start.adapter) {
          Object.assign(turn,{status:'failed',source:'本机提示',answer:start.data.intro});
          return;
        }
        const signal=task.controller.signal;
        const reply=await start.adapter.ask(question,{context:start.data,signal,requestTurn,publicText,approval});
        if(signal.aborted || inFlight!==task || view.identity!==start.identity)return;
        if(reply.receipt && approval?.reuse===policyFollow)policyFollow.last=approval.text;
        if(reply.next)tradeActions.set(turn,{...reply.next,identity:start.identity});
        Object.assign(turn,{status:reply.retry?'unavailable':'done',answer:publicCopy(reply.answer),
          source:publicCopy(reply.source),links:linkList(reply.links),choices:tips?.followups(reply.choices),
          example:reply.example,receipt:reply.receipt});
        return;
      }
      if(readOnly){
        if(readOnly.independent)turn.independent=true;
        if(readOnly.scenario)scenarios.set(turn,{scope:requestScope,data:readOnly.scenario});
        Object.assign(turn,{status:'done',topic:'',answer:readOnly.answer,source:readOnly.source,links:linkList(readOnly.links)});
        return;
      }
      if(filing){
        const filtered=start.adapter?.publicTurn?.(question);
        const candidate=publicText(filtered?filtered.question:question,300,{policy:true});
        const safe=candidate&&candidate===question.normalize('NFKC')&&!window.HainanContactPrivacy.hasBusinessDetails(candidate)&&
          !window.VoyageData?.wouldExposeOpening?.(candidate,'公开问题',{question:true})?candidate:'';
        Object.assign(turn,{topic:filing.topic});
        if(!safe){
          Object.assign(turn,{status:'done',source:'本机政策资料 · 问题未外发'});
          return;
        }
        try{
          const result=await requestTurn({kind:'resolve',scene:start.scene,question:safe},task.controller.signal);
          if(task.controller.signal.aborted||inFlight!==task)return;
          completeReference(task,result);
        }catch(err){
          if(task.controller.signal.aborted||inFlight!==task)return;
          const reason=err?.changed?'提问背景已变，请重新发送':err?.limited?'提问较多，请稍后重试':err?.billing?'在线额度不可用':err?.deadline?'在线答复超时':'在线核对未完成';
          Object.assign(turn,{status:err?.changed?'interrupted':'unavailable',retried:!!err?.changed,source:reason+' · 本机政策资料',answer:filing.answer});
        }
        return;
      }
      if(reviewEdit(localAction || guided?.answer))return;
      if(localAction){
        Object.assign(turn,{status:'done',guide:true,topic:'',answer:localAction,source:'页面操作'});
        return;
      }
      if(start.scene==='offers'){
        const reply=start.adapter.ask(question);
        if(reply.next)tradeActions.set(turn,{...reply.next,identity:start.identity});
        Object.assign(turn,{status:'done',topic:'',answer:reply.answer,source:reply.source});
        return;
      }
      if(exportDecision){
        if(exportNext)tradeActions.set(turn,{...exportNext,identity:start.identity});
        Object.assign(turn,{status:'done',topic:'',answer:exportDecision,source:'本单出口试算 · 本机'});
        return;
      }
      if(exportTopic){
        const reply=tips.exportAnswer(exportTopic,window.HainanVoyageInsight.exportGuidance(exportContext));
        Object.assign(turn,{status:'done',topic:'',answer:(exportContext.previewNote||'')+reply.answer,source:reply.source,links:linkList(reply.links)});
        return;
      }
      if(lineAnswer){
        Object.assign(turn,{status:'done',topic:'',answer:lineAnswer,source:'本页业务指引'});
        return;
      }
      if(guided?.guide){
        Object.assign(turn,{status:'done',guide:true,topic:'',answer:publicCopy(guided.answer),source:publicCopy(guided.source)||'本页填写'});
        requestLocalReceipt(task,'journey');
        return;
      }
      const context={...start.data,scene:start.scene,key:start.key,label:start.label};
      if(start.scene!=='journey'||context.practice)adapters.get('journey')?.cancelGuide?.();
      const reviewed=!ownerVisible&&start.adapter?.practiceHelp?.(question,context);
      if(reviewed){
        Object.assign(turn,{status:'done',answer:reviewed.answer,source:reviewed.source,links:linkList(reviewed.links)});
        return;
      }
      if(!context.recentAssessments&&!window.VoyageData&&adapters.has('desk'))context.recentAssessments=()=>adapters.get('desk').context().recentAssessments();
      const prior=transcript.slice().reverse().find(t=>!t.ownerOnly&&t.status==='done');
      const fieldGuide=window.HainanQuestionHelp?.guide?.(question);
      const activeField=currentField();
      // The adapter describes only fields on this page. Never upload their values.
      const needsGuide=/填|取数|怎么选|还缺什么|还缺哪|从哪.{0,4}开始|逐行|每一行/.test(question);
      const formGuide=needsGuide&&tips?.forForm(question,activeField,pageFields(start));
      const contextualHint=fieldAnswer(question,activeField)||formGuide||(start.scene==='journey'&&feeCurrencyAnswer(question));
      if (contextualHint||fieldGuide) task.canFinishAcrossPages=true;
      const quoteAction=window.HainanQuoteActions?.freight && start.scene==='journey' && parseFreightRequest(question);
      const procurement=window.HainanProcurementAssistant;
      const leads=window.HainanLeads;
      const catalogue=leads?.projects?.()||[];
      const procurementPrior=!prior?.procurementOp&&/刚才.{0,6}(?:单|项目|厂家|货代)|那(?:一)?(?:单|个项目)/u.test(question)?
        transcript.slice().reverse().find(t=>t.status==='done'&&t.procurementOp):prior;
      const selectedProject=projectId||leads?.currentProject?.();
      const priorProject=procurementPrior?.scene===start.scene?procurementPrior:null;
      const spoken=!fieldHelp&&procurement?.spokenIntent(question,Boolean(priorProject?.procurementId||priorProject?.procurementOp==='compare'||selectedProject));
      const inBusiness=['journey','desk'].includes(start.scene)&&!context.practice;
      const openingStory=document.getElementById('story')?.value;
      const opening=inBusiness&&!currentDialog()&&!selectedProject&&!fieldHelp&&!suggested&&start.adapter?.openingTurn?.(question);
      const project=inBusiness&&!fieldHelp&&(selectedProject||!opening?.draft)&&(projectId||spoken||(!fieldGuide&&!contextualHint&&!quoteAction))&&
        procurement?.projectRequest(question,{selected:selectedProject,forced:Boolean(projectId),prior:priorProject,rows:catalogue});
      if(project){
        start.adapter?.cancelGuide?.();
        Object.assign(turn,{ownerOnly:false,procurementId:project.leadId||'',procurementOp:project.operation});
        const privateSearch=project.operation==='search'&&project.query&&!publicText(project.query,40);
        const recentQuote=project.operation==='compare'&&transcript.slice(0,-1).reverse().find(t=>t.status==='done'&&t.procurementOp==='compare'&&t.procurementId===project.leadId);
        let reply,offline=false;
        if(privateSearch){
          reply={leadId:'',answer:'请只给我公开的品名或采购地，例如“深圳的商机”。',source:'商机查询'};
        }else{
          try{
            const scene=start.scene==='trade'?'tariff':start.scene==='evolution'?'evolution':start.scene;
            reply=await requestTurn({scene,kind:'procurement',...project},task.controller.signal);
            turn.receipt=reply.receipt.runId;
            turn.procurementTools=reply.receipt.usedTools;
          }catch(error){
            if(task.controller.signal.aborted||error.limited)throw error;
            offline=true;
            reply=catalogue.length?procurement.projectReply(project,catalogue):
              {leadId:spoken&&recentQuote?project.leadId:'',bid:recentQuote?.procurementBid,
                answer:'本页还没有载入采购公告。恢复连接后，请从商机列表重新打开项目。',source:'本机暂无项目资料'};
          }
          if(task.controller.signal.aborted||inFlight!==task)return;
          if(project.operation==='routes'&&reply.leadId&&reply.leadId===project.leadId){
            const lead=reply.routeLead||catalogue.find(row=>row.id===project.leadId);
            if(lead){
              const routes=window.HainanProcurementRoute;
              const overrides=leads?.routeFor?.(project.leadId)||routes.forConversation(project.leadId);
              reply.answer=routes.exportText(lead,overrides);
              reply.source=Object.keys(overrides).length?'本单路线试算 · 本机计算':'项目路线情景估算';
            }
          }else if(spoken&&project.operation==='compare'&&reply.leadId===project.leadId){
            const bid=reply.bid||catalogue.find(row=>row.id===project.leadId)||recentQuote?.procurementBid;
            if(bid)turn.procurementBid={title:bid.title,budget:bid.budget,quantity:bid.quantity};
            const estimate=procurement.spokenQuote(question,recentQuote?.quoteEstimate,project.leadId?leads?.quoteFor?.(project.leadId):{},project.leadId,bid);
            turn.quoteEstimate=estimate.quote;
            const name=bid?.title;
            reply.answer=(name?name+'\n':'')+estimate.answer;
            reply.source='本次报价草算 · 本机计算';
          }else if(reply.leadId&&reply.leadId===project.leadId){
            const formQuote=leads?.quoteFor?.(project.leadId);
            const bid=reply.bid||catalogue.find(row=>row.id===project.leadId);
            const local=procurement.privateReply(project,formQuote,bid);
            if(local){
              const name=bid?.title;
              if(project.operation==='compare'){
                turn.quoteEstimate=formQuote;
                if(bid)turn.procurementBid={title:bid.title,budget:bid.budget,quantity:bid.quantity};
              }
              reply.answer=(project.operation==='compare'&&name?name+'\n':'')+local;
              reply.source=project.operation==='compare'?'本单已填报价 · 本机计算':'本单已填询价资料';
            }
          }
        }
        Object.assign(turn,{status:'done',procurementId:reply.leadId||'',answer:publicCopy(reply.answer),
          source:(offline?'在线工具暂未连通 · ':'')+publicCopy(reply.source),links:linkList(reply.links)});
        return;
      }
      if(opening&&!opening.otherQuestion){
        // A form acknowledgment needs the current page, not a model receipt.
        const answer=start.adapter.applyOpeningTurn(opening,openingStory);
        Object.assign(turn,{status:'done',topic:'',answer,source:'业务描述'});
        return;
      }
      const opportunityAnswer=inBusiness&&selectedProject&&selectedProject===window.HainanOpportunity?.current?.()?.lead?.id&&
        !fieldGuide&&!contextualHint&&window.HainanOpportunity?.answer?.(question);
      fieldHelp=fieldHelp||Boolean(fieldGuide);
      let decision=!opening&&!fieldHelp&&!contextualHint&&!quoteAction&&!opportunityAnswer && studio?.route ? await studio.route(question,requestScope,task.controller.signal,context,prior,{deferLookup:true}) : {intent:'order'};
      if(task.controller.signal.aborted||inFlight!==task)return;
      const ownerRequest=decision.intent!=='order';
      turn.ownerOnly=ownerRequest;
      if(ownerRequest||decision.practice)start.adapter?.cancelGuide?.();
      if(decision.practice)turn.practice=true;
      const history=transcript.filter(t=>t.status==='done'&&Boolean(t.ownerOnly)===ownerRequest).map(t=>({
        question:t.question,answer:t.answer,source:t.source,scene:t.scene,key:t.key,label:t.label
      }));
      {
        const options={signal:task.controller.signal,history,context,decision,fieldHelp,orderScope:requestScope,orderId:requestScope,turnId:id};
        if(ownerRequest){
          if(prior)options.localPrior={scene:prior.scene,key:prior.key,label:prior.label,question:prior.question,answer:prior.answer};
        }
        const business=adapters.get('journey')||adapters.get('desk');
        const referencesCompany=/(?:公司|企业|厂家|官网|(?:之前|先前|刚才)(?:查过|查的|提到的)(?:那|这)家|[\u3400-\u9fff]{2,8}那家)/.test(question);
        const priorCompany=prior?.companyLookup||!referencesCompany?prior:
          transcript.slice().reverse().find(t=>!t.ownerOnly&&t.status==='done'&&t.companyLookup);
        const companySearch=!fieldHelp&&!ownerRequest&&!decision.answer&&!decision.practice&&window.HainanCompany?.lookupIntent(
          question,business?.company?.(),priorCompany,start.scene==='journey'&&start.key==='1',
          start.scene==='journey'&&start.key==='1'&&business?.companyFocused?.());
        const recalled=!fieldHelp&&!ownerRequest&&window.HainanContinuity?.recall(question,options);
        const supplied=business?.publicTurn?.(question);
        const publicQuestion=publicText(supplied?supplied.question:question,300);
        const topic=publicText(followupTopic,80)||previousTopic(transcript);
        // 明说要把本单某一栏改成某个数（“请把进口料件改为……”），就是在改这一单，即使刚才在聊别的话题。
        const editsOrder=/(?:把|将)\s*(?:本批|这批|本单|我的)?(?:的)?\s*(?:整批)?\s*(?:进口料件|境内(?:采购)?料件|境内采购|内销价格?|成交价|售价)\s*(?:改为|改成|调整为|调到|设为|填为)/.test(question)&&!/假设|假如|如果|要是/.test(question);
        const aboutOrder=editsOrder||/(?:本批|本单|本票|这批货|这票货|这笔订单|原单|原货|原(?:来|先)(?:的|那|这)?(?:批|单|笔|票)|我(?:们)?(?:的)?(?:这(?:批|单|笔|票)|手头.{0,3}货)|这笔测算|(?:回到|回看|继续算|接着算)(?:这|那|原)(?:批|票|单|笔))/.test(question);
        const classroomTurn=start.scene==='classroom'&&!!context.packet&&!aboutOrder&&!ownerRequest&&!companySearch&&
          (suggested||context.suggestions?.includes(question)||start.adapter?.lessonQuestion?.(question,context));
        const formInput=opening||start.scene==='journey'&&(!topic||aboutOrder)&&business?.formReply?.(question);
        const localRule=!formInput&&!classroomTurn&&!ownerRequest&&!companySearch&&!decision.practice&&!fieldHelp
          ? localTaxQuestion(question,business,!topic&&!context.practice||aboutOrder) : null;
        const scene=context.practice?'classroom':({trade:'tariff',evolution:'review'})[start.scene]||start.scene;
        const quizChoice=prior?.source==='课堂练习'&&prior.answer.includes('这笔金托货款应算进口料件，还是境内采购？')&&/^(?:我选|我觉得|应(?:该)?|是|算|记|选|属于|用|进|\s)*(?:进口(?:料件|材料)?|境内(?:采购|料件)?|国内采购)[。！!？?\s]*$/.test(question);
        const lessonAnswer=!topic&&!aboutOrder&&context.practice&&window.HainanJourneyCoach?.hasLessonAnswer?.(question);
        const explicitScene=classroomTurn||fieldHelp||quizChoice||lessonAnswer||decision.practice||start.data.suggestions?.includes(question);
        const asksForRecord=/(?:我(?:们)?.{0,8}(?:填|选|改|问过|学过|查过|说过|关心|关注)|(?:之前|上次|先前|刚才|刚刚|上一页|上一步).{0,10}(?:填[过了的]|选[过了的]|学[过了的]|查[过了的]|看[过了的]|问[过了的]|那.{0,7}(?:元|块钱))|(?:填过|选过|输入过|操作记录|测算记录|还记得))/.test(question);
        const localRecall=recalled&&asksForRecord&&!/假设|假如|如果|要是/.test(question);
        // Field-help questions are the site's own authored prompts. A phrase
        // such as “一件货” in one is not an individual customer's quantity.
        const privateTurn=decision.localOnly||!fieldGuide&&!publicQuestion;
        const tradeRecordTurn=start.scene==='trade'&&context.row&&!ownerRequest&&!privateTurn&&!fieldHelp&&!companySearch&&!aboutOrder&&
          (start.data.suggestions?.includes(question)||/(?:这条|该条|税号|归类|依据|税率|原产地|申报|许可证|适用范围)/.test(question));
        const kind=ownerRequest?'owner':opportunityAnswer?'local':companySearch?'scene':contextualHint||quoteAction||privateTurn||formInput||localRecall||(localRule&&!localRule.onlineFirst)||decision.answer?'local':explicitScene?'scene':'resolve';
        const body={scene,kind};
        if(kind==='resolve'){
          body.question=publicQuestion;
          if(topic)body.topic=topic;
          const requestsRepair=/(?:一直|总是|每次|反复|全是|都是).{0,12}(?:一样|这么答|套话|没查到|查到直接|重复)|(?:没(?:有)?|没能|并未)(?:正面|直接|明确)?(?:回答|答到)(?:我|问题)|(?:答非所问|答偏了)/.test(question);
          if (requestsRepair && prior?.publicConsult===true && !/(?:本机|资料留在|本笔记录)/.test(prior.source)) {
            const checked=business?.publicTurn?.(prior.question);
            const original=publicText(checked?checked.question:prior.question,300);
            if(original && original===publicText(prior.question,300)){
              body.previousQuestion=original;
              body.repair=true;
            }
          }
          if(!body.repair||aboutOrder){
            const product=publicText(supplied?.orderProduct??context.product,85);
            if(product&&(!topic||aboutOrder))body.orderProduct=product;
            const flow=business?.thresholdContext?.()?.flow;
            if (['mainland','island','export'].includes(flow)&&product&&(aboutOrder||question.includes(product))) body.orderFlow=flow;
          }
        }
        task.canFinishAcrossPages=Boolean(kind==='resolve'||fieldGuide||contextualHint||companySearch);
        let resolved,offline=false,offlineReason='';
        try{
          // A selected catalogue row has its own versioned evidence and explanation endpoint.
          if(!tradeRecordTurn){
            if(kind==='local')requestLocalReceipt(task,scene);
            else resolved=await requestTurn(body,task.controller.signal);
          }
        }
        catch(error){
          if(task.controller.signal.aborted)throw error;
          if(error.changed)throw error;
          const canReadOrder=kind==='resolve'&&aboutOrder&&start.scene==='journey'&&!/假设|假如|如果|要是|另(?:外|一)/.test(question);
          if(kind!=='local'&&!fieldGuide&&!canReadOrder&&!lessonAnswer&&!quizChoice&&!classroomTurn&&!policyFallback&&!localRule)throw error;
          offline=true;
          offlineReason=error.billing?'在线解读额度已用完':error.limited?'在线提问暂时受限':error.deadline?'在线答复超时':'在线助手暂未连通';
        }
        if(task.controller.signal.aborted||inFlight!==task)return;
        if(resolved)turn.receipt=resolved.receipt.runId;
        if(decision.intent==='ownerLookup'){
          decision=await studio.route(question,requestScope,task.controller.signal,context,prior);
          options.decision=decision;
        }else if(privateTurn||offline){
          decision={...decision,localOnly:true};
          options.decision=decision;
        }
        if(resolved?.action==='order')turn.topic='';
        else if(kind==='local'&&aboutOrder)turn.topic='';
        let reply;
        if(opening){
          const answer=view.identity===start.identity?start.adapter.applyOpeningTurn(opening,openingStory):'已经切到新的页面。回到业务描述后，就能继续填写。';
          const followup=opening.otherQuestion?await start.adapter.askOrder(opening.otherQuestion,options):null;
          reply={answer:[answer,followup?.answer].filter(Boolean).join('\n\n'),source:'业务描述',links:followup?.links};
        }
        else if((fieldGuide&&start.scene!=='classroom')||contextualHint){
          const guide=fieldGuide||contextualHint;
          const label=guide.label ? '“'+guide.label+'”这一栏：' : '';
          reply={answer:label+guide.tip+(guide.example?'\n\n例如，'+guide.example:''),choices:guide.choices,source:'本页填写说明'};
        }
        else if(tradeRecordTurn)reply=await start.adapter.ask(question,options);
        else if(compoundFallback && offline&&!ownerRequest)reply={...compoundFallback,source:'分项核对'};
        else if(policyFallback && !ownerRequest && offline)reply=policyFallback;
        else if(quoteAction){
          const result=window.HainanQuoteActions.freight(quoteAction);
          reply={answer:result?.message||'先点开要调整的那行运费，再告诉我金额和币种。',source:'本次测算'};
        }
        else if(opportunityAnswer)reply={answer:opportunityAnswer,source:'这笔采购'};
        else if(['public','compare','clarify'].includes(resolved?.action)){
          start.adapter?.cancelGuide?.();
          // A local reply can look public. Only reuse words previously sent for public consultation.
          if(kind==='resolve'&&publicQuestion===publicText(question,300))turn.publicConsult=true;
          turn.topic=publicText(resolved.topic,80)||topic;
          if(resolved.fallbackReason){
            offline=true;
            offlineReason=fallbackSource(resolved);
          }
          const online=resolved.receipt?.mode==='agent-loop'&&!resolved.fallbackReason&&resolved.evidenceMode!=='local-extract';
          reply={answer:resolved.answer,choices:resolved.choices,source:(online?'在线分析 · ':'')+(resolved.source||'公开咨询'),links:resolved.links};
        }
        else if(localRule&&(!localRule.onlineFirst||offline))reply=localRule;
        else if(resolved?.action==='order'&&view.identity!==start.identity)reply={answer:'这条问题关系到刚才那一页。你可以回到“'+start.label+'”继续填写，我会保留这次对话。',source:'本页填写说明'};
        else if(ownerRequest)reply=await studio.ask(question,options);
        else if(!start.adapter?.ask)reply={source:'本页提示',answer:'这一页还没准备好，请稍后再问一次。'};
        else if(companySearch){
          if(companySearch.name){
            turn.pendingText='正在查询“'+companySearch.name+'”的公开资料…';
            log.lastElementChild?.querySelector('.companion-source')?.replaceChildren(turn.pendingText);
            announcement.textContent=turn.pendingText;
          }
          reply=await window.HainanCompany.askPublicCompany(companySearch,task.controller.signal);
          delete turn.pendingText;
        }
        else if(decision.practice && start.scene==='journey'){
          const requested=/金托|主石|配石|珠宝/.test(question)?'ingredient':/工序|加工|包装/.test(question)?'process':/运费|成本/.test(question)?'cost':null;
          const topic=requested||context.practice||'cost';
          const prompts={ingredient:'用一盒配石来练。看看这道题的领料单，再选这盒配石实际用在哪批首饰上。',process:'我们练这道题。工厂只给货物换包装，账面增值达到 35%，你觉得能免关税吗？',cost:'做一道运费题。假设关税能少交 16,000 元，两地送货的成本差额会怎样影响最后省下的钱？'};
          const mountQuestion=/进口金托/.test(question)?'假设首饰厂自己把金托从境外报关进口，这笔金托货款应算进口料件，还是境内采购？':/金托/.test(question)?'来做一道金托题。首饰厂从境内供应商买了金托，镶在本批戒指上。这笔金托货款应算进口料件，还是境内采购？':'';
          reply={answer:mountQuestion||(context.practice===topic&&context.phase==='result'?'这道题你已经选过了。'+context.intro:prompts[topic]),source:'课堂练习'};
          if(context.practice!==topic)afterReply=()=>window.HainanJourneyCoach?.start(topic,{hasOrder:false},'teach');
        }
        else if(classroomTurn)reply=await start.adapter.ask(question,options);
        else if(decision.practice&&start.scene==='classroom')reply={answer:context.intro||'就练眼前这道题。选一个你认为合适的答案，我们再看理由。',source:'课堂练习'};
        else if(quizChoice){
          const imported=prior.answer.includes('自己把金托从境外报关进口');
          const correct=imported===question.includes('进口');
          reply={source:'课堂练习',answer:(correct?'对。':'再看看谁从哪里买的。')+(imported?'这道题里工厂自己报关进口金托，所以计入本批进口料件。':'这道题里工厂从境内供应商购买金托，并且本批实际用了，所以计入本批境内采购料件。')};
        }
        else if(decision.answer)reply={answer:decision.answer,links:decision.links,source:'本次对话'};
        else if(localRecall)reply=recalled;
        else if(privateTurn&&topic&&!aboutOrder)reply={answer:'这句话里有具体的业务数据。你想用它继续讨论刚才的假设，还是改这批货的测算？如果是本单，可以说“把本批的……改为……”。',source:'本机'};
        else if(decision.localOnly&&!decision.orderContext&&(context.practice||start.scene==='classroom'))reply=await start.adapter.ask(question,options);
        else if(decision.localOnly&&!decision.orderContext&&start.scene!=='journey')reply={answer:'这句话里有这笔货的具体资料。要算这批货，请回到「我的测算」填写。',source:'本机'};
        else if((fieldHelp||decision.orderContext) && start.scene==='journey' && typeof start.adapter.askOrder==='function')reply=await start.adapter.askOrder(question,options);
        else{
          reply=await start.adapter.ask(decision.businessQuestion||question,options);
        }
        if(decision.orderContext&&context.practice)afterReply=()=>window.HainanJourneyCoach?.command('dismiss',{});

        if (task.controller.signal.aborted || inFlight !== task) return;
        if(reviewEdit(reply?.answer))return;
        if (typeof reply?.answer !== 'string' || !reply.answer.trim()) throw Error('empty reply');
        Object.assign(turn,{status:'done',answer:publicCopy(reply.answer),source:publicCopy(reply.source) || '本页指引',links:linkList(reply.links),choices:tips?.followups(reply.choices)});
        if(offline){
          turn.source=offlineReason+' · '+turn.source;
          if(kind==='resolve')turn.status='unavailable';
        }
        if(reply.companyLookup)turn.companyLookup=reply.companyLookup;
      }
    } catch (error) {
      if (task.controller.signal.aborted || inFlight !== task) return;
      if(error?.changed){
        Object.assign(turn,{status:'interrupted',retried:true,source:'提问背景已变',answer:'已保留原问题和草稿。请核对当前信息后重新发送，避免把原背景的答复当作这一问的结果。'});
        return;
      }
      if(policy){
        Object.assign(turn,{status:'failed',source:'本机提示',answer:'暂时没能读取政策资料，请回到目录后重试。'});
        return;
      }
      const direction=tips?.recovery(question);
      const fields=pageFields(start);
      const local=compoundFallback||policyFallback||direction||(/这页|这里|怎么填|如何填/.test(question)&&tips?.forForm('这一页怎么填？',null,fields));
      const fallback=local?.answer||local?.tip||'这次没有取得在线答复。你可以重试原问题。'+(fields.length?'要继续手头这笔业务，也可以点下面的字段查看填写方法。':'');
      Object.assign(turn,{status:'failed',source:error?.billing?'在线解读额度已用完':error?.deadline?'在线答复超时':'连接提示',answer:error?.limited?error.message+'\n\n'+fallback:fallback,links:linkList(local?.links),
        choices:tips?.followups(local?.choices||fields.slice(0,3).map(s=>s.question||s.title+'怎么填？'))});
    } finally {
      task.clearWait?.();
      if (inFlight === task) {
        // Read the actual visible scene even if a provider did not emit its selection event yet.
        refresh();
        if (inFlight === task) {
          const scroller = log.parentElement;
          const readingNewest = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 48;
          inFlight = null;
          if(turn.status==='done'||turn.retried)delete turn.retryScope;
          clearTimeout(replyGlow); replyGlow = null;
          if (turn.status === 'done') {
            replyGlow = setTimeout(() => { replyGlow = null; updateSend(); }, 1600);
          }
          const old = log.lastElementChild;
          const node = turnNode(turn);
          if (old && task.reference)replaceReading(old,node,task);
          else if(old)old.replaceWith(node);
          else log.append(node);
          save(requestScope);
          refresh();
          if (!task.reference && readingNewest && expanded) {
            revealTurn(node);
          }
          announcement.textContent = (turn.status==='done'?'关税小助手已回复。':'') + node.querySelector('.companion-answer').textContent;
          if(turn.status==='done' && expanded && view.identity===start.identity)interaction?.readAnswer(turn.answer);
          if(turn.status==='done'&&afterReply){afterReply();refresh();}
          if(task.localReceipt && turn.status==='done'){
            task.localReceipt.then(runId=>{
              if(!runId || task.controller.signal.aborted || scope!==requestScope || view.identity!==start.identity ||
                rows(requestScope).at(-1)!==turn || turn.status!=='done' || turn.receipt)return;
              turn.receipt=runId;
              save(requestScope);
            });
          }
          if(task.helpQuestions?.length) queueMicrotask(()=>{
            if(expanded && scope===requestScope && view.identity===start.identity){
              for(const question of task.helpQuestions) openHelp(question);
            }
          });
        }
      }
    }
  }
  function register(scene,adapter) {
    if (!adapter || typeof adapter.context !== 'function' || typeof adapter.ask !== 'function') return;
    adapters.set(scene,adapter);
    init();refresh();
  }
  function setOrderProvider(fn) {
    provider = typeof fn === 'function' ? fn : undefined;
    init();refresh();
  }
  function adoptDraft(id,parkedOpening=false) {
    if (!id) return;
    const target = orderScope(id);
    if ((scope === guest || parkedOpening) && !rows(target).length) {
      window.HainanContinuity?.adoptDraft(guest,target);
      stopRequest();
      sessions.set(target,rows(guest).slice());
      save(target);
    }
    // An empty/new order must never inherit a previous anonymous conversation.
    guest = newGuest();
    write('guest',guest);
    write('active',target);
    refresh();
  }
  function adoptProjectPreview(leadId,orderId){
    if(!orderId||window.VoyageData?.assessmentOrderId(leadId)!==orderId)return;
    const from=orderScope('procurement-preview:'+leadId),to=orderScope(orderId);
    const history=rows(to),known=new Set(history.map(turn=>turn.id));
    const preview=rows(from).filter(turn=>!turn.ownerOnly&&(!turn.procurementId||turn.procurementId===leadId));
    if(!preview.length)return;
    const incoming=preview.filter(turn=>!known.has(turn.id)).map(turn=>({...turn,tenderPreview:true}));
    if(incoming.length){sessions.set(to,[...history,...incoming].slice(-MAX_TURNS));save(to);}
    if(read('turns.'+to)===JSON.stringify(rows(to))){
      const moved=new Set(preview.map(turn=>turn.id));
      sessions.set(from,rows(from).filter(turn=>!moved.has(turn.id)));save(from);
    }
    if(scope===to&&root)paintHistory();
  }
  window.HainanCompanion = {register,refresh,open,openHelp,searchPage:q=>actions?.show(q||""),pageFields:()=>actions?.snapshot()||[],close,isOpen:()=>expanded,scope:selectScope,formatAnswer,setOrderProvider,adoptDraft,adoptProjectPreview};
  window.addEventListener('hainan:ask-procurement',event=>{
    const {leadId,question}=event.detail||{};
    if(typeof leadId!=='string'||!/^[\w-]{1,80}$/.test(leadId)||typeof question!=='string'||!question.trim())return;
    stopRequest();
    open();
    ask(question,{projectId:leadId});
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',init,{once:true});
  else init();
})();
