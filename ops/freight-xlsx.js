/** 读取 xlsx 中一张表的单元格值（文字、数字）。只读不写，不执行公式。文件来自外部，体积和结构均设上限 */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const MAX_FILE = 5e6; // 文件体积上限（字节）
  const MAX_XML = 12e6; // 单个部件解压后的体积上限（字节）
  const MAX_ITEMS = 300000; // 单元格、文字等的数量上限

  class SheetError extends Error { constructor(message) { super(message); this.name = 'SheetError'; } }
  const stop = (message) => { throw new SheetError(message); };
  const BROKEN = '文件不是xlsx格式，或已损坏。请用Excel或WPS打开原表，另存为xlsx后再导入。';

  /* ---------- 压缩包 ---------- */
  async function inflate(body) {
    if (node) {
      try { return new Uint8Array(require('zlib').inflateRawSync(body, { maxOutputLength: MAX_XML })); } catch (e) { return stop(e.code === 'ERR_BUFFER_TOO_LARGE' ? '文件内容过大，未导入。' : BROKEN); }
    }
    if (!root.DecompressionStream) stop('当前浏览器版本过低，无法读取xlsx文件。请更新浏览器后再导入。');
    const parts = [];
    let size = 0;
    try {
      const reader = new Blob([body]).stream().pipeThrough(new root.DecompressionStream('deflate-raw')).getReader();
      for (let x = await reader.read(); !x.done; x = await reader.read()) {
        size += x.value.length;
        if (size > MAX_XML) { reader.cancel().catch(() => {}); break; }
        parts.push(x.value);
      }
    } catch (e) { stop(BROKEN); }
    if (size > MAX_XML) stop('文件内容过大，未导入。');
    return new Uint8Array(await new Blob(parts).arrayBuffer());
  }
  /** 压缩包目录：部件名 → 读取函数 */
  function unzip(bytes) {
    if (bytes.length > MAX_FILE) stop('文件内容过大，未导入。');
    if (bytes[0] === 0xd0 && bytes[1] === 0xcf) stop('文件为旧版xls格式或已加密。请取消密码并另存为xlsx后再导入。');
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let end = bytes.length - 22;
    while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) stop(BROKEN);
    const parts = new Map();
    let at = v.getUint32(end + 16, true);
    for (let n = v.getUint16(end + 10, true); n > 0; n--) {
      if (v.getUint32(at, true) !== 0x02014b50) stop(BROKEN);
      const [method, size, name, extra, note, head] = [v.getUint16(at + 10, true), v.getUint32(at + 20, true), v.getUint16(at + 28, true), v.getUint16(at + 30, true), v.getUint16(at + 32, true), v.getUint32(at + 42, true)];
      parts.set(new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + name)), async () => {
        const from = head + 30 + v.getUint16(head + 26, true) + v.getUint16(head + 28, true);
        const body = bytes.subarray(from, from + size);
        return new TextDecoder().decode(method === 0 ? body : method === 8 ? await inflate(body) : stop(BROKEN));
      });
      at += 46 + name + extra + note;
    }
    return parts;
  }

  /* ---------- 表格内容。标签可带命名空间前缀 ---------- */
  const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  const decode = (s) => s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/gi, (_, hex, dec, name) => {
    if (name) return ENTITY[name.toLowerCase()];
    const code = hex ? parseInt(hex, 16) : Number(dec);
    return code > 0x10ffff ? '' : String.fromCodePoint(code);
  });
  /** 从前到后逐个取出标签；没有对应结束标签的，视为文件损坏。每段文字只扫描一次 */
  function each(xml, tag) {
    const open = new RegExp(`<((?:\\w+:)?${tag})(?=[\\s/>])([^<>]*)(>?)`, 'g');
    const list = [];
    for (let m = open.exec(xml); m; m = open.exec(xml)) {
      if (!m[3]) stop(BROKEN);
      const from = open.lastIndex;
      if (m[2].endsWith('/')) list.push({ attrs: m[2].slice(0, -1), body: '', start: m.index, end: from });
      else {
        const to = xml.indexOf(`</${m[1]}>`, from);
        if (to < 0) stop(BROKEN);
        open.lastIndex = to + m[1].length + 3;
        list.push({ attrs: m[2], body: xml.slice(from, to), start: m.index, end: open.lastIndex });
      }
      if (list.length > MAX_ITEMS) stop('文件内容过大，未导入。');
    }
    return list;
  }
  /** 去掉拼音注音 */
  function plain(xml) {
    let at = 0;
    const kept = each(xml, 'rPh').map((p) => { const s = xml.slice(at, p.start); at = p.end; return s; });
    return kept.join('') + xml.slice(at);
  }
  const attr = (attrs, name) => { const m = attrs.match(new RegExp(`(?:^|\\s)(?:\\w+:)?${name}=(?:"([^"]*)"|'([^']*)')`)); return m ? decode(m[1] || m[2] || '') : ''; };
  const textOf = (xml) => each(plain(xml), 't').map((t) => decode(t.body)).join('');

  function valueOf({ attrs, body }, shared) {
    const type = attr(attrs, 't');
    if (type === 'inlineStr') return textOf(body);
    const v = each(body, 'v')[0];
    if (!v) return undefined;
    if (type === 's') return shared[Number(v.body)];
    if (type === 'd') return { date: v.body.slice(0, 10) };
    return type === '' || type === 'n' ? Number(v.body) : decode(v.body);
  }
  /** 返回 { A1: 值, …, date1904 }；空单元格不列出 */
  async function readSheet(bytes, sheetName) {
    try {
      const parts = unzip(bytes);
      const part = (name) => (parts.has(name) ? parts.get(name)() : '');
      const book = await part('xl/workbook.xml');
      if (!book) stop(BROKEN);
      const sheet = each(book, 'sheet').find((s) => attr(s.attrs, 'name') === sheetName);
      if (!sheet) stop(`文件中没有“${sheetName}”表。请使用原模板填写。`);
      const rels = each(await part('xl/_rels/workbook.xml.rels'), 'Relationship');
      const target = (test) => { const r = rels.find(test); const t = r ? attr(r.attrs, 'Target') : ''; return t.startsWith('/') ? t.slice(1) : `xl/${t}`; };
      const [xml, strings] = await Promise.all([part(target((r) => attr(r.attrs, 'Id') === attr(sheet.attrs, 'id'))), part(target((r) => attr(r.attrs, 'Type').endsWith('/sharedStrings')))]);
      if (!xml) stop(BROKEN);
      const shared = each(strings, 'si').map((s) => textOf(s.body));
      const cells = each(xml, 'c').map((c) => [attr(c.attrs, 'r'), valueOf(c, shared)]).filter(([, v]) => v !== undefined && v !== '');
      if (cells.some(([ref]) => !ref)) stop(BROKEN); // 单元格未写明位置
      const setup = each(book, 'workbookPr')[0];
      return { ...Object.fromEntries(cells), date1904: Boolean(setup) && ['1', 'true'].includes(attr(setup.attrs, 'date1904')) };
    } catch (e) {
      if (e instanceof RangeError) stop(BROKEN); // 目录或长度越界
      throw e;
    }
  }

  const api = { readSheet, SheetError, MAX_FILE, MAX_XML };
  if (node) module.exports = api;
  else root.HainanXlsx = api;
})(typeof window !== 'undefined' ? window : globalThis);
