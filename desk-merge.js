// 专业台只提交自上次确认以来的修改。读写和写后核对由调用方负责。
(function(root){
  'use strict';
  const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
  const invalid='测算记录格式异常';
  const conflict='两页修改了同一栏，无法确定要保留的内容';
  const amounts=['imported','domestic','sale'];
  const charges=['freight','insurance','port','truck'];
  class MergeError extends Error {}
  function stop(reason=invalid){throw new MergeError(reason);}

  // 进入比较前拒绝 JSON 会静默丢弃或改写的内容，避免把取值器当作普通字段来读。
  function validate(value,parents=new Set()){
    if(value===null||typeof value==='string'||typeof value==='boolean'||Number.isFinite(value))return;
    if(typeof value!=='object'||parents.has(value))stop();
    const proto=Object.getPrototypeOf(value),array=Array.isArray(value);
    if(proto===null){
      if(array)stop();
    }else{
      const ctor=Object.getOwnPropertyDescriptor(proto,'constructor')?.value;
      if(typeof ctor!=='function'||ctor.prototype!==proto||'toJSON' in proto||
        (array?!Array.isArray(proto):Object.getPrototypeOf(proto)!==null))stop();
    }
    const keys=Reflect.ownKeys(value);
    if(array&&keys.length!==value.length+1)stop();
    parents.add(value);
    for(const key of keys){
      if(array&&key==='length')continue;
      if(typeof key!=='string'||key==='__proto__'||key==='constructor'||key==='prototype')stop();
      if(array&&(!Number.isInteger(+key)||+key<0||+key>=value.length||String(+key)!==key))stop();
      const field=Object.getOwnPropertyDescriptor(value,key);
      if(!field.enumerable||!Object.hasOwn(field,'value'))stop();
      validate(field.value,parents);
    }
    parents.delete(value);
  }

  // 专业台也能直接读入旧订单簿。合并的快速返回路径之前就要排除无效含费标记。
  function checkBasis(offers){
    for(const side of ['A','B']){
      const mode=offers['priceBasis'+side];
      if(mode===undefined||mode==='')continue;
      if(mode!=='review'&&mode!=='delivered')stop('进口报价的到厂费用依据异常');
      const price=offers['price'+side];
      if((mode==='delivered'||(price!==undefined&&price!==''))&&
        (typeof price!=='string'||!/^\d{1,12}(?:\.\d{1,6})?$/u.test(price)||!/[1-9]/u.test(price)))
        stop('请核对进口报价的原币单价');
      for(const key of charges){
        const fee=offers[key+side];
        if(fee===undefined||fee==='')continue;
        if(typeof fee!=='string'||!/^\d{1,12}(?:\.\d{1,2})?$/u.test(fee)||mode==='delivered'&&/[1-9]/u.test(fee))
          stop('到厂报价与另付费用需要一起核对');
      }
    }
  }

  function index(book){
    validate(book);
    if(!record(book)||!Array.isArray(book.orders)||typeof book.version!=='string'||!book.version.trim()||
      typeof book.active!=='string')stop();
    const orders=new Map();
    for(const order of book.orders){
      if(!record(order)||typeof order.id!=='string'||!order.id||order.id!==order.id.trim())stop('测算编号格式异常');
      if(orders.has(order.id))stop('存在重复的测算编号');
      if(order.materials!==undefined&&(!Array.isArray(order.materials)||!order.materials.every(record)))stop();
      for(const key of ['voyage','exportQuote','importOffers','exportReceivable']){
        if(order[key]!==undefined&&!record(order[key]))stop();
      }
      if(order.importOffers)checkBasis(order.importOffers);
      if(order.voyage){
        const v=order.voyage,lines=decode(v.lineDrafts);
        for(const key of amounts){
          if(lines[key]!==undefined&&(!Array.isArray(lines[key])||!lines[key].every(record)))stop('问卷单据行格式异常');
        }
        decode(v.quoteModes);
        decode(v.saleAlternatives);
        decode(v.dutyRows,true);
      }
      orders.set(order.id,order);
    }
    if(orders.size?!orders.has(book.active):book.active!=='')stop('当前测算编号与订单簿不符');
    return orders;
  }

  function same(a,b){
    if(a===b)return true;
    if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
    const keys=Object.keys(a);
    return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&same(a[k],b[k]));
  }

  function newer(a,b){
    if(Number.isFinite(a)&&Number.isFinite(b))return Math.max(a,b);
    const iso=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(v)&&Number.isFinite(Date.parse(v));
    if(!iso(a)||!iso(b))stop('两页的更新时间无法核对');
    return Date.parse(a)>=Date.parse(b)?a:b;
  }

  function decode(text,rows=false){
    if(text===undefined||text==='')return rows?[]:{};
    const reason='问卷明细格式异常';
    if(typeof text!=='string')stop(reason);
    let parsed;
    try{parsed=JSON.parse(text);}catch{stop(reason);}
    if(rows ? !Array.isArray(parsed)||!parsed.every(record) : !record(parsed))stop(reason);
    validate(parsed);
    return parsed;
  }

  // 仅拆解有明确结构的问卷映射。用户的自由文本即使长得像 JSON 也仍是一栏。
  function field(base,local,latest,scope,key){
    if(same(local,base))return latest;
    if(same(latest,base)||same(local,latest))return local;
    if(scope==='order'&&key==='updated')return newer(local,latest);
    if(scope==='order'&&key==='exportReceivable')stop('两页都修改了同一份回款记录，不能拼接金额和核对日期');
    if(scope==='order'&&key==='importOffers'){
      // 一方确认含费或切回分项，只能使用当时完整看过的本单报价。
      for(const name of ['priceBasisA','priceBasisB']){
        if([local,latest].some(o=>o?.[name]!==base?.[name]&&o?.[name]!=='review'))
          stop('两页同时修改了进口报价，请重新确认单价是否含到厂费用');
      }
    }
    if(scope==='voyage'&&['lineDrafts','quoteModes','saleAlternatives'].includes(key)){
      if(!local||!latest)stop(conflict);
      return JSON.stringify(fields(decode(base),decode(local),decode(latest)));
    }
    if((base===undefined||record(base))&&record(local)&&record(latest)){
      return fields(base||{},local,latest,scope==='order'&&key==='voyage'?'voyage':'');
    }
    if(Array.isArray(local)||Array.isArray(latest))stop('两页都修改了同一组明细，无法逐行核对');
    stop(conflict);
  }

  function fields(base,local,latest,scope){
    const keys=new Set([...Object.keys(base),...Object.keys(local),...Object.keys(latest)]);
    const result={};
    for(const key of keys){
      if(scope==='book'&&key==='orders')continue;
      // 已排除非 JSON 输入，undefined 在这里仅表示该键不存在。
      const own=obj=>Object.hasOwn(obj,key)?obj[key]:undefined;
      const value=field(own(base),own(local),own(latest),scope,key);
      if(value!==undefined)result[key]=value;
    }
    return result;
  }

  // 同一类别的合计、明细和采用方式应能在其中一页完整找到，不能逐键拼出第三种报价。
  function quoteGroups(order){
    const v=order.voyage||{},lines=decode(v.lineDrafts),modes=decode(v.quoteModes);
    const amount=kind=>order.materials?.find(row=>row.voyageAggregate===kind)?.amount;
    return amounts.map(key=>[
      v[key],lines[key],modes[key],modes[key+'BeforeUnknown'],
      key==='sale'?order.sale:amount(key==='imported'?'import':'domestic'),
      key==='sale'?v.saleBasis:undefined,
      key==='imported'?order.draftComposer?.dutyTrial?.value:undefined
    ]);
  }

  function verifyOrder(local,latest,out){
    const [left,right,merged]=[local,latest,out].map(quoteGroups);
    if(merged.some((group,i)=>!same(group,left[i])&&!same(group,right[i])))stop('报价合计与对应单据行需要一起确认');
    for(const [name,suffix] of [['exportQuote',''],['importOffers','A'],['importOffers','B']]){
      const currency='currency'+suffix;
      if(local[name]?.[currency]===latest[name]?.[currency])continue;
      const keys=[currency,'price'+suffix,'fx'+suffix];
      if(![local,latest].some(o=>keys.every(k=>same(o[name]?.[k],out[name]?.[k]))))stop('报价币种已变化，需重新确认单价和汇率');
    }
    for(const side of ['A','B']){
      const keys=charges.map(k=>k+side);
      if(out.importOffers?.['priceBasis'+side])
        keys.push('priceBasis'+side,'price'+side,'currency'+side,'item','qty','unit','place');
      if(![local,latest].some(o=>keys.every(k=>same(o.importOffers?.[k],out.importOffers?.[k]))))
        stop('两页修改了同一家到厂报价的关联费用或计价依据');
    }
  }

  function mergeOrder(base,local,latest){
    if(!base)return local||latest;
    for(const key of ['priceBasisA','priceBasisB']){
      if(base.importOffers?.[key]&&[local,latest].some(o=>o.importOffers?.[key]===undefined))
        stop('到厂报价缺少原来的计价依据，请明确确认是否切回分项');
    }
    if(same(base,local))return latest;
    if(same(base,latest)||same(local,latest))return local;
    const out=fields(base,local,latest,'order');
    verifyOrder(local,latest,out);
    return out;
  }

  // 按原有编号判断是否改序。新增项按所在间隙插回，绝不拿数组下标对应订单。
  function sequence(base,local,latest){
    for(const id of base.keys())if(!local.has(id)||!latest.has(id))stop('原有测算缺失，无法合并');
    for(const id of local.keys())if(!base.has(id)&&latest.has(id))stop('两页新增了相同的测算编号');
    const existing=map=>[...map.keys()].filter(id=>base.has(id));
    const original=[...base.keys()],left=existing(local),right=existing(latest);
    const moved='两页的订单顺序无法核对';
    if(!same(left,right)&&!same(left,original)&&!same(right,original))stop(moved);
    const core=same(left,original)?right:left;
    const position=new Map(core.map((id,i)=>[id,i]));
    const slots=Array.from({length:core.length+1},()=>[]);
    for(const map of [local,latest]){
      const order=map===local?left:right;
      let cursor=0,last=0;
      for(const id of map.keys()){
        if(base.has(id)){cursor++;continue;}
        let slot=cursor;
        if(cursor&&cursor<core.length){
          slot=position.get(order[cursor]);
          if(order[cursor-1]!==core[slot-1])stop(moved);
        }
        if(slot<last)stop(moved);
        slots[slot].push(id);
        last=slot;
      }
    }
    core.forEach((id,i)=>slots[i].push(id));
    return slots.flat();
  }

  function merge(base,local,latest){
    try{
      const [before,left,right]=[base,local,latest].map(index);
      const ids=sequence(before,left,right);
      const book=fields(base,local,latest,'book');
      book.orders=ids.map(id=>mergeOrder(before.get(id),left.get(id),right.get(id)));
      // 输出不共享任何输入引用，调用者可以独立保留已确认快照。
      return {ok:true,book:JSON.parse(JSON.stringify(book)),error:''};
    }catch(error){
      const reason=error instanceof MergeError?error.message:invalid;
      return {ok:false,book:null,error:reason+'。请刷新核对后再保存。'};
    }
  }

  const api={merge};
  root.HainanDeskMerge=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
