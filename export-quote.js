// 只计算买卖双方已经给出的商业条件。两条走法同批、同交付点、同收款口径。
(function(root) {
  'use strict';
  const codes=['CNY','USD','EUR','HKD','JPY','GBP'];
  const clean=value=>typeof value==='string'?value.trim():value==null?'':typeof value==='number'?String(value):'无效输入';
  const positive=value=>value<0n?-value:value;
  function decimal(n) {
    const digits=positive(n).toString().padStart(3,'0');
    return (n<0n?'-':'')+digits.slice(0,-2)+'.'+digits.slice(-2);
  }
  function round(n,d) { return decimal((n<0n?-1n:1n)*((positive(n)*2n+d)/(2n*d))); }
  const minimum=(n,d)=>decimal((n+d-1n)/d);
  const amount=value=>value.replace(/\B(?=(\d{3})+\.)/g,',');

  // 助手、核对单和网页必须选中同一条路线。优先交期已核齐的，再比较同批整批成本。
  function bestRoute(priced){
    const eligible=priced.filter(x=>x.onTime!==false);
    const onTime=eligible.filter(x=>x.onTime);
    return (onTime.length?onTime:eligible).reduce((best,row)=>
      !best||BigInt(row.cost.replace('.',''))<BigInt(best.cost.replace('.',''))?row:best,null);
  }
  function floorText({target,currency,unit},row){
    return (target===null?'保本单价':'达到 '+target+'% 至少报')+' '+currency+' '+
      amount(row.floor??row.breakEven)+' / '+(unit||'单位')+'。';
  }
  function verdict(data) {
    const {errors,missing,options,deadline,revenue}=data;
    const issue=Object.values(errors)[0];
    if(issue)return issue+'，请核对后再决定是否接单。';
    const priced=options.filter(x=>x.breakEven!==null);
    const timed=options.filter(x=>x.onTime!==null);
    if(!priced.length)return '先补'+missing.slice(0,2).join('、')+'，就能继续倒算报价。';
    if(timed.length===2&&timed.every(x=>!x.onTime))return '两条路线都赶不上交期。先问能否加急，或与客户协商延后交货。';
    const best=bestRoute(priced);
    if(!best)return '已算价的走法赶不上交期。先问加急费用和时间，或补齐另一条路线的成本。';
    const timing=best.onTime?(best.days===deadline?'刚好按时，没有缓冲':'按填写的天数赶得上交期'):'交期还需确认';
    const late=priced.find(x=>x.onTime===false);
    const short=best.headroom?.startsWith('-');
    const cash=short?'按尾款前付清成本试算，资金还差 '+amount(best.headroom.slice(1))+' 元。先核对付款节点或谈预付。':'';
    const lead=(late?late.label+' 赶不上，':'')+best.label+' '+timing+'。'+cash;
    const threshold=floorText(data,best);
    if(revenue===null)return lead+threshold+'补客户单价可看整批毛利。';
    const profit=best.profit;
    const sign=profit.startsWith('-')?'亏损':'毛利';
    const result='按客户价整批'+sign+' '+amount(profit.replace('-',''))+' 元';
    if(best.meetsTarget===false)return lead+result+'，未达目标。'+threshold;
    if(best.meetsTarget===true)return lead+result+'，达到所填毛利目标。'+threshold;
    return lead+result+'。'+threshold;
  }

  function quoteFocus(raw,data){
    if(Object.keys(data.errors).length||data.revenue===null)return null;
    const row=bestRoute(data.options.filter(x=>x.breakEven!==null));
    if(!row)return null;
    const due=!row.onTime?'交期待确认':row.days===data.deadline?'刚好按时，没有缓冲':'预计按时';
    const profit=(row.profit.startsWith('-')?'整批亏损 ':'整批毛利 ')+amount(row.profit.replace('-',''))+' 元';
    const goal=row.meetsTarget===null?'。':row.meetsTarget?'，已达标。':'，未达目标。';
    const headline=row.label+' '+due+'，'+profit+goal+floorText(data,row);
    const notes=[];
    const short=row.headroom?.startsWith('-');
    if(short)notes.push('按尾款前付清成本'+(data.advance==='0.00'?'':'、预付可用')+'试算，还差 '+amount(row.headroom.slice(1))+' 元。');
    for(const other of data.options){
      if(other===row)continue;
      const scope=clean(raw['scope'+other.id]);
      if(scope==='partial')notes.push(other.label+' 只到港或中途点，待补全程费用和天数。');
      else if(scope==='unknown')notes.push(other.label+' 需核实全程费用和天数。');
      else if(other.onTime===false)notes.push(other.label+' 赶不上交期。');
    }
    const next=short?'funding':!row.onTime?'timing':row.headroom===null?'funding':'letter';
    return {headline,notes,next};
  }

  function deliverySummary(raw,data){
    const {deadline,options,errors}=data;
    const lines=[];
    const pending=[];
    const fees=[];
    for(const row of options){
      const {id,label,days}=row;
      const scope=clean(raw['scope'+id])||'full';
      if(scope!=='full'){
        pending.push(label+' 的费用和用时还没核到交货点。');
        continue;
      }
      if(days!==null){
        const diff=deadline===null?null:Number(deadline)-Number(days);
        const timing=diff===null?'交期待定':diff===0?'刚好按时，没有缓冲':diff>0?'可提前 '+diff+' 天':'晚 '+(-diff)+' 天';
        const profit=row.profit===null?'':(row.profit.startsWith('-')?'整批亏损 ':'整批毛利 ')+
          amount(row.profit.replace('-',''))+' 元'+(row.meetsTarget===false?'，未达目标':row.meetsTarget?'，达到目标':'')+'。';
        const cash=row.headroom?.startsWith('-')?'资金还差 '+amount(row.headroom.slice(1))+' 元。':'';
        const line=label+' 需 '+days+' 天，'+timing+(profit?'，'+profit:'。')+cash;
        if(row.onTime===false)pending.push(line);
        else lines.push(line);
      }
      const fee=clean(raw['fee'+id]);
      if(fee&&!errors['fee'+id]){
        const [whole,part='']=fee.replace(/[,，]/g,'').split('.');
        fees.push({label,cents:BigInt(whole+part.padEnd(2,'0'))});
      }
    }
    lines.push(...pending);
    if(fees.length===2){
      const delta=fees[0].cents-fees[1].cents;
      lines.push(delta===0n?'两路另付费用相同。':fees[delta<0n?0:1].label+' 另付费用少 '+amount(decimal(positive(delta)))+' 元。');
    }
    return lines.join('')||'先填一条路线的全程天数，再和客户要求的时间比较。';
  }
  // 毛利上限用未舍入的收入。垫资仍按原成本算，不预先抵扣尚未谈成的降价。
  function limits({cost,fee,scale,revenue,target,funds}){
    const out={cap:null,cut:null,extra:null,other:null,required:null,minRate:null,fullGap:null};
    if(cost===null||revenue===null)return out;
    if(target!==null){
      const cap=revenue*(10000n-target)/(scale*10000n);
      const left=cap-(cost-fee);
      out.cap=decimal(cap);
      out.cut=decimal(cost>cap?cost-cap:0n);
      if(left>=0n)out.extra=decimal(left);
      out.other=decimal(left<0n?-left:0n);
    }
    if(funds!==null){
      const due=cost>funds?cost-funds:0n;
      out.required=decimal(due);
      // 预付款折算规则以人民币分四舍五入。实际金额达到应收分数减半分时即够。
      const rate=due===0n?0n:((2n*due-1n)*5000n*scale+revenue-1n)/revenue;
      if(rate<=10000n)out.minRate=decimal(rate);
      out.fullGap=decimal(rate>10000n?due-(revenue+scale/2n)/scale:0n);
    }
    return out;
  }
  function calculate(raw,forNegotiation) {
    const fields=raw&&typeof raw==='object'?raw:{};
    const errors={},missing=[];
    const currency=clean(fields.currency)||'CNY';
    const unit=clean(fields.unit).slice(0,12);
    if(!codes.includes(currency))errors.currency='请选择报价币种';
    function number(key,name,places,required=false,mustBePositive=false) {
      const source=clean(fields[key]);
      if(!source) {
        if(required)missing.push(name);
        return null;
      }
      const valid=source.length<=24&&/^(?:\d+|\d{1,3}(?:[,，]\d{3})+)(?:\.\d+)?$/.test(source);
      const [whole,frac='']=valid?source.replace(/[,，]/g,'').split('.'):[''];
      if(!valid||whole.length>12||frac.length>places) {
        errors[key]=name+'请填'+(places?'最多 '+places+' 位小数的非负数':'非负整数')+'，整数部分最多 12 位';
        return null;
      }
      const result=BigInt(whole+frac.padEnd(places,'0'));
      if(mustBePositive&&!result) {
        errors[key]=name+'需大于 0';
        return null;
      }
      return result;
    }
    const qty=number('qty','数量',3,true,true);
    const fx=errors.currency?null:currency==='CNY'?1000000n:number('fx','折算汇率',6,true,true);
    const goods=number('goods','整批货物成本',2,true);
    const common=number('common','两路共同费用',2,true);
    const price=number('price','客户单价',2,false,true);
    let target=number('target','目标毛利率',2);
    if(target!==null&&target>=10000n) {
      errors.target='目标毛利率应低于 100%';
      target=null;
    }
    const deadline=number('deadline','可用天数',0);
    let deposit=number('deposit','客户预付比例',2);
    if(deposit!==null&&deposit>10000n){
      errors.deposit='预付比例不能超过 100%';
      deposit=null;
    }
    const funds=number('funds','本单可用资金',2);
    // 数量千分位 × 汇率百万分位。使用未舍入的人民币收入判断达标与否。
    const scale=1000000000n;
    const factor=qty!==null&&fx!==null?qty*fx:null;
    const revenue=factor!==null&&price!==null?factor*price:null;
    // 先将可动用的预付款折为人民币分，再从已确认的整批支出中扣除。
    const advance=deposit===null||revenue===null?null:(revenue*deposit+scale*5000n)/(scale*10000n);
    const gaps=[];
    const options=['A','B'].map(id=>{
      const label=clean(fields['label'+id]).slice(0,36)||'方案 '+id;
      const scope=clean(fields['scope'+id])||'full';
      if(!['full','partial','unknown'].includes(scope))errors['scope'+id]='请确认方案 '+id+' 的交货范围';
      if(scope!=='full'){
        const gap=scope==='partial'?'只报到港或中途点，需补到约定交货点的费用和天数':'需核实到约定交货点的费用范围和天数';
        gaps.push(label+' '+gap);
      }
      const feeRaw=number('fee'+id,'方案 '+id+' 另付费用',2);
      const daysRaw=number('days'+id,'方案 '+id+' 天数',0);
      const fee=scope==='full'?feeRaw:null;
      const days=scope==='full'?daysRaw:null;
      const cost=goods!==null&&common!==null&&fee!==null?goods+common+fee:null;
      if(forNegotiation)return limits({cost,fee,scale,revenue,target,funds});
      const funding=advance===null||cost===null?null:cost>advance?cost-advance:0n;
      const profit=cost!==null&&revenue!==null?revenue-cost*scale:null;
      const priced=cost!==null&&factor!==null;
      return {
        id,label,cost:cost===null?null:decimal(cost),
        funding:funding===null?null:decimal(funding),
        headroom:funds===null||funding===null?null:decimal(funds-funding),
        profit:profit===null?null:round(profit,scale),
        margin:profit===null?null:round(profit*10000n,revenue),
        breakEven:priced?minimum(cost*scale,factor):null,
        floor:priced&&target!==null?minimum(cost*scale*10000n,factor*(10000n-target)):null,
        days:days===null?null:String(days),
        onTime:days===null||deadline===null?null:days<=deadline,
        meetsTarget:target===null||profit===null?null:profit*10000n>=revenue*target
      };
    });
    if(forNegotiation)return {A:options[0],B:options[1]};
    missing.push(...gaps);
    if(!clean(fields.feeA)&&!clean(fields.feeB)&&!gaps.length)missing.push('至少一条路线的另付费用');
    if(!clean(fields.price))missing.push('客户单价');
    if(!clean(fields.deadline))missing.push('可用天数');
    for(const item of options)if(clean(fields['fee'+item.id])&&!clean(fields['days'+item.id]))missing.push(item.label+' 天数');
    if(funds!==null&&deposit===null&&!errors.deposit)missing.push('客户预付比例');
    const data={currency,unit,advance:advance===null?null:decimal(advance),revenue:revenue===null?null:round(revenue,scale),
      target:target===null?null:decimal(target),deadline:deadline===null?null:String(deadline),errors,missing,options};
    const scopeNote=gaps.length?gaps.join('。')+'。':'';
    const noQuote=options.every(row=>row.breakEven===null);
    return {...data,summary:scopeNote+(noQuote&&scopeNote&&!Object.keys(errors).length?
      '暂不能用不完整的报价判断能否按时交付。':verdict(data))};
  }
  const evaluate=raw=>calculate(raw,false);
  const boundaries=raw=>calculate(raw,true);
  // 只做现金时点对照。沿用同一套按分计算的垫资结果，不动原报价或实收。
  function fundingSummary(raw,result=evaluate(raw)){
    if(Object.keys(result.errors).length||result.revenue===null)return result.summary;
    const complete=result.options.filter(row=>row.cost!==null);
    if(!complete.length)return result.summary;
    if(result.advance===null)return '还没确定预付比例。请先确认客户预付多少，没有预付填 0。';
    const funds=clean(raw.funds);
    const diff=value=>value==='0.00'?'正好够用':value.startsWith('-')?
      '资金还差 '+amount(value.slice(1))+' 元':'资金余 '+amount(value)+' 元';
    const without=evaluate({...raw,deposit:'0'});
    const money=complete.map(row=>{
      const base=without.options.find(other=>other.id===row.id);
      const compare=result.advance!=='0.00'&&row.funding!==base.funding;
      const early=funds?diff(row.headroom):'需自筹 '+amount(row.funding)+' 元';
      const late=funds?diff(base.headroom):'需自筹 '+amount(base.funding)+' 元';
      return row.label+' '+(compare?'首款先到时'+early+'，不另加首款时'+late:early)+'。';
    });
    if(result.advance!=='0.00')money.push('若先付清成本，或手头的钱已含首款，请按不另加首款核对。');
    if(complete.length===1&&result.options.find(x=>x.cost===null&&clean(raw['fee'+x.id])))
      money.push('另一条路线的全程成本还未核齐。');
    return money.join('');
  }
  root.HainanExportQuote={evaluate,deliverySummary,boundaries,fundingSummary,quoteFocus};
  if(typeof module==='object'&&module.exports)module.exports=root.HainanExportQuote;
})(globalThis);
