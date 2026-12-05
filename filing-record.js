/* Read the dated factory filing notice without changing any shipment answers. */
(() => {
  let timer, request, generation=0;
  function refresh(editedName) {
    clearTimeout(timer);
    request?.abort();
    const token=++generation;
    const box=document.querySelector('[data-filing-evidence]');
    if (!box) return;
    const company=(editedName ?? box.dataset.company ?? '').trim();
    box.replaceChildren();
    if (company.length<2) return;
    if (/[（(]虚构[）)]$/.test(company)) {
      box.textContent='练习使用虚构生产方。查实际企业时可填写登记全称。';
      return;
    }
    timer=setTimeout(async () => {
      request=new AbortController();
      let result;
      try {
        const response=await fetch('api/policies/filing-match?'+new URLSearchParams({company}), {signal:request.signal});
        if (!response.ok) throw Error();
        result=await response.json();
      } catch {
        if (token!==generation || !box.isConnected) return;
        result={message:'公开备案名单暂时查不到，仍可以按这家企业试算。'};
      }
      if (token!==generation || !box.isConnected) return;
      const note=document.createElement('p');
      note.className='journey-notes';
      note.setAttribute('role','status');
      note.textContent=result.message;
      box.replaceChildren(note);
      const record=result.records?.[0];
      if (result.status==='matched' && record) {
        const path=record.archiveUrl||'';
        if (/^\/api\/policies\/library\/[a-f0-9]{64}\.pdf#page=\d+$/.test(path)) {
          const link=document.createElement('a');
          link.href='.'+path; link.target='_blank'; link.rel='noopener';
          link.textContent=record.published+' 备案公告 · 第 '+record.page+' 页 ↗';
          box.append(link);
        }
      }
    },300);
  }
  document.addEventListener('input',event=>{
    if (event.target.matches('[data-public="company"]')) refresh(event.target.value);
  });
  window.addEventListener('hainan:journey-render', () => refresh());
  refresh();
})();
