/* Local-only order intake. Every selectable proposal keeps its verbatim source and original field value. */
(function(root, factory) {
  const calc=typeof module!=='undefined' && module.exports ? require('./engine.js') : root.HainanCalc;
  const api=factory(calc);
  if(typeof module!=='undefined' && module.exports)module.exports=api;
  root.HainanGuide=api;
})(globalThis, function(calc) {
  'use strict';
  const present=v=>v!==undefined && v!==null && String(v).trim()!=='';
  const clone=value=>value===undefined?undefined:JSON.parse(JSON.stringify(value));
  const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const get=(o,p)=>p.split('.').reduce((v,k)=>v==null?undefined:v[k],o);
  const fields={
    product:['本批产品','填海南工厂加工后出售的成品。','销售合同、品名和型号。'],
    company:['经营主体','填实际生产及销售企业全称。','营业执照、鼓励类项目材料。'],
    sale:['整批内销价','按该企业向内地销售加工后货物的成交价格填人民币元。若是拟报价，请在方案中试算。','合同、成交单和价格调整资料；核对数量与交付条款。'],
    quantity:['合格交付件数','填该笔订单交付的成品件数，须与整批售价的范围一致。','合同、装箱单、出货单。'],
    spec:['产品规格及工艺','写明真实工序、规格与用途；仅换包装或贴标会影响享惠。','工艺流程、生产工单、加工记录。'],
    destination:['交付目的地','填实际收货地，再确认本批流向。','合同交付条款、运输单。'],
    constraint:['客户及交货约束','写明不可替代主材、交期或销售合同限制。','客户技术条件、成品合同。'],
    question:['本单要做的决定','说明想判断的单笔业务和比较条件。','客户询价或老板交办的订单问题。'],
    businessDate:['业务日期','按本批业务的实际日期核对政策。未来日期只作测算。','本批内销申报、合同和出货日期。'],
    noDomestic:['无境内采购料件','只有确认本单确实没有境内采购时选择；采购价未知请留空。','完整 BOM、采购与领料记录。'],
    receipt:['本批申报进度','按未提交、已提交或已取得并核对确认编号填写。','加工增值申报回执和本批内销免征进口关税确认编号。'],
    receiptProof:['本批确认编号或凭据','核对编号与本单企业、货物、日期及计价口径一致。','海关系统回执、确认编号与可回查的记录。'],
    materialMin:['预计料件金额下限','按相同订单范围填写合理的最低总额，仅供波动分析。','分项估价和有效期。'],
    materialMax:['预计料件金额上限','按相同订单范围填写合理的最高总额，仅供波动分析。','分项估价和有效期。'],
    'checks.enterprise':['主体及项目资格','核对海南登记、独立法人、实际鼓励类项目；企业行业名称只能作为线索。','登记资料、鼓励类产业条目与实际项目资料。'],
    'checks.filing':['企业、产品及料件备案','逐项核对本主体、本成品、进口料件及工艺是否在对应备案范围。','公共信息服务平台备案资料。'],
    'checks.process':['实际加工工序','核对完整生产工序。仅换包装、贴标、去壳等微小处理涉及排除。','工艺卡、生产批记录及主管单位认定资料。'],
    'checks.exclusions':['货物及贸易措施例外','核对本批料件与成品是否受到配额、贸易救济或加征措施等排除情形影响。','适用日期的税号、原产地、措施及对应官方依据。'],
    'checks.salesFlow':['销售流向','核对本批是否从海南加工后进入内地。岛内销售与直接出口另按对应环节判断。','销售合同、运输单与二线申报资料。'],
    'checks.importRegime':['进口料件监管状态','逐项区分保税或零关税、已完税一般贸易，以及待分清的混合情形。','本批进口报关单、监管方式和税收缴纳记录。'],
    'cumulative.enabled':['累计加工','仅在符合保税多企业累计条件时启用，排除中间品重复计价。','上下游联合备案、累计码和原始投入清单。'],
    'cumulative.eligible':['累计适用条件','核对上下游备案企业、监管场所或加工贸易保税条件。','联合备案和加工贸易账册。'],
    'cumulative.jointFiling':['联合备案凭证','填写与本笔业务匹配的联合备案凭证记录。','各参与企业的联合备案记录。'],
    'cumulative.carryCode':['上游累计码','填写能与本批投入逐项衔接的累计码。','上下游加工增值衔接记录。']
  };
  const materials={
    name:['料件名称','逐个录入本单投入的真实料件；同名不同批号分开。','采购合同、BOM 和领料记录。'],
    kind:['料件来源','按本批实际进口或境内采购来源选择。','报关单或境内采购合同。'],
    amount:['整批料件金额','进口按成交价及起卸前运保费等计价；境内按到厂价，计算时剔除国内增值税。','进口报关单、运保费资料，或境内采购发票和到厂费用。'],
    vatRate:['境内采购含税换算','仅在该金额包含国内增值税时填发票税率。','匹配本批的采购发票。'],
    localAmount:['拟扣除海南自产金额','仅已认定且能匹配本批的自产货物可扣，金额须在本行不含税采购额以内。','海南采购发票只能证明采购；还须核认定码、生产批号、数量、采购价。'],
    recognized:['已核对本批自产认定','逐行核实认定码和本批料件；单独一张海南采购凭证不足以扣除。','认定记录、生产批号及对应采购数量和价格。'],
    batch:['生产批号','填写与本行料件和认定记录一致的批号。','批次清单、生产凭证。'],
    proof:['本批凭证依据','进口料件填税率来源或假设；境内自产料件填认定码及本批凭证。','关税税则和原产地材料，或自产认定码、采购凭证。'],
    hs:['税号或规格','优先填写已有税号及足以判断归类的材质、用途、规格。','归类资料、产品说明书。'],
    origin:['原产地','填进口材料的真实原产地，核对优惠原产资格。','原产地证明与进口单据。'],
    rate:['基准从价税率','按本批日期、税号、原产地及适用协定核对；未知留空。','有效税则、原产地证或核定税单。'],
    currency:['原币','填实际交易币种。人民币以外币种需另录原币金额和计征汇率。','成交合同及进口单据。'],
    originalAmount:['原币金额','填整批原币金额，与币种和批次一致。','发票、报关价格资料。'],
    exchangeRate:['计征汇率','填适用日人民币对原币的计征换算率。','海关公布或适用的计征汇率。'],
    dutyBase:['基准关税计税基础','填基准路线该料件核定的计税价格。','计税价格、申报资料。'],
    dutyType:['基准计税方式','先确认从价、从量或复合。模型对从量和复合税保留待核。','对应税则。'],
    transfer:['上游中间品转移价','仅将上下游转移价标出，累计计算时防止重复投入。','转移单、上下游原始投入清单。']
  };
  function fieldInfo(path,order={}) {
    const row=/^(?:cumulative\.)?materials\.\d+\.(\w+)$/.exec(path);
    const item=fields[path] || (row && materials[row[1]]) || ['本单字段','填写这笔订单真实发生的情况，未知可留空。','对应该字段的合同、单据或记录。'];
    const v=get(order,path);
    return {label:item[0],how:item[1],evidence:item[2],missing:!present(v)||['unknown','mixedUnknown','none'].includes(v)};
  }
  const digits={'零':0,'〇':0,'一':1,'二':2,'两':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9};
  function integer(s) {
    if(/^\d+$/.test(s))return /^\d{1,13}$/.test(s)?Number(s):null;
    if(!/^[零〇一二两三四五六七八九十百千万]+$/.test(s))return null;
    if(/(?:百|千|万)[一二两三四五六七八九]$/.test(s))return null; // Colloquial 一万二 has two interpretations.
    let total=0,group=0,pending=null,lastUnit=10000;
    for(const ch of s) {
      if(ch in digits){if(pending!==null && pending!==0)return null;pending=digits[ch];continue;}
      if(ch==='万'){if(!group && pending===null)return null;total+=(group+(pending||0))*10000;group=0;pending=null;lastUnit=10000;continue;}
      const u={十:10,百:100,千:1000}[ch];
      if(u>=lastUnit || (pending===null && !(ch==='十' && group===0)))return null;
      group+=(pending===null?1:pending)*u;pending=null;lastUnit=u;
    }
    return total+group+(pending||0);
  }
  const numberPart='(?:[0-9]+(?:\\.[0-9]+)?|[零〇一二两三四五六七八九十百千万]+)';
  const moneyRE=new RegExp('('+numberPart+')\\s*(亿元|万元|千元|元|块钱|万)(?:人民币)?','g');
  function amount(match) {
    const factor={'亿元':100000000,'万元':10000,'万':10000,'千元':1000,'元':1,'块钱':1}[match[2]];
    const num=match[1];
    if(!/^\d/.test(num)){const n=integer(num);return n===null?null:String(n*factor);}
    const [whole,fraction='']=num.split('.');
    if(whole.length>13 || fraction.length>8)return null;
    const denom=10n**BigInt(fraction.length), cents=BigInt(whole+fraction)*BigInt(factor)*100n;
    if(cents%denom || cents/denom>999999999999999n)return null;
    const v=cents/denom;
    return String(v/100n)+(v%100n?'.'+String(v%100n).padStart(2,'0').replace(/0$/,''):'');
  }
  const norm=s=>String(s||'').normalize('NFKC').trim().replace(/[\s　]+/g,'').toLowerCase();
  const key=(kind,name)=>kind+'|'+norm(name).replace(kind==='import'?/^进口/:/^境内(?:采购)?/,'');
  const rowkey=r=>key(r.kind,r.name);
  const aggregate=(kind,name)=>/^(?:(?:采购)?(?:原料|材料|料件|用料|原材料)|采购|投入|成本|本批)?(?:合计|总额|总金额|总价)?$/.test(key(kind,name).split('|')[1]);
  const ids=s=>{let hash=2166136261;for(const ch of s)hash=Math.imul(hash^ch.charCodeAt(0),16777619);return (hash>>>0).toString(36);};
  const rows=o=>Array.isArray(o.materials)?o.materials:[];
  const currentMatches=(o,identity)=>rows(o).map((r,i)=>({r,i})).filter(x=>rowkey(x.r)===identity);
  const noDomestic=/^(?:(?:本单|本批|本次|我们|这批|本票|已确认|确认|确实|实际|明确|经核实|也|且|并|另外|已核对))*[：:\s]*(?:无|没有|未使用|未采购)(?:任何)?(?:境内|国内)(?:采购)?(?:的)?(?:料件|材料|用料|料|采购)(?:投入)?$/;
  const unclear=/(?:拟(?!合)|计划|预计|预估|约为|约|大约|估计|待定|待核|暂估|还没|不确定|可能|暂按|假如|如果|假设|例如|举例|示例|比如|参考报价|询价|报价|区间|介于|上限|下限|不到|至少|不超过|左右|以上|以下|是否|听说|不是|并非|并未|非实际|未确认|不含(?:税)?金额不详|[?？~～至]|\d\s*[-–—]\s*\d)/;
  const foreign=/(?:美[元金]|港[元币]|日[元币]|欧元|英镑|新加坡元|澳元|泰铢|新币|韩元|外币|USD|EUR|HKD|JPY|SGD|GBP|AUD|[$€£])/i;
  const unitOnly=/(?:单价|每(?:个|件|只|吨|公斤|千克|箱|套|米|台|批)|[元块]钱?\s*[\/／]\s*(?:个|件|只|吨|公斤|千克|箱|套|米|台))/;
  const qual=/(?:备案|回执|确认编号|税率|税号|关税|保税|已完税|一般贸易|贸易救济|HS编码|认定码|免税资格|鼓励类|只(?:是|做)?(?:换包装|贴标)|仅(?:换包装|贴标))/i;
  const fiscalWords=/^(?:税额|关税|税费|税率|报关单|许可证|配额|环节|价格指数|单价|增值税)/;
  const attestations=new Set(['checks.salesFlow','checks.importRegime','checks.process','checks.filing','checks.enterprise','checks.exclusions','receipt','receiptProof']);
  const terms={yes:'企业自述已核对符合',no:'企业自述不符合',unknown:'待核实',mainland:'从海南进入内地',island:'海南岛内销售',export:'从海南直接出口',bonded:'全部为保税进口料件',zero:'全部为零关税进口料件',mixedEligible:'均为已核保税或零关税料件',paid:'全部已缴清进口税',mixedUnknown:'混合来源待逐项核实',none:'尚未取得确认回执',submitted:'已提交，待回执',confirmed:'企业自述已取得并核对本批回执'};
  const writable=new Set(['company','product','spec','destination','constraint','quantity','sale','noDomestic','materialMin','materialMax',...attestations]);
  const attestationNote='仅记录本批企业自述，请保留可回查的单证。';
  function disclosure(raw,focus,add) {
    const s=raw.normalize('NFKC').replace(/\s+/g,'').replace(/[。！!]$/,'');
    if(!s || /(?:例如|举例|示例|比如|如果|假如|假设|可能|大概|据说|听说|据新闻|建议|网上说|模型说|AI说|是否|[?？]|上批|其他企业|以往|计划|预计|不一定|不全|不是都|并非都|吗$|呢$)/i.test(s))return false;
    const select=(path,value)=>{add(path,value,raw,fieldInfo(path).label,attestationNote);return true;};
    if(focus.startsWith('checks.') && attestations.has(focus) && /^(?:(?:我|我们|本单|本批|目前|还|暂时|确实|也))*(?:不清楚|不知道|尚未核对|待核实|尚不清楚|不确定|暂无法确认|还需核实)$/.test(s))return select(focus,'unknown');
    if(/^(?:本批|本单|这批)(?:货物|货|成品)?(?:实际|已确认|是)?从海南(?:岛内|自贸港)?(?:加工后)?(?:销往|销售至|销售到|运往|卖到|进入)(?:中国)?内地$/.test(s))return select('checks.salesFlow','mainland');
    if(/^(?:本批|本单|这批)(?:货物|货|成品)?(?:实际|仅|只)?(?:在海南岛内销售|在岛内销售|在海南岛内出售)$/.test(s))return select('checks.salesFlow','island');
    if(/^(?:本批|本单|这批)(?:货物|货|成品)?(?:实际)?从海南(?:直接)?出口(?:(?:到|至)[\u3400-\u9fffA-Za-z]{2,18})?$/.test(s))return select('checks.salesFlow','export');
    const regime=/^(?:我已核对[,，]?)?(?:本批|本单|这批)(?:的)?(?:全部|所有)?进口(?:料件|原料|材料)(?:全部|均|全都|都是|全是|全为|均属于|为|是|属于)(?:是|为|属|属于)?(.+)$/.exec(s);
    if(regime){
      const r=regime[1];
      if(/^(?:保税货物|保税进口料件|保税料件|保税进口|保税)$/.test(r))return select('checks.importRegime','bonded');
      if(/^(?:零关税货物|零关税进口料件|零关税料件|零关税进口|零关税)$/.test(r))return select('checks.importRegime','zero');
      if(/^(?:已完税(?:一般贸易)?(?:货物|料件)?|已缴清进口税(?:款)?(?:的货物)?|已完成进口税收缴纳手续)$/.test(r))return select('checks.importRegime','paid');
      if(/^(?:保税和零关税|零关税和保税)(?:两类)?(?:货物|料件)[,，]?(?:均|全部)?已逐项核实$/.test(r))return select('checks.importRegime','mixedEligible');
    }
    if(/^(?:本批|本单|这批|实际工序|实际工艺|工序|工艺|在海南|我们|[:：])*(?:仅(?:仅)?|只是|只做|只进行|只)(?:进行|做)?(?:更换包装|换包装|重新包装|贴标|粘贴标签|去壳)(?:(?:和|及|并|、)(?:换包装|贴标|去壳))?$/.test(s))return select('checks.process','no');
    const filingTerms=/(?:本)?企业[、,和及与]*(?:本批)?(?:产品|制成品)[、,和及与]*(?:进口)?料件(?:的)?备案|(?:本)?企业[、,和及与]*(?:进口)?料件[、,和及与]*(?:本批)?(?:产品|制成品)(?:的)?备案/;
    if(filingTerms.test(s) && /备案(?:手续)?$/.test(s) && /^(?:我们|本批|本单|我确认|经核实|已核实|确认)*(?:尚未|没有|未|还没)(?:完成|办妥|办完)/.test(s))return select('checks.filing','no');
    if(/^我(?:们)?已(?:经)?(?:逐项)?(?:核对|核实|核验|查验)/.test(s)){
      const positive=/(?:全部|都|均)?(?:符合(?:要求|条件)?|已完成|已办妥|齐全)$/.test(s) && !/(?:不符合|尚未|没有|未完成|不齐全)/.test(s);
      if(filingTerms.test(s) && positive)return select('checks.filing','yes');
      if(/(?:本企业|企业主体|主体资格).*(?:鼓励类项目|鼓励类产业项目)/.test(s) && positive)return select('checks.enterprise','yes');
      if(/(?:本批|本单)(?:实际)?(?:加工)?工序/.test(s) && positive)return select('checks.process','yes');
      if(/(?:本批|本单).*(?:贸易措施|配额).*(?:例外|排除)/.test(s) && /(?:均不涉及|均未涉及|均未命中|已排除)$/.test(s))return select('checks.exclusions','yes');
    }
    const code=/^(?:(?:我|我们|本企业)(?:已|已经)(?:取得并核对|收到并核对|核对|收到|取得))?(?:本批|本单)(?:的)?(?:内销免征进口关税)?确认编号(?:是|为|[:：])\s*([A-Za-z0-9][A-Za-z0-9._\/-]{2,79})$/.exec(s);
    if(code && !/^(?:none|null|n\/a|unknown|待核)$/i.test(code[1])){
      select('receiptProof',code[1]);
      if(/^(?:我|我们|本企业)(?:已|已经)(?:取得并核对|收到并核对)/.test(s))add('receipt','confirmed',raw,fieldInfo('receipt').label,attestationNote,{expectedProof:code[1]});
      return true;
    }
    if(/^(?:我们|我)?(?:本批|本单)(?:已提交|已经提交)(?:了)?加工增值申报(?:[,，]?(?:正在)?等(?:待)?回执|[,，]?(?:尚未|还未|未)收到回执)?$/.test(s))return select('receipt','submitted');
    return false;
  }
  function setValue(o,path,value){
    if(path.startsWith('checks.')){o.checks??={};o.checks[path.slice(7)]=value;}else o[path]=value;
  }
  function extract(text,order={},explicitFieldPath='',context={}) {
    const list=[], orderId=order.id===undefined?null:order.id;
    function add(path,value,quote,label,reason='',anchor=null,review=false) {
      const before=path==='materials.+'?null:clone(get(order,path));
      const id=ids(JSON.stringify([list.length,path,value,quote]));
      const display=attestations.has(path)?{displayValue:terms[value]||value,displayBefore:terms[before]||before||'待填写'}:{};
      list.push({id,path,value,before,quote,label,kind:review?'note':path==='materials.+'?'material':'field',source:'user',status:review?'review':'ready',reason,orderId,anchor,...display});
    }
    function note(q,reason,label='需要核对原话'){add('',null,q,label,reason,null,true);}
    if(typeof text!=='string')return list;
    // Commas inside 10,000.00 remain attached to the original evidence.
    const canAttest=context?.scope!=='public' && context?.scope!=='ai';
    // Some declarations contain commas between the subject, the filing scope and the verdict.
    if(canAttest && text.trim().length<200 && !/[。；;\n].+/.test(text) && disclosure(text.trim(),explicitFieldPath||'',add))return list;
    const clauses=text.split(/[，。；;\n]|、(?=进口|境内|国内采购)|(?<=[！？!?])|,(?!\d{3}(?:\D|$))|(?:以及|另外|同时|并且|和)(?=(?:本批|整批|进口|境内|国内采购|内销价|产品规格))/u).map(q=>q.trim()).filter(Boolean);
    let hypothetical=false;
    for(const quote of clauses.slice(0,80)){
      let q=quote.normalize('NFKC').replace(/(?<=\d),(?=\d{3}(?:\D|$))/g,'').trim();
      if(/(?:比如|例如|举例|示例|假设|假如|如果)/.test(q))hypothetical=true;
      if(/^(?:实际(?:情况|订单|本单|本批|成交|为|是)|真实订单|真实情况|回到本单|实际[：:])/.test(q))hypothetical=false;
      const interval=new RegExp('^(?:预计|估算|预估|报价阶段)?(?:本批|本单|整批|全部)?(?:采购)?(?:料件|材料|原料)(?:合计|总额|总成本|总价|总金额)(?:预计|预估|估算|区间|范围|约|为|是|人民币|[ :：])*('+numberPart+')\\s*(亿元|万元|千元|元|万)?\\s*(?:到|至|~|～|—|-)\\s*('+numberPart+')\\s*(亿元|万元|千元|元|万)(?:人民币)?$').exec(q);
      if(interval && !hypothetical){
        const lo=amount([null,interval[1],interval[2]||interval[4]]),hi=amount([null,interval[3],interval[4]]);
        if(lo!==null && hi!==null && Number(lo)>0 && Number(lo)<=Number(hi)){
          add('materialMin',lo,quote,'预计料件总额下限','仅用于报价区间试算。');
          add('materialMax',hi,quote,'预计料件总额上限','仅用于报价区间试算。');
        }else note(quote,'请确认料件区间两端的单位和顺序。');
        continue;
      }
      if(!hypothetical && canAttest && disclosure(quote,'',add))continue;
      if(hypothetical || unclear.test(q) || /[\d一二两三四五六七八九十万千百]\s*到\s*[\d一二两三四五六七八九十]/.test(q)){note(quote,'可能是报价、假设、范围或否定表达。请另写本批已落实的数字。');continue;}
      if(noDomestic.test(q)){if(rows(order).some(r=>r.kind==='domestic' && (r.amount==='' || r.amount==null || Number(r.amount)!==0)))note(quote,'已有境内料件行，与这段说明冲突。请先核对明细。');else add('noDomestic',true,quote,'已确认无境内采购');continue;}
      const actor=/^(?:我们是|实际由|由)?([\u3400-\u9fffA-Za-z0-9（）()·]{2,40}(?:有限公司|股份公司|集团|工厂|合作社))(进口|境内采购|国内采购)(.+)$/.exec(q);
      if(actor){add('company',actor[1],quote,'经营主体');q=actor[2]+actor[3];}
      const processed=/^(?:随后|再)?在海南(?:岛内)?(?:生产|加工|制造)(?:成|为)([\u3400-\u9fffA-Za-z0-9()（）·-]{1,35})$/.exec(q);
      if(processed){add('product',processed[1],quote,'加工后的成品');add('spec',q,quote,'生产工艺说明','请补充本批实际工序。');continue;}
      const delivery=/^(?:然后|随后|最后|再|成品|本批|从海南)*(?:销售到|销往|卖到|运往|交付至|发往|卖给)(?:中国)?([\u3400-\u9fffA-Za-z·]{2,24})$/.exec(q);
      if(delivery){add('destination',delivery[1],quote,'交付目的地','仍需在资格项核对此批销售流向。');continue;}
      if(/^(?:在海南|本批|我们|工序|工艺|实际工序)*(?:仅(?:仅)?|只是|只做|只进行|只)(?:进行|做)?(?:更换包装|换包装|重新包装|贴标|粘贴标签|去壳)(?:和贴标)?$/.test(q)){add('spec',q,quote,'实际工艺说明','微小处理需单独核对，系统不会为此确认资格。');continue;}
      const named=/^(?:本批|本单|本次|成品的)?(产品名称|产品名|产品|成品名称|成品|企业名称|公司名称|企业|公司|规格型号|产品规格|规格|型号|用途|工艺流程|工艺|交付目的地|目的地|客户要求|合同约束|客户约束)\s*(?:[：:]|为|是|叫)\s*(.+)$/.exec(q);
      if(named) {
        const path=/企业|公司/.test(named[1])?'company':/目的地/.test(named[1])?'destination':/要求|约束/.test(named[1])?'constraint':/规格|型号|用途|工艺/.test(named[1])?'spec':'product';
        if(named[2].length<=180)add(path,named[2].trim(),quote,fieldInfo(path,order).label);
        else note(quote,'描述过长，请缩小到一个字段。');
        continue;
      }
      if(qual.test(q)){note(quote,'请在资格、备案、回执或税率字段以本批凭据人工核对。','办理或税务线索');continue;}
      if(unitOnly.test(q)||foreign.test(q)||/[-−负]\s*\d|(?:并非|不要|没有|不采用|扣除|退回|上批|上月|去年|往年|历史|他厂|另一批|别单)/.test(q)){note(quote,'单价、外币、否定或其他批次金额不能直接作为本批人民币总额。');continue;}
      const amounts=Array.from(q.matchAll(moneyRE)), money=amounts.length===1?amount(amounts[0]):null;
      if(amounts.length>1 || (amounts.length===1 && money===null)){note(quote,'本句金额不唯一或金额精度不支持，请逐项说明。');continue;}
      if(clauses.length===1 && explicitFieldPath){
        const focusedLine=/^materials\.(\d+)\.amount$/.exec(explicitFieldPath);
        const trimmed=q.replace(/^(?:整批|整单|本批)?\s*(?:人民币|CNY|RMB|[¥￥])?\s*/i,'').replace(/元整$/,'元');
        if(money!==null && trimmed===amounts[0][0] && (explicitFieldPath==='sale'||focusedLine)){
          if(explicitFieldPath==='sale')add('sale',money,quote,'整批内销价','按您明确选中的整批内销价字段解释。');
          else {
            const i=Number(focusedLine[1]),r=rows(order)[i];
            if(!r || !['import','domestic'].includes(r.kind) || (r.kind==='domestic' && order.noDomestic===true) || (present(r.currency) && !['CNY','RMB'].includes(String(r.currency).toUpperCase())) || currentMatches(order,rowkey(r)).length!==1)note(quote,'这行的币种、来源或同名批次尚待分清，请先核对料件行。');
            else add(explicitFieldPath,money,quote,(r.name||'料件 '+(i+1))+' · 整批金额','按您选中的本行整批人民币金额解释。',{index:i,row:clone(r),identity:rowkey(r)});
          }
          continue;
        }
        if(explicitFieldPath==='quantity'){
          const count=new RegExp('^('+numberPart+')\\s*(?:件|个|套|台|只|支)$').exec(q);
          if(count){const n=integer(count[1]);if(n!==null && n>0)add('quantity',String(n),quote,'合格交付件数','按您选中的本批成品交付数量解释。');else note(quote,'请填写正整数交付件数。');continue;}
        }
      }
      const n=q.match(new RegExp('^(?:(?:本批|本单|整批|成品|已确认|合格))*\\s*(?:交付数量|交付件数|数量|交付|出货|共计交付|共计|共)\\s*(?:为|是|[:：])?\\s*('+numberPart+')\\s*(件|个|套|台|只|支)(?:成品)?$'));
      if(n){const quantity=integer(n[1]);if(quantity!==null && quantity>0)add('quantity',String(quantity),quote,'合格交付数量');else note(quote,'请明确整批合格交付件数。');continue;}
      if(/(?:内销(?:成交)?(?:价格|总价|价|金额|货值|收入)?|销售总价|成交总价|整批售价|整单售价|整批销售价)/.test(q)) {
        if(money!==null && !/(?:料件|原料|辅料|运费|物流|加工费|含税|扣款|发票价)/.test(q))add('sale',money,quote,'整批内销价');
        else note(quote,'请写明本批人民币成交总额及其计价口径。');
        continue;
      }
      const src=/^(?:(?:这批货|这批|本批|本单|本次|我们|实际|使用|采购了|采购|投入|采用|已用|用了|用的|原材料[：:]|原料[：:])\s*)*(进口|境内(?:采购)?|国内采购)\s*(.*)$/.exec(q);
      if(src) {
        const kind=src[1]==='进口'?'import':'domestic';
        let name=src[2];
        if(amounts.length){const off=q.indexOf(src[2],src.index+src[0].length-src[2].length);
          const tail=q.slice(amounts[0].index+amounts[0][0].length);
          if(tail.trim() && !/^(?:整|人民币|合计|整批)$/.test(tail.trim())){note(quote,'金额后还有其他约束，请逐项说明。');continue;}
          name=q.slice(off,amounts[0].index);
        }
        name=name.replace(/^(?:料件|原料|材料)?(?:名称)?\s*[:：]\s*/,'').replace(/(?:为|是|人民币|[:：=\s])+$/,'').replace(/(?:的)?(?:整批|本批|本单)?(?:采购)?(?:未税总额|不含税金额|总成本|总金额|总额|总价|合计|金额|货值|成本|共计|计价|价格|价款|用了|为|共|计|[:：])\s*$/u,'').trim();
        if(!name && money!==null)name=kind==='import'?'进口料件':'境内采购料件';
        if(!name || name.length>50 || fiscalWords.test(name) || /[?？=+%％]|含税|合计含|已完税|保税区|税款|税率|没有|未使用|\d\s*(?:件|个|吨|千克|箱|包)|(?:和|与|及).*(?:包装|料件|原料)|(?:售价|出口|交付|境内|进口|内销价)/.test(name.replace(/^(进口料件|境内采购料件)$/,'')) || (!amounts.length && /\d.*(?:万|元|块)|[。！？]|[0-9]$/.test(name))){note(quote,'无法确定本行的料件名称和整批人民币金额。');continue;}
        const identity=key(kind,name),matches=currentMatches(order,identity);
        const mixedScope=rows(order).some(r=>r.kind===kind && rowkey(r)!==identity && (aggregate(kind,name)||aggregate(kind,r.name)));
        if(mixedScope){note(quote,'现有料件行与本次合计可能覆盖同一批投入，请先拆分或核对，避免重复计价。');continue;}
        if((kind==='domestic' && order.noDomestic===true) || matches.length>1){note(quote,'与现有无境内料件声明或多项同名明细冲突，请指明批次。');continue;}
        if(matches.length===1){
          const {r,i}=matches[0];
          if(money!==null && present(r.currency) && !['CNY','RMB'].includes(String(r.currency).toUpperCase())){note(quote,'已有行按外币及计征汇率核算，先人工核对币种。');continue;}
          if(money!==null)add('materials.'+i+'.amount',money,quote,name+' · 整批金额','逐行核实来源及含税口径。',{index:i,row:clone(r),identity});
          else note(quote,'同品名、同来源料件已存在，金额仍须向用户核实。',name);
        }else add('materials.+',{kind,name,amount:money===null?'':money},quote,(kind==='import'?'进口':'境内')+' · '+name,money===null?'只记录品名与来源，整批金额待补。':'请核对整批金额与企业凭证。',{identity,noDomestic:order.noDomestic===true});
        continue;
      }
      if(amounts.length || /(?:件|单价|售价|原料|境内|进口|[0-9])/.test(q))note(quote,'请写清属于哪个字段、哪种料件及金额单位。');
    }
    const seen=new Map();
    for(const p of list.filter(x=>x.status==='ready')){
      const k=p.path==='materials.+'?p.anchor.identity:p.path;
      const record=seen.get(k)||[];record.push(p);seen.set(k,record);
    }
    for(const group of seen.values())if(group.length>1)for(const p of group){p.status='review';p.reason='同一段输入对同一字段有多条记录，请分清批次或指定一个数值。';}
    for(const kind of ['import','domestic']){
      const adding=list.filter(p=>p.status==='ready' && p.path==='materials.+' && p.value.kind===kind);
      if(adding.length>1 && adding.some(p=>aggregate(kind,p.value.name)))for(const p of adding){p.status='review';p.reason='本段同时有料件合计与逐项金额，先核对是否已包含，避免重复计入。';}
    }
    const domestic=list.filter(p=>p.status==='ready' && (p.value?.kind==='domestic' || p.anchor?.row?.kind==='domestic' || p.path==='noDomestic'));
    if(domestic.some(p=>p.path==='noDomestic') && domestic.some(p=>p.path!=='noDomestic'))for(const p of domestic){p.status='review';p.reason='同一笔说明同时声明无境内料件并列出境内料件。';}
    if(present(order.product) && list.some(p=>p.path==='product' && norm(p.value)!==norm(order.product))){
      for(const p of list){if(p.status==='ready'){p.status='review';p.reason='原话的成品与当前工单不同，请在对应产品工单核对整段输入。';}}
    }
    if(/(?:上述|上面|以上|前面|这些|刚才|这只是|只是个?|仅作|仅供)(?:的?(?:数字|内容|数据|金额))?(?:全都|都|仅|只|是|为|供|作|属于|个|一个|参考)*(?:示例|举例|假设|参考|报价|估计|计划|例子)|(?:不是|不属于)(?:我们)?(?:这单|本单|这一批|本批)(?:货|业务|的)?[。！!\s]*$/.test(text)){
      for(const p of list)if(p.status==='ready'){p.status='review';p.reason='原文同时说明这些数字只是示例或属于其他业务，需要真实本单数据。';}
    }
    return list;
  }
  function validateCandidates(text, order, candidates) {
    if(!Array.isArray(candidates) || typeof text!=='string')return [];
    const local=extract(text,order,'',{scope:'public'}), accepted=new Map();
    for(const c of candidates) {
      if(!c || attestations.has(c.path) || typeof c.quote!=='string' || !c.quote.trim() || !text.includes(c.quote))continue;
      const hit=local.find(p=>p.status==='ready' && p.quote.includes(c.quote) && p.path===c.path && (p.path==='materials.+'?
        p.value.name===c.value?.name && p.value.kind===c.value?.kind && String(p.value.amount)===String(c.value?.amount??''):
        String(p.value)===String(c.value)));
      if(hit)accepted.set(hit.id,hit);
    }
    return Array.from(accepted.values());
  }
  function apply(order,proposals,selectedIds=[]) {
    const result=clone(order),undo={orderId:order.id??null,entries:[]},applied=[],conflicts=[];
    const selected=new Set(selectedIds);
    if(!Array.isArray(result.materials))result.materials=[];
    for(const p of Array.isArray(proposals)?proposals:[]) {
      if(!selected.has(p.id))continue;
      let reason='';
      if(p.source!=='user' || p.status!=='ready' || p.orderId!==(order.id??null))reason='该建议需重新在当前工单核对。';
      else if(attestations.has(p.path) && !disclosedValue(p))reason='本条自述的字段或取值与用户原文不一致。';
      else if(p.path==='receipt' && p.value==='confirmed' && (!p.anchor?.expectedProof || result.receiptProof!==p.anchor.expectedProof))reason='请同时核对并选入原文对应的本批确认编号。';
      else if(p.path==='materials.+'){
        const r=p.value, identity=p.anchor?.identity;
        if(!r || !['import','domestic'].includes(r.kind) || !r.name || identity!==rowkey(r) || currentMatches(result,identity).length)reason='同名同来源料件已经存在或已被手工修改。';
        else if(rows(result).some(old=>old.kind===r.kind && (aggregate(r.kind,r.name)||aggregate(r.kind,old.name))))reason='现有料件合计与待添明细范围重叠，请核对。';
        else if(r.kind==='domestic' && result.noDomestic===true)reason='本单现在已确认无境内采购，先核对新料件。';
        else {
          const row={kind:r.kind,name:r.name,amount:r.amount};
          result.materials.push(row);
          undo.entries.push({path:p.path,index:result.materials.length-1,identity,after:clone(row),id:p.id,label:p.label});
        }
      } else if(/^materials\.\d+\.amount$/.test(p.path)) {
        const anchor=p.anchor, index=Number(p.path.split('.')[1]);
        if(anchor?.index!==index || !equal(result.materials[index],anchor.row) || currentMatches(result,anchor.identity).length!==1)reason='原料件已被手工修改、移位或删除。';
        else if(result.materials[index].kind==='domestic' && result.noDomestic===true)reason='原料件与已确认无境内采购冲突。';
        else {
          result.materials[index].amount=p.value;
          undo.entries.push({path:p.path,before:clone(p.before),index,identity:anchor.identity,after:p.value,id:p.id,label:p.label});
        }
      } else if(writable.has(p.path)) {
        if(!equal(get(result,p.path),p.before))reason='字段在草稿生成后已被修改。';
        else if(p.path==='noDomestic' && rows(result).some(r=>r.kind==='domestic' && (!present(r.amount)||Number(r.amount)!==0)))reason='现有境内料件行与无境内采购声明冲突。';
        else {
          const hadChecks=result.checks!=null;
          setValue(result,p.path,p.value);
          undo.entries.push({path:p.path,before:clone(p.before),after:p.value,id:p.id,label:p.label,hadChecks});
        }
      } else reason='此字段须在原工单手动核实。';
      if(reason)conflicts.push({id:p.id,label:p.label,path:p.path,reason});else applied.push(p);
    }
    return {order:result,applied,conflicts,undo};
  }
  function disclosedValue(p){
    if(typeof p.quote!=='string')return false;
    let matched=false;
    disclosure(p.quote,p.path,(path,value)=>{if(p.path===path && p.value===value)matched=true;});
    return matched;
  }
  function revert(order,undo) {
    const result=clone(order), reverted=[],conflicts=[];
    if(!undo || !Array.isArray(undo.entries) || (order.id??null)!==undo.orderId)return {order:result,reverted,conflicts:[{reason:'撤销记录不属于这笔订单。'}]};
    for(const entry of [...undo.entries].reverse()) {
      let reason='';
      if(entry.path==='materials.+'){
        const found=currentMatches(result,entry.identity);
        if(found.length!==1 || !equal(found[0].r,entry.after))reason='新增料件已被再次编辑，不覆盖手工修改。';
        else result.materials.splice(found[0].i,1);
      }else if(/^materials\.\d+\.amount$/.test(entry.path)) {
        const found=currentMatches(result,entry.identity);
        if(found.length!==1 || !equal(found[0].r.amount,entry.after))reason='料件金额已被再次编辑，不覆盖手工修改。';
        else if(entry.before===undefined)delete found[0].r.amount;
        else found[0].r.amount=entry.before;
      }else if(writable.has(entry.path) && equal(get(result,entry.path),entry.after)){
        if(entry.before!==undefined)setValue(result,entry.path,entry.before);
        else if(entry.path.startsWith('checks.')){
          delete result.checks[entry.path.slice(7)];
          if(!entry.hadChecks && !Object.keys(result.checks).length)delete result.checks;
        }else delete result[entry.path];
      }else reason='本字段在应用之后已改变，不覆盖手工修改。';
      if(reason)conflicts.push({id:entry.id,label:entry.label,path:entry.path,reason});else reverted.push(entry);
    }
    return {order:result,reverted,conflicts};
  }
  function assessment(order={}, supplied) {
    const data=supplied || calc.calculate(order), tax=data.tax || data;
    const hard=tax.review==='存在不符条件' || tax.dateState==='historical';
    const pending=tax.review!=='条件自述符合' || tax.rate===null || tax.conflicts.length>0;
    const receipt=tax.receiptRecorded===true;
    const no=hard || tax.pass===false;
    const title=no?'本批无法按这组条件适用 T001':pending?'能否免进口关税仍待核实':receipt?'已记录本批确认编号，可按本批回执估算进口关税':'可按本单条件预计免进口关税，待本批确认编号';
    const math=tax.rate===null?'本批数据或适用时点尚不足以确认比例':tax.rate.toFixed(2)+'%，'+(tax.pass?'达到 30%':'低于 30%');
    const state=no?'不符合':pending?'待核实':receipt?'已记录回执':'预计符合';
    const layers=[
      {label:'价格与 30% 门槛',state:tax.pass===null?'待补数据':tax.pass?'达到':'未达到',detail:math},
      {label:'本批适用条件',state:tax.review,detail:tax.outstanding.length?tax.outstanding.join('；'):'企业已记录本批流向、进口监管、主体备案、加工及例外排查结果。'},
      {label:'海关办理凭据',state:tax.receipt,detail:tax.conflicts.length?tax.conflicts.join('；'):receipt?'核查录入的编号与本批货物一致，并按确认编号办理纳税申报。':'办理加工增值申报后，核对本批内销免征进口关税确认编号。'},
      {label:'本批进口关税',state,detail:title+'。进口环节增值税、消费税按适用情形另核。'}
    ];
    const next=[...new Set([...tax.issues,...tax.outstanding,...(!receipt && !no?['取得并核对本批内销免征进口关税确认编号。']:[])])];
    return {title,state,layers,next};
  }
  return {fieldInfo,extract,validateCandidates,apply,revert,assessment};
});


