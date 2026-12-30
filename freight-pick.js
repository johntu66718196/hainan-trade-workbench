/* 把货运页“带进测算”的海运费交给关税助手，按原有的预览、确认流程写进进口料件单据。
   本文件只读本机保存的一条选择，不写订单；超过 7 天或用户点“不用”后清除。 */
(() => {
  'use strict';
  const KEY = 'hainan-freight-pick-v1', TTL = 7 * 86400000;
  const CCY = { USD: '美元', EUR: '欧元', CNY: '元' };
  function read() {
    let pick;
    try { pick = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
    const ok = pick && pick.v === 1 && /^\d{1,9}(?:\.\d{1,2})?$/.test(pick.amount) && Object.hasOwn(CCY, pick.currency) &&
      Number.isFinite(pick.saved) && Date.now() - pick.saved < TTL;
    if (!ok) { try { localStorage.removeItem(KEY); } catch {} return null; }
    return pick;
  }
  const text = (s) => String(s ?? '').replace(/[<>&"']/g, '');
  function banner(pick) {
    const box = document.createElement('div');
    box.className = 'freight-pick';
    box.setAttribute('role', 'note');
    box.style.cssText = 'margin:0 0 12px;padding:10px 14px;border:1px solid #c9d8cf;border-radius:8px;background:#eef5f0;display:flex;flex-wrap:wrap;gap:8px;align-items:center';
    const who = pick.unit ? text(pick.unit) : '未公开名称的货代';
    const p = document.createElement('p');
    p.textContent = `货运页带来的海运费：${pick.amount} ${CCY[pick.currency]}（${text(pick.from)} → ${text(pick.to)}，${text(pick.box)} × ${pick.boxes} 箱，${who}，` +
      `${pick.firm ? '可订舱价' : '参考价'}，有效至 ${text(pick.end)}）${pick.demo ? '。这是虚构示例，不能作为报价' : ''}。`;
    const use = document.createElement('button');
    use.type = 'button';
    use.textContent = '用这笔运费';
    use.addEventListener('click', () => window.HainanCompanion?.open(`把运费改为 ${pick.amount} ${CCY[pick.currency]}`));
    const drop = document.createElement('button');
    drop.type = 'button';
    drop.className = 'quiet';
    drop.textContent = '不用';
    drop.addEventListener('click', () => { try { localStorage.removeItem(KEY); } catch {} box.remove(); });
    const hint = document.createElement('p');
    hint.className = 'journey-notes';
    hint.textContent = '先选中要改运费的那一项料件。关税助手会先列出改前改后，确认后才写入；海运费按每箱价格乘箱数，未含目的港码头费、单证费和保险费。';
    p.style.cssText = hint.style.cssText = 'flex-basis:100%;margin:0';
    box.append(p, use, drop, hint);
    return box;
  }
  function place() {
    const editor = document.querySelector('[data-document-editor]');
    if (!editor || editor.previousElementSibling?.classList.contains('freight-pick')) return;
    const pick = read();
    if (pick) editor.before(banner(pick));
  }
  new MutationObserver(place).observe(document.body, { childList: true, subtree: true });
  place();
})();
