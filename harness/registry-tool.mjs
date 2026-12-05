import { runToolOnly } from './tool-only.mjs';

const normalize = text => text.normalize('NFKC').replace(/\s+/gu, '');

function verifyNotice(row) {
  const { event, role, company, product, certificate, source } = row;
  const record = { event, role, company, product, certificate, source };
  if (event === 'registered') {
    const columns = Object.fromEntries(row.header.map((name, idx) => [name, row.cells[idx]]));
    if (role !== '注册人' || columns['注册人名称'] !== company || columns['产品名称'] !== product ||
        columns['注册证编号'] !== certificate || columns['序号'] !== String(row.rowNumber)) throw Error('table');
    return { ...record, quote: row.cells.join(' ｜ '), rowNumber: row.rowNumber };
  }
  const sentence = normalize(row.excerpt);
  const after = sentence.split('现注销' + normalize(company));
  if (event !== 'cancelled' || role !== '注销公告列名企业' || after.length !== 2 ||
      !after[1].includes(normalize(product)) || !after[1].includes(certificate)) throw Error('publication');
  return { ...record, quote: row.excerpt };
}

try { process.stdout.write(JSON.stringify(await runToolOnly('read_registry_notice', '逐行核对省药监公告的原文及证号。', verifyNotice))); }
catch { process.exitCode = 1; }
