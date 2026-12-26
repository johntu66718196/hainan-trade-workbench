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
  const money = typeof module === 'object' && module.exports ? require('./batch-money.js') : root.HainanBatchMoney;
  const calc = typeof module === 'object' && module.exports ? require('./engine.js') : root.HainanCalc;
  // 按主线自己的规则收：金额不为负、最多两位小数、不超过 9999999999.99；税率最多六位小数、不超过 1000%。
  const ACCEPTS = {
    imported: v => /^\d{1,10}(?:\.\d{1,2})?$/.test(v),
    domestic: v => /^\d{1,10}(?:\.\d{1,2})?$/.test(v),
    sale: v => /^\d{1,10}(?:\.\d{1,2})?$/.test(v),
    rate: v => money.tariffMicros(v) !== null,
    // 费用降低时，主线允许填负数。
    extra: v => /^-?\d{1,10}(?:\.\d{1,2})?$/.test(v)
  };
  const PENDING = 'hainan-route-pending-v1.';
  const LEGACY_GOTO = 'hainan-route-goto-v1';
  const GOTO = LEGACY_GOTO + '.';
  const GOTO_TTL = 30 * 60000;
  const text = v => String(v ?? '').trim();
  const outsideMainland = flow => ['export', 'island', 'transit'].includes(flow);

  const lineSource = field => field === 'imported' || field === 'rate';

  function acceptsValue(field, value) {
    return Object.hasOwn(ACCEPTS, field) && typeof value === 'string' && (value === '' || ACCEPTS[field](value));
  }

  // 路线试算能容纳更大的金额，只有符合主线范围的规范数字或空栏才能带回订单。
  function acceptsAmount(key, value) {
    return Object.hasOwn(AMOUNTS, key) && acceptsValue(AMOUNTS[key], value);
  }

  function conditions(stage, order) {
    const measureReview = calc.explicitMeasureReview(order);
    const exclusionPending = stage?.exceptions === 'waived' || calc.exclusionReview(order).pending;
    const items = CONDITIONS.map(([key, field, label, good, bad]) => {
      const answer = text(stage?.[field]);
      if (key === 'exceptions' && measureReview.labels.length) {
        return { key, label, state: measureReview.conflict ? 'open' : 'no', strict: false };
      }
      const ok = good.includes(answer) && !(key === 'exceptions' && exclusionPending);
      return { key, label, state: ok ? 'ok' : bad.includes(answer) ? 'no' : 'open', strict: ok && answer === good[0] };
    });
    const blocked = items.filter(i => i.state === 'no').map(i => i.label);
    const open = items.filter(i => i.state === 'open').length;
    // 普通未答条件可以明示假设，已主张排除却缺凭证时不能推荐享惠路线。
    return { items, blocked, open, exclusionPending, measureReview, eligible: !blocked.length && !exclusionPending && !measureReview.conflict, allClear: items.every(i => i.strict),
      verdict: blocked.length ? 'blocked' : open ? 'open' : 'ok' };
  }

  // 路线页上和主线不一样的金额栏（用路线页的栏名）。
  function changed(values, journey) {
    return Object.fromEntries(Object.entries(AMOUNTS)
      .filter(([from, to]) => Object.hasOwn(values || {}, from) && text(values[from]) !== text(journey?.[to]))
      .map(([from]) => [from, text(values[from])]));
  }

  // 专业台允许合计行与新增明细并存。只读引擎已换算的合计，绝不把扣除后金额写回采购行。
  function specialRows(order) {
    const rows = Array.isArray(order?.materials) ? order.materials : [];
    const chain = order?.cumulative?.enabled === true;
    const need = kind => {
      const list = rows.filter(row => row?.kind === kind);
      return chain || list.length > 1 || list.some(row => !row.voyageAggregate ||
        (kind === 'domestic' && (text(row.localAmount) || text(row.vatRate) || row.taxBasis === 'gross' ||
          (Object.hasOwn(row,'taxBasis') && row.taxBasis !== 'net'))));
    };
    return {chain, imported:need('import'), domestic:need('domestic')};
  }
  function materialBasis(order) {
    const source = specialRows(order);
    if (!source.imported && !source.domestic) return null;
    const t = calc.calculate(order).tax;
    return {...source, importTotal:t.importTotal, purchased:t.domesticPurchased, counted:t.domesticTotal,
      deducted:t.deducted, total:t.materialTotal, missing:t.chainPending || [],
      claimPending:t.lines.some(row => row.notice), gross:t.lines.some(row => row.basis === 'gross')};
  }
  // 主线里这一栏不是一个简单数字时，路线页改的只用于试算，不交回主线。返回 {路线页栏名: 原因}。
  const sampleSale=stage=>text(stage?.exampleKeys).split(',').includes('sale');
  function locked(stage, order) {
    const parse = raw => { try { return JSON.parse(raw || '{}') || {}; } catch { return {}; } };
    const modes = parse(stage?.quoteModes), lines = parse(stage?.lineDrafts);
    const source = specialRows(order);
    const reasons = {};
    for (const [key, kind] of [['imported', 'import'], ['domestic', 'domestic'], ['sale', '']]) {
      if (modes[key] === 'unknown') reasons[key] = '价格还没定';
      else if (!['total', 'draft-total'].includes(modes[key]) && Array.isArray(lines[key]) && lines[key].length) reasons[key] = '按明细合计';
      else if (kind && source[key]) reasons[key] = source.chain ? '按累计原始投入' : '按工作台里的料件行';
    }
    // 新业务默认按目标价但还没有数，照常交回；已有目标价时不冲掉。
    if (sampleSale(stage)) reasons.sale = '按模拟售价';
    if (!reasons.sale && stage?.saleBasis === 'target' && text(stage?.sale) !== '') reasons.sale = '按客户目标价';
    if (stage?.dutyMode === 'lines') {
      reasons.imported ||= '分项税额须与本单进口总额配套使用';
      reasons.tariffRate = '按各料件分别计税';
    }
    if (source.chain) reasons.tariffRate ||= '累计涉及多家企业的关税依据';
    else if (stage?.compareMode !== 'island' && (order?.materials || []).filter(row=>row?.kind==='import').length>1)
      reasons.tariffRate ||= '按专业台各项进口料件分别计税';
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
    if (!id) return false;
    const keys = Object.keys(AMOUNTS).filter(k => Object.hasOwn(edits || {}, k) && !(journey?.dutyMode === 'lines' && lineSource(AMOUNTS[k])));
    try {
      if (!keys.length) { storage.removeItem(PENDING + id); return true; }
      const values = Object.fromEntries(keys.map(k => [AMOUNTS[k], text(edits[k])]));
      if (Object.entries(values).some(([field, value]) => !acceptsValue(field, value))) return false;
      const base = Object.fromEntries(keys.map(k => [AMOUNTS[k], text(journey?.[AMOUNTS[k]])]));
      const marked = assumed.filter(k => keys.includes(k)).map(k => AMOUNTS[k]);
      storage.setItem(PENDING + id, JSON.stringify({ values, base, at: now, assumed: marked }));
      return true;
    } catch { return false; }
  }

  function readPending(storage, id) {
    return readRecord(storage, id)?.values || null;
  }

  function readPendingBase(storage, id) {
    return readRecord(storage, id)?.base || null;
  }

  // 计税方式切换后，整批试算的进口额和税率已失效；其余待交接内容仍属该单。
  function discardLinePending(storage, id) {
    const record = readRecord(storage, id);
    if (!record?.values || !Object.keys(record.values).some(lineSource)) return true;
    try {
      for (const field of Object.keys(record.values).filter(lineSource)) {
        delete record.values[field];
        if (record.base) delete record.base[field];
      }
      if (Array.isArray(record.assumed)) record.assumed = record.assumed.filter(field => !lineSource(field));
      if (Object.keys(record.values).length) storage.setItem(PENDING + id, JSON.stringify(record));
      else storage.removeItem(PENDING + id);
      return true;
    } catch { return false; }
  }

  function takePending(storage, id) {
    const record = readRecord(storage, id);
    try { if (id) storage.removeItem(PENDING + id); } catch { /* 同上 */ }
    return record;
  }

  // 以主报告当前的销售去向为准；内销试算的草稿不套用到已改为其他去向的订单。
  function applyPending(state, record, options = {}) {
    if (!record?.values || outsideMainland(options.flow || state.flow)) return state;
    const mode = text(state.compareMode) || text(options.mode);
    const skipExtra = mode === 'island';
    const keys = Object.keys(record.values).filter(k => Object.hasOwn(ACCEPTS, k) && !(k === 'extra' && skipExtra) && !(state.dutyMode === 'lines' && lineSource(k)));
    // 有一栏主线不收，整批都不套用，免得只带过去一半。
    if (keys.some(k => !acceptsValue(k, record.values[k]))) return state;
    // 旧版可能已经留下售价草稿。即使模拟值没变，也不能把它带回去覆盖实单。
    const fresh = keys.filter(k => !(k === 'sale' && sampleSale(state)) && text(state[k]) === text(record.base?.[k]));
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
    if (!id) return false;
    try {
      storage.setItem(GOTO + id, JSON.stringify({ id, at: now, target }));
      return true;
    } catch { return false; }
  }

  function readGoto(storage, key, id) {
    const raw = storage.getItem(key);
    if (!raw) return null;
    try {
      const request = JSON.parse(raw);
      return request?.id === id ? request : null;
    } catch { return null; }
  }

  // 新旧键同属本单时以按单保存的去向为准，一并消费旧去向，避免下次打开时回放。
  function takeGoto(storage, id, now = Date.now()) {
    if (!id) return '';
    try {
      const current = readGoto(storage, GOTO + id, id);
      const legacy = readGoto(storage, LEGACY_GOTO, id);
      const request = current || legacy;
      if (!request) return '';
      if (legacy) storage.removeItem(LEGACY_GOTO);
      if (current) storage.removeItem(GOTO + id);
      if (now - Number(request.at) > GOTO_TTL) return '';
      return request.target === 'report' ? 'report' : 'conditions';
    } catch { return ''; }
  }

  function takeConditions(storage, id, now = Date.now()) {
    return takeGoto(storage, id, now) !== '';
  }

  const api = { conditions, changed, locked, materialBasis, outsideMainland, acceptsAmount, readPending, readPendingBase, savePending, discardLinePending, takePending, applyPending, requestConditions, takeConditions, takeGoto };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.HainanRouteHandoff = api;
})(typeof globalThis === 'object' ? globalThis : this);
