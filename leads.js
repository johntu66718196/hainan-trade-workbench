/* Procurement leads on the opening page. Facts come from official notices; each one shows the words it was read from. */
(function (root) {
  'use strict';
  const procurement = root.HainanOpportunity || (typeof module === 'object' && module.exports ? require('./opportunity.js') : null);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const OFFICIAL = /^https:\/\/www\.ccgp\.gov\.cn\/cggg\/(?:zygg|dfgg)\/[a-z]+\/\d{6}\/t\d{8}_\d+\.htm$/;
  const verifiedNotices = new Set([
    'https://ggzyfw.beijing.gov.cn/jyxxcggg/20261203/5810228.html',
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
    return yuan >= 10000 && yuan % 1000 === 0 ? number(yuan / 10000, 1) + ' 万元' : number(yuan, 2) + ' 元';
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
  const priorRegistration = lead => lead.advice?.label === '已领文件才可跟进';
  function pick(leads, now = Date.now(), limit = 3) {
    return (Array.isArray(leads) ? leads : []).filter(l => available(l, now) && !priorRegistration(l) && !/牛肉|椰子水/.test(l.title || '')).slice(0, limit);
  }
  function listed(lead, now) {
    return Boolean(safeUrl(lead?.url) && lead.buyer && !lead.demo && Number.isFinite(lead.budget?.yuan) &&
      lead.budget.yuan > 0 && lead.budget.quote?.trim() && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(lead.deadline?.at || '') &&
      !['cancelled','terminated','closed','awarded'].includes(lead.status) && countdown(lead.deadline.at, now).open);
  }
  function available(lead, now) {
    return Boolean(lead?.scenario && listed(lead, now));
  }

  function amountText(budget) {
    return (budget.label || '预算') + ' ' + money(budget.yuan);
  }

  // A card has room for one clause: the one that most changes the decision.
  const chips = lead => ['import', 'sme', 'nongmo'].map(kind => (lead.clauses || []).find(c => c.kind === kind)).filter(Boolean).slice(0, 1)
    .map(c => '<span class="lead-chip" data-kind="' + esc(c.kind) + '">' + esc(c.label) + '</span>').join('');

  const routeModel = () => root.HainanProcurementRoute;
  const routeFor = id => journey && id ? (routeModel()?.read(journey,id) || {}) : {};
  const routeButton = lead => compareLink(lead);
  function routeVerdict(model,trial) {
    if (trial.state==='saving' || trial.state==='extra') return (trial.state==='saving'?'经海南预计省 ':'直达预计省 ')+model.money(Math.abs(trial.deltaCents));
    if (trial.state==='even') return '两条路线预计一样贵';
    return trial.state==='invalid'?'请核对录入的费用':'待补费用';
  }
  function routeField(row) {
    return '<label>'+esc(row.label)+'<span><input type="number" min="0" max="1000000000000" step="0.01" inputmode="decimal" '+
      'data-route-fee="'+esc(row.key)+'" value="'+esc(row.raw)+'"> 元</span></label>';
  }
  function routeEditor(lead) {
    const model=routeModel();
    if (!lead.routePreview || !model) return '';
    const trial=model.evaluate(lead,routeFor(lead.id));
    return '<details class="lead-route-editor"><summary>调整本单路线费用</summary>'+
      '<p>'+esc(trial.scope)+'</p>'+
      (trial.assumptions.length?'<ul class="route-assumptions">'+trial.assumptions.map(text=>'<li>'+esc(text)+'</li>').join('')+'</ul>':'')+
      '<fieldset><legend>直接交付</legend>'+trial.rows.filter(row=>row.side==='direct').map(routeField).join('')+
        '<label>预计减免的依据或条件<input type="text" data-route-fee="savingBasis" maxlength="400" value="'+esc(trial.savingBasis||'')+'" placeholder="填了减免金额时，请写明适用条件"></label></fieldset>'+
      '<fieldset><legend>经海南交付</legend>'+trial.rows.filter(row=>row.side==='hainan').map(routeField).join('')+'</fieldset>'+
      '<p class="route-edit-status" role="status"></p>'+
      '<p class="lead-actions"><button type="button" data-route-reset>恢复本单示例</button><button type="button" data-route-export>导出路线试算</button><button type="button" data-ask-route>问小助手怎么算</button></p></details>';
  }

  function routeScene(lead) {
    const model=routeModel(),trial=model.evaluate(lead,routeFor(lead.id));
    const lane=(label,side,places,total)=>'<section class="route-lane" data-route-lane="'+side+'"><p><span>'+label+'</span><b data-lane-total="'+side+'">'+esc(model.money(total))+'</b></p>'+
      '<div class="route-path"><i class="route-marker" aria-hidden="true"></i><ol>'+places.map(place=>'<li><span>'+esc(place)+'</span></li>').join('')+'</ol></div></section>';
    const existing=root.HainanProcurementEntry?.existing?.(lead.id);
    return '<article class="lead-detail route-scene" id="lead-'+esc(lead.id)+'">'+
      '<p class="route-customer">'+esc(lead.buyer)+'</p><h3>'+esc(lead.product || lead.title)+'</h3><p class="route-public">公告'+esc(amountText(lead.budget))+' · '+esc(countdown(lead.deadline.at).text)+'</p>'+
      '<div class="route-map" aria-label="比较两条交付路线">'+lane('直达交付','direct',[trial.origin,trial.destination],trial.directCents)+
      lane('经海南交付','hainan',[trial.origin,trial.via,trial.destination],trial.hainanCents)+'</div>'+
      '<div class="scene-result"><span>情景试算</span><strong data-scene-verdict>'+esc(routeVerdict(model,trial))+'</strong></div>'+
      '<p class="scene-assumption" data-scene-assumption></p><p class="scene-actions"><button type="button" data-route-company>'+
      (existing?'继续这单测算':'用我公司的实际情况测算')+' →</button><button type="button" data-ask-route>问关税小助手</button></p>'+
      routeEditor(lead)+'</article>';
  }

  function compareLink(lead, home = false) {
    if (!lead.routePreview) return '';
    const anchor = home ? ' id="bid-' + esc(lead.id) + '"' : '';
    return '<a class="lead-compare-link" data-compare-lead="' + esc(lead.id) + '"' + anchor +
      ' href="compare.html?lead=' + encodeURIComponent(lead.id) + '">比较路线 <span aria-hidden="true">↗</span></a>';
  }

  function cardHtml(lead, now = Date.now(), compact = false) {
    const due = countdown(lead.deadline?.at, now);
    if (!(lead.budget?.yuan > 0)) return '';
    if (compact) return '<article class="lead-card lead-card-secondary" data-open="'+due.open+'"><h3><button type="button" data-lead-detail="'+esc(lead.id)+'">'+esc(lead.product||lead.title)+'</button></h3>'+
      '<span class="lead-sum">'+esc(amountText(lead.budget))+'</span>'+compareLink(lead,true)+
      '<details class="lead-secondary-more"><summary>项目入口</summary><p class="lead-actions">'+noticeButton(lead)+(lead.supply?.length?supplyButton(lead):'')+quoteButton(lead)+'</p></details></article>';
    return '<article class="lead-card lead-featured" data-open="' + due.open + '">' +
      '<h3>' + esc(lead.product || lead.title) + '</h3>' +
      '<p class="lead-buyer">采购人 · ' + esc(lead.buyer || '') + '</p>' +
      '<p class="lead-facts"><span class="lead-sum">' + esc('公告'+amountText(lead.budget)) + '</span><span>' + esc(due.text) + '</span></p>' +
      compareLink(lead,true) + '<div class="lead-foot"><p class="lead-chips"><span class="lead-chip lead-call" data-call="' + esc(lead.advice?.call) + '">' + esc(lead.advice?.label) + '</span>' + chips(lead) + '</p>' +
      '<p class="lead-actions">' + noticeButton(lead) + (lead.supply?.length ? supplyButton(lead) : '') + quoteButton(lead) + '</p></div></article>';
  }

  const noticeButton = lead => '<button type="button" data-lead-detail="' + esc(lead.id) + '">招标详情</button>';
  const supplyButton = lead => '<button type="button" data-lead-supply="' + esc(lead.id) + '" data-lead-show="' + esc(lead.id) + '">看厂家与物流</button>';
  const quoteButton = lead => '<button type="button" data-lead-quote="' + esc(lead.id) + '">算这单毛利</button>';
  const quoted = (label, quote) => '<li><span>' + esc(label) + '</span><q>' + esc(quote) + '</q></li>';

  function indexItem(lead) {
    return '<article class="lead-index-item"><h3><button type="button" data-lead-detail="' + esc(lead.id) + '">' + esc(lead.title) + '</button></h3>' +
      '<p class="lead-meta">' + esc('采购人 · '+lead.buyer) + ' · ' + esc(countdown(lead.deadline.at).text) + '</p>' +
      '<p class="lead-actions"><strong>' + esc('公告'+amountText(lead.budget)) + '</strong>' +
      (priorRegistration(lead) ? '<span class="lead-chip lead-enrollment">'+esc(lead.advice.label)+'</span>' : '') + '</p>' + compareLink(lead) + '</article>';
  }

  function detailHtml(lead, now = Date.now(), supply = false) {
    const url = safeUrl(lead.url), due = countdown(lead.deadline?.at, now);
    const bidFacts = [['采购范围',lead.quantity || lead.product],['投标前要核对',lead.requirement],['交货时间',lead.delivery],['送到哪里',lead.destination]].filter(([,value]) => value);
    const requirements = bidFacts.map(([label,value]) => '<dt>'+esc(label)+'</dt><dd>'+esc(value)+'</dd>').join('');
    const facts = [lead.budget && quoted(amountText(lead.budget), [lead.budget.column, lead.budget.quote].filter(Boolean).join(' ')),
      lead.deadline && quoted(due.text, lead.deadline.quote),
      ...(lead.clauses || []).map(c => quoted(c.label, c.quote)), ...(lead.reading || []).map(r => quoted(r.point, r.quote))].filter(Boolean).join('');
    return '<article class="lead-detail" id="lead-' + esc(lead.id) + '">' +
      '<div class="lead-project-heading"><h3>' + esc(lead.title) + '</h3><button type="button" data-ask-procurement>问关税小助手</button></div>' +
      '<p class="lead-meta">' + esc(lead.buyer) + (lead.published ? ' · ' + esc(lead.published) + ' 发布' : '') + '</p>' +
      (supply && procurement ? '<section class="lead-sourcing">' +
        '<p class="lead-meta">本单公开资料尚未收录厂家货价或到仓运价。</p>' + procurement.supplyHtml(lead) +
        '<label>准备询价内容<select data-lead-recipient><option value="supplier">发给厂家</option><option value="freight">发给货代</option></select></label>' +
        '<textarea readonly rows="5" aria-label="本项目询价内容">' + esc(procurement.enquiry({lead,checks:{}},'supplier')) + '</textarea>' +
        '<p class="lead-actions"><button type="button" data-lead-copy>复制询价内容</button></p><p class="lead-status" role="status"></p></section>' :
      compareLink(lead) + '<p class="lead-why"><strong>' + esc(lead.advice?.label) + '</strong>　' + esc(lead.advice?.why) + '</p>' +
      (requirements ? '<dl class="lead-requirements">' + requirements + '</dl>' : '') +
      '<ul class="lead-quotes">' + facts + '</ul>' +
      '<p class="lead-trace">' + esc(lead.source) + ' · ' + esc(String(lead.fetchedAt || '').slice(0, 10)) + ' 核对</p>') +
      '<p class="lead-actions">' + (supply ? noticeButton(lead) : (procurement ? supplyButton(lead) : '')) +
      (supply && lead.routePreview ? routeButton(lead) : '') + quoteButton(lead) + (available(lead,now) ? '<button type="button" data-lead-use="' + esc(lead.id) + '">带入测算</button>' : '') +
      (!supply && url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">打开招标原文 ↗</a>' : '') + '</p></article>';
  }

  function headHtml(book, count = 0) {
    const day = String(book.checkedAt || '').slice(5, 10).split('-').map(Number);
    return '<div class="lead-board-head"><h2 id="lead-title">正在招标的订单</h2>' +
      '<button type="button" data-lead-all>查看全部招标（' + count + '）</button></div>' +
      '<p class="lead-meta lead-source">' + esc(book.source) + (day.length === 2 ? ' · ' + esc(day[0] + ' 月 ' + day[1] + ' 日') + '读取原文' : '') +
      '</p><a class="lead-own-shortcut" href="#story">算我自己的单 ↓</a>';
  }

  function quickQuoteHtml(lead,quote) {
    const rows=[['revenue','准备向采购人报多少（不含税）'],['cost','这批货的全部供货成本'],['freight','还要另付的运费']];
    const fields=rows.map(([key,label])=>{
      const included=key==='freight' && quote.included==='yes';
      return '<label>'+label+'<span><input type="number" step="0.01" min="0" max="1000000000000" inputmode="decimal" data-quick-quote="'+key+'" value="'+
        esc(included?'0':quote[key]??'')+'"'+(included?' disabled':'')+'> 元</span></label>';
    }).join('');
    return '<article class="lead-detail" id="lead-'+esc(lead.id)+'"><div class="lead-project-heading"><h3>'+esc(lead.title)+
      '</h3><button type="button" data-ask-procurement>问关税小助手</button></div><p class="lead-meta">'+esc(lead.buyer)+' · '+esc(amountText(lead.budget))+'</p>'+
      '<div class="lead-quick-quote"><p>按同一批货填人民币。供货成本包括采购、加工和实际承担的税费，另付的运费只扣一次。</p>'+
      procurement.bidScopeField(lead,quote,'data-quick-quote')+fields+'<p class="bid-ceiling-message" role="status" hidden></p><output aria-live="polite"></output></div><p class="lead-actions">'+supplyButton(lead)+(lead.routePreview?routeButton(lead):'')+
      (available(lead)?'<button type="button" data-lead-use="'+esc(lead.id)+'">继续测算关税与路线</button>':'')+'</p></article>';
  }

  let pending = null, extra = [], catalog = [], journey = null;
  const projectList = () => [...new Map([...catalog, ...extra].filter(l => listed(l, Date.now())).map(l => [l.id,l])).values()];
  const currentProject = () => root.document?.querySelector('#lead-dialog[open] [data-current-project]')?.dataset.currentProject || null;
  const quoteFor = id => journey && id ? procurement.quoteFor(journey,id) : {};
  function questionQuote(id) {
    const source=quoteFor(id);
    const selected={};
    for (const key of ['revenue','cost','freight','target']) {
      if (/^\d+(?:\.\d{1,2})?$/.test(String(source[key]??'')) && Number(source[key])<=1e12) selected[key]=source[key];
    }
    if (source.included==='yes') selected.freight='0';
    if (source.bidScope==='partial') selected.bidScope='partial';
    return selected;
  }
  function load() {
    if (!pending) pending = fetch('api/leads', {signal: AbortSignal.timeout(12000)}).then(r => r.ok ? r.json() : Promise.reject(new Error('leads')))
      .then(book=>{catalog=book.leads;return book;})
      .catch(error => { pending = null; throw error; });
    return pending;
  }

  async function getProject(id) {
    if (!id) return null;
    await load();
    return projectList().find(lead => lead.id === id) || null;
  }

  async function savedBidBudget(saved) {
    const old=saved?.budget;
    if (!old || old.kind || saved.userProvided || !safeUrl(saved.url) || !/限价|控制价/.test([old.label,old.column].join(' '))) return null;
    const book=await load().catch(()=>null);
    const live=book?.leads?.find(lead=>lead.id===saved.id && lead.url===saved.url);
    const budget=live?.budget;
    return budget?.kind==='ceiling' && budget.scope==='wholeBid' && budget.currency==='CNY' &&
      budget.yuan===old.yuan && budget.quote===old.quote && budget.column===old.column
      ? {...budget} : null;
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
    journey=state;
    root.HainanOpportunity?.mount(host, state, save);
    const voyage = host.closest('#voyage');
    voyage?.querySelector(':scope > .lead-board')?.remove();
    if (state.step !== 0 || !host.querySelector('#story')) return;
    const doc = host.ownerDocument, board = doc.createElement('aside');
    board.className = 'lead-board';
    board.setAttribute('aria-labelledby', 'lead-title');
    board.innerHTML='<div class="lead-board-head"><h2 id="lead-title">正在招标的订单</h2></div><p class="lead-meta" role="status">正在读取采购公告…</p><a class="lead-own-shortcut" href="#story">算我自己的单 ↓</a>';
    if (voyage) host.before(board);
    else host.append(board);
    const ownShortcut = () => { if (journey?.assessLeadId) for (const link of board.querySelectorAll('.lead-own-shortcut')) link.href = './?journey=new#story'; };
    ownShortcut();
    load().then(book => {
      if (!board.isConnected) return;
      const all = projectList;
      const find = id => all().find(l => l.id === id);
      const shown = pick(book.leads);
      board.innerHTML = headHtml(book, all().length) +
        '<div class="lead-list">' + (shown.map((l,i) => cardHtml(l,Date.now(),i>0)).join('') || '<p>目前没有可带入测算的在招项目。你可以填写自己的业务。</p>') + '</div>' +
        '<p class="lead-status" role="status" aria-live="polite"></p>';
      ownShortcut();
      const use = id => {
        if (find(id)) root.location.assign('./?assessLead=' + encodeURIComponent(id) + '#story');
      };
      const dialog = dialogFor(doc);
      if (!dialog.querySelector('.lead-scroll')) {
        dialog.insertAdjacentHTML('afterbegin',
          '<header><h2 id="lead-dialog-title" tabindex="-1"></h2><span class="lead-dialog-navigation"></span>' +
          '<button type="button" data-lead-close aria-label="关闭" autofocus>关闭</button></header><div class="lead-scroll"></div>');
      }
      const scroller = dialog.querySelector('.lead-scroll');
      const title = dialog.querySelector('#lead-dialog-title');
      const navigation = dialog.querySelector('.lead-dialog-navigation');
      let listState = null,routeOrigin = null;

      function present() {
        if (!dialog.open) dialog.showModal();
        title.focus({preventScroll:true});
        scroller.scrollTop = 0;
      }

      function updateRoute(lead) {
        const editor=scroller.querySelector('.lead-route-editor');
        if (!editor) return;
        const trial=routeModel().evaluate(lead,routeFor(lead.id));
        const scene=editor.closest('.route-scene');
        if (scene) {
          const source=trial.rows.some(row=>row.source==='user')?'部分费用按你本单所填':'费用为可替换的示例';
          const tax=trial.conditional?'税费差须满足条件：'+(trial.savingBasis||'尚待填写'):'本次未计税惠';
          scene.querySelector('[data-scene-verdict]').textContent=routeVerdict(routeModel(),trial);
          scene.querySelector('[data-lane-total="direct"]').textContent=routeModel().money(trial.directCents);
          scene.querySelector('[data-lane-total="hainan"]').textContent=routeModel().money(trial.hainanCents);
          scene.querySelector('[data-scene-assumption]').textContent=[lead.routePreview.shortAssumption||trial.assumptions[0],source,tax].filter(Boolean).join('。')+'。';
        }
        const basis=editor.querySelector('[data-route-fee="savingBasis"]');
        if (basis!==doc.activeElement) basis.value=trial.savingBasis;
        editor.querySelector('.route-edit-status').textContent=trial.message;
      }

      function renderList() {
        const input = scroller.querySelector('[data-lead-filter]');
        const words = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
        const results = all().filter(lead => {
          const text = [lead.title,lead.product,lead.buyer,lead.region,lead.requirement,lead.quantity,lead.destination].join(' ').toLowerCase();
          return words.every(word => text.includes(word));
        });
        scroller.querySelector('.lead-index').innerHTML = results.map(indexItem).join('');
        scroller.querySelector('.lead-result-count').textContent = results.length ? '共 ' + results.length + ' 条' : '没有找到匹配的招标，换个产品名或采购地试试。';
      }

      function openList(restore = false) {
        dialog.classList.remove('lead-route-mode');routeOrigin=null;
        title.textContent = '全部招标';
        navigation.replaceChildren();
        scroller.innerHTML =
          '<label class="lead-filter">搜索招标<input type="search" placeholder="产品、采购人或采购地" data-lead-filter></label>' +
          '<p class="lead-result-count" role="status"></p><div class="lead-index"></div>' +
          '<details class="lead-import"><summary>从公告链接查询</summary>' +
          '<form class="lead-reader"><label for="lead-url">中国政府采购网的公告链接</label>' +
          '<div><input id="lead-url" type="url" inputmode="url" placeholder="https://www.ccgp.gov.cn/cggg/…" required><button type="submit">读取原文</button></div>' +
          '<p class="lead-status" role="status" aria-live="polite"></p></form></details>';
        if (restore && listState) scroller.querySelector('[data-lead-filter]').value = listState.query;
        else listState = null;
        renderList();
        present();
        if (restore && listState) {
          scroller.scrollTop = listState.scroll;
          const key=listState.view==='route'?'data-lead-route':'data-lead-detail';
          const trigger = [...scroller.querySelectorAll('['+key+']')].find(b => b.getAttribute(key) === listState.id);
          (trigger || scroller.querySelector('[data-lead-filter]')).focus({preventScroll:true});
        }
      }

      function openProject(id, view = 'notice') {
        const lead = find(id);
        if (!lead) { openList(); return; }
        const filter = scroller.querySelector('[data-lead-filter]');
        if (filter && dialog.open) listState = {query:filter.value, scroll:scroller.scrollTop, id, view};
        if (view==='route') {
          if (!lead.routePreview || !routeModel()) return;
          routeOrigin=dialog.open ? {view:filter?'list':scroller.querySelector('[data-project-view]')?.dataset.projectView || 'notice',scroll:scroller.scrollTop} : {view:'home'};
        } else routeOrigin=null;
        dialog.classList.toggle('lead-route-mode',view==='route');
        title.textContent = view==='route'?'比较路线':view==='quote' ? '算这单毛利' : view==='supply' ? '厂家与物流' : '招标详情';
        navigation.innerHTML = listState
          ? '<button type="button" data-lead-back>返回招标列表</button>'
          : '<button type="button" data-lead-index>查看全部招标</button>';
        if (view==='route') {
          const back={list:'返回招标列表',home:'返回首页',notice:'返回招标详情',quote:'返回毛利试算',supply:'返回厂家与物流'};
          navigation.innerHTML='<button type="button" data-route-exit>← '+esc(back[routeOrigin.view]||'返回')+'</button>';
        }
        scroller.innerHTML = view==='route'?routeScene(lead):view==='quote' ? quickQuoteHtml(lead,quoteFor(id)) : detailHtml(lead, Date.now(), view==='supply');
        const article=scroller.querySelector('.lead-detail');
        article.dataset.currentProject=id;article.dataset.projectView=view;
        if (view==='quote') updateQuote();
        const editor=scroller.querySelector('.lead-route-editor');
        if (editor) updateRoute(lead);
        present();
      }
      function exitRoute() {
        const from=routeOrigin,id=currentProject();
        if (!from || from.view==='home') {dialog.close();return;}
        if (from.view==='list') {openList(true);return;}
        openProject(id,from.view);
        scroller.scrollTop=from.scroll;
        scroller.querySelector('[data-lead-route]')?.focus({preventScroll:true});
      }
      dialog.oncancel=event=>{
        if (dialog.classList.contains('lead-route-mode')) {event.preventDefault();exitRoute();}
      };
      dialog.onclose=()=>{if(!dialog.open){dialog.classList.remove('lead-route-mode');routeOrigin=null;}};

      dialog.oninput = event => {
        if (event.target.matches('[data-lead-filter]')) renderList();
        const fee=event.target.dataset.routeFee;
        if (fee) {
          const lead=find(currentProject());
          if (lead?.routePreview) {
            routeModel().setValue(state,lead.id,fee,event.target.validity.badInput ? '' : event.target.value);
            save?.();updateRoute(lead);
          }
          return;
        }
        const key=event.target.dataset.quickQuote;
        if (['revenue','cost','freight','bidScope'].includes(key) && currentProject()) {
          procurement.setQuoteValue(state,currentProject(),key,event.target.value);
          save?.();
          updateQuote();
        }
      };
      function updateQuote() {
        const panel=scroller.querySelector('.lead-quick-quote');
        if (!panel) return;
        const id=panel.closest('[data-current-project]').dataset.currentProject;
        const quote=quoteFor(id), formValid=!panel.querySelector('input:invalid');
        const result=procurement.evaluateQuote({...quote,freight:quote.included==='yes'?0:quote.freight});
        const revenueInput=panel.querySelector('[data-quick-quote="revenue"]');
        procurement.showBidCheck(panel.querySelector('.bid-ceiling-message'),revenueInput.validity.valid ? procurement.checkBidCeiling(find(id),quote) : null);
        panel.querySelector('output').textContent=!formValid?'请核对标出的金额，最多填两位小数。':result.profit===null?'填好三笔金额，就能看到这单的预计毛利。':
          (result.profit<0?'这单预计亏 ':'这单预计毛利 ') + number(Math.abs(result.profit),2) + ' 元';
      }
      dialog.onchange = event => {
        if (!event.target.matches('[data-lead-recipient]')) return;
        const article = event.target.closest('.lead-detail'), lead = find(article.id.slice(5));
        if (!lead) { openList(); return; }
        article.querySelector('textarea').value = procurement.enquiry({lead,checks:{}},event.target.value);
        article.querySelector('.lead-status').textContent = '';
      };
      dialog.onclick = async event => {
        const link=event.target.closest('a[data-compare-lead]');
        if (link) {
          const url=new URL(link.href);
          const filter=scroller.querySelector('[data-lead-filter]');
          const view=scroller.querySelector('[data-project-view]')?.dataset.projectView;
          url.searchParams.set('from',filter?'list':view || 'notice');
          const query=filter?.value || listState?.query;
          if(query) url.searchParams.set('q',query);
          link.href=url.href;
          return;
        }
        const b = event.target.closest('button');
        if (!b) return;
        if (b.hasAttribute('data-route-exit')) {exitRoute();return;}
        if (b.hasAttribute('data-route-company')) {
          const leadId=currentProject();
          if (!leadId) return;
          dialog.close();
          use(leadId);
          return;
        }
        if (b.hasAttribute('data-lead-back')) { openList(true); return; }
        if (b.hasAttribute('data-lead-index')) { openList(); return; }
        if (b.dataset.leadDetail) { openProject(b.dataset.leadDetail); return; }
        if (b.dataset.leadSupply) { openProject(b.dataset.leadSupply,'supply'); return; }
        if (b.dataset.leadQuote) { openProject(b.dataset.leadQuote,'quote'); return; }
        if (b.dataset.leadRoute) {openProject(b.dataset.leadRoute,'route');return;}
        if (b.hasAttribute('data-route-export')) {
          const lead=find(currentProject());
          if (!lead) return;
          const text=routeModel().exportText(lead,routeFor(lead.id));
          const url=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));
          const link=doc.createElement('a');
          link.href=url;link.download=(lead.title||lead.product).replace(/[\\/:*?"<>|]/g,'-').slice(0,100)+'-路线试算.txt';
          b.parentElement.append(link);link.click();link.remove();root.setTimeout(()=>URL.revokeObjectURL(url),1000);
          return;
        }
        if (b.hasAttribute('data-route-reset')) {
          const lead=find(currentProject());
          if (!lead) return;
          routeModel().reset(state,lead.id);save?.();
          const editor=scroller.querySelector('.lead-route-editor');
          const trial=routeModel().evaluate(lead,routeFor(lead.id));
          for (const row of trial.rows) editor.querySelector('[data-route-fee="'+row.key+'"]').value=row.raw??'';
          editor.querySelector('[data-route-fee="savingBasis"]').value=trial.savingBasis||'';
          updateRoute(lead);return;
        }
        if (b.hasAttribute('data-ask-procurement') || b.hasAttribute('data-ask-route')) {
          const leadId=currentProject();
          if (!leadId) return;
          const question=b.hasAttribute('data-ask-route')?'这单走海南省多少？两条路线各怎么算？':scroller.querySelector('.lead-quick-quote')?'按我填的这几个金额，这单毛利怎么算，还缺什么？':
            scroller.querySelector('.lead-sourcing')?'这单先联系哪家厂家、哪家货代，询价时要给什么资料？':'这单要供什么，报价前先核对哪一项？';
          dialog.close();
          root.dispatchEvent(new CustomEvent('hainan:ask-procurement',{detail:{leadId,question}}));
          return;
        }
        if (b.dataset.leadUse) { use(b.dataset.leadUse); return; }
        if (!b.hasAttribute('data-lead-copy')) return;
        const box=b.closest('.lead-sourcing'), area=box.querySelector('textarea'), note=box.querySelector('.lead-status');
        try { await root.navigator.clipboard.writeText(area.value); note.textContent='已复制询价内容。'; }
        catch { area.focus(); area.select(); note.textContent='已选中询价内容，可手动复制。'; }
      };
      dialog.onsubmit = async event => {
        if (!event.target.matches('.lead-reader')) return;
        event.preventDefault();
        const form = event.target, note = form.querySelector('.lead-status');
        const url = form.querySelector('input').value.trim();
        note.textContent = '正在读取官方页面…';
        try {
          const response = await fetch('api/leads/read?url=' + encodeURIComponent(url), {signal: AbortSignal.timeout(30000)});
          const data = await response.json().catch(() => ({}));
          if (!response.ok || !data.lead) throw new Error(data.error || '没有读到这条公告。');
          if (!listed(data.lead, Date.now())) throw new Error('这条公告未收录。请核对采购金额和投标截止时间。');
          extra = [data.lead, ...extra.filter(l => l.id !== data.lead.id)];
          board.querySelector('[data-lead-all]').textContent = '查看全部招标（' + all().length + '）';
          if (dialog.open && board.isConnected && form.isConnected) openProject(data.lead.id);
        } catch (error) {
          note.textContent = error.name === 'TimeoutError' ? '官方页面响应太慢，稍后再试。' : (error.message || '没有读到这条公告。');
        }
      };
      const entry = new URL(root.location.href);
      const selected = entry.searchParams.get('bid');
      if (selected) {
        // 只按这次的地址打开一次：之后刷新或从第二页回来，不再自动弹出招标。
        // 留下 journey=1：这仍是继续中的流程，刷新或后退时不当成第一次进首页（不重播开场、不收起招标草稿）。
        const clean = new URL(root.location.href);
        for (const name of ['bid','view','q']) clean.searchParams.delete(name);
        if (!clean.searchParams.has('journey')) clean.searchParams.set('journey', '1');
        root.history.replaceState(root.history.state, '', clean);
        const view = entry.searchParams.get('view') || 'list';
        if (view === 'list' || entry.searchParams.has('q')) {
          listState = {id:selected,scroll:0,query:entry.searchParams.get('q') || '',view:'notice'};
          openList(true);
        }
        if (['notice','quote','supply','route'].includes(view)) openProject(selected,view);
        else if(view==='home') {
          const anchor=doc.getElementById('bid-'+selected);
          if(anchor)anchor.focus();
          else openList();
        }
      }
      board.addEventListener('click', event => {
        const b = event.target.closest('button');
        if (!b) return;
        listState = null;
        if (b.dataset.leadUse) use(b.dataset.leadUse);
        else if (b.dataset.leadRoute) openProject(b.dataset.leadRoute,'route');
        else if (b.dataset.leadDetail) openProject(b.dataset.leadDetail);
        else if (b.dataset.leadSupply) openProject(b.dataset.leadSupply,'supply');
        else if (b.dataset.leadQuote) openProject(b.dataset.leadQuote,'quote');
        else if (b.hasAttribute('data-lead-all')) openList();
      });
    }).catch(() => {
      if (!board.isConnected) return;
      board.innerHTML='<div class="lead-board-head"><h2 id="lead-title">正在招标的订单</h2></div>'+
        '<p class="lead-meta" role="status">这次没能载入采购公告。你可以重试，也可以先填手上的业务。</p>'+
        '<p class="lead-actions"><button type="button" data-retry-leads>重新载入订单</button><a href="#story">算我自己的单 ↓</a></p>';
      board.querySelector('[data-retry-leads]').addEventListener('click',()=>mount(host,state,save),{once:true});
    });
  }

  const api = {money, countdown, safeUrl, pick, cardHtml, detailHtml, headHtml, mount,getProject,currentProject,savedBidBudget,routeFor,projects:()=>structuredClone(projectList()),quoteFor:questionQuote};
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.HainanLeads = api;
})(typeof globalThis === 'object' ? globalThis : this);
