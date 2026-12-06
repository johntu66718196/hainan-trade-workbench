/* The original six-shot film, composed live for the available screen. The player owns time and sound. */
(() => {
  'use strict';
  const scape = (() => {
    const artWidth = 1000;
    const artHeight = artWidth * 941 / 1672;
    const scriptBase = document.currentScript?.src || document.baseURI;
    const shots = [
      {start: 0, scene: 'port', focus: .80, zoom: .115, page: 0},
      {start: 3.30, scene: 'cargo', focus: .83, zoom: .055, page: 2},
      {start: 6.55, scene: 'arcade', focus: .89, zoom: .095, page: 4},
      {start: 9.65, scene: 'launch', focus: .80, zoom: .12, page: 6},
      {start: 13.45, scene: 'earth', focus: .79, zoom: .075, page: 8},
      {start: 17.55, scene: 'port', focus: .80, zoom: .055, page: 0}
    ];
    const images = new Map();
    let launchPainter = null;
    const dissolve = .32;
    const clamp = value => Math.max(0, Math.min(1, value));
    const ease = value => value * value * (3 - 2 * value);
    const source = name => new URL(name + '.webp', scriptBase).href;
    let root = null, observer = null, layers = [], time = 0, lastFrame = -1;
    let width = 0, height = 0, density = 1;

    function load(scene) {
      if (images.has(scene)) return;
      const image = new Image();
      image.decoding = 'async';
      images.set(scene, image);
      image.onload = () => {
        if (scene === 'launch') prepareLaunch();
        if (root) paint();
      };
      image.onerror = () => images.delete(scene);
      image.src = source(scene);
    }

    function prepareLaunch() {
      const image=images.get('launch');
      const painter=window.VoyageLaunchMotion;
      if (painter && image?.naturalWidth && launchPainter !== painter) {
        painter.prepare(image);
        launchPainter=painter;
      }
      return launchPainter;
    }

    // Successive lanes move in opposing directions, with the closest hulls
    // passing considerably faster than the ships against the distant quay.
    const fleet = [
      {x: .33, lane: .08, size: 25, speed: .005, heading: 1},
      {x: .73, lane: .15, size: 33, speed: .009, heading: -1},
      {x: .43, lane: .23, size: 48, speed: .012, heading: 1},
      {x: .89, lane: .37, size: 64, speed: .016, heading: -1},
      {x: .39, lane: .55, size: 80, speed: .016, heading: -1},
      {x: .62, lane: .63, size: 94, speed: .022, heading: 1},
      {x: .94, lane: .88, size: 144, speed: .037, heading: -1}
    ];
    const hull = new Path2D('M-22 -5 L15 -5 L23 -7 L20 -2 L16 0 L-17 0Z');
    const wake = new Path2D('M-16 0 Q-33 1 -40 2 L-28 2 L-49 4 Q-29 3 -16 1Z');
    function port(c, t) {
      for (const vessel of fleet) {
        const {lane, size, heading} = vessel;
        const x = ((vessel.x + t * vessel.speed * heading + 1.12) % 1.12 - .06) * artWidth;
        const y = artHeight * (.719 + .273 * lane) + .4 * Math.sin(t + lane * 13);
        c.save();
        c.translate(x, y);
        c.scale(heading * size / 43, size / 43);
        c.fillStyle = 'rgba(225,219,188,.75)'; c.fill(wake);
        c.fillStyle = 'rgba(27,73,76,.30)';
        c.beginPath();c.ellipse(0,1.05,18,.9,0,0,Math.PI*2);c.fill();
        c.fillStyle = '#eee1bd'; c.fillRect(-16, -12, 8, 8);
        c.fillStyle = '#456367'; c.fillRect(-14, -10, 4, 2);
        c.fillStyle = '#ae684d'; c.fillRect(-6, -8, 7, 4);
        c.fillStyle = '#ba805d'; c.fillRect(2, -9, 7, 5);
        c.fillStyle = '#607f79'; c.fillRect(9.6,-7.7,5,4.1);
        if (size >= 64) {
          c.fillStyle = '#c59568'; c.fillRect(-4.1,-11.5,5.8,3.4);
          c.fillStyle = '#748e85'; c.fillRect(2,-12.4,5.8,3.4);
          c.fillStyle = '#486667'; c.fillRect(-13.2,-14.9,1.1,3.5);
          c.fillStyle = 'rgba(234,204,151,.58)';
          for (let rib=-5;rib<14;rib+=2.5)c.fillRect(rib,-7.3,.28,2.7);
        }
        c.fillStyle = '#28494d'; c.fill(hull);
        c.restore();
      }
    }

    function cargo(c, local, length) {
      const atlas = images.get('opening-cargo-atlas');
      if (!atlas?.naturalWidth) return;
      const p = clamp(local / length);
      const lift = ease(clamp((p - .035) / .33));
      const carry = ease(clamp((p - .28) / .42));
      const settle = ease(clamp((p - .65) / .29));
      const dx = -258 * carry + 6 * Math.sin(Math.PI * carry);
      const dy = -156 * lift + 345 * settle;
      c.save();
      c.scale(artWidth / 1672, artWidth / 1672);
      c.drawImage(atlas,0,0,390,673,1103,0,390,673);
      const shadowScale = 1 - .22 * lift * (1 - settle);
      c.save();
      c.translate(1293 + dx,600 + .69 * dy);
      c.scale(shadowScale,shadowScale);
      c.globalAlpha = .94 - .26 * lift * (1 - settle);
      c.drawImage(atlas,390,350,369,140,-187,-71,369,140);
      c.restore();
      c.strokeStyle='#21595c'; c.lineWidth=4;
      for (const [x,y] of [[1236,281],[1382,237]]) {
        c.beginPath();c.moveTo(x + dx * .95, -1100);c.lineTo(x + dx,y + dy + 1);c.stroke();
      }
      c.drawImage(atlas,390,0,390,347,1103 + dx,228 + dy,390,347);
      c.restore();
    }

    function walker(c,x,y,scale,t,direction,coat) {
      const stride = Math.sin(t * 6.8);
      c.save();
      c.translate(x,y);
      c.scale(scale * direction,scale);
      c.fillStyle = 'rgba(44,81,67,.23)';
      c.beginPath();c.ellipse(-10,1,16,1.7,-.09,0,2*Math.PI);c.fill();
      c.translate(0,-Math.abs(stride)*.65);
      c.lineCap='round'; c.lineJoin='round';
      for(const side of [-1,1]) {
        c.strokeStyle=side<0?'#3e6057':'#274d4c';c.lineWidth=2.8;
        c.beginPath();c.moveTo(0,-13);
        c.lineTo(1.4+side*stride*3.4,-6);c.lineTo(side*stride*6.3,0);c.stroke();
      }
      c.fillStyle=coat;
      c.beginPath();c.moveTo(-2.4,-24);c.quadraticCurveTo(1.5,-27,3.8,-21);
      c.lineTo(4.3,-12);c.lineTo(-4,-12.8);c.closePath();c.fill();
      c.strokeStyle=coat;c.lineWidth=2.7;
      c.beginPath();c.moveTo(1.1,-22);c.lineTo(3-stride*3,-16.8);c.lineTo(4-stride*4.4,-14.8);c.stroke();
      c.fillStyle='#36514a';c.beginPath();c.arc(.8,-28,3.2,0,Math.PI*2);c.fill();
      c.restore();
    }

    function arcade(c,local,length) {
      const p=clamp(local/length);
      window.VoyageSceneMotion?.draw(c,{scene:'arcade',page:4,time:local*2.1+3,width:artWidth,height:artHeight,reduced:false});
      // The smaller silhouettes in the original walk behind the columns. This
      // pair walks along the sunlit front apron, casting a second depth of shadow.
      const a=620+178*p, b=896-141*p;
      walker(c,a,452+(a-620)*.084,1.53,local+.43,1,'#51766a');
      walker(c,b,474+(b-750)*.09,1.31,local+.97,-1,'#aa694d');
    }

    function rocket(c,local,length) {
      const p=clamp(local/length);
      // Retiming the original separated coastal silhouettes and exhaust gives
      // the launch a complete ignition and ascent in this short cut.
      const burn = clamp((p-.08)/.92)*16.4;
      const painter=prepareLaunch();
      if (painter) painter.draw(c,burn,6,false);
      else {
        const coast=images.get('launch');
        const cutY=coast.naturalHeight*.76;
        c.drawImage(coast,0,0,540,cutY,artWidth*.43,0,artWidth*.57,artHeight*.76);
      }
      const rise=14*burn+1.6*burn*burn;
      const nozzle=(740-rise)*artWidth/1672;
      const x=(1288+14*ease(clamp((burn-8)/13)))*artWidth/1672;
      const glow=clamp(p/.13);
      const size=1.06-.29*ease(p);
      if (!painter && rise>0) {
        c.fillStyle='#eecba3';c.beginPath();c.moveTo(x-2,nozzle);
        c.lineTo(762,445);c.lineTo(780,445);c.lineTo(x+2,nozzle);c.closePath();c.fill();
      }
      c.save();c.translate(x,nozzle);c.scale(size,size);
      if (glow>0) {
        const flicker=Math.sin(local*34);
        c.fillStyle='#e99b66';c.beginPath();c.moveTo(-6,-1);c.lineTo(-3.2,11);
        c.lineTo(.7,19+6*flicker);c.lineTo(5.9,1);c.closePath();c.fill();
        c.fillStyle='#fff2ce';c.beginPath();c.moveTo(-3.4,-1);c.lineTo(.4,12+3*flicker);
        c.lineTo(3.6,0);c.closePath();c.fill();
      }
      c.fillStyle='#c4c6b3';
      for(const side of [-1,1]) {
        c.save();c.scale(side,1);c.beginPath();c.moveTo(4,-39);c.lineTo(8,-33);
        c.lineTo(8.3,-5);c.lineTo(4.5,-2);c.closePath();c.fill();c.restore();
      }
      c.fillStyle='#f3dfba';c.beginPath();c.moveTo(0,-64);c.quadraticCurveTo(5.5,-56,5.5,-50);
      c.lineTo(5.3,-5);c.lineTo(3.7,-1);c.lineTo(-3.8,-1);c.lineTo(-5.4,-5);
      c.lineTo(-5.4,-50);c.quadraticCurveTo(-5,-57,0,-64);c.fill();
      c.fillStyle='#f7ebd2';c.fillRect(-4.6,-48,2.3,40);
      c.fillStyle='#bd7658';c.fillRect(-5.3,-45,10.6,4.3);c.fillRect(-5.1,-13,10.2,3.3);
      c.fillStyle='#6b797a';c.fillRect(-2.9,-28,1.9,7);
      c.restore();
    }

    function orbit(c,local,length,portrait) {
      const p=ease(clamp(local/length));
      const left=portrait?633:565, right=portrait?790:879;
      const point=u=>[left+(right-left)*u,274-405*u+229*u*u];
      const [x,y]=point(p);
      c.save();
      c.strokeStyle='rgba(241,211,163,.65)';c.lineWidth=1.25;c.setLineDash([2.8,5.2]);
      c.beginPath();c.moveTo(...point(0));for(let i=1;i<=36;i++)c.lineTo(...point(i/36));c.stroke();
      c.setLineDash([]);c.strokeStyle='#f4c793';c.lineWidth=1.85;
      const trail=Math.max(0,p-.53);
      c.beginPath();c.moveTo(...point(trail));
      for(let i=1;i<=24;i++)c.lineTo(...point(trail+(p-trail)*i/24));c.stroke();
      c.translate(x,y);c.rotate(-.67+.44*p);
      const size=1.07+.38*ease(clamp(local/1.15));
      c.scale(size,size);
      const span=19+22*ease(clamp(local/.98));
      c.strokeStyle='#b5b7a2';c.lineWidth=2.15;
      c.beginPath();c.moveTo(-span,0);c.lineTo(span,0);c.stroke();
      for(const sign of [-1,1]) {
        c.save();c.scale(sign,1);
        c.fillStyle='#e3d4aa';c.beginPath();c.moveTo(12,-9);c.lineTo(span+8,-11);
        c.lineTo(span+8,8);c.lineTo(12,10);c.closePath();c.fill();
        c.fillStyle='#54818a';c.beginPath();c.moveTo(13,-7.5);c.lineTo(span+6.6,-9.4);
        c.lineTo(span+6.6,6.5);c.lineTo(13,8.4);c.fill();
        c.strokeStyle='#a1b3a6';c.lineWidth=.75;
        c.beginPath();for(let i=1;i<5;i++){const xx=13+(span-6)*i/5;c.moveTo(xx,-8.2);c.lineTo(xx,7.4);}
        c.moveTo(13,.3);c.lineTo(span+6, -1.2);c.stroke();c.restore();
      }
      c.fillStyle='#a87c61';c.beginPath();c.moveTo(-9,-9);c.lineTo(4,-12);c.lineTo(10,-5);
      c.lineTo(8,8);c.lineTo(-5,11);c.lineTo(-11,4);c.closePath();c.fill();
      c.fillStyle='#e7d7b3';c.beginPath();c.moveTo(-9,-9);c.lineTo(4,-12);c.lineTo(9,-6);
      c.lineTo(-4,-3);c.closePath();c.fill();
      c.fillStyle='#d5c7a1';c.beginPath();c.moveTo(-4,-3);c.lineTo(9,-6);c.lineTo(8,8);c.lineTo(-5,11);c.fill();
      c.strokeStyle='#d8c8a4';c.lineWidth=1.6;c.beginPath();c.moveTo(-2,-9);c.lineTo(-7,-15);c.stroke();
      c.fillStyle='#f1dfb9';c.beginPath();c.moveTo(-15,-15);c.quadraticCurveTo(-5,-8,-2,-21);c.closePath();c.fill();c.restore();
    }

    function draw(layer, shot, index) {
      const image = images.get(shot.scene);
      if (!image?.complete || !image.naturalWidth || !layer.context) return false;
      const c = layer.context;
      const portrait = width <= height;
      const length = (shots[index + 1]?.start || 20) - shot.start;
      const local = Math.max(0, time - shot.start);
      const progress = ease(clamp(local / length));
      const closing = index === shots.length - 1;
      const closeUp = shot.scene === 'arcade' ? .11 : shot.scene === 'cargo' ? .065 : 0;
      const zoom = 1 + closeUp + shot.zoom * (closing ? 1 - progress : progress);
      // Compose portraits for the lower part of the screen, leaving room above the
      // skyline. The upper strip is a continuous extension of the print's sky.
      const top = portrait ? height * (shot.scene === 'earth' || shot.scene === 'launch' ? .34 : .22) : 0;
      const framedHeight = height - top;
      // Keep the full-height artwork and its moving subjects on a panoramic display.
      // The leftmost strip of the plate continues behind the title in the extra width.
      const sceneWidth = Math.min(width, height * 2.06);
      const scale = Math.max(sceneWidth / artWidth, framedHeight / artHeight) * zoom;
      const imageWidth = artWidth * scale, imageHeight = artHeight * scale;
      const slide = shot.scene === 'cargo' ? -.12 * progress :
        shot.scene === 'arcade' ? -.07 + .12 * progress : .016 * progress;
      const x = width - sceneWidth + (sceneWidth - imageWidth) * (shot.focus + (closing ? 0 : slide));
      const y = top + (framedHeight - imageHeight) * .52;
      c.setTransform(density, 0, 0, density, 0, 0);
      if (y > 0) {
        // These screenprints all reserve quiet sky on their left, so the extension
        // never mirrors a roof ornament, a hanging cable or the launch vehicle.
        const skyPixels = Math.min(230,(y + 1) / imageHeight * image.naturalHeight);
        c.save();
        c.translate(0, y + 1);
        c.scale(1, -1);
        c.drawImage(image, 130, 0, 500, skyPixels, 0, 0, width, y + 1);
        c.restore();
      }
      if (x > 0) c.drawImage(image,0,0,2,image.naturalHeight,0,y,x+1,imageHeight);
      c.translate(x, y);
      c.scale(scale, scale);
      c.drawImage(image, 0, 0, artWidth, artHeight);
      if (shot.scene === 'port') port(c, closing ? local+4 : local);
      if (shot.scene === 'cargo') cargo(c,local,length);
      if (shot.scene === 'arcade') arcade(c,local,length);
      if (shot.scene === 'launch') rocket(c,local,length);
      if (shot.scene === 'earth') orbit(c,local,length,portrait);
      return true;
    }

    function paint() {
      if (!root || !width || !height) return;
      let index = shots.length - 1;
      while (index && time < shots[index].start) index--;
      // If a plate is still arriving, continue showing the last decoded scene.
      while (index && !images.get(shots[index].scene)?.naturalWidth) index--;
      const incoming = layers[index % 2], previous = layers[1 - index % 2];
      if (!draw(incoming, shots[index], index)) return;
      const mix = index ? ease(clamp((time - shots[index].start) / dissolve)) : 1;
      if (mix < 1 && draw(previous, shots[index - 1], index - 1)) {
        previous.canvas.style.zIndex = '0';
        previous.canvas.style.opacity = '1';
        incoming.canvas.style.opacity = String(mix);
      } else {
        previous.canvas.style.opacity = '0';
        incoming.canvas.style.opacity = '1';
      }
      incoming.canvas.style.zIndex = '1';
    }

    function resize() {
      if (!root) return;
      width = root.clientWidth;
      height = root.clientHeight;
      if (!width || !height) return;
      density = Math.min(window.devicePixelRatio || 1, 1.5, 1920 / width, 1440 / height);
      for (const {canvas} of layers) {
        canvas.width = Math.round(width * density);
        canvas.height = Math.round(height * density);
      }
      paint();
    }

    function destroy() {
      observer?.disconnect();
      observer = null;
      window.removeEventListener('resize', resize);
      root?.remove();
      root = null;
      layers = [];
      lastFrame = -1;
      width = height = time = 0;
    }

    function mount(host) {
      destroy();
      if (!host) return;
      root = document.createElement('div');
      root.setAttribute('aria-hidden', 'true');
      root.style.cssText = 'position:absolute;inset:0;overflow:hidden;isolation:isolate;pointer-events:none;background:#b2c4c6 center/cover no-repeat';
      root.style.backgroundImage = 'url("' + source('port') + '")';
      host.append(root);
      layers = [0, 1].map(() => {
        const canvas = document.createElement('canvas');
        canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;opacity:0';
        root.append(canvas);
        return {canvas, context: canvas.getContext('2d', {alpha: false})};
      });
      for (const {scene} of shots) load(scene);
      load('opening-cargo-atlas');
      resize();
      if (window.ResizeObserver) {
        observer = new ResizeObserver(resize);
        observer.observe(root);
      } else {
        window.addEventListener('resize', resize);
      }
    }

    function update(seconds) {
      if (!root || !Number.isFinite(seconds)) return;
      time = Math.max(0, Math.min(20, seconds));
      const frame = Math.round(time * 30);
      if (frame === lastFrame) return;
      lastFrame = frame;
      paint();
    }

    return { mount, update, destroy };
  })();

  const shots = [
    {
      start: 0, label: '海南加工内销', step: '从订单出发',
      copy: '<h2>船到海南，<em>这单能免关税吗？</em></h2><p class="en-note">找订单、比路线，算清这批货能多留多少钱。</p>'
    },
    {
      start: 3.30, label: '五轴联动加工中心 · 模拟订单', step: '核对进口料件', light: true,
      copy: '<h2>零部件进港，<em>到岸 120 万元。</em></h2><p class="en-note">录入电主轴和数控系统的整批到岸价。</p>'
    },
    {
      start: 6.55, label: '境内加工与内销', step: '核对料件与售价', light: true,
      copy: '<h2>海南装调，<em>苏州收货。</em></h2>' +
        '<dl class="en-prices"><div><dt>境内床身等料件</dt><dd>30 <small>万元</small></dd></div>' +
        '<div><dt>整批不含税目标价</dt><dd>219 <small>万元</small></dd></div></dl>'
    },
    {
      start: 9.65, label: '本批加工增值率', step: '核对享惠条件',
      copy: '<h2 class="en-figure">46<span>%</span></h2><div class="en-scale"><b></b><i>30% 门槛</i></div>' +
        '<p class="en-note">比例达标，再核对备案、工序等六项条件。</p>'
    },
    {
      start: 13.45, label: '同一海南工厂，若享惠预计多留', step: '生成测算报告',
      copy: '<h2 class="en-figure">48,000<span>元</span></h2><p class="en-note">少缴关税 6 万元，扣除新增费用 1.2 万元。</p>' +
        '<p class="en-follow">按 5% 示例税率测算，申报前须取得海关确认。</p>'
    },
    {
      start: 17.55, label: '海南税贸工作台', step: '进入工作台',
      copy: '<h2>轮到<em>你的订单了。</em></h2><p class="en-note">写下货物、加工地和销售去向。</p>'
    }
  ];

  const duration = 20;
  const clamp = value => Math.max(0, Math.min(1, value));
  function ease(value) {
    const t = clamp(value);
    return t * t * (3 - 2 * t);
  }

  let state;
  function mount(host) {
    if (state) destroy();
    if (!host) return;
    host.classList.add('opening-adaptive-stage');
    host.innerHTML = '<div class="en-world"></div><div class="en-shade"></div><div class="en-paper"></div>' +
      '<header class="en-brand"><span class="en-mark"></span><div><strong>海南税贸</strong><small lang="en">HAINAN TRADE DESK</small></div></header>' +
      '<div class="en-captions">' + shots.map(shot =>
        '<section class="en-shot"><p class="en-label">' + shot.label + '</p>' + shot.copy + '</section>').join('') + '</div>' +
      '<figure class="en-proof"><img src="opening-order-proof.webp" alt="" width="1068" height="558"></figure>' +
      '<div class="en-foot"><div class="en-footline"><span>开场演示<i></i><b></b></span><time></time></div>' +
      '<div class="en-track"><div class="en-fill"></div>' + shots.slice(1).map(shot =>
        '<i style="left:' + (100 * shot.start / duration) + '%"></i>').join('') + '</div></div>';

    const logo = document.querySelector('.ship-identity svg')?.cloneNode(true);
    if (logo) host.querySelector('.en-mark').append(logo);
    else host.querySelector('.en-mark').innerHTML = '<img src="favicon.svg" alt="">';

    state = {
      host, sections: [...host.querySelectorAll('.en-shot')],
      light: host.querySelector('.en-paper'), proof: host.querySelector('.en-proof'),
      scale: host.querySelector('.en-scale b'), fill: host.querySelector('.en-fill'),
      step: host.querySelector('.en-footline b'), time: host.querySelector('time'), lastShot: -1, lastSecond: -1
    };
    scape.mount(host.querySelector('.en-world'));
    update(0);
  }

  function update(seconds) {
    if (!state || !Number.isFinite(seconds)) return;
    const t = Math.max(0, Math.min(duration, seconds));
    let i = shots.length - 1;
    while (i && t < shots[i].start) i--;
    const shot = shots[i];
    const age = t - shot.start;
    const untilNext = i + 1 < shots.length ? shots[i + 1].start - t : Infinity;
    const enter = i ? ease(age / .46) : 1;
    const leave = ease(untilNext / .22);
    if (state.lastShot !== i) {
      state.sections.forEach((el, n) => { el.hidden = n !== i; });
      state.step.textContent = shot.step;
      state.host.dataset.openingScene = String(i);
      state.lastShot = i;
    }
    const light = shot.light ? 1 : 0;
    const lastLight = shots[Math.max(0, i - 1)].light ? 1 : 0;
    state.light.style.opacity = String(lastLight + (light - lastLight) * ease(age / .48));
    const active = state.sections[i];
    // Lift the last titles before the harbor dissolves into the live homepage.
    const titleEnd = 1 - ease((t - 18.56) / .44);
    active.style.opacity = String(enter * leave * titleEnd);
    if (i === 5) state.host.style.setProperty('--en-close-titles', String(1 - ease((t - 18.55) / .43)));
    active.style.transform = 'translateY(' + (11 * (1 - enter) - 4 * (1 - leave)).toFixed(2) + 'px)';
    if (i === 3) state.scale.style.transform = 'scaleX(' + (.92 * ease((age - .1) / 1.03)).toFixed(4) + ')';
    const proof = i === 4 ? ease((age - .40) / .55) * leave : 0;
    state.proof.style.opacity = String(proof);
    state.proof.style.transform = 'translateY(' + (14 * (1 - proof)).toFixed(1) + 'px) rotate(-2deg)';
    state.fill.style.transform = 'scaleX(' + (t / duration).toFixed(5) + ')';
    const second = Math.floor(t);
    if (state.lastSecond !== second) {
      state.time.textContent = '00:' + String(second).padStart(2, '0') + ' / 00:20';
      state.lastSecond = second;
    }
    scape.update(t);
  }

  function destroy() {
    scape.destroy();
    if (state) {
      state.host.replaceChildren();
      state.host.classList.remove('opening-adaptive-stage');
      delete state.host.dataset.openingScene;
      state.host.style.removeProperty('--en-close-titles');
      state = null;
    }
  }

  window.HainanOpeningAdaptive = {mount, update, destroy};
})();
