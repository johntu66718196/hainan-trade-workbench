(() => {
  'use strict';

  function parseSailings(text, today) {
    const header = '起运港,目的港,船名,航次,离港,到港,进场截止,截单,箱重截止,来源,更新日'.split(',');
    const limits = [65, 65, 80, 40, 16, 16, 16, 16, 16, 100, 10];
    function fail(line, message) {
      throw new Error('第' + line + '行，' + message + '。整张表未导入。');
    }
    function dateOK(value) {
      if (!/^20\d\d-\d\d-\d\d$/.test(value)) return false;
      const d = new Date(value + 'T00:00:00Z');
      return Number.isFinite(+d) && d.toISOString().slice(0, 10) === value;
    }
    if (typeof today !== 'string' || !dateOK(today)) throw new Error('请先核对今天的北京日期。');
    if (typeof text !== 'string' || !text.trim()) fail(1, '请连同表头一起粘贴船期');
    if (text.length > 65536) fail(1, '请将整张表缩短到 65536 个字符以内');

    // 每条船期独占一行，保留原行号，方便在原表定位错误。
    function splitRow(raw, line, sep) {
      const cells = [];
      let i = 0;
      do {
        let value = '';
        if (raw[i] === '"') {
          i++;
          for (;;) {
            if (i === raw.length) fail(line, '双引号未闭合，请去掉单元格内的换行');
            if (raw[i] !== '"') { value += raw[i++]; continue; }
            i++;
            if (raw[i] !== '"') break;
            value += '"';
            i++;
          }
          if (i < raw.length && raw[i] !== sep) fail(line, '引号后请直接分隔下一列');
        } else {
          const end = raw.indexOf(sep, i);
          value = raw.slice(i, end < 0 ? raw.length : end);
          if (value.includes('"')) fail(line, '请核对单元格中的双引号');
          i += value.length;
        }
        if (/[\x00-\x1f\x7f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/.test(value)) fail(line, '请移除隐藏字符或多余的制表符');
        cells.push(value.trim());
        i++;
      } while (i <= raw.length && cells.length <= header.length);
      if (cells.length !== header.length) fail(line, '请保留全部 11 列，未填写的截止时间也要留空列');
      return cells;
    }

    const rows = [], seen = new Map();
    const key = s => s.normalize('NFKC').toUpperCase().replace(/\s+/g, '');
    const port = s => /^(?:(?:中国)?海南)?洋浦港?$|^(?:YANGPU(?:GANG|PORT)?|CNYPG)$/.test(key(s)) ? '洋浦' : s;
    const lines = text.replace(/^\uFEFF/, '').split(/\r\n?|\n/);
    let sep;
    for (let index = 0; index < lines.length; index++) {
      const raw = lines[index], line = index + 1;
      if (!raw.trim()) continue;
      if (!sep) {
        sep = raw.includes('\t') ? '\t' : ',';
        const first = splitRow(raw, line, sep);
        if (first.some((v,i) => v !== header[i])) fail(line, '表头或顺序有误，请按模板粘贴');
        continue;
      }
      if (rows.length >= 100) fail(line, '每次最多导入 100 条船期');
      const cells = splitRow(raw, line, sep);
      cells.forEach((v,i) => {
        if (!v && (i < 6 || i > 8)) fail(line, '请填写' + header[i]);
        if (v.length > limits[i]) fail(line, header[i] + '不能超过 ' + limits[i] + ' 个字符');
        if (i < 4 || i > 8 || !v) return;
        if (!dateOK(v.slice(0,10)) || !((i < 6 && v.length === 10) || /^ (?:[01]\d|2[0-3]):[0-5]\d$/.test(v.slice(10)))) {
          fail(line, header[i] + '请填有效的 YYYY-MM-DD HH:mm' + (i < 6 ? ' 或 YYYY-MM-DD' : ''));
        }
      });
      const [a,b,ship,voyage,depart,arrive,gate,si,vgm,source,updated] = cells;
      const from = port(a), to = port(b);
      if ((from === '洋浦') === (to === '洋浦')) fail(line, '起运港和目的港中须有且仅有一端是洋浦');
      if (!dateOK(updated) || updated > today) fail(line, '更新日请填 YYYY-MM-DD，不能晚于今天');
      // 仅比较双方都提供的精度，船期只有日期时不假设当天零时离港。
      const precision = Math.min(depart.length, arrive.length);
      if (arrive.slice(0, precision) < depart.slice(0, precision) || (precision === 16 && arrive === depart)) {
        fail(line, '到港须晚于离港，请核对北京时间');
      }
      for (let i = 6; i <= 8; i++) {
        if (cells[i].slice(0, depart.length) > depart) fail(line, header[i] + '晚于离港，请核对北京时间');
        if (cells[i] && arrive.length===16 && cells[i]>=arrive) {
          fail(line, header[i] + '须早于到港，请核对北京时间');
        }
      }
      // Search and duplicate checks must agree even if the two agents use different port names.
      const id = JSON.stringify([portKey(from),portKey(to),key(ship),key(voyage)]);
      if (seen.has(id)) fail(line, '与第' + seen.get(id) + '行的港口、船名和航次重复，请只留最新一条');
      seen.set(id, line);
      rows.push({from,to,ship,voyage,depart,arrive,gate,si,vgm,source,updated});
    }
    if (!rows.length) fail(lines.length > 1 ? 2 : 1, '请在表头下至少填写一条船期');
    return rows;
  }

  const byId = id => document.getElementById(id);
  const beijing = () => new Date(Date.now() + 28800000).toISOString().slice(0, 19).replace('T', ' ');
  const dayAfter = (date, n) => new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10);
  const day = value => value.slice(0, 10);
  const aliases = new Map([
    ['HAIPHONG','海防'],['LAEMCHABANG','林查班'],['LONGBEACH','长滩'],
    ['CAIMEP','盖梅'],['MUNDRA','蒙德拉'],['VANCOUVER','温哥华'],['SEATTLE','西雅图'],
    ['VNHPH','海防'],['THLCH','林查班'],['INMUN','蒙德拉'],['AUBRI','布里斯班'],['BRISBANE','布里斯班']
  ]);
  function portKey(s) {
    const key = s.normalize('NFKC').replace(/\s+/g,'').toUpperCase();
    return aliases.get(key) || key.replace(/^(海防|林查班|蒙德拉|长滩|盖梅|温哥华|西雅图|布里斯班)港$/, '$1');
  }
  function node(tag, text, css) {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (css) el.className = css;
    return el;
  }
  function action(label, fn) {
    const b = node('button', label);
    b.type = 'button';
    b.onclick = fn;
    return b;
  }
  function reveal(el) {
    el.focus({preventScroll:true});
    el.scrollIntoView({block:'nearest'});
  }

  // The optional private review notes are supplied only by the loopback preview builder.
  function localNotes() {
    const data = byId('call-review');
    if (!data || location.hostname !== '127.0.0.1') return [];
    try {
      return JSON.parse(data.textContent);
    } catch {
      return [];
    }
  }
  const deadlines = [['si','交提单资料'],['vgm','报集装箱重量'],['gate','货物进场']];
  function status(row, now) {
    // The source date is a calendar day. Never invent a midnight departure.
    const past = time => time.length === 10 ? time < day(now) : time + ':00' < now;
    const late = deadlines.filter(([key]) => row[key] && past(row[key])).map(([,label]) => label);
    if (row.updated > day(now)) return {old:'请核对设备日期'};
    if (day(now) > dayAfter(row.updated, 7)) return {old:'船期表已超过 7 天，请查新版'};
    if (past(row.arrive)) return {old:'预计到港时间已过，实际到港请另查'};
    if (row.from === '洋浦' && past(row.depart)) return {old:'预计离港时间已过，实离未确认'};
    if (past(row.depart)) return {inTransit:true, warning:'已过预计开船时间，实际离港请另查'};
    if (late.length) return {warning:late.join('、') + '已截止，请联系承运人'};
    const first = deadlines.filter(([key]) => row[key]).sort(([a],[b]) => row[a].localeCompare(row[b]))[0];
    return {warning:first ? '已知最早截止 · ' + first[1] + ' ' + row[first[0]] : ''};
  }

  function mount({change, ask}) {
    const box = byId('ship-sailing'), board = byId('call-board');
    const edit = byId('call-import'), toggle = byId('call-import-open'), text = byId('call-text');
    const date = byId('call-date'), result = byId('call-result'), list = byId('call-rows');
    const sourceSwitch = byId('call-switch'), error = byId('call-error');
    const notes = localNotes();
    let own = [], useOwn = false, query, timer, signature = '';
    const trials = new Map();
    const current = () => useOwn ? own : notes;
    const rerun = () => change(query.inbound, query.port);
    function setEdit(open) {
      edit.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      toggle.textContent = open ? '收起表格' : '用自己的船期表';
      if (open) reveal(text);
    }
    function reset() {
      date.value = day(beijing());
      setEdit(false);
    }
    toggle.onclick = () => setEdit(edit.hidden);
    const demo = byId('call-fit-demo');
    if (window.ShippingFit && demo) {
      demo.hidden = false;
      demo.onclick = () => window.ShippingFit.demo(query.inbound);
    }
    byId('call-reset').onclick = () => {
      date.value = day(beijing());
      change(query.inbound,'');
    };
    date.oninput = rerun;
    sourceSwitch.onclick = () => {
      useOwn = !useOwn;
      reset();
      rerun();
    };
    text.oninput = () => { error.textContent = ''; };
    byId('call-demo').onclick = () => {
      if (text.value.trim()) {
        error.textContent = '框内已有内容。请先保留需要的文字，再清空输入框试用示例。';
        return;
      }
      const today = day(beijing()), add = n => dayAfter(today,n);
      text.value = byId('call-example').textContent + '\n' +
        ['洋浦','海防','演示船甲','DEMO-01',add(3)+' 16:00',add(4)+' 12:00',add(2)+' 09:00',add(1)+' 15:00',add(2)+' 08:00','虚构示例',today].join(',');
      error.textContent = '';
      reveal(text);
    };
    byId('call-apply').onclick = () => {
      let rows;
      try { rows = parseSailings(text.value, day(beijing())); }
      catch (e) {
        error.textContent = e.message + (own.length ? '之前的表仍保留。' : '');
        reveal(text);
        return;
      }
      for (const [row, item] of trials) {
        if (own.includes(row)) {
          item.view.invalidateInquiry();
          trials.delete(row);
        }
      }
      own = rows;
      useOwn = true;
      text.value = error.textContent = '';
      reset();
      change(rows[0].to === '洋浦', '');
      reveal(result);
    };

    // Each voyage gets its own gate worksheet. Never write to an order or a route draft.
    function trial(row, target) {
      let item = trials.get(row);
      if (!item) {
        const host = node('div', '', 'call-trial');
        const view = window.ShippingWindow.mount(host, {
          mode:'sea', title:row.from + ' → ' + row.to + ' · ' + row.ship + ' ' + row.voyage,
          schedule:{depart:row.depart, arrive:row.arrive, gate:row.gate}
        });
        for (const [field, value] of [['cutoff',row.gate], ['depart',row.depart], ['arrive',row.arrive]]) {
          if (value?.length === 16) host.querySelector('[data-time="' + field + '"]').value = value.replace(' ', 'T');
        }
        const notice = node('strong', '', 'call-alert');
        host.querySelector('.ship-win-result').append(notice);
        item = {host,view,notice};
        trials.set(row,item);
      }
      target.replaceChildren(item.host);
      const paperwork = deadlines.filter(([key])=>key!=='gate' && row[key]);
      function remind() {
        const now = beijing();
        const missed = paperwork.filter(([key])=>row[key]+':00' < now);
        const upcoming = paperwork.filter(([key])=>row[key]+':00' >= now);
        const late = missed.length ? missed.map(([,label])=>label).join('、')+
          '已截止，如未办妥请马上联系承运人。' : '';
        const cue = late + upcoming.map(([key,label])=>label+'须在 '+row[key]+' 前完成。').join('');
        item.notice.textContent = cue + (paperwork.length<2?'请另核单证和报箱重时间。':'');
      }
      item.remind = remind;
      item.host.querySelector('.ship-win-check').onclick = remind;
      remind();
      item.view.refresh();
      reveal(item.host.querySelector('[data-time="ready"]'));
    }
    function detail(row, state) {
      const body = node('div', '', 'call-body');
      const timing = node('dl');
      for (const [label, value] of [
        [row.from + '离港',row.depart],[row.to + '到港',row.arrive],
        ...deadlines.map(([key,label]) => [label+'截止', row[key]])
      ]) timing.append(node('dt',label), node('dd',value || '请问承运人'));
      body.append(timing);
      const zone = useOwn ? '自填表按北京时间显示，未核实来源。' : '按各港当地日期，只给日期的班次请另问几点。跨年由表头日期和港序推算。';
      body.append(node('p',row.source + ' · 更新于 ' + row.updated + '。' + zone, 'call-source'));
      if (row.note) body.append(node('p','核对原表时，在东方海外官网的“分航线船期表”选 '+row.source.split(' ')[1]+'，看'+row.note,'call-note'));
      if (state.old) return body;
      const tools = node('div','','call-actions'), holder = node('div');
      if (!state.inTransit && window.ShippingWindow) {
        tools.append(action('核对进场时间', () => trial(row,holder)));
      }
      if (useOwn && !state.inTransit && window.ShippingFit) {
        tools.append(action('用这班核报价', () => {
          const sameLane = own.filter(r => portKey(r.from) === portKey(row.from) &&
            portKey(r.to) === portKey(row.to));
          window.ShippingFit.open(row, sameLane);
        }));
      }
      tools.append(action(state.inTransit ? '问到港和下一班' : '按这班问价', () => {
        const prefix = row.source.includes('虚构示例') ? '【虚构示例，仅供练习】' : '';
        const context = prefix + '请核对 ' + row.ship + ' 航次 ' + row.voyage +
          '，计划 ' + row.depart + ' 离开' + row.from + '，' + row.arrive + ' 到' + row.to +
          (useOwn ? '（北京时间）' : '（港口当地日期）') + '。' +
          (state.inTransit ? '请确认是否已离港及最新到港安排，报价请按下一班提供。' : '请同时核对交提单资料、报箱重和进场的截止时间。');
        ask(row,context,state.inTransit);
      }));
      body.append(tools,holder);
      return body;
    }

    function card(row, state) {
      const panel = node('details','','call-card');
      const summary = node('summary');
      const line = node('span','','call-route');
      line.append(node('strong', row.from+' → '+row.to),node('span',row.voyage));
      const dates = node('span','','call-when');
      const label = v => (v.slice(0,4)===row.updated.slice(0,4) ? '' : v.slice(0,4)+'年')+
        Number(v.slice(5,7))+'月'+Number(v.slice(8,10))+'日';
      dates.append(node('b',label(row.depart)+'开'),node('span','→'),node('b',label(row.arrive)+'到'));
      summary.append(line,dates,node('span',row.ship+' · '+row.source,'call-source'));
      if (state.old || state.warning) summary.append(node('span',state.old || state.warning,'call-alert'));
      panel.append(summary);
      panel.ontoggle = () => {
        if (!panel.open) return;
        if (panel.children.length === 1) panel.append(detail(row,state));
        trials.get(row)?.view.refresh();
      };
      return panel;
    }
    function fingerprint() {
      const now = beijing();
      return day(now) + JSON.stringify(current().map(row => status(row,now)));
    }
    function checkClock() {
      clearTimeout(timer);
      if (!box.open) return;
      if (signature !== fingerprint()) rerun();
      for (const item of trials.values()) if (item.host.isConnected) {
        item.view.refresh();
        item.remind?.();
      }
      timer = setTimeout(checkClock, 15000);
    }
    function update(next) {
      query = next;
      const {inbound,port,same} = query;
      const now = beijing(), start = date.value || day(now);
      const when = row => inbound ? row.arrive : row.depart;
      const dest = row => inbound ? row.from : row.to;
      byId('call-date-label').textContent = inbound ? '到港日期' : '离港日期';
      byId('call-date-help').textContent = date.value ? '起' : '今天起';
      sourceSwitch.hidden = !own.length || !notes.length;
      sourceSwitch.textContent = useOwn ? '看本机摘录' : '看已导入的表';
      byId('call-apply').textContent = own.length ? '检查并替换原表' : '读取船期表';
      signature = fingerprint();
      clearTimeout(timer);
      timer = setTimeout(checkClock,15000);
      list.replaceChildren();
      result.replaceChildren();
      if (same || date.validity.badInput) {
        result.textContent = same ? '' : '请填完整的日期，或重置筛选。';
        return;
      }
      const matches = current().filter(row => (row.to === '洋浦') === inbound &&
        (!port || portKey(dest(row)) === portKey(port))).sort((a,b) => when(a).localeCompare(when(b)));
      const active = [], old = [];
      for (const row of matches) {
        const state = status(row,now);
        if (state.old) old.push([row,state]);
        else if (day(when(row)) >= start) active.push([row,state]);
      }
      if (current().length) {
        const source = useOwn ? (own.some(row=>row.source==='虚构示例')?'含虚构示例':'自填表')+' · 共 '+own.length+' 条，当前只看'+(inbound?'到港':'出港') :
          '本机摘录 · '+notes[0].updated+' · 非实时';
        result.append(node('span',source,'call-source'));
      }
      if (active.length) {
        result.append(node('strong',active.length+' 条航程计划 · 展开可核对或问价'));
        result.append(node('span','接货、余舱和运费请向承运人确认。','call-source'));
        for (const [row,state] of active) list.append(card(row,state));
      } else {
        const empty = !current().length ? '暂未接入船公司实时数据。' :
          old.length && old.length === matches.length ? '这里只有旧计划，请查最新船期。' :
          '没查到符合条件的计划。这里只收录了部分航程。';
        result.append(node('strong', empty));
        const hint = !inbound && portKey(port) === '蒙德拉' ?
          '以往有船经海防、新加坡去蒙德拉。请向船公司确认最近哪班能接。' :
          (current().length && !old.length?'可以换个日期，或':'请')+'粘贴自己的船期表，也可到下方网站查。';
        result.append(node('span',hint,'call-source'));
        if (port && current().length) result.append(action(inbound?'看全部到港计划':'看全部出港计划', () => {
          date.value = day(beijing());change(inbound,'');reveal(result);
        }));
      }
      if (old.length) {
        const past = node('details','','call-old');
        past.append(node('summary','查看旧计划（'+old.length+' 条）'));
        for (const [row,state] of old) past.append(card(row,state));
        list.append(past);
      }
    }
    window.addEventListener('pageshow',checkClock);
    window.addEventListener('focus',checkClock);
    document.addEventListener('visibilitychange',checkClock);
    box.addEventListener('close',() => { clearTimeout(timer); });
    byId('call-filter').hidden = board.hidden = false;
    return {update, reset};
  }
  // Never include a pasted table or the user's draft in an assistant reply.
  function brief(from,to) {
    const now = beijing();
    const matches = localNotes().filter(r=>r.from===from && r.to===to && !status(r,now).old);
    if (!matches.length) return '';
    return '按 '+matches[0].updated+' 的手工摘录，'+from+'到'+to+'有以下计划，需查最新船期。\n'+
      matches.map(r => r.ship+'（'+r.voyage+'）预计 '+r.depart+' 开、'+r.arrive+' 到，见'+r.source+'。'+
        (status(r,now).inTransit?'已过预计开船时间，实际离港请另查。':'')).join('\n')+
      '\n日期按港口当地时间，跨年按港序推算。不能据此确认能订舱。\n';
  }
  if (typeof module === 'object' && module.exports) {
    module.exports = {portKey};
    return;
  }
  window.YangpuPortKey = portKey;
  window.YangpuCalls = {mount,brief};
})();
