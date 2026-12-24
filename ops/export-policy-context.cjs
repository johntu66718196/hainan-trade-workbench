// 离线从受审题库导出阅读背景。服务端仅读 JSON，不加载或执行 JS。
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const source = path.resolve(__dirname,'../policy-cases.js');
const target = path.resolve(__dirname,'../policy_case_context.json');
const read = file => fs.readFileSync(file,'utf8').replace(/\r\n?/g,'\n');
const digest = text => createHash('sha256').update(text).digest('hex');
const sourceSha256 = digest(read(source));
const book = require(source);
assert.equal(digest(read(source)),sourceSha256,'题库正在更新，请稍后重新导出');
assert.equal(book.cases.length,15);
assert.match(book.checked,/^\d{4}-\d{2}-\d{2}$/);

function field(value,max) {
  assert.ok(typeof value==='string' && value.trim()===value && value && [...value].length<=max);
  assert.doesNotMatch(value,/[<>\x00-\x1f\ufffd]|https?:\/\/|www\./iu);
  return value;
}
const keys = new Set();
const cases = book.cases.map(row=>{
  assert.equal(row.variants.length,3);
  const title = field(row.title,40);
  const variants = row.variants.map(v=>{
    const label = field(v.label,24);
    const topic = (title+' · '+label).normalize('NFKC').replace(/\s+/gu,' ');
    assert.ok(topic.length<=80 && !keys.has(topic),'重复或超长题名与情形');
    keys.add(topic);
    return {label,...(v.timing===undefined?{}:{timing:field(v.timing,180)})};
  });
  // 不导出结论、教学金额、公司案例、网址或来源摘录。
  return {id:field(row.id,30),title,scope:field(row.scope,80),lead:field(row.lead,180),variants};
});
assert.equal(new Set(cases.map(c=>c.id)).size,cases.length);
const data = {schema:1,sourceSha256,checked:book.checked,cases};
const output = JSON.stringify({...data,contentSha256:digest(JSON.stringify(data))},null,2)+'\n';
if (process.argv.length===3 && process.argv[2]==='--check') {
  if (!fs.existsSync(target) || read(target)!==output) throw Error('政策上下文索引未同步，请运行 node ops/export-policy-context.cjs');
} else if (process.argv.length===2) {
  fs.writeFileSync(target,output,'utf8');
} else throw Error('用法 node ops/export-policy-context.cjs [--check]');
console.log('政策问答背景与题库一致，'+cases.length+' 题、'+keys.size+' 个情形。');
