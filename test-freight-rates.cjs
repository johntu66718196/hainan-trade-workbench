/**
 * 海运运价测试：读取填报表、逐行核对、筛选可展示的运价、按路径查询。数值均为测试值，不是运价
 */
'use strict';
const assert = require('assert');
const zlib = require('zlib');
const X = require('./ops/freight-xlsx.js');
const R = require('./freight-rates.js');
const T = require('./ops/freight-sheet.js');

let passed = 0;
let failed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { failed++; console.error(`  ✗ ${name}\n    ${e.message}`); }
};
const { TODAY, QUOTE, INLAND } = T;
const count = (list, f) => list.filter(f).length;

/** 构造最小的 xlsx，用于测试异常文件 */
function zip(files) {
  const parts = []; const dir = []; let at = 0;
  Object.entries(files).forEach(([name, text]) => {
    const n = Buffer.from(name); const raw = Buffer.from(text); const body = zlib.deflateRawSync(raw);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(8, 8); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(h, n, body); dir.push(c, n); at += 30 + n.length + body.length;
  });
  const d = Buffer.concat(dir); const e = Buffer.alloc(22); const k = Object.keys(files).length;
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(k, 8); e.writeUInt16LE(k, 10); e.writeUInt32LE(d.length, 12); e.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...parts, d, e]));
}
const book = (sheet, extra = {}) => zip({
  'xl/workbook.xml': '<workbook xmlns:r="r"><sheets><sheet name="运价填报" sheetId="1" r:id="rId1"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="x/sharedStrings" Target="sharedStrings.xml"/></Relationships>',
  'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${sheet}</sheetData></worksheet>`, ...extra
});

