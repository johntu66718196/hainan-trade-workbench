/* 生成 shipping-globe-ways.js：洋浦、海口到地图上各港口的示意走线。
   只用仓库内的海岸线（shipping-coast.json）在 0.1 度网格上求沿海面的短路径，不联网，不需要其他依赖。
   走线只供地球上画线；页面显示的里程和途经通道仍取 freight-ports-data.js。
   港口清单、海岸线或下面的通道有变动时重新运行：node ops/build-globe-ways.cjs */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const coast = require('../shipping-coast.json');
const Links = require('../shipping-globe-links.js');

const CELL = 0.1, W = 3600, H = 1800, rad = Math.PI / 180;
const SHY = 5; // 离岸不足这么多格时加价，走线不贴岸
// 海岸线数据里看不出的运河和窄水道，逐点打通
const CUTS = [
  [[32.32, 31.6], [32.33, 31.1], [32.32, 30.6], [32.55, 30.0], [32.56, 29.6]], // 苏伊士运河
  [[-79.9, 9.6], [-79.92, 9.2], [-79.6, 9.0], [-79.5, 8.6]], // 巴拿马运河
  [[26.0, 40.0], [26.4, 40.2], [26.7, 40.42], [27.3, 40.6]], // 达达尼尔海峡
  [[28.95, 40.85], [29.03, 41.05], [29.15, 41.4]], // 博斯普鲁斯海峡
  [[103.3, 1.12], [103.75, 1.16], [104.1, 1.27], [104.6, 1.35]], // 新加坡海峡
  [[109.6, 20.08], [110.1, 20.13], [110.6, 20.2], [111.0, 20.22]] // 琼州海峡
];
// 两条路径长短相近的港口，按里程数据经过的通道画线
const GATES = { 苏伊士运河: [32.33, 30.8], 巴拿马运河: [-79.75, 9.1], 巽他海峡: [105.6, -6.1] };
const FORCE = [['洋浦', '纽约', '苏伊士运河'], ['海口', '纽约', '苏伊士运河'], ['海口', '墨尔本', '巽他海峡']];
// 不走北极航线和白令海峡以北
const closed = (lon, lat) => lat > 72 || lat < -62 || (lat > 66 && (lon < -50 || lon > 45));

const col = (lon) => ((Math.floor((lon + 180) / CELL) % W) + W) % W;
const row = (lat) => Math.min(H - 1, Math.max(0, Math.floor((90 - lat) / CELL)));
const lonOf = (x) => -180 + (x + 0.5) * CELL;
const latOf = (y) => 90 - (y + 0.5) * CELL;

