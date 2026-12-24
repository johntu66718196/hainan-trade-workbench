// 决策页与同一关税助手共用一份可核对的本单结论。金额只读取已算出的分值。
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./import-offers.js'));
  else root.HainanImportBrief=factory(root.HainanImportOffers);
})(typeof self!=='undefined'?self:this,function(calculator){
  'use strict';
  const side=key=>key==='A'?'甲':'乙';
  const format=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2});
  const money=value=>value===null?'待补':format.format(value/100)+' 元';
  const when=slack=>slack===null?'交期待核':slack>0?'余 '+slack+' 天':slack<0?'晚 '+(-slack)+' 天':'当天到期';
  const ask=['哪家能按时到厂，便宜多少？','首笔货款差多少？','两家报价还缺什么？'];
  function compose(raw) {
    if(!raw || typeof raw!=='object' || Array.isArray(raw))raw={};
    const result=calculator.evaluate(raw);
    const {A,B,timing,same,delta,advanceDelta,subtotalDelta}=result;
    const sides=['A','B'];
    const pending=key=>result[key].missing[0]==='priceBasis'+key;
    const delivered=key=>!pending(key)&&raw['priceBasis'+key]==='delivered';
    const included=sides.filter(delivered).map(side).join('、');
    const separate=sides.filter(key=>!pending(key)&&!delivered(key)).map(side).join('、');
    const review=sides.filter(pending).map(side).join('、');
    const confirm=review?'请先回到'+review+'的运保页，重新确认单价的计价范围。':'';
    const split=included?'要把'+included+'的报价带入进口料件，请先让供应商拆分货款、运保和境内费用，再核对进口单据。':'';
    const need=key=>[...new Set(result[key].missing.filter(k=>k!=='priceBasis'+key).map(calculator.labelOf))];
    const gap=key=>need(key).length?side(key)+'还需核对'+need(key).join('、')+'。':'';
    const gaps=(result.missingScope.length?'共同条件还要确认'+result.missingScope.map(calculator.labelOf).join('、')+'。':'')+
      (!raw.deadline?'需要确认最迟验收天数。':'')+gap('A')+gap('B');
    const credit=advanceDelta===null?'':(included?'预计':'')+(advanceDelta===0?'两家首笔货款相同。':(advanceDelta>0?'甲':'乙')+'首笔多付 '+money(Math.abs(advanceDelta))+'。');
    const bases=[included&&included+'用本次含费报价折算额',separate&&separate+'用货款折算额'].filter(Boolean);
    let rule='首笔货款按各家货款乘首付比例计算。';
    if(included||review)rule=bases.length?bases.join('，')+'，乘各自首付比例预估首款，不含另列税款和共同费用。':'';
    const payment=confirm+rule+'甲 '+money(A.advance)+'，乙 '+money(B.advance)+'。'+credit+'其他费用和余款的支付时间需另核。';
    let title,detail='';
    if(!same){
      title=raw.scope==='different'?'先把两份报价补到同一范围':'先核对同批、同地和同一验收要求';
      detail='可先看各自已列费用，范围一致后再比较高低。';
    }else{
      const punctual=timing==='A'||timing==='B'?timing:'';
      const cheaper=delta===null||delta===0?'':delta>0?'B':'A';
      const saving=delta===null?'':delta===0?'两家到厂合计持平。':side(cheaper)+'到厂合计少 '+money(Math.abs(delta))+'。';
      title=punctual?'只有'+side(punctual)+'能按期验收':timing==='neither'?'两家都赶不上要求的交期':
        timing==='both'?'两家都能按期验收':'交期还要确认';
      detail=saving;
      if(delta===null){
        const partial=subtotalDelta===null?'':subtotalDelta===0?'不含另列税款的小计相同。':
          '不含另列税款时，'+side(subtotalDelta>0?'B':'A')+'小计少 '+money(Math.abs(subtotalDelta))+'。';
        detail=review?'计价范围待核，暂不比较总价。':partial+'完整到厂费用还没填齐，暂不比较总价。';
      }
      if(cheaper && punctual && cheaper!==punctual){
        detail+='但晚 '+(-result[cheaper].slack)+' 天。其余费用不变时，加急另付 '+money(Math.abs(delta))+' 就与'+side(punctual)+'持平。';
      }
      if(timing==='neither')detail+='先分别确认最早可验收日和加急费。';
    }
    // 表格首屏留给最要紧的差额和交期，费用范围可在明细和原助手里逐一核对。
    const headline=detail+(review?review+'要重新确认单价范围。':'')+
      (included?included+'为含费价，用于进口单据前须拆分。':'');
    if(included)detail+=included+'的到厂单价已含国际运费、保险、港杂和到厂短驳，共同费用和另列税款另计。';
    detail+=confirm+split;
    const checks=confirm+gaps+split || '已列项目齐全。下单前还要向两家核对报价有效期、最早验收日和余款支付时间。';
    // 决策页和缺项问答均可独立查看。综合回答只补充尚未列出的缺项。
    return {brief:{result,title,headline,detail,payment,checks,credit},remaining:confirm||split?gaps:checks};
  }
  const describe=raw=>compose(raw).brief;
  function answer(raw,question){
    const {brief,remaining}=compose(raw);
    const {result:r,title,detail,payment,checks}=brief;
    if(question===ask[1])return payment;
    if(question===ask[2])return checks;
    const timing=r.same?'甲'+when(r.A.slack)+'，乙'+when(r.B.slack)+'。':'';
    return title+'。'+timing+detail+(r.same?brief.credit:'')+
      (r.delta===null||r.timing==='unknown'?remaining:'下单前请核对报价有效期和付款节点。');
  }
  return {money,when,ask,describe,answer};
});
