/* Interpret questions about this order locally. Public-source lookups keep their existing route. */
(function (root) {
  'use strict';

  const moneyText = typeof module==='object' && module.exports ? require('./batch-money.js') : root.HainanBatchMoney;
  const engine = typeof module==='object' && module.exports ? require('./engine.js') : root.HainanCalc;
  if (!engine) return;
  const rule = {title:'海关总署公告 2025 年第 158 号', url:engine.processingRuleUrl};
  const garlicCase = {title:'人民日报采访 · 红焱食品案例', url:'https://paper.people.com.cn/rmrb/pc/content/202512/04/content_30118276.html'};
  const names = {imported:'整批进口料件',domestic:'整批境内料件',sale:'整批内销价',extra:'海南新增费用'};
  const fields = {
    ...moneyText.labels,
    extra:'(?:海南(?:方案)?)?(?:新增|额外|多花)(?:交付|物流|运输|非关税)?(?:费用|成本|运费)?',
  };
  const cnDigits = '零一二三四五六七八九';
  const numberSource = '(?:\\d+(?:[,，]\\d{3})*(?:\\.\\d+)?(?:万|亿)?|[零〇一二两三四五六七八九十百千万亿点]+)';
  const batch = /本[票批单]|这[一笔票批单]|刚[才刚]|我(?:们)?(?:选|填|录|这|刚|的)|当前|目前|现在|按(?:已填|现有)|上(?:一|个)(?:页|步)/;
  const hypothetical = /假[如设定]|如果|要是|若|举例|比如|试算|试一下|试一试|算算看|模拟|会怎样|会怎么样|的话|会不会|(?:改[成为]|变[成为]|调[至到]).{0,20}(?:还能|能否|能不能|达标吗|呢[？?]?$)/;
  const qualifications = /免(?:进口)?(?:关)?税|减免关税|享惠|优惠资格|是否达标|能否达标|能不能达标/;
  const costs = /省(?:了|下|多少|钱)|多花(?:了|多少)|节省|净省|节约|成本(?:优势|降幅|差额)|盈亏|划算|打平|能减免多少|减免金额/;
  const dutyAmount = /(?:能|可|最多)?(?:少缴|少交|减免|免征|免掉)(?:的|进口|基础|关税|税款|税额|税|金额|是|为)*(?:多少|几万)|多少(?:元|万)?(?:的)?(?:进口|基础)?关税|(?:关税|税款)(?:能|可)?(?:省|减|免|省下)多少/;
  const digits = value => String(value == null ? '' : value).trim();
  const display = new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2});
  const money = n => display.format(n) + ' 元';
  const orderFacts = [
    ['销售去向',/销售去向|卖到哪|销往哪|销售目的地/,s=>({mainland:'卖到内地',island:'海南岛内销售',export:'出口境外',unknown:'去向未定'}[s.flow])],
    ['比较方案',/比较对象|两种方案|比较方案/,(s,mode)=>({mainland:'内地生产与海南加工',island:'海南现有订单享惠前后'}[mode])],
    ['企业名称',/企业(?:全称|名称|名)|公司(?:全称|名称|名)|哪家(?:企业|公司)/,s=>s.company],
    ['成品',/产品名称|成品(?:品名|名称)|产品叫什么|最终产品/,s=>s.product],
    ['原产地',/原产(?:国|地)/,s=>s.origin],
    ['进口料件',/进口(?:料件|原料|零件)(?:名称|品名)|进口的是什么/,s=>s.material],
    ['适用税率',/原适用税率|进口税率|料件税率|填(?:的|过的)?税率/,s=>digits(s.rate)&&display.format(Number(s.rate))+'%'],
    ['原方案实缴基础进口关税',/缴过的关税|实缴(?:基础)?(?:进口)?关税/,s=>digits(s.paid)&&money(Number(s.paid))],
    ['基准方案整批含税成本',/基准成本|原方案.*总成本|整批含税成本/,s=>digits(s.baseline)&&money(Number(s.baseline))],
  ];

  function amount(raw) {
    const s=digits(raw).replace(/[，,]/g,'').replace(/〇/g,'零').replace(/两/g,'二');
    const arabic=/^(\d+(?:\.\d+)?)(万|亿)?$/.exec(s);
    if(arabic) return Number(arabic[1]) * ({万:1e4,亿:1e8}[arabic[2]] || 1);
    if(!/^[零一二三四五六七八九十百千万亿点]+$/.test(s)||/[千万亿百][一二三四五六七八九]$/.test(s))return NaN;
    if(s.includes('点')){
      const decimal=/^([零一二三四五六七八九十百千万亿]+)点([零一二三四五六七八九]+)(万|亿)?$/.exec(s);
      return decimal ? (amount(decimal[1])+ Number('0.'+[...decimal[2]].map(ch=>cnDigits.indexOf(ch)).join(''))) * ({万:1e4,亿:1e8}[decimal[3]]||1) : NaN;
    }
    let total=0, section=0, current=0;
    for(const c of s){
      if(cnDigits.includes(c)){current=cnDigits.indexOf(c);continue;}
      if(c==='万'){total+=(section+current)*1e4;section=0;current=0;continue;}
      if(c==='亿'){total=(total+section+current)*1e8;section=0;current=0;continue;}
      section+=(current||1)*({十:10,百:100,千:1000}[c]);current=0;
    }
    return total+section+current;
  }

  const change='(?:改[为成到]|换[成为]|调整?[至到为]|涨[到至]|降[到至]|提高到|降低到|增加到|减少到|变[成为]|设为|写为|填为)';
  const fillBatch=/(?:^|[,，。；;])\s*(?:请)?帮我填(?:一下|好)?[。！!\s]*$/u;
  const update=/(?:改|换|调整?|设|写|填)[成为到入]|(?:提高|降低)到/u;
  const amountPatterns=Object.entries(fields).map(([key,label])=>[key,new RegExp(
    label+'(?:金额|成本|总额|合计|总价)?\\s*(?:(?:从|由)?\\s*('+numberSource+')\\s*元?\\s*(?='+change+'))?'+
    '\\s*(?:的?(?:价格|金额))?\\s*(?:'+change+'|为|是|按|算|取|填|到)?\\s*([负−-]?)\\s*('+numberSource+')\\s*(元|块钱)?','u')]);
  function amountsIn(text){
    const rows=[];
    for(const [key,pattern] of amountPatterns){
      const match=pattern.exec(text);
      if(!match)continue;
      const [,previous,negative,value,unit]=match;
      const tail=text.slice(match.index+match[0].length).trimStart();
      // A leading number in a material name is not a batch price (e.g. “304 不锈钢”).
      const complete=!!unit||/^(?:$|[,、；;。!？?]|呢|的话)/u.test(tail);
      rows.push({key,previous,negative,value,complete});
    }
    return rows;
  }
  // 与金额解析共用字段名，避免“境内采购”在增值页被误当作查找本页输入框。
  const directAmountCommand=new RegExp('^(?:请)?(?:把|将)\\s*(?:(?:本|这)[批单票]|整批)?的?\\s*(?:'+
    [fields.imported,fields.domestic,fields.sale].join('|')+')(?:金额)?\\s*(?:改为|改成|调整为|填为)\\s*\\d','u');
  function batchEdit(q){
    if(!update.test(q))return false;
    const text=moneyText.normalize(moneyText.withPriceNotes(q));
    const rows=amountsIn(text);
    if(rows.some(row=>row.previous!==undefined))return true;
    if(!rows.length||rows.some(row=>!row.complete))return false;
    return rows.length>1||directAmountCommand.test(text);
  }
  function editIssue(q,s){
    if(!(update.test(q)||fillBatch.test(q))||hypothetical.test(q))return '';
    for(const {key,previous,negative,complete} of amountsIn(moneyText.normalize(moneyText.withPriceNotes(q)))){
      if(!complete||key==='extra')continue;
      if(negative)return names[key]+'不能为负数。这次没有改动金额。';
      if(s.quoteModes&&key!=='domestic'){
        let mode;
        try{mode=JSON.parse(s.quoteModes)[key];}
        catch{return '这笔金额的来源待核对，请回到对应的金额页。';}
        if(mode&&mode!=='total')return names[key]+'尚未定价或有单据明细，请在金额页核对原记录。这次没有改动金额。';
      }
      if(previous!==undefined&&(!digits(s[key])||Number(s[key])!==amount(previous))){
        const recorded=digits(s[key])?money(Number(s[key])):'待填';
        return names[key]+'当前为'+recorded+'，与你说的原金额不一致。请核对后再改，这次没有改动金额。';
      }
    }
    return '';
  }
  function changedMoney(q){
    q=moneyText.normalize(moneyText.withPriceNotes(q));
    if(moneyText.entryIssue(q))return {};
    // Scenarios only accept absolute batch amounts. Unit prices, foreign currencies,
    // ranges and incremental changes cannot be compared with a batch aggregate.
    if(moneyText.taxIncluded(q)||/每(?:吨|件|台|公斤|千克|箱)|单价|美元|美金|欧元|日元|港币|USD|EUR|不确定|不是|并非|上下|分别|或者|区间|\d\s*[-~～至到]\s*\d|[零一二两三四五六七八九十百千万亿]+(?:到|至)[零一二两三四五六七八九十百千万亿]+|(?:增加|减少|提高|下降|多了|少了)(?!到)/i.test(q))return {};
    const changed={};
    for(const row of amountsIn(q)){
      if(!row.complete||row.negative)return {};
      const key=row.key,value=amount(row.value);
      if(!Number.isFinite(value)||!Number.isSafeInteger(Math.round(value*100)))return {};
      changed[key]=String(Math.round(value*100)/100);
    }
    return changed;
  }

  function edit(q,s){
    if(!s.orderId||s.story.trim()!==s.acceptedStory||hypothetical.test(q)||/[？?吗]|(?:是否|能否|能不能|可否|要不要|可不可以|应不应该|想一下|不要|别|没|暂时?不|不能|不想|取消|撤回|不必|不用|不是|举例|例如|对吗|不一定)/.test(q))return null;
    const batchRequest=fillBatch.test(q);
    if(!update.test(q)&&!batchRequest)return null;
    if(editIssue(q,s))return {};
    const values=changedMoney(q);
    if(batchRequest && (Object.keys(values).length!==3 ||
        !['imported','domestic','sale'].every(key=>Object.hasOwn(values,key))))return {};
    return values;
  }

  function processEdit(q,s){
    if(!s.orderId||!s.acceptedStory||s.story.trim()!==s.acceptedStory)return null;
    const update=/(?:把|将)?(?:本票|本单|这票|这批)?(?:的)?(?:实际)?(?:加工)?工(?:序|艺)(?:选项)?\s*(?:改|更正|换|调|选|设|记|写|填|更新|修改)(?:为|成|到)?\s*[:：]?\s*(.+?)[！!。]*$/u.exec(q)||
      /(?:我(?:刚才)?(?:说错了|更正(?:一下)?|改口)|纠正一下)[，,。:：\s]*(?:(?:本票|这票|本批|这批|实际(?:上)?|加工工序|工序|是|在海南)[，,：:\s]*)*(仅简单处理|另有生产加工|不确定|(?:只|仅)(?:是|做)?(?:更换包装|换包装|贴标签|贴标))[。！!]*$/u.exec(q);
    if(!update||hypothetical.test(q))return null;
    const clarify={value:null,text:'工序还按原记录。请指定本票实际采用的一个选项：“仅简单处理”“另有生产加工”或“不确定”。'};
    const prior=q.slice(0,update.index);
    if(/[？?]|例如|能否|可否|能不能|可不可以|不要|别改|没说|暂不改|不能|不应|不想|无需|不必|不该|能把|可能|大概|计划|考虑|打算|建议|或者|还是|是否/.test(q)||/[别不未没]$/.test(prior))return clarify;
    const target=update[1].replace(/[“”「」『』"'。！!]/g,'').trim();
    const items=[
      ['pack','仅简单处理',/^(?:仅简单处理|仅微小加工|(?:仅|只)(?:仅|有|是|做)?(?:更换包装|换包装|包装|贴标签|贴标)(?:(?:和|、|及)(?:贴标签|贴标|换包装))?)$/],
      ['make','另有生产加工',/^(?:另有生产加工|另有加工工序|有其他生产加工|另有实质性加工)$/],
      ['unknown','不确定',/^(?:不确定|暂不确定|待核实|还不清楚)$/]
    ];
    const selected=items.find(([,label,pattern])=>target===label||pattern.test(target));
    if(!selected)return clarify;
    const [value,label]=selected;
    return {value,text:'本票工序已改为“'+label+'”，已按你的说明记录。'+(value==='pack'?'仅简单处理时，本票不适用加工增值免进口关税。':value==='make'?'实际作业和备案范围仍需对应核对。':'报告会列出待核实的工序。')};
  }

  // A calculation with several items is kept on this device. Only pair amounts and
  // rates when their order or their individual clauses make the pairing explicit.
  const unknownValue=/待(?:定|查|补|报价|核)|未知|没(?:有)?(?:报价|报|定)|未(?:知|定|报)|不(?:知道|清楚|确定|详)/;
  function hasItemRates(q){
    const rates=q.match(/(?:\d+(?:\.\d+)?\s*[%％]|百分之[零一二两三四五六七八九十百点]+)/g)||[];
    return rates.length>1&&/关税|税率|完税价|料件|进口|免税|净省|能省|能免|可免|减免|元按/.test(q)||/(?:两|二|多|各|不同|逐|每|分别|分项).{0,8}(?:种|项|料件|零件|材料|税率).{0,12}税率|(?:不同|两种|各自|逐项|分项)税率/.test(q)||
      rates.length>0&&unknownValue.test(q)&&/税率|料件|零件/.test(q);
  }

  function itemEstimate(q,s,c,judgment){
    const text=q.normalize('NFKC').replace(/(\d),(?=\d{3}\b)/g,'$1');
    if(c.lineDuty?.active&&!/[\d%元]|百分之/.test(text)&&!unknownValue.test(text)){
      if(c.lineDuty.error)return c.lineDuty.error;
      if(c.blocked)return judgment(c)+' 按目前条件，本项关税减免额为 0 元。';
      if(Number.isFinite(c.duty))return '按本票分项关税明细，若整批满足享惠条件，可少缴基础进口关税 '+money(c.duty)+'。'+(costLine(c)||'净节省还需核对办理条件、比较对象和新增费用。');
    }
    if(/[美欧日港]元|美金|外币|\b(?:USD|EUR|JPY)\b|单价|每(?:件|台|吨|个)|(?:增值税|消费税|加征关税|反倾销税)|\d\s*[-~～至到]\s*\d|\d\s*[×*]/i.test(text))
      return '要分项比较，请列每种进口料件的整批人民币完税价格和基础进口关税税率。外币、单价及其他税种需要另算。';
    const chunks=text.replace(/(%|元)(?:以及|和|与|及)(?=[\p{L}]{1,18}\s*\d)/gu,'$1,')
      .split(/[,、;。！!？?\n]+/).map(v=>v.trim()).filter(Boolean);
    const pricePattern=new RegExp('('+numberSource+')(?:元|块钱)|('+numberSource+'(?:万|亿))(?!元)','gu');
    const ratePattern=/(\d+(?:\.\d+)?)\s*%|百分之([零一二两三四五六七八九十百点]+)/g;
    const rows=[], pooled=[], totals={extra:s.extra,base:s.baseline};
    let current=null,unpaired=false,orderedRates=false;
    for(const part of chunks){
      const prices=Array.from(part.matchAll(pricePattern));
      if(prices.length>1)return '同一段里有多个金额。请用逗号分开每种料件的品名、整批金额和对应税率，费用再单列。';
      const price=prices[0];
      const value=price?amount(price[1]||price[2]):null;
      const isExtra=/(?:新增|额外|多花)(?:的)?(?:交付|物流|非关税)?(?:费用|成本|运费)/.test(part);
      const isBase=/(?:现行|基准|原方案|原来的?)(?:整批|同批|原方案)?(?:含税|综合|总)*成本/.test(part);
      if(isExtra||isBase){
        if(isExtra&&isBase||/%|百分之/.test(part))return '请把每种料件的计税金额与税率写在一起，并用逗号单列新增费用、现行整批成本。';
        const sign=isExtra&&/[负\-]|减少|降低|少花/.test(part)?-1:1;
        if(!isExtra&&/[负\-]/.test(part))return '请核对现行方案整批成本，成本不能小于零。';
        totals[isExtra?'extra':'base']=value===null?'':String(sign*value);
        continue;
      }
      if(/[负\-]\s*\d/.test(part)||/\d\s*%\s*(?:或|到|至|-|~)/.test(part))return '每种进口料件请提供一个计税金额和对应税率。若有多种可能，请分别试算。';
      const rates=Array.from(part.matchAll(ratePattern),m=>amount(m[1]||m[2]));
      const isQuestion=/多少|如何|能不能|能否|怎么算|能省|净省|是否/.test(part);
      if(price){
        const label=part.slice(0,price.index).replace(/^(?:如果|假如|假设|试算|本票|本批|本单|这票|这批|进口|按|的|例如|其中|有|把)+/g,'')
          .replace(/(?:完税价格|完税价|整批金额|货值|金额|共计|合计)(?:为|是)?$/,'').trim();
        if(!label||label.length>36||/税率|成本|费用|总额/.test(label))return '请把各料件分开列出，例如“水泵5万元按3%，电控板3万元按8%”。请给每项一个品名和整批人民币完税价格。';
        current={name:label,amount:value,rate:null};
        rows.push(current);
      }else if(unknownValue.test(part)&&(!isQuestion||/多少钱.{0,3}(?:不知道|不清楚|未定)/.test(part))){
        const label=part.split(/(?:的)?(?:完税价格|完税价|金额|报价|价格|多少钱|税率|还未|未知|待定|不确定|不知道)/)[0].trim();
        if(label&&(!current||!current.name.includes(label))){
          current={name:label,amount:null,rate:null};rows.push(current);
        }
      }
      if(!price&&/分别|依次|对应税率/.test(part)&&(!isQuestion||rates.length))orderedRates=true;
      if(rates.length){
        if(orderedRates){pooled.push(...rates);}
        else if(rates.length>1){unpaired=true;}
        else if(current&&current.rate===null){current.rate=rates[0];}
        else{unpaired=true;}
      }else if(!price&&!isQuestion&&!orderedRates&&!unknownValue.test(part)&&!/(?:按两个税率|条件均满足|全部符合|试算一下|算一下|按以下|假设足额|均为完税价)/.test(part)){
        unpaired=true;
      }
    }
    if(pooled.length===rows.length&&rows.every(r=>r.rate===null))rows.forEach((row,i)=>{row.rate=pooled[i];});
    else if(pooled.length)unpaired=true;
    const incomplete=rows.filter(row=>row.amount===null||row.rate===null);
    if(rows.length<2||unpaired||incomplete.length||rows.some(r=>!Number.isFinite(r.amount)||!Number.isFinite(r.rate)))
      return (incomplete.length?'请补'+incomplete.map(r=>r.name+'的'+[r.amount===null?'整批人民币完税价格':'',r.rate===null?'基础进口关税税率':''].filter(Boolean).join('和')).join('、')+'。':'请逐项给出每种进口料件的整批人民币完税价格与对应税率。')+'各项配齐后才能合计整批关税和净节省。';
    const sum=rows.reduce((v,r)=>v+Math.round(r.amount*100),0)/100;
    if(digits(s.imported)&&Math.round(Number(s.imported)*100)!==Math.round(sum*100))
      return '这几项合计 '+money(sum)+'，你填的整批进口料件金额为 '+money(Number(s.imported))+'。先核对遗漏料件和两处计价口径，再算整批关税。';
    const inputs={...s,dutyMode:'lines',dutyRows:JSON.stringify(rows),imported:digits(s.imported)||String(sum)};
    const lines=root.VoyageData.dutyByLine(inputs);
    if(lines.error||!Number.isFinite(lines.duty))return lines.error||'料件金额或税率超出可核算范围，请核对数字。';
    const gross=lines.duty;
    const detail=lines.rows.map(row=>row.name+' '+money(row.amount)+' × '+row.rate+'% = '+money(row.duty)).join('，')+'。';
    if(c.blocked||['island','export','transit'].includes(c.scope))return detail+judgment(c)+'按目前条件，这些关税不能计为整批节省。';
    const estimate=root.HainanGuide.compareDutyTrial({mode:'paid',paid:String(gross),...totals});
    return detail+'按你给的税率试算，假设这些金额均为完税价格且整批满足享惠条件，可少缴基础进口关税 '+money(gross)+'。'+
      (estimate.error||costLine(estimate)||'请补海南相对于现行方案新增或减少的费用，才能算整批净节省。')+'以上为情景试算，税率和资格需复核。';
  }

  function rateLine(c) {
    const basis=root.HainanVoyageInsight?.basisText?.(c)||'';
    if(c?.basis?.awaiting){
      const r=c.basis.conditionalRate;
      return basis+(Number.isFinite(r)?'缺证的累计情景为 '+root.HainanCalc.formatValueAddedRate(r,c.basis.conditionalPass,true)+'，只供试算。':'');
    }
    if(!Number.isFinite(c?.rate))return '';
    const rounded=Math.round(c.rate*100)/100;
    const shown=c.pass===false&&rounded>=30?'略低于 30%':display.format(c.rate)+'%';
    return basis+'加工增值率为 '+shown+'，'+(c.pass?'达到':'未达到')+' 30% 的数值门槛。';
  }
  function costLine(c){
    if(!Number.isFinite(c?.net))return '';
    const net=c.net;
    return (net===0?'同价交付下，两种方案成本持平':'同价交付下，整批'+(net>0?'净省 ':'多花 ')+money(Math.abs(net)))+
      (Number.isFinite(c.percent)?'，综合成本'+(net>0?'下降 ':net<0?'上升 ':'变动 ')+display.format(Math.abs(c.percent))+'%':'')+'。';
  }

  function answer(q,{state:s,calc:c,trial,judgment,fields:conditions,conditionsPage,compareMode,lastQuestion,focusedAmount}){
    if(!s.orderId||!s.acceptedStory||s.story.trim()!==s.acceptedStory||!q)return null;
    const current=batch.test(q), hypotheticalCase=hypothetical.test(q);
    const itemRates=hasItemRates(q);
    if(!current&&!hypotheticalCase&&!itemRates&&!dutyAmount.test(q)&&!/^(?:(?:现在|实际|最终)?(?:能不能|能否|是否)免(?:进口)?(?:关)?税|(?:能|一共|整批)?省多少钱|(?:加工)?增值率(?:是|为)?多少|(?:(?:加工)?增值(?:率|比例).{0,4})?(?:够|达到|过)(?:了)?\s*30\s*[%％]\s*(?:了)?\s*(?:吗|没有|没|么)?)[？?。！!]*$/.test(q))return null;
    const result=(text,sources=[],coach=null)=>({text,sources,coach});
    if(c.quoteIssues?.length&&(itemRates||/增值|金额|比例|免税|关税|达标|门槛|省多少|净省|费用|成本|合计|汇总|总结/.test(q))){
      return result(c.quoteIssues.map(issue=>issue.message).join(' ' )+' 本批金额尚待核对，暂缓计算增值率、可免关税和净节省。');
    }
    if(itemRates)return result(itemEstimate(q,s,c,judgment),[rule]);
    if(current&&/总结|汇总|回顾|复述|填(?:了|过)(?:些?什么|哪[些几]|啥)|已填(?:哪些|什么)/.test(q)&&!hypotheticalCase){
      const entered=Object.keys(names).filter(k=>digits(s[k])).map(k=>names[k]+' '+money(Number(s[k])));
      const chosen=Object.values(conditions).flatMap(field=>{
        const answer=field.answers.find(([id])=>id===s[field.field]);
        return answer?[field.label+'“'+answer[1]+'”']:[];
      });
      const value=[...entered,...chosen].join('，');
      return result((value?'本票已记录'+value+'。':'本票已记下业务描述，金额与政策选项尚未填写。')+rateLine(c)+(c.reason||''));
    }
    const ratio = /增值率|增值比例|能否达[到标]|能不能达[到标]|能不能过|能过|达标|门槛|(?:够|达到|过)(?:了)?\s*30\s*[%％]/.test(q);
    const process = /工艺|工序|加工方式|换包装|贴标/.test(q);
    const previous=/上一(?:页|步)|上个(?:页|步骤)/.test(q)&&/选|填|记录/.test(q);
    const stateCondition=Object.entries(conditions).find(([k])=>({legal:/独立法人|海南主体/,industry:/产业目录|鼓励类/,filing:/备案/,regime:/监管方式|完税状态/,exceptions:/四类措施|例外措施/}[k])?.test(q));
    // 六项条件在同一页：从下一页回问“上一页”，把那一页记下的各项都说出来。
    if(previous&&!stateCondition&&Number.isInteger(conditionsPage)&&s.step===conditionsPage+1&&current&&!hypotheticalCase){
      const rows=Object.values(conditions).map(field=>{
        const label=field.answers.find(([k])=>k===s[field.field])?.[1];
        return field.label+(label?'“'+label+'”':'还没选');
      });
      const any=Object.values(conditions).some(field=>field.answers.some(([k])=>k===s[field.field]));
      return result(any?'上一页的条件，本票记录为：'+rows.join('；')+'。这些属于企业填报，实际办理情况以凭据为准。':'上一页的条件都还没有选。可以回到“条件核对”逐项填写。');
    }
    if(hypotheticalCase&&/蒜|调味辅料/.test(q)&&/捞[出掉]|丢弃|扔掉|留在成品|保留在成品/.test(q)){
      const disposal=q.replace(/(?:不|未|没有)(?:捞[出掉]|丢弃|扔掉)/g,'');
      const discard=/捞[出掉]|丢弃|扔掉/.test(disposal), mark=discard?'discarded':'retained';
      const currentRate=rateLine(c);
      const label=discard?'人民日报报道的企业个案是仅提味、用完丢弃且不增重。本批请核实实际用料与单证。':'本批蒜蓉留在成品，用料方式与报道个案不同，请按本批用料核对。';
      const ingredient='(?:蒜蓉|葱姜蒜|辅料|调味料)', fee=new RegExp('('+numberSource+')元(?:的)?'+ingredient+'|'+ingredient+'(?:金额|采购额|成本)?(?:为|是|约)?('+numberSource+')元','u').exec(q);
      const portion=amount(fee?.[1]||fee?.[2]), recorded=digits(s.domestic)?Number(s.domestic):NaN;
      let contrast='先确认这批辅料金额，以及它是否已含在本票的境内料件总额里。';
      const additional=/另计|另付|未计入|不包含|未包含|没[有]?计入/.test(q);
      if(portion>0&&Number.isFinite(recorded)&&(additional||portion<=recorded)){
        const excluded=discard&&!additional, included=!discard&&additional;
        const total=recorded+(excluded?-portion:included?portion:0);
        const alternative=trial({domestic:String(Math.round(total*100)/100)});
        const treatment=excluded?'已含在境内采购总额，假设经核实可从中扣除':included?'尚未计入，按留在成品将它计入':discard?'另列且原本未计入，按丢弃假设维持当前金额':'已含在境内采购总额，按留在成品继续计入';
        if(Number.isFinite(alternative.rate))contrast='若'+money(portion)+treatment+'，'+rateLine(alternative)+'你原先填的金额仍保存在这笔测算里。';
      }
      return result((currentRate?'本票已填口径下，'+currentRate:'')+label+contrast,[garlicCase,rule],{topic:'ingredient',outcome:mark});
    }
    if(hypotheticalCase&&process&&/仅(?:仅)?|只(?:做|是|换|贴)/.test(q)&&/换包装|更换包装|贴标/.test(q)){
      return result('试算分支：若本票在海南仅换包装或贴标，按第十一条不能享受这项加工增值免进口关税。你给这批货填的工序仍按原记录。',[rule],{topic:'process',outcome:'blocked'});
    }
    if(hypotheticalCase&&!(s.flow==='export'||s.flow==='island')){
      if(c.planned&&costs.test(q)&&/(?:若|要是|将来|以后|如果|假如).*(?:设立|建厂|设厂|成立|备案|独立法人)/.test(q)&&!/(?:仍|还是|不|没)(?:设立|建厂|备案)/.test(q)){
        const later=costLine(c.planned);
        return result((c.reason||'本票目前有办理条件尚待满足。')+(later?'假设筹建和备案条件按计划完成，'+later:(c.planned.error||'筹建方案还缺税款或费用依据，暂时无法算出整批净节省。'))+'这是拟建情形，投产后还需复核实际主体与货物。',[rule]);
      }
      let changed=changedMoney(q);
      if(!Object.keys(changed).length&&new RegExp('^(?:那|那么)?(?:如果|假如|要是|若)(?:把它|金额)?(?:改[成为]|换成|调至)\\s*'+numberSource+'元?(?:呢|的话)?[？！?。！]*$','u').test(q)){
        const recent=Object.entries(fields).filter(([,pattern])=>new RegExp(pattern).test(lastQuestion||'')).map(([k])=>k);
        const focus=recent.length===1?recent[0]:recent.length===0?focusedAmount:'';
        if(focus&&names[focus])changed=changedMoney(names[focus]+q.replace(/^.*?(?=改[成为]|换成|调至)/,''));
        else return result('想按这个金额试算哪一项？可以说“如果把进口料件改为这个金额”，并带上具体数字。');
      }
      const keys=Object.keys(changed);
      if(keys.length){
        const next=trial(changed);
        const values=keys.map(k=>names[k]+' '+money(Number(changed[k]))).join('、');
        const actual=keys.every(k=>k==='extra')?costLine(c):rateLine(c);
        const forecast=keys.every(k=>k==='extra')?costLine(next):rateLine(next);
        return result((actual?'按原先填写的数据，'+actual:'')+'假设'+values+'，'+(forecast||'还缺同批成交价、料件额或比较成本，暂时无法出完整数字。')+(next.blocked&&next.reason?' '+next.reason:'')+' 你原先填的金额仍保存在这笔测算里。',keys.some(k=>k!=='extra')?[rule]:[],keys.length===1&&keys[0]==='extra'?{topic:'cost',outcome:!Number.isFinite(next.net)?'unknown':next.net>0?'saving':next.net<0?'loss':'even'}:null);
      }
    }
    if(hypotheticalCase&&/(?:全(?:部)?免|足额(?:享惠|免征)|完全免征)/.test(q)&&(costs.test(q)||dutyAmount.test(q))){
      if(c.blocked||['export','island','transit'].includes(c.scope))return result(judgment(c)+' 目前不能按足额享惠计入整批节省。',[rule]);
      if(Number.isFinite(c.duty)){
        const net=root.HainanGuide.compareDutyTrial({mode:'paid',paid:String(c.duty),extra:s.extra,base:s.baseline});
        return result('按足额享惠试算，可少缴基础进口关税 '+money(c.duty)+'。'+(net.error||costLine(net)||'请补海南新增或减少的费用，再算整批净节省。'),[rule]);
      }
      return result('即使假设全部免征，也要先知道原本应缴多少进口关税。可用同批实缴的基础进口关税，或逐项提供料件的完税价格和原适用税率。再给海南新增或减少的费用，就能算净节省。',[rule]);
    }
    if(hypotheticalCase)return null;
    const recall=current;
    if(recall&&(process||stateCondition?.[0]==='process')&&(/选|填|记|刚才|实际工序|工序是什么|选的/.test(q))){
      const val=s.process, label=conditions.process.answers.find(([k])=>k===val)?.[1];
      if(!label)return result('本票的工序选项还未填写。打开“加工工序”，选择实际处理方式，再按本票判断。');
      const text='本票最近一次选择是“'+label+'”。'+(val==='pack'?'仅简单处理时不适用这项加工增值免进口关税。':val==='make'?'请核实实际工序是否超出微小处理，再看备案等其他条件。':'请核对实际作业步骤。');
      return result(text,[rule],{topic:'process',outcome:val==='pack'?'blocked':val==='make'?'unconfirmed':'unknown'});
    }
    if(stateCondition&&recall&&(previous||/我(?:们)?(?:选|填)|刚(?:才|刚)|选的|填的/.test(q))){
      const [key,field]=stateCondition, label=field.answers.find(([k])=>k===s[field.field])?.[1];
      return result('本票“'+field.label+'”'+(label?'最近记录为“'+label+'”。该项属于企业填报，实际办理情况以凭据为准。':'还未选择。可以回到“条件核对”页核实后填写。'));
    }
    if(recall&&/刚(?:才|刚)|我(?:们)?(?:选|填|录)|填的|填了|已经录入/.test(q)&&!ratio&&!qualifications.test(q)&&!costs.test(q)){
      if(!/怎么|如何|哪里查|从哪查|为什么|要不要|能不能|对不对|是否正确/.test(q)){
        const picked=orderFacts.filter(([_,test])=>test.test(q));
        if(picked.length)return result(picked.map(([label,_,get])=>{
          const value=get(s,compareMode);
          return label+(value?'记录为“'+value+'”':'还没在这笔测算里填');
        }).join('，')+'。');
      }
      const named=Object.entries(fields).filter(([,pattern])=>new RegExp(pattern).test(q)).map(([k])=>k);
      const moneyPage={2:'imported',3:'domestic',4:'sale'}[s.step];
      const keys=named.length?named:/金额|数字|多少/.test(q)&&moneyPage?[moneyPage]:[];
      if(keys.length)return result(keys.map(k=>names[k]+(digits(s[k])?'记录为 '+money(Number(s[k])):'还未填写')).join('，')+'。');
    }
    if(/(怎么|如何|如何计算|公式|单据|从哪|哪里查|哪些|为什么要)/.test(q)&&!/(刚填|按我|按本|我的|多少|本批.*(能否|能不能))/.test(q))return null;
    if(dutyAmount.test(q)){
      if(c.scope==='island'||c.scope==='export')return result(judgment(c));
      if(c.blocked)return result(judgment(c)+'按这批货目前的条件，本项基础进口关税减免额为 0 元。',[rule]);
      if(!Number.isFinite(c.duty))return result('本票还缺关税依据。'+(c.lineDuty?.active&&c.lineDuty.error?c.lineDuty.error:compareMode==='island'?'请填可比订单中这批货实际缴过的基础进口关税。':'请核对同批进口料件完税价格、原产地和适用税率。'),[rule]);
      return result('按本票所填税款或税率，若足额享惠，整批可少缴基础进口关税 '+money(c.duty)+'。'+(costs.test(q)?costLine(c):'')+judgment(c),[rule]);
    }
    if(costs.test(q)){
      const net=costLine(c);
      if(net)return result(net+(c.confirmed?'':'这是按本票当前条件的测算。'),[],{topic:'cost',outcome:c.net>0?'saving':c.net<0?'loss':'even'});
      const gaps=[!compareMode?'比较对象':'',compareMode==='island'&&!digits(s.paid)?'原方案这批实缴基础进口关税':'',compareMode==='mainland'&&(c.lineDuty?.active?c.lineDuty.error:!digits(s.rate)&&'进口料件原适用税率'),!digits(s.extra)?'海南新增费用':''].filter(Boolean);
      return result((c.reason||'')+' '+(gaps.length?'要算本票可省多少钱，先补'+gaps.join('、')+'。':judgment(c)+' 还需核对本票成本依据。'));
    }
    if(ratio||qualifications.test(q)){
      const rate=rateLine(c), missing=['imported','domestic','sale'].filter(k=>!digits(s[k])).map(k=>names[k]);
      const lead=s.exampleKeys?'本页含演示报价。':'按本票已填金额，';
      return result((rate?lead+rate:'')+(rate||!missing.length?judgment(c):'还缺'+missing.join('、')+'。可以回到这笔测算补上金额。'),[rule]);
    }
    return null;
  }

  // 独立试算只取问题中明确列出的金额。无订单参数，避免从当前业务补上未提供的字段。
  function scenarioAmounts(text){
    return changedMoney(text.replace(/内销(?=\s*(?:为|是)?\s*[\d０-９一二两三四五六七八九十])/gu,'内销价格'));
  }
  // 仅用于只读假设。含税价必须与同一笔采购的税率相邻，其他税率不能用来还原采购价。
  function purchaseScenario(raw){
    const q=moneyText.normalize(raw);
    const local=/自产/.test(q);
    const price=new RegExp(moneyText.labels.domestic+'(?:为|是)?(?:含税|不含税|价税合计)?\\s*\\d').test(q);
    if(!price||(!local&&!moneyText.taxIncluded(q)))return null;
    const error='请核实这笔境内采购是否含税。若含税，请同时给出整张发票含税总额和唯一的增值税率。多笔不同税率须逐张折算，再提供不含税到厂价合计。暂不判断比例，没有修改本单。';
    let text=q,invoice;
    if(moneyText.taxIncluded(q)){
      const pattern=new RegExp('('+moneyText.labels.domestic+')(?:为|是)?(含税|价税合计)?\\s*(\\d+(?:\\.\\d{1,2})?)元[,、 ]*(已?含税)?[,、 ]*(?:发票)?(?:增值)?税率(?:为|是)?\\s*(\\d+(?:\\.\\d{1,6})?)%');
      const document=q.match(pattern);
      if(!document||!(document[2]||document[4])||/是否含税|含税(?:与否|未知)|或\s*\d|税率待核|税率不确定/.test(q))return {error};
      const [,label,,amount,,vatRate]=document;
      const line=engine.domesticLine({kind:'domestic',amount,vatRate,taxBasis:'gross'});
      if(!Number.isFinite(line.net))return {error};
      text=q.replace(document[0],label+line.net+'元');
      const remaining=text.replace(/(?:^|[^\d.])30(?:\.0+)?\s*%/g,'');
      if(moneyText.taxIncluded(text)||/税率|发票|另[有一]|%/.test(remaining))return {error};
      invoice={amount,vatRate,net:line.net};
    }else text=q.replace(/不含税(?=\s*\d)/,'');
    const values=scenarioAmounts(text);
    if(!Object.hasOwn(values,'domestic'))return {error};
    const drafts=text.split(/[,;。!、?\n]/).filter(part=>/自产|扣除/.test(part)&&!new RegExp(moneyText.labels.domestic+'\\d').test(part));
    const claims=drafts.flatMap(part=>Array.from(part.matchAll(/(\d+(?:\.\d{1,2})?)元/g),m=>m[1]));
    const withdrawn=/未获认定|未认定|认定失效|撤回|不(?:作|做|予)?扣除|取消勾选|不再扣除|不符合.*扣除/.test(q);
    return {invoice,values,local,withdrawn,claim:claims.length===1?claims[0]:null};
  }
  // 同一批接续加工可以出现多笔境内采购。按每段核对金额来源，任何一笔归属不明都不拼凑分母。
  function chainAmounts(raw){
    // 文号和并列的条号不是未注明单位的投入。金额、单价和无法归属的裸数仍须逐项确认。
    const facts=raw.replace(/(?:\d{4}年)?第\s*\d+\s*号公告|第\s*\d+(?:\s*[、,，]\s*第?\d+)*\s*条/g,'');
    const q=moneyText.normalize(moneyText.withPriceNotes(facts));
    if(moneyText.taxIncluded(q)||/来源未知|金额不明|未结算|待定|未提供|另有|折合|累计采购|采购合计|重复计|含转移|(?:美元|欧元|港币|USD|HKD|EUR)|每(?:件|吨|公斤)|单价|[+\-−×÷]|\d元?或\d/.test(q))return null;
    const items={imported:[],domestic:[],sale:[],transfer:[]};
    for(const part of q.split(/[,;、。!?\n]/)){
      const nums=part.match(/\d+(?:\.\d+)?元/g)||[];
      if(!nums.length){
        if(/\d(?![\d.%])/.test(part.replace(/\d+(?:\.\d+)?%|第?\d+[号条]/g,'')))return null;
        continue;
      }
      if(nums.length!==1||moneyText.entryIssue(part))return null;
      const value=nums[0].slice(0,-1);
      if(!/^\d{1,12}(?:\.\d{1,2})?$/.test(value))return null;
      const parts=scenarioAmounts(part);
      const transfer=/转给|转移|转让|结转|转入|移交/.test(part);
      if(transfer&&!Object.keys(parts).length){items.transfer.push(value);continue;}
      const [key]=Object.keys(parts);
      if(transfer||Object.keys(parts).length!==1||!items[key]||Number(parts[key])!==Number(value))return null;
      items[key].push(value);
    }
    if(items.sale.length!==1||!items.imported.length||!items.domestic.length||!items.transfer.length)return null;
    return items;
  }
  root.HainanOrderContext={answer,amount,batchEdit,editIssue,edit,processEdit,hasItemRates,scenarioAmounts,chainAmounts,purchaseScenario,isScenario:q=>hypothetical.test(q)};
})(globalThis);
