/* Procurement leads on the opening page. Facts come from official notices; each one shows the words it was read from. */
(function (root) {
  'use strict';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const OFFICIAL = /^https:\/\/www\.ccgp\.gov\.cn\/cggg\/(?:zygg|dfgg)\/[a-z]+\/\d{6}\/t\d{8}_\d+\.htm$/;
  const verifiedNotices = new Set([
    'https://www.tzpre.com/index.php/cms/item-view-id-49783.shtml',
    'https://czj.huaian.gov.cn/col/7646_415211/content/17960544/8a4a5393a1a0ba2301a23b3c53fb049d.html'
  ]);
  const safeUrl = url => {
    const raw=String(url??'');
    if (OFFICIAL.test(raw) || verifiedNotices.has(raw)) return raw;
    try {
      const u=new URL(raw);
      if (u.origin==='https://cg.sz-water.com.cn' && /^\/hfcggg\/\d+\.jhtml$/.test(u.pathname)) return raw;
      if (u.origin==='https://ec.jsgx.net' && u.pathname==='/' && u.hash.startsWith('#/purchaseInformationDetails?')) return raw;
    } catch {}
    return '';
  };
  const number = (n, digits) => new Intl.NumberFormat('zh-CN', {maximumFractionDigits: digits}).format(n);

  function money(yuan) {
    if (typeof yuan !== 'number' || !Number.isFinite(yuan)) return '金额见原文';
    return yuan >= 10000 ? number(yuan / 10000, 1) + ' 万元' : number(yuan, 0) + ' 元';
  }

  // Notice times are Beijing time whatever clock the reader's machine keeps.
  function countdown(at, now = Date.now()) {
    const due = Date.parse(String(at || '') + ':00+08:00');
    if (!Number.isFinite(due)) return {open: true, text: '截止时间见原文'};
    const [, month, day, clock] = /^\d{4}-(\d{2})-(\d{2})T(\d{2}:\d{2})$/.exec(at), date = Number(month) + ' 月 ' + Number(day) + ' 日';
    if (due <= now) return {open: false, text: date + '已截止'};
    const today = new Date(now + 8 * 3600000).toISOString().slice(0, 10) === at.slice(0, 10);
    return {open: true, text: today ? '今天 ' + clock + ' 截止' : date + '截止，还有 ' + Math.ceil((due - now) / 86400000) + ' 天'};
  }

  /* Open notices a reader can take into a calculation come first, in the order the snapshot lists them. */
  function pick(leads, now = Date.now(), limit = 3) {
    return (Array.isArray(leads) ? leads : []).filter(l => available(l, now) && !/牛肉|椰子水/.test(l.title || '')).slice(0, limit);
  }
  function available(lead, now) {
    return Boolean(lead?.scenario && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(lead.deadline?.at || '') &&
      !['cancelled','terminated','closed','awarded'].includes(lead.status) && countdown(lead.deadline.at, now).open);
  }

  // A card has room for one clause: the one that most changes the decision.
  const chips = lead => ['import', 'sme', 'nongmo'].map(kind => (lead.clauses || []).find(c => c.kind === kind)).filter(Boolean).slice(0, 1)
    .map(c => '<span class="lead-chip" data-kind="' + esc(c.kind) + '">' + esc(c.label) + '</span>').join('');

  function cardHtml(lead, now = Date.now()) {
    const due = countdown(lead.deadline?.at, now);
    const hasBudget = Number.isFinite(lead.budget?.yuan);
    return '<article class="lead-card" data-open="' + due.open + '">' +
      '<h3>' + esc(lead.product || lead.title) + '</h3>' +
      '<p class="lead-buyer">' + esc(lead.buyer || '') + '</p>' +
      '<p class="lead-facts"><span class="lead-sum' + (hasBudget ? '' : ' lead-unpriced') + '">' +
      (hasBudget ? '预算 ' + esc(money(lead.budget.yuan)) : '预算金额见原文') + '</span><span>' + esc(due.text) + '</span></p>' +
      '<div class="lead-foot"><p class="lead-chips"><span class="lead-chip lead-call" data-call="' + esc(lead.advice?.call) + '">' + esc(lead.advice?.label) + '</span>' + chips(lead) + '</p>' +
      '<p class="lead-actions">' + (available(lead,now) ? '<button type="button" data-lead-use="' + esc(lead.id) + '">带入测算</button>' : '') +
      '<button type="button" data-lead-show="' + esc(lead.id) + '">看原文摘录</button></p></div></article>';
  }

  const quoted = (label, quote) => '<li><span>' + esc(label) + '</span><q>' + esc(quote) + '</q></li>';

  function detailHtml(lead, now = Date.now()) {
    const url = safeUrl(lead.url), due = countdown(lead.deadline?.at, now);
    const facts = [lead.budget && quoted('预算 ' + money(lead.budget.yuan), lead.budget.quote),
      lead.deadline && quoted(due.text, lead.deadline.quote),
      ...(lead.clauses || []).map(c => quoted(c.label, c.quote)), ...(lead.reading || []).map(r => quoted(r.point, r.quote))].filter(Boolean).join('');
    return '<article class="lead-detail" id="lead-' + esc(lead.id) + '">' +
      '<h3>' + esc(lead.title) + '</h3>' +
      '<p class="lead-meta">' + esc(lead.buyer) + (lead.published ? ' · ' + esc(lead.published) + ' 发布' : '') + '</p>' +
      '<p class="lead-why"><strong>' + esc(lead.advice?.label) + '</strong>　' + esc(lead.advice?.why) + '</p>' +
      '<ul class="lead-quotes">' + facts + '</ul>' +
      '<p class="lead-trace">' + esc(lead.source) + ' · ' + esc(String(lead.fetchedAt || '').slice(0, 16).replace('T', ' ')) + ' 读取 · ' + esc(lead.method) +
      (lead.digest ? ' · 页面指纹 ' + esc(String(lead.digest).slice(0, 12)) : '') + '</p>' +
      '<p class="lead-actions">' + (available(lead,now) ? '<button type="button" data-lead-use="' + esc(lead.id) + '">带入测算</button>' : '') +
      (url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">打开公告原文 ↗</a>' : '') + '</p></article>';
  }

  function headHtml(book) {
    const day = String(book.checkedAt || '').slice(5, 10).split('-').map(Number);
    return '<h2 id="lead-title">这单走海南</h2>' +
      '<p class="lead-meta">' + esc(book.source) + '正在招标的项目' + (day.length === 2 ? '，' + esc(day[0] + ' 月 ' + day[1] + ' 日') + '读取原文' : '') +
      '。点一笔，算算走海南划不划算。</p>';
  }

  let pending = null, extra = [];
  function load() {
    if (!pending) pending = fetch('api/leads', {signal: AbortSignal.timeout(12000)}).then(r => r.ok ? r.json() : Promise.reject(new Error('leads')))
      .catch(error => { pending = null; throw error; });
    return pending;
  }

  function dialogFor(doc) {
    let dialog = doc.getElementById('lead-dialog');
    if (!dialog) {
      dialog = doc.createElement('dialog');
      dialog.id = 'lead-dialog';
      dialog.setAttribute('aria-labelledby', 'lead-dialog-title');
      doc.body.append(dialog);
      dialog.addEventListener('click', event => {
        if (event.target.closest('[data-lead-close]')) dialog.close();
        else if (event.target === dialog) {
          const box = dialog.getBoundingClientRect();
          if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
        }
      });
    }
    return dialog;
  }

  function mount(host, state, save) {
    root.HainanOpportunity?.mount(host, state, save);
    const voyage = host.closest('#voyage');
    voyage?.querySelector(':scope > .lead-board')?.remove();
    if (state.step !== 0 || !host.querySelector('#story')) return;
    const doc = host.ownerDocument, board = doc.createElement('aside');
    board.className = 'lead-board';
    board.setAttribute('aria-labelledby', 'lead-title');
    if (voyage?.querySelector('#controls')) voyage.querySelector('#controls').after(board);
    else host.append(board);
    load().then(book => {
      if (!board.isConnected) return;
      const all = () => [...extra, ...book.leads], find = id => all().find(l => l.id === id);
      const shown = pick(book.leads);
      board.innerHTML = headHtml(book) +
        '<div class="lead-list">' + shown.map(l => cardHtml(l)).join('') + '</div>' +
        '<p class="lead-actions"><button type="button" data-lead-all>按我的产品找 · 全部 ' + book.leads.length + ' 条</button></p>' +
        '<p class="lead-status" role="status" aria-live="polite"></p>';
      const use = id => {
        const lead = find(id), story = host.querySelector('#story');
        if (!available(lead) || !story) return;
        root.HainanOpportunity?.select(lead);
        story.value = lead.scenario;
        story.dispatchEvent(new Event('input', {bubbles: true}));
        dialogFor(doc).close();
        board.querySelector('.lead-status').textContent = '已带入业务描述，可以开始测算。';
        story.focus({preventScroll: true});
        const bounds = story.getBoundingClientRect();
        if (bounds.top < 0 || bounds.bottom > root.innerHeight) story.scrollIntoView({block:'center',behavior:'instant'});
      };
      const open = focusId => {
        const dialog = dialogFor(doc);
        if (!dialog.querySelector('.lead-scroll')) {
          dialog.insertAdjacentHTML('afterbegin','<header><h2 id="lead-dialog-title">采购公告</h2><button type="button" data-lead-close aria-label="关闭" autofocus>关闭</button></header><div class="lead-scroll"></div>');
        }
        const scroller = dialog.querySelector('.lead-scroll');
        scroller.innerHTML =
          '<p class="lead-meta">查看采购人写的范围、截止时间和条件，再决定是否跟进。</p>' +
          '<form class="lead-reader"><label for="lead-url">现场读一条：贴入中国政府采购网的公告链接</label>' +
          '<div><input id="lead-url" type="url" inputmode="url" placeholder="https://www.ccgp.gov.cn/cggg/…" required><button type="submit">读取原文</button></div>' +
          '<p class="lead-status" role="status" aria-live="polite"></p></form>' +
          '<label class="lead-filter">找相关采购<input type="search" placeholder="输入产品、规格或采购地" data-lead-filter></label>' +
          '<div class="lead-details">' + all().map(l => detailHtml(l)).join('') + '</div>';
        dialog.querySelector('[data-lead-filter]').oninput=event=>{
          const words=event.target.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
          const matches=all().filter(l=>words.every(w=>[l.product,l.title,l.buyer,l.region,l.requirement,l.quantity].join(' ').toLowerCase().includes(w)));
          dialog.querySelector('.lead-details').innerHTML=matches.map(l=>detailHtml(l)).join('') || '<p>当前收录的采购中没有找到，可以回首页直接测算自己的产品。</p>';
        };
        if (!dialog.open) dialog.showModal();
        const target = focusId && dialog.querySelector('#lead-' + CSS.escape(focusId));
        scroller.scrollTop = target ? scroller.scrollTop + target.getBoundingClientRect().top - scroller.getBoundingClientRect().top : 0;
        dialog.onclick = event => { const b = event.target.closest('[data-lead-use]'); if (b) use(b.dataset.leadUse); };
        dialog.querySelector('form').onsubmit = async event => {
          event.preventDefault();
          const note = dialog.querySelector('.lead-reader .lead-status'), url = dialog.querySelector('#lead-url').value.trim();
          note.textContent = '正在读取官方页面…';
          try {
            const response = await fetch('api/leads/read?url=' + encodeURIComponent(url), {signal: AbortSignal.timeout(30000)});
            const data = await response.json().catch(() => ({}));
            if (!response.ok || !data.lead) throw new Error(data.error || '没有读到这条公告。');
            extra = [data.lead, ...extra.filter(l => l.id !== data.lead.id)];
            if (dialog.open && board.isConnected && note.isConnected) open(data.lead.id);
          } catch (error) {
            note.textContent = error.name === 'TimeoutError' ? '官方页面响应太慢，稍后再试。' : (error.message || '没有读到这条公告。');
          }
        };
      };
      board.addEventListener('click', event => {
        const b = event.target.closest('button');
        if (!b) return;
        if (b.dataset.leadUse) use(b.dataset.leadUse);
        else if (b.dataset.leadShow) open(b.dataset.leadShow);
        else if ('leadAll' in b.dataset) open('');
      });
    }).catch(() => board.remove());
  }

  const api = {money, countdown, safeUrl, pick, cardHtml, detailHtml, headHtml, mount};
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.HainanLeads = api;
})(typeof globalThis === 'object' ? globalThis : this);
