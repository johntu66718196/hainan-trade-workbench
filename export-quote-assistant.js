// Read one export quote supplied by the page. Never retain it across orders or turns.
(function(root) {
  'use strict';
  const present = value => value != null && String(value).trim() !== '';
  const amount = value => value.replace(/\B(?=(\d{3})+\.)/g,',');
  function cents(value) {
    const [whole,fraction='']=String(value).trim().replace(/[,，]/g,'').split('.');
    return BigInt(whole+fraction.padEnd(2,'0'));
  }
  const decimal = value => (value/100n)+'.'+String(value%100n).padStart(2,'0');
  const safeName = value => typeof value==='string' && /^[\p{L}\p{N} ()（）·./→-]{1,36}$/u.test(value)
    && !/\d{7}|https?|www\.|联系人|电话|账号/i.test(value);
  const routeName = row => safeName(row.label)?row.label:'方案 '+row.id;
  const scopeOf = (raw,row) => String(raw['scope'+row.id]??'').trim()||'full';

  function context(raw,result) {
    if(!raw || (raw.flow && raw.flow!=='export') || !Array.isArray(result?.options) || !result.options.length)return null;
    const errors=Object.values(result.errors||{});
    const unit=safeName(result.unit)?result.unit:'';
    // Only the form's scope selector establishes the end point, never a route name.
    const pending=result.options.filter(row=>scopeOf(raw,row)!=='full');
    const routes=result.options.filter(row=>!pending.includes(row) &&
      (present(raw['fee'+row.id]) || row.days!=null || present(raw['label'+row.id])));
    // The engine's sentence can contain free-form route names and units.
    const safe=(!result.unit||unit) && result.options.every(row=>safeName(row.label));
    const summary=safe?result.summary:'';
    const missing=(result.missing||[]).filter(item=>!result.options.some(row=>item===row.label+' 天数') &&
      !pending.some(row=>item.startsWith(row.label+' ')));
    if(!unit)missing.push('计量单位');
    for(const row of routes) {
      if(!present(raw['fee'+row.id]))missing.push('方案 '+row.id+' 另付费用');
      if(row.days==null)missing.push('方案 '+row.id+' 天数');
    }
    return {raw,result,errors,unit,routes,pending,summary,missing};
  }

  function prompts(raw,result) {
    const data=context(raw,result);
    if(!data)return [];
    const items=[];
    if(data.errors.length)return ['本单出口报价哪些输入要核对？'];
    if(data.pending.length)items.push('本单怎么向货代补询全程费用和天数？');
    if(present(raw.deposit)||present(raw.funds))items.push('尾款到账前要垫多少钱，资金够吗？');
    if(data.missing.length)items.push('本单出口报价还缺什么，先核对哪项？');
    if(result.revenue!=null)items.push('客户只肯按这个单价，这单能接吗？');
    items.push(result.target==null?'这单的保本价是多少？':'要达到目标毛利，至少报多少？');
    items.push(data.routes.length>1?'哪条路线能按期交货？':'这单交期怎么确认？');
    return items.slice(0,3);
  }

  function basis({raw,result,unit,equation},short=false) {
    const parts=[];
    if(equation)parts.push(equation);
    else {
      if(present(raw.qty))parts.push(raw.qty+' '+(unit||'单位'));
      if(present(raw.price))parts.push('客户价 '+result.currency+' '+raw.price+'/'+(unit||'单位'));
    }
    if(!short) {
      if(result.currency!=='CNY' && present(raw.fx))parts.push('按 1 '+result.currency+' 折 '+raw.fx+' 元');
      if(result.revenue!=null)parts.push('整批收入 '+amount(result.revenue)+' 元');
      if(result.target!=null)parts.push('目标毛利率 '+result.target+'%');
      if(result.deadline!=null)parts.push('限 '+result.deadline+' 天交货');
    }
    return parts.length?'本单 '+parts.join('，')+'。':'';
  }

  function brief(raw,result) {
    const data=context(raw,result);
    if(!data)return '';
    if(data.errors.length)return data.errors[0]+'，请先核对。';
    const overview=basis(data,true)+(data.summary||'请核对本单的计量单位和路线名称。');
    if(data.summary && overview.length<=180)return overview;
    const note=data.pending.length?scopeNote(data,data.pending):'';
    const gaps=data.routes.filter(row=>row.headroom?.startsWith('-'))
      .map(row=>'方案 '+row.id+' 资金还差 '+amount(row.headroom.slice(1))+' 元。');
    return note+gaps.join('') || '请核对本单的计量单位、路线名称及各路线的试算结果。';
  }

  function scopeNote({raw},pending) {
    const gaps=pending.map(row=>'方案 '+row.id+(scopeOf(raw,row)==='partial'?' 只到港或中转点':' 的费用范围还没核清'));
    return gaps.join('，')+'，暂不按全程比较。请向货代核对末段派送费和用时，把费用和天数改为全程合计，再确认到约定交货点。';
  }

  function inquiry({raw,unit,errors}) {
    const batch=!errors.length && present(raw.qty) && unit?'本批 '+raw.qty+' '+unit:'本批货物（请补数量和单位）';
    return '请在出海路线的“给货代询价”中补齐对外品名、提货点和约定交货点。\n给货代的补询草稿（未发送）\n'+batch+'，请按同一起算日和约定交货点补报全程费用和天数。'+
      '请分列目的端操作费、末段派送费及用时，注明已含和另付项目、币种、有效期、截单时间及预计到货日。'+
      '如只到港，请注明未覆盖的区段。';
  }

  function funding({raw,result},rows,showTime) {
    if(!present(raw.deposit))return '请填客户可动用的预付比例，确认无预付才填 0。';
    if(result.advance==null)return '';
    const facts=[];
    for(const row of rows) {
      if(row.funding==null)continue;
      const balance=row.headroom;
      const gap=balance==null?'可用资金未填，暂不能判断是否足够':
        balance.startsWith('-')?'资金还差 '+amount(balance.slice(1))+' 元':
        balance==='0.00'?'资金刚好够用':'资金余 '+amount(balance)+' 元';
      const funds=balance==null?'':'本单可用 '+String(raw.funds).trim()+' 元，';
      const delivery=showTime?timing(row,result.deadline)+'。':'';
      facts.push(routeName(row)+' '+delivery+'尾款前需自筹 '+amount(row.funding)+' 元，'+funds+gap+'。');
    }
    facts.push('若客户预付 '+raw.deposit+'%，折合 '+amount(result.advance)+' 元。按预付立即可用、已列成本在尾款到账前全部付清试算，不计其他收支。');
    if(rows.some(row=>row.headroom?.startsWith('-')))facts.push('先与客户谈提高预付比例，或与供应商协商延后付款，补足缺口再承诺。');
    return facts.join('\n');
  }

  function timing(row,deadline) {
    if(row.days==null)return '用时待确认';
    const duration='预计 '+row.days+' 天';
    if(row.onTime==null || deadline==null)return duration+'，交期未定';
    const slack=BigInt(deadline)-BigInt(row.days);
    if(!row.onTime)return duration+'，晚 '+(-slack)+' 天';
    return duration+(slack===0n?'，刚好按期，没有缓冲':'，按时还余 '+slack+' 天');
  }

  function routeLine(row,{result,unit},showCost) {
    const facts=[timing(row,result.deadline)];
    const price=value=>result.currency+' '+amount(value)+'/'+(unit||'单位');
    if(showCost && row.cost!=null)facts.push('整批成本 '+amount(row.cost)+' 元');
    if(row.profit!=null) {
      const loss=row.profit.startsWith('-');
      facts.push((loss?'亏损 ':'毛利 ')+amount(row.profit.replace('-',''))+' 元'+(row.margin!=null?'（'+row.margin+'%）':''));
    }
    if(row.breakEven!=null)facts.push('保本价 '+price(row.breakEven));
    if(row.floor!=null)facts.push('目标价 '+price(row.floor)+(row.meetsTarget===false?'，现价未达标':row.meetsTarget?'，已达目标':''));
    return routeName(row)+' '+facts.join('，')+'。';
  }

  function costGap([a,b]) {
    if(a?.cost==null || b?.cost==null)return '';
    const delta=cents(a.cost)-cents(b.cost);
    if(delta===0n)return '两条路线整批成本相同。';
    return '方案 '+(delta<0n?a.id:b.id)+' 每批少花 '+amount(decimal(delta<0n?-delta:delta))+' 元。';
  }

  function nextStep({result,missing,routes}) {
    if(missing.length) {
      const fee=missing.some(item=>item.includes('费用'));
      return '还缺'+missing.join('、')+'。请先核对'+missing[0]+'。'+(fee?'确实没有这笔费用才填 0。':'');
    }
    if(!routes.length)return '请向货代确认至少一条路线的整批另付费用和天数。';
    if(routes.every(row=>row.onTime===false))return '请货代重报加急费和最快到货日，谈妥后再承诺交期。';
    if(result.target==null)return '保本只覆盖已列成本。填目标毛利率可倒算报价，再请货代确认船期。';
    return '请货代按同一起算日、同一交货点确认全程费用、截单时间和舱位。毛利只扣了已列成本。';
  }

  // Only evaluate explicit assumptions on a copy, using the form's precision and checks.
  const currencies={USD:['美元','美金'],CNY:['人民币','元'],EUR:['欧元'],HKD:['港元','港币'],JPY:['日元'],GBP:['英镑']};
  const normalized=value=>typeof value==='string'?value.normalize('NFKC').trim():'';
  // Match 欧元 before 元; a number that labels a count or an unrelated condition is never a price.
  const currencyNames=Object.entries(currencies).flatMap(([code,names])=>[code,...names].map(name=>({code,name})))
    .sort((a,b)=>b.name.length-a.name.length);
  function billingTerms(question,{raw,result,unit},prior) {
    const text=normalized(question).replace(/\s/g,'').toUpperCase();
    const box=/(?:每|一|按)箱|箱价|\/箱|\d箱/.test(text);
    const lot=/按整批|整批(?:报价|价|总|给|还|只肯|金额|[A-Z]*\d)|整单总价|总价/.test(text);
    if(/询价|补询|货代|税|政策|报关/.test(text))return null;
    const item=unit.toUpperCase();
    const sizeReply=prior?.billing==='box' && !prior.perBox && text.replace(/^\d+(?:\.\d+)?/,'')===item;
    const unitPrice=prior && (text.includes('每'+item)||text.includes('/'+item));
    const bareCurrency=text.replace(/[\d,.]+/,'').replace(/呢?[?。]?$/,'');
    const priceReply=prior && /\d/.test(text) && !cashTopic.test(text) && !/\d天|%/.test(text) &&
      (/还价|还到|压价|单价|改成|改为|^那/.test(text)||currencyNames.some(c=>c.name===bareCurrency));
    if(!box && !lot && !sizeReply && !priceReply && !unitPrice)return null;
    const check={error:'请分开核对本次还价的计价单位和金额，未改动本单。'};
    if(!unit||!present(raw.qty))return {error:'请先核对本单数量和计量单位。'};
    if(box&&lot || /[-−+~%]|运费|汇率|折扣|预付|预收|定金|成本/.test(text))return check;
    const mode=box?'box':lot?'lot':unitPrice?'unit':prior.billing;
    const input={billing:mode==='box' && unit==='箱'?'unit':mode};
    for(const match of text.matchAll(/(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/g)) {
      const before=text.slice(0,match.index),after=text.slice(match.index+match[0].length);
      const value=match[0].replaceAll(',','');
      const prefix=currencyNames.find(c=>before.endsWith(c.name));
      const suffix=currencyNames.find(c=>after.startsWith(c.name));
      let key;
      if(prefix || suffix) {
        if([prefix,suffix].some(c=>c && c.code!==result.currency))return {error:'本单按 '+result.currency+' 计价。请先核对客户报价币种及对应汇率，未改动本单。'};
        const each=before.endsWith('每'+item+(prefix?.name||'')) || after.startsWith((suffix?.name||'')+'/'+item);
        if(each && input.billing==='box')return check;
        if(each)input.billing='unit';
        key='offer';
      }else if(input.billing==='box' && after.startsWith('箱'))key='boxes';
      else if(after.startsWith(item)) {
        const size=/(?:每|一)箱(?:装|有)?$|箱[×*X]$/.test(before)||/^(?:[×*X]|\/箱|一箱)/.test(after.slice(item.length));
        if(sizeReply || input.billing==='box' && size)key='perBox';
        else {
          if(Number(value)!==Number(String(raw.qty).replace(/[,，]/g,'')))return {error:'数量与本单 '+raw.qty+' '+unit+' 不符，请先核对。'};
          continue;
        }
      }else return check;
      if(input[key] && input[key]!==value)return check;
      input[key]=value;
    }
    return prior?.billing===input.billing?{...prior,...input}:input;
  }

  function billingRequest(q,data,history) {
    // Keep only consecutive, same-basis statements. Do not infer packing from other form fields.
    let prior;
    if(Array.isArray(history))for(const question of history.slice(-3)) {
      const terms=billingTerms(question,data,prior);
      prior=terms?.billing && terms.billing!=='unit'?terms:null;
    }
    return billingTerms(q,data,prior);
  }

  function billingTrial(input,data) {
    if(input.error)return input.error;
    const bill=root.HainanTradeCorrespondence?.bill;
    if(!bill)return '请先核对客户报价的计价单位，本页暂不能换算，未改动本单。';
    const {raw,unit,result}=data;
    const checked=bill(raw,input);
    if(!checked.ok)return checked.error;
    if(!checked.total)return '请确认客户的'+(input.billing==='box'?'每箱单价':input.billing==='lot'?'整批总价':'单价')+
      '（'+result.currency+'/'+checked.unit+'），未改动本单。';
    const next=context(checked.raw,checked.result);
    const code=result.currency+' ';
    const pack=input.billing==='box'?'每箱 '+input.perBox+' '+unit+'，':'';
    const equivalent=checked.perItem==null?'原单位单价不能精确到分，保留客户原总额':
      '折合 '+code+checked.perItem+'/'+unit;
    next.equation=raw.qty+' '+unit+'，'+pack+'按客户还价 '+checked.qty+' '+checked.unit+' × '+code+input.offer+
      '，整批 '+code+amount(checked.total)+'，'+equivalent;
    return next;
  }

  const cashTopic=/尾款|垫资|垫多少|垫钱|自筹|周转|资金|预付|预收|首款|手上有|手头有/;
  const shortRate=/^(?:那|如果|改成|换成)?\s*(\d+(?:\.\d+)?)\s*%\s*呢[?。]?$/;
  const checkFunds='请核对客户可动用的预付比例和本单可用人民币资金。实际到账和客户意愿需另行确认，未改动本单。';
  const moneyToken=/((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?[亿万千]?|[零一二两三四五六七八九十百千万亿]+)(元|块钱)?/;
  const balanceToken=new RegExp('(?:手上|手头|可用资金|自有资金|周转资金|现款|现金)(?:有|是|为|还有|只有)?'+
    moneyToken.source+'(?=$|[,。?!]|周转|自有资金|够|[里中内]|[不未已]?包?含)');
  const mentionedBalance=new RegExp('(?:^|[,。]|这(?:笔)?)'+moneyToken.source+'(?=[里中内]?[已未不]?(?:经)?(?:包?含|包括))');
  const outlayToken=new RegExp('(?:先|只|需|要|得)(?:先|只|需|要)?(?:支|垫)?付(?:款)?'+moneyToken.source+'(?=$|[,。?!]|货款|成本|够)');
  function moneyValue(match) {
    if(!match[2] && !/[亿万千]$/.test(match[1]))return null;
    const values=root.HainanContinuity?.money(match[1]+(match[2]||'元'));
    return values?.length===1?String(values[0]):null;
  }

  // null means the amount or its meaning is uncertain. An empty patch is a follow-up with no new numbers.
  function cashTerms(q,base) {
    const change={};
    let text=q.replace(/\s/g,'');
    if(/供应商|付给|向外|多付|少付|追加|负|[-−+~]|说过|是否已|是不是|(?:%|元|万)了?(?:吗|么|吧|对吗)/.test(text))return null;
    const funds=text.match(balanceToken)||text.match(mentionedBalance);
    if(funds) {
      // A question about the balance is not evidence of funds available for the next turn.
      const after=text.slice(funds.index+funds[0].length);
      if(/^(?:周转)?(?:吗|么|吧|对吗|\?)/.test(after))return null;
      const value=moneyValue(funds);
      if(value===null || (present(base.funds) && Number(String(base.funds).replace(/[,，]/g,''))!==Number(value)))return null;
      change.funds=value;
      text=text.replace(funds[0],'');
    }
    const match=text.match(/预(?:付|收)(?:款)?(比例)?(?:能|可以)?(从|由|是|(?:提高|调整|谈|改|调|提)?[到至为成])?(\d+(?:\.\d+)?)(%?)(?:(?:提高|调整|谈|改|上调|下调|提|降)?[到至为成](\d+(?:\.\d+)?)(%?))?/);
    if(/\d|[一二三四五六七八九十百千两零](?:成|元|万|%)/.test(match?text.replace(match[0],''):text))return null;
    if(!match)return change;
    const [,ratio,from,first,percent,last,lastPercent]=match;
    if(!percent && !lastPercent && (!(ratio||last&&/从|由/.test(from)) || !/^(?:$|[,。?!]|呢|吗|够)/.test(text.slice(match.index+match[0].length))))return null;
    if(last && (!present(base.deposit) || Number(base.deposit)!==Number(first)))return null;
    return {...change,deposit:last||first};
  }

  // Track two independent facts. A contracted percentage proves neither when money can
  // be spent nor whether it has already been counted. Only replay adjacent quote turns.
  const advanceTopic=/首款|预付|预收/;
  const cashFollow=/包[含括]|含在|算在|算进|到账|先付|付清|先支付|结清|钱还?够|还差多少|能接|接单/;
  const askOutlay='客户首款到账前，这单必须先付多少元？';
  const askIncluded='这笔可用资金里已经包含客户首款了吗？';
  const askTime='客户首款能在支付成本前到账并动用吗？';
  function paymentWindow(text,prior) {
    const state={...prior};
    if(!advanceTopic.test(text)&&!prior)return {text};
    const related=text.split(/[,。;?!](?!\d{3})/).filter(part=>
      (advanceTopic.test(part)||prior||/这笔钱|这笔资金|其中/.test(part))&&
      /含|包括|算在|算进|计入/.test(part)&&!/(?:含|包括)(?:运费|费用|成本|税)/.test(part));
    const relation=related[0]||'';
    const separate=/(?:[未不]|没(?:有)?)(?:包?含|包括|算|计)/.test(relation);
    const timing=text.replace(/尾款到账(?:之)?前/g,'');
    const unavailable=/(?:未|没(?:有)?|不能|无法)(?:立即|马上)?(?:到账?|收到|动用|使用)/.test(timing);
    const early=!unavailable&&/(?:已(?:经)?|刚)(?:到账|收到)|(?:立即|马上|已经|随时|现在)(?:可|能)?(?:动?用|到账)|先到账|到账后才?付/.test(timing);
    const late=unavailable||/到账?(?:之)?前|[后才]到账?|(?:明|后)天到账/.test(timing);
    if(related.length>1 || relation&&(/是否|有没|是不是|不确定|不清楚|吗|么|吧|还是|能否|可否|能不能/.test(relation)||
        text.includes(relation+'?')||late&&!separate))return {text,error:askIncluded};
    if(early&&late||/(?:到账|可用|动用)了?(?:吗|么|吧|\?)|(?:何时|什么时候|能否)(?:能)?(?:到账|动?用|收到)/.test(timing))
      return {text,error:askTime};
    if(relation) {
      state.included=!separate;
      if(state.included){delete state.due;delete state.timing;}
    }
    if(early||late) {
      state.timing=late?'later':'ready';
      if(early)delete state.due;
      if(late&&!relation)delete state.included;
    } else if(!state.included&&/到账|已(?:经)?付了?预付/.test(timing))state.timing='unknown';
    if(state.timing==='later') {
      text=text.replace(/D0(?=(?:只|先|需|要|得)付)/ig,'');
      const outlay=text.match(outlayToken);
      const all=/(?:付[清完]?|结清?|垫)(?:所有|全部|整批|全额)的?成本|成本(?:都|全|全部)?(?:得|要|必须)?先?(?:付清|结清|付完)/.test(text);
      const half=/(?:只|先|需|要|得)付(?:一半货款|货款的?一半)/.test(text);
      if(/一部分|部分成本|不用|无需|不必|不需要|不确定|(?:货款|一半|付清|结清|付完|成本)(?:吗|么|吧|\?)/.test(text)||
          (outlay||half)&&all)
        return {text,error:askOutlay};
      if(outlay) {
        const value=moneyValue(outlay);
        if(value===null||!/^\d{1,12}(?:\.\d{1,2})?$/.test(value)||text.includes(outlay[0]+'?'))return {text,error:askOutlay};
        state.due=value;
        text=text.replace(outlay[0],'');
      } else if(half)state.due='halfGoods';
      else if(all)state.due='all';
    }
    return {text,state};
  }

  // Use the existing engine's validated RMB cost. The quotation, its assumed advance
  // and the stored receivables all stay unchanged, even when the advance cannot help.
  function availableCash(data,rows) {
    const state=data.cashState;
    if(!state)return '';
    if(state.timing==='later'&&!state.due)return askOutlay;
    if(state.timing==='ready'&&state.included==null)return askIncluded;
    if(state.timing==='unknown'||state.included===false&&!state.timing)return askTime;
    if(state.timing!=='later'&&!state.included)return '';
    if(!present(data.raw.funds))return '付款时这单实际能动用多少人民币？';
    if(!rows.length)return '请先确认到约定交货点的全程费用。';
    const funds=cents(data.raw.funds);
    const partial=state.due&&state.due!=='all';
    let first;
    if(state.due==='halfGoods') {
      if(!present(data.raw.goods)||cents(data.raw.goods)%2n)return askOutlay;
      first=cents(data.raw.goods)/2n;
    } else if(partial)first=cents(state.due);
    const basis=state.included?'现款已含客户首款，不重复相加。若尾款前付清本批已列成本，':'客户首款到账前，';
    const lines=[];
    let short=false;
    for(const row of rows) {
      if(!row.cost)return '请先补齐本批货物、共同费用和全程另付费用。';
      const cost=cents(row.cost);
      const due=first??cost;
      if(due>cost)return '这笔先付款超过整批已列成本，请核对付款范围和金额。';
      const gap=due-funds;
      const status=gap>0n?'资金还差 '+amount(decimal(gap))+' 元':gap<0n?'资金余 '+amount(decimal(-gap))+' 元':'资金刚好够用';
      short=short||gap>0n;
      lines.push(routeName(row)+' '+status+'（'+(partial?'先付 ':'整批成本 ')+amount(decimal(due))+' 元，可用 '+amount(decimal(funds))+' 元）。');
    }
    const next=short?'先协商延后付款或补足缺口，再承诺接单。':partial?'下一笔成本在首款到账前还是到账后支付？':'接单前请核对实际付款节点。';
    return basis+lines.join('\n')+'\n'+next+'仅作试算，未改动本单。';
  }

  function cashTrial(q,raw,history) {
    const evaluate=root.HainanExportQuote?.evaluate;
    if(!evaluate)return checkFunds;
    // Only the caller can establish that the active order and its form have not changed.
    let assumed={},cashState;
    const turns=[...(Array.isArray(history)?history.slice(-3):[]),q];
    for(const [index,question] of turns.entries()) {
      const latest=index===turns.length-1;
      const current=normalized(question);
      const rate=shortRate.exec(current);
      const input=rate && (present(assumed.deposit)||cashState&&present(raw.deposit))?'预付'+rate[1]+'%':current;
      const step=paymentWindow(input.replace(/\s/g,''),cashState);
      if(latest&&step.error)return step.error;
      const change=!step.error&&(cashTopic.test(input)||cashState&&cashFollow.test(input))?cashTerms(step.text,{...raw,...assumed}):null;
      if(change===null) {
        if(latest)return checkFunds;
        assumed={};cashState=undefined;
        continue;
      }
      assumed={...assumed,...change};
      cashState=step.state;
      if(!latest && Object.keys(evaluate({...raw,...assumed}).errors).length){assumed={};cashState=undefined;}
    }
    if(!Object.keys(assumed).length&&!Object.keys(cashState||{}).length)return null;
    const copy={...raw,...assumed};
    return {...context(copy,evaluate(copy)),cashState};
  }

  function trial(q,{raw,result,unit},cash,history) {
    const values=q.match(/\d+(?:\.\d+)?/g);
    if(cash && (!values || /首款|预付|预收|手上|手头|可用资金|自有资金|周转资金|先付|先支付|只付/.test(q) || shortRate.test(q)))return cashTrial(q,raw,history);
    if(!values)return null;
    const uncertain='请分开确认客户单价（'+result.currency+'/'+(unit||'单位')+'）或交期可用天数。其他条件请在本单出海路线核对，未改动报价。';
    if(values.length!==1 || !root.HainanExportQuote?.evaluate || /[-−+~]|整批价|总价|运费|成本|汇率|定金|折扣|降价|降了/.test(q))return uncertain;
    const value=values[0];
    const [before,after]=q.replace(/\s/g,'').toUpperCase().split(value);
    let change;
    if(after.startsWith('天') && /交期|可用|只剩|天内/.test(q))change={deadline:value};
    else if(after.startsWith('%') && /目标毛利/.test(q))change={target:value};
    else {
      if(!unit || !currencies[result.currency])return uncertain;
      const names=[result.currency,...currencies[result.currency]];
      const prefix=names.find(name=>before.endsWith(name))||'';
      const suffix=names.find(name=>after.startsWith(name))||'';
      const left=before.slice(0,before.length-prefix.length);
      const right=after.slice(suffix.length);
      const each='/'+unit.toUpperCase();
      const tail=right.startsWith(each)?right.slice(each.length):right;
      if(!/^(?:$|[,。?!]|还|能|可|行|够|接|怎|有|会)/.test(tail))return uncertain;
      const explicit=left.endsWith('每'+unit.toUpperCase()) || /(?:单价|还价|客户还|压价)(?:为|到|是|至|改成|改为)?$/.test(left);
      if(!explicit && !(right.startsWith(each) && (suffix||prefix)))return uncertain;
      change={price:value};
    }
    const copy={...raw,...change};
    return context(copy,root.HainanExportQuote.evaluate(copy));
  }

  function negotiation(data,kind,side,clock) {
    if(data.errors.length)return data.errors[0]+'，请先核对这一项。';
    if(!data.result.revenue)return '请先核对本单数量、客户单价和折算汇率。';
    if(kind==='prepay'&&!present(data.raw.funds))return '尾款到账前，这笔订单能动用多少自有资金？';
    if(kind==='cost'&&data.result.target===null)return '想保留多少毛利率？只求不亏可以填 0%。';
    const rows=data.routes.filter(row=>!side||row.id===side);
    if(!rows.length)return '请确认'+(side?'方案 '+side:'一条路线')+'到约定交货点的全程费用。';
    const limits=root.HainanExportQuote.boundaries(data.raw);
    const lines=[];
    for(const row of rows){
      const x=limits[row.id],name=routeName(row);
      if(row.cost===null){
        lines.push(name+' 请补齐货物、共同费用和这条路线另付的费用。');
        continue;
      }
      if(kind==='prepay'){
        if(x.minRate===null)lines.push(name+' 即使预付 100%，还差 '+amount(x.fullGap)+' 元。');
        else if(x.minRate==='0.00')lines.push(name+' 可用资金足够覆盖已列成本，无需靠预付填缺口。');
        else lines.push(name+' 至少预付 '+x.minRate+'%，才够覆盖所需的 '+amount(x.required)+' 元。');
      }else{
        const budget='整批成本上限 '+amount(x.cap)+' 元。';
        if(x.cut==='0.00')lines.push(name+' 已达到毛利目标，'+budget);
        else lines.push(name+' 整批还要降 '+amount(x.cut)+' 元，'+budget+
          (x.extra===null?'另付费用即使全免，其他成本还要少 '+amount(x.other)+' 元。':
          '如果只谈本路另付费用，最多付 '+amount(x.extra)+' 元。'));
      }
      if(!clock&&row.onTime===false)lines.push(name+' 仍赶不上交期。');
    }
    if(clock)lines.push(clock.answer);
    lines.push(kind==='prepay'?'按本单原成本、预付立即可用、尾款前付清所有已列费用试算。未改本单。':
      '按本单客户价和 '+data.result.target+'% 毛利目标试算。费用未改。');
    return lines.join('\n');
  }

  // 报价试算只影响售价。承诺日期沿用同单刚确认的节点，绝不回写原全程天数。
  function withSchedule(data,plan,selected) {
    if(!plan.result?.ok)return plan.answer;
    const options=data.result.options.filter(row=>!selected||row.id===selected);
    const lines=[];
    const point={receipt:'签收',acceptance:'验收',included:'验收',shipment:'装运'}[plan.result.point];
    for(const row of options){
      const time=plan.result.rows.find(item=>item.id===row.id);
      if(!time)continue;
      if(time.reason){
        lines.push('方案 '+row.id+' '+time.reason+'。');
        continue;
      }
      const slack=time.slack;
      const due=slack<0?'晚 '+(-slack)+' 天，不能按原期承诺':slack?'提前 '+slack+' 天':'刚好到期，没有缓冲';
      const ready=time.date?time.date:'第 '+time.days+' 天';
      const margin=row.meetsTarget===true?'，达到目标':row.meetsTarget===false?'，未达目标':'';
      const money=row.profit==null?'全程成本或报价待核':
        (row.profit.startsWith('-')?'亏损 ':'毛利 ')+amount(row.profit.replace('-',''))+' 元（'+row.margin+'%）'+margin;
      const cash=row.headroom?.startsWith('-')?'，资金还差 '+amount(row.headroom.slice(1))+' 元':'';
      lines.push('方案 '+row.id+' '+ready+point+'，'+due+'。'+money+cash+'。');
    }
    return lines.join('\n')+'\n按'+basis(data,true).replace(/。$/,'')+'、可用 '+plan.result.available+' 个自然日试算，未改本单。';
  }

  function reply(question,raw,result,history=[],thread={}) {
    const q=normalized(question);
    if(!q || /税|政策|报关|海关|原产|准入|检疫|许可|通关|申报|加工增值|进口采购|招标|投标|商机|其他订单|别的订单|教学|示例|^(?:请)?(?:打开|跳到|切换|什么是|解释)/u.test(q))return '';
    const business=/公司|企业|厂家|供应商/.test(q);
    if(business && /查|找|搜索|联系|询价|单价|交期|报价/.test(q) || /(?:找|查|搜索|联系).*货代/.test(q))return '';
    let data=context(raw,result);
    if(!data)return '';
    const calendar=root.HainanScheduleQuestions||(typeof module==='object'&&module.exports?require('./export-schedule-questions.js'):null);
    const previous=thread.prior;
    const commitment=calendar?.plan(question,raw,history,previous?.calendar);
    if(commitment){
      thread.current={calendar:commitment,price:previous?.price};
      return commitment.answer;
    }
    const pricing=/还价|压价|客户价|单价|保本|底价|目标价|毛利|利润|赚|亏|能接|能不能接|接单|该接|接不接|报多少|报几|还到/u.test(q);
    const ids=new Set(q.toUpperCase().match(/(?<![A-Z])[AB](?![A-Z])/g));
    for(const row of data.result.options) {
      if(present(raw['label'+row.id]) && safeName(row.label) && /\p{L}/u.test(row.label) && q.includes(row.label))ids.add(row.id);
    }
    const delivery=/交期|按期|准时|按时|来得及|赶得及|赶得上|赶不上|几天|晚多久|哪条路|两条路|路线成本/u.test(q);
    const compareCost=/费用|差多少|成本|便宜|划算/.test(q);
    const gaps=/缺|补哪|先核对|哪些没填/u.test(q);
    const original=root.HainanAnswerGuide?.exportTopic(q,'export');
    const thisQuote=/(?:本单|这单|这笔|这批|这票|客户|这个价|这份报价|这笔账)/.test(q);
    const scope=/只(?:报)?到港|仅到港|中转点|费用范围|交货范围/.test(q);
    const cash=cashTopic.test(q) || (Array.isArray(history) && history.length &&
      (shortRate.test(q)||cashFollow.test(q)&&history.slice(-3).some(item=>advanceTopic.test(item))));
    // 有新金额时交还原来的情景试算。这里只反推已填条件的上限或下限。
    if(!/\d|发送|代发|提交|采用/.test(q)&&root.HainanExportQuote?.boundaries){
      const pay=/预付|预收/.test(q)&&/至少|最低|百分之几|要几成|谈到多少/.test(q);
      const cost=/成本|另付费用/.test(q)&&/上限|降多少|压多少|压到|降到|减多少|少花多少|要省多少/.test(q);
      if(pay||cost){
        if(pay&&cost)return '先核对成本上限，还是最低预付比例？两项要分别算。';
        if(pay&&!data.errors.length){
          const trial=cashTrial(q,raw,history);
          if(typeof trial==='string')return trial;
          if(trial?.cashState&&!trial.errors.length){
            const blocked=availableCash(trial,trial.routes.filter(row=>ids.size!==1||ids.has(row.id)));
            if(blocked)return blocked;
          }
        }
        thread.current=previous?.calendar?{calendar:previous.calendar}:null;
        return negotiation(data,pay?'prepay':'cost',ids.size===1?[...ids][0]:'',previous?.calendar);
      }
    }
    const routeQuestion=ids.size && (compareCost || /呢|怎么样|如何|选|走/.test(q));
    const quoteQuestion=(thisQuote && gaps) || ((thisQuote||gaps) && q.includes('报价'));
    if(['destination','customs','import'].includes(original) || original==='next' && !quoteQuestion)return '';
    if(original==='threshold' && !cash && !q.includes('毛利'))return '';
    if((original==='overview' && !compareCost && !pricing) || /海南.*(?:帮|便利|优惠)/.test(q))return '';
    if(/补询|询价|补报/.test(q)) {
      const carrier=/货代/.test(q) || (data.pending.length && q.includes('补询'));
      return carrier && (thisQuote||scope||/补询|写|草稿|询价单/.test(q))?inquiry(data):'';
    }
    if(/货代/.test(q) && /箱|整批|总价/.test(q))return '';
    const billing=billingRequest(q,data,history);
    const timingQuestion=delivery && !/怎么比|如何比|如何询价/.test(q);
    if(!pricing && !routeQuestion && !quoteQuestion && !timingQuestion && !cash && !scope && !billing)return '';
    if(/发给|发送|发出报价|代发|替我提交/.test(q))return '本单报价只在本机试算，没有发送。对外报价前请核对交货条件和有效期。';
    if(data.errors.length)return data.errors.join('。')+'。请在本单出海路线核对后再判断。';
    const route=ids.size===1?[...ids][0]:'';
    const matches=row=>!route||row.id===route;
    const pending=data.pending.filter(matches);
    if(scope && !pending.length)return '请先在本单标明哪条路线只到港或费用范围未核清，补齐到约定交货点的费用和天数后再比。';
    const note=pending.length?scopeNote(data,pending):'';
    if(pending.length && (route || !data.routes.length || (scope && ids.size<2 && !/两条路/.test(q))))return note;
    const trialData=billing?billingTrial(billing,data):trial(q,data,cash,history);
    if(typeof trialData==='string')return trialData;
    if(trialData)data=trialData;
    if(data.errors.length)return '试算条件有误。'+data.errors.join('。')+'。未改动本单。';
    const currentFunds=availableCash(data,data.routes.filter(matches));
    if(currentFunds)return currentFunds;
    if(!billing&&!cash&&!gaps&&!scope&&(pricing||delivery||routeQuestion)){
      const nextPrice=trialData&&data.raw.price!==raw.price?data.raw.price:undefined;
      const price=nextPrice??previous?.price;
      if(previous?.calendar&&data.raw.deadline===raw.deadline){
        if(price&&price!==data.raw.price){
          const copy={...data.raw,price};
          data=context(copy,root.HainanExportQuote.evaluate(copy));
        }
        thread.current={calendar:previous.calendar,price};
        return withSchedule(data,previous.calendar,route);
      }
      if(nextPrice)thread.current={price:nextPrice};
    }
    if(gaps && !cash)return note+(data.missing.length||pending.length?'':'本单试算所需的数字已齐。')+nextStep(data);

    const chosen=data.routes.filter(matches);
    if(route && !chosen.length)return '本单尚未填方案 '+route+'。请补这条路线的整批另付费用和预计天数。';
    const lines=[trialData && '仅按新条件试算，未改动本单。',note];
    if(!pricing && !cash && delivery && !compareCost) {
      const deadline=data.result.deadline;
      lines.push(deadline==null?'请向客户确认交期可用天数。':'本单可用 '+deadline+' 天。');
      for(const row of chosen)lines.push(routeName(row)+' '+timing(row,deadline)+'。');
      lines.push('请货代确认从备货到同一交货点的全程用时，不能用到港日承诺到仓日。');
      return lines.filter(Boolean).join('\n');
    }
    const showFunds=cash || present(data.raw.deposit) || present(data.raw.funds);
    if(!cash || pricing || delivery) {
      if(!route && compareCost)lines.push(costGap(chosen));
      if(!route && chosen.length && !pending.length && !showFunds && !billing)lines.push(data.summary);
      lines.push(basis(data));
      for(const row of chosen)lines.push(routeLine(row,data,compareCost));
    }
    if(showFunds)lines.push(funding(data,chosen,cash && !pricing && !delivery));
    else if(pricing)lines.push('未填客户预付比例，尾款前的垫资尚未评估。');
    if(!cash || pricing || delivery || data.missing.length || !chosen.length)lines.push(nextStep(data));
    return lines.filter(Boolean).join('\n');
  }

  root.HainanExportAssistant={reply,prompts,brief};
  if(typeof module==='object' && module.exports)module.exports=root.HainanExportAssistant;
})(globalThis);
