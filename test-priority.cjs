'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const zlib=require('node:zlib');
const read=f=>fs.readFileSync(path.join(__dirname,f));
const index=JSON.parse(read('policy-index.json'));
const main=JSON.parse(zlib.gunzipSync(read('trade_sources/tariff-rates-2026.json.gz')));
const annotations=JSON.parse(read('trade_sources/tariff-annotations-2026.json'));
global.window={};
require('./opportunity-priority.js');
require('./opportunity-rates.js');
const picks=window.HainanPriority;
const {rows,edition}=window.OpportunityRates;
assert.equal(edition,2026);
assert.equal(index.tariff.sha256,main.sourceSha256);
assert.equal(main.sourceSha256,annotations.annual.digest);
assert.equal(Object.keys(picks).length,100);
const entries=Object.entries(picks);
const excluded=/^(?:01|02|05|24|30|93|96011000)/;
const names=new Set();
const questions=new Set();
for(const [code,pick] of entries){
  assert.match(code,/^\d{8}$/);
  assert.doesNotMatch(code,excluded);
  const [rate,page,temp]=rows[code];
  const reference=main.rates[code], note=annotations.rows[code];
  assert.equal(!!reference,!note,code);
  assert.equal(rate,Number(reference?.[0]??note.mfn),code);
  assert.equal(page,reference?.[2]??note.annualPage,code);
  assert.ok(rate>=10,code);
  if(note){
    assert.equal(temp,Number(note.temporary),code);
    assert.ok(temp>0,code);
  }
  const [idxPage,hierarchy]=index.goods[code];
  assert.equal(idxPage,page,code);
  assert.deepEqual(Object.keys(pick).sort(),['buyer','check','make','name']);
  for(const value of Object.values(pick)){
    assert.ok(typeof value==='string' && value.trim(),code);
    assert.doesNotMatch(value,/[<>&]|https?:|保证免税|一定免税|已下单|已签约|确定收益|可直接订舱/);
  }
  // A type or noun must agree with the original entry. Other conditions
  // (form, exclusions and use) still need review against the full hierarchy.
  const original=hierarchy.join(' ');
  const width=Math.min(2,pick.name.length);
  assert.ok([...pick.name].some((_,i)=>i+width<=pick.name.length &&
    original.includes(pick.name.slice(i,i+width))),code+' '+pick.name);
  names.add(pick.name);
  questions.add(pick.check);
}
assert.equal(names.size,100);
assert.equal(questions.size,100);
assert.equal(entries.filter(([code])=>rows[code][0]===10).length,54);
assert.equal(entries.filter(([code])=>rows[code][0]>10).length,46);
assert.match(picks['18031000'].name,/未脱脂可可膏/);
assert.match(picks['08011200'].name,/未去内壳的椰子/);
assert.match(picks['21011100'].name,/咖啡浓缩精汁/);
assert.match(picks['03021410'].check,/暂定税率/);
assert.match(picks['71011019'].name,/天然珍珠/);
for(const code of ['71012110','71011011','71011091','09011100','84819010','02023000']){
  assert.equal(picks[code],undefined,code);
}
console.log('100 unique research inputs and questions checked. 54 at 10%, 46 above.');
