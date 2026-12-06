/* 路线比较和关税测算共用同一笔业务：路线页读关税测算的条件答案，改过的金额交回测算主线。
   金额只放在本机浏览器里，不进网址，也不发给服务器。 */
(function (root) {
  'use strict';
  // 关税测算 6 道条件题：题目、主线里的字段名、在路线页上的叫法、哪些答案算符合、哪些算不符。
  // 符合里，零关税进口、加征已排除还要另核凭证（金额显示待算），所以“严格符合”只认第一个答案。
  const CONDITIONS = [
    ['legal', 'legal', '海南独立法人', ['yes'], ['no']],
    ['industry', 'industry', '鼓励类产业', ['yes'], ['no']],
    ['filing', 'filingStatus', '企业、产品与料件备案', ['yes'], ['no']],
    ['process', 'process', '超出微小加工', ['make'], ['pack']],
    ['exceptions', 'exceptions', '四类贸易措施', ['clear', 'waived'], ['hit']],
    ['regime', 'regime', '料件保税或零关税进口', ['bonded', 'zero'], ['paid']]
  ];
  // 路线页的栏名 → 主线的栏名。
  const AMOUNTS = { imported: 'imported', domestic: 'domestic', sale: 'sale', tariffRate: 'rate', extraPerBatch: 'extra' };
  // 按主线自己的规则收：金额不为负、最多两位小数、不超过 9999999999.99；税率最多六位小数、不超过 1000%。
  const ACCEPTS = {
    imported: v => /^\d{1,10}(?:\.\d{1,2})?$/.test(v),
    domestic: v => /^\d{1,10}(?:\.\d{1,2})?$/.test(v),
    sale: v => /^\d{1,10}(?:\.\d{1,2})?$/.test(v),
    rate: v => /^\d{1,4}(?:\.\d{1,6})?$/.test(v) && Number(v) <= 1000,
    // 费用降低时，主线允许填负数。
    extra: v => /^-?\d{1,10}(?:\.\d{1,2})?$/.test(v)
  };
  const PENDING = 'hainan-route-pending-v1.';
  const GOTO = 'hainan-route-goto-v1';
  const GOTO_TTL = 30 * 60000;
  const text = v => String(v ?? '').trim();

  function conditions(stage) {
    const items = CONDITIONS.map(([key, field, label, good, bad]) => {
      const answer = text(stage?.[field]);
      return { key, label, state: good.includes(answer) ? 'ok' : bad.includes(answer) ? 'no' : 'open', strict: answer === good[0] };
    });
    const blocked = items.filter(i => i.state === 'no').map(i => i.label);
    const open = items.filter(i => i.state === 'open').length;
    // 还没核对的条件先按满足试算，页面上要标明；明确不符的才挡住达标那条路。
    return { items, blocked, open, eligible: !blocked.length, allClear: items.every(i => i.strict),
      verdict: blocked.length ? 'blocked' : open ? 'open' : 'ok' };
  }

  // 路线页上和主线不一样的金额栏（用路线页的栏名）。
  function changed(values, journey) {
    return Object.fromEntries(Object.entries(AMOUNTS)
      .filter(([from, to]) => Object.hasOwn(values || {}, from) && text(values[from]) !== text(journey?.[to]))
      .map(([from]) => [from, text(values[from])]));
  }

  // 主线里这一栏不是一个简单数字时，路线页改的只用于试算，不交回主线。返回 {路线页栏名: 原因}。
  function locked(stage, order) {
    const parse = raw => { try { return JSON.parse(raw || '{}') || {}; } catch { return {}; } };
    const modes = parse(stage?.quoteModes), lines = parse(stage?.lineDrafts);
    const materialRows = kind => (order?.materials || []).filter(row => row?.kind === kind);
    const fromRows = kind => { const rows = materialRows(kind); return rows.length > 0 && rows.every(row => !row.voyageAggregate); };
    const reasons = {};
    for (const [key, kind] of [['imported', 'import'], ['domestic', 'domestic'], ['sale', '']]) {
      if (modes[key] === 'unknown') reasons[key] = '价格还没定';
      else if (!['total', 'draft-total'].includes(modes[key]) && Array.isArray(lines[key]) && lines[key].length) reasons[key] = '按明细合计';
      else if (kind && fromRows(kind)) reasons[key] = '按工作台里的料件行';
    }
    // 新业务默认按目标价但还没有数，照常交回；已有目标价时不冲掉。
    if (!reasons.sale && stage?.saleBasis === 'target' && text(stage?.sale) !== '') reasons.sale = '按客户目标价';
    if (stage?.dutyMode === 'lines') reasons.tariffRate = '按各料件分别计税';
    if (stage?.compareMode === 'island') reasons.extraPerBatch = '已在海南生产，按享惠前后比较';
    return reasons;
  }

  function readRecord(storage, id) {
    if (!id) return null;
    try {
      const record = JSON.parse(storage.getItem(PENDING + id) || 'null');
      return record && typeof record.values === 'object' && typeof record.base === 'object' ? record : null;
    } catch { return null; }
  }

  // 存改过的金额，同时记下改之前主线里的值；回主线时这一栏若已被别处改过，就不再覆盖。
  // assumed：用户没动过、按常用假设填的栏（路线页栏名），交过去时标明是假设。
  function savePending(storage, id, edits, journey, now = Date.now(), assumed = []) {
    if (!id) return;
    const keys = Object.keys(AMOUNTS).filter(k => Object.hasOwn(edits || {}, k));
    try {
      if (!keys.length) { storage.removeItem(PENDING + id); return; }
      const values = Object.fromEntries(keys.map(k => [AMOUNTS[k], text(edits[k])]));
      const base = Object.fromEntries(keys.map(k => [AMOUNTS[k], text(journey?.[AMOUNTS[k]])]));
      const marked = assumed.filter(k => keys.includes(k)).map(k => AMOUNTS[k]);
      storage.setItem(PENDING + id, JSON.stringify({ values, base, at: now, assumed: marked }));
    } catch { /* 浏览器不让存时，路线页仍能试算，只是不交回主线。 */ }
  }

  function readPending(storage, id) {
    return readRecord(storage, id)?.values || null;
  }

  function takePending(storage, id) {
    const record = readRecord(storage, id);
    try { if (id) storage.removeItem(PENDING + id); } catch { /* 同上 */ }
    return record;
  }

  // options.mode：主线按业务描述推断的比较对象。已在海南生产、岛内销售或出口时，不带每批多花的钱，也不改比较对象。
  function applyPending(state, record, options = {}) {
    if (!record?.values) return state;
    const mode = text(state.compareMode) || text(options.mode);
    const skipExtra = mode === 'island' || ['export', 'island'].includes(text(state.flow));
    const keys = Object.keys(record.values).filter(k => Object.hasOwn(ACCEPTS, k) && !(k === 'extra' && skipExtra));
    // 有一栏主线不收，整批都不套用，免得只带过去一半。
    if (keys.some(k => record.values[k] !== '' && !ACCEPTS[k](record.values[k]))) return state;
    const fresh = keys.filter(k => text(state[k]) === text(record.base?.[k]));
    if (!fresh.length) return state;
    const next = { ...state };
    for (const k of fresh) next[k] = record.values[k];
    if (fresh.includes('sale')) next.saleBasis = 'agreed';
    if (fresh.includes('rate')) next.dutyMode = 'single';
    // 带了每批多花的钱过去，比较对象还没选时，按“拟在海南设厂，与内地生产比较”。
    if (fresh.includes('extra') && !text(state.compareMode)) next.compareMode = 'mainland';
    next.exampleKeys = text(state.exampleKeys).split(',').filter(k => k && !fresh.includes(k)).join(',');
    return next;
  }

  // target：回到关税测算后停在哪一页。'conditions' 去核对六项条件，'report' 去看参考结论。
  function requestConditions(storage, id, now = Date.now(), target = 'conditions') {
    try { if (id) storage.setItem(GOTO, JSON.stringify({ id, at: now, target })); } catch { /* 跳转后停在原来的步骤 */ }
  }

  // 取出并清掉这次的去向：没有请求、不是这一单或已过期时返回空串。
  function takeGoto(storage, id, now = Date.now()) {
    try {
      const request = JSON.parse(storage.getItem(GOTO) || 'null');
      if (!id || request?.id !== id) return '';
      storage.removeItem(GOTO);
      if (now - Number(request.at) > GOTO_TTL) return '';
      return request.target === 'report' ? 'report' : 'conditions';
    } catch { return ''; }
  }

  function takeConditions(storage, id, now = Date.now()) {
    return takeGoto(storage, id, now) !== '';
  }

  const api = { conditions, changed, locked, readPending, savePending, takePending, applyPending, requestConditions, takeConditions, takeGoto };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.HainanRouteHandoff = api;
})(typeof globalThis === 'object' ? globalThis : this);
