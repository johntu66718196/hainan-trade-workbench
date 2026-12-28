// 每次只看一个分组。重新读取本单发现变化时，旧试算不能继续显示。
(function(root){
  'use strict';
  const engine=root.HainanExportExchange;
  function money(value){
    const [whole,part]=value.split('.');
    return whole.replace(/\B(?=(\d{3})+$)/g,',')+(part?'.'+part:'');
  }
  const hasRemainder=value=>/[1-9]/.test(value);
  function element(tag,parent,text,className){
    const node=document.createElement(tag);
    if(text)node.textContent=text;
    if(className)node.className=className;
    parent.append(node);
    return node;
  }
  function button(parent,name,text,handler){
    const control=element('button',parent,text);
    control.type='button';
    control.dataset.fxAction=name;
    control.addEventListener('click',handler);
    return control;
  }
  function printResult(parent,report){
    const hasBalance=hasRemainder(report.remaining);
    for(const row of report.options){
      const block=element('div',parent,'','eq-fx-row');
      const title=row.profit.startsWith('-')?'整批亏损 ':'整批毛利 ';
      element('h3',block,row.label+' · '+title+money(row.profit.replace('-',''))+' 元');
      const rate=row.meetsTarget===null?'':(row.meetsTarget?'，达到':'，未达')+'目标 '+report.target+'%';
      element('p',block,'毛利率 '+row.margin+'%'+rate+'。');
      if(row.meetsTarget===false&&Number(row.margin)===Number(report.target)){
        element('p',block,'显示值已四舍五入，按未舍入金额核对仍低于目标。','eq-note');
      }
      if(row.difference!==null){
        const diff=row.difference;
        element('p',block,diff==='0.00'?'与报价时的毛利相同。':
          '比原报价'+(diff.startsWith('-')?'少':'多')+' '+money(diff.replace('-',''))+' 元。');
      }
      if(hasBalance){
        const limits=element('details',block);
        element('summary',limits,'剩余外币按多少能保本？');
        const text=(goal,value)=>value==='0.000000'?'已确定部分已够'+goal+'。':goal+'至少按 '+money(value)+'。';
        element('p',limits,'每 1 '+report.currency+' 折人民币，'+text('保本',row.breakEvenRate)+
          (row.targetRate===null?'':text('达到目标毛利率',row.targetRate))+'最低汇率向上取到小数点后六位。是否达标按未舍入的金额判断。');
      }
    }
    element('p',parent,'这里只比较全程成本已确认的方案。请另查交期、要先垫多少钱和实际到账金额。','eq-note');
  }
  function mount(host,{read,back,orderId}){
    if(!engine)return null;
    const section=element('section',host,'','eq-fx');
    section.id='eq-exchange';
    section.hidden=true;
    const name=element('h2',section);
    name.id='eq-fx-title';
    name.tabIndex=-1;
    section.setAttribute('aria-labelledby',name.id);
    const hint=element('p',section,'','eq-note');
    const content=element('div',section);
    const error=element('p',section,'','eq-error');
    error.setAttribute('role','alert');
    const nav=element('div',section,'','eq-nav');
    button(nav,'exit','返回原报价',()=>{section.hidden=true;stamp=null;content.replaceChildren();back();});
    const prev=button(nav,'back','上一步',()=>{if(active())draw(current==='result'?'rate':'fixed');});
    const next=button(nav,'next','下一步 →',advance);
    let stamp=null,basis,raw,draft,current,remaining;
    const fields={};
    function field(host,key,labelText){
      const box=element('div',host,'','eq-field');
      const label=element('label',box,labelText);
      const input=element('input',box);
      input.id='eq-fx-'+key;
      input.dataset.fxField=key;
      label.htmlFor=input.id;
      input.inputMode='decimal';
      input.maxLength=52;
      input.autocomplete='off';
      input.value=draft[key];
      input.addEventListener('input',()=>{
        if(!active())return;
        draft[key]=input.value;
        input.removeAttribute('aria-invalid');
        error.textContent='';
      });
      fields[key]=input;
    }
    function active(){
      if(section.hidden||!stamp)return false;
      const now=read();
      if(now&&!now.local&&JSON.stringify(now.raw)===stamp)return true;
      stamp=null;
      name.textContent='先核对本单最新报价';
      hint.textContent='本单已经变化。确认单价、币种和成本后再试一次。';
      content.replaceChildren();
      error.textContent='';
      prev.hidden=next.hidden=true;
      return false;
    }
    function issue(result){
      error.textContent=result.error;
      const field=fields[result.field];
      if(field&&field.isConnected){
        field.setAttribute('aria-invalid','true');
        field.focus();
      }
    }
    function advance(){
      if(!active())return;
      if(current==='fixed'){
        const first=engine.portion(raw,draft);
        if(!first.ok)return issue(first);
        remaining=first.remaining;
        if(!hasRemainder(remaining))draft.rate='';
        draw('rate');
      }else if(current==='rate'){
        const result=engine.evaluate(raw,draft);
        if(!result.ok)return issue(result);
        draw('result',result);
      }
    }
    function draw(step,report){
      current=section.dataset.fxStep=step;
      content.replaceChildren();
      error.textContent='';
      prev.hidden=step==='fixed';
      next.hidden=step==='result';
      next.textContent=step==='fixed'?'下一步 →':'看毛利变化 →';
      const total=basis.currency+' '+money(basis.total);
      if(step==='fixed'){
        name.textContent='多少外币已换成人民币或锁定了汇率？';
        hint.textContent='本批 '+total+'。已到账但还没换汇、也没锁定汇率的部分，留到下一步试算。';
        const grid=element('div',content,'','eq-grid');
        field(grid,'fixed','已确定的金额（'+basis.currency+'）');
        field(grid,'cny','扣手续费前的人民币金额（元）');
        button(content,'all','整批还没确定汇率',()=>{
          if(!active())return;
          draft.fixed=draft.cny='0';
          advance();
        });
      }else if(step==='rate'){
        name.textContent=hasRemainder(remaining)?'剩余外币按多少试算？':'整批折算额已确定';
        hint.textContent=hasRemainder(remaining)?'还有 '+basis.currency+' '+money(remaining)+' 待折算。只填你想试的汇率。':
          '本批 '+total+'。只需核对是否另付费用。';
        const grid=element('div',content,'','eq-grid');
        if(hasRemainder(remaining))field(grid,'rate','每 1 '+basis.currency+' 折合人民币（元）');
        field(grid,'fee','尚未计入的手续费（元）');
        element('p',content,'只填前面没算过的手续费。确认没有额外费用就填 0。','eq-note');
      }else{
        name.textContent='换汇后，这批货还能赚多少？';
        hint.textContent='整批 '+total+' 折合 '+money(report.revenue)+' 元。按本次输入试算，原单不变。';
        printResult(content,report);
        root.HainanTradeNoteView?.mount(content,{orderId,type:'sale',raw,terms:{exchange:draft},read(){
          if(current!=='result'||!active())return null;
          return {orderId,raw,terms:{exchange:draft}};
        }});
      }
      name.focus({preventScroll:true});
      section.scrollIntoView({block:'nearest'});
      root.dispatchEvent(new CustomEvent('hainan:exchange-view'));
      root.HainanCompanion?.refresh();
    }
    function open(request){
      const state=read();
      if(!state||state.local)return false;
      const batch=engine.basis(state.raw);
      if(!batch.ok)return false;
      basis=batch;
      raw=state.raw;
      stamp=JSON.stringify(raw);
      draft={fixed:'',cny:'',rate:'',fee:''};
      for(const key of Object.keys(draft))if(typeof request?.[key]==='string')draft[key]=request[key];
      section.hidden=false;
      draw('fixed');
      return true;
    }
    function context(){
      if(section.hidden)return null;
      if(!active())return {step:'changed',hints:[['本单哪里变了？','另一处修改了报价。先回原报价核对币种、单价、数量和成本，再用新金额试算。']]};
      const hints=current==='fixed'?[
        ['已到账但还没换，怎么填？','只填已经换汇或确定折算额的外币。已到账但没换、没锁定的部分仍按未定算。'],
        ['银行只告诉我净到账，能直接填吗？','先核对扣费前的人民币金额，再看哪些费用尚未计入，避免重复扣减。']
      ]:current==='rate'?[
        ['这笔手续费还要再填吗？','只填这次额外承担、原成本中尚未计入的人民币费用。没有另付填 0，费用还不清楚就先核对。'],
        ['我试的汇率会改原报价吗？','这里只比较这一次折算后的毛利。原报价与实收记录不变。']
      ]:[
        ['这次试算能当实际到账吗？','这里只看折算对毛利的影响。锁定了汇率也不等于钱已到账，实收请按银行凭证单独核对。'],
        ...(hasRemainder(remaining)?[['按这次试算，保本汇率是多少？',null]]:[])
      ];
      return {step:current,hints,request:current==='result'?{...draft}:null};
    }
    return {open,refresh:active,context};
  }
  root.HainanExchangeView={mount};
})(window);
