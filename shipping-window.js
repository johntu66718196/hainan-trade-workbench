(function () {
  'use strict';

  let instance = 0;
  const minute = 60000;
  const beijingOffset = 8 * 60 * minute;

  function duration(ms) {
    const minutes = Math.abs(ms) / minute;
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor(minutes / 60) % 24;
    return [
      days && days + ' 天',
      hours && hours + ' 小时',
      minutes % 60 && minutes % 60 + ' 分钟'
    ].filter(Boolean).join(' ') || '0 分钟';
  }

  function field(id, key, label, required = false) {
    return `<div class="ship-win-field">
      <label>${label}
        <input type="datetime-local" step="60" autocomplete="off" ${required ? 'required' : ''}
          min="0001-01-01T00:00" max="9999-12-31T23:59" data-time="${key}" aria-describedby="${id}-zone">
      </label>
      <div id="${id}-${key}" class="ship-win-error" role="alert"></div>
    </div>`;
  }

  function layout(id) {
    return `
      <div class="ship-win-intro">
        <strong>这批货能按时进场吗？</strong>
        <div class="ship-win-route"></div>
      </div>
      <div class="ship-win-zone" id="${id}-zone">请用北京时间（UTC+8）。境外时间请先换算，注意夏令时和换算后的日期。</div>
      <div class="ship-win-pair">
        ${field(id, 'ready', '货物预计抵达指定交接场站', true)}
        ${field(id, 'cutoff', '承运人要求的最晚进场时刻', true)}
      </div>
      <details class="ship-win-details">
        <summary>本段预计离开和到达（选填）</summary>
        <div class="ship-win-pair">
          ${field(id, 'depart', '本段预计离开')}
          ${field(id, 'arrive', '本段预计到达')}
        </div>
        <div class="ship-win-note">可分别留空。实际离开和到达时间另核。</div>
      </details>
      <button type="button" class="ship-win-check">核对进场时间</button>
      <section class="ship-win-result" tabindex="-1" aria-live="polite" hidden
        aria-labelledby="${id}-outcome" aria-describedby="${id}-risk ${id}-plan">
        <strong class="ship-win-outcome" id="${id}-outcome"></strong>
        <div class="ship-win-risk" id="${id}-risk"></div>
        <div class="ship-win-plan" id="${id}-plan"></div>
      </section>
      <div class="ship-win-note">这里只核对进场时间，不能替你订舱。请另向承运人确认舱位、所需单证和报关截止时间。</div>`;
  }

  function routeNote(route) {
    const title = typeof route?.title === 'string' ? route.title.trim() : '';
    if (route?.mode !== 'intermodal') return title;
    // 用客户选定的方向，不把历史经停点当成本次交接场站。
    const origin = title.includes('→') ? title.split('→')[0].trim() : '';
    return (title ? title + ' · ' : '') + '只核对' + origin + '始发段，换装及后续各段另核。';
  }

  function readTime(input) {
    if (!input.validity.valid || (input.value && !Number.isFinite(input.valueAsNumber))) {
      return { error: input.validity.valueMissing && !input.validity.badInput
        ? '请先确认并填写此时刻。' : '请填完整有效的日期和时间，精确到分钟。' };
    }
    if (!input.value) return { time: null };
    // datetime-local 的数值没有时区，统一按 UTC+8 解释，不能套用设备所在时区。
    return { time: input.valueAsNumber - beijingOffset };
  }

  function checkOrder({ cutoff, depart, arrive }) {
    if (depart !== null && depart < cutoff) return ['depart', '预计离开早于最晚进场，请核对日期、时区和运输段。'];
    if (arrive !== null && arrive <= (depart ?? cutoff)) {
      return ['arrive', depart === null ? '预计到达应晚于最晚进场。' : '预计到达应晚于预计离开。'];
    }
    return null;
  }

  // A date-only schedule still bounds the shipment. Do not treat it as 00:00
  // and do not discard it if the optional time inputs are left empty.
  function checkSailing(inputs, schedule) {
    if (!schedule) return null;
    const value = key => inputs.find(i=>i.dataset.time===key).value.replace('T',' ');
    const cutoff = value('cutoff');
    for (const [key,label] of [['depart','离港'],['arrive','到港']]) {
      const known = schedule[key];
      if (!known) continue;
      if (cutoff.slice(0,known.length)>known || (key==='arrive' && cutoff===known)) {
        return ['cutoff','船期表上的'+label+'时间是 '+known+'，最晚进场须在开船前。请核对日期，船期变更请先更新表格。'];
      }
      const actual = value(key);
      if (actual && actual.slice(0,known.length)!==known) {
        return [key,'与这班船的'+label+'计划 '+known+' 不一致。请核对时间，改期后请先更新船期表。'];
      }
    }
    return null;
  }

  function assess({ ready, cutoff, depart }) {
    const spare = cutoff - ready;
    const now = Date.now();
    const past = cutoff < now;
    let title, risk;
    if (spare < 0) {
      title = '预计晚到 ' + duration(spare) + '，错过进场截止时间';
      risk = depart !== null && ready >= depart
        ? '按计划，货到场时这一班已经到出发时间。请问承运人能否改到下一班。'
        : '请尽快问承运人是否还收货，或能否改到下一班。';
    } else if (spare === 0) {
      title = '刚好到截止时刻，余量 0 分钟';
      risk = '没有排队或办理进场手续的时间，建议提前到场。';
    } else {
      title = '预计提前 ' + duration(spare) + '到场';
      risk = '还要留出排队和办理进场手续的时间。提前到场也可能赶不上这一班。';
    }
    if (depart === cutoff) risk += '预计离开与进场截止同一时刻，请复核。';
    if (past) {
      risk = '按原计划，' + title + '。请核对实际进场记录，未进场请联系承运人确认能否补收或改配。';
      title = '进场截止已过';
    } else if (ready < now) {
      risk = '原计划为“' + title + '”。请先核对实际到场记录，尚未到场请按新的预计时刻重算。';
      title = '预计到场时刻已过，实际进场待核';
    }
    return { title, risk, past, warn: past || ready < now || spare <= 0 || depart === cutoff };
  }

  function transferMarkup(id, north) {
    const contacts = north
      ? '海运接铁路。向船方核实抵港，向铁路场站确认最晚交接，不能用发车时间代替。'
      : '铁路接驳船。向铁路方核实到站，向驳船承运人确认最晚交接，不能用开船时间代替。';
    return `
      <summary>钦州换装赶得上吗？</summary>
      <div class="ship-win-transfer-body">
        <div class="ship-win-note">${contacts}请先向联运方确认本次是否在钦州换装。</div>
        <div class="ship-win-zone" id="${id}-zone">请填写同一批货的北京时间（UTC+8）。上方的预计到达时间不会自动填到这里。</div>
        ${field(id, 'transfer-arrival', '前段抵达钦州时刻（承运人提供）', true)}
        <div class="ship-win-field">
          <label>抵达到可交下一程的总分钟数
            <input type="text" inputmode="numeric" data-transfer="minutes" required autocomplete="off"
              aria-describedby="${id}-minutes-note">
          </label>
          <div class="ship-win-note" id="${id}-minutes-note">把排队、换装和转场用时加在一起。不确定就先问联运方。</div>
          <div class="ship-win-error" id="${id}-minutes-error" role="alert"></div>
        </div>
        ${field(id, 'transfer-cutoff', '下一段最晚交接时刻', true)}
        <div class="ship-win-transfer-conflict" role="status" hidden>两处抵达时刻不一致，请分别核实。换装只用本栏填写的抵钦州时刻。</div>
        <button type="button" class="ship-win-transfer-check">核对换装时间</button>
        <section class="ship-win-transfer-result" hidden tabindex="-1" aria-live="polite"
          aria-labelledby="${id}-direction ${id}-outcome" aria-describedby="${id}-earliest ${id}-risk">
          <div class="ship-win-transfer-direction" id="${id}-direction"></div>
          <strong class="ship-win-transfer-outcome" id="${id}-outcome"></strong>
          <div class="ship-win-transfer-earliest" id="${id}-earliest"></div>
          <div class="ship-win-transfer-risk" id="${id}-risk"></div>
        </section>
        <div class="ship-win-note">这里只估算时间。是否订到舱位、能否接上下一程，还要向联运方确认。</div>
      </div>`;
  }

  function transferPlan(arrival, minutes, cutoff) {
    const first = readTime(arrival);
    if (first.error) return { input: arrival, error: first.error };
    const value = minutes.value.trim();
    if (!value) return { input: minutes, error: '请填写总分钟数，未知不能按 0 计算。' };
    if (!/^\d+$/.test(value)) return { input: minutes, error: '请按整分钟填写，不能为负数或小数。' };
    const elapsed = Number(value) * minute;
    const earliest = first.time + elapsed;
    if (!Number.isSafeInteger(elapsed) || earliest + beijingOffset > Date.UTC(9999, 11, 31, 23, 59)) {
      return { input: minutes, error: '最早可交时刻超出日期范围，请核实分钟数。' };
    }
    const last = readTime(cutoff);
    if (last.error) return { input: cutoff, error: last.error };
    const gap = last.time - earliest;
    const margin = gap === 0 ? '正好到交接截止，余量 0 分钟'
      : gap > 0 ? '交接余量 ' + duration(gap) : '还差 ' + duration(gap) + '，预计错过交接';
    const stamp = new Date(earliest + beijingOffset).toISOString().slice(0, 16).replace('T', ' ');
    return { cutoff: last.time, gap, margin, stamp, elapsed };
  }

  function mountTransfer(root, id, route, originArrival) {
    if (route?.mode !== 'intermodal' || !['north', 'south'].includes(route.id)) return;
    const panel = document.createElement('details');
    panel.className = 'ship-win-transfer';
    panel.innerHTML = transferMarkup(id, route.id === 'north');
    root.prepend(panel);
    const originConflict = document.createElement('div');
    originConflict.className = 'ship-win-transfer-conflict';
    originConflict.hidden = true;
    originConflict.textContent = '与换装栏抵钦州时刻不一致，请分别核实。';
    originArrival.closest('.ship-win-field').append(originConflict);
    const find = name => panel.querySelector('.ship-win-transfer-' + name);
    const arrival = panel.querySelector('[data-time="transfer-arrival"]');
    const minutes = panel.querySelector('[data-transfer="minutes"]');
    const cutoff = panel.querySelector('[data-time="transfer-cutoff"]');
    const depart = root.querySelector('[data-time="depart"]');
    const entry = root.querySelector('[data-time="cutoff"]');
    const sequence = document.createElement('div');
    sequence.className = 'ship-win-transfer-conflict';
    sequence.setAttribute('role','status');
    sequence.hidden = true;
    // Keep the warning visible even while one of the two independent calculations is folded.
    panel.after(sequence);
    const result = find('result');
    let plan = null, timer;

    function compareArrival() {
      const mismatch = originArrival.value && arrival.value && originArrival.value !== arrival.value;
      const t = readTime(arrival).time;
      const anchor = [depart, entry].find(input=>{
        const before=readTime(input).time;
        return Number.isFinite(t) && Number.isFinite(before) && t<=before;
      });
      const reason=anchor?'抵达钦州应晚于'+(anchor===depart?'始发离开':'始发进场截止')+'时刻。请核对日期与方向，两段余量不能说明全程可接。':'';
      const warnings=[reason,mismatch?'两处抵达时刻不一致，请分别核实。换装只用本栏填写的抵钦州时刻。':''].filter(Boolean);
      const message=warnings.join('');
      const warning=find('conflict');
      for(const el of [warning,originConflict,sequence]){
        if(el.textContent!==message)el.textContent=message;
        el.hidden=!message||(el===sequence&&panel.open)||(el===originConflict&&!mismatch);
      }
      result.classList.toggle('ship-win-disjoint',!!anchor);
      if(plan)result.classList.toggle('ship-win-warning',!!anchor||plan.cutoff<Date.now()||plan.gap<=0||plan.elapsed===0);
    }

    function clear() {
      clearTimeout(timer);
      plan = null;
      result.hidden = true;
      for (const key of ['direction', 'outcome', 'earliest', 'risk']) find(key).textContent = '';
      for (const input of [arrival, minutes, cutoff]) {
        input.removeAttribute('aria-invalid');
        input.setAttribute('aria-describedby', id + (input === minutes ? '-minutes-note' : '-zone'));
        input.closest('.ship-win-field').querySelector('.ship-win-error').textContent = '';
      }
      compareArrival();
    }

    function refresh() {
      clearTimeout(timer);
      compareArrival();
      if (!plan) return;
      const wait = plan.cutoff - Date.now();
      const past = wait < 0;
      const title = past ? '下一段交接截止已过' : plan.margin;
      if (find('outcome').textContent !== title) {
        const caution = plan.gap > 0 ? '请确认现场排队或作业延误会不会用完这些时间。'
          : plan.gap === 0 ? '没有缓冲时间，请向接收方复核。' : '请问下一程是否还收货，或能否改到其他班次。';
        find('direction').textContent = route.title + ' · 钦州换装';
        find('outcome').textContent = title;
        find('earliest').textContent = '最早可交 ' + plan.stamp;
        find('risk').textContent = (past ? '按原计划，' + plan.margin + '。请核实实际交接记录。' : caution)
          + (plan.elapsed === 0 ? '已填 0 分钟，请核实确实无需等待或作业。' : '');
        result.classList.toggle('ship-win-warning', past || plan.gap <= 0 || plan.elapsed === 0 || result.classList.contains('ship-win-disjoint'));
      }
      if (!past) timer = setTimeout(refresh, Math.min(wait + 1, 2147480000));
    }

    for (const event of ['input', 'change']) {
      panel.addEventListener(event, clear);
      for(const field of [originArrival,depart,entry])field.addEventListener(event, compareArrival);
    }
    panel.addEventListener('toggle', () => {
      compareArrival();
      if (!panel.open) return;
      refresh();
      const header = panel.closest('dialog')?.querySelector('header');
      if (header) panel.style.setProperty('--ship-win-header', header.offsetHeight + 'px');
      panel.querySelector('summary').scrollIntoView({ block: 'start' });
    });
    find('check').addEventListener('click', () => {
      clear();
      const checked = transferPlan(arrival, minutes, cutoff);
      if (checked.error) {
        const input = checked.input;
        const row = input.closest('.ship-win-field');
        const error = row.querySelector('.ship-win-error');
        error.textContent = checked.error;
        input.setAttribute('aria-invalid', 'true');
        input.setAttribute('aria-describedby', error.id + ' ' + input.getAttribute('aria-describedby'));
        input.focus({ preventScroll: true });
        row.scrollIntoView({ block: 'center' });
        return;
      }
      plan = checked;
      refresh();
      result.hidden = false;
      result.focus({ preventScroll: true });
      result.scrollIntoView({ block: 'nearest' });
    });
    return { refresh, clear };
  }

  function mount(container, route) {
    const id = 'ship-win-' + (++instance);
    const root = document.createElement('div');
    root.className = 'ship-win-root';
    root.innerHTML = layout(id);
    const find = suffix => root.querySelector('.ship-win-' + suffix);
    const inputs = [...root.querySelectorAll('input')];
    const result = find('result');
    const details = find('details');
    find('route').textContent = routeNote(route);
    container.replaceChildren(root);

    let lastChecked = null, deadlineTimer;
    // A checked draft may sit in an open dialog or be detached while the user compares routes.
    // Re-evaluate against the wall clock without refocusing or changing an edited result.
    function refresh() {
      clearTimeout(deadlineTimer);
      if (!lastChecked) return;
      const outcome = assess(lastChecked);
      if (find('outcome').textContent !== outcome.title || find('risk').textContent !== outcome.risk) {
        find('outcome').textContent = outcome.title;
        find('risk').textContent = outcome.risk;
        result.classList.toggle('ship-win-warning', outcome.warn);
      }
      if (!outcome.past) {
        const now=Date.now();
        const next=lastChecked.ready>=now?Math.min(lastChecked.ready,lastChecked.cutoff):lastChecked.cutoff;
        const delay = next - now + 1;
        deadlineTimer = setTimeout(refresh, Math.max(1, Math.min(delay, 2147480000)));
      }
    }

    function clear() {
      lastChecked = null;
      clearTimeout(deadlineTimer);
      result.hidden = true;
      find('outcome').textContent = find('risk').textContent = find('plan').textContent = '';
      for (const input of inputs) {
        input.removeAttribute('aria-invalid');
        input.setAttribute('aria-describedby', id + '-zone');
        input.closest('.ship-win-field').querySelector('.ship-win-error').textContent = '';
      }
    }

    function showError(input, message) {
      if (details.contains(input)) details.open = true;
      const row = input.closest('.ship-win-field');
      const error = row.querySelector('.ship-win-error');
      error.textContent = message;
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', error.id + ' ' + id + '-zone');
      input.focus({ preventScroll: true });
      row.scrollIntoView({ block: 'center' });
    }

    for (const input of inputs) {
      input.addEventListener('input', clear);
      input.addEventListener('change', clear);
    }
    find('check').addEventListener('click', () => {
      clear();
      const times = {};
      const plan = [];
      for (const input of inputs) {
        const { time, error } = readTime(input);
        if (error) return showError(input, error);
        const key = input.dataset.time;
        times[key] = time;
        if (time !== null && details.contains(input)) {
          plan.push((key === 'depart' ? '预计离开 ' : '预计到达 ') + input.value.replace('T', ' '));
        }
      }
      const issue = checkOrder(times) || checkSailing(inputs,route?.schedule);
      if (issue) return showError(inputs.find(el => el.dataset.time === issue[0]), issue[1]);
      // Clearing an optional field cannot erase a precise warning already supplied by the schedule.
      for (const key of ['depart','arrive']) {
        const original=route?.schedule?.[key];
        if (times[key]===null && original?.length===16) {
          times[key]=Date.parse(original.replace(' ', 'T')+':00+08:00');
          plan.push('沿用船期表'+(key==='depart'?'离港':'到港')+'时间 '+original);
        }
      }
      const gate=route?.schedule?.gate;
      if (gate && gate!==inputs.find(i=>i.dataset.time==='cutoff').value.replace('T',' ')) {
        plan.push('本次按手填截止时间计算。船期表原截止为 '+gate+'，请先向承运人确认是否变更。');
      }
      const conflict=checkOrder(times);
      if (conflict) return showError(inputs.find(el => el.dataset.time === conflict[0]), conflict[1]);
      if (times.depart !== null && times.arrive !== null) {
        plan.push('预计在途 ' + duration(times.arrive - times.depart));
      }
      if (route?.schedule?.depart?.length===10 && times.depart===null) {
        plan.push('船期表只写了 '+route.schedule.depart+' 离港，开船的具体时间请向承运人确认。');
      }
      lastChecked = times;
      review.hidden = true;
      refresh();
      find('plan').textContent = plan.join('\n');
      result.hidden = false;
      result.focus({ preventScroll: true });
      result.scrollIntoView({ block: 'nearest' });
    });
    const transfer = mountTransfer(root, id + '-transfer', route, root.querySelector('[data-time="arrive"]'));
    const connection = window.HainanBridge && route.mode==='intermodal' &&
      window.HainanBridge.mount(root, route, window.HainanShippingData.routes);
    const review = document.createElement('p');
    review.className='ship-win-recheck';
    review.setAttribute('role','status');
    review.hidden=true;
    root.prepend(review);
    function invalidateInquiry() {
      const filled=[...root.querySelectorAll('[data-time], [data-transfer]')].some(input=>input.value || input.validity.badInput);
      const linked=connection?.invalidateInquiry?.();
      if(!filled&&!linked&&!lastChecked)return;
      clear();
      transfer?.clear();
      review.textContent='询价或货型已变。原时间仍保留，原结果已撤下。请按这批货的备货日和承运方最新的截止时间，重新核对'+(transfer?'进场和换装':'进场')+'。';
      review.hidden=false;
    }
    return { invalidateInquiry, refresh() { refresh(); transfer?.refresh(); connection?.refresh?.(); } };
  }

  window.ShippingWindow = { mount };
})();
