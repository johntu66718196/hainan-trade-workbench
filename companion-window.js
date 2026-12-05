// Save the window layout independently of the current order and its conversation.
window.HainanCompanionWindow = (() => {
  'use strict';
  const key = 'hainan.tariff-window.layout.v1';
  const clamp = (n, low, high) => Math.max(low, Math.min(n, high));
  function readLayout() {
    try {
      const v = JSON.parse(localStorage.getItem(key));
      if (v && [v.width, v.height, v.x, v.y].every(Number.isFinite) &&
          v.width > 0 && v.height > 0 && v.x >= 0 && v.x <= 1 && v.y >= 0 && v.y <= 1) return v;
    } catch { /* Storage may be unavailable. */ }
    return null;
  }

  function mount(root, header) {
    let preference = readLayout(), drag, suppressedClick = false;
    const insetProbe = document.createElement('span');
    insetProbe.className = 'companion-safe-insets';
    insetProbe.setAttribute('aria-hidden', 'true');
    root.append(insetProbe);

    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'companion-window-reset';
    root.append(reset);
    function labelControl(custom) {
      const text = custom ? '还原' : '放大';
      if (reset.textContent === text) return;
      reset.textContent = text;
      reset.title = custom ? '恢复默认大小和位置' : '放大聊天窗口，也可以拖动边角调整大小';
      reset.setAttribute('aria-label', reset.title);
    }

    function bounds() {
      const viewport = window.visualViewport;
      const safe = getComputedStyle(insetProbe);
      const left = (viewport?.offsetLeft || 0) + parseFloat(safe.paddingLeft);
      const top = (viewport?.offsetTop || 0) + parseFloat(safe.paddingTop);
      const width = Math.max(1, (viewport?.width || document.documentElement.clientWidth) - parseFloat(safe.paddingLeft) - parseFloat(safe.paddingRight));
      const height = Math.max(1, (viewport?.height || innerHeight) - parseFloat(safe.paddingTop) - parseFloat(safe.paddingBottom));
      return { left, top, width, height, right: left + width, bottom: top + height,
        minWidth: Math.min(280, width), minHeight: Math.min(235, height) };
    }

    function fit(b, w, h, x, y) {
      const width = clamp(w, b.minWidth, b.width), height = clamp(h, b.minHeight, b.height);
      return { width, height, left: clamp(x, b.left, b.right - width), top: clamp(y, b.top, b.bottom - height) };
    }

    function draw(box) {
      for (const [k, v] of Object.entries(box)) root.style.setProperty('--cw-' + k, v + 'px');
      root.dataset.windowSized = 'true';
      root.toggleAttribute('data-window-short', box.height < 320);
      labelControl(true);
    }

    function applyPreference() {
      if (!preference) {
        delete root.dataset.windowSized;
        root.removeAttribute('data-window-short');
        labelControl(false);
        return;
      }
      const b = bounds();
      const width = clamp(preference.width, b.minWidth, b.width);
      const height = clamp(preference.height, b.minHeight, b.height);
      draw(fit(b, width, height, b.left + preference.x * (b.width - width), b.top + preference.y * (b.height - height)));
      if (root.dataset.open !== 'true') {
        const dock = header.getBoundingClientRect();
        root.style.setProperty('--cw-dock-left', b.left + preference.x * Math.max(0, b.width - dock.width) + 'px');
        root.style.setProperty('--cw-dock-top', b.top + preference.y * Math.max(0, b.height - dock.height) + 'px');
      }
    }

    function remember(box, b) {
      const fraction = (value, space, fallback) => space > 0.5 ? clamp(value / space, 0, 1) : fallback;
      preference = { width: box.width, height: box.height,
        x: fraction(box.left - b.left, b.width - box.width, preference?.x ?? 1),
        y: fraction(box.top - b.top, b.height - box.height, preference?.y ?? 1) };
      try { localStorage.setItem(key, JSON.stringify(preference)); } catch { /* Still works for this visit. */ }
    }

    function restore() {
      preference = null;
      try { localStorage.removeItem(key); } catch { /* Session-only layout. */ }
      applyPreference();
      header.focus({preventScroll:true});
    }
    function toggleSize() {
      if (preference) { restore(); return; }
      const b = bounds();
      const box = fit(b, b.width, b.height, b.left, b.top);
      draw(box); remember(box, b);
    }
    reset.addEventListener('click', toggleSize);

    function adjust(start, b, dir, dx, dy) {
      if (dir === 'move') return fit(b, start.width, start.height, start.left + dx, start.top + dy);
      let { left, top, right, bottom } = start;
      if (dir.includes('w')) left = clamp(left + dx, b.left, right - b.minWidth);
      if (dir.includes('e')) right = clamp(right + dx, left + b.minWidth, b.right);
      if (dir.includes('n')) top = clamp(top + dy, b.top, bottom - b.minHeight);
      if (dir.includes('s')) bottom = clamp(bottom + dy, top + b.minHeight, b.bottom);
      return fit(b, right - left, bottom - top, left, top);
    }

    function begin(e, dir) {
      if (root.dataset.open !== 'true' || drag || !e.isPrimary || e.button !== 0) return;
      suppressedClick = false;
      const target = e.currentTarget;
      drag = { dir, target, id: e.pointerId, x: e.clientX, y: e.clientY,
        start: root.getBoundingClientRect(), bounds: bounds(), box: null };
      target.setPointerCapture(e.pointerId);
    }
    function move(e) {
      if (!drag || drag.id !== e.pointerId) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.box && Math.hypot(dx, dy) < 4) return;
      drag.box = adjust(drag.start, drag.bounds, drag.dir, dx, dy);
      root.dataset.windowGesture = drag.dir;
      draw(drag.box);
    }
    function finish(e) {
      if (!drag || drag.id !== e.pointerId) return;
      if (e.type === 'pointerup') move(e);
      const end = drag;
      drag = null;
      delete root.dataset.windowGesture;
      if (!end.box) return;
      if (e.type !== 'pointerup') { applyPreference(); return; }
      remember(end.box, end.bounds);
      if (end.dir === 'move') {
        suppressedClick = true;
        setTimeout(() => { suppressedClick = false; }, 0);
      }
    }

    function keys(e, dir) {
      if (root.dataset.open !== 'true' || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === 'Home') { e.preventDefault(); e.stopPropagation(); restore(); return; }
      const delta = { ArrowLeft: [-1,0], ArrowRight: [1,0], ArrowUp: [0,-1], ArrowDown: [0,1] }[e.key];
      if (!delta) return;
      e.preventDefault(); e.stopPropagation();
      const step = e.shiftKey ? 32 : 12;
      const b = bounds();
      const box = adjust(root.getBoundingClientRect(), b, dir, delta[0] * step, delta[1] * step);
      draw(box); remember(box, b);
    }

    header.addEventListener('pointerdown', e => begin(e, 'move'));
    header.addEventListener('keydown', e => keys(e, 'move'));
    header.addEventListener('click', e => {
      if (suppressedClick) { e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);
    for (const dir of ['n','s','e','w','nw','ne','sw','se']) {
      const grip = document.createElement(dir === 'nw' ? 'button' : 'span');
      grip.dataset.resize = dir;
      if (dir === 'nw') {
        grip.type = 'button';
        grip.setAttribute('aria-label','调整聊天窗口大小。用方向键移动左上角，Home 键还原');
        grip.addEventListener('keydown', e => keys(e, dir));
        grip.addEventListener('click', e => { if (e.detail === 0) toggleSize(); });
      } else grip.setAttribute('aria-hidden', 'true');
      grip.title = '拖动调整窗口大小';
      grip.addEventListener('pointerdown', e => begin(e, dir));
      root.append(grip);
    }
    root.addEventListener('pointermove', move);
    for (const type of ['pointerup','pointercancel','lostpointercapture']) root.addEventListener(type, finish);
    function onViewportChange() { if (!drag) applyPreference(); }
    window.addEventListener('resize', onViewportChange);
    window.visualViewport?.addEventListener('resize', onViewportChange);
    window.visualViewport?.addEventListener('scroll', onViewportChange);
    new ResizeObserver(() => {
      if (root.dataset.open !== 'true' && preference) applyPreference();
    }).observe(header);
    window.addEventListener('hainan:companion-toggle', () => {
      header.title = root.dataset.open === 'true' ? '拖动标题可移动窗口，点一下收起。键盘用方向键移动，Home 键还原' : '打开关税小助手';
      applyPreference();
    });
    applyPreference();
  }
  return { mount };
})();