/** 逐行求海岸线交点，填出陆地格 */
function paintLand() {
  const cross = Array.from({ length: H }, () => []);
  for (const ring of coast.rings) {
    for (let i = 0, n = ring.length; i < n; i += 2) {
      const x1 = ring[i] / coast.scale, y1 = ring[i + 1] / coast.scale;
      const x2 = ring[(i + 2) % n] / coast.scale, y2 = ring[(i + 3) % n] / coast.scale;
      if (y1 === y2) continue;
      const from = Math.max(0, Math.ceil((90 - Math.max(y1, y2)) / CELL - 0.5)), to = Math.min(H - 1, Math.floor((90 - Math.min(y1, y2)) / CELL - 0.5));
      for (let y = from; y <= to; y++) {
        const lat = latOf(y);
        if ((y1 > lat) !== (y2 > lat)) cross[y].push(x1 + (lat - y1) * (x2 - x1) / (y2 - y1));
      }
    }
  }
  const land = new Uint8Array(W * H);
  cross.forEach((list, y) => {
    list.sort((a, b) => a - b);
    for (let i = 0; i + 1 < list.length; i += 2) {
      for (let x = Math.max(0, Math.ceil((list[i] + 180) / CELL - 0.5)); x < W && lonOf(x) < list[i + 1]; x++) land[y * W + x] = 1;
    }
  });
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (closed(lonOf(x), latOf(y))) land[y * W + x] = 1;
  for (const cut of CUTS) {
    for (let i = 1; i < cut.length; i++) {
      const [a, b] = [cut[i - 1], cut[i]], count = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / CELL * 3);
      for (let k = 0; k <= count; k++) {
        const at = row(a[1] + (b[1] - a[1]) * k / count) * W + col(a[0] + (b[0] - a[0]) * k / count);
        land[at] = land[at + 1] = 0;
      }
    }
  }
  return land;
}
/** 每格离最近陆地的格数，封顶 SHY */
function shore(land) {
  const off = new Uint8Array(W * H).fill(SHY);
  let edge = [];
  for (let i = 0; i < land.length; i++) if (land[i]) { off[i] = 0; edge.push(i); }
  for (let step = 1; step < SHY; step++) {
    const next = [];
    for (const i of edge) {
      const x = i % W, y = (i - x) / W;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (y + dy < 0 || y + dy >= H) continue;
        const j = (y + dy) * W + (x + dx + W) % W;
        if (off[j] > step) { off[j] = step; next.push(j); }
      }
    }
    edge = next;
  }
  return off;
}
function far(lon1, lat1, lon2, lat2) {
  const h = Math.sin((lat2 - lat1) * rad / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin((lon2 - lon1) * rad / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(h))) / rad;
}
/** 最近的海面格 */
function harbour(land, lon, lat) {
  const cx = col(lon), cy = row(lat);
  let best = -1, least = 1e9;
  for (let dy = -14; dy <= 14; dy++) for (let dx = -14; dx <= 14; dx++) {
    const i = (cy + dy) * W + (cx + dx + W) % W, d = Math.hypot(dx * Math.cos(lat * rad), dy);
    if (!land[i] && d < least && sea[i]) { least = d; best = i; }
  }
  if (best < 0) throw Error(`附近没有海面：${lon},${lat}`);
  return best;
}
/** 与外海相连的海面，排除内陆湖和死水 */
function openSea(land) {
  const seen = new Uint8Array(W * H), stack = [row(12) * W + col(112)];
  seen[stack[0]] = 1;
  while (stack.length) {
    const i = stack.pop(), x = i % W, y = (i - x) / W;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (y + dy < 0 || y + dy >= H) continue;
      const j = (y + dy) * W + (x + dx + W) % W;
      if (!land[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
    }
  }
  return seen;
}

const MOVES = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1], [2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [1, -2], [-1, 2], [-1, -2]];
/** 从 start 出发到所有海面格的最短路径（带离岸加价） */
function spread(start, blocked = land) {
  const cost = new Float64Array(W * H).fill(Infinity), back = new Int32Array(W * H).fill(-1);
  const done = new Uint8Array(W * H), buckets = [], unit = 0.02; // 桶宽小于最短一步，出桶即为最短
  const push = (i, c) => { const k = Math.floor(c / unit); (buckets[k] ||= []).push(i); };
  const steps = Array.from({ length: H }, (_, y) => MOVES.map(([dx, dy]) => (y + dy < 0 || y + dy >= H ? Infinity : far(0, latOf(y), dx * CELL, latOf(y + dy)))));
  cost[start] = 0; push(start, 0);
  for (let k = 0; k < buckets.length; k++) {
    const list = buckets[k];
    if (!list) continue;
    for (let n = 0; n < list.length; n++) {
      const i = list[n], c = cost[i];
      if (done[i] || Math.floor(c / unit) !== k) continue;
      done[i] = 1;
      const x = i % W, y = (i - x) / W;
      for (let m = 0; m < MOVES.length; m++) {
        const step = steps[y][m];
        if (step === Infinity) continue;
        const [dx, dy] = MOVES[m], j = (y + dy) * W + (x + dx + W) % W;
        if (blocked[j]) continue;
        if (m > 3) { // 斜走时两侧不能是陆地
          const sx = Math.sign(dx), sy = Math.sign(dy);
          if (blocked[y * W + (x + sx + W) % W] && blocked[(y + sy) * W + x]) continue;
          if (m > 7 && blocked[(y + sy) * W + (x + sx + W) % W]) continue;
        }
        const next = c + step * (1 + 1.2 * (1 - off[j] / SHY));
        if (next < cost[j] - 1e-6) { cost[j] = next; back[j] = i; push(j, next); }
      }
    }
    buckets[k] = undefined;
  }
  return back;
}

