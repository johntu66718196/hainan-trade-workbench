/* Hainan workbench, rule snapshot 2026-12-04. Monetary inputs are RMB per order. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.HainanCalc = api;
})(typeof globalThis === 'undefined' ? this : globalThis, function () {
  'use strict';
  const asOf = '2026-12-04';
  const ruleVersion = 'HN-158/2026-12-04.4';
  let runtimeEvidence=null;
  let now=()=>Date.now();
  const today=()=>new Date(now()+8*3600000).toISOString().slice(0,10);
  const fresh=stamp=>{const t=Date.parse(stamp),age=now()-t;return Number.isFinite(t)&&age>=0&&age<86400000;};
  function setRuleEvidence(evidence){runtimeEvidence=evidence&&typeof evidence==='object'?{...evidence}:null;}
  function setClock(clock){now=typeof clock==='function'?clock:()=>Date.now();}
  function policyEvidence(){
    if(!runtimeEvidence)return {status:'snapshot',detail:'仅按本版规则快照回顾；需取得当前原件核验结果后再作正式报价。'};
    const {status,checkedAt,detail}=runtimeEvidence;
    if(status==='verified'&&fresh(checkedAt))return {status,checkedAt,detail:detail||'本轮已核对核心原件。'};
    return {status:status==='changed'?'changed':'unverified',checkedAt,detail:status==='verified'?'核心原件上次核验已过期或缺少可核时间，请重新查询。':detail||'核心原件或修订线索尚待核实。'};
  }
  const processingRuleUrl = 'https://www.gov.cn/gongbao/2025/issue_12226/202508/content_7036967.html';
  const sources = [
    ['H1','加工增值免关税政策','海关总署','2025 年第 158 号公告第二至四条','核对企业、料件、内销价和计价口径，达到 30% 时再核其他条件。',processingRuleUrl,'海南'],
    ['H2','海南自产货物逐批认定','海南省人民政府办公厅','琼府办〔2025〕34 号第十七、十八条','按认定货物逐批匹配生产批号、数量、采购价格及认定码。','https://www.tid.gov.hk/en/tradecircular/files/2025/ci6442025a.pdf#page=4','海南'],
    ['H3','海关确认编号与计征汇率','海口海关','关于实施第 158 号公告有关要求的公告第二部分','进入内地前申报。内销申报日计征汇率变化须重新核算，原确认编号复用须另核条件。','https://www.tid.gov.hk/en/tradecircular/files/2025/ci8232025a.pdf#page=2','海南'],
    ['H4','一线、二线与岛内流转','财政部、海关总署、税务总局','财关税〔2025〕12 号','按进入内地的环节、货物监管方式及企业条件确定税费。','https://gss.mof.gov.cn/gzdt/zhengcefabu/202507/t20250722_3968309.htm','海南'],
    ['H5','累计加工与排除情形','海关总署','2025 年第 158 号公告第五、十一条','保税累计需核联合备案和原始料件；仅换包装等微小加工及有关措施可能排除享惠。',processingRuleUrl,'海南'],
    ['H6','海南加工货物岛内销售','海南省财政厅、省发展改革委、省商务厅','琼财税〔2026〕986号第二项','2026年11月2日起，鼓励类企业生产的含进口料件货物，在海南加工增值达到30%后岛内销售的，参照二线加工增值文件要求。','https://www.hainan.gov.cn/hainan/0101/202611/926377e2319c47eb8ff62e034689d5a0.shtml','海南'],
    ['S1','自由贸易区仓储税款触发条件','Singapore Customs','Depositing Goods in Free Trade Zones','符合条件的货物在区内仓储期间暂缓征收适用税款，区内消费或进入本地关境时另核。','https://www.customs.gov.sg/doing-business/import-operations/import-procedures/depositing-goods-in-free-trade-zones/','新加坡'],
    ['D1','自由区与本土市场之间的申报','Dubai Customs','Customer Guide §15，第 23 页','根据从自由区进入当地市场或再出口等实际方向核对申报及计税条件。','https://www.dubaicustoms.gov.ae/en/OpenData/Publications/Customer_Guide_Booklet_EN.pdf#page=23','迪拜'],
    ['D2','自由区与指定区税务口径','UAE Federal Tax Authority','TAXP010','当地自由区与增值税指定区需要分别核对；货物去向和用途会改变判断。','https://tax.gov.ae/en/content/free.zones.and.designated.zones.for.tax.purposes.taxp010.aspx','阿联酋']
  ].map(([id,title,agency,clause,summary,url,region])=>({id,title,agency,clause,summary,url,region,asOf}));
  const scenarios = sources.filter(s=>['H4','S1','D1'].includes(s.id)).map(s=>({...s,status:s.region==='海南'?'海南现行':'境外现行'}));
  const present = x => x !== undefined && x !== null && String(x).trim() !== '';
  const actualReference=x=>present(x) && !/^(?:无|无回执|尚无(?:回执)?|暂无(?:回执)?|不详|未知|没有|未取得|未提供|待核(?:实)?|待补(?:充)?|待提供|未收到|未出|none|null|n\/?a|[-—]+)$/i.test(String(x).trim());
  // 仅表示本单记录了排除及凭证，不核验凭证的真伪、期间或适用范围。
  const hasExclusionReference=measures=>measures?.additional==='excluded' && actualReference(measures.additionalProof);
  // 第十一条要求所有适用的加征措施均获排除。订单、导入文件和回执栏只承载自述。
  function exclusionReview(order){
    const m=order?.measures||{};
    if(m.additional!=='excluded')return {state:'none',pending:false,recorded:false,detail:''};
    const recorded=hasExclusionReference(m);
    const rows=Array.isArray(m.exclusionItems)?Array.from(m.exclusionItems):[];
    const date=order.businessDate||order.bizDate;
    const text=v=>typeof v==='string'&&actualReference(v);
    const valid=d=>typeof d==='string'&&!['invalid','missing'].includes(checkDate(d));
    const gaps=[];
    if(m.exclusionScope!=='all')gaps.push(m.exclusionScope==='partial'?'仅部分排除':'全部适用措施是否都获排除待查');
    // 文字只可提示自述存在矛盾，不能据此认定排除成立。保留原文及逐项核对记录。
    const unresolved=v=>/(?:仅|只有|只获|仅获)(?:有)?(?:部分|一项)(?:加征(?:关税)?(?:措施)?)?(?:获|获得)?排除|(?:其他|其余|剩余)(?:加征|关税|措施|情况|仍|尚)*(?:未知|不明|不清楚|待核|未核|未排除|未获排除|适用)|非真实凭证/.test(String(v||'').replace(/\s/g,''));
    if(m.exclusionScope==='all'&&(unresolved(m.additionalProof)||rows.some(row=>unresolved(row?.reference))))
      gaps.push('凭证说明仍有未核或部分排除的表述，请核对“全部获准”的自述');
    if(!recorded)gaps.push('本批凭证待补');
    if(!valid(date))gaps.push('本批业务日期待补');
    if(!rows.some(hasExclusionItem))gaps.push('需逐项记录适用措施');
    rows.forEach((row,i)=>{
      if(!hasExclusionItem(row))return;
      const label='第'+(i+1)+'项';
      if(!text(row?.notice)||!text(row?.goods)||!text(row?.reference))gaps.push(label+'需补措施、商品或凭证');
      if(!valid(row?.from)||!valid(row?.to)||row.from>row.to)gaps.push(label+'需核有效期间');
      else if(valid(date)&&(date<row.from||date>row.to))gaps.push(label+'未覆盖本批业务日期');
      if(row?.matched!==true||row.stamp!==exclusionStamp(order,row))gaps.push(label+'与本批的匹配待自核');
    });
    return {state:gaps.length?'incomplete':'self',pending:true,recorded,
      detail:(gaps.length?gaps.slice(0,2).join('，'):'企业已自述逐项匹配')+'。本机未取得官方个案核验结果，仍须核对全部加征措施及匹配本批的证明。'};
  }
  function hasExclusionItem(row){
    return ['notice','goods','reference','from','to'].some(key=>present(row?.[key]));
  }
  function exclusionStamp(order,row){
    const m=order.measures||{};
    return JSON.stringify([evidenceStamp(order),m.additionalProof,m.exclusionScope,row.notice,row.goods,row.from,row.to,row.reference]);
  }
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
  // 先核对完整说明里的失效或缺失声明，不能用逗号另一边的普通备注抵消。
  function usableClaim(value){
    if(typeof value!=='string'&&!(typeof value==='number'&&Number.isSafeInteger(value)))return false;
    let v=String(value).normalize('NFKC').replace(/\s+/g,'');
    if(!actualReference(v)||!/[a-z0-9\p{Script=Han}]/iu.test(v))return false;
    // 仅缺纸本和缺失认定凭证分开。保留原文，电子件仍只是企业自核。
    if(/电子(?:版)?(?:认定凭证|认定码|自产认定凭证)/.test(v)){
      v=v.replace(/尚?未(?:能)?(?:取得|提供)纸质(?:原件|凭证|件)|纸质(?:件|原件|凭证)(?:尚?未(?:能)?(?:取得|提供)|待补)/g,'');
    }
    const invalid=/占位|placeholder|撤回|撤销|注销|失效|无效|作废|过期|待(?:后)?补|待提供|待取得|未(?:能)?(?:获得|获|取得|拿到|收到|提供|认定|核发|办妥)|[不未](?:予|能|可)?扣除/i;
    const missing=/(?:无|没有|缺少|尚缺|未有|非|并非|不是)(?:任何|有效|本批|自产|生产|对应|实际|真实)*(?:批号|批次|认定码|认定材料|(?:认定)?凭[证据])|(?:批号|批次|认定码|凭证)(?:暂无|缺失|未知|没有|待核|不详)/;
    return !invalid.test(v)&&!missing.test(v);
  }
  // 名录检索和本批凭证分开记录。一次未命中不能替代凭证，也不能否定另行提供的凭证。
  function batchEvidence(value){
    if(!usableClaim(value))return false;
    const missing=/(?:查无|查不到|未(?:能)?查(?:询)?到|未(?:匹配|找到|检索到)|没有(?:查到|找到|查询到)|无匹配|无结果|未收录|未列入|不在名录|无(?:有效)?认定码|认定码(?:缺失|失效|无效))/;
    return String(value??'').split(/[，,。；;\n]/).some(text=>{
      const item=text.trim();
      return actualReference(item)&&!purchaseOnly(item)&&!missing.test(item)&&!/[不未](?:予|能|可)?扣除/.test(item)&&
        !/^(?:仅有|只有|仅凭|有)?(?:一张)?(?:采购|海南采购)?(?:发票|采购凭证)$|^(?:仅有|只有|仅凭)?(?:名录|名单|平台)(?:已?(?:匹配|命中|查到|收录)|记录|未查|未查询)$|^(?:名录)?查到对应企业和品项$/.test(item);
    });
  }
  // 核对只绑定这家企业、本批采购及凭证。售价和无关料件变化不影响本行。
  function domesticStamp(order,row){
    const text=v=>String(v??'').trim();
    const number=(v,parse=money)=>String(parse(v)??text(v));
    const currency=text(row.currency).toUpperCase()||'CNY';
    const basis=row.taxBasis??(present(row.vatRate)?'gross':'net');
    return JSON.stringify([text(order.id),text(order.company),text(order.businessDate||order.bizDate),
      row.kind,text(row.name),text(row.origin),text(row.hs),currency,number(row.amount),
      currency==='CNY'?null:[number(row.originalAmount),number(row.exchangeRate,rate)],
      basis,basis==='gross'?number(row.vatRate,rate):'',number(row.localAmount),
      row.registryStatus||'unknown',text(row.batch),text(row.proof)]);
  }
  function domesticValue(row,value,order){
    const legacy=!Object.hasOwn(row,'taxBasis');
    const basis=legacy?(present(row.vatRate)?'gross':'net'):row.taxBasis;
    const errors={};
    let net=value;
    if(!['net','gross'].includes(basis)){
      errors.taxBasis='请选择采购金额是否含国内增值税。口径待核，暂不计算比例。';
      net=null;
    }else if(basis==='gross'){
      const vat=rate(row.vatRate);
      if(vat===null||(!legacy&&vat>pctUnit)){
        errors.vatRate='含税金额须填写发票增值税率（0 至 100%）。税率待核，暂不计算比例。';
        net=null;
      }else if(value!==null)net=rounded(value*pctUnit,pctUnit+vat);
    }
    const claim=present(row.localAmount)?money(row.localAmount):0n;
    // 老记录沿用原勾选；首次改变核对依据时由专业台撤销旧勾选。
    const changed=!!row.recognitionStamp&&row.recognitionStamp!==domesticStamp(order,row);
    const recognized=row.recognized===true&&!changed;
    let allowed=0n,notice='';
    if(claim===null)errors.localAmount='自产扣除金额须为非负数，精确到分。';
    else if(net!==null&&claim>net)errors.localAmount='自产扣除金额不能超过本行不含税采购额。请核对金额或拆分对应批次。';
    else if(net!==null&&claim>0n){
      if(recognized&&usableClaim(row.batch)&&batchEvidence(row.proof))allowed=claim;
      else if(changed)notice='本批采购或凭证信息已变，暂不扣除。请重新核对品项、批号、认定码和金额后勾选。';
      else if(recognized)notice='已勾选企业自核，批号或凭证仍缺少有效记录。本次尚未扣除。请核对生产批号、认定码与本批有效凭证。';
      else notice='请核实该品项的认定码、本批凭证和采购价格并勾选自核。本次尚未扣除。';
    }
    return {net,allowed,detail:{basis,legacy,recognized,changed,net:moneyOut(net),deduction:moneyOut(allowed),
      counted:moneyOut(minus(net,allowed)),errors,notice}};
  }
  function domesticLine(row,order={}){
    return analyzeMaterials({...order,materials:[row]}).lines[0];
  }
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
        let duty=known([taxRate,base]) && !['specific','compound','unknown'].includes(r.dutyType)
          ? rounded(base*taxRate,pctUnit):null;
        // The voyage can group separately rated items into one confirmed import amount.
        // Reconcile the detail to this line after any edit in the professional desk.
        if(r.voyageAggregate==='import'&&Array.isArray(r.voyageDutyRows)&&!present(r.rate)){
          const parts=r.voyageDutyRows.map(item=>({base:money(item.amount),rate:rate(item.rate),named:present(item.name)}));
          const complete=parts.length>0&&parts.every(p=>p.named&&known([p.base,p.rate]));
          duty=complete&&sum(parts.map(p=>p.base))===base&&!['specific','compound','unknown'].includes(r.dutyType)
            ?sum(parts.map(p=>rounded(p.base*p.rate,pctUnit))):null;
        }
        line.duty=moneyOut(duty);
        duties.push(duty);
      } else if(r.kind==='domestic') {
        const {net,allowed,detail}=domesticValue(r,value,order);
        domestic.push(net);
        for(const text of Object.values(detail.errors))errors.push(name+'：'+text);
        if(detail.notice)issues.push(name+'：'+detail.notice);
        Object.assign(line,detail);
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
    const allClassified=imports.length+domestic.length===rows.length;
    return {imp,dom,deduct,actual:allClassified?sum([imp,dom]):null,base:errors.length?null:sum([imp,minus(dom,deduct)]),duty:allClassified && imports.length?sum(duties):null,errors,issues,lines};
  }
  const reviewKeys={enterprise:'主体及鼓励类项目',filing:'企业、料件和产品备案',process:'实际加工工序',exclusions:'货物及贸易措施例外'};
  function checkDate(value) {
    if(!present(value))return 'missing';
    const date=String(value), parsed=new Date(date+'T00:00:00Z');
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10)!==date)return 'invalid';
    if(date<'2025-12-18')return 'historical';
    return date>today()?'future':'current';
  }
  function islandPolicy(value) {
    const dateState=checkDate(value), effectiveDate='2026-11-02';
    const state=['invalid','missing'].includes(dateState)?'undated':value<effectiveDate?'prior':'inForce';
    const detail={
      undated:'请补充有效的岛内销售日期，以确定能否参照琼财税〔2026〕986号。',
      prior:'本次岛内销售早于2026年11月2日，请按交易当时有效的岛内流转及税收规定另核。',
      inForce:'本次岛内销售可按琼财税〔2026〕986号参照核对加工增值条件。请核对生产企业、含进口料件、30%门槛及本笔岛内交易的税款依据。'
    }[state];
    return {state,effectiveDate,detail,sourceId:'H6'};
  }
  const measures={
    quota:{title:'关税配额管理',match:/关税配额(?:管理)?|配额管理/},
    remedy:{title:'贸易救济措施',match:/贸易救济(?:措施)?|反倾销(?:措施|税)?|反补贴(?:措施|税)?|保障措施/},
    suspension:{title:'中止关税减让义务',match:/中止(?:履行)?(?:关税)?减让(?:义务)?/},
    additional:{title:'加征关税措施',match:/加征(?:进口)?关税|加征税(?:款|率)?措施|报复性关税/}
  };
  const measureApplies=value=>['applies','yes','hit'].includes(value);
  const favorableMeasure=(order,code)=>order?.checks?.exclusions==='yes'||['clear','excluded'].includes(order?.measures?.[code]);
  // 供主流程和路线读取本单明确勾选的适用项。凭证或业务描述中的词语不等于勾选记录。
  function explicitMeasureReview(order){
    const applied=Object.keys(measures).filter(code=>measureApplies(order?.measures?.[code]));
    return {labels:applied.map(code=>measures[code].title),conflict:applied.some(code=>favorableMeasure(order,code))};
  }
  const claimLabels={process:'仅有微小加工处理',flow:'本批实际销售流向',paid:'进口料件本批已缴清进口税',filing:'企业、料件、产品或工艺备案未完成',enterprise:'企业主体或鼓励类项目条件未满足',receipt:'本批尚未获得可核对的确认编号'};
  function quotaFlag(r,order){
    const lookup=r?.quotaLookup;if(!lookup)return null;
    if(!['listed','unlisted'].includes(lookup.status))return {state:'stale',quote:'本行已发起年度配额核对，但查验失败、未覆盖该年度或缺少有效结果。请重新核对官方附件。'};
    const hs=String(r.hs||'').trim(),date=String(order.businessDate||order.bizDate||''),code=String(lookup.hs||'').trim();
    const from=String(lookup.validFrom||''),until=String(lookup.validTo||lookup.validUntil||'');
    const link=typeof lookup.source==='string'?lookup.source:lookup.source?.url||lookup.sourceUrl||lookup.url;
    let official=false;try{const u=new URL(link);official=u.protocol==='https:'&&!u.username&&!u.password&&/(?:^|\.)gov\.(?:cn|hk)$/.test(u.hostname);}catch{}
    const year=String(lookup.effectiveYear||lookup.year||2026);
    const stale=!official||!/^\d{8}(?:\d{2})?$/.test(hs)||hs!==code||!date||lookup.date!==date||date.slice(0,4)!==year||checkDate(date)==='invalid'||!fresh(lookup.checkedAt)||lookup.expired===true||(from&&date<from)||(until&&date>until);
    if(stale)return {state:'stale',quote:'原配额核对记录与当前税号、业务日期、来源或有效期不匹配；请重新查表'};
    if(lookup.status==='listed')return {state:'listMatch',quote:'料件 '+(r.name||hs)+'（'+hs+'）在 '+year+' 年度配额附件有匹配，尚须核实商品归类、具体品名与当期适用范围'};
    return null;
  }
  const actualEvidenceOrder=Symbol('actual evidence basis');
  function bindEvidenceBasis(projected,actual){
    if(projected&&actual&&projected!==actual)Object.defineProperty(projected,actualEvidenceOrder,{value:actual,configurable:true});
    return projected;
  }
  function evidenceStamp(order,hit){
    const o=order?.[actualEvidenceOrder]||order||{},text=v=>String(v??'').trim();
    const rows=Array.isArray(o.materials)?o.materials:[];
    const origins=o.orderDraft?.originFacts||o.originFacts||[];
    const goods=rows.map(r=>[r?.kind,r?.name,r?.hs,r?.origin].map(text)).sort();
    const facts=Array.isArray(origins)?origins.map(r=>[text(r?.goods),text(r?.country)]).sort():[];
    return JSON.stringify([text(o.id),text(o.company),text(o.product),text(o.spec),text(o.destination),text(o.businessDate||o.bizDate),goods,facts,
      ...['key','goods','origin','businessDate','effectiveFrom','effectiveTo','sourceUrl','sourceDigest'].map(k=>text(hit?.[k]))]);
  }
  function isEvidenceResolved(order,hit){
    const o=order?.[actualEvidenceOrder]||order,r=hit?.resolution;
    if(!r||!o?.id||o.id!==r.orderId||r.confirmed!==true||!hit?.sourceDigest||r.stamp!==evidenceStamp(o,hit))return false;
    const goodText=v=>typeof v==='string'&&actualReference(v)&&v.trim().length>=2;
    const hs=String(r.hs||'').trim(),t=Date.parse(r.at);
    if(!Number.isFinite(t)||t>now()+30000||!/^\d{8}(?:\d{2})?$/.test(hs)||!goodText(r.origin)||!goodText(r.proof)||!goodText(r.note))return false;
    if(!fresh(hit.checkedAt)||(hit.businessDate&&hit.businessDate!==(o.businessDate||o.bizDate)))return false;
    let official;try{const u=new URL(hit.sourceUrl);official=u.protocol==='https:'&&!u.username&&!u.password&&/(?:^|\.)gov\.(cn|hk)$/.test(u.hostname);}catch{return false;}
    if(!official)return false;
    const lines=(Array.isArray(o.materials)?o.materials:[]).filter(m=>m?.name===hit.goods);
    if(lines.length && lines.every(m=>(m.hs&&String(m.hs).trim()!==hs)||(m.origin&&m.origin!==r.origin)))return false;
    return true;
  }
  function noticeRisks(order){
    const o=order?.[actualEvidenceOrder]||order,draft=o?.orderDraft,records=draft?.evidenceConflicts;
    if(!Array.isArray(records)||!draft||!o?.id||draft.orderId&&draft.orderId!==o.id)return [];
    return records.filter(h=>h&&Object.hasOwn(measures,h.key)&&!isEvidenceResolved(o,h)).map(h=>{
      const current=(!h.businessDate||h.businessDate===(o.businessDate||o.bizDate))&&fresh(h.checkedAt);
      const what=[h.goods,h.origin,h.title].filter(Boolean).join(' · ');
      return {code:h.key,field:'orderDraft.evidenceConflicts',state:current?'noticeMatch':'verify',
        quote:what+(current?'。公开公告与本票存在适用线索，须核对商品、原产地及有效范围。':'。原公告需按本批资料和日期重新核对。')};
    });
  }
  function statements(order,extra=[]){
    const texts=['spec','constraint','destination','question','publicSpec','publicQuestion','receiptProof','receiptNote'].map(field=>[field,order[field]]);
    for(const [i,r] of (Array.isArray(order.materials)?order.materials:[]).entries())if(r){
      for(const k of ['name','proof','regimeNote'])texts.push(['materials.'+i+'.'+k,r[k]]);
    }
    texts.push(...extra);
    const result=[];
    for(const [field,text] of texts){
      if(typeof text!=='string')continue;
      for(const sentence of text.split(/[。；;\n]/)){
        let hypothetical=false;
        const clauses=sentence.split(/[，,]|(?:但是|然而|但(?=本|实际|已|涉及|适用))/);
        for(const raw of clauses){
          // A question about relief can follow a stated fact without a comma.
          // Keep the stated premise; a question about the measure itself is still unanswered.
          const q=raw.trim().replace(/(?:是否(?:还)?(?:能|可以)|(?:还)?(?:能不能|能否|可不可以)|还(?:能|可以))(?:够)?(?:享受|申请|办理|适用)?(?:本项|加工增值)?(?:免(?:进口)?关税|免税|免征进口关税|优惠)(?:政策|待遇)?(?:吗|么|呢)?[?？]?$/,'').trim();
          if(/^(?:实际(?:上)?|经核实|经核对|本批实际|本票实际)/.test(q))hypothetical=false;
          if(/(?:假设|假如|如果|例如|举例|比如|倘若|假若|若本|示例|假定|即使|要是|一旦)/.test(q))hypothetical=true;
          if(!q||hypothetical||/[?？]|(?:吗|么|呢)$|(?:是否|会不会|能否|待核|待确认|尚待|需要核实|需排查|需核对|要核对|请确认|尚不清楚|不确定|可能|建议核实|据说|听说|上批|上一票|其他企业|并非仅|不只是|不仅仅|不仅是|不是只|并非只)/.test(q))continue;
          result.push({field,quote:q,sentence});
        }
      }
    }
    return result;
  }
  function narrativeRisks(order,extra=[]){
    const found=[], seen=new Set(),checks=order.checks||{},measureValues=order.measures||{};
    function add(code,statement,state='stated',label=measures[code]?.title||claimLabels[code]){
      const key=code+'|'+state+'|'+statement.field+'|'+statement.quote;
      if(seen.has(key))return;seen.add(key);
      found.push({code,field:statement.field,quote:statement.quote,state,label});
    }
    for(const risk of noticeRisks(order))add(risk.code,risk,risk.state);
    for(const [code,m] of Object.entries(measures)){
      const v=measureValues[code];
      if(measureApplies(v))add(code,{field:'measures.'+code,quote:'已标识本批适用'+m.title});
      if(v==='excluded'){
        const review=exclusionReview(order);
        if(code!=='additional'||review.pending)add(code,{field:'measures.'+code,quote:code==='additional'?review.detail:'其他贸易措施不能套用加征排除，请核实本批适用范围。'},'verify');
      }
    }
    for(const [i,row] of (Array.isArray(order.materials)?order.materials:[]).entries()){
      const flag=quotaFlag(row,order);if(flag)add('quota',{field:'materials.'+i+'.quotaLookup',quote:flag.quote},flag.state);
    }
    for(const s of statements(order,extra)){
      const q=s.quote;
      for(const [code,m] of Object.entries(measures)){
        const matched=m.match.exec(q);if(!matched)continue;
        const before=q.slice(0,matched.index),after=q.slice(matched.index+matched[0].length);
        if(/(?:不能|无法|尚难|难以)排除|尚未排查|未经核对/.test(q)){add(code,s,'verify');continue;}
        if(code==='additional'&&measureValues.additional==='excluded'&&/(?:未(?:能)?|没有|尚无|缺少)(?:取得|获得|获准|获)?[^，。；]{0,12}排除(?:凭证|证明|依据|文号)?/.test(q)){add(code,s,'verify');continue;}
        if(/(?:不涉及|未涉及|没有涉及|不适用|未命中|不属于|未实施|未实行|无须|未发现|无需|不必|不需|不用|不应|不须|未被要求|免于缴|免缴|并非|不受|不征收|不实施|不在|已经排除涉及)[^，；。]{0,35}$/.test(before)||/(?:均|全部)(?:未命中|不适用|不涉及|未实施)$/.test(q)||
          /^(?:等措施|措施|管理|情形|税)?(?:均|全部|本批)?(?:已确认)?(?:不适用|不涉及|未命中|已经取消|已取消|已终止|未实施)/.test(after))continue;
        const rateText=after.match(/^\s*(?:(?:税率|率)(?:为|是|按|约为)?|(?:按|为))?\s*([0-9]+(?:\.[0-9]+)?)\s*[%％]/);
        const positiveRate=rateText&&Number(rateText[1])>0;
        const payment=/(?:需要|须要|必须|应当|已经|要|应|须|需|已)(?:补)?缴(?:纳)?\s*$/.test(before);
        if(!positiveRate&&!payment&&!/(适用|实施|涉及|命中|属于|实行|受限于|受到|征收|执行|落入|列入|正在|已有|受.{1,15}约束)/.test(q))continue;
        if(code==='additional'){
          const excluded=/加征(?:进口)?关税(?:措施)?(?:均|已全部|全部|均已)?(?:已)?(?:获得|获准|取得)排除|(?:全部|所有|均).*加征.*(?:获准|获得|取得)排除|(?:加征[^，,。]{0,20})[，,](?:本批)?(?:全部|均)(?:已)?(?:获准|获得|取得)排除/.test(s.sentence);
          if(excluded){add(code,s,'verify');continue;}
        }
        add(code,s);
      }
      if(!/(?:不只|不止|不仅|并非|并不|不是|并未|没有只|没有仅|除了|除.*之外)/.test(q)&&/(?:仅(?:仅)?(?:为|经(?:过)?|做|作|进行(?:了)?|包含|涉及|负责)?|只是|只(?:做|进行(?:了)?|有|负责|经过)?)(?:简单)?(?:掺混|掺水|稀释|粘贴标签|贴标|更换(?:外)?包装|换包装|重新包装|分装|分拆|组合包装|削尖|去壳|简单研磨|简单切割)/.test(q))add('process',s);
      // 同句可引用两处相反单证。前半句的“未办结”不能抹掉后一处已办结的记录。
      if(q.split(/但(?:是)?|然而|不过|而报关单/).some(part=>
        !/(?:并非|并不|不是|不属于|未全部|不全)/.test(part)&&
        /(?:全(?:部|是|用)|均|仅用|只有).{0,13}(?:已(?:经)?完税(?!价)|已(?:经)?缴清(?:全部)?进口税|(?:已(?:经)?|均|都)办结进口税收缴纳)|(?:全部|均)办结进口税收缴纳|(?:本批|本票|本单)(?:的)?进口(?:料件|材料|原料).{0,5}(?:已完税(?!价)|已缴清进口税)/.test(part)
      ))add('paid',s);
      else {
        // 单行税率依据可以与监管方式冲突，但不能推断其他行已经完税。
        const line=/^materials\.(\d+)\.(?:proof|regimeNote)$/.exec(s.field);
        if(line&&order.materials?.[line[1]]?.kind==='import'&&
           /^(?:(?:该|此|本)(?:行|项|笔|料件))?已(?:经)?(?:完税|缴清(?:全部)?进口税|办结进口税收缴纳手续)$/.test(q))
          add('paid',s,'verify','第'+(Number(line[1])+1)+'行进口料件完税状态待核');
      }
      if(!/(?:不在|并非|不是|不会|没有|不再|不做|不直接|不出口|不进行|不销往)/.test(q)){
        if(/(?:本批|本单|本票|这批|本次|实际|仅|只).{0,14}(?:从海南(?:直接)?出口|直接出口(?:境外|海外|至|到)?)/.test(q))add('flow',s);
        else if(checks.salesFlow!=='island'&&/(?:本批|本单|本票|这批|本次|实际|仅|只).{0,14}(?:在海南|在)?岛内(?:销(?:售|往)|交付|流转)/.test(q))add('flow',s,'verify');
      }
      if(!/(?:尚未发现|不能认定|并非|不是|不是说)/.test(q)&&/(?:未|没有|尚未|还没|未能)(?:办理|办妥|办好|办完|完成|取得|通过)?(?:企业|本批|产品|料件|成品|工艺|加工增值|及|、|和|的){0,15}备案|(?:企业|成品|产品|料件|工艺|加工增值)备案(?:尚未|未|还没)(?:办妥|通过|完成|批准)/.test(q))add('filing',s);
      if(!/(?:并非|不是)(?:不具备|不具有|没有|未在|不属于)/.test(q)&&/(?:不具备|没有|非|不具有)(?:独立)?法人资格|未在海南(?:登记|注册)|(?:不属于|不在|未列入)(?:海南)?(?:自贸港)?鼓励类(?:产业|项目|目录)/.test(q))add('enterprise',s);
      if(/(?:尚未|未|没有|尚无|未能)(?:取得|收到|获得|核到)?(?:本批|本单|海关|加工增值|内销免征进口关税)?(?:海关)?(?:确认编号|(?:确认)?回执)/.test(q))add('receipt',s);
    }
    return found.map(r=>{
      const favorable=measures[r.code]?favorableMeasure(order,r.code):({process:checks.process==='yes',flow:checks.salesFlow==='mainland'||(checks.salesFlow==='island'&&r.state==='stated')||(checks.salesFlow==='export'&&r.state==='verify'),paid:['bonded','zero','mixedEligible'].includes(checks.importRegime),filing:checks.filing==='yes',enterprise:checks.enterprise==='yes',receipt:order.receipt==='confirmed'})[r.code];
      const awaitingReview=r.field==='measures.additional'&&r.state==='verify'&&measureValues.additional==='excluded';
      return {...r,contradiction:!!favorable&&r.state!=='stale'&&!awaitingReview};
    });
  }

  function calculateTax(order,m,sale,extra=[]) {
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
    const islandScope=checks.salesFlow==='island'?islandPolicy(date):null;
    if(checks.salesFlow!=='mainland'){
      if(islandScope)outstanding.push(islandScope.detail);
      else if(checks.salesFlow==='export')incompatible.push('直接出口境外不属于海南加工货物进入内地的二线销售');
      else outstanding.push('从海南销售进入内地的流向');
    }
    if(!['bonded','zero','mixedEligible'].includes(checks.importRegime)){
      if(checks.importRegime==='paid')incompatible.push('已缴清进口税的料件不能作为本项优惠的进口料件');
      else if(checks.importRegime==='domesticOnly')incompatible.push('企业说明料件全部为境内流通货，本单没有可通过该政策免征的进口关税');
      else outstanding.push('逐批核实保税或零关税进口料件的监管状态');
    }
    if(dateState!=='current')outstanding.push({missing:'填写本批业务日期',invalid:'核对有效业务日期',historical:'按本批历史日期另核试点规则',future:'未来业务按申报日复核规则'}[dateState]);
    if(checks.importRegime==='domesticOnly' && (order.noDomestic===true || m.imp>0n))conflicts.push('全部境内流通的选择与本单料件记录不一致，请逐行核对来源');
    if(order.noDomestic===true && m.dom>0n)conflicts.push('已勾无境内料件，但料件行有境内采购金额');
    const risks=narrativeRisks(order,extra);
    for(const r of risks){
      const detail=r.label+'：'+r.quote;
      if(r.contradiction)conflicts.push('本批说明与选项或回执冲突，'+detail);
      else if(r.state!=='stated'||r.code==='receipt')outstanding.push('需核对本批凭据，'+detail);
      else incompatible.push(detail);
    }
    const explicitMeasures=order.measures||{};
    for(const [key,item] of Object.entries(measures))if(!['clear','applies',...(key==='additional'?['excluded']:[])].includes(explicitMeasures[key]))outstanding.push('待逐项核实'+item.title);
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
      outstanding,conflicts,incompatible,dateState,risks,islandScope,ruleEvidence:policyEvidence(),
      mathRate:m.base>0n && sale!==null?qout((sale-m.base)*100n,m.base):null
    };
    if(present(order.materialMin) && present(order.materialMax) && sale!==null) {
      const low=money(order.materialMin), high=money(order.materialMax);
      if(known([low,high]) && low>0n && low<=high && !unsupportedDate)result.rateRange=[qout((sale-high)*100n,high),qout((sale-low)*100n,low)];
    }
    return result;
  }
  // Each entry uses cents. A missing entry invalidates its own route total, never the other one.
  function costComparison(rows) {
    const costMissing=[], costParts={}, differences=[];
    for(const [label,hainan,baseline] of rows) {
      if(hainan===null)costMissing.push('海南：'+label);
      if(baseline===null)costMissing.push('基准：'+label);
      const difference=minus(baseline,hainan);
      differences.push(difference);
      costParts[label]={hainan:moneyOut(hainan),baseline:moneyOut(baseline),difference:moneyOut(difference)};
    }
    const hCost=sum(rows.map(row=>row[1])), baseCost=sum(rows.map(row=>row[2]));
    const saving=minus(baseCost,hCost), knownDifferences=differences.filter(x=>x!==null);
    // 百分比保留两位，先用整数四舍五入，同时保留减支、增支的方向。
    let percent=null;
    if(saving!==null && baseCost>0n){
      const absSaving=saving<0n?-saving:saving;
      const hundredths=rounded(absSaving*10000n,baseCost);
      percent=Number(saving<0n?-hundredths:hundredths)/100;
    }
    const freightIndex=rows.findIndex(row=>row[0]==='物流成本');
    const otherDifferences=sum(differences.filter((_,i)=>i!==freightIndex));
    const onlyFreightMissing=differences[freightIndex]===null && otherDifferences!==null;
    return {
      hCost:moneyOut(hCost),baseCost:moneyOut(baseCost),costSaving:moneyOut(saving),costPercent:percent,
      knownCostSaving:knownDifferences.length?moneyOut(sum(knownDifferences)):null,costMissing,costParts,
      freightThreshold:onlyFreightMissing?moneyOut(otherDifferences):null,
      breakEvenFreight:moneyOut(otherDifferences),breakEvenHLogistics:moneyOut(sum([otherDifferences,rows[freightIndex][2]]))
    };
  }

  function businessRoute(order,m,sale,tax) {
    const r=order.route || {};
    const island=r.compareMode==='island';
    function operatingCost(label,field,common=null){
      const h=r['h'+field], b=r['base'+field];
      // A cost proposed for the application cannot establish the existing route's expenditure.
      const hCost=present(h)?money(h):(island && present(b)?money(b):common);
      const bCost=present(b)?money(b):common;
      return [label,hCost,bCost];
    }
    const material=operatingCost('实际料件成本','Material',m.actual);
    const appliesLineRates=!tax.islandScope && !island && r.useRates===true;
    const hasHainanOverride=present(r.hMaterial) || (island && present(r.baseMaterial));
    const hainanMismatch=hasHainanOverride && (m.actual===null || material[1]!==m.actual);
    const baseMismatch=present(r.baseMaterial) && (m.actual===null || material[2]!==m.actual);
    const costWarnings=[];
    if(appliesLineRates && baseMismatch)costWarnings.push('现行方案料件总额与逐项料件清单未能核对。请更新清单，或关闭逐项税率计算并填写该方案对应的关税。');
    if(hainanMismatch)costWarnings.push('海南方案料件总额与加工增值计算所用的料件清单未能核对。请更新海南料件明细后重算30%门槛，或提供该方案的独立计税依据。');
    const baseDuty=appliesLineRates ? (baseMismatch?null:m.duty) : money(r.baseDuty);
    let hDuty=money(r.hDuty);
    let dutyStatus='海南关税待核';
    const independent=r.hDutyBasis==='independent' && actualReference(r.hDutyProof);
    if(tax.islandScope && !independent){
      hDuty=null;
      dutyStatus='岛内销售的本批税额须有独立计税依据，不能套用内地进口关税。';
    }
    if(hDuty!==null) dutyStatus=independent?'按本单另附税款依据':'采用录入的关税情景';
    const policyBlocked=tax.ruleEvidence.status!=='verified';
    const contested=tax.conflicts.length>0 || tax.risks.some(x=>x.code!=='receipt'||tax.receiptRecorded);
    const received=!tax.islandScope && !hainanMismatch && tax.pass===true && tax.review==='条件自述符合' && tax.dateState==='current' && tax.receiptRecorded;
    if((contested && hDuty===0n) || (hDuty===0n && !independent && !received)){
      hDuty=null;
      dutyStatus=contested?(tax.conflicts.length?'本批事实与依据冲突，海南关税待核。':'本批存在尚待核对或不适用条件，不能按免税报价。'):'本票海南关税尚待凭证或计税依据确认。';
    }
    if(!contested && !policyBlocked && !present(r.hDuty) && received){
      hDuty=0n;dutyStatus='按企业提供的本批确认回执估算';
    }
    if(!contested && policyBlocked && !independent && (hDuty===null||hDuty===0n)){hDuty=null;dutyStatus=tax.ruleEvidence.detail;}
    const processing=operatingCost('加工成本','Processing');
    const logistics=operatingCost('物流成本','Logistics');
    const other=operatingCost('其他实际承担成本及税费','Other');
    const costsAtDuty=duty=>costComparison([material,['进口关税',duty,baseDuty],processing,logistics,other]);
    const cost=costsAtDuty(hDuty);

    // The platform may illustrate a conditional exemption before a receipt is obtained.
    // A known failure or conflicting source rules out that zero-duty scenario for this batch.
    const canIllustrate=!tax.islandScope && !hainanMismatch && tax.pass===true && ['current','future'].includes(tax.dateState) &&
      tax.review!=='存在不符条件' && !contested && tax.ruleEvidence.status!=='changed';
    let ordinaryDuty=tax.islandScope&&!independent?null:money(r.hDuty);
    if(ordinaryDuty===0n && (!independent || contested))ordinaryDuty=null;
    if(island && !tax.islandScope && !present(r.hDuty) && material[1]!==null && material[1]===material[2])ordinaryDuty=baseDuty;
    const scenarios={
      ifEligible:canIllustrate?costsAtDuty(0n):null,
      asIs:costsAtDuty(ordinaryDuty)
    };

    // Historical consumers can still display profits. Both routes use one customer sale.
    const price=moneyOut(sale);
    const profitAt=total=>price!==null && total!==null?Number((price-total).toFixed(2)):null;
    const units=Number(order.quantity);
    const perUnit=Number.isFinite(units)&&units>0&&cost.costSaving!==null?Number((cost.costSaving/units).toFixed(2)):null;
    return {...cost,scenarios,costWarnings,delta:cost.costSaving,perUnit,knownDelta:cost.knownCostSaving,
      hProfit:profitAt(cost.hCost),baseProfit:profitAt(cost.baseCost),dutySaving:moneyOut(minus(baseDuty,hDuty)),
      assumedHainanDuty:present(r.hDuty),hDuty:moneyOut(hDuty),baseDuty:moneyOut(baseDuty),dutyStatus,
      parts:cost.costParts,missing:cost.costMissing};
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
        result.detail=available===null?'补齐分运、合运、额外包装和延期扣款。确实为零的费用请填 0。':'同等交付条件下，合运报价低于 '+moneyOut(available)+' 元才能节省成本。';
      } else{
        result.delta=moneyOut(delta);
        const qty=Number(order.quantity);
        if(qty>0 && Number.isFinite(qty))result.perUnit=Number((result.delta/qty).toFixed(2));
        result.title=delta>0n?'按已知条款合运更划算':delta<0n?'维持分批交货':'两种交货安排预计持平';
        result.detail='分运费减去合运费、额外包装和延期扣款，得到本批合运相对分运的净节省额 '+result.delta+' 元。';
      }
      return result;
    }
    if(route.delta!==null){
      result.title=route.delta>0?'海南方案预计成本较低':route.delta<0?'现行方案预计成本较低':'两种方案整批成本持平';
      result.detail='本批按相同客户报价与交付条件比较企业承担的成本。';
      result.delta=route.delta;result.perUnit=route.perUnit;result.breakEven=route.breakEvenFreight;
    } else if(tax.pass===false && tax.gapSale!==null){
      result.title='核对固定报价下可实现的料件降本';result.detail='现有成交价下未达到30%。计入料件至少减少 '+tax.gapCost+' 元才可能达标，请核对同规格、同交期的真实采购报价。';
    } else if(route.missing.length){
      result.detail='本单尚缺：'+route.missing.slice(0,3).join('、')+'。向实际承担该费用的一方索取报价。';
    }
    return result;
  }
  // Do not infer an official identifier format. Explicit gaps and placeholders
  // cannot support even a self-reported cumulative filing.
  function cumulativeReference(value) {
    if(typeof value!=='string')return false;
    const text=value.normalize('NFKC').replace(/\s+/g,'');
    if(!actualReference(text)||!/[\p{L}\p{N}]/u.test(text))return false;
    const placeholder=/^(?:test|demo|mock|sample|tbd|pending|unknown|x+|0+|测试|示例|假设|占位|是|否|已核对|已确认|已备案)$/i;
    const missing=/暂缺|暂无|尚无|没有|缺少|不足|失效|过期|撤销|待(?:核|查|补|定|提供|确认|审核|取得)|稍后补|未(?:取得|收到|提供|获|发放|办理|备案|登记|通过|核|确认|生效)|无(?:凭证|累计码|备案)/;
    return !placeholder.test(text)&&!missing.test(text);
  }
  function core(order={},extra=[]) {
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
    const tax=calculateTax(order,material,sale,extra);
    tax.mode=chain.enabled===true?'保税累计':'单厂';
    if(chain.enabled===true && !(chain.eligible===true && cumulativeReference(chain.jointFiling) && cumulativeReference(chain.carryCode))){
      tax.issues.push('累计测算待核对适用范围、联合备案及上游累计码。');
      tax.conditionalRate=tax.rate;
      tax.conditionalPass=tax.pass;
      tax.conditionalGapSale=tax.gapSale;
      tax.conditionalMinSale=tax.minSale;
      tax.chainPending=[chain.eligible!==true?'保税累计适用范围':'',
        !cumulativeReference(chain.jointFiling)?'联合备案':'',
        !cumulativeReference(chain.carryCode)?'上游累计码':''].filter(Boolean);
      for(const field of ['rate','pass','minSale','maxImport','maxDomestic','gapSale','gapCost'])tax[field]=null;
      if(tax.review!=='存在不符条件')tax.review='条件待核实';
    }else if(chain.enabled===true){
      tax.issues.push('累计适用范围、联合备案及上游累计码按企业自述，本机未核验凭证，仍须以海关审核为准。');
    }
    // Group regulatory inputs and the downstream company's purchase price can differ.
    const groupCost=order.route && order.route.groupCostBasis===true;
    const transferRecorded=rows.some(row=>row && row.transfer===true);
    if(chain.enabled===true)tax.downstreamPurchases=transferRecorded?moneyOut(single.actual):null;
    const ledger=chain.enabled!==true || groupCost?material:
      {...single,actual:transferRecorded?single.actual:null,duty:null};
    const route=businessRoute(order,ledger,sale,tax);
    return {tax,route,action:actionFor(order,route,tax),ruleVersion};
  }
  function shortVerdict(t) {
    const fits=t.pass===true&&t.review==='条件自述符合'&&!t.conflicts.length&&t.dateState==='current'&&t.ruleEvidence.status==='verified';
    const verdict=t.conflicts.length?'资料互相冲突，暂停享惠判断':t.dateState==='historical'?'须按历史规则另核':t.dateState==='future'?'未来业务按届时有效规则复核':t.review==='存在不符条件'?'本批存在不适用条件':t.pass===false?'未达到 30% 价格门槛':t.pass===null?'价格资料待补':fits?'按自述条件达标，须核本批申报':'比例达标，其他条件待核';
    return {rate:t.rate,pass:t.pass,gapSale:t.gapSale,gapCost:t.gapCost,minSale:t.minSale,review:t.review,verdict:verdict+(t.ruleEvidence.status==='verified'?'':'；'+t.ruleEvidence.detail),eligibleOnStatedFacts:fits,canUseExemption:fits&&t.receiptRecorded};
  }
  function simulateChange(order,patch={},opts={}){
    const source=order||{},before=core(source,opts.extra||[]).tax;
    const base=shortVerdict(before),errors=[],fail=()=>({ok:false,errors,base,after:null,conditional:true});
    if(!patch||typeof patch!=='object'||Array.isArray(patch)){errors.push('请提供整批售价或可溯源的料件变更。');return fail();}
    const supported=['sale','materialChanges','importTotal','domesticTotal'];
    if(!Object.keys(patch).length||Object.keys(patch).some(k=>!supported.includes(k))){errors.push('仅支持整批内销价及实际料件变更，资格和回执不能在调价试算中改写。');return fail();}
    const copy=JSON.parse(JSON.stringify(source));copy.materials=Array.isArray(copy.materials)?copy.materials:[];
    if('sale' in patch){if(money(patch.sale)===null)errors.push('整批人民币内销价须精确到分。');else copy.sale=String(patch.sale);}
    const edits=patch.materialChanges||[];
    if(!Array.isArray(edits))errors.push('请逐行提供料件序号和金额。');
    else{
      const seen=new Set();
      for(const item of edits){
        const i=item?.index,r=copy.materials[i];
        if(!Number.isInteger(i)||!r||seen.has(i)||money(item?.amount)===null){errors.push('料件行、重复项目或金额无效。');continue;}
        seen.add(i);
        if(r.transfer||present(r.currency)&&!['CNY','RMB'].includes(String(r.currency).toUpperCase())){errors.push('须按本批原币、汇率或上游原始投入单独核对该行。');continue;}
        r.amount=String(item.amount);
      }
    }
    for(const [key,kind] of [['importTotal','import'],['domesticTotal','domestic']]){
      if(!(key in patch))continue;
      const rows=copy.materials.filter(r=>r.kind===kind);
      if(money(patch[key])===null||copy.cumulative?.enabled||rows.length>1||edits.length||copy.materials.some(r=>Number(r.localAmount)>0||present(r.vatRate)||present(r.currency)&&String(r.currency).toUpperCase()!=='CNY')){
        errors.push('合计试算要求单一人民币、无扣除的简明料件口径；复杂业务请逐行核实。');continue;
      }
      if(rows.length)rows[0].amount=String(patch[key]);
      else copy.materials.push({kind,name:kind==='import'?'情景进口料件':'情景境内料件',amount:String(patch[key])});
      if(kind==='domestic')copy.noDomestic=Number(patch[key])===0;
    }
    if(errors.length)return fail();
    copy.receipt='none';delete copy.receiptProof;delete copy.receiptNote;
    // After changing declared prices, an old batch receipt cannot approve the hypothetical values.
    const priorNotes=[['原单回执备注',source.receiptNote],['原单回执依据',source.receiptProof]];
    const t=core(copy,[...(opts.extra||[]),...priorNotes]).tax;
    return {ok:true,errors:[],base,after:shortVerdict(t),conditional:true,receiptReset:true};
  }
  function resolutions(order,tax,scope='本批实录',extra=[]){
    const cases=[],checks=order.checks||{},source=(...ids)=>ids;
    function add(code,title,category,detail,actions,sourceIds,more={}){
      if(!cases.some(c=>c.code===code))cases.push({code,title,category,scope,detail,actions,sourceIds,...more});
    }
    const risky=code=>tax.risks.some(r=>r.code===code);
    const evidence=code=>tax.risks.filter(r=>r.code===code).map(r=>({field:r.field,quote:r.quote,state:r.state}));
    if(tax.ruleEvidence.status!=='verified')add('policy','核对本批业务日的有效规则','本批待办',tax.ruleEvidence.detail,['在政策页核对当前正式附件及修订公告，并对照本批业务日期。公式仍可作条件测算，暂停使用本项推导的零税额报价。'],source('H1','H3','H5'));
    if(tax.conflicts.length)add('conflict','先消除本批事实与确认记录的矛盾','冲突待核',tax.conflicts.join('；'),['对照报关单和合同梳理本批实际事实，核对回执是否对应本企业、成品、价格与日期。','解决冲突前先取得实际应纳税额；暂停将推定免税收益计入报价。'],source('H1','H3','H5'));
    for(const [key,m] of Object.entries(measures))if(risky(key)||!['clear','applies',...(key==='additional'?['excluded']:[])].includes(order.measures?.[key])){
      const found=tax.risks.filter(x=>x.code===key),verifiedOnly=!found.length||found.every(x=>x.state!=='stated');
      const check=({quota:'核对该料件及成品税号、申报日的配额管理范围，并取得本批归类和适用意见。',remedy:'按本批税号、原产地、生产商核对当期反倾销、反补贴或保障措施公告及适用范围。',suspension:'确定本批原产地和税号，核对中止关税减让义务清单与生效区间。',additional:'逐项核本批适用的全部加征措施；只有全部依法排除并有对应文号、批次和期间依据时，才可复核这一项。'})[key];
      add(key,'核实'+m.title,verifiedOnly?'本批待办':'本批排除',verifiedOnly?'目前只有待核记录。':'如本批确实命中该项排除，提价或提高加工比例仍不能享受本项免税。',[check,'保留文号、商品对应关系和复核结果；无其他依法适用依据时按普通应税路线报价。'],source('H5'),{evidence:evidence(key)});
    }
    if(checks.exclusions==='no'&&!Object.keys(measures).some(risky))add('trade','查明触发的具体贸易措施','本批排除','现有记录标明例外不符，尚缺具体类别。',['分别核关税配额、贸易救济、中止减让及加征措施的适用公告、商品及有效期。','查明适用情况前停止按零税额报价。'],source('H5'));
    if(checks.process==='no'||risky('process'))add('process','分清本批实际加工与未来生产安排','本批排除','本批若仅有列明的微小处理，即使价格比例达标仍受排除。',['用生产工单、设备及领料记录还原真实工序，向主管单位核对认定。','如本批确只换包装、贴标等，改按应税路线核价。未来若实际引入制造工序，另开一笔测算，重新核对工艺、备案、成本和成交价。'],source('H1','H5'),{evidence:evidence('process')});
    if(checks.filing==='no'||risky('filing'))add('filing','核对企业、工艺、料件及成品备案','本批待办','尚未满足备案条件的本批不能直接按免税交付。',['向省商务厅指定单位核首次申请材料，核对市县初核、省级审核、海关监管条件评估及平台备案。','进入内地前向主管海关确认本批还能否按时办理；如已申报或手续赶不上，先按应税方案报价，勿假设可追溯补免。'],source('H1','H3'),{evidence:evidence('filing')});
    if(checks.enterprise==='no'||risky('enterprise'))add('enterprise','核对生产主体和鼓励类项目','本批排除','企业名称匹配不能证明生产主体具有本项资格。',['核营业执照、海南登记、独立法人、实际项目与鼓励类目录条目。','主体确实不符合时按应税方案处理；未来业务按真实生产与销售主体另行核验。'],source('H1'),{evidence:evidence('enterprise')});
    if(tax.islandScope)add('flow','核对岛内销售日期和本批申报依据','本批待办',tax.islandScope.detail,['用合同和交付记录明确岛内销售日期、购销主体与货物监管状态。','按本次交易取得主管部门适用意见或税款单据，再核算整批节省额。'],source('H6','H4','H1'),{evidence:evidence('flow')});
    else if(checks.salesFlow==='export'||risky('flow')){
      const uncertain=tax.risks.some(r=>r.code==='flow'&&(r.contradiction||r.state==='verify'));
      add('flow','按真实交付流向确定税费',uncertain?'本批待办':'本批排除',uncertain?'销售流向记录需要核对，岛内销售须按业务日期另核适用文件。':'直接出口按出口环节另核。',['核对合同、交货单和报关单，再按实际销售流向核算。'],source('H1','H4','H6'),{evidence:evidence('flow')});
    }
    if(checks.importRegime==='paid'||tax.risks.some(r=>r.code==='paid'&&r.state==='stated')||tax.importTotal===0)add('paid','核实本批是否含符合定义的进口料件','本批排除','已办结进口纳税的料件不能因提高售价改为本项优惠进口投入。',['逐行核进口报关单、监管方式和完税状态；免费供应料件另核计价。','确系全额完税或全为境内采购时按实际成本报价。未来若实际采用符合条件的进口监管安排，另行核一线、二线税费及成本。'],source('H1','H4'),{evidence:evidence('paid')});
    else if(risky('paid'))add('paid','逐行核对进口料件完税状态','本批待办','部分进口行有完税说明，需核对报关单和本批所选监管方式。',['按进口行对照税款缴款书和监管方式，核实本批还有哪些未办结进口税收缴纳手续的料件。','核清前不能据此按免税报价。'],source('H1','H4'),{evidence:evidence('paid')});
    if(tax.dateState!=='current')add('date','核对业务日期与规则有效期',tax.dateState==='future'?'未来业务':'本批待办',{historical:'封关前的业务应查当时适用的试点规则。',future:'预计日期晚于海南当前日期，仅作未来情景。',invalid:'填入的日期无效。',missing:'本票缺实际业务日期。'}[tax.dateState],['核对内销申报日、计征汇率、当日税则、有效政策与过渡安排。'],source('H1','H3'));
    if(tax.pass===false&&tax.gapSale!==null){
      const simulation=(patch,label)=>({patch,label,...simulateChange(order,patch,{extra})});
      const scenarios=[];
      const rows=Array.isArray(order.materials)?order.materials:[];
      // Only genuine reducible, simple monetary inputs can use this one-line cost example.
      const simple=rows.map((r,index)=>({r,index,amount:money(r.amount)})).filter(({r,amount})=>amount!==null&&!r.transfer&&!present(r.vatRate)&&!present(r.currency)&&!Number(r.localAmount)&&amount>=money(tax.gapCost));
      simple.sort((a,b)=>a.amount===b.amount?0:a.amount>b.amount?-1:1);
      if(!order.businessLocks?.supplier&&!order.cumulative?.enabled&&simple.length){const s=simple[0];scenarios.push(simulation({materialChanges:[{index:s.index,amount:String(moneyOut(s.amount-money(tax.gapCost)))}]},'固定报价下的料件成本临界值：'+(s.r.name||'指定料件')));}
      const lock=order.businessLocks?.supplier?'本单供应商或材料受限，请核对良率和真实单耗，按原约定交付。':'向供应商核对同规格、同交期的报价，并计入验证、换线等新增费用。';
      add('price','固定客户报价，核对可行的料件降本','成本试算','按本票成交价未达到30%；在其他条件相同时，计入料件至少减少 '+tax.gapCost+' 元才能达到比例门槛。',[lock,'取得真实采购或工艺数据后重算，并对照原订单的规格、数量、交期和费用。'],source('H1'),{simulation:scenarios[0]||null,simulations:scenarios});
    }
    if(tax.issues.some(i=>i.includes('自产')&&i.includes('扣')))add('local','核对已提出的海南自产扣除','本批待办','只有符合认定且对应本批的采购额才能扣除。',['核认定码、生产批号、实际数量与采购价；获得证明后逐行填入，重新计算比例。','保留真实采购成本，向岛内供应商购货这一事实本身不会产生扣除。'],source('H2'));
    if(order.cumulative?.enabled&&tax.conditionalRate!=null)add('chain','补齐保税累计加工的衔接依据','本批待办','当前累计比例仍是条件情景。',['核联合备案、上游累计码和各参与企业原始投入，剔除中间品转移价重复计入。'],source('H1','H5'));
    const known=new Set(['process','filing','enterprise','flow','paid','trade',...Object.keys(measures)]);
    if(!cases.some(c=>known.has(c.code))&&tax.review==='条件待核实'&&!tax.conflicts.length)add('eligibility','补充本批适用条件的依据','本批待办',tax.outstanding.join('；'),['依次核实际生产企业及项目、企业产品和料件备案、加工工序、监管状态、销售流向及贸易措施。'],source('H1','H5'));
    if(tax.pass===null&&tax.dateState!=='historical')add('pricing','补齐法定价格口径','本批待办','价格未齐，无法判定是否达到 30%。',[(tax.maxMaterial!=null?'在当前内销价下，计入料件合计上限为 '+tax.maxMaterial+' 元。':'取得本批内销合同、进口计价及境内不含增值税的到厂采购价。'),'未知不填零。没有成交价格时保留为不确定的报价情景。'],source('H1'));
    if(tax.pass===true&&tax.review==='条件自述符合'&&!tax.receiptRecorded)add('receipt','取得并核对本批确认编号','本批待办','目前仅按企业所述条件预计符合。',['进入内地前办理加工增值申报，取得并核对本批确认编号，按编号申报纳税。'],source('H1','H3'));
    const blocked=tax.ruleEvidence.status!=='verified'||tax.pass===false||tax.dateState!=='current'||tax.review==='存在不符条件'||tax.conflicts.length>0||tax.risks.some(r=>r.code!=='receipt');
    return {scope,blocked,cases,headline:cases[0]?.title||'按本批资料持续核对',risks:tax.risks};
  }
  function draftRemediation(projected={},draft={}){
    const extra=[], hypothetical={...projected,checks:{...projected.checks},measures:{...projected.measures},receipt:'none'};
    for(const f of Array.isArray(draft?.fields)?draft.fields:[]){
      if(['pending','conflict'].includes(f.status))continue;
      const s=f.options?.find(o=>o.id===f.selectedId);
      if(!s)continue;
      if(f.path==='condition'||f.path==='spec')extra.push(['草稿：'+f.label,typeof s.value==='string'?s.value:s.label]);
      const [domain,key]=String(f.path).split('.');
      if(domain==='checks' && (Object.hasOwn(reviewKeys,key)||['salesFlow','importRegime'].includes(key)))hypothetical.checks[key]=s.value;
      if(domain==='measures'&&Object.hasOwn(measures,key))hypothetical.measures[key]=s.value;
    }
    const calculation=core(hypothetical,extra);
    return resolutions(hypothetical,calculation.tax,'草稿假设',extra);
  }
  function calculate(order={}){
    const result=core(order);result.remediation=resolutions(order||{},result.tax);
    const urgent=result.remediation.cases.find(c=>c.category==='本批排除')||result.remediation.cases.find(c=>c.code==='conflict');
    if(urgent&&!order?.options?.consolidateAllowed)result.action={...result.action,title:urgent.title,detail:urgent.detail+' '+urgent.actions[0],delta:null,perUnit:null};
    return result;
  }

  function future(args={}) {
    const principal=money(args.principal),annual=rate(args.annualRate),days=scaled(args.days,0),extra=money(args.extraCost);
    const gross=known([principal,annual,days])?rounded(principal*annual*days,pctUnit*365n):null;
    return {financing:moneyOut(gross),net:moneyOut(minus(gross,extra)),status:'海南研究假设',ruleVersion};
  }
  function formatValueAddedRate(value, pass, compact = false) {
    if (!Number.isFinite(value)) return '待核算';
    const roundedText = value.toFixed(2);
    if (value !== 0 && Number(roundedText) === 0) return value < 0 ? '略低于 0%' : '略高于 0%';
    if (Number(roundedText) === 30) {
      if (pass === false || value < 30) return '略低于 30%';
      if (value > 30) return '略高于 30%';
    }
    return (compact ? Number(roundedText) : roundedText) + '%';
  }

  function selfTest(){
    const cases=[
      ['V1',800000,120000,1250000,35.87,true],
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
  return {formatValueAddedRate,calculate,domesticLine,domesticStamp,simulateChange,draftRemediation,evidenceStamp,isEvidenceResolved,bindEvidenceBasis,setRuleEvidence,setClock,islandPolicy,future,sources,processingRuleUrl,actualReference,hasExclusionReference,exclusionReview,exclusionStamp,hasExclusionItem,explicitMeasureReview,scenarios,selfTest,ruleVersion,asOf};
});
