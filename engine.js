/* Hainan workbench, rule snapshot 2026-12-04. Monetary inputs are RMB per order. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.HainanCalc = api;
})(typeof globalThis === 'undefined' ? this : globalThis, function () {
  'use strict';
  const asOf = '2026-12-04';
  const ruleVersion = 'HN-T001-158/2026-12-04.2';
  const sources = [
    ['H1','加工增值免关税政策','海关总署','2025 年第 158 号公告第二至四条','核对企业、料件、内销价和计价口径，达到 30% 时再核其他条件。','https://cws.mofcom.gov.cn/swcjzc/art/2025/art_aed05e0d9ef34930ad1ccfaffb7baac5.html','海南'],
    ['H2','海南自产货物逐批认定','海南省人民政府办公厅','琼府办〔2025〕34 号第十六至十八条','按认定货物逐批匹配生产批号、数量、采购价格及认定码。','https://www.tid.gov.hk/en/tradecircular/files/2025/ci6442025a.pdf#page=4','海南'],
    ['H3','海关确认编号与计征汇率','海口海关','关于实施第 158 号公告有关要求的公告第二部分','进入内地前申报。内销申报日计征汇率变化须重新核算，原确认编号复用须另核条件。','https://www.tid.gov.hk/en/tradecircular/files/2025/ci8232025a.pdf#page=2','海南'],
    ['H4','一线、二线与岛内流转','财政部、海关总署、税务总局','财关税〔2025〕12 号','按进入内地的环节、货物监管方式及企业条件确定税费。','https://gss.mof.gov.cn/gzdt/zhengcefabu/202507/t20250722_3968309.htm','海南'],
    ['H5','累计加工与排除情形','海关总署','2025 年第 158 号公告第五、十一条','保税累计需核联合备案和原始料件；仅换包装等微小加工及有关措施可能排除享惠。','https://cws.mofcom.gov.cn/swcjzc/art/2025/art_aed05e0d9ef34930ad1ccfaffb7baac5.html','海南'],
    ['S1','自由贸易区仓储税款触发条件','Singapore Customs','Depositing Goods in Free Trade Zones','符合条件的货物在区内仓储期间暂缓征收适用税款，区内消费或进入本地关境时另核。','https://www.customs.gov.sg/doing-business/import-operations/import-procedures/depositing-goods-in-free-trade-zones/','新加坡'],
    ['D1','自由区与本土市场之间的申报','Dubai Customs','Customer Guide §15，第 23 页','根据从自由区进入当地市场或再出口等实际方向核对申报及计税条件。','https://www.dubaicustoms.gov.ae/en/OpenData/Publications/Customer_Guide_Booklet_EN.pdf#page=23','迪拜'],
    ['D2','自由区与指定区税务口径','UAE Federal Tax Authority','TAXP010','当地自由区与增值税指定区需要分别核对；货物去向和用途会改变判断。','https://tax.gov.ae/en/content/free.zones.and.designated.zones.for.tax.purposes.taxp010.aspx','阿联酋']
  ].map(([id,title,agency,clause,summary,url,region])=>({id,title,agency,clause,summary,url,region,asOf}));
  const scenarios = sources.filter(s=>['H4','S1','D1'].includes(s.id)).map(s=>({...s,status:s.region==='海南'?'海南现行':'境外现行'}));
  const present = x => x !== undefined && x !== null && String(x).trim() !== '';
  const actualReference=x=>present(x) && !/^(?:无|无回执|尚无(?:回执)?|暂无(?:回执)?|不详|未知|没有|未取得|未提供|待核(?:实)?|待补(?:充)?|待提供|未收到|未出|none|null|n\/?a|[-—]+)$/i.test(String(x).trim());
  const purchaseOnly=x=>/^(?:海南|境内)?(?:采购)?(?:发票|采购凭证)$|(?:仅有|只有|仅凭|仅提供|只提供)(?:一张|本批)?(?:海南|境内)?(?:采购)?(?:凭证|发票)|(?:没有|缺少|未取得|暂无|尚无|尚未取得)(?:本批|自产)?认定码/.test(String(x||''));
  function scaled(value, precision) {
    if (!present(value)) return null;
    const raw = String(value).trim();
    if (!/^\d{1,13}(?:\.\d{1,8})?$/.test(raw)) return null;
    const [whole, frac=''] = raw.split('.');
    if (frac.slice(precision).replace(/0/g,'')) return null;
    return BigInt(whole + frac.slice(0,precision).padEnd(precision,'0'));
  }
  const money = x => scaled(x,2);
  const rate = x => scaled(x,6);
  const moneyOut = x => x===null ? null : Number(x)/100;
  const qout = (n,d) => Number(n)/Number(d);
  const ceil = (n,d) => (n+d-1n)/d;
  const rounded = (n,d) => (2n*n+d)/(2n*d);
  const known = a => a.every(x => x!==null);
  const sum = a => known(a) ? a.reduce((a,b)=>a+b,0n) : null;
  const minus = (a,b) => a===null || b===null ? null : a-b;
  const pos = n => n>0n ? n:0n;
  const pctUnit = 100000000n;
  function analyzeMaterials(order) {
    const rows = Array.isArray(order.materials)?order.materials:[];
    const issues=[], errors=[], imports=[], domestic=[], deductions=[], duties=[];
    const lines=[];
    for (const r of rows) {
      if(!r || typeof r!=='object'){
        errors.push('有一行料件格式无法识别，请重新录入。');
        continue;
      }
      const name=String(r.name || '料件').slice(0,160);
      const foreign=present(r.currency) && String(r.currency).toUpperCase()!=='CNY';
      let value=money(r.amount);
      if(foreign) {
        const original=money(r.originalAmount), exchange=scaled(r.exchangeRate,6);
        value=known([original,exchange]) && exchange>0n ? rounded(original*exchange,1000000n):null;
        if(value===null)errors.push(name+'：请提供原币金额及适用计征汇率。');
      }
      const line={name,kind:r.kind,amount:moneyOut(value),duty:null,deduction:0};
      lines.push(line);
      if(value===null) errors.push(name+'：请填写非负的料件金额，精确到分。');
      if(r.kind==='import') {
        imports.push(value);
        const taxRate=rate(r.rate);
        const base=present(r.dutyBase)?money(r.dutyBase):value;
        const duty=known([taxRate,base]) && !['specific','compound','unknown'].includes(r.dutyType)
          ? rounded(base*taxRate,pctUnit):null;
        line.duty=moneyOut(duty);
        duties.push(duty);
      } else if(r.kind==='domestic') {
        let net=value;
        if(present(r.vatRate)) {
          const vat=rate(r.vatRate);
          net=known([vat,value])?rounded(value*pctUnit,pctUnit+vat):null;
          if(vat===null)errors.push(name+'：含税换算税率无效。');
        }
        domestic.push(net);
        const claim=present(r.localAmount)?money(r.localAmount):0n;
        let allowed=0n;
        if(claim===null || (net!==null && claim>net)) {
          errors.push(name+'：自产扣除金额须在本行不含税采购金额以内。');
        } else if(claim>0n) {
          if(r.recognized===true && actualReference(r.batch) && actualReference(r.proof) && !purchaseOnly(r.proof)) allowed=claim;
          else issues.push(name+'：请核实该品项的认定码、本批凭证和采购价格。本次尚未扣除。');
        }
        line.net=moneyOut(net);
        line.deduction=moneyOut(allowed);
        deductions.push(allowed);
      } else {
        errors.push(name+'：需要注明进口或境内采购。');
      }
    }
    if(!imports.length)errors.push('请补录进口料件；确无进口料件可录入金额 0。');
    if(!domestic.length && order.noDomestic!==true)errors.push('请填写境内采购金额；确无境内采购可录入金额 0。');
    const imp=imports.length?sum(imports):null;
    const dom=domestic.length?sum(domestic):(order.noDomestic===true?0n:null);
    const deduct=sum(deductions);
    return {imp,dom,deduct,actual:sum([imp,dom]),base:errors.length?null:sum([imp,minus(dom,deduct)]),duty:imports.length?sum(duties):null,errors,issues,lines};
  }
  const reviewKeys={enterprise:'主体及鼓励类项目',filing:'企业、料件和产品备案',process:'实际加工工序',exclusions:'货物及贸易措施例外'};
  function checkDate(value) {
    if(!present(value))return 'missing';
    const date=String(value), parsed=new Date(date+'T00:00:00Z');
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10)!==date)return 'invalid';
    if(date<'2025-12-18')return 'historical';
    return date>asOf?'future':'current';
  }
  function calculateTax(order,m,sale) {
    const issues=[...m.errors,...m.issues];
    const checks=order.checks || {};
    const status=Object.keys(reviewKeys).map(k=>checks[k]);
    const date=order.businessDate || order.bizDate;
    const dateState=checkDate(date);
    const unsupportedDate=dateState==='historical';
    if(unsupportedDate)issues.push('本业务日期早于全岛封关，须另核当期试点规则。');
    if(sale===null)issues.push('请补充按规定确定的整批内销价格。');
    if(m.base===0n)issues.push('计入料件合计为零，无法计算比例。');
    const base=unsupportedDate?null:m.base;
    const eligible=base!==null && base>0n && sale!==null;
    const minSale=base===null || base===0n?null:ceil(base*13n,10n);
    const maxM=sale===null?null:sale*10n/13n;
    const policyDomestic=minus(m.dom,m.deduct);
    const pass=eligible?(sale*10n>=base*13n):null;
    const outstanding=Object.keys(reviewKeys).filter(k=>checks[k]!=='yes').map(k=>reviewKeys[k]);
    const conflicts=[], incompatible=[];
    if(m.imp===0n)incompatible.push('本批未计入具有计价基础的进口料件；免费供应的进口料件应另核价格');
    if(m.imp===null)outstanding.push('本批进口料件及其计价');
    if(checks.salesFlow!=='mainland'){
      if(['island','export'].includes(checks.salesFlow))incompatible.push('该销售流向不属于从海南进入内地');
      else outstanding.push('从海南销售进入内地的流向');
    }
    if(!['bonded','zero','mixedEligible'].includes(checks.importRegime)){
      if(checks.importRegime==='paid')incompatible.push('已缴清进口税的料件不能作为本项优惠的进口料件');
      else outstanding.push('逐批核实保税或零关税进口料件的监管状态');
    }
    if(dateState!=='current')outstanding.push({missing:'填写本批业务日期',invalid:'核对有效业务日期',historical:'按本批历史日期另核试点规则',future:'未来业务按申报日复核规则'}[dateState]);
    if(order.noDomestic===true && m.dom>0n)conflicts.push('已勾无境内料件，但料件行有境内采购金额');
    const sentences=[order.spec,order.constraint].filter(present).flatMap(x=>String(x).split(/[。！？；;\n]/)).filter(s=>!/(例如|示例|假如|假设|如果|是否|并非|不只|不仅|不是|除了)/.test(s));
    if(sentences.some(s=>/(?:仅(?:仅)?|只是|只做|只进行|只有|仅做|仅作|只负责|只)(?:做|进行|涉及|负责)?(?:简单)?(?:更换包装|换包装|重新包装|分装|贴标|去壳|简单研磨|简单切割)/.test(s)))conflicts.push('工艺说明写明仅有微小处理；请核对实际加工工序及主管部门认定');
    if(checks.importRegime!=='paid' && sentences.some(s=>/(?:全部|全是|均为|仅用|只有|全用)(?:已完税|已缴清进口税|完税进口)/.test(s)))conflicts.push('原文描述全部进口料件已完税，与享惠所需的监管状态不一致');
    if(order.receipt==='confirmed' && (incompatible.length || conflicts.length || pass===false || status.includes('no') || dateState!=='current'))conflicts.push('已记录回执，但本批数据或适用条件有冲突，请核对编号对应的货物、日期和申报信息');
    issues.push(...incompatible,...conflicts);
    outstanding.push(...incompatible,...conflicts);
    const result={
      rate:eligible?qout((sale-base)*100n,base):null,pass,
      rateBefore:eligible && m.actual!==null && m.actual>0n?qout((sale-m.actual)*100n,m.actual):null,
      materialTotal:moneyOut(base),actualMaterial:moneyOut(m.actual),importTotal:moneyOut(m.imp),
      domesticTotal:moneyOut(policyDomestic),domesticPurchased:moneyOut(m.dom),deducted:moneyOut(m.deduct),
      minSale:moneyOut(minSale),maxMaterial:moneyOut(maxM),
      gapSale:eligible?moneyOut(pos(minSale-sale)):null,gapCost:eligible?moneyOut(pos(base-maxM)):null,
      maxImport:eligible?moneyOut(maxM-policyDomestic):null,maxDomestic:eligible?moneyOut(maxM-m.imp):null,
      issues,lines:m.lines,ruleVersion,
      review:status.includes('no') || incompatible.length?'存在不符条件':outstanding.length?'条件待核实':'条件自述符合',
      receipt:{confirmed:actualReference(order.receiptProof || order.receiptNote)?'企业已提供确认回执':'自述已取得，待补回执',submitted:'已提交，待回执'}[order.receipt] || '未记录确认回执',
      receiptRecorded:order.receipt==='confirmed' && actualReference(order.receiptProof || order.receiptNote),
      outstanding,conflicts,incompatible,dateState,
      mathRate:m.base>0n && sale!==null?qout((sale-m.base)*100n,m.base):null
    };
    if(present(order.materialMin) && present(order.materialMax) && sale!==null) {
      const low=money(order.materialMin), high=money(order.materialMax);
      if(known([low,high]) && low>0n && low<=high && !unsupportedDate)result.rateRange=[qout((sale-high)*100n,high),qout((sale-low)*100n,low)];
    }
    return result;
  }
  function businessRoute(order,m,sale,tax) {
    const r=order.route || {};
    const orShared=(x,shared)=>present(x)?money(x):shared;
    const hRevenue=orShared(r.hRevenue,sale),baseRevenue=orShared(r.baseRevenue,sale);
    const hMat=orShared(r.hMaterial,m.actual),baseMat=orShared(r.baseMaterial,m.actual);
    const baseDuty=r.useRates===true?m.duty:money(r.baseDuty);
    let hDuty=money(r.hDuty);
    let dutyStatus='海南关税待核';
    const independent=r.hDutyBasis==='independent' && present(r.hDutyProof);
    if(hDuty!==null) dutyStatus=independent?'按本单另附税款依据':'采用录入的关税情景';
    if(hDuty===0n && !independent && (tax.pass===false || tax.review==='存在不符条件' || tax.conflicts.length || ['historical','invalid'].includes(tax.dateState))){
      hDuty=null;
      dutyStatus='本单不满足 T001，须核实海南应纳税额或提供其他适用依据';
    }
    if(!present(r.hDuty) && tax.pass && tax.review==='条件自述符合' && tax.receiptRecorded){
      hDuty=0n;dutyStatus='按企业提供的本批确认回执估算';
    }
    const pairs=[
      ['销售收入',hRevenue,baseRevenue,1n],
      ['实际料件成本',hMat,baseMat,-1n],
      ['进口关税',hDuty,baseDuty,-1n],
      ['加工成本',money(r.hProcessing),money(r.baseProcessing),-1n],
      ['物流成本',money(r.hLogistics),money(r.baseLogistics),-1n],
      ['其他实际承担成本及税费',money(r.hOther),money(r.baseOther),-1n]
    ];
    const missing=[],parts={},gaps=[];
    for(const [label,h,b,sign] of pairs){
      if(h===null)missing.push('海南：'+label);
      if(b===null)missing.push('基准：'+label);
      const diff=known([h,b])?(h-b)*sign:null;
      gaps.push(diff);
      parts[label]={hainan:moneyOut(h),baseline:moneyOut(b),difference:moneyOut(diff)};
    }
    const net=sum(gaps);
    const fixed=sum(gaps.filter((x,i)=>i!==4));
    const knownGaps=gaps.filter(x=>x!==null);
    const profit=index=>sum(pairs.map(p=>p[index]===null?null:p[index]*p[3]));
    const units=Number(order.quantity);
    const perUnit=(value)=>Number.isFinite(units)&&units>0&&value!==null?Number((moneyOut(value)/units).toFixed(2)):null;
    return {delta:moneyOut(net),perUnit:perUnit(net),knownDelta:knownGaps.length?moneyOut(sum(knownGaps)):null,
      hProfit:moneyOut(profit(1)),baseProfit:moneyOut(profit(2)),dutySaving:moneyOut(minus(baseDuty,hDuty)),
      assumedHainanDuty:present(r.hDuty),hDuty:moneyOut(hDuty),baseDuty:moneyOut(baseDuty),dutyStatus,parts,missing,
      breakEvenFreight:moneyOut(fixed),breakEvenHLogistics:moneyOut(sum([fixed,money(r.baseLogistics)]))};
  }
  function actionFor(order,route,tax) {
    const o=order.options || {};
    const result={title:'补齐关键报价',detail:'先确认相同数量、交货地点和成本承担方。',delta:null,perUnit:null,breakEven:null,maxCombinedFreight:null};
    if(o.consolidateAllowed===false) {
      result.title='维持分批交货';result.detail='合同或客户约束不允许合运，先按各批次分别询价。';return result;
    }
    if(o.consolidateAllowed===true){
      const sep=money(o.separateFreight),together=money(o.combinedFreight),pack=money(o.packaging),penalty=money(o.penalty);
      const available=minus(sep,sum([pack,penalty]));
      const maxPenalty=minus(sep,sum([together,pack]));
      result.maxCombinedFreight=moneyOut(available);
      result.breakEven=moneyOut(maxPenalty);
      const delta=minus(available,together);
      if(delta===null){
        result.title='先核实合运报价和履约条款';
        result.detail=available===null?'补齐分运、合运、额外包装和延期扣款。确实为零的费用请填 0。':'同等服务下合运报价低于 '+moneyOut(available)+' 元，才比原合同多赚。';
      } else{
        result.delta=moneyOut(delta);
        const qty=Number(order.quantity);
        if(qty>0 && Number.isFinite(qty))result.perUnit=Number((result.delta/qty).toFixed(2));
        result.title=delta>0n?'按已知条款合运更划算':delta<0n?'维持分批交货':'两种交货安排预计持平';
        result.detail='分运费减合运费、额外包装和延期扣款。合运相对分运的整单利润差为 '+result.delta+' 元。';
      }
      return result;
    }
    if(route.delta!==null){
      result.title=route.delta>0?'海南路线预计收益更高':route.delta<0?'保留基准路线更划算':'两条路线预计持平';
      result.detail='比较同一笔业务的收入与实际承担费用，已录入的条件变化后需重新核算。';
      result.delta=route.delta;result.perUnit=route.perUnit;result.breakEven=route.breakEvenFreight;
    } else if(tax.pass===false && tax.gapSale!==null){
      result.title='核对可谈判的售价或料件成本';result.detail='若只调售价，距门槛差 '+tax.gapSale+' 元；若只调料件，需至少降 '+tax.gapCost+' 元。两种办法分别测算。';
    } else if(route.missing.length){
      result.detail='本单尚缺：'+route.missing.slice(0,3).join('、')+'。向实际承担该费用的一方索取报价。';
    }
    return result;
  }
  function calculate(order={}) {
    if(!order || typeof order!=='object')order={};
    const rows=Array.isArray(order.materials)?order.materials:[];
    const sale=money(order.sale), single=analyzeMaterials(order);
    const chain=order.cumulative || {};
    let material=single;
    if(chain.enabled===true) {
      const downstream=rows.filter(row=>row && row.transfer!==true);
      const upstream=Array.isArray(chain.materials)?chain.materials:[];
      material=analyzeMaterials({...order,materials:[...downstream,...upstream]});
      if(!upstream.length){
        material.base=null;
        material.errors.push('请补充上游各备案企业计入的原始料件；中间品转移价不能代替原始投入。');
      }
    }
    const tax=calculateTax(order,material,sale);
    tax.mode=chain.enabled===true?'保税累计':'单厂';
    if(chain.enabled===true && !(chain.eligible===true && present(chain.jointFiling) && present(chain.carryCode))){
      tax.issues.push('累计测算待核对适用范围、联合备案及上游累计码。');
      tax.conditionalRate=tax.rate;
      tax.conditionalPass=tax.pass;
      for(const field of ['rate','pass','minSale','maxImport','maxDomestic','gapSale','gapCost'])tax[field]=null;
      if(tax.review!=='存在不符条件')tax.review='条件待核实';
    }
    // Group regulatory inputs and the downstream company's purchase price can differ.
    const groupCost=order.route && order.route.groupCostBasis===true;
    const transferRecorded=rows.some(row=>row && row.transfer===true);
    const ledger=chain.enabled!==true || groupCost?material:
      {...single,actual:transferRecorded?single.actual:null,duty:null};
    const route=businessRoute(order,ledger,sale,tax);
    return {tax,route,action:actionFor(order,route,tax),ruleVersion};
  }
  function future(args={}) {
    const principal=money(args.principal),annual=rate(args.annualRate),days=scaled(args.days,0),extra=money(args.extraCost);
    const gross=known([principal,annual,days])?rounded(principal*annual*days,pctUnit*365n):null;
    return {financing:moneyOut(gross),net:moneyOut(minus(gross,extra)),status:'海南研究假设',ruleVersion};
  }
  function selfTest(){
    const cases=[
      ['P1',356000,0,500000,40.45,true],['P2',356000,0,462800,30,true],['P3',356000,0,462700,29.97,false],
      ['P4',356000,50000,500000,23.15,false],['V1',800000,120000,1250000,35.87,true],
      ['V2',600000,80000,850000,25,false],['V3',400000,20000,600000,42.86,true],
      ['V4',500000,200000,800000,33.33,true],['V5',450000,113000,700000,27.27,false]
    ];
    return cases.map(([id,i,d,s,expected,pass])=>{
      const domestic={kind:'domestic',amount:d};
      if(id==='V4')Object.assign(domestic,{localAmount:100000,recognized:true,batch:'示例批次',proof:'模拟认定材料'});
      if(id==='V5')domestic.vatRate=13;
      const t=calculate({sale:s,materials:[{kind:'import',amount:i},domestic]}).tax;
      const actual=Number(t.rate.toFixed(2));
      return {id,expected,actual,passed:actual===expected && t.pass===pass};
    });
  }
  return {calculate,future,sources,scenarios,selfTest,ruleVersion,asOf};
});
