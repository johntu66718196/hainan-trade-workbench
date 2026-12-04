/* Per-order form assistant. Financial notes stay in this browser. */
(function(root){
'use strict';
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const time=()=>new Date().toISOString();
const get=(obj,path)=>String(path||'').split('.').reduce((v,k)=>v?.[k],obj);
const list=x=>Array.isArray(x)?x:[];
const publicJobs=new Set();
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
 if(/(?:[〇零一二两三四五六七八九十百千万壹贰叁肆伍陆柒捌玖拾佰仟]+(?:万元|千元|块钱|圆整)|(?:预计|约|大约|预算|成本|报价|进价|采购价|花了|售价|内销价|单价|支付|发票金额|货值)[^，。！？；\n]{0,10}[\d〇零一二两三四五六七八九十百千万壹贰叁肆伍陆柒捌玖拾佰仟]+(?:\.\d+)?\s*(?:万|元|块|圆)(?!吨|件|箱|套))/.test(text))return '金额及估价可以在本机提取；公开问题请只写品名、工艺和需要核对的事项。';
 if(/(?:[￥¥$]\s*[\d.,]+|[\d.,]+\s*(?:万元|万块|千元|百元|人民币|元(?:钱|整|[／/]|\b)?|美元|美金)|(?:报价|采购价|内销价|运费|货值|成本|单价|合同号|回执编号)\s*(?:为|是|：|:|=)?\s*[-+A-Za-z]*\d)/i.test(text))return '这里含有私有报价或编号，可在测算页主输入框点“从原句填表”，或删去后再公开查询。';
 const privateValues=[o.receiptProof,o.constraint,...(o.materials||[]).flatMap(r=>[r.proof,r.batch])].filter(x=>typeof x==='string'&&x.trim().length>=3);
 if(privateValues.some(v=>text.includes(v.trim())))return '公开文本含本单的批次或凭证内容，请删除后再发送。';
 return '';
}
function display(v){
 if(v===null||v===undefined||v==='')return '待填写';
 if(Array.isArray(v))return v.map(display).join('、');
 if(typeof v==='object')return [v.kind==='import'?'进口':v.kind==='domestic'?'境内采购':'',v.name||'',v.amount===''||v.amount==null?'金额待报价':String(v.amount)+' 元'].filter(Boolean).join(' · ');
 return String(v);
}
function sameOrderFacts(o){return [o.publicSpec,o.publicQuestion,o.spec,o.question,...list(o.inquiryRecords).filter(r=>r.product===o.product).slice(-1).flatMap(r=>[r.spec,r.question])].filter((x,i,a)=>typeof x==='string'&&x.trim()&&a.indexOf(x)===i).join('。');}
function latest(o){return list(o.inquiryRecords).filter(r=>r.product===o.product).at(-1);}
function linkedEvidence(o){
 const rec=latest(o);if(!rec){const facts=sameOrderFacts(o);return '<div class="guide-evidence"><strong>本单已有资料</strong><p>'+esc(facts||o.product||'暂无产品说明')+'</p><button type="button" class="textbtn" data-ga="existing">从工单描述提取</button> <button class="textbtn" type="button" data-nav="ai">去调查本产品 ↗</button></div>';}
 const result=rec.result||{};return '<div class="guide-evidence"><strong>本单最近询单</strong><p>'+esc(rec.question||rec.product)+'</p><details><summary>查看调查结果及来源（'+list(result.sources).length+'）</summary><p>'+esc(result.answer||result.error||'暂无调查结果')+'</p>'+list(result.sources).map(ctx.sourceCard).join('')+'</details><div class="rowbtns"><button type="button" class="textbtn" data-ga="existing">从本单描述提取</button><button type="button" class="textbtn" data-nav="ai">继续产品询单 ↗</button></div></div>';
}
function fieldHelp(o){if(!explicit(o))return '<div class="guide-field"><small>填写指引</small><b>点选表单字段，或直接问本单</b><p>点选金额、料件或资格字段可查看取数口径与单证。已知多个数据也可直接粘贴整句。</p></div>';const field=guide(o).focus||'sale',item=HainanGuide.fieldInfo(field,o)||{},missing=list(item.missing),ev=Array.isArray(item.evidence)?item.evidence.join('、'):item.evidence;
 return '<div class="guide-field"><small>'+(explicit(o)?'当前填写字段':'点选表单字段，查看填写口径')+'</small><b>'+esc(item.label||field)+(item.missing?' · 待填写或核实':'')+'</b><p>'+esc(item.how||'按本单的真实资料填写。')+'</p>'+(ev?'<p class="fine">核对资料 · '+esc(ev)+'</p>':'')+(missing.length?'<p class="fine">'+esc(missing.join('、'))+'</p>':'')+'</div>';
}
function headline(o){
 const tax=HainanCalc.calculate(o).tax,decision=HainanGuide.assessment(o);
 const ratio=tax.rate==null?'比例待补数据':Number(tax.rate).toFixed(2)+'% · '+(tax.pass?'比例达标':'比例未达标');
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
 const c=HainanCalc.calculate(res.order),tax=c.tax;return (tax.rate==null?'应用后仍缺少比例所需数据':'应用后预计增值率 '+Number(tax.rate).toFixed(2)+'% · '+(tax.pass?'比例达标':'比例未达标'))+'。'+(tax.review||'办理条件待核')+'，'+(tax.receipt||'回执待核')+'。';
}
function proposals(o){
 const x=guide(o);if(!x.proposals.length)return x.undo?'<div class="guide-actions"><button type="button" class="textbtn" data-ga="undo">撤销上次填入</button></div>':'';
 return '<div class="guide-review"><div class="guide-section-title"><h3>核对候选字段</h3><small>'+x.proposals.length+' 项</small></div>'+x.proposals.map(p=>{
 const ready=p.status==='ready', label=p.label||p.path;return '<label class="guide-proposal"><input type="checkbox" data-gpick="'+esc(p.id)+'" '+(x.selected.includes(p.id)?'checked ':'')+(!ready?'disabled':'')+'><span><b>'+esc(label)+'</b><span>'+esc(p.path==='materials.+'?'新增料件':(p.displayBefore||display(p.before)))+' → '+esc(p.displayValue||display(p.value))+'</span><q>'+esc(p.quote||'无直接引文')+'</q>'+((p.reason||!ready)?'<em>'+esc(p.reason||'需要人工补充')+'</em>':'')+'</span></label>'+(p.newProduct?'<button type="button" class="textbtn" data-gnew="'+esc(p.id)+'">为该产品建立独立工单</button>':'');}).join('')+'<p class="guide-sim">'+esc(simulation(o))+'</p><div class="guide-actions"><button class="btn primary" type="button" data-ga="apply" '+(!selected(o).length?'disabled':'')+'>应用所选字段</button>'+(x.undo?'<button class="textbtn" type="button" data-ga="undo">撤销上次填入</button>':'')+'</div></div>';
}
function materialIdeas(m,mi){
 if(m.product&&m.product!==current().product)return '';
 return list(m.materialIdeas).map((idea,i)=>{if(!idea||!idea.name)return '';return '<div class="guide-idea"><b>'+esc(idea.name)+'</b><span>'+esc(idea.reason||'请确认本单确实使用此料件。')+'</span><label>本单实际来源 <select data-idea-source="'+mi+'-'+i+'"><option value="">请选择</option><option value="import" '+(idea.kind==='import'?'selected':'')+'>进口</option><option value="domestic" '+(idea.kind==='domestic'?'selected':'')+'>境内采购</option></select></label><button type="button" class="textbtn" data-idea="'+mi+'-'+i+'">确认本单使用，加入待报价料件</button></div>';}).join('');
}
function thread(o){const x=guide(o);if(!x.messages.length)return '<p class="hint">首次提问后，本单对话将保存在此处。</p>';
 return x.messages.map((m,mi)=>'<article class="guide-message '+(m.role==='user'?'mine':'')+'"><small>'+(m.product&&m.product!==o.product?'历史产品 · '+esc(m.product)+' · ':'')+esc(m.role==='user'?'我 · '+(m.scope==='public'?'公开提问':'本机记录'):m.label||'填表助手')+'</small><p>'+esc(m.text)+'</p>'+[...list(m.steps),...list(m.documents),...list(m.questions),...list(m.ideas)].filter(v=>typeof v==='string').map(t=>'<div class="guide-bullet">'+esc(t)+'</div>').join('')+materialIdeas(m,mi)+(list(m.sources).length?'<details><summary>查看 '+m.sources.length+' 项来源</summary>'+m.sources.map(ctx.sourceCard).join('')+'</details>':'')+'</article>').reverse().join('');
}
function publicPayload(o){
 const x=guide(o),missing=[];
 document.querySelectorAll('#page [data-bind]').forEach(el=>{if((!el.value||el.value==='unknown')&&!missing.includes(el.dataset.bind)&&missing.length<8)missing.push(el.dataset.bind);});
 return {product:o.product||'',spec:x.publicSpec??o.publicSpec??'',field:explicit(o)||'general',missing,question:x.publicDraft||''};
}
function primeExisting(o){
 const x=guide(o),facts=sameOrderFacts(o);if(!facts||x.seedText===facts||x.proposals.length)return;
 x.seedText=facts;const items=HainanGuide.extract(facts,o,undefined,{scope:'public'});
 if(items.some(p=>p.status==='ready'))setPreview(o,items);
 ctx.save(o);
}
function preparePublic(o){
 const x=guide(o),label=HainanGuide.fieldInfo(x.focus||'sale',o).label;
 x.publicDraft='请问'+label+'应按什么口径填写，需要核对哪些单证？';(x.details??={}).public=true;ctx.save(o);refresh();host.querySelector('[data-ginput=publicDraft]')?.focus();
}
function renderPanel(){
 const o=current();primeExisting(o);const x=guide(o),payload=publicPayload(o);
 const header='<header class="guide-head"><span class="guide-glyph">'+ctx.ico('spark')+'</span><div><strong>AI 填表助手</strong><small>'+esc(o.product||'当前工单')+'</small></div><button type="button" class="iconbtn guide-mobile-close" aria-label="关闭填表助手" data-ga="close">'+ctx.ico('x')+'</button></header>';
 const decision='<div class="guide-verdict"><div data-guide-headline>'+headline(o)+'</div><button class="textbtn" type="button" data-ga="assessment">查看资格、例外与回执</button></div>';
 const compose='<label class="field"><span>问本单，或直接说怎么填</span><textarea data-ginput="draft" maxlength="5000" rows="3" placeholder="这批椰汁应核对哪些工序？也可输入：整批内销价 16 万元。">'+esc(x.draft||'')+'</textarea></label><p class="guide-disclosure">问 AI 会发送品名「'+esc(o.product||'未填')+'」、公开规格、字段名和此问题。报价与单证原句在本机提取。</p><div class="guide-actions"><button type="button" class="btn primary" data-ga="askMain" '+(publicJobs.has(o.id)?'disabled':'')+'>'+ctx.ico('spark')+(publicJobs.has(o.id)?'正在查询…':'问 AI')+'</button><button type="button" class="btn" data-ga="local">从原句填表</button><button type="button" class="textbtn" data-ga="explain">解释当前字段</button></div>';
 const privacy='<details class="guide-public" data-gdetails="public"><summary>查看发送范围或编辑公开问题</summary><p class="hint">工单成本、企业字段、批次及凭证不会自动发送。可自主填写公开公司名称与政策问题。</p><div class="field"><span>公开品名</span><b>'+esc(o.product||'尚未填写')+'</b></div><label class="field"><span>可公开的规格</span><input maxlength="200" data-ginput="publicSpec" value="'+esc(payload.spec)+'"></label><label class="field"><span>另行编辑公开问题</span><textarea data-ginput="publicDraft" maxlength="300" placeholder="输入愿意公开的问题，或直接使用上方主输入框。">'+esc(x.publicDraft||'')+'</textarea></label><p class="fine" data-privacy-fields></p><button type="button" class="btn" data-ga="public" '+(publicJobs.has(o.id)?'disabled':'')+'>发送编辑后的公开问题</button></details>';
 return header+decision+'<div class="guide-scroll">'+'<div data-guide-field>'+fieldHelp(o)+'</div>'+compose+privacy+'<div data-guide-review>'+proposals(o)+'</div><details class="guide-conversation" data-gdetails="conversation" open><summary>本单对话（'+x.messages.length+'）</summary>'+thread(o)+'</details><details class="guide-qualification" data-gdetails="assessment"><summary>本票各项判断</summary><div data-guide-assess>'+assessment(o)+'</div></details>'+linkedEvidence(o)+'</div>';
}
function refresh(){
 if(!host?.isConnected)return;const o=current(),x=guide(o),scroll=host.querySelector('.guide-scroll')?.scrollTop||0;
 host.innerHTML=renderPanel();host.classList.toggle('drawer-open',openFor===o.id);
 host.querySelectorAll('[data-gdetails]').forEach(d=>{const k=d.dataset.gdetails;if(x.details&&k in x.details)d.open=Boolean(x.details[k]);d.ontoggle=()=>{if(!d.isConnected)return;const now=guide(current());(now.details??={})[k]=d.open;ctx.save(current());};});
 const scrollEl=host.querySelector('.guide-scroll');if(scrollEl)scrollEl.scrollTop=scroll;updateFields();
}
function updateFields(){
 if(!host?.isConnected)return;const p=publicPayload(current());const el=host.querySelector('[data-privacy-fields]');if(el)el.textContent='同时发送字段名称：'+([p.field,...p.missing].filter((v,i,a)=>v&&a.indexOf(v)===i).map(k=>k==='general'?'通用产品问题':HainanGuide.fieldInfo(k,current()).label||k).join('、')||'无')+'。';
}
function update(){
 if(!host?.isConnected)return;const o=current();host.querySelector('[data-guide-field]').innerHTML=fieldHelp(o);host.querySelector('[data-guide-assess]').innerHTML=assessment(o);host.querySelector('[data-guide-headline]').innerHTML=headline(o);updateFields();const sim=host.querySelector('.guide-sim');if(sim)sim.textContent=simulation(o);
}
function setPreview(o,items){
 const x=guide(o);x.proposals=list(items).map(p=>p.path==='product'&&o.product&&p.value!==o.product?{...p,newProduct:true,status:'review',reason:'产品不同，请新建独立工单。'}:p);x.selected=x.proposals.filter(p=>p.status==='ready').map(p=>p.id);
}
function addMessage(o,m){guide(o).messages.push({product:o.product,...m,at:time()});}
function showMessage(o,text,label='填表助手 · 本机分析'){addMessage(o,{role:'assistant',label,text});ctx.save(o);refresh();}
function jumpTo(selector){
 const target=host?.querySelector(selector);if(!target)return;
 const scroll=host.querySelector('.guide-scroll');if(scroll)scroll.scrollTop+=target.getBoundingClientRect().top-scroll.getBoundingClientRect().top-12;
}
function local(o,existing=false){
 const x=guide(o),text=(existing?sameOrderFacts(o):x.draft||'').trim();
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
function mainAsk(o,explain=false){
 const x=guide(o),raw=explain?'':String(x.draft||'').trim(),field=explicit(o);
 if(raw){
  const privateFact=HainanGuide.extract(raw,o,explicit(o)).some(p=>p.status==='ready'&&(p.path==='quantity'||p.path==='sale'||p.path==='constraint'||p.path==='company'||p.path.startsWith('checks.')||p.path.startsWith('receipt')||p.path.startsWith('route.')||p.path.startsWith('material')&&(typeof p.value!=='object'||p.value.amount!=='')));
  if(privateFact||/^[\d.,，]+(?:元|万|件)?$/.test(raw)||publicIssue(o,[raw])||/(?:[批票]号|凭证[号码]|回执号|合同号|内部报价|客户底价|秘密单据)/.test(raw)){local(o);return;}
 }
 const prompt=raw||(field?'请解释'+(HainanGuide.fieldInfo(field,o).label||'当前字段')+'的填写口径、所需单证及常见错误。':'请根据本产品介绍应先填写哪些字段，需准备哪些料件、成交和加工资料。');
 sendPublic(o,prompt,true);
}
async function sendPublic(o,question,fromMain=false){
 if(publicJobs.has(o.id))return;const q=publicPayload(o);q.question=String(question??q.question).trim();
 if(!q.question){ctx.toast('请填写准备公开提问的问题。');return;}
 if(q.question.length>300||q.spec.length>200){ctx.toast('公开问题最多 300 字，公开规格最多 200 字。可在发送范围中编辑后继续。');return;}
 const invalid=publicIssue(o,[q.product,q.spec,q.question]);if(invalid){ctx.toast(invalid);return;}
 const id=o.id,product=o.product;if(fromMain&&guide(o).draft===q.question)guide(o).draft='';publicJobs.add(id);addMessage(o,{role:'user',scope:'public',text:q.question});ctx.save(o);refresh();
 let ans;try{ans=await ctx.request('assist',q);}catch(err){ans={mode:'failed',answer:err instanceof TypeError?'网络连接未完成，请稍后重试。':String(err.message||'未能取得服务结果。')};}finally{publicJobs.delete(id);}
 const target=ctx.byId(id);if(!target)return;
 const labels={live:'DeepSeek · 已检索官方资料',partial:ans.guidanceMode==='model'?'DeepSeek 填写建议 · 官方依据待补':'公开查询未完成 · 证据待补',offline:'公开查询未发起 · 本地参考',failed:'公开查询未完成'};
 addMessage(target,{product,role:'assistant',label:labels[ans.mode]||'公开查询未完成',text:ans.answer||'尚无结果',steps:list(ans.steps),documents:list(ans.documents),questions:list(ans.questions),ideas:list(ans.ideas),sources:list(ans.sources),materialIdeas:list(ans.materialIdeas),model:ans.model,checkedAt:ans.checkedAt});
 if(target.product===product&&list(ans.candidates).length&&typeof HainanGuide.validateCandidates==='function'){
  const vetted=HainanGuide.validateCandidates(q.question,target,ans.candidates);
  if(vetted.length&&!guide(target).proposals.length)setPreview(target,vetted);
 }
 ctx.save(target);if(target.product===product&&here(id)){(guide(target).details??={}).conversation=true;refresh();jumpTo('[data-gdetails=conversation]');}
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
function closeDrawer(){openFor=null;if(host?.isConnected)host.classList.remove('drawer-open');const toggle=document.querySelector('[data-guide-menu]');if(toggle){toggle.setAttribute('aria-expanded','false');toggle.focus();}}
function mount(el,context){
 host=el;ctx=context;if(!el||!root.HainanGuide)return;
 refresh();
 el.oninput=ev=>{const input=ev.target.closest('[data-ginput]');if(!input)return;guide(current())[input.dataset.ginput]=input.value;ctx.save(current());};
 el.onchange=ev=>{const check=ev.target.closest('[data-gpick]');if(!check)return;const x=guide(current());x.selected=Array.from(host.querySelectorAll('[data-gpick]:checked'),c=>c.dataset.gpick);ctx.save(current());const box=host.querySelector('[data-guide-review]');box.innerHTML=proposals(current());};
 el.onclick=ev=>{const newBtn=ev.target.closest('[data-gnew]');if(newBtn){const p=guide(current()).proposals.find(v=>v.id===newBtn.dataset.gnew);if(p?.newProduct)ctx.createProduct(p.value,guide(current()).lastInput||'');return;}const item=ev.target.closest('[data-idea]');if(item){addIdea(current(),item.dataset.idea);return;}const a=ev.target.closest('[data-ga]')?.dataset.ga;if(!a)return;const o=current();if(a==='askMain')mainAsk(o);else if(a==='explain')mainAsk(o,true);else if(a==='local')local(o);else if(a==='existing')local(o,true);else if(a==='public')sendPublic(o);else if(a==='assessment'){const d=host.querySelector('[data-gdetails=assessment]');d.open=true;jumpTo('[data-gdetails=assessment]');}else if(a==='prepare')preparePublic(o);else if(a==='apply')doApply(o,false);else if(a==='undo')doApply(o,true);else if(a==='close')closeDrawer();};
}
document.addEventListener('click',ev=>{const b=ev.target.closest('[data-guide-menu]');if(!b||!host?.isConnected)return;openFor=current().id;host.classList.add('drawer-open');b.setAttribute('aria-expanded','true');host.querySelector('[data-ga=close]')?.focus();});
document.addEventListener('keydown',ev=>{if(ev.key==='Escape'&&openFor&&host?.isConnected)closeDrawer();});
document.addEventListener('focusin',ev=>{const path=ev.target?.dataset?.bind;if(!path||!host?.isConnected)return;const o=current();explicitFocus={id:o.id,product:o.product,field:path};const scroll=host.querySelector('.guide-scroll');if(scroll)scroll.scrollTop=0;if(guide(o).focus!==path){guide(o).focus=path;ctx.save(o);}update();});
root.HainanGuideUI={mount,refresh,update,publicIssue};
})(globalThis);
