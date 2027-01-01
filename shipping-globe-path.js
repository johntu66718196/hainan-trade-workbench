/* 示意线的几何和演示节奏：平滑折线、按运输方式分段、换算演示时刻。不含画面，便于测试。
   way 是人工布置的示意点，平滑只为观感，不代表实际航迹。 */
(function (root) {
  'use strict';
  const rad = Math.PI / 180;
  const STEP = .3; // 相邻节点的最大间距（度）
  const DRAW = 1100, HOLD = 1700, FADE = 450, DWELL = 750; // 演示各段的毫秒数

  const gap = (a, b) => Math.hypot((b[0] - a[0]) * Math.cos((a[1] + b[1]) * rad / 2), b[1] - a[1]);

  /** 削去折角，两端不动。每次最多从折点退后 most 度，窄水道不会被抄近路 */
  function soften(points, rounds = 3, most = 1.6) {
    let line = points;
    for (let n = 0; n < rounds && line.length > 2; n++) {
      const next = [line[0]];
      for (let i = 0; i < line.length - 1; i++) {
        const a = line[i], b = line[i + 1], size = gap(a, b) || 1;
        const cut = Math.min(.25, most / (n + 1) / size);
        const at = t => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        if (i > 0) next.push(at(cut));
        if (i < line.length - 2) next.push(at(1 - cut));
      }
      next.push(line.at(-1));
      line = next;
    }
    return line;
  }

  /**
   * 把示意点连成可绘制的路径。
   * nodes：{lon, lat, distance}；stops：另有 key、label；legs：相邻两港之间的 {from, to, kind}
   * kind 为 sea、river、rail、calc（测算线路）或 pending（回放中尚无凭证的后续段）
   */
  function connect(route, ports) {
    const spots = [], ends = route.mode === 'calc' ? [0, route.way.length - 1] : [];
    route.way.forEach((name, i) => {
      const port = typeof name === 'string' ? ports[name] : null;
      const [reported, lat] = port ? port.slice(1) : name;
      // 跨日期变更线时展开经度，太平洋航线才不会绕回大西洋
      const lon = spots.length ? reported + 360 * Math.round((spots.at(-1).lon - reported) / 360) : reported;
      // 测算线路全部用坐标给出，首尾两点即两个港口
      const end = ends.includes(i) ? route.stops?.[i && 1] || '港口' : '';
      spots.push({lon, lat, key: port ? name : end, label: port ? port[0] : end});
    });
    const nodes = [], stops = [], legs = [];
    let total = 0, rail = Boolean(route.railTo), pending = false, open = [];
    const add = (lon, lat) => {
      if (nodes.length) total += gap([nodes.at(-1).lon, nodes.at(-1).lat], [lon, lat]);
      nodes.push({lon, lat, distance: total});
    };
    const finish = () => {
      if (open.length < 2) return;
      const line = route.mode === 'calc' ? soften(open, 3, .35) : soften(open); // 算出的走线贴近水道，只略微修圆
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1], b = line[i], count = Math.max(1, Math.ceil(gap(a, b) / STEP));
        for (let k = 1; k <= count; k++) add(a[0] + (b[0] - a[0]) * k / count, a[1] + (b[1] - a[1]) * k / count);
      }
    };
    for (const spot of spots) {
      open.push([spot.lon, spot.lat]);
      if (!spot.key) continue;
      if (!nodes.length) add(spot.lon, spot.lat);
      else {
        const from = total;
        finish();
        legs.push({from, to: total, kind: pending ? 'pending' : rail ? 'rail' : ['river', 'calc'].includes(route.mode) ? route.mode : 'sea'});
      }
      stops.push({lon: spot.lon, lat: spot.lat, distance: total, key: spot.key, label: spot.label});
      if (spot.key === 'qinzhou') rail = !rail;
      // 南向回放只有洋浦到港记录，其后的国际段没有交接和装船凭证
      if (spot.key === 'yangpu' && route.story && route.railTo) pending = true;
      open = [[spot.lon, spot.lat]];
    }
    return {nodes, stops, legs, total};
  }

  /** 路径上距起点 distance 处的经纬度 */
  function locate(path, distance) {
    const {nodes, total} = path, d = Math.min(total, Math.max(0, distance));
    let low = 0, high = nodes.length - 1;
    while (high - low > 1) {
      const mid = (low + high) >> 1;
      if (nodes[mid].distance <= d) low = mid;
      else high = mid;
    }
    const a = nodes[low], b = nodes[high], t = (d - a.distance) / (b.distance - a.distance || 1);
    return {lon: a.lon + (b.lon - a.lon) * t, lat: a.lat + (b.lat - a.lat) * t, distance: d, index: low};
  }

  const ease = t => t < .5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2;

  /** 演示节奏：先画线，再逐港行驶和停留，到终点后稍停再重来。时长只为看清，不按实际航期 */
  function schedule(path) {
    const parts = [];
    let clock = DRAW;
    path.legs.forEach((leg, i) => {
      const time = 1500 + 8500 * (leg.to - leg.from) / (path.total || 1);
      parts.push({start: clock, end: clock + time, from: leg.from, to: leg.to, stop: i + 1});
      clock += time + (i < path.legs.length - 1 ? DWELL : 0);
    });
    const arrive = clock, length = arrive + HOLD + FADE;
    return {
      length, draw: DRAW, arrive, leave: arrive + HOLD,
      /** time 毫秒处：drawn 已画出的比例；distance 位置；port 与 since 为最近停靠的港和已停时长；alpha 透明度 */
      at(time) {
        const t = Math.min(length, Math.max(0, time));
        if (t < DRAW) return {drawn: ease(t / DRAW), distance: 0, port: 0, since: t, alpha: Math.min(1, t / 260)};
        const alpha = t > arrive + HOLD ? 1 - (t - arrive - HOLD) / FADE : 1;
        for (const part of parts) {
          if (t < part.start) break;
          if (t < part.end) {
            const k = ease((t - part.start) / (part.end - part.start));
            return {drawn: 1, distance: part.from + (part.to - part.from) * k, port: part.stop - 1, since: t - part.start + DWELL, alpha};
          }
          if (part.stop === parts.length || t < parts[part.stop].start)
            return {drawn: 1, distance: part.to, port: part.stop, since: t - part.end, alpha};
        }
        return {drawn: 1, distance: path.total, port: path.stops.length - 1, since: 0, alpha};
      }
    };
  }

  const api = {connect, locate, schedule, soften};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.HainanGlobePath = api;
})(typeof window !== 'undefined' ? window : globalThis);
