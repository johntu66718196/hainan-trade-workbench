/* Download an identical public notice for every browser. Match the user's fields on this device. */
(() => {
  const pending = new Map();
  const expiry = new Map();
  const paths = {supplier: 'api/policies/supplier-match', filing: 'api/policies/filing-match'};
  const compact = value => String(value || '').normalize('NFKC').replace(/\s/gu, '').toLowerCase();

  function batchesFor(scope) {
    if (!Object.hasOwn(paths, scope)) throw Error('未知名录');
    if (Date.now() >= (expiry.get(scope) || 0)) pending.delete(scope);
    if (!pending.has(scope)) {
      expiry.set(scope, Date.now() + 300000);
      pending.set(scope, fetch(paths[scope], {credentials: 'omit', referrerPolicy: 'no-referrer'})
        .then(async response => {
          if (!response.ok) throw Error('名录暂时不可用');
          const data = await response.json();
          if (data.scope !== scope || !Array.isArray(data.batches)) throw Error('名录格式不符');
          return data.batches;
        }).catch(error => { pending.delete(scope); throw error; }));
    }
    return pending.get(scope);
  }

  async function match(scope, company, goods = '', day) {
    const filing = scope === 'filing';
    const name = compact(company), product = compact(goods);
    const result = {ok:true, status:'need_input', records:[], coverage:''};
    if (!name || (!filing && !product)) {
      result.message = filing ? '请填写实际生产企业全称。' : '请填写供货企业和本批采购的货物。';
      return result;
    }
    const asOf = day || new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    const batches = (await batchesFor(scope)).filter(batch => batch.published <= asOf)
      .sort((a,b) => b.published.localeCompare(a.published));
    if (!batches.length) return {...result, status:'unknown', message:'该日期之前还没有收录这类公告。'};
    result.coverage = '已核对的公开批次：' + batches.map(batch => batch.published).join('、');
    const found = new Map();
    for (const batch of batches) {
      for (const row of batch.records) {
        if (row.effective && row.effective > asOf) continue;
        if (compact(row.company) !== name && compact(row.creditCode) !== name) continue;
        const key = JSON.stringify([row.company, row.creditCode, row.goods]);
        if (!found.has(key)) found.set(key, {...row, supplier:row.company,
          published:batch.published, sourceUrl:batch.sourceUrl});
      }
    }
    const rows = [...found.values()];
    if (!rows.length) return {...result, status:'unknown',
      message:'已收录的批次里没有查到这个全称。可以继续试算，再用认定或备案材料核对。'};
    if (filing) return {...result, status:'matched', records:rows,
      message:'这家企业出现在试点转备案公告中。请用当前备案凭证核对本单的产品和工艺。'};
    if (new Set(rows.map(row => row.creditCode)).size > 1) return {...result,
      message:'查到同名企业，请用采购单上的统一社会信用代码再核对。'};
    const exact = rows.filter(row => compact(row.goods) === product);
    if (exact.length) return {...result, status:'matched', records:exact,
      message:'这家企业和这项货物出现在同一份认定公告中。请再核对本批采购凭证。'};
    return {...result, status:'goods_mismatch', records:rows,
      message:'公告里有这家企业，但列的是其他货物。请按采购单上的具体品名再核对。'};
  }

  window.HainanPublicNotices = {match};
})();
