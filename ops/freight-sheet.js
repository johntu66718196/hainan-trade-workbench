/** 测试用：在空白填报模板上填入测试数值。数值仅用于核对程序，不是运价 */
'use strict';
const fs = require('fs');
const path = require('path');
const X = require('./freight-xlsx.js');
const R = require('../freight-rates.js');

const FILE = path.join(__dirname, 'freight-template/货代每周运价填报表（模板）.xlsx');
const TODAY = '2026-12-27';
const HEAD = { C2: '测试单位甲', F2: '测试填报人', J2: '0000000000', C3: { date: '2026-12-25' }, F3: { date: '2026-12-28' }, J3: { date: '2027-03-28' }, C4: '同意公开展示', F4: '同意' };
const QUOTE = { F: '有', H: '测试船公司', I: '直达', K: 40, L: 'USD', M: 1000, N: 100, O: 0, P: 10, R: 700, S: 450, U: '可订舱价' };
const INLAND = { ...QUOTE, K: 3, L: 'CNY', M: 2000, N: 0, P: 200, R: 900, S: 200 };

const bytes = () => new Uint8Array(fs.readFileSync(FILE));
const blank = () => X.readSheet(bytes(), R.SHEET);
/** 按编号找到行号 */
const lineOf = (cells, no) => Number(Object.keys(cells).find((k) => /^A\d+$/.test(k) && cells[k] === no).slice(1));
/** rows：{ 编号: { 列: 值 } }；head：改动的表头单元格 */
function fill(cells, rows, head = {}) {
  const at = Object.entries(rows).flatMap(([no, cols]) => Object.entries(cols).map(([col, v]) => [`${col}${lineOf(cells, no)}`, v]));
  return { ...cells, ...HEAD, ...head, ...Object.fromEntries(at) };
}
module.exports = { TODAY, HEAD, QUOTE, INLAND, bytes, blank, lineOf, fill };
