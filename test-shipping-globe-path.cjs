/**
 * 航线演示图的几何和节奏：平滑后不得比人工布点更靠陆地，港口、分段和演示时刻须准确
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const G = require('./shipping-globe-path.js');

let passed = 0;
let failed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { failed++; console.error(`  ✗ ${name}\n    ${e.message}`); }
};
const read = (name) => fs.readFileSync(path.join(__dirname, name), 'utf8');
const box = {};
new Function('window', read('shipping-routes.js'))(box);
const { ports, routes } = box.HainanShippingData;
const coast = JSON.parse(read('shipping-coast.json'));

/** 奇偶规则判断是否在陆地上 */
const rings = coast.rings.map((r) => {
  const xs = r.filter((_, i) => i % 2 === 0); const ys = r.filter((_, i) => i % 2);
  return { r, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
});
function onLand(lon, lat) {
  const x = ((((lon + 180) % 360) + 360) % 360 - 180) * coast.scale; const y = lat * coast.scale;
  let inside = false;
  for (const { r, x0, x1, y0, y1 } of rings) {
    if (x < x0 || x > x1 || y < y0 || y > y1) continue;
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      if ((r[i + 1] > y) !== (r[j + 1] > y) && x < (r[j] - r[i]) * (y - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) inside = !inside;
    }
  }
  return inside;
}
/** 原折线在陆地上的长度占比，供对照 */
function rawLand(route) {
  const pts = [];
  route.way.forEach((w) => { const [x, y] = typeof w === 'string' ? ports[w].slice(1) : w; const last = pts.at(-1); pts.push([last ? x + 360 * Math.round((last[0] - x) / 360) : x, y]); });
  let hit = 0; let all = 0;
  for (let i = 1; i < pts.length; i++) {
    const n = Math.ceil(Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) / 0.1);
    for (let k = 0; k <= n; k++) { all++; if (onLand(pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k / n, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k / n)) hit++; }
  }
  return hit / all;
}

console.log('航线演示图测试');

test('每条线路：港口齐全、顺序不变，首尾和各港都在线上', () => {
  routes.forEach((route) => {
    const p = G.connect(route, ports);
    assert.deepStrictEqual(p.stops.map((s) => s.label), route.stops, route.id);
    assert.strictEqual(p.legs.length, p.stops.length - 1, route.id);
    assert.strictEqual(p.stops[0].distance, 0);
    assert.ok(Math.abs(p.stops.at(-1).distance - p.total) < 1e-9);
    p.stops.forEach((s) => {
      const at = G.locate(p, s.distance);
      assert.ok(Math.abs(at.lon - s.lon) < 1e-6 && Math.abs(at.lat - s.lat) < 1e-6, `${route.id} ${s.label}`);
    });
  });
});

test('海运段平滑后不比人工布点更多地压到陆地', () => {
  routes.filter((r) => r.mode === 'sea').forEach((route) => {
    const p = G.connect(route, ports);
    const before = rawLand(route);
    let hit = 0; let all = 0;
    for (let d = 0; d <= p.total; d += 0.1) { const at = G.locate(p, d); all++; if (onLand(at.lon, at.lat)) hit++; }
    assert.ok(hit / all <= before + 0.004, `${route.id}：平滑前 ${(before * 100).toFixed(2)}%，平滑后 ${(hit / all * 100).toFixed(2)}%`);
  });
});

test('铁海联运在钦州换段，平陆运河全程为水运', () => {
  const kinds = (id) => G.connect(routes.find((r) => r.id === id), ports).legs.map((l) => l.kind);
  assert.deepStrictEqual(kinds('north'), ['sea', 'rail']);
  assert.deepStrictEqual(kinds('south'), ['rail', 'sea']);
  assert.deepStrictEqual(kinds('pinglu'), ['river']);
});

test('南向回放：洋浦以后标为待确认段', () => {
  const south = routes.find((r) => r.id === 'south'); const out = routes.find((r) => r.id === 'thai-out');
  const way = [...south.way, ...out.way.slice(1)];
  const story = G.connect({ ...south, way, story: { step: 'yangpu' } }, ports).legs.map((l) => l.kind);
  assert.deepStrictEqual(story, ['rail', 'sea', 'pending', 'pending']);
  assert.ok(!G.connect({ ...south, way }, ports).legs.some((l) => l.kind === 'pending'));
});

test('跨太平洋线路经度连续，不绕回大西洋', () => {
  const { nodes } = G.connect(routes.find((r) => r.id === 'pacific'), ports);
  for (let i = 1; i < nodes.length; i++) assert.ok(Math.abs(nodes[i].lon - nodes[i - 1].lon) < 1.5);
  assert.ok(nodes.at(-1).lon > 180);
});

test('演示节奏：只前进不后退，到港停留，终点停在末港', () => {
  routes.forEach((route) => {
    const p = G.connect(route, ports); const s = G.schedule(p);
    let last = 0;
    for (let t = 0; t <= s.length; t += 40) {
      const now = s.at(t);
      assert.ok(now.distance >= last - 1e-9 && now.distance <= p.total + 1e-9, `${route.id} ${t}`);
      assert.ok(now.drawn >= 0 && now.drawn <= 1 && now.alpha >= 0 && now.alpha <= 1 && now.since >= 0);
      assert.ok(now.port >= 0 && now.port < p.stops.length);
      last = now.distance;
    }
    assert.strictEqual(s.at(s.arrive + 10).port, p.stops.length - 1, route.id);
    assert.ok(s.length < 24000, `${route.id} 一轮 ${s.length} 毫秒`);
  });
});

test('主要港口：名称、国家与第一期港口清单一致，坐标有效，不重复', () => {
  const list = require('./shipping-globe-ports.js'); const P = require('./freight-ports.js');
  assert.strictEqual(new Set(list.map((p) => p[0] + p[5])).size, list.length);
  list.forEach(([name, lon, lat, level, en, country]) => {
    assert.ok(Math.abs(lon) <= 180 && Math.abs(lat) < 70 && [1, 2, 3, 4, 5].includes(level), name);
    if (level > 3) assert.ok(country.startsWith('中国海南') && lon > 108.5 && lon < 111.1 && lat > 18.1 && lat < 20.2, name);
    else if (country !== '中国') assert.ok(P.ports.some((q) => q.name === name && q.en === en && q.country === country), name);
  });
  assert.deepStrictEqual(list.filter((p) => p[3] > 3 || p[0] === '海口').map((p) => p[0]).sort(), ['海口', '八所', '三亚', '清澜', '龙湾', '金牌', '乐东（规划）', '新海', '马村', '铺前', '乌场', '新村', '南山', '红塘'].sort());
});

console.log(`\n${passed} 通过，${failed} 失败`);
if (failed) process.exit(1);
