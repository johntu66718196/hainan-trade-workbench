'use strict';
const assert = require('node:assert/strict');
const {valid} = require('./route-calc.js');
const {partOf,initial} = require('./route-steps.js');
const values = {imported:'69600',domestic:'20000',sale:'120000',tariffRate:'0',
    extraPerBatch:'-30',oneOff:'0',batches:'24',days:'45',fundRate:'3.5',vatRate:'13'};
const names = Object.keys(values);
const group = ['amounts','amounts','amounts','rate','cost','cost','cost','fund','fund','fund'];
for (const [i,name] of names.entries()) assert.equal(partOf(name),group[i]);
for (const lines of [false,true]) {
  for(let mask=0;mask<1024;mask++) {
    const trial={...values};
    let wanted;
    for (const [i,name] of names.entries()) {
      if (mask & (1<<i)) {
        trial[name] = i%2 ? '' : '-';
        if (!(lines && [3,9].includes(i))) wanted ??= group[i];
      }
    }
    assert.equal(initial(trial,valid,lines),wanted ?? (lines?'amounts':'rate'),JSON.stringify(trial));
  }
}
assert.equal(initial({...values,tariffRate:'',domestic:'0'},valid,false),'rate');
assert.equal(initial({...values,imported:'0'},valid,false),'amounts');
assert.equal(initial({...values,tariffRate:'0',days:'9999'},valid,false),'fund');
console.log('路线分步初始位置已核对 2,048 种组合及零值边界');
