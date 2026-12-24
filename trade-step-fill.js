// 原话只生成当前小步的候选。未点击不写入，撤销只处理刚才带入的字段。
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./trade-fact-hints.js'));
  else root.HainanTradeStepFill=factory(root.HainanTradeHints);
})(globalThis,function(hints){
  'use strict';
  const groups={
    import:{batch:[['item'],['qty','unit']],goal:[['place'],['deadline']]},
    export:{batch:[['qty','unit']],price:[['currency','price']],time:[['deadline']],funding:[['deposit']]}
  };
  const same=(a,b)=>Object.keys({...a,...b}).every(k=>a[k]===b[k]);
  function proposal(kind,step,facts,raw){
    const patch={};
    const labels=[];
    for(const group of groups[kind]?.[step]||[]){
      // 清空过的空串也是选择。报价与单位、数量与单位都必须成组核实。
      if(group.some(key=>!facts[key]||Object.hasOwn(raw,key)))continue;
      const key=group[0];
      if(key==='currency'&&(raw.fx||!facts.unit||raw.unit&&raw.unit!==facts.unit))continue;
      if(key==='qty'&&kind==='export'&&raw.price)continue;
      for(const name of group)patch[name]=facts[name];
      labels.push(key==='qty'?facts.qty+' '+facts.unit:
        key==='currency'?facts.currency+' '+facts.price+' / '+facts.unit:
        key==='deadline'?facts.deadline+' 个自然日':
        key==='deposit'?'约定预付 '+facts.deposit+'%':facts[key]);
    }
    return labels.length?{patch,label:labels.join('，')}:null;
  }
  function create({kind,story,read,commit}){
    if(!story||!hints||story.startsWith('模拟询单｜'))return null;
    const facts=hints.suggest(story,kind);
    if(!Object.keys(facts).length)return null;
    let button,undo;
    function dismiss(){
      button?.remove();
      button=undo=null;
    }
    function show(host,step){
      button?.remove();
      const before=read();
      if(!before)return dismiss();
      const saved=undo?.step===step&&same(undo.after,before)?undo:null;
      if(!saved)undo=null;
      const offer=saved||proposal(kind,step,facts,before);
      if(!offer)return dismiss();
      const control=document.createElement('button');
      control.type='button';
      control.className='trade-step-fill';
      control.dataset[saved?'tradeUndo':'tradeFill']='';
      control.textContent=saved?'撤销刚才的带入':'按描述填入 '+offer.label;
      control.addEventListener('click',()=>{
        const latest=read();
        if(button!==control||!control.isConnected)return;
        if(!latest||!same(before,latest))return dismiss();
        const keys=Object.keys(offer.patch);
        const patch=saved?Object.fromEntries(keys.map(k=>[k,''])):offer.patch;
        if(!commit(patch,before,story))return dismiss();
        const after=read();
        if(!after||keys.some(k=>after[k]!==patch[k]))return dismiss();
        undo=saved?null:{step,patch,after};
        show(host,step);
        if(button)button.focus({preventScroll:true});
        else host.querySelector('input:not(:disabled),select:not(:disabled)')?.focus({preventScroll:true});
      });
      button=control;
      host.prepend(button);
    }
    return {show,dismiss};
  }
  return {create,proposal};
});
