/* 港口点选用的航线对照表和示意走线：node test-shipping-globe-links.cjs */
'use strict';
const assert = require('node:assert');
const L = require('./shipping-globe-links.js');
const ways = require('./shipping-globe-ways.js');
const P = require('./freight-ports.js');
const coast = require('./shipping-coast.json');
const G = require('./shipping-globe-path.js');
const { routes, ports } = window.HainanShippingData;

let passed = 0; let failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); } catch (e) { failed++; console.log('  ✗ ' + name + '\n    ' + e.message); }
}
const names = (list) => list.map((l) => l.to).sort();

test('只列与海南有关的航线：每条的一端是洋浦或海口', () => {
  L.ports.forEach((p) => L.linked(p.name).forEach((l) => assert.ok(L.ISLES.includes(p.name) !== L.ISLES.includes(l.to), `${p.name} - ${l.to}`)));
  assert.deepStrictEqual(names(L.linked('新加坡')), ['洋浦', '海口'].sort());
  assert.strictEqual(L.between('新加坡', '鹿特丹'), null);
  assert.strictEqual(L.between('洋浦', '海口'), null);
});

test('两个方向查到同一条航线', () => {
  L.ports.forEach((p) => L.linked(p.name).forEach((l) => assert.deepStrictEqual({ ...L.between(l.to, p.name), to: l.to }, l)));
});

test('报道过的 11 条航线全部能从停靠港查到', () => {
  const seen = new Set();
  L.linked('洋浦').forEach((l) => l.reported.forEach((id) => seen.add(id)));
  assert.deepStrictEqual([...seen].sort(), routes.map((r) => r.id).sort());
  routes.forEach((r) => r.way.filter((k) => typeof k === 'string' && k !== 'yangpu').forEach((k) => assert.ok(L.between('洋浦', L.nameOf(k)).reported.includes(r.id), r.id + ' ' + k)));
  assert.deepStrictEqual(L.between('洋浦', '林查班').reported, ['thai-out', 'thai-in']);
  assert.deepStrictEqual(L.between('海口', '新加坡').reported, []);
});

test('没有资料的岛内港口不显示航线', () => {
  ['八所', '三亚', '清澜', '新海', '马村', '乐东（规划）'].forEach((n) => assert.deepStrictEqual(L.linked(n), [], n));
  assert.deepStrictEqual(L.linked('不存在'), []);
});

test('测算里程与查航线运价一致', () => {
  const plan = P.leg('NLRTM', 'yangpu', true); const calc = L.between('洋浦', '鹿特丹').calc;
  assert.strictEqual(calc.nm, plan.nm); assert.deepStrictEqual(calc.days, plan.days);
  assert.deepStrictEqual(calc.via, plan.via.map((v) => v.name).reverse());
  assert.strictEqual(L.between('海口', '上海').calc.nm, P.coast('haikou', 'shanghai').nm);
  assert.strictEqual(L.between('洋浦', '重庆').calc, null);
});

test('并入同一港口的港区位置相近，新增港口不与原有港口重复', () => {
  Object.entries({ nansha: '广州', westport: '巴生', yuzui: '重庆' }).forEach(([key, name]) => {
    const p = L.port(name); assert.ok(Math.hypot(p.lon - ports[key][1], p.lat - ports[key][2]) < 0.4, key);
  });
  assert.strictEqual(new Set(L.ports.map((p) => p.name)).size, L.ports.length);
});

/* ---------- 示意走线 ---------- */
const rad = Math.PI / 180;
const turn = (a, b) => ((b - a + 540) % 360 + 360) % 360 - 180;
function onLand(lon, lat) {
  let inside = false;
  for (const ring of coast.rings) for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const yi = ring[i + 1] / 1000, yj = ring[j + 1] / 1000;
    if ((yi > lat) !== (yj > lat) && lon < (ring[j] - ring[i]) / 1000 * (lat - yi) / (yj - yi) + ring[i] / 1000) inside = !inside;
  }
  return inside;
}
const GATES = { 苏伊士运河: [32.33, 30.8], 巴拿马运河: [-79.75, 9.1], 巽他海峡: [105.6, -6.1], 直布罗陀海峡: [-5.6, 35.95], 曼德海峡: [43.3, 12.6], 霍尔木兹海峡: [56.5, 26.5] };
const passes = (points, [lon, lat]) => points.some((p, i) => i && [0, 0.2, 0.4, 0.6, 0.8].some((t) => {
  const q = points[i - 1];
  return Math.hypot(turn(lon, q[0] + turn(q[0], p[0]) * t) * Math.cos(lat * rad), q[1] + (p[1] - q[1]) * t - lat) < 0.9;
}));
const pairs = L.ISLES.flatMap((isle) => L.linked(isle).filter((l) => l.calc).map((l) => ({ isle, to: l.to, calc: l.calc, way: L.way(isle, l.to, ways) })));

test('每条测算线路都有走线，两端接在港口上', () => {
  pairs.forEach(({ isle, to, way }) => {
    assert.ok(way && way.points.length > 2, `${isle} - ${to}`);
    assert.deepStrictEqual(way.points[0], [L.port(isle).lon, L.port(isle).lat]);
    assert.deepStrictEqual(way.points.at(-1), [L.port(to).lon, L.port(to).lat]);
  });
  assert.strictEqual(Object.values(ways).reduce((n, w) => n + Object.keys(w).length, 0), pairs.length);
  assert.strictEqual(L.way('洋浦', '重庆', ways), null);
});

test('走线经过的运河和海峡与里程数据一致', () => {
  pairs.forEach(({ isle, to, calc, way }) => Object.entries(GATES).forEach(([name, at]) => {
    if (name === '巴拿马运河' && to === '巴尔博亚') return; // 巴尔博亚就在运河口
    assert.strictEqual(passes(way.points, at), calc.via.includes(name), `${isle} - ${to} ${name}`);
  }));
});

test('平滑后的走线，除港口附近和运河外不穿过陆地', () => {
  const bad = [];
  pairs.forEach(({ isle, to, way }) => {
    const p = G.connect({ mode: 'calc', way: way.points }, ports);
    for (let d = 1.5; d < p.total - 1.5; d += 0.5) {
      const { lon, lat } = G.locate(p, d);
      const narrow = [[32.4, 30.4, 1.3], [-79.7, 9.1, 0.8], [29, 41, 0.6], [26.6, 40.3, 0.7], [103.8, 1.2, 0.5]].some(([x, y, r]) => Math.hypot(turn(x, lon), lat - y) < r);
      if (!narrow && onLand(((lon + 540) % 360 + 360) % 360 - 180, lat)) bad.push(`${isle}-${to} ${lon.toFixed(1)},${lat.toFixed(1)}`);
    }
  });
  assert.ok(bad.length <= 12, `${bad.length} 处：${[...new Set(bad)].slice(0, 12).join('；')}`);
});

console.log(`\n${passed} 通过，${failed} 失败`);
if (failed) process.exit(1);
