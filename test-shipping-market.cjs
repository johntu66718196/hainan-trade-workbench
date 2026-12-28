// Synthetic records for pure boundary checks, outside the static allowlist.
'use strict';
const assert=require('node:assert/strict');
global.window={};
require('./shipping-publication.js');
require('./shipping-market.js');
const {read,describe}=window.HainanFreightMarket;
const now=Date.parse('2026-12-01T00:00:00Z');
const at=sec=>new Date(now+sec*1000).toISOString().replace('.000Z','Z');
const g={display:true,id:'demo',approval:'TEST-ONLY',name:'虚构资料',url:'https://shipping.invalid/test',
  lines:['india','vietnam'],fields:['space','rate','voyage'],from:at(-7200),until:at(7200),maxAgeMinutes:60};
const r={line:'india',cargo:'industrial',source:'demo',box:'40HQ',ship:'测试样船',voyage:'DEMO01',
  updatedAt:at(-300),validUntil:at(5000),cutoff:at(2000),etd:at(8888),eta:at(16666),booking:'open',
  space:2,rate:{currency:'USD',box:'40HQ',scope:'不含港杂费',cents:120099}};
const records=(rr=[r],gg=[g])=>({schema:1,grants:gg,records:rr});
const pick=(rr=[r],gg=[g],clock=now)=>read('india','industrial',clock,records(rr,gg)).rows;
const test=[],check=(tag,x)=>{assert.ok(x,tag);test.push(tag);};
const first=pick()[0];
check('no embedded fixtures',!read('india').rows.length&&!window.HainanFreightPublication.grants.length);
check('stamp China local time',describe(first)[5].includes('2026-12-01 07:55:00'));
check('integer cents',first.price==='USD 1,200.99 / 40HQ · 不含港杂费');
check('shortest expiry',first.expires===now+3300000);
check('limit exclusive',!pick([r],[g],first.expires).length);
check('before limit',pick([r],[g],first.expires-1).length);
check('grant duration is stricter',!pick([r],[{...g,until:at(0)}]).length);
check('source ends first',pick([r],[{...g,until:at(56)}])[0].expires===now+56000);
check('etd ends first',!pick([{...r,etd:at(0),cutoff:null}]).length);
check('wrong direction',!read('vietnam','industrial',now,records()).rows.length);
check('wrong cargo',!read('india','fruit',now,records()).rows.length);
check('box mismatch',pick([{...r,rate:{...r.rate,box:'40GP'}}])[0].price==='待确认');
check('expiry at cutoff',pick([{...r,cutoff:at(0)}])[0].price==='待确认');
check('unknown cutoff',pick([{...r,cutoff:null}])[0].state==='接单状态待确认');
check('zero space',pick([{...r,space:0}])[0].state==='暂无余舱');
check('no promise when unknown',pick([{...r,booking:'unknown'}])[0].state==='接单状态待确认');
check('sold out',pick([{...r,booking:'closed'}])[0].space==='待确认');
check('source display only voyage',pick([r],[{...g,fields:['voyage']}])[0].space==='待确认');
check('missing price grant',pick([r],[{...g,fields:['voyage','space']}])[0].price==='待确认');
check('missing space grant',pick([r],[{...g,fields:['voyage','rate']}])[0].space==='待确认');
check('ambiguous source',!pick([r],[g,g]).length);
check('ambiguous revision',!pick([r,{...r,space:333}]).length);
const newer={...r,updatedAt:at(-2),space:0,rate:null};
for(const [i,arr] of [[r,newer],[newer,r]].entries()){
  const x=pick(arr);
  check('no mixing revision '+i,x.length===1&&x[0].price==='待确认'&&x[0].space==='0 × 40HQ');
  const invalid={...newer,updatedAt:'invalid'};
  check('invalid time is not silently lost '+i,!pick(i?[r,invalid]:[invalid,r]).length);
}
check('cannot revert to revoked price',!pick([r,{...newer,validUntil:at(-1)}]).length);
check('separate voyages',pick([r,{...newer,voyage:'DEMO02',etd:at(6000)}])[0].key==='DEMO02');
check('separate boxes',pick([r,{...newer,box:'40GP'}]).length===2);
for(const [k,v] of Object.entries({url:'https://fixture.invalid/foo?temporary=TEST',name:'',display:false,approval:null,
  lines:['vietnam'],fields:['rate'],maxAgeMinutes:0,from:at(-20),id:'different'})){
  check('invalid grant '+k,!pick([r],[{...g,[k]:v}]).length);
}
for(const [i,url] of ['http://fixture.invalid/notice','https://demo@fixture.invalid','javascript:void(0)','https://fixture.invalid/#fragment'].entries()){
  check('bad source '+i,!pick([r],[{...g,url}]).length);
}
for(const [k,v] of Object.entries({updatedAt:at(8),validUntil:at(0),etd:'2026-02-31T01:00:01Z',eta:at(80),
  cargo:'bad',ship:'<img>',box:'',booking:'yes',cutoff:at(9100),source:'other',voyage:'',line:'vietnam'})){
  check('invalid row '+k,!pick([{...r,[k]:v}]).length);
}
for(const [k,v] of Object.entries({cents:-8,box:'20GP',currency:'',scope:''})){
  check('invalid price '+k,pick([{...r,rate:{...r.rate,[k]:v}}])[0].price==='待确认');
}
for(const v of [-1,0.5,null,'0',false,1e20])check('invalid space '+String(v),pick([{...r,space:v}])[0].space==='待确认');
for(const [i,x] of [null,{},[],records(Array(1001).fill(r)),records([null]),records([r],Array(101).fill(g))].entries()){
  check('bad feed '+i,!read('india','',now,x).rows.length);
}
console.log('Freight market boundary checks passed',test.length);
