(() => {
  'use strict';
  if (window.HainanCompanion) return;

  const adapters = new Map();
  const sessions = new Map();
  const prefix = 'hainan-tariff-companion-v1.';
  const labels = { journey:'免关税测算', trade:'商品税则与监管', classroom:'关税小课堂', evolution:'资料更新与复核', desk:'专业工作台' };
  const MAX_TURNS = 40;
  let root, field, log, launcher, panel, hint, sceneLabel, chips, extras, send, announcement;
  let provider, scope = '', view, inFlight, expanded = false, restoreFocus;
  let pendingRender = false, compositionEnded = 0, ownerVisible = false;
  let focusedControl, focusedQuote, fieldScope = '';
  let retryWhenBack, interaction, actions;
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
      if (t.status === 'pending') Object.assign(t, {status:'interrupted', answer:'这次回答已中断，可以重新提问。', source:'会话提示'});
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
    if (dialog?.id === 'tariff-classroom') return 'classroom';
    if (dialog?.id === 'tariff-lookup') return 'trade';
    if (new URLSearchParams(location.search).get('evolution') === '1' || document.querySelector('.evo-shell')) return 'evolution';
    if (location.pathname.endsWith('/desk.html')) return 'desk';
    return 'journey';
  }
  function currentView(dialog) {
    const scene = getScene(dialog);
    const adapter = adapters.get(scene);
    const data = adapter?.context?.() || {};
    const key = String(data.key ?? scene);
    const label = publicCopy(data.label || labels[scene]);
    return {scene,adapter,key,label,data,identity:JSON.stringify([selectScope(),scene,key])};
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
    root.innerHTML = '<button type="button" data-companion-toggle aria-label="打开关税小助手" aria-expanded="false" aria-controls="companion-panel"><span class="companion-face" aria-hidden="true">' + robotFace + '</span><span class="companion-meter" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span><span class="companion-brand">关税小助手</span><span class="companion-scene"></span><span class="companion-chevron" aria-hidden="true">⌃</span></button><section id="companion-panel" aria-label="和关税小助手对话" hidden><div data-companion-scroll><p class="companion-intro"></p><div class="companion-log" role="log" aria-label="这笔测算的聊天记录" aria-live="off"></div><div id="companion-extras"></div></div><div class="companion-suggest" aria-label="可以这样问"></div><form class="companion-compose"><textarea id="companion-question" rows="1" aria-label="向关税小助手提问" placeholder="问一句，或补充这一步的信息…" autocomplete="off"></textarea><button type="submit" data-companion-send aria-label="发送问题">发送</button></form></section><span class="companion-sr" role="status" aria-live="polite" aria-atomic="true"></span>';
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
  function turnNode(t) {
    const pair = element('article','companion-turn');
    const meta = element('div','companion-meta',publicCopy(t.label) + ' · 你问');
    const question = element('p','companion-question',t.question);
    question.setAttribute('aria-label','我的提问');
    const origin = element('div','companion-source',t.status === 'pending' ? (t.pendingText||'正在回答…') : publicCopy(t.source) || '关税小助手');
    const answer = element('div','companion-answer radio-answer');
    formatAnswer(answer,t.answer);
    answer.setAttribute('aria-label','关税小助手回复');
    pair.append(meta,question,origin,answer);
    if(t.choices?.length){
      const next=element('div','companion-followups');
      for(const choice of tips?.followups(t.choices)||[]){
        const button=element('button','companion-retry',choice);
        button.type='button';
        button.addEventListener('click',()=>ask(choice,{followupTopic:t.topic,suggested:true}));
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
      pair.append(items);
    }
    if(t.status==='interrupted' || t.status==='failed' || t.status==='unavailable'){
      const restoreScope=scope, restoreKey=JSON.stringify([scope,t.scene,t.key]);
      const retry=element('button','companion-retry',retryWhenBack?.id===t.id?'取消回到原处时重试':'重试原问题');
      retry.type='button';
      retry.addEventListener('click',()=>{
        refresh();
        if(scope!==restoreScope || inFlight || t.ownerOnly&&!ownerVisible)return;
        if(view.identity===restoreKey){ask(t.question,{projectId:t.procurementId,suggested:t.suggested});return;}
        if(retryWhenBack?.id===t.id){retryWhenBack=undefined;retry.textContent='重试原问题';return;}
        retryWhenBack={scope:restoreScope,key:restoreKey,id:t.id,question:t.question,projectId:t.procurementId,suggested:t.suggested};
        const note='已保留原问题。回到“'+publicCopy(t.label)+'”的原选项时自动重试。';
        announcement.textContent=note;
        retry.textContent=note+' 取消';
      });
      pair.append(retry);
    }
    const action=window.HainanOrderNavigation?.nextAction(t,scope);
    if(action&&!links.some(item=>item.url===action.url)){
      const go=element('a','companion-order-action',action.label+' →');
      go.href=action.url; pair.append(go);
    }
    if(t.ownerOnly && ownerVisible)window.HainanStudio?.attach?.(pair,{...t,orderScope:scope});
    return pair;
  }
  function paintHistory() {
    log.replaceChildren(...rows(scope).filter(t=>!t.ownerOnly||ownerVisible).map(turnNode));
  }
  function stopRequest() {
    if (!inFlight) return;
    const task = inFlight;
    inFlight = null;
    task.controller.abort();
    Object.assign(task.turn,{status:'interrupted',source:'会话提示',answer:'你已切换到另一项内容。回到原处可以重新提问。'});
    save(task.scope);
  }
  function refresh() {
    if (!root) {init(); return;}
    const dialog = currentDialog();
    const host = dialog || document.body;
    const moved=root.parentNode !== host;
    if (moved) host.append(root);
    const next = currentView(dialog);
    const nextScope = selectScope();
    const sameScope = scope===nextScope;
    const authorized=Boolean(window.HainanStudio?.isActive?.());
    const ownerChanged=authorized!==ownerVisible;
    ownerVisible=authorized;
    const changed = !view || next.identity !== view.identity;
    if (changed) {
      if (view) rememberDraft(view.identity,field.value);
      if (scope!==nextScope || !inFlight?.canFinishAcrossPages) stopRequest();
      clearTimeout(replyGlow); replyGlow = null;
      if(scope!==nextScope)retryWhenBack=undefined;
      scope = nextScope;
      write('active', scope);
      field.value = drafts.get(next.identity) ?? read('draft.'+next.identity);
      announcement.textContent = '';
      paintHistory();
    }
    if(ownerChanged && !changed){
      if(!ownerVisible)retryWhenBack=undefined;
      if(!ownerVisible && inFlight?.turn.ownerOnly)stopRequest();
      announcement.textContent='';
      paintHistory();
    }
    if (changed || moved) interaction?.viewChanged(!moved && sameScope && view?.scene===next.scene);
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
    if(!inFlight && retryWhenBack?.key===view.identity){
      const pending=retryWhenBack;
      retryWhenBack=undefined;
      queueMicrotask(()=>{if(view.identity===pending.key && scope===pending.scope && !inFlight){open();ask(pending.question,{projectId:pending.projectId,suggested:pending.suggested});}});
    }
  }
  function setExpanded(value) {
    field.placeholder="问一句，或补充这一步的信息…";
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
      scroll.scrollTop = scroll.scrollHeight;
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
    setExpanded(false);
    const target = restoreFocus?.isConnected && restoreFocus !== document.body && !panel.contains(restoreFocus) && (!currentDialog() || currentDialog().contains(restoreFocus)) ? restoreFocus : launcher;
    target.focus({preventScroll:true});
  }
  // A public turn can carry a commodity name and a previous public topic.
  // All order values, the transcript and the browser's scope ID stay here.
  function publicText(value,max){
    const text=String(value||'').normalize('NFKC').trim();
    if(!text||text.length>max)return '';
    const sensitive= /@|https?:\/\/|身份证|银行账号|统一社会信用代码|客户(?:叫|是|名称|全称|底价)|供应商(?:叫|是)|[￥¥$€£]/i;
    const actualAmount=/[零〇一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟点\d,.]+\s*(?:元|块钱|美元|人民币|欧元|件|台|套|吨|箱|千克|公斤)|(?:[〇零一二两三四五六七八九壹贰叁肆伍陆柒捌玖]+[十百千万亿拾佰仟]|十)[〇零一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟]*[多余来几]?\s*块|(?:金额|价格|内销价|进价|料件|货款|报价|数量|单价|成本|成交价|运费|售价|采购价|预算|税率|供应量)\s*(?:为|是|约|有|从|改成|改为|调到|达到|[:=])?\s*[负零〇一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟\d]/;
    if(globalThis.HainanContactPrivacy.has(text)||sensitive.test(text)||actualAmount.test(text))return '';
    // A bare number may be a quote, quantity or a private identifier. Recognize
    // only explicitly identified public tariff codes and policy references.
    const withoutRefs=text.replace(/(?:HS(?:编码|税号|编号|\s*code)?|(?:商品|海关)(?:编码|编号)|税号|税则号列)\s*[:：]?\s*\d{4,10}(?!\d)|(?:第\s*\d+\s*[号条款]|\d{4}\s*年第\s*\d+\s*号)|30\s*%/gi,'');
    if(/\d/.test(withoutRefs))return '';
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
  async function requestTurn(body,signal){
    const response=await fetch('api/assistant/turn',{method:'POST',credentials:'same-origin',
      headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.any([signal,AbortSignal.timeout(180000)])});
    const result=await response.json();
    if(response.status===402||result.providerStatus==='billing_unavailable'||/额度已用完|账户余额不足/.test(result.error||''))
      throw Object.assign(Error('billing unavailable'),{billing:true});
    if(response.status===429)throw Object.assign(Error('assistant limited'),{limited:true,message:typeof result.error==='string'?result.error:'提问较多，请稍后再试。'});
    if(!response.ok||!result.ok||!result.receipt?.runId)throw Error('assistant unavailable');
    const actions=body.kind==='resolve'?['public','compare','clarify','order']:[body.kind];
    if(!actions.includes(result.action))throw Error('unknown assistant action');
    return result;
  }
  async function ask(value,{fieldHelp=false,projectId,followupTopic,suggested=false}={}) {
    refresh();
    const question = String(value || '').trim();
    if (!question || inFlight || !expanded) return;
    const start = view;
    const batchEdit=/^(?:请)?(?:把|将)\s*(?:本批|本单|整批)?(?:进口料件|境内采购料件|内销价|成交价)(?:金额)?\s*(?:改为|改成|调整为|填为)\s*[\d.,]/u;
    const existingEdit=start.adapter?.guideForm && !currentDialog() && (question==='下一步'||batchEdit.test(question)||parseFreightRequest(question));
    const localAction=!fieldHelp&&!projectId&&!suggested&&!existingEdit && actions?.perform(question);
    let guided;
    if(!localAction&&start.scene==='journey'&&!currentDialog()&&!start.data.practice&&!fieldHelp&&!projectId&&!suggested&&!ownerVisible&&start.adapter?.guideForm){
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
    const turn = {id,ownerOnly:ownerVisible,scene:start.scene,key:start.key,label:start.label,question,status:'pending',answer:'',source:''};
    if(suggested||fieldHelp)turn.suggested=true;
    if(start.data.practice)turn.practice=true;
    transcript.push(turn);
    if (transcript.length > MAX_TURNS) transcript.shift();
    field.value = '';
    rememberDraft(start.identity,'');
    const task = {controller:new AbortController(),turn,scope:requestScope};
    const policyUrl=window.HainanCalc?.processingRuleUrl||'https://policy.mofcom.gov.cn/claw/clawContent.shtml?id=103436';
    const multiple=/[？?；;]\s*[^？?；;\s]/.test(question);
    const compoundFallback=multiple&&tips?.recoveryForQuestions(question,currentField(),pageFields(start),policyUrl);
    const policyFallback=tips?.processingScenario(question,policyUrl);
    let afterReply;
    inFlight = task;
    paintHistory();
    refresh();
    log.parentElement.scrollTop = log.parentElement.scrollHeight;
    announcement.textContent = '已收到问题，正在回答。';
    save(requestScope);
    try {
      if(localAction){
        Object.assign(turn,{status:'done',guide:true,topic:'',answer:localAction,source:'页面操作'});
        return;
      }
      if(guided?.guide){
        Object.assign(turn,{status:'done',guide:true,topic:'',answer:publicCopy(guided.answer),source:publicCopy(guided.source)||'本页填写'});
        // The page has already acted. A delayed or unavailable online receipt
        // must never roll back, replay or hold up a local form action.
        requestTurn({scene:'journey',kind:'local'},task.controller.signal).then(result=>{
          turn.receipt=result.receipt.runId;
          save(requestScope);
        }).catch(()=>{});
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
        const aboutOrder=editsOrder||/(?:本批|本单|本票|原单|原货|原(?:来|先)(?:的|那|这)?(?:批|单|笔|票)|我(?:们)?(?:的)?(?:这(?:批|单|笔|票)|手头.{0,3}货)|这笔测算|(?:回到|回看|继续算|接着算)(?:这|那|原)(?:批|票|单|笔))/.test(question);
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
          const product=publicText(supplied?.orderProduct??context.product,85);
          if(product&&(!topic||aboutOrder))body.orderProduct=product;
          if(topic)body.topic=topic;
          const flow=business?.thresholdContext?.()?.flow;
          if (['mainland','island','export'].includes(flow)&&product&&(aboutOrder||question.includes(product))) body.orderFlow=flow;
          const requestsRepair=/(?:一直|总是|每次|反复|全是|都是).{0,12}(?:一样|这么答|套话|没查到|查到直接|重复)|(?:没(?:有)?|没能|并未)(?:正面|直接|明确)?(?:回答|答到)(?:我|问题)|(?:答非所问|答偏了)/.test(question);
          const original=prior&&publicText(prior.question,300);
          if (requestsRepair && original && (!prior.source||!/(?:本机|资料留在|本笔记录)/.test(prior.source))) {
            body.question=original;
            body.repair=true;
          }
        }
        task.canFinishAcrossPages=Boolean(kind==='resolve'||fieldGuide||contextualHint||companySearch);
        let resolved,offline=false,offlineReason='';
        try{
          // A selected catalogue row has its own versioned evidence and explanation endpoint.
          if(!tradeRecordTurn)resolved=await requestTurn(body,task.controller.signal);
        }
        catch(error){
          if(task.controller.signal.aborted)throw error;
          const canReadOrder=kind==='resolve'&&aboutOrder&&start.scene==='journey'&&!/假设|假如|如果|要是|另(?:外|一)/.test(question);
          if(kind!=='local'&&!fieldGuide&&!canReadOrder&&!lessonAnswer&&!quizChoice&&!classroomTurn&&!policyFallback&&!localRule)throw error;
          offline=true;
          offlineReason=error.billing?'在线解读额度已用完':error.limited?'在线提问暂时受限':'在线助手暂未连通';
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
          turn.topic=publicText(resolved.topic,80)||topic;
          reply={answer:resolved.answer,choices:resolved.choices,source:(resolved.receipt?.mode==='agent-loop'?'在线分析 · ':'')+(resolved.source||'公开咨询'),links:resolved.links};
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
        if (typeof reply?.answer !== 'string' || !reply.answer.trim()) throw Error('empty reply');
        Object.assign(turn,{status:'done',answer:publicCopy(reply.answer),source:publicCopy(reply.source) || '本页指引',links:linkList(reply.links),choices:tips?.followups(reply.choices)});
        if(offline)turn.source=offlineReason+' · '+turn.source;
        if(reply.companyLookup)turn.companyLookup=reply.companyLookup;
      }
    } catch (error) {
      if (task.controller.signal.aborted || inFlight !== task) return;
      const direction=tips?.recovery(question);
      const fields=pageFields(start);
      const local=compoundFallback||policyFallback||direction||(/这页|这里|怎么填|如何填/.test(question)&&tips?.forForm('这一页怎么填？',null,fields));
      const fallback=local?.answer||local?.tip||'这次没有取得在线答复。你可以重试原问题。'+(fields.length?'要继续手头这笔业务，也可以点下面的字段查看填写方法。':'');
      Object.assign(turn,{status:'failed',source:error?.billing?'在线解读额度已用完':'连接提示',answer:error?.limited?error.message+'\n\n'+fallback:fallback,links:linkList(local?.links),
        choices:tips?.followups(local?.choices||fields.slice(0,3).map(s=>s.question||s.title+'怎么填？'))});
    } finally {
      if (inFlight === task) {
        // Read the actual visible scene even if a provider did not emit its selection event yet.
        refresh();
        if (inFlight === task) {
          const scroller = log.parentElement;
          const readingNewest = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 48;
          inFlight = null;
          clearTimeout(replyGlow); replyGlow = null;
          if (turn.status === 'done') {
            replyGlow = setTimeout(() => { replyGlow = null; updateSend(); }, 1600);
          }
          const old = log.lastElementChild;
          const node = turnNode(turn);
          if (old) old.replaceWith(node); else log.append(node);
          save(requestScope);
          refresh();
          if (readingNewest && expanded) {
            scroller.scrollTop += node.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 5;
          }
          announcement.textContent = '关税小助手已回复。' + node.querySelector('.companion-answer').textContent;
          if(turn.status==='done' && expanded && view.identity===start.identity)interaction?.readAnswer(turn.answer);
          if(turn.status==='done'&&afterReply){afterReply();refresh();}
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
