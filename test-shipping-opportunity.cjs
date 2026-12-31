'use strict';
const assert=require('node:assert/strict');
global.window={};
require('./shipping-routes');
const {routes}=window.HainanShippingData;
const {resolve,ports}=require('./shipping-opportunity');
const products={coffee:'咖啡',cocoa:'巧克力',pearl:'珍珠首饰',rubber:'橡胶制品',
  fish:'三文鱼',valve:'工业阀门',beef:'牛肉制品',wine:'葡萄酒'};
const flows={in:'vietnam',out:'thai-out',rail:'north',canal:'pinglu',services:'thai-out'};
for (const [id,label] of Object.entries(products)) {
  for (const [flow,line] of Object.entries(flows)) {
    const state=resolve('?product='+id+'&flow='+flow,routes);
    assert.equal(state.label,label);
    assert.equal(state.route.id,line);
    assert.equal(state.services,flow==='services');
    assert.equal(state.back,'opportunities.html?product='+id+'&tab=route');
    assert.ok(state.question.includes('问'));
    for (const route of routes) {
      const target=state.address(route);
      const resumed=resolve(target,routes);
      assert.equal(resumed.route,route);
      assert.equal(resumed.label,label);
      assert.equal(resumed.services,false);
      assert.equal(resumed.back,state.back);
      assert.deepEqual(ports(route),route.mode==='intermodal'?
        (route.id==='north'?['洋浦','钦州']:['钦州','洋浦']):[route.stops[0],route.stops.at(-1)]);
    }
  }
}
for (const query of ['','?line=north','?product=coffee','?flow=out','?flow=in&product=__proto__',
  '?product=constructor&flow=services','?product=%3Cscript%3E&flow=rail','?flow=constructor&product=coffee',
  '?product=coffee&flow=in&flow=services','?product=coffee&flow=out&product=cocoa',
  '?product=coffee&flow=out&line=india&line=gulf','?product=coffee&flow=rail&line=unknown',
  '?product=coffee&flow=out&line=north','?product=coffee&flow=services&order=test',
  '?product=coffee&flow=services&line=thai-in','?product=coffee&flow=services&name=private']) {
  assert.equal(resolve(query,routes),null);
}
console.log('8 products, 5 entry points, '+routes.length+' route changes, invalid and ambiguous links checked');
