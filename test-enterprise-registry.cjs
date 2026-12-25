'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const crypto=require('node:crypto');
const {documents,valid,groupRecords,source}=require('./enterprise-registry.js');
const notices=require('./public-company-notices.json');
for (const kind of ['filing','supplier']){
  const list=notices[kind];
  assert.ok(valid(list,kind));
  assert.equal(valid([],kind),false);
  assert.equal(valid([...list,list[0]],kind),false);
  assert.equal(valid([{...list[0],records:[]},...list.slice(1)],kind),false);
  assert.equal(valid([{...list[0],published:'2026-02-30'},...list.slice(1)],kind),false);
  assert.equal(valid([{...list[0],records:[null]},...list.slice(1)],kind),false);
  const sample=list[0].sourceUrl;
  for(const bad of [sample+'?next=1',sample+'#fragment',sample+'\n',sample.replace('https:','http:'),
    sample.replace('gov.cn','gov.cn.example.org'),sample.replace('0400/','0400/../'),null]){
    assert.equal(source(bad,kind),false);
  }
  assert.equal(source(sample,kind==='supplier'?'filing':'supplier'),false);
  for(const [day,url] of documents[kind])assert.ok(list.some(b=>b.published===day&&b.sourceUrl===url));
}
const [batch]=notices.filing;
const digest=crypto.createHash('sha256').update(fs.readFileSync('filing-20251117.pdf')).digest('hex');
assert.equal(digest,batch.sha256);
const find=q=>groupRecords(batch,'filing',q);
assert.deepEqual(find('').map(r=>r.company),batch.records.map(r=>r.company));
assert.deepEqual(find(' 齐鲁 制药（海南）有限公司 ').map(r=>r.no),[2]);
assert.deepEqual(find('海南象元').map(r=>r.no),[25]);
assert.deepEqual(['海口','儋州','琼海','乐东'].map(s=>find(s).length),[19,4,1,1]);
assert.equal(groupRecords({...batch,sha256:'b'.repeat(64)},'filing','海口市').length,0);
const suppliers=q=>notices.supplier.flatMap(b=>groupRecords(b,'supplier',q));
const all=suppliers('');
assert.equal(new Set(all.map(r=>r.id)).size,9);
assert.equal(all.flatMap(r=>r.items).length,22);
assert.deepEqual(suppliers('保亭智农').flatMap(r=>r.items.map(i=>i.goods)),['椰子','椰子','红毛丹']);
assert.equal(suppliers('91469035ma5tm19r3j').length,2);
assert.equal(suppliers('小包装食盐').flatMap(r=>r.items).length,4);
assert.equal(suppliers('海南畅佳')[0].items[0].effective,null);
assert.equal(suppliers('海南农垦母山')[0].items[0].effective,'2026-01-06');
assert.equal(suppliers('未收录的虚构企业').length,0);
console.log('政府企业名录通过。原附件、企业顺序、市县、四份公告、跨期货物、缺日期与来源校验。');
