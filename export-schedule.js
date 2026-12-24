// 只核本单预计日期。起算当天为第 0 天，统一按自然日计算，不把发运当作签收。
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./export-quote.js'));
  else root.HainanExportSchedule=factory(root.HainanExportQuote);
})(globalThis,function(quote){
  'use strict';
  const day=86400000;
  const points={receipt:'签收',acceptance:'验收',included:'验收',shipment:'装运'};
  const allowed=new Set(['ready','due','delay','extension','point','acceptDays','shipA','shipB']);
  const need=(field,error)=>({ok:false,need:field,error});
  const record=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
  const populated=value=>value!==undefined&&value!=='';
  const count=value=>typeof value==='string'&&/^\d{1,5}$/.test(value)?Number(value):null;
  function calendar(value){
    if(typeof value!=='string'||!/^\d{4}-\d\d-\d\d$/.test(value)||value<'1900-01-01')return null;
    const stamp=Date.parse(value+'T00:00:00Z');
    return Number.isFinite(stamp)&&new Date(stamp).toISOString().slice(0,10)===value?stamp/day:null;
  }
  const latest=calendar('9999-12-31');
  function timing(raw,terms){
    const {ready,due,delay,extension}=terms;
    if(populated(delay)||populated(extension)){
      if(populated(ready)||populated(due))return need('ready','已有起算日和截止日，请不要再扣一次延误。');
      const budget=count(raw.deadline);
      if(budget===null)return need('deadline','原约定有多少个自然日？');
      const lost=count(delay);
      if(lost===null)return need('delay','实际晚了多少天？请按自然日填 0 至 99999 的整数。');
      if(extension!=='move'&&extension!=='fixed')return need('extension','客户的截止日保持不变，还是同意顺延同样的天数？');
      return {ok:true,start:null,available:budget-(extension==='fixed'?lost:0)};
    }
    const start=calendar(ready),end=calendar(due);
    if(start===null)return need('ready','付款、图纸等约定条件哪一天能全部满足？请核对起算日。');
    if(end===null)return need('due','客户最晚要哪一天交付？请核对截止日。');
    return {ok:true,start,available:end-start};
  }
  function assess(raw,terms){
    if(!record(raw)||!record(terms))return need('ready','请先核对本单和交期约定。');
    for(const [key,value] of Object.entries(terms)){
      if(!allowed.has(key)||typeof value!=='string')return need(allowed.has(key)?key:'point','请核对交期条件和输入格式。');
    }
    const clock=timing(raw,terms);
    if(!clock.ok)return clock;
    const {start,available}=clock,{point}=terms;
    if(typeof point!=='string'||!Object.hasOwn(points,point))return need('point','客户按装运、签收还是验收认定交付？');
    if(point!=='acceptance'&&populated(terms.acceptDays))
      return need('point','请确认原天数是否已含验收，不能重复计入。');
    if(point!=='shipment'&&[terms.shipA,terms.shipB].some(populated))
      return need('point','装运日不能代替签收日或验收日，请分别核对。');
    const extra=point==='acceptance'?count(terms.acceptDays):0;
    if(extra===null)return need('acceptDays','签收后还要几天完成验收？当天完成填 0。');
    const rows=quote.evaluate(raw).options.map(({id,days:toDoor})=>{
      const pending=reason=>({id,reason,days:null,date:'',slack:null});
      let days,date='';
      if(point==='shipment'){
        const ship=calendar(terms['ship'+id]);
        if(ship===null)return pending('请核实装运日，不能用备妥日或到货天数推算');
        if(start===null)return pending('请按实际起算日、装运日和截止日核对');
        if(ship<start)return pending('装运日早于起算日，请核对');
        days=ship-start;
      }else{
        const scope=raw['scope'+id];
        if(populated(scope)&&(typeof scope!=='string'||scope.trim()!=='full'))
          return pending('尚未确认到约定交货点的全程天数');
        const entered=raw['days'+id];
        if(!populated(entered)||typeof entered==='string'&&!entered.trim())
          return pending('请补全程天数，当天交付填 0');
        const span=count(entered);
        if(span===null||span!==count(toDoor))return pending('请核对全程天数，填 0 至 99999 的整数');
        days=span+extra;
      }
      if(start!==null){
        if(start+days>latest)return pending('交付日超出可核对范围，请核对日期和天数');
        date=new Date((start+days)*day).toISOString().slice(0,10);
      }
      return {id,days,date,slack:available-days,reason:''};
    });
    return {ok:true,available,point,rows};
  }
  function describe(raw,terms){
    const r=assess(raw,terms);
    if(!r.ok)return r.error;
    const clock=r.available<0?'起算时已过截止日 '+(-r.available)+' 天':'可用 '+r.available+' 天';
    const label=points[r.point];
    const lines=r.rows.map(({id,reason,days,date,slack})=>{
      const title='方案 '+id+' ';
      if(reason)return title+reason+'。';
      const gap=slack===0?'恰好到期':slack>0?'提前 '+slack+' 天':'晚 '+(-slack)+' 天';
      return title+'预计'+(date?' '+date+' ':'第 '+days+' 天')+label+'，'+gap+'。';
    });
    return '按自然日试算，'+clock+'。'+lines.join('');
  }
  return {assess,describe,dayNumber:calendar};
});
