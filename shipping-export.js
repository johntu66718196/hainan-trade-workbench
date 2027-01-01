(() => {
  'use strict';

  const drafts = new Map();
  const count = n => n.toLocaleString('zh-CN');
  const round = (n, d) => (2n * n + d) / (2n * d);
  const ceil = (n, d) => (n + d - 1n) / d;
  const fixed = (n, digits) => {
    const scale = 10n ** BigInt(digits);
    return count(n / scale) + '.' + String(n % scale).padStart(digits, '0');
  };
  const money = n => fixed(n, 2) + ' 元';
  const unit = n => fixed(n, 3).replace(/\.?0+$/, '');
  const factories = ['甲厂', '乙厂', '丙厂', '丁厂'];
  const tasks = ['订舱', '出口报关', '制单', '提送货'];
  const who = {agent:'请代理办', self:'我方自办', skip:'本次不办'};
  const basis = {wm:'重量与体积取大', m:'只按体积', w:'只按重量'};
  const steps = {raw:'不进位', '1':'向上取到 0.01', '10':'向上取到 0.1', '100':'向上取到整数'};
  const amount = (name, title, type = 'money') => {
    const pad = type === 'qty' || type === 'sold' ? 'numeric' : 'decimal';
    return '<label>' + title + '<input type="text" inputmode="' + pad + '" data-type="' + type +
      '" data-field="' + name + '" autocomplete="off" spellcheck="false"></label>';
  };
  const choice = (name, title, options, first = '请确认') =>
    '<label>' + title + '<select data-field="' + name + '" autocomplete="off">' +
    (first ? '<option value="">' + first + '</option>' : '') +
    Object.entries(options).map(([value, text]) => '<option value="' + value + '">' + text + '</option>').join('') +
    '</select></label>';

  // 金额用分，重量与体积用千分单位。先检查完整输入，避免静默截断和空串变零。
  function parse(value, type) {
    const digits = type === 'money' ? 2 : type === 'measure' || type === 'min' ? 3 : 0;
    if (!/^(?:\d{1,9}|\d{1,3}(?:,\d{3}){1,2})(?:\.\d+)?$/.test(value)) return null;
    const [whole, fraction = ''] = value.replaceAll(',', '').split('.');
    if (fraction.length > digits) return null;
    const n = BigInt(whole + fraction.padEnd(digits, '0'));
    return n === 0n && (type === 'qty' || type === 'measure') ? null : n;
  }

  function salesThreshold(v) {
    if (v.disposal == null) {
      return {summary:'未售单价未知，只能比较全售费用。', explanation:'补填其他销量下的未售单价，就能估算海外仓从几件起更省。'};
    }

    // 直发减海外仓 = 销量 × 每卖一件节省的差额 − 零销量时的备仓费用。整分整件严格比较。
    const start = v.batch + v.stock * v.disposal;
    const gain = v.parcel + v.disposal - v.delivery;
    const first = gain > 0n ? start / gain + 1n : null;
    const tie = !start ? 0n : gain > 0n && start % gain === 0n ? start / gain : null;
    let summary = first != null && first <= v.stock ?
      '至少售出 ' + count(first) + ' 件，海外仓才更省。' : '这批货没有让海外仓更省的销量。';
    if (!gain && !start) summary = '本批任一销量，两种方案都持平。';
    else if (tie != null && tie <= v.stock) summary += '售出 ' + count(tie) + ' 件时持平。';

    const trend = gain === 0n ? '销量变化不影响两者差额。' :
      '每多卖一件，直发总费减去海外仓总费的差额' + (gain > 0n ? '增加 ' + money(gain) : '减少 ' + money(-gain)) + '。';
    const explanation = '同一批 ' + count(v.stock) + ' 件、同一销售期，整批费和各单价不变。' +
      '零销量备仓费为整批费加全部未售费，共 ' + money(start) + '。' +
      '每售一件，直发多付 ' + money(v.parcel) + '，备仓多付派送 ' + money(v.delivery) +
      '、少付未售费 ' + money(v.disposal) + '。' + trend + '只看整件销量，持平不算省。';
    return {summary, explanation};
  }

  function ecommerce(v) {
    if (v.sold > v.stock) return {error:'预计售出件数不能超过备货件数。', field:'sold'};
    const left = v.stock - v.sold;
    const unsold = left ? left * v.disposal : 0n;
    const direct = v.sold * v.parcel;
    const warehouse = v.batch + v.sold * v.delivery + unsold;
    const diff = warehouse - direct;
    const title = !v.sold ? '预计零销量，暂不比较每件成本' : !diff ? '两种方案本期物流费相同' :
      '本期' + (diff > 0n ? '直发' : '备仓') + '少花 ' + money(diff > 0n ? diff : -diff);
    return {
      title,
      lines:[
        '直发 ' + money(direct) + '，海外仓 ' + money(warehouse) + '。',
        '海外仓含整批 ' + money(v.batch) + '、出库派送 ' + money(v.sold * v.delivery) +
          '、未售 ' + count(left) + ' 件另计 ' + money(unsold) + '。',
        v.sold ? '每售出一件约摊直发 ' + money(v.parcel) + '、备仓 ' + money(round(warehouse, v.sold)) + '。' :
          '请先确认整批费用及未售货物的延期、退运或处置方案。'
      ],
      threshold:salesThreshold(v),
      note: v.sold ? '请按备货 ' + count(v.stock) + ' 件、预计售出 ' + count(v.sold) +
        ' 件核对直发与海外仓方案，未售 ' + count(left) + ' 件的续仓、退运或处置费用请另列。' : ''
    };
  }

  function group(v) {
    const loads = factories.slice(0, Number(v.size)).map((name, i) => ({name, qty:v['load' + i]}));
    const total = loads.reduce((sum, item) => sum + item.qty, 0n);
    const gap = v.minimum - total;
    const title = '共 ' + count(total) + ' 件，' + (gap > 0n ? '还差 ' + count(gap) + ' 件起订' : '数量达到合并起订量，能否合单待供方确认');
    if (v.shared == null) return {title,lines:['共同费用待填，暂不分摊。']};
    // 分摊后必须与总费逐分相符。按小数余数从大到小补分，同余数按厂次序。
    let rest = v.shared;
    for (const item of loads) {
      item.share = v.shared * item.qty / total;
      item.remainder = v.shared * item.qty % total;
      rest -= item.share;
    }
    const ranked = [...loads].sort((a,b) => Number(b.remainder - a.remainder));
    for (let i = 0; i < Number(rest); i++) ranked[i].share++;
    return {
      title,
      lines:[
        '按件数分摊 ' + money(v.shared) + '，' + loads.map(row => row.name + ' ' + money(row.share)).join('、') + '。',
        '平均每件约 ' + money(round(v.shared, total)) + '。分摊尾差按余数从大到小补分，同余按厂次序。' +
          (gap > 0n ? ' 未达门槛，先问能否补单或调整起订量。' : '')
      ],
      note: '计划集采 ' + loads.map(row => row.name + ' ' + count(row.qty) + ' 件').join('、') +
        '，合计 ' + count(total) + ' 件。请核实能否合并满足 ' + count(v.minimum) + ' 件起订，能否按件数分摊并分别结算。'
    };
  }

  function lcl(v) {
    // 全程保留分数，先按合同取大与最低计费量，再进位。显示近似值不回流到报价。
    const d = v.rule === 'm' ? 1000n : 1000n * v.density;
    const weight = v.rule === 'm' ? 0n : v.weight * 1000n;
    const volume = v.rule === 'w' ? 0n : v.volume * (d / 1000n);
    const minimum = v.floor * (d / 1000n);
    const from = weight > volume ? '重量' : weight === volume ? '重量与体积相同' : '体积';
    let n = weight > volume ? weight : volume;
    const source = n < minimum ? '最低计费量' : from;
    if (n < minimum) n = minimum;
    const step = v.step === 'raw' ? 0n : BigInt(v.step);
    const billed = step ? ceil(n * 100n, d * step) * step : n;
    const divisor = step ? 100n : d;
    const freight = round(billed * v.rate, divisor);
    const rt = (num, den) => {
      const scaled = num * 1000000n;
      if (scaled && scaled * 2n < den) return '小于 0.000001';
      return (scaled % den ? '约 ' : '') + fixed(round(scaled, den), 6).replace(/\.?0+$/, '');
    };
    const cargo = [v.rule !== 'w' && unit(v.volume) + ' m³', v.rule !== 'm' && unit(v.weight) + ' kg'].filter(Boolean);
    return {
      title: '计费 ' + rt(billed, divisor) + ' RT，合计 ' + money(freight + v.extras),
      lines:[
        [v.rule !== 'w' && '体积 ' + rt(volume, d) + ' RT', v.rule !== 'm' && '重量 ' + rt(weight, d) + ' RT',
          '最低 ' + unit(v.floor) + ' RT'].filter(Boolean).join('，') + '。',
        '按' + source + '计算，' + steps[v.step] + '。运费 ' + money(freight) + '，另计 ' + money(v.extras) + '。'
      ],
      note: '本票 ' + cargo.join('、') + '，请核实拼箱按' + basis[v.rule] + '计费，' +
        (v.rule !== 'w' ? '1 m³/RT，' : '') + (v.rule !== 'm' ? unit(v.density) + ' kg/RT，' : '') +
        '最低 ' + unit(v.floor) + ' RT，' + steps[v.step] + '。请另报拼拆箱及两端杂费。'
    };
  }

  function agency(v) {
    const rows = Object.entries(who).map(([code, label]) => {
      const names = tasks.filter((_, i) => v['task' + i] === code);
      return names.length ? label + ' ' + names.join('、') : '';
    }).filter(Boolean);
    if (!tasks.some((_, i) => v['task' + i] === 'agent')) {
      return {title:'本次未选委托事项', lines:rows.concat('不计算代办费。若只想问价，可直接使用下方询价入口。'),note:''};
    }
    return {
      title: '委托事项预计支付 ' + money(v.service + v.advance),
      lines:rows.concat('代理费 ' + money(v.service) + '，代垫 ' + money(v.advance) +
        '。核对代垫凭证和退补方式，另问改撤单、查验及超期费用。自办成本另计。'),
      note: '拟分工为' + rows.join('，') + '。请逐项列出办理人、资料与授权期限、办理时限、交付凭证、代理费和代垫明细，说明异常责任及另收费项。本函仅询价。'
    };
  }

  const tools = {
    ecommerce:{
      title:'算一算，直发和海外仓哪种更省？',
      intro:'按同一销售期、一单一件比较物流费。直发只发已售件，海外仓整批先发。货值、税费及资金占用另核。',
      fields: amount('stock','备货（件）','qty') + amount('sold','预计售出（件）','sold'),
      more:'补充同一时期的物流费用',
      help:'整批费含全部头程、入库和本期仓租。未售项只填额外续仓、退运或处置费，避免重复。',
      fees: amount('parcel','直发含派送（元/件）') + amount('batch','海外仓整批费（元）') +
        amount('delivery','出库派送（元/售出件）') + amount('disposal','未售另付（元/未售件）'),
      show:(name, v) => name !== 'disposal' || v.stock == null || v.sold == null || v.sold <= v.stock,
      sample:{stock:100, sold:80, parcel:36, batch:1200, delivery:12, disposal:8}, calculate:ecommerce
    },
    group:{
      title:'合起来够起订吗？运费怎么分？',
      intro:'只算同规格、能合并起订的货。若各厂分别设门槛，请逐厂核对，不能相加。',
      fields: choice('size','参与工厂数',{2:'两家',3:'三家',4:'四家'},'') +
        amount('minimum','合并起订量（件）','qty') + factories.map((name,i) => amount('load'+i,name+'（件）','qty')).join(''),
      more:'按各厂件数分摊共同费用',
      help:'只填这批货共同承担的提货、集货和运输费。各厂单独收费及货款另计。',
      fees: amount('shared','共同费用合计（元）'),
      show:(name,v) => !name.startsWith('load') || Number(name.slice(4)) < Number(v.size),
      sample:{size:3,minimum:500,load0:150,load1:200,load2:100,shared:1500}, calculate:group
    },
    lcl:{
      title:'按货代规则算拼箱计费吨和总费',
      intro:'先看货代这票的计费吨（RT）定义。按体积时仅适用 1 m³ 折 1 RT。分段或阶梯价请另询。',
      fields: choice('rule','货代计费方式',basis) + amount('volume','包装后总体积（m³）','measure') +
        amount('weight','整票毛重（kg）','measure') + amount('density','每计费吨折几 kg','measure'),
      more:'核对最低量、进位和费用',
      help:'先按整票核最低量，再按约定进位。另收费含提货、拼拆箱、港杂及派送等未含项目。',
      fees:amount('floor','最低计费量（RT）','min') + choice('step','计费量进位（RT）',steps) +
        amount('rate','运费单价（元/RT）') + amount('extras','另收费合计（元）'),
      show:(name,v) => name === 'rule' || !!v.rule &&
        (name === 'volume' ? v.rule !== 'w' : !['weight','density'].includes(name) || v.rule !== 'm'),
      sample:{rule:'wm',volume:1.25,weight:1080,density:800,floor:1,step:10,rate:600,extras:340}, calculate:lcl
    },
    agency:{
      title:'列清谁来办、代理收多少',
      intro:'逐项选分工。先核实受托企业、授权期限和交付凭证，这里不会发起委托。',
      fields:tasks.map((task,i) => choice('task'+i,task,who)).join(''),
      more:'核对本票代理费与代垫款',
      help:'只汇总委托项目。已含在代理费中的款项不要再填入代垫款。',
      fees:amount('service','代理费合计（元）') + amount('advance','代垫款合计（元）'),
      show:(name,v) => name.startsWith('task') || tasks.some((_,i) => v['task'+i] === 'agent'),
      sample:{task0:'self',task1:'agent',task2:'agent',task3:'skip',service:360,advance:180}, calculate:agency
    }
  };

  function read(fields, tool, extra, unsoldSlot) {
    const values = {};
    let missing = null, invalid = null;
    for (const input of fields) {
      const name = input.dataset.field;
      const optional = name === 'disposal' && values.stock != null && values.sold === values.stock;
      if (name === 'disposal') {
        // 全售时，同一栏改放在可选项里。既不参与本期费用，也不把空白当成其他销量下的零成本。
        if (optional !== unsoldSlot.contains(input)) {
          unsoldSlot.open = false;
          unsoldSlot.hidden = !optional;
          (optional ? unsoldSlot : extra.querySelector('.sx-grid')).append(input.parentElement);
        }
      }
      const visible = tool.show(name, values);
      input.parentElement.hidden = !visible;
      input.removeAttribute('aria-invalid');
      if (!visible) continue;
      const raw = input.value.trim();
      if (!raw) {
        if (!optional) missing ??= input;
        continue;
      }
      const type = input.dataset.type;
      const value = type ? parse(raw, type) : raw;
      if (value === null) {
        if (optional) unsoldSlot.open = true;
        invalid ??= input;
        input.setAttribute('aria-invalid','true');
      } else values[name] = value;
    }
    extra.hidden = !extra.querySelector('label:not([hidden])');
    if (invalid) {
      const type = invalid.dataset.type;
      const rule = {qty:'请填正整数',sold:'请填非负整数',money:'金额不能为负，最多两位小数',
        min:'最低量不能为负，最多三位小数',measure:'请填正数，最多三位小数'};
      return {error:invalid.parentElement.firstChild.textContent + '，' + rule[type] + '，整数部分最多 9 位。'};
    }
    if (values.sold > values.stock) return tool.calculate(values);
    if (missing) {
      const hint = '请' + (missing.tagName === 'SELECT' ? '选择' : '填写') + missing.parentElement.firstChild.textContent + '。';
      if (missing.dataset.field === 'shared') return group(values);
      if (missing.dataset.field === 'disposal') return {title:'还有 ' + count(values.stock - values.sold) + ' 件未售',lines:[hint]};
      return {title:hint,lines:[]};
    }
    return tool.calculate(values);
  }

  function editor(routeId, key) {
    const tool = tools[key];
    const root = document.createElement('details');
    root.className = 'ship-export';
    root.innerHTML = '<summary>' + tool.title + '<span></span></summary>' +
      '<div class="sx-body"><div>' + tool.intro + '</div>' +
      '<div class="sx-mode"><strong></strong><button type="button"></button></div>' +
      '<div class="sx-grid">' + tool.fields + '</div>' +
      '<details class="sx-extra"><summary>' + tool.more + '</summary><div>' + tool.help +
      '</div><div class="sx-grid">' + tool.fees + '</div></details>' +
      (key === 'ecommerce' ? '<details class="sx-unsold" hidden><summary></summary></details>' : '') +
      '<div class="sx-status" role="status" aria-atomic="true"></div>' +
      '<div class="sx-foot">金额为人民币，精确到分。' + (key === 'lcl' ? '重量、体积和最低量最多三位小数。' : '') +
      '未知请留空，无费用才填 0。仅本页试算，不代表可订或正式报价。</div>' +
      '<div class="sx-confirm" hidden><div></div><label><input type="checkbox" autocomplete="off">' +
      '随该服务附上这段询价问题（不含费用）</label></div></div>';
    const find = selector => root.querySelector(selector);
    const fields = [...root.querySelectorAll('[data-field]')];
    const extra = find('.sx-extra');
    const status = find('.sx-status');
    const unsoldSlot = find('.sx-unsold');
    const threshold = document.createElement('details');
    threshold.className = 'sx-threshold';
    threshold.innerHTML = '<summary></summary><div></div>';
    const preview = find('.sx-confirm');
    const check = find('[type=checkbox]');
    const mode = find('button');
    const flag = find('summary span');
    const snapshot = () => JSON.stringify(fields.map(input => input.value));
    let manual, demo = false, approval = '', latest = '';
    const announce = () => root.dispatchEvent(new CustomEvent('hainan-export-change', {
      bubbles:true, detail:{routeId,key}
    }));
    function approve(value) {
      const previous = approval;
      approval = value && !demo && !preview.hidden ? latest : '';
      check.checked = !!approval;
      flag.textContent = demo ? ' · 虚构演练' : approval ? ' · 已勾选' : '';
      if (previous !== approval) announce();
    }
    function refresh() {
      const revoked = !!approval;
      latest = snapshot();
      approve(false);
      const result = read(fields, tool, extra, unsoldSlot);
      if (result.field) find('[data-field="' + result.field + '"]').setAttribute('aria-invalid','true');
      status.classList.toggle('sx-error', !!result.error);
      const heading = document.createElement('strong');
      heading.textContent = (demo ? '虚构演练 · ' : '') + (result.error || result.title);
      status.replaceChildren(heading);
      for (const line of result.lines || []) {
        const row = document.createElement('div');
        row.textContent = line;
        status.append(row);
      }
      if (unsoldSlot && !unsoldSlot.hidden) {
        const price = parse(find('[data-field="disposal"]').value.trim(), 'money');
        unsoldSlot.firstChild.textContent = price == null ? '可选 · 补未售单价，算销量门槛' :
          '其他销量按未售另付 ' + money(price) + '/件计算';
      }
      if (result.threshold) {
        threshold.firstChild.textContent = result.threshold.summary;
        threshold.lastChild.textContent = result.threshold.explanation;
        status.append(threshold);
      }
      if (revoked) status.append('条件有变，已取消附加问题。');
      preview.hidden = demo || !result.note;
      preview.firstChild.textContent = preview.hidden ? '' : result.note;
      find('.sx-mode strong').textContent = demo ? '虚构演练，不带入询价' : '我的试算';
      mode.textContent = demo ? '返回我的试算' : '试填虚构示例';
    }
    mode.addEventListener('click', () => {
      if (!demo) manual = {data:fields.map(input => input.value), open:extra.open};
      demo = !demo;
      fields.forEach((input,i) => { input.value = demo ? tool.sample[input.dataset.field] ?? '' : manual.data[i]; });
      extra.open = demo || manual.open;
      refresh();
    });
    function changed(event) {
      if (event.target === check) {
        if (event.type !== 'change') return;
        if (snapshot() !== latest) refresh();
        else approve(check.checked);
      } else if (snapshot() !== latest) refresh();
    }
    root.addEventListener('input', changed);
    root.addEventListener('change', changed);
    root.addEventListener('toggle', event => {
      if (event.target === root && root.open && root.isConnected) root.scrollIntoView({block:'start'});
    });
    refresh();
    return {
      root,
      withdraw() {
        if (!approval) return false;
        approve(false);
        return true;
      },
      note() {
        if (snapshot() !== latest) refresh();
        return !demo && approval && check.checked ? preview.firstChild.textContent : '';
      }
    };
  }

  // 询价编辑器只保留方向、标题和到港标记。原始线路须先经 render 确认是海运出口。
  function identity(route, key) {
    if (!route || route.mode !== 'sea' || route.inbound || (route.group != null && route.group !== 'out') ||
        typeof route.id !== 'string' || !route.id.trim() || typeof route.title !== 'string' ||
        !route.title.trim() || !Object.hasOwn(tools, key)) return '';
    return JSON.stringify([route.id, route.title.trim(), key]);
  }

  function render(host, route, key) {
    const id = identity(route, key);
    if (!id || route.group !== 'out') {
      const hint = document.createElement('div');
      hint.className = 'ship-export sx-boundary';
      hint.textContent = route?.mode === 'intermodal' ? '本段只询境内联运。要测算出口，请切换到洋浦出海方向。' :
        route?.mode === 'river' ? '本线只询南宁至洋浦的境内水运。要测算出口，请切换到洋浦出海方向。' :
        route?.group === 'in' || route?.inbound ? '本方向为到港，先核实提货及入仓安排。出口试算仅在出海方向开放。' :
        '请选择出海线路及服务后再试算。';
      host.replaceChildren(hint);
      return;
    }
    if (!drafts.has(id)) drafts.set(id, editor(route.id, key));
    const draft = drafts.get(id);
    if (host.firstChild !== draft.root) host.replaceChildren(draft.root);
  }

  function withdraw(route) {
    let removed = false;
    for (const key of Object.keys(tools)) {
      if (drafts.get(identity(route,key))?.withdraw()) removed = true;
    }
    return removed;
  }
  window.HainanExport = Object.freeze({render, withdraw, note:(route,key) => drafts.get(identity(route,key))?.note() || ''});
})();
