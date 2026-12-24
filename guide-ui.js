/* Per-order form assistant. Financial notes stay in this browser. */
(function(root){
'use strict';
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const time=()=>new Date().toISOString();
const get=(obj,path)=>String(path||'').split('.').reduce((v,k)=>v?.[k],obj);
const list=x=>Array.isArray(x)?x:[];
let host,ctx,openFor=null,explicitFocus=null;
function explicit(o){return explicitFocus?.id===o.id&&explicitFocus?.product===o.product?explicitFocus.field:undefined;}
function guide(o){
 const x=o.guide&&typeof o.guide==='object'?o.guide:(o.guide={});
 x.messages=list(x.messages).filter(m=>m&&typeof m==='object');
 x.proposals=list(x.proposals).filter(p=>p&&typeof p.path==='string');
 if(!Array.isArray(x.selected))x.selected=[];
 if(x.product!=null&&x.product!==o.product){
  x.proposals=[];x.selected=[];x.undo=null;x.seedText='';x.draft='';x.publicDraft='';x.publicSpec='';delete x.focus;
 }
 x.product=o.product;
 return x;
}
function current(){return ctx.active();}
function here(id){return !!host?.isConnected&&current()?.id===id;}
function publicIssue(o,fields){
 const text=fields.join(' ');
 if(/[\w.+-]+@[\w.-]+|1[3-9]\d{9}|身份证|银行账号|信用代码|合同编号|回执编号|(?:内部|客户)(?:底价|报价)|客户名称/.test(text))return '涉及订单、身份或联系方式的内容只在本机处理。';
 if(/(?:[〇零一二两三四五六七八九十百千万壹贰叁肆伍陆柒捌玖拾佰仟]+(?:万元|千元|块钱|圆整)|(?:预计|约|大约|预算|成本|报价|进价|采购价|花了|售价|内销价|单价|支付|发票金额|货值)[^，。！？；\n]{0,10}[\d〇零一二两三四五六七八九十百千万壹贰叁肆伍陆柒捌玖拾佰仟]+(?:\.\d+)?\s*(?:万|元|块|圆)(?!吨|件|箱|套))/.test(text))return '金额及估价可以在本机提取；公开问题请只写品名、工艺和需要核对的事项。';
 if(/(?:[￥¥$]\s*[\d.,]+|[\d.,]+\s*(?:万元|万块|千元|百元|人民币|元(?:钱|整|[／/]|\b)?|美元|美金)|(?:报价|采购价|内销价|运费|货值|成本|单价|合同号|回执编号)\s*(?:为|是|：|:|=)?\s*[-+A-Za-z]*\d)/i.test(text))return '这里含有私有报价或编号，可在测算页主输入框点“从原句填表”，或删去后再公开查询。';
 const privateValues=[o.receiptProof,o.receiptNote,o.constraint,...(o.materials||[]).flatMap(r=>[r.proof,r.batch])].filter(x=>typeof x==='string'&&x.trim().length>=3);
 if(privateValues.some(v=>text.includes(v.trim())))return '公开文本含本单的批次或凭证内容，请删除后再发送。';
 return '';
}
function display(v){
 if(v===null||v===undefined||v==='')return '待填写';
 if(typeof v==='boolean')return v?'已勾选':'未勾选';
 if(Array.isArray(v))return v.map(display).join('、');
 if(typeof v==='object')return [v.kind==='import'?'进口':v.kind==='domestic'?'境内采购':'',v.name||'',v.amount===''||v.amount==null?'金额待报价':String(v.amount)+' 元'].filter(Boolean).join(' · ');
 return String(v);
}
function fieldDisplay(o,path){
 const el=document.getElementById('f-'+path.replaceAll('.','-'));
 if(el?.tagName==='SELECT')return el.selectedOptions[0]?.textContent||'待选择';
 if(el?.type==='checkbox')return display(el.checked);
 return display(get(o,path));
}
function sameOrderFacts(o){return [o.publicSpec,o.publicQuestion,o.spec,o.question,...list(o.inquiryRecords).filter(r=>r.product===o.product).slice(-1).flatMap(r=>[r.spec,r.question])].filter((x,i,a)=>typeof x==='string'&&x.trim()&&a.indexOf(x)===i).join('。');}
function latest(o){return list(o.inquiryRecords).filter(r=>r.product===o.product).at(-1);}
function linkedEvidence(o){
 const rec=latest(o);if(!rec){const facts=sameOrderFacts(o);return '<div class="guide-evidence"><strong>本单已有资料</strong><p>'+esc(facts||o.product||'暂无产品说明')+'</p><button type="button" class="textbtn" data-ga="existing">来自你填写的业务描述</button> <button class="textbtn" type="button" data-nav="ai">去调查本产品 ↗</button></div>';}
 const result=rec.result||{};return '<div class="guide-evidence"><strong>本单最近询单</strong><p>'+esc(rec.question||rec.product)+'</p><details><summary>查看调查结果及来源（'+list(result.sources).length+'）</summary><p>'+esc(result.answer||result.error||'暂无调查结果')+'</p>'+list(result.sources).map(ctx.sourceCard).join('')+'</details><div class="rowbtns"><button type="button" class="textbtn" data-ga="existing">从本单描述提取</button><button type="button" class="textbtn" data-nav="ai">继续产品询单 ↗</button></div></div>';
}
function fieldHelp(o){if(!explicit(o))return '<div class="guide-field"><small>填写指引</small><b>点选表单字段，或直接问本单</b><p>点选金额、料件或资格字段可查看取数口径与单证。已知多个数据也可直接粘贴整句。</p></div>';const field=guide(o).focus||'sale',item=HainanGuide.fieldInfo(field,o)||{},missing=list(item.missing),ev=Array.isArray(item.evidence)?item.evidence.join('、'):item.evidence;
 return '<div class="guide-field"><small>'+(explicit(o)?'当前填写字段':'点选表单字段，查看填写口径')+'</small><b>'+esc(item.label||field)+(item.missing?' · 待填写或核实':'')+'</b><p>'+esc(item.how||'按本单的真实资料填写。')+'</p>'+(ev?'<p class="fine">核对资料 · '+esc(ev)+'</p>':'')+(missing.length?'<p class="fine">'+esc(missing.join('、'))+'</p>':'')+'</div>';
}
function headline(o){
 const tax=HainanCalc.calculate(o).tax,decision=HainanGuide.assessment(o);
 const ratio=tax.rate==null?'比例待补数据':HainanCalc.formatValueAddedRate(tax.rate,tax.pass)+' · '+(tax.pass?'比例达标':'比例未达标');
 return '<small>本票测算 · 30% 门槛</small><b>'+esc(ratio)+'</b><span>'+esc(decision.title)+(list(tax.outstanding).length?' · '+esc(tax.outstanding[0])+'待核':'')+'</span>';
}
function assessment(o){
 const a=HainanGuide.assessment(o,HainanCalc.calculate(o));
 return '<div class="guide-section-title"><h3>本单判断依据</h3></div><dl class="guide-layers">'+list(a.layers).map(l=>'<div><dt>'+esc(l.label)+'</dt><dd><b>'+esc(l.state)+'</b><small>'+esc(l.detail)+'</small></dd></div>').join('')+'</dl>'+(list(a.next).length?'<p class="hint">待办 · '+esc(a.next.slice(0,3).join('；'))+'</p>':'');
}
function selected(o){const x=guide(o);return x.proposals.filter(p=>x.selected.includes(p.id)).map(p=>p.id);}
function simulation(o){
 const x=guide(o),ids=selected(o);if(!ids.length)return '选中候选后可预览测算。';
 const res=HainanGuide.apply(o,x.proposals,ids);if(!list(res.applied).length)return list(res.conflicts).length?'原值已变动，请重新提取并核对。':'所选内容仍需补充证据。';
 const c=HainanCalc.calculate(res.order),tax=c.tax;return (tax.rate==null?'应用后仍缺少比例所需数据':'应用后预计增值率 '+HainanCalc.formatValueAddedRate(tax.rate,tax.pass)+' · '+(tax.pass?'比例达标':'比例未达标'))+'。'+(tax.review||'办理条件待核')+'，'+(tax.receipt||'回执待核')+'。';
}
function proposals(o){
 const x=guide(o);if(!x.proposals.length)return x.undo?'<div class="guide-actions"><button type="button" class="textbtn" data-ga="undo">撤销上次填入</button></div>':'';
 return '<div class="guide-review"><div class="guide-section-title"><h3>核对候选字段</h3><small>'+x.proposals.length+' 项</small></div>'+x.proposals.map(p=>{
 const ready=p.status==='ready', label=p.label||p.path;return '<label class="guide-proposal"><input type="checkbox" data-gpick="'+esc(p.id)+'" '+(x.selected.includes(p.id)?'checked ':'')+(!ready?'disabled':'')+'><span><b>'+esc(label)+'</b><span>'+esc(p.path==='materials.+'?'新增料件':(p.displayBefore||display(p.before)))+' → '+esc(p.displayValue||display(p.value))+'</span><q>'+esc(p.quote||'无直接引文')+'</q>'+((p.reason||!ready)?'<em>'+esc(p.reason||'需要人工补充')+'</em>':'')+'</span></label>'+(p.newProduct?'<button type="button" class="textbtn" data-gnew="'+esc(p.id)+'">为该产品另开一笔测算</button>':'');}).join('')+'<p class="guide-sim">'+esc(simulation(o))+'</p><div class="guide-actions"><button class="btn primary" type="button" data-ga="apply" '+(!selected(o).length?'disabled':'')+'>应用所选字段</button>'+(x.undo?'<button class="textbtn" type="button" data-ga="undo">撤销上次填入</button>':'')+'</div></div>';
}
function materialIdeas(m,mi){
 if(m.product&&m.product!==current().product)return '';
 return list(m.materialIdeas).map((idea,i)=>{if(!idea||!idea.name)return '';return '<div class="guide-idea"><b>'+esc(idea.name)+'</b><span>'+esc(idea.reason||'请确认本单确实使用此料件。')+'</span><label>本单实际来源 <select data-idea-source="'+mi+'-'+i+'"><option value="">请选择</option><option value="import" '+(idea.kind==='import'?'selected':'')+'>进口</option><option value="domestic" '+(idea.kind==='domestic'?'selected':'')+'>境内采购</option></select></label><button type="button" class="textbtn" data-idea="'+mi+'-'+i+'">确认本单使用，加入待报价料件</button></div>';}).join('');
}
function thread(o){const x=guide(o);if(!x.messages.length)return '<p class="hint">首次提问后，本单对话将保存在此处。</p>';
 return x.messages.map((m,mi)=>'<article class="guide-message '+(m.role==='user'?'mine':'')+'"><small>'+(m.product&&m.product!==o.product?'历史产品 · '+esc(m.product)+' · ':'')+esc(m.role==='user'?'我 · '+(m.scope==='public'?'公开提问':'本机记录'):(m.label||'关税小助手').replace(/DeepSeek(?:\s+Harness)?|\bdsh\b/gi,'关税小助手'))+'</small><p>'+esc(m.text)+'</p>'+[...list(m.steps),...list(m.documents),...list(m.questions),...list(m.ideas)].filter(v=>typeof v==='string').map(t=>'<div class="guide-bullet">'+esc(t)+'</div>').join('')+materialIdeas(m,mi)+(list(m.sources).length?'<details><summary>查看 '+m.sources.length+' 项来源</summary>'+m.sources.map(ctx.sourceCard).join('')+'</details>':'')+'</article>').reverse().join('');
}
function publicPayload(o){
 const x=guide(o),missing=[];
 document.querySelectorAll('#page [data-bind]').forEach(el=>{if((!el.value||el.value==='unknown')&&!missing.includes(el.dataset.bind)&&missing.length<8)missing.push(el.dataset.bind);});
 const paths=['product','spec','sale','quantity','materials','checks.enterprise','checks.filing','checks.salesFlow','checks.process','checks.importRegime','checks.exclusions','measures.quota','measures.remedy','measures.suspension','measures.additional','receipt'];
 const known=paths.filter(path=>{const value=get(o,path);return Array.isArray(value)?value.length>0:!!value&&!['unknown','none'].includes(value);});
 const conflicts=[];
 if(o.checks?.process==='no')conflicts.push('minor_processing');
 if(o.checks?.importRegime==='paid')conflicts.push('paid_import');
 if(['island','export'].includes(o.checks?.salesFlow))conflicts.push('route_not_mainland');
 if(!known.includes('sale'))conflicts.push('missing_price');
 const tax=HainanCalc.calculate(o).tax;
 if(tax.pass===false)conflicts.push('threshold_shortfall');
 if(o.receipt==='confirmed'&&(!tax.receiptRecorded||tax.conflicts.length||conflicts.some(c=>c!=='missing_price')))conflicts.push('receipt_conflict');
 if(o.noDomestic&&list(o.materials).some(r=>r.kind==='domestic'&&Number(r.amount)>0))conflicts.push('inconsistent_materials');
 const fields=list(o.orderDraft?.fields);
 const evidence=[...(fields.some(f=>f.id==='company'&&HainanOrderDraft.provenance(f).origin==='公开具名事实')?['public_identity']:[]),...(o.company?['company_self_report']:[]),...(!tax.receiptRecorded?['batch_receipt_pending']:[]),...(o.orderDraft?.sources?.some(s=>s.freshness==='stale')?['stale_source']:[])];
 const failures=[];
 if(!list(o.materials).some(m=>m.kind==='import')||list(o.materials).some(m=>m.kind==='import'&&m.amount===''))failures.push('missing_import_cost');
 if(!o.noDomestic&&(!list(o.materials).some(m=>m.kind==='domestic')||list(o.materials).some(m=>m.kind==='domestic'&&m.amount==='')))failures.push('missing_domestic_cost');
 if(!o.quantity)failures.push('missing_quantity');if(o.checks?.filing!=='yes')failures.push('missing_filing');
 if(!o.company||o.checks?.enterprise!=='yes')failures.push('unverified_company');
 if(list(o.materials).some(m=>m.kind==='import'&&(!m.hs||!m.origin||!m.proof||m.rate==null||m.rate==='')))failures.push('missing_tariff');
 if(o.orderDraft?.evidenceStatus?.state==='conflict'){failures.push('evidence_conflict');evidence.push('conflicting_source');}
 if(o.orderDraft?.sources?.some(s=>s.freshness==='stale'))failures.push('stale_source');
 if(!o.orderDraft?.sources?.length)evidence.push('no_source');
 const context={known,gaps:paths.filter(p=>!known.includes(p)),conflicts,evidence,failures};
 return {context,product:o.product||o.orderDraft?.subject?.product||'',spec:x.publicSpec??o.publicSpec??'',field:explicit(o)||'general',missing,question:x.publicDraft||''};
}
function primeExisting(o){
 const x=guide(o),facts=sameOrderFacts(o);if(!facts||x.seedText===facts||x.proposals.length)return;
 x.seedText=facts;const items=HainanGuide.extract(facts,o,undefined,{scope:'public'});
 if(items.some(p=>p.status==='ready'))setPreview(o,items);
 ctx.save(o);
}
function renderPanel(){
 const o=current();primeExisting(o);const x=guide(o);
 const header='<header class="guide-head"><span class="guide-glyph">'+ctx.ico('spark')+'</span><div><strong>已填写与待确认</strong><small>'+esc(o.product||o.orderDraft?.subject?.product||'这笔业务')+'</small></div><button type="button" class="iconbtn guide-mobile-close" aria-label="关闭填表助手" data-ga="close">'+ctx.ico('x')+'</button></header>';
 const decision='<div class="guide-verdict"><div data-guide-headline>'+headline(o)+'</div><button class="textbtn" type="button" data-ga="assessment">查看资格、例外与回执</button></div>';
 const compose='<label class="field"><span>从业务原句提取字段</span><textarea data-ginput="draft" maxlength="5000" rows="2" placeholder="例如，进口料件 10 万元，整批内销价 16 万元。">'+esc(x.draft||'')+'</textarea></label><div class="guide-actions"><button type="button" class="btn" data-ga="local">预览可填字段</button><button type="button" class="textbtn" data-ga="explain">请关税小助手解释这个字段</button></div>';
 return header+'<nav class="assistant-tabs" aria-label="助手视图"><button type="button" data-dtab="draft">整单草稿</button><button type="button" data-dtab="field">字段指引</button></nav><div id="draftWorkspace"></div>'+decision+'<div class="guide-scroll">'+'<div data-guide-field>'+fieldHelp(o)+'</div>'+compose+'<div data-guide-review>'+proposals(o)+'</div><details class="guide-conversation" data-gdetails="conversation"><summary>本单填表记录（'+x.messages.length+'）</summary>'+thread(o)+'</details><details class="guide-qualification" data-gdetails="assessment"><summary>本票各项判断</summary><div data-guide-assess>'+assessment(o)+'</div></details>'+linkedEvidence(o)+'</div>';
}
function refresh(){
 if(!host?.isConnected)return;const o=current(),x=guide(o),scroll=host.querySelector('.guide-scroll')?.scrollTop||0;
 host.innerHTML=renderPanel();if(root.HainanDraftUI)HainanDraftUI.mount(host,ctx);host.classList.toggle('drawer-open',openFor===o.id);
 host.querySelectorAll('[data-gdetails]').forEach(d=>{const k=d.dataset.gdetails;if(x.details&&k in x.details)d.open=Boolean(x.details[k]);d.ontoggle=()=>{if(!d.isConnected)return;const now=guide(current());(now.details??={})[k]=d.open;ctx.save(current());};});
 const scrollEl=host.querySelector('.guide-scroll');if(scrollEl)scrollEl.scrollTop=scroll;root.HainanCompanion?.refresh();
}
function update(){
 if(!host?.isConnected)return;const o=current();host.querySelector('[data-guide-field]').innerHTML=fieldHelp(o);host.querySelector('[data-guide-assess]').innerHTML=assessment(o);host.querySelector('[data-guide-headline]').innerHTML=headline(o);root.HainanCompanion?.refresh();const sim=host.querySelector('.guide-sim');if(sim)sim.textContent=simulation(o);root.HainanDraftUI?.onFactsChanged();
}
function setPreview(o,items){
 const x=guide(o);x.proposals=list(items).map(p=>p.path==='product'&&o.product&&p.value!==o.product?{...p,newProduct:true,status:'review',reason:'产品不同，请为它另开一笔测算。'}:p);x.selected=x.proposals.filter(p=>p.status==='ready').map(p=>p.id);
}
function addMessage(o,m){guide(o).messages.push({product:o.product,...m,at:time()});}
function showMessage(o,text,label='填表助手 · 本机分析'){addMessage(o,{role:'assistant',label,text});ctx.save(o);refresh();}
function jumpTo(selector){
 const target=host?.querySelector(selector);if(!target)return;
 const scroll=host.querySelector('.guide-scroll');if(scroll)scroll.scrollTop+=target.getBoundingClientRect().top-scroll.getBoundingClientRect().top-12;
}
function local(o,existing=false){
 const x=guide(o),text=(existing?sameOrderFacts(o):x.draft||'').trim();
 if(!existing&&HainanGuide.isCostRequest(text)&&showCostEdit(text))return;
 if(!text){ctx.toast(existing?'本单暂时只有产品名称，可填写实际工艺、报价或先做产品询单。':'请先输入问题或业务原句。');return;}
 x.lastInput=text;const items=HainanGuide.extract(text,o,existing?undefined:explicit(o),existing?{scope:'public'}:undefined);addMessage(o,{role:'user',scope:'local',text});setPreview(o,items);
 if(!existing)x.draft='';
 if(items.some(v=>v.status==='ready')||items.length&&!/[？?]|如何|能否|怎么|能免/.test(text)){showMessage(o,'已从原句提取 '+items.length+' 个候选。核对上方字段、金额单位和引文后，选择要写入的项目。');jumpTo('[data-guide-review]');return;}
 const a=HainanGuide.assessment(o,HainanCalc.calculate(o)),info=HainanGuide.fieldInfo(x.focus||'sale',o);
 const msg=String(info?.how||'')+'\n'+list(a.layers).map(l=>l.label+'：'+l.state+'。'+l.detail).join('\n')+'\n'+list(a.next).join('；');
 showMessage(o,msg.trim()||'本次未识别可填写的字段。可按“整批内销价 19 万元”等方式补充。');
}
function doApply(o,undoing){
 const x=guide(o),result=undoing?HainanGuide.revert(o,x.undo):HainanGuide.apply(o,x.proposals,selected(o));
 const changed=list(undoing?result.reverted:result.applied),conflicts=list(result.conflicts),next=result.order||o,y=guide(next);
 if(!changed.length&&!conflicts.length){ctx.toast('没有可执行的字段变更。');return;}
 const reason=conflicts.map(c=>typeof c==='string'?c:(c.reason||c.label||c.path)).filter(Boolean).join('；');
 const message=(undoing?'已撤销 ':'已填入 ')+changed.length+' 项'+(conflicts.length?'；有 '+conflicts.length+' 项未改动。'+reason:'。');
 if(!undoing&&changed.length){y.undo=result.undo;y.proposals=[];y.selected=[];}
 if(undoing)y.undo=null;
 addMessage(next,{role:'assistant',label:'填表记录',text:message});
 (next.history??=[]).push({at:time(),title:undoing?'撤销助手填表':'应用助手建议',detail:message,before:undoing?null:result.undo,after:changed});
 ctx.commit(next);ctx.toast(message);
}
function mountCostEditor(element,context) {
  if(!element)return;
  let proposal=null;
  element.innerHTML='<section class="draft-compose"><h3>用一句话改本批成本</h3><label class="field"><span>路线、费用和整批人民币金额</span><textarea rows="2" maxlength="280" data-cost-query placeholder="例如：海南这批运费报价1.8万元"></textarea></label><small>金额只在本机解析。确认后更新这一项并重算两条路线。</small><div class="rowbtns"><button type="button" class="btn" data-cost-preview>预览成本修改</button></div><div data-cost-result role="status" aria-live="polite"></div></section>';
  const input=element.querySelector('[data-cost-query]'),out=element.querySelector('[data-cost-result]');
  function preview(side) {
    const result=HainanGuide.parseCostEdit(input.value,context.active(),side);
    proposal=null;
    if(result.needsSide){
      out.innerHTML='<p>'+esc(result.message)+'</p><div class="rowbtns">'+Object.entries(result.labels).map(([id,label])=>'<button type="button" class="btn" data-cost-side="'+esc(id)+'">'+esc(label)+'</button>').join('')+'</div>';
      return;
    }
    if(!result.key){out.textContent=result.message;return;}
    proposal={...result,input:input.value};
    const previous=result.before===''?'未单独录入':Number(result.before).toLocaleString('zh-CN')+' 元';
    out.innerHTML='<p><b>'+esc(result.label)+'</b><br>'+esc(previous)+' → <b>'+esc(Number(result.value).toLocaleString('zh-CN',{maximumFractionDigits:2}))+' 元</b></p><label class="field"><span>这笔金额的依据</span><select data-cost-basis>'+Object.entries(HainanGuide.costBasisLabels).map(([id,label])=>'<option value="'+id+'" '+(id===result.basis?'selected':'')+'>'+esc(label)+'</option>').join('')+'</select></label><button type="button" class="btn primary" data-cost-apply>确认这项金额并重算</button>';
  }
  element.oninput=event=>{if(event.target===input){proposal=null;out.textContent='';}};
  element.onclick=event=>{
    const button=event.target.closest('button');
    if(!button)return;
    if(button.hasAttribute('data-cost-preview')){preview();return;}
    if(button.hasAttribute('data-cost-side')){preview(button.dataset.costSide);return;}
    if(button.hasAttribute('data-cost-apply')&&proposal){
      if(proposal.input!==input.value){proposal=null;out.textContent='输入已变化，请重新预览。';return;}
      const result=HainanGuide.applyCostEdit(context.active(),{...proposal,basis:out.querySelector('[data-cost-basis]').value});
      if(!result.ok){proposal=null;out.textContent=result.message;return;}
      const label=proposal.label;proposal=null;context.commit(result.order);context.toast(label+'已更新，两条路线已重算。');
    }
  };
}
function showCostEdit(raw){
  if(ctx?.deskPage?.().id==='calc')root.HainanDraftUI?.tab('draft');
  const editor=document.querySelector('#page [data-cost-assistant]'),input=editor?.querySelector('[data-cost-query]');
  if(!input)return false;
  input.value=raw;editor.querySelector('[data-cost-preview]').click();input.scrollIntoView({block:'nearest'});return true;
}
function costAnswer(compact=false){
 const {fig,mode,conditional,recorded}=ctx.costFigures();
 if(!mode)return '先选择比较对象。「内地生产与海南加工」适合评估迁厂，「海南现有订单享惠前后」适合评估现有生产。两种方案采用同一笔订单和客户售价。';
 if(fig.costSaving==null)return '还缺整批成本。'+(fig.costMissing?.length?'先补 '+fig.costMissing.slice(0,3).join('、')+'。':'请先核对两种方案的料件、加工、物流和实际关税。');
 const cash=v=>Number(v).toLocaleString('zh-CN',{maximumFractionDigits:2})+' 元';
 const delta=fig.costSaving, pct=fig.costPercent;
 return (conditional?'假设本批获准享惠，':recorded?'按已录入的实付金额，':'按当前填入的金额，')+
   (compact?'':'现行整批成本 '+cash(fig.baseCost)+'，海南方案 '+cash(fig.hCost)+'。')+
   (delta===0?'两边成本持平。':'整批'+(delta>0?'净省 ':'多花 ')+cash(Math.abs(delta))+'。')+
   (delta===0?'':pct==null?'还缺可用的原方案整批总成本，暂时算不出百分比。':'相对现行方案的成本'+(delta>0?'降幅':'增幅')+(pct===0?'':'为 ')+HainanGuide.costPercentText(delta,pct)+'%。');
}
function costQuestion(raw){
 const q=String(raw||'').trim(), page=ctx.deskPage().id;
 if(!['routes','calc','home'].includes(page)||!ctx.scopeOrder?.())return null;
 if(!/节省|省多少|省了多少|净省|多花|少花|持平|合规成本|合规费|成本差|降幅|升幅|整批成本|不划算|净改善/.test(q))return null;
 if(/怎么填|在哪里|录入|合运|盈亏平衡点|锁定|报价上限|假设.{0,9}(?:物流|加工)费/.test(q)||(/供应商/.test(q)&&!/合规(?:成本|费)/.test(q)))return null;
 const {fig,mode}=ctx.costFigures(), order=current();
 const trial=HainanGuide.complianceQuestion(q,fig);
 if(trial?.independent)return {answer:trial.answer,source:'独立成本试算 · 仅本机'};
 if(!trial&&/独立|另一笔|另一单|无关|不用本单|不沿用|脱离本单|新假设|[0-9]+\s*(?:万元|元)/.test(q))return null;
 const limit=mode&&!trial&&/算式|合规|划算|临界|持平|最多/.test(q)&&HainanGuide.complianceLimit(fig);
 const answer=limit?[limit,costAnswer(true)]:[trial?.answer||costAnswer()];
 if(mode && Number.isFinite(fig.costSaving)){
   const warning=HainanGuide.exampleDuty(order)?'这里使用了虚构或测试假设，不能当作真实计税凭证。':'录入税额只用于比较，不能证明享惠资格。';
   answer.push(warning+'请核对两边的税款依据、税号、原产地和实缴记录。若按加工增值享惠，还要核对鼓励类主体、备案、料件、工序、30% 门槛和排除情形。');
 }
 return {answer:answer.join('\n\n'),source:HainanGuide.exampleDuty(order)?'本机成本试算 · 虚构税款假设':'本机成本试算',links:[{title:'海关总署公告2025年第158号',url:HainanCalc.processingRuleUrl}]};
}
function deskContext(){
 const o=current(), page=ctx.deskPage(), focus=page.id==='calc'?explicit(o):null;
 const info=focus?HainanGuide.fieldInfo(focus,o):null;
 const researchProduct=page.id==='ai'?document.querySelector('#askProduct')?.value.trim():null;
 const product=researchProduct??o.product;
 const researchSpec=page.id==='ai'?document.querySelector('#askSpec')?.value.trim():null;
 const region=page.id==='world'?page.field:'';
 const transitQuestion=window.HainanTransitAdvice?.suggestion(o);
 const label=[page.title,product||'这笔业务',info?.label||region].filter(Boolean).join(' · ');
 const intro=info?[info.label,fieldDisplay(o,focus),info.how].filter(Boolean).join(' · '):
   page.id==='routes'?costAnswer():page.id==='ai'?'先填产品名称，再看查到的原文是否写的是同一种产品。':
   '先看这批货在哪里加工、最后卖到哪里。';
 return {recentAssessments:ctx.recentAssessments,key:JSON.stringify([page.id,o.id,product,focus,focus&&get(o,focus),region]),label,intro,focus,page:page.id,product,researchSpec,region,
   suggestions:transitQuestion&&['home','routes'].includes(page.id)?['这批货能省多少钱？',transitQuestion]:
     info?['这里填什么？','我这单还缺什么？']:
     page.id==='routes'?['这批货能省多少钱？','还需要补哪些成本？']:
     page.id==='ai'?['上次查到了什么？','这单还缺什么？']:['这单能免关税吗？','我这单还缺什么？','这批货能省多少钱？']};
}
function deskFieldSpec(control){
 const path=control?.dataset?.bind;
 if(!path)return null;
 const label=control.getAttribute('aria-label')||control.labels?.[0]?.textContent.trim();
 const info=HainanGuide.fieldInfo(path,current());
 const cost=path.match(/^route\.(base|h)(Material|Processing|Logistics|Other|Duty)$/);
 const costs={Material:'按本批实际领用的料件合计，再核对进货和到厂的费用范围。',Processing:'按这一批实际承担的人工、生产和委外加工费用合计。',Logistics:'把这条路线实际由你承担的运输、仓储、装卸费用加起来。用同一批货、同一交货地点比价。',Other:'列出这条路线实际承担、前面尚未计入的费用和税费，可抵扣的进项税单独处理。',Duty:'填本批按该路线实际承担或核实预计的进口关税。税基未核就先留空。'};
 let tip=cost?('看'+(cost[1]==='base'?'现行':'海南')+'方案。'+costs[cost[2]]+' 填人民币元；确认没有这笔费才填 0。'):null;
 if(path.startsWith('route.costBasis.'))tip='按手头的凭据选：拿到供应商报价选“报价”，已有实际支付记录选“已发生”，自己先试算选“估算”。';
 if(!tip && info.label!=='本单字段')tip=info.how+(info.evidence?'\n核对资料：'+String(info.evidence).replace(/[。；;]+$/,'')+'。':'');
 if(!tip)return null;
 return {title:label||info.label,tip,missing:!String(control.value||'').trim()||control.value==='unknown'};
}
function orderAssessment(o){
 const calc=HainanCalc.calculate(o),a=HainanGuide.assessment(o,calc);
 const ratio=a.layers.find(l=>l.label.includes('30%'));
 return [a.title,ratio?.detail,...a.next.slice(0,2)].filter(Boolean).join('。');
}
async function askDesk(raw,{signal,context,history=[]}){
 const o=current(),q=String(raw||'').trim(),focus=context.focus;
 const local=(answer,source='本机保存的测算',links=[])=>({answer,source,links});
 const transit=window.HainanTransitAdvice?.answer(q,o,history);
 if(transit)return transit;
 const field=focus && HainanGuide.fieldInfo(focus,o);
 if(context.region && /本页|当前|从哪里查|去哪查|依据|市场/.test(q)){
   return window.HainanTransitAdvice?.answer('货物在新加坡自由贸易区暂存，要核对什么？',o)||
     local('先问货代货物会存在哪个仓库、下一程去哪里。');
 }
 if(context.page==='policy' && /本页|当前|依据|日期|哪条|哪份/.test(q)){
   const evidence=ctx.ruleEvidence();
   return local(evidence.detail||'先核对这笔业务的日期是否在官方文件的适用期间。','本页政策依据',HainanCalc.sources.filter(s=>s.region==='海南'));
 }
 const sameProduct=context.product===o.product;
 if(/上次|最近(?:的)?(?:调查|询单)|已有(?:的)?(?:资料|依据)|查到了什么/.test(q)){
   const rec=sameProduct?latest(o):null, r=rec?.result;
   if(!r)return local('这笔业务还没有公开调查记录。可用商品的名称、用途或规格提出一个公开问题。');
   return local(r.answer||'上次调查暂未取得可用结论。','本单最近调查',list(r.sources));
 }
 const questionForm=/[？?]|怎么|怎样|如何|能否|能不能|是否|为什么|多少|还缺/.test(q);
 if(!questionForm && ['calc','routes'].includes(context.page) && HainanGuide.isCostRequest(q)){
   const edit=HainanGuide.parseCostEdit(q,o);
   if((edit.key||edit.needsSide) && showCostEdit(q)){
     return local(edit.needsSide?edit.message+' 在成本预览中选定对应方案即可继续。':
       '已在成本表预览「'+edit.label+'」'+Number(edit.value).toLocaleString('zh-CN')+' 元。核对金额依据并点击「确认这项金额并重算」后，就会更新两地成本。');
   }
 }
 if(context.page==='calc' && !questionForm && host?.isConnected){
   const items=HainanGuide.extract(q,o,focus);
   if(items.some(p=>p.status==='ready')){
     setPreview(o,items);guide(o).lastInput=q;ctx.save(o);refresh();
     root.HainanDraftUI?.tab('field');
     return local('已在本机提取 '+items.length+' 项。核对「字段指引」里的原句和候选值，选中后点「应用所选字段」。');
   }
 }
 if(/(?:省|多花|少花|降幅|整批成本|两地成本|补哪些成本|成本差|还差多少成本|成本比较)/.test(q) && !/怎么填|口径/.test(q))return local(costAnswer());
 if(field&&/这个字段|当前字段|怎么填|如何填|填什么|怎么取数/.test(q)){
   return local('「'+field.label+'」里现在填的是 '+fieldDisplay(o,focus)+'。'+field.how+
     (field.evidence?'\n\n可核对 '+(Array.isArray(field.evidence)?field.evidence.join('、'):field.evidence)+'。':''));
 }
 const privateData=publicIssue(o,[q]);
 if(privateData || HainanGuide.isCostRequest(q) || /^(?:[￥¥$]\s*)?[\d.,，]+(?:元|万|件)?$/.test(q)){
   return local((privateData||'金额仅在本机处理。')+'\n\n'+(context.page==='routes'?costAnswer():orderAssessment(o)));
 }
 if(/(?:这单|这票|本单|本批|这批).*(?:免关税|能免|免税|还缺|待补|条件|够不够)|(?:还缺什么|目前能免吗|达到门槛了|增值率多少)/.test(q))return local(orderAssessment(o));
 const packet=sameProduct?publicPayload(o):{context:{},missing:[]};
 packet.product=context.product||'';
 packet.spec=context.researchSpec??packet.spec??'';
 packet.field=focus||'general';packet.question=q;
 if(publicIssue(o,[packet.spec]))packet.spec='';
 if(publicIssue(o,[packet.product]) || !packet.product || q.length>300)
   return local((!packet.product?'请先填入这批货的产品名称。':q.length>300?'公开问题请控制在 300 字以内。':'品名含有私有信息，请先改用公开名称。')+'\n\n'+orderAssessment(o));
 try {
   const result=await ctx.request('assist',packet,signal);
   if(signal.aborted)throw signal.reason;
   const sources=list(result.sources);
   const scope=result.mode==='live'?'关税小助手 · 公开资料':result.mode==='partial'?'本次查询 · 部分依据':'本机参考 · 在线查询暂不可用';
   const target=ctx.byId(o.id);
   if(target?.product===packet.product){
     addMessage(target,{product:packet.product,role:'assistant',label:scope,text:result.answer,
       steps:list(result.steps),documents:list(result.documents),questions:list(result.questions),sources,
       materialIdeas:list(result.materialIdeas),checkedAt:result.checkedAt});
     if(list(result.candidates).length && !guide(target).proposals.length){
       const vetted=HainanGuide.validateCandidates(q,target,result.candidates);
       if(vetted.length)setPreview(target,vetted);
     }
     ctx.save(target);
     if(here(target.id))refresh();
   }
   return local([...new Set([result.answer,...list(result.steps).slice(0,2)].filter(Boolean))].join('\n\n')||orderAssessment(o),scope,sources);
 }catch(error){
   if(signal.aborted)throw error;
   return local(orderAssessment(o),error.providerStatus==='billing_unavailable'?'在线解读额度已用完 · 本机保存的测算':'公开查询暂未完成 · 本机保存的测算');
 }
}
function connectDesk(context){
 ctx=context;
 document.addEventListener('input',event=>{if(['askProduct','askSpec'].includes(event.target.id))root.HainanCompanion?.refresh();});
 root.HainanCompanion?.setOrderProvider(()=>ctx.scopeOrder?ctx.scopeOrder():ctx.active()?.id);
 root.HainanCompanion?.register('desk',{context:deskContext,company:()=>current().company,ask:askDesk,
   measureContext:scope=>root.HainanProcessingConsult?.measureContext?.(current(),scope),
   costQuestion,
   fieldSpec:deskFieldSpec,
   fieldList:()=>Array.from(document.querySelectorAll('#page [data-bind]')).filter(el=>el.getClientRects().length).map(deskFieldSpec).filter(Boolean),
   thresholdContext(){
     const order=current();
     if(!order?.id||ctx.scopeOrder&&!ctx.scopeOrder())return null;
     const tax=HainanCalc.calculate(order).tax;
     return {calc:{gap:tax.gapSale,pass:tax.pass},missing:[],estimated:Boolean(order.demo),flow:order.voyage?.flow||''};
   },
   publicTurn(question){
     const order=current()||{};
     const orderProduct=deskContext().product||'';
     return {question:publicIssue(order,[question])?'':question,orderProduct:publicIssue(order,[orderProduct])?'':orderProduct};
   }});
}
function addIdea(o,key){
 const [m,n]=key.split('-').map(Number),idea=guide(o).messages[m]?.materialIdeas?.[n],kind=host.querySelector('[data-idea-source="'+key+'"]')?.value;
 if(guide(o).messages[m]?.product&&guide(o).messages[m].product!==o.product){ctx.toast('此线索属于此前的产品，请为当前产品重新调查。');return;}
 if(!idea?.name||!['import','domestic'].includes(kind)){ctx.toast('请确认本单实际使用这种料件，并选择进口或境内采购。');return;}
 if(o.materials.some(r=>r.kind===kind&&r.name===idea.name)){ctx.toast('本单已有同名、同来源料件，请在料件明细核对。');return;}
 if(kind==='domestic'&&o.noDomestic){ctx.toast('本单已确认无境内采购，请先核对该声明。');return;}
 const raw=(kind==='import'?'进口':'境内采购')+idea.name;
 const found=HainanGuide.extract(raw,o).filter(p=>p.path==='materials.+'&&p.value?.kind===kind&&p.value.name===idea.name);
 if(!found.length){ctx.toast('此名称或来源还需核实。请在料件明细中录入实际采购名称。');return;}
 setPreview(o,found);doApply(o,false);
}
function closeDrawer(){root.HainanDraftUI?.mobile('form');openFor=null;if(host?.isConnected)host.classList.remove('drawer-open');const toggle=document.querySelector('[data-guide-menu]');if(toggle){toggle.setAttribute('aria-expanded','false');toggle.focus();}}
function mount(el,context){
 host=el;ctx=context;if(!el||!root.HainanGuide)return;
 refresh();
 el.oninput=ev=>{const input=ev.target.closest('[data-ginput]');if(!input)return;guide(current())[input.dataset.ginput]=input.value;ctx.save(current());};
 el.onchange=ev=>{const check=ev.target.closest('[data-gpick]');if(!check)return;const x=guide(current());x.selected=Array.from(host.querySelectorAll('[data-gpick]:checked'),c=>c.dataset.gpick);ctx.save(current());const box=host.querySelector('[data-guide-review]');box.innerHTML=proposals(current());};
 el.onclick=ev=>{const newBtn=ev.target.closest('[data-gnew]');if(newBtn){const p=guide(current()).proposals.find(v=>v.id===newBtn.dataset.gnew);if(p?.newProduct)ctx.createProduct(p.value,guide(current()).lastInput||'');return;}const item=ev.target.closest('[data-idea]');if(item){addIdea(current(),item.dataset.idea);return;}const a=ev.target.closest('[data-ga]')?.dataset.ga;if(!a)return;const o=current();if(a==='explain')root.HainanCompanion?.open('这个字段该怎么填？');else if(a==='local')local(o);else if(a==='existing')local(o,true);else if(a==='assessment'){const d=host.querySelector('[data-gdetails=assessment]');d.open=true;jumpTo('[data-gdetails=assessment]');}else if(a==='apply')doApply(o,false);else if(a==='undo')doApply(o,true);else if(a==='close')closeDrawer();};
}
document.addEventListener('click',ev=>{const b=ev.target.closest('[data-guide-menu]');if(!b||!host?.isConnected)return;root.HainanDraftUI?.mobile('assistant');openFor=current().id;host.classList.add('drawer-open');b.setAttribute('aria-expanded','true');host.querySelector('[data-ga=close]')?.focus();});
document.addEventListener('keydown',ev=>{if(ev.key==='Escape'&&openFor&&host?.isConnected)closeDrawer();});
document.addEventListener('focusin',ev=>{const path=ev.target?.dataset?.bind;if(!path||!host?.isConnected)return;const o=current();root.HainanDraftUI?.tab('field');explicitFocus={id:o.id,product:o.product,field:path};const scroll=host.querySelector('.guide-scroll');if(scroll)scroll.scrollTop=0;if(guide(o).focus!==path){guide(o).focus=path;ctx.save(o);}update();});
root.HainanGuideUI={connectDesk,mount,refresh,update,publicIssue,mountCostEditor,showCostEdit};
})(globalThis);
