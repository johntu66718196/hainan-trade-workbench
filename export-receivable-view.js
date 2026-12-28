// 只核对用户明确填写的成交与到账事实，不从议价试算带入数字。
(function(root){
  'use strict';
  const mounted=new WeakMap();
  const currencies={CNY:'人民币',USD:'美元',EUR:'欧元',GBP:'英镑',HKD:'港元',JPY:'日元'};
  const bases={fixed:'固定到期日',shipment:'装运后',receipt:'签收后',acceptance:'验收后'};
  const dates={fixed:'约定到期日',shipment:'已确认的装运日',receipt:'已确认的签收日',acceptance:'已确认的验收日'};
  const labels={currency:'合同币种',total:'已确认成交总额',ref:'双方对账用的编号（选填）',
    basis:'约定何时付清',date:'约定日期',days:'此后多少个自然日付清',
    asOf:'核对到哪一天？',advance:'已收到的预付款',later:'其余已收货款合计（不含预付）'};
  const groups=[['currency','total','ref'],['basis','date','days'],['asOf','advance','later']];
  const keys=groups.flat();
  const titles=['这单实际成交多少？','哪天应该付清？','截至哪天，实际收到多少？','核对本单收款','给客户的对账草稿'];
  const buttons={reload:'重新读取',back:'上一步',exit:'退出核对',next:'下一步 →',review:'已核对变更',
    save:'记在本单',letter:'查看对账草稿',copy:'复制正文',download:'保存为文本'};
  const equal=(a,b)=>a===b||Boolean(a&&b&&keys.every(k=>a[k]===b[k]));
  function add(parent,tag,text='',className=''){
    const node=document.createElement(tag);
    node.textContent=text;
    if(className)node.className=className;
    parent.append(node);
    return node;
  }
  function displayText(box,text){
    // 日期和原币金额尽量整段换行，保留原始空格与换行，复制时逐字比对。
    const parts=text.split(/(\d{4}-\d{2}-\d{2}|[A-Z]{3} [\d,]+(?:\.\d{2})?)/g);
    parts.forEach((part,index)=>{
      if(index%2)add(box,'span',part,'ar-number');
      else box.append(part);
    });
  }
  function field(grid,key){
    const box=add(grid,'div','','eq-field');
    const caption=add(box,'label',labels[key]);
    const choices=key==='currency'?currencies:key==='basis'?bases:null;
    const input=add(box,choices?'select':'input');
    input.id=caption.htmlFor='eq-ar-'+key;
    input.dataset.arField=key;
    input.autocomplete='off';
    if(choices){
      input.add(new Option('请选择',''));
      for(const [code,name] of Object.entries(choices)){
        input.add(new Option(key==='currency'?code+' · '+name:name,code));
      }
    }else if(key==='date'||key==='asOf'){
      input.type='date';
      input.min='1900-01-01';
      input.max='9999-12-31';
    }else if(key==='days')input.inputMode='numeric';
    else if(key==='ref')input.placeholder='仅填编号，勿填电话或账号';
    else input.inputMode='decimal';
    return input;
  }
  function build(host){
    const panel=add(host,'section');
    panel.id='eq-receivable';
    panel.hidden=true;
    const title=add(panel,'h2');
    title.id='eq-ar-title';
    title.tabIndex=-1;
    panel.setAttribute('aria-labelledby',title.id);
    const note=add(panel,'p','','eq-note');
    const saved=add(panel,'p','','ar-snapshot');
    const form=add(panel,'form');
    form.noValidate=true;
    const fields={};
    const grids=groups.map(group=>{
      const grid=add(form,'div','','eq-grid');
      for(const key of group)fields[key]=field(grid,key);
      return grid;
    });
    const summary=add(form,'p');
    summary.dataset.arSummary='';
    const changes=add(form,'dl','','ar-changes');
    const draft=add(form,'div');
    draft.dataset.arLetter='';
    draft.tabIndex=0;
    const status=add(form,'p','','ar-status');
    status.id='eq-ar-status';
    status.setAttribute('role','status');
    const actions=add(form,'div','','ar-actions');
    const controls={};
    for(const [name,label] of Object.entries(buttons)){
      const button=add(actions,'button',label);
      button.type=name==='next'?'submit':'button';
      button.dataset.arAction=name;
      controls[name]=button;
    }
    return {panel,title,note,saved,form,grids,fields,summary,changes,draft,status,controls};
  }

  function mount(host,{orderId,back}){
    mounted.get(host)?.destroy();
    const {panel,title,note,saved,form,grids,fields,summary,changes,draft,status,controls}=build(host);
    const events=new AbortController();
    const listen=(el,type,fn)=>el.addEventListener(type,fn,{signal:events.signal});
    const store=root.HainanReceivableStore, model=root.HainanReceivable;
    let step=0,lang='zh',expected,presented,locked=false,reviewed=false;
    const record=()=>Object.fromEntries(keys.map(k=>[k,fields[k].value]));
    const dirty=()=>expected? !equal(expected,record()):keys.some(k=>fields[k].value!=='');
    function message(text='',error=false){
      status.textContent=text;
      status.classList.toggle('eq-error',error);
      for(const field of Object.values(fields)){
        field.removeAttribute('aria-invalid');
        field.removeAttribute('aria-describedby');
      }
    }
    function read(){
      if(!model||!store)return {ok:false,error:'收款核对工具未加载，请刷新页面后重试。'};
      try{
        const result=store.read(orderId);
        if(!result.ok)return result;
        if(result.record!==null&&!model.assess(result.record).ok)return {ok:false,error:'原记录无法核对，请检查本单。'};
        return result;
      }catch{return {ok:false,error:'暂时无法读取本单收款记录。'};}
    }
    function nav(){
      const visible=new Set(['exit']);
      if(locked)visible.add('reload');
      if(step>0)visible.add('back');
      if(step<3&&!locked)visible.add('next');
      if(step===3&&!locked){
        if(dirty())visible.add(expected&&!reviewed?'review':'save');
        if(model.letter(record(),lang))visible.add('letter');
      }
      if(step===4&&!locked){
        if(reviewed){visible.add('copy');visible.add('download');}
        else visible.add('review');
      }
      for(const [key,button] of Object.entries(controls))button.hidden=!visible.has(key);
      controls.review.textContent=step===4?'已核对正文':'已核对变更';
      controls.next.textContent=step===2?'查看核对结果 →':'下一步 →';
      controls.reload.textContent=dirty()?'放弃修改并重新读取':'重新读取';
    }
    function refresh(){
      if(panel.hidden||locked)return false;
      const current=read();
      if(current.ok&&equal(current.record,expected))return true;
      locked=true;
      reviewed=false;
      presented=null;
      note.hidden=saved.hidden=true;
      draft.textContent=summary.textContent='';
      changes.replaceChildren();
      draft.hidden=summary.hidden=changes.hidden=true;
      message(current.error||'另一页已改动这份记录。当前输入已保留，请重新读取后再核对。',true);
      nav();
      return false;
    }
    function updateFields(){
      const basis=fields.basis.value,currency=fields.currency.value;
      fields.days.parentElement.hidden=!basis||basis==='fixed';
      fields.date.labels[0].textContent=dates[basis]||labels.date;
      for(const k of ['total','advance','later']){
        fields[k].inputMode=currency==='JPY'?'numeric':'decimal';
        fields[k].labels[0].textContent=labels[k]+(currency?' · '+currency:'');
      }
      const hints=['按合同币种填整批最终成交金额。外币合同不用换算成人民币。',
        basis==='fixed'?'按双方约定的付款日期核对。':'按凭证填实际日期，当天为第 0 天，次日为第 1 天。',
        '对照银行回单，按合同币种分别填预付款和其余到账金额。确认没收到填 0。',
        expected&&dirty()?'请核对下方变动，保存后会替换本单上次记录。':'',
        (lang==='en'?'英文':'中文')+'正文，仅供核对，尚未发送。'];
      note.textContent=hints[step];
      note.hidden=locked||!note.textContent;
      saved.hidden=locked||!expected||step===4;
      saved.textContent=expected?'本机上次核对截至 '+expected.asOf:'';
    }
    function differences(data){
      if(!expected)return;
      const display=(key,value)=>key==='basis'?bases[value]:value||'未填';
      for(const key of keys){
        if(expected[key]===data[key])continue;
        const row=add(changes,'div');
        const caption=key==='date'&&data.basis===expected.basis?dates[data.basis]:labels[key];
        add(row,'dt',caption);
        add(row,'dd',display(key,expected[key])+' → '+display(key,data[key]));
      }
    }
    function show(index){
      step=index;
      reviewed=false;
      presented=step===3&&!locked?record():null;
      if(!locked)message();
      title.textContent=titles[step];
      grids.forEach((grid,i)=>{grid.hidden=i!==step;});
      updateFields();
      panel.dataset.arPage=step===2&&!locked?'received':'';
      root.dispatchEvent(new CustomEvent('hainan:receipt-view'));
      summary.hidden=locked||step!==3;
      draft.hidden=locked||step!==4;
      changes.replaceChildren();
      summary.textContent=draft.textContent='';
      if(!summary.hidden){
        displayText(summary,model.summary(presented));
        summary.dataset.state=model.assess(presented).status;
        differences(presented);
      }
      if(!draft.hidden){
        draft.lang=lang;
        displayText(draft,model.letter(record(),lang));
      }
      changes.hidden=!changes.childElementCount;
      nav();
      title.focus({preventScroll:true});
      panel.scrollIntoView({block:'nearest'});
    }
    function load(){
      const current=read();
      if(!current.ok){
        locked=true;
        message(current.error||'请重新读取本单。',true);
        show(0);
        return;
      }
      locked=false;
      expected=current.record?{...current.record}:null;
      for(const key of keys)fields[key].value=expected?.[key]||'';
      show(0);
    }
    function advance(){
      if(step>=3||!refresh())return;
      // 更正起算日后，旧快照的核对日可能更早。等用户到下一步核实两者的先后。
      const data=record();
      if(step<2)data.asOf='';
      const check=model.assess(data);
      const index=groups.findIndex(group=>group.includes(check.need));
      if(!check.ok&&index<=step){
        const cutoff=step===2&&check.need==='date';
        if(!cutoff&&index>=0&&index!==step)show(index);
        message(check.error||'请核对本单资料。',true);
        const control=cutoff?fields.asOf:fields[check.need];
        if(control){
          control.setAttribute('aria-invalid','true');
          control.setAttribute('aria-describedby',status.id);
          control.focus();
        }
        return;
      }
      show(step+1);
    }
    function save(){
      if(step!==3||!dirty()||(expected&&!reviewed)||!refresh())return;
      const data=record();
      if(!equal(presented,data)){
        show(3);
        return message('输入已有变化，请重新核对后再保存。',true);
      }
      if(!model.assess(data).ok)return message('输入有变化，请返回核对。',true);
      let result;
      try{result=store.save(orderId,data,expected);}
      catch{result={ok:false,error:'本机未能保存。当前输入已保留。'};}
      if(!result.ok){
        if(refresh())message(result.error||'保存失败，请核对后再试。',true);
        return;
      }
      expected={...result.record};
      if(!refresh())return;
      show(3);
      message('已记在本机这笔订单中。');
    }
    function reviewedText(){
      if(step!==4||!reviewed||!refresh())return '';
      const text=model.letter(record(),lang);
      if(!text||text!==draft.textContent){
        show(3);
        message('正文已有变化，请重新核对。',true);
        return '';
      }
      return text;
    }
    async function copy(){
      const text=reviewedText();
      if(!text)return;
      try{
        await navigator.clipboard.writeText(text);
        if(text===draft.textContent)message('已复制正文，尚未发送。');
      }catch{
        if(text!==draft.textContent)return;
        root.getSelection()?.selectAllChildren(draft);
        message('未能自动复制，请手动复制选中的正文。',true);
      }
    }
    function download(){
      const text=reviewedText();
      if(!text)return;
      try{
        const link=document.createElement('a');
        link.href=URL.createObjectURL(new Blob(['\ufeff',text],{type:'text/plain;charset=utf-8'}));
        link.download='货款核对-'+fields.asOf.value+'-'+lang+'.txt';
        setTimeout(()=>URL.revokeObjectURL(link.href),5000);
        link.click();
        message('已请求保存正文，尚未发送。');
      }catch{message('未能保存文本，请手动复制正文。',true);}
    }
    function hide(){
      if(panel.hidden)return true;
      if(dirty()&&!root.confirm('本次核对尚未保存。确定放弃修改并退出吗？'))return false;
      clear();
      return true;
    }
    function clear(){
      panel.hidden=true;
      expected=undefined;
      presented=null;
      locked=reviewed=false;
      form.reset();
      changes.replaceChildren();
      summary.textContent=draft.textContent=saved.textContent='';
      message();
    }
    listen(form,'submit',e=>{e.preventDefault();advance();});
    listen(form,'input',e=>{
      if(!e.target.hasAttribute('data-ar-field'))return;
      reviewed=false;
      if(!locked)message();
      if(e.target===fields.basis){
        // 签收和验收可能相差数日，切换起算依据时不沿用旧日。
        fields.date.value=fields.days.value='';
      }
      updateFields();
      nav();
    });
    listen(controls.back,'click',()=>{if(step>0)show(step-1);});
    listen(controls.exit,'click',()=>{if(hide())back();});
    listen(controls.reload,'click',load);
    listen(controls.review,'click',()=>{
      if(!refresh())return;
      reviewed=true;
      nav();
      if(step===3)message('变更已核对，点“记在本单”才会替换原记录。');
      (step===4?controls.copy:controls.save).focus();
    });
    listen(controls.save,'click',save);
    listen(controls.letter,'click',()=>{if(refresh()&&model.letter(record(),lang))show(4);});
    listen(controls.copy,'click',copy);
    listen(controls.download,'click',download);
    listen(root,'storage',refresh);
    listen(root,'pageshow',refresh);
    listen(root,'beforeunload',event=>{
      if(panel.hidden||!dirty())return;
      event.preventDefault();
      event.returnValue='';
    });
    const api={
      open(language){
        if(events.signal.aborted)return;
        if(!panel.hidden)return refresh();
        lang=language==='en'?'en':'zh';
        panel.hidden=false;
        load();
      },
      current(){
        if(panel.hidden||events.signal.aborted)return null;
        if(!refresh())return {ok:false,error:'请先重新读取本单收款记录。'};
        return {ok:true,record:record(),local:dirty()};
      },
      hide,refresh,
      destroy(){
        if(events.signal.aborted)return;
        events.abort();
        clear();
        panel.remove();
        mounted.delete(host);
      }
    };
    mounted.set(host,api);
    return api;
  }
  root.HainanReceivableView={mount};
})(globalThis);
