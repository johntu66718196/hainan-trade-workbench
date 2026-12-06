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
    const basisPoints=(sale-material)*1000000n/material;   // truncated, four decimals of a percentage
    const negative=basisPoints<0n, digits=(negative?-basisPoints:basisPoints).toString().padStart(5,'0');
    return (negative?'-':'')+digits.slice(0,-4)+'.'+digits.slice(-4)+'%';
  }
  // Pass the engine's own ratio as `expected` when the totals come from the page: if the order was priced
  // from other figures, showing a second, different percentage would mislead.
  function preciseRate(sale,material,expected) {
    const s=cents(sale), m=cents(material);
    if(s===null || m===null || m===0n)return '';
    const text=ratio(s,m);
    if(expected===undefined)return text;
    // Compare as whole ten-thousandths of a percent: the text is truncated, so the engine's ratio must truncate to it.
    const wanted=Number(expected), nudge=wanted<0?-1e-7:1e-7;
    return Number.isFinite(wanted) && expected!==null && Math.trunc(wanted*10000+nudge)===Math.round(parseFloat(text)*10000) ? text : '';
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
    // 上限与主线一致：不超过 9999999999.99 元。
    return text&&text.replace(/^-/u,'').split('.')[0].length>10?null:text;
  }
  function parseAmount(value,{negative=true}={}){
    const raw=String(value??'').replace(/[\s,，]/g,'').replace(/元$/u,'');
    if(!raw)return '';
    const m=/^(-?)(\d{1,12})(?:\.(\d{1,6}))?(万)?$/u.exec(raw);
    if(!m||(m[1]&&!negative))return null;
    if(!m[4])return m[3]&&m[3].length>2?null:m[1]+m[2]+(m[3]?'.'+m[3]:'');
    const frac=(m[3]||'').padEnd(6,'0'), dec=frac.slice(4).replace(/0+$/u,'');
    return m[1]+(BigInt(m[2])*10000n+BigInt(frac.slice(0,4))).toString()+(dec?'.'+dec:'');
  }
  // 金额的读法，帮助发现多打或少打一个零。
  function amountReading(n){
    if(!Number.isFinite(n)||Math.abs(n)<1000)return '';
    return '合 '+new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2}).format(n/10000)+' 万元';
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
    if(!all.length)return {state:'wait',can:'比例够了，适用条件尚未核对',gap,next:'逐项核对适用条件'};
    if(waiting.length)return {state:'wait',can:'比例够了，还有 '+waiting.length+' 项条件待核',gap,next:'先核对：'+waiting[0].label};
    if(steps.length)return {state:'ok',can:'比例和条件都够了，还差 '+steps.length+' 项办理手续',gap,next:'先办：'+steps[0].label};
    return {state:'ok',can:'按自述条件，可以申请免征进口关税',gap,next:'留存本批单证，向主管海关确认办理手续'};
  }

  // Built-in check. The nine cases and their expected ratios live in the engine; this adds what each case
  // shows and three contrasts, every figure recomputed by the engine on this device.
  const checkScenarios={
    P1:{label:'牛肉干',description:'40.45%，达标'},
    P2:{label:'牛肉干',description:'正好 30%，达标'},
    P3:{label:'牛肉干',description:'29.97%，内销售价距门槛差 100 元'},
    P4:{label:'牛肉干',description:'境内采购 5 万元，23.15%，未达标'},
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

  const api={inferFlow,needsDestination,preciseRate,whatIf,gates,margin,answers,selfCheck,classifySources,shortRef,amountText,amountReading,TRIAL_LIMIT};
  if (typeof module==='object' && module.exports) module.exports=api;
  root.HainanVoyageInsight=api;
})(typeof globalThis==='object'?globalThis:this);
