/** 海运运价：核对货代填报表、筛选可展示的运价、按路径查询。金额以分为单位的整数计算，不折算汇率、不跨币种比较 */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const P = node ? require('./freight-ports.js') : root.HainanSeaPorts;

  const SHEET = '运价填报';
  const HEAD_ROW = 6; // 列标题所在行，其下一行起为数据
  const LAST_ROW = 500; // 读取的行数上限，超出的拒绝读取
  const ISLES = ['洋浦', '海口'];
  const BOXES = ['20GP', '40GP', '40HQ', '40RH'];
  const CCY = { USD: '美元', EUR: '欧元', CNY: '元' };
  const FAKE = /虚构/; // 填报单位名称含“虚构”的，为虚构数据
  const COLS = { A: '编号', C: '起运港', D: '目的港', E: '箱型', F: '有无报价', H: '船公司', I: '直达或中转', J: '中转港', K: '航程', L: '币种', M: '基本海运费', N: '燃油及低硫附加费', O: '旺季附加费', P: '其他海运附加费', R: '目的港码头费', S: '目的港单证费', T: '目的港免箱期', U: '价格性质', V: '单独有效期止', W: '备注' };
  const PRICES = { M: 'base', N: 'fuel', O: 'peak', P: 'other', R: 'thc', S: 'doc' };
  // 与填报模板“选项表”的写法一致：国家和地区名已含港名的，只写国家和地区
  const LABELS = P.ports.map(P.label);
  const LANDS = P.places('land').map((p) => p.name);
  /** 全角半角、大小写和空格不同的，统一为选项表的写法；不在选项表中的原样返回 */
  const norm = (s) => s.normalize('NFKC').replace(/\s+/g, '').toUpperCase();
  const KNOWN = new Map([...LABELS, ...ISLES, ...LANDS, ...BOXES, ...Object.keys(CCY)].map((v) => [norm(v), v]));
  const canon = (v) => KNOWN.get(norm(text(v))) || text(v);
  /** 手机号、座机号、微信等联系方式，以及不宜公开的说明 */
  const isPrivate = (s) => {
    const t = s.normalize('NFKC');
    return /1[3-9]\d{9}/.test(t.replace(/[\s.-]/g, '')) || /(?<!\d)0\d{2,3}[\s-]?\d{7,8}(?!\d)/.test(t) || /微信|电话|手机|QQ|@|外传|保密|成本|底价/i.test(t);
  };

  /* ---------- 基本换算 ---------- */
  const text = (v) => (v == null || typeof v === 'object' ? '' : String(v).trim());
  const dayMs = 86400000;
  /** 表格日期序号转为 2026-12-28；不是日期的返回空 */
  function isoDate(v, date1904) {
    if (v && v.date) return new Date(`${v.date}T00:00:00Z`).toJSON()?.slice(0, 10) === v.date && v.date > '2020' && v.date < '2100' ? v.date : '';
    if (typeof v !== 'number' || !(v > 0)) return '';
    const iso = new Date(Date.UTC(1899, 11, 30) + (Math.floor(v) + (date1904 ? 1462 : 0)) * dayMs).toISOString().slice(0, 10);
    return iso > '2020' && iso < '2100' ? iso : '';
  }
  const gapDays = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / dayMs);
  /** 北京时间的当天日期 */
  const today = (now) => new Date(now.getTime() + 8 * 3600000).toISOString().slice(0, 10);
  function money(cents, ccy) {
    const [int, dec] = (cents / 100).toFixed(2).split('.');
    return `${int.replace(/\B(?=(\d{3})+$)/g, ',')}${dec === '00' ? '' : `.${dec}`}${CCY[ccy]}`;
  }
  const isIsle = (name) => ISLES.includes(name);

  /* ---------- 核对一份填报表 ---------- */
  function checkHead(c) {
    const day = (ref) => isoDate(c[ref], c.date1904);
    const head = { unit: text(c.C2), person: text(c.F2), phone: text(c.J2), date: day('C3'), start: day('F3'), end: day('J3'), show: text(c.C4), named: text(c.F4) };
    const issues = [];
    [['unit', '填报单位'], ['person', '填报人'], ['phone', '联系电话']].forEach(([k, name]) => { if (!head[k]) issues.push(`缺${name}。`); });
    if (head.unit.length > 60) issues.push('填报单位名称过长。');
    [['date', '报价日期'], ['start', '有效期起'], ['end', '有效期止']].forEach(([k, name]) => { if (!head[k]) issues.push(`${name}未填写或不是日期。`); });
    if (head.date && head.start && head.end) {
      if (head.start > head.end || head.date > head.end) issues.push('有效期有误。');
      else if (gapDays(head.start, head.end) > 92 || Math.abs(gapDays(head.date, head.start)) > 60) issues.push('有效期超过92天，或起始日与报价日期相差超过60天，请核对。');
    }
    if (!['同意公开展示', '仅供内部参考'].includes(head.show)) issues.push('未选网站展示意见。');
    if (head.show === '同意公开展示' && !['同意', '不同意'].includes(head.named)) issues.push('未选是否公开单位名称。');
    return { head, issues };
  }
  function checkLane({ from, to, box }) {
    const issues = [];
    if (!from || !to || !box) return ['缺起运港、目的港或箱型。'];
    if (from === to) return ['起运港和目的港相同。'];
    if (isIsle(from) && isIsle(to)) return ['岛内港口之间的运价不在展示范围内。'];
    if (!isIsle(from) && !LABELS.includes(from)) issues.push('起运港不在选项表中。');
    if (!isIsle(to) && !LANDS.includes(to)) issues.push('目的港不在选项表中。');
    if (!BOXES.includes(box)) issues.push('箱型不在选项表中。');
    return issues;
  }
  /** 金额转为分；空白、文字、负数和超过两位小数的，记入问题 */
  function cents(v, name, issues) {
    if (text(v) === '') { issues.push(`缺${name}。`); return 0; }
    if (typeof v !== 'number' || !Number.isFinite(v)) { issues.push(`${name}须为数字。`); return 0; }
    if (v < 0) issues.push(`${name}不能小于0。`);
    if (v > 1e7) issues.push(`${name}数值过大。`);
    const n = Math.round(v * 100);
    if (Math.abs(v * 100 - n) > 1e-4) issues.push(`${name}最多两位小数。`);
    return n;
  }
  function checkRate(get, from, head, date1904) {
    const issues = [];
    const oneOf = (col, list) => { const v = canon(get(col)); if (!v) issues.push(`缺${COLS[col]}。`); else if (!list.includes(v)) issues.push(`${COLS[col]}须从选项中选择。`); return v; };
    const carrier = text(get('H'));
    if (!carrier) issues.push('缺船公司。'); else if (carrier.length > 40) issues.push('船公司名称过长。');
    const mode = oneOf('I', ['直达', '中转']);
    const via = text(get('J'));
    if (mode === '中转' && !via) issues.push('缺中转港。');
    if (mode === '直达' && via) issues.push('直达航线不应填写中转港。');
    if (via.length > 60) issues.push('中转港名称过长。');
    if (isPrivate(carrier) || isPrivate(via)) issues.push('船公司、中转港只填写名称，不得填写联系方式或内部说明。');
    const days = get('K');
    if (text(days) === '') issues.push('缺航程。'); else if (!Number.isInteger(days) || days < 1 || days > 200) issues.push('航程须为1至200的整数。');
    const ccy = oneOf('L', Object.keys(CCY));
    if (isIsle(from) && CCY[ccy] && ccy !== 'CNY') issues.push('内贸航线须用人民币报价。');
    const price = Object.fromEntries(Object.entries(PRICES).map(([col, key]) => [key, cents(get(col), COLS[col], issues)]));
    if (typeof get('M') === 'number' && price.base === 0) issues.push('基本海运费须大于0。');
    const free = text(get('T')) === '' ? null : get('T');
    if (free !== null && (!Number.isInteger(free) || free < 0 || free > 200)) issues.push('目的港免箱期须为整数天数。');
    const nature = oneOf('U', ['可订舱价', '参考价']);
    let end = head.end;
    if (text(get('V')) !== '' || (get('V') && get('V').date)) {
      end = isoDate(get('V'), date1904);
      if (!end) issues.push('单独有效期止不是日期。');
      else if (end < head.start || end < head.date || gapDays(head.date, end) > 180) issues.push('单独有效期止早于有效期起，或晚于报价日期180天以上，请核对。');
    }
    return { issues, rate: { carrier, via, days, ccy, ...price, total: price.base + price.fuel + price.peak + price.other, free, firm: nature === '可订舱价', start: head.start, end, date: head.date, more: Boolean(text(get('W'))) } };
  }
  function checkRow(c, line, head) {
    const get = (col) => c[`${col}${line}`];
    const row = { line, no: text(get('A')), from: canon(get('C')), to: canon(get('D')), box: canon(get('E')), state: 'bad', issues: [], rate: null };
    const quote = text(get('F'));
    if (!quote) return Object.keys(COLS).some((col) => col > 'F' && get(col) !== undefined && !(col === 'L' && isIsle(row.from))) ? { ...row, issues: ['未选有无报价。'] } : { ...row, state: 'empty' };
    if (quote === '无') return { ...row, state: 'none' };
    if (!['有', '单独询价'].includes(quote)) return { ...row, issues: ['有无报价须从选项中选择。'] };
    const lane = checkLane(row);
    if (quote === '单独询价') return lane.length ? { ...row, issues: lane } : { ...row, state: 'ask' };
    const { issues, rate } = checkRate(get, row.from, head, c.date1904);
    const all = [...lane, ...issues];
    return { ...row, state: all.length ? 'bad' : 'ok', issues: all, rate: all.length ? null : rate };
  }
  const refuse = (message) => { throw Object.assign(new Error(message), { name: 'SheetError' }); };
  /** 核对一份填报表。不采用表内的检查结果和合计，全部重新核对、计算 */
  function parse(c, file) {
    const moved = Object.entries(COLS).some(([col, name]) => !text(c[`${col}${HEAD_ROW}`]).replace(/\s/g, '').startsWith(name));
    if (moved) refuse('“运价填报”表的栏目与模板不一致，请使用原模板填写。');
    const { head, issues } = checkHead(c);
    const last = Object.keys(c).reduce((n, k) => Math.max(n, Number(k.replace(/^[A-Z]+/, '')) || 0), HEAD_ROW);
    if (last > LAST_ROW) refuse(`第${LAST_ROW}行以后仍有内容，请拆分为多份文件后再导入。`);
    const rows = [];
    for (let line = HEAD_ROW + 1; line <= last; line++) rows.push(checkRow(c, line, head));
    return { file, head, headIssues: issues, rows, demo: FAKE.test(head.unit) };
  }

  /* ---------- 合并多份填报表 ---------- */
  const unitKey = (f) => f.head.unit.normalize('NFKC').replace(/\s+/g, '');
  const laneKey = (r) => [r.from, r.to, r.box].join('|');
  const rateKey = (f, r) => [unitKey(f), laneKey(r), ...(r.rate ? [norm(r.rate.carrier), norm(r.rate.via)] : ['询价'])].join('|');
  const priceKey = (r) => (r.rate ? ['ccy', 'days', 'firm', 'free', 'start', 'end', ...Object.values(PRICES)].map((k) => r.rate[k]).join('|') : '');
  const meets = (a, b) => a.start <= b.end && b.start <= a.end; // 有效期重叠
  const OK = ['ok', 'ask'];
  /** 确定每份文件的状态、每行是否展示。同一单位有较新报价的，旧报价不再展示；仅供内部参考的不参与查重 */
  function review(input, day) {
    const list = input.map((f) => (f.head.date > day ? { ...f, headIssues: [...f.headIssues, '报价日期晚于导入当天，请核对。'] } : f));
    const latest = new Map();
    list.filter((f) => !f.headIssues.length).forEach((f) => { const k = unitKey(f); if (!latest.has(k) || latest.get(k) < f.head.date) latest.set(k, f.head.date); });
    const alive = (f, r) => (r.rate ? r.rate.end : f.head.end) >= day;
    const statusOf = (f) => {
      if (f.headIssues.length) return 'bad';
      if (f.head.date < latest.get(unitKey(f))) return 'old';
      if (f.head.end < day && !f.rows.some((r) => r.rate && alive(f, r))) return 'expired';
      return f.head.show === '仅供内部参考' ? 'internal' : 'open';
    };
    const files = list.map((f) => ({ ...f, status: statusOf(f) }));
    const open = files.filter((f) => f.status === 'open');
    const seen = new Map();
    open.forEach((f) => f.rows.filter((r) => OK.includes(r.state)).forEach((r) => { const k = rateKey(f, r); if (seen.has(k)) seen.get(k).push(r); else seen.set(k, [r]); }));
    /** 同一单位同日另有航线重叠的填报表，可能是更正版 */
    const overlapOf = (f) => {
      if (f.status !== 'open') return [];
      const lanes = new Set(f.rows.filter((r) => OK.includes(r.state)).map(laneKey));
      return open.filter((o) => o !== f && unitKey(o) === unitKey(f) && meets(o.head, f.head) && o.rows.some((r) => OK.includes(r.state) && lanes.has(laneKey(r)))).map((o) => o.file);
    };
    const named = (f) => open.filter((o) => unitKey(o) === unitKey(f)).every((o) => o.head.named === '同意'); // 意见不一致的，不公开名称
    const settle = (f, r) => {
      if (!OK.includes(r.state) || f.status !== 'open') return { ...r, shown: false };
      const same = seen.get(rateKey(f, r)).filter((x) => !r.rate || meets(x.rate, r.rate));
      if (new Set(same.map(priceKey)).size > 1) return { ...r, shown: false, state: 'bad', issues: ['同一航线、同一船公司重复填报且内容不同，请核对。'] };
      if (same[0] !== r) return { ...r, shown: false, state: 'dup' };
      return { ...r, shown: alive(f, r) };
    };
    return { files: files.map((f) => ({ ...f, overlap: overlapOf(f), named: named(f), rows: f.rows.map((r) => settle(f, r)) })) };
  }
  /** 生成网站数据：只含同意公开的有效运价，不含填报人、电话、备注和不公开的单位名称 */
  function publish(list, day) {
    const { files } = review(list, day);
    const open = files.filter((f) => f.rows.some((r) => r.shown));
    if (!open.length) throw new Error('没有可展示的运价。');
    if (new Set(open.map((f) => f.demo)).size > 1) throw new Error('虚构数据和真实运价不能一起导出，请分开导入。');
    const rows = open.flatMap((f) => f.rows.filter((r) => r.shown).map(({ from, to, box, rate }) => ({ from, to, box, unit: f.named ? f.head.unit : '', ...(rate || { ask: true, end: f.head.end }) })));
    return { v: 1, demo: open[0].demo, made: day, rows };
  }

  /* ---------- 网站数据：打包前校验、查询 ---------- */
  const isDay = (v) => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v);
  const isCents = (v) => Number.isInteger(v) && v >= 0;
  const FIELDS = { from: (v) => isIsle(v) || LABELS.includes(v), to: (v) => isIsle(v) || LANDS.includes(v), box: (v) => BOXES.includes(v), unit: (v) => typeof v === 'string' && v.length <= 60, end: isDay };
  const flag = (v) => typeof v === 'boolean';
  const RATE = { carrier: (v) => typeof v === 'string' && v.length > 0 && v.length <= 40, via: (v) => typeof v === 'string' && v.length <= 60, days: (v) => Number.isInteger(v) && v > 0, ccy: (v) => Boolean(CCY[v]), ...Object.fromEntries([...Object.values(PRICES), 'total'].map((k) => [k, isCents])), free: (v) => v === null || isCents(v), firm: flag, start: isDay, date: isDay, more: flag };
  function checkData(d) {
    if (!d || d.v !== 1 || !flag(d.demo) || !isDay(d.made) || !Array.isArray(d.rows)) return ['运价数据格式不正确。'];
    return d.rows.flatMap((r, i) => {
      const spec = r.ask === true ? { ...FIELDS, ask: flag } : { ...FIELDS, ...RATE };
      const wrong = [...Object.keys(spec).filter((k) => !spec[k](r[k])), ...Object.keys(r).filter((k) => !Object.hasOwn(spec, k))];
      if (!r.ask && r.total !== r.base + r.fuel + r.peak + r.other) wrong.push('total');
      return wrong.length ? [`第${i + 1}条运价的${wrong.join('、')}不正确。`] : [];
    });
  }
  const order = Object.keys(CCY);
  function leg(data, from, to, box, day) {
    const hit = data.rows.filter((r) => r.from === from && r.to === to && r.box === box && r.end >= day);
    const quotes = hit.filter((r) => !r.ask).sort((a, b) => order.indexOf(a.ccy) - order.indexOf(b.ccy) || a.total - b.total);
    // 最低价按币种分列；有可订舱价的只取可订舱价，没有的才取参考价
    const lows = order.map((ccy) => { const same = quotes.filter((r) => r.ccy === ccy); return same.find((r) => r.firm) || same[0]; }).filter(Boolean).map((r) => ({ ccy: r.ccy, cents: r.total, firm: r.firm, end: r.end }));
    return { from, to, quotes, lows, asks: hit.length - quotes.length };
  }
  /** 经海南：境外至海南、海南至内地两程；直接进内地：境外至内地一程 */
  const query = (data, q, day) => ({ first: leg(data, q.from, q.isle, q.box, day), second: leg(data, q.isle, q.land, q.box, day), direct: leg(data, q.from, q.land, q.box, day) });
  /** 查询条件的可选项：只列出有数据的起运港、内地港口和箱型 */
  function choices(data) {
    const has = (k, v) => data.rows.some((r) => r[k] === v);
    return { from: LABELS.filter((v) => has('from', v)), land: LANDS.filter((v) => has('to', v)), box: BOXES.filter((v) => has('box', v)), isle: ISLES };
  }

  const api = { SHEET, parse, review, publish, checkData, leg, query, choices, money, today, isoDate };
  if (node) module.exports = api;
  else root.HainanFreightRates = api;
})(typeof window !== 'undefined' ? window : globalThis);
