// 路线比较的算账规则：同一批货走三条路，各缴多少税、占用多少资金、净赚多少。
// 内部一律用整数“分”计算；30% 的判定按未舍入金额比较，与网站现有引擎一致。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./batch-money.js'), require('./guide.js'), require('./voyage-insight.js'));
  else root.RouteCalc = factory(root.HainanBatchMoney, root.HainanGuide, root.HainanVoyageInsight);
})(typeof self !== 'undefined' ? self : this, function (money, guide, insight) {
  'use strict';

  // 只收写法规整的数字；只有每批费用差额允许负号。
  const reader = (pattern, max, convert = Number) => value => {
    const text = String(value ?? '').trim();
    return pattern.test(text) && Number(text) <= max ? convert(text) : null;
  };
  const cents = reader(/^\d{1,12}(\.\d{1,2})?$/, Infinity, text => Math.round(Number(text) * 100));
  const costDifference = reader(/^-?\d{1,12}(\.\d{1,2})?$/, Infinity, text => Math.round(Number(text) * 100));
  const positive = value => cents(value) || null;
  const rate = max => reader(/^\d{1,3}(\.\d{1,2})?$/, max);
  const count = max => reader(/^\d{1,5}$/, max);
  // 每一栏收什么样的数、缺了怎么称呼。页面标红和这里算账用同一套规则。
  const fields = {
    imported: [positive, '进口料件金额'],
    domestic: [cents, '境内采购金额'],
    sale: [cents, '内销成交价'],
    tariffRate: [v => money.tariffMicros(v) === null ? null : Number(v), '内地进口税率'],
    vatRate: [rate(100), '进口环节增值税率'],
    extraPerBatch: [costDifference, '每批费用差额'],
    oneOff: [cents, '一次性投入'],
    batches: [count(99999), '一年做几批'],
    days: [count(3650), '间隔天数'],
    fundRate: [rate(100), '资金年利率'],
  };
  const valid = (key, value) => Object.hasOwn(fields, key) && fields[key][0](value) !== null;
  const yuan = amount => amount / 100;
  const share = money.tariffCents;

  function rateFromExampleDuty(imported, paid) {
    const base = positive(imported), duty = cents(paid);
    if (base === null || duty === null) return '';
    const rate = Number((100 * duty / base).toFixed(6));
    return valid('tariffRate', rate) && share(base, rate) === duty ? String(rate) : '';
  }

  function ratio(sale, material) {
    const pass = sale * 10 >= material * 13;
    const rate = (sale - material) / material * 100;
    const minSale = Math.ceil(material * 13 / 10);
    const shown = Number(rate.toFixed(2));
    // 在门槛两侧保留能写完的比例。长小数按原金额提示方向，避免舍入成刚好达标。
    let text = shown + '%';
    if (shown === 30 && sale * 10 !== material * 13) {
      const exact = insight?.preciseRate(yuan(sale), yuan(material), rate);
      text = exact?.endsWith('%') ? exact : (pass ? '略高于 30%' : '略低于 30%');
    }
    return {
      pass, rate, text,
      minSale: yuan(minSale),
      gapSale: pass ? 0 : yuan(minSale - sale),
    };
  }

  function compare(input) {
    const basis = input.materials;
    if (!basis) return compareAmounts(input);
    const imported = positive(input.imported), domestic = cents(input.domestic), sale = cents(input.sale);
    // 单改成交价沿用本批依据。改采购额后不能继续扣原批金额，改累计投入后只做单厂试算。
    const detached = (basis.domestic && domestic !== cents(basis.purchased)) ||
      (basis.chain && imported !== positive(basis.importTotal));
    const counted = detached || !basis.domestic ? domestic : cents(basis.counted);
    const validBase = basis.total !== null && (!basis.domestic || cents(basis.counted) !== null);
    const partial = validBase && imported !== null && counted !== null && sale !== null ? ratio(sale, imported + counted) : null;
    if (!validBase || basis.chain && !detached) {
      const waiting = basis.missing.length ? '尚需核对' + basis.missing.join('、') + '。' : '累计依据来自企业自述，尚未经官方核验。';
      const materialIssue = !validBase ? '请回专业台核对原始料件金额、价税口径与扣除上限，暂不计算增值率。'
        : waiting + '累计比例只用于情景试算。需分企业核对税款和实际成本，不能用末家税率计算整条链的收益。';
      return {ready:false, ratio:partial, missing:[materialIssue], materialIssue, materials:basis, detached};
    }
    // 本页两地比较只用境内金额计算增值率。实际采购价、进口税基和输入框保持原值。
    const result = compareAmounts(counted === domestic || counted === null ? input : {...input, domestic:yuan(counted)});
    return {...result, ratio:result.ratio || partial, materials:basis, detached};
  }
  function compareAmounts(input) {
    const lines = input.lineDuty?.active ? input.lineDuty : null;
    const parsed = Object.entries(fields).filter(([key]) => !lines || (key !== 'tariffRate' && key !== 'vatRate')).map(([key, [parse, label]]) => [key, parse(input[key]), label]);
    const missing = parsed.filter(([, value]) => value === null).map(([, , label]) => label);
    const { imported, domestic, sale, tariffRate, vatRate, extraPerBatch: extra, oneOff, batches, days, fundRate } = Object.fromEntries(parsed);
    // 分项税额已在主单逐项舍入。它只适用于对应进口总额，不折算成整批税率。
    const tariff = lines ? cents(lines.duty) : share(imported, tariffRate);
    const paid = input.regime === 'paid';
    const lineSourceIssue = lines && (lines.error || (tariff === null || imported !== cents(lines.total)
      ? '请回关税测算核对分项关税与本批进口总额。' : ''));
    // 比较同批成本时，即便不能享惠，内地基准仍须包含这笔基础关税。
    if (!lineSourceIssue && tariff !== null && String(input.baseline ?? '').trim() !== '') {
      const source = lines ? {mode:'lines', estimate:lines.duty} : {mode:'rate', value:input.imported, rate:input.tariffRate};
      const issue = guide.compareDutyTrial({...source, extra:extra === null ? '' : input.extraPerBatch, base:input.baseline}).error;
      if (issue) return {ready:false, missing:[...missing,issue], baselineIssue:issue,
        ratio:imported !== null && domestic !== null && sale !== null ? ratio(sale, imported + domestic) : null};
    }
    const lineIssue = lineSourceIssue || (lines && !paid && fundRate > 0 && days > 0 ? '本单未记录各料件的进口增值税率，无法可靠估算晚缴税的资金收益。若只比较关税和费用，可将资金年利率设为 0。' : '');
    if (lineIssue) missing.push(lineIssue);
    if (missing.length) return { ready: false, missing, lineIssue,
      ratio: lines && imported !== null && domestic !== null && sale !== null ? ratio(sale, imported + domestic) : null };
    const eligible = Boolean(input.eligible) && !paid;

    const check = ratio(sale, imported + domestic);
    const interest = amount => Math.round(amount * fundRate / 100 * days / 365);
    const entry = paid ? '进口税款已全部缴清' : input.regime === 'bonded' ? '保税进口' :
      input.regime === 'zero' ? '零关税进口' : input.onList ? '保税进口' : '零关税进口';

    // 基准：料件直接进口到内地加工，进口当天缴关税和增值税。
    const mainlandVat = lines ? null : share(imported + tariff, vatRate);
    const mainland = { tariff: yuan(tariff), vat: lines ? null : yuan(mainlandVat), funding: 0, extra: 0, net: 0 };

    // 海南加工且达标：免进口关税，增值税在货物进内地时按料件缴。
    // 利息按内地那条路进口当天就要垫付的税款算，所以用的是内地的增值税额。
    const qualifiedFunding = paid || lines ? 0 : interest(mainlandVat);
    const qualifiedNet = tariff + qualifiedFunding - extra;
    const reason = !check.pass ? 'ratio' : !eligible ? 'conditions' : '';
    const qualified = {
      available: !reason, reason, entry, tariff: 0, vat: lines ? null : yuan(share(imported, vatRate)),
      funding: yuan(qualifiedFunding), extra: yuan(extra), net: yuan(qualifiedNet),
    };

    // 未享惠时保留同一税额估算。已缴税款不能再按未来付款计算节息。
    const fallbackFunding = paid || lines ? 0 : interest(tariff + mainlandVat);
    const fallbackNet = fallbackFunding - extra;
    const fallback = {
      entry, tariff: yuan(tariff), vat: lines ? null : yuan(mainlandVat),
      funding: yuan(fallbackFunding), extra: yuan(extra), net: yuan(fallbackNet),
    };

    // 达标和没达标是走海南的两种结果，不是两个选项：这批货落在哪一种，就拿哪一种和内地比。
    const hainan = qualified.available ? 'qualified' : 'fallback';
    const hainanNet = qualified.available ? qualifiedNet : fallbackNet;
    const best = hainanNet > 0 ? hainan : 'mainland', bestNet = Math.max(0, hainanNet);

    if (lines && !Number.isSafeInteger(hainanNet * batches)) {
      const issue = '按当前批数计算的年度差额超出本页可核算范围。请核对金额单位和批数。';
      return {ready: false, missing: [issue], lineIssue: issue, ratio: check};
    }

    // 只差比例时才谈“达标以后能多赚多少”；条件不符的话，比例到了也免不了关税。
    const atStake = !qualified.available && eligible ? Math.max(0, qualifiedNet - bestNet) : 0;
    return {
      ready: true, ratio: check, eligible, paid, mainland, qualified, fallback, best,
      bestNet: yuan(bestNet), yearly: yuan(bestNet * batches),
      hainanNet: yuan(hainanNet), hainanYearly: yuan(hainanNet * batches),
      paybackBatches: best !== 'mainland' && bestNet > 0 ? Math.ceil(oneOff / bestNet) : null,
      atStake: yuan(atStake),
    };
  }

  const instructions = {
    imported: ['找本批进口料件的报关单，填整批料件折成人民币的金额，计入起卸前应计的运费和保险费。已计入的费用只算一次。','这批用了两种进口部件，先分别核价，再把两项人民币金额相加。'],
    domestic: ['把本批实际用掉的境内采购料件按不含国内增值税的到厂价合计，填人民币元。确认没有境内采购才填 0。','从发票找到不含税金额，只取这批实际领用的部分。'],
    sale: ['看同一批成品卖给内地买家的成交单，填整批不含增值税的售价。手头只有价税合计时，先从发票找不含税金额。','发票上的金额是 10 万元、税额另列，这格填 100000。'],
    tariffRate: ['按这批进口料件的商品编码、原产地和业务日期查税率。百分号前面的数直接填，没核实先留空。','如果已经核实是 5%，填 5。'],
    extraPerBatch: ['对照同一批货送到同一地点的运输、仓储和报关费，用海南费用减去内地费用。海南少花填负数，多花填正数，没有差额填 0。','内地费用 5000 元、海南费用 3000 元，这格填 -2000。'],
    oneOff: ['找设备、设厂或备案的投入清单，把为换路线只发生一次的新增费用加起来。','安装费只付一次，填在这里；每次发货都付的费用填在每批费用。'],
    batches: ['按这一批的规模，填一年预计能交付几批。用整批数，不用产品件数。','每月交两批，按全年估算就填 24。'],
    days: ['对照进口日期和预计卖进内地的日期，填两者相隔的天数。','从 5 月 1 日到 5 月 11 日，填 10。'],
    fundRate: ['看企业实际使用的贷款年利率或资金成本。百分号前面的数直接填。','年利率 4%，填 4。'],
    vatRate: ['按进口料件和业务日期核对进口环节增值税税率。填百分号前的数。','如果报关资料确认是 13%，填 13。'],
  };
  function fieldGuide(key) {
    if (!Object.hasOwn(instructions,key)) return null;
    const title=fields[key][1], [tip,example]=instructions[key];
    return {title,tip,example,question:title+'这一栏怎么填？'};
  }
  return { compare, valid, fieldGuide, rateFromExampleDuty };
});
