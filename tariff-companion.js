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
  const drafts = new Map();
  let retryWhenBack;

  function read(key) {
    try { return sessionStorage.getItem(prefix + key) || ''; } catch { return ''; }
  }
  function write(key, value) {
    try { sessionStorage.setItem(prefix + key, value); } catch { /* This tab still has its in-memory history. */ }
  }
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
    try { dialogs = document.querySelectorAll('dialog:modal'); } catch { /* Older browsers only expose the open attribute. */ }
    if (!dialogs?.length) dialogs = document.querySelectorAll('dialog[open]');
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
  const robotFace = `<svg viewBox="0 0 64 64" focusable="false">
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
    root.innerHTML = '<button type="button" data-companion-toggle aria-label="打开关税小助手" aria-expanded="false" aria-controls="companion-panel"><span class="companion-face" aria-hidden="true">' + robotFace + '</span><span class="companion-brand">关税小助手</span><span class="companion-scene"></span><span class="companion-chevron" aria-hidden="true">⌃</span></button><section id="companion-panel" aria-label="和关税小助手对话" hidden><div data-companion-scroll><p class="companion-intro"></p><div class="companion-log" role="log" aria-label="这笔测算的聊天记录" aria-live="off"></div><div id="companion-extras"></div></div><div class="companion-suggest" aria-label="可以这样问"></div><form class="companion-compose"><textarea id="companion-question" rows="1" aria-label="向关税小助手提问" placeholder="问一句，或补充这一步的信息…" autocomplete="off"></textarea><button type="submit" data-companion-send aria-label="发送问题">发送</button></form></section><span class="companion-sr" role="status" aria-live="polite" aria-atomic="true"></span>';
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
      const editing = viewport && expanded && document.activeElement === field && viewport.scale <= 1.01;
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
    root.querySelector('form').addEventListener('submit', e => {e.preventDefault(); ask(field.value);});
    field.addEventListener('input', () => {
      if (view) drafts.set(view.identity, field.value);
      updateSend();
    });
    field.addEventListener('compositionend', () => {compositionEnded = Date.now();});
    field.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229 || Date.now()-compositionEnded < 80) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) ask(field.value);
    });
    root.addEventListener('keydown', e => {
      if (e.key === 'Escape' && expanded && !e.isComposing && e.keyCode !== 229) {e.preventDefault(); e.stopPropagation(); close();}
    });
    const observer = new MutationObserver(() => { if (!pendingRender) {
      pendingRender = true;
      queueMicrotask(() => {pendingRender = false; refresh();});
    }});
    observer.observe(document.body, {subtree:true, attributes:true, attributeFilter:['open']});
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
    return items.flatMap(item => {
      try {
        const url = new URL(item.url);
        return /^https?:$/.test(url.protocol) ? [{url:url.href,title:String(item.title || url.hostname)}] : [];
      } catch { return []; }
    });
  }
  function formatAnswer(answer,value) {
    answer.replaceChildren();
    // Interpret only simple emphasis. Provider text and headings never become HTML.
    for (const [i,line] of publicCopy(value).split('\n').entries()) {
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
        if(view.identity===restoreKey){ask(t.question);return;}
        if(retryWhenBack?.id===t.id){retryWhenBack=undefined;retry.textContent='重试原问题';return;}
        retryWhenBack={scope:restoreScope,key:restoreKey,id:t.id,question:t.question};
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
    if (root.parentNode !== host) host.append(root);
    const next = currentView(dialog);
    const nextScope = selectScope();
    const authorized=Boolean(window.HainanStudio?.isActive?.());
    const ownerChanged=authorized!==ownerVisible;
    ownerVisible=authorized;
    const changed = !view || next.identity !== view.identity;
    if (changed) {
      if (view) drafts.set(view.identity, field.value);
      stopRequest();
      clearTimeout(replyGlow); replyGlow = null;
      if(scope!==nextScope)retryWhenBack=undefined;
      scope = nextScope;
      write('active', scope);
      field.value = drafts.get(next.identity) || '';
      announcement.textContent = '';
      paintHistory();
    }
    if(ownerChanged && !changed){
      if(!ownerVisible)retryWhenBack=undefined;
      if(!ownerVisible && inFlight?.turn.ownerOnly)stopRequest();
      announcement.textContent='';
      paintHistory();
    }
    view = next;
    root.dataset.scene = view.scene;
    sceneLabel.textContent = view.label;
    sceneLabel.title = view.label;
    extras.hidden = view.scene !== 'journey';
    const description = publicCopy(view.data.intro || '可以问我这一步怎么看，或告诉我你已经知道的情况。');
    if (hint.textContent !== description) hint.textContent = description;
    const choices = (Array.isArray(view.data.suggestions) ? view.data.suggestions : []).filter(s => typeof s === 'string' && s.trim()).slice(0,3).map(publicCopy);
    const identity = JSON.stringify([choices, Boolean(view.data.practice)]);
    if (chips.dataset.choices !== identity) {
      chips.dataset.choices = identity;
      chips.replaceChildren(...choices.map(s => {
        const b = element('button','',s);
        b.type = 'button';
        b.addEventListener('click', () => ask(s));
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
      queueMicrotask(()=>{if(view.identity===pending.key && scope===pending.scope && !inFlight)open(pending.question);});
    }
  }
  function setExpanded(value) {
    expanded = value;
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
    if (typeof question === 'string' && question.trim()) return ask(question);
  }
  function openHelp(question) {
    if (typeof question !== 'string' || !question.trim()) return;
    open();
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
  async function ask(value,{fieldHelp=false}={}) {
    refresh();
    const question = String(value || '').trim();
    if (!question || inFlight || !expanded) return;
    const start = view;
    const requestScope = scope;
    const transcript = rows(scope);
    const studio=window.HainanStudio;
    const id=newId();
    const turn = {id,ownerOnly:ownerVisible,scene:start.scene,key:start.key,label:start.label,question,status:'pending',answer:'',source:''};
    transcript.push(turn);
    if (transcript.length > MAX_TURNS) transcript.shift();
    field.value = '';
    drafts.delete(start.identity);
    const task = {controller:new AbortController(),turn,scope:requestScope};
    let afterReply;
    inFlight = task;
    paintHistory();
    refresh();
    log.parentElement.scrollTop = log.parentElement.scrollHeight;
    announcement.textContent = '已收到问题，正在回答。';
    save(requestScope);
    try {
      const context={...start.data,scene:start.scene,key:start.key,label:start.label};
      if(!context.recentAssessments&&!window.VoyageData&&adapters.has('desk'))context.recentAssessments=()=>adapters.get('desk').context().recentAssessments();
      const prior=transcript.slice().reverse().find(t=>!t.ownerOnly&&t.status==='done');
      const decision=!fieldHelp && studio?.route ? await studio.route(question,requestScope,task.controller.signal,context,prior) : {intent:'order'};
      if(task.controller.signal.aborted||inFlight!==task)return;
      const ownerRequest=decision.intent!=='order';
      turn.ownerOnly=ownerRequest;
      const history=transcript.filter(t=>t.status==='done'&&Boolean(t.ownerOnly)===ownerRequest).map(t=>({
        question:t.question,answer:t.answer,source:t.source,scene:t.scene,key:t.key,label:t.label
      }));
      if (!ownerRequest && !decision.answer && !start.adapter?.ask) {
        Object.assign(turn,{status:'unavailable',source:'连接提示',answer:'这一页的回答服务尚未就绪。请稍后再问一次。'});
      } else {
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
        let reply;
        if(ownerRequest)reply=await studio.ask(question,options);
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
        else if(decision.practice&&start.scene==='classroom')reply={answer:context.intro||'就练眼前这道题。选一个你认为合适的答案，我们再看理由。',source:'课堂练习'};
        else if(!decision.localOnly&&prior?.source==='课堂练习'&&prior.answer.includes('这笔金托货款应算进口料件，还是境内采购？')&&/^(?:我选|我觉得|应(?:该)?|是|算|记|选|属于|用|进|\s)*(?:进口(?:料件|材料)?|境内(?:采购|料件)?|国内采购)[。！!？?\s]*$/.test(question)){
          const imported=prior.answer.includes('自己把金托从境外报关进口');
          const correct=imported===question.includes('进口');
          reply={source:'课堂练习',answer:(correct?'对。':'再看看谁从哪里买的。')+(imported?'这道题里工厂自己报关进口金托，所以计入本批进口料件。':'这道题里工厂从境内供应商购买金托，并且本批实际用了，所以计入本批境内采购料件。')};
        }
        else if(decision.answer)reply={answer:decision.answer,links:decision.links,source:'本次对话'};
        else if(decision.localOnly&&!decision.orderContext&&(context.practice||start.scene==='classroom'))reply=await start.adapter.ask(question,options);
        else if(decision.localOnly&&!decision.orderContext&&start.scene!=='journey')reply={answer:'这句话里有这笔货的具体资料。要算这批货，请回到「我的测算」填写。',source:'本机'};
        else if(decision.orderContext && start.scene==='journey' && typeof start.adapter.askOrder==='function')reply=await start.adapter.askOrder(question,options);
        else{
          const remembered=window.HainanContinuity?.recall(question,options);
          reply=remembered?.answer?remembered:await start.adapter.ask(decision.businessQuestion||question,options);
        }
        if(decision.orderContext&&context.practice)afterReply=()=>window.HainanJourneyCoach?.command('dismiss',{});

        if (task.controller.signal.aborted || inFlight !== task) return;
        if (typeof reply?.answer !== 'string' || !reply.answer.trim()) throw Error('empty reply');
        Object.assign(turn,{status:'done',answer:publicCopy(reply.answer),source:publicCopy(reply.source) || '本页指引',links:linkList(reply.links)});
        if(reply.companyLookup)turn.companyLookup=reply.companyLookup;
      }
    } catch {
      if (task.controller.signal.aborted || inFlight !== task) return;
      Object.assign(turn,{status:'failed',source:'连接提示',answer:'暂时未能取得这次回答。可以再发一次，你填的数据和聊天记录都还在。'});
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
  function adoptDraft(id) {
    if (!id) return;
    const target = orderScope(id);
    if (scope === guest && !rows(target).length) {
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
  window.HainanCompanion = {register,refresh,open,openHelp,close,isOpen:()=>expanded,scope:selectScope,formatAnswer,setOrderProvider,adoptDraft};
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',init,{once:true});
  else init();
})();