(async () => {
  console.log('海运运价测试');
  const base = await T.blank();
  const ROWS = {
    'A1-20GP': { ...QUOTE, I: '中转', J: '新加坡' }, 'A3-20GP': { ...QUOTE, M: 900 }, 'A5-40RH': { F: '单独询价' }, 'A6-40RH': { F: '无' },
    'C1-20GP': INLAND, 'A9-40HQ': QUOTE
  };
  const sheet = (rows = {}, head = {}, name = '甲.xlsx') => R.parse(T.fill(base, { ...ROWS, ...rows }, head), name);
  const pick = (f, no) => f.rows.find((r) => r.no === no);
  const one = (patch, no = 'A1-20GP') => pick(sheet({ [no]: { ...ROWS[no], ...patch } }), no);
  const status = (list) => R.review(list, TODAY).files.map((f) => f.status);
  const shown = (list) => R.review(list, TODAY).files.map((f) => count(f.rows, (r) => r.shown));

  await test('空白模板可以读取：航线已预填，没有任何报价', () => {
    const f = R.parse(base, '模板.xlsx');
    assert.strictEqual(f.headIssues.length > 0, true);
    assert.strictEqual(count(f.rows, (r) => r.from), 44);
    assert.ok(f.rows.every((r) => r.state === 'empty' && r.rate === null));
  });

  await test('现有运价数据格式正确；没有运价时查询不报错', () => {
    assert.deepStrictEqual(R.checkData(require('./freight-rates-data.js')), []);
    const q = R.query({ v: 1, demo: false, made: TODAY, rows: [] }, { from: '桑托斯（巴西）', isle: '洋浦', land: '上海', box: '40HQ' }, TODAY);
    assert.deepStrictEqual([q.first.quotes, q.second.quotes, q.direct.quotes], [[], [], []]);
  });

  await test('读取填报表：表头、日期、合计；完整、询价、无报价分别计数', () => {
    const f = sheet();
    assert.deepStrictEqual(f.headIssues, []);
    assert.deepStrictEqual([f.head.date, f.head.start, f.head.end], ['2026-12-25', '2026-12-28', '2027-03-28']);
    const { rate, state } = pick(f, 'A1-20GP');
    assert.deepStrictEqual([state, rate.base, rate.total, rate.via], ['ok', 100000, 111000, '新加坡']);
    assert.deepStrictEqual(['ok', 'ask', 'none', 'bad'].map((s) => count(f.rows, (r) => r.state === s)), [4, 1, 1, 0]);
  });

  await test('逐项指出错误', () => {
    const bad = (patch, text, no) => { const r = one(patch, no); assert.strictEqual(r.state, 'bad', text); assert.ok(r.issues.join('').includes(text), `${text}：${r.issues.join('')}`); };
    bad({ K: undefined }, '缺航程'); bad({ K: 35.5 }, '航程'); bad({ N: '已含' }, '燃油及低硫附加费须为数字');
    bad({ M: 0 }, '基本海运费须大于0'); bad({ P: -5 }, '其他海运附加费不能小于0'); bad({ M: 3000.005 }, '最多两位小数');
    bad({ L: '美元' }, '币种'); bad({ V: '1月9日' }, '单独有效期止'); bad({ H: '长'.repeat(41) }, '船公司');
    bad({ J: undefined }, '缺中转港'); bad({ I: '直达' }, '直达航线不应填写中转港');
    bad({ D: '洋浦港' }, '目的港不在选项表中'); bad({ C: '洋浦' }, '起运港和目的港相同'); bad({ F: undefined }, '未选有无报价');
    bad({ L: 'USD' }, '内贸航线须用人民币', 'C1-20GP'); bad({ D: '海口' }, '岛内港口之间', 'C1-20GP');
  });

  await test('不采信表内“完整”字样和合计，按各栏重新核对和计算', () => {
    assert.strictEqual(one({ G: '完整', K: undefined }).state, 'bad');
    assert.strictEqual(one({ Q: 1 }).rate.total, 111000);
  });

  await test('表头有误的，整份不展示；结构改动或行数过多的，拒绝读取', () => {
    const say = (head) => sheet({}, head).headIssues.join('');
    assert.match(say({ C2: undefined }), /填报单位/); assert.match(say({ C3: '12月25日' }), /报价日期/);
    assert.match(say({ F3: { date: '2027-04-01' } }), /有效期/); assert.match(say({ F4: undefined }), /是否公开单位名称/);
    assert.deepStrictEqual([status([sheet({}, { C2: undefined })]), shown([sheet({}, { C2: undefined })])], [['bad'], [0]]);
    assert.throws(() => sheet({}, { M6: '海运费' }), /栏目与模板不一致/);
    assert.throws(() => sheet({}, { F501: '有' }), /500行/);
  });

  await test('异常文件给出中文说明', async () => {
    const say = (b, re) => assert.rejects(() => X.readSheet(b, R.SHEET), (e) => e.name === 'SheetError' && re.test(e.message));
    await say(new Uint8Array([1, 2, 3]), /不是xlsx/);
    await say(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, ...new Array(600).fill(0)]), /另存为xlsx/);
    await say(zip({ 'a.txt': 'x' }), /不是xlsx/);
    await say(T.bytes().slice(0, 20000), /不是xlsx|损坏/);
    await say(book('', { 'xl/workbook.xml': '<workbook><sheets><sheet name="Sheet1" r:id="rId1"/></sheets></workbook>' }), /没有“运价填报”/);
    await say(book(`<!--${'0'.repeat(X.MAX_XML + 10)}-->`), /过大/);
    for (const piece of ['<c >', '<c ', '<c r="A1"><v>']) {
      const t = Date.now();
      await say(book(piece.repeat(400000)), /./);
      assert.ok(Date.now() - t < 2000, `${piece} ${Date.now() - t}毫秒`);
    }
  });

  await test('兼容其他软件保存的文件：命名空间前缀、行内文字、拼音、1904日期', async () => {
    const got = await X.readSheet(book('<x:row r="1"><x:c r="A1" t="inlineStr"><x:is><x:t>甲&amp;乙&#20029;</x:t></x:is></x:c><x:c r="B1" t="s"><x:v>0</x:v></x:c><x:c r="C1" s="1"><x:v>44922</x:v></x:c><x:c r="D1"/></x:row>', {
      'xl/workbook.xml': '<x:workbook><x:workbookPr date1904="1"/><x:sheets><x:sheet name="运价填报" sheetId="1" r:id="rId1"/></x:sheets></x:workbook>',
      'xl/sharedStrings.xml': '<sst><si><r><t>洋</t></r><r><t xml:space="preserve">浦 </t></r><rPh><t>YANG</t></rPh></si></sst>'
    }), '运价填报');
    assert.deepStrictEqual([got.A1, got.B1, got.D1], ['甲&乙丽', '洋浦 ', undefined]);
    assert.strictEqual(R.isoDate(got.C1, got.date1904), '2026-12-28');
  });

  await test('四种状态：可展示、仅供内部参考、已过期、旧报价', () => {
    const inside = sheet({}, { C2: '测试单位乙', C4: '仅供内部参考', F4: undefined });
    const gone = sheet({}, { C2: '测试单位丙', C3: { date: '2026-11-25' }, F3: { date: '2026-11-26' }, J3: { date: '2026-12-26' } });
    const old = sheet({}, { C3: { date: '2026-12-18' } });
    assert.deepStrictEqual(status([sheet(), inside, gone, old]), ['open', 'internal', 'expired', 'old']);
    assert.deepStrictEqual(shown([sheet(), inside, gone, old]), [5, 0, 0, 0]);
  });

  await test('导出数据不含填报人、电话、备注和不公开的单位名称', () => {
    const rows = { 'A1-20GP': { ...ROWS['A1-20GP'], W: '内部说明' } };
    const text = JSON.stringify(R.publish([sheet(rows), sheet(rows, { C2: '测试单位乙', F4: '不同意' })], TODAY));
    ['测试填报人', '0000000000', '内部说明', '测试单位乙'].forEach((s) => assert.ok(!text.includes(s), s));
    assert.ok(text.includes('测试单位甲'));
  });

  await test('重复填报：内容相同只保留一行，内容不同的均不展示；有效期不重叠的都保留', () => {
    const a2 = (patch) => { const f = R.review([sheet({ 'A2-20GP': { ...ROWS['A1-20GP'], D: '洋浦', ...patch } })], TODAY).files[0]; return ['A1-20GP', 'A2-20GP'].map((no) => pick(f, no).shown); };
    assert.deepStrictEqual(a2({}), [true, false]);
    assert.deepStrictEqual(a2({ M: 9999 }), [false, false]);
    assert.deepStrictEqual(a2({ M: 9999, H: '另一船公司' }), [true, true]);
    const jan = sheet({}, { J3: { date: '2027-01-10' } });
    const feb = sheet({ 'A1-20GP': { ...ROWS['A1-20GP'], M: 9999 } }, { F3: { date: '2027-01-11' } });
    assert.deepStrictEqual(shown([jan, feb]), [5, 4]); // “单独询价”的同一航线只保留一行
  });

  await test('报价日期晚于导入当天的，不展示，也不顶替现行报价', () => {
    const typo = sheet({}, { C3: { date: '2027-12-25' }, F3: { date: '2027-12-28' }, J3: { date: '2028-03-28' } });
    assert.deepStrictEqual(status([sheet(), typo]), ['open', 'bad']);
  });

  await test('船公司、中转港夹带联系方式的不展示；全角、半角和大小写自动归一', () => {
    assert.match(one({ H: '测试 138-0013-8000' }).issues.join(''), /联系方式/);
    ['香港（微信abc）', '香港0898-12345678'].forEach((v) => assert.match(one({ J: v }).issues.join(''), /联系方式/, v));
    assert.strictEqual(one({ J: '新加坡（2027-01-05截关）' }).state, 'ok');
    const r = one({ C: '桑托斯(巴西)', E: '20gp', L: 'usd' });
    assert.deepStrictEqual([r.state, r.from, r.box, r.rate.ccy], ['ok', '桑托斯（巴西）', '20GP', 'USD']);
  });

  await test('单位名称含“虚构”的标记为虚构数据，不得与其他运价一起导出；没有可展示的不能导出', () => {
    const fake = sheet({}, { C2: '测试单位乙（虚构）' });
    assert.deepStrictEqual([R.publish([fake], TODAY).demo, R.publish([sheet()], TODAY).demo], [true, false]);
    assert.throws(() => R.publish([sheet(), fake], TODAY), /虚构数据/);
    assert.throws(() => R.publish([sheet({}, { C4: '仅供内部参考' })], TODAY), /没有可展示/);
  });

  await test('按路径查询：参考价较低时，仍以可订舱价为最低价；币种分列；到期次日不显示', () => {
    const list = [sheet(), sheet({ 'A3-20GP': { ...QUOTE, M: 500, U: '参考价' } }, { C2: '测试单位乙' }), sheet({ 'A3-20GP': { ...QUOTE, M: 800, L: 'EUR', V: { date: '2027-01-17' } } }, { C2: '测试单位丙' })];
    const out = R.publish(list, TODAY);
    assert.deepStrictEqual(R.checkData(out), []);
    const direct = (day) => R.query(out, { from: '桑托斯（巴西）', isle: '洋浦', land: '广州南沙', box: '20GP' }, day).direct;
    assert.deepStrictEqual(direct(TODAY).quotes.map((q) => [q.ccy, q.total, q.firm]), [['USD', 61000, false], ['USD', 101000, true], ['EUR', 91000, true]]);
    assert.deepStrictEqual(direct(TODAY).lows.map((x) => [x.ccy, x.cents, x.firm]), [['USD', 101000, true], ['EUR', 91000, true]]);
    assert.deepStrictEqual(['2027-01-17', '2027-01-18', '2027-03-28', '2027-03-29'].map((d) => direct(d).quotes.length), [3, 2, 2, 0]);
    assert.strictEqual(R.query(out, { from: '桑托斯（巴西）', isle: '洋浦', land: '上海', box: '40RH' }, TODAY).first.asks, 3);
  });

  await test('数据格式校验：合计不符、缺标记、多出字段的均指出', () => {
    const out = R.publish([sheet()], TODAY);
    const change = (patch) => R.checkData({ ...out, rows: [{ ...out.rows[0], ...patch }] }).length;
    assert.deepStrictEqual([change({}), change({ total: 1 }), change({ phone: '1' }), R.checkData({ ...out, demo: undefined }).length], [0, 1, 1, 1]);
  });

  await test('金额显示和北京时间', () => {
    assert.deepStrictEqual([R.money(350000, 'USD'), R.money(123456789, 'CNY')], ['3,500美元', '1,234,567.89元']);
    assert.strictEqual(R.today(new Date('2026-12-27T16:30:00Z')), '2026-12-28');
  });

  console.log(`海运运价测试：通过${passed}项，未通过${failed}项。\n`);
  if (failed) process.exitCode = 1;
})();
