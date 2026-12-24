/* Whole-order research and the editable working draft are scoped to a single local order. */
(function(root){
'use strict';
if (typeof module !== 'undefined' && module.exports && !root.HainanContactPrivacy) require('./companion-context.js');
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const arr=v=>Array.isArray(v)?v:[];
const jobs=new Map();
const visitedOrders=new Set();
let shownSimulation=null,trialOrderId=null;
const researchRevision='1.6.2';
const flow={mainland:'海南加工后销往内地',island:'岛内销售',export:'从海南出口',unknown:'待核实'};
const meta=f=>HainanOrderDraft.provenance(f);
const origin=f=>meta(f).origin;
const numericIds=new Set(['sale','quantity','importTotal','domesticTotal','materialMin','materialMax','tariffRate']);
let ctx,host,workspace,lastMountedId,mobileView='assistant';
function order(){return ctx.active();}
function state(o){const x=o.draftComposer;if(x&&typeof x==='object'&&!Array.isArray(x))return x;return o.draftComposer={};}
function field(o,id){return arr(o.orderDraft?.fields).find(f=>f.id===id);}
function opt(f){return arr(f?.options).find(v=>v.id===f.selectedId);}
function fmt(v){return Number.isFinite(v)?new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2}).format(v):'待核';}
function present(v){return v!==''&&v!=null&&v!=='unknown'&&v!=='none';}
function valueText(f,v=f?.value){
 if(v==null||v==='')return '待核';if(typeof v==='object'){
  if(v.min!=null&&v.max!=null)return fmt(Number(v.min))+' ～ '+fmt(Number(v.max));
  return [v.name,v.kind==='import'?'进口':v.kind==='domestic'?'境内采购':'来源待核',v.amount==null||v.amount===''?'待报价':fmt(Number(v.amount))+' 元'].filter(Boolean).join(' · ');
 }
 if(f?.id==='flow')return flow[HainanOrderDraft.flow(v)]||String(v);
 if(f&&HainanOrderDraft.assessmentLabels[f.path])return HainanOrderDraft.statusValues[v]||String(v);
 return String(v);
}
const kindName={declared:'来自本票描述',public_hit:'匹配公开资料',inference:'AI 推测',scoped_no_match:'限定范围的查表结果',uncovered:'覆盖不足',order_choice:'企业单据选择题'};
function guidanceTitle(f){
 const g=f?.guidance;
 if(!g||f.confirmation?.verified||f.touched||opt(f)?.origin==='ledger')return valueText(f);
 return g.headline||valueText(f);
}
function selectedLine(f){
 if(f.status==='pending'&&f.touched)return '已暂缓此项，保留核对问题';
 if(f.confirmation?.verified||f.touched||opt(f)?.origin==='ledger')return origin(f)+' · '+meta(f).review;
 const g=f.guidance;if(!g)return origin(f)+' · '+meta(f).review;
 const type=kindName[g.kind]||'条件分析';
 if(g.scenarioValue&&present(g.scenarioValue)&&g.kind!=='declared'&&present(f.value))return type+' · 试算按'+valueText(f);
 if(f.path.startsWith('measures.')&&g.kind==='uncovered')return '缺匹配依据 · 报价保留风险';
 return type+(g.kind==='inference'?' · 供试算':'');
}
function classPanel(d){
 const rows=arr(d.classificationCandidates);if(!rows.length)return '';
 return '<details class="draft-class"><summary>料件与成品的候选税号（'+rows.length+'）</summary>'+rows.map(r=>{
   const url=safeURL(r.url),role={product:'成品',import:'拟进口料件',possible:'可能使用的料件'}[r.role]||'归类候选';
   return '<article><small>'+esc(role)+'</small><b>'+esc(r.goods)+' · '+esc(r.code)+'</b><span>'+esc(r.label)+'</span><p>'+esc(r.reason)+'</p>'+(r.quotaAnswer?'<p>'+esc(r.quotaAnswer)+'</p>':'')+(url?'<a class="draft-source" href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">查看年度依据'+esc(r.page?' · 第 '+r.page+' 页':'')+' ↗</a>':'')+'</article>';
 }).join('')+'</details>';
}
function importedGoods(o){
 const rows=arr(o.orderDraft?.fields).filter(f=>f.path==='materials.+'&&f.status!=='pending'&&f.value?.kind==='import').map(f=>f.value.name);
 return [...new Set([...arr(o.materials).filter(m=>m.kind==='import').map(m=>m.name),...rows,
  ...arr(o.orderDraft?.classificationCandidates).filter(c=>c.role==='import').map(c=>c.goods)].filter(n=>typeof n==='string'&&n.trim()).map(n=>n.trim()))];
}
function origins(o){
 const facts=state(o).originFacts||o.orderDraft?.originFacts;
 return arr(facts).filter(x=>typeof x?.goods==='string'&&typeof x?.country==='string').slice(0,10);
}
function originPanel(o){
 const goods=importedGoods(o),known=origins(o),id=state(o).originGoods;
 const current=goods.includes(id)?id:goods[0]||'';
 const pre=known.find(x=>x.goods===current)?.country||'';
 const selector=goods.length>1?'<select name="goods">'+goods.map(n=>'<option '+(n===current?'selected':'')+'>'+esc(n)+'</option>').join('')+'</select>':goods.length?'<b>'+esc(current)+'</b><input name="goods" type="hidden" value="'+esc(current)+'">':'<input name="goods" required maxlength="75" placeholder="实际进口的料件名称">';
 return '<form class="draft-origin" data-originform><h3>按实际原产国复查措施</h3><div class="draft-origin-input"><label class="field"><span>进口料件</span>'+selector+'</label><label class="field"><span>实际原产国家或地区</span><input name="country" required maxlength="45" placeholder="以原产地资料为准" value="'+esc(pre)+'"></label></div><small>仅用于选中料件；采购地、发货港或“东南亚”不足以确定原产国。</small><button class="btn" type="submit" '+(jobs.has(o.id)?'disabled':'')+'>填入并更新本单分析</button><p role="status" data-origin-msg></p>'+(known.length?'<small>已给出的对应关系 · '+esc(known.map(x=>x.goods+' → '+x.country).join('，'))+'</small>':'')+'</form>';
}
function saveOrigin(form){
 const o=order(),goods=form.elements.goods.value.trim(),country=form.elements.country.value.trim(),label=form.querySelector('[data-origin-msg]');
 if(!goods||!country||country.length<2||country.length>45||/东南亚|中东|亚洲|欧洲|全球|未知|不清楚|不详|南美洲|多个国家|待确认|待核|发运|采购|港口|[，,、；;\/\\]/.test(country)){label.textContent='请按该料件的原产地资料填写一个具体国家或地区。';return;}
 const prior=origins(o).filter(x=>x.goods!==goods);
 if(prior.length>=10){label.textContent='本单一次可复查 10 个料件。';return;}
 state(o).originFacts=[...prior,{goods,country}];state(o).originGoods=goods;
 if(o.orderDraft)o.orderDraft.originFacts=state(o).originFacts.map(v=>({...v}));
 ctx.save(o);generate();
}
function scopeAlerts(o){
 const hits=arr(o.orderDraft?.evidenceConflicts);if(!hits.length)return '';
 return '<section class="draft-scope-alert"><h3>本票与适用公告需要对照</h3>'+hits.map((h,i)=>{
  const resolved=HainanCalc.isEvidenceResolved?.(o,h),u=safeURL(h.sourceUrl);
  return '<article><small>'+esc(resolved?'本批已有范围复核记录':h.carried?'保留上次未解决的公告':'本轮匹配到官方措施')+'</small><b>'+esc(h.title)+'</b><p>'+esc(h.reason)+'</p>'+(u?'<a href="'+esc(u)+'" target="_blank" rel="noopener noreferrer">对照公告原文 ↗</a>':'')+(resolved?'<p>复核依据 · '+esc(h.resolution.proof)+'；'+esc(h.resolution.note)+'</p>':'<p>本批享惠及零关税结论暂停，单独勾选“已排除”不足以解除。</p>')+
    '<details><summary>本批与公告范围不符，记录依据</summary><form data-scope-review="'+i+'"><label class="field"><span>本批实际税号</span><input name="hs" required pattern="[0-9]{8}([0-9]{2})?" maxlength="10" inputmode="numeric"></label><label class="field"><span>实际原产国家或地区</span><input name="origin" required minlength="2" maxlength="45"></label><label class="field"><span>本批凭证名称及位置</span><input name="proof" required minlength="3" maxlength="280"></label><label class="field"><span>本批哪项范围与公告不符</span><textarea name="note" required minlength="6" maxlength="500"></textarea></label><label class="check"><input name="confirmed" type="checkbox" required>已逐项核对本批归类、原产地、期间和公告原文</label><button class="btn" type="submit">保存本批范围复核</button><p data-scope-msg role="status"></p></form></details></article>';
 }).join('')+'</section>';
}
function saveScope(form){
 const o=order(),d=o.orderDraft,h=d?.evidenceConflicts?.[Number(form.dataset.scopeReview)],msg=form.querySelector('[data-scope-msg]');
 if(!h||!HainanCalc.evidenceStamp||!HainanCalc.isEvidenceResolved){msg.textContent='公告状态已变化，请刷新本单。';return;}
 const fields=form.elements,proof=fields.proof.value.trim(),note=fields.note.value.trim(),origin=fields.origin.value.trim(),hs=fields.hs.value.trim();
 const resolution={stamp:HainanCalc.evidenceStamp(o,h),hs,origin,proof,note,at:new Date().toISOString(),confirmed:fields.confirmed.checked,orderId:o.id};
 if(!HainanCalc.isEvidenceResolved(o,{...h,resolution})){msg.textContent='请按本批实际信息补齐税号、原产地、原始凭据和不适用理由。';return;}
 const updated=JSON.parse(JSON.stringify(o)),draft=updated.orderDraft,hit=draft.evidenceConflicts[Number(form.dataset.scopeReview)];
 hit.resolution=resolution;draft.revision++;(draft.audit??=[]).push({at:resolution.at,revision:draft.revision,action:'scope-review',fieldLabel:h.title,status:'本批范围已复核',proof,note,sourceUrl:h.sourceUrl,stamp:resolution.stamp});
 ctx.commit(updated);
}
function competingNotice(o,f){
 if(f.path!=='checks.exclusions'&&!f.path.startsWith('measures.'))return null;
 return arr(o.orderDraft?.evidenceConflicts).find(h=>(f.path==='checks.exclusions'||h.path===f.path)&&!HainanCalc.isEvidenceResolved?.(o,h));
}
function researchSummary(o){
 const d=o.orderDraft;if(!d)return '';
 const hits=arr(d.evidenceConflicts).filter(h=>!HainanCalc.isEvidenceResolved?.(o,h));
 const project=field(o,'checks.enterprise'),g=project?.guidance;
 const results=[];
 if(hits.length)results.push('<strong>影响本单报价</strong> '+esc(hits[0].title));
 for(const finding of arr(d.publicFindings)){
  const refs=arr(d.sources).filter(s=>arr(finding.sourceIds).includes(s.id)&&safeURL(s.url));
  if(!refs.length)continue;
  const source=refs[0];
  results.push('<strong>公开记录</strong> '+esc(finding.headline)+(finding.scope?' <small>'+esc(finding.scope)+'</small>':'')+' <a href="'+esc(safeURL(source.url))+'" target="_blank" rel="noopener noreferrer" title="'+esc(source.title)+'">查看原文 ↗</a>');
 }
 if(d.followupChecks>0 && arr(d.followupNames).length){
  results.push('<strong>进一步回查</strong> '+esc(d.followupNames.join('、'))+' · '+esc(String(d.followupChecks))+' 次检索，'+(d.followupDocs?'读到 '+esc(String(d.followupDocs))+' 份相关原文。':'本轮未取得相关原文。'));
 }
 if(g&&/第\s*\d+\s*项|[（(].{1,10}[）)]\s*\d+/.test(g.reason+' '+g.headline))results.push('<strong>产业目录候选</strong> '+esc(g.headline));
 const list=arr(d.classificationCandidates),groups=new Map();
 for(const c of list){if(c.role==='possible')continue;const key=c.goods;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(c);}
 const codes=[...groups.entries()].slice(0,2).map(([name,codes])=>name+' '+codes[0].code+(codes.length>1?' 等 '+codes.length+' 个候选':''));
 if(codes.length)results.push('<strong>已定位候选号列</strong> '+esc(codes.join('；')));
 return results.length?'<section class="draft-findings">'+results.map(r=>'<p>'+r+'</p>').join('')+'</section>':'';
}
function businessDecisions(o){
 const fs=arr(o.orderDraft?.fields).filter(f=>f.guidance);if(!fs.length)return '';
 const priority=f=>{const p=Number(f.guidance.priority);return Number.isFinite(p)&&p>0?p:10;};
 const choices=fs.filter(f=>!f.confirmation?.verified&&!(f.touched&&f.status==='chosen')&&f.guidance.question&&f.path!=='receipt'&&f.path!=='checks.exclusions'&&!f.path.startsWith('measures.')).sort((a,b)=>priority(a)-priority(b));
 const facets=fs.filter(f=>f.path.startsWith('measures.')),main=choices.slice(0,3);
 if(!main.length&&!facets.length)return '';
 return '<section class="draft-decisions"><h3>这笔订单先确认什么</h3>'+main.map(f=>'<button type="button" class="decision-link" data-djump="'+esc(f.id)+'"><span><small>'+esc(f.label)+'</small><b>'+esc(f.guidance.question)+'</b></span><i aria-hidden="true">→</i></button>').join('')+(facets.length?'<button type="button" class="decision-link" data-djump="checks.exclusions"><span><small>进口料件与成品</small><b>查看四类贸易措施的查表范围和缺口</b></span><i aria-hidden="true">→</i></button>':'')+classPanel(o.orderDraft)+originPanel(o)+'</section>';
}
function liveValue(o,path){return String(path||'').split('.').reduce((v,k)=>v?.[k],o);}
function scrub(text,o,{question=false}={}){
 let s=String(text||'').normalize('NFKC');
 s=s.replace(/(?:运费|物流费|加工费|采购成本|材料成本|其他费用|报价|客户底价|成交价)\s*(?:改为|改到|改成|调到|换成|更新为|定为|报了|报|约为|为|是|[:：=])?\s*[-+]?\d[\d,.]*(?:\s*[万千亿])?(?:元|块)?/g,'');
 const secrets=[o.receiptProof,o.constraint,...arr(o.materials).flatMap(m=>[m.proof,m.batch])].filter(v=>typeof v==='string'&&v.trim().length>=3);
 for(const k of secrets)s=s.split(k.trim()).join('');
 s=s.replace(/(?:运费|物流费|加工费|预算|报价|采购价|成本|货值|花了|支付)[^，。！？；\n]{0,8}[零〇一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟点]+(?:元|块钱|圆整)|[零〇一二两三四五六七八九十壹贰叁肆伍陆柒捌玖拾点]+[百千万亿佰仟][零〇一二两三四五六七八九十百千万壹贰叁肆伍陆柒捌玖拾佰仟点]*(?:元|块钱|圆整)/g,'');
 return root.HainanContactPrivacy.redact(s)
 .replace(/[\w.+-]+@[\w.-]+\.[\w-]+|\b1[3-9]\d{9}\b/g,'')
 .replace(/(?:人民币|美金|美元|欧元|CNY|RMB|USD|EUR|[￥¥$€£])\s*[-+]?\d[\d,.，]*\s*(?:万|亿|千|百)?(?:元|块|美元|美金)?/gi,'')
 .replace(/[-+]?\d[\d,.，]*\s*(?:亿|万|千|百)?\s*(?:美元|人民币|元钱|块钱|欧元|美金|元|块)/g,'')
 .replace(/[-+]?\d[\d,.]*\s*(?:亿|万|千)\s*(?=[，,；;。\s]|$)/g,'')
 .replace(/(?:报价|售价|单价|采购价|成本|运费|利润|货值|金额|内销价|税率|交付数量|数量)\s*[：:=]?\s*(?:为|是|约)?\s*\d[\d,.万千%％]*/g,'')
 .replace(/\d[\d,]*(?:\.\d+)?\s*(?:万件|万套|件|套|箱|吨|公斤|千克|台)/g,'')
 .replace(/(?:整批内销价|内销价|料件金额|采购价|总价|数量|运费|成本|报价)\s*(?=[，,；;。]|$)/g,word=>question?word:'')
 .replace(/[，,；;。\s]{2,}/g,'，').replace(/^[，,；;。\s]+|[，,；;。\s]+$/g,'').trim();
}
function payload(o){
 const x=state(o),newExample=o.demo&&!o.orderDraft&&String(x.text||'').trim(),unclassified=x.text||'',base=newExample?{}:o;
 return {company:x.shareCompany!==false?scrub(base.company||base.orderDraft?.subject?.company,o).slice(0,90):'',product:scrub(base.product||base.orderDraft?.subject?.product,o).slice(0,100),spec:scrub(base.publicSpec,o).slice(0,200),scenario:scrub(unclassified||base.orderDraft?.subject?.scenario||base.publicQuestion||base.question||'',o).slice(0,600),destination:x.shareDestination?scrub(base.destination,o).slice(0,90):'',...(/^\d{4}-\d{2}-\d{2}$/.test(base.businessDate||'')?{businessDate:base.businessDate}:{}),...(origins(base).length?{originFacts:origins(base)}:{})};
}
function packetText(p){return [['企业',p.company],['产品',p.product],['公开规格',p.spec],['业务说明',p.scenario],['目的地',p.destination],['业务日期',p.businessDate],['料件对应的原产国',arr(p.originFacts).map(x=>x.goods+' → '+x.country).join('，')]].filter(([,v])=>v).map(([k,v])=>k+' · '+v).join('\n')||'填写可公开的产品、企业或业务描述后，在这里预览发送内容。';}
function priorPublicPacket(o){
 const d=o.orderDraft,s=d.subject||{},saved=d.publicInput||{},x=state(o);
 const originallyImported=arr(d.fields).filter(f=>f.path==='materials.+').flatMap(f=>arr(f.options))
  .filter(v=>v.origin==='input'&&v.quote&&v.value?.kind==='import').map(v=>scrub(v.value.name,o)).filter(Boolean);
 const originalFlow=arr(field(o,'flow')?.options).find(v=>v.origin==='input'&&v.quote);
 const route=flow[HainanOrderDraft.flow(originalFlow?.value)]||'';
 const description=[...new Set(originallyImported)].map(name=>'进口'+name).concat(route&&route!==flow.unknown?[route]:[]).join('，');
 const packet={company:x.shareCompany===false?'':scrub(saved.company??s.company,o).slice(0,90),product:scrub(saved.product??s.product,o).slice(0,100),spec:scrub(saved.spec??s.spec,o).slice(0,200),
  scenario:scrub(x.shareCompany!==false&&saved.scenario?saved.scenario:description,o).slice(0,600),destination:''};
 const date=o.businessDate||saved.businessDate||arr(d.evidenceConflicts).find(h=>h.businessDate)?.businessDate;
 if(/^\d{4}-\d{2}-\d{2}$/.test(date||''))packet.businessDate=date;
 const origins=arr(d.originFacts);if(origins.length)packet.originFacts=origins.map(({goods,country})=>({goods,country}));
 return packet;
}
function needsResearch(o){
 const d=o.orderDraft;
 if(!d||d.researchRevision===researchRevision)return false;
 if(!['1.5.1','1.6.1'].includes(d.researchRevision))return true;
 const intent=HainanGuide.screenTrade(d.publicInput?.scenario||'',d.tradeIntent);
 if(intent.basis==='planned'&&intent.flow!=='unknown'&&!d.tradeIntent?.basis)return true;
 if(d.researchRevision==='1.6.1')return false;
 const productField=field(o,'product');
 return !o.product&&!d.subject?.product&&!productField?.touched&&!productField?.confirmation?.verified&&
  o.draftComposer?.shareCompany!==false&&Boolean(d.publicInput?.scenario?.trim());
}
function upgradeOnOpen(o){
 if(visitedOrders.has(o.id))return;
 visitedOrders.add(o.id);
 const d=o.orderDraft,x=state(o);
 if(!needsResearch(o)||o.demo||jobs.has(o.id))return;
 const ticket=researchRevision+'/'+d.id;
 if(x.publicRecheck===ticket)return;
 const packet=priorPublicPacket(o);
 if(![packet.product,packet.company,packet.spec,packet.scenario].some(v=>v.length>=2))return;
 x.publicRecheck=ticket;ctx.save(o);generate(packet);
}
function updateSavedDraft(){
 generate(priorPublicPacket(order()));
}
function address(o){const x=state(o);return JSON.stringify([o.id,o.product,o.company,o.spec,o.destination,o.businessDate,o.quantity,o.sale,o.materials,o.noDomestic,o.checks,o.measures,o.receipt,o.receiptProof,o.publicSpec,o.publicQuestion,origins(o),x.text||'',x.shareCompany!==false,!!x.shareDestination,o.orderDraft?.revision??0]);}
function oldInquiry(o){const r=arr(o.inquiryRecords).filter(z=>z.product===o.product).at(-1);return r?'<div class="draft-known"><b>本单最近询单</b><span>'+esc(r.question||r.product)+'</span><button class="textbtn" type="button" data-nav="ai">查看记录</button></div>':'';}
function sendBox(o){
 const x=state(o),pending=jobs.has(o.id);
 return '<section class="draft-compose '+(o.orderDraft?'draft-compact':'')+'"><label class="field"><span>用一句话描述这笔业务</span><textarea rows="3" maxlength="3200" data-dtext placeholder="例如：我想进口可可原料，在海南生产巧克力卖往内地，这批货能免进口关税吗？">'+esc(x.text||'')+'</textarea></label><div class="draft-compose-actions"><button type="button" class="btn primary" data-da="generate" '+(pending?'disabled':'')+'>'+ctx.ico('spark')+(pending?'正在形成整单草稿…':o.orderDraft?'按当前描述重新查询':'查询这笔业务')+'</button><small>'+(o.demo?'会按新描述另开一笔测算，价格和资格需要重新填写。':'发送公开企业名、产品及业务描述，可在下方调整。')+'</small></div><details class="draft-privacy"><summary>查看发出的公开信息</summary><p class="hint">仅发送公开摘要。报价、凭证与合同编号在本机处理。主动写在描述里的企业名称可用于调查。</p>'+(o.company?'<label class="check"><input type="checkbox" data-dshare="shareCompany" '+(x.shareCompany!==false?'checked':'')+'>附上现有企业名称</label>':'')+(o.destination?'<label class="check"><input type="checkbox" data-dshare="shareDestination" '+(x.shareDestination?'checked':'')+'>附上现有交付目的地</label>':'')+'<pre data-dpacket>'+esc(packetText(payload(o)))+'</pre></details>'+(x.notice?'<p class="draft-note" role="status">'+esc(x.notice)+'</p>':'')+'</section>';
}
function importReference(o, place, island) {
 const year=Number(String(o.businessDate||'').slice(0,4))||new Date().getFullYear();
 const candidates=arr(o.orderDraft?.classificationCandidates).filter(c=>c.role==='import');
 const usable=r=>['verified','historical'].includes(r.referenceStatus)&&Number(r.year)===year&&typeof r.percent==='number'&&Number.isFinite(r.percent)&&r.percent>=0&&safeURL(r.sourceUrl)&&(!r.ex||String(r.scope||'').trim());
 for(const c of candidates){
  const rates=arr(c.provisionalRates).filter(usable);if(!rates.length)continue;
  const [r,...other]=rates,amount=HainanGuide.dutyExposure({mode:'rate',value:100000,rate:r.percent});
  if(amount===null)continue;
  const amt=fmt(amount)+' 元',code=esc(c.code);
  const scope=esc(r.scope||c.label);
  const extra=island?'申请、追溯及办理等新增费用':'运输、加工等费用合计比'+esc(place)+'多花的钱';
  const threshold=amount===0?'这一档的基础关税本来就是 0 元，单靠免这项税没有降本空间。':'如果整批只有这部分可免关税，'+extra+'达到 '+amt+'，这项节税就被抵消；超过这个数，同样的客户订单就会更贵。';
  const others=other.length?'<details><summary>同号列的其他适用范围（'+other.length+'）</summary>'+other.map(v=>'<p>'+esc(v.scope||c.label)+' · '+fmt(v.percent)+'% <a target="_blank" rel="noopener noreferrer" href="'+esc(safeURL(v.sourceUrl))+'">原表 ↗</a></p>').join('')+'</details>':'';
  return '<div class="duty-reference" data-duty-reference><small>按 10 万元进口料件举例 · '+year+' 年'+(r.referenceStatus==='historical'?'归档参考':'税率原表')+'</small><p>假设其中的'+scope+'归入 <strong>'+code+'</strong>，现行进口适用 '+fmt(r.percent)+'%，每 10 万元完税价格对应 <strong>'+amt+'基础关税</strong>。</p><p>'+threshold+'</p><p>实际归类、原产国、协定税率与加征或排除措施须逐项核对。'+(r.ex?'本条另有限定用途或规格。':'')+'</p><a href="'+esc(safeURL(r.sourceUrl))+'" target="_blank" rel="noopener noreferrer">查看税率原表 ↗</a>'+others+'</div>';
 }
 const candidate=candidates.find(c=>safeURL(c.url));
 return candidate?'<div class="duty-reference" data-duty-reference><small>拟进口料件的候选税号</small><strong>'+esc(candidate.code)+' · '+esc(candidate.label)+'</strong><p>'+esc(candidate.reason||'须核对品名、规格、用途与真实原产国，才能确定适用税率。')+'</p><a href="'+esc(safeURL(candidate.url))+'" target="_blank" rel="noopener noreferrer">查看税则依据 ↗</a></div>':'';
}
function dutyResult(o,blocked){
 const entry=o.draftComposer?.dutyTrial||{},amount=HainanGuide.dutyExposure(entry);
 if(entry.quotePending)return '本批报价明细已更改，请先核对缺项并重新合计。';
 if(blocked)return '按当前条件，暂不能计入这项免税节省。';
 if(entry.mode==='lines'&&amount===null)return '请在询单中补齐每项进口料件金额和试算税率，再核对合计。';
 if(amount===null)return entry.mode==='rate'?'填同税率料件的完税价格和已核对的从价税率，即可看到金额。':'填同数量、同零件可比订单的实缴进口关税，即可看到金额。';
 return '若这部分基础进口关税可全部免征，最多可少缴进口关税 '+fmt(amount)+' 元，也就最多能抵消 '+fmt(amount)+' 元额外成本。';
}
function savingLine(net,base){
 if(!Number.isFinite(net))return '';
 const cost=net===0?'整批成本持平':'整批'+(net>0?'净省 ':'多花 ')+fmt(Math.abs(net))+' 元';
 if(!(base>0))return cost;
 return cost+(net===0?'（成本变化 0%）':'（较现行成本'+(net>0?'下降 ':'上升 ')+fmt(Math.abs(net)/base*100)+'%）');
}
function caseOutcomes(o,blocked,t=o.draftComposer?.dutyTrial||{}){
 if(t.quotePending)return '<p class="trial-warning">本批报价明细有待核对，整批关税及成本差待算。</p>';
 if(!['estimate','paid','value','rate','extra','base'].some(k=>present(t[k])))return '';
 const q=HainanGuide.compareDutyTrial(blocked?{...t,mode:'paid',paid:''}:t);
 if(q.error)return '<p class="trial-warning" role="status">'+esc(q.error)+'</p>';
 const card=(label,value)=>'<div><small>'+esc(label)+'</small><strong>'+esc(value)+'</strong></div>';
 const extra=q.extra,duty=q.duty;
 if(blocked){
  return '<p class="trial-warning">按当前判断，这项免税额暂按 0 元列入报价。'+(extra!==null?'若两地实际关税相同，'+esc(savingLine(-extra,q.base))+'。':'')+'</p>';
 }
 if(extra===null){
  return duty===null?'':'<p>如果这部分关税可全免，最多能抵消 '+fmt(duty)+' 元新增成本。海南与现行方案的费用差额还未知。</p>';
 }
 const eligible=duty===null?'关税金额尚缺，净差额待算':savingLine(q.net,q.base);
 const alternative=savingLine(-extra,q.base);
 const threshold=extra>0?'实际少缴 '+fmt(extra)+' 元关税才持平；超过这个数，海南做这批货才更省。':extra===0?'两地其他费用相同，每少缴 1 元关税，整批就省 1 元。':'海南其他费用已少 '+fmt(-extra)+' 元；即使两地关税相同，也能省这笔费用。';
 return '<section class="case-compare"><h4>同一批货，两种结果</h4><div class="case-pair">'+card('若这部分基础关税全免',eligible)+card('若没有减免且两地关税相同',alternative)+'</div><p>'+threshold+'</p><small>按你输入的同批费用差额，客户售价、数量和交付条件相同。</small></section>';
}
function fullCost(o,blocked,r){
 if(!['island','mainland'].includes(o.route?.compareMode)||blocked)return '';
 const known=Number.isFinite(r.costSaving);
 const result=known?r:r.scenarios?.ifEligible;
 if(!Number.isFinite(result?.costSaving))return '';
 const current=r.scenarios?.asIs,ifEligible=r.scenarios?.ifEligible;
 const line=x=>savingLine(x.costSaving,x.baseCost);
 let detail='<p>现行方案整批 '+fmt(result.baseCost)+' 元，海南方案整批 '+fmt(result.hCost)+' 元。按相同交付数量和成交条件比较。</p>';
 if(!known&&Number.isFinite(current?.costSaving))detail+='<p>采用你为海南方案填写的关税，'+esc(line(current))+'。</p>';
 else if(known&&Number.isFinite(ifEligible?.costSaving)&&ifEligible.costSaving!==result.costSaving)detail+='<p>若本批符合免税条件，'+esc(line(ifEligible))+'。</p>';
 return '<section class="duty-form"><h4>'+ (known?'按已填费用估算':'若本批符合免税条件，按这笔业务的费用估算')+'</h4><p data-order-saving>'+esc(line(result))+'。</p>'+detail+'<button type="button" class="textbtn" data-nav="routes">查看整批成本明细 →</button></section>';
}
function deskDutySummary(o,calc){
 const lines=calc.tax.lines.filter(row=>row.kind==='import');
 if(lines.length<2||o.route?.compareMode==='island')return '';
 // 旧试算可能仍是首项税率，或仅有原合计行的子项。只读本单专业台已经逐项核算的结果。
 const saved=o.draftComposer?.dutyTrial||{},duty=calc.route.baseDuty;
 const start='<div class="case-results" data-case-outcomes data-order-saving>';
 if(saved.quotePending||o.route?.useRates!==true||!Number.isFinite(duty)||
    lines.some(row=>!Number.isFinite(row.amount)||!Number.isFinite(row.duty))){
  return start+'<p class="trial-warning">本批分项税额待核，整批成本差额待算。请在专业台核对每项进口料件的计税金额、计税方式与税率。</p></div>';
 }
 const trial={mode:'lines',estimate:String(duty),extra:saved.extra,base:saved.base};
 return start+'<p data-duty-result>按专业台逐项试算，基础进口关税合计 '+fmt(duty)+' 元。企业填报，实际税额待核。</p>'+
   caseOutcomes(o,false,trial)+'</div>';
}
function dutyForm(o,blocked,keepOpen=false,calc=HainanCalc.calculate(o)){
 if(o.cumulative?.enabled)return '<div class="case-results" data-case-outcomes data-order-saving><p class="trial-warning">本批按上下游累计试算。请分企业核对进口税款和实际成本，整条链的收益待核。</p></div>';
 const full=fullCost(o,blocked,calc.route);if(full)return full;
 const summary=!blocked&&deskDutySummary(o,calc);if(summary)return summary;
 const t=o.draftComposer?.dutyTrial||{},rate=t.mode==='rate',lines=t.mode==='lines';
 const itemList=lines?'<div class="duty-reference" data-duty-lines><strong>按各料件估算基础进口关税</strong>'+ (Array.isArray(t.rows)?t.rows:[]).map((row,i)=>'<p>'+esc(row.name||'料件 '+(i+1))+' · '+(row.amount==null?'待补金额':fmt(row.amount)+' 元')+' × '+(row.rate==null?'待补税率':esc(row.rate)+'%')+' · '+(row.duty==null?'税额待算':fmt(row.duty)+' 元')+' · '+esc(row.basis?'企业提供，待核对：'+row.basis:'企业试算假设，待核对')+'</p>').join('')+'</div>':'';
 const result='<div class="case-results" data-case-outcomes data-order-saving aria-live="polite">'+caseOutcomes(o,blocked)+'</div>';
 const input=(key,label)=>'<label class="field"><span>'+esc(label)+'</span><input data-duty-field="'+key+'" type="text" inputmode="'+(key==='extra'?'text':'decimal')+'" maxlength="22" autocomplete="off" placeholder="不知道可留空" value="'+esc(t[key]??'')+'"></label>';
 if(blocked)return result+'<details class="duty-form" data-optional-trial data-blocked="yes"'+(keepOpen?' open':'')+'><summary>核对按应税交付的成本（选填）</summary><div class="duty-inputs">'+input('extra','关税以外，海南相对现行方案多花多少？少花填负数（元）')+input('base','现行整批成本（元，选填）')+'</div><button type="button" class="textbtn" data-nav="routes">按实际税额比较整批成本 →</button></details>';
 return result+'<details class="duty-form" data-optional-trial'+(keepOpen?' open':'')+'><summary>用自己的订单金额复算（选填）</summary><label class="field"><span>你手里有哪种数据？</span><select data-duty-mode><option value="paid" '+(!rate&&!lines?'selected':'')+'>上次进口相同料件的税单</option><option value="rate" '+(rate?'selected':'')+'>这些料件的完税价格和适用税率</option>'+ (Array.isArray(t.rows)?'<option value="lines" '+(lines?'selected':'')+'>各料件分别计税（试算）</option>':'')+'</select></label><div class="duty-inputs">'+(lines?itemList:rate?input('value','这部分料件的完税价格（元）')+input('rate','已核对的适用税率（%）'):input('paid','同样一批料件，上次实际交了多少基础进口关税？（元）'))+'</div>'+
 '<p class="duty-result" data-duty-result aria-live="polite">'+esc(dutyResult(o,blocked))+'</p><div class="duty-inputs">'+input('extra','关税以外，在海南做这批货要多花多少？少花填负数（元）')+input('base','现在做完这批货并交给客户，一共花多少钱？含关税（元）')+'</div><p class="duty-foot">只填同一批货。价格和税单金额保存在本机。</p><button type="button" class="textbtn" data-nav="routes">比较整批综合成本 →</button></details>';
}
function editBusinessAnswer(ev,o,save){
 const el=ev.target,box=el.closest('.duty-form');
 if(!box||(!el.hasAttribute('data-duty-field')&&!el.hasAttribute('data-duty-mode')))return false;
 const t=state(o).dutyTrial??={};
 if(el.hasAttribute('data-duty-mode')){
  if(ev.type!=='change')return true;
  t.mode=el.value==='lines'&&Array.isArray(t.rows)?'lines':el.value==='rate'?'rate':'paid';save(o);
  const parent=box.parentElement;parent.querySelector('[data-case-outcomes]')?.remove();box.outerHTML=dutyForm(o,false,true);parent.querySelector('[data-duty-field]')?.focus({preventScroll:true});return true;
 }
 if(ev.type!=='input')return true;
 const field=el.dataset.dutyField;
 if(!['rate','paid','value','extra','base'].includes(field))return false;
 t[field]=el.value;save(o);
 const msg=box.querySelector('[data-duty-result]');if(msg)msg.textContent=dutyResult(o,false);
 const panel=box.parentElement.querySelector('[data-case-outcomes]');if(panel)panel.innerHTML=caseOutcomes(o,box.dataset.blocked==='yes');
 return true;
}
function businessActions(o,intent,d,blocked,flowValue){
 if(['export','island','transit'].includes(flowValue))return '';
 const product=d?.subject?.product||intent.product||o.product||'拟内销成品';
 const island=o.route?.compareMode==='island',place=island?'海南现行方案':(intent.currentLocation||'现有工厂');
 const process=intent.processQuote||'拟放在海南的工序';
 const step=blocked?'先复核上面指出的阻碍，在改变实际工序或取得对应凭证后重新测算。':'把“'+process+'”展开为操作步骤，列出进口料件、境内采购料件及同批内销成交价，用现有售价测能否达到 30%。';
 return '<section class="business-actions" data-business-actions><h4>从最近一票'+esc(product)+'开始</h4><ol><li><strong>找关务拿税单。</strong>用可比批次进口报关单和海关缴款书，按进口品项核对税号、原产国、完税价格及基础进口关税，单列加征税。采购地本身不能确定原产国。</li><li><strong>'+ (island?'找财务核申请成本。':'找海南工厂和货代拿一批报价。')+'</strong>'+esc(island?'同一海南订单，统计申请享惠增加的账册、申报等每批费用，再与可减关税比较。':'拿同一型号、数量、交期，请海南工厂报加工费，请货代报送到同一客户的运费及装卸费，和'+place+'的同批费用相减。')+'</li><li><strong>找生产负责人核工艺。</strong>'+esc(step)+'</li></ol></section>';
}
function projectScreen(d, islandMode){
 const entries=arr(d?.projectScreens).filter(s=>{
  const link=safeURL(s?.url);
  return link&&/\.gov\.cn$/i.test(new URL(link).hostname)&&['verified','historical'].includes(s.status)
    &&['restricted','encouraged'].includes(s.kind)&&s.match==='candidate'&&s.text;
 }).sort((a,b)=>Number(b.kind==='restricted')-Number(a.kind==='restricted'));
 if(!entries.length)return '';
 const first=entries[0],restricted=first.kind==='restricted';
 const title=restricted?(islandMode?'先核对现有项目归属和拟扩产范围':'先核对拟建项目能否在海南落地'):'把产品规格与鼓励类条目逐项对照';
 const term=first.term||d?.subject?.product||'产品';
 const check=first.check||first.question||(/阀门/.test(first.text)&&/兆帕|碳钢/.test(first.text)
   ?'先拿拟产型号的规格书，核对阀体材质、公称压力、用途，以及是否属于通用阀门。'
   :'先按'+term+'的实际工艺、用途、规格和生产规模核对目录所列条件。');
 const excerpt=s=>'<p><strong>'+esc(s.kind==='restricted'?'限制类线索':'鼓励类线索')+'</strong> · '+esc(s.text)+' <a target="_blank" rel="noopener noreferrer" href="'+esc(safeURL(s.url))+'">'+esc(s.section||'目录原文')+'，第 '+esc(s.page)+' 页 ↗</a></p>';
 const gate=islandMode?'如现有项目确属限制类，技术改造、扩产及本票享惠资格分别核对。':'如果拟建项目确属这个限制类条目，按该目录禁止新建。先拿产品和工艺清单向属地项目主管部门核对，确认可落地后再算减税。';
 return '<section class="project-screen" data-project-screen><h4>'+esc(title)+'</h4>'+excerpt(first)+'<p>'+esc(check)+' '+(restricted?gate+' <a href="https://www.ndrc.gov.cn/xxgk/jd/jd/202312/t20231229_1363020.html" target="_blank" rel="noopener noreferrer">发改委对限制类项目的说明 ↗</a>':'符合该条目参数时，可向项目主管部门核对项目认定和本次办理范围。')+'</p>'+
  (entries.length>1?'<details><summary>其他产品规格可能对应的目录条目（'+(entries.length-1)+'）</summary>'+entries.slice(1).map(excerpt).join('')+'</details>':'')+
  '<small>全国目录给出项目筛查线索，需按产品、投资主体和拟建内容确认。外资项目另核适用目录；享惠还须满足本票条件。'+(first.status==='historical'?' 当前显示归档目录，办理前复核有效版本。':'')+'</small></section>';
}
function linked(label,url){
 const link=safeURL(url);
 return link?' <a href="'+esc(link)+'" target="_blank" rel="noopener noreferrer">'+esc(label)+' ↗</a>':'';
}
function decisionEvidence(o,d,pr,intent,real,blocked,flowValue){
 const research=d?.productionDecision||{},product=research.product||d?.subject?.product||intent.product||o.product||'这批货';
 const example=research.industryExample,finished=research.finishedGoods;
 const raw=arr(research.materials).filter(m=>m.origin==='user').map(m=>m.name);
 const candidate=arr(d?.classificationCandidates).find(c=>c.role==='import');
 const scenario=d?.publicInput?.scenario||o.draftComposer?.lastPublicScenario||'';
 const draftImports=d?arr(d.fields).filter(f=>f.path==='materials.+'&&f.value?.kind==='import').map(f=>f.value.name).filter(n=>typeof n==='string'&&n.length>1&&scenario.includes(n)):[];
 const stated=raw.length?raw:draftImports;
 const imported=stated.length?stated.join('、'):candidate?.goods;
 const terms=arr(research.inputHeadings).filter(h=>h.code&&safeURL(h.url));
 const process=research.processQuote||intent.processQuote;
 const operations=arr(research.operations).filter(op=>op.origin==='user').map(op=>op.name).slice(0,4);
 const legal=linked('核对政策原文',research.legal?.url||HainanCalc.sources?.[0]?.url);
 const lines=[];
 if(['island','export','transit'].includes(flowValue)){
  const reason=flowValue==='transit'?'这条路线只有转运，缺少岛内加工。':flowValue==='island'?HainanCalc.islandPolicy(o.businessDate||o.bizDate).detail:'货物从海南销往境外，按出口路线办理。';
  return '<section class="decision-evidence" data-decision-evidence><p>'+esc(reason)+(flowValue==='island'?linked('查看岛内销售通知',HainanCalc.sources.find(s=>s.id==='H6').url):legal)+'</p></section>';
 }
 if(flowValue!=='mainland'){
  return '<section class="decision-evidence" data-decision-evidence><p>先确认'+esc(product)+'在哪里加工、卖到哪里。海南加工后卖往内地与岛内销售，分别按本次交付地点和日期核对。'+legal+'</p></section>';
 }
 const hd='<h4>这票'+esc(product)+'，依据是什么？</h4>';
 if(blocked){
  const orderChecks=o.checks||{},draftChecks=pr?.scenarioOrder?.checks||{};
  const first=arr(d?.evidenceConflicts).find(c=>!HainanCalc.isEvidenceResolved?.(o,c));
  const negativeKeys=Object.entries(HainanOrderDraft.assessmentLabels).filter(([k])=>k.startsWith('checks.')&&[orderChecks[k.slice(7)],draftChecks[k.slice(7)]].includes('no'));
  const reason=real.conflicts?.[0]||pr?.tax?.conflicts?.[0]||(first?first.title:
   orderChecks.importRegime==='domesticOnly'?'按企业选择，这批全部为境内正常流通的料件，没有需要通过这项政策免掉的进口关税。':
   research.processSignal==='minor-only'&&research.processQuote?'你描述的工序是“'+research.processQuote+'”。仅做这类微小处理，本批须按应税方案估价。':
   orderChecks.process==='no'||research.processSignal==='minor-only'||draftChecks.process==='no'?'本单描述或已选条件只有微小加工，需按应税交付准备。':
   negativeKeys.length?'本批有不满足的条件：'+negativeKeys.map(([,v])=>v).join('、')+'。':
   real.pass===false?'按本票价格核算，加工增值率'+HainanCalc.formatValueAddedRate(real.rate,real.pass,true)+'。':
   pr?.tax?.pass===false?'按草稿价格试算，加工增值率'+HainanCalc.formatValueAddedRate(pr.tax.rate,pr.tax.pass,true)+'。':
   real.incompatible?.[0]||pr?.tax?.incompatible?.[0]||real.conflicts?.[0]||pr?.tax?.conflicts?.[0]||'当前办理条件或政策依据仍有冲突，本次按不计入免税优惠报价。');
  const next=orderChecks.importRegime==='domesticOnly'?'仅在实际改用符合条件的保税或零关税进口料件后，才有必要重新测这项优惠。':research.processSignal==='minor-only'||orderChecks.process==='no'?'如考虑把实际制造工序移到海南，可另建一个拟议方案，按新工序、用料和同一成交价重算。':'先核对上述条件对应的本票记录，再决定是否比较享惠方案。';
  return '<section class="decision-evidence" data-decision-evidence>'+hd+'<p>'+esc(reason)+'</p><p>'+esc(next)+legal+'</p></section>';
 }
 const regime=o.checks?.importRegime;
 if(stated.length||candidate||regime==='zero'||regime==='bonded'){
  const goods=imported||'本批原料';
  lines.push('<p><strong>先看料件。</strong> '+esc(goods)+'如果按零关税或保税方式进岛，可以继续评估；已在国内流通并完税的料件，通常没有这笔进口关税可再省。'+(candidate?linked('候选税号 '+candidate.code,candidate.url):'')+'</p>');
 }else{
  lines.push('<p><strong>先看料件。</strong> 如果'+esc(product)+'全部用境内已完税料件生产，这项优惠带来的新增节税为 0 元。有零关税或保税进口料件时，再核它们原来应付的关税。</p>');
 }
 const processText=operations.length?operations.join('、'):process;
 const planned=processText?'你提到“'+esc(processText)+'”。':'';
 const caseWork=example&&example.url&&example.detail?'同业实例：'+esc(String(example.detail).replace(/[。；;\s]+$/,''))+'。'+linked('同业项目原文',example.url)+' 这份资料只能作为可能工序的参照。':'把'+esc(imported||'原料')+'制成'+esc(product)+'的实际步骤，可用生产工单核对。';
 lines.push('<p><strong>再看海南实际做什么。</strong> '+planned+caseWork+' 如果只做换包装、贴标签等微小处理，这条优惠不适用。若在岛内实际制造成品，再按备案、工艺及增值率判断。'+legal+'</p>');
 const currentRate=Number.isFinite(real.rate)?real.rate:null,draftRate=Number.isFinite(pr?.rate)?pr.rate:null;
 const range=Array.isArray(pr?.range)&&pr.range.length===2&&pr.range.every(Number.isFinite)?pr.range:null;
 const ratio=currentRate!==null?'本票已录金额算得 '+HainanCalc.formatValueAddedRate(currentRate,real.pass,true)+'，'+(real.pass?'达到':'低于')+' 30% 门槛。':
  range?'草稿估值对应 '+HainanCalc.formatValueAddedRate(range[0],undefined,true)+' 到 '+HainanCalc.formatValueAddedRate(range[1],undefined,true)+'；须核对实际成交价和用料。':
  draftRate!==null?'用草稿假设算得 '+HainanCalc.formatValueAddedRate(draftRate,pr?.tax?.pass,true)+'，还需用实际成交价和用料复核。':
  Number.isFinite(pr?.maxMaterial)?'按现有内销价，计入的料件合计最多 '+fmt(pr.maxMaterial)+' 元才可能达标。':
  Number.isFinite(pr?.targetSale)?'按当前料件，现有订单成交价须达到 '+fmt(pr.targetSale)+' 元。':
  '当前缺少可用于核算的本批金额。用同批内销成交价和计入的料件价格核算是否达到 30%。';
 const subject=d?.subject?.company||o.company;
 const formal=real.receiptRecorded?'已保存这批货的办理回执。':o.checks?.filing==='yes'?'企业自述已备案，仍需核对所覆盖的成品与料件。':'还要核对'+(subject?esc(subject):'海南生产主体')+'的鼓励类项目与本批备案范围。';
 lines.push('<p><strong>本单达标情况。</strong> '+esc(ratio)+' '+formal+'</p>');
 if(terms.length||finished?.code){
  lines.push('<details class="decision-references"><summary>核对原料和成品的候选税目</summary>'+
   terms.map(h=>'<p>原料候选 · '+esc(h.label)+' '+linked(h.code+' 原表',h.url)+'</p>').join('')+
   (finished?.code?'<p>成品候选 · '+esc(finished.label||product)+' '+linked(finished.code+' 原表',finished.url)+'</p>':'')+
   '<small>按实际进口料件的规格和原产地核税。成品税号不能直接作为原料税率。</small></details>');
 }
 const finding=arr(d?.publicFindings).find(x=>x.headline&&arr(d?.sources).some(s=>arr(x.sourceIds).includes(s.id)&&safeURL(s.url)));
 if(finding){
  const s=d.sources.find(s=>arr(finding.sourceIds).includes(s.id)&&safeURL(s.url));
  lines.push('<details class="decision-references"><summary>本次检索到的相关公开记录</summary><p>'+esc(finding.headline)+' '+esc(finding.scope||'需确认与本票的对应关系。')+linked('查看资料',s.url)+'</p></details>');
 }
 return '<section class="decision-evidence" data-decision-evidence>'+hd+lines.join('')+'</section>';
}
function businessAnswer(o,ruleEvidence=null){return verdict(o,ruleEvidence,true);}
function currentIntent(o){
 const d=o.orderDraft,x=o.draftComposer||{},scenario=x.lastPublicScenario||d?.publicInput?.scenario||x.text||'';
 const stored=d&&(!x.lastPublicScenario||x.lastPublicScenario===d.publicInput?.scenario)?d.tradeIntent:null;
 return HainanGuide.screenTrade(scenario,stored);
}
function verdict(o,ruleEvidence=null,home=false){
 const original=o.orderDraft;
 const lastScenario=o.draftComposer?.lastPublicScenario;
 const pendingChange=Boolean(original&&lastScenario&&original.publicInput?.scenario!==lastScenario);
 const calc=HainanCalc.calculate(o),real=calc.tax,proof=HainanGuide.assessment(o),d=pendingChange?null:original,pr=d?HainanOrderDraft.preview(o):null;
 const estimate=pr?(Array.isArray(pr.range)?pr.range.map(n=>HainanCalc.formatValueAddedRate(n,undefined,true)).join(' ～ '):pr.rate==null?(pr.maxMaterial!=null?'已反算料件上限':pr.targetSale!=null?'待录入客户成交价':pr.notes.some(n=>n.includes('每 100 元'))?'每 100 元料件需售 130 元':'按本批特殊计价口径核算'):HainanCalc.formatValueAddedRate(pr.rate,pr.tax?.pass,true)+''):'待生成';
 const intent=currentIntent(o),deal=calc.route,flowValue=o.checks?.salesFlow||'';
 const explicitFlow=d?field(o,'flow'):null;
 const selected=explicitFlow?.touched||explicitFlow?.confirmation?.verified?HainanOrderDraft.flow(explicitFlow.value):null;
 const lowRange=Array.isArray(pr?.range)&&pr.range.length===2?pr.range[1]<30:pr?.tax?.pass===false;
 const scenarioFlow=selected||(flowValue&&flowValue!=='unknown'?flowValue:null)||(intent.flow!=='unknown'?intent.flow:null)||pr?.scenarioOrder?.checks?.salesFlow;
 let meaning;
 if(scenarioFlow==='transit')meaning='仅经海南转运时，这批货不能按海南加工增值申请免进口关税。';
 else if(scenarioFlow==='island')meaning=HainanCalc.islandPolicy(o.businessDate||o.bizDate).detail;
 else if(scenarioFlow==='export')meaning='情景为从海南直接出口，本单应核对出口税费与手续。';
 else if(pr?.tax?.conflicts?.length)meaning='草稿中的条件互相冲突，请先核对原始单证，暂缓预计免税。';
 else if(pr?.tax?.review==='存在不符条件')meaning='按所选条件，本批存在不适用情形，原因见下方。';
 else if(lowRange)meaning='按当前客户成交价与料件，增值率未达 30%。可评估同规格采购或实际生产单耗是否可降低成本。';
 else if(proof.state==='不符合')meaning='按已填事实，本批目前无法适用加工增值免进口关税。';
 else if(['预计符合','已记录回执'].includes(proof.state))meaning=proof.title+'。';
 else if(scenarioFlow==='mainland')meaning=(pr?.scenarioOrder?.product||d?.subject?.product||intent.product||o.product||'这批货')+'在海南加工内销有条件申请免关税；本票尚不能按免税报价。';
 
 else meaning='按销售去向判断：在海南加工后进入内地，可以评估加工增值免进口关税。';
 const rule=ruleEvidence||ctx?.ruleEvidence?.()||real.ruleEvidence,oldRule=rule&&rule.status!=='verified';
 const unresolved=arr(d?.evidenceConflicts).filter(h=>!HainanCalc.isEvidenceResolved?.(o,h));
 const notice=oldRule?'<p class="evidence-gap"><b>'+esc(rule.status==='changed'?'已发现政策来源变动，依旧版条文试算':'依据已收录条文试算，本轮尚未完成有效性复核')+'</b><br>'+esc(rule.detail||'当前缺少核心附件的有效核验记录。')+' <button type="button" data-nav="policy" class="textbtn">查看巡检记录</button></p>':'';
 if(oldRule&&['预计符合','已记录回执'].includes(proof.state)&&scenarioFlow!=='island'&&scenarioFlow!=='export')meaning='依已发布条文得到条件试算，须复核当前有效文件后再判断本批待遇。';
 if(unresolved.length)meaning=(unresolved[0].goods||'本票货物')+'匹配到贸易措施公告，暂不能把进口关税按零报价。';
 const gaps=(real.outstanding||[]).slice(0,2);
 const applied=arr(d?.fields).filter(f=>f.guidance&&!f.touched&&opt(f)?.origin==='public-assumption'&&present(f.value));
 const contingent=!unresolved.length&&d&&scenarioFlow==='mainland'&&!lowRange&&!pr?.tax?.conflicts?.length&&pr?.tax?.review!=='存在不符条件'&&proof.state!=='不符合';
 let more=o.cumulative?.enabled?'':deal.costSaving!=null?(deal.costSaving===0?'两种方案整批预计成本持平。':'与现行方案相比，整批预计'+(deal.costSaving>0?'少花 ':'多花 ')+fmt(Math.abs(deal.costSaving))+' 元。'):contingent?'在本批确实享惠的假设下可单独试算；货物、备案及本批金额仍须对应。':'';
 if(!more&&gaps.length)more='优先核对：'+gaps.join('、')+'。';
 if(applied.length)more+=' 当前试算采用 '+applied.length+' 项未由企业确认的假设。';
 const paid=o.checks?.importRegime==='paid'||pr?.scenarioOrder?.checks?.importRegime==='paid';
 const noImported=real.importTotal===0||pr?.tax?.importTotal===0;
 if(paid)meaning=o.checks?.importRegime==='paid'?'实录显示海南进口料件已缴清进口税，本批不能通过二线加工增值政策再次减免这笔关税。':'若草稿所选的海南进口料件已完税情形成立，本批没有可通过二线加工增值政策再免的这笔关税。';
 else if(noImported)meaning=real.importTotal===0?'本批已记录的进口料件金额为零，可减的这部分进口关税为零。':'草稿假设本批进口料件金额为零，按此假设可减的进口关税为零。';
 const domestic=o.checks?.importRegime==='domesticOnly';
 const processRejected=o.checks?.process==='no';
 const minor=d?.productionDecision?.processSignal==='minor-only';
 if(domestic)meaning='本票全部采用境内正常流通料件，这项政策可再免的进口关税为 0 元。';
 if(processRejected&&scenarioFlow==='mainland'&&!domestic)meaning='按企业选择，本批海南工序不符合加工要求，不能享受这项免税。';
 if(minor&&scenarioFlow==='mainland'&&!domestic&&!paid&&!noImported&&!unresolved.length)meaning='按已描述的工序，本批只有微小加工，不能享受加工增值免进口关税。';
 if(real.conflicts?.length||pr?.tax?.conflicts?.length)meaning='本单有互相冲突的记录，暂不能按免税报价。';
 const blocked=domestic||processRejected||real.conflicts?.length>0||scenarioFlow!=='mainland'||minor||rule?.status==='changed'||paid||noImported||['island','export','transit'].includes(scenarioFlow)||unresolved.length>0||lowRange||pr?.tax?.conflicts?.length>0||pr?.tax?.review==='存在不符条件'||proof.state==='不符合';
 const routeLine=scenarioFlow==='transit'?'仅经海南转运':scenarioFlow==='mainland'&&intent.basis==='planned'?(intent.currentLocation||'内地现有工厂')+'加工内销 → 拟在海南加工后销往内地':flow[scenarioFlow]||'按用户描述作初筛';
 const routeNote=intent.basis==='planned'&&scenarioFlow==='mainland'?'拟建厂情景。审批、备案及本批增值率尚须核对。':'';
 const islandMode=o.route?.compareMode==='island';
 const reference=blocked||!d||o.cumulative?.enabled?'':importReference(o,intent.currentLocation||'现有工厂',islandMode);
 const evidence=decisionEvidence(o,d,pr,intent,real,blocked,scenarioFlow);
 const review=home&&scenarioFlow==='mainland'?'<div data-decision-review></div>':'';
 const records=businessActions(o,intent,d,blocked,scenarioFlow);
 return '<div class="draft-verdict"><p class="duty-route" data-duty-route>'+esc(routeLine)+'</p><h3>'+esc(meaning)+'</h3>'+
  (rule?.status==='changed'?notice:'')+(scenarioFlow==='mainland'?projectScreen(d,islandMode):'')+evidence+review+
  (blocked?'':reference)+dutyForm(o,blocked,false,calc)+
  (records?'<details class="duty-detail"><summary>准备本票资料</summary>'+records+'</details>':'')+
  (rule?.status==='changed'?'':notice)+
  '<details class="duty-detail"><summary>查看加工增值测算与单证状态</summary><p>'+esc('本票实录：'+(real.rate==null?'尚缺本批金额':HainanCalc.formatValueAddedRate(real.rate,real.pass,true)+'')+'。'+(proof.state||real.review||'')+'。工作草稿：'+estimate)+'</p>'+(routeNote?'<p>'+esc(routeNote)+'</p>':'')+(more?'<p>'+esc(more)+'</p>':'')+'</details>'+
  (home?'<button type="button" class="textbtn" data-nav="calc">打开本单工艺、料件与备案明细 →</button>':(d?'<button class="btn" data-da="trial" type="button">核对本批免税条件</button><div class="draft-trial" data-trial-out role="status" aria-live="polite"></div>':''))+'</div>';
}
const freshness={live:'本次已读',cached:'使用缓存',archived:'历史快照',stale:'已过复核期',conflict:'资料冲突',mixed:'含多种证据状态',unavailable:'待补证'};
function showTrial(o,fieldId,restore=false){
 if(!o.orderDraft)return;
 const {scenario,data}=currentRisks(o),pr=HainanOrderDraft.preview(o);
 const output=workspace.querySelector('[data-trial-out]');if(!output)return;
 trialOrderId=o.id;
 const flowLabel=flow[scenario.checks?.salesFlow]||flow[currentIntent(o).flow]||'流向待核';
 const headline=arr(data?.cases).find(c=>['冲突待核','本批排除'].includes(c.category))?.title||data?.headline||pr.tax.review;
 const line=[flowLabel,pr.rate==null?pr.status:'',pr.gapSale>0?'按固定客户报价，目前低于门槛':'',headline,pr.notes[0]].filter(Boolean).join(' · ');
 const test=HainanOrderDraft.compareEligibility(o);
 output.innerHTML='<strong>按左侧当前选择</strong><p>'+esc(line)+'</p>'+(test.assumed.length?'<strong>如果其余条件全部满足</strong><p>'+esc(test.status)+'</p><details><summary>本情景另加的 '+test.assumed.length+' 项假设</summary><ul>'+test.assumed.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul></details>':'');
 if(!fieldId&&!restore)output.scrollIntoView({block:'nearest'});
 if(fieldId){
  const row=[...workspace.querySelectorAll('[data-did]')].find(n=>n.dataset.did===fieldId);
  const note=row?.querySelector('[data-pick-out]');if(note)note.textContent='选后结果 · '+(pr.tax.review==='存在不符条件'?'本批存在不适用条件。':'')+line;
 }
}
function currentRisks(o){
 const pr=o.orderDraft?HainanOrderDraft.preview(o):null;
 const data=pr&&HainanCalc.draftRemediation?HainanCalc.draftRemediation(pr.scenarioOrder,o.orderDraft):HainanCalc.calculate(o).remediation;
 return {scope:pr?'按当前草稿假设':'按当前实录',data,scenario:pr?.scenarioOrder||o};
}
function riskPanel(o){
 const {scope,data,scenario}=currentRisks(o);if(!data)return '';
 const cases=arr(data.cases);
 return '<section class="draft-risks"><h3>哪些条件会改变判断</h3><p>'+esc(scope+' · '+(data.headline||'当前没有额外的排除线索。'))+'</p>'+cases.map((c,i)=>{
  const refs=arr(c.sourceIds).map(k=>HainanCalc.sources.find(x=>x.id===k)).filter(Boolean);
  return '<details class="risk-case" data-risk-code="'+esc(c.code)+'"><summary><em>'+esc(c.category)+'</em><span>'+esc(c.title)+'</span></summary><p>'+esc(c.detail)+'</p>'+arr(c.actions).map(a=>'<p>· '+esc(a)+'</p>').join('')+(refs.length?'<div class="risk-sources">'+refs.map(r=>'<a href="'+esc(safeURL(r.url))+'" target="_blank" rel="noopener noreferrer">'+esc(r.id+' '+r.title)+' ↗</a>').join('')+'</div>':'')+(c.simulation?.patch?'<button data-risk-sim="'+i+'" class="btn" type="button">'+esc(c.simulation.label||'按方案试算')+'</button><p role="status" data-sim-result>'+esc(shownSimulation?.orderId===o.id&&shownSimulation.code===c.code?simulationText(scenario,c):'')+'</p>':'')+'</details>';
 }).join('')+'</section>';
}
function safeURL(url){try{const parsed=new URL(url);return ['https:','http:'].includes(parsed.protocol)?parsed.href:'';}catch{return '';}}
function simulationText(scenario,item){
 const outcome=item.simulation.base&&item.simulation.after?item.simulation:HainanCalc.simulateChange(scenario,item.simulation.patch);
 const percent=v=>v==null?'待核':HainanCalc.formatValueAddedRate(v,undefined,true);
 return outcome.ok?'方案试算 · '+percent(outcome.base.rate)+' → '+percent(outcome.after.rate)+'。'+String(outcome.after.verdict||outcome.after.review||'仍需逐项核实')+'。可以回看最初填写的金额。':arr(outcome.errors).join('、');
}
function simulate(button){
 const o=order(),{scenario,data}=currentRisks(o),row=button.closest('[data-risk-code]');
 const item=arr(data?.cases).find(c=>c.code===row?.dataset.riskCode);if(!item?.simulation?.patch)return;
 shownSimulation={orderId:o.id,code:item.code};
 row.querySelector('[data-sim-result]').textContent=simulationText(scenario,item);
}
function sources(items){
 return arr(items).map(s=>{let u;try{u=new URL(s.url);if(!['http:','https:'].includes(u.protocol))return '';}catch{return '';}return '<article class="draft-cite"><a class="draft-source" href="'+esc(u.href)+'" target="_blank" rel="noopener noreferrer">'+esc(s.title||'公开来源')+' ↗</a><small>'+esc([u.hostname,freshness[s.freshness]||s.level||'核验状态未记录',s.checkedAt?'取证 '+s.checkedAt:'取证日期未记录',s.publishedAt?'发布 '+s.publishedAt:''].filter(Boolean).join(' · '))+'</small>'+(s.quote?'<q>'+esc(s.quote)+'</q>':s.detail?'<p>来源摘要 · '+esc(s.detail)+'</p>':'<p>尚无正文摘录。</p>')+'<small>'+esc([s.scope||'以原文适用范围为准',s.effectiveFrom?'生效 '+s.effectiveFrom:'未记录生效日期',s.effectiveTo?'截至 '+s.effectiveTo:'',s.expiresAt?'下次复核 '+s.expiresAt:''].filter(Boolean).join(' · '))+'</small></article>';}).join('');
}
function directChoices(o,f){
 const g=f.guidance;if(!g||!g.question)return '';
 const options=arr(g.choices).map(c=>({c,opt:arr(f.options).find(v=>v.value===c.value)})).filter(x=>x.opt&&x.c.value!=='unknown');
 const canSelect=!f.confirmation?.verified&&!f.commit&&f.path!=='receipt';
 return '<div class="draft-question"><b>'+esc(g.question)+'</b>'+(canSelect&&options.length?'<div class="draft-choice-list">'+options.map(({c,opt:v})=>'<button type="button" class="btn" data-dpick="'+esc(v.id)+'" aria-pressed="'+(f.touched&&f.selectedId===v.id)+'">'+esc(c.label||v.label)+'</button>').join('')+'</div><small>选一项重算草稿</small>':'')+(g.consequence?'<p>'+esc(g.consequence)+'</p>':'')+'<p data-pick-out role="status"></p></div>';
}
function row(o,f){
 const provenance=meta(f),selected=opt(f),opts=arr(f.options),competing=competingNotice(o,f),real=f.path==='materials.+'?arr(o.materials).find(m=>m.name===f.value?.name):liveValue(o,f.path);
 const expert=f.confirmation?.verified?'':f.guidance?.choices?.length?'<div class="draft-expert"><button type="button" class="textbtn" data-daction="pending">由同事稍后核对</button></div>':'<div class="draft-expert"><button type="button" class="textbtn" data-daction="choose" '+(!selected?'disabled':'')+'>同意此建议</button><button type="button" class="textbtn" data-daction="pending">标记待查</button></div>';
 const alternatives=opts.length>1&&!(f.guidance?.choices?.length&&f.path!=='receipt')?'<label class="field"><span>其他候选</span><select data-dalt>'+opts.map(v=>'<option value="'+esc(v.id)+'" '+(v.id===f.selectedId?'selected':'')+'>'+esc(v.label||valueText(f,v.value))+'</option>').join('')+'</select></label>':'';
 const isEnumerated=f.id==='flow'||!!HainanOrderDraft.assessmentLabels[f.path];
 const editor=f.id==='flow'?'<label class="field"><span>试算的销售流向</span><select data-dedit>'+(!HainanOrderDraft.flow(f.value)||HainanOrderDraft.flow(f.value)==='unknown'?'<option value="" selected>请选择业务流向</option>':'')+Object.entries(flow).filter(([k])=>k!=='unknown').map(([k,v])=>'<option value="'+k+'" '+(HainanOrderDraft.flow(f.value)===k?'selected':'')+'>'+v+'</option>').join('')+'</select></label>':isEnumerated?'':f.numeric?'<label class="field"><span>编辑本机情景值</span><input data-dedit inputmode="decimal" placeholder="单值，或例如 120000~150000"></label>':f.path==='materials.+'?'<div class="formgrid"><label class="field"><span>本批来源</span><select data-dkind><option value="">待核对</option><option value="import" '+(f.value?.kind==='import'?'selected':'')+'>进口</option><option value="domestic" '+(f.value?.kind==='domestic'?'selected':'')+'>境内采购</option></select></label><label class="field"><span>本批金额（元）</span><input data-damount inputmode="decimal" value="'+esc(f.value?.amount??'')+'" placeholder="待报价"></label></div>':f.path==='condition'?'':'<label class="field"><span>编辑候选</span><input data-dedit value="'+esc(typeof f.value==='string'?valueText(f):'')+'" placeholder="填写另一项本单假设"></label>';
 const replaces=f.path==='materials.+'?real&&present(real.amount)&&present(f.value?.amount)&&Number(real.amount)!==Number(f.value.amount):present(real)&&String(real)!==String(f.value);
 const prior=replaces?'<label class="check"><input type="checkbox" data-dreplace>已核对并同意将现有实录「'+esc(valueText(f,real))+'」更换为本次确认值</label>':'';
 const mayConfirm=!f.draftOnly?'<details class="draft-confirm"><summary>有凭据，确认为本票实录</summary><label class="field"><span>证据位置或单据摘要</span><input data-devidence placeholder="例如：本批采购单第 2 项"></label><label class="check"><input type="checkbox" data-dverified>已对照本票资料核实</label>'+prior+'<button type="button" class="btn" data-daction="confirm">确认写入实录</button></details>':'';
 return '<details class="draft-row" data-did="'+esc(f.id)+'" data-drev="'+esc(o.orderDraft.revision)+'"><summary><span><small>'+esc(f.label)+'</small><b>'+esc(competing?'公告适用范围须先解决 · '+valueText(f):f.guidance?guidanceTitle(f):f.value!=null?valueText(f):'待查')+'</b></span><span class="draft-badges"><em class="draft-tag '+(provenance.origin==='推测'?'hypothesis':'origin')+'">'+esc(f.guidance?selectedLine(f):provenance.origin)+'</em>'+(!f.guidance?'<em class="draft-tag '+esc(f.status)+'">'+esc(provenance.review)+'</em>':'')+(provenance.noCitation&&provenance.origin==='推测'?'<em class="draft-tag impact">无原文佐证</em>':'')+(provenance.sensitive&&!f.guidance?'<em class="draft-tag impact">影响结论</em>':'')+'</span></summary><div class="draft-row-inside">'+(competing?'<button class="textbtn" type="button" data-notice-jump>对照与实录有关的公告及范围复核</button>':'')+directChoices(o,f)+(f.guidance?.reason?'<p>'+esc(f.guidance.reason)+'</p>':'')+(f.guidance&&f.touched?'<p>本轮调查 · '+esc(f.guidance.headline)+'</p>':'')+(present(real)&&!f.draftOnly?'<div class="draft-actual">本票当前值 · '+esc(valueText(f,real))+'</div>':'')+(provenance.noCitation?'<p class="evidence-gap">'+(provenance.origin==='用户自述'?'依据为业务自述，尚未对照本票单证。':'未取得支持此项的公开原文。')+'</p>':'')+(f.scope?'<p>适用范围 · '+esc(f.scope)+'</p>':'')+(arr(f.needed).length?'<p>需核对 · '+esc(f.needed.join('、'))+'</p>':'')+'<p>'+esc(f.conflict||selected?.reason||'没有足够资料时可暂留待查。')+'</p>'+(selected?.quote?'<q>'+esc(selected.quote)+'</q>':'')+(f.guidance&&arr(f.guidance.queries).length?'<details class="draft-links"><summary>查看检索范围</summary><p>'+esc(f.guidance.scope||'')+'</p>'+arr(f.guidance.queries).map(q=>'<p>'+esc(q)+'</p>').join('')+'</details>':'')+(f.guidance&&arr(selected?.sources).length?'<details class="draft-links"><summary>查看 '+selected.sources.length+' 项依据</summary>'+sources(selected.sources)+'</details>':sources(selected?.sources))+(selected&&!arr(selected.sources).length?'<small class="fine">'+(['private-input','input'].includes(selected.origin)?'来源为本机输入。':'此项需按本票资料核对。')+'</small>':'')+alternatives+editor+((editor||alternatives)?'<button type="button" class="btn" data-daction="edit">保存为草稿选择</button>':'')+expert+mayConfirm+'</div></details>';
}
function fieldGroups(o){
 const fs=arr(o.orderDraft?.fields);
 const groups=[['业务与工艺',f=>['company','product','spec','destination','flow'].includes(f.id)],['料件与来源',f=>f.path==='materials.+'],['价格与数量',f=>numericIds.has(f.id)],['资格、监管及四类例外',f=>!!HainanOrderDraft.assessmentLabels[f.path]],['其他待核问题',f=>f.path==='condition']];
 return groups.map(([label,pick])=>[label,fs.filter(pick)]).filter(([,ls])=>ls.length).map(([label,ls])=>{
   const subset=ls.filter(f=>f.path.startsWith('measures.'));
   const body=ls.filter(f=>!f.path.startsWith('measures.')).map(f=>row(o,f)).join('');
   const controls=subset.length?'<details class="draft-measures"><summary>按四类措施查看查验结果</summary>'+subset.map(f=>row(o,f)).join('')+'</details>':'';
   return '<div class="draft-group"><h3>'+esc(label)+' <small>'+ls.length+'</small></h3>'+body+controls+'</div>';
 }).join('');
}
function normalizedScenario(d){
 const x=arr(d?.scenarioOptions)[0];if(!x)return '';
 const refs=arr(d.sources).filter(s=>arr(x.sourceIds).includes(s.id));
 return '<details class="risk-case"><summary>没有本批报价时，按每 100 份料件试算</summary><p>计入料件每 100 份，整批内销货值至少 130 份，增值率恰为 30%。此示例没有币种，未写入本批售价、成本或税率。</p><p>'+esc(x.basis)+'</p>'+sources(refs)+'</details>';
}
function review(o){
 const d=o.orderDraft;if(!d)return oldInquiry(o)+'<p class="draft-intro">整单草稿会把可查的企业、工序、料件和销售路线填入左侧，供逐项核对。</p>';
 const fs=arr(d.fields),accepted=fs.filter(f=>meta(f).reviewed).length;
 return '<div class="draft-review"><div class="draft-review-head"><div><small>当前版本 · '+esc(d.revision)+'</small><h2>逐项核对建议</h2></div><span>'+accepted+' / '+fs.length+' 项已审阅</span></div>'+(d.summary?'<p class="draft-summary">'+esc(d.summary)+'</p>':'')+'<p class="hint">'+esc(({live:'已检索到公开依据。',partial:'已形成工作假设，公开证据仍待补充。',offline:'当前使用本地草稿，尚无本次联网证据。'})[d.mode]||'本单草稿。')+'建议已进入左侧工作草稿；确认单证后可写入实录。</p>'+(d.evidenceStatus?.message?'<p class="evidence-gap">'+esc(d.evidenceStatus.message)+'</p>':'')+normalizedScenario(d)+fieldGroups(o)+(arr(d.sources).length?'<details class="draft-links"><summary>本次资料来源（'+d.sources.length+'）</summary>'+sources(d.sources)+'</details>':'')+(arr(d.questions).length?'<details><summary>尚待核对的问题</summary><ul>'+d.questions.map(q=>'<li>'+esc(q)+'</li>').join('')+'</ul></details>':'')+(arr(d.history).length?'<button type="button" class="textbtn" data-da="undo">撤销最近一次草稿决定</button>':'')+oldInquiry(o)+'<div class="draft-handoff"><button type="button" class="btn" data-act="export">'+ctx.ico('download')+'导出给同事复核</button><button type="button" class="textbtn" data-act="report">查看本单底稿</button></div></div>';
}
function paint(){
 if(!workspace?.isConnected)return;const o=order(),prev=workspace.scrollTop,opened=[...workspace.querySelectorAll('details[open][data-did]')].map(el=>el.dataset.did),privacy=workspace.querySelector('.draft-privacy')?.open;
 const old=needsResearch(o);
 const update=old?'<aside class="draft-upgrade" role="status"><strong>'+(jobs.has(o.id)?'正在重新核对这笔业务的公开依据':'这笔测算已有较早的分析')+'</strong><p>按上次调查的公开信息更新逐格建议，保留已做的选择与凭据。</p><button type="button" data-da="upgrade" class="btn" '+(jobs.has(o.id)?'disabled':'')+'>'+ (jobs.has(o.id)?'正在更新…':'按上次资料重查')+'</button></aside>':'';
 const hasCase=Boolean(o.orderDraft||state(o).lastPublicScenario||state(o).text||o.product||o.company);
 const intro=hasCase?verdict(o)+sendBox(o):sendBox(o);
 workspace.innerHTML=intro+update+'<div data-cost-assistant></div>'+researchSummary(o)+scopeAlerts(o)+businessDecisions(o)+riskPanel(o)+review(o);
 root.HainanGuideUI?.mountCostEditor(workspace.querySelector('[data-cost-assistant]'),ctx);
 workspace.querySelectorAll('[data-did]').forEach(el=>{if(opened.includes(el.dataset.did)){el.open=true;const group=el.parentElement.closest('details');if(group)group.open=true;}});
 if(privacy)workspace.querySelector('.draft-privacy').open=true;
 if(trialOrderId===o.id)showTrial(o,null,true);
 workspace.scrollTop=prev;decorate(o);
}
function refreshVerdict(o){if(!workspace?.isConnected)return;const el=workspace.querySelector('.draft-verdict');if(el){
 const control=document.activeElement,field=control?.dataset.dutyField,selection=field?[control.selectionStart,control.selectionEnd]:null;
 const keepTrial=el.querySelector('[data-optional-trial]')?.open;
 el.outerHTML=verdict(o);
 const trial=workspace.querySelector('[data-optional-trial]');if(keepTrial&&trial)trial.open=true;
 if(field&&['paid','rate','value','extra','base'].includes(field)){
  const restored=workspace.querySelector('[data-duty-field="'+field+'"]');
  restored?.focus({preventScroll:true});if(restored&&selection)restored.setSelectionRange(...selection);
 }
 if(trialOrderId===o.id)showTrial(o,null,true);
 }const risk=workspace.querySelector('.draft-risks');if(risk){
 const opened=new Set([...risk.querySelectorAll('details[open]')].map(el=>el.dataset.riskCode));
 risk.outerHTML=riskPanel(o);workspace.querySelectorAll('[data-risk-code]').forEach(el=>{if(opened.has(el.dataset.riskCode))el.open=true;});
}}
function leftMode(o){return state(o).view==='actual'?'actual':'draft';}
function refreshButton(pending,label){
 return '<button class="textbtn draft-refresh" type="button" data-drefresh '+(pending?'disabled aria-busy="true"':'')+'>'+esc(pending?'正在更新本单建议…':label)+'</button>';
}
function decorate(o){
 const left=document.querySelector('#draftFormColumn');if(!left)return;
 left.querySelectorAll('.draft-projection').forEach(el=>el.remove());left.querySelectorAll('[data-dhidden]').forEach(el=>{el.removeAttribute('data-dhidden');el.hidden=false;});
 const strip=left.querySelector('#draftLeftStrip'),mats=left.querySelector('#draftMaterials'),conds=left.querySelector('#draftConditions');
 if(!(o.orderDraft&&Array.isArray(o.orderDraft.fields))){strip.innerHTML='';mats.innerHTML='';conds.innerHTML='';return;}
 const draft=leftMode(o)==='draft';
 strip.innerHTML='<div class="draft-left-head"><span>表单视图</span><button type="button" data-dleft="draft" aria-pressed="'+draft+'">工作草稿</button><button type="button" data-dleft="actual" aria-pressed="'+!draft+'">本票实录</button></div><p class="fine">'+(draft?'有色字段显示本次建议。已填写的实录会在对应项旁保留。':'此处填写的是本票数据，会重新计算实录结果。')+'</p>';
 const oldAnalysis=needsResearch(o),pending=jobs.has(o.id);
 if(oldAnalysis)strip.insertAdjacentHTML('beforeend',refreshButton(pending,'更新这笔分析并保留人工选择'));
 if(!draft){mats.innerHTML='';conds.innerHTML='';return;}
 o.orderDraft.fields.forEach(f=>{
  const reviewedGap=HainanOrderDraft.assessmentLabels[f.path]&&meta(f).reviewed&&(f.status==='pending'||f.value==='unknown')&&f.guidance?.headline;
  if((f.value==null||f.status==='pending')&&!reviewedGap||f.path==='materials.+'||f.path==='condition')return;
  const original=[...left.querySelectorAll('[data-bind]')].find(el=>el.dataset.bind===f.path);if(!original)return;
  const area=document.createElement('div');area.className='draft-projection';const real=liveValue(o,f.path);
  const kept=present(real)&&String(real)!==String(f.value);
  const manual=kept&&(f.status==='conflict'||JSON.stringify(f.baseline)!==JSON.stringify(real));const competing=competingNotice(o,f);
  const primary=competing?(present(real)?'实录：'+valueText(f,real)+'；公告范围待解。':'匹配到措施公告，暂缓按零关税报价。'):manual?valueText(f,real):f.guidance?guidanceTitle(f):valueText(f);
  if(competing)area.classList.add('has-notice');
  area.innerHTML='<button type="button" data-dfocus="'+esc(f.id)+'"><span>'+esc(primary)+'</span><small>'+esc(manual?'保留手填':selectedLine(f))+'</small></button>'+(kept?'<em>'+esc(manual?'草稿建议 · '+valueText(f):'原实录 · '+valueText(f,real))+'</em>':'');
  if(reviewedGap){
   if(!manual&&!competing)area.querySelector('button span').textContent='人工保留待查';
   area.insertAdjacentHTML('beforeend','<p class="draft-fresh-guidance">本轮建议 · '+esc(f.guidance.headline)+'</p>');
  }
  if(oldAnalysis&&HainanOrderDraft.assessmentLabels[f.path]&&!f.guidance&&!competing&&!manual&&!meta(f).reviewed&&opt(f)?.origin!=='ledger'){
   const oldHint='这格沿用旧分析';
   const caption=area.querySelector('button');
   if(f.value==='unknown')caption.querySelector('span').textContent=oldHint;
   else caption.querySelector('small').textContent=oldHint+' · '+selectedLine(f);
   area.classList.add('draft-stale');
   area.insertAdjacentHTML('beforeend',refreshButton(pending,'更新本单建议'));
  }
  original.hidden=true;original.dataset.dhidden='1';original.after(area);
 });
 if(o.orderDraft.analysisVersion==='1.5'){
  const additional=field(o,'measures.additional')?.value;
  const dependencies=[
   ['measures.additionalProof','measures.additional',additional==='excluded'?'所选情景主张加征排除，需对应公告、适用期间和本批凭证。':'仅在本批涉及加征并主张排除时提供凭证。'],
   ['receiptProof','receipt',o.receipt==='confirmed'?'已登记取得回执，请在本票实录补上凭证位置。':'报价阶段可先试算；办理后按本批真实回执填写编号。']
  ];
  for(const [path,id,label] of dependencies){
    const el=left.querySelector('[data-bind="'+path+'"]');
    if(!el||String(liveValue(o,path)||'').trim())continue;
    const block=document.createElement('div');block.className='draft-projection';
    block.innerHTML='<button type="button" data-daux="'+esc(id)+'"><span>'+esc(label)+'</span></button>';
    el.hidden=true;el.dataset.dhidden='1';el.after(block);
  }
 }
 const materialRows=o.orderDraft.fields.filter(f=>f.path==='materials.+');
 mats.innerHTML=materialRows.length?'<div class="draft-left-group"><h3>草稿料件</h3>'+materialRows.map(f=>'<button type="button" data-dfocus="'+esc(f.id)+'"><b>'+esc(f.label)+'</b><span>'+esc(valueText(f))+'</span><em>'+esc(origin(f)+' · '+meta(f).review)+'</em></button>').join('')+'</div>':'';
 const rules=o.orderDraft.fields.filter(f=>f.path==='condition');
 conds.innerHTML=rules.length?'<div class="draft-left-group"><h3>本票待核要点</h3>'+rules.map(f=>'<button type="button" data-dfocus="'+esc(f.id)+'"><span>'+esc(f.label)+'</span><em>'+esc(origin(f)+' · '+meta(f).review)+'</em></button>').join('')+'</div>':'';
}
function tab(mode,save=true){
 if(!host?.isConnected)return;const o=order();mode=mode==='field'?'field':'draft';
 host.dataset.assistantTab=mode;host.querySelectorAll('[data-dtab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.dtab===mode)));
 if(save&&state(o).tab!==mode){state(o).tab=mode;ctx.save(o);}
}
function mobile(view){mobileView=view==='form'?'form':'assistant';const col=document.querySelector('.calc-columns');if(col)col.dataset.mobileView=mobileView;document.querySelector('[data-guide-menu]')?.setAttribute('aria-pressed',String(mobileView==='assistant'));document.querySelector('[data-dview=form]')?.setAttribute('aria-pressed',String(mobileView==='form'));}
function focusField(id){
 tab('draft');mobile('assistant');const el=[...workspace.querySelectorAll('[data-did]')].find(r=>r.dataset.did===id);if(!el)return;
 const group=el.parentElement.closest('details');if(group)group.open=true;el.open=true;el.scrollIntoView({block:'center',behavior:'smooth'});el.querySelector('summary')?.focus({preventScroll:true});
}
async function generate(priorPacket,fromHome=false,sameOrderDetail=false){
 let o=order(),x=state(o);
 if(!fromHome&&!priorPacket&&HainanGuide.isCostRequest(x.text)&&root.HainanGuideUI?.showCostEdit(x.text))return;
 const oldProduct=o.product||o.orderDraft?.subject?.product;
 const newBusiness=!priorPacket&&oldProduct&&o.orderDraft?.publicInput?.scenario&&
  /(?:我是|我们是|我是一家|我们公司|新业务|另一笔|另外一[笔单])/.test(x.text||'')&&
  /进口|生产|制造|组装|加工/.test(x.text)&&!x.text.includes(oldProduct)&&scrub(x.text,o)!==o.orderDraft.publicInput.scenario;
 if(!fromHome&&(o.demo&&!o.orderDraft||newBusiness)&&!priorPacket&&String(x.text||'').trim()){
  const preserved=x.text;o=ctx.startRealDraft(preserved,HainanGuide.suggestCompareMode(preserved)||'');x=state(o);
 }
 const packet=priorPacket||payload(o);if(![packet.product,packet.company,packet.scenario,packet.spec].some(v=>v.length>=2)){
  x.notice='请补充可公开的产品名称或工序，以便查询依据。';x.lastQueryState='failed';ctx.save(o);ctx.onResearchChange?.(o.id);ctx.toast(x.notice);return;
 }
 const activeJob=jobs.get(o.id);
 if(activeJob&&(priorPacket||JSON.stringify(packet)===activeJob.request))return;
 const suggestedMode=HainanGuide.suggestCompareMode(packet.scenario);
 if(!o.route?.compareMode&&suggestedMode){
  o.route={...o.route,compareMode:suggestedMode,useRates:suggestedMode!=='island'};
 }
 const lastScenario=x.lastPublicScenario||o.orderDraft?.publicInput?.scenario;
 if(lastScenario&&packet.scenario!==lastScenario&&!sameOrderDetail)delete x.dutyTrial;
 x.lastPublicScenario=packet.scenario;
 const id=o.id,initial=HainanOrderDraft.capture(o),fingerprint=address(o);
 const local=priorPacket?[]:HainanGuide.extract(String(x.text||''),o).filter(p=>p.status==='ready');
 const ticket={request:JSON.stringify(packet),input:x.text||''};jobs.set(id,ticket);x.notice='';x.lastQueryState='pending';
 if(!priorPacket)x.submittedText=ticket.input;
 ctx.save(o);ctx.onResearchChange?.(id);paint();
 if(!priorPacket&&!fromHome&&workspace?.isConnected){mobile('assistant');workspace.scrollTop=0;workspace.querySelector('.draft-verdict h3')?.scrollIntoView({block:'center'});}
 let response;
 try{response=await ctx.request('draft',packet);}
 catch(err){if(jobs.get(id)!==ticket)return;jobs.delete(id);const target=ctx.byId(id);if(target){state(target).notice='公开检索未完成，页面保留根据描述作出的业务初筛。'+(err instanceof TypeError?'无法连接服务，请稍后重试。':err.message);state(target).lastQueryState='failed';ctx.save(target);}ctx.onResearchChange?.(id);if(order().id===id)paint();return;}
 if(jobs.get(id)!==ticket)return;
 jobs.delete(id);const now=ctx.byId(id);if(!now)return;
 if(fingerprint!==address(now)){state(now).notice='查询期间，已填资料或草稿有更新。已保留当前值，可用最新资料重新生成。';state(now).lastQueryState='failed';ctx.save(now);ctx.onResearchChange?.(id);if(order().id===id)paint();return;}
 const result=HainanOrderDraft.install(now,response,initial,{localCandidates:local,packet});
 if(!result.ok){state(now).notice=result.message;state(now).lastQueryState='failed';ctx.save(now);ctx.onResearchChange?.(id);if(order().id===id)paint();return;}
 const next=result.order;
 if(!next.route?.compareMode&&response.tradeIntent?.basis==='planned'&&response.tradeIntent.flow==='mainland')next.route={...next.route,compareMode:'mainland',useRates:true};
 next.orderDraft.publicInput=packet;state(next).view='draft';state(next).tab='draft';
 state(next).lastQueryState=response.mode||'partial';state(next).lastQueryAt=new Date().toISOString();
 if(Array.isArray(next.orderDraft.projectScreens))next.orderDraft.projectScreenLookup={
  product:next.orderDraft.subject?.product,day:packet.businessDate||new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'}),at:state(next).lastQueryAt,sourceEvent:ctx.projectSourceEvent?.()||null
 };
 state(next).notice=priorPacket&&!packet.businessDate?'本单缺少业务日期。本轮涉税建议按查询日试算；历史交易请补业务日期后重查。':'';
 const heading=workspace?.querySelector('.draft-verdict h3')?.getBoundingClientRect();
 const followAnswer=!priorPacket&&!fromHome&&order().id===id&&mobileView==='assistant'&&heading&&heading.top>=0&&heading.top<window.innerHeight;
 ctx.commit(next);
 if(followAnswer)workspace?.querySelector('.draft-verdict h3')?.scrollIntoView({block:'center'});
}
function edits(f,node){
 const kind=node.querySelector('[data-dkind]'),amount=node.querySelector('[data-damount]'),input=node.querySelector('[data-dedit]');
 if(kind)return {name:f.value?.name||f.label,kind:kind.value,amount:amount.value.trim(),...(f.value?.origin?{origin:f.value.origin}:{})};
 const text=input?.value.trim();if(!text)return undefined;
 if(f.numeric){const m=text.match(/^([\d.,]+)\s*(?:~|～|至|—)\s*([\d.,]+)$/);if(m)return {min:m[1].replaceAll(',',''),max:m[2].replaceAll(',','')};}
 return text;
}
function editsUnchanged(f,node,value){
 const input=node.querySelector('[data-dedit]');if(input?.tagName==='SELECT')return value===HainanOrderDraft.flow(f.value);
 return typeof value==='object'?JSON.stringify(value)===JSON.stringify(f.value):value===f.value;
}
function decision(node,action){
 const o=order(),f=field(o,node.dataset.did);if(!f)return;const scrollTop=workspace.scrollTop;
 const req={action:action==='edit'?'choose':action,expectedRevision:Number(node.dataset.drev)},alt=node.querySelector('[data-dalt]');
 if(alt)req.optionId=alt.value;
 if(action==='edit'||action==='confirm'){const value=edits(f,node);if(value!==undefined&&!(alt&&alt.value!==f.selectedId&&editsUnchanged(f,node,value)))req.value=value;}
 if(action==='confirm'){req.verified=Boolean(node.querySelector('[data-dverified]')?.checked);const replace=node.querySelector('[data-dreplace]');if(replace&&!replace.checked){ctx.toast('请核对已有实录并确认本次替换。');return;}req.replaceExisting=Boolean(replace?.checked);req.proof=node.querySelector('[data-devidence]')?.value.trim()||'';}
 const r=HainanOrderDraft.decide(o,f.id,req);if(r.ok){state(r.order).notice=r.message;ctx.commit(r.order);const updated=workspace?.querySelectorAll('[data-did]');for(const el of updated||[])if(el.dataset.did===f.id){el.open=true;break;}if(workspace)workspace.scrollTop=scrollTop;}else ctx.toast(r.message);
}
function mount(el,context){
 ctx=context;host=el;workspace=el.querySelector('#draftWorkspace');if(!workspace||!root.HainanOrderDraft)return;
 const o=order();if(lastMountedId!==o.id){mobileView='assistant';lastMountedId=o.id;}tab(state(o).tab||'draft',false);mobile(mobileView);paint();
 upgradeOnOpen(o);
 workspace.oninput=ev=>{
  if(editBusinessAnswer(ev,order(),ctx.save))return;
  if(!ev.target.matches('[data-dtext]'))return;const o=order();state(o).text=ev.target.value;ctx.save(o);workspace.querySelector('[data-dpacket]').textContent=packetText(payload(o));
  const job=jobs.get(o.id),submit=workspace.querySelector('[data-da="generate"]');
  if(job&&submit){const changed=Boolean(ev.target.value.trim())&&job.input!==ev.target.value;submit.disabled=!changed;submit.textContent=changed?'查询修改后的描述':'正在调查公开资料…';}};
 workspace.onsubmit=ev=>{if(ev.target.matches('[data-originform]')){ev.preventDefault();saveOrigin(ev.target);}else if(ev.target.matches('[data-scope-review]')){ev.preventDefault();saveScope(ev.target);}};
 workspace.onchange=ev=>{
  if(editBusinessAnswer(ev,order(),ctx.save))return;
  const form=ev.target.closest('[data-originform]');if(form&&ev.target.name==='goods'){form.elements.country.value=origins(order()).find(x=>x.goods===ev.target.value)?.country||'';return;}const s=ev.target.dataset.dshare;if(!s)return;const o=order();state(o)[s]=ev.target.checked;ctx.save(o);workspace.querySelector('[data-dpacket]').textContent=packetText(payload(o));};
 workspace.onclick=ev=>{const button=ev.target.closest('button');if(!button)return;
  if(button.dataset.riskSim!==undefined){simulate(button);return;}
  if(button.dataset.da==='trial'){showTrial(order());return;}
  if(button.dataset.da==='generate'){generate();return;}
  if(button.dataset.da==='upgrade'){updateSavedDraft();return;}
  if(button.dataset.da==='undo'){const r=HainanOrderDraft.undo(order());if(r.ok)ctx.commit(r.order);ctx.toast(r.message);return;}
  if(button.hasAttribute('data-notice-jump')){workspace.querySelector('.draft-scope-alert')?.scrollIntoView({block:'center',behavior:'smooth'});return;}
  if(button.dataset.djump){if(button.dataset.djump==='checks.exclusions'){const group=workspace.querySelector('.draft-measures');if(group){group.open=true;group.scrollIntoView({block:'center',behavior:'smooth'});group.querySelector('summary')?.focus({preventScroll:true});return;}}focusField(button.dataset.djump);return;}
  const node=button.closest('[data-did]');
  if(node&&button.dataset.dpick){
   const o=order(),f=field(o,node.dataset.did);if(!f||f.confirmation?.verified||f.commit)return;
   const r=HainanOrderDraft.decide(o,f.id,{action:'choose',optionId:button.dataset.dpick,expectedRevision:Number(node.dataset.drev)});
   if(r.ok){state(r.order).notice='已按这项选择重算草稿';ctx.commit(r.order);focusField(f.id);showTrial(r.order,f.id);}else ctx.toast(r.message);
   return;
  }
  if(node&&button.dataset.daction)decision(node,button.dataset.daction);
 };
}
document.addEventListener('click',ev=>{const b=ev.target.closest('button');if(!b||!host?.isConnected)return;
 if(b.hasAttribute('data-drefresh')){tab('draft');updateSavedDraft();return;}
 if(b.dataset.dtab){tab(b.dataset.dtab);return;}
 if(b.dataset.dview){mobile(b.dataset.dview);return;}
 if(b.dataset.dleft){const o=order();state(o).view=b.dataset.dleft;ctx.save(o);decorate(o);return;}
 if(b.dataset.dfocus||b.dataset.daux){focusField(b.dataset.dfocus||b.dataset.daux);}
});
root.HainanDraftUI={mount,tab,mobile,businessAnswer,editBusinessAnswer,needsResearch,scrubPublicText:scrub,isResearchPending:id=>jobs.has(id),
 checkHomeDetail(context,o,value){
  if(!o.orderDraft||context.active().id!==o.id||jobs.has(o.id))return false;
  ctx=context;
  const spec=scrub(value,o).slice(0,200);
  if(spec.length<2){ctx.toast('请填可公开的料件名称或加工工序。');return false;}
  const packet={...priorPublicPacket(o),spec};
  o.publicSpec=spec;ctx.save(o);generate(packet,true,true);
  return true;
 },
 savedDecisionInput(o){
  const packet=priorPublicPacket(o);
  return {product:scrub(o.orderDraft.subject?.product||packet.product||'',o).slice(0,100),
   scenario:packet.scenario,spec:packet.spec,...(packet.businessDate?{businessDate:packet.businessDate}:{})};
 },
 generateForHome(context){ctx=context;return generate(null,true);},
 onFactsChanged(){if(workspace?.isConnected)refreshVerdict(order());}};
})(globalThis);
