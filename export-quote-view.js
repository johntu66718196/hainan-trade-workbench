// 出口接单页只负责展示与逐栏编辑。金额、交期和工单权限分别由计算与存储模块判定。
(function(root) {
  'use strict';
  const mounted=new WeakMap();
  const currencies={CNY:'人民币',USD:'美元',EUR:'欧元',HKD:'港元',JPY:'日元',GBP:'英镑'};
  const scopes={full:'到约定交货点',partial:'只到港或中转点',unknown:'费用范围还没核清'};
  const defaults={currency:'CNY',scopeA:'full',scopeB:'full'};
  const labels={
    qty:'整批数量',unit:'计量单位',currency:'客户报价币种',price:'客户单价',fx:'折算汇率',
    goods:'整批货物成本（元）',common:'两种方案都要付的费用（元）',
    labelA:'方案 A 名称',feeA:'A 另付费用（元）',scopeA:'方案 A 的费用算到哪里？',
    labelB:'方案 B 名称',feeB:'B 另付费用（元）',scopeB:'方案 B 的费用算到哪里？',
    target:'目标毛利率（%）',deadline:'可用天数',daysA:'方案 A 用时（天）',daysB:'方案 B 用时（天）',
    deposit:'客户预付比例（%）',funds:'可用自有资金（元）'
  };
  const keys=Object.keys(labels);
  const alternative=['labelB','feeB','scopeB','daysB'];
  const filled=(raw,group)=>group.some(key=>raw[key]?.trim());
  const shown=(raw,key)=>raw[key]||defaults[key]||'';
  const amount=value=>value.replace(/\B(?=(\d{3})+\.)/g,',');
  const yuan=value=>value===null?'待核对':amount(value)+' 元';
  function add(parent,tag,text='',className='',id=''){
    const node=document.createElement(tag);
    if(className)node.className=className;
    if(id)node.id=id;
    node.textContent=text;
    parent.append(node);
    return node;
  }
  function field(grid,key){
    const box=add(grid,'div','','eq-field');
    const label=add(box,'label',labels[key]);
    const control=add(box,defaults[key]?'select':'input','','','eq-'+key);
    label.htmlFor=control.id;
    control.name=key;
    control.autocomplete='off';
    if(key==='currency'){
      for(const [code,name] of Object.entries(currencies))control.add(new Option(name+' '+code,code));
    }else if(key==='scopeA'||key==='scopeB'){
      for(const [code,name] of Object.entries(scopes))control.add(new Option(name,code));
    }else if(key==='unit'||key==='labelA'||key==='labelB'){
      control.maxLength=key==='unit'?12:36;
      control.placeholder=key==='unit'?'如件、箱、吨':'选填';
    }else{
      control.inputMode=['deadline','daysA','daysB'].includes(key)?'numeric':'decimal';
      if(key==='price')control.placeholder='可稍后填';
    }
    const error=add(box,'small','','eq-error',control.id+'-error');
    control.setAttribute('aria-describedby',error.id);
    return {box,label,control,error};
  }
  function build(host){
    host.replaceChildren();
    const step=add(host,'p','','eq-note','eq-progress');
    const title=add(host,'h2','','','eq-title');
    title.tabIndex=-1;
    const help=add(host,'p','','eq-note','eq-description');
    const choices=add(host,'div','','eq-choices');
    const form=add(host,'form','','eq-form');
    form.noValidate=true;
    const fields={},notes={};
    const grid=add(form,'div','','eq-grid');
    for(const key of keys)fields[key]=field(grid,key);
    for(const id of ['A','B'])notes[id]=add(form,'p','','eq-note');
    const status=add(host,'p','','eq-note','eq-status');
    status.setAttribute('role','status');
    const results=add(host,'section','','eq-results');
    const summary=add(results,'p','','','eq-summary');
    summary.setAttribute('role','status');
    const breakdown=add(results,'details','','','eq-breakdown');
    add(breakdown,'summary','查看怎么算的、还缺什么');
    const revenue=add(breakdown,'p','','','eq-revenue');
    const advance=add(breakdown,'p','','','eq-advance');
    const missing=add(breakdown,'p','','eq-note','eq-missing');
    const panels=add(breakdown,'div','','eq-options');
    const cards={A:add(panels,'section','','eq-result','eq-result-A'),B:add(panels,'section','','eq-result','eq-result-B')};
    add(breakdown,'p','保本和目标单价按客户币种向上取到小数点后两位。交期按填入的天数估算，答复客户前请向货代核实。','eq-note');
    return {step,title,help,choices,form,grid,fields,status,results,summary,revenue,advance,missing,cards,notes};
  }
  function renderOption(card,item,result,scope,limit){
    card.replaceChildren();
    delete card.dataset.funded;
    for(const key of ['onTime','meetsTarget']){
      if(item[key]===null)delete card.dataset[key];
      else card.dataset[key]=String(item[key]);
    }
    const prefix='方案 '+item.id;
    add(card,'h4',item.label===prefix?prefix:prefix+' · '+item.label);
    if(scope!=='full'){
      const reason=scope==='partial'?scopes.partial:scopes.unknown;
      add(card,'p',reason+'，暂不比较全程成本和交期。','eq-note');
      return;
    }
    const list=add(card,'dl');
    const row=(key,value)=>{
      const line=add(list,'div');
      add(line,'dt',key);
      add(line,'dd',value);
    };
    const price=value=>result.currency+' '+amount(value)+' / '+(result.unit||'单位');
    row('整批成本',yuan(item.cost));
    if(item.breakEven!==null)row('保本单价',price(item.breakEven));
    if(item.floor!==null)row('目标单价',price(item.floor));
    if(item.profit!==null)row('整批毛利',yuan(item.profit));
    if(item.margin!==null){
      const note=item.meetsTarget===null?'':item.meetsTarget?'，达到目标':'，未达目标';
      row('毛利率',item.margin+'%'+note);
    }
    const timing=item.onTime===null?'请核对客户要求的交期':item.onTime?'预计按时':'超过交期';
    row('交期',item.days===null?'请向货代确认全程天数':item.days+' 天，'+timing);
    if(item.funding!==null)row('待自筹',yuan(item.funding));
    if(item.headroom!==null){
      const short=item.headroom.startsWith('-');
      card.dataset.funded=String(!short);
      row(short?'资金还差':'资金结余',yuan(short?item.headroom.slice(1):item.headroom));
    }
    if(limit?.cut&&limit.cut!=='0.00')row('客户不加价','整批需降本 '+yuan(limit.cut));
    if(limit?.minRate&&limit.minRate!=='0.00')row('按原成本','预付至少 '+limit.minRate+'% 才够周转');
    if(limit?.fullGap&&limit.fullGap!=='0.00')row('预付全部','还差 '+yuan(limit.fullGap));
  }
  function render(ui,raw,result){
    const {fields}=ui;
    fields.fx.control.disabled=result.currency==='CNY';
    fields.fx.label.textContent='每 1 '+result.currency+' 折合人民币（元）';
    fields.price.label.textContent='客户单价（'+result.currency+' / '+(result.unit||'单位')+'）';
    for(const key of keys){
      const {control,error}=fields[key];
      const issue=result.errors[key]||'';
      control.setCustomValidity(issue);
      control.setAttribute('aria-invalid',String(Boolean(issue)));
      error.textContent=issue;
    }
    ui.result=result;
    ui.raw=raw;
    ui.summary.textContent=result.summary;
    ui.revenue.textContent=result.revenue===null?'':'按客户单价，整批收入折合人民币 '+yuan(result.revenue);
    ui.advance.hidden=result.advance===null;
    ui.advance.textContent=result.advance===null?'':'假设客户先付的这笔钱可以用来支付成本。预付款折合人民币 '+yuan(result.advance);
    const remaining=result.missing.filter(text=>!result.summary.includes(text+'。'));
    ui.missing.textContent=remaining.length?'待补充'+remaining.join('、')+'。':'';
    ui.cards.B.hidden=!filled(raw,alternative);
    const limits=root.HainanExportQuote.boundaries?.(raw);
    for(const item of result.options){
      const scope=shown(raw,'scope'+item.id);
      const note=ui.notes[item.id];
      note.hidden=scope==='full';
      note.textContent=note.hidden?'':'请向货代问清送到约定地点的全程费用和天数，补齐后再选“到约定交货点”。';
      renderOption(ui.cards[item.id],item,result,scope,limits?.[item.id]);
    }
  }

  function mount(host,{orderId,stage,info}){
    mounted.get(host)?.();
    const ui=build(host);
    const controller=new AbortController();
    const listen=(node,event,fn)=>node.addEventListener(event,fn,{signal:controller.signal});
    const store=root.HainanExportStore;
    const failed=new Map();
    let latest={},pending='',available=false,steps;
    function cleanup(){
      if(mounted.get(host)!==cleanup)return;
      controller.abort();
      steps?.destroy();
      mounted.delete(host);
      host.replaceChildren();
    }
    mounted.set(host,cleanup);
    function publish(raw,result,saved){
      root.dispatchEvent(new CustomEvent('export-quote-change',{detail:{orderId,raw,result,saved}}));
    }
    function message(text,problem){
      ui.status.classList.toggle('eq-error',problem);
      ui.status.textContent=text;
    }
    function unavailable(error){
      available=false;
      ui.raw={};ui.result=null;
      latest={};pending='';failed.clear();
      for(const {control,error} of Object.values(ui.fields)){
        control.disabled=true;
        control.value='';
        control.setCustomValidity('');
        control.removeAttribute('aria-invalid');
        error.textContent='';
      }
      ui.results.hidden=true;
      for(const node of [ui.summary,ui.revenue,ui.advance,ui.missing,ui.cards.A,ui.cards.B])node.replaceChildren();
      message(error||'本单的出口报价暂时无法读取，请回到本单核对。',true);
      publish({},null,false);
    }
    function paint(notice=''){
      const raw={...latest};
      for(const [key,draft] of failed)raw[key]=draft.value;
      if(pending)raw[pending]=ui.fields[pending].control.value;
      for(const key of keys){
        const control=ui.fields[key].control;
        const value=shown(raw,key);
        if(control.value!==value)control.value=value;
      }
      const result=root.HainanExportQuote.evaluate(raw);
      render(ui,raw,result);
      const saved=!failed.size&&!pending;
      if(failed.size){
        const names=[...failed.keys()].map(key=>labels[key]).join('、');
        message(notice+names+'尚未保存。'+failed.values().next().value.error,true);
      }else if(notice){
        message(notice,true);
      }else if(pending){
        message('另一页已修改“'+labels[pending]+'”。继续输入可更正，离开此栏会采用另一页的新值。',false);
      }else{
        message('填写后自动保存在本机这笔测算中。',false);
      }
      // 重新挂载也要同步已保存值，避免助手继续使用上一份未保存的草稿。
      publish(raw,result,saved);
    }
    function read(){
      try{return store.read(orderId);}
      catch{return {ok:false,error:'无法读取出口报价，请检查本机存储。'};}
    }
    function accept(raw,notice=''){
      // 旧币种的未存汇率与焦点草稿都不能用于新币种，已存的新汇率随本单读回。
      if(available&&shown(raw,'currency')!==shown(latest,'currency')){
        failed.delete('fx');
        if(pending==='fx')pending='';
      }
      if(!available){
        for(const {control} of Object.values(ui.fields))control.disabled=false;
        ui.results.hidden=false;
      }
      latest=raw;
      available=true;
      paint(notice);
    }
    function refresh(){
      const state=read();
      if(!state.ok)return unavailable(state.error);
      if(available&&keys.every(key=>latest[key]===state.raw[key]))return;
      // 编辑中的文本保留到失焦，选择框即时同步，避免沿用过期的交付范围或币种。
      const active=document.activeElement;
      pending=keys.find(key=>!defaults[key]&&ui.fields[key].control===active&&!failed.has(key)&&
        active.value!==shown(state.raw,key))||'';
      accept(state.raw);
    }
    function edit(event){
      const control=event.target,key=control.name;
      if(!available||event.isComposing||control.disabled||ui.fields[key]?.control!==control)return;
      const value=control.value;
      // 失焦的 change 不能重试失败的保存，也不能覆盖另一页更新的同一栏。
      if(event.type==='change'&&(pending===key||failed.get(key)?.value===value))return;
      if(!pending&&!failed.has(key)&&value===shown(latest,key))return;
      ui.facts?.dismiss();
      pending='';
      let state;
      try{
        state=key==='fx'?store.write(orderId,{fx:value},{expectedCurrency:shown(latest,'currency')}):
          store.write(orderId,{[key]:value});
      }
      catch{state={ok:false,error:'本机未能保存这次修改。'};}
      if(state.ok){
        failed.delete(key);
        accept(state.raw);
      }else{
        const current=read();
        if(!current.ok)return unavailable(current.error);
        if(key==='fx'&&shown(current.raw,'currency')!==shown(latest,'currency')){
          return accept(current.raw,'另一页已改币种，旧汇率未写入。请按当前币种核对单价和汇率。');
        }
        if(key==='currency'){
          return accept(current.raw,labels[key]+'修改未保存，已恢复本单选择。'+(state.error||''));
        }
        failed.set(key,{value,error:state.error||'本机未能保存这次修改。'});
        accept(current.raw);
      }
    }
    ui.facts=root.HainanTradeStepFill?.create({
      kind:'export',story:stage?.acceptedStory||stage?.story,
      read:()=>available&&!failed.size&&!pending&&keys.every(k=>ui.fields[k].control.value===shown(latest,k))?latest:null,
      commit(patch,expectedQuote,expectedStory){
        const state=store.write(orderId,patch,{expectedQuote,expectedStory});
        if(!state.ok){
          refresh();
          message(state.error,true);
          return false;
        }
        accept(state.raw);
        return true;
      }
    });
    listen(ui.form,'submit',event=>event.preventDefault());
    listen(ui.form,'input',edit);
    listen(ui.form,'change',edit);
    listen(ui.form,'compositionend',edit);
    listen(ui.form,'focusout',event=>{
      if(pending&&pending===event.target.name){pending='';paint();}
    });
    listen(root,'storage',refresh);
    listen(root,'pageshow',refresh);
    refresh();
    steps=root.HainanExportSteps.mount(host,ui,{orderId,stage,info});
    return cleanup;
  }
  root.HainanExportView={mount};
})(globalThis);
