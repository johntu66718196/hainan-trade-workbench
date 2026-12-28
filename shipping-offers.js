(function () {
  'use strict';

  let instance = 0;
  const carriers = ['甲', '乙'];
  const feeNames = ['起运端', '报关与单证', '中转与换装', '目的端', '其他费用'];
  const currencies = {'':'人民币 CNY', USD:'美元 USD', EUR:'欧元 EUR', HKD:'港元 HKD',
    SGD:'新加坡元 SGD', THB:'泰铢 THB', unknown:'其他或待核'};
  const ranges = {'':'按下方共同确认', terminal:'港站到港站', pickup:'门到港站', delivery:'港站到门', door:'门到门', unknown:'范围待核'};
  const taxes = {'':'按下方共同确认', gross:'含税', net:'未含税', unknown:'税费待核'};
  const methods = {'':'待核实', in:'报价已含', add:'另付', none:'不涉及'};
  const unitFor = currency => currency || '元';

  function parseMoney(raw) {
    const text = raw.trim();
    if (!text) return null;
    // 先校验千分位，再拆成整数分。拒绝负数、指数和超出分位的输入。
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(text)) return undefined;
    const [yuan, fraction = ''] = text.replaceAll(',', '').split('.');
    if (yuan.length > 16) return undefined;
    return BigInt(yuan) * 100n + BigInt(fraction.padEnd(2, '0'));
  }

  function money(cents) {
    const yuan = (cents / 100n).toLocaleString('zh-CN');
    return yuan + '.' + String(cents % 100n).padStart(2, '0');
  }

  function field(key, label, name = '', date = false) {
    const attrs = date === 'minute'
      ? 'type="datetime-local" min="0001-01-01T00:00" max="9999-12-31T23:59" step="60"'
      : date ? 'type="date" min="0001-01-01" max="9999-12-31"'
      : 'type="text" inputmode="decimal" placeholder="待确认"';
    return `<div class="ship-off-field">
      <label><span>${label}</span><input ${attrs} data-key="${key}" aria-label="${name}${label}" autocomplete="off"></label>
      <span class="ship-off-error" role="alert"></span>
    </div>`;
  }

  function check(key, label, name = '') {
    return `<div class="ship-off-field">
      <label class="ship-off-check"><input type="checkbox" data-key="${key}" autocomplete="off"
        aria-label="${name}${label}"><span>${label}</span></label>
      <span class="ship-off-error" role="alert"></span>
    </div>`;
  }

  function select(key, label, name, options) {
    const menu = Object.entries(options).map(([value, text]) => `<option value="${value}">${text}</option>`).join('');
    return `<div class="ship-off-field">
      <label>${label}<select data-key="${key}" aria-label="${name}${label}" autocomplete="off">${menu}</select></label>
      <span class="ship-off-error" role="alert"></span>
    </div>`;
  }

  function expandedTerms(name, i) {
    const rows = feeNames.map((fee, j) => `<div class="ship-off-part">
      ${select('method' + i + j, fee, name, methods)}
      ${field('fee' + i + j, '另付金额（元）', name + fee)}
    </div>`).join('');
    return `<details class="ship-off-terms-more">
      <summary>币种、范围与费用分项</summary>
      ${select('currency' + i, '本单币种', name, currencies)}
      ${select('range' + i, '交付范围', name, ranges)}
      ${select('tax' + i, '报价税费口径', name, taxes)}
      ${check('split' + i, '逐项核对另付费用', name)}
      <div class="ship-off-parts" hidden>
        <p class="ship-off-hint">上方填主运费。下方每笔费用只选一次，报价已含的费用不再加。逐项填写后，原附加费总额不参与计算，取消勾选即可查看原金额。</p>
        ${rows}
      </div>
    </details>`;
  }

  function carrierFields(carrier, i) {
    const name = '货代' + carrier;
    return `<fieldset>
      <legend>${name}</legend>
      <div class="ship-off-amounts">
        ${field('price' + i, '报价（元）', name)}
        ${field('extra' + i, '另付附加费（元）', name)}
        <div class="ship-off-subtotal" aria-live="polite" hidden></div>
      </div>
      <div class="ship-off-terms">
        ${check('included' + i, '已确认全包', name)}
        ${field('arrival' + i, '预计送达日（选填）', name, true)}
      </div>
      ${expandedTerms(name, i)}
    </fieldset>`;
  }

  function layout() {
    return `
      <div class="ship-off-head">
        <strong class="ship-off-route"></strong>
        <button class="ship-off-example" type="button">载入虚构示例</button>
      </div>
      <div class="ship-off-demo" hidden>虚构示例 · 假设两家报价口径一致。</div>
      <div class="ship-off-inquiry-warning ship-off-risk" role="status" hidden></div>
      <div class="ship-off-hint">请填整批货的费用，默认按人民币计算。确认全包后，附加费可留空。确定没有额外费用时才填 0。外币或分项收费请展开核对。</div>
      <div class="ship-off-pair">${carriers.map(carrierFields).join('')}</div>
      <div class="ship-off-deadline">${field('due', '客户最晚收货日（选填）', '', true)}</div>
      <details class="ship-off-cutoffs">
        <summary>能赶上截关或交接吗？（选填）</summary>
        <p class="ship-off-hint">两家要比较同一项手续，时间都填北京时间。先算上准备和办理所需的时间，再填预计完成时刻。请向货代确认最晚几点办完，不能用开船时间代替。</p>
        ${field('ready', '本批预计完成时刻', '', 'minute')}
        ${carriers.map((name, i) => field('cutoff' + i, '货代' + name + '最晚截止时刻', '', 'minute')).join('')}
      </details>
      <div class="ship-off-recheck ship-off-risk" role="status" hidden></div>
      <div class="ship-off-unit-note ship-off-hint" hidden></div>
      ${check('scope', '我已确认两家报的是同一批货，起点、终点、交付范围、币种和税费算法一致，没有重复收费。')}
      <button class="ship-off-calculate" type="button">对比报价与交期</button>
      <div class="ship-off-hint">只在本页试算，不采纳报价、不写入订单。</div>
      <section class="ship-off-result" tabindex="-1" aria-label="报价与交期对照结果" hidden></section>`;
  }

  function reportError(input, message) {
    const error = input.closest('.ship-off-field').querySelector('.ship-off-error');
    error.textContent = message;
    if (message) {
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', error.id);
    } else {
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-describedby');
    }
  }

  function readMoney(input, missing) {
    const amount = parseMoney(input.value);
    if (amount === undefined) {
      reportError(input, '请填非负金额，整数最多 16 位，小数最多 2 位。');
    } else if (amount === null && missing) {
      reportError(input, missing);
    }
    return amount;
  }

  function readDate(input) {
    if (!input.validity.valid || (input.value && !Number.isFinite(input.valueAsNumber))) {
      reportError(input, '请填完整的有效日期或留空。');
      return null;
    }
    // 同用日期框的日历值相减，避免本地时区及夏令时引起天数偏差。
    return input.value ? { text: input.value, day: input.valueAsNumber / 86400000 } : null;
  }

  function readFees(inputs, i, validate = false) {
    let extra = 0n;
    const items = feeNames.map((_, j) => {
      const method = inputs['method' + i + j];
      const field = inputs['fee' + i + j];
      const amount = method.value === 'add' ?
        (validate ? readMoney(field, '请先问清要另付多少钱，金额不明时不能填零。') : parseMoney(field.value)) : 0n;
      if (!method.value && validate) reportError(method, '请确认是否已含、另付或不涉及。');
      if (!method.value || typeof amount !== 'bigint') extra = null;
      else if (extra !== null) extra += amount;
      return { method: method.value, amount };
    });
    return { extra, items };
  }

  function readOffer(inputs, i) {
    const price = readMoney(inputs['price' + i], '请填整批报价。');
    const arrival = readDate(inputs['arrival' + i]);
    const common = { name: carriers[i], price, arrival };
    if (inputs['split' + i].checked) return { ...common, ...readFees(inputs, i, true) };
    const included = inputs['included' + i].checked;
    const fee = inputs['extra' + i];
    const extra = readMoney(fee, included ? '' : '请填要另付的费用。如果货代已确认全包，请勾选“已确认全包”。');
    if (included && extra > 0n) {
      reportError(fee, '已勾选全包，又填了另付费用。请核实后清空费用或取消全包。');
    }
    return { ...common, extra: included && extra === null ? 0n : extra, included };
  }

  function readBasis(inputs) {
    for (const [key, label] of [['currency', '币种'], ['range', '交付范围'], ['tax', '税费口径']]) {
      const a = inputs[key + 0], b = inputs[key + 1];
      const hint = key === 'currency' ? '本页不换汇，请先取得同一支持币种的报价。' : '请先向货代核实。';
      for (const field of [a, b]) {
        if (field.value === 'unknown') reportError(field, label + '未定。' + hint);
        else if (a.value !== b.value && (!field.value || (a.value && b.value))) {
          reportError(field, '两家' + label + '不一致。' + hint);
        }
      }
    }
    return { currency: inputs.currency0.value, range: inputs.range0.value, tax: inputs.tax0.value };
  }

  function readCutoffs(inputs) {
    return [inputs.ready, inputs.cutoff0, inputs.cutoff1].map(input => {
      if (!input.validity.valid || (input.value && !Number.isFinite(input.valueAsNumber))) {
        reportError(input, '请填有效的日期和时分或留空。');
      }
      // datetime-local 只提供日历值。输入统一按北京时间，与设备所在时区无关。
      return input.value ? input.valueAsNumber - 8 * 3600000 : null;
    });
  }

  function cutoffReport(stamps, now) {
    if (stamps.every(t => t === null)) return '';
    const past = carriers.filter((_, i) => stamps[i + 1] !== null && stamps[i + 1] < now);
    const lines = carriers.map((name, i) => {
      const end = stamps[i + 1];
      if (end !== null && end < now) return '';
      if (end === null || stamps[0] === null) return name + '缺' + (end === null ? '截止' : '预计完成') + '时刻，无法判断。';
      const minutes = (end - stamps[0]) / 60000;
      if (minutes < 0) return name + '预计晚 ' + (-minutes) + ' 分钟，先问能否补收或改配。';
      return name + (minutes ? '预计余 ' + minutes + ' 分钟，仍需核实接收。' : '恰好到截止时刻，没有余量。');
    });
    if (past.length) lines.unshift(past.join('、') + '的截止时刻已过。请核实实际接收或改配，不能按原报价判断能否赶上。');
    return '截关或交接 · 北京时间<br>' + lines.filter(Boolean).join('<br>');
  }

  function breakdown(offers, unit) {
    if (!offers.some(o => o.items)) return '';
    function show(o, j) {
      if (!o.items) return o.included ? '全包' : '未拆分';
      const item = o.items[j];
      return item.method === 'add' ? money(item.amount) : methods[item.method];
    }
    const rows = feeNames.map((label, j) => `<tr><th scope="row">${label}</th>
      <td>${show(offers[0], j)}</td><td>${show(offers[1], j)}</td></tr>`).join('');
    return `<details class="ship-off-breakdown"><summary>另付费用逐项对照（${unit}）</summary>
      <table><thead><tr><th>费用</th><th>甲</th><th>乙</th></tr></thead>
      <tbody>${rows}</tbody><tfoot><tr><th scope="row">另付合计</th>
      <td>${money(offers[0].extra)}</td><td>${money(offers[1].extra)}</td></tr></tfoot></table>
      <p>这里只列需要另外支付的费用。报价中已经包含的费用没有单列，不代表免费。</p>
    </details>`;
  }

  function timing(offer, due) {
    if (!offer.arrival) return { text: offer.name + '未填预计送达日，需向货代确认。' };
    const when = offer.name + '预计 ' + offer.arrival.text + ' 送达';
    if (!due) return { text: when + '。' };
    const days = offer.arrival.day - due.day;
    if (days > 0) return { text: when + '，晚 ' + days + ' 天。', late: days };
    return { text: when + (days ? '，提前 ' + (-days) + ' 天。' : '，恰逢最晚收货日。') };
  }

  function resultMarkup(offers, due, demo, basis) {
    const unit = unitFor(basis.currency);
    const inText = basis.currency ? unit + ' ' : unit;
    const terms = [currencies[basis.currency], basis.range && ranges[basis.range], basis.tax && taxes[basis.tax]]
      .filter(Boolean).join(' · ');
    const totals = offers.map(o => o.price + o.extra);
    const cheap = totals[0] <= totals[1] ? 0 : 1;
    const high = 1 - cheap;
    const gap = totals[high] - totals[cheap];
    const times = offers.map(o => timing(o, due));
    const low = carriers[cheap];
    // 仅在较贵一方有明确的按期预计时，才比较便宜一方的迟交临界值。
    let delay = '';
    if (gap && times[cheap].late && offers[high].arrival && !times[high].late) {
      const days = BigInt(times[cheap].late);
      const daily = gap % days === 0n ? '若按天等额计费，' + money(gap / days) + ' ' + unit + '/天 × ' + days + ' 天正好持平。'
        : '若按天等额计费并精确到分，从每天 ' + money(gap / days + 1n) + ' ' + inText + '起，累计将超过差价。';
      delay = '<details class="ship-off-delay"><summary>晚交这几天，还划算吗？</summary><p>假设' +
        carriers[high] + '按期交付且其他费用不变，' + low + '因迟交另付的总额达到 ' + money(gap) +
        ' ' + inText + '时两家持平，超过后' + low + '更贵。' + daily + '实际按合同另核，不能改期时请先确认交期。</p></details>';
    }
    const priceText = gap ? low + '总价低 ' + money(gap) + ' ' + unit : '两家总价持平';
    const warning = times.every(t => t.late) ? '两家预计都赶不上交期，请先确认能否改期。'
      : gap && times[cheap].late ? low + '虽便宜，但预计晚 ' + times[cheap].late + ' 天。请先确认能否赶上交期。' : '';
    const formulas = offers.map((o, i) =>
      `<div>${o.name}${o.included ? '（全包）' : ''}　${money(o.price)} + ${money(o.extra)} = <b>${money(totals[i])}</b></div>`);
    // 结果只插入校验后的金额、原生日期和固定文案。线路标题独立用 textContent。
    return `
      ${demo ? '<span class="ship-off-caption">虚构示例</span>' : ''}
      <strong class="ship-off-summary">${priceText}</strong>
      ${warning ? `<div class="ship-off-risk">${warning}</div>` : ''}
      <div class="ship-off-clock ship-off-risk" role="status" hidden></div>
      ${offers.some(o => o.price === 0n) ? '<div class="ship-off-risk">存在 0 ' + unit + '报价，请确认确实免收，未报价不能填 0。</div>' : ''}
      <b>交期 · ${due ? '最晚 ' + due.text + ' 收货' : '未填最晚收货日，无法判断是否按期'}</b>
      ${times.map(t => `<div class="${t.late ? 'ship-off-risk' : ''}">${t.text}</div>`).join('')}
      <b>价格 · 报价 + 另付附加费（${unit}）</b>
      ${formulas.join('')}
      <div><b class="ship-off-direction"></b>差额　${money(totals[high])} − ${money(totals[cheap])} = ${money(gap)}</div>
      <div>${gap ? carriers[high] + '总价不变时，' + low + '最多再加 ' + money(gap) + ' ' + inText + '就持平。'
                 : '另一家总价不变时，任一方再加费就会更贵。'}</div>
      ${basis.currency || basis.range || basis.tax ? '<div>' + terms + (basis.tax === 'net' ? '。仅比未税报价，税款另核。' : '') + '</div>' : ''}
      ${breakdown(offers, unit)}
      ${delay}`;
  }

  function localDay(offset) {
    const day = new Date();
    day.setDate(day.getDate() + offset);
    return [day.getFullYear(), day.getMonth() + 1, day.getDate()]
      .map(n => String(n).padStart(2, '0')).join('-');
  }

  function mount(container, route) {
    const root = document.createElement('div');
    root.className = 'ship-off-root';
    root.innerHTML = layout();
    const find = suffix => root.querySelector('.ship-off-' + suffix);
    const label = typeof route?.title === 'string' ? route.title.trim() : '';
    find('route').textContent = label || '两家货代报价';
    const id = 'ship-off-' + (++instance);
    const inputs = {};
    for (const input of root.querySelectorAll('input, select')) {
      inputs[input.dataset.key] = input;
      input.closest('.ship-off-field').querySelector('.ship-off-error').id = id + '-' + input.dataset.key;
    }
    const result = find('result');
    const example = find('example');
    const banner = find('demo');
    const review = find('recheck');
    const inquiry = find('inquiry-warning');
    let deadlines = null, timer;
    const amounts = [inputs.price0, inputs.price1, inputs.extra0, inputs.extra1];
    // 记住用户核对过的那份报价。首次在空格里逐字录入时，不把每个数字当作一份新报价。
    const entered = new Map();
    const priceKey = field => parseMoney(field.value) ?? field.value.trim();
    function rememberAmounts() {
      for (const field of amounts) {
        if (field.value.trim()) entered.set(field, priceKey(field));
      }
    }
    let confirmClear = false, compared = false;
    container.replaceChildren(root);

    function showField(input, show) {
      input.closest('.ship-off-field').hidden = !show;
      input.disabled = !show;
      if (!show) reportError(input, '');
    }

    function setLabel(input, name, text) {
      input.previousElementSibling.textContent = text;
      input.setAttribute('aria-label', name + text);
    }

    function syncTerms(i) {
      const price = inputs['price' + i];
      const box = price.closest('fieldset');
      const currency = inputs['currency' + i].value;
      const currencyNote = find('unit-note');
      currencyNote.hidden = !inputs.currency0.value && !inputs.currency1.value;
      currencyNote.textContent = currencyNote.hidden ? '' : '甲按' + currencies[inputs.currency0.value] +
        '，乙按' + currencies[inputs.currency1.value] + '。本页不换汇，请逐笔核实数字与币种。';
      const unit = currency === 'unknown' ? '币种待核' : unitFor(currency);
      const name = '货代' + carriers[i];
      const split = inputs['split' + i].checked;
      const subtotal = box.querySelector('.ship-off-subtotal');
      const details = box.querySelector('.ship-off-terms-more');
      const terms = [currency && currencies[currency], inputs['range' + i].value && ranges[inputs['range' + i].value],
        inputs['tax' + i].value && taxes[inputs['tax' + i].value], split && '分项核费'].filter(Boolean);
      details.querySelector('summary').textContent = terms.join(' · ') || '币种、范围与费用分项';
      setLabel(price, name, '报价（' + unit + '）');
      const extra = inputs['extra' + i];
      setLabel(extra, name, '另付附加费（' + unit + '）');
      showField(extra, !split);
      showField(inputs['included' + i], !split);
      box.querySelector('.ship-off-parts').hidden = !split;
      box.querySelector('.ship-off-terms').classList.toggle('is-split', split);
      subtotal.hidden = !split;
      for (let j = 0; j < feeNames.length; j++) {
        const method = inputs['method' + i + j];
        const amount = inputs['fee' + i + j];
        method.disabled = !split;
        if (!split) reportError(method, '');
        setLabel(amount, name + feeNames[j], '另付（' + unit + '）');
        showField(amount, split && method.value === 'add');
      }
      const fees = split && readFees(inputs, i);
      subtotal.textContent = !split ? '' : fees.extra === null ? '另付分项待核' :
        '分项另付 ' + money(fees.extra) + ' ' + unit;
    }

    function invalidate(i, message) {
      inputs.scope.checked = false;
      review.hidden = false;
      review.textContent = '货代' + carriers[i] + message;
    }

    function resetCoverage(i) {
      const full = inputs['included' + i];
      let removed = full.checked;
      full.checked = false;
      inputs['extra' + i].placeholder = '待确认';
      reportError(inputs['extra' + i], '');
      for (let j = 0; j < feeNames.length; j++) {
        const method = inputs['method' + i + j];
        if (method.value) removed = true;
        method.value = '';
        reportError(method, '');
      }
      syncTerms(i);
      return removed;
    }

    for (let i = 0; i < 2; i++) syncTerms(i);

    function hasInput() {
      return Object.values(inputs).some(el => el.type === 'checkbox' ? el.checked : el.value || el.validity.badInput);
    }

    // 保留已展开的分项、迟交临界和键盘焦点，仅在实际截止或日期切换时刷新提示。
    function refresh() {
      clearTimeout(timer);
      if (!deadlines || result.hidden) return;
      const now = Date.now();
      const { cutoffs, days } = deadlines;
      const clock = find('clock');
      const notices = [cutoffReport(cutoffs, now)];
      if (days.some(end => end <= now)) {
        notices.push('按设备本地日期，部分日期已过。只比较原计划，请核实实际签收及报价是否仍有效。');
      }
      const message = notices.filter(Boolean).join('<br>');
      if (clock.innerHTML !== message) clock.innerHTML = message;
      clock.hidden = !message;
      const changes = cutoffs.slice(1).filter(t => t !== null).map(t => t + 1).concat(days);
      const next = Math.min(...changes.filter(t => t > now));
      if (Number.isFinite(next) && root.isConnected && !root.closest('dialog:not([open])')) {
        timer = setTimeout(refresh, Math.min(next - now, 2147480000));
      }
    }

    function resetResult() {
      clearTimeout(timer);
      deadlines = null;
      result.hidden = true;
      result.replaceChildren();
      confirmClear = false;
      example.textContent = banner.hidden ? '载入虚构示例' : '清空示例';
      example.disabled = banner.hidden && hasInput();
    }

    function invalidateInquiry() {
      if (result.hidden && !hasInput()) return;
      for (let i = 0; i < carriers.length; i++) {
        inputs['included' + i].checked = false;
        inputs['extra' + i].placeholder = '待确认';
        reportError(inputs['extra' + i], '');
      }
      inputs.scope.checked = false;
      reportError(inputs.scope, '');
      review.hidden = true;
      resetResult();
      inquiry.textContent = '询价内容或货型已变，旧比价结果已撤下。原金额、明细和日期仍保留。请向两家货代重新确认是否全包、报价范围是否一致，再勾选并比较。';
      inquiry.hidden = false;
    }

    function changed(event) {
      const input = event.target;
      reportError(input, '');
      const index = amounts.indexOf(input);
      const term = /^(currency|range|tax|split|method|fee)([01])/.exec(input.dataset.key);
      if (term) {
        const [, key, side] = term;
        const i = Number(side);
        if (key === 'currency' || key === 'range' || key === 'tax') {
          reportError(inputs[key + (1 - i)], '');
          resetCoverage(i);
          invalidate(i, key === 'currency' ? '币种已变，数字未换算。请逐笔核实金额、全包或分项及两家口径。' :
            '范围或税费条件已变，请重核全包或各项费用，再确认两家口径。');
        } else {
          if (key === 'split') {
            inputs['included' + i].checked = false;
            inputs['extra' + i].placeholder = '待确认';
          }
          syncTerms(i);
          if (inputs.scope.checked || key === 'split') invalidate(i, '另付费用已变。分项与附加费总额只计一种，请重核两家口径。');
        }
      }
      if (input === inputs.scope && input.checked) {
        rememberAmounts();
        review.hidden = true;
      }
      if (index >= 0) {
        const old = entered.get(input);
        if (entered.has(input) && old !== priceKey(input)) {
          const i = index % 2;
          const removed = index < 2 && resetCoverage(i);
          if (removed || inputs.scope.checked) {
            inputs.scope.checked = false;
            review.hidden = false;
            review.textContent = '货代' + carriers[i] + (removed ?
              (inputs['split' + i].checked ? '改价后，分项确认已撤下。请按新报价逐项核对。' :
                '改价后，已取消全包勾选。请核对另付费用或重新确认全包，再确认两家报价的范围是否一致。') :
              '金额已变。请核对另付费用和两家报价范围。');
          }
        }
        if (event.type === 'change') entered.set(input, priceKey(input));
      }
      if (input === inputs.included0 || input === inputs.included1) {
        rememberAmounts();
        // 撤回已确认的全包，费用范围随即改变，不能等到第一次比较才生效。
        if ((compared || !input.checked) && inputs.scope.checked) {
          inputs.scope.checked = false;
          review.hidden = false;
          review.textContent = '全包条件已变，请重新核对报价范围及另付费用。';
        }
        const fee = input === inputs.included0 ? inputs.extra0 : inputs.extra1;
        reportError(fee, '');
        fee.placeholder = input.checked ? '全包可留空' : '待确认';
      }
      resetResult();
    }

    root.addEventListener('input', changed);
    root.addEventListener('change', changed);
    example.addEventListener('click', () => {
      if (banner.hidden) {
        if (hasInput()) return;
        inputs.price0.value = '15000';
        inputs.extra0.value = '500';
        inputs.price1.value = '17000';
        inputs.included1.checked = true;
        inputs.extra1.placeholder = '全包可留空';
        inputs.arrival0.value = localDay(9);
        inputs.arrival1.value = localDay(6);
        inputs.due.value = localDay(7);
        banner.hidden = false;
      } else {
        if (!confirmClear) {
          confirmClear = true;
          example.textContent = '确认清空示例及修改';
          return;
        }
        for (const el of Object.values(inputs)) {
          if (el.type === 'checkbox') el.checked = false;
          else el.value = '';
        }
        inputs.extra0.placeholder = inputs.extra1.placeholder = '待确认';
        banner.hidden = true;
      }
      for (const el of root.querySelectorAll('[aria-invalid]')) reportError(el, '');
      for (let i = 0; i < 2; i++) syncTerms(i);
      entered.clear();
      inquiry.hidden = true;
      inquiry.textContent = '';
      compared = false;
      rememberAmounts();
      review.hidden = true;
      resetResult();
    });

    find('calculate').addEventListener('click', () => {
      resetResult();
      for (const el of root.querySelectorAll('[aria-invalid]')) reportError(el, '');
      const offers = carriers.map((_, i) => readOffer(inputs, i));
      const due = readDate(inputs.due);
      const basis = readBasis(inputs);
      const cutoffs = readCutoffs(inputs);
      if (!inputs.scope.checked) reportError(inputs.scope, '请先核对并勾选确认。两家的交付范围、币种或税费计算方式不同，就不能直接比较。');
      const invalid = root.querySelector('[aria-invalid]');
      if (invalid) {
        const details = invalid.closest('details');
        if (details) details.open = true;
        invalid.focus({ preventScroll: true });
        invalid.closest('.ship-off-field').scrollIntoView({ block: 'center' });
        return;
      }
      result.innerHTML = resultMarkup(offers, due, !banner.hidden, basis);
      const days = [due, ...offers.map(o => o.arrival)].filter(Boolean).map(day => {
        const end = new Date(day.text + 'T00:00:00');
        return end.setDate(end.getDate() + 1);
      });
      deadlines = { cutoffs, days };
      for (const section of result.querySelectorAll('details')) {
        section.addEventListener('toggle', () => {
          if (section.open && section.isConnected) section.scrollIntoView({ block: 'nearest' });
        });
      }
      compared = true;
      for (const field of amounts) entered.set(field, priceKey(field));
      review.hidden = true;
      find('direction').textContent = label ? label + ' · ' : '';
      inquiry.hidden = true;
      inquiry.textContent = '';
      result.hidden = false;
      refresh();
      result.focus({ preventScroll: true });
      result.scrollIntoView({ block: 'start' });
    });
    return { refresh, invalidateInquiry };
  }

  window.ShippingOffers = { mount };
})();
