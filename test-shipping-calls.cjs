'use strict';
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const assert = require('node:assert/strict');
// Exercise the shipped functions without loading a DOM, private notes or a carrier feed.
const code = readFileSync(join(__dirname,'shipping-calls.js'),'utf8');
const localWindow = {};
const entry = 'window.YangpuCalls = {mount,brief};';
assert.ok(code.includes(entry));
// Keep the same JS realm as the fixtures so deepStrictEqual compares prototypes too.
require('node:vm').compileFunction(code.replace(entry, 'window.testOnly = {parseSailings,status,portKey};'),['window'])(localWindow);
const {parseSailings:parse,status,portKey} = localWindow.testOnly;
const today = '2026-12-28';
const header = '起运港,目的港,船名,航次,离港,到港,进场截止,截单,箱重截止,来源,更新日';
const row = ['洋浦', '测试港', 'TEST SHIP', 'TEST01', '2026-12-31 18:00', '2027-01-01', '2026-12-30 10:30', '', '', '虚构船期资料', today];
const table = (...rows) => [header, ...rows.map(r => r.join(','))].join('\r\n');
const change = (i,x) => row.map((v,k) => i === k ? x : v);
const example = {from:row[0],to:row[1],ship:row[2],voyage:row[3],depart:row[4],arrive:row[5],gate:row[6],si:'',vgm:'',source:row[9],updated:today};
let tests = 0;
function ok(s, expected) {
  assert.deepEqual(parse(s, today), expected);
  tests++;
}
function bad(s, pattern, day = today) {
  assert.throws(() => parse(s, day), pattern);
  tests++;
}
for (const a of ['洋浦', '海南洋浦港', 'yangpu', 'Yangpu Port', 'CNYPG', 'CN YPG', 'ＹＡＮＧＰＵ']) {
  ok(table(change(0,a)), [example]);
}
const reverse = [...row]; reverse[0] = row[1]; reverse[1] = '洋浦港';
ok('\ufeff' + table(row,reverse).replaceAll(',', '\t') + '\r\n', [example,{...example,from:row[1],to:row[0]}]);
ok(table(change(9,'"测试, ""新版"" 资料"')), [{...example,source:'测试, "新版" 资料'}]);
ok(table(row).replaceAll(',', '\t').replace('虚构船期资料','自有,测试'), [{...example,source:'自有,测试'}]);
ok(table(change(5,'2026-12-31')), [{...example,arrive:'2026-12-31'}]);
ok(table(change(4,'2026-12-30')), [{...example,depart:'2026-12-30'}]);
ok(table(change(6,row[4])), [{...example,gate:row[4]}]);
ok(table(change(5,'2028-02-29 00:00')), [{...example,arrive:'2028-02-29 00:00'}]);
ok(table(['洋浦','测试港','甲','飞01','2026-12-31','2027-01-01','','','','测试','2026-12-27']),
 [{from:'洋浦',to:'测试港',ship:'甲',voyage:'飞01',depart:'2026-12-31',arrive:'2027-01-01',gate:'',si:'',vgm:'',source:'测试',updated:'2026-12-27'}]);
