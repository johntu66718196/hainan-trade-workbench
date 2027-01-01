/* 演示图的港口点选层：选中一个港口后，与它有航线的港口标绿并连线；再选一条，单独画出。
   只管画面和命中判断。镜头、底图和刷新由 shipping-globe.js 负责，右侧资料由 shipping-links.js 负责。 */
(() => {
  'use strict';
  const tau = Math.PI * 2;
  const GREEN = '#6fe0a6', GOLD = '#ffd083', DARK = '#08222b';
  const FONT = '"PingFang SC","Segoe UI","Microsoft YaHei UI","Microsoft YaHei","Noto Sans SC",sans-serif';
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

  /** paths：报道航线的路径；project：按当前视角投影；links、geometry 见同名模块 */
  function create({links, geometry, data, paths, project}) {
    const cache = new Map();
    let port = null, chosen = null, lines = [], spots = [];

    /** 测算走线，由 a 画到 b */
    const calcPath = (a, b) => {
      const way = links.way(a, b);
      if (!way) return null;
      const points = way.isle === a ? way.points : [...way.points].reverse();
      return geometry.connect({mode:'calc', way:points, stops:[a, b]}, data.ports);
    };
    /** 报道航线中两港之间的一段 */
    function reportedPath(id, a, b) {
      const full = paths.get(id), at = name => full.stops.find(s => links.nameOf(s.key) === name);
      const [from, to] = [at(a), at(b)].sort((p, q) => p.distance - q.distance);
      const inner = full.nodes.filter(n => n.distance > from.distance && n.distance < to.distance);
      const nodes = [from, ...inner, to].map(n => ({lon:n.lon, lat:n.lat, distance:n.distance - from.distance}));
      return {nodes, total:to.distance - from.distance};
    }
    /** 某港口的全部连线。有报道的画报道航线，其余画测算线路 */
    function linesOf(name) {
      const key = Number(links.canalAllowed()) + ':' + name;
      if (!cache.has(key)) cache.set(key, links.linked(name).flatMap(({to, reported}) =>
        (reported.length ? reported.map(id => ({to, id, path:reportedPath(id, name, to)})) : [{to, id:null, path:calcPath(name, to)}]).filter(l => l.path)));
      return cache.get(key);
    }

    function pick(name) { port = links.port(name); chosen = null; lines = linesOf(name).map(l => ({...l, pts:[]})); spots = []; }
    /** 单独画出一条测算线路。即使这两港另有报道航线，画的也是测算走线 */
    function choose(name) { const path = calcPath(port.name, name); chosen = path && {to:name, path, pts:[]}; return chosen; }
    function clear() { port = chosen = null; lines = []; spots = []; }

    /** 镜头变动后重新投影 */
    function trace(v, width, height) {
      const cast = (line, skip) => line.path.nodes.filter((n, i, all) => i % skip === 0 || i === all.length - 1).map(n => [...project(v, n.lon, n.lat), n.distance]);
      lines = lines.map(l => ({...l, pts:cast(l, 4)}));
      if (chosen) chosen = {...chosen, pts:cast(chosen, 1)};
      const place = (name, link) => {
        const p = links.port(name), [x, y, z] = project(v, p.lon, p.lat);
        return z < .06 || x < 4 || x > width - 4 || y < 4 || y > height - 4 ? [] : [{...p, x, y, link}];
      };
      spots = [...place(port.name, null), ...links.linked(port.name).flatMap(l => place(l.to, l))];
    }
    function stroke(ctx, pts, until = Infinity) {
      let pen = false;
      ctx.beginPath();
      for (const [x, y, z, d] of pts) {
        if (d > until) break;
        if (z <= .01) { pen = false; continue; }
        if (pen) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        pen = true;
      }
    }
    /** 底图上的全部连线：报道航线为实线，测算线路为虚线。单独看一条时其余淡出 */
    function drawLines(ctx) {
      ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.globalAlpha = chosen ? .3 : 1;
      const busy = lines.length > 12;
      for (const l of [...lines].sort((a, b) => Boolean(a.id) - Boolean(b.id))) {
        stroke(ctx, l.pts);
        ctx.setLineDash(l.id ? [] : [3, 5]);
        ctx.strokeStyle = l.id ? 'rgba(111,224,166,.85)' : `rgba(168,232,205,${busy ? .3 : .75})`;
        ctx.lineWidth = l.id ? 1.8 : busy ? .9 : 1.5; ctx.stroke();
      }
      ctx.restore();
    }
    /** 动态层：指到的线、选定的线和港口圆点。shown 为已画出的比例 */
    function draw(ctx, over, shown) {
      ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      if (over) { stroke(ctx, over.pts); ctx.strokeStyle = GREEN; ctx.lineWidth = 3; ctx.setLineDash(over.id ? [] : [7, 6]); ctx.stroke(); }
      if (chosen) {
        const until = chosen.path.total * shown;
        ctx.setLineDash([]); stroke(ctx, chosen.pts, until); ctx.strokeStyle = 'rgba(4,18,24,.55)'; ctx.lineWidth = 6; ctx.stroke();
        ctx.setLineDash([9, 8]); stroke(ctx, chosen.pts, until); ctx.strokeStyle = GOLD; ctx.lineWidth = 2.6; ctx.stroke();
      }
      ctx.setLineDash([]);
      for (const p of [...spots].reverse()) {
        const main = !p.link || p.name === chosen?.to, reported = p.link?.reported.length > 0;
        const r = main ? 6 : reported ? 5.2 : 4;
        ctx.globalAlpha = chosen && !main ? .5 : 1;
        ctx.beginPath(); ctx.arc(p.x, p.y, r + 1.6, 0, tau); ctx.fillStyle = DARK; ctx.fill();
        ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, tau);
        if (!p.link) { ctx.fillStyle = GOLD; ctx.fill(); }
        else if (reported) { ctx.fillStyle = GREEN; ctx.fill(); }
        else { ctx.lineWidth = 2; ctx.strokeStyle = GREEN; ctx.stroke(); }
      }
      ctx.restore();
    }

    /* ---------- 标注 ---------- */
    function labels(g, width, height) {
      const boxes = spots.map(p => [p.x - 5, p.y - 5, p.x + 5, p.y + 5]), size = width < 460 ? 11.5 : 12.5;
      const hit = ([l, t, r, e], own) => boxes.some((a, i) => i !== own && a[2] + 2 > l && r + 2 > a[0] && a[3] + 1 > t && e + 1 > a[1]);
      const rank = p => (!p.link ? 0 : p.name === chosen?.to ? 1 : p.link.reported.length ? 2 : 2 + p.level);
      g.save(); g.textBaseline = 'middle'; g.lineJoin = 'round';
      const order = spots.map((p, i) => [p, i]).sort(([p], [q]) => rank(p) - rank(q));
      for (const [p, own] of order) {
        const main = rank(p) < 2;
        if (chosen && !main) continue;
        g.font = `${main ? 600 : 500} ${main ? size + 1.5 : size}px ${FONT}`;
        const pad = main ? 8 : 0, w = g.measureText(p.name).width + pad * 2, h = main ? size + 12 : size + 4;
        const tries = [[10, -h / 2], [-w - 10, -h / 2], [-w / 2, 10], [-w / 2, -h - 10], [9, 5], [9, -h - 5], [-w - 9, 5], [-w - 9, -h - 5]]
          .map(([dx, dy]) => [p.x + dx, p.y + dy, p.x + dx + w, p.y + dy + h])
          .filter(([l, t, r, e]) => l > 6 && r < width - 6 && t > 34 && e < height - 26);
        // 选中的两个港口必标名称
        const box = tries.find(b => !hit(b, own)) || (main ? tries[0] : null);
        if (!box) continue;
        boxes.push(box);
        const y = (box[1] + box[3]) / 2 + .5;
        if (main) {
          g.beginPath(); g.roundRect(box[0], box[1], w, h, 4); g.fillStyle = p.link ? '#d8f5e6' : '#e8b04a'; g.fill();
          g.fillStyle = '#14272d'; g.fillText(p.name, box[0] + pad, y);
        } else {
          g.lineWidth = 3; g.strokeStyle = 'rgba(5,18,24,.78)'; g.strokeText(p.name, box[0], y);
          g.fillStyle = '#d3f6e4'; g.fillText(p.name, box[0], y);
        }
      }
      legend(g, boxes);
      g.restore();
      return boxes;
    }
    function legend(g, boxes) {
      const items = chosen ? [['line', '测算线路']] : [
        ...(lines.some(l => l.id) ? [['full', '有报道的航线']] : []), ...(lines.some(l => !l.id) ? [['ring', '测算线路，不代表有船在开']] : [])];
      if (!items.length) return;
      g.font = `12px ${FONT}`;
      const widths = items.map(([, text]) => g.measureText(text).width + 26), w = widths.reduce((a, b) => a + b, 0) + 6;
      g.beginPath(); g.roundRect(8, 7, w, 22, 4); g.fillStyle = 'rgba(8,28,35,.8)'; g.fill();
      let x = 14;
      items.forEach(([kind, text], i) => {
        g.beginPath();
        if (kind === 'line') { g.setLineDash([4, 3]); g.moveTo(x, 18); g.lineTo(x + 14, 18); g.strokeStyle = GOLD; g.lineWidth = 2; g.stroke(); g.setLineDash([]); }
        else { g.arc(x + 6, 18, 4, 0, tau); g.fillStyle = g.strokeStyle = GREEN; g.lineWidth = 1.8; if (kind === 'full') g.fill(); else g.stroke(); }
        g.fillStyle = '#d9e6e6'; g.fillText(text, x + 18, 18.5);
        x += widths[i];
      });
      boxes.push([8, 7, 8 + w, 29]);
    }

    /* ---------- 命中判断 ---------- */
    /** 离 (x, y) 最近的港口，以及与它挤在一起、分不清要点哪个的港口 */
    function near(list, x, y, reach, blur) {
      const all = list.map(p => [Math.hypot(p.x - x, p.y - y), p]).filter(([d]) => d < reach).sort((a, b) => a[0] - b[0]);
      return all.filter(([d]) => d < all[0][0] + blur).map(([, p]) => p);
    }
    function nearLines(x, y, reach) {
      if (chosen) return [];
      const span = pts => {
        let best = Infinity;
        for (let i = 1; i < pts.length; i++) {
          const [a, b] = [pts[i - 1], pts[i]];
          if (a[2] <= .01 || b[2] <= .01) continue;
          const dx = b[0] - a[0], dy = b[1] - a[1], t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1);
          best = Math.min(best, Math.hypot(a[0] + dx * t - x, a[1] + dy * t - y));
        }
        return best;
      };
      return lines.map(l => [span(l.pts), l]).filter(([d]) => d < reach).sort((a, b) => a[0] - b[0]).map(([, l]) => l);
    }

    return {
      active:() => Boolean(port), port:() => port, chosen:() => chosen, spots:() => spots,
      longest:() => lines.reduce((a, l) => (l.path.total > (a?.total || 0) ? l.path : a), null),
      pick, choose, clear, trace, drawLines, draw, labels, near, nearLines
    };
  }
  window.HainanGlobePicker = {create};
})();
