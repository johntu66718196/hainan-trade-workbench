// 对外正文只接收显式选给该收件人的字段。内部核对意见走独立返回值。
(function(root) {
  'use strict';
  const calc=typeof module==='object'&&module.exports?require('./export-quote.js'):root.HainanExportQuote;
  const clean=value=>typeof value==='string'?value.trim():'';
  const fail=warning=>({ready:false,warning,preview:''});
  const valid=(text,max)=>text.length<=max&&!/[\x00-\x1f\x7f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(text);
  const money=n=>{
    const digits=n.toString().padStart(3,'0');
    return digits.slice(0,-2).replace(/\B(?=(\d{3})+(?!\d))/g,',')+'.'+digits.slice(-2);
  };
  const scale=(text,places)=>{
    const [whole,part='']=text.replace(/[,，]/g,'').split('.');
    return BigInt(whole+part.padEnd(places,'0'));
  };
  // 数量按千分位、单价按分。箱价和整批报价直接算总额，不能先把折算单价舍入到分。
  function bill(raw={},input={}) {
    const reject=(error,field='billing')=>({ok:false,error,field});
    const mode=input.billing??'unit',offer=clean(input.offer);
    if(!['unit','box','lot'].includes(mode))return reject('请确认本次回价按单件、整箱还是整批。');
    const baseUnit=clean(raw.unit),count=clean(raw.qty);
    const check=calc.evaluate({...raw,price:offer});
    if(!baseUnit||!valid(baseUnit,12)||!count||check.errors.qty)return reject('请回到客户还价区，核对数量和计量单位。');
    if(check.errors.currency||check.errors.price||input.offer!=null&&typeof input.offer!=='string')
      return reject('请核对报价币种和报出单价，单价须大于零且最多两位小数。');
    let qty=count,unit=baseUnit;
    const batch=scale(count,3);
    if(mode==='box'){
      const size=clean(input.perBox),boxes=clean(input.boxes);
      if(!size||calc.evaluate({qty:size}).errors.qty)return reject('请确认每箱装多少'+baseUnit+'，须为大于零且最多三位小数的数量。','perBox');
      const pack=scale(size,3);
      if(batch%pack)return reject('按这个装箱量有尾箱。请先和客户确认尾箱如何计价，或另按整批总额回价。','perBox');
      qty=String(batch/pack);unit='箱';
      if(qty.length>12)return reject('箱数超过可计算范围，请核对装箱量。','perBox');
      if(input.boxes!=null&&typeof input.boxes!=='string'||boxes&&(!/^(?:\d+|\d{1,3}(?:[,，]\d{3})+)$/.test(boxes)||boxes.length>24||scale(boxes,0)!==batch/pack))
        return reject('整箱数与本单数量不符，按这个装箱量应为 '+qty+' 箱。请核对后再报价。','boxes');
    }else if(mode==='lot'){
      qty='1';unit='批';
    }
    const trial={...raw,qty,unit,price:offer};
    const result=mode==='unit'?check:calc.evaluate(trial);
    const portion=offer?scale(offer,2)*scale(qty,3):null;
    if(portion!==null&&portion<500n)return reject('本批总额不足最小计价单位，请核对单价和数量。');
    const asString=n=>money(n).replaceAll(',','');
    const total=portion===null?null:asString((portion+500n)/1000n);
    const perItem=portion!==null&&portion%batch===0n?asString(portion/batch):null;
    return {ok:true,error:'',qty,unit,total,perItem,raw:trial,result};
  }
  const future=(value,today)=>{
    if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||value<today)return false;
    const date=new Date(value+'T00:00:00Z');
    return Number.isFinite(date.valueOf())&&date.toISOString().startsWith(value);
  };
  function carrier({item,place,origin,pack,quantity,en}) {
    const cargo=[item,quantity,pack].filter(Boolean).join(' · ');
    const lines=en?[
      'Freight quotation request',cargo,origin+' → '+place,
      'Please quote through delivery to the named destination. Show pickup, origin charges, freight, insurance, destination handling and final delivery separately.',
      'Specify the currency, taxes, included and excluded services, and any items still pending. Please confirm the cutoff, departure, total days from pickup to delivery and quote validity.'
    ]:[
      '货代询价',cargo,origin+' → '+place,
      '请报至约定交货点的全程价，分别列出提货、起运港杂费、干线运费、保险、目的端操作和末段送达费用。',
      '请注明币种、税费、已含和另付项目，暂未报价的请单列。请一并确认截单时间、发运时间、自提货至交付的总天数和报价有效期。'
    ];
    return {ready:true,preview:lines.join('\n\n'),warning:'请核对重量、体积、包装和提货地址。货代询价不带客户价格或付款条件。'};
  }
  function customer({item,quantity,place,price,total,basis,payment,start,until,days,en}) {
    return (en?[
      'Indicative quotation',item+' · '+quantity,
      'Unit price '+price+' · Total '+total,
      'Delivery to '+place+'. '+basis,
      'Estimated delivery in '+days+' calendar days after '+start+', subject to booking confirmation.',
      'Payment terms — '+payment,
      'Valid through '+until+'. Please confirm the specifications, quantities and delivery terms before ordering.'
    ]:[
      '报价草案',item+' · '+quantity,
      '单价 '+price+'　合计 '+total,
      '交货点为'+place+'。'+basis,
      '自'+start+'起预计 '+days+' 个自然日交货，具体日期待确认舱位。',
      '付款条件为'+payment,
      '报价有效至 '+until+'。下单前请确认规格、数量和交货条件。'
    ]).join('\n\n');
  }
  function internal(row,hasNotice=false) {
    const warnings=[];
    if(row.cost===null||row.profit===null)warnings.push('尚不能核算本次报价的整批毛利，请核对成本和汇率。');
    else if(row.profit.startsWith('-'))warnings.push('这次报出价低于已列成本，会亏损。');
    else if(row.meetsTarget===false)warnings.push('这次报出价低于目标毛利要求。');
    if(row.onTime===false)warnings.push('这条路线预计超过客户要求的交期。');
    if(row.onTime===null)warnings.push('请确认客户可接受的实际交期。');
    if(row.headroom?.startsWith('-'))warnings.push('按本单预付比例试算，资金不足。请核对实际收付节点。');
    return warnings.join('')||(hasNotice?'':'请复核交货条件、收款安排和有效期。以上仅为草稿。');
  }
  // 这里仅替换名称，不换算数量，也不根据品名推测包装、重量或计价方式。
  const names=new Map([['件','pcs'],['只','pcs'],['个','pcs'],['支','pcs'],['套','set'],
    ['千克','kg'],['公斤','kg'],['克','g'],['米','m'],['平方米','m²'],['立方米','m³'],['升','L']]);
  const englishUnit=value=>names.get(clean(value))||'';
  function draft(input={},raw={},today='') {
    const {kind,lang}=input;
    if(!['carrier','customer'].includes(kind)||!['zh','en'].includes(lang))return fail('请选择收件人和正文语言。');
    const set=kind==='customer'?['basis','payment','start','until','offer','via']:['origin','pack'];
    const labels={item:'品名和规格',place:'交货点',basis:'费用范围',payment:'付款条件',start:'交期起算条件',
      until:'报价有效期',offer:'报出单价',via:'交付路线',origin:'提货点',pack:'包装及重量体积'};
    const values={en:lang==='en'};
    for(const key of ['item','place',...set]){
      const text=clean(input[key]);
      if(!text&&key!=='pack')return fail('请补充'+labels[key]+'。');
      if(!valid(text,180))return fail('请将'+labels[key]+'写成 180 字内的单行文本。');
      values[key]=text;
    }
    const unit=values.en&&input.unitStyle==='en'&&englishUnit(raw.unit)||clean(raw.unit),qty=clean(raw.qty);
    if(!qty||calc.evaluate({qty}).errors.qty||!unit||!valid(unit,12))return fail('请回到客户还价区，核对数量和计量单位。');
    values.quantity=qty+' '+unit;
    if(kind==='carrier')return carrier(values);
    if(!future(values.until,today))return fail('请输入真实日期，报价有效期不能早于今天。');
    const estimate=bill(raw,{...input,offer:values.offer});
    if(!estimate.ok)return fail(estimate.error);
    const review=typeof module==='object'&&module.exports?require('./trade-reply-check.js'):root.HainanReplyCheck;
    if(!review)return fail('回价核对暂未加载，刷新后才能生成正文。');
    const mismatch=review.pricing(input,raw);
    if(mismatch)return {...fail(mismatch),field:'billing'};
    const {result}=estimate;
    const row=result.options.find(option=>option.id===values.via);
    if(!row||row.days===null)return fail('请先核实这条路线至约定交货点的全程范围和天数。');
    const price=scale(values.offer,2);
    const total=scale(estimate.total,2);
    const box=input.billing==='box',lot=input.billing==='lot';
    if(box){
      const size=clean(input.perBox);
      values.quantity+=values.en?' ('+estimate.qty+' cartons × '+size+' '+unit+')':'（'+estimate.qty+' 箱，每箱 '+size+' '+unit+'）';
    }
    const priceUnit=box?(values.en?'carton':'箱'):lot?(values.en?'lot':'批'):unit;
    const asMoney=n=>result.currency+' '+money(n);
    const preview=customer({...values,price:asMoney(price)+' / '+priceUnit,total:asMoney(total),days:row.days});
    const funding=review.funding(input,estimate.raw);
    return {ready:true,preview,warning:funding+internal(funding?{...row,headroom:null}:row,Boolean(funding))};
  }
  root.HainanTradeCorrespondence={draft,bill,englishUnit};
  if(typeof module==='object'&&module.exports)module.exports=root.HainanTradeCorrespondence;
})(globalThis);
