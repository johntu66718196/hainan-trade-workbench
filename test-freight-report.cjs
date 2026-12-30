/**
 * 填报表核对结果测试：结论、有误行、统计、文件名。数值均为测试值，不是运价
 */
'use strict';
const assert = require('assert');
const R = require('./freight-rates.js');
const T = require('./ops/freight-sheet.js');
const { reportText, failText, reportName } = require('./ops/freight-report.js');

let passed = 0;
let failed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { failed++; console.error(`  ✗ ${name}\n    ${e.message}`); }
};
const { TODAY, QUOTE, INLAND } = T;

(async () => {
  console.log('填报表核对结果测试');
  const base = await T.blank();
  const ROWS = { 'A1-20GP': { ...QUOTE, I: '中转', J: '新加坡' }, 'A5-40RH': { F: '单独询价' }, 'A6-40RH': { F: '无' }, 'C1-20GP': INLAND };
  const sheet = (rows = {}, head = {}, name = '甲.xlsx') => R.parse(T.fill(base, { ...ROWS, ...rows }, head), name);
  const report = (list, i = 0) => reportText(R.review(list, TODAY).files[i], TODAY);

  await test('收录的表：结论写明收录条数，统计各类行数', () => {
    const text = report([sheet()]);
    assert.ok(text.includes('结论：本表收录运价2条，单独询价航线1条。'), text);
    assert.ok(text.includes('收录运价2行；单独询价1行；不经营1行；有误0行。'), text);
    assert.ok(!text.includes('整表发回'), text);
  });

  await test('有误的行逐行列出行号、编号、航线和原因', () => {
    const f = sheet({ 'A1-20GP': { ...ROWS['A1-20GP'], K: undefined } });
    const text = report([f]);
    const line = f.rows.find((r) => r.no === 'A1-20GP').line;
    assert.ok(text.includes('1行有误未收录，请更正后整表重新发回。'), text);
    assert.ok(text.includes(`第${line}行（A1-20GP，桑托斯（巴西）→洋浦，20GP）：缺航程。`), text);
    assert.ok(text.includes('不要只发更正的行'), text);
  });

  await test('表头有误的表整表不收录，仍列出各行问题', () => {
    const text = report([sheet({ 'A1-20GP': { ...ROWS['A1-20GP'], J: undefined } }, { C4: '' })]);
    assert.ok(text.includes('本表表头有误，整表未收录'), text);
    assert.ok(text.includes('未选网站展示意见。'), text);
    assert.ok(text.includes('缺中转港。'), text);
    assert.ok(text.includes('核对通过1行'), text);
  });

  await test('仅供内部参考的表不称“收录”，只报核对通过的行数', () => {
    const text = report([sheet({}, { C4: '仅供内部参考' })]);
    assert.ok(text.includes('运价不对外展示'), text);
    assert.ok(text.includes('核对通过2行；单独询价1行'), text);
    assert.ok(!text.includes('收录运价'), text);
  });

  await test('被较新填报表取代、已过期的表只写结论', () => {
    const old = sheet({}, { C3: { date: '2026-12-20' } }, '旧.xlsx');
    const text = report([old, sheet()], 0);
    assert.ok(text.includes('已收到贵司报价日期更晚的填报表，本表不再使用。'), text);
    assert.ok(!text.includes('一、表头'), text);
    const gone = report([sheet({}, { C3: { date: '2026-11-01' }, F3: { date: '2026-11-02' }, J3: { date: '2026-12-01' } })]);
    assert.ok(gone.includes('本表有效期已过，未收录。'), gone);
    const ahead = report([sheet({}, { C3: { date: '2026-12-28' } })]);
    assert.ok(ahead.includes('报价日期晚于核对当天，请核对。') && !ahead.includes('导入'), ahead);
  });

  await test('不公开单位名称、同期重叠的填报表另行提示', () => {
    assert.ok(report([sheet({}, { F4: '不同意' })]).includes('网站不显示贵司名称'));
    const a = sheet({}, {}, '甲1.xlsx');
    const b = sheet({ 'A1-20GP': { ...ROWS['A1-20GP'], H: '另一船公司' } }, {}, '甲2.xlsx');
    assert.ok(report([a, b]).includes('另有同期填报表（甲2.xlsx）与本表航线重叠'));
  });

  await test('核对结果不涉及其他货代', () => {
    const mine = sheet();
    const other = sheet({}, { C2: '测试单位乙' }, '乙.xlsx');
    const text = report([mine, other]);
    assert.ok(!text.includes('测试单位乙') && !text.includes('乙.xlsx'), text);
  });

  await test('无法读取的表写明原因；文件名去掉不允许的字符', () => {
    const text = failText('坏.xlsx', '“运价填报”表的栏目与模板不一致，请使用原模板填写。', TODAY);
    assert.ok(text.includes('结论：本表未能读取，整表未收录。“运价填报”表的栏目与模板不一致'), text);
    assert.strictEqual(reportName('单位:甲?_2026-12-25.XLSX'), '核对结果_单位_甲__2026-12-25.txt');
    assert.ok(text.endsWith('\r\n'));
    const zip = failText('旧.xls', '文件为旧版xls格式或已加密。请取消密码并另存为xlsx后再导入。', TODAY);
    assert.ok(zip.includes('另存为xlsx后重新发回。') && !zip.includes('导入'), zip);
  });

  console.log(`\n${passed} 通过，${failed} 失败`);
  if (failed) process.exit(1);
})();
