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
    'launch', 'ascent', 'earth'
  ];
  const images = new Map();
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let reducedMotion = motion.matches;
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
  let tradeLane = '', displayedScene = '', activeScene = '', clockScene = '';
  let watchButton, tradeDialog, motionButton, caption, dialogCaption;
  const harborLegs = {
    import: ['inbound', 'unload'],
    'export-processed': ['inbound', 'unload', 'process', 'load', 'outbound'],
    'export-direct': ['collect', 'load', 'outbound'],
    export: ['load', 'outbound']
  };
  const legs = {
    inbound: ['运抵海南', 4.5], unload: ['卸货上岸', 3.2], process: ['岛内加工', 3.3],
    collect: ['成品集货', 2.7], load: ['装船', 3.2], outbound: ['驶向境外', 5.2]
  };
  const laneNames = {import:'进口进港', export:'出口离港', 'export-direct':'成品经海南发货', 'export-processed':'加工后再出口'};
  function sceneFor(page) {
    return tradeLane && (page < 2 || page === 8 && tradeLane.startsWith('export')) ? 'port' : scenes[page];
  }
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

  function harborBeat(t) {
    const steps = harborLegs[tradeLane];
    const duration = steps.reduce((total,k) => total + legs[k][1], 0);
    let left = t % duration;
    for (const k of steps) {
      if (left < legs[k][1]) return [k, left / legs[k][1]];
      left -= legs[k][1];
    }
    return [steps[0], 0];
  }

  function container(c,x,y,size,color) {
    c.fillStyle=color; c.fillRect(x-size*.5,y-size*.38,size,size*.38);
    c.strokeStyle='#664c3c'; c.lineWidth=Math.max(.7,size*.032); c.strokeRect(x-size*.5,y-size*.38,size,size*.38);
    for(let i=1;i<7;i++) {
      const rib=x+size*(i/7-.5);
      c.beginPath(); c.moveTo(rib,y-size*.34); c.lineTo(rib,y-size*.04); c.stroke();
    }
  }

  function paintTradeHarbor(c,w,h,t) {
    const [leg,p]=harborBeat(t), steps=harborLegs[tradeLane];
    const imageH=Math.max(h,w*941/1672), water=(h-imageH)/2+imageH*.719;
    seaMarks(c,w,water,Math.max(1,h-water),t); drawGulls(c,w,h,t);
    // The crane sits on the near quay. Its hook travels from the deck to a higher rail before moving sideways.
    const size=Math.min(w*.29,Math.max(74,h*.23)), berth=w*.70, quay=w*.83;
    const y=water+Math.max(1,h-water)*.49, deck=y-size*.12, shore=y-size*.22;
    const unit=size*.21, shipBox=berth, yard=quay+size*.33;
    const ease=q=>q*q*(3-2*q);
    const start=w*(w<760?.14:.38);
    const x=leg==='inbound'?start+(berth-start)*ease(p):leg==='outbound'?berth+(start-berth)*ease(p):berth;
    const direction=leg==='inbound'||leg==='unload'?1:-1;
    c.save();
    if (leg==='inbound'||leg==='outbound') {
      const mid=(start+berth)*.5, track=y+size*.16, sign=leg==='inbound'?1:-1;
      c.strokeStyle='rgba(238,228,193,.70)'; c.lineWidth=Math.max(1.1,size*.008);
      c.setLineDash([size*.055,size*.038]);c.beginPath();
      c.moveTo(start,track);c.lineTo(berth,track);c.stroke();c.setLineDash([]);
      for(let i=-1;i<=1;i++) {
        const tip=mid+i*size*.24;c.beginPath();c.moveTo(tip-sign*size*.044,track-size*.028);
        c.lineTo(tip,track);c.lineTo(tip-sign*size*.044,track+size*.028);c.stroke();
      }
    }
    polygon(c,'#c3a583',[quay-size*.02,shore+size*.05,w,shore-size*.09,w,shore+size*.045,quay-size*.02,shore+size*.17]);
    polygon(c,'#395b5d',[quay-size*.02,shore+size*.17,w,shore+size*.045,w,shore+size*.10,quay-size*.02,shore+size*.225]);
    for(let i=0;i<5;i++) {
      const u=i/5, px=quay+(w-quay)*u, edge=shore+size*(.14-u*.124);
      c.strokeStyle='#a57752';c.lineWidth=Math.max(1,size*.008);
      c.beginPath();c.moveTo(px,edge);c.lineTo(px+size*.08,edge-size*.103);c.stroke();
      c.fillStyle='#355054';c.fillRect(px,edge+size*.015,size*.023,size*.065);
      c.fillStyle='#eee0af';c.fillRect(px,edge-size*.019,size*.019,size*.032);
    }
    // Only the processing itinerary has a workshop and moving material on its conveyor.
    if (steps.includes('process')) {
      const sx=yard, sy=shore-size*.08, u=size*.31;
      polygon(c,'#476766',[sx-u*.16,sy,sx-u*.16,sy-u*.70,sx+u*.25,sy-u*.94,sx+u*.25,sy-u*.70,sx+u*.67,sy-u*.94,sx+u*.67,sy-u*.66,sx+u*.94,sy-u*.66,sx+u*.94,sy]);
      c.fillStyle='#e4caa5'; c.fillRect(sx+u*.12,sy-u*.48,u*.62,u*.34);
      if(leg==='process') {
        c.save(); c.translate(sx+u*.44,sy-u*.31); c.rotate(t*2.5);
        c.strokeStyle='#885236'; c.lineWidth=Math.max(1.4,u*.055);
        for(let k=0;k<3;k++){c.rotate(Math.PI/3);c.beginPath();c.moveTo(-u*.13,0);c.lineTo(u*.13,0);c.stroke();}
        c.restore();
        const travel=p<.5?p*2:(p-.5)*2;
        const bx=p<.5?yard-u*(.86-.67*travel):yard-u*(.19+.67*travel);
        container(c,bx,shore,unit*.55,p<.5?'#c59562':'#cc7751');
      }
    }
    if(leg==='collect') {
      const tx=w+size*.08+(yard-w-size*.08)*ease(p);
      c.fillStyle='#355b60';c.fillRect(tx-unit*.73,shore-unit*.16,unit*1.4,unit*.13);
      c.fillStyle='#ead6ad';c.fillRect(tx-unit*.85,shore-unit*.40,unit*.33,unit*.29);
      container(c,tx+unit*.10,shore-unit*.16,unit,'#c77752');
      c.fillStyle='#263f43';for(const dx of [-.64,.48]){c.beginPath();c.arc(tx+unit*dx,shore-unit*.04,unit*.085,0,Math.PI*2);c.fill();}
    }
    c.save(); c.translate(x,y+Math.sin(t*1.25)*size*.003);
    drawVessel(c,'container',size,direction,1,.72,t*1.3);
    c.restore();
    const craneTop=shore-size*.70, mast=quay+size*.10;
    c.lineCap='round'; c.strokeStyle='#985f42'; c.lineWidth=Math.max(2,size*.025);
    const boom=berth-size*.11, tail=yard+unit*.5, girder=size*.043;
    c.beginPath();c.moveTo(mast-size*.10,shore+size*.065);c.lineTo(mast,craneTop-size*.15);c.lineTo(mast+size*.12,shore+size*.035);
    c.moveTo(mast-size*.066,shore-size*.17);c.lineTo(mast+size*.087,shore-size*.17);
    c.moveTo(boom,craneTop);c.lineTo(tail,craneTop);c.stroke();
    c.lineWidth=Math.max(1,size*.010);c.beginPath();
    c.moveTo(boom,craneTop-girder);c.lineTo(tail,craneTop-girder);
    c.moveTo(boom,craneTop-girder);c.lineTo(mast,craneTop-size*.15);c.lineTo(tail,craneTop-girder);
    for(let i=0;i<12;i++){
      const a=boom+(tail-boom)*i/12,b=boom+(tail-boom)*(i+1)/12;
      c.moveTo(a,craneTop);c.lineTo(b,craneTop-girder);
    }
    c.stroke();c.fillStyle='#c58055';c.fillRect(mast-size*.014,craneTop+girder,size*.11,size*.07);
    c.fillStyle='#c4d4c4';c.fillRect(mast,craneTop+girder+size*.012,size*.064,size*.022);
    const lift=leg==='unload'||leg==='load';
    let hookX=mast, hookY=craneTop+size*.13;
    if(lift) {
      const q=leg==='unload'?p:1-p, cross=Math.max(0,Math.min(1,(q-.24)/.52));
      hookX=shipBox+(yard-shipBox)*ease(cross);
      const up=Math.min(1,q/.24,(1-q)/.24);
      hookY=(deck+(shore-deck)*cross)-unit*.38-size*.25*ease(Math.max(0,up));
      container(c,hookX,hookY+unit*.38,unit,leg==='unload'?'#c59562':'#cc7751');
    } else if (leg==='inbound'||leg==='outbound') container(c,x,deck,unit,leg==='inbound'?'#c59562':'#cc7751');
    c.strokeStyle='#445a56';c.lineWidth=Math.max(1,size*.009);
    c.beginPath();c.moveTo(hookX,craneTop+1);c.lineTo(hookX,hookY);c.stroke();
    c.fillStyle='#8d543b';c.fillRect(hookX-unit*.28,hookY-unit*.06,unit*.56,unit*.08);
    c.restore();
    return leg;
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
    const scene = displayedScene;
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.save();
    if (scene === 'port' && tradeLane) {
      const leg=paintTradeHarbor(ctx,width,height,elapsed);
      if(canvas.dataset.phase!==leg || canvas.dataset.tradeLane!==tradeLane) {
        canvas.dataset.phase=leg;
        canvas.dataset.tradeLane=tradeLane;
        describeTrade(leg);
      }
      delete canvas.dataset.ships;
    } else if (scene === 'port') {
      delete canvas.dataset.phase;
      delete canvas.dataset.tradeLane;
      const count = String(paintFleet(ctx, width, height, elapsed));
      if (canvas.dataset.ships !== count) canvas.dataset.ships = count;
    } else {
      window.VoyageSceneMotion?.draw(ctx, {scene, page: displayedPage, time: elapsed,
        width, height, reduced: reducedMotion});
    }
    ctx.restore();
  }

  function canRun() {
    // 逐帧读取 MediaQueryList.matches 可能抢在 change 通知之前，导致按钮与画面状态不一致。
    return currentLayer?.ctx && !document.hidden && !paused && !reducedMotion;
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

  function enterClock(scene) {
    const next=scene==='port' && tradeLane ? 'port:'+tradeLane : scene;
    if(next===clockScene) return;
    // Preserve the established page clocks. A newly selected trade itinerary always starts with its first leg.
    if(clockScene && !clockScene.startsWith('port:')) sceneTimes.set(clockScene,elapsed);
    elapsed=sceneTimes.get(next) ?? (reducedMotion || paused ? next.startsWith('port:')?1.7:stillTime : 0);
    clockScene=next;
  }
  function showScene(plate, page) {
    const scene = sceneFor(page);
    enterClock(scene);
    // Re-entering the launch page replays liftoff. Pausing or switching tabs keeps its place.
    if (scene === 'launch' && !paused && !reducedMotion) elapsed = 0;
    // The first arrival introduces the fleet. Later harbor questions enter an operating port.
    if (scene === 'port' && page !== 0 && !tradeLane) elapsed = Math.max(elapsed, stillTime);
    displayedPage = page; displayedScene=scene;
    currentLayer = layerFor(plate);
    currentLayer.canvas.dataset.scene = scene;
    currentLayer.canvas.dataset.page = String(page);
    if (scene !== 'port') {
      for(const key of ['ships','phase','tradeLane']) delete currentLayer.canvas.dataset[key];
    }
    tradeControls();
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
    setupTradeControls();
    syncMotionPreference();
    window.addEventListener('resize', () => {
      revealProgress();
      if (currentLayer) resizeLayer(currentLayer);
    }, { passive:true });
    motion.addEventListener('change', () => {
      syncMotionPreference();
      if (reducedMotion && displayedScene === 'port' && !tradeLane) elapsed = Math.max(stillTime, elapsed);
      paintScene();
      refreshClock();
    });
    document.addEventListener('visibilitychange', () => {
      stage.classList.toggle('film-hidden',document.hidden);
      refreshClock();
    });
  }

  function syncMotionPreference() {
    reducedMotion = motion.matches;
    const still = reducedMotion || paused;
    stage.dataset.still = String(still);
    document.documentElement.dataset.voyageMotion = still ? 'paused' : 'playing';
    if (motionButton) {
      motionButton.disabled=reducedMotion;
      motionButton.textContent=reducedMotion?'已按系统设置减少动态效果':paused?'播放动画':'暂停动画';
    }
  }

  function describeTrade(leg) {
    if(!tradeLane || !caption) return;
    const stages=harborLegs[tradeLane], now=String(stages.indexOf(leg)+1).padStart(2,'0');
    for(const el of [caption,dialogCaption]) {
      el.querySelector('small').textContent='海南港 · 货流示意';
      el.querySelector('strong').textContent=laneNames[tradeLane];
      el.querySelector('span').textContent=now+' / '+String(stages.length).padStart(2,'0')+'　'+legs[leg][0];
      el.querySelector('p').textContent=stages.map(k=>legs[k][0]).join(' → ');
    }
  }
  function tradeControls() {
    if(!watchButton) return;
    const show=Boolean(tradeLane && displayedScene==='port');
    watchButton.hidden=caption.hidden=!show;
    if(!show && tradeDialog.open) tradeDialog.close();
  }
  function setupTradeControls() {
    const records=document.querySelector('.voyage-records');
    if(!records) return;
    caption=document.createElement('div');
    caption.className='trade-film-caption';caption.hidden=true;
    caption.innerHTML='<small></small><strong></strong><span></span><p></p>';
    stage.append(caption);
    watchButton=document.createElement('button');
    watchButton.type='button';watchButton.className='trade-film-watch';watchButton.hidden=true;
    watchButton.setAttribute('aria-haspopup','dialog');watchButton.textContent='看港口动画';
    records.append(watchButton);
    tradeDialog=document.createElement('dialog');
    tradeDialog.className='trade-film-dialog';tradeDialog.setAttribute('aria-label','本单港口货流示意');
    tradeDialog.setAttribute('data-companion-exclude','');
    tradeDialog.innerHTML='<div class="trade-film-bar"><button type="button" data-trade-motion></button><button type="button" data-trade-return autofocus>返回订单</button></div>';
    dialogCaption=caption.cloneNode(true);
    dialogCaption.hidden=false;
    tradeDialog.prepend(dialogCaption);
    motionButton=tradeDialog.querySelector('[data-trade-motion]');
    document.body.append(tradeDialog);
    const home=stage.parentNode, anchor=stage.nextSibling;
    watchButton.addEventListener('click',()=>{
      tradeDialog.prepend(stage);
      tradeDialog.showModal();
      if(currentLayer) resizeLayer(currentLayer);
    });
    tradeDialog.querySelector('[data-trade-return]').addEventListener('click',()=>tradeDialog.close());
    motionButton.addEventListener('click',()=>pause(!paused));
    tradeDialog.addEventListener('close',()=>{
      home.insertBefore(stage,anchor);
      if(currentLayer) resizeLayer(currentLayer);
      if(!watchButton.hidden) watchButton.focus({preventScroll:true});
    });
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
    const scene = sceneFor(page);
    if (page === active && scene===activeScene) return;
    const direction = page >= active ? 'forward' : 'back';
    active = page; activeScene=scene;
    const ticket = ++serial;
    const inFlight = scene === 'launch' || scene === 'ascent';
    document.body.dataset.tone = page === 0 ? 'port' : page===8 ? 'orbit' : inFlight ? 'flight' : 'paper';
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
    if (!stage || reducedMotion || paused) return;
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
  function setTradeLane(value) {
    const next=Object.hasOwn(harborLegs,value)?value:'';
    if(tradeLane===next) return;
    tradeLane=next;
    if(!stage) return;
    set();
    if(displayedScene==='port') enterClock(displayedScene);
    tradeControls();
    paintScene();
  }
  window.Film = { set, cue, pause, setTradeLane };
})();

