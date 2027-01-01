/** 港口航程：港口搜索、两种路径的海运里程和航行天数。里程取自 freight-ports-data.js，不含运价 */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const data = node ? require('./freight-ports-data.js') : root.HainanSeaPortsData;

  const KNOTS = { slow: 14, fast: 18 }; // 折算航行天数的航速（节），工具口径
  const PASSAGE = {
    S: '苏伊士运河', P: '巴拿马运河', M: '马六甲海峡', U: '巽他海峡', B: '曼德海峡', G: '直布罗陀海峡',
    H: '好望角', C: '麦哲伦海峡', O: '霍尔木兹海峡', T: '博斯普鲁斯海峡', D: '达达尼尔海峡'
  };
  const ports = data.ports.map(([code, name, en, country, region, cells, alias]) => ({ code, name, en, country, region, cells: cells.split(' '), alias: alias || '' }));
  const byCode = new Map(ports.map((p) => [p.code, p]));
  const find = (code) => byCode.get(code) || null;
  const places = (zone) => data.places.filter((p) => p.zone === zone);

  /* ---------- 搜索 ---------- */
  const norm = (s) => String(s == null ? '' : s).normalize('NFKC').toLowerCase().replace(/[\s.'’-]+/g, '');
  const keys = new Map(ports.map((p) => [p.code, { names: [p.name, p.en, p.code, ...p.alias.split('、')].map(norm).filter(Boolean), country: norm(p.country) }]));
  /** 相符程度：完全相符为0，港名、英文名、代码、别名开头相符为1，国家和地区开头相符为2，其余包含为3，不符为-1 */
  function rank(port, q) {
    const { names, country } = keys.get(port.code);
    if ([...names, country].includes(q)) return 0;
    if (names.some((k) => k.startsWith(q))) return 1;
    if (country.startsWith(q)) return 2;
    return [...names, country].some((k) => k.includes(q)) ? 3 : -1;
  }
  const match = (q) => ports.map((port) => ({ port, r: rank(port, q) })).filter((x) => x.r >= 0).sort((a, b) => a.r - b.r).map((x) => x.port);
  /** 未输入时列出全部；“鹿特丹港”等带“港”字而查不到的，去掉“港”字再查 */
  function search(text) {
    if (!String(text == null ? '' : text).trim()) return ports;
    const q = norm(text);
    if (!q) return [];
    const hit = match(q);
    return hit.length || !/.港$/.test(q) ? hit : match(q.slice(0, -1));
  }

  /* ---------- 里程和天数 ---------- */
  const round10 = (n) => Math.max(10, Math.round(n / 10) * 10);
  const days = (nm) => ({ min: Math.ceil(nm / (KNOTS.fast * 24)), max: Math.ceil(nm / (KNOTS.slow * 24)) });
  const daysText = (d) => (d.min === d.max ? `约${d.min}天` : `${d.min}至${d.max}天`);
  /** 起运港到一个目的港。canal 为 false 时取不经苏伊士、巴拿马运河的航线 */
  function leg(code, placeId, canal) {
    const port = find(code);
    const i = data.places.findIndex((p) => p.id === placeId);
    if (!port || i < 0) return null;
    const [short, plain] = port.cells[i].split('/');
    const cell = canal || !plain ? short : plain;
    const raw = parseInt(cell, 10);
    const nm = round10(raw);
    return { raw, nm, days: days(nm), via: [...cell.matchAll(/([A-Z])(\d+)/g)].map((m) => ({ name: PASSAGE[m[1]], at: Number(m[2]) })), canalMatters: Boolean(plain) };
  }
  /** 海南港口至内地港口 */
  function coast(isle, land) {
    const row = data.inner[isle];
    if (!row || !row[land]) return null;
    const nm = round10(row[land]);
    return { nm, days: days(nm) };
  }
  /** 直接进内地，与经海南加工后再运往内地的比较；全程里程为两段显示值之和，天数按全程里程折算 */
  function plan({ from, isle, land, canal }) {
    const direct = leg(from, land, canal);
    const first = leg(from, isle, canal);
    const second = coast(isle, land);
    if (!second || !direct || !first) return null;
    const nm = first.nm + second.nm;
    const total = { nm, days: days(nm) };
    return { from: find(from), isle: data.places.find((p) => p.id === isle), land: data.places.find((p) => p.id === land), direct, first, second, total, more: total.nm - direct.nm, canalMatters: direct.canalMatters || first.canalMatters };
  }

  /** 港口名称加国家和地区；国家和地区名已含港名的，只写国家和地区 */
  const label = (p) => (p.country.includes(p.name) ? p.country : `${p.name}（${p.country}）`);
  const api = { KNOTS, ports, places, find, search, leg, coast, plan, label, days, daysText };
  if (node) module.exports = api;
  else root.HainanSeaPorts = api;
})(typeof window !== 'undefined' ? window : globalThis);
