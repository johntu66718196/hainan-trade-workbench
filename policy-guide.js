/* 业务情形都是公开样例。地址只携带目录编号与情形，不携带订单字段。 */
(() => {
  'use strict';
  const groups = [
    {id:'buy', label:'采购与供货', hint:'从内地进货、进口设备、在岛内转卖', title:'货要怎么买，卖给谁？',
      ids:['supply','equipment','used-machines','resale','warehouse']},
    {id:'make', label:'生产与出口', hint:'加工后卖到内地、出口、在洋浦中转', title:'货在哪里加工，最后卖到哪？',
      ids:['processing','reexport','island','partners','transit']},
    {id:'operate', label:'售后与经营', hint:'返修、退运、收款、开公司、来访', title:'还有哪些业务能放在海南？',
      ids:['repair','returns','offshore','income','visits']}
  ];
  const byGroup = id => groups.find(g => g.id === id);
  const cases = window.HainanPolicyCases;
  const byTopic = id => cases?.cases?.find(t => t.id === id);
  const host = document.getElementById('policy-guide');
  if (!host) return;
  const entry = new URL(location.href);
  const portal = window.HainanPortal;
  // 入口脚本缺失时宁可只展示公开目录，也不把访客带进本机订单。
  const standalone = portal?.policyDirect ?? entry.searchParams.has('policy');
  const canStart = portal?.homepage ?? (!entry.search && !entry.hash);
  const replay = document.getElementById('opening-replay');
  const records = replay?.parentElement;
  let returning = standalone && Boolean(portal?.canContinue);
  const url = (id, variant = 0) => '?policy=' + encodeURIComponent(id) + (variant ? '&case=' + (variant + 1) : '');
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  })[ch]);
  const nav = (id, label, cls = '') => '<a class="' + cls + '" data-policy-to="' + id +
    '" href="' + url(id) + '">' + esc(label) + '</a>';
  let view = null;
  function readRoute(address) {
    const key = address.searchParams.get('policy') || 'home';
    const raw = address.searchParams.get('case');
    const topic = byTopic(key);
    const group = topic ? groups.find(g => g.ids.includes(key)) : byGroup(key);
    if (topic && group) {
      const variant = raw === null ? 0 : /^[1-3]$/.test(raw) ? Number(raw)-1 : -1;
      if (topic.variants[variant]) return {id:key, group:group.id, variant};
    }
    return {id:'', group:group?.id || '', variant:0, missing:!byGroup(key) && key!=='home'};
  }
  function landing() {
    const choices = groups.map((g,i) => '<a href="' + url(g.id) + '" data-policy-to="' + g.id + '">' +
      '<span class="pg-digit" aria-hidden="true">0' + (i+1) + '</span><span><b>' + g.label +
      '</b><small>' + g.hint + '</small></span><span class="pg-arrow" aria-hidden="true">→</span></a>').join('');
    const separate = standalone || returning;
    const journey = separate ? './?journey=1' : '#story';
    const leads = separate ? './?journey=1#lead-title' : '#lead-title';
    const action = returning ? '继续上次测算' : '直接测算订单 ↓';
    return '<h1 class="pg-title" tabindex="-1" id="policy-title"><span>海南封关，</span>能帮我做什么？</h1>' +
      '<p class="pg-sub">查产品政策和政府企业名单</p>' +
      '<form class="pm-home" role="search" data-pm-home autocomplete="off">' +
      '<input aria-label="输入产品、规格、企业或税号" type="search" maxlength="360" placeholder="输入产品、企业或税号">' +
      '<button type="submit" data-open-policy-match>智能匹配</button></form>' +
      '<a class="pg-opportunity" href="opportunities.html">海南加工商机 <span>1,673 个税号 · 关税 ≥10% →</span></a>' +
      '<a class="pg-registry" data-open-registry href="?policy=home&amp;registry=filing" aria-haspopup="dialog">浏览政府企业名录 <span aria-hidden="true">→</span></a>' +
      '<a class="pg-registry pg-freight" href="shipping.html">海南货运与出海服务 <span aria-hidden="true">→</span></a>' +
      '<nav class="pg-choices" aria-label="选择业务">' + choices + '</nav>' +
      '<div class="pg-tools" data-home-tools><a href="' + journey + '">' + action + '</a>' +
      (returning ? '<a href="./?journey=new">新算一批货</a>' : '') +
      '<a href="' + leads + '">查看采购公告 ↓</a></div>';
  }
  function listing(group) {
    const topics = group.ids.map(byTopic).filter(Boolean);
    return '<div class="pg-trail">' + nav('home','← 全部业务') + '<span>' + group.label + '</span></div>' +
      '<h1 tabindex="-1" class="pg-question" id="policy-title">' + group.title + '</h1>' +
      (group.id==='make'?'<button class="pm-entry" type="button" data-open-policy-match>查产品政策和企业名单 →</button>':'') +
      '<nav class="pg-choices pg-topics" aria-label="具体业务问题">' + topics.map(topic =>
        nav(topic.id, topic.short)).join('') + '</nav>' +
      (group.id==='make'?'<div class="pg-related"><a href="opportunities.html">看哪些原料值得在海南加工 →</a> <a href="shipping.html">查海南进出港、重庆联运、平陆运河和出海服务 →</a></div>':'');
  }
  function unavailable() {
    return '<h1 tabindex="-1" class="pg-question" id="policy-title">暂时没能载入政策资料</h1>' +
      '<p class="pg-sub">可以重新加载，也可以直接使用测算和税则查询。</p>' +
      '<div class="pg-tools"><button type="button" data-pg-retry>重新加载</button><a href="?journey=1">去测算</a></div>';
  }
  function links(keys) {
    return [...new Set(keys)].map(key => {
      const source = cases.sources[key];
      if (!source || !/^https:\/\//i.test(source.url)) return '';
      return '<a target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer" href="' +
        esc(source.url) + '">' + esc(source.label) + ' ↗</a>';
    }).join('');
  }
  function heading(text) {
    // 在逗号处分行，避免“增值”“退税”等词跨行，窄屏仍允许长分句换行。
    const at = text.indexOf('，') + 1;
    if (!at) return esc(text);
    return '<span class="pg-clause">' + esc(text.slice(0,at)) + '</span>' +
      '<span class="pg-clause">' + esc(text.slice(at)) + '</span>';
  }
  const note = '这份清单方便你咨询。要交哪些材料、符合哪些条件，请向办理部门确认。';
  function contactText(topic, item) {
    // 只组合公开题库。浏览器地址、询盘、订单和会话内容均不进入剪贴板。
    const channel = cases.channels?.[item.channel];
    return [topic.title + ' · ' + item.label, topic.scope, topic.lead,
      '先准备好　' + item.prepare, '想请教' + item.contact + '，' + item.ask,
      channel && channel.label + ' ' + channel.number + '（咨询渠道）\n' + channel.url,
      item.singleWindow && cases.singleWindow.label + '（平台入口）\n' + cases.singleWindow.url,
      '我的理解是，' + item.verdict + item.detail, !item.timingInText && item.timing, '下一步　' + item.next,
      '海南税贸 · 上次查阅资料的日期是 ' + cases.checked + '。' + note,
      ...item.refs.map(k => cases.sources[k].label + '\n' + cases.sources[k].url)].filter(Boolean).join('\n\n');
  }
  function prep(item) {
    const channel = cases.channels?.[item.channel];
    const contact = channel ? '<div class="pg-channel">' + esc(channel.label) + '　<b>' + esc(channel.number) +
      '</b>　<a href="' + esc(channel.url) + '" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">查官方电话 ↗</a></div>' : '';
    const platform = item.singleWindow && cases.singleWindow ? '<a class="pg-window" href="' + esc(cases.singleWindow.url) +
      '" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">' + esc(cases.singleWindow.label) + ' ↗</a>' : '';
    return '<h3>先准备什么？<span class="pg-for"> · ' + esc(item.label) + '</span></h3><p>' + esc(item.prepare) + '</p><h3>可以问' + esc(item.contact) +
      '</h3><p class="pg-quote">“' + esc(item.ask) + '”</p>' + contact + platform + '<small>' + note + '</small>';
  }
  function consultation(item) {
    return '<details class="pg-consult"><summary>去哪里问，怎么问？</summary>' + prep(item) +
      '<div class="pg-actions"><button type="button" data-pg-copy>复制核对单</button>' +
      '<button type="button" data-pg-print>打印核对单</button></div>' +
      '<p role="status" data-pg-status></p><textarea hidden readonly rows="6" aria-label="核对单全文"></textarea></details>';
  }
  async function copy(button) {
    const wrap = button.closest('.pg-consult');
    const status = wrap.querySelector('[data-pg-status]');
    const field = wrap.querySelector('textarea');
    const topic = byTopic(view.id);
    const selected = topic.variants[view.variant];
    const content = contactText(topic,selected);
    try {
      await navigator.clipboard.writeText(content);
      if (!wrap.isConnected) return;
      field.hidden = true;
      status.textContent = '已复制「' + selected.label + '」的核对单和公开依据。';
    } catch {
      if (!wrap.isConnected || !wrap.open) return;
      status.textContent = '浏览器未能复制。可在下方全选，再手动复制。';
      field.value = content;
      field.hidden = false;
      field.focus();
      field.select();
    }
  }
  function paper(item) {
    const references = item.refs.map(k => {
      const source = cases.sources[k];
      return '<li>' + esc(source.label) + '<a href="' + esc(source.url) + '" rel="noreferrer">' + esc(source.url) + '</a></li>';
    }).join('');
    return '<div class="pg-paper">' + prep(item) + '<h3>这种情况可以查哪些文件？</h3><ol>' + references + '</ol></div>';
  }
  function article(topic, group) {
    const selected = topic.variants[view.variant];
    const proof = topic.evidence;
    const contrast = proof.scenario && proof.scenario !== selected.label;
    const extraLinks = links(proof.refs.filter(ref => !selected.refs.includes(ref)));
    const related = byTopic(topic.related);
    const buttons = topic.variants.map((item,i) =>
      '<button type="button" data-policy-case="' + i + '" aria-pressed="' + (i === view.variant) +
      '" aria-controls="pg-answer">' + esc(item.label) + '</button>').join('');
    return '<div class="pg-trail">' + nav(group.id, '← ' + group.label) + nav('home','全部业务') + '</div>' +
      '<article class="pg-article"><header class="pg-paper"><b>海南税贸　/　办前核对单</b>上次查阅资料的日期是 ' + esc(cases.checked) + '</header>' +
      '<div class="pg-intro"><div class="pg-scope">' + esc(topic.scope) + '</div>' +
      '<h1 tabindex="-1" class="pg-question" id="policy-title">' + heading(topic.title) + '</h1>' +
      '<p class="pg-sub">' + esc(topic.lead) + '</p>' +
      '<div class="pg-switch" role="group" aria-label="切换业务情形">' + buttons + '</div>' +
      '<p class="pg-paper">你选的是　' + esc(selected.label) + '</p></div>' +
      '<div class="pg-sheet"><section id="pg-answer" aria-live="polite" aria-atomic="true">' +
      '<div class="pg-which">你选的是 · ' + esc(selected.label) + '</div>' +
      '<h2>' + esc(selected.verdict) + '</h2><p>' + esc(selected.detail) + '</p>' +
      (selected.timing && !selected.timingInText ? '<p class="pg-time">' + esc(selected.timing) + '</p>' : '') +
      '<h3>下一步</h3><p>' + esc(selected.next) + '</p></section>' +
      consultation(selected) +
      '<details class="pg-evidence"><summary>看政策原文和例子 · ' + esc(proof.teaser || '对照例子') + '</summary><div class="pg-sources">' +
      links(selected.refs) + '</div>' + (contrast ? '<p class="pg-contrast">这个例子说的是 · ' + esc(proof.scenario) + '</p>' : '') +
      '<h3>' + esc(proof.label) + '</h3><p>' + esc(proof.text) + '</p>' +
      (extraLinks ? '<div class="pg-sources">' + extraLinks + '</div>' : '') + '<small>上次查阅资料的日期是 ' + esc(cases.checked) +
      '，办理前请再看最新规定。</small></details>' +
      (window.HainanCompanion ? '<button type="button" class="pg-ask" data-policy-ask>问关税小助手 →</button>' :
        '<button type="button" class="pg-ask" data-pg-retry>助手未载入，刷新重试</button>') + paper(selected) + '</div></article>' +
      (related ? '<div class="pg-related"><span>也可以看</span>' + nav(related.id, related.short) + '</div>' : '');
  }
  // On a short first visit the order form and the policy home share the document.
  // Align the collapsed assistant with the greeting, clear of the business links.
  function placeHomeAssistant() {
    const greeting=host.querySelector('.pg-title span');
    if (!greeting || document.body.hasAttribute('data-policy-only'))return;
    const box=greeting.getBoundingClientRect();
    if (box.height)document.body.style.setProperty('--pg-launcher-top',Math.round(box.top+window.scrollY)+'px');
  }
  if (!standalone && host && window.ResizeObserver) {
    const observer=new ResizeObserver(placeHomeAssistant);
    observer.observe(host);
    const bar=document.querySelector('.ship-identity');
    if (bar)observer.observe(bar);
  }
  function paint(next, focus = '') {
    // 复用同一播放按钮与捕获焦点，换页时交还页尾。
    if (replay && host.contains(replay)) records.append(replay);
    view = next;
    host.hidden = !view;
    const header = document.querySelector('[data-policy-entry]');
    const journey = document.querySelector('.voyage-lines [href*="journey"]');
    if (view) {
      const topic = byTopic(view.id);
      const group = byGroup(view.group);
      document.body.dataset.policy = topic ? 'case' : group ? 'list' : 'home';
      document.querySelector('.skip').href = '#policy-title';
      journey?.removeAttribute('aria-current');
      header?.setAttribute('aria-current','page');
      const note = view.missing ? '<p class="pg-status" role="status">没找到对应的情形，请重新选择。</p>' : '';
      host.innerHTML = !cases?.cases?.length ? unavailable() : note +
        (topic ? article(topic,group) : group ? listing(group) : landing());
      if (replay) host.querySelector('[data-home-tools]')?.append(replay);
      if (!topic && !group && !standalone) requestAnimationFrame(placeHomeAssistant);
      document.title = (topic?.short || group?.label || '海南封关，能帮我做什么？') + ' · 海南税贸';
      if (focus) {
        const target = focus === 'case' ? host.querySelector('[data-policy-case][aria-pressed="true"]') : null;
        (target || document.getElementById('policy-title')).focus({preventScroll:true});
        if (!target) {
          document.getElementById('voyage').scrollTop = 0;
          window.scrollTo({top:0,behavior:'instant'});
        }
      }
    } else {
      delete document.body.dataset.policy;
      document.querySelector('.skip').href = '#title';
      header?.removeAttribute('aria-current');
      journey?.setAttribute('aria-current','page');
      document.title = originalTitle;
    }
    window.HainanCompanion?.refresh();
  }
  const originalTitle = document.title;
  function go(id, variant = 0) {
    if (id !== 'home' && !byGroup(id) && !byTopic(id)) return false;
    if (!Number.isInteger(variant) || variant<0 || variant>2) return false;
    const path = url(id, variant);
    if (!standalone) { location.assign(path); return true; }
    const dest = new URL(path, location.href);
    if (dest.href === location.href) return true;
    const same = view?.id === id;
    history.pushState(null, '', dest);
    paint(readRoute(dest), same ? 'case' : 'title');
    return true;
  }
  // 正门有未完业务时，只提供继续入口。到用户选择前不挂载订单表单、写进度或触发核查。
  function welcomeBack() {
    if (!canStart || standalone || !cases?.cases?.length) return false;
    returning = true;
    document.body.dataset.policyOnly = '';
    paint(readRoute(entry), 'title');
    window.Film?.set({step:0,previous:0});
    return true;
  }
  window.HainanPolicyGuide = {standalone, go, welcomeBack, current: () => view && {...view}};
  host.addEventListener('click', e => {
    const link = e.target.closest('[data-policy-to]');
    if (link && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey && e.button === 0 && standalone) {
      if (go(link.dataset.policyTo)) e.preventDefault();
    }
    const option = e.target.closest('[data-policy-case]');
    if (option) go(view.id, Number(option.dataset.policyCase));
    const copyButton = e.target.closest('[data-pg-copy]');
    if (copyButton) copy(copyButton);
    if (e.target.closest('[data-pg-print]')) window.print();
    if (e.target.closest('[data-policy-ask]')) window.HainanCompanion?.open();
    if (e.target.closest('[data-pg-retry]')) location.reload();
  });
  if (standalone) {
    document.body.dataset.policyOnly = '';
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    paint(readRoute(entry));
    window.Film?.set({step:0,previous:0});
    window.addEventListener('popstate', () => paint(readRoute(new URL(location.href)), 'title'));
    return;
  }
  // 空白首页的第二屏仍可直接操作老表单。只有显式的政策链接会独立启动。
  if (!canStart || !cases?.cases?.length) return;
  function leaveHome() {
    if (!view) return;
    paint(null);
  }
  window.addEventListener('hainan:journey-render', () => {
    const story = document.getElementById('story');
    if (!story || story.value.trim() || document.body.dataset.page !== '0') {
      leaveHome();
      return;
    }
    paint(readRoute(entry));
    if (!document.querySelector('dialog[open]')) document.getElementById('policy-title').focus({preventScroll:true});
  }, {once:true});
  window.addEventListener('hainan:journey-render', () => {
    if (document.body.dataset.page !== '0') leaveHome();
  });
  document.getElementById('voyage').addEventListener('focusin', e => {
    if (e.target.closest('#work, .lead-board, #controls, .home-paths')) leaveHome();
  });
  window.addEventListener('hashchange', () => {
    if (location.hash === '#story' || location.hash === '#lead-title') leaveHome();
    else if (!location.hash && !view && document.body.dataset.page === '0') {
      // 同文档锚点后退不重跑首屏脚本。把阅读位置、焦点和助手一起还给首页。
      paint(readRoute(entry), 'title');
    }
  });
})();
