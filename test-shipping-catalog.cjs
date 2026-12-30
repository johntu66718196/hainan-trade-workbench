'use strict';
const assert = require('node:assert/strict');
global.window = {};
require('./shipping-routes');
const {routes} = window.HainanShippingData;
const {resolve, ports} = require('./shipping-opportunity');
const lookup = query => resolve('?'+query, routes);
const good = 'hs=21011100&flow=in';
assert.equal(lookup(good),null);
assert.equal(lookup('product=coffee&flow=in').label,'咖啡');
const rows = {
  '21011100':['beverage','咖啡浓缩精汁','请问防渗漏的包装要求。'],
  '08011200':['fruit','未去内壳的椰子','问清保鲜和查验。']
};
window.HainanTariffList={rows};
const directions = {in:'vietnam',out:'thai-out',rail:'north',services:'thai-out'};
function checkRow(code, entry, allRoutes) {
  for (const [flow,id] of Object.entries(directions)) {
    const state=lookup('hs='+code+'&flow='+flow);
    if (entry[0]==='review') {
      assert.equal(state,null);
      continue;
    }
    assert.equal(state.hs,code);
    assert.ok(state.label.endsWith('（'+code+'）') && state.label.length<=55);
    assert.ok(state.question.endsWith(entry[2]));
    if (entry[1].endsWith('› 其他')) assert.ok(state.question.includes('具体品名'));
    assert.equal(state.back,'opportunities.html?hs='+code+'&tab=route');
    assert.equal(state.route.id,id);
    assert.equal(state.services,flow==='services');
    if (!allRoutes) continue;
    for (const route of routes) {
      const target=state.address(route);
      assert.equal(target,'?line='+route.id+'&hs='+code+'&flow='+route.group);
      const next=resolve(target,routes);
      assert.equal(next.route,route);
      assert.equal(next.hs,code);
      assert.equal(next.back,state.back);
      assert.equal(next.services,false);
      if (route.id==='south')assert.deepEqual(ports(next.route),['钦州','洋浦']);
      if (route.id==='north')assert.deepEqual(ports(next.route),['洋浦','钦州']);
    }
  }
}
for (const [code,entry] of Object.entries(rows))checkRow(code,entry,true);
assert.match(lookup(good).label,/咖啡浓缩精汁/);
assert.match(lookup('hs=08011200&flow=in').label,/椰子/);
rows['21011100']=['review','仅供核查','请核对。'];
checkRow('21011100',rows['21011100'],true);
rows['21011100']=['test','示例'.repeat(90)+' › 其他 › 其他','请核对。'];
const other=lookup(good);
assert.match(other.label,/示例.*….*其他（21011100）/);
assert.match(other.question,/具体品名/);
for (const query of ['flow=rail','hs=21011100','hs=21011100&flow=rail&line=vietnam',
  'hs=21011100&flow=services&line=north','product=coffee&'+good,'product=&'+good,
  good+'&flow=in',good+'&hs=21011100',good+'&hs=08011200',good+'&line=vietnam&line=vietnam',
  good+'&order=HN-FAKE',good+'&cargo=FAKE',good+'&qty=10000',good+'&name=FAKE',
  'hs=00000000&flow=rail','hs=0801120000&flow=in','hs=8011200&flow=in','hs=__proto__&flow=in',
  'hs=21011100%20&flow=in','hs=21011100%0a&flow=in','hs=%3Cb%3E&flow=services']) {
  assert.equal(lookup(query),null,query);
}
for (const bad of [null,{},Object.create(rows),{'21011100':null},{'21011100':['item','']},
                   {'21011100':['item','   ','hint']},{'21011100':['item','name',false]}]) {
  window.HainanTariffList={rows:bad};
  assert.equal(lookup(good),null);
  assert.equal(lookup('product=coffee&flow=in').route.id,'vietnam');
}
console.log('Two example HS codes, 4 directions, '+routes.length+' route switches, isolation and invalid links passed.');
// A missing catalogue or a broken script order must fail the release check.
const html=require('node:fs').readFileSync(require('node:path').join(__dirname,'shipping.html'),'utf8');
const list=html.indexOf('src="tariff-list.js?');
assert.ok(list>=0 && list<html.indexOf('src="shipping-opportunity.js?'));
require('./tariff-list');
const catalog=window.HainanTariffList.rows;
assert.equal(Object.keys(catalog).length,1673);
for (const [code,entry] of Object.entries(catalog))checkRow(code,entry,false);
const restricted=Object.values(catalog).filter(item=>item[0]==='review').length;
console.log('Verified 1673 codes in 4 directions, including '+restricted+' review-only codes with no handoff.');
