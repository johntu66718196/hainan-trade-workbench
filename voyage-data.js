/* The cinematic intake and the detailed desk share one browser workbook.
 * Only scrubbed public descriptions and field names are sent to the research service. */
(function(root) {
  'use strict';
  const storageKey='hainan_trade_desk_v16', previousKey='hainan_trade_desk_v11';
  const jobs=new Map();
  const time=()=>new Date().toISOString();
  const date=()=>new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});
  const str=v=>typeof v==='string'?v.trim():'';
  const unique=()=>root.crypto?.randomUUID?.()||('voy-'+Date.now()+'-'+Math.random().toString(36).slice(2));
  const plainKeys=['procurement','procurementStage','opportunityQuotes','flowDate','flow','legal','industry','exceptions','regime','lineDrafts','quoteModes','dutyMode','dutyRows','story','company','product','publicSpec','material','origin','processDetail','filingStatus','compareMode','imported','domestic','sale','process','rate','paid','extra','baseline','exampleKeys','exampleDone',
    'triageShortcut','triageDetail','supplierName','supplierGoods','exportPort','exportMemo','saleBasis','saleAlternatives','quoteCommonCost','quoteOrdinaryDuty','quoteReliefCost','quotePrefilled','quoteAutoDone'];
  const quoteLabels={imported:'进口料件',domestic:'境内采购',sale:'内销成交价'};
  const estimatedQuoteKeys=['quoteOrdinaryDuty','quoteReliefCost'];
  const quoteCosts=['quoteCommonCost',...estimatedQuoteKeys];
  const quoteFlags=value=>new Set(str(value).split(',').filter(Boolean));
  function copyFlag(s,name,key,from){
    const current=quoteFlags(s[name]), wanted=quoteFlags(from[name]).has(key);
    if(current.has(key)===wanted)return;
    if(wanted)current.add(key);else current.delete(key);
    s[name]=[...current].join(',');
  }
  function sameQuoteField(a,b,key){
    return str(a[key])===str(b[key])&&['quotePrefilled','quoteAutoDone'].every(
      name=>quoteFlags(a[name]).has(key)===quoteFlags(b[name]).has(key));
  }
  function mergeQuoteCosts(s,saved,previous,edited=[]){
    for(const key of quoteCosts){
      if(edited.includes(key))continue;
      if(previous&&!sameQuoteField(s,previous,key)){
        // 两个标签都动过这一栏时，旧标签的自动重算不能覆盖已保存的手填值或主动留空。
        if(sameQuoteField(saved,previous,key)||!quoteFlags(s.quotePrefilled).has(key)&&quoteFlags(s.quoteAutoDone).has(key))continue;
      }
      if(typeof saved[key]==='string'&&(key in s||saved[key]))s[key]=saved[key];
      for(const name of ['quotePrefilled','quoteAutoDone'])copyFlag(s,name,key,saved);
    }
  }
  const saleMaps={quoteModes:['sale','saleBeforeUnknown'],lineDrafts:['sale']};
  function saleAlternative(s){
    const modes=savedJSON(s.quoteModes,{});
    return {value:s.sale,mode:modes.sale,beforeUnknown:modes.saleBeforeUnknown,rows:savedJSON(s.lineDrafts,{}).sale,
      demo:quoteFlags(s.exampleKeys).has('sale')};
  }
  function saleInputs(s){
    const modes=savedJSON(s.quoteModes,{}),lines=savedJSON(s.lineDrafts,{});
    return JSON.stringify([s.sale,s.saleBasis,s.saleAlternatives,quoteFlags(s.exampleKeys).has('sale'),modes.sale,modes.saleBeforeUnknown,lines.sale]);
  }
  function domesticInputs(s){
    const modes=savedJSON(s.quoteModes,{});
    return JSON.stringify([s.domestic,quoteFlags(s.exampleKeys).has('domestic'),modes.domestic,
      modes.domesticBeforeUnknown,savedJSON(s.lineDrafts,{}).domestic]);
  }
  function restoreDomestic(s,o){
    const saved=o.voyage;
    if(typeof saved?.domestic!=='string')return;
    if('domestic' in s||saved.domestic)s.domestic=saved.domestic;
    copyFlag(s,'exampleKeys','domestic',saved);
    for(const [name,keys] of [['quoteModes',['domestic','domesticBeforeUnknown']],['lineDrafts',['domestic']]]){
      const current={...savedJSON(s[name],{})},latest=savedJSON(saved[name],{});
      let changed=false;
      for(const key of keys){
        if(JSON.stringify(current[key])===JSON.stringify(latest[key]))continue;
        // 旧单未记录口径且没有单据时，手填合计与默认口径相同。
        if(key==='domestic'&&name==='quoteModes'&&current[key]==='total'&&latest[key]===undefined&&
           !savedJSON(saved.lineDrafts,{}).domestic?.length)continue;
        if(Object.hasOwn(latest,key))current[key]=latest[key];else delete current[key];
        changed=true;
      }
      if(changed)s[name]=JSON.stringify(current);
    }
    const details=detailedMaterials(o,'domestic');
    if(!details&&(quoteFlags(s.exampleKeys).has('domestic')||quoteStatus(s,'domestic').pending))return;
    const aggregate=o.materials?.find(row=>row.voyageAggregate==='domestic');
    if(!details&&!aggregate)return;
    const amount=details?root.HainanCalc.calculate(o).tax.domesticPurchased:aggregate.amount;
    const fresh=String(amount??'');
    if(details){
      const samples=quoteFlags(s.exampleKeys);
      if(samples.delete('domestic'))s.exampleKeys=[...samples].join(',');
    }
    if(details||units(fresh,2)!==units(s.domestic,2)){
      const modes=savedJSON(s.quoteModes,{});
      if(modes.domestic&&modes.domestic!=='total'||savedJSON(s.lineDrafts,{}).domestic?.length)
        s.quoteModes=JSON.stringify({...modes,domestic:'total'});
    }
    s.domestic=fresh;
  }
  function restoreSale(s,o){
    const saved=o.voyage;
    if(!saved)return;
    if(typeof saved.sale==='string')s.sale=saved.sale;
    if(saved.saleBasis||Object.hasOwn(s,'saleBasis')&&(Object.hasOwn(saved,'saleBasis')||s.sale))s.saleBasis=str(saved.saleBasis);
    if(typeof saved.saleAlternatives==='string'&&('saleAlternatives' in s||saved.saleAlternatives))s.saleAlternatives=saved.saleAlternatives;
    copyFlag(s,'exampleKeys','sale',saved);
    for(const [name,keys] of Object.entries(saleMaps)){
      const current={...savedJSON(s[name],{})},latest=savedJSON(saved[name],{});
      if(keys.every(k=>JSON.stringify(current[k])===JSON.stringify(latest[k])))continue;
      for(const k of keys){if(Object.hasOwn(latest,k))current[k]=latest[k];else delete current[k];}
      s[name]=JSON.stringify(current);
    }
    // 专业台也可单独更正成交总额。目标价、示例和未确定的单据仍按各自的来源试算。
    if((!Object.hasOwn(s,'saleBasis')||s.saleBasis==='agreed'||!Object.hasOwn(saved,'saleBasis')&&!s.saleBasis)&&
       !quoteFlags(s.exampleKeys).has('sale')&&!quoteStatus(s,'sale').pending&&o.sale!=null&&String(o.sale)!==str(s.sale)){
      const modes=savedJSON(s.quoteModes,{}),hasLines=savedJSON(s.lineDrafts,{}).sale?.length;
      if(hasLines&&units(o.sale,2)!==units(s.sale,2))s.quoteModes=JSON.stringify({...modes,sale:'total'});
      s.sale=String(o.sale);
    }
  }
  function mergeQuoteSources(s,o,previous,edited){
    const saved=o.voyage;
    const aggregate=!detailedMaterials(o,'import')&&o.materials?.find(row=>row.voyageAggregate==='import');
    const deskAmount=aggregate&&!edited.includes('imported')&&s.imported===previous.imported;
    const deskRate=aggregate&&!edited.includes('rate')&&s.rate===previous.rate;
    if(detailedMaterials(o,'domestic')||!edited.includes('domestic')&&
       (edited.length||domesticInputs(s)===domesticInputs(previous)))restoreDomestic(s,o);
    // 金额、价格口径、示例标记和销售明细属于同一次选择；不能用旧页的其中一项拼回新价格。
    if(!edited.some(k=>k==='sale'||k==='saleBasis')&&(edited.length||saleInputs(s)===saleInputs(previous)))restoreSale(s,o);
    else if(!edited.includes('saleBasis')&&s.saleBasis===previous.saleBasis&&s.saleAlternatives===previous.saleAlternatives){
      // 用户明确编辑本页所示口径，另一页刚保存的另一种价格仍须留着，供以后切换。
      if(['target','agreed'].includes(saved.saleBasis)&&saved.saleBasis!==s.saleBasis){
        s.saleAlternatives=JSON.stringify({...savedJSON(saved.saleAlternatives,{}),[saved.saleBasis]:saleAlternative(saved)});
      }else if(typeof saved.saleAlternatives==='string'&&('saleAlternatives' in s||saved.saleAlternatives))s.saleAlternatives=saved.saleAlternatives;
    }
    // 报价仍归系统估算时，下一次重算也要读到同一编号最新的计税依据。
    for(const key of ['rate','imported','extra','compareMode','dutyMode','dutyRows']){
      if(edited.includes(key)||s[key]!==previous[key]||!(key in saved))continue;
      if(key==='extra'&&s.compareMode!==previous.compareMode)continue;
      if(quoteFlags(s.exampleKeys).has(key)!==quoteFlags(previous.exampleKeys).has(key))continue;
      if(str(s[key])!==str(saved[key]))s[key]=saved[key];
      copyFlag(s,'exampleKeys',key,saved);
      if(key==='extra')copyFlag(s,'quotePrefilled',key,saved);
    }
    for(const name of ['quoteModes','lineDrafts']){
      const current={...savedJSON(s[name],{})},old=savedJSON(previous[name],{}),latest=savedJSON(saved[name],{});
      if(JSON.stringify(current.imported)!==JSON.stringify(old.imported)||JSON.stringify(current.imported)===JSON.stringify(latest.imported))continue;
      if('imported' in latest)current.imported=latest.imported;else delete current.imported;
      s[name]=JSON.stringify(current);
    }
    restoreImportDetails(s,o);
    // 专业台合计行可单独改价或清空税率。离开报价页时不得再拿旧问卷覆盖本次读取的合计行。
    const demo=quoteFlags(s.exampleKeys);
    if(deskAmount&&!demo.has('imported')&&!quoteStatus(s,'imported').pending){
      const fresh=String(aggregate.amount??'');
      if(units(fresh,2)!==units(s.imported,2)&&savedJSON(s.lineDrafts,{}).imported?.length)
        s.quoteModes=JSON.stringify({...savedJSON(s.quoteModes,{}),imported:'total'});
      s.imported=fresh;
    }
    if(deskRate&&!demo.has('rate')&&s.dutyMode!=='lines'&&Object.hasOwn(aggregate,'rate'))s.rate=String(aggregate.rate??'');
  }
  function noteQuoteEdit(s,key){
    const auto=quoteFlags(s.quotePrefilled);
    if(auto.delete(key))s.quotePrefilled=[...auto].join(',');
    if(estimatedQuoteKeys.includes(key)||key==='quoteCommonCost'){
      const done=quoteFlags(s.quoteAutoDone);done.add(key);s.quoteAutoDone=[...done].join(',');
    }
  }
  function refreshQuoteEstimates(s,estimates,allowNew){
    const auto=quoteFlags(s.quotePrefilled),done=quoteFlags(s.quoteAutoDone);
    let changed=false;
    for(const key of estimatedQuoteKeys){
      const value=estimates[key];
      if(!auto.has(key)){
        if(!allowNew||value==null||str(s[key])||done.has(key))continue;
        auto.add(key);done.add(key);changed=true;
      }
      // 来源暂缺只清除金额，保留自动归属。用户主动清空则由 noteQuoteEdit 单独记录。
      const next=value??'';
      if(s[key]!==next){s[key]=next;changed=true;}
    }
    s.quotePrefilled=[...auto].join(',');s.quoteAutoDone=[...done].join(',');
    return changed;
  }
  const quoteFields={
    imported:{price:'单价',qty:'数量',fx:'计征汇率',fee:'运保费'},
    domestic:{price:'采购金额',vat:'价内增值税率',fee:'到厂运杂费'},
    sale:{price:'成交单价',qty:'销售数量',vat:'价内增值税率',rebate:'折扣或返利'}
  };
  function savedJSON(text,fallback){
    try{return JSON.parse(text)||fallback;}catch{return fallback;}
  }
  function units(value,places){
    const raw=String(value??'').trim();
    if(!/^\d{1,12}(?:\.\d+)?$/.test(raw))return null;
    const [whole,part='']=raw.split('.');
    return part.length>places?null:BigInt(whole+part.padEnd(places,'0'));
  }
  const round=(n,d)=>(2n*n+d)/(2n*d);
  const documentQuote=root.HainanDocumentQuote||(typeof require==='function'&&require('./document-quote.js'));
  function quoteLines(kind,lines){
    let total=0n;const scale=1000000n;
    for(const [i,line] of lines.entries()){
      const prefix=quoteLabels[kind]+'第 '+(i+1)+' 行';
      if(line?.documentVersion===1){
        try{total+=documentQuote.calculate(kind,line);}catch(error){return {message:prefix+'：'+error.message,total:null};}
        continue;
      }
      const values={};
      for(const [field,label] of Object.entries(quoteFields[kind])){
        const num=units(line?.[field],field==='fee'||field==='rebate'||kind==='domestic'&&field==='price'?2:6);
        if(num===null)return {message:prefix+'：请补充或核对'+label+'。',total:null};
        values[field]=num;
      }
      const {price,qty,fx,fee,vat,rebate}=values;
      if(kind==='imported'){
        if(!fx)return {message:prefix+'：计征汇率必须大于 0。',total:null};
        total+=round(price*qty*fx*100n,scale**3n)+fee;
      }else{
        if(vat>100n*scale)return {message:prefix+'：请核对增值税率。',total:null};
        const gross=kind==='domestic'?price:round(price*qty*100n,scale*scale)-rebate;
        if(gross<0n)return {message:prefix+'：折扣超过成交金额。',total:null};
        total+=round(gross*100n*scale,100n*scale+vat)+(kind==='domestic'?fee:0n);
      }
    }
    if(total>=10n**15n)return {message:'合计超过单票金额范围，请核对单位。',total:null};
    return {message:'',total:Number(total)/100};
  }
  function quoteStatus(s,key){
    const mode=savedJSON(s.quoteModes,{})[key];
    const raw=units(s[key],2),current=raw===null?null:Number(raw)/100;
    const lines=savedJSON(s.lineDrafts,{})[key];
    if(mode==='unknown')return {pending:true,total:null,message:quoteLabels[key]+'价格还没定，可先核对其他条件。'};
    if(mode==='total'||mode==='draft-total'||!Array.isArray(lines)||!lines.length)return {pending:false,total:current,message:''};
    if(lines.every(row=>row?.documentVersion===1&&!documentQuote.moved(row))&&current===null)return {pending:false,total:null,message:''};
    const result=quoteLines(key,lines);
    // Older orders have no record of which total was accepted. Reconcile the saved detail before using it.
    if(!result.message&&result.total===current&&mode!=='pending')return {...result,pending:false};
    return {...result,pending:true,message:result.message||quoteLabels[key]+'明细已更改，请合计并填入本页，或确认采用整批总额。'};
  }
  function dutyByLine(s){
    const parsed=savedJSON(s.dutyRows,[]);
    const input=Array.isArray(parsed)?parsed:[];
    const result={active:s.dutyMode==='lines',rows:[],total:null,duty:null,error:''};
    let base=0n,tax=0n;
    if(!input.length)result.error='请添加本批进口料件，填写各项计税金额与适用税率。';
    for(const [i,line] of input.entries()){
      const name=str(line?.name),basis=str(line?.basis),value=units(line?.amount,2),rate=units(line?.rate,6);
      const valid=name&&value!==null&&rate!==null;
      const duty=valid?round(value*rate,100n*1000000n):null;
      result.rows.push({name,basis,amount:value===null?null:Number(value)/100,rate:rate===null?null:Number(rate)/1e6,duty:duty===null?null:Number(duty)/100});
      if(!valid&&!result.error)result.error='第 '+(i+1)+' 项进口料件：请核对品名、人民币计税金额和从价税率。';
      if(valid){base+=value;tax+=duty;}
    }
    if(base>BigInt(Number.MAX_SAFE_INTEGER)||tax>BigInt(Number.MAX_SAFE_INTEGER))result.error='金额超出可核算范围。';
    const imported=quoteStatus(s,'imported');
    if(!result.error){
      result.total=Number(base)/100;
      if(imported.pending||imported.total===null)result.error='请先核对进口料件整批计税金额。';
      else if(base!==units(s.imported,2))result.error='分项计税金额之和须与本批进口料件总额一致；请核对漏项或重复计入。';
      else result.duty=Number(tax)/100;
    }
    return result;
  }
  // 只读专业台各项已计算的税额。整批合计与新增料件并存时，首行税率不能代表整批。
  function deskDuty(s,o,tax){
    if(o?.cumulative?.enabled||s.compareMode==='island')return null;
    const materials=(o?.materials||[]).filter(row=>row.kind==='import');
    if(materials.length<2)return null;
    const actual=tax||root.HainanCalc.calculate(o).tax;
    const calculated=actual.lines.filter(row=>row.kind==='import');
    const rows=[];
    let error='';
    materials.forEach((item,i)=>{
      const line=calculated[i];
      const key='专业台第 '+(i+1)+' 项进口料件';
      if(item.voyageAggregate==='import'&&Array.isArray(item.voyageDutyRows)&&!str(item.rate)){
        const parts=dutyByLine({imported:String(line.amount??''),dutyMode:'lines',dutyRows:JSON.stringify(item.voyageDutyRows)});
        if(parts.error||parts.duty!==line.duty)error||=key+'的分项税额和计税金额待核，请回专业台核对。';
        rows.push(...parts.rows);
      }else{
        if(line.duty===null||line.amount===null)error||=key+'的计税金额、税率或计税方式待核，请回专业台补充。';
        const base=str(item.dutyBase)?Number(item.dutyBase):line.amount;
        rows.push({name:str(item.name)||key,basis:'专业台分项试算',amount:Number.isFinite(base)?base:null,
          rate:line.duty===null?null:Number(item.rate),duty:line.duty});
      }
    });
    const entered=quoteStatus(s,'imported');
    if(entered.pending||entered.total!==actual.importTotal)error||='进口总额与专业台分项金额不一致，请核对本批料件。';
    const sum=calculated.reduce((total,line)=>total+Math.round((line.duty??0)*100),0);
    if(!Number.isSafeInteger(sum))error='分项税额超出可核算范围。';
    return {desk:true,active:true,rows,total:actual.importTotal,duty:error?null:sum/100,error};
  }
  const orderStorage = root.HainanOrderStorage || (typeof require === 'function' && require('./order-storage.js'));
  function book() {
    const {book:b,legacy} = orderStorage.read(storageKey,previousKey);
    if(legacy){
      for(const o of b.orders)if(o.route&&!o.route.compareMode&&str(o.route.baseLabel)){
        o.route.compareMode=/海南|岛内/.test(o.route.baseLabel)?(/现有|现行|原有|原方式|已在|享惠前|申请前|原待遇|日常/.test(o.route.baseLabel)?'island':''):'mainland';
      }
    }
    return b;
  }
  function recentAssessments(){return root.HainanOrderNavigation.summarizeAssessments(book().orders);}
  function find(b,s){return b.orders.find(o=>o.id===s.orderId);}
  function store(b) {
    b.version='1.6';
    try{orderStorage.write(storageKey,b);}
    catch{throw Error('这次测算没能保存在设备上，请检查浏览器存储空间。');}
  }
  function empty(story) {
    return {id:unique(),businessDate:date(),product:'',company:'',spec:'',destination:'',constraint:'',question:story,
      quantity:'',sale:'',demo:false,updated:time(),materials:[],checks:{enterprise:'unknown',filing:'unknown',process:'unknown',exclusions:'unknown'},
      receipt:'none',route:{compareMode:root.HainanGuide.suggestCompareMode(story)||'',useRates:root.HainanGuide.suggestCompareMode(story)!=='island'},options:{},future:{},tasks:[],history:[],
      draftComposer:{text:story,submittedText:story,tab:'draft',view:'draft'}};
  }
  function safeText(raw,o,limit,question=false) {
    // Discard entire clauses containing contacts, credentials or confidential business identifiers.
    const protectedTerms=/银行账号|身份证|信用代码|客户(?:是|名|叫|名称|编号)|客户底价|合同金额|https?:\/\/|[\w.+-]+@[\w.-]+|1[3-9]\d{9}/i;
    const publicClauses=String(raw||'').replace(/[^，；。！？;\n]+/g,clause=>protectedTerms.test(clause)?'':clause);
    return root.HainanDraftUI.scrubPublicText(publicClauses,o,{question})
      .replace(/(?:报价|售价|成本|预算|进价|货值|内销价|金额|花费|花了|运费|加工费)\s*(?:大约|约为|约|为|是|共计)?\s*[零〇一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟点]+(?:元|块钱|圆)?/g,'')
      .slice(0,limit);
  }
  function matchedOrigin(material,origin) {
    // A region, an uncertain country, or a description of several goods is only a lead.
    if (!/^[\w\u3400-\u9fff· （）()\-]{1,55}$/u.test(material) ||
        !/^[A-Za-z\u3400-\u9fff ·\-]{2,35}$/u.test(origin) ||
        /不知|可能|推测|待|未知|不确定|不清楚|采购|启运|发运|欧美|东南亚|东盟|欧盟|欧洲|亚洲|非洲/.test(origin)) return null;
    return {goods:material,country:origin};
  }
  const nodeHints=typeof module==='object'&&module.exports?require('./trade-fact-hints.js'):null;
  const compact=value=>str(value).normalize('NFKC').replace(/\s+/gu,'').replace(/[\p{Pd}−]/gu,'-');
  function privateModel(text,declaredFor){
    const withoutTariff=text.replace(/(?:HS(?:编码|税号|编号|code)?|(?:商品|海关)(?:编码|编号)|税号|税则号列):?\d{4,10}(?!\d)/gi,'');
    if(!/[a-z][._/-]?\d|\d[_/-]?[a-z]|\d[-_]\d|型号(?:是|为|:)?[a-z\d]|(?:进口|采购|订购)\d{3,}/i.test(withoutTariff))return false;
    if(!declaredFor)return true;
    // 单独给出的公开规格可以有代号，但不要把原单的私有型号换个字段发出去。
    const source=declaredFor.map(compact).join('\n');
    const key=value=>value.toUpperCase().replace(/[._/-]/g,'');
    const repeats=(from,to)=>{
      const target=key(to),codes=from.match(/[a-z\d]+(?:[._/-][a-z\d]+)*/gi)||[];
      return codes.some(code=>/\d/.test(code)&&/[a-z._/-]|\d{3}/i.test(code)&&target.includes(key(code)));
    };
    return repeats(withoutTariff,source)||repeats(source,withoutTariff);
  }
  // 进出口两端都可能有条件。能提取本单事实就保留在本机，提取不到也不等于允许公开。
  function orderTerms(value,question=false,declaredFor=null){
    const raw=str(value).normalize('NFKC');
    if(!raw)return false;
    const text=compact(raw);
    // 单独询问业务概念不携带本单条件，仍交给原公共问答。
    if(question&&/^(?:请问)?(?:什么是|如何理解)?(?:预付款?|预收款?|定金|订金|账期|尾款|首付|交期|交货期)(?:是什么意思|是什么|指什么|的含义)?[?。]?$/.test(text))return false;
    const hints=root.HainanTradeHints||nodeHints;
    if(hints&&['import','export'].some(kind=>Object.keys(hints.suggest(raw,kind)).length))return true;
    // 口述数量、多个报价及未确认的询盘可能没有单一建议。“零件”本身不是数量。
    const measure=/(?:\d|[两一二三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟]+[零〇]?)(?:台|吨|只|件|箱|套|批|包|支|根|个|卷|米|片|袋|瓶|条|张|块|双|公吨|立方米|平方米|公斤|千克|kg|pcs|天|周|日内|工作日|自然日|欧元|美元|美金|日元|港币|港元|英镑|人民币)/i;
    const payment=/[¥$€£%]|(?:USD|EUR|CNY|RMB|AUD|HKD|GBP|JPY)\d|\d(?:USD|EUR|CNY|RMB|AUD|HKD|GBP|JPY)|预付|预收|定金|订金|账期|尾款|首付|实收|到账|还价|底价|议价|deposit|prepay/i;
    const delivery=/收货|交货点|交付地点|验收日|地址|门牌|联系人|送至|送到|交到|交至|送达|验收点|提货点|仓库|仓储区|联系电话|交货期|交期|consignee|deliver(?:y|to)|shipto/i;
    const price=/(?:每|单价)[^,。;!?]{0,12}(?:\d|[零〇两一二三四五六七八九十百千万壹贰叁肆伍陆柒捌玖拾佰仟]+(?:元|块|圆|人民币|点|[,。;!?]|$))|[\d零〇两一二三四五六七八九十百千万]+(?:元|块钱|人民币)?\/\p{L}/u;
    return measure.test(text)||payment.test(text)||delivery.test(text)||price.test(text)||privateModel(text,declaredFor);
  }
  function privateOpening(s,o){
    // 首页改写或清空时，本单的成品和料件仍可能来自上一次接受的原文。
    const sources=new Set([s.story,s.acceptedStory,o?.voyage?.story].map(str));
    return [...sources].some(value=>orderTerms(value));
  }
  // 只在写回前对照本轮原话，不另存询盘。缺少原话时不能从摘录恢复其公开范围。
  function wouldExposeOpening(source,draft,{question=false}={}){
    return !!str(draft)&&orderTerms(source,question)&&!orderTerms(draft);
  }
  function packet(s,o) {
    const local=privateOpening(s,o);
    const sources=[s.story,s.acceptedStory,o?.voyage?.story,s.product,s.material];
    const field=(value,limit,declaredFor)=>orderTerms(value,false,declaredFor)?'':safeText(value,o,limit);
    // 自动带填的名称可能由多轮事实补全，不能靠与本轮简称相等来判断来源。
    const material=local?'':field(s.material,75);
    const origin=local||(str(s.material)&&!material)?'':field(s.origin,60);
    const originFact=matchedOrigin(material,origin);
    const process=local?'':field(s.processDetail,130);
    const details=[field(s.publicSpec,200,sources), material&&'进口料件：'+material,
      origin&&!originFact&&'原产地线索：'+origin, process&&'岛内工序：'+process];
    const product=local?'':field(s.product,85);
    return {company:/[（(]虚构[）)]$/.test(str(s.company))?'':field(s.company,90,sources),product,spec:details.filter(Boolean).join('；').slice(0,200),
      scenario:local?'':safeText(s.story,o,600),destination:({mainland:'中国内地',island:'海南岛内',export:'境外'})[s.flow]||'',businessDate:s.flow==='island'?s.flowDate||'':o.businessDate,
      ...(originFact?{originFacts:[originFact]}:{})};
  }
  function confirmedField(o,path) {
    return !!o?.orderDraft?.fields?.some(f=>f.path===path&&f.status==='confirmed');
  }
  // 仅核对已经填过、且关联合规资料的身份信息。首录和仅有报价的草稿不加一步。
  function identityReview(s,keys){
    if(!s.orderId||s.story.trim()!==s.acceptedStory)return null;
    const relevant=keys.filter(k=>['company','product','material','origin'].includes(k));
    if(!relevant.length)return null;
    const o=find(book(),s);
    const blocked=message=>({message});
    if(!o||o.voyage?.story!==s.acceptedStory)return blocked('这笔测算已变化，请重新打开核对。');
    for(const k of relevant){
      if(confirmedField(o,k==='material'?'materials.0.name':k==='origin'?'materials.0.origin':k))
        return blocked('这项资料已有复核记录。请到测算明细核对原记录，另一笔业务可新算一批货。');
      if((k==='material'||k==='origin')&&detailedMaterials(o,'import'))
        return blocked('已有逐行填写的进口料件，请到测算明细核对相应料件和依据。');
      if(str(o.voyage[k])!==str(s[k]))return blocked('这项资料已在别处更新，请重新打开本单核对。');
    }
    if(!relevant.some(k=>str(s[k]).trim()))return null;
    const reviewed=['filing','enterprise','exclusions','process'].some(k=>['yes','no'].includes(o.checks?.[k]))||
      ['legal','industry'].some(k=>['yes','no'].includes(o.voyage[k]))||
      ['bonded','zero','paid'].includes(o.checks?.importRegime)||o.measures?.additional==='excluded'||
      o.receipt==='confirmed'||o.receiptProof||o.orderDraft?.sources?.length||o.measures?.additionalProof||
      o.materials?.some(m=>m.hs||m.proof||m.originProof||m.quotaLookup?.hs);
    return reviewed?{order:o}:null;
  }
  function restoreFiling(s,o) {
    const answer=o.voyage?.filingStatus,record=o.checks?.filing;
    if(record==='yes'||record==='no')s.filingStatus=record;
    // 专业台用同一个 unknown 表示未答和不确定，问卷须保留用户是否作答。
    else if(record==='unknown')s.filingStatus=answer==='unknown'||confirmedField(o,'checks.filing')?'unknown':'';
    else if(typeof answer==='string')s.filingStatus=answer;
  }
  function confirmedSalesFlow(o) {
    const flow=o?.checks?.salesFlow;
    return ['mainland','island','export'].includes(flow)&&confirmedField(o,'checks.salesFlow')?flow:'';
  }
  async function api(path,body,signal) {
    const headers={};
    if(body)headers['Content-Type']='application/json';
    if(path==='draft')headers['X-Hainan-Draft-View']='guidance-v1';
    const res=await fetch('api/'+path,{method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,
      headers,credentials:'same-origin',cache:'no-store',signal});
    let data;
    try{data=await res.json();}catch{throw Error('未收到工作台服务的答复，请重试。');}
    if(!res.ok||data?.ok===false)throw Error(data?.error||'调查未完成，可稍后重查。');
    // 空成功响应不能被安装成新底稿，否则会覆盖同一单上次留存的资料。
    if(path==='draft'&&(!data||typeof data!=='object'||Array.isArray(data)||!Object.keys(data).some(key=>key!=='ok')))
      throw Error('本次未收到有效的查证资料，可稍后重查。');
    return data;
  }
  function detailedMaterials(order, kind) {
    const rows=(order?.materials||[]).filter(row=>row.kind===kind);
    return rows.length===1&&rows[0].voyageAggregate ? 0 : rows.length;
  }
  function restoreImportDetails(s,o){
    if(!detailedMaterials(o,'import'))return;
    const total=root.HainanCalc.calculate(o).tax.importTotal;
    s.imported=String(total??'');
    const samples=quoteFlags(s.exampleKeys);
    if(samples.delete('imported'))s.exampleKeys=[...samples].join(',');
    const modes=savedJSON(s.quoteModes,{});
    if(modes.imported||savedJSON(s.lineDrafts,{}).imported?.length)
      s.quoteModes=JSON.stringify({...modes,imported:'total'});
  }
  function writeFields(o,s,previousView,edited=[],refreshQuote) {
    const previous=o.voyage||{},lockedFlow=confirmedSalesFlow(o);
    const filingLocked=confirmedField(o,'checks.filing'),filingEdited=edited.includes('filingStatus');
    // 专业台已确认的实际去向同时约束问卷快照；否则路线和报告可能读取不同的销售去向。
    if(lockedFlow)s.flow=lockedFlow;
    if(filingLocked||previousView&&!filingEdited&&(edited.length>0||s.filingStatus===previousView.filingStatus))restoreFiling(s,o);
    if(o.voyage&&previous.story===str(s.story)){
      if(previousView)mergeQuoteSources(s,o,previousView,edited);
      mergeQuoteCosts(s,previous,previousView,edited);
      refreshQuote?.();
    }
    const stage=Object.fromEntries(plainKeys.map(k=>[k,str(s[k])]));
    const filing=['yes','no'].includes(stage.filingStatus)?stage.filingStatus:'unknown';
    // 明确重答可能与原问卷相同，但专业台期间已经手工改过这一栏。
    const updateFiling=filingEdited&&!filingLocked&&o.checks?.filing!==filing;
    const same=plainKeys.every(k=>stage[k]===str(previous[k]));
    const pendingRow=kind=>o.materials.find(m=>m.voyageAggregate===kind);
    const actualSale=!Object.hasOwn(s,'saleBasis')||s.saleBasis==='agreed';
    const needsRepair=k=>quoteStatus(stage,k).pending&&(k==='sale'?actualSale&&!!o.sale:pendingRow(k==='domestic'?'domestic':'import')?.amount!=='');
    const repair=Object.keys(quoteLabels).some(needsRepair);
    const editActualSale=actualSale&&!quoteFlags(stage.exampleKeys).has('sale')&&edited.includes('sale')&&!quoteStatus(stage,'sale').pending&&stage.sale!==str(o.sale);
    const domesticRow=pendingRow('domestic');
    const editDomestic=edited.includes('domestic')&&!detailedMaterials(o,'domestic')&&
      !quoteFlags(stage.exampleKeys).has('domestic')&&!quoteStatus(stage,'domestic').pending&&
      stage.domestic!==String(domesticRow?.amount??'');
    const importedRow=pendingRow('import');
    const canEditImport=!detailedMaterials(o,'import')&&!quoteFlags(stage.exampleKeys).has('imported');
    const editImport=canEditImport&&edited.includes('imported')&&!quoteStatus(stage,'imported').pending&&stage.imported!==String(importedRow?.amount??'');
    const editRate=canEditImport&&edited.includes('rate')&&stage.dutyMode!=='lines'&&!quoteFlags(stage.exampleKeys).has('rate')&&stage.rate!==String(importedRow?.rate??'');
    if(same&&!repair&&!updateFiling&&!editActualSale&&!editDomestic&&!editImport&&!editRate)return false;
    const demoKeys=new Set(stage.exampleKeys.split(',').filter(Boolean));
    const priorDemo=new Set(str(previous.exampleKeys).split(',').filter(Boolean));
    const changed=k=>stage[k]!==str(previous[k])||demoKeys.has(k)!==priorDemo.has(k);
    const factual=k=>demoKeys.has(k)||quoteLabels[k]&&quoteStatus(stage,k).pending?'':stage[k];
    const quoteChanged=k=>changed(k)||needsRepair(k)||quoteStatus(stage,k).pending!==quoteStatus(previous,k).pending;
    if(changed('compareMode')&&['mainland','island'].includes(stage.compareMode)&&o.route.compareMode!==stage.compareMode){
      const {comparisonInputs={},...previousRoute}=o.route;
      const old=o.route.compareMode;
      if(old)comparisonInputs[old]=previousRoute;
      const fresh={useRates:stage.compareMode==='mainland',...(old?{}:previousRoute)};
      o.route={...fresh,...comparisonInputs[stage.compareMode],compareMode:stage.compareMode,comparisonInputs};
    }
    if(changed('company')&&!confirmedField(o,'company'))o.company=stage.company;
    if(changed('product')&&!confirmedField(o,'product'))o.product=stage.product;
    if(!filingLocked&&(changed('filingStatus')||updateFiling))o.checks.filing=filing;
    if(changed('publicSpec')||changed('processDetail')){
      o.publicSpec=stage.publicSpec;
      if(!confirmedField(o,'spec'))o.spec=[stage.publicSpec,stage.processDetail].filter(Boolean).join('；');
    }
    if(changed('material')||changed('origin')||changed('story')&&stage.material){
      const current=privateOpening(s)||orderTerms(stage.material)||orderTerms(stage.origin)?null:matchedOrigin(stage.material,stage.origin);
      const former=matchedOrigin(str(previous.material),str(previous.origin));
      const facts=(o.draftComposer.originFacts||[]).filter(f=>!(former&&former.goods===f.goods&&former.country===f.country));
      if(current&&!facts.some(f=>f.goods===current.goods))facts.push(current);
      o.draftComposer.originFacts=facts;
    }
    // 切换口径或从旧页面采用示例，均不能用空的模拟占位值清除实单成交价。
    if(actualSale&&!demoKeys.has('sale')&&(quoteChanged('sale')||changed('saleBasis')||editActualSale))o.sale=factual('sale');
    if(changed('process')&&!confirmedField(o,'checks.process')){
      // Choosing a manufacturing operation alone cannot establish legal qualification.
      o.checks.process=stage.process==='pack'?'no':'unknown';
    }
    if((changed('legal')||changed('industry'))&&!confirmedField(o,'checks.enterprise')){
      o.checks.enterprise=[stage.legal,stage.industry].includes('no')?'no':
        stage.legal==='yes'&&stage.industry==='yes'?'yes':'unknown';
    }
    if(changed('exceptions')&&!confirmedField(o,'checks.exclusions')){
      o.checks.exclusions=({clear:'yes',hit:'no',waived:'unknown'})[stage.exceptions]||'unknown';
    }
    if(changed('regime')&&!confirmedField(o,'checks.importRegime')){
      o.checks.importRegime=['bonded','zero','paid'].includes(stage.regime)?stage.regime:'unknown';
    }
    if(changed('story')){
      o.question=stage.story;
      o.draftComposer.text=o.draftComposer.submittedText=stage.story;
      // 浏览主线和目的港备忘都不能充当销售去向。模糊描述明确以待定落单。
      if(!lockedFlow)o.checks.salesFlow=stage.flow||root.HainanStoryIntake?.recommendLine(stage.story).flow||'unknown';
    }
    if(stage.flow==='island'&&(changed('flow')||changed('flowDate'))){
      if(previous.flow!=='island')o.voyageBaseDate=o.businessDate;
      o.businessDate=stage.flowDate||'';
    }else if(previous.flow==='island'&&changed('flow')&&o.voyageBaseDate){
      o.businessDate=o.voyageBaseDate;delete o.voyageBaseDate;
    }
    if(changed('flow')&&!lockedFlow)o.checks.salesFlow=stage.flow||'unknown';
    for(const [key,kind,name] of [['imported','import','本批进口料件合计'],['domestic','domestic','本批境内采购料件合计']]){
      if(!quoteChanged(key)&&!(kind==='domestic'&&editDomestic)&&!(kind==='import'&&(editImport||editRate||['rate','material','origin','dutyMode','dutyRows','compareMode'].some(changed))))continue;
      if(detailedMaterials(o,kind))continue;
      const idx=o.materials.findIndex(v=>v.voyageAggregate===kind);
      const amount=factual(key);
      if(!amount&&!quoteStatus(stage,key).pending&&!(kind==='import'&&stage.material)){if(idx>=0)o.materials.splice(idx,1);continue;}
      const row={...(idx>=0?o.materials[idx]:{}),kind,name,amount,voyageAggregate:kind};
      if(kind==='import'){
        row.name=stage.material||name;
        if(stage.dutyMode==='lines'&&stage.compareMode==='mainland'){
          row.voyageDutyRows=dutyByLine(stage).rows;row.rate='';
        }else if(editRate||changed('rate')||idx<0||row.voyageDutyRows){
          row.rate=factual('rate');delete row.voyageDutyRows;
        }
        if(changed('origin')||idx<0)row.origin=stage.origin;
      }
      if(idx>=0)o.materials[idx]=row;else o.materials.push(row);
    }
    if(repair||editImport||editRate||['compareMode','imported','rate','paid','extra','baseline','dutyMode','dutyRows','quoteModes','lineDrafts'].some(changed)){
      const byLine=o.route.compareMode!=='island'&&stage.dutyMode==='lines';
      const lineDuty=byLine?dutyByLine(stage):null;
      const pending=Object.keys(quoteLabels).some(k=>(k!=='sale'||actualSale)&&quoteStatus(stage,k).pending);
      o.draftComposer.dutyTrial={mode:byLine?'lines':o.route.compareMode==='island'?'paid':'rate',value:factual('imported'),rate:factual('rate'),paid:factual('paid'),extra:factual('extra'),base:factual('baseline'),
        ...(byLine?{estimate:pending||lineDuty.duty===null?'':String(lineDuty.duty),rows:lineDuty.rows}:{}),...(pending?{quotePending:true}:{})};
    }
    o.voyage=stage;o.updated=time();return true;
  }
  function activeCase(s) {
    const b=book(),story=str(s.story);
    let o=find(b,s);
    if(!o||o.voyage?.story!==story){
      const pending=s.openingDraftId&&b.orders.find(row=>row.id===s.openingDraftId&&row.openingDraft);
      if(pending){
        o=Object.assign(pending,empty(story),{id:pending.id});
        delete o.openingDraft;s.openingDraftId='';
      }else{o=empty(story);b.orders.unshift(o);}
      b.active=o.id;s.orderId=o.id;
      writeFields(o,s);store(b);
    }
    return o;
  }
  function sync(s,previousView,edited=[],refreshQuote) {
    const b=book(),o=find(b,s);
    // 本标签只改别的栏时，保留同单另一标签已保存的答案和成本基准。
    if(previousView?.orderId!==s.orderId||previousView?.story!==s.story)previousView=null;
    if(previousView&&o?.voyage?.story===str(s.story)){
      if(s.exceptions===previousView.exceptions&&typeof o.voyage.exceptions==='string')s.exceptions=o.voyage.exceptions;
      for(const k of ['flow','exportPort','exportMemo']){
        if(s[k]===previousView[k]&&typeof o.voyage[k]==='string')s[k]=o.voyage[k];
      }
      if(s.baseline===previousView.baseline&&s.compareMode===previousView.compareMode&&
         quoteFlags(s.exampleKeys).has('baseline')===quoteFlags(previousView.exampleKeys).has('baseline'))restoreCostBaseline(s,o.voyage);
    }
    // Edits on the first screen only become a new work order after the user proceeds.
    const enteredLines=s.dutyMode==='lines'&&o?.voyage?.dutyMode!=='lines';
    if(o&&str(s.story)===o.voyage?.story&&writeFields(o,s,previousView,edited,refreshQuote)){
      store(b);
      if(enteredLines)root.HainanRouteHandoff?.discardLinePending(root.localStorage,o.id);
    }
    return describe(s,o?.voyage?.story===str(s.story)?o:null);
  }
  // 比价草稿独立保存。仅在进口栏空白、没有专业台明细和待采用旧单据时交接。
  function adoptImportOffer(s,raw,side) {
    const reject=error=>({ok:false,error});
    const changed='本单已变化，未带入报价。请先重新打开本单核对。';
    const occupied='本单已有进口金额、明细或待核记录，原记录已保留。请返回进口单据逐项核对。';
    if(!['A','B'].includes(side)||s.flow!=='mainland'||!s.orderId||s.story.trim()!==s.acceptedStory)return reject(changed);
    const calculator=root.HainanImportOffers, storage=root.HainanImportOffersStore;
    try{
      const before=root.localStorage.getItem(storageKey);
      const saved=storage.read(s.orderId);
      if(!saved.ok)return reject(saved.error);
      if(Object.keys({...saved.raw,...raw}).some(k=>saved.raw[k]!==raw[k]))return reject(changed);
      const result=calculator.evaluate(saved.raw)[side];
      if(!result.document||result.document>999999999999)return reject('这张单据暂时无法带入。请补齐货款、运保费并核对金额上限。');
      const b=book(),o=find(b,s),stage=o?.voyage;
      if(!stage||stage.story!==s.acceptedStory||stage.flow!=='mainland')return reject(changed);
      const lines=JSON.parse(stage.lineDrafts||'{}'),modes=JSON.parse(stage.quoteModes||'{}');
      const pending=root.HainanRouteHandoff?.readPending(root.localStorage,o.id);
      if([stage,s].some(v=>str(v.imported)||v.dutyMode==='lines'||quoteFlags(v.exampleKeys).has('imported'))||
        !Array.isArray(o.materials)||o.materials.some(m=>m.kind==='import'&&(!m.voyageAggregate||String(m.amount??'')!==''||m.voyageDutyRows))||
        lines.imported?.length||modes.imported||modes.importedBeforeUnknown||pending?.imported!==undefined)return reject(occupied);
      if(!lines||!modes||typeof lines!=='object'||typeof modes!=='object'||Array.isArray(lines)||Array.isArray(modes))return reject(changed);
      const row=calculator.documentLine(saved.raw,side);
      const imported=(result.document/100).toFixed(2);
      const next={...stage,imported,lineDrafts:JSON.stringify({...lines,imported:[row]}),quoteModes:JSON.stringify({...modes,imported:'lines'})};
      const basis=quoteStatus(next,'imported');
      if(basis.pending||basis.total!==result.document/100)return reject('单据合计与折算额未对上。原单没有更改。');
      if(!writeFields(o,next,null,['imported']) || root.localStorage.getItem(storageKey)!==before)return reject(changed);
      store(b);
      const actual=find(book(),s);
      if(actual?.voyage?.imported!==imported||actual.voyage.lineDrafts!==next.lineDrafts||
        !actual.materials.some(m=>m.voyageAggregate==='import'&&m.amount===imported))return reject('保存后记录不一致，请回本单核对。');
      Object.assign(s,actual.voyage);
      return {ok:true,amount:basis.total};
    }catch{return reject('无法核对本机订单或保存单据。请核对本机存储再试。');}
  }
  function correctOpening(s) {
    const previous=str(s.acceptedStory);
    if(!previous||root.HainanStoryIntake.inspect(previous).kind==='ready'||root.HainanStoryIntake.inspect(s.story).kind!=='ready')return;
    const b=book(),o=find(b,s);
    if(o?.voyage?.story===previous && writeFields(o,s))store(b);
  }
  async function start(s,opts={}) {
    const intake=root.HainanStoryIntake.inspect(s.story);
    if(intake.kind!=='ready')throw Error(intake.hint);
    let o=activeCase(s);
    sync(s,opts.previousView);
    const b=book();o=find(b,s);
    const p=packet(s,o),sig=JSON.stringify(p);
    const old=jobs.get(o.id);
    if(!p.scenario&&!p.company&&!p.spec&&!p.product){
      old?.controller.abort();
      if(privateOpening(s,o))return describe(s,o);
      throw Error('请提供可公开的品名、企业或业务方向。');
    }
    if(old?.sig===sig)return old.run;
    old?.controller.abort();
    const prior=o.draftComposer,stamp=Date.parse(prior.lastQueryAt||'');
    const previous=o.orderDraft;
    const needsCompanyReview=legacyPartyResearch(previous)||(previous?.subject?.company&&(!previous.evidenceStatus?.companyMessage||
      (previous.subject.product&&(previous.evidenceStatus?.medicalLookupVersion!==1||needsQualityLookup(previous)))));
    if(!opts.force&&!needsCompanyReview&&o.orderDraft&&sig===JSON.stringify(o.orderDraft.publicInput)&&Date.now()-stamp<86400000)return describe(s,o);
    const capture=root.HainanOrderDraft.capture(o),controller=new AbortController(),id=o.id;
    const token={sig,controller};jobs.set(id,token);
    prior.lastQueryState='pending';prior.notice='';store(b);
    token.run=(async()=>{
      const timeout=setTimeout(()=>controller.abort(),150000);
      try{
        const response=await api('draft',p,controller.signal);
        const bb=book(),now=bb.orders.find(v=>v.id===id);
        if(jobs.get(id)!==token||!now)return view(s);
        if(JSON.stringify(packet(now.voyage,now))!==sig)throw Error('企业或规格已更新，请按新资料重新核查。');
        const result=root.HainanOrderDraft.install(now,response,capture,{packet:p});
        if(!result.ok)throw Error(result.message);
        const updated=result.order;
        updated.orderDraft.publicInput=p;
        Object.assign(updated.draftComposer,{lastQueryState:response.mode||'partial',lastQueryAt:time(),lastPublicScenario:p.scenario,notice:response.notice||''});
        updated.updated=time();bb.orders[bb.orders.indexOf(now)]=updated;store(bb);
      }catch(err){
        if(jobs.get(id)===token){
          const bb=book(),now=bb.orders.find(v=>v.id===id);
          if(now){now.draftComposer.lastQueryState='failed';now.draftComposer.notice=err.name==='AbortError'?'本次核查超时，可以重试。':err.message;store(bb);}
        }
      }finally{clearTimeout(timeout);if(jobs.get(id)===token)jobs.delete(id);}
      return view(s);
    })();
    return token.run;
  }
  function rows(d) {
    if(!d)return [];
    const published=(d.publicFindings||[]).map(x=>{
      const source=d.sources.find(src=>x.sourceIds?.includes(src.id));
      return {label:'公开调查',value:x.headline,basis:x.scope,findingKind:x.kind,findingEntity:x.entity||'',
        findingProduct:x.product||'',findingModel:x.model||'',findingFreshness:x.freshness||source?.freshness||'',sourceUrl:source?.url,sourceTitle:source?.title,
        excerpt:source?.excerptType==='quote'?source.detail:'',kind:/^(medical|quality)_/.test(x.kind||'')?'已收录官方原件':'公开资料'};
    });
    const ids=['company','product','spec','checks.enterprise','checks.filing','checks.process','checks.salesFlow','checks.importRegime','checks.exclusions',
      'measures.quota','measures.remedy','measures.suspension','measures.additional'];
    const fields=ids.map(id=>d.fields.find(f=>f.id===id||f.path===id)).filter(Boolean)
      .concat(d.fields.filter(f=>f.path==='materials.+').slice(0,12));
    const result=fields.map(f=>{
      const opt=f.options.find(x=>x.id===f.selectedId),g=f.guidance,prov=root.HainanOrderDraft.provenance(f);
      const src=opt?.sources?.[0]||d.sources.find(x=>g?.sourceIds?.includes(x.id));
      return {fieldId:f.id,path:f.path,label:f.label,candidateValue:opt?.value??null,value:(f.touched?opt?.label:g?.headline||opt?.label)||'需要本批资料',
        basis:(f.touched?opt?.reason:g?.reason||opt?.reason)||g?.question||f.needed?.join('、')||'等待本批凭证',
        sourceUrl:src?.url||'',kind:f.confirmation?.verified?'本批已确认':f.touched?'已选工作假设':prov.origin,
        selectedId:f.selectedId,options:f.status==='confirmed'?[]:f.options.map(o=>({id:o.id,label:o.label}))};
    });
    return [...published,...result];
  }
  function plannedPlant(s, mode, flow, tax, trial, conflict) {
    if(mode!=='mainland'||flow!=='mainland')return null;
    if(s.legal!=='no'&&s.filingStatus!=='no')return null;
    const conditions=[];
    if(s.legal!=='yes')conditions.push('设立或确认海南独立法人生产主体');
    if(s.filingStatus!=='yes')conditions.push('完成或确认对应企业、料件、成品和工艺备案');
    const result={conditions,net:null,percent:null,duty:null,error:''};
    const projectedRisks=tax.risks.filter(r=>r.code==='filing'&&s.filingStatus==='no'||
      r.code==='enterprise'&&s.legal==='no'&&!/鼓励类/.test(r.quote));
    const accountedFor=new Set(projectedRisks.map(r=>r.label+'：'+r.quote));
    if(tax.pass===false)result.error='即使完成设立和备案，按当前料件及成交价仍未达到加工增值门槛。';
    else if(s.industry==='no'||s.process==='pack'||s.exceptions==='hit'||s.regime==='paid')
      result.error='这批货还有其他条件不满足。即使办好设立和备案，仍不能享受这项关税减免。';
    else if(conflict||tax.incompatible.some(issue=>!accountedFor.has(issue))||
      tax.risks.some(r=>r.code!=='receipt'&&!projectedRisks.includes(r)))
      result.error='这批货的资料有冲突，或有其他条件不满足。请先核对相应凭据。';
    else if(tax.pass!==true||s.industry!=='yes'||s.process!=='make'||s.exceptions!=='clear'||!['bonded','zero'].includes(s.regime))
      result.error='另需核对加工增值率、鼓励类项目、实际工序、贸易措施和进口监管方式。';
    else if(trial.error||!Number.isFinite(trial.net))
      result.error=trial.error||'补充进口料件税率和海南新增费用后，可计算这项假设下的净差额。';
    else Object.assign(result,{net:trial.net,percent:trial.percent,duty:trial.duty});
    return result;
  }
  function compute(s,o,d) {
    // 同一种料件有合计和新增行时，工作台保留的每一行都已属于明细。只替换单独的问卷合计行。
    const detailed={import:detailedMaterials(o,'import'),domestic:detailedMaterials(o,'domestic')};
    const scenario={...o,orderDraft:d||undefined,materials:[...(o.materials||[]).filter(m=>!m.voyageAggregate||detailed[m.kind])],
      checks:{...o.checks},sale:o.sale||'',businessDate:s.flow==='island'?s.flowDate||'':o.businessDate||date()};
    const demo=new Set(str(s.exampleKeys).split(','));
    const attached=o.voyage||{};
    // Keep subsequently edited desk fields authoritative while allowing deliberate sample inputs in the scenario only.
    const indicativeSale=Object.hasOwn(s,'saleBasis')&&s.saleBasis!=='agreed';
    if(indicativeSale||demo.has('sale')||str(s.sale)!==attached.sale)scenario.sale=str(s.sale);
    for(const [name,kind] of [['imported','import'],['domestic','domestic']]){
      if(detailed[kind])continue;
      const real=o.materials?.find(m=>m.voyageAggregate===kind);
      const changed=str(s[name])!==attached[name];
      const val=demo.has(name)||changed?str(s[name]):real?.amount;
      if(val!==undefined&&val!=='')scenario.materials.push({...real,name:real?.name||name,kind,amount:val});
    }
    if(s.process==='pack')scenario.checks.process='no';
    const tax=root.HainanCalc.calculate(scenario).tax;
    // 税务计入金额来自同一次计算。末家问卷的采购额、现金支出不能代替整条链的原始投入。
    const chain=o.cumulative?.enabled===true,awaiting=chain&&Object.hasOwn(tax,'conditionalRate');
    const adjusted=chain||tax.deducted>0||scenario.materials.some(row=>row.kind==='domestic'&&row.vatRate);
    const basis=adjusted?{
      chain,awaiting,downstream:tax.downstreamPurchases,imported:tax.importTotal,domestic:tax.domesticTotal,
      purchased:tax.domesticPurchased,deducted:tax.deducted,sale:scenario.sale,conditionalRate:tax.conditionalRate,
      conditionalPass:tax.conditionalPass,conditionalGap:tax.conditionalGapSale,
      conditionalMin:tax.conditionalMinSale,missing:tax.chainPending||[]
    }:null;
    const intent=root.HainanGuide.screenTrade(s.story,d?.tradeIntent);
    const flow=o.checks?.salesFlow||s.flow||intent.flow;
    // The island branch has a separate scope. Never infer its duty or cost delta using the mainland case.
    const islandScope=flow==='island';
    const excluded=['export','transit'].includes(flow)||(!islandScope&&tax.review==='存在不符条件');
    const blocked=excluded||tax.pass===false;
    const conflict=tax.conflicts?.length||d?.evidenceConflicts?.some(h=>!root.HainanCalc.isEvidenceResolved(o,h));
    const fullDraft=d?root.HainanOrderDraft.compareEligibility(o):null;
    const hold=conflict||fullDraft?.blocked&&!blocked;
    const mode=s.compareMode||o.route?.compareMode||root.HainanGuide.suggestCompareMode(s.story);
    const entry={mode:mode==='island'?'paid':'rate',value:s.imported,rate:s.rate,paid:s.paid,base:s.baseline,extra:s.extra};
    const lineDuty=(mode==='mainland'&&deskDuty(s,o,tax))||dutyByLine(s);
    lineDuty.active=!chain&&mode==='mainland'&&lineDuty.active;
    if(lineDuty.active)Object.assign(entry,{mode:'lines',estimate:lineDuty.duty===null?'':String(lineDuty.duty)});
    const trial=root.HainanGuide.compareDutyTrial(entry);
    const result=blocked?root.HainanGuide.compareDutyTrial({...entry,mode:'paid',paid:'0'}):trial;
    const error=chain?'':(lineDuty.active&&!blocked&&lineDuty.error)||trial.error||result.error||'';
    const exclusionDocumented=root.HainanCalc.hasExclusionReference(o.measures);
    const measures=root.HainanCalc.explicitMeasureReview(o), exclusion=root.HainanCalc.exclusionReview(o);
    // 原文、企业逐项自核和官方个案结论各自保留。报告和报价共用同一个阻断原因。
    const measureHold=measures.conflict?'本单已标记'+measures.labels.join('、')+'适用，与贸易措施总项记录冲突。核实前不能按免税报价。':
      exclusion.pending||s.exceptions==='waived'?
        (measures.labels.length?'本单已标记'+measures.labels.join('、')+'适用，本批不符合加工增值免关税条件。加征排除另待核实。':
          '本批加征关税排除待核，不能按免税报价。')+
        (exclusion.detail||'请逐项核实全部适用措施、商品或料件、期限及本批凭证。'):'';
    const uncertainRegime=s.regime==='unknown'||!!measureHold;
    // 末家的交易价格和单厂报价不能还原各家实际税款及全链成本。
    const chainHold=chain&&flow==='mainland'?'累计比例只用于核对门槛。请分企业核对转移结算、实际成本和税款，再判断整批收益。':'';
    const available=!chain&&flow==='mainland'&&tax.materialTotal>0&&(blocked||!uncertainRegime&&!hold&&tax.pass===true&&s.process==='make');
    const quoteIssues=Object.keys(quoteLabels).map(key=>({key,...quoteStatus(s,key)})).filter(q=>q.pending);
    if(quoteIssues.length)return {quoteIssues,lineDuty,measureHold,chainHold,basis:chain?basis:null,rate:null,pass:null,scope:flow,net:null,duty:null,percent:null,confirmed:false,blocked:excluded,error:'',reason:quoteIssues[0].message};
    return {quoteIssues,lineDuty,basis,rate:tax.rate,pass:tax.pass,minSale:tax.minSale,gap:tax.gapSale,gapCost:tax.gapCost,maxMaterial:tax.maxMaterial,materialTotal:tax.materialTotal,
      ordinaryDuty:flow==='mainland'&&!chain?root.HainanGuide.dutyExposure(entry):null,
      scope:flow,measureHold,chainHold,pendingRegime:uncertainRegime,exclusionDocumented,receiptRecorded:tax.receiptRecorded,duty:flow!=='mainland'||chain||uncertainRegime?null:trial.duty??null,
      net:!error&&available?result.net:null,percent:!error&&available?result.percent:null,error,blocked,
      planned:chain||measureHold?null:plannedPlant(s,mode,flow,tax,trial,conflict),
      confirmed:!chain&&!indicativeSale&&!!d&&!islandScope&&!uncertainRegime&&!blocked&&!hold&&tax.receiptRecorded&&tax.pass===true&&tax.review==='条件自述符合'&&tax.ruleEvidence.status==='verified',
      reason:islandScope?root.HainanCalc.islandPolicy(s.flowDate).detail:
        flow==='export'?'本票直接出口境外，不属于海南加工后进入内地的免关税路径。':
        awaiting?'本单按专业台保税累计口径试算。'+tax.chainPending.join('、')+'待核实，不能据此按免税报价。':
        s.legal==='no'?'本票生产主体未同时满足海南登记与独立法人条件。':
        s.industry==='no'?'企业自述本项目未满足鼓励类产业条件。':
        s.exceptions==='hit'?'本票涉及尚未排除的特殊贸易措施，按当前条件不享受本项减免。':
        excluded?(tax.incompatible?.[0]||(o.checks?.filing==='no'?'企业自述本票备案条件尚未满足。请核对企业与进口料件、成品及工艺的备案范围。':'当前选择或销售流向不符合本项优惠条件。')):tax.pass===false?'按所填料件与售价，加工增值未达到门槛。':
        measureHold|| (uncertainRegime?'进口料件完税状态尚待逐项核对。':hold?'已有资料涉及例外或记录冲突，需先核对适用范围。':chainHold?'累计资料按企业自述，仍须核对联合备案、上游累计码及各家原始投入。':flow!=='mainland'?'需确认这票货经海南加工后销往内地。':'')};
  }
  function reportTariffBasis(s,o) {
    const businessDate=str(o?.businessDate);
    const imported=(o?.materials||[]).filter(m=>m.kind==='import');
    const inputs=imported.length?imported:(s.material||s.origin?[{name:s.material,origin:s.origin}]:[]);
    const materials=inputs.map(m=>{
      const name=str(m.name),origin=str(m.origin),hs=str(m.hs),q=m.quotaLookup;
      const officialQuota=typeof q?.source==='string'&&/^https:\/\/gss\.mof\.gov\.cn\/[^?#]+\.pdf$/i.test(q.source);
      const quota=officialQuota&&q.hs===hs&&q.date===businessDate&&q.checkedAt&&['listed','unlisted'].includes(q.status)?
        {status:q.status,checkedAt:q.checkedAt,source:q.source}:null;
      const country=/未提供|不详|不明|未定|待核|待定|尚未|未确认|暂无|不确定|没有|多个|或|分别/.test(origin)?'':matchedOrigin(name,origin)?.country||'';
      return {name,hs,origin,country,quota};
    });
    // Only an explicit statement about this shipment can supply its actual customs date.
    const dates=new Set();
    for(const sentence of str(s.story).split(/[，,。；;\n]/)){
      const match=sentence.trim().match(/^(?:本批|本票|本单|这批|此次)(?:货物|料件)?(?:实际)?(?:进口)?(?:报关日期|申报日期|申报日)(?:是|为|[：:])?\s*(\d{4})[-年/](\d{1,2})[-月/](\d{1,2})日?$/);
      if(!match)continue;
      const iso=match[1]+'-'+match[2].padStart(2,'0')+'-'+match[3].padStart(2,'0');
      const parsed=new Date(iso+'T00:00:00Z');
      if(Number.isFinite(parsed.valueOf())&&parsed.toISOString().slice(0,10)===iso)dates.add(iso);
    }
    return {businessDate,materials,declarationDate:dates.size===1?[...dates][0]:''};
  }
  function legacyPartyResearch(draft){
    if(!draft?.publicInput||draft.evidenceStatus?.producerRoleVersion===1)return false;
    const story=draft.publicInput.scenario||'';
    return /委托|委外|外包|外协|受托|代工|代理销售|经销|找.{0,12}厂|(?:实际生产|加工|生产)(?:方|主体)|(?:只|仅)(?:负责|代理|是|做)|工厂(?:是|为)/.test(story)||
      (story.match(/有限公司|有限责任公司|股份公司|合作社/g)||[]).length>1;
  }
  function needsQualityLookup(draft){
    return !!(draft?.publicInput&&draft.subject?.company&&draft.subject?.product&&draft.evidenceStatus?.qualityLookupVersion!==3);
  }
  function describe(s,o) {
    const lockedFlow=confirmedSalesFlow(o);
    if(lockedFlow&&s.flow!==lockedFlow)s={...s,flow:lockedFlow};
    const saved=o?.orderDraft, status=o?.draftComposer?.lastQueryState||'idle';
    const stale=legacyPartyResearch(saved)||needsQualityLookup(saved)||(!!saved?.publicInput && JSON.stringify(saved.publicInput)!==JSON.stringify(packet(s,o)));
    const d=stale?null:saved, calc=compute(s,o||{},d);
    const interrupted=status==='pending'&&!jobs.has(o?.id);
    const phase=interrupted?'failed':stale&&status!=='pending'&&status!=='failed'?'stale':status;
    // 查询提示只留在操作界面。即使旧单保存过网络错误，也不把它当作本票的调查摘要。
    const researchNotice=interrupted?'上次核查被中断，可重新核查。':phase==='stale'?'企业、货物或工序已有变化，请按当前资料重新查证。':phase==='failed'?o.draftComposer.notice:'';
    const summary=['live','partial','offline'].includes(phase)&&typeof d?.summary==='string'?d.summary:'';
    return {status:phase,summary,researchNotice,
      items:rows(d),researchCompany:d?.subject?.company||'',companyMessage:d?.evidenceStatus?.companyMessage||'',producerRole:d?.evidenceStatus?.producerRole,qualityStatus:d?.evidenceStatus?.qualityLookupStatus,qualityMessage:d?.evidenceStatus?.qualityMessage||'',sources:d?.sources||[],suggestions:[...(d?.questions||[])],url:'desk.html#calc',
      flow:o?.checks?.salesFlow||s.flow||root.HainanGuide.screenTrade(s.story).flow,
      compareMode:o?.route?.compareMode||root.HainanGuide.suggestCompareMode(s.story)||'',
      product:o?.product||s.product||d?.subject?.product||'',company:o?.company||s.company||d?.subject?.company||'',
      material:s.material||'',origin:s.origin||'',publicSpec:s.publicSpec||'',processDetail:s.processDetail||'',tariffBasis:reportTariffBasis(s,o),
      recordedSale:String(o?.sale??''),detailedMaterials:{imported:detailedMaterials(o,'import'),domestic:detailedMaterials(o,'domestic')},
      filingStatus:o?.checks?.filing||'',filingLocked:confirmedField(o,'checks.filing'),measureReview:root.HainanCalc.explicitMeasureReview(o||{}),
      flowLocked:Boolean(lockedFlow),processLocked:confirmedField(o,'checks.process'),calc,blocked:calc.blocked,reason:calc.reason,checkedAt:d?.checkedAt||'',confirmed:calc.confirmed};
  }
  function view(s) {
    const o=find(book(),s);
    return describe(s,o?.voyage?.story===str(s.story)?o:null);
  }
  function lookupGoods(s, page) {
    if(!s.acceptedStory||str(s.story)!==s.acceptedStory||![1,2].includes(page)||privateOpening(s))return {};
    const order=s.orderId&&find(book(),s);
    const saved=order?.voyage?.story===s.acceptedStory?order:null;
    if(page===1){
      const name=s.product||saved?.product;
      const spec=orderTerms(s.publicSpec,false,[s.story,name,s.material])?'':s.publicSpec;
      return orderTerms(name)?{}:{name,spec,direction:s.flow==='export'?'export':'all'};
    }
    const materials=(saved?.materials||[]).filter(m=>m.kind==='import'&&m.name!=='本批进口料件合计');
    const matching=s.material?materials.filter(m=>str(m.name)===s.material.trim()):materials;
    const names=[...new Set(matching.map(m=>str(m.name)).filter(Boolean))];
    const codes=[...new Set(matching.map(m=>str(m.hs)).filter(Boolean))];
    const name=s.material||(names.length===1?names[0]:'');
    return orderTerms(name)?{}:{name, hs:name&&codes.length===1?codes[0]:'', direction:'import'};
  }
  function choose(s,fieldId,optionId) {
    const b=book(),o=find(b,s);if(!o?.orderDraft)return view(s);
    if(o.voyage?.story!==str(s.story)||o.orderDraft.publicInput&&JSON.stringify(o.orderDraft.publicInput)!==JSON.stringify(packet(s,o)))return view(s);
    const f=o.orderDraft.fields.find(f=>f.id===fieldId);
    if(!f||f.status==='confirmed')return view(s);
    const changed=root.HainanOrderDraft.decide(o,fieldId,{action:'choose',optionId,expectedRevision:o.orderDraft.revision});
    if(!changed.ok)throw Error(changed.message);
    b.orders[b.orders.indexOf(o)]=changed.order;store(b);return describe(s,changed.order);
  }
  const pageKeys=['business','price','company','goods','process','eligibility','cost','report'];
  const topics=[
    ['general','product','destination'],['materials.0.amount','sale'],['company','checks.enterprise'],
    ['product','materials.0.name','materials.0.origin','spec','noDomestic'],['checks.process','spec'],
    ['checks.filing','checks.exclusions','checks.importRegime','checks.enterprise','receipt'],
    ['route','materials.0.rate','route.baseDuty','route.baseLogistics'],['general','route','checks.filing']
  ];
  const values={company:'company',product:'product',spec:'publicSpec',sale:'sale','materials.0.amount':'imported',
    'materials.0.name':'material','materials.0.origin':'origin','checks.process':'processDetail','checks.filing':'filingStatus',
    'materials.0.rate':'rate','route.baseDuty':'paid','route.baseLogistics':'extra',route:'compareMode'};
  function publicTurn(s,question){
    const saved=find(book(),s);
    const o=saved?.voyage?.story===str(s.story)?saved:{};
    const comparable=text=>str(text).normalize('NFKC').replace(/[\s，,；;。.!！?？]/g,'');
    function complete(value,limit){
      const clean=safeText(value,saved||{},limit,true);
      return clean&&comparable(clean)===comparable(value)?clean:'';
    }
    const product=s.product||o.product||root.HainanGuide?.screenTrade(s.acceptedStory||'')?.product||'';
    return {question:orderTerms(question,true)?'':complete(question,300),
      orderProduct:privateOpening(s,saved)||orderTerms(product)?'':complete(product,85)};
  }
  async function ask({scene,stage,field,question,state:s,signal,fieldHelp=false}) {
    const saved=find(book(),s);
    const o=saved?.voyage?.story===str(s.story)?saved:{};
    const q=publicTurn(s,question).question;
    if(!q){
      // Financial values are handled by the scene's local price editor.
      return {answer:'请把金额填在电子货单上。这里可以问公开的政策、产品或填法。',mode:'offline',sources:[],steps:[]};
    }
    const page=pageKeys.includes(stage)?pageKeys.indexOf(stage):Number.isInteger(scene)&&scene>=0&&scene<pageKeys.length?scene:0;
    const p=packet(s,saved||{});
    const current=view(s), product=p.product||(p.scenario&&(current.product||root.HainanGuide.screenTrade(p.scenario).product))||'';
    const relevant=topics[page].filter(k=>k!=='route.baseDuty'||current.compareMode==='island')
      .filter(k=>k!=='materials.0.rate'||current.compareMode!=='island');
    const answered=k=>str(s[values[k]])!==''&&str(s[values[k]])!=='unknown';
    const missing=relevant.filter(k=>k!=='general'&&!answered(k));
    const focus=field&&topics.some(list=>list.includes(field))?field:missing[0]||relevant[0]||'general';
    const company=p.company&&'企业名称：'+p.company;
    // The scenario is an opening description. Later order facts and private
    // selections are available to the on-device order assistant only.
    const hint=[company,p.spec,p.scenario&&'原始业务设想：'+p.scenario].filter(Boolean).join('；').slice(0,200);
    const helpTip=fieldHelp?root.HainanQuestionHelp?.guide?.(question)?.tip:'';
    const fieldNote=helpTip?'当前栏填写说明：'+safeText(helpTip,{},160,true):'';
    return api('assist',{stage:pageKeys[page],field:focus,product:fieldHelp||orderTerms(product)?'':safeText(product,o,85),spec:fieldHelp?fieldNote:hint,question:q,
      missing,context:{known:relevant.filter(k=>k!=='general'&&answered(k)),gaps:missing}},signal);
  }
  function restoreDutyBasis(s,stage,routeReturn){
    if(s.dutyMode!=='lines'&&stage.dutyMode!=='lines')return;
    if(!routeReturn&&s.dutyMode===stage.dutyMode&&str(s.dutyRows)===str(stage.dutyRows))return;
    // 页面进度可能来自另一标签的旧整批试算。分项行和校验其合计的进口报价应取自同一笔保存记录。
    for(const key of ['dutyMode','dutyRows','rate','imported','compareMode'])s[key]=str(stage[key]);
    for(const key of ['quoteModes','lineDrafts']){
      const current={...savedJSON(s[key],{})},saved=savedJSON(stage[key],{});
      if(JSON.stringify(current.imported)===JSON.stringify(saved.imported))continue;
      if(Object.hasOwn(saved,'imported'))current.imported=saved.imported;
      else delete current.imported;
      s[key]=JSON.stringify(current);
    }
    const samples=quoteFlags(s.exampleKeys),savedSamples=quoteFlags(stage.exampleKeys);
    for(const key of ['imported','rate']){if(savedSamples.has(key))samples.add(key);else samples.delete(key);}
    s.exampleKeys=[...samples].join(',');
  }
  function restoreCostBaseline(s,stage){
    if(typeof stage.baseline!=='string'||str(s.compareMode)!==str(stage.compareMode))return;
    if(s.baseline===undefined&&stage.baseline==='')return;
    s.baseline=stage.baseline;
    const flags=quoteFlags(s.exampleKeys),sample=quoteFlags(stage.exampleKeys).has('baseline');
    if(flags.has('baseline')===sample)return;
    if(sample)flags.add('baseline');else flags.delete('baseline');
    s.exampleKeys=[...flags].join(',');
  }
  function restoreOrder(s,o,routeReturn){
    const stage=o.voyage;
    restoreSale(s,o);
    restoreDomestic(s,o);
    mergeQuoteCosts(s,stage);
    restoreFiling(s,o);
    // 问卷选项点击即保存。重新打开同一编号时，旧标签进度不能把较新的回答带回去。
    if(typeof stage.exceptions==='string')s.exceptions=stage.exceptions;
    for(const k of ['flow','exportPort','exportMemo'])if(typeof stage[k]==='string')s[k]=stage[k];
    const lockedFlow=confirmedSalesFlow(o);
    if(lockedFlow)s.flow=lockedFlow;
    if(routeReturn)restoreCostBaseline(s,stage);
    if(routeReturn&&stage.dutyMode!=='lines'&&s.dutyMode!=='lines'){
      restoreImportDetails(s,o);
      return s;
    }
    const imported=(o.materials||[]).find(m=>m.voyageAggregate==='import');
    restoreDutyBasis(s,stage,routeReturn);
    const trial=o.draftComposer?.dutyTrial||{}, demo=quoteFlags(stage.exampleKeys);
    const copy=(key,value)=>{
      if(value===undefined||value===null||demo.has(key)||quoteLabels[key]&&quoteStatus(s,key).pending)return;
      const fresh=String(value);
      if(str(s[key])===str(stage[key]))s[key]=fresh;
    };
    if(detailedMaterials(o,'import'))restoreImportDetails(s,o);else copy('imported',imported?.amount??'');
    if(stage.dutyMode!=='lines'||stage.compareMode==='island')copy('rate',imported?.rate??trial.rate);
    copy('compareMode',o.route?.compareMode);
    if(routeReturn)return s;
    for(const key of ['company','product','publicSpec'])copy(key,o[key]);
    if(imported&&imported.name!=='本批进口料件合计')copy('material',imported.name);
    if(imported)copy('origin',imported.origin);
    if(stage.dutyMode!=='lines'||stage.compareMode==='island')copy('paid',trial.paid);
    copy('extra',trial.extra);copy('baseline',trial.base);
    return s;
  }
  function routeDutyBasis(o){
    return o?.voyage?restoreOrder({...o.voyage},o,true):{};
  }
  // 已打开的报告只读同一编号。别的标签切换活动订单或只保存阅读进度，不应打断本页。
  function reportSnapshot(s){
    const o=find(book(),s);
    if(!o?.voyage||o.voyage.story!==s.acceptedStory||s.story.trim()!==s.acceptedStory)return null;
    const fresh={...s};
    for(const key of plainKeys)if(typeof o.voyage[key]==='string')fresh[key]=o.voyage[key];
    restoreOrder(fresh,o,false);
    const version=JSON.stringify([o.id,o.voyage,o.sale,o.businessDate,o.checks,o.measures,o.receipt,
      o.receiptProof,o.receiptNote,o.materials,o.cumulative,o.noDomestic,o.company,o.product,o.spec,o.route,
      o.orderDraft,o.draftComposer?.dutyTrial,o.draftComposer?.lastQueryState]);
    return {fresh,version};
  }
  function measureContext(s,scope){
    if(!s.orderId||s.story.trim()!==s.acceptedStory||s.flow!=='mainland')return null;
    const o=find(book(),s);
    return o?.voyage?.story===s.acceptedStory?root.HainanProcessingConsult?.measureContext?.(o,scope):null;
  }
  function restore(s,{routeReturn=false}={}){
    const o=find(book(),s);
    return o?.voyage&&str(s.story)===o.voyage.story?restoreOrder(s,o,routeReturn):s;
  }
  // 条件总览和六道条件题（旧第 7–13 页）并成了一页，全程从 15 页变成 9 页。
  const pageLayout=2, lastPage=8, mergedPage=n=>n<=6?n:n<=12?6:n-6;
  function checkpoint(s,label) {
    if(!s.orderId || str(s.story)!==s.acceptedStory || s.assessLeadId&&s.step===0)return;
    const b=book(), o=find(b,s);
    if(!o || o.voyage?.story!==s.acceptedStory)return;
    const next={step:s.step,label,furthest:s.furthest,layout:pageLayout,modeInputs:s.modeInputs,mode:s.mode,split:s.split};
    if(JSON.stringify(o.voyageProgress)===JSON.stringify(next))return;
    o.voyageProgress=next;store(b);
  }
  function resume(id, current, defaults,matchProcurement=false) {
    const b=book(), o=b.orders.find(item=>item.id===id);
    if(!o)return {...defaults};
    if(b.active!==o.id){b.active=o.id;store(b);}
    if(o.openingDraft){
      const draft=current.openingDraftId===id?current:o.openingDraft;
      const s={...defaults};
      for(const [field,initial] of Object.entries(defaults))if(typeof draft[field]===typeof initial)s[field]=draft[field];
      if(s.orderId&&!b.orders.some(row=>row.id===s.orderId&&row.id!==id&&row.voyage?.story===s.acceptedStory)){
        s.orderId='';s.acceptedStory='';
      }
      return {...s,openingDraftId:id,step:0};
    }
    const restored=s=>{
      const actual=restore(s);
      return typeof o.assessmentStoryDraft==='string'?{...actual,story:o.assessmentStoryDraft,step:0,
        assessLeadId:savedJSON(o.voyage?.procurement,null)?.lead?.id||''}:actual;
    };
    // 首屏刚刚改写的描述单独保存在进度里，下一步才会成为新业务。刷新仍回到正在编辑的文字。
    if(current.orderId===id&&current.step===0&&current.acceptedStory===o.voyage?.story&&
      current.story!==current.acceptedStory&&!matchProcurement)return current;
    if(current.orderId===id && str(current.story)===current.acceptedStory && current.story){
      if(matchProcurement&&o.voyage?.procurement)current={...current,procurement:o.voyage.procurement,procurementStage:o.voyage.procurementStage||''};
      return restored(current);
    }
    const known=o.voyage, story=str(known?.story)||str(o.question)||str(o.product)||str(o.company);
    if(!story)return {...defaults};
    const s={...defaults,orderId:o.id,story,acceptedStory:story,company:str(o.company),product:str(o.product),
      sale:String(o.sale??''),publicSpec:str(o.publicSpec),flow:str(o.checks?.salesFlow)};
    if((known?.sale||o.sale)&&!known?.saleBasis)s.saleBasis='';
    if(known){
      for(const key of plainKeys)if(typeof known[key]==='string')s[key]=known[key];
    }else{
      // Establish the baseline without writing any fields into an existing detailed order.
      o.draftComposer??={text:story,submittedText:story,tab:'draft',view:'draft'};
      o.materials??=[];o.checks??={};o.route??={};
      o.voyage=Object.fromEntries(plainKeys.map(k=>[k,str(s[k])]));
      store(b);
    }
    const progress=o.voyageProgress||{};
    const place=progress.layout===pageLayout?n=>n:mergedPage;
    for(const k of ['step','furthest'])s[k]=Number.isInteger(progress[k])?Math.max(0,Math.min(lastPage,place(progress[k]))):1;
    s.furthest=Math.max(s.step,s.furthest);
    for(const k of ['modeInputs','mode','split'])if(typeof progress[k]==='string')s[k]=progress[k];
    return restored(s);
  }
  function procurementOrder(id,b=book()){
    return b.orders.filter(o=>!o.demo&&!o.openingDraft&&savedJSON(o.voyage?.procurement,null)?.lead?.id===id)
      .sort((a,c)=>String(c.updated).localeCompare(String(a.updated)))[0]?.id||'';
  }
  function persistOpening(s) {
    if(!s.openingDraftId)return;
    const b=book(),o=b.orders.find(row=>row.id===s.openingDraftId&&row.openingDraft);
    if(!o||JSON.stringify(o.openingDraft)===JSON.stringify(s))return;
    o.openingDraft={...s};o.question=s.story;o.updated=time();store(b);
  }
  function targetBid(value,quote) {
    if(quote.bidScope==='partial'||quote.currency&&quote.currency!=='CNY')return '';
    const amount=units(value,2);
    return amount!==null&&amount<=100000000000000n?String(value).trim():'';
  }
  function parkCurrent(b,s,consumedLead=''){
    let from='';
    const original=find(b,s);
    if(s.assessLeadId&&original&&!s.openingDraftId&&savedJSON(original.voyage?.procurement,null)?.lead?.id===s.assessLeadId){
      if(s.story!==s.acceptedStory)original.assessmentStoryDraft=s.story;
      else delete original.assessmentStoryDraft;
      from=original.id;
    }else if(original&&s.story.trim()===s.acceptedStory&&s.acceptedStory&&!s.openingDraftId){
      // 备案选择已经即时保存，暂存离开无需重新提交该栏。
      restoreFiling(s,original);
      restoreSale(s,original);
      restoreDomestic(s,original);
      // 报价页逐次输入即存。离开到新单或示例时，没有待提交的报价依据。
      const savedQuotePage=s.step===lastPage-1||s.step===lastPage;
      writeFields(original,s,savedQuotePage?{...s}:undefined);from=original.id;
    }else if(s.story.trim()||s.openingDraftId||Object.keys(savedJSON(s.opportunityQuotes,{})).some(id=>id!==consumedLead)){
      let o=b.orders.find(row=>row.id===s.openingDraftId&&row.openingDraft);
      if(!o){o=empty(s.story);o.draftComposer.submittedText='';b.orders.unshift(o);}
      s.openingDraftId=o.id;
      o.question=s.story;o.openingDraft={...s,openingDraftId:o.id};o.updated=time();
      from=o.id;
    }
    return from;
  }
  function enterExample(current,preset){
    const b=book(),from=parkCurrent(b,{...current});
    const order=empty(preset.story),state={...preset,orderId:order.id};
    writeFields(order,state);
    b.orders.unshift(order);
    b.active=order.id;
    store(b);
    return {from,state};
  }
  function saveBeforeNew(s){
    const b=book();
    if(parkCurrent(b,{...s}))store(b);
  }
  function enterProcurement(s,defaults,lead,quote={}){
    const b=book(),from=parkCurrent(b,s);
    let id=procurementOrder(lead.id,b);
    if(!id){
      const story='准备给'+lead.buyer+'供货，采购项目为“'+lead.title+'”。实际货源、交付地点和加工方式待填写。';
      const next=empty(story);
      const state={...defaults,story,acceptedStory:story,orderId:next.id,step:1,furthest:1,sale:targetBid(quote.revenue,quote),saleBasis:'target',
        product:lead.product||lead.title,procurementStage:'company',procurement:JSON.stringify({lead,quote,checks:{}})};
      writeFields(next,state);
      next.voyageProgress={step:1,furthest:1,layout:pageLayout,label:'我的公司与交付'};
      b.orders.unshift(next);id=next.id;
    }else{
      const existing=b.orders.find(row=>row.id===id);
      const record=savedJSON(existing.voyage.procurement,null);
      record.lead={...record.lead,...lead};record.quote||={};record.checks||={};
      for(const [field,value] of Object.entries(quote)){
        if(record.quote[field]===undefined||record.quote[field]==='')record.quote[field]=value;
      }
      existing.voyage.procurement=JSON.stringify(record);
      if(!existing.voyage.procurementStage)existing.voyage.procurementStage=existing.voyageProgress?.furthest>1?'entered':'company';
    }
    b.active=id;store(b);
    return {id,from:from===id?'':from};
  }
  function assessmentRecord(b,id){
    return b.orders.find(o=>{
      if(o.demo||o.openingDraft&&o.openingDraft.assessLeadId!==id)return false;
      const lead=savedJSON(o.openingDraft?.procurement||o.voyage?.procurement,null)?.lead;
      return lead?.id===id&&!lead.userProvided;
    });
  }
  function savedAssessmentLead(id){
    const o=assessmentRecord(book(),id);
    return savedJSON(o?.openingDraft?.procurement||o?.voyage?.procurement,null)?.lead;
  }
  function assessmentOrderId(id){return id&&assessmentRecord(book(),id)?.id||'';}
  function routeEditsFor(id){
    const quote=state=>root.HainanOpportunity.quoteFor(state,id).routePreview;
    let progress;
    try{progress=JSON.parse(root.localStorage.getItem('hainan-trade-voyage-v20'));}catch{}
    const current=progress&&quote(progress);
    if(current)return {...current};
    const record=assessmentRecord(book(),id);
    return record?{...quote(record.openingDraft||record.voyage)}:{};
  }
  function saveRouteEdits(id,values){
    const b=book(),record=assessmentRecord(b,id);
    if(!record)return '';
    root.HainanOpportunity.setQuoteValue(record.openingDraft||record.voyage,id,'routePreview',values);
    record.updated=time();store(b);
    return record.id;
  }
  function assessmentResumePage(s){
    const progress=find(book(),s)?.voyageProgress;
    const step=progress?.step||progress?.furthest||1;
    return Number.isInteger(step)?Math.max(1,Math.min(lastPage,progress?.layout===pageLayout?step:mergedPage(step))):1;
  }
  // 从公告生成的业务描述。交付线索本身常以句号结尾，不再重复加句号。
  function leadStory(lead){
    const destination=String(lead.destination||'').trim().replace(/[。.；;，,\s]+$/u,'');
    return '我准备参与“'+lead.title+'”采购，向'+lead.buyer+'供应'+(lead.product||'公告所列货物')+'。'+
      (destination?'公告交付线索：'+destination+'。':'');
  }
  // 采购人在海南以外的公告，成品就是卖到内地；在海南的，留给用户选。
  function leadFlow(lead){
    return /海南|海口|三亚|儋州|洋浦|琼/.test(String(lead.region||'')+String(lead.buyer||''))?'':'mainland';
  }
  // 交付地点取公告的交付线索；用户已经填过的不改。
  function leadChecks(lead,checks){
    const destination=String(lead.destination||'').trim().replace(/[。.；;，,\s]+$/u,'');
    return destination&&!String(checks.destination||'').trim()?{...checks,destination}:checks;
  }
  function assessProcurement(s,defaults,lead,quote={}){
    const b=book(),from=parkCurrent(b,s,lead.id);
    let record=assessmentRecord(b,lead.id);
    if(!record){
      const story=leadStory(lead);
      record=empty(story);
      const {routePreview,scenario,...facts}=lead;
      record.draftComposer.submittedText='';
      record.openingDraft={...defaults,story,openingDraftId:record.id,assessLeadId:lead.id,product:lead.product||'',
        procurement:JSON.stringify({lead:facts,quote,checks:leadChecks(lead,{})}),procurementStage:'company',sale:targetBid(quote.revenue,quote),
        flow:leadFlow(lead)};
      b.orders.unshift(record);
    }
    b.active=record.id;store(b);
    const next=resume(record.id,s,defaults);
    next.assessLeadId=lead.id;next.step=0;
    if(typeof record.assessmentStoryDraft==='string'&&record.assessmentStoryDraft.trim())next.story=record.assessmentStoryDraft;
    // 这条公告的描述被清空过：重新按公告填上，不留一个空白输入框。
    if(!String(next.story||'').trim())next.story=leadStory(lead);
    // 公告里已经写明的，替用户填好：交付地点、卖到内地。用户只补自己公司、报价和怎样供货。
    if(!next.flow)next.flow=leadFlow(lead);
    const order=savedJSON(next.procurement,null);
    if(order?.lead?.id===lead.id){
      const checks=leadChecks(lead,order.checks||{});
      if(JSON.stringify(checks)!==JSON.stringify(order.checks||{}))next.procurement=JSON.stringify({...order,checks});
    }
    return {state:next,id:record.id,from:from===record.id?'':from};
  }
  function updateAssessmentStory(s,submit=false){
    if(!s.assessLeadId||!s.orderId||s.openingDraftId)return false;
    const b=book(),o=find(b,s);
    if(!o||savedJSON(o.voyage?.procurement,null)?.lead?.id!==s.assessLeadId)return false;
    if(submit){writeFields(o,s);delete o.assessmentStoryDraft;}
    else if(s.story!==s.acceptedStory)o.assessmentStoryDraft=s.story;
    else delete o.assessmentStoryDraft;
    store(b);return true;
  }
  function open(s){
    const b=book(),o=find(b,s);if(!o||o.voyage?.story!==str(s.story))throw Error('请先从舷窗确认这一笔业务。');
    writeFields(o,s);b.active=o.id;store(b);
    location.assign(root.HainanOrderNavigation?.deskUrl('calc',o.id)||'desk.html?order='+encodeURIComponent(o.id)+'#calc');
  }
  async function status() {
    const [connection,policies]=await Promise.allSettled([api('status'),api('policies')]);
    if(policies.status==='fulfilled')root.HainanCalc.setRuleEvidence(policies.value.monitor?.ruleEvidence||{status:'unverified'});
    if(connection.status==='rejected')throw connection.reason;
    return {...connection.value,modelAvailable:connection.value.hasKey===true};
  }
  root.VoyageData={identityReview,adoptImportOffer,recentAssessments,quoteStatus,quoteLines,saleAlternative,noteQuoteEdit,refreshQuoteEstimates,dutyByLine,deskDuty,routeDutyBasis,reportSnapshot,measureContext,start,sync,view,lookupGoods,choose,wouldExposeOpening,publicTurn,ask,open,status,restore,checkpoint,resume,correctOpening,mergedPage,procurementOrder,enterExample,enterProcurement,saveBeforeNew,persistOpening,targetBid,assessProcurement,leadStory,savedAssessmentLead,assessmentOrderId,assessmentResumePage,updateAssessmentStory,routeEditsFor,saveRouteEdits};
})(globalThis);

