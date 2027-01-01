/* 只对照自填的同一票装船记录。船位、历史运力和上方到发时间均不作数量依据。 */
(() => {
  'use strict';

  function seaLeg(route) {
    if (route?.combined) return '';
    if (route?.mode === 'sea' || route?.mode === 'river') return route.title || '';
    if (route?.mode !== 'intermodal') return '';
    if (route.id === 'north') return '洋浦 → 广西钦州';
    if (route.id === 'south') return '广西钦州 → 洋浦';
    return '';
  }

  // 吨以千分之一吨为最小单位，标箱与实际箱始终分开，不作折算。
  function quantity(raw, tons) {
    const text = raw.trim();
    if (!text) return null;
    if (!/^(?:\d{1,9}|\d{1,3}(?:,\d{3}){1,2})(?:\.\d{1,3})?$/.test(text)) return NaN;
    const [whole, fraction] = text.replaceAll(',', '').split('.');
    if (!tons) return fraction === undefined ? Number(whole) : NaN;
    return Number(whole) * 1000 + Number((fraction || '').padEnd(3,'0'));
  }

  function mount(host, route) {
    const leg = seaLeg(route);
    if (!leg) {
      host.textContent = '请先选定一条线路，再按海运段核对装船回执。';
      return;
    }
    const root = document.createElement('details');
    root.className = 'ship-load';
    root.setAttribute('data-companion-exclude','');
    root.innerHTML = `
      <summary><b>对照装船回执</b><span></span></summary>
      <p class="sl-leg"></p>
      <div class="sl-grid">
        <label>船名（选填）<input data-load="vessel" type="text" maxlength="80"></label>
        <label>航次（选填）<input data-load="voyage" type="text" maxlength="40"></label>
        <label>船型<select data-load="type">
          <option value="">未知</option><option>集装箱船</option><option>散货船</option>
          <option>杂货船</option><option>滚装船</option><option>液货船</option>
          <option>驳船</option><option>其他</option>
        </select></label>
        <label>共同单位<select data-load="unit">
          <option value="">请选择</option><option value="ton">吨</option>
          <option value="teu">标箱（TEU）</option><option value="box">实际箱</option>
        </select></label>
        <label>本批计划量<input type="text" data-load="plan"></label>
        <label>回执已装量<input type="text" data-load="actual"></label>
      </div>
      <label>已装量依据<select data-load="source">
        <option value="">待核对</option><option value="carrier">船公司装船回执</option>
        <option value="terminal">码头本批装船清单</option><option value="forwarder">货代本批装船确认</option>
        <option value="total">仅有港口装卸合计</option><option value="capacity">仅有船舶额定运力</option>
      </select></label>
      <div class="sl-result" role="status" aria-atomic="true"><strong></strong><p></p></div>
      <p class="sl-note">不要填单号或联系方式。仅在本页自核，不发给助手或写入询价函。装卸合计和船舶运力不能推算本批实装或余舱。</p>`;
    const find = s => root.querySelector(s);
    const fields = {};
    for (const el of root.querySelectorAll('[data-load]')) {
      el.autocomplete = 'off';
      el.spellcheck = false;
      fields[el.dataset.load] = el;
    }
    const {vessel,voyage,type,unit,plan,actual,source} = fields;
    const result = find('.sl-result');
    find('.sl-leg').textContent = '只核 ' + leg + ' 的本批装船量。' +
      (route.mode === 'intermodal' ? '不计铁路运量和其他船段。' : '转船时逐航次核对。');

    let reset = '';
    function show(title, note, badge = '', warn = false) {
      find('summary span').textContent = badge;
      result.classList.toggle('sl-warn', warn);
      find('.sl-result strong').textContent = title;
      find('.sl-result p').textContent = reset + note;
    }

    function update() {
      const tons = unit.value === 'ton';
      const suffix = {ton:'吨',teu:'标箱',box:'实际箱'}[unit.value];
      const rejected = source.value === 'total' || source.value === 'capacity';
      plan.disabled = !suffix;
      actual.disabled = !suffix || rejected;
      for (const input of [plan,actual]) {
        input.inputMode = tons ? 'decimal' : 'numeric';
        input.placeholder = !suffix ? '先选单位' : tons ? '吨，最多三位小数' : suffix + '，填整数';
        input.removeAttribute('aria-invalid');
      }
      if (rejected) return show('这项资料不能确认本批已装量', '请向承运人索取同批、同一航次的装船回执，再换选依据。','依据待核',true);
      if (!suffix) return show('先核对两份单证的单位', '按同一计量口径填写。标箱与实际箱不能混用，换单位须重填。');
      const target = quantity(plan.value, tons);
      const loaded = quantity(actual.value, tons);
      const format = n => (tons ? n/1000 : n).toLocaleString('zh-CN',{maximumFractionDigits:3}) + ' ' + suffix;
      if (Number.isNaN(target) || target === 0 || Number.isNaN(loaded)) {
        const bad = Number.isNaN(target) || target === 0 ? plan : actual;
        bad.setAttribute('aria-invalid','true');
        return show(bad === plan ? '计划量须大于 0' : '已装量须为非负数',
          '整数部分最多九位，' + (tons ? '吨数最多三位小数。' : suffix + '只按整数核对。'),'请校正',true);
      }
      if (loaded === null) return show('已装量待回执', '未知请留空，只有明确未装才填 0。');
      if (!source.value) return show('请核对已装量依据', '先确认是同一票货、同一航次的装船记录。','依据待核');
      if (target === null) return show('自录已装 ' + format(loaded), '本批计划量待填，暂不比较。','计划待填');
      const gap = target - loaded;
      const title = gap > 0 ? '比计划少装 ' + format(gap) : gap < 0 ? '超计划 ' + format(-gap) : '已装量与计划相符';
      const next = gap > 0 ? '请核待装量、是否分批及下一航次。' : gap < 0 ? '请核是否超装、重复计数或混入其他批次。' : '数量相符不代表已离港。';
      const identity = !vessel.value.trim() || !voyage.value.trim() ? '船名或航次未录。' : '';
      show(title, '自录计划 ' + format(target) + '，已装 ' + format(loaded) + '。' + identity + next,
        gap ? '差额待核' : '数量相符', !!gap);
    }

    // 首次从空栏连续键入视作一次填写。改已有数量或换到别的控件后，按新一次操作处理。
    let firstEntry = null;
    root.addEventListener('focusout', () => { firstEntry = null; });

    // 按上次实际值处理变更，避免同一操作的 input 和 change 重复清空。
    const prior = Object.fromEntries(Object.entries(fields).map(([name,el]) => [name,el.value]));
    // 第一次逐字补船名不算换船。已有船名关联的航次和船型在改名时即失效。
    let assignedVessel = '';
    function edit(event) {
      event.stopPropagation();
      const name = event.target.dataset.load;
      if (event.target !== firstEntry || event.type === 'change') firstEntry = null;
      const replaced = name === 'vessel' && assignedVessel && assignedVessel !== vessel.value.trim();
      if (name !== 'vessel' || event.type === 'change') assignedVessel = vessel.value.trim();
      if (!name || prior[name] === event.target.value) return;
      if (event.type === 'input' && (name === 'plan' || name === 'actual') && !prior[name].trim()) {
        firstEntry = event.target;
      }
      if (name === 'unit' && prior.unit) {
        plan.value = actual.value = source.value = '';
        reset = '单位已变，请重新核对两项数量和依据。';
      } else if (['vessel','voyage','type'].includes(name) && (actual.value || source.value || replaced)) {
        if (replaced) voyage.value = type.value = '';
        actual.value = source.value = '';
        reset = replaced ? '换船后请重核航次、船型和装船回执。' : '船舶信息已变，请重录已装量和依据。';
      } else if (name === 'source' && (source.value === 'total' || source.value === 'capacity')) {
        actual.value = '';
        reset = '';
      } else if ((name === 'actual' || name === 'plan') && prior[name] && !firstEntry && source.value && !actual.disabled) {
        source.value = '';
        reset = '数量有变，请重核依据。';
      } else if (['unit','actual','plan','source'].includes(name)) reset = '';
      for (const [field,el] of Object.entries(fields)) prior[field] = el.value;
      update();
    }
    root.addEventListener('input',edit);
    root.addEventListener('change',edit);
    update();
    host.replaceChildren(root);
  }

  window.HainanLoad = Object.freeze({mount});
})();
