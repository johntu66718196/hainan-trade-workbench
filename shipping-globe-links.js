/* 海南港口与其他港口之间的航线对照表，供演示图点选。只列与海南有关的航线，海外港口之间不列。
   reported：公开报道过的航线，取自 shipping-routes.js；calc：可测算里程的线路，取自 freight-ports-data.js，不代表有船在开。 */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  if (node && !root.HainanShippingData) { root.window ||= root; require('./shipping-routes.js'); }
  const data = root.HainanShippingData, spots = node ? require('./shipping-globe-ports.js') : root.HainanGlobePorts;
  const sea = node ? require('./freight-ports.js') : root.HainanSeaPorts;

  const ISLES = ['洋浦', '海口'];
  // 航线资料中的港区并入地图上的同一港口
  const SAME = {nansha:'广州', westport:'巴生', yuzui:'重庆'};
  // 航线资料中有、主要港口清单中没有的港口：[英文名, 国家和地区]
  const EXTRA = {yangpu:['Yangpu', '中国海南儋州'], khalifa:['Khalifa Port', '阿联酋'], caimep:['Cai Mep', '越南'], uswest:['Long Beach', '美国'],
    chongqing:['Chongqing', '中国'], liujing:['Nanning Liujing', '中国']};
  // 内地港口在里程数据中的编号
  const COAST = {广州:'nansha', 深圳:'yantian', 钦州:'qinzhou', 厦门:'xiamen', 宁波:'ningbo', 上海:'shanghai', 青岛:'qingdao', 天津:'tianjin', 大连:'dalian'};

  const nameOf = key => SAME[key] || data.ports[key][0];
  const ports = new Map([
    ...spots.map(([name, lon, lat, level, english, country]) => [name, {name, lon, lat, level, english, country}]),
    ...Object.entries(EXTRA).map(([key, [english, country]]) => {
      const [name, lon, lat] = data.ports[key];
      return [name, {name, lon, lat, level:name === '洋浦' ? 1 : 3, english, country}];
    })
  ]);
  // 地图上的“奥克兰”是 Auckland，不能按运价表的先后顺序选到美国 Oakland。
  const byName = new Map();
  for (const name of ports.keys()) {
    const matches = sea.ports.filter(p => p.name === name);
    const exact = matches.length > 1 ? matches.filter(p => p.country === ports.get(name).country) : matches;
    if (exact.length === 1) byName.set(name, exact[0]);
  }
  const placeId = name => sea.places('isle').find(p => p.name === name).id;

  /** 海南港口 isle 与 other 之间的测算资料；没有里程数据时为 null */
  function measure(isle, other, canal = true) {
    if (COAST[other]) {
      const row = sea.coast(placeId(isle), COAST[other]);
      return row && {nm:row.nm, days:row.days, via:[], coast:COAST[other], isle:placeId(isle)};
    }
    const port = byName.get(other);
    if (!port) return null;
    const {nm, days, via, canalMatters} = sea.leg(port.code, placeId(isle), canal);
    return {nm, days, via:via.map(v => v.name).reverse(), code:port.code, isle:placeId(isle), canalMatters};
  }

  const table = new Map([...ports.keys()].map(name => [name, new Map()]));
  const join = (a, b, change) => {
    for (const [from, to] of [[a, b], [b, a]]) {
      const old = table.get(from).get(to) || {to, reported:[], calc:null};
      table.get(from).set(to, change(old));
    }
  };
  for (const route of data.routes) {
    const calls = [...new Set(route.way.filter(p => typeof p === 'string').map(nameOf))];
    for (const isle of calls.filter(name => ISLES.includes(name)))
      for (const other of calls) if (other !== isle) join(isle, other, old => ({...old, reported:[...old.reported, route.id]}));
  }
  for (const isle of ISLES) for (const other of ports.keys()) {
    const calc = measure(isle, other);
    if (calc) {
      const bypass = calc.canalMatters ? measure(isle, other, false) : null;
      join(isle, other, old => ({...old, calc, bypass}));
    }
  }

  const option = (link, canal) => !canal && link?.bypass ? {...link, calc:link.bypass} : link;
  const canalAllowed = () => root.HainanFreightQuotes?.canalAllowed?.() !== false;
  const linked = (name, canal = canalAllowed()) => Array.from(table.get(name)?.values() || [], link => option(link, canal));
  const between = (a, b, canal = canalAllowed()) => option(table.get(a)?.get(b) || null, canal);
  function counts(name) {
    const all = linked(name), reported = all.filter(l => l.reported.length).length;
    return {total:all.length, reported, estimated:all.length - reported};
  }
  /** 画线用的端点和示意点，由海南港口起 */
  function way(a, b, ways = root.HainanGlobeWays, canal = canalAllowed()) {
    const isle = ISLES.includes(a) ? a : b, other = isle === a ? b : a, entry = ways?.[isle]?.[other];
    const line = Array.isArray(entry) ? entry : (canal ? entry?.standard : entry?.bypass);
    if (!line) return null;
    const middle = [];
    for (let i = 0; i < line.length; i += 2) middle.push([line[i] / 100, line[i + 1] / 100]);
    const end = name => [ports.get(name).lon, ports.get(name).lat];
    return {isle, other, points:[end(isle), ...middle, end(other)]};
  }

  const api = {ISLES, ports:[...ports.values()], port:name => ports.get(name) || null, nameOf, linked, between, counts, canalAllowed, way};
  if (node) module.exports = api;
  else root.HainanGlobeLinks = api;
})(typeof window !== 'undefined' ? window : globalThis);
