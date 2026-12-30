// All cash comparisons use cents. Do not infer a payable rate from an HS code.
(function(root) {
  'use strict';
  function decimal(raw, precision, signed=false) {
    const s=String(raw??'').trim();
    if (!/^-?\d{1,12}(?:\.\d+)?$/.test(s) || (!signed && s.startsWith('-'))) return null;
    const [whole, part='']=s.replace('-','').split('.');
    if(part.length>precision)return null;
    return BigInt(whole+part.padEnd(precision,'0'))*(s.startsWith('-')?-1n:1n);
  }
  const ratio=(top,base)=>base>0n?(top+base/2n)/base:null;
  function evaluate(id, mode, values) {
    const domestic=mode==='domestic';
    if(!domestic && mode!=='export')return {error:'请选择销售方向'};
    if(domestic && id==='beef')return {error:'先核对进口牛肉保障措施，暂不估算内销减免。'};
    const fields=domestic?['base','rate']:['gain'];
    const money={};
    for(const field of fields.concat(['transport','operate','other','setup'])){
      const value=decimal(values[field],field==='rate'?4:2,field==='gain');
      if(value===null || (field==='base' && value===0n) || (field==='rate' && value>1000000n)){
        return {field,error:field==='rate'?'请填 0 至 100 的百分数，最多四位小数。':
          field==='base'?'请填大于零的全年计税金额。':'请用元填写，最多两位小数。没有这项请填 0。'};
      }
      money[field]=value;
    }
    const gross=domestic?ratio(money.base*money.rate,1000000n):money.gain;
    const cost=money.transport+money.operate+money.other;
    const net=gross-cost;
    return {gross,cost,net,first:net-money.setup,setup:money.setup,
      months:net>0n?(12n*money.setup+net-1n)/net:null,
      threshold:domestic?(cost*1000000n+money.base-1n)/money.base:null};
  }
  const api={evaluate};
  if(typeof module==='object')module.exports=api;
  else root.OpportunityMath=api;
})(typeof window==='object'?window:null);
