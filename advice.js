/* Operating options are incremental to one existing order; values are CNY. */
(function (root) {
  'use strict';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fmt = value => Number(value).toLocaleString('zh-CN',{maximumFractionDigits:2});
  const cash = value => value == null ? '待报价' : (value>0?'+':'')+fmt(value)+' 元';
  const uid = () => globalThis.crypto?.randomUUID?.() || 'plan-'+Date.now()+'-'+Math.random().toString(36).slice(2,8);
  const plans = o => Array.isArray(o.businessPlans) ? o.businessPlans : [];
  const locks = o => o.businessLocks || {};
  const engine = root.HainanCalc || (typeof require==='function'?require('./engine.js'):null);
  const materialKey=r=>JSON.stringify([r.kind,r.name,r.batch||'',r.hs||'']);

  function scaled(value, digits) {
    const raw=String(value??'').trim();
    if (!new RegExp('^-?\\d{1,10}(\\.\\d{1,'+digits+'})?$').test(raw)) return null;
    const [i,f='']=raw.replace('-','').split('.');
    return (raw.startsWith('-')?-1n:1n)*(BigInt(i)*10n**BigInt(digits)+BigInt(f.padEnd(digits,'0')||0));
  }
  function roundedCents(milli) {
    const rounded=(milli<0n?-1n:1n)*((milli<0n?-milli:milli)+500n)/1000n;
    return Number(rounded)/100;
  }
  function roundedRatio(n,d) {
    const sign=n<0n?-1n:1n,abs=n<0n?-n:n;
    return Number(sign*((abs*2n+d)/(2n*d)))/100;
  }
  function assess(o,p) {
    const q=scaled(o.quantity,3),cost=scaled(p.cost,2),fixed=scaled(p.fixed,2);
    const reasons=[];
    if(p.revenue!=null&&p.revenue!==''&&scaled(p.revenue,2)!==0n)reasons.push('旧方案含不同销售价；请按同一客户报价重新核对成本');
    if (p.changeSupplier && locks(o).supplier) reasons.push('须变更供应商或材料，与本单限制冲突');
    if (p.changeDelivery) reasons.push(locks(o).delivery?'须变更交付条件，与本单运输限制冲突':'交付条件不同，请按同一地点、数量和交期重报');
    if(p.feasibility==='blocked') reasons.push('当前订单条件不允许实施');
    const missing=[];
    if(q===null || q<=0n)missing.push('合格交付数量');
    if(cost===null)missing.push('每单位变动成本变化');
    if(fixed===null || fixed<0n)missing.push('一次性增支');
    const margin=cost===null?null:-cost;
    const maxFixed=margin!==null&&q!==null&&q>0n?roundedCents(margin*q):null;
    const out={delta:null,perUnit:null,maxFixed,evenWhole:null,blocked:reasons,missing,
      ready:false,status:'补充报价'};
    if(margin!==null && margin>0n && fixed!==null && fixed>=0n) out.evenWhole=Number((fixed+margin-1n)/margin);
    if(!missing.length) {
      const gain=margin*q-fixed*1000n;
      if((gain<0n?-gain:gain)>BigInt(Number.MAX_SAFE_INTEGER)*1000n)missing.push('总金额超出分级精度范围');
      else {
        out.delta=roundedCents(gain);
        out.perUnit=roundedRatio(gain,q);
      }
    }
    if(reasons.length)out.status='约束冲突';
    else if(p.feasibility!=='yes' || !String(p.evidence||'').trim())out.status='条件待核';
    else if(out.delta!==null) {
      out.status=out.delta>0?'预计降本':out.delta<0?'维持原方案成本更低':'成本持平';
      out.ready=out.delta>0;
    }
    return out;
  }
  function fingerprint(o,p) {
    return JSON.stringify([o.product,o.quantity,o.spec,o.constraint,!!locks(o).supplier,!!locks(o).delivery,
      p.title,p.revenue,p.cost,p.fixed,p.evidence,p.feasibility,!!p.changeSupplier,!!p.changeDelivery,
      o.sale,o.materials,o.checks,o.measures,o.receipt,o.receiptProof,o.businessDate,p.salesAttribution,p.materialIndex,p.materialKey,
      o.destination,locks(o).supplierNote,locks(o).deliveryNote]);
  }
  function taxScenario(o,p=plans(o).find(item=>item.id===o.appliedBusinessPlan?.id)) {
    const fail=reason=>({ok:false,errors:[reason],conditional:true,after:null});
    if(!p || !engine)return fail('尚无可复算的经营方案。');
    const blocked=assess(o,p).blocked;if(blocked.length)return fail(blocked.join('；'));
    const q=scaled(o.quantity,3),cost=scaled(p.cost,2);
    if(q===null||q<=0n)return fail('请先补充本批合格交付数量。');
    const patch={},assumptions=[];
    // Price deltas are in cents per unit, quantities are in thousandths of a unit.
    function amended(value,delta){
      const initial=scaled(value,2);if(initial===null)return null;
      const change=q*delta,rounded=(change<0n?-1n:1n)*(((change<0n?-change:change)+500n)/1000n),total=initial+rounded;
      return total<0n?null:String(total/100n)+'.'+String(total%100n).padStart(2,'0');
    }
    if(p.materialIndex!==''&&p.materialIndex!=null){
      const i=Number(p.materialIndex),r=o.materials?.[i];
      if(!Number.isInteger(i)||!r||p.materialKey!==materialKey(r))return fail('原料件行已变化，请重新选择要调整的实际料件。');
      if(cost===null||r.transfer||r.vatRate!==undefined&&r.vatRate!==''||r.currency&&r.currency.toUpperCase()!=='CNY')return fail('料件调价须有人民币同口径采购报价；含税或原币应逐行另核。');
      const amount=amended(r.amount,cost);
      if(amount===null)return fail('缺该料件原采购价，或调整后的采购价为负。');
      if(cost!==0n){patch.materialChanges=[{index:i,amount}];assumptions.push('单位成本变化全部映射至实际料件“'+r.name+'”。');}
    }
    if(!Object.keys(patch).length)return fail('本方案只改变一般经营成本。只有实际料件计价变化才在此复算加工增值率。');
    return {...engine.simulateChange(o,patch),patch,assumptions};
  }
  function applied(o) {
    const selection=o.appliedBusinessPlan;
    const p=plans(o).find(p=>p.id===selection?.id);
    if(!p)return null;
    const a=assess(o,p);
    return {title:p.title,delta:a.delta,perUnit:a.perUnit,fresh:a.ready && !selection.reviewAt && selection.stamp===fingerprint(o,p),taxScenario:taxScenario(o,p)};
  }
  function log(o,title,detail,before,after) {
    if(!Array.isArray(o.history))o.history=[];
    o.history.push({at:new Date().toISOString(),title,detail,before,after});
  }
  function freightBasis(o) {
    const row=o.options||{};
    const amounts=['separateFreight','combinedFreight','packaging','penalty'].map(key=>scaled(row[key],2)?.toString());
    return JSON.stringify([o.id,o.product,o.quantity,o.destination,o.constraint,!!locks(o).delivery,
      locks(o).deliveryNote,row.consolidateAllowed,row.freightProof,...amounts]);
  }
  function freightStatus(o) {
    const prior=o.adopted;
    if(!prior)return {text:'尚未采纳',fresh:false};
    const stale=reason=>({text:'原采纳需复核 · '+reason,fresh:false,reason});
    if(!prior.freightBasis&&prior.options?.consolidateAllowed!==true)return stale('旧记录缺少可比依据，请查变更记录');
    if(o.options?.consolidateAllowed===false)return stale('合同禁止合运，原记录不再适用');
    if(o.options?.consolidateAllowed!==true)return stale('合运许可尚未确认');
    if(prior.reviewAt)return stale('依据曾变更，请重新确认');
    if(!prior.freightBasis)return stale('旧记录缺少完整的运输依据');
    if(prior.freightBasis!==freightBasis(o))return stale('运输费用或交付约束已变更');
    const a=engine.calculate(o).action;
    if(prior.ruleVersion!==engine.ruleVersion||a.delta==null||a.delta!==prior.result||prior.title!==a.title)
      return stale('当前试算与记录不一致');
    return {text:'当前采纳 · '+prior.title,fresh:true};
  }
  function reviewSelections(o) {
    // Reverting an edited figure cannot reinstate a decision without explicit confirmation.
    const before=o.adopted;
    if(before?.freightBasis&&!before.reviewAt){
      const state=freightStatus(o);
      if(!state.fresh){
        o.adopted={...before,reviewAt:new Date().toISOString(),reviewReason:state.reason};
        log(o,'运输方案需复核',state.reason,before,o.adopted);
      }
    }
    const selection=o.appliedBusinessPlan;
    if(selection&&!selection.reviewAt){
      const p=plans(o).find(row=>row.id===selection.id);
      if(!p||selection.stamp!==fingerprint(o,p)){
        o.appliedBusinessPlan={...selection,reviewAt:new Date().toISOString()};
        log(o,'经营方案需复核','本单基线、合同限制或方案依据已变化。',selection,o.appliedBusinessPlan);
      }
    }
  }
  function suggest(o) {
    const ls=locks(o), list=[];
    const cases=engine?.calculate(o).remediation.cases||[];
    const first=cases.find(c=>c.category==='本批排除')||cases.find(c=>c.code==='price')||cases.find(c=>c.code==='conflict');
    if(first)list.push(first.title+'。'+first.detail+' '+first.actions[0]);
    const priced=(o.materials||[]).filter(m=>m && Number(m.amount)>0).sort((a,b)=>Number(b.amount)-Number(a.amount));
    if(priced.length){
      const item=priced[0];list.push(ls.supplier
        ?'供应商或材料已锁定。请生产核对“'+item.name+'”的单耗、成品率和返工费用，再比较工艺方案。'
        :'本单金额最高的料件是“'+item.name+'”。可向合格供应商索取同规格、同交货条件的价格，再扣除验证与换线费用。');
    }
    if(ls.delivery)list.push('本单另有运输安排限制。核对合同中的交付地点、批次和交期，再向承运商询价。');
    else if(o.destination)list.push('交付地为'+o.destination+'。可向承运商索取相同交期与服务范围的报价，核对包装、运损和延期责任。');
    else list.push('请确认交付地点、数量和客户接受的供货条件，再比较报价。');
    return list;
  }
  function card(o,p) {
    const a=assess(o,p), chosen=o.appliedBusinessPlan?.id===p.id, fresh=chosen&&applied(o)?.fresh;
    const status=chosen?(fresh?'当前采纳':a.status+' · 原采纳需复核'):a.status;
    let info=a.delta===null?'待补 '+a.missing.join('、'):'整单 '+cash(a.delta)+' · 每单位 '+cash(a.perUnit);
    if(a.delta!==null)info='按本单基线 '+Number(o.quantity).toLocaleString('zh-CN')+' 件，每件'+(Number(p.cost)>0?'增加':'节约')+
      ' '+fmt(Math.abs(Number(p.cost)))+' 元，扣除一次性增支 '+fmt(p.fixed)+' 元。'+info;
    if(a.maxFixed>0)info+='。本批最多可覆盖一次性增支 '+fmt(a.maxFixed)+' 元';
    if(a.evenWhole!==null && a.evenWhole>0)info+='。整件交付至少 '+fmt(a.evenWhole)+' 件可覆盖投入';
    const sim=taxScenario(o,p);
    const effect=sim.ok?sim.assumptions.join(' ')+' 加工增值率 '+engine.formatValueAddedRate(sim.base.rate,sim.base.pass)+' → '+engine.formatValueAddedRate(sim.after.rate,sim.after.pass)+'。'+sim.after.verdict.replace(/[。]+$/u,'')+'。变更后的本批确认编号须重新核对。':sim.errors.join('；');
    const details=[];
    if(p.changeSupplier&&locks(o).supplier&&locks(o).supplierNote)details.push('供应商或材料限制 · '+locks(o).supplierNote);
    if(p.changeDelivery&&locks(o).delivery&&locks(o).deliveryNote)details.push('运输安排限制 · '+locks(o).deliveryNote);
    return '<article class="inline-note" data-bp-plan="'+esc(p.id)+'" tabindex="-1"><strong>'+esc(p.title)+'</strong> <span class="tag">'+esc(status)+'</span><p>'+esc(info)+'</p>'+
      (a.blocked.length?'<p><strong>暂不能执行</strong> '+esc(a.blocked.join('。'))+'</p>':'<p><strong>关税条件试算</strong> '+esc(effect)+'</p>')+
      details.map(text=>'<p>'+esc(text)+'</p>').join('')+
      '<p>方案依据 · '+esc(p.evidence||'待取得报价和约束依据')+'</p><div class="rowbtns">'+
      '<button type="button" class="btn" data-bp-edit="'+esc(p.id)+'">编辑</button>'+
      (chosen?'<button type="button" class="btn" data-bp-undo>撤回采纳</button>':'')+
      (a.ready&&!fresh?'<button type="button" class="btn" data-bp-use="'+esc(p.id)+'">采纳方案</button>':'')+'</div></article>';
  }
  function input(label,name,opts='') {return '<label class="field"><span>'+label+'</span><input name="'+name+'" '+opts+'></label>';}
  function restriction(o,key,title,hint) {
    const on=!!locks(o)[key];
    return '<div><label class="check"><input type="checkbox" data-bp-lock="'+key+'" '+(on?'checked':'')+'>'+title+'</label>'+
      '<div data-bp-detail="'+key+'" '+(on?'':'hidden')+'><label class="field"><span>限制内容和依据（选填）</span>'+
      '<input data-bp-note="'+key+'" maxlength="240" value="'+esc(locks(o)[key+'Note'])+'" placeholder="'+hint+'"></label></div></div>';
  }
  function guidance(o){
    return (o.constraint?'<p class="fine">本单合同约束 · '+esc(o.constraint)+'</p>':'')+
      '<ul>'+suggest(o).map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>';
  }
  function comparisonLabel(p,a){
    return p.title+' · '+a.status+' · 整单 '+cash(a.delta)+
      (a.evenWhole?' · 至少 '+fmt(a.evenWhole)+' 件可覆盖投入':'');
  }
  function refresh(el,o,id){
    const list=el?.querySelector('[data-bp-results]');
    if(!list)return;
    el.querySelector('[data-bp-guidance]').innerHTML=guidance(o);
    list.innerHTML=plans(o).map(p=>card(o,p)).join('');
    const viewed=el.querySelector('[data-bp-view]')?.dataset.bpView;
    const shown=viewed&&plans(o).find(p=>p.id===viewed);
    if(shown)el.querySelector('[data-bp-error]').textContent=comparisonLabel(shown,assess(o,shown));
    if(!id)return;
    const target=Array.from(list.querySelectorAll('[data-bp-plan]')).find(row=>row.dataset.bpPlan===id);
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:'center',behavior:'instant'});
  }
  function render(o) {
    return '<div class="panel"><div class="panelhead"><h2>本单经营建议</h2></div><p>以当前“'+esc(o.product||'这批货')+
      '”为基准，固定客户报价、规格和交期，单独核算真实采购折让、工艺改进或物流费用变化。</p><div class="formgrid">'+
      restriction(o,'supplier','供应商或材料已锁定','如合同指定材料牌号')+
      restriction(o,'delivery','合同另有限定运输安排','如分批到货或指定承运商')+'</div>'+
      '<div data-bp-guidance>'+guidance(o)+'</div>'+
      '<details data-bp-editor><summary class="textbtn">新增经营方案</summary><form data-bp-form><input type="hidden" name="id"><div class="formgrid">'+
      input('方案名称','title','required maxlength="70" placeholder="例如：更换工装以降低返工"')+
      input('每单位变动成本变化（元）','cost','inputmode="decimal" placeholder="增加为正，节约为负"')+
      '<label class="field"><span>成本变化对应的采购料件</span><select name="materialIndex"><option value="">一般成本，未关联具体料件</option>'+(o.materials||[]).map((r,i)=>r?'<option value="'+i+'">'+esc(r.name||'料件 '+(i+1))+'</option>':'').join('')+'</select></label>'+
      input('整单一次性增支（元）','fixed','inputmode="decimal" placeholder="如开模、检测、调机费用"')+
      '<label class="field full"><span>报价依据与实施前提</span><textarea name="evidence" maxlength="600" placeholder="供应商报价日期、实际试产良率，或仍待核实的条款"></textarea></label>'+
      '<label class="field"><span>实施条件</span><select name="feasibility"><option value="unknown">尚待核对</option><option value="yes">已核对可实施</option><option value="blocked">当前无法实施</option></select></label>'+
      '<label class="check"><input type="checkbox" name="changeSupplier">方案需变更供应商或材料</label><label class="check"><input type="checkbox" name="changeDelivery">方案需变更交付条件</label></div>'+
      '<p class="fine">金额无变化填 0，未知可留空。交付数量沿用本单；请将必要的税费差额计入一次，经营方案的增量单独展示。</p>'+
      '<button class="btn primary">保存并比较</button><p class="fine" data-bp-error role="status"></p></form>'+
      '<div data-bp-saved></div></details><div data-bp-results>'+plans(o).map(p=>card(o,p)).join('')+'</div></div>';
  }
  function bind(el,o,onChange) {
    if(!el)return;
    function commit(id){
      reviewSelections(o);
      const saved=onChange();
      if(saved?.id===o.id)o=saved;
      refresh(el,o,id);
    }
    el.oninput=event=>{
      if(!event.target.closest('[data-bp-form]'))return;
      el.querySelector('[data-bp-error]').textContent='';
      el.querySelector('[data-bp-saved]').textContent='';
    };
    el.onchange=event=>{
      const lock=event.target.dataset.bpLock;
      const key=lock||event.target.dataset.bpNote;
      if(!['supplier','delivery'].includes(key))return;
      const old=locks(o), title=key==='supplier'?'供应商或材料':'运输安排';
      const value=lock?event.target.checked:event.target.value.trim();
      o.businessLocks={...old,[lock?key:key+'Note']:value};
      if(lock)el.querySelector('[data-bp-detail="'+key+'"]').hidden=!value;
      log(o,'更新经营约束',title+(lock?(value?'已标记受限':'已取消受限标记'):'限制依据已更新'),old,o.businessLocks);
      commit();
    };
    el.onsubmit=event=>{
      const form=event.target;
      if(!form.matches('[data-bp-form]'))return;
      event.preventDefault();event.stopPropagation();
      const save=form.querySelector('button');
      const val=k=>form.elements.namedItem(k).value.trim();
      const p={id:val('id')||uid(),title:val('title'),revenue:'0',cost:val('cost'),fixed:val('fixed'),
        feasibility:val('feasibility'),evidence:val('evidence'),changeSupplier:form.elements.changeSupplier.checked,
        changeDelivery:form.elements.changeDelivery.checked};
      if(!p.title || ['revenue','cost','fixed'].some(k=>p[k]!=='' && scaled(p[k],2)===null) || Number(p.fixed)<0){
        el.querySelector('[data-bp-error]').textContent='请填写方案名称，金额最多保留两位小数，一次性增支不能为负。';return;
      }
      p.materialIndex=val('materialIndex');
      if(p.materialIndex!==''&&o.materials?.[Number(p.materialIndex)])p.materialKey=materialKey(o.materials[Number(p.materialIndex)]);
      const rows=plans(o), old=rows.find(row=>row.id===p.id);
      o.businessPlans=old?rows.map(row=>row.id===p.id?p:row):[...rows,p];
      const a=assess(o,p);
      log(o,old?'修改经营方案':'新增经营方案',p.title+' · '+a.status+' · '+cash(a.delta),old||null,p);
      form.reset();
      form.elements.namedItem('id').value='';
      commit();
      el.querySelector('[data-bp-error]').textContent=comparisonLabel(p,a);
      el.querySelector('[data-bp-saved]').innerHTML='<button type="button" class="textbtn" data-bp-view="'+esc(p.id)+'">查看这份方案的比较结果</button>';
      save.focus({preventScroll:true});
    };
    el.onclick=event=>{
      const button=event.target.closest('button');if(!button)return;
      if(button.hasAttribute('data-bp-view')){
        refresh(el,o,button.dataset.bpView);
      }else if(button.hasAttribute('data-bp-edit')){
        const p=plans(o).find(x=>x.id===button.dataset.bpEdit);if(!p)return;
        const details=el.querySelector('[data-bp-editor]'), form=details.querySelector('form');details.open=true;form.reset();
        el.querySelector('[data-bp-error]').textContent='';
        el.querySelector('[data-bp-saved]').textContent='';
        for(const [k,v] of Object.entries(p)){const field=form.elements.namedItem(k);if(!field)continue;
          if(field.type==='checkbox')field.checked=!!v;else field.value=v;}
        form.elements.title.focus();
      }else if(button.hasAttribute('data-bp-use')){
        const p=plans(o).find(x=>x.id===button.dataset.bpUse);if(!p||!assess(o,p).ready)return;
        const before=o.appliedBusinessPlan||null;
        o.appliedBusinessPlan={id:p.id,stamp:fingerprint(o,p),at:new Date().toISOString(),delta:assess(o,p).delta};
        log(o,'采纳经营方案',p.title+' · '+cash(assess(o,p).delta),before,o.appliedBusinessPlan);commit(p.id);
      }else if(button.hasAttribute('data-bp-undo')){
        const id=o.appliedBusinessPlan?.id;
        log(o,'撤回经营方案',applied(o)?.title||'回到基准方案',o.appliedBusinessPlan,null);
        o.appliedBusinessPlan=null;commit(id);
      }
    };
  }
  const api={assess,render,bind,refresh,applied,suggest,fingerprint,taxScenario,materialKey,freightBasis,freightStatus,reviewSelections};
  root.HainanAdvice=api;
  if(typeof module==='object'&&module.exports)module.exports=api;
})(globalThis);
