// A quote belongs to one voyage and one box type. No order, carrier or storage access.
(function () {
  'use strict';
  const DAY = 86400000;
  const beijing = ms => new Date(ms + 8 * 3600000).toISOString().slice(0,16);
  function minute(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d$/.test(value)) return null;
    const local = value.replace(' ', 'T');
    const time = Date.parse(local + ':00+08:00');
    return Number.isFinite(time) && beijing(time) === local ? time : null;
  }
  function count(value, zero = false) {
    return typeof value === 'string' && /^(?:0|[1-9]\d{0,5})$/.test(value) &&
      (zero || value !== '0') ? Number(value) : null;
  }
  function cents(value) {
    if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(value)) return null;
    const [integer, fraction = ''] = value.split('.');
    return BigInt(integer + fraction.padEnd(2,'0'));
  }
  function amount(value) {
    if (value < 0n) return '-' + amount(-value);
    return String(value / 100n) + '.' + String(value % 100n).padStart(2,'0');
  }
  const boxes = { '20GP':'20 尺普柜', '40GP':'40 尺普柜', '40HQ':'40 尺高柜' };
  const units = ['USD','CNY','EUR','HKD','SGD','THB','VND','JPY'];
  const cutoffs = [
    ['si','submit','交提单资料'],
    ['vgm','weigh','报箱重'],
    ['gate','ready','货物进场']
  ];
  const schedule = (value, now) => {
    if (!value) return '缺时间';
    if (/^\d{4}-\d\d-\d\d$/.test(value) && minute(value+' 00:00') !== null) {
      return value < beijing(now).slice(0,10) ? '已过' : '缺时分';
    }
    const at = minute(value);
    return at === null ? '缺时间' : at <= now ? '已过' : '';
  };

  function review(q, input, now) {
    const row = q.row || {};
    const risks = [];
    const issues = [];
    const qty = count(input.qty);
    const sizeKnown = Object.hasOwn(boxes, input.box);
    const available = count(q.capacity, true);
    const until = minute(q.until);
    const expired = until !== null && until <= now;
    // A held space can lapse before the rate, or survive a price change.
    const split = q.splitValidity === true;
    const spaceUntil = split ? minute(q.spaceUntil) : until;
    const spaceExpired = spaceUntil !== null && spaceUntil <= now;
    const currency = units.includes(q.currency);
    const changedSource = !!q.source && !!q.boundSource && q.boundSource !== q.source;
    const source = typeof q.source === 'string' && q.source.trim() && !changedSource;
    const day = beijing(now).slice(0,10);
    const issued = minute(row.updated + ' 00:00');
    const old = issued === null || day < row.updated || day > beijing(issued + 7 * DAY).slice(0,10);
    const departure = schedule(row.depart, now);
    const arrival = schedule(row.arrive, now);
    if (old) issues.push('先向货代要最新船期表');
    if (departure === '已过' || arrival === '已过') issues.push('已过计划开船或到港时间，另问下一班');
    else if (departure === '缺时间' || arrival === '缺时间') issues.push('请补全船期');
    else if (departure) risks.push('离港只给了日期，请问具体时间');
    const stale = old || departure === '已过' || arrival === '已过' ||
      departure === '缺时间' || arrival === '缺时间';
    if (!sizeKnown || qty === null) issues.push('选箱型，填要发的整柜数');
    if (changedSource) issues.push('货代已换，原数字还在。请在报价页按新回复核对后确认');
    else if (!source) issues.push('给这份报价起个名字，方便找回原件');
    if (until === null) issues.push('请问报价有效到哪天几点');
    if (expired) issues.push(split ? '报价已过期，请重新问价' : '报价已过期，重新问价和余舱');
    if (!currency) issues.push('确认用哪种货币结算');
    if (q.extraCurrency && q.extraCurrency !== q.currency) issues.push('费用币种混用，请货代统一后再算');
    let capacityState = 'unknown', shortage = null;
    if (stale || spaceExpired) capacityState = 'expired';
    else if (spaceUntil !== null && source && qty !== null && sizeKnown && available !== null) {
      shortage = Math.max(0, qty - available);
      capacityState = available === 0 ? 'none' : shortage ? 'short' : 'enough';
    }
    if (capacityState === 'unknown') risks.push(spaceUntil === null && available !== null ?
      '请问舱位能保留到几点' : '问清这个箱型能接几个柜，没回复请留空');
    if (spaceExpired) risks.push('舱位保留期已过，请重新确认能接几个柜');
    if (shortage) risks.push('还差 ' + shortage + ' 个柜，先问能否补足或分批走');
    const price = cents(q.price), extra = cents(q.extra), doc = cents(q.document);
    const bills = count(q.bills);
    if (price === null) issues.push('请核对每柜海运费');
    if (extra === null) issues.push('请确认每柜附加费，已含才填 0');
    if (doc === null) issues.push('请确认每票费用，已含才填 0');
    else if (doc > 0n && bills === null) issues.push('确认分几票收费');
    let total = null, formula = '';
    if (!issues.length) {
      const billCount = doc ? bills : 0;
      total = amount((price + extra) * BigInt(qty) + doc * BigInt(billCount));
      formula = '('+q.price+' + '+q.extra+') × '+qty+(doc ? ' + '+q.document+' × '+billCount : '');
    }
    const times = cutoffs.map(([key, plan, label]) => {
      const close = minute(row[key]), own = minute(q[plan]);
      const margin = close !== null && own !== null ? (close - own) / 60000 : null;
      let text = '';
      if (close === null) text = '请问' + label + '的截止时间';
      else if (close <= now) text = label+'已截止，如未办妥请马上联系货代';
      else if (own === null) text = label + '须在 ' + row[key] + ' 前完成';
      else if (margin < 0) text = label + '预计晚 ' + (-margin) + ' 分钟';
      else if (margin === 0) text = label + '正好卡在截止时间，没有余量';
      else if (own <= now) text = '已过预计' + label + '时间，请核对是否办完';
      else if (margin <= 30) text = label + '只剩 ' + margin + ' 分钟余量';
      const plannedTimePassed = own !== null && own <= now;
      return {key, label, close, margin, text, plannedTimePassed, closed:close !== null && close <= now};
    }).sort((a,b) => (a.close ?? Infinity) - (b.close ?? Infinity));
    const due = minute(input.delivery), eta = minute(row.arrive);
    const hours = typeof q.hours === 'string' && /^(?:0|[1-9]\d{0,3})(?:\.\d{1,2})?$/.test(q.hours) ? Number(q.hours) : null;
    const deliveryMinutes = due !== null && eta !== null && hours !== null && !stale ?
      Math.floor((due - eta - Math.round(hours * 3600000)) / 60000) : null;
    if (deliveryMinutes === null && !stale) risks.push('核对到港时分、清关送仓用时和客户收货期限');
    if (deliveryMinutes !== null && deliveryMinutes <= 0) {
      risks.push(deliveryMinutes ? '预计送仓晚 '+(-deliveryMinutes)+' 分钟' : '送仓时间没有余量');
    }
    return {total, formula, shortage, capacityState, deliveryMinutes, times, issues, departure, arrival,
      stale, expired, spaceExpired, spaceUnknown:spaceUntil === null, changedSource,
      risks:[...issues, ...times.map(t => t.text).filter(Boolean), ...risks]};
  }
  function evaluate(input, now = Date.now()) {
    const quotes = input.quotes.slice(0,2);
    const rows = quotes.map(q => review(q,input,now));
    const [a,b] = quotes;
    const reasons = [];
    let difference = null;
    if (a && b) {
      const key = typeof window === 'undefined' ? require('./shipping-calls.js').portKey : window.YangpuPortKey;
      const same = field => a.row?.[field] && b.row?.[field] && key(a.row[field]) === key(b.row[field]);
      if (!same('from') || !same('to')) reasons.push('起运港、目的港或方向不同，请分开核对');
      if (a.currency !== b.currency) reasons.push('币种不同，请货代改成同一种货币');
      if (!['port','door'].includes(a.scope) || a.scope !== b.scope) reasons.push('先确认两份费用都算到同一地点');
      if (!['net','gross'].includes(a.tax) || a.tax !== b.tax) reasons.push('确认两份报价都含税或都不含税');
      if (rows.some(r => r.total === null)) reasons.push('请先补齐两份有效报价');
      if (input.confirmed !== true) reasons.push('核对货物、箱型、费用项目和有效期后，再勾选确认');
      // Batch totals already have exactly two decimals and may exceed unit-price limits.
      const batch = row => BigInt(row.total.replace('.', ''));
      if (!reasons.length) difference = amount(batch(rows[0]) - batch(rows[1]));
    }
    return {rows, difference, reasons};
  }
  // Draft each question from one reply only. Never pass in the other firm's rate or contact.
  function questions(q, r, qty, box, delivery, example) {
    const row = q.row;
    const lines = [];
    const sample = example || String(row.source || '').includes('虚构') ? '【虚构示例，仅供练习】' : '';
    const need = count(qty) && Object.hasOwn(boxes,box) ? '需要 '+qty+' 个'+boxes[box]+'。' : '';
    lines.push(sample+row.from+'到'+row.to+'，'+row.ship+' '+row.voyage+'，计划 '+row.depart+' 开。'+need+'以下时间均按北京时间。');
    if (r.stale) {
      lines.push('请发这条线的最新船期。如果这班已经开了，请改报下一班的截止时间、舱位和费用。');
      return lines.join('\n');
    }
    const urgent = r.times.filter(t => t.close !== null && t.text &&
      ((t.margin !== null && t.margin <= 0) || t.plannedTimePassed || t.closed));
    for (const t of urgent) {
      const info = t.closed ? '已到截止时间' : t.plannedTimePassed ? '已过预计办理时间' :
        t.margin === 0 ? '按计划刚好到点' : '预计晚 '+(-t.margin)+' 分钟';
      lines.push(t.label+'截止 '+row[t.key]+'，'+info+'。还能办理吗？最晚几点办完？');
    }
    const missing = r.times.filter(t => t.close === null).map(t => t.label);
    if (missing.length) lines.push('请补充'+missing.join('、')+'的截止时间。');
    if (r.changedSource) lines.push('请按这批货重新确认运价和能接的柜数，写明各自的有效期。');
    else {
      if (r.spaceExpired) lines.push('原舱位保留期已过，请重新确认能接几个柜、能留到几点。');
      else if (r.shortage) lines.push('还差 '+r.shortage+' 个柜，能补足吗？如果分批走，要多付哪些费用？');
      else if (r.capacityState === 'unknown') lines.push('请确认这个箱型能接几个柜、舱位能保留到几点。');
      else lines.push('请确认能否整批锁舱，并告知订舱截止时间。');
      if (r.expired) lines.push('原报价已过期，请另报最新价格和有效期。');
      else if (minute(q.until) === null) lines.push('请确认运价有效到哪天几点。');
    }
    if (r.departure === '缺时分' || r.arrival === '缺时分') lines.push('请补充预计离港和到港的具体时刻。');
    if (minute(delivery) !== null) {
      const target = delivery.replace('T',' ');
      const risk = r.deliveryMinutes < 0 ? '按原计划送仓会晚 '+(-r.deliveryMinutes)+' 分钟，' :
        r.deliveryMinutes === 0 ? '按原计划送仓没有余量，' : '';
      lines.push('客户最晚 '+target+' 收货。'+risk+'算上清关、提柜和配送，能按时送到吗？'+
        (r.deliveryMinutes !== null && r.deliveryMinutes <= 0 ? '如果赶不上，请报更早的班次。':''));
    }
    const range = r.changedSource || r.expired ? '' : q.scope;
    const scope = range === 'port' ? '现价只到目的港，请另列送仓费。' :
      range === 'door' ? '请确认送仓费是否全部包含。':'请说明费用算到目的港还是收货仓库。';
    lines.push(scope+'请用同一种货币分列每柜、每票的费用，注明是否含税。');
    return lines.join('\n');
  }
  if (typeof module === 'object' && module.exports) {
    module.exports = {evaluate,questions};
    return;
  }

  // Each imported row is an identity, not a ship name. A fresh paste cannot inherit a price.
  const drafts = new WeakMap();
  const examples = new Map();
  const tag = (name, text, style) => {
    const el = document.createElement(name);
    if (text) el.textContent = text;
    if (style) el.className = 'fit-' + style;
    return el;
  };
  function button(text, click, style) {
    const btn = tag('button',text,style);
    btn.type = 'button';
    btn.onclick = click;
    return btn;
  }
  function blank(row) {
    return {row, source:'', capacity:'', currency:'', extraCurrency:'', price:'', extra:'',
      document:'', bills:'', scope:'', tax:'', until:'', splitValidity:false, spaceUntil:'',
      hours:'', ready:'', submit:'', weigh:''};
  }
  function fresh(row, lanes, example = '') {
    return {
      example, lanes, qty:'', box:'', delivery:'', confirmed:false, active:example?'result':'cargo',
      quotes:[blank(row)], note:'', kept:new Map()
    };
  }
  function demo(inbound) {
    const today = beijing(Date.now()).slice(0,10);
    const add = (n,t) => beijing(minute(today+' 00:00') + n*DAY).slice(0,10)+' '+t;
    const label = inbound ? '进口' : '出口';
    if (!examples.has(label)) {
      const rows = [0,1].map(i => ({
        from:inbound?'林查班':'洋浦', to:inbound?'洋浦':'海防',
        ship:(inbound?['示例银帆','示例珍珠']:['示例红莲','示例青松'])[i],
        voyage:(inbound?'IN0':'OUT0')+(i+1), source:'虚构示例', updated:today,
        depart:inbound?add(3,i?'18:00':'16:00'):add(3+i,i?'16:00':'15:00'),
        arrive:add(6,(inbound?['23:30','19:00']:['08:00','09:00'])[i]),
        si:inbound?add(2,i?'12:00':'00:45'):add(i+1,'10:00'),
        vgm:inbound?add(2,i?'11:00':'10:00'):add(i+1,'11:00'),
        gate:add(i+2,inbound&&!i?'13:10':'13:00')
      }));
      const ex = fresh(rows[0],rows,label);
      ex.qty = inbound?'2':'4';
      ex.box = inbound?'20GP':'40HQ';
      ex.delivery = add(7,'10:00').replace(' ','T');
      ex.confirmed = true; // Only the explicitly fictional scenario has matching terms by construction.
      ex.quotes = rows.map((row,i) => ({
        ...blank(row), source:i?'虚构货代乙':'虚构货代甲', capacity:inbound?'2':String(3+i),
        currency:'USD', scope:'port', tax:'net', hours:'12',
        price:(inbound?['420','450']:['680','710'])[i],
        extra:(inbound?['25','10']:['40','10'])[i],
        document:(inbound?['70','80']:['90','70'])[i], bills:'1',
        until:add(1,'09:00').replace(' ','T'),
        ready:add(inbound?2:1,inbound?'13:00':'12:00').replace(' ','T'),
        submit:add(inbound?2:1,inbound?'00:50':'08:00').replace(' ','T'),
        weigh:add(inbound?2:1,'09:45').replace(' ','T')
      }));
      examples.set(label,ex);
    }
    show(examples.get(label));
  }

  function field(model, key, label, kind, change, hint) {
    const wrap = tag('label', '', 'field');
    const options = Array.isArray(kind);
    const input = tag(options ? 'select':'input');
    if (options) {
      for (const item of kind) {
        const [value, text] = Array.isArray(item)? item : [item,item];
        input.add(new Option(text,value));
      }
    } else {
      input.type = kind === 'time' ? 'datetime-local' : 'text';
      if (kind === 'number' || kind === 'decimal') input.inputMode = kind === 'number'?'numeric':'decimal';
      input.maxLength = key === 'source'?40:20;
      if (hint) input.placeholder = hint;
      input.spellcheck = false;
    }
    input.autocomplete = 'off';
    input.dataset.fit = key;
    input.value = model[key] || '';
    input.addEventListener(options?'change':'input', () => {
      model[key] = input.value.trim();
      change(key, input);
    });
    wrap.append(tag('span',label), input);
    return wrap;
  }
  const nameAt = i => i ? '乙':'甲';
  // A typed amount only has meaning in the currency in which it was quoted.
  function currencyChanged(q, previous, changeMain, panel) {
    if (!previous && !q.moneyByCurrency) return false;
    const now = [q.currency,q.extraCurrency || q.currency];
    const old = changeMain ? [previous,q.extraCurrency || previous] : [q.currency,previous];
    const data = q.moneyByCurrency || (q.moneyByCurrency = new Map());
    let changed = false;
    for (const [key, idx] of [['price',0],['extra',1],['document',1]]) {
      if (old[idx] === now[idx]) continue;
      if (old[idx]) data.set(key+old[idx],q[key]);
      q[key] = data.get(key+now[idx]) || (old[idx] ? '' : q[key]);
      panel.querySelector('[data-fit="'+key+'"]').value = q[key];
      changed = true;
    }
    return changed;
  }
  const voyage = r => r.ship+' · '+r.voyage;
  function groupKey(d) { return JSON.stringify([d.box,d.qty]); }
  function remember(d) {
    d.kept.set(groupKey(d),d.quotes);
  }
  function pickCargo(d) {
    const prior = d.kept.get(groupKey(d));
    d.quotes = prior || d.quotes.map(q => blank(q.row));
    d.note = prior ? '已找回这个箱型和数量的原稿，请重新确认价格和余舱。':
      '更换箱型或数量后要重新问价。切回原来的组合可以找回旧稿。';
  }

  function cargo(d, panel, change) {
    panel.append(tag('h3','这批货要发几个柜？'));
    const grid = tag('div','','grid');
    grid.append(field(d,'box','箱型',[['','请选择'],...Object.entries(boxes)],change),
      field(d,'qty','整批柜数','number',change,'如 4'),
      field(d,'delivery','客户最晚收货时间（选填）','time',change));
    grid.lastChild.classList.add('fit-wide');
    panel.append(grid, tag('p','如果客户要求送到仓库，记得再算上清关、提柜和送货时间。','help'));
  }
  function validityFields(q, update) {
    const group = tag('div','','validity');
    group.classList.add('fit-wide');
    const price = field(q,'until','','time',update);
    const label = tag('label','','confirm');
    const toggle = tag('input');
    toggle.type = 'checkbox';
    toggle.dataset.fit = 'splitValidity';
    toggle.checked = q.splitValidity === true;
    const space = field(q,'spaceUntil','舱位保留到（没说就留空）','time',update);
    const display = () => {
      price.querySelector('span').textContent = toggle.checked ? '运价有效到' : '运价和舱位都有效到';
      space.hidden = !toggle.checked;
      space.querySelector('input').disabled = !toggle.checked;
    };
    toggle.onchange = () => {
      q.splitValidity = toggle.checked;
      // A price must not silently extend an expired or unknown space allocation.
      if (!toggle.checked && q.until !== q.spaceUntil) {
        q.previousRateDeadline = q.until;
        q.until = '';
      } else if (toggle.checked && !q.until && q.previousRateDeadline) {
        q.until = q.previousRateDeadline;
      }
      q.previousRateDeadline = toggle.checked ? '' : q.previousRateDeadline;
      price.querySelector('input').value = q.until;
      display();
      update('splitValidity',toggle);
    };
    label.append(toggle,tag('span','两项期限不同，或只知道其中一项'));
    group.append(price,label,space);
    display();
    return group;
  }
  function quote(d, i, panel, change, switchRow) {
    const q = d.quotes[i], row = q.row;
    const hasTerms = () => !!(q.price || q.capacity || q.until || q.spaceUntil || q.document || q.extra);
    function bindSource() {
      if (!q.boundSource && q.source && hasTerms()) q.boundSource = q.source;
    }
    bindSource();
    const meta = tag('div','','voyage');
    if (i && d.lanes.length > 1) {
      const options = d.lanes.map((r,j) => [String(j),r.voyage+' · '+r.ship+' · '+r.depart+' 开']);
      meta.append(field({sailing:String(d.lanes.indexOf(row))},'sailing','乙报价对应的航次', options,
        (_,input) => switchRow(d.lanes[Number(input.value)])));
    } else {
      meta.append(tag('strong',voyage(row)));
    }
    meta.append(tag('p',row.depart+' 开 → '+row.arrive+' 到'),
      tag('p',row.source+' · 船期更新于 '+row.updated,'help'));
    panel.append(meta);
    const grid = tag('div','','grid');
    const verify = button('已按新回复核对金额、舱位和期限', () => {
      q.boundSource = q.source;
      verify.hidden = true;
      const input = grid.querySelector('[data-fit="source"]');
      input.focus();
      change('source',input);
    },'recheck');
    verify.classList.add('fit-wide');
    const syncSource = () => { verify.hidden = !q.source || !q.boundSource || q.source === q.boundSource; };
    syncSource();
    let main = q.currency, additional = q.extraCurrency || q.currency;
    const update = (key,input) => {
      if (key !== 'source') bindSource();
      syncSource();
      const changed = (key === 'currency' || key === 'extraCurrency') &&
        currencyChanged(q, key === 'currency' ? main : additional, key === 'currency', panel);
      main = q.currency;
      additional = q.extraCurrency || q.currency;
      change(key,input,changed);
    };
    const add = (...args) => grid.append(field(q,...args.slice(0,3),update,args[3]));
    add('source','报价来自谁','text','用简称，如货代甲');
    grid.lastChild.querySelector('input').addEventListener('blur',bindSource);
    add('capacity','最多能接几柜','number','没回复就留空');
    grid.append(verify);
    grid.append(validityFields(q,update));
    add('currency','海运费币种',[['','选择币种'],...units]);
    add('price','每柜海运费','decimal');
    add('extraCurrency','附加费和票费币种',[['','同海运费'],...units]);
    add('extra','另付每柜附加费','decimal');
    add('document','另付每票费用','decimal');
    add('bills','按几票收','number');
    add('scope','费用算到哪里',[['','还没问清'],['port','目的港'],['door','收货仓库']]);
    add('tax','报价含税吗',[['','还没问清'],['net','不含税'],['gross','含税']]);
    panel.append(grid,tag('p','已含在海运费里的项目填 0，没问清就留空。不同币种的费用请货代统一报价。','help'));
    const timing = tag('details','','more');
    timing.append(tag('summary','核对交单、进场和送仓时间'));
    for (const [key, plan, label] of cutoffs) {
      timing.append(field(q,plan,'预计'+label+' · 截止 '+(row[key] || '请问货代'),'time',change));
    }
    timing.append(field(q,'hours','到港后还要几小时送到仓库','decimal',change,'含清关、提柜及配送'));
    panel.append(timing);
  }
  function number(value) {
    const [whole, decimal] = value.split('.');
    return whole.replace(/\B(?=(\d{3})+(?!\d))/g,',')+'.'+decimal;
  }
  function marginText(n) {
    if (n === null) return '送仓时间还算不出';
    if (!n) return '正好到期，没有余量';
    const minutes = Math.abs(n);
    const duration = minutes >= 120 && minutes%60 === 0 ? (minutes/60)+' 小时' : minutes+' 分钟';
    return '预计送仓'+(n>0?'早 ':'晚 ')+duration;
  }
  function reportLine(d, result, i) {
    const q = d.quotes[i], r = result.rows[i];
    const part = tag('section','','report');
    const title = tag('h3',nameAt(i)+' · '+voyage(q.row));
    const money = r.total !== null ? q.currency+' '+number(r.total):'暂不计总价';
    title.append(tag('strong',money));
    const capacity = r.changedSource ? '请先核对新货代的余舱' : {
      unknown:r.spaceUnknown && q.capacity ? '舱位能保留多久还没问清' : '能接几个柜还没问清',
      expired:r.stale ? '船期需要重新确认' : '舱位保留期已过，请重新问余舱',
      none:'回复暂时没有余舱', short:'还差 '+r.shortage+' 个柜', enough:'按回复，柜数够'
    }[r.capacityState];
    const room = r.shortage !== null ? '（回复 '+q.capacity+'，需要 '+d.qty+'）':'';
    const range = q.scope === 'port' ? '只算到目的港，送仓另计' : q.scope === 'door' ? '算到收货仓库' : '费用算到哪里待确认';
    const tax = q.tax === 'net' ? '不含税' : q.tax === 'gross' ? '含税' : '含税情况待确认';
    part.append(title,tag('p',range+' · '+tax,'help'),tag('b',capacity+room,r.capacityState==='enough'?'ok':'risk'));
    if (q.splitValidity) {
      part.append(tag('p','运价到 '+(q.until?.replace('T',' ')||'待确认')+
        ' · 舱位到 '+(q.spaceUntil?.replace('T',' ')||'待确认'),'help'));
    }
    if (r.total) part.append(tag('p',r.formula+' = '+q.currency+' '+number(r.total),'math'));
    if (r.issues.length) part.append(tag('p',r.issues.join('。')+'。','risk'));
    const timePrefix = r.deliveryMinutes !== null && (r.expired || r.spaceExpired) ? '按原船期估算，' : '';
    if (d.delivery) part.append(tag('p',timePrefix+marginText(r.deliveryMinutes),
      r.deliveryMinutes > 0 ? 'ok':'risk'));
    if (r.departure === '缺时分') part.append(tag('p','离港只给了日期，请向货代问清开船时刻。','risk'));
    if (r.arrival === '缺时分') part.append(tag('p','到港只给了日期，送仓时间待确认。','risk'));
    const absent = r.times.filter(t => t.close === null);
    if (absent.length) part.append(tag('p',absent.map(t => t.label).join('、')+'的截止时间待确认。','risk'));
    const warning = r.times.filter(t => t.text && t.close !== null &&
      (t.close <= Date.now() || t.plannedTimePassed || (t.margin !== null && t.margin <= 30)));
    if (warning.length) part.append(tag('p',warning.map(t => t.text).join('。'),'risk'));
    const more = tag('details','','more');
    more.append(tag('summary','看船期、报价来源和三项截止'));
    more.append(tag('p',voyage(q.row)+' · '+q.row.depart+' 开，'+q.row.arrive+' 到'),
      tag('p','船期来自'+q.row.source+'，更新于 '+q.row.updated),
      tag('p',r.changedSource ? '货代名称已改，原回复的金额和期限尚未重新核实。' :
        '报价来自'+(q.source||'待补')+'，'+(q.splitValidity?'运价':'运价和舱位')+
        '有效至 '+(q.until?.replace('T',' ')||'待确认')));
    if (q.splitValidity && !r.changedSource) more.append(tag('p',q.spaceUntil ?
      '舱位保留到 '+q.spaceUntil.replace('T',' ') : '货代还没确认舱位能保留多久。'));
    for (const item of r.times) {
      const info = item.text || item.label+'预计提前 '+item.margin+' 分钟';
      more.append(tag('p',info+(item.close && item.margin !== null ? ' · 截止 '+q.row[item.key]:'')));
    }
    more.append(tag('p','到港后送仓用时 '+(q.hours?q.hours+' 小时':'待补')+'，最晚收货 '+(d.delivery?.replace('T',' ')||'待补')));
    part.append(more);
    return part;
  }
  function renderResult(d, panel, result, select, check) {
    const {rows, difference, reasons} = result;
    if (rows.length === 2) {
      const headline = tag('section','','headline');
      const gap = difference && number(difference.replace('-',''));
      const title = difference === null ? '暂不比较高低' : difference === '0.00' ?
        '两份整批估价相同' : (difference.startsWith('-')?'甲':'乙')+'的整批估价低 '+d.quotes[0].currency+' '+gap;
      headline.append(tag('h3',title));
      for (const reason of reasons) headline.append(tag('p',reason+'。'));
      rows.forEach((r,i) => {
        const parts = [];
        if (r.departure === '缺时分') parts.push('开船时刻待确认');
        if (r.expired) parts.push('报价已过期');
        if (r.spaceExpired && !r.stale) parts.push('舱位保留期已过');
        if (r.shortage) parts.push('差 '+r.shortage+' 个柜');
        if (r.capacityState === 'unknown' && r.total) parts.push('余舱未确认');
        if (r.deliveryMinutes !== null && r.deliveryMinutes <= 0) parts.push(marginText(r.deliveryMinutes));
        const missed = r.times.find(t => t.close && (t.close <= Date.now() || (t.margin !== null && t.margin <= 0)));
        if (missed) parts.push(missed.text);
        if (parts.length) headline.append(tag('p',nameAt(i)+' · '+parts.join('，')+'。'));
      });
      if (!reasons.length) {
        if (d.quotes[0].row === d.quotes[1].row) headline.append(tag('p','两家报的是同一班船，余舱不能相加。'));
        headline.append(tag('p','只按所填费用估算。订舱前还要确认能否整批接货和按时交付。'));
      }
      panel.append(headline);
      const label = tag('label','','confirm');
      const input = tag('input');
      input.type = 'checkbox';
      input.dataset.fit = 'confirmed';
      input.checked = d.confirmed;
      label.append(input,tag('span',d.example ? '示例假设两份报价是同一批货、同一箱型，费用项目和税费一致':
        '我已核对是同一批货、同一箱型，费用项目、计价范围和税费一致'));
      input.onchange = () => check(input.checked);
      panel.append(label);
    } else {
      panel.append(tag('h3','这份报价能接下整批货吗？'));
    }
    rows.forEach((r,i) => {
      const line = reportLine(d,result,i);
      line.append(button('修改'+nameAt(i)+'报价',() => select(i),'link'));
      panel.append(line);
    });
    const follow = tag('details','','more');
    follow.append(tag('summary','接下来问货代什么？'));
    rows.forEach((r,i) => {
      const q = d.quotes[i];
      const label = nameAt(i)+' · '+voyage(q.row);
      const draft = tag('textarea','', 'questions');
      draft.readOnly = true;
      draft.rows = 5;
      draft.setAttribute('aria-label',label+'的补问草稿');
      draft.spellcheck = false;
      draft.value = questions(q,r,d.qty,d.box,d.delivery,d.example);
      follow.append(tag('strong',label),draft,button('选中'+nameAt(i)+'的草稿',() => {
        draft.focus();
        draft.select();
      },'link'));
    });
    follow.append(tag('p','仅生成文字，不会发送。复制前请核对航次、时间和柜数。','help'));
    panel.append(follow);
  }
  function show(d) {
    const dialog = tag('dialog');
    dialog.id = 'ship-fit';
    dialog.setAttribute('data-companion-exclude','');
    dialog.setAttribute('aria-labelledby','fit-title');
    const heading = tag('header');
    const title = tag('h2','按船期核报价');
    title.id = 'fit-title';
    const close = button('关闭',() => dialog.close(),'link');
    close.autofocus = true;
    heading.append(title,close);
    const scroll = tag('div','','body');
    const lead = tag('div','','lead');
    const nav = tag('div','','steps');
    const panel = tag('div','','panel');
    const note = tag('p','','notice');
    note.setAttribute('role','status');
    const footer = tag('footer');
    scroll.append(lead,nav,note,panel);
    dialog.append(heading,scroll,footer);
    const source = d.quotes[0].row;
    const demoData = !!d.example || d.lanes.some(row => row.source.includes('虚构'));
    function select(which, focus=true) {
      if (which === 1 && d.quotes.length < 2) {
        d.quotes.push(blank(source));
        d.confirmed = false;
        d.note = '可填同一航次的另一份报价。换航次时请核对船名和离港时间。';
      }
      d.active = which;
      paint();
      scroll.scrollTop = 0;
      if (focus) {
        const current = nav.querySelector('[aria-pressed="true"]');
        current.focus({preventScroll:true});
      }
    }
    function switchRow(row) {
      // Never attach the old capacity, fees or deadlines to a different voyage.
      d.quotes[1] = blank(row);
      d.confirmed = false;
      d.note = '已换航次，乙的金额、余舱和时间请按新回复重新填。';
      select(1);
      panel.querySelector('[data-fit="sailing"]').focus();
    }
    function change(key, input, currencyShift = false) {
      d.confirmed = false;
      if (key === 'box' || key === 'qty') {
        pickCargo(d);
        remember(d);
        if (![...d.kept.values()].some(list => list.some(q => q.source || q.price || q.capacity)) || !d.box || !d.qty) d.note = '';
      } else {
        d.note = '你改了内容，请重新核对后再比较。';
      }
      if (currencyShift) d.note = '没有自动换汇。只显示当前币种下填过的金额，请按原报价核对。';
      const current = d.quotes[d.active];
      if (current?.boundSource && current.source && current.source !== current.boundSource) {
        d.note = '货代名称已改，表内保留的是原稿。请按新回复核对后再确认。';
      }
      if (key === 'splitValidity') d.note = input.checked ? '两项分别填写。没问到的时间留空。' :
        '请核对两项共同的有效期，不确定时请分开填写。';
      if (input.validity.badInput) d.note = '时间还没填完，请补齐。';
      note.textContent = d.note;
      snapshot = JSON.stringify(evaluate(d));
      showLead();
    }
    function showLead() {
      const route = source.from+' → '+source.to;
      const qty = boxes[d.box] && count(d.qty) ? ' · '+d.qty+' 个'+boxes[d.box] : '';
      lead.replaceChildren(tag('strong',route+qty));
      if (d.active === 'cargo') lead.append(tag('p','甲 · '+voyage(source)+' · '+source.depart+' 开','help'));
      if (d.example) {
        const swap = button(d.example==='出口'?'试进口例子':'试出口例子',() => {
          dialog.close();
          demo(d.example==='出口');
        },'link');
        lead.append(swap);
      }
      lead.append(tag('p',(demoData?'虚构示例 · ':'手填估算 · ')+'北京时间。只留在本页，刷新后清空。','help'));
    }
    function moveNext() {
      if (d.active === 'cargo') {
        const key = !boxes[d.box]?'box':count(d.qty)===null?'qty':'';
        if (key) {
          note.textContent = '请选择箱型，柜数填 1 到 999999 之间的整数。';
          panel.querySelector('[data-fit="'+key+'"]').focus();
          return;
        }
      }
      select(d.active === 'cargo'?0:'result');
    }
    let snapshot = '';
    function refresh() {
      if (!dialog.open) return;
      const result = evaluate(d);
      const key = JSON.stringify(result);
      if (snapshot && snapshot !== key) {
        d.confirmed = false;
        d.note = '时间已变化，请重新核对截止时间、报价和余舱。';
        note.textContent = d.note;
        if (d.active === 'result') paint();
      }
      snapshot = JSON.stringify(evaluate(d));
    }
    function check(value) {
      d.confirmed = value;
      d.note = '';
      paint();
      panel.querySelector('[data-fit="confirmed"]').focus({preventScroll:true});
      scroll.scrollTop = 0;
    }
    function paint() {
      showLead();
      nav.replaceChildren();
      const items = [['cargo','货物'],[0,'甲报价'],[1,d.quotes.length > 1?'乙报价':'+ 乙报价'],['result','看结果']];
      for (const [step,label] of items) {
        const btn = button(label,() => {
          if (step !== 'cargo' && d.active === 'cargo' && (!boxes[d.box] || count(d.qty) === null)) moveNext();
          else select(step);
        });
        btn.setAttribute('aria-pressed',String(d.active === step));
        nav.append(btn);
      }
      note.textContent = d.note;
      panel.replaceChildren();
      footer.replaceChildren();
      const result = evaluate(d);
      snapshot = JSON.stringify(result);
      if (d.active === 'result') {
        renderResult(d,panel,result,select,check);
        if (d.quotes.length === 1) footer.append(button('再加一份报价',() => select(1),'primary'));
        else footer.append(button('回到船期',() => dialog.close(),'primary'));
      } else {
        if (d.active === 'cargo') cargo(d,panel,change);
        else quote(d,d.active,panel,change,switchRow);
        if (d.active === 0) footer.append(button(d.quotes.length > 1 ? '去看乙报价':'再加一份',() => select(1),'link'));
        footer.append(button(d.active === 'cargo'?'填甲报价':'看核对结果',moveNext,'primary'));
      }
    }
    remember(d);
    document.body.append(dialog);
    paint();
    dialog.showModal();
    const timer = setInterval(refresh,1000);
    const signal = new AbortController();
    for (const type of ['pageshow','focus','visibilitychange']) {
      (type==='visibilitychange'?document:window).addEventListener(type,refresh,{signal:signal.signal});
    }
    dialog.onclose = () => {
      if (!d.example) d.confirmed = false;
      clearInterval(timer);
      signal.abort();
      dialog.remove();
    };
  }
  function open(row, lanes) {
    if (!drafts.has(row)) drafts.set(row,fresh(row,lanes));
    show(drafts.get(row));
  }
  window.ShippingFit = {open,demo};
})();