/** 大圆上的等分点，经度连续 */
function arc(a, b, t) {
  const d = far(...a, ...b) * rad;
  if (d < 1e-9) return a;
  const p = Math.sin((1 - t) * d) / Math.sin(d), q = Math.sin(t * d) / Math.sin(d);
  const xyz = ([lon, lat], k) => [k * Math.cos(lat * rad) * Math.cos(lon * rad), k * Math.cos(lat * rad) * Math.sin(lon * rad), k * Math.sin(lat * rad)];
  const [m, n] = [xyz(a, p), xyz(b, q)], [x, y, z] = m.map((v, i) => v + n[i]);
  const lon = Math.atan2(y, x) / rad;
  return [lon + 360 * Math.round((a[0] - lon) / 360), Math.atan2(z, Math.hypot(x, y)) / rad];
}
/** 拉直网格折线：两点间大圆不比原路径更靠岸时直连 */
function straighten(cells) {
  const spots = cells.map((i) => [lonOf(i % W), latOf(Math.floor(i / W))]), room = cells.map((i) => off[i]);
  const clear = (i, j) => {
    const need = Math.min(...room.slice(i, j + 1), SHY - 1), count = Math.ceil(far(...spots[i], ...spots[j]) / CELL * 2);
    for (let k = 1; k < count; k++) {
      const [lon, lat] = arc(spots[i], spots[j], k / count);
      if (off[row(lat) * W + col(lon)] < need) return false;
    }
    return true;
  };
  const line = [spots[0]];
  for (let i = 0; i < spots.length - 1;) {
    let step = 1;
    while (i + step * 2 < spots.length && clear(i, i + step * 2)) step *= 2;
    let low = step, high = Math.min(step * 2, spots.length - 1 - i);
    while (high - low > 1) { const mid = (low + high) >> 1; if (clear(i, i + mid)) low = mid; else high = mid; }
    if (high > low && clear(i, i + high)) low = high;
    const a = spots[i], b = spots[i + low], parts = Math.max(1, Math.ceil(far(...a, ...b) / 5));
    for (let k = 1; k <= parts; k++) line.push(k === parts ? b : arc(a, b, k / parts));
    i += low;
  }
  return line;
}

const land = paintLand(), off = shore(land), sea = openSea(land);
const trees = new Map();
function through(gate) {
  if (!trees.has(gate)) trees.set(gate, spread(harbour(land, ...GATES[gate])));
  return trees.get(gate);
}
// 不走两条运河时，当前里程表中受影响的港口都经巽他海峡、好望角。
// 先封住运河，再从好望角向两侧寻路，避免东地中海港口抄近路返回苏伊士。
const blocked = land.slice();
for (const gate of ['苏伊士运河', '巴拿马运河']) {
  const [x, y] = GATES[gate];
  for (let j = row(y) - 2; j <= row(y) + 2; j++) blocked.fill(1, j * W + col(x) - 3, j * W + col(x) + 4);
}
const cape = spread(harbour(land, 19, -35.45), blocked);
const sunda = harbour(land, ...GATES['巽他海峡']);
const trace = (tree, from) => { const cells = []; for (let i = from; i !== -1; i = tree[i]) cells.push(i); return cells; };
const encode = cells => straighten(cells).flatMap(([lon, lat]) => [Math.round(((lon + 540) % 360 - 180) * 100), Math.round(lat * 100)]);
const out = {};
for (const isle of Links.ISLES) {
  const home = Links.port(isle), start = harbour(land, home.lon, home.lat), back = spread(start);
  out[isle] = {};
  const toCape = [...trace(through('巽他海峡'), start), ...trace(cape, sunda).slice(1)];
  for (const { to, bypass } of Links.linked(isle).filter((l) => l.calc)) {
    const port = Links.port(to), end = harbour(land, port.lon, port.lat), gate = FORCE.find((f) => f[0] === isle && f[1] === to)?.[2];
    // 指定通道的：两段都从通道算起，再接上
    const cells = gate ? [...trace(through(gate), start), ...trace(through(gate), end).reverse().slice(1)] : trace(back, end).reverse();
    if (cells[0] !== start || cells.at(-1) !== end) throw Error(`${isle} 到 ${to} 不连通`);
    const standard = encode(cells);
    if (!bypass) { out[isle][to] = standard; continue; }
    const tail = trace(cape, end).reverse();
    if (bypass.via[0] !== '巽他海峡' || bypass.via[1] !== '好望角' || tail[0] !== toCape.at(-1)) {
      throw Error(`${isle} 到 ${to} 的绕行通道需要复核`);
    }
    out[isle][to] = {standard, bypass:encode([...toCape, ...tail.slice(1)])};
  }
}
const rows = Object.entries(out).map(([isle, ways]) => `  "${isle}": {\n${Object.entries(ways).map(([to, line]) => `    "${to}": ${JSON.stringify(line)}`).join(',\n')}\n  }`).join(',\n');
const text = `/* 由 ops/build-globe-ways.cjs 生成，勿手改。洋浦、海口到各港的示意走线：经度、纬度依次排列，单位为百分之一度，不含两端港口。\n   按海岸线求得，只用于画线，不是船公司的实际航线，不作里程依据。 */\n(function (root) {\n'use strict';\nconst ways = {\n${rows}\n};\n` +
  "if (typeof module !== 'undefined' && module.exports) module.exports = ways;\nelse root.HainanGlobeWays = ways;\n})(typeof window !== 'undefined' ? window : globalThis);\n";
fs.writeFileSync(path.join(root, 'shipping-globe-ways.js'), text);
console.log(Object.entries(out).map(([k, v]) => `${k} ${Object.keys(v).length} 条`).join('，') + `，${(text.length / 1024).toFixed(0)} KB`);
