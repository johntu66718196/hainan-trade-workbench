(() => {
  'use strict';

  // 每份回复独立成卡，不跨卡补价格、数量或期限。
  const trip = '虚构练习 · 洋浦 → 海防 · 2 个 40 尺高柜';
  const basic = '两柜基础海运费 1,360 美元';
  const normal = {
    stock: '回复写了 3 个柜，未锁舱',
    rate: basic,
    validity: '练习中尚未到期',
    cutoff: '练习中尚未截止',
    detail: '每柜 680 美元，另核附加费和目的港费用。'
  };
  const unreported = {
    ...normal, stock: '没说剩多少舱位',
    detail: '有价格，但还不知道这班船能不能接下两柜。'
  };
  const full = {
    ...normal, stock: '回复写了 0 个柜',
    detail: '这份回复说舱位已满。即使算得出运费，也不能据此交货。'
  };
  const expired = {
    stock: '原数量需重新确认', rate: '过期价格不采用',
    validity: '练习中已经到期', cutoff: normal.cutoff,
    detail: '订舱还没截止，原来的运价却已过期。'
  };
  const quantityOnly = {
    ...normal, rate: '未提供运费', validity: '没有价格可核对',
    detail: '只写了柜数。请补齐两柜的基础运费和各项附加费。'
  };

  function example(id, label, question, replies, lesson) {
    const offers = replies.map((reply, index) => Object.freeze({
      name: replies.length === 1 ? '示例回复' : '示例回复' + (index === 0 ? '甲' : '乙'),
      ...reply
    }));
    return Object.freeze({id, label, scenario: trip + '。' + question, offers: Object.freeze(offers), lesson});
  }

  const cases = [
    example('ready', '有数量和报价', '两柜要花多少钱？', [normal],
      '每柜 680 美元 × 2 柜，两柜基础海运费共 1,360 美元。下单前还要书面确认舱位和其他费用。'),
    example('unknown', '没说剩多少舱位', '报了价就一定有舱吗？', [unreported],
      '没写余舱，不能当成有舱或满舱。先问这班船能否同时接下两个高柜。'),
    example('zero', '有价格但舱位已满', '有运价还能安排这班船吗？', [full],
      '这份回复只够估算费用。请另问下一班的余舱、价格和交货时间。'),
    example('expired', '报价已过期', '订舱没截止，还能用旧价吗？', [expired],
      '请重新询价，核对新价格能保留多久、原来的舱位还在不在。'),
    example('closed', '订舱已截止', '报价还没到期，来得及订这班吗？', [{
      stock: '这班已停止接单', rate: '本班不再采用旧价',
      validity: normal.validity, cutoff: '练习中已经截止',
      detail: '即使价格还在有效期内，也不能据此认定船公司会继续接单。'
    }], '改问下一班。一起核对新的订舱截止、交箱时间和运价。'),
    example('empty', '没查到匹配的航次', '查不到结果就代表停航吗？', [],
      '练习中没有匹配记录。检查港口、方向和日期，再请货代核实。不能推断停航或满舱。'),
    example('error', '没有收到回复', '对方没回复，该怎样继续？', [],
      '练习中没收到答复，船期、余舱和价格都未确认。稍后再查或直接联系货代。'),
    example('missDeadline', '报价没写有效期', '没写有效期，价格就过期了吗？', [{
      ...normal, rate: '暂不采用这份报价', validity: '没写报价有效期',
      detail: '没说价格能保留多久，不能当成已经过期，也不能默认一直有效。'
    }], '请补充报价有效期，并核实这份价格是否适用于所选航次。'),
    example('missClosing', '没写订舱截止', '报价未过期就一定来得及吗？', [{
      ...normal, cutoff: '没写订舱截止时间',
      detail: '运费仅供估算。对方写了柜数，仍须确认最晚何时接受订舱。'
    }], '价格有效期和订舱截止时间要分开问。再核对交箱和交单的时间。'),
    example('onlyCapacity', '只报数量没报价', '写了柜数就能算出运费吗？', [quantityOnly],
      '先问每柜运费、币种、包含项目和有效期。不能借用别家的价格。'),
    example('zeroNoPrice', '已满且没报价', '没给价格，柜数也是未知吗？', [{
      ...quantityOnly, stock: full.stock,
      detail: '对方明确写了舱位已满。没有报运费也不等于免费。'
    }], '按这份回复应另问其他航次，重新确认舱位和价格。'),
    example('mixed', '一份报数量，一份报价', '能把两份回复拼成一个方案吗？',
      [quantityOnly, unreported],
      '不能拿甲的舱位配乙的价格。请同一家在同一份回复里确认船名、航次、柜数和费用。'),
    example('differ', '两份回复的箱数不同', '一个说已满，另一个说有柜，信哪份？',
      [full, normal],
      '两份回复不一致。不要把箱数相加，也不要按先后顺序挑一份。请核对各自的配额和确认时间。'),
    example('renewed', '一份报价已过期', '两份回复中哪份价格还能参考？',
      [expired, normal],
      '只有乙的价格可供估算。请向乙确认可接数量和适用航次，不要沿用甲的舱位信息。')
  ];

  window.YangpuPracticeData = Object.freeze({cases: Object.freeze(cases)});
})();
