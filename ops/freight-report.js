/**
 * 填报表核对结果：每份填报表一份，可直接转给填报货代。
 * 只写该份填报表及同一单位其他填报表的情况，不涉及其他货代。
 */
'use strict';

const NL = '\r\n';

/** 读取程序的提示写给导入人；转给货代时改用货代的说法 */
const forSender = (message) => message.replace(/再导入/g, '重新发回').replace(/未导入/g, '未能读取').replace(/导入当天/g, '核对当天');

const lane = (r) => `${r.no || '—'}，${r.from || '—'}→${r.to || '—'}，${r.box || '—'}`;

function verdict(f, n) {
  if (f.status === 'bad') return '本表表头有误，整表未收录。请按下列意见更正后，整表重新发回。';
  if (f.status === 'old') return '已收到贵司报价日期更晚的填报表，本表不再使用。';
  if (f.status === 'expired') return '本表有效期已过，未收录。';
  if (f.status === 'internal') return '本表选择“仅供内部参考”，运价不对外展示。';
  const parts = [`本表收录运价${n.shown}条`];
  if (n.ask) parts.push(`单独询价航线${n.ask}条`);
  const tail = n.bad ? `；${n.bad}行有误未收录，请更正后整表重新发回。` : '。';
  return parts.join('，') + tail;
}

function notes(f) {
  const out = [];
  if (f.status !== 'open') return out;
  if (f.head.named === '不同意') out.push('贵司选择不公开单位名称，网站不显示贵司名称。');
  else if (!f.named) out.push('贵司同期填报表对“是否公开单位名称”的选择不一致，网站暂不显示贵司名称。');
  if (f.overlap.length) out.push(`贵司另有同期填报表（${f.overlap.join('、')}）与本表航线重叠，请确认哪一份为更正版。`);
  return out;
}

function counts(f) {
  const live = f.status === 'open';
  const by = (fn) => f.rows.filter(fn).length;
  return {
    shown: by((r) => r.shown && r.state === 'ok'),
    ask: by((r) => r.shown && r.state === 'ask'),
    pass: by((r) => r.state === 'ok'),
    passAsk: by((r) => r.state === 'ask'),
    late: live ? by((r) => !r.shown && (r.state === 'ok' || r.state === 'ask')) : 0,
    none: by((r) => r.state === 'none'),
    dup: by((r) => r.state === 'dup'),
    bad: by((r) => r.state === 'bad'),
  };
}

/** 一份已核对填报表的核对结果。f 为 review() 返回的文件，day 为核对日期 */
function reportText(f, day) {
  const n = counts(f);
  const lines = [
    '运价填报核对结果',
    '',
    `文件：${f.file}`,
    `填报单位：${f.head.unit || '（未填写）'}`,
    `报价日期：${f.head.date || '（未填写）'}　有效期：${f.head.start || '？'}至${f.head.end || '？'}`,
    `核对日期：${day}`,
    '',
    `结论：${verdict(f, n)}`,
    ...notes(f),
  ];
  if (f.status === 'old' || f.status === 'expired') return lines.join(NL) + NL;
  lines.push('', '一、表头', ...(f.headIssues.length ? f.headIssues.map(forSender) : ['无问题。']));
  const bad = f.rows.filter((r) => r.state === 'bad');
  lines.push('', '二、有误未收录的行', ...(bad.length ? bad.map((r) => `第${r.line}行（${lane(r)}）：${r.issues.join('')}`) : ['无。']));
  // 未收录的表（仅供内部参考、表头有误）只报核对通过的行数
  const stats = f.status === 'open' ? [`收录运价${n.shown}行`, `单独询价${n.ask}行`] : [`核对通过${n.pass}行`, `单独询价${n.passAsk}行`];
  stats.push(`不经营${n.none}行`, `有误${n.bad}行`);
  if (n.dup) stats.push(`重复填报${n.dup}行（内容相同，按一行收录）`);
  if (n.late) stats.push(`单独有效期已过${n.late}行`);
  lines.push('', '三、统计', `${stats.join('；')}。`);
  if (bad.length || f.headIssues.length) lines.push('', '更正时请在原表上修改，整表发回，不要只发更正的行。');
  return lines.join(NL) + NL;
}

/** 无法读取的填报表 */
function failText(file, message, day) {
  return ['运价填报核对结果', '', `文件：${file}`, `核对日期：${day}`, '', `结论：本表未能读取，整表未收录。${forSender(message)}`, '', '请在原模板上填写后，整表重新发回。'].join(NL) + NL;
}

/** 报告文件名：核对结果_原文件名.txt，去掉 Windows 不允许的字符 */
const reportName = (file) => `核对结果_${file.replace(/\.xlsx$/i, '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')}.txt`;

module.exports = { reportText, failText, reportName };
