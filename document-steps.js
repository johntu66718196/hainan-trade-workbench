// 金额的解析、计价与保存仍由原单据负责。这里仅分段展示同一批输入框。
(function(root){
  'use strict';
  const groups=[
    ['mode','这行按什么报？',['mode']],
    ['price','单据上的货款是多少？',['currency','unitPrice','documentTotal','exchange']],
    ['quantity','这批算多少？',['quantity','unit','importBasis']],
    ['tax','价格里含税吗？',['taxBasis','taxRate','discount']],
    ['freight','还要另付运费吗？',['freightStatus','freightAmount','freightCurrency']],
    ['freightFx','运费用什么汇率？',['freightFx']],
    ['insurance','还要另付保险费吗？',['insuranceStatus','insuranceAmount','insuranceCurrency']],
    ['insuranceFx','保险费用什么汇率？',['insuranceFx']]
  ];
  const names={mode:'填法',price:'货款',quantity:'数量与范围',tax:'含税口径',freight:'运费',freightFx:'运费汇率',insurance:'保险费',insuranceFx:'保险汇率'};
  function plan(names){
    const present=new Set(names);
    const steps=groups.map(([key,title,fields])=>({key,title,fields:fields.filter(field=>present.has(field))}))
      .filter(group=>group.fields.length);
    // 后续单据若新增字段，宁可单独展示，也不能把业务栏静默隐藏。
    for(const name of present)if(!steps.some(step=>step.fields.includes(name)))steps.push({key:name,title:'请核对这项资料',fields:[name]});
    return steps;
  }
  const positions=new Map();
  const add=(box,tag,text='')=>{
    const element=document.createElement(tag);
    element.textContent=text;
    if(tag==='button')element.type='button';
    box.append(element);
    return element;
  };
  function mount(editor,orderId,kind,requested){
    if(!editor||editor.hasAttribute('data-doc-ready'))return;
    const key=JSON.stringify([orderId,kind]);
    const rows=Array.from(editor.querySelectorAll('fieldset.journey-fields'));
    const parts=[];
    for(const [index,box] of rows.entries()){
      const controls=Array.from(box.querySelectorAll('[data-line-field]'));
      const nodes=new Map(controls.map(el=>[el.dataset.lineField,el.closest('.journey-field').parentElement]));
      const anchor=box.querySelector('[data-doc-subtotal]');
      for(const group of plan(nodes.keys())){
        const panel=document.createElement('div');
        panel.className='journey-fields doc-group';
        const id=index+':'+group.key;
        panel.dataset.docGroup=id;
        for(const name of group.fields)panel.append(nodes.get(name));
        box.insertBefore(panel,anchor);
        const title=group.key==='quantity'&&group.fields.length===1?'这笔金额含哪些费用？':group.title;
        parts.push({id,panel,title,box,label:(rows.length>1?'第 '+(index+1)+' 行 · ':'')+(names[group.key]||title)});
      }
    }
    if(!parts.length)return;
    editor.dataset.docReady='';
    const top=document.createElement('div');
    top.className='doc-step-head';
    const count=add(top,'span');
    const heading=add(top,'h3');
    heading.tabIndex=-1;
    editor.prepend(top);
    const navigation=document.createElement('div');
    navigation.className='doc-step-actions';
    const back=add(navigation,'button','上一项');
    back.dataset.docPrev='';
    back.className='quiet';
    const next=add(navigation,'button');
    next.className='paper-primary';
    next.dataset.docNext='';
    const apply=editor.querySelector('[data-action="use-lines"]');
    const actions=apply.closest('.journey-choices');
    actions.before(navigation);
    const jump=document.createElement('details');
    jump.dataset.docJump='';
    add(jump,'summary','核对其他项');
    const list=add(jump,'div');
    list.className='journey-choices';
    navigation.after(jump);
    jump.append(actions);
    jump.addEventListener('toggle',()=>{
      if(!jump.open||!jump.isConnected)return;
      const menu=jump.getBoundingClientRect();
      const pilot=document.getElementById('tariff-companion')?.getBoundingClientRect();
      const covered=pilot&&pilot.left<menu.right&&pilot.top>=root.innerHeight/2;
      const edge=(covered?pilot.top:root.innerHeight)-18;
      if(menu.bottom>edge){
        root.scrollBy({top:Math.min(menu.bottom-edge,Math.max(0,menu.top-24)),behavior:'instant'});
      }
    });
    let current=0;
    function show(index,focus=true){
      current=index;
      const step=parts[index];
      positions.set(key,step.id);
      editor.dataset.docCurrent=step.id;
      for(const row of rows)row.hidden=row!==step.box;
      for(const part of parts)part.panel.hidden=part!==step;
      const last=index===parts.length-1;
      count.textContent=(rows.length>1?'第 '+(rows.indexOf(step.box)+1)+' 行 · ':'')+(index+1)+' / '+parts.length;
      heading.textContent=step.title;
      if(kind==='sale'&&step.id.endsWith(':quantity')){
        const value=field=>step.box.querySelector('[data-line-field="'+field+'"]')?.value.trim();
        const price=value('unitPrice'),currency=value('currency');
        if(price&&currency)add(heading,'span',' · 本行单价 '+price+' '+currency);
      }
      back.hidden=!index;
      next.hidden=last;
      next.textContent=last?'':'下一项 · '+parts[index+1].label+' →';
      if(last){
        navigation.append(apply);
        apply.classList.remove('choice');
        apply.classList.add('paper-primary');
      }else{
        actions.append(apply);
        apply.classList.add('choice');
        apply.classList.remove('paper-primary');
      }
      for(const button of list.children)button.setAttribute('aria-current',String(button.dataset.docShow===step.id));
      jump.open=false;
      if(focus){
        heading.focus({preventScroll:true});
        const bottom=navigation.getBoundingClientRect().bottom+root.scrollY;
        root.scrollTo({top:Math.max(0,bottom-root.innerHeight+135),behavior:'instant'});
        root.HainanCompanion?.refresh();
      }
    }
    for(const [index,part] of parts.entries()){
      const button=add(list,'button',part.label);
      button.dataset.docShow=part.id;
      button.addEventListener('click',()=>show(index));
    }
    back.addEventListener('click',()=>{if(current)show(current-1);});
    next.addEventListener('click',()=>{if(current+1<parts.length)show(current+1);});
    const saved=requested||positions.get(key);
    show(Math.max(0,parts.findIndex(step=>step.id===saved)),false);
  }
  root.HainanDocumentSteps={mount,plan};
  if(typeof module==='object'&&module.exports)module.exports=root.HainanDocumentSteps;
})(globalThis);
