/* One batch, three routes side by side: where the import duty lands, what the route adds, and how much more the batch earns.
   Reads figures the report already holds; never writes to the order. */
(function (root) {
  'use strict';
  const cents = n => Math.round(n * 100);
  const known = v => typeof v === 'number' && Number.isFinite(v) ? v : null;
  const blank = v => String(v ?? '').trim() === '';
  const money = n => new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 2}).format(n) + ' 元';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));

  // duty: the baseline's basic import duty. extra: what the Hainan route adds, negative when it is cheaper.
  function compare({duty, extra, pass, blocked, confirmed} = {}) {
    const d = known(duty), e = known(extra);
    const missing = [...(d === null || d < 0 ? ['duty'] : []), ...(e === null ? ['extra'] : [])];
    if (missing.length) return {ready: false, missing};
    const state = pass === false ? 'ratio' : blocked ? 'conditions' : confirmed ? 'confirmed' : 'assumed';
    const open = state === 'assumed' || state === 'confirmed';
    const exempt = cents(d) - cents(e), taxed = -cents(e);
    // Passing and failing are two outcomes of the same route, so only the one this batch lands on is set against the baseline.
    const landed = open ? exempt : taxed;
    return {ready: true, state, open,
      best: landed > 0 ? (open ? 'exempt' : 'taxed') : 'base',
      landedNet: landed / 100,
      base: {duty: d, extra: 0, net: 0},
      exempt: {duty: 0, extra: e, net: exempt / 100},
      taxed: {duty: d, extra: e, net: taxed / 100}};
  }

  // What paying tax later is worth. Staying in the mainland pays duty and import VAT on the day of import;
  // through Hainan both fall due when the goods enter the mainland. VAT is taken as creditable, so only its timing counts.
  const percent = v => /^\d{1,3}(\.\d{1,2})?$/.test(String(v ?? '').trim()) && Number(v) <= 100 ? Number(v) : null;
  function funding({duty, imported, exemptNet, taxedNet, open, vatRate, days, fundRate} = {}) {
    const d = known(duty), value = known(imported), vat = percent(vatRate), yearRate = percent(fundRate), gap = String(days ?? '').trim();
    if (d === null || d < 0 || value === null || value <= 0 || known(exemptNet) === null || known(taxedNet) === null) return null;
    if (vat === null || yearRate === null || !/^\d{1,4}$/.test(gap) || Number(gap) > 3650) return null;
    // shortcut: tax and interest are float products rounded to the cent; within twelve-digit amounts the error stays under a cent.
    const baseVat = Math.round((cents(value) + cents(d)) * vat / 100), exemptVat = Math.round(cents(value) * vat / 100);
    const interest = amount => Math.round(amount * yearRate / 100 * Number(gap) / 365);
    const saved = {exempt: interest(baseVat), taxed: interest(cents(d) + baseVat)};
    const net = {exempt: cents(exemptNet) + saved.exempt, taxed: cents(taxedNet) + saved.taxed};
    const landed = open ? net.exempt : net.taxed;
    return {vat: {base: baseVat / 100, exempt: exemptVat / 100, taxed: baseVat / 100},
      saved: {exempt: saved.exempt / 100, taxed: saved.taxed / 100},
      net: {exempt: net.exempt / 100, taxed: net.taxed / 100},
      landedNet: landed / 100, best: landed > 0 ? (open ? 'exempt' : 'taxed') : 'base'};
  }
  // The sale price is the same on every route, so what a route saves is what it earns.
  const versus = n => n > 0 ? '多赚 ' + money(n) : n < 0 ? '少赚 ' + money(-n) : '持平';
  // open: the exemption route is available to this batch. When it is not, every figure is the duty-paid outcome, and says so.
  const caveat = open => open === false ? '这是按没免成关税算的。' : '';
  function fundLine(input = {}) {
    const result = funding(input);
    if (!result) return ['vatRate', 'days', 'fundRate'].every(k => blank(input[k]))
      ? '三项都填上，表里会多出增值税和资金占用几行。'
      : '三项都要填，只填数字：增值税率和年利率在 0 到 100 之间，天数是 0 到 3650 的整数。';
    return '算上晚缴税少占用的资金，走海南整批' + versus(result.landedNet) + '。' + caveat(input.open);
  }

  // Enterprise income tax on the batch. The Hainan rate has conditions of its own and does not depend on the 30% test,
  // so both Hainan columns use it. A loss pays no tax; carrying it forward to later years is left out.
  const amount = v => { const text = String(v ?? '').trim().replace(/,/g, ''); return /^-?\d{1,12}(\.\d{1,2})?$/.test(text) ? cents(Number(text)) || 0 : null; };
  const yuan = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v / 100]));
  function afterTax({profit, exemptNet, taxedNet, open, mainRate, hainanRate} = {}) {
    const p = amount(profit), main = percent(mainRate), hainan = percent(hainanRate);
    if (p === null || main === null || hainan === null || known(exemptNet) === null || known(taxedNet) === null) return null;
    const pre = {base: p, exempt: p + cents(exemptNet), taxed: p + cents(taxedNet)};
    const due = (k, rate) => Math.round(Math.max(0, pre[k]) * rate / 100);
    const tax = {base: due('base', main), exempt: due('exempt', hainan), taxed: due('taxed', hainan)};
    const more = k => pre[k] - tax[k] - (pre.base - tax.base);
    const net = {exempt: more('exempt'), taxed: more('taxed')};
    const landed = open ? net.exempt : net.taxed;
    return {profit: yuan(pre), tax: yuan(tax), net: yuan(net), rates: {main, hainan},
      landedNet: landed / 100, best: landed > 0 ? (open ? 'exempt' : 'taxed') : 'base'};
  }
  function taxLine(input = {}) {
    const result = afterTax(input);
    if (!result) return blank(input.profit)
      ? '填上留在内地做这批货的税前利润，表里会多出企业所得税几行。'
      : '利润请填金额，亏损填负数，最多两位小数；两个税率在 0 到 100 之间。';
    return '缴完企业所得税，走海南整批' + versus(result.landedNet) + '。' + caveat(input.open);
  }

  // A year of the same batch. The inputs are a trial typed on the page and are not saved.
  function annualTotal(unit, batches) {
    const total = BigInt(unit) * BigInt(batches);
    // Large valid annual sums can exceed cent precision in a Number. Keep their exact decimal for display.
    const magnitude = total < 0n ? -total : total;
    if (magnitude <= 2n ** 52n) return Number(total) / 100;
    return (total < 0n ? '-' : '') + (magnitude / 100n) + '.' + String(magnitude % 100n).padStart(2, '0');
  }
  function yearly({net, batches, oneOff} = {}) {
    const each = known(net), count = String(batches ?? '').trim(), cost = String(oneOff ?? '').trim();
    if (each === null || !Number.isSafeInteger(cents(each)) || !/^[1-9]\d{0,4}$/.test(count)) return null;
    const unit = cents(each), once = cost === '' ? 0 : /^\d{1,12}(\.\d{1,2})?$/.test(cost) ? cents(Number(cost)) : null;
    return {batches: Number(count), total: annualTotal(unit, count), once: once === null ? null : once / 100,
      payback: once > 0 && unit > 0 ? Math.ceil(once / unit) : null};
  }
  function yearLine(input = {}) {
    if (known(input.net) === null || !Number.isSafeInteger(cents(input.net))) return '每批差额还需核实，暂不能算一年合计。';
    const result = yearly(input);
    if (!result) return blank(input.batches)
      ? '填上一年做几批，就能看到一年合计。'
      : '批数请填 1 到 99999 的整数。';
    const totalLine = result.total === 0 ? '持平，差额为 0 元' :
      (input.net > 0 ? '多赚 ' : '少赚 ') + money(String(result.total).replace(/^-/, ''));
    let back = '';
    if (result.once === null) back = '合计未扣一次性投入。投入请填非负金额，最多 12 位整数和 2 位小数。';
    else if (result.once > 0) back = '合计未扣一次性投入 ' + money(result.once) + '。' + (result.payback === null
      ? '按当前每批差额，无法收回这笔投入。' : '做到第 ' + result.payback.toLocaleString('zh-CN') + ' 批回本' +
      (result.payback > result.batches ? '，超过一年' : '') + '。');
    return (input.basis ? input.basis + '，' : '') + '一年 ' + result.batches.toLocaleString('zh-CN') + ' 批，合计' + totalLine + '。' + back + caveat(input.open);
  }

  const wording = {
    mainland: {title: '同一批货，走海南能多赚多少钱', lead: '走海南，这批货比留在内地', even: '走海南，这批货和留在内地赚得一样多。',
      base: '留在内地做', exempt: '在海南做，达标', taxed: '在海南做，没达标', extra: '走海南多花的费用', versus: '和留在内地比，整批'},
    island: {title: '同一批货，申请享惠能多赚多少钱', lead: '申请享惠，这批货比现在', even: '申请享惠，这批货和现在赚得一样多。',
      base: '照现在这样做', exempt: '申请享惠，达标', taxed: '申请了，没达标', extra: '申请享惠多花的费用', versus: '和现在比，整批'}
  };
  const tags = {assumed: '按其余条件都满足试算', confirmed: '按已记录的办理凭据',
    ratio: '增值率没到 30%，走不了', conditions: '条件不符，走不了'};
  const columns = ['base', 'exempt', 'taxed'];
  const net = n => n === 0 ? '持平' : '<span class="' + (n > 0 ? 'routes-gain' : 'routes-cost') + '">' + versus(n) + '</span>';
  const added = n => n === 0 ? '0 元' : n < 0 ? '省 ' + money(-n) : money(n);
  // A cell says which column it is in. Which column earns most is one mark on the whole section, so a trial can move it.
  const marker = open => k => ' data-col="' + k + '"' + (k === 'exempt' && !open ? ' data-off' : '');
  const rower = mark => (label, cell, cls = '', hint = '') => '<tr' + (cls ? ' class="' + cls + '"' : '') + '><th scope="row">' + label + (hint ? '<small>' + hint + '</small>' : '') + '</th>' +
    columns.map(k => '<td' + mark(k) + '>' + cell(k) + '</td>').join('') + '</tr>';
  const field = (label, key, mode, length, value = '') => '<label class="journey-field"><span>' + label + '</span><input type="text" inputmode="' + mode + '"' + (length ? ' maxlength="' + length + '"' : '') + ' autocomplete="off" ' + key + (value ? ' value="' + value + '"' : '') + '></label>';

  // The trial rows are built from numbers only and are added under the table once the three inputs are valid.
  function fundRows(result, open) {
    if (!result) return '';
    const row = rower(marker(open));
    return row('进口环节增值税', k => money(result.vat[k]), '', '试算，可以抵扣，不算成本') +
      row('晚缴税少占用的资金', k => k !== 'base' && result.saved[k] > 0 ? '省 ' + money(result.saved[k]) : '0 元', '', '试算，按利率和天数算的利息') +
      row('算上资金占用，整批', k => k === 'base' ? '基准' : net(result.net[k]), 'routes-total', '试算');
  }

  const loss = n => n < 0 ? '亏 ' + money(-n) : money(n);
  function taxRows(result, open) {
    if (!result) return '';
    const row = rower(marker(open));
    return row('这批货的税前利润', k => loss(result.profit[k]), '', '试算') +
      row('企业所得税', k => money(result.tax[k]), '', '试算，内地按 ' + result.rates.main + '%，海南按 ' + result.rates.hainan + '%') +
      row('缴完企业所得税，整批', k => k === 'base' ? '基准' : net(result.net[k]), 'routes-total', '试算');
  }

  // The sentence that answers the page's question. basis names the trial it includes, if any.
  const lead = (words, n, basis, open) => (basis ? basis + '，' : '') + (n === 0 ? words.even : words.lead + versus(n) + '。') + caveat(open);

  function note(r, failing, sample, fund, tax) {
    const lines = {
      assumed: '中间一列按其余享惠条件都满足试算，能否免税以本票备案和海关审核为准。',
      confirmed: '中间一列按已记录的办理凭据测算。',
      ratio: '增值率没到 30%，中间这条路现在走不了。' + (failing ? '另有条件不符，比例到了也免不了关税。' :
        r.exempt.net > 0 ? '达标以后，整批能多赚 ' + money(r.exempt.net) + '。成交价须是真实成交价，不能为凑比例改价。' : ''),
      conditions: '有条件不符，中间这条路走不了。'
    };
    return lines[r.state] + (sample ? '表里含示例金额，仅作情景试算。' : '') + '售价不变，少花的钱就是多赚的钱。' +
      (!tax ? '这里只比进口关税和多花的费用；进口环节增值税、消费税另按规定核算。' :
        '上面三行只比进口关税和多花的费用，是缴企业所得税之前的数；' + (fund ? '增值税、资金占用和企业所得税可在下面试算，消费税另按规定核算。' :
          '企业所得税可在下面试算，进口环节增值税、消费税另按规定核算。'));
  }

  function fundPanel() {
    return '<details class="routes-fund" data-routes-fund>' +
      '<summary>把增值税和资金占用也算上</summary><div class="journey-fields">' + field('进口环节增值税率（%）', 'data-routes-vat', 'decimal', 6) +
      field('从进口到卖进内地隔多少天', 'data-routes-days', 'numeric', 4) + field('资金年利率（%）', 'data-routes-rate', 'decimal', 6) + '</div>' +
      '<p class="routes-year-result" data-routes-fund-result role="status">' + escape(fundLine()) + '</p>' +
      '<p class="concl-small">留在内地做，进口当天就要垫付关税和增值税；走海南，货进内地时才缴。这里假设缴的增值税当期就能抵扣，所以增值税不算成本，只算提前垫付的利息。增值税率请按税号另核。这里只是试算，不会写进工单。</p></details>';
  }
  const sources = [['财税〔2020〕31号', 'https://fgk.chinatax.gov.cn/zcfgk/c102416/c5202204/content.html'],
    ['财税〔2025〕3号', 'https://policy.mofcom.gov.cn/claw/clawContent.shtml?id=103253']];
  function taxPanel(r, fund) {
    return '<details class="routes-tax" data-routes-tax><summary>把企业所得税也算上</summary><div class="journey-fields">' +
      field('留在内地做，这批货的税前利润（元）', 'data-routes-profit', 'text', 16) + field('内地企业所得税率（%）', 'data-routes-main', 'decimal', 6, '25') +
      field('海南企业所得税率（%）', 'data-routes-hainan', 'decimal', 6, '15') + '</div>' +
      '<p class="routes-year-result" data-routes-tax-result role="status">' + escape(taxLine({open: r.open})) + '</p>' +
      '<p class="concl-small">海南的 15% 有自己的条件：企业注册在海南自由贸易港并实质性运营，主营业务属于鼓励类产业目录，而且主营业务收入占收入总额 60% 以上。' +
      '它和增值率到没到 30% 是两回事，没达标也可能适用；不符合就把海南税率改成 25，内地税率也请按实际填。省下的关税会变成利润，同样要缴所得税。' +
      (fund ? '上面要是填了资金占用，省下的利息也并进利润一起算；用自有资金、没有真实利息支出的，资金占用那一项就别填。' : '') +
      '利润按不含增值税的成交价减去这批货的全部成本填，亏损填负数；亏损按不缴所得税算，没算以后年度弥补。这里只是试算，不会写进工单，也不构成税务意见。</p>' +
      '<p class="concl-small">依据：' + sources.map(([name, url]) => '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + name + '</a>').join('、') +
      '（后者把 15% 税率延续执行到 2027 年 12 月 31 日，之后以新文件为准；链接在新窗口打开）。</p></details>';
  }
  function yearPanel(r) {
    return '<details class="routes-year" data-routes-year><summary>按一年算：做几批，多久回本</summary>' +
      '<div class="journey-fields">' + field('一年做几批', 'data-routes-batches', 'numeric') + field('一次性投入（元，没有可不填）', 'data-routes-once', 'decimal') + '</div>' +
      '<p class="routes-year-result" data-routes-result role="status">' + escape(yearLine({net: r.landedNet, open: r.open})) + '</p>' +
      '<p class="concl-small">这里只是试算，不会写进工单。</p></details>';
  }

  // ctx is the report's own context: the same calc, state and comparison pair it prints from.
  function render(ctx = {}) {
    const c = ctx.calc || {}, s = ctx.state || {}, words = wording[ctx.pair?.key];
    if (!words || c.scope !== 'mainland' || c.error || c.chainHold) return '';
    const title = '<h2>' + words.title + '</h2>';
    const typed = !blank(s.extra), priced = Number.isFinite(c.net), dutied = Number.isFinite(c.duty);
    const section = (state, body, figures = '') => '<section class="concl-routes" data-report-routes="' + state + '"' + figures + '>' + title + body + '</section>';
    // The report holds back its net figure while a quote, the import regime or a condition is still open. Say why and list nothing.
    if (c.quoteIssues?.length || c.pendingRegime || (!priced && typed && dutied))
      return section('withheld', '<p>' + escape(c.reason || '这批货还有条件没核实。') + '核实后，这里会列出每条路整批差多少钱。</p>');
    const asks = [...(dutied ? [] : [['基础进口关税', ctx.pair.key === 'island' ? 'paid' : 'rate']]), ...(typed ? [] : [[words.extra, 'extra']])];
    if (asks.length) return section('missing', '<p>补上' + asks.map(x => x[0]).join('和') + '，就能看到每条路整批差多少钱。</p>' +
      (ctx.linkTo ? '<div class="journey-revise">' + ctx.linkTo(ctx.costPage, '去填成本', asks[0][1]) + '</div>' : ''));
    // The extra cost is read back from the report's own net figure, so both always describe the same amounts.
    const extra = c.blocked ? -c.net : (cents(c.duty) - cents(c.net)) / 100;
    const r = compare({duty: c.duty, extra, pass: c.pass, blocked: c.blocked, confirmed: c.confirmed && !s.exampleKeys});
    if (!r.ready) return '';
    const failing = (ctx.checks || []).some(x => x.fail);
    // Tax falls due at a different time only when the baseline is a mainland plant and the materials are not already tax-paid.
    // The VAT base is the batch's one import total.
    const imported = Number(s.imported);
    // Income tax differs only when the baseline is a mainland plant; a plant already in Hainan pays the same rate either way.
    const tax = ctx.pair.key === 'mainland';
    const trial = tax && !blank(s.imported) && Number.isFinite(imported) && imported > 0 && !c.lineDuty?.active && s.regime !== 'paid';
    const mark = marker(r.open), row = rower(mark);
    const tag = {base: '基准', exempt: tags[r.state], taxed: '关税照缴'};
    const crown = k => k === 'base' ? '' : '<span data-crown="' + k + '"' + (r.best === k ? '' : ' hidden') + '>这条赚得最多。</span>';
    const head = columns.map(k => '<th scope="col"' + mark(k) + '>' + words[k] + '<small>' + crown(k) + tag[k] + '</small></th>').join('');
    // The section carries the official figures the trials start from, so the page can recompute without the order.
    const figures = ' data-lead="' + r.best + '" data-official="' + r.best + '" data-net="' + r.landedNet + '" data-exempt="' + r.exempt.net + '" data-taxed="' + r.taxed.net +
      '" data-open="' + (r.open ? 1 : 0) + '" data-duty="' + r.base.duty + '"' + (trial ? ' data-imported="' + imported + '"' : '');
    return section(r.state,
      '<p class="routes-answer" data-routes-answer>' + lead(words, r.landedNet, '', r.open) + '</p>' +
      '<table aria-label="三条路线的整批对比"><thead><tr><td></td>' + head + '</tr></thead><tbody>' +
      row('进口关税', k => money(r[k].duty)) +
      row(words.extra, k => k === 'base' ? '0 元' : added(r[k].extra)) +
      row(words.versus, k => k === 'base' ? '基准' : net(r[k].net), 'routes-total') +
      '</tbody>' + (trial ? '<tbody data-routes-fund-rows></tbody>' : '') + (tax ? '<tbody data-routes-tax-rows></tbody>' : '') +
      '</table><p class="concl-small">' + escape(note(r, failing, !!s.exampleKeys, trial, tax)) + '</p>' +
      (trial ? fundPanel() : '') + (tax ? taxPanel(r, trial) : '') + yearPanel(r) +
      '<p class="concl-small routes-more"><a href="routes.html">去路线比较，看' + (s.regime === 'paid' ? '每批费用差额和一年合计' : '资金占用、一年合计和回本') + ' →</a></p>', figures);
  }

  // Each trial builds on the one above it: funding, then income tax, then the year.
  // The column marked as earning most and the answer sentence follow the last trial that is filled in.
  function refreshTrial(sheet) {
    if (!sheet) return;
    const find = key => sheet.querySelector('[' + key + ']'), typed = key => find(key)?.value;
    const show = (key, field, value) => { const el = find(key); if (el) el[field] = value; };
    const d = sheet.dataset, open = d.open === '1', fund = find('data-routes-fund'), tax = find('data-routes-tax');
    let nets = {exempt: Number(d.exempt), taxed: Number(d.taxed)}, last = null, basis = '';
    if (fund) {
      const input = {duty: Number(d.duty), imported: Number(d.imported), exemptNet: nets.exempt, taxedNet: nets.taxed, open,
        vatRate: typed('data-routes-vat'), days: typed('data-routes-days'), fundRate: typed('data-routes-rate')};
      const result = funding(input);
      show('data-routes-fund-rows', 'innerHTML', fundRows(result, open));
      show('data-routes-fund-result', 'textContent', fundLine(input));
      if (result) { nets = result.net; last = result; basis = '算上资金占用'; }
    }
    if (tax) {
      const input = {exemptNet: nets.exempt, taxedNet: nets.taxed, open,
        profit: typed('data-routes-profit'), mainRate: typed('data-routes-main'), hainanRate: typed('data-routes-hainan')};
      const result = afterTax(input);
      show('data-routes-tax-rows', 'innerHTML', taxRows(result, open));
      show('data-routes-tax-result', 'textContent', taxLine(input));
      if (result) { last = result; basis = '缴完企业所得税'; }
    }
    const landed = last ? last.landedNet : blank(d.net) ? null : Number(d.net);
    if (fund || tax) {
      const best = last ? last.best : d.official;
      d.lead = best;
      sheet.querySelectorAll('[data-crown]').forEach(el => { el.hidden = el.dataset.crown !== best; });
      show('data-routes-answer', 'textContent', lead(wording.mainland, landed, basis, open));
    }
    show('data-routes-result', 'textContent', yearLine({net: landed, basis, open, batches: typed('data-routes-batches'), oneOff: typed('data-routes-once')}));
  }
  if (root.document?.addEventListener) root.document.addEventListener('input', event => {
    refreshTrial(event.target?.closest?.('[data-report-routes]'));
  });

  const api = {compare, funding, fundLine, fundRows, afterTax, taxLine, taxRows, yearly, yearLine, render, refreshTrial};
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.HainanVoyageRoutes = api;
})(typeof globalThis === 'object' ? globalThis : this);
