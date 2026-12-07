/* Shared by the read-only DSH tools and the browser's explicitly labelled offline path. */
(function(root){
  'use strict';
  const procurement=root.HainanOpportunity||(typeof module==='object'?require('./opportunity.js'):null);
  const routes=root.HainanProcurementRoute||(typeof module==='object'?require('./procurement-route.js'):null);
  const money=n=>Number(n).toLocaleString('zh-CN',{maximumFractionDigits:2})+' 元';
  const roles={candidate:'候选厂家',catalog:'型号依据',brand:'品牌渠道',local:'海南加工案例',route:'航线参考',forwarder:'承运询价'};
  function search(rows,query) {
    const words=query.trim().toLowerCase().replace(/(?:改装|加工|制造|生产|供应|经销)$/u,'').replace(/水泵/gu,'泵 ').replace(/泵\s*(配件|备件)/gu,'泵 备件').trim()||query.trim().toLowerCase();
    const terms=words.split(/\s+/u).filter(Boolean);
    const matches=rows.filter(l=>{
      const text=[l.title,l.product,l.region,l.buyer,l.requirement,l.scenario,l.quantity,l.supplierNotes,
        ...(l.reading||[]).map(r=>r.point),
        ...(l.supply||[]).filter(s=>!['forwarder','route'].includes(s.kind)).map(s=>s.note)].join(' ').toLowerCase();
      return terms.every(term=>text.includes(term));
    }).sort((a,b)=>Number(a.advice?.call==='registered')-Number(b.advice?.call==='registered'));
    const listed=matches.slice(0,5);
    const lines=listed.map(l=>{
      const line=l.title+' · '+(l.budget.label||'公告预算')+' '+money(l.budget.yuan)+' · '+l.deadline.at.replace('T',' ')+' 截止'+(l.advice?.call==='registered'?' · '+l.advice.label:'');
      const item=terms.length&&(l.reading||[]).find(r=>terms.every(t=>r.point?.includes(t)));
      return line+(item?'\n公告所列：'+item.point+'。是否可以分项投标或向整包投标人供货，请核对采购文件。':'');
    });
    return {leadId:matches.length===1?matches[0].id:'',source:'当前收录的采购公告',
      answer:matches.length?'找到 '+matches.length+' 个项目。'+(matches.length>5?'先列前五个。':'')+'\n'+lines.join('\n')+
        (matches.length>1?'\n你想核对哪一项？可以告诉我项目名或采购人。':''):'已收录的在招项目中没有找到匹配项。可以换一个品名或采购地再查。',
      links:listed.map(l=>({url:l.url,title:l.title}))};
  }
  function sourcing(lead,operation,links) {
    const sources=(lead.supply||[]).filter(s=>{
      const freight=['route','forwarder'].includes(s.kind)||s.role==='运输';
      return operation==='sourcing'||(operation==='logistics')===freight;
    });
    const lines=sources.map(s=>{
      links.push({url:s.url,title:s.name});
      const c=procurement.servicePhone(s.url);
      if(c?.source)links.push({url:c.source,title:c.sourceName});
      return (roles[s.kind]||s.role||'资料')+'：'+s.name+'。'+s.note+(c?' '+c.label+' '+c.phone+'。':'');
    });
    if(!lines.length)lines.push('还没有与本单对应的'+(operation==='logistics'?'承运或航线':'供货')+'资料。请先确认拟供型号、交付地和收货日期。');
    if(operation!=='suppliers')lines.push('平台提供的物流咨询：吴先生 13656001707。询价时请给出起运地、收货地、日期、件数、尺寸和毛重。');
    return lines.join('\n')+'\n本单公开资料中尚未收录实际供货价或到仓运价。';
  }
  function projectReply({operation,query='',leadId=''},rows) {
    if(operation==='search')return search(rows,query);
    if(operation==='compare'&&!leadId)return {leadId:'',source:'报价草算',links:[],answer:'请告诉我整批拟报价、另付运费前的成本和想留的毛利，或补充实际运费。'};
    const l=rows.find(row=>row.id===leadId);
    if(!l)return {leadId:'',source:'项目选择',links:[],answer:leadId?'这项采购已不在当前发布清单。请从商机列表重新选择并核对截止时间。':'你想问哪个采购项目？请先打开商机卡片，或告诉我项目名。'};
    const links=[{url:l.url,title:l.source||'采购公告'}];
    let body;
    if(operation==='summary'){
      const label=l.budget?.label||l.budget?.quote?.match(/采购控制价|最高限价|上限价|预算金额/u)?.[0]||'公告金额';
      body=['采购人是'+l.buyer+'。','供货范围：'+(l.quantity||l.product||'请向采购人索取明细')+'。',
        label+' '+money(l.budget.yuan)+'。投标截止：'+l.deadline.at.replace('T',' ')+'（北京时间）。',
        l.advice?.call==='registered'?'文件获取时间已过：'+l.advice.label+'。':'',
        l.delivery?'交期：'+l.delivery+'。':'',l.requirement||l.advice?.why||'报价前，先向采购人核对规格、数量和交付范围。'].filter(Boolean).join('\n');
    }else if(['suppliers','logistics','sourcing'].includes(operation)){
      body=sourcing(l,operation,links);
    }else if(operation==='enquiry'||operation==='freightEnquiry'){
      body=procurement.enquiry({lead:l,checks:{}},operation==='freightEnquiry'?'freight':'supplier');
    }else if(operation==='routes'){
      return {leadId:l.id,source:'本项目路线试算',answer:routes.exportText(l),links,
        routeLead:{id:l.id,title:l.title,routePreview:l.routePreview||{}}};
    }else if(operation==='compare'){
      body='要算本单毛利，请填拟报价、整批成本和另付运费；要算运费上限，再填目标毛利。你手上已有哪几项？';
    }else throw Error('operation');
    return {leadId:l.id,source:'本项目采购资料',answer:l.title+'\n'+body,links,
      ...(operation==='compare'?{bid:{title:l.title,budget:l.budget,quantity:l.quantity||''}}:{})};
  }
  function projectRequest(question,{selected,forced=false,prior,rows=[]}={}) {
    const q=String(question).trim();
    // A commodity is shared by orders, lessons and tenders. It identifies a
    // notice only when the visitor is actually referring to procurement.
    const noticeCue=/招标|投标|采购公告|采购人|商机|采购项目|中标|标书|那(?:一)?(?:单|个项目)|这个项目|这份公告/u.test(q);
    const exact=rows.filter(l=>(l.title&&q.includes(l.title))||
      (l.buyer&&q.includes(l.buyer)&&(noticeCue||q===l.buyer)));
    const location=q.match(/([\u3400-\u9fff]{2,6})的?那(?:一)?(?:单|个项目)/u)?.[1];
    const matches=exact.length?exact:rows.filter(l=>noticeCue&&l.product&&q.includes(l.product)||location&&[l.region,l.title,l.buyer].some(s=>s?.includes(location)));
    const named=matches.length===1?matches[0]:matches.find(l=>l.id===(selected||prior?.procurementId));
    const active=procurement.current()?.lead;
    const id=(forced?selected:named?.id||selected)||prior?.procurementId||'';
    const projectRef=/(?:这|本|该)(?:个项目|份公告|笔采购|项采购|个商机|单)|刚才(?:那|的)(?:单|个项目)/u.test(q);
    const freight=/物流|货代|货运|运输|航线|舱位|运价|承运|运费|提货|空运|海运/u.test(q);
    const supplier=/厂家|厂商|原厂|供应商|货源|制造商|授权|品牌/u.test(q);
    const trade=q.match(/(?:我(?:们)?(?:公司|工厂|厂)?(?:是)?(?:主要|主营|专门)?(?:是)?(?:做|生产|经营|供应|卖))([^，,。？！?！]{1,28}?)(?:的)?(?=[，,。？！?！]|最近|现在|有没有|有(?:什么|哪些))/u)?.[1];
    // A tender search needs a request for actual notices. Choosing which type of
    // buyer to approach is an advisory question even when an old project is selected.
    const asksMethod=/(?:筛选|判断|评估|选择|取舍|比较|跟进|核实|排序|决策).{0,6}(?:依据|标准|维度|指标|顺序|方法|思路|原则)|(?:如何|怎样|怎么|该|应当).{0,6}(?:判断|选择|筛选|取舍|评估|排序|比较|权衡)|(?:先|优先).{0,9}(?:找谁|联系|跟进|核实|跑哪|拜访)|(?:应|该).{0,4}问什么/u.test(q);
    const listRequest=/(?:找|查|搜|列出|推荐|展示|打开|有哪些|有什么|有没有|还有哪些|哪些).{0,22}(?:订单|采购项目|招标|在招|采购机会|商机)|(?:订单|招标|商机|采购项目).{0,8}(?:有哪|还有哪|有哪些|正在招标)|(?:订单|项目).{0,6}(?:能接|能做|能投)|^(?:全部|当前|最新|近期|在招)?商机[？?。！!]*$|^(?:最新|当前|近期|在招)的?[^，。！？!?]{0,14}(?:采购项目|招标公告)[？?。！!]*$/u.test(q);
    const explicitList=/(?:找出|查找|搜索|列出|调出|显示|看看|帮我找|帮我查|帮我搜).{0,20}(?:公告|招标项目|在招|商机|订单)/u.test(q);
    const choosingAcross=/(?:两|几|不同|多)(?:个|种|类|项|笔|家)(?:商机|订单|项目|客户|买家|供应商)|另(?:一|外一)(?:个|种|类|项|笔)/u.test(q);
    if(!forced&&(asksMethod||choosingAcross&&/比较|对比|权衡|取舍/.test(q))&&!(listRequest&&explicitList))return null;
    if(listRequest&&!forced&&!projectRef){
      const query=q.replace(/^(?:请|帮我|我想|想|能不能|有没有|有哪些|有什么|当前|目前|现在|最近|近期|最新的?|在招的?|正在|哪些|看看|列出|推荐|展示|打开|查找|找出|调出|显示|找找|找一下|找|查查|查询|搜索|查|有|与|关于)+/u,'')
        .replace(/(?:方面|相关|有关|对应)?的?(?:采购项目|招标项目|采购机会|招标|商机|在招项目|订单).*$/u,'').replace(/[？?。！!]/gu,'').trim()
        .replace(/^(?:现在|目前|近期|在招|正在招标|全部|最新|什么|还有|其他|还有哪些|哪些|推荐|能做|可以做|合适|有什么)+$/u,'');
      return {operation:'search',query:trade||query};
    }
    const comparison=/省多少|省不省|省钱|多花|便宜|贵多少|划算|持平|费用|差额|差多少|成本|分别怎么算|各怎么算|比较|对比|贵在哪/u.test(q);
    const routing=/(?:经(?:过)?|走|绕)(?:过)?海南|海南中转|直达.{0,10}海南|海南.{0,10}直达/u.test(q);
    if(id&&!/^own-/u.test(id)&&!/(?:毛利|想赚|报多少)/u.test(q)&&(
      routing&&comparison||/两条路线|两条路径/u.test(q)&&comparison&&(projectRef||forced||prior?.procurementOp==='routes')||
      prior?.procurementOp==='routes'&&/^(?:那|那么|再看)(?:直达|经海南|税费差额|两段运费).{0,10}[呢？?]$/u.test(q)
    ))return {operation:'routes',leadId:id};
    if(spokenIntent(q,Boolean(id||prior?.procurementOp==='compare')))return {operation:'compare',leadId:/^own-/u.test(id)?'':id};
    if(/^own-/u.test(id)||(!id&&active?.userProvided))return null;
    if(!forced&&!exact.length&&!projectRef&&/如果|假设|换个话题|另一个问题|政策|税率|税则|清关|通关|关税|进出口|出口|进口|加工增值|表单|公司全称/u.test(q))return null;
    if(!forced&&!named&&matches.length>1&&(supplier||freight||/报价|毛利|投标|采购人/u.test(q))){
      return {operation:'search',query:exact.length?matches[0].buyer:location||matches[0].product};
    }
    if(!id&&!forced&&!named&&!(projectRef&&(freight||supplier||/采购|招标|商机|报价|毛利/u.test(q))))return null;
    let operation;
    if(/毛利|运费上限|比价|可接受.{0,3}运费|报价.{0,4}(?:差多少|划算|能留)/u.test(q))operation='compare';
    else if(/询价(?:单|函|内容|模板|邮件)|怎么(?:发|写)询价|(?:写|拟|整理|生成).{0,6}询价|询价.{0,6}(?:怎么写|问什么)/u.test(q))operation=freight?'freightEnquiry':'enquiry';
    else if(supplier&&freight)operation='sourcing';
    else if(freight)operation='logistics';
    else if(supplier)operation='suppliers';
    else if(/供什么|交货|交期|采购人|投标|截止|限价|预算|先核|要什么|什么条件|有没有把握|能不能做|招标要求/u.test(q))operation='summary';
    else if(/电话|联系人|找谁|怎么联系|联系方式|实际报价|拿到报价/u.test(q))operation=['suppliers','logistics'].includes(prior?.procurementOp)?prior.procurementOp:'sourcing';
    else if(forced||named||/^(?:这单|这个项目|这笔采购)[呢？?。]*$/u.test(q))operation='summary';
    return operation?{operation,leadId:id}:null;
  }
  function spokenIntent(q,continuing=false) {
    if(!/\d|[零〇一二两三四五六七八九十百千万亿](?:元|块钱)|[一二两三四五六七八九十][百千万亿]/u.test(q)||/(?:改到|改成|填写|填入|记入|录入|写入).{0,5}(?:表单|单据)|(?:进口料件|境内采购|这行运费|这项运费)/u.test(q))return false;
    return /想赚|想留|要赚|保住.{0,4}毛利|目标毛利|毛利|运费上限|最多.{0,8}运费|运费.{0,8}最多|限价|超限|超过上限|超预算|能报吗/u.test(q)||
      /(?:我报|准备报|拟报|报价|售价).{1,24}成本/u.test(q)||
      continuing&&/成本|运费|准备报|拟报|我报|报价|售价|再赚/u.test(q);
  }
  function spokenQuote(q,previous,form={},leadId='',bid) {
    const model=root.HainanBatchMoney;
    const issue=message=>({answer:message,quote:previous||{}});
    if(!model)return issue('这页还没有载入金额计算，请重新打开后试一次。');
    const active=procurement.current(),saved=active&&(active.lead.id===leadId||(!leadId&&active.lead.userProvided))?active:null;
    if(/美元|欧元|港币|港元|外币|美金|英镑|日元|USD|EUR|HKD|[€$£]|每件|每台|单台|每吨|部分供货|单价|[/／]\s*(?:台|套|件|吨|箱)|(?<!不)含税(?:报价|价)|税前还是税后|(?<![不未])含(?:了)?运费|运费.{0,5}(?:已含|算进)|(?:含|包)邮/iu.test(q)){
      return issue('请先确认整批人民币金额、拟报价是否不含增值税，以及成本是否已含这段运费。只把另付运费单列，我再算。');
    }
    let text=model.normalize(q);
    if(/(?:大约|大概|左右|或者|还是|不确定|区间|可能|[负−-]\s*\d|(?:元|万|\d)\s*(?:到|至|~|～|—|、|或)\s*[\d一二三四五六七八九十])/u.test(text)||text.includes(model.invalid)){
      return issue('请给每一项一个明确的整批金额和单位，例如“另付运费 11,000 元”。我再按这个数计算。');
    }
    text=text.replace(/[零〇一二两三四五六七八九十百千万亿]+(?:元|块钱)?/gu,raw=>{
      if(!/[十百千万亿]/u.test(raw)||/[一二两三四五六七八九]{2}/u.test(raw))return raw;
      const numbers=root.HainanContinuity?.money(raw.replace(/(?:元|块钱)$/u,'')+'元')||[];
      return numbers.length===1?numbers[0]+'元':raw;
    });
    const labels={revenue:'准备报(?:价)?|拟报(?:价)?|报价|售价|我报',cost:'(?:整批|总)?成本',
      target:'想赚|想留(?:下)?|要赚|目标毛利|打算赚|至少赚',freight:'(?:另付)?运费'};
    const values={};
    for(const [field,pattern] of Object.entries(labels)){
      const matches=[...text.matchAll(new RegExp('(?:'+pattern+')\\s*(?:(?:是|为|按|改为|算作|要|至少|人民币|[：:=￥¥])\\s*)*(\\d+(?:\\.\\d+)?)\\s*(元|块钱)','gu'))];
      if(matches.length>1)return issue('同一项出现了两个金额。请告诉我这次要按哪一个算。');
      if(matches.length===1){
        const n=Number(matches[0][1]);
        if(!Number.isFinite(n)||n>1e12)return issue('请核对金额与单位，按整批人民币元重新写一次。');
        values[field]=n;
      }
    }
    const all=[...text.matchAll(/\d+(?:\.\d+)?/gu)];
    if(!all.length||all.length!==Object.keys(values).length)return issue('请给每个金额注明项目和单位，例如“拟报价 10 万元、成本 7 万元、想赚 2 万元”。哪一笔是另付的运费？');
    const quote={...saved?.quote,...form,...previous,...values};
    if(quote.included==='yes'&&values.freight!==undefined)return issue('现有成本已含运费。你刚说的是另外再付的一段，还是已经包括的运费？请给我扣除这段后的整批成本和另付金额。');
    const f=procurement.evaluateQuote({...quote,freight:quote.included==='yes'&&values.freight===undefined?0:quote.freight});
    const missing=['revenue','cost','target'].filter(k=>quote[k]==null||quote[k]==='');
    const names={revenue:'整批拟报价',cost:'另付运费前成本',target:'目标毛利',freight:'另付运费'};
    const lines=[Object.entries(names).filter(([k])=>quote[k]!=null&&quote[k]!=='').map(([k,label])=>label+' '+money(quote[k])).join('，')+'。'];
    const ceiling=procurement.checkBidCeiling?.(bid||saved?.lead,quote);
    if(ceiling)lines.push(ceiling.message);
    else if(/限价|超限|超过上限|超预算/u.test(q))lines.push('还缺与这份报价同范围的明确限价。请核对采购文件中的包件、报价范围和含税口径。');
    if(f.freightLimit!==null)lines.push(f.freightLimit>=0?'要保住目标毛利，另付运费最多 '+money(f.freightLimit)+'。':'即使另付运费为零，距目标毛利还差 '+money(-f.freightLimit)+'。');
    if(f.profit!==null){
      lines.push('预计整批毛利 '+money(f.profit)+'。');
      if(f.freightLimit!==null&&f.profit<Number(quote.target))lines.push('低于目标 '+money((Math.round(Number(quote.target)*100)-Math.round(f.profit*100))/100)+'。');
    }
    if(missing.length)lines.push('要算运费上限，还缺'+missing.map(k=>names[k]).join('、')+'。');
    if(f.profit===null&&f.freightLimit===null&&(quote.freight==null||quote.freight===''))lines.push('要算实际毛利，还需另付运费。');
    return {quote,answer:lines.join('\n')};
  }
  function privateReply(request,knownQuote,bid) {
    const id=request.leadId,d=procurement.current(),saved=d?.lead?.id===id?d:null;
    if(!id)return '';
    if(saved&&['enquiry','freightEnquiry'].includes(request.operation))return procurement.enquiry(saved,request.operation==='freightEnquiry'?'freight':'supplier');
    if(request.operation!=='compare')return '';
    const quote={...saved?.quote,...knownQuote};
    if(!Object.keys(quote).length)return '';
    const absent=k=>quote[k]==null||String(quote[k]).trim()===''||!Number.isFinite(Number(quote[k]))||Number(quote[k])<0||Number(quote[k])>1e12;
    const missing=[['revenue','拟报价'],['cost','整批成本'],['freight','另付运费']].filter(([k])=>
      !(k==='freight'&&quote.included==='yes')&&absent(k)).map(([,label])=>label);
    const text=procurement.result({lead:{...saved?.lead,...bid},checks:saved?.checks||{},quote});
    return text+
      (missing.length?' 计算整批毛利还缺'+missing.join('、')+'。':'')+(absent('target')?' 如需计算运费上限，还要填目标毛利。':'');
  }
  const api={projectReply,projectRequest,privateReply,spokenIntent,spokenQuote};
  if(typeof module==='object'&&module.exports)module.exports=api;
  root.HainanProcurementAssistant=api;
})(globalThis);
