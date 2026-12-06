// Keep layout counters out of the factual-number check. Strip only a sequence
// starting at one, at the beginning of separate lines, never numbers in a claim.
function plainLists(answer) {
  const lines = answer.replace(/\*\*([^*\n]+)\*\*/g, '$1').split(/\r?\n/);
  const marker = /^[ \t]*(?:[(（]([1-9]\d?)[)）]|([1-9]\d?)(?:[、)）]|[.．](?=[ \t])))[ \t]*/;
  const markers = lines.map(line => line.match(marker));
  const numbered = markers.filter(Boolean);
  if (numbered.length >= 2 && numbered.every((m, i) => Number(m[1] || m[2]) === i + 1)) {
    for (let i = 0; i < lines.length; i++) {
      if (markers[i]) lines[i] = lines[i].slice(markers[i][0].length);
    }
  }
  return lines.join('\n').trim();
}

function withoutVerifiedParents(text, code, evidence) {
  if (!/^\d{8}(?:\d{2})?$/.test(code || '')) return text;
  const checked = (full, n) => {
    if (code.startsWith(n.replace('.', '')) || evidence.includes(full)) return '该税目';
    throw Error('answer');
  };
  return text.replace(/第\s*(\d{2})\s*章/g, checked)
    .replace(/(?:税目|品目|子目|HS)\s*(\d{4}\.\d{2}|\d{2}\.\d{2}|\d{6}|\d{4})(?![\d.])/gi, checked)
    .replace(/(?<![\d.])(\d{4}\.\d{2}|\d{2}\.\d{2}|\d{6}|\d{4})\s*(?:税目|品目|子目|项下)/g, checked);
}

const rates = text => [...text.matchAll(/\d+(?:\.\d+)?\s*%/g)].map(m => m[0].replace(/\s/g, ''));
const namedRates = text => [...text.matchAll(/(最惠国|普通|协定|暂定|出口|增值|消费)税率\s*(?:为|是|:)?\s*(\d+(?:\.\d+)?)\s*%/g)]
  .map(m => m[1] + ':' + m[2]);
const numbers = text => text.match(/\d+(?:\.\d+)?/g) || [];

export function tradeGuidance(answer, record) {
  const text = plainLists(answer || '');
  const standard = text.normalize('NFKC');
  const facts = [record.detail,record.scope].join(' ').normalize('NFKC');
  const evidence = [record.title,record.code,record.edition,facts].join(' ').normalize('NFKC');
  const allowedRates = new Set(rates(facts));
  const allowedNamedRates = new Set(namedRates(facts));
  const allowedNumbers = new Set(numbers(evidence));
  if (!/[\u3400-\u9fff]/.test(text) || /(?:(?:免税|免证|必须领证)[。！]|无需核实|无需核对)/.test(text)
      || rates(standard).some(r => !allowedRates.has(r))
      || namedRates(standard).some(r => !allowedNamedRates.has(r))
      || numbers(withoutVerifiedParents(standard, record.code, evidence)).some(n => !allowedNumbers.has(n))) {
    throw Error('answer');
  }
  return text;
}
