/**
 * 港口航程测试：距离数据完整性、港口搜索、两种路径的里程和航行天数
 */
'use strict';
const assert = require('assert');
const data = require('./freight-ports-data.js');
const R = require('./freight-ports.js');

let passed = 0;
let failed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { failed++; console.error(`  ✗ ${name}\n    ${e.message}`); }
};
process.on('exit', () => { if (failed) { console.error(`\n${failed} 项未通过。`); process.exitCode = 1; } });
const names = (list) => list.map((p) => p.name);
const near = (value, ref, pct, label) => assert.ok(Math.abs(value - ref) / ref <= pct / 100, `${label}：${value}，参照${ref}`);
const plan = (from, isle, land, canal = true) => R.plan({ from, isle, land, canal });

console.log('港口航程测试');

test('数据完整：每个起运港到每个目的港都有里程，代码不重复', () => {
  assert.ok(data.ports.length >= 150);
  assert.strictEqual(new Set(data.ports.map((p) => p[0])).size, data.ports.length);
  data.ports.forEach((p) => {
    assert.match(p[0], /^[A-Z]{5}$/);
    const cells = p[5].split(' ');
    assert.strictEqual(cells.length, data.places.length, p[1]);
    cells.forEach((c) => assert.match(c, /^\d+([A-Z]\d+)*(\/\d+([A-Z]\d+)*)?$/, `${p[1]} ${c}`));
  });
  assert.deepStrictEqual(data.places.filter((p) => p.zone === 'isle').map((p) => p.name), ['洋浦', '海口']);
});

test('数据合理：途经通道按顺序排列且在全程之内；不经运河的不短于最短航线', () => {
  data.ports.forEach(([code]) => data.places.forEach((to) => {
    const [short, plain] = [true, false].map((canal) => R.leg(code, to.id, canal));
    [short, plain].forEach((l) => l.via.forEach((v, i) => {
      assert.ok(v.name && v.at > 0 && v.at < l.raw, `${code} ${to.id} ${v.name}`);
      if (i) assert.ok(v.at >= l.via[i - 1].at, `${code} ${to.id} 顺序`);
    }));
    assert.ok(plain.raw >= short.raw, `${code} ${to.id}`);
    assert.ok(!plain.via.some((v) => /运河/.test(v.name)), `${code} ${to.id} 仍经运河`);
  }));
});

test('与公开里程相符：上海—鹿特丹约10,600海里，上海—桑托斯约11,121海里', () => {
  near(R.leg('NLRTM', 'shanghai', true).raw, 10600, 2, '鹿特丹');
  near(R.leg('BRSSZ', 'shanghai', true).raw, 11121, 2, '桑托斯');
});

test('运河两侧不接错：巴尔博亚到亚洲不经巴拿马运河，科隆经过', () => {
  const has = (code) => R.leg(code, 'shanghai', true).via.some((v) => v.name === '巴拿马运河');
  assert.strictEqual(has('PABLB'), false);
  assert.strictEqual(has('PAONX'), true);
  assert.ok(R.leg('PABLB', 'shanghai', false).raw < 9000);
});

test('海口东去不折返：海口—南沙不超过300海里，洋浦比海口远', () => {
  assert.ok(data.inner.haikou.nansha <= 300);
  assert.ok(data.inner.yangpu.nansha > data.inner.haikou.nansha);
});

test('搜索：中文、英文、代码、国家和地区均可，忽略大小写和空格', () => {
  assert.strictEqual(R.search('桑托斯')[0].code, 'BRSSZ');
  ['santos', ' SANTOS ', 'brssz'].forEach((q) => assert.strictEqual(R.search(q)[0].code, 'BRSSZ', q));
  assert.strictEqual(R.search('los  angeles')[0].code, 'USLAX');
  const br = R.search('巴西');
  const all = data.ports.filter((p) => p[3] === '巴西').length;
  assert.ok(all >= 7 && br.slice(0, all).every((p) => p.country === '巴西')); // 其后是马来西亚的巴西古当
  assert.deepStrictEqual(names(br.slice(all)), ['巴西古当']);
  assert.deepStrictEqual(R.search('没有这个港'), []);
  assert.strictEqual(R.search('').length, data.ports.length);
});

