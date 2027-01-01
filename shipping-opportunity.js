// Product links carry only published catalogue IDs. Never use the URL to fill a quote or an order.
(() => {
  'use strict';
  const products = new Map([
    ['coffee', ['咖啡','说明是生豆还是熟豆，问清防潮、防串味怎么做。']],
    ['cocoa', ['巧克力','说明保温要求，问清高温季节如何防融化。']],
    ['pearl', ['珍珠首饰','先问能否收贵重品，再问保价上限和交接凭证。']],
    ['rubber', ['橡胶制品','说明材质和包装，问清堆放限制及装卸费。']],
    ['fish', ['三文鱼','说明冷鲜还是冷冻，问清等候查验时如何保温、谁提供温度记录。']],
    ['valve', ['工业阀门','报单件尺寸和重量，问清吊装、加固和防锈费用。']],
    ['beef', ['牛肉制品','说明加工方式和温度要求，问清冷链交接及查验等待费用。']],
    ['wine', ['葡萄酒','报酒精度和包装方式，问清收运条件、破损赔偿和保险。']]
  ]);
  // The same sample journey is shown for every product. It is not a claim about cargo on that service.
  const examples = new Map([['in','vietnam'],['out','thai-out'],['rail','north'],['canal','pinglu'],['services','thai-out']]);
  // These labels identify a selection, never a shipping declaration. Keep the HS code intact.
  function displayName(hs, name) {
    const path = name.split('›').map(part=>part.trim()).filter(Boolean);
    const leaf = path.pop();
    if (!leaf) return '';
    if (hs==='21011100' && name.includes('咖啡浓缩精汁')) return '咖啡浓缩精汁';
    if (hs==='18031000' && name.includes('可可膏') && leaf==='未脱脂') return leaf+'可可膏';
    const parent = path.reverse().find(part=>part!=='其他' && part!==leaf);
    const brief = parent ? parent+' › '+leaf : leaf;
    const chars = Array.from(brief);
    return chars.length>34 ? chars.slice(0,18).join('')+'…'+chars.slice(-12).join('') : brief;
  }
  function publicItem(query) {
    if (query.has('product') === query.has('hs')) return null;
    if (query.has('product')) {
      const key = query.get('product');
      if (!products.has(key)) return null;
      const [label, question] = products.get(key);
      return {label, question, param:'product='+key};
    }
    const hs = query.get('hs');
    // Preserve leading zeroes. Never display a raw query term as a product name.
    const rows = typeof window === 'object' && window.HainanTariffList?.rows;
    if (!/^[0-9]{8}$/.test(hs) || !rows || !Object.hasOwn(rows,hs)) return null;
    const row = rows[hs];
    if (!Array.isArray(row) || row.length !== 3 || !row.every(v=>typeof v==='string' && v.trim())) return null;
    const [group, name, tip] = row;
    if (group==='review') return null;
    const brief = displayName(hs,name);
    if (!brief) return null;
    const question = brief==='其他' || brief.endsWith('› 其他') ? '请先补充具体品名和规格。'+tip : tip;
    return {hs, label:'选品参考 · '+brief+'（'+hs+'）', question, param:'hs='+hs};
  }
  function resolve(search, routes) {
    const query = new URLSearchParams(search);
    const flow = query.get('flow');
    if (!examples.has(flow)) return null;
    for (const key of query.keys()) {
      if (!['product','hs','flow','line'].includes(key) || query.getAll(key).length !== 1) return null;
    }
    const item = publicItem(query);
    if (!item) return null;
    const id = query.get('line') ?? examples.get(flow);
    const route = routes.find(item => item.id === id);
    if (!route || route.group !== (flow === 'services' ? 'out' : flow)) return null;
    return {
      ...item, route, services:flow === 'services',
      back:'opportunities.html?'+item.param+'&tab=route',
      address:line => '?line='+line.id+'&'+item.param+'&flow='+line.group
    };
  }
  function ports(route) {
    // The train to/from Chongqing is not a port call on the Yangpu ship.
    if (route.id === 'north') return ['洋浦','钦州'];
    if (route.id === 'south') return ['钦州','洋浦'];
    return [route.stops[0], route.stops.at(-1)];
  }
  if (typeof module === 'object' && module.exports) module.exports = {resolve,ports};
  else window.HainanShippingOpportunity = {resolve,ports};
})();
