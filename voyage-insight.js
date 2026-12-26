/* Pure helpers for the journey: route preselection, exact ratios, what-if trials, gaps to the threshold, the report summary and its sources. */
(function (root) {
  'use strict';
  // Keep in step with MAINLAND_PLACES in draft_service.py; test_draft compares the two lists.
  const mainlandPlaces='内地|中国内地|大陆|国内|北京|天津|上海|重庆|广州|深圳|佛山|东莞|珠海|杭州|宁波|温州|南京|苏州|无锡|成都|武汉|长沙|青岛|济南|厦门|泉州|福州|西安|郑州|沈阳|大连|昆明|南宁|合肥|南昌|贵阳|石家庄|太原|哈尔滨|长春|广东|广西|浙江|江苏|四川|山东|福建|湖南|湖北|河南|河北|安徽|江西|云南|贵州|陕西|辽宁|山西|甘肃|吉林|黑龙江|青海|宁夏|新疆|西藏|内蒙古';
  const verbs='(?:内销到|内销至|销往|卖到|卖往|卖给|售往|销至|销到|发往|运往)';
  // The place must end the destination: "北京、迪拜", "国内外" and "北京以外" all name somewhere else too.
  const market=new RegExp(verbs+'\\s*(?:中国)?(?:'+mainlandPlaces+')(?![和与及、/外]|以外|之外)');
  // Goods moving into Hainan for processing are not a second sales route.
  const routes=new RegExp(verbs+'(?!\\s*(?:海南|海口|三亚|洋浦|儋州))','g');
  // "交给" names a sale only when a buyer follows; handing goods to a mainland factory or agent is not one.
  const handover=new RegExp('交给\\s*(?:中国)?(?:'+mainlandPlaces+')(?:省|市)?的?(?:客户|买家|经销商|采购商|医院|门店|商场|超市)','g');
  // Any second route, a change of mind or a negation leaves the choice to the person filling the order.
  const unsettled=/不(?:再|会|在|做|打算|考虑|计划)?(?:在)?(?:海南|海口|三亚|洋浦|内销|销往|卖到)|改(?:在|到|成)|另一批|转口|转运|出口|外销|境外|海外|国外|香港|澳门|台湾|岛内|或者?|还是|未定|待定|没定(?!价)|(?:未|没)确定|没想好|不确定/;
  const negatedSale=new RegExp('(?:不|没|未|避免|取消)(?:再|会|曾|有|打算|考虑|计划|确定|准备)?\\s*(?:'+verbs+'|交给)');
  const TRIAL_LIMIT=50;

  function needsDestination(text) {
    return /(?:无法|不能|不可|难以|不再|暂不能)(?:再|直接|继续)?\s*(?:销|售|卖|运|发|交付|出口|内销)|(?:销|售|卖|运|出口|订单|计划).{0,26}(?:取消了?|已撤回|放弃了?)|(?:说错了|不对[，,。]?|改口|改为|改成|改卖|改销|更正为)/u.test(text);
  }

  function inferFlow(story) {
    const text=String(story ?? '').normalize('NFKC');
    const sales=(text.match(routes)||[]).length, handed=(text.match(handover)||[]).length;
    const named=handed===1 && sales===0 || market.test(text) && sales===1 && handed===0;
    return named && !needsDestination(text) && !unsettled.test(text) && !negatedSale.test(text) ? 'mainland' : '';
  }

  // Amounts are compared in whole cents so a ratio is never rounded before the 30% test.
  function cents(value) {
    const text=String(value ?? '').trim();
    if(!/^\d{1,13}(?:\.\d{1,2})?$/.test(text))return null;
    const [whole,frac='']=text.split('.');
    return BigInt(whole)*100n+BigInt(frac.padEnd(2,'0'));
  }
  function ratio(sale,material) {
    const numerator=(sale-material)*100n;
    const size=numerator<0n?-numerator:numerator;
    let places=4, scaled=size*10000n;
    // 临界处的一元甚至一分钱可能落在第五位以后。能写完的保留原值，长小数明示截取。
    while(places<8 && scaled%material){ scaled*=10n; places++; }
    if(scaled%material){
      places=4;
      scaled=size*10000n;
      if(scaled<material)return numerator<0n?'略低于 0%':'略高于 0%';
    }
    const digits=String(scaled/material).padStart(places+1,'0');
    const sign=numerator<0n?'-':'';
    const text=sign+digits.slice(0,-places)+'.'+digits.slice(-places)+'%';
    if(scaled%material && text==='30.0000%')return '略高于 30%';
    return text+(scaled%material?'（截取）':'');
  }
  // Pass the engine's own ratio as `expected` when the totals come from the page: if the order was priced
  // from other figures, showing a second, different percentage would mislead.
  function preciseRate(sale,material,expected) {
    const s=cents(sale), m=cents(material);
    if(s===null || m===null || m===0n)return '';
    const text=ratio(s,m);
    if(expected===undefined)return text;
    const wanted=Number(expected), actual=Number((s-m)*100n)/Number(m);
    return Number.isFinite(wanted) && expected!==null && Math.abs(wanted-actual)<=Number.EPSILON*Math.max(1,Math.abs(actual))*2 ? text : '';
  }
  function basisText(calc){
    const b=calc?.basis;
    if(!b)return '';
    const mode=b.chain?'专业台保税累计':'专业台采购明细';
    if(![b.imported,b.domestic,calc.materialTotal].every(Number.isFinite))
      return mode+'资料不完整，请回到测算明细核对原始投入。';
    const format=n=>new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2}).format(n)+' 元';
    const note=b.chain?'中间品转移价不重复计入。':'';
    const deduction=b.deducted>0?'境内金额已按自核情景扣除自产货物 '+format(b.deducted)+'。':'';
    return mode+'按原始投入计入进口料件 '+format(b.imported)+'、境内采购料件 '+format(b.domestic)+'，合计 '+format(calc.materialTotal)+'。'+deduction+note;
  }
  function chainGap(calc,yuan){
    const b=calc?.basis;
    if(!Number.isFinite(b?.conditionalRate)||!Number.isFinite(b.conditionalMin))return '还需核对各家原始投入和最终内销价。';
    return '仅按累计情景，料件不变时达标价为 '+yuan(b.conditionalMin)+'，'+
      (b.conditionalPass?'所填售价已达到比例门槛。':'所填售价还差 '+yuan(b.conditionalGap)+'。');
  }

  // A trial moves the sale price or the counted materials by whole percentage points. The order itself is untouched.
  function whatIf(base,salePct,materialPct) {
    const s=cents(base?.sale), m=cents(base?.material);
    const inRange=n=>Number.isInteger(n) && Math.abs(n)<=TRIAL_LIMIT;
    if(s===null || m===null || m===0n || !inRange(salePct) || !inRange(materialPct))return null;
    const sale=s*BigInt(100+salePct)/100n, material=m*BigInt(100+materialPct)/100n;
    if(material===0n)return null;
    return {sale:Number(sale)/100,material:Number(material)/100,rate:ratio(sale,material),pass:sale*10n>=material*13n};
  }

  // The ratio and the remaining conditions are separate tests; passing one says nothing about the other.
  function gates(calc,checks) {
    const known=Number.isFinite(calc?.rate) && typeof calc.pass==='boolean';
    const shown=calc?.precise || (known?calc.rate+'%':'');
    const ratioGate=!known ? {state:'wait',text:'还算不出，先补齐并核对金额'}
      : {state:calc.pass?'ok':'no',text:shown+(calc.pass?'，达到 30%':'，未达到 30%')};
    const all=Array.isArray(checks)?checks:[];
    // 申报确认编号这类办理手续另计，不和资格条件混在一起说“待核”。
    const steps=all.filter(x=>x?.procedure&&x.unknown&&!x.fail), rest=all.filter(x=>!steps.includes(x));
    const failed=rest.filter(x=>x?.fail).length, waiting=rest.filter(x=>x?.unknown&&!x.fail).length, met=rest.length-failed-waiting;
    const pieces=[met+' 项已按自述符合'];
    if(waiting)pieces.push(waiting+' 项待核');
    if(failed)pieces.push(failed+' 项不符');
    const tail=steps.length?'；另有 '+steps.length+' 项办理手续待办':'';
    const head=!rest.length?'尚未核对':steps.length&&!failed&&!waiting?rest.length+' 项条件已按自述符合':rest.length+' 项'+(steps.length?'条件':'')+'中 '+pieces.join('，');
    const terms={state:failed?'no':waiting||!rest.length?'wait':'ok',text:head+tail};
    return {ratio:ratioGate,terms};
  }

  // 金额栏的写法：可以带千分位、“元”，也可以按“万”写（35.6万 = 356000）。返回以元计的数字串；空着返回 ''，写不对返回 null。
  function amountText(value,options={}){
    const text=parseAmount(value,options);
    // 主测算最多十位整数，独立路线试算可接受十二位；换算成元后再检查。
    return text&&text.replace(/^-/u,'').split('.')[0].length>(options.maxDigits??10)?null:text;
  }
  function parseAmount(value,{negative=true}={}){
    const raw=String(value??'').trim().replace(/，/g,',');
    if(!raw)return '';
    // 先核对千分位再去掉逗号，避免把“35,6万”当成“356万”。
    const m=/^(-?)(\d{1,12}|\d{1,3}(?:,\d{3}){1,3})(?:\.(\d{1,6}))?(?:\s*(万))?(?:\s*元)?$/u.exec(raw);
    if(!m)return null;
    const [,sign,integer,fraction='',wan]=m, whole=integer.replace(/,/g,'');
    if(sign&&!negative)return null;
    if(!wan)return fraction.length>2?null:sign+whole+(fraction?'.'+fraction:'');
    const frac=fraction.padEnd(6,'0'), dec=frac.slice(4).replace(/0+$/u,'');
    return sign+(BigInt(whole)*10000n+BigInt(frac.slice(0,4))).toString()+(dec?'.'+dec:'');
  }
  // 金额的读法，帮助发现多打或少打一个零。
  function amountReading(n){
    if(!Number.isFinite(n)||Math.abs(n)<1000)return '';
    return '合 '+new Intl.NumberFormat('zh-CN',{maximumFractionDigits:6}).format(n/10000)+' 万元';
  }

  // Regulations and official catalogues support a conclusion. Press items only explain where a lead came from.
  function classifySources(refs) {
    const official=[],leads=[],seen=new Set();
    for(const ref of Array.isArray(refs)?refs:[]){
      let url;
      try{url=new URL(ref?.url);}catch{continue;}
      if(url.protocol!=='https:' && url.protocol!=='http:')continue;
      const title=String(ref.title||url.hostname);
      const notice=/(\d{4})\s*年第\s*(\d+)\s*号/.exec(title.normalize('NFKC'));
      const press=/\/(?:xinwen|news|xwzx|mtbd)\//i.test(url.pathname) || /[!！?？“”]/.test(title);
      const group=url.hostname.endsWith('.gov.cn') && !press ? official : leads;
      // One notice is listed once per issuing body. A report that cites the number never stands in for the notice.
      const issuer=notice?title.normalize('NFKC').slice(0,notice.index).replace(/公告|\s/g,''):'';
      const key=notice && group===official?'notice:'+issuer+':'+notice[1]+'-'+notice[2]:url.href;
      if(seen.has(key))continue;
      seen.add(key);
      group.push({title,url:url.href});
    }
    return {official,leads};
  }

  const yuan=n=>new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2}).format(n)+' 元';
  const apart=(a,b)=>Number.isFinite(a) && Number.isFinite(b) ? Math.round((a-b)*100)/100 : null;
  const settled=calc=>Number.isFinite(calc?.rate) && typeof calc.pass==='boolean';
  const atFloor=calc=>calc.rate===30?'正好在门槛上，没有余量':'已是按分计价的最低达标售价';

  // How far the order is from the 30% line, in money. The thresholds come from the engine; nothing is recomputed here.
  function margin(calc) {
    if(!settled(calc))return null;
    if(!calc.pass){
      const parts=[];
      if(Number.isFinite(calc.gapCost))parts.push('按现行成交价，计入料件至少需少 '+yuan(calc.gapCost)+'。');
      if(Number.isFinite(calc.gapSale))parts.push('料件不变时，成交价至少需高 '+yuan(calc.gapSale)+(Number.isFinite(calc.minSale)?'，达到 '+yuan(calc.minSale):'')+'。');
      // A price raised only to reach the ratio is a customs valuation problem, so the price gap never stands alone.
      return {state:'short',text:parts.join(''),caution:parts.length>1?'这两个数只是算术边界。成交价须是真实成交价，不能为凑 30% 改价。':''};
    }
    const sale=apart(calc.sale,calc.minSale), material=apart(calc.maxMaterial,calc.materialTotal);
    const text=sale===null || sale<0 ? '比例已过门槛。' : sale===0 ? atFloor(calc)+'。'
      : '成交价比门槛价高 '+yuan(sale)+(material>0?'，计入料件还能多 '+yuan(material):'')+'。';
    return {state:'over',text,caution:''};
  }

  // The three questions a reader asks first. A failed condition outranks a ratio that passes.
  function answers(calc,checks) {
    const all=Array.isArray(checks)?checks:[], failed=all.filter(x=>x?.fail), waiting=all.filter(x=>x?.unknown&&!x.fail&&!x.procedure);
    const steps=all.filter(x=>x?.procedure&&x.unknown&&!x.fail);
    if(!settled(calc)){
      const gap='缺少金额，算不出差多少';
      if(failed.length||calc?.blocked)return {state:'no',can:'按已填条件，这批货不适用',gap,
        next:failed.length?'先核对“'+failed[0].label+'”的实际情况':'先核对结论里写明的不适用原因'};
      return {state:'wait',can:'金额未齐，暂不下结论',gap,next:'补齐进口料件、境内采购和内销价后再算'};
    }
    if(!calc.pass){
      const parts=[];
      if(Number.isFinite(calc.gapCost))parts.push('计入料件少 '+yuan(calc.gapCost));
      if(Number.isFinite(calc.gapSale))parts.push('成交价高 '+yuan(calc.gapSale));
      return {state:'no',can:'比例未到 30%，按现有金额不能免',gap:parts.join('，或')||'见附件的临界值',
        next:'核对真实采购报价能否降到料件上限以内。成交价须是真实成交价，不能为凑比例改价'};
    }
    const room=apart(calc.sale,calc.minSale);
    const gap=room===null || room<0 ? '比例已过门槛' : room===0 ? atFloor(calc) : '成交价比门槛价高 '+yuan(room);
    if(failed.length)return {state:'no',can:'比例够了，但有 '+failed.length+' 项条件不符，不能免',gap,next:'先解决：'+failed[0].label};
    // The order can be ruled out for reasons no single check row carries, such as no imported materials at all.
    if(calc.blocked)return {state:'no',can:'比例够了，但按所填条件不适用',gap,next:'先核对结论里写明的不适用原因'};
    if(calc.confirmed)return {state:'ok',can:'按已记录的回执和已核对条件，可以免征进口关税',gap,next:'留存本批单证，申报前再核对一次'};
    // 未确认的售价影响申报判断，但不增加适用条件的项数。
    const reprice=calc.indicative?'按本批实际成交价重算增值率':'';
    const reminder=reprice?'。'+reprice:'';
    if(!all.length)return {state:'wait',can:'比例够了，适用条件尚未核对',gap,next:'逐项核对适用条件'+reminder};
    if(waiting.length)return {state:'wait',can:'比例够了，还有 '+waiting.length+' 项条件待核',gap,next:'先核对：'+waiting[0].label+reminder};
    if(reprice)return {state:'wait',can:'按所填售价试算比例达标，实际成交价待核',gap,
      next:reprice+(steps.length?'，另有 '+steps.length+' 项办理手续待办':'，再确认能否申报')};
    if(steps.length)return {state:'ok',can:'比例和条件都够了，还差 '+steps.length+' 项办理手续',gap,next:'先办：'+steps[0].label};
    return {state:'ok',can:'按自述条件，可以申请免征进口关税',gap,next:'留存本批单证，向主管海关确认办理手续'};
  }

  // Built-in check. The nine cases and their expected ratios live in the engine; this adds what each case
  // shows and three contrasts, every figure recomputed by the engine on this device.
  const checkScenarios={
    V1:{label:'椰子水饮料',description:'达标'},
    V2:{label:'咖啡烘焙',description:'不达标'},
    V3:{label:'坚果分装',description:'比例达标'},
    V4:{label:'果酱',description:'扣除海南自产货物后达标'},
    V5:{label:'境内采购',description:'按含税价换算，不达标'}
  };
  function selfCheck(engine) {
    if(typeof engine?.selfTest!=='function' || typeof engine.calculate!=='function')return null;
    const pct=n=>Number(n).toFixed(2)+'%';
    const rows=engine.selfTest().map(r=>({id:r.id,...checkScenarios[r.id],expected:pct(r.expected),actual:pct(r.actual),ok:r.passed===true}));
    const tax=(sale,imported,domestic)=>engine.calculate({sale,materials:[{kind:'import',amount:imported},{kind:'domestic',...domestic}]}).tax;
    const line=(sale,t)=>(preciseRate(String(sale),String(Math.round(t.materialTotal*100)/100))||pct(t.rate))+'，'+(t.pass?'达标':'不达标');
    const local={amount:200000,localAmount:100000,recognized:true,batch:'示例批次',proof:'模拟认定材料'};
    const v3=tax(600000,400000,{amount:20000});
    const contrasts=[
      {id:'V3',title:'比例达标，不等于免税',rule:'process',from:'只看比例',to:'再看加工',before:line(600000,v3),
        after:'只做分拆和换包装属微小加工，'+answers({...v3,sale:600000},[{label:'实际加工超出微小处理',fail:true}]).can},
      {id:'V4',title:'扣除经认定的海南自产货物 10 万元',rule:'ratio',from:'不扣除',to:'扣除后',
        before:line(800000,tax(800000,500000,{amount:200000})),after:line(800000,tax(800000,500000,local))},
      {id:'V5',title:'境内采购 11.3 万元含 13% 增值税，换算成不含税',rule:'ratio',from:'按含税价计入',to:'换算后',
        before:line(700000,tax(700000,450000,{amount:113000})),after:line(700000,tax(700000,450000,{amount:113000,vatRate:13}))}
    ];
    return {rows,total:rows.length,passed:rows.filter(r=>r.ok).length,contrasts};
  }

  function shortRef(orderId) {
    const head=String(orderId ?? '').replace(/[^0-9a-z]/gi,'').slice(0,8).toUpperCase();
    return 'HN-'+(head||'草稿');
  }

  const exportCases={
    processing:{key:'processing',title:'境外料件进海南，加工后出口',
      benefit:'从境外进海南是“一线”进口。海南进口企业在享惠主体名单内、料件在进口征税商品目录外，并符合其他规定时，可免进口关税、进口环节增值税和消费税。加工好的成品再出口，另办出口报关。',
      limit:'如果原方案已用加工贸易保税进口，海南未必额外省税。可抵扣的进口增值税，还要区分提前垫款和最终成本，不能把三项税额直接算作利润。',
      next:'请进口方用企业全称和料件商品编码核对享惠主体名单、征税目录、禁限和贸易措施，再确认电子账册怎么办、原方案实际缴了哪些税。'},
    transit:{key:'transit',title:'内地成品经海南发往海外',
      benefit:'内地成品进海南按国内流通管理，从海南出境仍须出口报关。单凭换个港口发货，不会多出一笔境外料件进口减免。',
      limit:'如果海南的船期或集货安排更适合客户，可能值得走。多一段陆运、仓储或中转也可能更贵、更慢。',
      next:'请货代按同一批货、交货条件和目的港，分别报内地直发与经海南发货的全程运费、口岸费、仓储和转运费，并列出船期、截关日及预计到港日。'}
  };
  const exportSources=[
    {title:'财关税〔2025〕12号（2025年7月23日发布）第一、三、五、六条 · 一线进口、内地流通与加工增值',url:'https://gss.mof.gov.cn/gzdt/zhengcefabu/202507/t20250722_3968309.htm'},
    {title:'海口海关税收征管办法（2025年11月6日）第九条 · 零关税货物及制成品出口，香港工贸署转载 PDF 第2页',url:'https://www.tid.gov.hk/en/tradecircular/files/2025/ci9822025a.pdf'},
    {title:'海关总署公告2025年第159号（7月23日）第六、九、十条 · 单一窗口、检验检疫与许可证',url:'http://www.customs.gov.cn/customs/2025-07/23/article_2025121223525725650.html'},
    {title:'商务部自贸区服务网 · 按目的地和商品查协定税率',url:'https://ftatax.mofcom.gov.cn/wmsw/tariffSearch'},
    {title:'国际贸易单一窗口 · 口岸收费查询',url:'https://swapp.singlewindow.cn/pclwebserver/sw/qsp/query/view/chargebiz'}
  ];
  // Only prioritise a reading path. The story and questionnaire never establish eligibility or origin.
  function exportKind(state={}){
    const s=state.voyage||state, story=String(s.story||state.question||'');
    const regime=s.regime||state.checks?.importRegime,process=s.process||state.checks?.process;
    const goodsFromMainland=new RegExp('(?:^|[，,。；;]|从|在|购自|来自|采购)(?:'+mainlandPlaces+')[^，,。；;]{0,28}(?:成品|制成品)|(?:成品|制成品)[^，,。；;]{0,10}(?:来自|产自|购自)(?:'+mainlandPlaces+')').test(story);
    const noProcessing=/(?:不|没有|没|未|无需)(?:再)?(?:在海南|在岛内|经海南)?(?:进行|做)?(?:任何)?加工|(?:仅|只)(?:经海南|在海南)?(?:中转|转运|发货)/g;
    const noWork=noProcessing.test(story);
    const directShipment=/(?:直接经海南|经海南(?:港)?|从海南(?:港)?)(?:直接)?(?:集货后?|装船后?)?(?:转运|出口|发)|仅(?:走|经)海南(?:港)?(?:发|出)/.test(story);
    const origins='越南|巴西|印度尼西亚|印尼|埃塞俄比亚|哥伦比亚';
    const namedInput=new RegExp('(?:^|[，,。；;]|采购|购入|进口|烘焙|使用|采用|料件是|生豆来自)\\s*(?:'+origins+')(?:产的?|的)?(?:咖啡)?(?:生豆|原料|料件|部件|零件)').test(story);
    const overseasMaterials=namedInput||/(?:进口|境外|海外|国外)[^，,。；;]{0,16}(?:料件|原料|材料|部件|零件|生豆)|(?:从|向)[^，,。；;]{1,10}进口/.test(story) ||
      ['bonded','zero','mixedEligible'].includes(regime);
    const simplePacking=/海南(?:岛内)?(?:只|仅|再)?(?:进行|做)?(?:分装|贴标|换包装)/.test(story);
    const deniedProcess=/(?:不|没|未|无需)(?:再)?在海南(?:岛内)?(?:进行|做)?(?:加工|生产|组装|烘焙|烘干|装配|制造)/.test(story);
    const localProcessing=/海南(?:岛内)?(?:工厂|车间)?(?:还要|再|先|需要)?(?:进行|负责|做|做了)?(?:加工|烘焙|烘烤|烘干|焙炒|组装|装配|生产|腌制|制造)/.test(story.replace(noProcessing,'')) ||
      process==='make'||process==='yes';
    const transit=goodsFromMainland&&(noWork||directShipment||regime==='domesticOnly')&&!localProcessing&&!simplePacking&&process!=='pack'&&!overseasMaterials;
    const domesticMaterials=new RegExp('(?:原料|料件|材料|生豆)[^，,。；;]{0,8}(?:从|在|向|来自|购自)(?:'+mainlandPlaces+')(?:采购|买|购)?').test(story);
    const processing=overseasMaterials&&localProcessing&&!noWork&&!deniedProcess&&process!=='pack'&&regime!=='domesticOnly'&&!goodsFromMainland&&!domesticMaterials;
    const alternatives=/假如|如果|假设|另一批|另有一批|一部分|有两种|两种方案|还是|若改为|也可能|尚未决定|未确定|不确定|(?:是否|是不是|会不会)(?:从|在|应|要|进口|内地)/.test(story);
    const denied=/(?:并非|不是|不再|不会|不能|不|没有|没|无|未)(?:从[^，,。；;！？?\n]{1,12})?(?:进口|使用进口|采购进口|用进口|境外采购)|(?:并非|不是|不从)(?:从)?[^，,。；;！？?\n]{0,10}(?:成品|采购|买入)|(?:不|并非|不是)(?:直接)?经海南(?:发|转运|中转)/.test(story);
    return alternatives||denied||transit===processing?'unknown':transit?'transit':'processing';
  }
  function exportGuidance(state={}){
    const s=state.voyage||state,regime=s.regime||state.checks?.importRegime,kind=exportKind(state);
    const cases=kind==='transit'?[exportCases.transit,exportCases.processing]:[exportCases.processing,exportCases.transit];
    const headline={processing:'加工再出口，海南可能帮在进口料件这一步',transit:'成品经海南出口，先比两条发货路线',unknown:'卖往海外，先看货从哪里来、在海南做什么'}[kind];
    let summary={processing:'按这笔业务的描述，可先核对进口主体和料件，再与原生产方案比较。',transit:'按这笔业务的描述，先向货代比较内地直发和经海南发货的全程报价与船期。',unknown:'若从境外买料在海南加工，先查进口待遇。若是内地成品经海南发货，先比物流。现有资料不足以确定属于哪一种。'}[kind];
    if(kind==='processing'&&regime==='paid')summary+='本单填报料件已缴清进口税，不能因成品出口就把已缴税款当成节省额。';
    if(kind==='processing'&&regime==='bonded')summary+='本单填报料件采用保税进口，请按现有监管手续核对，不重复计算进口端优惠。';
    const destination='请境外买方或当地报关代理按目的国、成品商品编码和原产地规则，核对当地进口税费、准入、标签及所需证明。经海南转运不能自动改变原产地。在海南加工也要按适用协定判断能否享受优惠税率。';
    const customs='海南国际贸易“单一窗口”可办理相关口岸和国际贸易业务。请按实际货物核对出口报关、检验检疫、禁限和许可证。属于出口关税应税商品的，仍按规定征收。';
    const threshold='加工增值达到30%是符合条件的货物从海南进入内地时的一项门槛。成品直接出口境外，无须为此补内销价或计算增值率。';
    const tasks=(kind==='unknown'?cases:[cases[0]]).map(item=>item.next);
    tasks.push('请报关方列出本票出口单证，确认单一窗口可办理哪些事项。涉及退税时，另向主管税务机关核对资格和凭证。',
      '请境外买方确认收货国、成品商品编码、原产地证明及当地准入要求，再核对当地税费。');
    return {kind,headline,summary,cases,destination,customs,threshold,sources:exportSources,tasks};
  }

  const api={mainlandPlaces,inferFlow,needsDestination,preciseRate,basisText,chainGap,whatIf,gates,margin,answers,selfCheck,classifySources,shortRef,exportKind,exportGuidance,amountText,amountReading,TRIAL_LIMIT};
  if (typeof module==='object' && module.exports) module.exports=api;
  root.HainanVoyageInsight=api;
})(typeof globalThis==='object'?globalThis:this);
