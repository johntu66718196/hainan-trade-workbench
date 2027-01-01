/* 按港口查航线：地图点选和右侧资料卡。航线只取自 shipping-globe-links.js 的对照表，查不到的如实说明。 */
(() => {
  'use strict';
  const el = id => document.getElementById(id);
  const make = (tag, text, className) => {
    const child = document.createElement(tag);
    if (text) child.textContent = text;
    if (className) child.className = className;
    return child;
  };
  const press = (text, run, className) => {
    const button = make('button', text, className);
    button.type = 'button';
    button.addEventListener('click', run);
    return button;
  };

  /** globe：地图；routes：报道过的航线；show(route)：打开一条报道航线；enter、leave：进入和离开时由页面切换其他卡片；changed：所看港口或线路变了 */
  function mount({globe, routes, show, enter, leave, changed}) {
    const links = window.HainanGlobeLinks, sea = window.HainanSeaPorts;
    const card = el('ship-link-card'), opener = el('ship-link-open'), field = el('link-port'), body = el('link-body'), trail = el('ship-link-trail'), menu = el('ship-link-menu');
    if (!links || !sea || !card || !globe.canPick()) return null;
    let from = null, to = null, menuOpen = false;

    const miles = n => n.toLocaleString('zh-CN') + '海里';
    const labelOf = p => (p.country.startsWith('中国海南') || p.country === '中国' || p.country.includes(p.name) ? p.name : p.name + '（' + p.country + '）');
    const names = new Map(links.ports.map(p => [labelOf(p), p.name]));
    const regions = new Map(sea.ports.filter(p => !links.port(p.name) || !links.port(p.name).country || links.port(p.name).country === p.country).map(p => [p.name, p.region]));
    const regionOf = name => regions.get(name) || (links.ISLES.includes(name) ? '海南' : '中国内地');
    const routeOf = id => routes.find(r => r.id === id);
    const feedback = el('link-error'), matches = make('div', '', 'link-matches');
    matches.id = 'link-matches';
    matches.setAttribute('role', 'group');
    matches.setAttribute('aria-label', '匹配的港口');
    feedback.after(matches);
    field.setAttribute('aria-controls', matches.id);

    function clearSearch() {
      field.removeAttribute('aria-invalid');
      field.setAttribute('list', 'link-ports');
      feedback.textContent = '';
      matches.replaceChildren();
    }

    function hideMenu() { menu.hidden = true; menu.replaceChildren(); }
    function frame(meta, title, note) {
      el('link-meta').textContent = meta;
      el('link-name').textContent = title;
      el('link-note').textContent = note;
      field.value = '';
      clearSearch();
    }
    /** 选中一个港口，分开列出有报道和仅可测距的港口。focus：从资料卡或按钮操作时把焦点移到标题 */
    function open(name, focus) {
      hideMenu();
      if (!from) enter();
      from = name; to = null;
      globe.pick(name);
      card.hidden = false;
      trail.hidden = true;
      const port = links.port(name), list = links.linked(name), reported = list.filter(l => l.reported.length), calc = list.filter(l => !l.reported.length);
      frame(port.english + '，' + port.country, name, list.length ?
        `关联 ${list.length} 个港口，其中 ${reported.length} 个有历史报道，另 ${calc.length} 个仅能估算距离。绿色表示可以点选，当前是否开航请向承运方确认。` :
        '暂无这个港口与洋浦、海口之间的航线资料。可以换一个港口，或向货代询问。');
      const parts = [];
      if (reported.length) parts.push(make('h3', '有报道的航线'), make('p', '历史报道，能否订舱须向承运方确认。', 'link-sub'),
        listOf(reported, l => l.reported.map(id => routeOf(id).title).join('；')));
      if (calc.length) parts.push(make('h3', '测算线路'), make('p', '按公开航线网络测算里程，不代表有船在开。', 'link-sub'), ...groups(calc));
      body.replaceChildren(...parts);
      changed();
      if (focus) settle();
    }
    function listOf(items, note) {
      const list = make('ul', '', 'link-list');
      for (const link of items) {
        const button = press('', () => choose(link.to, null, true));
        button.append(make('b', link.to), make('span', note(link)));
        const item = make('li');
        item.append(button);
        list.append(item);
      }
      return list;
    }
    /** 测算线路多时按地区收起，少时直接列出 */
    function groups(calc) {
      const near = [...calc].sort((a, b) => a.calc.nm - b.calc.nm), note = l => miles(l.calc.nm) + '，' + sea.daysText(l.calc.days);
      if (near.length <= 6) return [listOf(near, note)];
      return [...new Set(near.map(l => regionOf(l.to)))].map(region => {
        const items = near.filter(l => regionOf(l.to) === region), group = make('details', '', 'link-group');
        group.append(make('summary', region + '（' + items.length + '）'), listOf(items, note));
        return group;
      });
    }
    function settle() {
      const title = el('link-name');
      title.focus({preventScroll:true});
      const top = card.getBoundingClientRect().top;
      if (top < 0 || top > innerHeight * .7) card.scrollIntoView({block:'start'});
    }

    /** 打开 from 到 name 的航线。有报道的先看报道，id 指定其中一条；id 为 'calc' 时看测算线路 */
    function choose(name, id, focus) {
      hideMenu();
      const link = links.between(from, name);
      if (!link) return;
      if (link.reported.length && id !== 'calc') { showReported(link, id || first(link), focus); return; }
      to = name;
      globe.choose(name);
      const {nm, days, via} = link.calc;
      frame('测算线路，不代表有船在开', from + ' — ' + name, routeNote(link));
      const facts = make('dl', '', 'link-facts');
      for (const [key, value] of [['里程', '约' + miles(nm)], ['航行天数', sea.daysText(days)], ['途经', passage(name, via)]]) facts.append(make('dt', key), make('dd', value));
      const acts = make('div', '', 'link-acts'), quotes = window.HainanFreightQuotes;
      if (quotes?.open) {
        const ask = {from:link.calc.code, isle:link.calc.isle, land:link.calc.coast};
        acts.append(press('查航线运价', () => quotes.open(ask), 'link-main'));
        if (link.calc.code) acts.append(press('拟询价函', () => quotes.open({...ask, letter:true})));
      }
      const inbound = links.ISLES.includes(from) ? name + ' → ' + from : from + ' → ' + name;
      body.replaceChildren(facts, make('p', '天数按航速14至18节折算，不含装卸、等泊和中转。' + (link.calc.code ? '运价和询价函只查进口方向（' + inbound + '）。' : '海南到内地的运价须先选起运港。'), 'link-sub'), acts,
        ...(link.reported.length ? [make('h3', '有报道的航线'), choices(link, '')] : []),
        press('返回' + from + '的航线', () => open(from, true), 'link-back'));
      changed();
      if (focus) settle();
    }
    const passage = (name, via) => (via.length ? (links.ISLES.includes(from) ? via : [...via].reverse()).join('、') : '未列出主要运河或海峡');
    const routeNote = link => (link.bypass && !links.canalAllowed() ? '已选择绕开苏伊士和巴拿马运河。' : '两个方向里程相同。') + '图中虚线只示意走向。';
    // 运价弹窗仍开着时保留原按钮，关闭后浏览器才能把焦点还给它。
    document.addEventListener('hainan-canal-change', () => {
      if (!from) return;
      if (to) {
        const link = links.between(from, to);
        if (!link?.bypass) return;
        globe.pick(from);
        globe.choose(to);
        el('link-note').textContent = routeNote(link);
        const {nm, days, via} = link.calc;
        const values = [miles(nm), sea.daysText(days), passage(to, via)];
        body.querySelectorAll('.link-facts dd').forEach((dd, i) => { dd.textContent = (i ? '' : '约') + values[i]; });
        changed();
      } else {
        const expanded = [...body.querySelectorAll('details[open] summary')].map(s => s.textContent);
        const query = field.value;
        open(from, false);
        for (const group of body.querySelectorAll('details')) group.open = expanded.includes(group.querySelector('summary').textContent);
        field.value = query;
        if (query) search(false);
      }
    });
    /** 同一对港口有多条报道时，先看从选中港口出发的那条 */
    const first = link => link.reported.find(id => links.nameOf(routeOf(id).way[0]) === from) || link.reported[0];
    function choices(link, now) {
      const row = make('div', '', 'link-choices'), start = from;
      const go = id => () => { if (!from) open(start); choose(link.to, id, true); };
      for (const id of link.reported.filter(id => id !== now)) row.append(press(routeOf(id).title, go(id)));
      if (now && link.calc) row.append(press('测算线路', go('calc')));
      return row;
    }
    /** 报道航线沿用原有的航线资料卡，另加一行说明从哪个港口选来 */
    function showReported(link, id, focus) {
      const start = from, others = choices(link, id);
      show(routeOf(id));
      trail.replaceChildren(make('span', start + ' — ' + link.to), press('返回' + start + '的航线', () => open(start, true)), ...(others.children.length ? [make('span', '另有'), others] : []));
      trail.hidden = false;
      if (focus) {
        const title = el('ship-dest');
        title.tabIndex = -1; title.focus({preventScroll:true});
        if (trail.getBoundingClientRect().top < 0) trail.scrollIntoView({block:'start'});
      }
    }

    /** 离开点选。redraw 为假时由调用方负责重画地图 */
    function close(redraw = true) {
      hideMenu();
      trail.hidden = true;
      if (!from) return;
      from = to = null;
      card.hidden = true;
      if (redraw) globe.pick(null);
      leave();
    }

    /* ---------- 地图点按 ---------- */
    /** 几个港口或几条线挤在一起时，列出来由用户选 */
    function ask(items, x, y) {
      menu.replaceChildren(...items.map(([text, run]) => press(text, run)));
      menu.hidden = false;
      const map = menu.parentElement, canvas = el('ship-globe');
      const left = canvas.offsetLeft + x + 14, top = canvas.offsetTop + y + 14;
      menu.style.left = Math.max(4, Math.min(left, map.clientWidth - menu.offsetWidth - 4)) + 'px';
      menu.style.top = Math.max(4, Math.min(top, canvas.offsetTop + canvas.clientHeight - menu.offsetHeight - 4)) + 'px';
      menu.firstElementChild.focus({preventScroll:true});
    }
    function tap({ports, lines, x, y}) {
      const wasOpen = menuOpen || !menu.hidden;
      menuOpen = false;
      hideMenu();
      const go = name => (from && name !== from && links.between(from, name) ? choose(name) : open(name));
      if (ports.length === 1) { if (ports[0] !== from || to) go(ports[0]); return; }
      if (ports.length) { ask(ports.slice(0, 8).map(name => [name, () => go(name)]), x, y); return; }
      if (lines.length === 1) { choose(lines[0].to, lines[0].id); return; }
      if (lines.length) { ask(lines.slice(0, 8).map(({to:name, id}) => [id ? routeOf(id).title : from + ' — ' + name, () => choose(name, id)]), x, y); return; }
      if (from && !wasOpen) close();
    }

    /* ---------- 输入和按钮 ---------- */
    function search(commit) {
      clearSearch();
      const text = field.value.trim();
      if (!text) return;
      const low = text.toLowerCase(), all = links.ports;
      const exact = names.get(text) || all.find(p => p.name === text || p.english.toLowerCase() === low)?.name;
      const ports = exact ? [links.port(exact)] : all.filter(p => p.name.includes(text) || p.english.toLowerCase().includes(low));
      if (ports.length > 1) {
        // 同时显示浏览器原生下拉框和候选按钮会挡住选择，也可能让回车直接提交第一项。
        field.removeAttribute('list');
        feedback.textContent = `找到 ${ports.length} 个港口，请选一个。`;
        matches.replaceChildren(...ports.map(p => press(labelOf(p) + ' · ' + p.english, () => open(p.name, true))));
      } else if (commit && ports.length) {
        open(ports[0].name, true);
      } else if (commit) {
        field.setAttribute('aria-invalid', 'true');
        feedback.textContent = '地图上没有这个港口。其他港口可以在“查航线运价”中查询。';
      }
    }
    el('link-ports').replaceChildren(...[...names].map(([label, name]) => Object.assign(document.createElement('option'), {value:label, label:links.port(name).english})));
    field.addEventListener('input', event => { if (!event.isComposing) search(false); });
    // 点击候选按钮前输入框会先触发 change，此时不要重建按钮。
    field.addEventListener('change', () => { if (!matches.childElementCount) search(true); });
    field.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      search(true);
    });
    opener.hidden = false;
    opener.addEventListener('click', () => open(from || '洋浦', true));
    el('link-close').addEventListener('click', () => { close(); opener.focus({preventScroll:true}); });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.isComposing || document.querySelector('dialog[open]')) return;
      if (!menu.hidden) { hideMenu(); el('ship-globe').focus({preventScroll:true}); } else if (from) {
        const inside = card.contains(document.activeElement);
        close();
        if (inside) opener.focus({preventScroll:true});
      }
    });
    // 按下时焦点先离开菜单，菜单随即收起；记下按下前是否开着，这一下只算关菜单
    el('ship-globe').addEventListener('pointerdown', () => { menuOpen = !menu.hidden; });
    menu.addEventListener('focusout', event => { if (!menu.contains(event.relatedTarget)) setTimeout(() => { if (!menu.contains(document.activeElement)) hideMenu(); }, 0); });

    return {tap, close, view:() => (from ? {from, to, ...links.counts(from), calc:to ? links.between(from, to).calc : null} : null)};
  }
  window.HainanShippingLinks = {mount};
})();
