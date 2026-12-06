/* Read-only decision document shared by the screen and printable view. */
(() => {
  'use strict';
  const law = window.HainanCalc?.processingRuleUrl;
  const boundary='只做测算练习，不构成报关或税务意见。';
  const articles={
    legal:'第三条第一款',industry:'第三条第一款',filing:'第三条第一款、第七条',
    process:'第三条第二款、第十一条第二项',exceptions:'第十一条第一项',
    regime:'第三条第三款',receipt:'第八条',other:'第十一条第三项',
    ratio:'第三条第二款、第四条',eligibility:'第二条、第三条、第十一条'
  };
  function ruleLink(key) {
    const clauses=articles[key]||key;
    const article=clauses.match(/第[一二三四五六七八九十]+条/);
    const url=article?law+'#:~:text='+encodeURIComponent(article[0]):law;
    return link(url,'海关总署第 158 号公告 · '+clauses);
  }
  // The engine reruns its nine reference cases on this device, so a reader can check the arithmetic on the page.
  function selfCheck() {
    let check=null;
    // An optional appendix must never take the report down with it.
    try{check=window.HainanVoyageInsight?.selfCheck?.(window.HainanCalc);}catch(error){console.warn('内置校验未能运行',error);}
    if(!check)return null;
    const failed=check.total-check.passed;
    const table='<table><thead><tr><th scope="col">算例</th><th scope="col">说明</th><th scope="col">预期</th><th scope="col">实算</th><th scope="col">结果</th></tr></thead><tbody>'+
      check.rows.map(r=>'<tr><th scope="row">'+escape(r.id+' '+r.label)+'</th><td class="self-check-description">'+escape(r.description)+'</td><td>'+escape(r.expected)+'</td><td>'+escape(r.actual)+'</td><td>'+(r.ok?'一致':'不一致')+'</td></tr>').join('')+'</tbody></table>';
    const contrasts=check.contrasts.map(x=>'<p><b>'+escape(x.id+' · '+x.title)+'</b>：'+escape(x.from+' '+x.before+'；'+x.to+' '+x.after)+'。 '+ruleLink(x.rule)+'</p>').join('');
    return {heading:'内置校验：'+check.total+' 组算例'+(failed?'中有 '+failed+' 组不一致，请勿采用本机结果':'全部通过'),
      html:'<div class="self-check">'+table+'<p class="concl-small">P1 到 P4 是比赛数据包的练习表，V1 到 V5 是虚构算例。每次打开页面都由现行计算规则重算，是否达到 30% 按未舍入的金额比较。</p>'+contrasts+
        '<p class="concl-small">海南自产货物须经认定并与本批对应后才能扣除。算例金额只用于核对算法。</p></div>'};
  }
  function minorProcessDetails() {
    return '<details><summary>公告怎样界定微小加工？</summary><p>仅做一种或多种这类处理时不能享受本项优惠。公告列举掺混（含掺水、稀释等）、粘贴标签、更换包装、分拆、组合包装、削尖、去壳、简单研磨和简单切割等。微小加工由海南省商务厅会同省内相关单位认定。</p></details>';
  }
  function cumulativePath(s,c) {
    if(c.scope!=='mainland'||c.pass!==false||s.regime!=='bonded'||s.process!=='make'||
       s.legal==='no'||s.industry==='no'||s.filingStatus==='no'||s.exceptions==='hit')return '';
    return '<details><summary>上游也在海南加工，可以一起算吗？</summary><p>如果这批货由海关特殊监管区域或保税监管场所内的企业、或加工贸易企业保税进口，并由海南上下游不同的备案企业接续加工，可核对累计计算。请先确认上下游备案关系，再按各家实际投入的进口及境内料件合计重算。</p>'+ruleLink('第五条、第七条')+'</details>';
  }
  const islandLaw = 'https://www.hainan.gov.cn/hainan/0101/202611/926377e2319c47eb8ff62e034689d5a0.shtml';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const list = values => '<ol>'+values.map(x=>'<li>'+escape(x)+'</li>').join('')+'</ol>';
  const rows = pairs => '<table class="concl-kv"><tbody>'+pairs.map(([k,v])=>'<tr><th scope="row">'+escape(k)+'</th><td>'+escape(v)+'</td></tr>').join('')+'</tbody></table>';
  const section = (title,html) => '<section><h2>'+escape(title)+'</h2>'+html+'</section>';
  const priceLabels={target:'客户目标价',agreed:'已成交价'};
  function priceBasis(state) {
    return priceLabels[state.saleBasis] || (String(state.sale ?? '').trim()?'已有售价（口径待确认）':'客户目标价');
  }
  function quoteCents(value) {
    const text=String(value ?? '').trim();
    if(!/^\d{1,10}(?:\.\d{1,2})?$/.test(text))return null;
    const [whole,frac='']=text.split('.');
    return Number(whole)*100+Number(frac.padEnd(2,'0'));
  }
  function contribution(s,c={}) {
    const sale=c.quoteIssues?.some(x=>x.key==='sale')?null:quoteCents(s.sale);
    const cost=quoteCents(s.quoteCommonCost),duty=quoteCents(s.quoteOrdinaryDuty),fee=quoteCents(s.quoteReliefCost);
    const blocked=c.blocked || s.process==='pack' || c.pass===false;
    const normal=sale!==null&&cost!==null&&duty!==null?(sale-cost-duty)/100:null;
    const relieved=!blocked&&sale!==null&&cost!==null&&fee!==null?(sale-cost-fee)/100:null;
    return {sale,cost,duty,fee,blocked,normal,relieved};
  }
  function contributionSummary(s,c,yuan) {
    const a=contribution(s,c);
    const missing=!Number.isFinite(a.sale)?priceBasis(s):a.cost===null?'材料、生产、交付等直接成本':'';
    const normal=missing||a.duty===null?'待补'+(missing||'普通纳税的基础进口关税'):yuan(a.normal);
    const benefit=missing||a.fee===null?'待补'+(missing||'享惠另需的费用'):yuan(a.relieved);
    const line=(label,value)=>'<div><dt>'+escape(label)+'</dt><dd>'+escape(value)+'</dd></div>';
    const floor=a.cost!==null&&a.duty!==null?'按普通税负，整批不含税售价至少 '+yuan((a.cost+a.duty)/100)+' 才能覆盖这些直接成本。':'';
    const sample=String(s.exampleKeys||'').split(',').includes('sale')?'当前采用示例售价，核对本批报价后再决定是否接单。':'';
    const delta=!a.blocked&&a.normal!==null&&a.relieved!==null?(a.duty-a.fee)/100:null;
    const difference=delta===null?'':delta===0?'按这个报价，两种情况下留下的钱相同。':
      '如果这项优惠办下来，这批货会'+(delta>0?'多':'少')+'留 '+yuan(Math.abs(delta))+'。';
    const reminders=[sample,floor,difference,nextQuoteEvidence(s,c,yuan)].filter(Boolean);
    return '<dl class="report-metrics" data-quote-outcome>'+line('正常纳税后可留',normal)+
      (a.blocked?'':line('若本项关税全免，可留',benefit))+'</dl>'+
      (reminders.length?'<p class="journey-notes">'+escape(reminders.join(' '))+'</p>':'');
  }
  function nextQuoteEvidence(s,c={},yuan) {
    if(s.process==='pack'||c.confirmed)return '';
    if(c.pass===false&&Number.isFinite(c.minSale))return '按所填料件，整批售价达到 '+yuan(c.minSale)+' 时增值率才到 30%。接单前还需核对其他适用条件。';
    if(c.blocked)return c.reason||'按目前已填的条件，先按普通税负估价。';
    if(s.process!=='make')return '要确认优惠报价，先让工厂列出从进口料件到成品实际做了哪几步。';
    if(s.legal!=='yes')return '请先核实在海南生产的企业全称，用登记资料确认是哪家法人办理。';
    if(s.industry!=='yes')return '要确认优惠报价，先核实生产项目能对应鼓励类目录的哪一项。';
    if(s.filingStatus!=='yes')return '请先用备案资料核实这批成品和实际耗用的进口料件是否在范围内。';
    if(c.pass!==true)return '请用同一批货的销售报价和实际耗料清单，核对加工增值能否达到 30%。';
    if(c.pendingRegime)return '请用原进口报关单核对料件的缴税状态。若涉及加征关税，再核实这批货的排除凭证。';
    if(!s.exceptions||s.exceptions==='unknown')return '请用料件和成品的税号、原产地，核实有无影响本单的贸易措施。';
    if(!c.receiptRecorded)return '报价可以先谈。发货前，请核实这批货的办理回执和实际成交金额。';
    return '';
  }
  function quotationReport(s,c,yuan) {
    const a=contribution(s,c);
    const amount=n=>n===null?'待填':yuan(n/100);
    const saleSample=String(s.exampleKeys||'').split(',').includes('sale')&&a.sale!==null?'（模拟）':'';
    const figures=[[priceBasis(s)+'（整批不含税）',amount(a.sale)+saleSample],['这批货的共同直接成本',amount(a.cost)],
      ['普通纳税的基础进口关税',amount(a.duty)]];
    if(!a.blocked)figures.push(['申请本项优惠另需的费用',amount(a.fee)]);
    return contributionSummary(s,c,yuan)+rows(figures)+'<p class="concl-small">余款用于覆盖固定开支及利润。直接成本应扣除可抵扣的增值税。两种报价按相同的其他成本估算，消费税或不可抵扣的增值税如有差异，须另行核对。</p>';
  }
  function link(url,label) {
    try {
      const u=new URL(url);
      if (u.protocol==='https:' || u.protocol==='http:') return '<a href="'+escape(u.href)+'" target="_blank" rel="noopener noreferrer">'+escape(label||u.hostname)+'</a>';
    } catch {}
    return '';
  }
  function sourceList(external,island) {
    const refs=[{title:'海关总署公告 2025 年第 158 号 · 征管暂行办法',url:law}];
    if (island) refs.push({title:'琼财税〔2026〕986 号 · 岛内销售参照适用',url:islandLaw});
    refs.push(...(external||[]));
    // Regulations and official catalogues come first. Press items are kept apart so they are not read as a legal basis.
    const grouped=window.HainanVoyageInsight.classifySources(refs);
    const items=group=>group.map(ref=>link(ref.url,ref.title)).filter(Boolean).map(anchor=>'<li>'+anchor+'</li>').join('');
    const leads=items(grouped.leads);
    return '<ol data-report-sources="official">'+items(grouped.official)+'</ol>'+
      (leads?'<h3>背景线索</h3><p class="concl-small">以下是报道或转载，只说明线索来源，不作为判断依据。</p><ol data-report-sources="leads">'+leads+'</ol>':'');
  }
  function gateStrip(c,checks,exact) {
    const summary=window.HainanVoyageInsight.gates({rate:c.rate,pass:c.pass,precise:exact},checks);
    const cell=(label,gate,key)=>'<div class="concl-gate" data-gate="'+gate.state+'"><dt>'+escape(label)+'</dt><dd>'+escape(gate.text)+'</dd><dd class="concl-small">'+ruleLink(key)+'</dd></div>';
    return '<dl class="concl-gates" data-report-gates>'+cell('门槛一 · 增值比例',summary.ratio,'ratio')+cell('门槛二 · 适用条件',summary.terms,'eligibility')+'</dl>'+
      '<p class="concl-small">两道门槛都过，才可以申请免征进口关税。比例达标不代表条件已经满足。</p>';
  }
  function answerStrip(c,checks,sale,s) {
    // Same grounds as the verdict line above it, so the two never disagree.
    const blocked=c.blocked || s.process==='pack' || String(s.imported ?? '').trim()!=='' && Number(s.imported)===0;
    const indicative=Object.hasOwn(s,'saleBasis')&&s.saleBasis!=='agreed';
    const gates=indicative?[...(checks||[]),{label:'本批实际成交价',unknown:true}]:checks;
    const a=window.HainanVoyageInsight.answers({rate:c.rate,pass:c.pass,sale,materialTotal:c.materialTotal,minSale:c.minSale,maxMaterial:c.maxMaterial,gapSale:c.gap,gapCost:c.gapCost,
      blocked,confirmed:!indicative&&c.confirmed&&!s.exampleKeys},gates);
    const cell=(label,text,key)=>'<div><dt>'+escape(label)+'</dt><dd>'+escape(text)+'</dd>'+(key?'<dd class="concl-small">'+ruleLink(key)+'</dd>':'')+'</div>';
    return '<dl class="concl-answers" data-report-answers="'+a.state+'">'+cell('能不能免',a.can,'eligibility')+cell('差多少',indicative?a.gap.replace(/成交价/g,'所填售价'):a.gap,'ratio')+cell('怎么办',a.next)+'</dl>';
  }
  function checkTable(checks) {
    return '<table class="concl-tab"><thead><tr><th scope="col">序号</th><th scope="col">核对项目</th><th scope="col">本票判断</th><th scope="col">本批事实来源</th><th scope="col">规则出处</th></tr></thead><tbody>'+
      checks.map((x,i)=>'<tr><td>'+String(i+1).padStart(2,'0')+'</td><th scope="row">'+escape(x.label)+'</th><td><span class="report-check '+(x.fail?'no':x.unknown?'wait':'ok')+'">'+escape(x.value||'待核实')+'</span>'+(x.rule==='process'?minorProcessDetails():'')+'</td><td>'+escape(x.source||'本批资料待补')+'</td><td>'+(x.rule?ruleLink(x.rule):'待核对应条款')+'</td></tr>').join('')+'</tbody></table>';
  }
  function dutyBasis(ctx,amount) {
    const {state:s,view:v,calc:c,pair}=ctx;
    if(c.scope!=='mainland'||!pair.key)return {html:'',tasks:[]};
    const basis=v.tariffBasis||{},materials=basis.materials||[],demo=new Set(String(s.exampleKeys||'').split(','));
    const note=txt=>'<p class="concl-small">'+escape(txt)+'</p>';
    const materialNames=[...new Set(materials.map(m=>m.name).filter(Boolean))];
    const inputName=materialNames.length>1?materialNames.join('、')+'（须核对整批计税口径）':s.material||materialNames[0]||'本批进口料件';
    const tasks=[];
    const notes=[];
    const form=pair.key==='island'?'paid':c.lineDuty?.active?'lines':'rate';
    const has=k=>s[k]!=null&&String(s[k]).trim()!==''&&Number.isFinite(Number(s[k]))&&Number(s[k])>=0;
    let detail='';
    if(form==='paid'){
      const paid=has('paid')?amount(Number(s.paid)):'待补金额';
      detail=rows([['可比订单实缴基础进口关税',paid],['金额来源',!has('paid')?'等待可比订单税单':demo.has('paid')?'演示输入':'企业填报的可比订单实缴额']]);
      tasks.push('按同数量、同料件的海关税款缴款书核对可比订单实缴额，再核对本票实际减免额。');
    }else if(form==='lines'){
      const lines=c.lineDuty;
      detail='<table class="concl-tab"><thead><tr><th>进口料件</th><th>计税金额</th><th>试算税率</th><th>基础关税</th><th>税率依据</th></tr></thead><tbody>'+
        lines.rows.map((x,i)=>'<tr><th scope="row">'+escape(x.name||'料件 '+(i+1))+'</th><td>'+escape(amount(x.amount))+'</td><td>'+escape(x.rate==null?'待补':x.rate+'%')+'</td><td>'+escape(amount(x.duty,'待算'))+'</td><td>'+escape(x.basis?'企业提供，待核对：'+x.basis:'企业试算假设，待核对')+'</td></tr>').join('')+'</tbody></table>'+
        note(lines.error||'各项基础进口关税合计 '+amount(lines.duty)+'。');
    }else{
      const pending=c.quoteIssues?.some(x=>x.key==='imported');
      const expression=[pending?'明细待核对':has('imported')?amount(Number(s.imported)):'待补完税价格',
        has('rate')?s.rate+'%':'待补税率'].join(' × ')+' = '+amount(c.duty,'待算');
      detail=rows([['进口料件',inputName],['整批完税价格 × 填报税率',expression],
        ['税率来源',has('rate')?(demo.has('rate')?'演示税率，供试算':'企业填报的试算税率，待核本票适用条件'):'尚未填写本票试算税率']]);
    }
    const names=form==='lines'?c.lineDuty.rows.map(r=>r.name).filter(Boolean):materials.map(m=>m.name).filter(Boolean);
    for(const name of new Set(names.length?names:[inputName])){
      const same=materials.filter(m=>m.name===name);
      const country=same.length&&same.every(m=>m.country&&m.country===same[0].country)?same[0].country:'';
      if(country)notes.push(name+'的填报原产地为'+country+'，请用该料件原产资料核对。');
      else tasks.push('核实'+name+'的实际原产国，再按其税号和申报日期查适用税率、协定及四类贸易措施。');
      for(const m of same.filter(m=>m.quota)){
        const label=m.quota.status==='listed'?'配额表列明该税号':'配额表未列该税号';
        detail+=note(name+' · 这次测算保存的公开配额表核对记录：'+m.hs+'，'+label+'（业务日期 '+basis.businessDate+'）。')+
          link(m.quota.source,'查看对应配额原件');
      }
    }
    if(basis.declarationDate)notes.push('本票进口申报日由企业填报为 '+basis.declarationDate+'，请与报关单核对。');
    else{
      if(basis.businessDate)notes.push('这批货的业务日期 '+basis.businessDate+'。实际进口申报日待核。');
      tasks.push('用本票进口报关单核对实际申报日期，并查当日税则及适用措施。');
    }
    if(form!=='paid')notes.push('目录原页可证明表列税率。本票适用税率及实缴金额须与归类、原产资料和海关税款单证对应。');
    return {html:'<div data-report-duty-basis><h3>进口关税的计算依据</h3>'+detail+notes.map(note).join('')+'</div>',tasks};
  }
  // The comparison is an add-on to the document. If it is missing or fails, the report still prints.
  function routeTable(ctx) {
    try { return window.HainanVoyageRoutes?.render(ctx) || ''; } catch { return ''; }
  }
  function render(ctx) {
    const {state:s,view:v,calc:c,pair,checks,missing,advice,yuan}=ctx;
    const has=k=>s[k]!=null && String(s[k]).trim()!=='' && Number.isFinite(Number(s[k]));
    const simulated=new Set(String(s.exampleKeys||'').split(',').filter(Boolean));
    const sum=k=>c.quoteIssues?.some(x=>x.key===k)?'明细待核对':has(k)?yuan(Number(s[k]))+(simulated.has(k)?'（模拟）':''):'待补金额';
    const scoped=['mainland','island'].includes(c.scope);
    const incomplete=scoped && !Number.isFinite(c.rate);
    const dated=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    const review=(checks||[]).filter(x=>x.unknown||x.fail).map(x=>x.label+'：'+(x.value||'待核对'));
    const tasks=[...new Set([...(c.quoteIssues||[]).map(x=>x.message),...(missing||[]).map(x=>x[1]),...review,...(advice||[])])];
    const flow={mainland:'海南加工后销往内地',island:'海南岛内销售',export:'从海南直接出口',unknown:'销售去向待补充'}[c.scope]||'销售去向待补充';
    const role=window.HainanRoleJourney?.referenceFor?.(s.story);
    const fieldValue = k => {
      if(k==='company'&&role&&role.reportedCompany===s.company)return role.company+'（旧版练习现按虚构主体展示）';
      if(k==='company'&&String(s.story||'').startsWith('模拟询单｜'))return s.company?(s.company.includes('虚构')?s.company:s.company+'（练习所填，模拟金额不能当作该企业实际经营数据）'):'练习主体待填';
      if(s[k]) return s[k]+'（填报）';
      const candidate=v.items?.find(x=>x.path===k)?.candidateValue || v[k];
      return typeof candidate==='string'&&candidate.trim()?candidate+'（按你填写的信息，仍需核对）':'尚未填写';
    };
    const basics=[['生产主体',fieldValue('company')],['成品',fieldValue('product')],['销售去向',flow],['比较对象',pair.key?pair.base+' 与 '+pair.plan:'尚未选定'],['本票业务',s.story||'尚未填写']];
    if(c.scope==='island')basics.push(['岛内销售日期',s.flowDate||'待补日期']);
    const title='加工增值免关税测算参考结论';
    const amount=(n,otherwise='待补金额')=>Number.isFinite(n)?yuan(n):otherwise;
    const exact=scoped&&Number.isFinite(c.rate)&&has('sale')&&Number.isFinite(c.materialTotal)?window.HainanVoyageInsight.preciseRate(Number(s.sale).toFixed(2),c.materialTotal.toFixed(2),c.rate):'';
    const rateRows=[['进口料件（整批）',sum('imported')],['境内采购料件（计入金额）',sum('domestic')],[priceBasis(s)+'（不含税）',sum('sale')],['加工增值率',ctx.rate]];
    if(exact)rateRows.push(['增值率（截取至小数点后四位）',exact]);
    const gains=[['整批成本变化',ctx.saving],['相对现行方案',ctx.change],['可减免的基础进口关税',ctx.limit]];
    if(pair.key&&has('baseline')){
      gains.push([pair.base+'成本',sum('baseline')],[pair.plan+'成本',Number.isFinite(c.net)?amount(Number(s.baseline)-c.net):'待算']);
    }
    const evidence=dutyBasis(ctx,amount);
    const plan=c.planned;
    const futureNet=n=>n===0?'整批持平':(n>0?'整批少花 ':'整批多花 ')+yuan(Math.abs(n));
    let planned='';
    if(plan){
      const future=plan.error||futureNet(plan.net)+(Number.isFinite(plan.percent)?'，成本'+(plan.percent===0?'变动 ':plan.percent>0?'下降 ':'上升 ')+Math.abs(plan.percent)+'%':'');
      planned='<div class="concl-plan" data-report-plan><h3>筹建前后，同一票货</h3>'+
        rows([['按当前办理状态',ctx.saving],['假设办妥设立及备案后',future]])+
        '<p class="concl-small">第二行情景假设'+escape(plan.conditions.join('、'))+'，沿用本票售价和交付数量。实际申报仍须按本票单证及主管海关办理结果复核。</p></div>';
    }
    const follow=(missing||[]).map(([page,label,key])=>ctx.linkTo(page,label,key)).join(' ');
    const caseSources=role?'<h3>练习的公开取材</h3><p>'+escape(role.prototype)+' 下列报道记录公开业务背景。示例生产方为虚构企业，示例报价和办理情况为练习设定。自行填报的金额请用本批凭证核对。</p><ul>'+role.sources.map(ref=>'<li>'+link(ref.url,ref.title)+'</li>').join('')+'</ul>':'';
    const origin=sourceList(ctx.sourceLinks||v.sources||[],c.scope==='island')+caseSources;
    const notes=[...new Set([...tasks,...evidence.tasks])];
    const ref=window.HainanVoyageInsight.shortRef(s.orderId);
    const stateLabel=(String(s.story||'').startsWith('模拟询单｜')?'模拟询单 · ':'')+(s.saleBasis==='target'?'按客户目标价试算 · ':'')+(c.scope==='export'?'适用范围说明':incomplete?'试算草稿 · 金额待补':c.blocked?'当前填报条件下不适用':c.confirmed?'本票已记载办理凭据':ctx.tone==='ok'?'两道门槛均已通过 · 按企业自述':ctx.tone==='trial'?'按试算数通过 · 待确认':ctx.tone==='wait'?'比例已达标 · 条件待核':'按已填资料试算');
    const toolbar='<div class="concl-actions"><button type="button" data-report-command="print">打印 / 另存 PDF</button><button type="button" data-report-command="copy">复制待核事项</button><span data-copy-status role="status"></span></div>';
    if(s.triageShortcut==='normal'&&s.process==='pack'&&s.flow==='mainland'){
      return toolbar+'<article class="concl" id="quickConclDoc"><header class="concl-head"><p class="concl-org">海南税贸工作台</p><h1>正常纳税报价试算</h1><p class="concl-small">'+boundary+'</p><p>'+escape(s.story)+'</p></header>'+
        section('这单按普通税负能留多少钱',quotationReport(s,c,yuan)+(ctx.documentHtml||''))+
        section('报价前再核一次','<div data-report-tasks><p>你确认在海南只做换包装等简单处理，按正常税负报价。请用料件报价、加工和运输报价核实直接成本，再向报关方核实这批货的基础进口关税。</p></div>'+
          ruleLink('第十一条第二项')+minorProcessDetails()+' '+ctx.linkTo(ctx.costPage,'调整报价和成本','sale'))+'</article>';
    }
    // The sale price is the same in both plans, so the batch earns more by exactly what it spends less. The verdict answers the home page's question in its words.
    const earned=c.net===0?'持平':(c.net>0?'多赚 ':'少赚 ')+yuan(Math.abs(c.net));
    const costLine=pair.key&&Number.isFinite(c.net)?'<p><strong>按本票输入，整批'+escape(earned)+(Number.isFinite(c.percent)?'，成本'+escape(ctx.change):'')+'。</strong> '+escape(c.blocked?'按当前条件计税对照。':c.confirmed?'按已记录办理条件测算。':'按其余享惠条件均满足试算。')+'</p>':'';
    const priceNote=s.saleBasis==='target'?'本次按客户目标价估算。签约后，请用实际成交价重算增值率，再核对是否可以申报。':
      Object.hasOwn(s,'saleBasis')&&!s.saleBasis&&has('sale')?'请核对已有售价的来源，再按实际成交价确认申报金额。':'';
    const warnings=(simulated.size?'<p class="concl-warn">本次用了模拟金额。附件已标出对应项目。</p>':'')+(priceNote?'<p class="concl-warn">'+priceNote+'</p>':'')+(incomplete?'<p class="concl-warn">以下为当前已知情况。补齐计算所需的金额后，可生成本票的增值率与临界值。</p>':'');
    const parts=[
      section('一、基本情况',rows(basics)),
      section('二、八项条件核对',checkTable(checks||[])+'<p class="concl-small">按本票资料区分企业自述、公开依据和待办理事项。确认编号按申报结果记录，其他应税情形另向主管海关核实。</p>'),
      section('三、收益估算',(c.scope==='mainland'?quotationReport(s,c,yuan):'')+rows(gains)+evidence.html+'<p>'+escape(ctx.interpretation)+'</p>'+planned),
      section('四、待办与待核事项','<div data-report-tasks>'+ (notes.length?list(notes):'<p>按本票申报核对正式资料并留存。</p>') +'</div>'+(follow?'<div class="journey-revise">'+follow+'</div>':'')),
      section('五、依据',origin+(v.summary?'<p class="concl-small">'+escape(v.summary)+'</p>':'')),
      section('六、声明','<p>'+boundary+' 本报告供企业内部比较与复核使用。能否享惠及实际税额以本票备案资料、原始单证和海关审核为准。收益仅计本项进口关税优惠，进口环节增值税和消费税须另按适用规定核算。 '+ruleLink('第二条')+'</p>')
    ];
    const trace=section('附件一　计算过程',rows(rateRows)+(scoped?'<p>基本口径为内销价减去计入的料件金额，再除以计入的料件金额。分母为零时无法计算比例。 '+ruleLink('ratio')+'</p>':'')+(ctx.documentHtml||''));
    let bounds='';
    if(scoped && Number.isFinite(c.rate)){
      const bs=[['所填售价下计入料件的最高合计',amount(c.maxMaterial)],['当前料件对应的最低达标内销价',amount(c.minSale)]];
      if(c.pass===false&&Number.isFinite(c.gapCost))bs.push(['保持客户售价，计入料件还需减少',amount(c.gapCost)]);
      bounds=section('附件二　临界值',rows(bs)+'<p class="concl-small">每次只改变一项。售价临界值只用于核对门槛，整批成本比较沿用同一售价。 '+ruleLink('ratio')+'</p>'+cumulativePath(s,c));
    }
    const verified=c.scope==='mainland'?selfCheck():null;
    if(verified)bounds+=section('附件三　'+verified.heading,verified.html);
    return toolbar+'<article class="concl" id="quickConclDoc"><header class="concl-head"><p class="concl-org">海南税贸工作台</p><h1>'+title+'</h1><p class="concl-small">'+boundary+'</p><p class="concl-meta">编号 <span title="'+escape(s.orderId||'')+'">'+escape(ref)+'</span>　·　测算日期 '+escape(dated)+'（北京时间）　·　规则 '+escape(window.HainanCalc?.ruleVersion||'见依据')+'</p></header>'+
      '<section class="concl-verdict"'+(ctx.tone?' data-tone="'+escape(ctx.tone)+'"':'')+'><small>'+escape(stateLabel)+'</small><b>'+escape(ctx.verdict)+'</b>'+(c.scope==='mainland'?'<p class="concl-small">'+ruleLink('eligibility')+'</p>':'')+costLine+(plan&&Number.isFinite(plan.net)?'<p>若拟设主体及本票备案办妥，以相同售价试算，'+escape(futureNet(plan.net))+'。</p>':'')+'</section>'+(c.scope==='mainland'?answerStrip(c,checks||[],exact?Number(s.sale):null,s):'')+(scoped?gateStrip(c,checks||[],exact):'')+routeTable(ctx)+warnings+parts.join('')+'<div class="concl-appx">'+trace+bounds+'</div></article>';
  }
  document.addEventListener('click',async event=>{
    const button=event.target.closest('[data-report-command]');
    if(!button)return;
    if(button.dataset.reportCommand==='print'){window.print();return;}
    const tasks=document.querySelector('[data-report-tasks]')?.innerText;
    const feedback=document.querySelector('[data-copy-status]');
    if(!tasks||!feedback)return;
    try{await navigator.clipboard.writeText(tasks);feedback.textContent='已复制待核事项';}
    catch{const range=document.createRange();range.selectNodeContents(document.querySelector('[data-report-tasks]'));const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);feedback.textContent='已选中文本，请使用系统复制';}
  });
  window.HainanVoyageReport={render,priceBasis,contribution,contributionSummary,ruleLink,cumulativePath,minorProcessDetails,selfCheck};
})();
