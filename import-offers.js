// 两张报价只共享同一批货的需求。港后费用、另列税款不进入进口料件行。
(function(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./document-quote.js'));
  else root.HainanImportOffers = factory(root.HainanDocumentQuote);
})(typeof self !== 'undefined' ? self : this, function(doc) {
  'use strict';
  const scale = 1000000n;
  const round = (n,d)=>(n*2n+d)/(d*2n);
  const fields = {item:'品名与规格',unit:'单位',place:'到厂验收点',qty:'本批数量',deadline:'交期要求',common:'共同费用',
    scope:'比较范围',label:'供应商',currency:'币种',price:'货款单价',priceBasis:'计价范围',fx:'折算汇率',freight:'国际运费',insurance:'保险费',
    port:'港杂费',truck:'到厂短驳费',tax:'另列税款',days:'到厂验收天数',advance:'首付比例'};
  const sideName = side=>side==='A'?'甲':'乙';
  const labelOf = key=>fields[key] || fields[key.slice(0,-1)] || '报价';
  const text = (raw,key)=>typeof raw[key]==='string' ? raw[key].trim() : '';
  const invalid = (raw,key)=>raw[key]!==undefined && typeof raw[key]!=='string';

  function numeric(raw,key,errors,places=2,positive=false,max) {
    const s=text(raw,key);
    if (!s && !invalid(raw,key)) return null;
    const match=/^(\d{1,12})(?:\.(\d+))?$/.exec(s);
    if (match && (match[2]||'').length<=places && (places!==0 || s.length<=5)) {
      const scaled=BigInt(match[1]+(match[2]||'').padEnd(places,'0'));
      if ((!positive || scaled>0n) && (max===undefined || scaled<=max)) return scaled;
    }
    const rule=places===0 ? '0 至 99999 的整数' : max===10000n ? '0 到 100 的百分数，最多两位小数'
      : (positive?'大于零':'不小于零')+'的数字，整数最多 12 位，小数最多 '+places+' 位';
    errors[key]='请把'+labelOf(key)+'填为'+rule+'。';
    return null;
  }

  function priceBasis(raw,side) {
    const key='priceBasis'+side;
    // 旧单没有标记。异常值和继承的标记都不能当成已拆开的报价。
    return key in raw ? Object.getOwnPropertyDescriptor(raw,key)?.value : '';
  }
  function quoteRow(raw,side) {
    const read=key=>text(raw,key+side);
    return {...doc.empty('unit'),currency:read('currency')||'CNY',unitPrice:read('price'),
      quantity:text(raw,'qty'),unit:text(raw,'unit'),exchange:read('fx'),
      freightAmount:read('freight'),insuranceAmount:read('insurance'),
      freightStatus:'extra',insuranceStatus:'extra'};
  }
  function documentLine(raw,side) {
    if (!raw || typeof raw!=='object' || Array.isArray(raw) || !['A','B'].includes(side)) return null;
    return priceBasis(raw,side)==='' ? quoteRow(raw,side) : null;
  }
  function offer(raw,side,shared,errors) {
    const key=name=>name+side;
    const row=quoteRow(raw,side);
    const basis=priceBasis(raw,side), delivered=basis==='delivered';
    const missing=[];
    const need=(name,n)=>{if(n===null)missing.push(key(name));return n;};
    const num=(name,...args)=>need(name,numeric(raw,key(name),errors,...args));
    const label=text(raw,key('label'))||sideName(side);
    if (invalid(raw,key('label'))||label.length>36) errors[key('label')]='供应商名称最多 36 字。';
    const currency=row.currency;
    if (invalid(raw,key('currency')) || !Object.hasOwn(doc.currencies,currency)) {
      errors[key('currency')]='请选择报价币种。';
      missing.push(key('currency'));
    }
    const price=num('price',6,true);
    const fx=currency==='CNY'?scale:num('fx',6,true);
    function fee(name) {
      if (basis==='') return num(name);
      if (!delivered) return null;
      const field=key(name);
      // 含费时只在本次计算中免加四项。保留空栏和原有的零，便于切回逐项。
      if (!(field in raw) || raw[field]==='') return 0n;
      if (numeric(raw,field,errors)===0n && raw[field]===text(raw,field)) return 0n;
      errors[field]=errors[field]||'到厂单价已含'+labelOf(field)+'，请先核对是否还要另付。';
      return null;
    }
    const freight=fee('freight'), insurance=fee('insurance');
    const port=fee('port'), truck=fee('truck'), tax=num('tax');
    const days=num('days',0,false,99999n), advance=num('advance',2,false,10000n);
    const result={label,currency,gross:null,document:null,subtotal:null,total:null,perUnit:null,advance:null,
      days:days===null?null:Number(days),slack:days===null||shared.deadline===null?null:Number(shared.deadline-days),missing};
    if (shared.qty===null) missing.push('qty');
    if (shared.common===null) missing.push('common');
    if (basis!=='' && (!delivered || price===null || [freight,insurance,port,truck].includes(null))) {
      const field=key('priceBasis');
      missing.unshift(field);
      if (basis!=='review') errors[field]=!delivered?'请重新确认计价范围。':
        price===null?'请先核对报价单价。':'另付费用与到厂整价不符，请先核对计价范围。';
      return result;
    }
    if (shared.qty===null || price===null || fx===null || errors[key('currency')]) return result;
    let gross;
    try {
      gross=doc.calculate('imported',{...row,freightStatus:'included',insuranceStatus:'included'});
    } catch (e) {
      errors[key('price')]=e.message;
      missing.push(key('price'));
      return result;
    }
    if (!gross) {
      errors[key('price')]='整批货款折合不足半分，请核对计价单位、数量和汇率。';
      missing.push(key('price'));
      return result;
    }
    result.gross=Number(gross);
    if (advance!==null) result.advance=Number(round(gross*advance,10000n));
    let amount=gross;
    if (!delivered) {
      if (freight===null || insurance===null) return result;
      try { amount=doc.calculate('imported',row); }
      catch (e) {
        const field=key(insurance>0n?'insurance':'freight');
        errors[field]='请核对货款与运保费合计。'+e.message;
        missing.push(field);
        return result;
      }
      result.document=Number(amount);
    }
    if (port===null || truck===null || shared.common===null) return result;
    const subtotal=amount+port+truck+shared.common;
    result.subtotal=Number(subtotal);
    if (tax===null) return result;
    const total=subtotal+tax;
    result.total=Number(total);
    const perUnit=round(total*scale,shared.qty);
    if (perUnit<=BigInt(Number.MAX_SAFE_INTEGER)) result.perUnit=Number(perUnit);
    else errors.qty='每单位金额过大，请核对数量和计量单位。';
    return result;
  }
  function evaluate(raw) {
    if (!raw || typeof raw!=='object' || Array.isArray(raw)) raw={};
    const errors={};
    const shared={qty:numeric(raw,'qty',errors,6,true),common:numeric(raw,'common',errors),deadline:numeric(raw,'deadline',errors,0,false,99999n)};
    for (const name of ['item','place','unit']) {
      const limit=name==='unit'?12:80;
      if (invalid(raw,name)||text(raw,name).length>limit) errors[name]=fields[name]+'最多 '+limit+' 字。';
    }
    if (invalid(raw,'scope') || !['','same','different'].includes(text(raw,'scope'))) errors.scope='请重新核对交货范围。';
    const A=offer(raw,'A',shared,errors), B=offer(raw,'B',shared,errors);
    const missingScope=['item','qty','unit','place','scope'].filter(name=>!text(raw,name)||errors[name]||name==='scope'&&text(raw,name)!=='same');
    const same=!missingScope.length;
    const difference=name=>same && A[name]!==null && B[name]!==null ? A[name]-B[name] : null;
    const delta=difference('total');
    const cheaper=delta===null?'':delta<0?'A':delta>0?'B':'tie';
    const timing=!same||A.slack===null||B.slack===null?'unknown':A.slack>=0?(B.slack>=0?'both':'A'):(B.slack>=0?'B':'neither');
    return {errors,A,B,same,delta,subtotalDelta:difference('subtotal'),advanceDelta:difference('advance'),timing,cheaper,missingScope};
  }
  return {evaluate,documentLine,labelOf};
});
