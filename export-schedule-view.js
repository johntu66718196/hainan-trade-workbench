// 日期只在这次核对中使用。路线、交期和费用均从当前订单重读。
(function(root){
  'use strict';
  const mounted=new WeakMap();
  const points={
    receipt:'签收（全程算到签收）',
    acceptance:'验收（签收后另算验收天数）',
    included:'验收（全程天数已含验收时间）',
    shipment:'装运（按确认日期）'
  };
  function add(parent,tag,text='',className=''){
    const node=document.createElement(tag);
    node.textContent=text;
    if(className)node.className=className;
    parent.append(node);
    return node;
  }
  function field(grid,key,label,type='date'){
    const box=add(grid,'div','','eq-field');
    const caption=add(box,'label',label);
    const input=add(box,type==='select'?'select':'input');
    input.id=caption.htmlFor='eq-calendar-'+key;
    input.dataset.calendarField=key;
    input.autocomplete='off';
    if(type==='select'){
      for(const [value,name] of Object.entries(points))input.add(new Option(name,value));
    }else if(type==='date'){
      input.type='date';
      input.min='1900-01-01';
      input.max='9999-12-31';
    }else{
      input.inputMode='numeric';
    }
    return input;
  }
  function showRows(output,raw,terms,answer){
    const {available,rows}=answer;
    const windowText=available<0?'起算日晚于截止日 '+(-available)+' 天':'可用 '+available+' 天';
    const heading=add(output,'p','','calendar-window');
    add(heading,'strong',windowText);
    add(heading,'span',terms.ready+' 至 '+terms.due);
    const when=terms.point==='shipment'?'确认装运':terms.point==='receipt'?'预计签收':'预计验收';
    const list=add(output,'dl');
    if(rows.length===2&&rows[0].reason&&rows[0].reason===rows[1].reason){
      const row=add(list,'div');
      add(row,'dt','方案 A、B');
      add(row,'dd',rows[0].reason,'calendar-missing');
      return;
    }
    for(const {id,date,slack,reason} of rows){
      const row=add(list,'div');
      const name=String(raw['label'+id]||'').trim();
      const label='方案 '+id;
      add(row,'dt',name&&name!==label?label+' · '+name:label);
      const value=add(row,'dd');
      if(reason||!date||!Number.isInteger(slack)){
        add(value,'span',reason||'请核对方案用时和客户截止日','calendar-missing');
        continue;
      }
      add(value,'span',when+' '+date);
      const status=slack<0?'晚 '+(-slack)+' 天':slack>0?'提前 '+slack+' 天':'截止当天';
      add(value,'strong',status,slack<0?'calendar-late':'calendar-on-time');
    }
  }

  function mount(host,{read,back,orderId}){
    mounted.get(host)?.destroy();
    const panel=add(host,'section');
    panel.id='eq-calendar';
    panel.hidden=true;
    const title=add(panel,'h2');
    title.id='eq-calendar-title';
    title.tabIndex=-1;
    panel.setAttribute('aria-labelledby',title.id);
    const note=add(panel,'p','按自然日算，周末和节假日也算。起算当天为第 0 天，次日为第 1 天。','eq-note');
    const form=add(panel,'form');
    form.noValidate=true;
    const dates=add(form,'div','','eq-grid');
    const node=add(form,'div','','eq-grid');
    const fields={
      ready:field(dates,'ready','起算日'),
      due:field(dates,'due','客户截止日（含当天）'),
      point:field(node,'point','到截止日，客户要求完成哪一步？','select'),
      acceptDays:field(node,'acceptDays','签收后验收用时（天）','text'),
      shipA:field(node,'shipA','方案 A 确认装运日'),
      shipB:field(node,'shipB','方案 B 确认装运日')
    };
    const output=add(form,'div');
    output.dataset.calendarResult='';
    output.id='eq-calendar-result';
    output.setAttribute('role','status');
    output.setAttribute('aria-atomic','true');
    const actions=add(form,'div','','calendar-actions');
    const exit=add(actions,'button','返回报价');
    const prev=add(actions,'button','修改日期');
    const next=add(actions,'button','核对交付节点 →');
    exit.type=prev.type='button';
    next.type='submit';
    exit.dataset.calendarExit=prev.dataset.calendarBack=next.dataset.calendarNext='';
    const controller=new AbortController();
    const listen=(el,event,fn)=>el.addEventListener(event,fn,{signal:controller.signal});
    let checking=false,attempted=false;
    function clear(){
      output.replaceChildren();
      for(const control of Object.values(fields)){
        control.removeAttribute('aria-invalid');
        control.removeAttribute('aria-describedby');
      }
    }
    function issue(message,key){
      add(output,'p',message,'eq-error');
      const field=fields[key];
      if(field&&!field.closest('[hidden]')){
        field.setAttribute('aria-invalid','true');
        field.setAttribute('aria-describedby',output.id);
      }
    }
    function refresh(){
      if(panel.hidden)return;
      clear();
      const point=fields.point.value;
      fields.acceptDays.parentElement.hidden=point!=='acceptance';
      fields.shipA.parentElement.hidden=fields.shipB.parentElement.hidden=point!=='shipment';
      // 换节点不带入另一个节点的参数，避免已含验收时重复加天数。
      const terms={ready:fields.ready.value,due:fields.due.value,point:checking?point:'receipt'};
      if(checking&&point==='acceptance')terms.acceptDays=fields.acceptDays.value;
      if(checking&&point==='shipment'){
        terms.shipA=fields.shipA.value;
        terms.shipB=fields.shipB.value;
      }
      try{
        const source=read();
        if(source?.local)return issue('本单还有修改未保存，请先返回报价核对。');
        if(!source?.raw||!source.result)return issue('暂时无法读取本单，请返回报价重新核对。');
        if(!checking&&!attempted)return;
        const answer=root.HainanExportSchedule.assess(source.raw,terms);
        if(!answer.ok){
          if(answer.need==='acceptDays'){
            return issue(terms.acceptDays?'请填 0 至 99999 的整数。':'从签收到验收要几天？签收当天验完填 0。',answer.need);
          }
          return issue(answer.error||'请核对日期和交付节点。',answer.need);
        }
        if(checking){
          showRows(output,source.raw,terms,answer);
          root.HainanTradeNoteView?.mount(output,{orderId,type:'sale',raw:source.raw,terms:{calendar:terms},read(){
            const next=read();
            if(!checking||next?.local||!next?.raw||Object.keys(terms).some(key=>fields[key].value!==terms[key]))return null;
            return {orderId,raw:next.raw,terms:{calendar:terms}};
          }});
        }
        return true;
      }catch{
        clear();
        issue('交期试算暂时不可用，请返回报价后重试。');
      }
    }
    function step(second){
      checking=second;
      attempted=false;
      title.textContent=second?'交到哪一步算按时？':'从哪天算，最迟哪天交？';
      dates.hidden=note.hidden=next.hidden=second;
      node.hidden=prev.hidden=!second;
      refresh();
      title.focus({preventScroll:true});
      panel.scrollIntoView({block:'nearest'});
    }
    function hide(){
      panel.hidden=true;
      form.reset();
      clear();
    }
    listen(form,'submit',event=>{
      event.preventDefault();
      if(checking||panel.hidden)return;
      attempted=true;
      if(refresh())step(true);
      else form.querySelector('[aria-invalid="true"]')?.focus();
    });
    // 文字输入立即重算。失焦时同值 change 若再画一次，会在按下和松开之间换掉核对按钮。
    let lastInput;
    listen(form,'input',({target})=>{
      lastInput={target,value:target.value};
      refresh();
    });
    listen(form,'change',({target})=>{
      if(target!==lastInput?.target||target.value!==lastInput.value)refresh();
      lastInput=null;
    });
    listen(prev,'click',()=>step(false));
    listen(exit,'click',()=>{hide();back();});

    const api={
      open(){
        if(controller.signal.aborted)return;
        if(!panel.hidden)return refresh();
        panel.hidden=false;
        step(false);
      },
      hide,refresh,
      destroy(){
        if(controller.signal.aborted)return;
        controller.abort();
        hide();
        panel.remove();
        mounted.delete(host);
      }
    };
    mounted.set(host,api);
    return api;
  }
  root.HainanScheduleView={mount};
})(globalThis);
