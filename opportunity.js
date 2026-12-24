/* A procurement notice, the factory's own quotation and its sources stay with one calculation. */
(function (root) {
  'use strict';
  const escape = x => String(x ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const show = n => new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2}).format(n) + ' 元';
  const number = value => {
    if (!['number','string'].includes(typeof value) || String(value).trim()==='') return null;
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 && n <= 1e12 ? n : null;
  };
  const cents = n => Math.round(n * 100);
  function evaluateQuote(input = {}) {
    const revenue=number(input.revenue), cost=number(input.cost), target=number(input.target);
    const freight=number(input.freight), baseline=number(input.baseline);
    return {
      freightLimit: [revenue,cost,target].includes(null) ? null : (cents(revenue)-cents(cost)-cents(target))/100,
      profit: [revenue,cost,freight].includes(null) ? null : (cents(revenue)-cents(cost)-cents(freight))/100,
      advantage: [baseline,cost,freight].includes(null) ? null : (cents(baseline)-cents(cost)-cents(freight))/100
    };
  }
  function verifiedBidLimit(lead) {
    const budget=lead?.budget;
    if (lead?.userProvided || budget?.kind!=='ceiling' || budget.scope!=='wholeBid' || budget.currency!=='CNY') return null;
    const cap=number(budget.yuan);
    return cap>0 && budget.quote?.trim() ? cap : null;
  }
  const amountText = yuan => yuan>=10000 && cents(yuan)%10000===0 ? (yuan/10000)+' 万元' : show(yuan);
  function checkBidCeiling(lead,quote={}) {
    const limit=verifiedBidLimit(lead), revenue=number(quote?.revenue);
    if (limit===null || revenue===null || (quote.bidScope && quote.bidScope!=='whole') || (quote.currency && quote.currency!=='CNY')) return null;
    const difference=(cents(revenue)-cents(limit))/100;
    const state=difference>0?'over':difference===0?'at':'under';
    const message=state==='over' ? '不含税报价已超出本包限价 '+amountText(difference)+'。本包最高 '+amountText(limit)+'，请至少调低 '+amountText(difference)+'，再核对含税交付总价。' :
      (state==='at'?'不含税报价已到本包限价 ':'本包限价 ')+amountText(limit)+'。请按采购文件核对税费、运输和安装是否计入最终投标总价。';
    return {state,limit,overBy:Math.max(0,difference),message};
  }
  function bidScopeField(lead,quote,attribute) {
    if (verifiedBidLimit(lead)===null) return '';
    return '<label class="bid-scope">这次报什么价<select '+attribute+'="bidScope">'+
      '<option value="whole">本包全部货物和服务</option><option value="partial"'+(quote.bidScope==='partial'?' selected':'')+'>只报一部分或单价</option></select></label>';
  }
  function showBidCheck(node,check) {
    node.hidden=!check;
    node.textContent=check?.message || '';
    node.dataset.state=check?.state || '';
  }
  const draftKey='hainan-selected-procurement-v1';
  let selected=null, active=null;
  function select(lead, quote = {}) {
    selected={lead,quote};
    try { root.sessionStorage.setItem(draftKey,JSON.stringify(selected)); } catch {}
  }
  function accept(state) {
    let selection=selected;
    try { selection ||= JSON.parse(root.sessionStorage.getItem(draftKey)); root.sessionStorage.removeItem(draftKey); } catch {}
    selected=null;
    const lead=selection?.lead || selection;
    if (!lead || lead.scenario !== state.story) return;
    const existing=read(state);
    if (existing?.lead?.id !== lead.id) state.procurement=JSON.stringify({lead,quote:selection?.quote || {},checks:{}});
    const drafts=quoteDrafts(state);
    delete drafts[lead.id];
    state.opportunityQuotes=JSON.stringify(drafts);
  }
  function read(state) {
    try { const d=JSON.parse(state.procurement); return d?.lead?.id && d.quote && d.checks ? d : null; } catch { return null; }
  }
  function quoteDrafts(state) {
    try { return JSON.parse(state.opportunityQuotes || '{}') || {}; } catch { return {}; }
  }
  function quoteFor(state,id) {
    const record=read(state);
    return {...(record?.lead?.id===id ? record.quote : quoteDrafts(state)[id])};
  }
  function setQuoteValue(state,id,field,value) {
    const record=read(state);
    if (record?.lead?.id===id) {
      record.quote[field]=value;
      state.procurement=JSON.stringify(record);
    } else {
      const drafts=quoteDrafts(state);
      drafts[id]={...drafts[id],[field]:value};
      state.opportunityQuotes=JSON.stringify(drafts);
    }
  }
  function link(url,label) {
    try {
      const u=new URL(url);
      if(u.protocol==='https:' && !u.username && !u.password) return '<a href="'+escape(u.href)+'" target="_blank" rel="noopener noreferrer">'+escape(label)+' ↗</a>';
    } catch {}
    return '';
  }
  const fields = [
    ['revenue','这批准备报多少（不含税，元）'],
    ['cost','走海南的整批成本（先扣除下方单列的运费，元）'],
    ['target','这单至少想留多少毛利（元）'],
    ['freight','这段还要另付多少运费（元）'],
    ['baseline','原来路线的整批成本（含运费，元）']
  ];
  function expired(q) {
    const today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});
    return Boolean(q.until && q.until<today);
  }
  function result(d,includeBidCheck=true) {
    const q=d.quote;
    if (d.checks.fit==='no') return '暂缓报价。拟供货物有一项硬性条件不符，请先换型号或核对采购文件。';
    if (d.checks.notice==='closed' || ['terminated','cancelled','closed','awarded'].includes(d.lead.status)) return '该项目已结束，保留这笔测算供回看。';
    if (d.lead.deadline?.at && Date.parse(d.lead.deadline.at+':00+08:00')<=Date.now()) return '投标时间已过，以下记录可用于下次询价。';
    if (expired(q)) return '这份报价已过有效期。请向原厂或货代确认价格和交期，再更新本单。';
    const f=evaluateQuote({...q,freight:q.included==='yes'?0:q.freight});
    const check=includeBidCheck && checkBidCeiling(d.lead,q);
    const lines=[];
    if (f.freightLimit!==null) lines.push(f.freightLimit<0?'即使这段免运费，距离目标毛利还差 '+show(-f.freightLimit)+'。':q.included==='yes'?'已含运费后，距离目标毛利还有 '+show(f.freightLimit)+' 的余量。':'为了保住目标毛利，这段运费最多可付 '+show(f.freightLimit)+'。');
    if (f.profit!==null) lines.push('按所填报价，本单预计毛利 '+show(f.profit)+'。');
    if (f.advantage!==null) lines.push('走海南比原路线'+(f.advantage>=0?'少花 ':'多花 ')+show(Math.abs(f.advantage))+'。');
    if (!lines.length) lines.push('填拟报价、海南成本和想留的毛利，就能算出运费上限。费用还没问到可以留空。');
    if (check) lines.unshift(check.message);
    return lines.join(' ');
  }
  function enquiry(d,recipient='all') {
    const l=d.lead, c=d.checks;
    return ['询价项目：'+l.title, ...(c.supplier?['询价对象或报价单：'+c.supplier]:[]),'供货范围：'+(c.item||l.quantity||l.product||l.title),
      '交付地：'+(c.destination||l.destination||l.region||'请确认'),'交期：'+(c.delivery||l.delivery||'请确认'),
      ...(recipient==='freight'?[]:[l.requirement,'请厂家列明型号、数量、产地、发货地址、包装尺寸及毛重、交期、单价、币种、贸易条款和报价有效期。']),
      ...(recipient==='supplier'?[]:[l.freightRequest||'请货代列出需补的发货地址、提货日期、件数、包装长宽高和毛重。请分别报直达交付地、经海南交付两种方案，列明各段费用、保险、提送货、港杂费、时效和报价有效期。'])
    ].filter(Boolean).join('\n');
  }
  // The same source URL also identifies the service in orders saved before phone contacts were added.
  const grundfosSales={label:'格兰富新加坡销售',phone:'+65 6681 9688'};
  const servicePhones=new Map([
    ['https://www.cooxupe.com.br/exportacao/en/export/',{label:'Cooxupé 总机，可转出口部',phone:'+55 35 3696 1200',source:'https://www.cooxupe.com.br/contato/',sourceName:'合作社联系方式'}],
    ['https://prograin.ca/international/en/contact/',{label:'Prograin 总机，可转食用豆销售',phone:'+1 450 469 5744'}],
    ['https://www.grundfos.com/sg/contact/where-to-buy',grundfosSales],
    ['https://www.grundfos.com/sg/contact',grundfosSales],
    ['https://www.chenwangs.com/',{label:'Chen Wang 业务电话',phone:'+65 6759 3511'}],
    ['https://www.eagleburgmann.com/en/contact/eagleburgmann-singapore-pte-ltd/',{label:'博格曼新加坡销售服务中心',phone:'+65 6481 3439'}],
    ['https://www.changjiulogistics.com/index.php?m=y2023.business',{label:'长久物流总机，转整车业务',phone:'010-57355999'}],
    ['https://app.mydhli.com/get-a-quote?CID=dgf_quote-book_quote',{
      label:'DHL 全球货运新加坡办事处',phone:'+65 6542 7668',source:'https://www.aviationdirectory.biz/directory/dhl-global-forwarding',sourceName:'新加坡航空航天工业协会企业名录',
      use:'可询空运、海运整柜或拼箱。整批货装不满一个集装箱时，可以请对方同时报拼箱价。'
    }],
    ['https://jdxq.haikou.gov.cn/xinwen/2026/show-11117.html',{
      label:'海航货运 · 美兰机场海口货运处柜台',phone:'0898-66215239',source:'https://www.hnacargo.com/Portal2/Contact.aspx',sourceName:'海航货运联系方式',
      use:'可咨询海航货运在海口的收运、提货手续。天津货航全货机（HT）的舱位和运价须向实际航司或包机方询问。'
    }]
  ]);
  function phoneLink(number) {
    const digits=number.replace(/[ -]/g,'');
    const dial=digits.startsWith('+')?digits:'+86'+digits.replace(/^0/,'');
    return '<a href="tel:'+dial+'">'+escape(number)+'</a>';
  }
  function serviceContact(url) {
    const contact=servicePhones.get(url);
    if(!contact)return '';
    return '<p>'+escape(contact.label)+' '+phoneLink(contact.phone)+
      (contact.source?' · '+link(contact.source,contact.sourceName):'')+'</p>'+
      (contact.use?'<p>'+escape(contact.use)+'</p>':'');
  }
  function supplyHtml(lead) {
    const titles={catalog:'原厂型号资料',brand:'品牌官方询价',candidate:'候选厂家',local:'海南加工案例',route:'物流参考',forwarder:'货代询价'};
    const supply=Array.isArray(lead.supply)?lead.supply:[];
    const groups=[['厂家与型号',false,'尚未找到可对应本单的厂家资料。'],['物流与询价',true,'尚未找到对应的运输资料，需要向货代核实路线。']];
    return groups.map(([heading,logistics,missing])=>{
      const rows=supply.filter(s=>s && (['route','forwarder'].includes(s.kind)||s.role==='运输')===logistics).map(s=>{
        const anchor=link(s.url,s.name);
        if(!anchor)return '';
        return '<li><strong>'+escape(titles[s.kind]||(logistics?'物流参考':'厂家资料'))+'</strong> · '+anchor+
          '<p>'+escape(s.note)+'</p>'+serviceContact(s.url)+'</li>';
      }).join('');
      return '<h4>'+heading+'</h4>'+(rows?'<ul>'+rows+'</ul>':'<p>'+missing+'</p>');
    }).join('')+'<section aria-label="平台提供的物流咨询"><h4>平台提供的物流咨询</h4>'+
      '<p>吴先生 '+phoneLink('13656001707')+'</p></section>';
  }
  function selectField(key,title,options,value) {
    return '<label>'+escape(title)+'<select data-proc="'+key+'">'+options.map(([k,t])=>'<option value="'+k+'"'+(k===(value||'')?' selected':'')+'>'+t+'</option>').join('')+'</select></label>';
  }
  function textField(key,title,value,type='text') {
    return '<label>'+escape(title)+'<input data-proc="'+key+'" type="'+type+'" '+(type==='number'?'inputmode="decimal" min="0" max="1000000000000" step="0.01"':'maxlength="240"')+' value="'+escape(value)+'"></label>';
  }
  function facts(d) {
    const l=d.lead;
    const rows=[['采购人',l.buyer],['整包预算或限价',l.budget?.yuan!=null?show(l.budget.yuan):'见原公告'],
      ['采购范围',l.quantity||l.product],['交付地',l.destination||l.region],['投标截止',l.deadline?.at?.replace('T',' ')],['交货时间',l.delivery],['先核什么',l.requirement||l.advice?.why]];
    return '<dl>'+rows.filter(([,v])=>v).map(([k,v])=>'<div><dt>'+escape(k)+'</dt><dd>'+escape(v)+'</dd></div>').join('')+'</dl>'+
      link(l.url,'采购原文')+'<p>上次核对 '+escape(String(l.fetchedAt||l.published||'').slice(0,10))+'。投标前请查看最新更正公告。</p>';
  }
  function mount(host,state,save) {
    const d=read(state); active=d;
    if(state.step===1&&state.procurementStage?.startsWith('company'))return;
    if(![1,6,7,8].includes(state.step)) return;
    if(!d) {
      if (![1,7,8].includes(state.step) || !state.acceptedStory || host.querySelector?.('[data-early-inquiry]')) return;
      const own=host.ownerDocument.createElement('button');
      const sale=host.querySelector?.('[data-sale-options]');
      own.type='button';own.className='lead-actions';own.textContent=sale?'核算对外报价和毛利':'用我自己的订单问价、算毛利';
      own.addEventListener('click',()=>{
        const title=state.product||'我的货品';
        state.procurement=JSON.stringify({lead:{id:'own-'+(state.orderId || root.crypto.randomUUID()),title,product:title,buyer:'待补',userProvided:true},quote:{},checks:{}});
        own.remove();save?.();mount(host,state,save);
        const details=host.querySelector('.procurement-note');
        const revenue=details?.querySelector('[data-proc="revenue"]');
        if (revenue) {
          details.open=true;revenue.closest('details').open=true;revenue.focus();
        }
      });
      (sale||host).append(own);return;
    }
    const box=host.ownerDocument.createElement('details');
    box.className='procurement-note';
    box.open=state.step===8;
    const q=d.quote,c=d.checks,l=d.lead;
    const importFreight=root.HainanDocumentQuote?.importFreight(state);
    const confirmedSale=()=>{
      const status=root.VoyageData?.quoteStatus(state,'sale');
      return !status || status.pending || /\bsale\b/.test(state.exampleKeys||'') ? null : number(status.total);
    };
    box.innerHTML='<summary>'+escape(l.product||l.title)+' · 这单值得报吗？</summary>'+(l.userProvided?'<p>用本笔业务的规格、交货地和自己的报价来算。</p>':facts(d))+
      '<div class="proc-fields">'+selectField('fit','我的规格和交期',[['','还在核对'],['yes','已核对，可以满足'],['no','有硬性要求不符']],c.fit)+
      selectField('notice','采购进度',[['','按现有公告跟进'],['closed','已收到终止或成交公告']],c.notice)+'</div>'+
      '<details><summary>找厂家和货代询价</summary>'+supplyHtml(l)+
      '<div class="proc-fields">'+textField('item','拟供型号、数量或缺的部件',c.item||l.quantity)+textField('destination','实际交货地',c.destination||l.destination||l.region)+
      textField('delivery','交期要求',c.delivery||l.delivery)+textField('supplier','原厂或货代、报价单号',c.supplier)+'</div>'+
      '<button type="button" data-proc-copy>复制询价内容</button><textarea readonly rows="6" aria-label="询价内容"></textarea></details>'+
      '<details '+(state.step===7?'open':'')+'><summary>算运费上限和整批毛利</summary><p>按同一批货和交付范围填人民币。成本含实际承担的税费、加工、设备、售后和安装。待核的减免先按未享惠算。</p>'+
      '<div class="proc-fields">'+bidScopeField(l,q,'data-proc')+fields.map(([k,title])=>textField(k,title,q[k],'number')).join('')+
      selectField('included','这段运费是否已经算进成本',[['','另付或待询'],['yes','成本中已含']],q.included)+
      textField('until','报价有效期（可留空）',q.until,'date')+'</div>'+
      (confirmedSale()!==null?'<button type="button" data-proc-sale>用本单已填的不含税售价 '+show(confirmedSale())+'</button>':'')+
      (importFreight?.available?'<p>进口段单据'+(importFreight.allIncluded?'已含运费。':'另付运费 '+show(importFreight.amount)+'。')+' 如果上述成本已经计入进口段运费，这里只填下一段。</p>'+
        (!importFreight.allIncluded?'<button type="button" data-proc-freight>本段是进口段，采用单据运费</button>':''):'')+'</details>'+
      '<p class="bid-ceiling-message" role="status" hidden></p><p class="proc-result" role="status"></p>';
    host.append(box);
    const update=()=>{box.querySelector('[data-proc="freight"]').disabled=q.included==='yes';
      const invalid=box.querySelector('input:invalid');
      showBidCheck(box.querySelector('.bid-ceiling-message'),box.querySelector('[data-proc="revenue"]').validity.valid ? checkBidCeiling(l,q) : null);
      box.querySelector('.proc-result').textContent=invalid?'请先核对“'+invalid.closest('label').textContent+'”。金额以元计，最多两位小数。':result(d,false);
      box.querySelector('textarea').value=enquiry(d);};
    function changed(){state.procurement=JSON.stringify(d);save?.();update();}
    box.addEventListener('input',ev=>{
      const el=ev.target,k=el.dataset.proc;
      if(!k) return;
      const group=['fit','notice','item','destination','delivery','supplier'].includes(k)?c:q;
      group[k]=el.value;changed();
    });
    box.querySelector('[data-proc-sale]')?.addEventListener('click',()=>{
      const total=confirmedSale(); if(total===null)return;
      q.revenue=String(total);box.querySelector('[data-proc="revenue"]').value=q.revenue;changed();
    });
    box.querySelector('[data-proc-freight]')?.addEventListener('click',()=>{
      q.included='';q.freight=String(importFreight.amount);
      box.querySelector('[data-proc="included"]').value='';
      box.querySelector('[data-proc="freight"]').value=q.freight;changed();
    });
    box.querySelector('[data-proc-copy]').addEventListener('click', async ev=>{
      const button=ev.currentTarget;
      try{await root.navigator.clipboard.writeText(enquiry(d));button.textContent='已复制询价内容';}
      catch{const area=box.querySelector('textarea');area.focus();area.select();button.textContent='已选中，可复制';}
    });
    update();
    if (l.budget && !l.budget.kind) {
      root.HainanLeads?.savedBidBudget?.(l).then(budget=>{
        if (!budget || !box.isConnected || read(state)?.lead?.id!==l.id) return;
        l.budget=budget;
        const revenue=box.querySelector('[data-proc="revenue"]');
        revenue.closest('.proc-fields').insertAdjacentHTML('afterbegin',bidScopeField(l,q,'data-proc'));
        changed();
      });
    }
  }
  function answer(question) {
    if (!active) return '';
    if (/这(?:笔|单|个项目).{0,8}(买家|采购人)|谁在买这/.test(question)) return '这单的采购人是'+active.lead.buyer+'。整包范围和投标截止时间在本页的采购原文中。';
    if (/这(?:笔|单|个项目).{0,8}(交期|交货时间|何时交付)/.test(question)) return active.checks.delivery||active.lead.delivery||'公告没有给出明确交期，请向采购人确认。';
    if (/运费上限|运费最多|这单.{0,6}(毛利|能留多少)/.test(question)) return result(active);
    if (/这单.{0,5}(询价|找厂家|找货代)|帮我写.{0,4}询价/.test(question)) return enquiry(active);
    return '';
  }
  const api={evaluateQuote,checkBidCeiling,bidScopeField,showBidCheck,result,enquiry,supplyHtml,select,accept,mount,answer,quoteFor,setQuoteValue,
    servicePhone:url=>servicePhones.get(url),current:()=>active};
  if(typeof module==='object'&&module.exports)module.exports=api;
  root.HainanOpportunity=api;
})(typeof globalThis==='object'?globalThis:this);
