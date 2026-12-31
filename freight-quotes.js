/* 查航线运价和货代。里程来自公开航线网络，运价只来自货代填报并同意公开的记录。
   不估算运费，不跨币种比较，不向货代或服务器发送任何内容；带进测算的金额只放在本机浏览器。 */
(() => {
  'use strict';
  const P = window.HainanSeaPorts, R = window.HainanFreightRates, data = window.HainanFreightRateData;
  const dialog = document.getElementById('ship-rates'), opener = document.getElementById('ship-rates-open');
  if (!P || !R || !data || !dialog || !opener) return;
  const PICK = 'hainan-freight-pick-v1';
  const BOX_NAMES = { '20GP': '20 尺普柜', '40GP': '40 尺普柜', '40HQ': '40 尺高柜', '40RH': '40 尺冷藏高柜' };
  const LEG_NAMES = { first: '境外到海南', second: '海南到内地', direct: '境外直达内地' };
  const q = (id) => document.getElementById('rates-' + id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nm = (n) => n.toLocaleString('zh-CN') + ' 海里';
  const problems = R.checkData(data);
  const rates = problems.length ? { ...data, rows: [] } : data;
  const fake = rates.demo && rates.rows.length > 0;
  const labelOf = new Map(P.ports.map((p) => [P.label(p), p]));
  let current = null, letterFor = null;

  function fillChoices() {
    q('from-list').innerHTML = P.ports.map((p) => `<option value="${esc(P.label(p))}" label="${esc(p.en + ' · ' + p.code)}"></option>`).join('');
    q('isle').innerHTML = P.places('isle').map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
    q('land').innerHTML = P.places('land').map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
    q('box').innerHTML = Object.entries(BOX_NAMES).map(([k, v]) => `<option value="${k}">${k} ${v}</option>`).join('');
    q('demo').hidden = !fake;
    if (problems.length) q('status').textContent = '运价数据未通过校验，暂不显示报价，只显示里程。';
  }
  /** 港名、英文名、代码或国家都可以；找不到的不猜 */
  function resolvePort() {
    const text = q('from').value.trim();
    if (!text) return null;
    const exact = labelOf.get(text);
    if (exact) return exact;
    const hit = P.search(text);
    if (!hit.length) return undefined;
    q('from').value = P.label(hit[0]);
    return hit[0];
  }
  function count() {
    const v = q('count').value.trim();
    return /^[1-9]\d{0,2}$/.test(v) ? Number(v) : null;
  }

  function passage(leg) {
    return leg.via.length ? '途经' + leg.via.map((v) => v.name).join('、') : '不经主要运河和海峡';
  }
  function routeCards(plan) {
    const isle = plan.isle.name, land = plan.land.name, from = P.label(plan.from);
    const viaHainan = `<article class="rates-way"><h4>走海南</h4><p class="rates-path">${esc(from)} → ${esc(isle)} → ${esc(land)}</p>
      <p>第一程　${nm(plan.first.nm)}，${P.daysText(plan.first.days)}，${esc(passage(plan.first))}</p>
      <p>第二程　${nm(plan.second.nm)}，${P.daysText(plan.second.days)}</p>
      <p class="rates-sum">两程合计 ${nm(plan.total.nm)}，比直达多 ${nm(Math.max(plan.more, 0))}</p></article>`;
    const direct = `<article class="rates-way"><h4>直接进内地</h4><p class="rates-path">${esc(from)} → ${esc(land)}</p>
      <p>${nm(plan.direct.nm)}，${P.daysText(plan.direct.days)}，${esc(passage(plan.direct))}</p></article>`;
    return `<section aria-labelledby="rates-way-title"><h3 id="rates-way-title">两条路线的里程和航行天数</h3>
      <div class="rates-ways">${viaHainan}${direct}</div>
      <p class="rates-note">里程按公开航线网络的最短航线计算，不是船公司实际航线。天数按航速 14 至 18 节折算，不含装卸、等泊、中转和在海南加工的时间。</p></section>`;
  }

  function quoteRow(leg, r, i, boxes) {
    const unit = r.unit || '未公开名称的货代';
    const sum = r.total * boxes;
    const route = r.via ? '中转 ' + r.via : '直达';
    const fees = [['基本海运费', r.base], ['燃油及低硫附加费', r.fuel], ['旺季附加费', r.peak], ['其他海运附加费', r.other]]
      .map(([k, v]) => `${k} ${R.money(v, r.ccy)}`).join('；');
    const local = `目的港码头费 ${R.money(r.thc, 'CNY')}/箱，单证费 ${R.money(r.doc, 'CNY')}/票`;
    const take = leg === 'first' ? `<button type="button" data-rates-take="${leg}:${i}">带进测算</button>` : '';
    return `<li class="rates-quote${r.firm ? ' is-firm' : ''}">
      <div class="rates-who"><strong>${esc(unit)}</strong>${fake ? '<span class="rates-fake">虚构</span>' : ''}
        <span class="rates-kind">${r.firm ? '可订舱价' : '参考价'}</span></div>
      <p class="rates-price"><strong>${R.money(r.total, r.ccy)}</strong> / 箱${boxes > 1 ? `　× ${boxes} 箱 = ${R.money(sum, r.ccy)}` : ''}</p>
      <p>${esc(r.carrier)}　${esc(route)}　航程 ${r.days} 天${r.free === null ? '' : `　免箱期 ${r.free} 天`}</p>
      <details><summary>费用明细和有效期</summary><p>${esc(fees)}。</p><p>${esc(local)}，不计入上面的合计。</p>
        <p>报价日期 ${r.date}，按开航日期有效至 ${r.end}。${r.more ? '货代另有备注，询价时请当面确认。' : ''}</p></details>
      <div class="rates-acts"><button type="button" data-rates-ask="${leg}:${i}">拟询价函</button>${take}</div></li>`;
  }
  function legBlock(key, leg, boxes) {
    const lows = leg.lows.map((l) => `${R.money(l.cents, l.ccy)}（${l.firm ? '可订舱价' : '参考价'}）`).join('；');
    const head = `<h4>${LEG_NAMES[key]}　${esc(leg.from)} → ${esc(leg.to)}</h4>`;
    const asks = leg.asks ? `<p class="rates-note">另有 ${leg.asks} 条记录需单独询价。</p>` : '';
    if (!leg.quotes.length) return `<section class="rates-leg">${head}<p class="rates-empty">暂无货代报价。可以拟询价函，自行发给货代。</p>${asks}
      <div class="rates-acts"><button type="button" data-rates-ask="${key}:-1">拟询价函</button></div></section>`;
    return `<section class="rates-leg">${head}<p class="rates-low">每箱最低：${esc(lows)}${leg.lows.length > 1 ? '。不同币种不折算、不比较。' : ''}</p>
      <ol class="rates-list">${leg.quotes.map((r, i) => quoteRow(key, r, i, boxes)).join('')}</ol>${asks}</section>`;
  }
  function quoteBlocks(found, boxes) {
    const total = ['first', 'second', 'direct'].reduce((n, k) => n + found[k].quotes.length, 0);
    const intro = total ? `共 ${total} 条有效报价，同一币种内可订舱价排在参考价前面。` : '这条航线暂无货代报价，下面只能拟询价函。';
    return `<section aria-labelledby="rates-quote-title"><h3 id="rates-quote-title">货代报价</h3>
      <p class="rates-note">${intro}价格为港到港整柜运价，含支线和驳船，不含两端拖车、报关、保险和起运港本地费用。海南到内地为内贸运价，含增值税。</p>
      ${['first', 'second', 'direct'].map((k) => legBlock(k, found[k], boxes)).join('')}</section>`;
  }

  function render() {
    const port = resolvePort(), boxes = count();
    letterFor = null;
    q('letter-box').hidden = true;
    if (port === null) { current = null; q('result').innerHTML = ''; q('status').textContent = '先选起运港。'; return; }
    if (port === undefined) { current = null; q('result').innerHTML = ''; q('status').textContent = '没有找到这个港口。可以输入中文港名、英文名、港口代码或国家。'; return; }
    if (!boxes) { q('status').textContent = '箱数填 1 至 999 的整数。'; return; }
    const plan = P.plan({ from: port.code, isle: q('isle').value, land: q('land').value, canal: q('canal').checked });
    if (!plan) { q('status').textContent = '这条航线没有里程数据。'; return; }
    q('canal-row').hidden = !plan.canalMatters && q('canal').checked;
    const box = q('box').value, day = R.today(new Date());
    const raw = R.query(rates, { from: P.label(port), isle: plan.isle.name, land: plan.land.name, box }, day);
    // 同一币种内可订舱价在前，再按每箱合计从低到高；币种之间保持 R.query 的顺序，不比较价格。
    const ccyOrder = ['USD', 'EUR', 'CNY'];
    const firmFirst = (a, b) => ccyOrder.indexOf(a.ccy) - ccyOrder.indexOf(b.ccy) || Number(b.firm) - Number(a.firm) || a.total - b.total;
    const found = Object.fromEntries(Object.entries(raw).map(([k, leg]) => [k, { ...leg, quotes: [...leg.quotes].sort(firmFirst) }]));
    current = { plan, found, box, boxes };
    q('status').textContent = '';
    q('result').innerHTML = routeCards(plan) + quoteBlocks(found, boxes);
  }

  function pickRow(token) {
    const [leg, i] = token.split(':');
    const found = current?.found[leg];
    return found ? { leg, found, row: Number(i) >= 0 ? found.quotes[Number(i)] : null } : null;
  }
  function letter({ leg, found, row }) {
    const { box, boxes } = current;
    const lines = ['您好，想询问以下航线的整柜海运价：', `起运港：${found.from}`, `目的港：${found.to}`,
      `箱型和箱数：${box}（${BOX_NAMES[box]}）× ${boxes}`, '货物：〔品名；是否危险品；是否需要冷藏〕', '预计开航：〔日期〕',
      '请报基本海运费和各项附加费、目的港码头费和单证费、船公司、直达或中转港、航程、免箱期、报价有效期，并说明是否为可订舱价。'];
    if (leg === 'second') lines.splice(3, 0, '这一程为海南加工后运往内地的内贸运输。');
    if (row) lines.push(`贵司 ${row.date} 填报的${row.firm ? '可订舱价' : '参考价'}为每箱 ${R.money(row.total, row.ccy)}，有效期至 ${row.end}，请确认目前是否仍可订舱。`);
    return lines.join('\n');
  }
  function showLetter(token) {
    const hit = pickRow(token);
    if (!hit) return;
    letterFor = token;
    q('letter').value = letter(hit);
    q('letter-who').textContent = hit.row ? (hit.row.unit || '未公开名称的货代') + (hit.row.unit ? '' : '。这家货代未同意公开名称，请向本站咨询转询。') : LEG_NAMES[hit.leg];
    q('letter-box').hidden = false;
    q('copy-note').textContent = '';
    q('letter').focus();
  }
  function take(token) {
    const hit = pickRow(token);
    if (!hit?.row) return;
    const { row } = hit, cents = row.total * current.boxes;
    const pick = { v: 1, amount: (cents / 100).toFixed(2).replace(/\.00$/, ''), currency: row.ccy, box: current.box, boxes: current.boxes,
      from: hit.found.from, to: hit.found.to, unit: row.unit, firm: row.firm, end: row.end, date: row.date, demo: fake, saved: Date.now() };
    try { localStorage.setItem(PICK, JSON.stringify(pick)); } catch { q('status').textContent = '浏览器没有允许本机保存，无法带进测算。'; return; }
    q('status').innerHTML = `已带进测算：${esc(R.money(cents, row.ccy))}（${esc(row.total / 100 + '')} × ${current.boxes} 箱${fake ? '，虚构示例' : ''}）。` +
      '<a href="./?journey=1">打开测算</a>，在进口料件的单据里由关税助手填入运费。';
  }

  function bind() {
    for (const id of ['from', 'isle', 'land', 'box', 'canal']) q(id).addEventListener('change', render);
    q('go').addEventListener('click', render);
    q('count').addEventListener('input', () => { if (current) render(); });
    q('from').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); render(); } });
    q('result').addEventListener('click', (e) => {
      const ask = e.target.closest('[data-rates-ask]'), use = e.target.closest('[data-rates-take]');
      if (ask) showLetter(ask.dataset.ratesAsk);
      if (use) take(use.dataset.ratesTake);
    });
    q('copy').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(q('letter').value); q('copy-note').textContent = '已复制。补上货物和开航日期后，由你自行发送。'; }
      catch { q('letter').select(); q('copy-note').textContent = '浏览器没有允许复制，已选中全文，请手动复制。'; }
    });
    q('close').addEventListener('click', () => dialog.close());
    opener.addEventListener('click', () => { dialog.showModal(); q('from').focus(); });
    if (location.hash === '#rates') opener.click();
  }

  fillChoices();
  bind();
  /** 从地图带入港口后打开。from 为起运港代码，没有时由用户补选；letter 为真时直接拟境外到海南一程的询价函 */
  function open({ from, isle, land, letter: write }) {
    const port = from && P.find(from);
    q('from').value = port ? P.label(port) : '';
    if (isle) q('isle').value = isle;
    if (land) q('land').value = land;
    dialog.showModal();
    render();
    if (write && current) showLetter('first:-1'); else q('from').focus();
  }
  window.HainanFreightQuotes = { open, letter: (token) => (current && pickRow(token) ? letter(pickRow(token)) : '') };
})();
