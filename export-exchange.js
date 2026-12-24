// 只比较本批报价和用户给出的折算假设。已定折算额不能当作已到账金额。
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.HainanExportExchange=factory();
})(globalThis,function(){
  'use strict';
  const scale=1000000n,percent=10000n;
  const fail=(field,error)=>({ok:false,error,field});
  const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
  const blank=value=>value===undefined||typeof value==='string'&&!value.trim();

  // 沿用报价的数量三位、单价两位、汇率六位。整批金额可长于原单的单价。
  function read(value,places=2,digits=12){
    if(typeof value!=='string')return null;
    const text=value.trim();
    if(text.length>digits+Math.floor((digits-1)/3)+1+places||
       !/^(?:\d+|\d{1,3}(?:[,，]\d{3})+)(?:\.\d+)?$/u.test(text))return null;
    const [whole,part='']=text.replace(/[,，]/gu,'').split('.');
    if(whole.length>digits||part.length>places)return null;
    return BigInt(whole+part.padEnd(places,'0'));
  }
  function decimal(value,places=2){
    const digits=(value<0n?-value:value).toString().padStart(places+1,'0');
    return (value<0n?'-':'')+digits.slice(0,-places)+'.'+digits.slice(-places);
  }
  function rounded(n,d){
    const cents=((n<0n?-n:n)*2n+d)/(2n*d);
    return decimal(n<0n?-cents:cents);
  }
  const foreign=(currency,cents)=>currency==='JPY'?String(cents/100n):decimal(cents);

  function quotation(raw){
    if(!record(raw))return fail('','请先核对本单出口报价。');
    const currency=typeof raw.currency==='string'?raw.currency.trim():'';
    if(currency==='CNY')return fail('currency','本单按人民币报价，无需折算外币。');
    if(!['USD','EUR','HKD','JPY','GBP'].includes(currency))return fail('currency','请先核对本单的外币报价币种。');
    const qty=read(raw.qty,3),price=read(raw.price);
    if(!qty)return fail('qty','请先核对本单数量，须大于 0，最多三位小数。');
    if(!price)return fail('price','请先核对客户单价，须大于 0，最多两位小数。');
    const product=qty*price;
    if(product%(currency==='JPY'?100000n:1000n)){
      const minimum=currency==='JPY'?'整日元':'原币小数点后两位';
      return fail('price','按数量和单价算出的整批金额无法精确到'+minimum+'，请先核对原币总额。');
    }
    return {ok:true,currency,total:product/1000n};
  }
  function basis(raw){
    const source=quotation(raw);
    if(!source.ok)return source;
    return {ok:true,currency:source.currency,total:foreign(source.currency,source.total)};
  }

  function settlement(request,currency,total,portionOnly=false){
    if(!record(request))return fail('fixed','请确认已确定折算金额的原币部分，整批未定请填 0。');
    // 费用和已定金额必须由调用方明确给出，不能从原型继承默认零值。
    const field=key=>Object.getOwnPropertyDescriptor(request,key)?.value;
    const fixed=read(field('fixed'),2,24);
    if(fixed===null)return fail('fixed','请填写已确定折算的原币金额，整批未定请填 0。');
    if(currency==='JPY'&&fixed%100n)return fail('fixed','已确定折算的部分请按整日元填写。');
    if(fixed>total)return fail('fixed','已确定折算的原币金额不能超过整批报价。');
    const cny=read(field('cny'),2,36);
    if(cny===null)return fail('cny','请核对该笔未扣费的人民币金额，没有确定折算的部分请填 0。');
    if(!fixed&&cny)return fail('cny','整批汇率未定，对应的人民币金额也应为 0。');
    if(fixed&&!cny)return fail('cny','已有确定折算的原币金额，未扣费人民币金额应大于 0。');
    const remaining=total-fixed,inputRate=field('rate');
    if(portionOnly)return {ok:true,remaining:foreign(currency,remaining)};
    let rate=0n;
    if(remaining){
      rate=read(inputRate,6,20);
      if(!rate)return fail('rate','请填写未定部分每 1 '+currency+' 折多少人民币，须大于 0，最多六位小数。');
    }else if(typeof inputRate!=='string'||inputRate.trim()){
      return fail('rate','整批折算额已确定，请将未定部分的汇率留空。');
    }
    const fee=read(field('fee'));
    if(fee===null)return fail('fee','请核对尚未计入的人民币费用，最多两位小数，确认没有请填 0。');
    return {ok:true,remaining,cny,fee,revenue:cny*scale+remaining*rate};
  }

  // 收入单位为百万分之一人民币分。判定和差额均不使用展示金额。
  function compare(route,deal,target,difference){
    const {cny,remaining,revenue,fee}=deal;
    const cost=route.cost+fee,profit=revenue-cost*scale;
    function threshold(goal){
      if(!remaining||goal===null)return null;
      const keep=percent-goal;
      const gap=cost*percent-cny*keep;
      if(gap<=0n)return '0.000000';
      const divisor=remaining*keep;
      return decimal((gap*scale+divisor-1n)/divisor,6);
    }
    return {id:route.id,label:route.label,cost:decimal(cost),profit:rounded(profit,scale),
      margin:rounded(profit*percent,revenue),meetsTarget:target===null?null:profit*percent>=target*revenue,
      difference,breakEvenRate:threshold(0n),targetRate:threshold(target)};
  }
  function evaluate(raw,request){
    const source=quotation(raw);
    if(!source.ok)return source;
    const {currency,total}=source;
    const deal=settlement(request,currency,total);
    if(!deal.ok)return deal;
    const fx=blank(raw.fx)?null:read(raw.fx,6);
    if(!blank(raw.fx)&&!fx)return fail('fx','请核对原报价折算汇率，未填写可留空。');
    const target=blank(raw.target)?null:read(raw.target);
    if(!blank(raw.target)&&(target===null||target>=percent))return fail('target','目标毛利率须在 0% 至 100% 之间，不含 100%，最多两位小数。');
    const goods=read(raw.goods),common=read(raw.common);
    if(goods===null)return fail('goods','请先核对整批货物成本。');
    if(common===null)return fail('common','请先核对两路共同费用，确认没有请填 0。');
    // 同一路线原成本抵消。手续费仅在新毛利中扣一次。
    const difference=fx===null?null:rounded(deal.revenue-total*fx-deal.fee*scale,scale);
    const options=[];
    for(const id of ['A','B']){
      const scope=raw['scope'+id],fee=read(raw['fee'+id]);
      if(fee===null||(!blank(scope)&&(typeof scope!=='string'||scope.trim()!=='full')))continue;
      const name=raw['label'+id];
      const label=typeof name==='string'&&name.trim().slice(0,36)||'方案 '+id;
      options.push(compare({id,label,cost:goods+common+fee},deal,target,difference));
    }
    if(!options.length)return fail('','请先核对至少一条到约定交货点的全程费用。');
    return {ok:true,currency,total:foreign(currency,total),remaining:foreign(currency,deal.remaining),
      revenue:rounded(deal.revenue,scale),target:target===null?null:decimal(target),options};
  }
  function portion(raw,request){
    const source=quotation(raw);
    return source.ok?settlement(request,source.currency,source.total,true):source;
  }
  return {basis,evaluate,portion};
});
