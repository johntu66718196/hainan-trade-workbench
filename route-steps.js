// 只改变当前看的内容。所有值、判定、示例隔离和交接仍由路线页维护。
(function(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HainanRouteSteps = factory();
})(typeof self !== 'undefined' ? self : this, function() {
  'use strict';
  const groups = {
    amounts:['imported','domestic','sale'],
    rate:['tariffRate'],
    cost:['extraPerBatch','oneOff','batches'],
    fund:['days','fundRate','vatRate']
  };
  const partOf = key => Object.keys(groups).find(name=>groups[name].includes(key));
  const expenses = name=>name === 'cost' || name === 'fund';
  const initial = (values, valid, lines) => {
    for (const [name, keys] of Object.entries(groups)) {
      if (keys.some(key=>!(lines && (key==='tariffRate' || key==='vatRate')) && !valid(key,values[key]))) return name;
    }
    return lines ? 'amounts' : 'rate';
  };

  function mount(entry, valid, money) {
    const byId = id=>entry.ownerDocument.getElementById(id);
    const detail = entry.querySelector('details');
    const helper = entry.querySelector('[data-rate-unknown]');
    const hint = byId('route-inquiry');
    const title = byId('route-step-title');
    const notes = byId('route-totals');
    const groupsUI = [...entry.querySelectorAll('[data-route-show]')];
    const labels = { amounts:'这三笔金额是同一批货的吗？', rate:'直接进口到内地，关税税率是多少？', status:'这批货怎样进口？',
      cost:'在海南加工，每批多花还是少花？', fund:'从进口到内销，要垫多久的税款？' };
    let lines = false, base = 'amounts';
    const current = ()=>entry.dataset.routeStep;
    const collapse = () => {
      helper.setAttribute('aria-expanded','false');
      hint.hidden = true;
    };
    function show(name, navigate) {
      if (!Object.hasOwn(labels,name) || (lines && name === 'rate')) return;
      if (!expenses(name)) base = name;
      detail.open = expenses(name);
      entry.dataset.routeStep = name;
      for (const [group,keys] of Object.entries(groups)) {
        for (const key of keys) byId(key).closest('.field').hidden = group !== name || byId(key).disabled;
      }
      entry.querySelector('fieldset').hidden = name !== 'status';
      for (const button of groupsUI) {
        button.hidden = lines && button.dataset.routeShow === 'rate';
        button.setAttribute('aria-pressed',String(button.dataset.routeShow === name));
      }
      title.textContent = labels[name];
      collapse();
      if (navigate) {
        title.focus({preventScroll:true});
        entry.scrollIntoView({block:'nearest'});
      }
    }
    entry.addEventListener('click',event=>{
      const button = event.target.closest('[data-route-show]');
      if (button) show(button.dataset.routeShow,true);
    });
    detail.addEventListener('toggle',()=>{
      if (detail.open !== expenses(current())) show(detail.open ? 'cost' : base,false);
    });
    helper.addEventListener('click',()=>{
      if (!hint.hidden) return collapse();
      hint.hidden = false;
      helper.setAttribute('aria-expanded','true');
      hint.scrollIntoView({block:'nearest'});
    });
    function update(values) {
      helper.hidden = values.tariffRate !== '' || lines;
      if (helper.hidden) collapse();
      const format = (key,label)=>label + (valid(key,values[key]) ? money(Number(values[key]))+' 元' : '待核');
      notes.textContent = [format('imported','进口 '),format('domestic','境内 '),format('sale','内销 ')].join(' · ');
      const rate = values.tariffRate;
      const rateButton = entry.querySelector('[data-route-show="rate"]');
      rateButton.textContent = valid('tariffRate',rate) ? '关税 '+rate+'%' : '填关税税率';
      const summary = detail.querySelector('summary');
      summary.textContent = '费用与资金假设' + (valid('batches',values.batches) ? ' · 每年 '+values.batches+' 批' : ' · 批数待核');
    }
    return {
      start(values, byLine) {
        lines = byLine;
        base = lines ? 'amounts' : 'rate';
        show(initial(values,valid,lines),false);
        update(values);
      },
      reveal:key=>show(partOf(key),false),
      update
    };
  }
  return {initial,partOf,mount};
});
