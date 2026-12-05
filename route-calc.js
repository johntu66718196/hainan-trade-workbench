// 路线比较的算账规则：同一批货走三条路，各缴多少税、占用多少资金、净赚多少。
// 内部一律用整数“分”计算；30% 的判定按未舍入金额比较，与网站现有引擎一致。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RouteCalc = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // 只收写法规整的数字；留空、科学计数法、正负号一律算没填好，返回 null。
  const reader = (pattern, max, convert = Number) => value => {
    const text = String(value ?? '').trim();
    return pattern.test(text) && Number(text) <= max ? convert(text) : null;
  };
  const cents = reader(/^\d{1,12}(\.\d{1,2})?$/, Infinity, text => Math.round(Number(text) * 100));
  const positive = value => cents(value) || null;
  const rate = max => reader(/^\d{1,3}(\.\d{1,2})?$/, max);
  const count = max => reader(/^\d{1,5}$/, max);
  // 每一栏收什么样的数、缺了怎么称呼。页面标红和这里算账用同一套规则。
  const fields = {
    imported: [positive, '进口料件金额'],
    domestic: [cents, '境内采购金额'],
    sale: [cents, '内销成交价'],
    tariffRate: [rate(500), '内地进口税率'],
    vatRate: [rate(100), '进口环节增值税率'],
    extraPerBatch: [cents, '走海南每批多花的钱'],
    oneOff: [cents, '一次性投入'],
    batches: [count(99999), '一年做几批'],
    days: [count(3650), '间隔天数'],
    fundRate: [rate(100), '资金年利率'],
  };
  const valid = (key, value) => Object.hasOwn(fields, key) && fields[key][0](value) !== null;
  const yuan = amount => amount / 100;
  // shortcut: 税额用浮点乘法后四舍五入到分；金额上限 12 位时误差不到 1 分，要放宽上限时改用引擎的整数算法。
  const share = (amount, rate) => Math.round(amount * rate / 100);

  function ratio(sale, material) {
    const pass = sale * 10 >= material * 13;
    const rate = (sale - material) / material * 100;
    const minSale = Math.ceil(material * 13 / 10);
    const shown = Number(rate.toFixed(2));
    return {
      pass, rate,
      // 不达标的比例四舍五入后恰好是 30 时，不能写成 30%。
      text: !pass && shown >= 30 ? '略低于 30%' : shown + '%',
      minSale: yuan(minSale),
      gapSale: pass ? 0 : yuan(minSale - sale),
    };
  }

  function compare(input) {
    const parsed = Object.entries(fields).map(([key, [parse, label]]) => [key, parse(input[key]), label]);
    const missing = parsed.filter(([, value]) => value === null).map(([, , label]) => label);
    if (missing.length) return { ready: false, missing };
    const { imported, domestic, sale, tariffRate, vatRate, extraPerBatch: extra, oneOff, batches, days, fundRate } = Object.fromEntries(parsed);
    const eligible = Boolean(input.eligible);

    const check = ratio(sale, imported + domestic);
    const tariff = share(imported, tariffRate);
    const interest = amount => Math.round(amount * fundRate / 100 * days / 365);
    const entry = input.onList ? '保税进口' : '零关税进口';

    // 基准：料件直接进口到内地加工，进口当天缴关税和增值税。
    const mainlandVat = share(imported + tariff, vatRate);
    const mainland = { tariff: yuan(tariff), vat: yuan(mainlandVat), funding: 0, extra: 0, net: 0 };

    // 海南加工且达标：免进口关税，增值税在货物进内地时按料件缴。
    // 利息按内地那条路进口当天就要垫付的税款算，所以用的是内地的增值税额。
    const qualifiedFunding = interest(mainlandVat);
    const qualifiedNet = tariff + qualifiedFunding - extra;
    const reason = !check.pass ? 'ratio' : !eligible ? 'conditions' : '';
    const qualified = {
      available: !reason, reason, entry, tariff: 0, vat: yuan(share(imported, vatRate)),
      funding: yuan(qualifiedFunding), extra: yuan(extra), net: yuan(qualifiedNet),
    };

    // 海南加工但不达标：进内地时按进口料件补缴关税和增值税，只是缴得晚。
    const fallbackFunding = interest(tariff + mainlandVat);
    const fallbackNet = fallbackFunding - extra;
    const fallback = {
      entry, tariff: yuan(tariff), vat: yuan(mainlandVat),
      funding: yuan(fallbackFunding), extra: yuan(extra), net: yuan(fallbackNet),
    };

    // 达标和没达标是走海南的两种结果，不是两个选项：这批货落在哪一种，就拿哪一种和内地比。
    const hainan = qualified.available ? 'qualified' : 'fallback';
    const hainanNet = qualified.available ? qualifiedNet : fallbackNet;
    const best = hainanNet > 0 ? hainan : 'mainland', bestNet = Math.max(0, hainanNet);

    // 只差比例时才谈“达标以后能多赚多少”；条件不符的话，比例到了也免不了关税。
    const atStake = !qualified.available && eligible ? Math.max(0, qualifiedNet - bestNet) : 0;
    return {
      ready: true, ratio: check, eligible, mainland, qualified, fallback, best,
      bestNet: yuan(bestNet), yearly: yuan(bestNet * batches),
      hainanNet: yuan(hainanNet),
      paybackBatches: best !== 'mainland' && bestNet > 0 ? Math.ceil(oneOff / bestNet) : null,
      atStake: yuan(atStake),
    };
  }

  return { compare, valid };
});
