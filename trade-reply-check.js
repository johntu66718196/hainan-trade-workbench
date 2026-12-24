// 只核对明确写出的计价单位和预付比例。不据此填表，也不把预付条件当成到账记录。
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./export-quote.js'));
  else root.HainanReplyCheck=factory(root.HainanExportQuote);
})(globalThis,function(calculator){
  'use strict';
  const clean=text=>String(text??'').normalize('NFKC').trim();
  const format=value=>value.replace(/(?:\.00)$/,'').replace(/\B(?=(\d{3})+(?:\.|$))/g,',');
  const split=value=>clean(value).split(/[,。;、\n]/u).map(text=>text.trim()).filter(Boolean);
  function unitKey(value){
    const key=clean(value).toLowerCase();
    if(/^(?:本单单位|原单位|unit)$/u.test(key))return 'unit';
    if(/^(?:整?箱|cartons?|box(?:es)?)$/u.test(key))return 'box';
    if(/^(?:整?批|lots?|batch(?:es)?)$/u.test(key))return 'lot';
    if(/^(?:只|件|个|支|pcs?|pieces?)$/u.test(key))return 'pcs';
    if(/^(?:套|sets?)$/u.test(key))return 'set';
    if(/^(?:公斤|千克|kg)$/u.test(key))return 'kg';
    return '';
  }
  // 先限定计价的对象。包装数量、运费单价中的“每箱 / per carton”都不是货物单价。
  function goodsPrice(text,base){
    const zh=text.replace(/\s+/gu,'');
    const subject=zh.replace(/^(?:本批)?(?:货物|商品|产品)的?/u,'');
    const label=subject.match(/^单价:?每([^\d():]{1,12})(?=[:\d]|$)|^每([^\d():]{1,12}?)单价/u);
    if(label){
      const unit=label[1]||label[2];
      if(!unitKey(unit)&&unit!==base)return null;
      return {unit,uncertain:/\?|或|还是/u.test(subject)};
    }
    const cn=subject.match(/^(单价|价格|货价|报价)?:?按每?([^()]{1,12}?)(计价|报价|回价|结算|为单位|$)(.*)$/u);
    if(cn){
      const [,noun,unit,action,after]=cn;
      if((!noun&&!action)||/^的是?(?:国内|国际|全程)?(?:运费|运输费|配送费|包装费)/u.test(after))return null;
      const uncertain=/[?/]|或|还是|待定|待确认/u.test(unit)||/^\(?(?:[?/]|或|还是|待定|待确认|[并且另和及]按)/u.test(after);
      // “按合同约定结算”没有给出计量单位。仍核对本单自定义单位。
      if(subject===zh&&!noun&&!uncertain&&!unitKey(unit)&&unit!==base)return null;
      return {unit,uncertain};
    }
    const price=text.replace(/^(?:(?:goods|products?|items?)\s+)?(?:(?:single\s+)?unit\s+)?(?:priced?|quoted)\b\s*:?\s*(?:is\s+)?/iu,'');
    if(price===text)return null;
    const en=price.match(/^(?:(?:[a-z]{3}\s*)?\d+(?:\.\d+)?\s*)?(?:per\s+|\/\s*)([\p{L}\d]+)(.*)$/iu);
    if(!en||/^\s+for\s+(?:(?:domestic|international)\s+)?(?:freight|shipping|delivery|packaging|packing|handling)\b/iu.test(en[2]))return null;
    return {unit:en[1],uncertain:/^\s*\(?\s*(?:[?/]|\bor\b|and\s+per\b|tbd\b)/iu.test(en[2])};
  }
  function pricing(input,base){
    const unit=clean(base.unit),mode=input.billing||'unit';
    const key=value=>unitKey(value)||value.toLowerCase();
    const selected=mode==='unit'?key(unit):mode;
    // 保留并列选项与计价主语的关联，另分出斜杠后的装箱说明。
    const basis=clean(input.basis).replace(/,\s*(?=或(?:者)?按|or\s+per\b)/giu,' ')
      .replace(/\.(?!\d)|\/(?=\s*(?:每箱装?\s*\d|\d+\s*(?:pcs?|pieces?)\s+per\b))/giu,'。');
    for(const text of split(basis)){
      const claim=goodsPrice(text,unit);
      if(claim){
        const stated=unitKey(claim.unit)==='unit'?key(unit):key(claim.unit);
        if(claim.uncertain)return '货物单价按本单单位、按箱还是按整批？请回到报出单价核对，只保留一种计价说明。';
        if(stated==='box'&&selected!=='box')return '说明写了按箱计价。请回到报出单价，选择按箱并核实装箱量，或更正计价说明。';
        if(stated==='lot'&&selected!=='lot')return '说明写了按整批计价。请核对整批总额或更正说明。';
        if(stated!==selected)return '计价说明和报出单价的单位不同。请回到报出单价核对计价单位，或更正说明。';
      }
      if(mode==='box'){
        const size=text.match(/^每箱(?:装)?\s*(\d+(?:\.\d+)?)\s*(.+)$/u);
        if(size&&size[2].trim()===unit&&Number(size[1])!==Number(clean(input.perBox).replaceAll(',','')))
          return '说明中的每箱数量与实际填入的装箱量不一致，请先核对。';
      }
    }
    return '';
  }
  function proposed(payment){
    const values=[];
    for(const clause of split(payment)){
      const match=clause.match(/^(?:客户)?预付(?:款|比例)?(?:为)?\s*(\d+(?:\.\d+)?)\s*%/u)||
        clause.match(/^(\d+(?:\.\d+)?)\s*%\s*(?:advance|deposit|prepayment)\b/iu);
      if(!match)continue;
      if((clause.match(/%/g)||[]).length!==1||!/^\d{1,3}(?:\.\d{1,2})?$/.test(match[1])||Number(match[1])>100)return null;
      values.push(match[1]);
    }
    return values.length===1?values[0]:null;
  }
  function balance(row){
    if(row.headroom==null)return '需自筹 '+format(row.funding)+' 元';
    if(row.headroom==='0.00')return '现款刚好够';
    return (row.headroom.startsWith('-')?'资金尚缺 ':'资金还余 ')+format(row.headroom.replace(/^-/u,''))+' 元';
  }
  function funding(input,trial){
    const percent=proposed(input.payment);
    const original=clean(trial.deposit);
    if(percent===null)return '';
    // 两次只读试算沿用草稿的报出价、计价单位和路线。已含首款时不能再抵一次成本。
    const route=deposit=>calculator.evaluate({...trial,deposit}).options.find(row=>row.id===input.via);
    const early=route(percent);
    const differs=original&&Number(original)!==Number(percent);
    const premise='正文预付 '+percent+'%'+(differs?'，原试算 '+original+'%':'')+'。';
    if(early?.funding==null)return premise+'请补齐汇率和本单成本，再核对垫资。';
    const late=route('0');
    const compare=early.funding!==late.funding;
    const showNeed=early.headroom!=null&&early.funding!=='0.00'&&
      ![early,late].some(row=>row.headroom.replace(/^-/u,'')===early.funding);
    const need=showNeed?'（需自筹 '+format(early.funding)+' 元）':'';
    const cash=compare?'若首款立即可用且手头资金不含首款，'+balance(early)+need+
      '。若成本先付、首款不可用或手头资金已含首款，'+balance(late):'不另加首款，'+balance(late);
    return premise+'按尾款前付清成本试算，'+cash+'。'+(early.headroom==null?'请核对可动用的资金。':'')+(differs?'原单未改。':'');
  }
  return {pricing,funding};
});
