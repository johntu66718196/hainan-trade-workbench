/* 航线演示图：正射投影。船和列车只沿示意线演示方向，不是 AIS 船位。
   地表由 shipping-globe-surface.js（WebGL）绘制，不可用时改用本文件的普通画法。
   几何和节奏见 shipping-globe-path.js，点选港口看航线见 shipping-globe-picker.js。 */
(() => {
  'use strict';
  const rad = Math.PI / 180;
  const tau = Math.PI * 2;
  const INK = {beacon:'#e8b04a', bright:'#ffd083', foam:'#eaf1f0', fog:'184,203,204', deep:'#0a2026', dark:'8,28,35'};
  const FONT = '"PingFang SC","Segoe UI","Microsoft YaHei UI","Microsoft YaHei","Noto Sans SC",sans-serif';
  // 海域名称：经度、纬度、显示的缩放范围。只标通用名称，不画国界
  const WATERS = [['南海',113.6,14.6,.9,8], ['北部湾',107.75,20.05,4.2,24], ['泰国湾',101.4,9.6,4.4,12], ['孟加拉湾',88.4,14.4,.9,5], ['阿拉伯海',63.5,14.5,.9,5],
    ['印度洋',77,-13,.9,5], ['东海',125.2,28.6,1.6,8], ['菲律宾海',132,17.5,1.6,5], ['太平洋',178,22,.9,3], ['大西洋',-18,-8,.9,3], ['爪哇海',111.8,-4.9,2.4,8]];
  const REGIONS = [['广西',107.5,23.8], ['海南',109.85,19.2], ['广东',112.7,23.2], ['贵州',108.2,27.1], ['湖南',111.6,27.4], ['云南',102.7,24.6], ['四川',103.7,30.3]];
  const PORT_ZOOM = [0, .9, 1.3, 2.8, 4.6, 13]; // 各级港口开始显示的缩放
  const FINE_PIXELS = 6e6; // 静止画面超采样的像素上限
  const WORLD = {lon:96, lat:13, zoom:1, tilt:0}; // 选中海南港口时的取景，亚洲和印度洋沿岸在画面内
  const ISLE = {lon:109.75, lat:19.15, high:2.35}; // 海南岛取景中心和南北跨度（度）
  // 海南周边有 500 米影像，可以放得更大
  const maxZoom = ({lon, lat}) => lon > 105 && lon < 114 && lat > 17 && lat < 25 ? 44 : 20;
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
  const mix = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const layer = () => document.createElement('canvas');
  const wrap = lon => ((lon + 540) % 360 + 360) % 360 - 180;

  /* ---------- 普通画法用的海陆底图 ---------- */
  function paintCoast(data) {
    const coast = layer();
    const w = coast.width = 4096, h = coast.height = 2048;
    const ctx = coast.getContext('2d', {willReadFrequently:true});
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
    ctx.beginPath();
    for (const ring of data.rings) {
      for (let i = 0; i < ring.length; i += 2) {
        const x = (ring[i] / data.scale + 180) * w / 360, y = (90 - ring[i + 1] / data.scale) * h / 180;
        if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
      ctx.closePath();
    }
    ctx.fillStyle = '#fff'; ctx.fill('evenodd');
    const source = ctx.getImageData(0, 0, w, h).data;
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < mask.length; i++) mask[i] = source[i * 4];
    return {w, h, mask};
  }

  /* ---------- 投影 ---------- */
  // tilt 为 0 时正对目标；为 1 时压低视角，上方露出海平线
  function viewOf(cam, width, height) {
    const radius = Math.min(width * .462, height * .463) * cam.zoom;
    return {radius, x0:width * .5, y0:mix(height * .5, height * .075 + radius, cam.tilt),
      lon:cam.lon * rad, cos:Math.cos(cam.lat * rad), sin:Math.sin(cam.lat * rad)};
  }
  function project(v, lon, lat) {
    const diff = lon * rad - v.lon, cosY = Math.cos(lat * rad), sinY = Math.sin(lat * rad), near = cosY * Math.cos(diff);
    return [v.x0 + v.radius * cosY * Math.sin(diff), v.y0 - v.radius * (v.cos * sinY - v.sin * near), v.sin * sinY + v.cos * near];
  }
  function unproject(v, px, py) {
    const x = (px - v.x0) / v.radius, y = (v.y0 - py) / v.radius, sq = 1 - x * x - y * y;
    if (sq <= 0) return null;
    const z = Math.sqrt(sq);
    return {lon:wrap((v.lon + Math.atan2(x, z * v.cos - y * v.sin)) / rad), lat:Math.asin(clamp(z * v.sin + y * v.cos, -1, 1)) / rad};
  }

  /* ---------- 取景：短线正对成图，长线压低视角，跨洋线看全球 ---------- */
  function settle(nodes, zoom, tilt, width, height) {
    const lons = nodes.map(n => n.lon), lats = nodes.map(n => n.lat);
    const cam = {lon:(Math.min(...lons) + Math.max(...lons)) / 2, lat:(Math.min(...lats) + Math.max(...lats)) / 2, zoom, tilt};
    const side = Math.max(54, width * .13);
    for (let round = 0; ; round++) {
      const v = viewOf(cam, width, height);
      let l = 1e9, r = -1e9, t = 1e9, b = -1e9, low = 1;
      for (const n of nodes) {
        const [x, y, z] = project(v, n.lon, n.lat);
        l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y); low = Math.min(low, z);
      }
      if (round === 8) return low > .16 && l >= side && r <= width - side && t >= height * .19 && b <= height * .84 ? {...cam, lon:wrap(cam.lon)} : null;
      cam.lon += ((l + r) / 2 - width * .5) / (v.radius * rad * Math.max(.3, v.cos)) * .9;
      cam.lat = clamp(cam.lat - ((t + b) / 2 - height * .52) / (v.radius * rad) * .9, -78, 78);
    }
  }
  function compose(route, path, width, height) {
    if (route.story) return {lon:route.center[0], lat:route.center[1], zoom:route.zoom, tilt:0};
    const nodes = path.nodes.filter((_, i, all) => i % 4 === 0 || i === all.length - 1);
    let flat = null;
    for (let zoom = 17; zoom >= 1.5 && !flat; zoom *= .94) flat = settle(nodes, zoom, 0, width, height);
    if (flat && flat.zoom >= 3.3) return flat;
    for (let zoom = 2.35; zoom >= 1.3; zoom *= .95) {
      const low = settle(nodes, zoom, 1, width, height);
      if (low) return low;
    }
    return flat || {lon:route.center[0], lat:route.center[1], zoom:1, tilt:0};
  }

  /* ---------- 船和列车 ---------- */
  function drawShip(ctx, size) {
    const l = 13.5 * size, w = 4.1 * size;
    const hull = () => {
      ctx.beginPath(); ctx.moveTo(l, 0);
      ctx.quadraticCurveTo(l * .74, -w, l * .4, -w); ctx.lineTo(-l * .88, -w);
      ctx.quadraticCurveTo(-l, -w, -l, -w * .55); ctx.lineTo(-l, w * .55);
      ctx.quadraticCurveTo(-l, w, -l * .88, w); ctx.lineTo(l * .4, w);
      ctx.quadraticCurveTo(l * .74, w, l, 0); ctx.closePath();
    };
    ctx.save(); ctx.translate(1.2, 2); hull(); ctx.fillStyle = 'rgba(4,16,21,.5)'; ctx.fill(); ctx.restore();
    hull(); ctx.fillStyle = '#fbf9f3'; ctx.fill();
    ctx.lineWidth = 1.1; ctx.strokeStyle = '#10313b'; ctx.stroke();
    const box = l * .2, colors = ['#b4472f', '#2c6e83', '#e8b04a', '#4f6165', '#2c6e83', '#b4472f', '#4f6165', '#e8b04a'];
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = colors[i];
      ctx.fillRect(-l * .5 + (i >> 1) * (box + l * .035), i % 2 ? .35 * size : -w * .74, box, w * .74 - .35 * size);
    }
    ctx.fillStyle = '#10313b'; ctx.fillRect(-l * .8, -w * .62, l * .17, w * 1.24);
  }
  function drawCar(ctx, size, engine) {
    ctx.beginPath(); ctx.roundRect(-4.6 * size, -2.9 * size, 9.2 * size, 5.8 * size, engine ? 2.6 * size : 1 * size);
    ctx.fillStyle = engine ? INK.beacon : '#fbf9f3'; ctx.fill();
    ctx.lineWidth = 1.1; ctx.strokeStyle = '#10313b'; ctx.stroke();
    ctx.fillStyle = engine ? '#10313b' : '#2c6e83';
    if (engine) ctx.fillRect(.8 * size, -1.7 * size, 1.8 * size, 3.4 * size);
    else ctx.fillRect(-3 * size, -1.5 * size, 6 * size, 3 * size);
  }

  /** onTap 收到点中的港口和连线，由页面决定显示什么 */
  function mount(data, {onTap} = {}) {
    const geometry = window.HainanGlobePath;
    const el = id => document.getElementById('ship-' + id);
    const canvas = el('globe'), context = canvas.getContext('2d');
    if (!context || !geometry) throw Error('canvas unavailable');
    let surface = window.HainanGlobeSurface?.create(() => wake()) || null;
    const base = layer(), b = base.getContext('2d'), tags = layer(), g = tags.getContext('2d');
    const shading = layer(), skin = shading.getContext('2d');
    const paths = new Map(data.routes.map(r => [r.id, geometry.connect(r, data.ports)]));
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const play = el('play'), status = el('loading');
    let cam = {lon:104, lat:16, zoom:1, tilt:0}, v = null;
    let playing = !motion.matches, visible = true, started = false, arrived = false, moved = false, heavy = 0;
    let coast = null, tagAlpha = 1;
    let selected, plan, lines = new Map(), report = null, width = 0, height = 0, scale = 1;
    let harbours = [], targets = [], hint = null, over = null, reveal = 1;
    const links = window.HainanGlobeLinks;
    const picker = onTap && links && window.HainanGlobeWays && window.HainanGlobePicker?.create({links, geometry, data, paths, project});
    const picking = () => Boolean(picker?.active());
    // 回放、组合线路和船位标记中不能点选，以免误点丢掉正在看的内容
    const pickable = () => Boolean(picker) && !report && !story() && !selected?.combined;
    let clock = 0, flight = null, spin = null, raf = 0, last = 0, mouse = null, sharpen = 0;

    const story = () => Boolean(selected?.story);
    const running = () => playing && !report && !story() && !flight && !picking();
    const framed = () => smooth(1.02, 1.3, v.radius / (Math.min(width, height) * .5));

    /* ---------- 底图层：镜头变动时才重画 ---------- */
    function plainOcean(fast) {
      const resolution = fast ? Math.min(.72, 390 / height) : Math.min(scale, 1240 / height);
      const sizeX = shading.width = Math.ceil(width * resolution), sizeY = shading.height = Math.ceil(height * resolution);
      const pixels = skin.createImageData(sizeX, sizeY), rgba = pixels.data, {x0, y0, radius} = v;
      for (let j = 0; j < sizeY; j++) {
        const y = (y0 - (j + .5) / resolution) / radius;
        if (Math.abs(y) >= 1) continue;
        const half = Math.sqrt(1 - y * y);
        const left = Math.max(0, Math.floor((x0 - half * radius) * resolution));
        const right = Math.min(sizeX, Math.ceil((x0 + half * radius) * resolution));
        for (let i = left; i < right; i++) {
          const x = ((i + .5) / resolution - x0) / radius, sq = 1 - x * x - y * y;
          if (sq < 0) continue;
          const z = Math.sqrt(sq), rim = (1 - z) ** 3;
          let m = 0;
          if (coast) {
            const phi = Math.asin(clamp(z * v.sin + y * v.cos, -1, 1)), lambda = v.lon + Math.atan2(x, z * v.cos - y * v.sin);
            const px = ((Math.floor((lambda / tau + .5) * coast.w) % coast.w) + coast.w) % coast.w;
            m = coast.mask[clamp(Math.floor((.5 - phi / Math.PI) * coast.h), 0, coast.h - 1) * coast.w + px] / 255;
          }
          const lit = clamp((z * .661 + y * .555 - x * .505) * .78 + .34, 0, 1), u = 4 * (j * sizeX + i);
          rgba[u] = mix(7 + lit * 9, 28 + lit * 98, m) + rim * 34;
          rgba[u + 1] = mix(27 + lit * 34, 49 + lit * 90, m) + rim * 84;
          rgba[u + 2] = mix(36 + lit * 40, 51 + lit * 68, m) + rim * 96;
          rgba[u + 3] = 255;
        }
      }
      skin.putImageData(pixels, 0, 0);
      const f = framed();
      if (f) { b.fillStyle = `rgba(5,19,24,${.82 * f})`; b.fillRect(0, 0, width, height); }
      const glow = b.createRadialGradient(x0, y0, radius * .97, x0, y0, radius * 1.16);
      glow.addColorStop(0, '#5cc7db80'); glow.addColorStop(.35, '#3fa7c02a'); glow.addColorStop(1, '#3fa7c000');
      b.fillStyle = glow; b.fillRect(0, 0, width, height);
      b.drawImage(shading, 0, 0, sizeX, sizeY, 0, 0, width, height);
      const gap = cam.zoom > 2.5 ? 5 : 15;
      b.beginPath();
      const net = (n, alongLat) => {
        let pen = false;
        for (let p = -180; p <= 180; p += 2) {
          const [x, y, z] = alongLat ? project(v, p, n) : project(v, n, p / 2);
          if (z < .012) { pen = false; continue; }
          if (pen) b.lineTo(x, y); else b.moveTo(x, y);
          pen = true;
        }
      };
      for (let n = -180; n < 180; n += gap) net(n, false);
      for (let n = -90 + gap; n < 90; n += gap) net(n, true);
      b.strokeStyle = '#b1e4e626'; b.lineWidth = .75; b.stroke();
    }

    function backdrop(fast = false) {
      if (!selected || !width) return;
      v = viewOf(cam, width, height);
      if (surface?.lost()) {
        surface = null;
        if (!coast) coastline().then(() => { backdrop(); draw(); });
      }
      b.clearRect(0, 0, width, height);
      if (surface) {
        // 镜头停稳后按两倍精度绘制再缩小，山脉和海岸更清晰；移动中用屏幕精度，保证流畅
        const fine = fast || surface.fading() || heavy > 2 ? scale : Math.max(scale, Math.min(scale * 2, 3.2, Math.sqrt(FINE_PIXELS / (width * height))));
        const image = surface.render({width, height, scale:fine, x0:v.x0, y0:v.y0, radius:v.radius, lon:cam.lon, lat:cam.lat,
          frame:framed(), grid:smooth(2.2, 3, cam.zoom)});
        b.imageSmoothingQuality = 'high';
        b.drawImage(image, 0, 0, width, height);
      } else plainOcean(fast);
      canvas.classList.toggle('is-framed', framed() > .5);
      trace();
      if (picking()) { picker.trace(v, width, height); picker.drawLines(b); }
      else if (!report) siblings();
      if (!flight) annotate();
      el('plus').disabled = cam.zoom >= maxZoom(cam) - .01; el('minus').disabled = cam.zoom <= .81;
    }

    function trace() {
      lines = new Map();
      for (const route of data.routes) {
        if (route !== selected && !(selected.mode === 'sea' && route.group === selected.group)) continue;
        lines.set(route.id, paths.get(route.id).nodes.map(n => [...project(v, n.lon, n.lat), n.distance]));
      }
      if (!lines.has(selected.id)) lines.set(selected.id, paths.get(selected.id).nodes.map(n => [...project(v, n.lon, n.lat), n.distance]));
    }
    function spot(id, distance) {
      const pts = lines.get(id), i = geometry.locate(paths.get(id), distance).index;
      const a = pts[i], c = pts[Math.min(i + 1, pts.length - 1)], t = clamp((distance - a[3]) / (c[3] - a[3] || 1), 0, 1);
      return [mix(a[0], c[0], t), mix(a[1], c[1], t), Math.min(a[2], c[2])];
    }
    /** 描出一段路径；背面的部分断开 */
    function span(ctx, id, from, to) {
      const pts = lines.get(id);
      let pen = false;
      const mark = ([x, y, z]) => {
        if (z <= .01) { pen = false; return; }
        if (pen) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        pen = true;
      };
      ctx.beginPath();
      if (to <= from) return;
      mark(spot(id, from));
      for (const p of pts) if (p[3] > from && p[3] < to) mark(p);
      mark(spot(id, to));
    }
    function siblings() {
      if (selected.mode !== 'sea' || selected.combined) return;
      b.save(); b.lineCap = 'round'; b.lineJoin = 'round';
      for (const id of lines.keys()) {
        if (id === selected.id) continue;
        span(b, id, 0, paths.get(id).total);
        b.strokeStyle = 'rgba(186,226,232,.42)'; b.lineWidth = 1; b.stroke();
        b.fillStyle = 'rgba(159,211,214,.7)';
        for (const p of paths.get(id).stops) {
          const [x, y, z] = project(v, p.lon, p.lat);
          if (z > 0) { b.beginPath(); b.arc(x, y, 2, 0, tau); b.fill(); }
        }
      }
      b.restore();
    }

    /* ---------- 标注层：港名、图框经纬刻度、回报标记 ---------- */
    function annotate() {
      g.clearRect(0, 0, width, height);
      const boxes = report ? reportMark() : picking() ? picked() : portNames();
      if (story()) harbours = [];
      else {
        findHarbours();
        if (picking()) quietHarbours(boxes);
        else harbourNames(boxes, 1);
      }
      waterNames(boxes);
      if (!story() && !picking()) {
        harbourNames(boxes, 2);
        harbourNames(boxes, 3);
        harbourNames(boxes, 4);
        harbourNames(boxes, 5);
        legend(boxes);
      }
      scaleBar(boxes);
      hint = over = null;
      targets = picking() ? [...picker.spots(), ...harbours] : [...harbours, ...calls()];
    }
    /** 当前线路停靠的港口，同样可以点选 */
    function calls() {
      if (!pickable()) return [];
      return paths.get(selected.id).stops.flatMap(({key, lon, lat}) => {
        const port = links.port(links.nameOf(key)), [x, y, z] = project(v, lon, lat);
        return port && z > .02 && x > 0 && x < width && y > 0 && y < height ? [{...port, x, y}] : [];
      });
    }
    function picked() {
      const chosen = picker.chosen(), count = links.counts(picker.port().name);
      const text = chosen ? '测算线路，不代表有船在开' : count.total ? '历史报道 ' + count.reported + ' 港 · 仅测距 ' + count.estimated + ' 港' : '暂无航线资料';
      if (el('caption').textContent !== text) el('caption').textContent = text;
      return picker.labels(g, width, height);
    }
    /** 点选时，没有航线的港口只留暗色标记 */
    function quietHarbours(boxes) {
      const busy = picker.spots();
      harbours = harbours.filter(p => !busy.some(q => q.name === p.name));
      g.save(); g.fillStyle = 'rgba(207,230,234,.45)';
      for (const {x, y} of harbours) {
        if (boxes.some(a => x > a[0] - 3 && x < a[2] + 3 && y > a[1] - 3 && y < a[3] + 3)) continue;
        g.beginPath(); g.moveTo(x, y - 3); g.lineTo(x + 3, y); g.lineTo(x, y + 3); g.lineTo(x - 3, y); g.closePath(); g.fill();
      }
      g.restore();
    }
    function portNames() {
      const points = paths.get(selected.id).stops.map(p => ({...p, xy:project(v, p.lon, p.lat)}));
      const outside = points.some(({xy:[x, y, z]}) => z < 0 || x < 0 || x > width || y < 0 || y > height);
      const caption = selected.story ? (outside ? '虚构回放 · 复位看全线' : '虚构回报 · ' + selected.story.place) :
        outside ? '复位看全线 · 非实时船位' : selected.combined ? '组合示意 · 非实时船位' : '方向示意 · 非实时船位';
      if (el('caption').textContent !== caption) el('caption').textContent = caption;
      const size = width < 460 ? 12.5 : 14, boxes = [], margin = framed() > .5 ? 24 : 4;
      const near = p => points.some(q => p !== q && q.xy[2] > 0 && p.xy[1] < q.xy[1] && q.key !== 'yangpu' &&
        Math.hypot(p.xy[0] - q.xy[0], p.xy[1] - q.xy[1]) < 5);
      const busy = box => boxes.some(a => a[2] + 3 > box[0] && box[2] + 3 > a[0] && a[3] + 3 > box[1] && box[3] + 3 > a[1]);
      // 标注尽量避开当前航线和港点
      const track = lines.get(selected.id).filter((p, i) => i % 3 === 0 && p[2] > 0);
      const crossed = ([l, t, r, e]) => track.reduce((n, p) => n + (p[0] > l - 3 && p[0] < r + 3 && p[1] > t - 3 && p[1] < e + 3 ? 1 : 0), 0);
      g.textBaseline = 'middle'; g.lineJoin = 'round';
      const order = points.map((p, i) => [p, i]).sort(([p], [q]) => (q.key === 'yangpu') - (p.key === 'yangpu'));
      for (const [p, index] of order) {
        const [x, y, z] = p.xy;
        if (z < .02 || x < 0 || x > width || y < 0 || y > height) continue;
        const home = p.key === (selected.story?.point || 'yangpu'), end = index === 0 || index === points.length - 1;
        // 组合视图优先标起讫和两个交接港，密集经停点只保留圆点
        if (selected.combined && !home && !['qinzhou', 'yangpu'].includes(p.key) && !end) continue;
        g.font = `${home || end ? 600 : 500} ${size}px ${FONT}`;
        const w = g.measureText(p.label).width + 18, h = size + 12;
        const spots = [[13, -h - 7], [13, 7], [-w - 13, -h - 7], [-w - 13, 7], [15, -h / 2], [-w - 15, -h / 2], [-w / 2, -h - 14], [-w / 2, 14]];
        if (!home && near(p)) spots.unshift([14, -h - 54], [-w - 16, -h - 54]);
        for (const gap of [34, 62, 92]) for (const dx of [-w - 20, 18, -w / 2]) spots.push([dx, -h - gap], [dx, gap]);
        const best = spots.map(([dx, dy], rank) => {
          const l = clamp(x + dx, margin + 6, width - w - 8), t = clamp(y + dy, 8, height - h - margin);
          return {box:[l, t, l + w, t + h], rank};
        }).filter(({box}) => !busy(box) && !points.some(({xy:[a, c, d]}) => d > 0 && a > box[0] - 7 && a < box[2] + 7 && c > box[1] - 7 && c < box[3] + 7))
          .sort((m, n) => (crossed(m.box) * 3 + m.rank) - (crossed(n.box) * 3 + n.rank))[0]?.box;
        if (!best) continue;
        boxes.push(best);
        const [l, t, r, e] = best;
        const ax = clamp(x, l + 4, r - 4), ay = clamp(y, t, e), far = Math.hypot(ax - x, ay - y);
        if (far > 9) {
          g.beginPath(); g.moveTo(x + (ax - x) * 6 / far, y + (ay - y) * 6 / far); g.lineTo(ax, ay);
          g.strokeStyle = home ? 'rgba(232,176,74,.9)' : `rgba(${INK.fog},.75)`; g.lineWidth = 1; g.stroke();
        }
        g.beginPath(); g.roundRect(l, t, w, h, 4);
        g.fillStyle = home ? INK.beacon : `rgba(${INK.dark},.84)`; g.fill();
        if (!home) { g.strokeStyle = `rgba(${INK.fog},.34)`; g.lineWidth = 1; g.stroke(); }
        g.fillStyle = home ? '#14272d' : INK.foam; g.fillText(p.label, l + 9, t + h / 2 + .8);
      }
      return boxes;
    }
    /** 当前视角内的主要港口。与本线停靠港重合的不重复标 */
    function findHarbours() {
      const calls = report ? [{lon:report.lon, lat:report.lat}] : picking() ? [] : paths.get(selected.id).stops;
      harbours = (window.HainanGlobePorts || []).flatMap(([name, lon, lat, level, english, country]) => {
        if (cam.zoom < PORT_ZOOM[level] || calls.some(p => p.label === name || Math.hypot(wrap(p.lon - lon), p.lat - lat) < (level > 3 ? .04 : .7))) return [];
        const [x, y, z] = project(v, lon, lat);
        return z < .16 || x < 8 || x > width - 8 || y < 8 || y > height - 14 ? [] : [{name, level, english, country, x, y}];
      });
    }
    /** 港口标记和名称。名称避开已有文字和当前航线，放不下的只留标记 */
    function harbourNames(boxes, level) {
      const track = report ? [] : lines.get(selected.id).filter(p => p[2] > 0), size = width < 460 ? 11 : 12;
      const margin = framed() > .5 ? 26 : 6;
      g.save(); g.textBaseline = 'middle'; g.lineJoin = 'round'; g.font = `500 ${size}px ${FONT}`;
      for (const p of harbours) {
        if (p.level !== level) continue;
        const {x, y} = p, r = level === 1 ? 4 : 3.3;
        if (boxes.some(a => x > a[0] - 1 && x < a[2] + 1 && y > a[1] - 1 && y < a[3] + 1)) continue;
        g.beginPath(); g.moveTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x, y + r); g.lineTo(x - r, y); g.closePath();
        g.lineWidth = 2.4; g.strokeStyle = 'rgba(5,18,24,.8)'; g.stroke();
        g.fillStyle = level === 1 ? '#ffffff' : '#cfe6ea'; g.fill();
        boxes.push([x - r, y - r, x + r, y + r]);
        const w = g.measureText(p.name).width, h = size + 3;
        // 全岛视图中岛内港口须全部带名称，近处放不下时往外挪，再用引线连回
        const far = level > 3 && cam.zoom > 24 ? [22, 36, 50].flatMap(n => [[-w / 2, -h - n], [2, -h - n], [-w - 2, -h - n], [-w / 2, n], [2, n], [-w - 2, n]]) : [];
        const free = [[8, -h / 2], [-w - 8, -h / 2], [-w / 2, 6], [-w / 2, -h - 6], [8, 3], [8, -h - 3], [-w - 8, 3], [-w - 8, -h - 3], ...far]
          .map(([dx, dy]) => [x + dx, y + dy, x + dx + w, y + dy + h]).filter(([l, t, e, d]) => l > margin && e < width - 6 && t > 4 && d < height - margin &&
            !boxes.some(a => a[2] + 2 > l && e + 2 > a[0] && a[3] + 1 > t && d + 1 > a[1]) &&
            !harbours.some(q => q !== p && q.x > l - 5 && q.x < e + 5 && q.y > t - 3 && q.y < d + 3));
        // 枢纽港必标名称，实在避不开航线时压在线上
        const spot = free.find(([l, t, e, d]) => !track.some(q => q[0] > l - 2 && q[0] < e + 2 && q[1] > t - 2 && q[1] < d + 2)) || (level === 1 ? free[0] : null);
        if (!spot) continue;
        const tx = clamp(x, spot[0] + 3, spot[2] - 3), ty = y < spot[1] ? spot[1] : y > spot[3] ? spot[3] : y;
        if (Math.abs(ty - y) > 12) {
          g.beginPath(); g.moveTo(x, y + Math.sign(ty - y) * (r + 1)); g.lineTo(tx, ty);
          g.lineWidth = 1; g.strokeStyle = 'rgba(221,236,239,.75)'; g.stroke();
        }
        g.lineWidth = 3; g.strokeStyle = 'rgba(5,18,24,.72)'; g.strokeText(p.name, spot[0], (spot[1] + spot[3]) / 2);
        g.fillStyle = level === 1 ? 'rgba(255,255,255,.96)' : 'rgba(221,236,239,.92)'; g.fillText(p.name, spot[0], (spot[1] + spot[3]) / 2);
        boxes.push(spot);
      }
      g.restore();
    }
    function legend(boxes) {
      if (!harbours.length) return;
      const text = pickable() ? '主要港口，点击查看航线' : '主要港口', x = 16, y = 18;
      g.save(); g.font = `12px ${FONT}`; g.textBaseline = 'middle';
      const w = g.measureText(text).width + 26, box = [8, 7, 8 + w, 29];
      if (!boxes.some(a => a[2] > box[0] && box[2] > a[0] && a[3] > box[1] && box[3] > a[1])) {
        g.beginPath(); g.roundRect(8, 7, w, 22, 4); g.fillStyle = `rgba(${INK.dark},.62)`; g.fill();
        g.beginPath(); g.moveTo(x, y - 4); g.lineTo(x + 4, y); g.lineTo(x, y + 4); g.lineTo(x - 4, y); g.closePath(); g.fillStyle = '#fff'; g.fill();
        g.fillStyle = `rgba(${INK.fog},.95)`; g.fillText(text, x + 10, y + .5);
        boxes.push(box);
      }
      g.restore();
    }
    /** 指到的港口：显示中英文名和国家 */
    function drawHint() {
      if (!hint || flight || !targets.includes(hint)) return;
      const ctx = context, first = hint.name + '　' + hint.english, second = hint.country + '，' + purpose(hint);
      ctx.save(); ctx.textBaseline = 'middle'; ctx.font = `600 13px ${FONT}`;
      const w = Math.max(ctx.measureText(first).width, ctx.measureText(second).width, 96) + 22, h = 44;
      const l = clamp(hint.x - w / 2, 6, width - w - 6), t = hint.y > h + 18 ? hint.y - h - 12 : hint.y + 12;
      ctx.beginPath(); ctx.arc(hint.x, hint.y, 8, 0, tau); ctx.strokeStyle = INK.beacon; ctx.lineWidth = 1.6; ctx.stroke();
      ctx.beginPath(); ctx.roundRect(l, t, w, h, 4); ctx.fillStyle = `rgba(${INK.dark},.94)`; ctx.fill();
      ctx.strokeStyle = `rgba(${INK.fog},.4)`; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = INK.foam; ctx.fillText(first, l + 11, t + 15);
      ctx.font = `12px ${FONT}`; ctx.fillStyle = `rgba(${INK.fog},.95)`; ctx.fillText(second, l + 11, t + 32);
      ctx.restore();
    }
    function purpose({name, link}) {
      if (!pickable()) return '仅标位置';
      if (link) return link.reported.length ? '有报道的航线' : '测算' + link.calc.nm.toLocaleString('zh-CN') + '海里';
      if (name === picker.port()?.name) return '已选中';
      return links.linked(name).length ? '点击查看港口资料' : '暂无航线资料';
    }
    const place = event => { const box = canvas.getBoundingClientRect(); return [event.clientX - box.left, event.clientY - box.top]; };
    const nearest = (x, y, reach) => targets.map(p => [Math.hypot(p.x - x, p.y - y), p]).filter(([d]) => d < reach).sort((a, c) => a[0] - c[0])[0]?.[1] || null;
    function point(event) {
      const [x, y] = place(event), near = nearest(x, y, 12), line = !near && picking() ? picker.nearLines(x, y, 6)[0] || null : null;
      if (near === hint && line === over) return;
      hint = near; over = line;
      canvas.classList.toggle('is-pointing', Boolean(pickable() && (near || line)));
      draw();
    }
    /** 点按：港口优先于连线，点选时有航线的港口优先于其他港口 */
    function tap(event) {
      if (flight || !v) return;
      const [x, y] = place(event), touch = (press?.type || event.pointerType) !== 'mouse', reach = touch ? 24 : 12;
      if (!pickable()) { hint = nearest(x, y, reach); draw(); return; }
      const near = list => picker.near(list, x, y, reach, touch ? 12 : 5).map(p => p.name);
      let ports = near(picking() ? targets.filter(p => p.link) : targets);
      if (!ports.length && picking()) ports = near(targets);
      const lines = ports.length || !picking() ? [] : picker.nearLines(x, y, touch ? 12 : 6).map(({to, id}) => ({to, id}));
      onTap({ports:[...new Set(ports)], lines, x, y});
    }
    /** 海域名称：避开港名和当前航线，放不下就不标 */
    function waterNames(boxes) {
      const track = report ? [] : lines.get(selected.id).filter(p => p[2] > 0);
      g.save(); g.textBaseline = 'middle'; g.textAlign = 'center';
      const size = width < 460 ? 12 : 14;
      const serif = `italic 500 ${size}px "Noto Serif SC","Source Han Serif SC","Songti SC",STSong,SimSun,serif`;
      if ('letterSpacing' in g) g.letterSpacing = Math.round(size * .42) + 'px';
      const names = [...WATERS, ...REGIONS.map(item => [...item, 4.6, 24, true])];
      for (const [text, lon, lat, from, to, ground] of names) {
        if (cam.zoom < from || cam.zoom > to) continue;
        g.fillStyle = ground ? 'rgba(250,247,232,.74)' : 'rgba(196,228,236,.78)';
        g.font = ground ? `500 ${size}px ${FONT}` : serif;
        const [x, y, z] = project(v, lon, lat), w = g.measureText(text).width / 2 + 4, h = size / 2 + 4;
        if (z < .35 || x - w < 44 || x + w > width - 8 || y - h < 8 || y + h > height - 30) continue;
        if (boxes.some(a => a[2] > x - w && x + w > a[0] && a[3] > y - h && y + h > a[1])) continue;
        if (track.some(p => p[0] > x - w && p[0] < x + w && p[1] > y - h && p[1] < y + h)) continue;
        g.lineWidth = 3; g.lineJoin = 'round'; g.strokeStyle = 'rgba(5,18,24,.42)'; g.strokeText(text, x, y);
        g.fillText(text, x, y);
        boxes.push([x - w, y - h, x + w, y + h]);
      }
      g.restore();
    }
    /** 图框刻度：画面底边标经度，左边标纬度，数值由当前视角换算 */
    function scaleBar(boxes) {
      const f = framed();
      if (f < .4) return;
      const perDegree = v.radius * rad;
      const [major, minor] = [[1, .2], [2, .5], [5, 1], [10, 2], [15, 5], [30, 10]].find(([n]) => n * perDegree >= 74) || [30, 10];
      g.save(); g.globalAlpha = f; g.lineWidth = 1; g.font = `11px ${FONT}`; g.textBaseline = 'middle';
      g.strokeStyle = `rgba(${INK.fog},.34)`; g.beginPath(); g.roundRect(.5, .5, width - 1, height - 1, 6); g.stroke();
      const free = (l, t, r, e) => !boxes.some(a => a[2] > l && r > a[0] && a[3] > t && e > a[1]);
      const walk = (length, read, tick) => {
        let before = null;
        for (let s = 8; s < length - 8; s++) {
          const value = read(s);
          if (value === null) { before = null; continue; }
          if (before !== null && Math.abs(value - before) < 90) {
            const n = Math.round((before + value) / 2 / minor);
            if ((before - n * minor) * (value - n * minor) <= 0 && before !== value) {
              const degree = +(n * minor).toFixed(1);
              tick(s, degree, Math.abs(degree / major - Math.round(degree / major)) < 1e-6);
            }
          }
          before = value;
        }
      };
      const name = (d, plus, less) => Math.abs(d) + '°' + (d === 0 || Math.abs(d) === 180 ? '' : d > 0 ? plus : less);
      let edge = -1e9;
      g.strokeStyle = `rgba(${INK.fog},.72)`; g.fillStyle = `rgba(${INK.fog},.95)`;
      const halo = (text, x, y) => { g.save(); g.lineWidth = 3.5; g.lineJoin = 'round'; g.strokeStyle = `rgba(${INK.dark},.78)`; g.strokeText(text, x, y); g.restore(); g.fillText(text, x, y); };
      walk(width, s => unproject(v, s, height - 5)?.lon ?? null, (s, degree, main) => {
        g.beginPath(); g.moveTo(s, height - 1); g.lineTo(s, height - (main ? 9 : 5)); g.stroke();
        const text = name(degree, 'E', 'W'), half = g.measureText(text).width / 2;
        if (!main || s - half < Math.max(edge + 10, 40) || s + half > width - 8 || !free(s - half, height - 24, s + half, height - 10)) return;
        halo(text, s - half, height - 16); edge = s + half;
      });
      walk(height - 26, s => unproject(v, 5, s)?.lat ?? null, (s, degree, main) => {
        g.beginPath(); g.moveTo(1, s); g.lineTo(main ? 9 : 5, s); g.stroke();
        const text = name(degree, 'N', 'S');
        if (main && s > 14 && free(10, s - 8, 40, s + 8)) halo(text, 13, s);
      });
      g.restore();
    }
    function reportMark() {
      const [x, y, z] = project(v, report.lon, report.lat);
      const seen = z > 0 && x >= 4 && x < width - 4 && y >= 4 && y < height - 4;
      el('caption').textContent = seen ? (report.caption || '自填回报 · 非实时船位') : (report.caption ? '港区标记在画面外，请复位' : '标记在画面外，请复位');
      if (!seen) return [];
      g.beginPath(); g.arc(x, y, 14, 0, tau); g.fillStyle = 'rgba(232,176,74,.16)'; g.fill();
      g.lineWidth = 1.6; g.strokeStyle = INK.beacon; g.stroke();
      g.save(); g.translate(x, y);
      if (Number.isFinite(report.course)) {
        // 按航向取一小段再投影，转动地球后箭头仍指向正确方向
        const angle = report.course * rad;
        const [vx, vy] = project(v, report.lon + .01 * Math.sin(angle) / Math.cos(report.lat * rad), report.lat + .01 * Math.cos(angle));
        g.rotate(Math.atan2(vy - y, vx - x)); g.scale(.72, .72); drawShip(g, 1);
      } else { g.beginPath(); g.arc(0, 0, 4.6, 0, tau); g.fillStyle = INK.beacon; g.fill(); g.lineWidth = 1.4; g.strokeStyle = '#14272d'; g.stroke(); }
      g.restore();
      const left = clamp(x - 78, 8, width - 164), top = clamp(y > 66 ? y - 66 : y + 22, 8, height - 70);
      g.beginPath(); g.roundRect(left, top, 156, 44, 4); g.fillStyle = `rgba(${INK.dark},.92)`; g.fill();
      g.strokeStyle = `rgba(${INK.fog},.34)`; g.lineWidth = 1; g.stroke();
      g.textBaseline = 'middle'; g.textAlign = 'center'; g.fillStyle = INK.foam; g.font = `13px ${FONT}`;
      g.fillText(report.label || '自填 · 北京时间', left + 78, top + 13, 148); g.fillText(report.stamp, left + 78, top + 31, 148);
      g.textAlign = 'start';
      return [[left, top, left + 156, top + 44]];
    }

    /* ---------- 动态层 ---------- */
    function strokeLeg(leg, from, to, passed) {
      const a = Math.max(leg.from, from), c = Math.min(leg.to, to);
      if (c <= a) return;
      const ctx = context;
      span(ctx, selected.id, a, c);
      if (leg.kind === 'pending') {
        ctx.setLineDash([2, 6]); ctx.strokeStyle = `rgba(${INK.fog},.75)`; ctx.lineWidth = 1.8; ctx.stroke(); ctx.setLineDash([]);
      } else if (leg.kind === 'rail') {
        ctx.strokeStyle = passed ? '#f6fafa' : 'rgba(234,241,240,.62)'; ctx.lineWidth = 3.6; ctx.stroke();
        ctx.save(); ctx.lineCap = 'butt'; ctx.setLineDash([6, 6]); ctx.strokeStyle = passed ? '#1f5a6d' : 'rgba(16,49,59,.9)'; ctx.lineWidth = 1.9; ctx.stroke(); ctx.restore();
      } else {
        if (passed) { ctx.strokeStyle = 'rgba(255,196,96,.2)'; ctx.lineWidth = 9; ctx.stroke(); }
        ctx.strokeStyle = passed ? INK.bright : 'rgba(240,196,110,.9)'; ctx.lineWidth = passed ? 3 : 1.6; ctx.stroke();
      }
    }
    function drawRoute(state, live) {
      const path = paths.get(selected.id), end = path.total * state.drawn, ctx = context;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      span(ctx, selected.id, 0, end);
      ctx.strokeStyle = 'rgba(4,18,24,.42)'; ctx.lineWidth = 5; ctx.stroke();
      for (const leg of path.legs) {
        if (state.drawn < 1 || !live) strokeLeg(leg, 0, end, true);
        else { strokeLeg(leg, state.distance, end, false); strokeLeg(leg, 0, state.distance, true); }
      }
    }
    function drawPorts(state, live) {
      const {stops} = paths.get(selected.id), ctx = context;
      stops.forEach((p, i) => {
        const [x, y, z] = project(v, p.lon, p.lat);
        if (z <= .02) return;
        const home = p.key === (selected.story?.point || 'yangpu');
        if (story() && home) { ctx.beginPath(); ctx.arc(x, y, 12, 0, tau); ctx.strokeStyle = INK.bright; ctx.lineWidth = 2; ctx.stroke(); }
        if (live && playing && i === state.port && state.since < 1100) {
          const k = state.since / 1100;
          ctx.beginPath(); ctx.arc(x, y, 6 + 20 * (1 - (1 - k) ** 3), 0, tau);
          ctx.strokeStyle = `rgba(255,208,131,${.75 * (1 - k)})`; ctx.lineWidth = 1.6; ctx.stroke();
        }
        ctx.beginPath(); ctx.arc(x, y, home ? 5.6 : 4.2, 0, tau); ctx.fillStyle = '#10313b'; ctx.fill();
        ctx.lineWidth = home ? 2.2 : 1.7; ctx.strokeStyle = home ? INK.beacon : INK.foam; ctx.stroke();
        if (home || (live && state.drawn === 1 && p.distance <= state.distance + 1e-6)) {
          ctx.beginPath(); ctx.arc(x, y, 2, 0, tau); ctx.fillStyle = home ? INK.beacon : INK.foam; ctx.fill();
        }
      });
    }
    function drawVehicle(state) {
      if (state.drawn < 1) return;
      const path = paths.get(selected.id), id = selected.id, unit = 1 / (v.radius * rad);
      const {legs, stops} = path, port = state.port, docked = Math.abs(stops[port].distance - state.distance) < 1e-6;
      const leg = docked ? legs[clamp(port > 0 && (state.since < 380 || port === legs.length) ? port - 1 : port, 0, legs.length - 1)] : legs[port];
      if (leg.kind === 'pending') return;
      const size = mix(.86, 1.16, smooth(1, 5, cam.zoom)) * (width < 460 ? .9 : 1), ctx = context;
      const place = distance => {
        const d = clamp(distance, leg.from, leg.to), p = spot(id, d);
        const a = spot(id, Math.max(leg.from, d - 6 * unit)), c = spot(id, Math.min(leg.to, d + 6 * unit));
        return {x:p[0], y:p[1], z:p[2], angle:Math.atan2(c[1] - a[1], c[0] - a[0])};
      };
      const at = place(state.distance);
      if (at.z <= .04) return;
      if (leg.kind === 'rail') {
        for (let i = 3; i >= 0; i--) {
          const car = place(Math.max(leg.from, state.distance - i * 10.6 * size * unit));
          if (i && state.distance - i * 10.6 * size * unit < leg.from) continue;
          ctx.save(); ctx.translate(car.x, car.y); ctx.rotate(car.angle); drawCar(ctx, size, i === 0); ctx.restore();
        }
        return;
      }
      // 尾迹：长短随演示速度变化，停靠时消失
      const pace = plan ? (state.distance - plan.at(clock - 60).distance) / (60 * unit) : 0;
      const reach = clamp(pace * 1100, 0, 58) * size;
      if (reach > 4) {
        for (const side of [-1, 0, 1]) {
          let from = null;
          for (let s = 8 * size; s <= reach; s += 4) {
            const d = state.distance - s * unit;
            if (d < leg.from) break;
            const p = place(d), out = side * (1.5 + s * .13), to = [p.x - Math.sin(p.angle) * out, p.y + Math.cos(p.angle) * out];
            if (from) {
              ctx.beginPath(); ctx.moveTo(...from); ctx.lineTo(...to);
              ctx.strokeStyle = `rgba(234,246,246,${(side ? .5 : .28) * (1 - s / reach)})`; ctx.lineWidth = side ? 1.1 : 3.2; ctx.stroke();
            }
            from = to;
          }
        }
      }
      ctx.save(); ctx.translate(at.x, at.y); ctx.rotate(at.angle); drawShip(ctx, leg.kind === 'river' ? size * .84 : size); ctx.restore();
    }
    // 同方向的其他航线只有掠过的短光，不画船，以免被当作船位
    function sweeps(now) {
      let order = 0;
      context.lineWidth = 1.7;
      for (const id of lines.keys()) {
        if (id === selected.id) continue;
        const total = paths.get(id).total, head = (now / 15000 + .23 * ++order) % 1;
        for (let j = 1; j <= 9; j++) {
          const from = clamp(head - (10 - j) * .009, 0, 1), to = clamp(head - (9 - j) * .009, 0, 1);
          span(context, id, from * total, to * total);
          context.strokeStyle = `rgba(178,240,236,${j * .062})`; context.stroke();
        }
      }
    }
    function draw(now = performance.now()) {
      if (!selected || !width || !v) return;
      context.clearRect(0, 0, width, height);
      context.drawImage(base, 0, 0, width, height);
      if (picking()) {
        if (!flight) picker.draw(context, over, reveal);
      } else if (!report) {
        const live = !story(), state = live ? plan.at(clock) : {drawn:1, distance:0, port:0, since:1e9, alpha:1};
        if (arrived || !flight) {
          context.save();
          if (selected.mode === 'sea' && playing && !selected.combined && !flight) sweeps(now);
          context.globalAlpha = state.alpha;
          drawRoute(state, live);
          context.globalAlpha = 1;
          drawPorts(state, live);
          context.globalAlpha = state.alpha;
          if (live) drawVehicle(state);
          context.restore();
        }
      }
      if (!flight && tagAlpha > 0) {
        context.globalAlpha = tagAlpha; context.drawImage(tags, 0, 0, width, height); context.globalAlpha = 1;
        drawHint();
      }
    }

    /* ---------- 镜头 ---------- */
    /** 按目标视角补载细图 */
    function refine(target = cam) {
      if (!surface) return;
      const seen = viewOf(target, width, height), middle = unproject(seen, width / 2, height / 2) || target;
      let west = 0, east = 0, south = middle.lat, north = middle.lat;
      for (const x of [0, .25, .5, .75, 1]) for (const y of [0, .25, .5, .75, 1]) {
        const spot = unproject(seen, width * x, height * y);
        if (!spot) continue;
        const off = wrap(spot.lon - middle.lon);
        west = Math.min(west, off); east = Math.max(east, off); south = Math.min(south, spot.lat); north = Math.max(north, spot.lat);
      }
      surface.want({west:middle.lon + west, east:middle.lon + east, south, north}, target.zoom);
    }
    function fly(target, time) {
      spin = null;
      // 目标与当前视角相同（如回放换幕）时直接重画，不闪断
      const still = !flight && Math.hypot(wrap(target.lon - cam.lon), target.lat - cam.lat) * cam.zoom < .5 &&
        Math.abs(Math.log(target.zoom / cam.zoom)) < .01 && Math.abs(target.tilt - cam.tilt) < .01;
      const jump = still || motion.matches || !surface || heavy > 2 || !started || !visible || document.hidden || time === 0;
      refine(target);
      if (jump) { cam = {...target}; flight = null; arrived = true; tagAlpha = 1; backdrop(); draw(); wake(); return; }
      const turn = Math.acos(clamp(Math.sin(cam.lat * rad) * Math.sin(target.lat * rad) +
        Math.cos(cam.lat * rad) * Math.cos(target.lat * rad) * Math.cos((target.lon - cam.lon) * rad), -1, 1)) / rad;
      const change = Math.abs(Math.log(target.zoom / cam.zoom));
      flight = {from:{...cam}, to:{...target}, turn, clock:0,
        time:time || clamp(720 + turn * 13 + change * 420, 720, 2300), dip:clamp(turn * Math.min(cam.zoom, target.zoom) / 260, 0, .42)};
      wake();
    }
    function advance(ms) {
      const f = flight;
      f.clock += ms;
      const t = clamp(f.clock / f.time, 0, 1), k = t < .5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
      cam = {lon:wrap(f.from.lon + wrap(f.to.lon - f.from.lon) * k), lat:mix(f.from.lat, f.to.lat, k),
        zoom:Math.exp(mix(Math.log(f.from.zoom), Math.log(f.to.zoom), k)) * (1 - f.dip * Math.sin(Math.PI * k)), tilt:mix(f.from.tilt, f.to.tilt, k)};
      if (t < 1) return;
      cam = {...f.to}; flight = null; arrived = true; tagAlpha = 0;
    }
    function framing() {
      if (picking()) return pickFrame();
      return report ? {lon:report.lon, lat:report.lat, zoom:report.source ? 11 : 1, tilt:0} : compose(selected, paths.get(selected.id), width, height);
    }
    function pickFrame() {
      const port = picker.port(), path = picker.chosen()?.path || (links.ISLES.includes(port.name) ? null : picker.longest());
      if (!path) return links.linked(port.name).length ? WORLD : {...cam, lon:port.lon, lat:port.lat, tilt:0};
      const {lon, lat} = geometry.locate(path, path.total / 2);
      return compose({center:[lon, lat]}, path, width, height);
    }
    function recenter() { moved = false; fly(framing()); }
    function scaleBy(factor) {
      const now = flight ? flight.to : cam, next = viewOf(now, width, height);
      const middle = unproject(next, width / 2, height / 2) || now;
      moved = true;
      fly({lon:middle.lon, lat:clamp(middle.lat, -85, 85), zoom:clamp(now.zoom * factor, .8, maxZoom(middle)), tilt:0}, 420);
    }
    /** 拉近到海南全岛，标出岛内全部港口 */
    function showIsle() {
      moved = true;
      const fit = Math.min(height * .76 / ISLE.high, width * .8 / 2.5) / (Math.min(width * .462, height * .463) * rad);
      fly({lon:ISLE.lon, lat:ISLE.lat, zoom:clamp(fit, 14, 44), tilt:0});
    }
    function orient(dx, dy) {
      if (flight) { flight = null; arrived = true; tagAlpha = 1; }
      moved = true;
      cam = {...cam, lon:wrap(cam.lon + dx), lat:clamp(cam.lat + dy, -85, 85)};
      turning = true; wake();
      clearTimeout(sharpen);
      sharpen = setTimeout(() => { refine(); backdrop(); draw(); }, 240);
    }
    let turning = false;

    /* ---------- 循环：只在画面有变化时运行 ---------- */
    function tick(now) {
      raf = 0;
      if (!visible || document.hidden || !selected || !width) { last = 0; return; }
      const raw = last ? now - last : 16, ms = Math.min(64, raw);
      last = now;
      let camera = turning;
      turning = false;
      if (flight) {
        // 按真实时间推进；连续掉帧或显卡失效时直接到位
        heavy = raw > 110 ? heavy + 1 : heavy;
        advance(surface && heavy <= 2 ? Math.min(400, raw) : flight.time);
        camera = true;
      }
      else if (spin) {
        cam = {...cam, lon:wrap(cam.lon + spin.x * ms), lat:clamp(cam.lat + spin.y * ms, -85, 85)};
        spin = {x:spin.x * Math.exp(-ms / 260), y:spin.y * Math.exp(-ms / 260)};
        if (Math.hypot(spin.x, spin.y) * v.radius * rad < .02) { spin = null; refine(); }
        camera = true;
      }
      if (surface?.fade(raw)) camera = true;
      if (camera) {
        const begin = performance.now();
        backdrop(Boolean(mouse || flight || spin));
        if (flight && heavy <= 2) heavy = performance.now() - begin > 60 ? heavy + 1 : Math.max(0, heavy - .25);
      }
      if (running()) clock = (clock + ms) % plan.length;
      if (reveal < 1 && !flight) reveal = Math.min(1, reveal + ms / 800);
      if (!flight && tagAlpha < 1) tagAlpha = Math.min(1, tagAlpha + ms / 260);
      draw(now);
      if (flight || spin || running() || tagAlpha < 1 || reveal < 1 || surface?.fading()) raf = requestAnimationFrame(tick);
      else last = 0;
    }
    function wake() { if (!raf) raf = requestAnimationFrame(tick); }

    /** 静止画面须能看到整条线和船：刚开始画线或正在淡出时，移到行程中段 */
    function park() {
      if (!plan || !selected || (clock >= plan.draw && clock <= plan.leave)) return;
      const middle = paths.get(selected.id).total * .48;
      clock = plan.draw;
      while (clock < plan.arrive && plan.at(clock).distance < middle) clock += 40;
    }
    function setPlaying(next) {
      playing = next;
      if (!playing) park();
      play.textContent = playing ? '暂停演示' : '播放演示';
      play.setAttribute('aria-pressed', String(playing));
      wake();
    }
    function resize() {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return;
      width = w; height = h; scale = Math.min(devicePixelRatio || 1, 2);
      for (const item of [canvas, base, tags]) { item.width = Math.round(w * scale); item.height = Math.round(h * scale); }
      for (const ctx of [b, context, g]) ctx.setTransform(scale, 0, 0, scale, 0, 0);
      if (!selected) return;
      if (started && !moved) {
        const target = framing();
        if (flight) flight.to = target; else cam = target;
        refine(target);
      }
      backdrop(); draw(); wake();
    }

    /* ---------- 操作 ---------- */
    let press = null; // 本次按下的位置；拖动后松手不算点按
    canvas.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0) return;
      canvas.setPointerCapture(event.pointerId);
      if (spin) { spin = null; clearTimeout(sharpen); sharpen = setTimeout(() => { refine(); backdrop(); draw(); }, 240); }
      mouse = {id:event.pointerId, x:event.clientX, y:event.clientY, time:event.timeStamp, vx:0, vy:0};
      press = {x:event.clientX, y:event.clientY, type:event.pointerType, dragged:false};
    });
    canvas.addEventListener('pointermove', event => {
      if (!mouse && event.pointerType === 'mouse') { point(event); return; }
      if (!mouse || mouse.id !== event.pointerId || !v) return;
      if (!press.dragged && Math.hypot(event.clientX - press.x, event.clientY - press.y) < 6) return;
      press.dragged = true;
      const turn = 1 / (v.radius * rad), dx = (mouse.x - event.clientX) * turn, dy = (event.clientY - mouse.y) * turn;
      const ms = Math.max(8, event.timeStamp - mouse.time);
      mouse = {id:mouse.id, x:event.clientX, y:event.clientY, time:event.timeStamp,
        vx:mix(mouse.vx, dx / ms, .5), vy:mix(mouse.vy, dy / ms, .5)};
      orient(dx, dy);
    });
    canvas.addEventListener('lostpointercapture', event => {
      // 松手后的惯性：速度封顶，最多再滑行约 150 像素
      const speed = mouse && v ? Math.hypot(mouse.vx, mouse.vy) * v.radius * rad : 0;
      if (speed > .25 && !motion.matches && surface && event.timeStamp - mouse.time < 60) {
        const k = Math.min(1, .6 / speed);
        spin = {x:mouse.vx * k, y:mouse.vy * k}; clearTimeout(sharpen);
      }
      mouse = null; turning = true; wake();
    });
    canvas.addEventListener('pointerleave', () => { if (hint || over) { hint = over = null; draw(); } });
    canvas.addEventListener('click', event => { if (!press?.dragged) tap(event); });
    canvas.addEventListener('keydown', event => {
      const step = 10 / cam.zoom;
      const keys = {ArrowLeft:() => orient(-step, 0), ArrowRight:() => orient(step, 0), ArrowUp:() => orient(0, step), ArrowDown:() => orient(0, -step),
        Home:recenter, '+':() => scaleBy(1.4), '-':() => scaleBy(1 / 1.4)};
      if (Object.hasOwn(keys, event.key)) { event.preventDefault(); keys[event.key](); }
    });
    play.addEventListener('click', () => setPlaying(!playing));
    el('plus').addEventListener('click', () => scaleBy(1.4));
    el('minus').addEventListener('click', () => scaleBy(1 / 1.4));
    el('reset').addEventListener('click', () => { if (picking()) onTap({ports:[], lines:[], x:0, y:0}); else recenter(); });
    el('isle')?.addEventListener('click', showIsle);
    document.addEventListener('visibilitychange', () => { last = 0; wake(); });
    motion.addEventListener('change', e => { if (e.matches) { setPlaying(false); if (flight) fly(flight.to, 0); } });
    new ResizeObserver(resize).observe(canvas);
    new IntersectionObserver(entries => { visible = entries[0].isIntersecting; last = 0; wake(); }).observe(canvas);
    setPlaying(playing);

    /* ---------- 开场：地图就绪后从全球推近到所选航线 ---------- */
    function open() {
      if (started) { backdrop(); draw(); wake(); return; }
      const target = framing();
      if (!moved) cam = {lon:wrap(target.lon - 34), lat:clamp(target.lat + 6, -30, 30), zoom:.94, tilt:0};
      started = true;
      if (moved) { arrived = true; backdrop(); draw(); wake(); return; } // 加载期间用户已转动，保留其视角
      arrived = false;
      fly(target, motion.matches ? 0 : 1700);
    }
    /** 普通画法用的海岸线。成功返回 true */
    async function coastline() {
      const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 8000);
      try {
        const res = await fetch('shipping-coast.json?rev=91ffbef199c3', {
          credentials:'omit', referrerPolicy:'no-referrer', signal:controller.signal,
          integrity:'sha256-kf++8ZnDuYJepQfqAFJRZ5N3ZrlawHtRh7OKw7X78zs='
        });
        if (!res.ok) throw Error('coast unavailable');
        const loaded = await res.json();
        if (!loaded?.rings?.length || loaded.scale !== 1000) throw Error('coast format');
        coast = paintCoast(loaded);
        return true;
      } catch { return false; } finally { clearTimeout(timeout); }
    }
    // 先取卫星影像，取不到再用海岸线画。两者都缺时航线仍可查看；重试不改变视角
    async function loadMap() {
      status.replaceChildren('正在加载地图…');
      status.hidden = false;
      let shown = surface ? await surface.load() : false;
      if (!shown) {
        shown = await coastline();
        if (shown) surface = null;
      }
      status.hidden = shown;
      if (!shown) {
        const retry = document.createElement('button');
        retry.type = 'button'; retry.textContent = '重新加载';
        retry.addEventListener('click', loadMap, {once:true});
        status.replaceChildren('地图没加载出来，仍能看航线。', retry);
      }
      refine();
      open();
    }
    status.classList.add('ship-coast-status');
    return {
      available:() => true,
      canPick:() => Boolean(picker),
      /** 选中一个港口；name 为空时取消，回到当前线路 */
      pick(name) {
        if (!picker) return;
        reveal = 1;
        if (name) { report = null; picker.pick(name); } else { picker.clear(); el('caption').textContent = '方向示意 · 非实时船位'; }
        if (name && !links.linked(name).length) { backdrop(); draw(); wake(); } // 没有航线的港口不移动镜头
        else recenter();
      },
      /** 单独画出选中港口到 name 的测算线路；name 为空时回到全部连线 */
      choose(name) {
        if (!picking()) return;
        if (name) picker.choose(name); else picker.pick(picker.port().name);
        reveal = name && !motion.matches ? 0 : 1;
        recenter();
      },
      mark(value) { picker?.clear(); report = value; tagAlpha = 0; recenter(); },
      show(route) {
        const first = !selected;
        if (route.combined) paths.set(route.id, geometry.connect(route, data.ports));
        const same = selected?.id === route.id && !route.combined;
        selected = route; report = null; picker?.clear(); reveal = 1;
        plan = geometry.schedule(paths.get(route.id));
        if (!same) { clock = 0; arrived = false; }
        heavy = Math.max(0, heavy - 1); // 偶尔卡顿不应让镜头从此失效
        if (!playing) { clock = 0; park(); }
        if (!width) resize();
        if (first) { cam = {lon:route.center[0], lat:12, zoom:.94, tilt:0}; resize(); loadMap(); }
        else if (started) recenter();
        else { backdrop(); draw(); wake(); }
      }
    };
  }
  window.HainanShippingGlobe = {mount};
})();