for (const i of [0,1,2,3,4,5,9,10]) bad(table(change(i,'')),/第2行，请填写/);
for (const i of [6,7,8]) {
  bad(table(change(i,'2026-12-31')), /第2行，.*HH:mm/);
  bad(table(change(i,'2026-12-31 18:01')), /第2行，.*晚于离港/);
}
for (const x of ['2026-02-29', '2026-11-31', '2025-01-12 24:00','2025-01-20 12:60','2026-13-01','2026-00-03','2026-1-01','2026/12/29','0099-10-01','2026-12-31T13:11']) {
  bad(table(change(4,x)), /第2行，离港请填/);
}
bad(table(change(0,'其他港')), /只有一端|仅有一端/);
bad(table(change(1,'yangpu')), /仅有一端/);
bad(table(change(5,row[4])), /到港须晚于/);
bad(table(change(5,'2026-12-31 17:59')), /到港须晚于/);
bad(table(change(5,'2026-12-30')), /到港须晚于/);
bad(table(change(10,'2027-01-01')), /更新日/);
bad(table(change(10,'2026-02-30')), /更新日/);
bad(table(change(10,'2026-12-28 10:02')), /更新日/);
bad(table(change(9,'甲'.repeat(101))), /来源不能超过/);
bad(table(change(9,'甲\u200b乙')), /隐藏字符/);
bad(table(row), /北京日期/,'2026-02-29');
bad(table(row,row), /第3行，与第2行.*重复/);
bad(table(row,change(3,'test 01')), /第3行，与第2行.*重复/);
bad(table(row,change(4,'2026-12-31 18:01')), /第3行，与第2行.*重复/);
bad(table(row,change(9,'来源,未引号')), /第3行，.*11 列/);
bad(table(row,change(9,'未完成"')), /第3行，.*双引号/);
bad(table(row,change(9,'"未完成')), /第3行，.*双引号/);
bad(table(row,change(9,'"未"完成')), /第3行，.*引号/);
bad(table(row,change(9,'"换\n行"')), /第3行，.*换行/);
bad(table(row,change(1,'')).replace('\r\n','\r\n\r\n'), /第4行，.*目的港.*整张表未导入/);
bad(table([...row,'']), /第2行，.*11 列/);
bad(table(row.slice(0,10)), /第2行，.*11 列/);
bad(table(row).replace('起运港','出发地'), /表头/);
bad(table(row).replace('船名,航次','航次,船名'), /表头/);
bad('', /第1行/);
bad(null, /第1行/);
bad(header, /至少填写/);
bad('a'.repeat(65537), /65536/);
const rows = Array.from({length:101}, (_,i) => change(3,'TEST' + i));
assert.equal(parse(table(...rows.slice(0,100)),today).length, 100); tests++;
bad(table(...rows), /第102行，.*100 条/);
const demo = {from:'洋浦',to:'虚构港',updated:today,depart:'2026-12-28',arrive:'2026-12-29'};
const now = today+' 21:09:00';
assert.ok(!status(demo,now).old);
assert.ok(status({...demo,depart:today+' 14:59'},now).old);
assert.ok(status({...demo,from:'虚构港',to:'洋浦',depart:today+' 14:59'},now).inTransit);
assert.ok(status({...demo,updated:'2026-12-20'},now).old);
assert.ok(!status({...demo,updated:'2026-12-21'},now).old);
assert.ok(status({...demo,updated:'2026-12-29'},now).old);
assert.match(status({...demo,si:today+' 21:08',gate:today+' 21:10'},now).warning,/交提单资料已截止/);
assert.match(status({...demo,vgm:today+' 21:10',gate:today+' 22:11'},now).warning,/报集装箱重量/);
assert.equal(portKey('Hai Phong'),portKey('海防港'));
assert.notEqual(portKey('海防港'),portKey('长滩'));
tests+=10;
for (const [name, code] of [['海防','VNHPH'],['林查班','THLCH'],['蒙德拉','INMUN'],['布里斯班','AUBRI']]) {
  const outbound=change(1,name+'港'), other=change(1,code);
  bad(table(outbound,other),/重复/);
  bad(table(outbound,change(1,name)),/重复/);
  assert.equal(portKey(name),portKey(code)); tests++;
  const reverse=[...other]; reverse[0]=code; reverse[1]='洋浦';
  const second=[...outbound]; second[3]='TEST02';
  assert.equal(parse(table(outbound,reverse,second),today).length,3); tests++;
}
for (let i=6;i<=8;i++) {
  const dates=['洋浦','海防','测试船','T','2026-12-31','2026-12-31 10:00','','','','虚构船期',today];
  for(const time of ['10:00','12:00']) {
    dates[i]='2026-12-31 '+time;
    bad(table(dates),/早于到港/);
  }
  dates[i]='2026-12-31 09:59';
  assert.equal(parse(table(dates),today).length,1);tests++;
}
console.log('PASS',tests,'local synthetic checks');
