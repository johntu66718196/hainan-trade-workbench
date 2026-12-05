const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {test} = require('node:test');

const snapshot = JSON.parse(readFileSync(__dirname+'/public-company-notices.json', 'utf8'));
const script = readFileSync(__dirname+'/public-company-notices.js', 'utf8');

test('matches official rows on-device, fetching only the two public URLs', async () => {
  const requests = [];
  const window = {};
  async function fetch(path, options) {
    requests.push({path, options});
    const scope = path.endsWith('/filing-match') ? 'filing' : 'supplier';
    return {ok:true, json:async () => ({scope, batches:snapshot[scope]})};
  }
  runInNewContext(script, {window, fetch});
  const {match} = window.HainanPublicNotices;
  const sample = snapshot.supplier[0].records[0];
  const different = snapshot.supplier[0].records.find(row => row.company !== sample.company && row.goods !== sample.goods);
  assert.equal((await match('supplier', sample.company, sample.goods, '2026-12-05')).status, 'matched');
  assert.equal((await match('supplier', sample.creditCode.toLowerCase(), sample.goods, '2026-12-05')).status, 'matched');
  assert.equal((await match('supplier', sample.company, different.goods)).status, 'goods_mismatch');
  assert.equal((await match('supplier', sample.company, sample.goods, '2025-10-01')).status, 'unknown');
  assert.equal((await match('supplier', '企业内部测试名称', '保密采购样品')).status, 'unknown');
  const filing = await match('filing', snapshot.filing[0].records[0].company);
  assert.equal(filing.status, 'matched');
  assert.equal(filing.records[0].page, 1);
  assert.equal((await match('filing', sample.company)).status, 'unknown');
  assert.deepEqual(requests.map(row=>row.path), ['api/policies/supplier-match','api/policies/filing-match']);
  assert(requests.every(row=>row.options.credentials === 'omit' && row.options.referrerPolicy === 'no-referrer'));
});
