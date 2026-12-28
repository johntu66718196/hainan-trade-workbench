// 内部核对单只随当前可见的结果存在，展开和复制时都要再读一次本单。
(function(root){
  'use strict';
  let serial=0;
  function add(host,tag,key,caption){
    const el=document.createElement(tag);
    if(key)el.setAttribute('data-note-'+key,'');
    if(tag==='button')el.type='button';
    el.textContent=caption||'';
    host.append(el);
    return el;
  }
  function build(type,raw,terms){
    const api=root.HainanTradeNote;
    if(!api)return null;
    return type==='purchase'?api.purchase(raw,terms):api.sale(raw,terms);
  }
  function mount(host,{orderId,type,raw,terms,read}){
    if(!host||!raw||!['purchase','sale'].includes(type)||typeof read!=='function'||
       typeof orderId!=='string'||!/^[A-Za-z0-9_-]{1,96}$/.test(orderId))return null;
    const parts=build(type,raw,terms);
    if(!parts)return null;
    const stamp=JSON.stringify([raw,terms]);
    const wrapper=add(host,'section','sheet');
    const view=add(wrapper,'button','view','查看内部核对单');
    const sheet=add(wrapper,'div','panel');
    sheet.id='order-note-'+(++serial);
    view.setAttribute('aria-controls',sheet.id);
    const note=add(sheet,'pre','text');
    const copy=add(sheet,'button','copy','复制内部核对单');
    const feedback=add(wrapper,'p','status');
    feedback.setAttribute('role','status');
    const details=wrapper.closest('details');
    function clear(){
      sheet.hidden=true;
      note.textContent=feedback.textContent='';
      view.setAttribute('aria-expanded','false');
      view.textContent='查看内部核对单';
    }
    function valid(){
      if(!wrapper.isConnected||wrapper.closest('[hidden]')||details&&!details.open)return false;
      const latest=read();
      if(latest?.orderId===orderId&&stamp===JSON.stringify([latest.raw,latest.terms]))return true;
      clear();
      feedback.textContent='本单或试算条件已变化。请重新核对比价或报价结果，再打开内部核对单。';
      return false;
    }
    clear();
    view.addEventListener('click',()=>{
      if(!sheet.hidden)return clear();
      if(!valid())return;
      const time=new Date().toLocaleString('zh-CN',{hour12:false});
      const heading='仅供内部核对　'+(type==='purchase'?'采购比价':'出口接单')+'　本单 '+orderId+'　生成于 '+time;
      note.textContent=[heading,...parts].join('\n\n');
      sheet.hidden=false;
      view.setAttribute('aria-expanded','true');
      view.textContent='收起内部核对单';
      feedback.textContent='';
    });
    copy.addEventListener('click',async()=>{
      if(sheet.hidden||!note.textContent||!valid())return;
      const text=note.textContent;
      let line;
      try{
        await navigator.clipboard.writeText(text);
        line='已复制内部核对单，含内部成本，请勿转发给客户或供应商。';
      }catch{
        line='自动复制失败。请选中上方核对单手动复制。内含成本，请勿转发。';
      }
      if(note.textContent===text&&valid())feedback.textContent=line;
    });
    const collapse=()=>{if(!details.open)clear();};
    details?.addEventListener('toggle',collapse);
    return {clear,destroy(){
      details?.removeEventListener('toggle',collapse);
      clear();
      wrapper.remove();
    }};
  }
  root.HainanTradeNoteView={mount};
})(window);
