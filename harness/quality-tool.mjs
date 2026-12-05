import { runToolOnly } from './tool-only.mjs';

const clean = text => text.normalize('NFKC').replace(/\s+/gu, '');
const empty = text => ['', '/', '-', '—', '无'].includes(clean(text));

function inspectionResult(caption, verdict, failed, untested) {
  const title = clean(caption);
  const value = clean(verdict);
  if (!empty(untested) || /更正|撤回|撤销|作废|勘误|纠正|废止/.test(title) ||
      /未检|待检|拟抽查|未判定|不予判定|未作检验|未经检验|未进行检验|未作判定|未予判定/.test(title + value)) return 'not_stated';
  const positive = /(?:监督抽查|专项抽查)所检项目(?:符合相关标准|符合标准要求|符合相关标准要求)的产品(?:名单|汇总表)?$/u.test(title);
  const negative = /(?:监督抽查|专项抽查)(?:结果)?不合格产品(?:名单|汇总表)?$/u.test(title);
  if (value) {
    if (['不合格', '所检项目不符合标准要求'].includes(value)) return positive ? 'not_stated' : 'nonconforming';
    if (['合格', '所检项目符合标准要求'].includes(value)) return negative || failed ? 'not_stated' : 'conforming';
    return 'not_stated';
  }
  if (negative) return 'nonconforming';
  return positive && !failed ? 'conforming' : 'not_stated';
}

function inspect(row) {
  const { header, cells, ...record } = row;
  const columns = header.map(label => clean(label).replace(/\(标称\)$/, ''));
  function readColumn(names, optional = false) {
    const indexes = columns.flatMap((name, i) => names.includes(name) ? [i] : []);
    if (optional && indexes.length === 0) return '';
    if (indexes.length !== 1) throw Error('column');
    return cells[indexes[0]];
  }
  function check(names, expected, optional = false) {
    if (clean(readColumn(names, optional)) !== clean(expected)) throw Error('column');
  }
  const producerCell = readColumn(['生产企业', '标称生产企业', '标称生产企业名称', '生产企业名称']);
  const sourceName = clean(producerCell);
  if (sourceName.replace(/\((?:标称|标称生产企业|标签标注)\)$/u, '') !== clean(record.producer)) throw Error('producer');
  const producerAttribution = sourceName.endsWith('(标签标注)') ? '产品标签标注的生产企业' : '标称生产企业';
  check(['被检主体', '被抽检单位', '被抽查单位', '被抽样单位', '被抽检企业'], record.sampledEntity, true);
  check(['产品名称', '商品名称'], record.product);
  check(['序号'], String(record.rowNumber));
  check(['规格型号'], record.model, true);
  check(['生产日期/批号'], record.batch, true);
  const failedText = readColumn(['不合格项目'], true);
  const failed = empty(failedText) ? '' : failedText;
  if (failed !== record.failedItems) throw Error('failed items');
  const verdict = readColumn(['检验结果', '检验结论', '抽查结果'], true);
  const untested = readColumn(['未检项目'], true);
  if (record.result !== inspectionResult(record.tableCaption, verdict, failed, untested)) throw Error('result');
  return { ...record, producerAttribution, producerSourceText: producerCell, quote: cells.join(' ｜ ') };
}

try { process.stdout.write(JSON.stringify(await runToolOnly('read_quality_inspection',
  '按官方抽查公示原表核对标称生产企业、被检主体、品名和样品结果。', inspect))); }
catch { process.exitCode = 1; }
