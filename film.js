// Old professional-book bookmarks still open their corresponding tool.
function openBookmarkedDesk() {
  if (/^#(?:calc|routes|orders|ai|policy|world)$/.test(location.hash)) {
    location.replace('desk.html' + location.search + location.hash);
  }
}
window.addEventListener('hashchange', openBookmarkedDesk);
openBookmarkedDesk();

(() => {
  'use strict';
  const scenes = [
    'port', 'port', 'cargo', 'shore', 'arcade', 'city',
    'city', 'arcade', 'city', 'arcade', 'port', 'city',
    'launch', 'ascent', 'earth'
  ];
  const images = new Map();
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let stage, plates, livePlate = -1, active = -1, serial = 0;
  let cueTimer;


  // A single ship is printed in the harbor artwork. The remaining eleven enter in depth order.
  const fleetPlan = [
    // silhouette, entry position, lane depth, length / width, bow, entry time in seconds
    ['cargo',     .53,.08,.040, 1,.55],
    ['tanker',    .84,.10,.045,-1,.95],
    ['liner',     .61,.18,.049, 1,1.35],
    ['cargo',     .32,.28,.059, 1,1.70],
    ['container', .75,.31,.067,-1,2.00],
    ['tug',       .93,.35,.046,-1,2.30],
    ['tanker',    .53,.46,.077, 1,2.65],
    ['liner',     .28,.61,.084, 1,3.00],
    ['cargo',     .79,.65,.099,-1,3.30],
    ['tug',       .65,.76,.070, 1,3.65],
    ['container', .44,.89,.136, 1,4.05]
  ];
  const stillTime = 6.4;
  const frameInterval = 1000 / 24;
  const pauseKey = 'hainan-voyage-motion-paused';
  const layers = new WeakMap();
  const sceneTimes = new Map();
  let currentLayer, displayedPage = -1, elapsed = 0, printedGrain;
  let frame = 0, lastTick = null, lastPaint = null, paused = false;
  try { paused = localStorage.getItem(pauseKey) === 'true'; } catch {}

  function polygon(c, color, points) {
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(points[0],points[1]);
    for (let i=2;i<points.length;i+=2) c.lineTo(points[i],points[i+1]);
    c.closePath(); c.fill();
  }

  function paperGrain(c) {
    if (printedGrain) return printedGrain;
    const tile = document.createElement('canvas');
    tile.width = 53; tile.height = 31;
    const grain = tile.getContext('2d');
    let seed = 2641;
    for (let i=0;i<220;i++) {
      seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
      const x = seed % 53, y = (seed >>> 12) % 31;
      grain.fillStyle = i%3 ? 'rgba(244,225,174,.18)' : 'rgba(8,52,61,.20)';
      grain.fillRect(x,y,1,.7);
    }
    printedGrain = c.createPattern(tile,'repeat');
    return printedGrain;
  }

  function drawVessel(c,type,length,bow,variant,near,phase) {
    c.scale(bow*length/100,length/100);
    const hull = ['#153d44','#27494b','#254650'][variant%3];
    const cargo = ['#b76546','#c78458','#728b85'];
    const cream = '#e8d8ad', teal = '#456a69';
    // Broken paper-colored cuts form a wake behind the stern and an ink reflection under the hull.
    if (near>.24) {
      const foam = 5 * Math.sin(phase);
      polygon(c,'rgba(224,218,177,.56)',[-32,1,-85+foam,4,-96+foam,3,-71,.8]);
      polygon(c,'rgba(190,209,180,.49)',[-49,3,-70,6,-98-foam,7,-76,4]);
      polygon(c,'rgba(236,229,201,.64)',[40,1,51,-1.5,59,1,51,.2,42,2]);
    }
    polygon(c,'rgba(31,70,77,.21)',[-38,2,45,2,32,5,-21,4]);
    if (type==='tug') {
      polygon(c,'#ba7951',[-44,-9,46,-11,40,-5,-41,-4]);
      c.fillStyle = cream; c.fillRect(-15,-24,32,15); c.fillRect(-9,-31,22,8);
      c.fillStyle = teal; c.fillRect(-5,-28,13,3.2);
      c.fillStyle = '#ad6443'; c.fillRect(-24,-28,7,18);
    } else if(type==='liner') {
      polygon(c,cream,[-41,-11,-32,-22,28,-22,39,-13,46,-11]);
      c.fillStyle=teal; c.fillRect(-28,-19,51,2.8);
      c.fillStyle=cream; c.fillRect(-12,-26,30,5);
      c.fillStyle='#ae6847'; c.fillRect(-19,-30,6,9);
    } else {
      c.fillStyle=cream; c.fillRect(-37,-23,17,13); c.fillRect(-34,-28,14,6);
      c.fillStyle=teal; c.fillRect(-31,-26,9,2.1);
      c.fillStyle='#9c5c42'; c.fillRect(-42,-22,4.5,11);
      if(type==='container') {
        for(let k=0;k<5;k++) {
          c.fillStyle=cargo[(k+variant)%3];c.fillRect(-16+k*10,-18,9.6,7);
          if(k>0 && k<4) { c.fillStyle=cargo[(k+variant+1)%3]; c.fillRect(-16+k*10,-24,9.6,5.5); }
        }
      } else if(type==='tanker') {
        c.fillStyle='#b97350'; c.fillRect(-17,-13,51,3);
        for(const x of [-10,5,20]) {c.fillStyle=cream;c.fillRect(x,-16,7,4);}
      } else {
        c.fillStyle='#9c694e'; c.fillRect(-14,-15,43,4);
        for(const x of [-6,20]) {
          c.fillStyle=teal; c.fillRect(x,-27,1.6,16);
          polygon(c,teal,[x,-27,x+12,-19,x+12,-18,x,-25]);
        }
      }
    }
    const silhouette=[-49,-12,39,-12,50,-16,43,-4,37,0,-36,0,-46,-3];
    polygon(c,hull,silhouette);
    polygon(c,paperGrain(c),silhouette);
    polygon(c,'#b0704c',[-43,-3,43,-4,37,0,-36,0]);
  }

  // Broad, broken marks follow the screenprinted sea without brightening the reading area.
  function seaMarks(c, width, top, depth, time) {
    for (let i = 0; i < 29; i++) {
      const lane = ((i * 47) % 97) / 100;
      const phase = time * (.45 + lane * .19) + i * 1.77;
      const x = ((i * .381966 + time * .0024) % 1.08 - .04) * width;
      const y = top + depth * (.06 + lane * .92) + Math.sin(phase) * 1.4;
      const length = (3 + width * .008) * (.75 + lane) * (1 + Math.sin(phase) * .29);
      c.globalAlpha = (.13 + lane * .09) * (.66 + .32 * Math.cos(phase));
      polygon(c, '#f6ead1', [x - length,y, x + length * .1,y - 1, x + length,y, x - length * .17,y + .8]);
    }
    c.globalAlpha = 1;
  }

  function drawGulls(c, width, height, time) {
    const span = 1.22;
    for (let i = 0; i < 3; i++) {
      const travel = (.67 + (i % 2) * .032 + time * .008) % span;
      const x = (travel - .04 - i * .011) * width;
      const y = height * (.27 + i * .013) + Math.sin(.52 * time + i) * 2;
      const wing = Math.max(3, Math.min(9, width * .007)) * (1 - i * .12);
      const rise = (.14 + .30 * (.5 + .5 * Math.sin(1.53 * time + i))) * wing;
      c.strokeStyle = 'rgba(41,76,79,.53)';
      c.lineWidth = Math.max(1, wing * .16);
      c.beginPath();
      c.moveTo(x - wing, y - rise);
      c.quadraticCurveTo(x - wing * .36, y - rise * 1.22, x, y);
      c.quadraticCurveTo(x + wing * .52, y - rise * 1.45, x + wing, y - rise * .83);
      c.stroke();
    }
  }

  function paintFleet(c, width, height, time) {
    // The quay in port.webp ends 71.9% down the original print.
    const imageHeight = Math.max(height, width * 941 / 1672);
    const waterTop = (height - imageHeight) / 2 + imageHeight * .719;
    const depth = Math.max(1, height - waterTop);
    seaMarks(c, width, waterTop, depth, time);
    drawGulls(c, width, height, time);
    let visible = 1; // The moored ship belongs to the original print.
    fleetPlan.forEach(([type, startX, lane, breadth, bow, delay], index) => {
      const age = time - delay;
      if (age <= 0) return;
      const arrival = Math.min(1, age / 1.85);
      const approach = 1 - Math.pow(1 - arrival, 2);
      const speed = .0036 + lane * .0035 + (type === 'tug' ? .0031 : (index % 3) * .0007);
      const sailingX = startX + bow * (age * speed - (1 - approach) * (.065 + .06 * lane));
      // Both ends of the channel are outside the frame, including stern wake.
      const wrap = 1.34;
      const x = (((sailingX + .17) % wrap + wrap) % wrap - .17) * width;
      const length = Math.min(width * breadth, depth * (.22 + lane * .58)) * (.79 + .21 * approach);
      if (x < -length || x > width + length) return;
      const swell = time * (.64 + lane * .35) + index * 2.07;
      const y = waterTop + depth * lane * (.73 + .27 * approach) + Math.sin(swell) * (.38 + lane * .85);
      c.save();
      c.translate(x, y);
      c.rotate(Math.sin(swell * .81) * .0052 * lane);
      c.globalAlpha = Math.min(1, arrival * 3) * (.76 + .24 * lane);
      drawVessel(c, type, length, bow, index, lane, swell);
      c.restore();
      if (arrival >= .10 && x > -length * .4 && x < width + length * .4) visible++;
    });
    return visible;
  }

  function resizeLayer(layer) {
    const width = layer.canvas.clientWidth, height = layer.canvas.clientHeight;
    if (!width || !height) return;
    // Two plates share a crossfade. Cap their bitmaps even on 4K / high-density displays.
    const scale = Math.min(devicePixelRatio || 1, 1.5, 1920 / width, 1280 / height);
    const bitmapWidth = Math.round(width * scale), bitmapHeight = Math.round(height * scale);
    if (width === layer.width && height === layer.height && layer.canvas.width === bitmapWidth &&
        layer.canvas.height === bitmapHeight) return;
    layer.width = width;
    layer.height = height;
    layer.canvas.width = bitmapWidth;
    layer.canvas.height = bitmapHeight;
    if (layer === currentLayer) paintScene();
  }

  function layerFor(plate) {
    if (layers.has(plate)) return layers.get(plate);
    const canvas = document.createElement('canvas');
    canvas.className = 'scene-canvas fleet-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    plate.firstElementChild.append(canvas);
    const layer = { canvas, ctx: canvas.getContext('2d'), width: 0, height: 0 };
    layers.set(plate, layer);
    if (window.ResizeObserver) {
      layer.observer = new ResizeObserver(() => resizeLayer(layer));
      layer.observer.observe(canvas);
    }
    return layer;
  }

  function paintScene() {
    if (!currentLayer || displayedPage < 0) return;
    const {canvas, ctx, width, height} = currentLayer;
    if (!ctx || !width || !height) return;
    const scene = scenes[displayedPage];
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.save();
    if (scene === 'port') {
      const count = String(paintFleet(ctx, width, height, elapsed));
      if (canvas.dataset.ships !== count) canvas.dataset.ships = count;
    } else {
      window.VoyageSceneMotion?.draw(ctx, {scene, page: displayedPage, time: elapsed,
        width, height, reduced: motion.matches});
    }
    ctx.restore();
  }

  function canRun() {
    return currentLayer?.ctx && !document.hidden && !paused && !motion.matches;
  }
  function tick(now) {
    frame = 0;
    if (!canRun()) return;
    if (lastTick !== null) elapsed += Math.min(now - lastTick, 180) / 1000;
    lastTick = now;
    const sincePaint = lastPaint === null ? frameInterval : now - lastPaint;
    if (sincePaint >= frameInterval) {
      paintScene();
      lastPaint = now - sincePaint % frameInterval;
    }
    frame = requestAnimationFrame(tick);
  }
  function refreshClock() {
    if (!canRun()) {
      cancelAnimationFrame(frame);
      frame = 0;
      lastTick = lastPaint = null;
    } else if (!frame) frame = requestAnimationFrame(tick);
  }

  function showScene(plate, page) {
    const scene = scenes[page], previous = scenes[displayedPage];
    if (previous) sceneTimes.set(previous, elapsed);
    elapsed = sceneTimes.get(scene) ?? (motion.matches || paused ? stillTime : 0);
    // Re-entering the launch page replays liftoff. Pausing or switching tabs keeps its place.
    if (scene === 'launch' && !paused && !motion.matches) elapsed = 0;
    // The first arrival introduces the fleet. Later harbor questions enter an operating port.
    if (scene === 'port' && page !== 0) elapsed = Math.max(elapsed, stillTime);
    displayedPage = page;
    currentLayer = layerFor(plate);
    currentLayer.canvas.dataset.scene = scene;
    currentLayer.canvas.dataset.page = String(page);
    if (scene !== 'port') delete currentLayer.canvas.dataset.ships;
    resizeLayer(currentLayer);
    paintScene();
    refreshClock();
  }


  function photo(scene) {
    if (images.has(scene)) return images.get(scene);
    const source = window.FILM_ASSETS?.[scene] || scene + '.webp';
    const image = new Image();
    const loaded = new Promise((resolve, reject) => {
      image.onload = () => {
        window.VoyageSceneMotion?.prepare(scene, image);
        resolve(source);
      };
      image.onerror = () => { images.delete(scene); reject(new Error('场景图片暂未加载')); };
      image.src = source;
    });
    images.set(scene, loaded);
    return loaded;
  }

  function mount() {
    if (stage) return;
    stage = document.getElementById('film');
    plates = [0, 1].map(() => {
      const plate = document.createElement('div');
      plate.className = 'film-plate';
      const photograph = document.createElement('div');
      photograph.className = 'film-photograph';
      plate.appendChild(photograph);
      stage.appendChild(plate);
      return plate;
    });
    const toggle = document.getElementById('voyage-motion-toggle');
    toggle?.addEventListener('click', () => pause(!paused));
    syncMotionPreference();
    window.addEventListener('resize', () => {
      revealProgress();
      if (currentLayer) resizeLayer(currentLayer);
    }, { passive:true });
    motion.addEventListener('change', () => {
      syncMotionPreference();
      if (motion.matches && scenes[displayedPage] === 'port') elapsed = Math.max(stillTime, elapsed);
      paintScene();
      refreshClock();
    });
    document.addEventListener('visibilitychange', () => {
      stage.classList.toggle('film-hidden',document.hidden);
      refreshClock();
    });
  }

  function syncMotionPreference() {
    const still = motion.matches || paused;
    stage.dataset.still = String(still);
    document.documentElement.dataset.voyageMotion = still ? 'paused' : 'playing';
    const toggle = document.getElementById('voyage-motion-toggle');
    if (!toggle) return;
    toggle.disabled = motion.matches;
    const label = motion.matches ? '系统已开启减少动态效果' : paused ? '继续场景动画' : '暂停场景动画';
    toggle.setAttribute('aria-label', label);
    toggle.setAttribute('aria-pressed', String(still));
    toggle.title = label;
  }

  function revealProgress() {
    const nav = document.getElementById('progress');
    const mark = nav?.querySelector('[aria-current="step"]');
    if (!mark || nav.scrollWidth <= nav.clientWidth) return;
    const offset = mark.getBoundingClientRect().left - nav.getBoundingClientRect().left;
    nav.scrollLeft += offset - (nav.clientWidth - mark.offsetWidth) / 2;
  }

  function set(request = {}) {
    mount();
    const page = Math.max(0, Math.min(scenes.length - 1, Number(document.body.dataset.page ?? request.step) || 0));
    if (page === active) return;
    const direction = page >= active ? 'forward' : 'back';
    active = page;
    const ticket = ++serial;
    const scene = scenes[page];
    const inFlight = scene === 'launch' || scene === 'ascent';
    document.body.dataset.tone = page === 0 ? 'port' : scene === 'earth' ? 'orbit' : inFlight ? 'flight' : 'paper';
    stage.dataset.act = scene;
    stage.style.setProperty('--mobile-floor', page === 0 ? '#132b37' : scene === 'earth' ? '#101c2c' : inFlight ? '#17233a' : '#eef0eb');
    requestAnimationFrame(revealProgress);
    photo(scene).then(url => {
      if (ticket !== serial) return;
      const current = plates[livePlate];
      if (current?.dataset.scene === scene) {
        current.dataset.page = String(page);
        showScene(current, page);
        return;
      }
      const next = livePlate === 0 ? 1 : 0;
      const plate = plates[next];
      if (current) {
        const previousFrame = current.firstElementChild;
        previousFrame.style.transform = getComputedStyle(previousFrame).transform;
        current.className = 'film-plate underlay';
      }
      plate.className = 'film-plate';
      plate.firstElementChild.style.removeProperty('transform');
      plate.firstElementChild.style.backgroundImage = 'url("' + url + '")';
      plate.dataset.initial = String(livePlate === -1);
      plate.dataset.scene = scene;
      plate.dataset.page = String(page);
      plate.dataset.direction = direction;
      // Commit the transparent incoming frame before fading it over an opaque photograph.
      void plate.offsetWidth;
      plate.classList.add('visible');
      livePlate = next;
      showScene(plate, page);
      const following = scenes.slice(page + 1).find(candidate => candidate !== scene);
      if (following) photo(following).catch(() => {});
    }).catch(() => {
      if (ticket === serial) active = -1;
    });
  }

  function cue(name) {
    if (!stage || motion.matches || paused) return;
    const host = document.getElementById('voyage');
    if (!host) return;
    clearTimeout(cueTimer);
    host.dataset.feedback = name;
    cueTimer = setTimeout(() => { delete host.dataset.feedback; }, 560);
  }
  function pause(value = true) {
    mount();
    paused = Boolean(value);
    try { localStorage.setItem(pauseKey, String(paused)); } catch {}
    syncMotionPreference();
    refreshClock();
    return paused;
  }
  window.Film = { set, cue, pause };
})();

