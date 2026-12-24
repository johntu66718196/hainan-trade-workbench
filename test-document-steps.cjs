'use strict';
const assert=require('node:assert/strict');
const docs=require('./document-quote.js');
const steps=require('./document-steps.js');
let count=0;
for(const kind of ['imported','domestic','sale'])
  for(const mode of ['unit','total'])
    for(const currency of ['CNY','JPY'])
      for(const taxBasis of ['net','gross'])
        for(const freightStatus of ['included','extra','unknown'])
          for(const insuranceStatus of ['included','extra','unknown'])
            for(const freightCurrency of ['CNY','EUR']){
              const row={...docs.empty(mode),currency,taxBasis,freightStatus,insuranceStatus,freightCurrency,insuranceCurrency:freightCurrency};
              const keys=docs.fields(kind,row).map(field=>field.name);
              const plan=steps.plan(keys);
              assert.ok(plan.every(part=>part.fields.length>0&&part.fields.length<=3));
              assert.deepEqual(plan.flatMap(part=>part.fields).sort(),keys.sort());
              assert.equal(plan.some(part=>part.key==='freightFx'),kind!=='sale'&&freightStatus==='extra'&&freightCurrency!=='CNY');
              count++;
            }
assert.deepEqual(steps.plan(['newField'])[0].fields,['newField']);
console.log(count+' 组单据每段最多三栏，所有原始字段恰好出现一次');
