// Save the window layout independently of the current order and its conversation.
window.HainanCompanionWindow = (() => {
  'use strict';
  const key = 'hainan.tariff-window.layout.v1';
  const clamp = (n, low, high) => Math.max(low, Math.min(n, high));
  function readLayout() {
    try {
      const v = JSON.parse(localStorage.getItem(key));
      if (v && [v.x, v.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1) &&
          ((v.width === undefined && v.height === undefined) ||
           [v.width, v.height].every(n => Number.isFinite(n) && n > 0))) return v;
    } catch { /* Storage may be unavailable. */ }
    return null;
  }

  // 专业台默认展开时给下拉菜单、金额预览和表单留出可点击的工作区。
  // 手动移动、放大和弹窗仍沿用原有浮窗逻辑，不记住临时分栏尺寸。
  function fitDesk(root){
    const desk=document.querySelector('body.wb-detail > .shell');
    if(!desk)return;
    const body=document.body;
    // 成本表靠近右下角时，收起的助手停在表标题旁，不盖数字或改变表格位置。
    let frame;
    function dockAtHeading(){
      frame=null;
      const table=root.parentElement===body && root.dataset.open!=='true' &&
        !root.hasAttribute('data-window-positioned') && !root.querySelector('.companion-invitation:not([hidden])') &&
        desk.querySelector('#liveRoutes .cost-breakdown');
      const box=table&&table.getBoundingClientRect();
      const heading=table&&table.previousElementSibling?.querySelector('h2')?.getBoundingClientRect();
      if(!heading||heading.top<20||box.top>innerHeight||box.bottom<innerHeight-135){
        delete root.dataset.costDock;
        return;
      }
      root.style.setProperty('--tc-cost-top',Math.round(heading.top+heading.height/2-22)+'px');
      root.style.setProperty('--tc-cost-end',Math.max(10,innerWidth-box.right)+'px');
      root.dataset.costDock=box.right-heading.right>152?'label':'icon';
    }
    function scheduleDock(){
      if(!frame)frame=requestAnimationFrame(dockAtHeading);
    }
    window.addEventListener('scroll',scheduleDock,{passive:true});
    new ResizeObserver(scheduleDock).observe(desk);
    function costPreview(){
      const result=desk.querySelector('[data-cost-result]:not(:empty)');
      if(!result?.getClientRects().length)return;
      const box=result.getBoundingClientRect();
      if(box.bottom>0 && box.top<innerHeight)return result;
    }
    function revealPreview(result){
      if(!result?.isConnected || root.parentElement!==body || root.hasAttribute('data-window-positioned'))return;
      const action=result.querySelector('[data-cost-apply]')||result;
      const area=body.dataset.deskAssistant==='stack'?desk.clientHeight:innerHeight;
      const focus=result.offsetHeight<area-24?result:action;
      const box=focus.getBoundingClientRect();
      if(box.top<8 || box.bottom>area-8)focus.scrollIntoView({block:'center',behavior:'instant'});
      const hint=root.querySelector('.companion-invitation:not([hidden])');
      if(hint && !body.dataset.deskAssistant){
        const button=action.getBoundingClientRect(),card=root.getBoundingClientRect();
        if(button.right>card.left && button.bottom>card.top && button.top<card.bottom && button.top>card.height+20){
          root.dataset.invitationTop='true';
        }
      }
    }
    desk.addEventListener('click',e=>{
      if(e.target.closest('[data-cost-preview],[data-cost-side]')){
        requestAnimationFrame(()=>revealPreview(desk.querySelector('[data-cost-result]:not(:empty)')));
      }
    });
    function position(){
      scheduleDock();
      const active=root.parentElement===body && root.dataset.open==='true' && !root.hasAttribute('data-window-positioned');
      const next=active?(innerWidth>=1160?'side':'stack'):'';
      const previous=body.dataset.deskAssistant||'';
      if(next===previous)return;
      const preview=costPreview();
      const offset=previous==='stack'?desk.scrollTop:scrollY;
      if(next)body.dataset.deskAssistant=next;
      else delete body.dataset.deskAssistant;
      if(next==='stack'){
        window.scrollTo({top:0,behavior:'instant'});
        desk.scrollTop=offset;
      }else if(previous==='stack')window.scrollTo({top:offset,behavior:'instant'});
      revealPreview(preview);
    }
    window.addEventListener('hainan:companion-toggle',position);
    window.addEventListener('resize',position);
    window.addEventListener('hashchange',()=>{if(body.dataset.deskAssistant==='stack')desk.scrollTop=0;});
    const changes=new MutationObserver(position);
    changes.observe(root,{attributes:true,subtree:true,attributeFilter:['data-window-positioned','hidden']});
    changes.observe(body,{childList:true});
    position();
  }
  function mount(root, header) {
    let preference = readLayout(), drag, suppressedClick = false, headerTap = false;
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

    function draw(box, sized = true) {
      for (const [k, v] of Object.entries(box)) root.style.setProperty('--cw-' + k, v + 'px');
      root.dataset.windowPositioned = 'true';
      if (sized) root.dataset.windowSized = 'true'; else delete root.dataset.windowSized;
      root.toggleAttribute('data-window-short', sized && box.height < 320);
      labelControl(true);
    }

    function applyPreference() {
      if (!preference) {
        delete root.dataset.windowSized;
        delete root.dataset.windowPositioned;
        root.removeAttribute('data-window-short');
        labelControl(false);
        return;
      }
      const b = bounds();
      root.style.setProperty('--cw-max-width', b.width + 'px');
      root.style.setProperty('--cw-max-height', b.height + 'px');
      const sized = root.dataset.open === 'true' && preference.width !== undefined;
      if (!sized) delete root.dataset.windowSized;
      const natural = root.getBoundingClientRect();
      const width = sized ? clamp(preference.width, b.minWidth, b.width) : Math.min(natural.width, b.width);
      const height = sized ? clamp(preference.height, b.minHeight, b.height) : Math.min(natural.height, b.height);
      draw({width, height, left:b.left + preference.x * (b.width - width),
        top:b.top + preference.y * (b.height - height)}, sized);
    }

    function remember(box, b, dock = false) {
      const fraction = (value, space, fallback) => space > 0.5 ? clamp(value / space, 0, 1) : fallback;
      preference = { width: dock ? preference?.width : box.width, height: dock ? preference?.height : box.height,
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
      if (dir === 'dock') return {width:start.width, height:start.height,
        left:clamp(start.left + dx, b.left, b.right - start.width),
        top:clamp(start.top + dy, b.top, b.bottom - start.height)};
      if (dir === 'move') return fit(b, start.width, start.height, start.left + dx, start.top + dy);
      let { left, top, right, bottom } = start;
      if (dir.includes('w')) left = clamp(left + dx, b.left, right - b.minWidth);
      if (dir.includes('e')) right = clamp(right + dx, left + b.minWidth, b.right);
      if (dir.includes('n')) top = clamp(top + dy, b.top, bottom - b.minHeight);
      if (dir.includes('s')) bottom = clamp(bottom + dy, top + b.minHeight, b.bottom);
      return fit(b, right - left, bottom - top, left, top);
    }

    function begin(e, dir) {
      if (drag || !e.isPrimary || e.button !== 0) return;
      suppressedClick = false;
      headerTap = false;
      const target = e.currentTarget;
      drag = { dir, target, id: e.pointerId, x: e.clientX, y: e.clientY,
        start: root.getBoundingClientRect(), bounds: bounds(), box: null };
    }
    function move(e) {
      if (!drag || drag.id !== e.pointerId) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.box && Math.hypot(dx, dy) < (e.pointerType === 'touch' ? 8 : 4)) return;
      // Touch retains implicit capture on the element that was tapped. Moving
      // capture to its parent on pointerdown can suppress the native click.
      if (!drag.box && e.type === 'pointermove' && e.pointerType !== 'touch') drag.target.setPointerCapture(e.pointerId);
      drag.box = adjust(drag.start, drag.bounds, drag.dir, dx, dy);
      root.dataset.windowGesture = drag.dir;
      draw(drag.box, drag.dir !== 'dock');
    }
    function finish(e) {
      if (!drag || drag.id !== e.pointerId) return;
      if (e.type === 'pointerup') move(e);
      const end = drag;
      drag = null;
      delete root.dataset.windowGesture;
      if (!end.box) {
        if (e.type === 'pointerup' && e.pointerType === 'touch' && end.target === header &&
            header.contains(document.elementFromPoint(e.clientX, e.clientY))) {
          headerTap = true;
        }
        return;
      }
      if (e.type !== 'pointerup') { applyPreference(); return; }
      remember(end.box, end.bounds, end.dir === 'dock');
      suppressedClick = end.dir === 'move' || end.dir === 'dock';
    }

    function keys(e, dir) {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === 'Home') { e.preventDefault(); e.stopPropagation(); restore(); return; }
      const delta = { ArrowLeft: [-1,0], ArrowRight: [1,0], ArrowUp: [0,-1], ArrowDown: [0,1] }[e.key];
      if (!delta) return;
      e.preventDefault(); e.stopPropagation();
      const step = e.shiftKey ? 32 : 12;
      const b = bounds();
      const box = adjust(root.getBoundingClientRect(), b, dir, delta[0] * step, delta[1] * step);
      draw(box, dir !== 'dock'); remember(box, b, dir === 'dock');
    }

    const moveMode = () => root.dataset.open === 'true' ? 'move' : 'dock';
    header.addEventListener('pointerdown', e => begin(e, moveMode()));
    // 先取消这次触摸的兼容点击，再改变布局。提前展开可能让同一次点击落在草稿的发送键上。
    // 拖动后紧接的一次点按仍可激活。无法取消时只交给浏览器的原生点击。
    header.addEventListener('touchend', e => {
      if (!headerTap) return;
      headerTap = false;
      if (!e.cancelable || e.defaultPrevented || e.touches.length) return;
      e.preventDefault();
      if (e.defaultPrevented) header.click();
    }, {passive: false});
    header.addEventListener('keydown', e => keys(e, moveMode()));
    header.addEventListener('click', e => {
      if (suppressedClick && e.detail !== 0) { suppressedClick = false; e.preventDefault(); e.stopImmediatePropagation(); }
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
    window.addEventListener('pointermove', move);
    for (const type of ['pointerup','pointercancel','lostpointercapture']) window.addEventListener(type, finish);
    function onViewportChange() { if (!drag) applyPreference(); }
    window.addEventListener('resize', onViewportChange);
    window.visualViewport?.addEventListener('resize', onViewportChange);
    window.visualViewport?.addEventListener('scroll', onViewportChange);
    new ResizeObserver(() => {
      if (!drag && preference && !root.hasAttribute('data-window-sized')) applyPreference();
    }).observe(root);
    function onToggle() {
      header.title = (root.dataset.open === 'true' ? '点一下收起' : '点一下打开') + '，拖动可移动。键盘用方向键移动，Home 键还原';
      applyPreference();
    }
    window.addEventListener('hainan:companion-toggle', onToggle);
    onToggle();
    fitDesk(root);
  }
  return { mount };
})();
