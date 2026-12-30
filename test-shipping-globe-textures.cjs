/** 航线演示图贴图测试：范围、文件摘要、白名单和来源说明须一致，首屏贴图不得过大 */
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const read = (name) => fs.readFileSync(path.join(__dirname, name));
const surface = read('shipping-globe-surface.js').toString();
const builder = read('ops/build-globe-textures.cjs').toString();
const server = read('server.py').toString();
let failed = 0;
const test = (name, fn) => { try { fn(); console.log(`  ✓ ${name}`); } catch (e) { failed++; console.error(`  ✗ ${name}\n    ${e.message}`); } };
const tiles = [...surface.matchAll(/\{name:'(\w+)', box:\[([^\]]+)\], from:[\d.]+, rev:\['(\w+)', '(\w+)'\]\}/g)]
  .map(([, name, box, photo, sea]) => ({ name, box: box.replace(/\s/g, ''), files: [[`globe-${name}.webp`, photo], [`globe-${name}-sea.webp`, sea]] }));

console.log('航线演示图贴图测试');
test('显示和生成使用相同的范围', () => {
  assert.strictEqual(tiles.length, 4);
  const made = [...builder.matchAll(/name: '(\w+)', box: \[([^\]]+)\]/g)].map(([, name, box]) => `${name}:${box.replace(/\s/g, '')}`);
  assert.deepStrictEqual(tiles.map((t) => `${t.name}:${t.box}`), made);
});
test('贴图摘要与文件一致，且在服务器白名单内', () => {
  tiles.flatMap((t) => t.files).forEach(([file, rev]) => {
    assert.strictEqual(crypto.createHash('sha256').update(read(file)).digest('hex').slice(0, 12), rev, file);
    assert.ok(server.includes(`"${file}"`), `${file} 不在 STATIC`);
  });
});
test('首屏贴图合计不超过 1.2 MB', () => {
  const size = tiles[0].files.reduce((sum, [file]) => sum + read(file).length, 0);
  assert.ok(size < 1.2 * 1024 * 1024, `${Math.round(size / 1024)} KB`);
});
test('页面注明影像来源', () => assert.ok(read('shipping.html').toString().includes('NASA Earth Observatory')));
if (failed) process.exit(1);
