import { runNativeTool } from './tool-only.mjs';

function read(packet) {
  const items = packet.passages;
  if (!Array.isArray(items) || !items.length || items.length > 4) throw Error('input');
  for (const [i, item] of items.entries()) {
    if (item.id !== 'E' + (i + 1) || !/^[a-f0-9]{64}$/.test(item.digest) ||
        !Number.isInteger(item.page) || item.page < 1 || !item.detail?.trim()) throw Error('evidence');
  }
  const primary = items[0];
  const parts = primary.detail.split(/(?=[（(][一二三四五六七八九十]+[）)])/u);
  const clean = s => s.replace(/\s+/gu, ' ').trim();
  const words = Array.isArray(packet.terms) ? packet.terms.filter(w=>typeof w==='string' && w.length>=2) : [];
  const score = s => words.reduce((sum,word)=>sum+(s.includes(word) ? Math.min(4, word.length) : 0), 0);
  let excerpt = clean(primary.detail);
  if (parts.length > 2) {
    const ranked = parts.slice(1).map(text=>({text,score:score(text)})).sort((a,b)=>b.score-a.score);
    if (ranked[0].score > 0) excerpt = clean(parts[0]) + ' ' + clean(ranked[0].text);
  }
  // Complete short provisions stay intact, including their conditions and exceptions.
  if (excerpt.length > 360) excerpt = excerpt.slice(0,357) + '…';
  return {ids: items.map(item => item.id), excerpt};
}
try {
  process.stdout.write(JSON.stringify(await runNativeTool('read_local_policy_passages',
    '读取本机检索命中的原文，核对文档指纹、页码与引用编号。', read, 3000)));
} catch { process.exitCode = 1; }
