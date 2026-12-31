'use strict';
// 测算页金额写法：负号在货币符号前，缺项不写成 0
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const source=fs.readFileSync(path.join(__dirname,'app.js'),'utf8');
const lines=source.split(/\r?\n/).filter(line=>/^const (?:FMT|money)=/.test(line));
assert.equal(lines.length,2,'app.js 应各有一行定义 FMT 和 money');
const money=vm.runInNewContext('(()=>{'+lines.join('\n')+'\nreturn money;})()');

assert.equal(money(-8000),'-¥8,000');
assert.equal(money(-0.5),'-¥0.5');
assert.equal(money(8000),'¥8,000');
assert.equal(money(0),'¥0');
assert.equal(money(1234567.891),'¥1,234,567.89');
assert.equal(money(null),'待核算');
assert.equal(money(undefined),'待核算');
console.log('test-desk-money: ok');
