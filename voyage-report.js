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
      html:'<div class="self-check">'+table+'<p class="concl-small">V1 到 V5 是用于核对算法的虚构算例。每次打开页面都由现行计算规则重算，是否达到 30% 按未舍入的金额比较。</p>'+contrasts+
        '<p class="concl-small">海南自产货物须经认定并与本批对应后才能扣除。算例金额只用于核对算法。</p></div>'};
  }
  function minorProcessDetails() {
    return '<details><summary>公告怎样界定微小加工？</summary><p>仅做一种或多种这类处理时不能享受本项优惠。公告列举掺混（含掺水、稀释等）、粘贴标签、更换包装、分拆、组合包装、削尖、去壳、简单研磨和简单切割等。微小加工由海南省商务厅会同省内相关单位认定。</p></details>';
  }
  function cumulativePath(s,c) {
    if(window.HainanCumulativeJourney)return window.HainanCumulativeJourney.entry(s,c);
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
  const sampleSale=s=>String(s.exampleKeys||'').split(',').includes('sale');
  function priceBasis(state) {
    // 口径选择只说明价格的用途。示例中的 agreed 不能当作实单成交的证明。
    if(sampleSale(state))return '模拟售价';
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
    const blocked=c.blocked || s.process==='pack' || c.pass===false || Boolean(c.measureHold||c.chainHold);
    const normal=!c.chainHold&&sale!==null&&cost!==null&&duty!==null?(sale-cost-duty)/100:null;
    const relieved=!blocked&&sale!==null&&cost!==null&&fee!==null?(sale-cost-fee)/100:null;
    return {sale,cost,duty,fee,blocked,normal,relieved};
  }
  function quoteBasis(s,c,a,yuan){
    const lines=c.lineDuty?.active;
    const single=s.compareMode==='mainland'&&s.regime!=='paid'&&Object.hasOwn(c,'ordinaryDuty');
    if(a.duty===null||(!lines&&!single)||String(s.quotePrefilled||'').split(',').includes('quoteOrdinaryDuty'))return '';
    const label=String(s.quoteAutoDone||'').split(',').includes('quoteOrdinaryDuty')?'手填关税':'原填关税';
    const estimate=lines?c.lineDuty.duty:c.ordinaryDuty;
    if(Number.isFinite(estimate)&&Math.round(estimate*100)===a.duty)return '';
    const type=lines?'分项':'整批';
    return '本批报价按'+label+' '+yuan(a.duty/100)+'。'+(Number.isFinite(estimate)?
      '生产方案按'+type+'税率估算 '+yuan(estimate):'生产方案的'+type+'税额待核')+'，请核对后再报价。';
  }
  function contributionParts(s,c,yuan) {
    const a=contribution(s,c);
    if(c.chainHold){
      const downstream=c.basis.downstream;
      const label=n=>Number.isFinite(n)?yuan(n):'待核实';
      const gap=Number.isFinite(downstream)&&a.sale!==null?Math.round(downstream*100)-a.sale:null;
      const warning=gap>0?'末家料件采购就比售价高 '+yuan(gap/100)+'，还未计入加工、交付等费用。':'';
      const values=[['累计计入原始料件',label(c.materialTotal)],['末家采购（含转移价）',label(downstream)]];
      const metrics='<dl class="report-metrics" data-quote-outcome>'+values.map(([key,value])=>'<div><dt>'+key+'</dt><dd>'+escape(value)+'</dd></div>').join('')+'</dl>';
      const message=[warning,c.measureHold,c.reason,downstream==null?'末家采购或转移价待核。':'',c.chainHold].filter(Boolean);
      return {metrics,notes:message.map(text=>'<p class="journey-notes">'+escape(text)+'</p>').join('')};
    }
    const missing=!Number.isFinite(a.sale)?priceBasis(s):a.cost===null?'材料、生产、交付等直接成本':'';
    const normal=missing||a.duty===null?'待补'+(missing||'普通纳税的基础进口关税'):yuan(a.normal);
    const benefit=a.blocked?'':missing||a.fee===null?'待补'+(missing||'享惠另需的费用'):yuan(a.relieved);
    const line=(label,value)=>'<div><dt>'+escape(label)+'</dt><dd>'+escape(value)+'</dd></div>';
    const floor=a.cost!==null&&a.duty!==null?'按普通税负，整批不含税售价至少 '+yuan((a.cost+a.duty)/100)+' 才能覆盖这些直接成本。':'';
    const sample=sampleSale(s)?'本次按模拟售价试算，未采用工作台成交价。请按本批实际成交价重新核算。':'';
    const delta=!a.blocked&&a.normal!==null&&a.relieved!==null?(a.duty-a.fee)/100:null;
    const difference=delta===null?'':delta===0?'按这个报价，两种情况下留下的钱相同。':
      '如果这项优惠办下来，这批货会'+(delta>0?'多':'少')+'留 '+yuan(Math.abs(delta))+'。';
    const source=quoteBasis(s,c,a,yuan);
    const reminders=[source,sample,floor,difference,source&&!c.measureHold&&!c.blocked?'':nextQuoteEvidence(s,c,yuan)].filter(Boolean);
    const metrics='<dl class="report-metrics" data-quote-outcome>'+line('正常纳税后可留',normal)+
      (a.blocked?'':line('若本项关税全免，可留',benefit))+'</dl>';
    const notes=reminders.length?'<p class="journey-notes">'+escape(reminders.join(' '))+'</p>':'';
    return {metrics,notes};
  }
  function contributionSummary(s,c,yuan) {
    const {metrics,notes}=contributionParts(s,c,yuan);
    return metrics+notes;
  }
  // 单据校验按行、先单价后数量。只细化当前待核的内销单据，不从报错文字推断字段。
  function missingSaleQuantity(s,issue){
    if(issue?.key!=='sale'||issue.pending===false||issue.total!=null)return '';
    let mode,rows;
    try{
      mode=JSON.parse(s.quoteModes||'{}')?.sale;
      rows=JSON.parse(s.lineDrafts||'{}')?.sale;
    }catch{return '';} // 旧记录无法还原时，仍显示原单据的核对原因。
    if(!Array.isArray(rows)||['total','draft-total','unknown'].includes(mode))return '';
    const index=rows.findIndex(row=>{
      if(!row||row.documentVersion===1&&row.mode!=='unit')return false;
      const [price,qty]=row.documentVersion===1?[row.unitPrice,row.quantity]:[row.price,row.qty];
      return !String(qty??'').trim()&&/^\d{1,12}(?:\.\d{1,6})?$/.test(String(price??'').trim());
    });
    if(index<0)return '';
    if(index>0&&window.VoyageData?.quoteLines?.('sale',rows.slice(0,index))?.total==null)return '';
    const line=rows.length>1?'第 '+(index+1)+' 行':'';
    const where=rows[index].documentVersion===1?'“数量与范围”':'内销明细中';
    return {index:rows[index].documentVersion===1?index:null,
      note:line+'单价已填，请在'+where+'补本批销售数量。'};
  }
  function correction(s,c,missing,costPage,[key,label]){
    const issue=c.quoteIssues?.find(x=>x.key===key);
    const page=issue&&Array.isArray(missing)?missing.find(m=>m?.[2]===key)?.[0]:null;
    const target=/^\d+$/.test(String(page))?page:costPage;
    const quantity=missingSaleQuantity(s,issue);
    const caption=quantity?'<strong>补本批数量 →</strong>':(issue?'核对':'补')+escape(label)+' →';
    const action='<button type="button" class="next" data-brief-edit="'+escape(target)+'" data-target="'+escape(key)+'">'+caption+'</button>';
    if(quantity)return {note:quantity.note,action,first:true};
    if(issue)return {note:issue.message||'请核对内销单据的整批不含税售价。',action};
    const note=key==='sale'?'先填整批不含税售价，再看扣掉直接成本后还剩多少。':
      key==='quoteOrdinaryDuty'?'请向报关方核实普通纳税的基础进口关税。确认不用交才填 0。':
      '请补'+label+'。确实没有的费用请填 0。';
    return {note,action};
  }
  // 首屏只解释同一售价下的两笔余款。生产地点比较 c.net 与达标价差均不能加在余款里。
  function brief({state:s,calc:c,missing=[],costPage,yuan,rate,verdict,chainLink}) {
    if(c.scope!=='mainland')return '';
    if(c.chainHold)return '<p class="brief-basis">保税累计 · 增值率 '+escape(rate)+'</p>'+contributionSummary(s,c,yuan)+
      (chainLink?'<div class="brief-chain">'+chainLink+'</div>':'');
    const a=contribution(s,c);
    const simulated=!!s.exampleKeys||String(s.story||'').startsWith('模拟询单｜');
    const ordinary=a.blocked||c.basis?.awaiting||(c.basis?.chain?c.basis.imported===0:quoteCents(s.imported)===0);
    const need=a.sale===null?['sale','整批不含税售价']:a.cost===null?['quoteCommonCost','本批直接成本']:
      a.duty===null?['quoteOrdinaryDuty','普通纳税的基础进口关税']:
      !ordinary&&a.fee===null?['quoteReliefCost','享惠另需的费用']:null;
    const price=sampleSale(s)?'模拟售价'+(a.sale===null?'待核':' '+yuan(a.sale/100))+' · 未采用工作台成交价':
      priceBasis(s)+(simulated?(s.exampleKeys?' · 其他金额含模拟值':' · 模拟询单'):'');
    const basis=price+' · 仅扣除已填的直接成本';
    const balance=(label,n)=>'<div><dt>'+label+(n<0?'有缺口':'可留')+'</dt><dd>'+escape(yuan(Math.abs(n)))+'</dd></div>';
    let amounts='',delta='',threshold='';
    if(a.normal!==null){
      amounts=balance('正常纳税',a.normal);
      if(!ordinary&&a.relieved!==null){
        amounts+=balance('若本项关税全免，',a.relieved);
        const diff=a.duty-a.fee;
        delta=diff?(diff>0?'多':'少')+'留 '+yuan(Math.abs(diff)/100):'两种情况下持平';
      }
    }
    if(a.sale!==null&&Number.isFinite(c.rate)&&Number.isFinite(c.minSale)&&s.process!=='pack'){
      const margin=a.sale-Math.round(c.minSale*100);
      threshold='增值率 '+rate+' · 售价'+(margin?'比达标价'+(margin>0?'高 ':'低 ')+yuan(Math.abs(margin)/100):'正好达到门槛价');
    }
    const source=quoteBasis(s,c,a,yuan);
    const {note,action,first}=need?correction(s,c,missing,costPage,need):{
      note:c.measureHold|| (ordinary||c.confirmed?verdict:source?'实际税款及减免条件仍须凭本批单证核实。':nextQuoteEvidence(s,c,yuan)||'实际享惠仍需核对适用条件及办理凭据。'),action:''};
    const pending=c.basis?.awaiting&&chainLink;
    const reason=pending?(c.basis.missing?.join('、')||'累计凭证')+'待核实，暂不能按免关税报价。':'';
    const review=(c.measureHold&&(need||pending)?'<p class="journey-notes">'+escape(c.measureHold)+'</p>':'')+
      (pending?'<div class="brief-chain"><p>'+escape(reason)+'</p>'+chainLink+'</div>':'');
    const reminder=note&&(!pending||need)?'<p class="journey-notes">'+escape(note)+'</p>':'';
    return review+(first?reminder:'')+'<p class="brief-basis">'+escape(basis)+'</p>'+
      (source?'<p class="journey-notes">'+escape(source)+'</p>':'')+
      (amounts?'<dl class="report-metrics">'+amounts+'</dl>':'')+
      (delta?'<p class="brief-change">按全免假设，整批'+escape(delta)+'。</p>':'')+
      (threshold?'<p class="brief-rate">'+escape(threshold)+'</p>':'')+
      (first?'':reminder)+action;
  }
  function nextQuoteEvidence(s,c={},yuan) {
    if(c.measureHold)return c.measureHold;
    if(s.process==='pack'||c.confirmed)return '';
    if(c.pass===false&&Number.isFinite(c.minSale))return '按所填料件，整批售价达到 '+yuan(c.minSale)+' 时增值率才到 30%。接单前还需核对其他适用条件。';
    if(c.blocked)return c.reason||'按目前已填的条件，先按普通税负估价。';
    if(s.process!=='make')return '要确认优惠报价，先让工厂列出从进口料件到成品实际做了哪几步。';
    if(s.legal!=='yes')return '请先查实际生产企业的营业执照，核对企业全称和海南登记地址，再确认由哪家法人办理。';
    if(s.industry!=='yes')return '要确认优惠报价，先核实生产项目能对应鼓励类目录的哪一项。';
    if(s.filingStatus!=='yes')return '请先查备案清单，看这批成品和实际用掉的进口料件是否都在清单里。';
    if(c.pass!==true)return '请用同一批货的销售报价和实际耗料清单，核对加工增值能否达到 30%。';
    if(c.pendingRegime)return '请用原进口报关单核对料件的缴税状态。若涉及加征关税，再核实这批货的排除凭证。';
    if(!s.exceptions||s.exceptions==='unknown')return '请用料件和成品的税号、原产地，核实有无影响本单的贸易措施。';
    if(c.lineDuty?.active&&c.lineDuty.error)return c.lineDuty.error;
    if(quoteCents(s.quoteOrdinaryDuty)===null)return '先核实普通纳税的基础进口关税，再比较报价。';
    if(!c.receiptRecorded)return '报价可以先谈。发货前，请核实这批货的办理回执和实际成交金额。';
    return '';
  }
  function quotationReport(s,c,yuan) {
    if(c.chainHold)return contributionSummary(s,c,yuan);
    const a=contribution(s,c);
    const amount=n=>n===null?'待填':yuan(n/100);
    const saleSample=sampleSale(s)&&a.sale!==null?'（模拟）':'';
    const figures=[[priceBasis(s)+'（整批不含税）',amount(a.sale)+saleSample],['这批货的共同直接成本',amount(a.cost)],
      ['普通纳税的基础进口关税',amount(a.duty)]];
    if(!a.blocked)figures.push(['申请本项优惠另需的费用',amount(a.fee)]);
    return contributionSummary(s,c,yuan)+rows(figures)+'<p class="concl-small">上面的“可留”金额还要用来支付固定开支，算利润时要先扣掉这些开支。直接成本应扣除可抵扣的增值税。两种报价假设其他成本相同，消费税或不可抵扣的增值税如有差异，须另行核对。</p>';
  }
  function link(url,label) {
    try {
      const u=new URL(url);
      if (u.protocol==='https:' || u.protocol==='http:') return '<a href="'+escape(u.href)+'" target="_blank" rel="noopener noreferrer">'+escape(label||u.hostname)+'</a>';
    } catch {}
    return '';
  }
  function researchScope(ctx) {
    const v=ctx.view;
    const previous=v.sources?.length?'上次留存的公开资料仅供参考，时效及与本票的对应关系待核。':'所列文件供查阅，本票适用性仍需核实。';
    let note;
    switch(v.status){
      case 'failed':note='本票公开资料查证未完成。'+previous;break;
      case 'pending':note='生成报告时仍在查证公开资料。'+previous;break;
      case 'stale':note='本票资料已有变更，相关公开资料需重新核对。';break;
      case 'partial':note=v.sources?.length?'仅取得部分公开资料，仍需核实本票适用条件。':'本次未取得可引用的公开来源，所列文件仅供核对。';break;
      case 'offline':note='本次使用本地资料，未完成在线核对。';break;
      case 'live':note='已查询公开资料，具体适用性以本票凭证和主管部门审核为准。';break;
      default:note='本票公开资料尚待核实。';
    }
    const summary=['live','partial','offline'].includes(v.status)&&v.summary?'<p class="concl-small">'+escape(v.summary)+'</p>':'';
    return '<p class="concl-small" data-report-research>'+note+'</p>'+summary;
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
    if(c.basis?.awaiting){
      summary.ratio={state:'wait',text:Number.isFinite(c.basis.conditionalRate)
        ?'仅按累计情景'+(c.basis.conditionalPass?'达到':'未达到')+' 30%':'原始投入或售价待核'};
      summary.terms={state:'wait',text:c.basis.missing.join('、')+'待核实'};
    }else if(c.chainHold&&!c.blocked&&summary.terms.state!=='no')summary.terms={state:'wait',text:'累计资料按企业自述，联合备案及上游累计码待核'};
    const cell=(label,gate,key)=>'<div class="concl-gate" data-gate="'+gate.state+'"><dt>'+escape(label)+'</dt><dd>'+escape(gate.text)+'</dd><dd class="concl-small">'+ruleLink(key)+'</dd></div>';
    return '<dl class="concl-gates" data-report-gates>'+cell('门槛一 · 增值比例',summary.ratio,'ratio')+cell('门槛二 · 适用条件',summary.terms,'eligibility')+'</dl>'+
      (c.chainHold?'<p class="concl-small">累计比例达标仍须核实各家备案、保税加工关系和本批单证。 '+ruleLink('第五条、第七条')+'</p>':
        '<p class="concl-small">两道门槛都过，才可以申请免征进口关税。比例达标不代表条件已经满足。</p>');
  }
  function answerStrip(c,checks,sale,s,yuan) {
    // Same grounds as the verdict line above it, so the two never disagree.
    const blocked=c.blocked || s.process==='pack' || (c.basis?.chain?c.basis.imported===0:String(s.imported ?? '').trim()!=='' && Number(s.imported)===0);
    const indicative=sampleSale(s)||Object.hasOwn(s,'saleBasis')&&s.saleBasis!=='agreed';
    const a=c.measureHold&&!blocked?{state:'wait',can:'贸易措施待核，不能按免税报价',gap:c.pass===true?'比例达到门槛，适用条件仍待核实':'请核对本批计入金额及适用条件',
      next:c.measureHold}:c.basis?.awaiting?{state:'wait',can:'累计凭证未核实，暂不能据此申请',gap:window.HainanVoyageInsight.chainGap(c,yuan),
      next:'在专业台“上下游保税累计”核对'+c.basis.missing.join('、')+'，核实各家原始投入。'}:c.chainHold&&!blocked&&c.pass!==false?
      {state:'wait',can:'累计备案及本批适用条件待核',gap:c.pass?'累计情景达到比例门槛':'各家原始投入及售价待核',next:'逐家核实备案、保税料件、转移凭证及上游累计码。'}:window.HainanVoyageInsight.answers({rate:c.rate,pass:c.pass,sale,materialTotal:c.materialTotal,minSale:c.minSale,maxMaterial:c.maxMaterial,gapSale:c.gap,gapCost:c.gapCost,
      blocked,indicative,confirmed:!indicative&&c.confirmed&&!s.exampleKeys},checks);
    const cell=(label,text,key)=>'<div><dt>'+escape(label)+'</dt><dd>'+escape(text)+'</dd>'+(key?'<dd class="concl-small">'+ruleLink(key)+'</dd>':'')+'</div>';
    return '<dl class="concl-answers" data-report-answers="'+a.state+'">'+cell('能不能免',a.can,'eligibility')+cell('差多少',indicative?a.gap.replace(/成交价/g,sampleSale(s)?'模拟售价':'所填售价'):a.gap,'ratio')+cell('怎么办',a.next)+'</dl>';
  }
  function checkTable(checks) {
    return '<table class="concl-tab"><thead><tr><th scope="col">序号</th><th scope="col">核对项目</th><th scope="col">本票判断</th><th scope="col">本批事实来源</th><th scope="col">规则出处</th></tr></thead><tbody>'+
      checks.map((x,i)=>'<tr><td>'+String(i+1).padStart(2,'0')+'</td><th scope="row">'+escape(x.label)+'</th><td><span class="report-check '+(x.fail?'no':x.unknown?'wait':'ok')+'">'+escape(x.value||'待核实')+'</span>'+(x.rule==='process'?minorProcessDetails():'')+'</td><td>'+escape(x.source||'本批资料待补')+'</td><td>'+(x.rule?ruleLink(x.rule):'待核对应条款')+'</td></tr>').join('')+'</tbody></table>';
  }
  function dutyBasis(ctx,amount) {
    const {state:s,view:v,calc:c,pair}=ctx;
    if(c.scope!=='mainland'||c.chainHold||!pair.key)return {html:'',tasks:[]};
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
        has('rate')?s.rate+'%':'待补税率'].join(' × ')+' = '+amount(c.ordinaryDuty??c.duty,'待算');
      detail=rows([['进口料件',inputName],['整批完税价格 × 填报税率',expression],
        ['税率来源',has('rate')?(demo.has('rate')?'演示税率，供试算':'企业填报的试算税率，待核本票适用条件'):'尚未填写本票试算税率']]);
    }
    if(c.measureHold&&Number.isFinite(c.ordinaryDuty))detail+=note('基础关税试算不代表本批可减免金额。适用措施及实际税负请按本批单证核实。');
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
  const toolbar='<div class="concl-actions"><button type="button" data-report-command="print">打印 / 另存 PDF</button><button type="button" data-report-command="copy">复制待核事项</button><span data-copy-status role="status"></span></div>';
  function exportReport(s,dated){
    const g=window.HainanVoyageInsight.exportGuidance(s);
    const paragraph=text=>'<p>'+escape(text)+'</p>';
    const quote=s.orderId&&window.HainanExportDecision
      ? '<aside class="concl-actions" data-export-review><details><summary>内部接单试算 · 不随报告打印</summary><p data-export-summary>'+
        escape(window.HainanExportDecision.summary(s.orderId))+'</p></details></aside>':'';
    const ref=window.HainanVoyageInsight.shortRef(s.orderId);
    const story=s.story?paragraph('本单业务描述 · '+s.story):'';
    const shipping=[s.exportPort&&'目的港或交货地 · '+s.exportPort,s.exportMemo&&'货代回复或待确认事项 · '+s.exportMemo].filter(Boolean);
    const paths=g.cases.map((item,i)=>{
      const body=paragraph(item.benefit)+paragraph(item.limit);
      return i===0||g.kind==='unknown'?section(item.title,body):
        '<details><summary>如果改走另一种生意 · '+escape(item.title)+'</summary>'+body+paragraph(item.next)+'</details>';
    });
    const sources=items=>'<ol data-report-sources="official">'+items.map(item=>'<li>'+link(item.url,item.title)+'</li>').join('')+'</ol>';
    return toolbar+quote+'<article class="concl" id="quickConclDoc" data-export-kind="'+g.kind+'"><header class="concl-head"><p class="concl-org">海南税贸工作台</p><h1>产品卖到海外，海南能帮这单什么？</h1><p class="concl-meta">编号 <span title="'+escape(s.orderId||'')+'">'+escape(ref)+'</span>　·　记录日期 '+escape(dated)+'（北京时间）</p></header>'+
      '<section class="concl-verdict"><small>本单出口参考</small><b>'+escape(g.headline)+'</b>'+paragraph(g.summary)+'</section>'+story+paths.join('')+
      (shipping.length?section('本单填写的发运资料',shipping.map(paragraph).join('')):'')+
      section('发货和到港，各查一遍',paragraph(g.customs)+paragraph(g.destination)+paragraph(g.threshold))+
      section('这单下一步找谁、拿什么','<div data-report-tasks>'+list(g.tasks)+'</div>')+
      section('政策依据与查询入口',sources(g.sources.slice(0,3))+'<h3>按商品和航线查询</h3><ul>'+g.sources.slice(3).map(item=>'<li>'+link(item.url,item.title)+'</li>').join('')+'</ul>'+
        '<p class="concl-small">以上条款据本机归档原文整理。办理前请核对当时有效的政策、名单及目录。查询入口不能代替本票税率核实或货代报价。本单尚未核实节税额、退税额或交期。</p>')+'</article>';
  }
  function render(ctx) {
    const {state:s,view:v,calc:c,pair,checks,missing,advice,yuan}=ctx;
    const dated=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    if(c.scope==='export')return exportReport(s,dated);
    const has=k=>s[k]!=null && String(s[k]).trim()!=='' && Number.isFinite(Number(s[k]));
    const simulated=new Set(String(s.exampleKeys||'').split(',').filter(Boolean));
    const sum=k=>c.quoteIssues?.some(x=>x.key===k)?'明细待核对':has(k)?yuan(Number(s[k]))+(simulated.has(k)?'（模拟）':''):'待补金额';
    const scoped=['mainland','island'].includes(c.scope);
    const incomplete=scoped && !Number.isFinite(c.rate);
    const review=(checks||[]).filter(x=>x.unknown||x.fail).map(x=>x.label+'：'+(x.value||'待核对'));
    const tasks=[...new Set([...(c.quoteIssues||[]).map(x=>x.message),...(missing||[]).map(x=>x[1]),...review,...(advice||[])])];
    if(c.measureHold)tasks.unshift(c.measureHold);
    if(c.chainHold)tasks.unshift(c.chainHold,'逐家核实备案、保税进口料件、原始投入、转移凭证及上游累计码。');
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
    const b=c.basis;
    const rateRows=b?[
      ['计入口径',b.chain?'保税累计 · 各家原始投入，不重复计入中间品转移价':'不含税采购额扣除本批自核自产货物'],
      [b.chain?'各家原始进口料件合计':'进口料件（整批）',amount(b.imported)],
      ...(b.deducted>0?[['境内采购不含税金额',amount(b.purchased)],['自产扣除（自核试算）',amount(b.deducted)]]:[]),
      [b.chain?'各家境内采购料件（计入金额）':'境内采购料件（计入金额）',amount(b.domestic)],
      ['计入料件合计',amount(c.materialTotal)]
    ]:[['进口料件（整批）',sum('imported')],['境内采购料件（计入金额）',sum('domestic')]];
    // 附件只列一次核算值。原金额口径不一致时保留引擎结果，不能再写成已核原金额。
    rateRows.push([priceBasis(s)+'（不含税）',sum('sale')],exact&&!b?.awaiting?
      ['加工增值率（按原金额判定）',exact]:['加工增值率',ctx.rate]);
    if(b?.awaiting)tasks.unshift(c.reason);
    const gains=[['整批成本变化',ctx.saving],['相对现行方案',ctx.change],['可减免的基础进口关税',ctx.limit]];
    if(pair.key&&has('baseline')){
      gains.push([pair.base+'成本',sum('baseline')],[pair.plan+'成本',Number.isFinite(c.net)?amount(Number(s.baseline)-c.net):'待算']);
    }
    const evidence=dutyBasis(ctx,amount);
    const plan=c.planned;
    const futureNet=n=>n===0?'整批持平':(n>0?'整批少花 ':'整批多花 ')+yuan(Math.abs(n));
    let planned='';
    if(plan){
      const future=plan.error||futureNet(plan.net)+(Number.isFinite(plan.percent)?'，成本'+(plan.net===0?'变动 ':plan.net>0?'下降 ':'上升 ')+window.HainanGuide.costPercentText(plan.net,plan.percent)+'%':'');
      planned='<div class="concl-plan" data-report-plan><h3>筹建前后，同一票货</h3>'+
        rows([['按当前办理状态',ctx.saving],['假设办妥设立及备案后',future]])+
        '<p class="concl-small">第二行情景假设'+escape(plan.conditions.join('、'))+'，沿用本票售价和交付数量。实际申报仍须按本票单证及主管海关办理结果复核。</p></div>';
    }
    const follow=(b?.awaiting&&c.scope!=='mainland'?ctx.chainLink||'':'')+(missing||[]).map(([page,label,key])=>ctx.linkTo(page,label,key)).join(' ');
    const caseSources=role?'<h3>练习的公开取材</h3><p>'+escape(role.prototype)+' 下列报道记录公开业务背景。示例生产方为虚构企业，示例报价和办理情况为练习设定。自行填报的金额请用本批凭证核对。</p><ul>'+role.sources.map(ref=>'<li>'+link(ref.url,ref.title)+'</li>').join('')+'</ul>':'';
    const origin=sourceList(ctx.sourceLinks||v.sources||[],c.scope==='island')+caseSources;
    const reviewLink=Number.isInteger(ctx.conditionsPage)&&['failed','stale','partial','offline'].includes(v.status)?
      '<div class="journey-revise">'+ctx.linkTo(ctx.conditionsPage,'查看查证详情','policy-evidence')+'</div>':'';
    const notes=[...new Set([...tasks,...evidence.tasks])];
    const ref=window.HainanVoyageInsight.shortRef(s.orderId);
    // 练习场景、售价来源和其余示例项目相互独立。不能由任一模拟字段推断成交价。
    const practice=String(s.story||'').startsWith('模拟询单｜');
    const sale=contribution(s,c).sale;
    const deskSale=!simulated.has('sale')&&s.saleBasis==='agreed'&&sale!==null&&sale===quoteCents(v.recordedSale);
    const otherDemo=[...simulated].some(key=>key!=='sale');
    const basis=simulated.has('sale')?'模拟售价':s.saleBasis==='target'?'客户目标价':deskSale?'工作台已成交价':'';
    const priceLabel=practice||simulated.size ? (sale===null?'售价待核':basis) : s.saleBasis==='target'?'按客户目标价试算':'';
    const stateLabel=(practice?'模拟询单 · ':'')+(priceLabel?priceLabel+' · ':'')+(b?.awaiting?'累计情景 · 凭证待核':incomplete?'试算草稿 · 金额待补':c.blocked?'当前填报条件下不适用':c.confirmed?'本票已记载办理凭据':ctx.tone==='ok'?'两道门槛均已通过 · 按企业自述':ctx.tone==='trial'?'按试算数通过 · 待确认':ctx.tone==='wait'?'比例已达标 · 条件待核':'按已填资料试算');
    if(s.triageShortcut==='normal'&&s.process==='pack'&&s.flow==='mainland'){
      return toolbar+'<article class="concl" id="quickConclDoc"><header class="concl-head"><p class="concl-org">海南税贸工作台</p><h1>正常纳税报价试算</h1><p class="concl-small">'+boundary+'</p><p>'+escape(s.story)+'</p></header>'+
        section('这单按普通税负能留多少钱',quotationReport(s,c,yuan)+(ctx.documentHtml||''))+
        section('报价前再核一次','<div data-report-tasks><p>你确认在海南只做换包装等简单处理，按正常税负报价。请用料件报价、加工和运输报价核实直接成本，再向报关方核实这批货的基础进口关税。</p></div>'+
          ruleLink('第十一条第二项')+minorProcessDetails()+' '+ctx.linkTo(ctx.costPage,'调整报价和成本','sale'))+'</article>';
    }
    // The sale price is the same in both plans, so the batch earns more by exactly what it spends less. The verdict answers the home page's question in its words.
    const earned=c.net===0?'持平':(c.net>0?'多赚 ':'少赚 ')+yuan(Math.abs(c.net));
    const costLine=pair.key&&Number.isFinite(c.net)?'<p><strong>按本票输入，整批'+escape(earned)+(Number.isFinite(c.percent)?'，成本'+escape(ctx.change):'')+'。</strong> '+escape(c.blocked?'按当前条件计税对照。':c.confirmed?'按已记录办理条件测算。':'按其余享惠条件均满足试算。')+'</p>':'';
    const priceNote=sale===null&&(practice||simulated.size)?'售价待补或待核对，请核实后再测算。':simulated.has('sale')?'本报告按模拟售价试算，未采用工作台成交价。请按本批实际成交价重新核算。':s.saleBasis==='target'?'本次按客户目标价估算。签约后，请用实际成交价重算增值率，再核对是否可以申报。':
      Object.hasOwn(s,'saleBasis')&&!s.saleBasis&&has('sale')?'请核对已有售价的来源，再按实际成交价确认申报金额。':'';
    const sourceNote=(practice||simulated.size)&&basis&&sale!==null?'采用'+basis+'。':'';
    const warning=deskSale&&sourceNote?sourceNote+'成交凭证待核。':'';
    const otherNote=otherDemo?'其他项目含模拟值，详见附件。':'';
    const warnings=(warning||otherNote?'<p class="concl-warn">'+warning+otherNote+'</p>':'')+(priceNote?'<p class="concl-warn">'+priceNote+'</p>':'')+(b?.awaiting?'<p class="concl-warn">'+escape(c.reason)+'</p>':incomplete?'<p class="concl-warn">以下为当前已知情况。补齐计算所需的金额后，可生成本票的增值率与临界值。</p>':'');
    const parts=[
      section('一、基本情况',rows(basics)),
      section('二、六项条件核对',checkTable(checks||[])+'<p class="concl-small">按本票资料区分企业自述和公开依据。</p>'),
      c.chainHold?section('三、分企业核对成本',quotationReport(s,c,yuan)):
        section('三、收益估算',(c.scope==='mainland'?quotationReport(s,c,yuan):'')+rows(gains)+evidence.html+'<p>'+escape(ctx.interpretation)+sourceNote+otherNote+'</p>'+planned),
      section('四、接下来要办什么、核对什么','<div data-report-tasks>'+ (notes.length?list(notes):'<p>按本票申报核对正式资料并留存。</p>') +'</div>'+(follow?'<div class="journey-revise">'+follow+'</div>':'')),
      section('五、依据',researchScope(ctx)+origin+reviewLink),
      section('六、声明','<p>'+boundary+' 本报告供企业内部比较与复核使用。能否享惠及实际税额以本票备案资料、原始单证和海关审核为准。收益仅计本项进口关税优惠，进口环节增值税和消费税须另按适用规定核算。 '+ruleLink('第二条')+'</p>')
    ];
    const trace=section('附件一　计算过程',rows(rateRows)+(scoped?'<p>基本口径为内销价减去计入的料件金额，再除以计入的料件金额。分母为零时无法计算比例。 '+ruleLink('ratio')+'</p>':'')+(ctx.documentHtml||''));
    let bounds='';
    if(scoped && Number.isFinite(c.rate)){
      const bs=[['所填售价下计入料件的最高合计',amount(c.maxMaterial)],['当前料件对应的最低达标内销价',amount(c.minSale)]];
      if(c.pass===false&&Number.isFinite(c.gapCost))bs.push(['保持客户售价，计入料件还需减少',amount(c.gapCost)]);
      bounds=section('附件二　临界值',rows(bs)+'<p class="concl-small">每次只改一个数。这里的售价只用来查看达到 30% 的门槛，比较整批成本时仍用同一售价。 '+ruleLink('ratio')+'</p>'+cumulativePath(s,c));
    }
    const verified=c.scope==='mainland'?selfCheck():null;
    if(verified)bounds+=section('附件三　'+verified.heading,verified.html);
    return toolbar+'<article class="concl" id="quickConclDoc"><header class="concl-head"><p class="concl-org">海南税贸工作台</p><h1>'+title+'</h1><p class="concl-small">'+boundary+'</p><p class="concl-meta">编号 <span title="'+escape(s.orderId||'')+'">'+escape(ref)+'</span>　·　测算日期 '+escape(dated)+'（北京时间）　·　规则 '+escape(window.HainanCalc?.ruleVersion||'见依据')+'</p></header>'+
      '<section class="concl-verdict"'+(ctx.tone?' data-tone="'+escape(ctx.tone)+'"':'')+'><small>'+escape(stateLabel)+'</small><b>'+escape(ctx.verdict)+'</b>'+(c.scope==='mainland'?'<p class="concl-small">'+ruleLink('eligibility')+'</p>':'')+costLine+(plan&&Number.isFinite(plan.net)?'<p>若拟设主体及本票备案办妥，以相同售价试算，'+escape(futureNet(plan.net))+'。</p>':'')+'</section>'+(c.scope==='mainland'?answerStrip(c,checks||[],exact?Number(s.sale):null,s,yuan):'')+(scoped?gateStrip(c,checks||[],exact):'')+routeTable(ctx)+warnings+parts.join('')+'<div class="concl-appx">'+trace+bounds+'</div></article>';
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
  window.HainanVoyageReport={render,brief,missingSaleQuantity,priceBasis,contribution,contributionParts,contributionSummary,ruleLink,cumulativePath,minorProcessDetails,selfCheck};
})();