test('搜索排序：港名开头相符的在前；同名港口都列出', () => {
  assert.strictEqual(R.search('新加坡')[0].code, 'SGSIN');
  assert.deepStrictEqual(R.search('奥克兰').map((p) => p.country).sort(), ['新西兰', '美国'].sort());
  assert.strictEqual(R.search('巴')[0].name[0], '巴');
  assert.ok(names(R.search('ham')).includes('汉堡'));
});

test('搜索：全角字母、“港”字后缀、常用别名和正式代码', () => {
  const first = (q, code) => assert.strictEqual((R.search(q)[0] || {}).code, code, q);
  first('ｓａｎｔｏｓ', 'BRSSZ'); first('鹿特丹港', 'NLRTM'); first('香港', 'HKHKG'); first('st. petersburg', 'RULED');
  first('kuala lumpur', 'MYPKG'); first('孟买', 'INNSA'); first('迪拜', 'AEJEA'); first('海参崴', 'RUVVO');
  first('SADMM', 'SADMM'); first('KHKOS', 'KHKOS');
  assert.deepStrictEqual(R.search('港'), R.search('港').filter((p) => /港/.test(p.name + p.country)));
});

test('搜索：正则符号按普通字符处理', () => {
  ['(', '[', '*', '\\', '.'].forEach((q) => assert.doesNotThrow(() => R.search(q), q));
  assert.deepStrictEqual(R.search('.*'), []);
});

test('两种路径：经海南的全程等于两段之和，差额与显示值一致', () => {
  const p = plan('BRSSZ', 'yangpu', 'shanghai');
  assert.strictEqual(p.total.nm, p.first.nm + p.second.nm);
  assert.strictEqual(p.more, p.total.nm - p.direct.nm);
  [p.direct, p.first, p.second].forEach((l) => assert.strictEqual(l.nm % 10, 0));
  assert.deepStrictEqual(p.first.via.map((v) => v.name), ['好望角', '巽他海峡']);
});

test('航行天数：按14至18节折算，不足1天按1天；全程按总里程折算', () => {
  assert.deepStrictEqual(R.days(10180), { min: 24, max: 31 });
  assert.deepStrictEqual(R.days(280), { min: 1, max: 1 });
  assert.deepStrictEqual(R.days(432), { min: 1, max: 2 });
  R.ports.forEach((o) => R.places('isle').forEach((i) => R.places('land').forEach((l) => {
    const p = plan(o.code, i.id, l.id);
    assert.deepStrictEqual(p.total.days, R.days(p.total.nm));
    if (p.more === 0) assert.deepStrictEqual(p.total.days, p.direct.days, o.name + i.name + l.name);
  })));
  assert.strictEqual(R.daysText({ min: 24, max: 31 }), '24至31天');
  assert.strictEqual(R.daysText({ min: 1, max: 1 }), '约1天');
});

test('不经运河：只对原本经过运河的航线提供；鹿特丹改经好望角', () => {
  assert.strictEqual(plan('BRSSZ', 'yangpu', 'shanghai').canalMatters, false);
  const p = plan('NLRTM', 'yangpu', 'shanghai');
  assert.strictEqual(p.canalMatters, true);
  const q = plan('NLRTM', 'yangpu', 'shanghai', false);
  assert.ok(q.direct.nm > p.direct.nm);
  assert.ok(q.direct.via.some((v) => v.name === '好望角'));
});

test('无效输入：未知港口返回空，不抛错', () => {
  assert.strictEqual(plan('XXXXX', 'yangpu', 'shanghai'), null);
  assert.strictEqual(plan('BRSSZ', 'shanghai', 'yangpu'), null);
  assert.strictEqual(plan('constructor', 'yangpu', 'shanghai'), null);
});

if (!failed) console.log(`\n全部 ${passed} 项断言通过。`);
