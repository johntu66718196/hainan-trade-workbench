// 回款是用户明确保存的核对快照，不能从报价、预付比例或活动单补齐。
(function(root){
  'use strict';
  const key='hainan_trade_desk_v16';
  const calculator=typeof module==='object'&&module.exports?require('./export-receivable.js'):null;
  const fields=['currency','total','ref','basis','date','days','asOf','advance','later'];
  const fail=error=>({ok:false,error});
  const success=record=>({ok:true,record});
  const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
  const damaged='本机测算记录格式异常，已保留原记录。请在专业台核对备份。';
  const invalid='请核对尾款记录的字段和格式后再保存。';
  const conflict='本单的尾款记录已有变化，请重新读取并核对后再保存。';

  // 只接收表单自身的字符串字段。另存一份，核对和写入使用同一份值。
  function copy(value,complete=false){
    if(!object(value))return null;
    // 对账表可省略参考号和固定日的间隔。读回的对照值必须逐项原样传回。
    const data=complete?{}:{ref:'',days:''};
    for(const name of Reflect.ownKeys(value)){
      if(!fields.includes(name))return null;
      const field=Object.getOwnPropertyDescriptor(value,name);
      if(!field.enumerable||typeof field.value!=='string')return null;
      data[name]=field.value;
    }
    return fields.every(k=>Object.hasOwn(data,k))?data:null;
  }
  function check(record){
    if(!record)return invalid;
    try{
      const api=calculator||root.HainanReceivable;
      if(typeof api?.assess!=='function')return '尾款核对工具未加载，请刷新页面后重试。';
      // 存储和对外草稿共用金额、日期与参考号校验。
      const result=api.assess(record);
      return result.ok===true?'':result.error||invalid;
    }catch{return '暂时无法核对尾款，请刷新后重试。';}
  }
  function same(a,b){
    return a===null||b===null?a===b:fields.every(k=>a[k]===b[k]);
  }

  function snapshot(id){
    if(typeof id!=='string'||!id.trim())return fail('请先选择有编号的出口测算。');
    // 不允许按活动单补位，也不从旧版本回退或迁移。
    let text,book;
    try{text=root.localStorage.getItem(key);}
    catch{return fail('无法读取本机测算，请检查浏览器存储权限。');}
    if(text===null)return fail('本机没有当前版本的测算记录，请回到原浏览器在专业台核对。');
    try{book=JSON.parse(text);}catch{return fail(damaged);}
    if(!Array.isArray(book?.orders)||!book.orders.every(o=>typeof o?.id==='string'&&o.id.trim()))return fail(damaged);
    if(book.version!=='1.6')return fail('本机测算版本不符，请先在专业台核对原记录。');
    const matches=book.orders.filter(o=>o.id===id);
    if(!matches.length)return fail('本机找不到这笔出口单，请重新选择测算编号。');
    if(matches.length!==1)return fail('本机有重复的测算编号，请先在专业台核对。');
    const order=matches[0];
    if(order.checks!==undefined&&!object(order.checks))return fail(damaged);
    const recorded=order.checks?.salesFlow;
    const flow=recorded===undefined||recorded===''?order.voyage?.flow:recorded;
    if(order.openingDraft||flow!=='export')return fail('本单销售去向未确认为出口，请先核对本单。');

    let record=null;
    if(Object.hasOwn(order,'exportReceivable')){
      record=copy(order.exportReceivable);
      const issue=check(record);
      if(issue)return fail('本单已有尾款记录需要核对。'+issue);
    }
    return {ok:true,text,book,order,record};
  }

  function read(id){
    const state=snapshot(id);
    return state.ok?success(state.record):state;
  }
  function save(id,record,expected){
    let next,prior;
    try{
      next=copy(record);
      prior=expected===null?null:copy(expected,true);
    }catch{return fail(invalid);}
    if(expected!==null&&!prior)return fail('请先重新读取本单上次的尾款记录，再核对保存。');
    const issue=check(next);
    if(issue)return fail(issue);

    // 只重试尚未落盘的整簿变化。另一页已改本单回款时，不能重放旧页的整份快照。
    for(let attempt=0;attempt<3;attempt++){
      const state=snapshot(id);
      if(!state.ok)return state;
      const {text,book,order,record:current}=state;
      if(!same(current,prior))return fail(conflict);
      if(current&&next.asOf<current.asOf)return fail('核对截至日不能早于本单上次的日期，请核对后再保存。');
      const unchanged=same(current,next);
      try{
        order.exportReceivable=next;
        const updated=unchanged?text:JSON.stringify(book);
        if(root.localStorage.getItem(key)!==text)continue;
        if(unchanged)return success(current);
        root.localStorage.setItem(key,updated);
      }catch{return fail('本次尾款记录未能保存，请检查浏览器的存储权限和剩余空间。');}
      const actual=read(id);
      if(!actual.ok)return fail('保存后无法核实本单记录，请重新读取。'+actual.error);
      if(!same(actual.record,next))return fail('保存后尾款记录与输入不一致，请重新读取并核对。');
      return actual;
    }
    return fail('其他页面正在更新测算，本次未保存。请重新读取并核对。');
  }
  root.HainanReceivableStore={read,save};
  if(typeof module==='object'&&module.exports)module.exports=root.HainanReceivableStore;
})(globalThis);
