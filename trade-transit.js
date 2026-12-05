/* Logistics advice stays outside the Hainan calculation and never writes to the order. */
(() => {
  'use strict';
  const base='https://www.customs.gov.sg/doing-business/';
  const ftz={title:'新加坡海关 · 自由贸易区内怎样征税',url:base+'import-operations/import-procedures/depositing-goods-in-free-trade-zones/'};
  const transit={title:'新加坡海关 · 转运手续与随货单据',url:base+'transhipment-operations/transhipment-procedures/transhipment-procedures-overview/'};
  const movement={title:'新加坡海关 · 不同运输方式需要哪种许可',url:base+'transhipment-operations/transhipment-procedures/types-of-transhipment-movement-permits/'};
  const warehouse={title:'新加坡海关 · 许可仓库和零消费税仓库',url:base+'import-operations/import-procedures/depositing-goods-in-licensed-or-zero-gst-warehouses/'};
  const imports={title:'新加坡海关 · 进口许可与缴税手续',url:base+'import-operations/import-procedures/types-of-import-permits/'};
  const singapore=/新加坡|Singapore|狮城/i;
  const transitWords=/转口|转运|中转|换船|转船|再出口|转港|转关|换港|过境|转飞|转机|联运|过驳/;
  const holding=/自由贸易区|自由港|自贸区|FTZ|暂存|暂放|堆存|仓储|存放|备货|仓库|入仓|存仓|放仓/i;
  const localSale=/新加坡(?:的)?(?:国内|境内|当地|本地|本土|客户|买家|门店|工厂)*(?:收货|领用|提货|销售|卖|零售|消费|自用)|卖(?:给|到)新加坡|(?:当地|本地|本土|区内)(?:市场|客户|买家|门店|工厂)?.{0,4}(?:提货|领用|收货|销售|消费|自用|卖)|出区(?:在当地)?(?:提货|销售|自用)|区内使用/;
  const capital=/税款占用|垫(?:付)?税|垫资|资金占用|现金流|资金成本|延[期后]缴|缓缴|缓交|递延/;
  const denied=/不(?:在|经|走|经过|打算经|会经)新加坡|不走.{0,3}新加坡|取消.{0,4}新加坡/;
  const hainanOnly=/回到海南|只(?:问|算|看)海南|国内这批|海南.{0,8}(?:增值率|免税资格|能免多少)/;
  function purpose(text) {
    return localSale.test(text) || holding.test(text) || transitWords.test(text) || capital.test(text);
  }
  function scenario(order={}) {
    // Origin, supplier address and company name alone do not establish a transit leg.
    return [order.acceptedStory||order.story||order.voyage?.story,order.constraint,order.destination,order.question]
      .filter(value=>typeof value==='string').join('。');
  }
  function hasLeg(text) {
    if(denied.test(text))return false;
    return text.split(/[，,。！？；;\n]/).some(part=>{
      if(!singapore.test(part)||!purpose(part))return false;
      if(/新加坡(?:的)?(?:原产|生产|供应商|供货商|供应的)|从新加坡(?:买|采购)/.test(part))
        return /(?:在|经|运到)新加坡(?:港)?(?:自由贸易区|自贸区|仓储|暂存|备货|中转|换船|转运|提货)/.test(part);
      return true;
    }) || /(?:经|运到|运抵|到|在)新加坡(?:港)?[，,。]?\s*(?:先|再|计划)?(?:存|暂存|入仓|仓储|换船|中转|提货|转运)/.test(text);
  }
  function suggestion(order) {
    return hasLeg(scenario(order))?'新加坡这段，先问货代什么？':'';
  }
  function answer(question,order,history=[]) {
    const q=String(question||'').trim(),story=scenario(order);
    const named=singapore.test(q),relevantOrder=hasLeg(story);
    if(denied.test(q)||!named&&(hainanOnly.test(q)||/迪拜|阿联酋|香港|马来西亚|美国|欧盟/.test(q)))return null;
    const continuing=history.at(-1)?.source==='新加坡海关';
    const practical=/报关|货代|单据|许可证|要交税|缴税|提货|在仓|放多久|怎么走|准备什么|该问谁|接下来|下一步|两种|报个价|运输方案/;
    if(!purpose(q)&&/原产地|产品归类|商品编码|生产资质/.test(q))return null;
    const direct=named&&(hasLeg(q)||relevantOrder||/海南.{0,12}(?:一样|照搬|免税)|先问货代|先问什么/.test(q));
    const followup=(relevantOrder||continuing)&&(purpose(q)||practical.test(q));
    if(!direct&&!followup)return null;

    const focus=purpose(q)?q:story;
    let text,links;
    if(capital.test(focus)){
      text='先找新加坡报关代理确认两件事：现在提货要缴多少税，放到实际提货那天再缴能晚多少天。把这段时间少占用的资金成本，跟仓租、转运费放在一起比。自由贸易区暂存能推迟适用税款的支付时间。';
      links=[ftz,warehouse];
    }else if(localSale.test(focus)||/那.{0,4}提货|出区提货/.test(q)){
      text='先确认货会不会从自由贸易区进入新加坡境内，交给当地客户。这样走，请报关代理在提货前核对进口许可、适用关税和消费税（GST），并把税款单列在报价里。货物在区内被消费，也可能触发缴税。';
      links=[ftz,imports];
    }else if(transitWords.test(focus)){
      text='先把进港和出港的港区、下一程目的地发给新加坡货代，请他按提单核对能否按转运办理，以及是否需要移动许可。货还在自由贸易区等下一程时，适用关税和消费税（GST）暂缓缴纳。请货代另报转运和堆存费。';
      links=[transit,movement];
    }else if(holding.test(focus)){
      text='先问货代：货物会放在哪个自由贸易区或获准仓库，存多久，最终从哪里提走？在自由贸易区暂存期间，适用关税和消费税（GST）暂缓缴纳。若是酒或烟草，再请他按提单类型核对仓储期限。';
      links=[ftz,warehouse];
    }else{
      text='这批货到新加坡后，是换船继续运、先存仓，还是交给当地客户？先确定这一点，我就能告诉你该让货代报哪些费用、问哪些单据。';
      links=[ftz];
    }
    if(/海南|免多少|省多少/.test(q))text+=' 海南加工后卖到内地能否免关税，还要核对这批货在海南的加工情况和内销条件。';
    return {answer:text,source:'新加坡海关',links};
  }
  window.HainanTransitAdvice={answer,suggestion,sources:{ftz,transit,movement,warehouse,imports}};
})();
