/* Local-only order intake. Every selectable proposal keeps its verbatim source and original field value. */
(function(root, factory) {
  const calc=typeof module!=='undefined' && module.exports ? require('./engine.js') : root.HainanCalc;
  const moneyText=typeof module!=='undefined' && module.exports ? require('./batch-money.js') : root.HainanBatchMoney;
  const api=factory(calc,moneyText);
  if(typeof module!=='undefined' && module.exports)module.exports=api;
  root.HainanGuide=api;
})(globalThis, function(calc,moneyText) {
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
    'checks.salesFlow':['销售流向','核对货物交付地和销售日期。2026年11月2日起，符合琼财税〔2026〕986号条件的岛内销售参照二线加工增值规则。直接出口另核。','销售合同、运输单与二线申报资料。'],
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
    taxBasis:['采购金额口径','核实到厂价是否含国内增值税。含税的需填发票税率，未知时先不判断比例。','采购发票及到厂运保费明细。'],
    registryStatus:['名录查询结果（企业填写）','对照动态名录的企业和品项。未查到时可记录另行取得的依据，本站未作官方核验。','动态名录、认定码与本批采购凭证。'],
    localAmount:['拟扣除海南自产金额','仅已认定且能匹配本批的自产货物可扣，金额须在本行不含税采购额以内。','海南采购发票只能证明采购；还须核认定码、生产批号、数量、采购价。'],
    recognized:['本批自产认定自核','逐行核实认定码和本批料件。勾选只记录企业自核，采购凭证本身不能证明自产认定。','认定记录、生产批号及对应采购数量和价格。'],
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
  function materialIdentity(name){
    const full=norm(name).replace(/^进口/,''),m=/^(东南亚|南亚|东亚|欧洲|欧盟|北美|南美|越南|泰国|印尼|印度尼西亚|菲律宾|马来西亚|印度|日本|韩国|德国|美国|澳大利亚)(?:原产|生产|产地|产|的)?(.+)$/.exec(full);
    return {name:full,base:m?m[2]:full,origin:m?m[1]:''};
  }
  function matchingRows(o,kind,name){
    const exact=currentMatches(o,key(kind,name));if(exact.length||kind!=='import')return exact;
    const desired=materialIdentity(name);
    return rows(o).map((r,i)=>({r,i})).filter(({r})=>{
      const known=materialIdentity(r.name);return r.kind===kind&&known.base===desired.base&&(!known.origin||!desired.origin);
    });
  }
  const aggregate=(kind,name)=>/^(?:(?:采购)?(?:原料|材料|料件|用料|原材料)|采购|投入|成本|本批)?(?:合计|总额|总金额|总价)?$/.test(key(kind,name).split('|')[1]);
  const ids=s=>{let hash=2166136261;for(const ch of s)hash=Math.imul(hash^ch.charCodeAt(0),16777619);return (hash>>>0).toString(36);};
  const rows=o=>Array.isArray(o.materials)?o.materials:[];
  const currentMatches=(o,identity)=>rows(o).map((r,i)=>({r,i})).filter(x=>rowkey(x.r)===identity);
  const noDomestic=/^(?:(?:本单|本批|本次|我们|这批|本票|已确认|确认|确实|实际|明确|经核实|也|且|并|另外|已核对))*[：:\s]*(?:无|没有|未使用|未采购)(?:任何)?(?:境内|国内)(?:采购)?(?:的)?(?:料件|材料|用料|料|采购)(?:投入)?$/;
  const unclear=/(?:拟(?!合)|计划|预计|预估|约为|约|大约|估计|待定|待核|暂估|还没|不确定|可能|暂按|假如|如果|假设|例如|举例|示例|比如|参考报价|询价|报价|区间|介于|上限|下限|不到|至少|不超过|左右|以上|以下|是否|听说|不是|并非|并未|非实际|未确认|不含(?:税)?金额不详|[?？~～至]|\d\s*[-–—]\s*\d)/;
  const foreign=/(?:美[元金]|港[元币]|日[元币]|欧元|英镑|新加坡元|澳元|泰铢|新币|韩元|外币|USD|EUR|HKD|JPY|SGD|GBP|AUD|[$€£])/i;
  const unitOnly=/(?:单价|每(?:个|件|只|吨|公斤|千克|箱|套|米|台|批)|[元块]钱?\s*[\/／]\s*(?:个|件|只|吨|公斤|千克|箱|套|米|台))/;
  const moneyMention=new RegExp(numberPart+'\\s*(?:亿|万|千)?(?:元|块钱)|'+numberPart+'万(?:$|[^件台套只])|^(?:为|是|约)?\\s*'+numberPart+'$');
  // Accept only a named batch total. A named component, unit quote, conditional price
  // or ambiguous repetition remains available for the user to clarify on its page.
  function intakeAmounts(text,issues={}) {
    return intakeQuote(text,issues).amounts;
  }
  function intakeQuote(text,issues={}) {
    const amounts={}, seen=new Set();
    let agreed=false;
    const labels=moneyText.labels;
    const clauses=moneyText.normalize(moneyText.withPriceNotes(text)).split(/[,，。、；;\n]|(?<=[！？!?])/u);
    let scenario=false;
    for(const part of clauses){
      const clause=part.trim();
      // A plan to open a facility does not itself turn later stated order amounts into examples.
      if(/(?:比如|举例|例如|若按)|^(?:假设|假如|如果)(?:[：:]|$)|(?:假设|假如|如果)(?:价格|进口|境内|国内|销售|内销|本批|整批|料件)/.test(clause))scenario=true;
      if(/^(?:回到本单|实际本批|实际订单|实际成交)/.test(clause))scenario=false;
      if(noDomestic.test(clause)){
        if(!scenario&&!seen.has('domestic'))amounts.domestic='0';
        else delete amounts.domestic;
        seen.add('domestic');continue;
      }
      const raw=clause.replace(/^(?:(?:我们|这票|本票|这批|本批|本单|整批|整单|实际|本次)[货的]*)+/,'');
      const bare=raw!==clause&&/^(?:售价|卖价|成交价)/.test(raw)&&/(?:整批|整单|本批|本票|这批)/.test(clause)?'整批'+raw:raw;
      for(const [key,label] of Object.entries(labels)){
        const prefix=new RegExp('^'+label).exec(bare);
        if(!prefix)continue;
        const tail=bare.slice(prefix[0].length).trim();
        const reason=moneyText.entryIssue(bare);
        if(reason)issues[key]=reason;
        // A goods description such as “进口零件，在海南组装” is not a competing price.
        const quotesMoney=/(?:金额|总额|价|成本|合计|费用|人民币|待定|待核|不详|未知)/.test(prefix[0]+tail)||moneyMention.test(tail)||foreign.test(tail);
        if(!quotesMoney&&!unitOnly.test(tail))continue;
        if(seen.has(key)){delete amounts[key];continue;}
        seen.add(key);
        if(scenario || unclear.test(clause) || foreign.test(clause) || unitOnly.test(clause) || moneyText.taxIncluded(clause))continue;
        const m=new RegExp('^(?:合计|总计|共计|为|是|人民币|CNY|RMB|[ ：:￥¥])*('+numberPart+')\\s*(亿元|万元|千元|元|块钱|万)(?:人民币|整)?$','i').exec(tail);
        if(m){
          const value=amount(m);
          if(value!==null){
            amounts[key]=value;
            // 只认通过本批人民币金额校验的同一个标签，别处出现“成交”不改变这笔售价。
            if(key==='sale')agreed=prefix[0].includes('成交');
          }
        }
      }
    }
    return {amounts,saleBasis:amounts.sale===undefined?'':agreed?'agreed':'target'};
  }
  const qual=/(?:备案|回执|确认编号|税率|税号|关税|保税|已完税|一般贸易|贸易救济|HS编码|认定码|免税资格|鼓励类|只(?:是|做)?(?:换包装|贴标)|仅(?:换包装|贴标))/i;
  const fiscalWords=/^(?:税额|关税|税费|税率|报关单|许可证|配额|环节|价格指数|单价|增值税)/;
  const attestations=new Set(['checks.salesFlow','checks.importRegime','checks.process','checks.filing','checks.enterprise','checks.exclusions','receipt','receiptProof']);
  const terms={yes:'企业自述已核对符合',no:'企业自述不符合',unknown:'待核实',mainland:'从海南进入内地',island:'海南岛内销售',export:'从海南直接出口',bonded:'全部为保税进口料件',zero:'全部为零关税进口料件',mixedEligible:'均为已核保税或零关税料件',paid:'全部已缴清进口税',domesticOnly:'全部为境内流通料件',mixedUnknown:'混合来源待逐项核实',none:'尚未取得确认回执',submitted:'已提交，待回执',confirmed:'企业自述已取得并核对本批回执'};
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
    const clauses=moneyText.withPriceNotes(text).split(/[。；;\n]|、(?=进口|境内|国内采购)|(?<=[！？!?])|(?<!\d)[,，]|[,，](?!\d)|(?:以及|另外|同时|并且|和)(?=(?:本批|整批|进口|境内|国内采购|内销价|产品规格))/u).map(q=>q.trim()).filter(Boolean);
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
      q=moneyText.normalize(q);
      if(q.includes(moneyText.invalid)){note(quote,moneyText.needAmount);continue;}
      if(moneyText.taxIncluded(q)&&/(?:内销|售价|卖价|成交价|销售总价)/.test(q)){note(quote,moneyText.needBasis);continue;}
      if(!hypothetical && canAttest && disclosure(quote,'',add))continue;
      if(hypothetical || unclear.test(q) || /[\d一二两三四五六七八九十万千百]\s*到\s*[\d一二两三四五六七八九十]/.test(q)){note(quote,'可能是报价、假设、范围或否定表达。请另写本批已落实的数字。');continue;}
      if(noDomestic.test(q)){if(rows(order).some(r=>r.kind==='domestic' && (r.amount==='' || r.amount==null || Number(r.amount)!==0)))note(quote,'已有境内料件行，与这段说明冲突。请先核对明细。');else add('noDomestic',true,quote,'已确认无境内采购');continue;}
      const issuer=/^(?:我是|我们是|我司是|我们来自)([\u3400-\u9fffA-Za-z0-9（）()·]{2,40}(?:有限公司|股份公司|集团|工厂|合作社))(?:的)?$/.exec(q);
      if(issuer){add('company',issuer[1],quote,'经营主体');continue;}
      const actor=/^(?:我们是|实际由|由)?([\u3400-\u9fffA-Za-z0-9（）()·]{2,40}(?:有限公司|股份公司|集团|工厂|合作社))(进口|境内采购|国内采购)(.+)$/.exec(q);
      if(actor){add('company',actor[1],quote,'经营主体');q=actor[2]+actor[3];}
      const joined=/^((?:(?:本批|本单|我们|采购|使用|投入|采用)?(?:进口|境内采购|国内采购))[^，。；]{1,70}?)(?:来|并|后)?((?:(?:运|送)?到海南|在海南|运抵海南)(?:岛内)?(?:后|再)?(?:加工|生产|制造|压榨|榨汁)(?:成|为)?[^，。；]{0,55})$/.exec(q);
      if(joined){
        q=joined[1];const flow=joined[2];
        const product=intakeProduct(flow);
        if(product)add('product',product,quote,'加工后的成品');
        add('spec',flow,quote,'生产工艺说明','请核实本批真正采用的工序。');
      }
      const processed=/^(?:随后|再)?在海南(?:岛内)?(?:生产|加工|制造)(?:成|为)([\u3400-\u9fffA-Za-z0-9()（）·-]{1,35})$/.exec(q);
      if(processed){
        const product=intakeProduct(q);
        if(product)add('product',product,quote,'加工后的成品');
        add('spec',q,quote,'生产工艺说明','请补充本批实际工序。');continue;
      }
      const delivery=/^(?:然后|随后|最后|再|成品|本批|从海南)*(?:内销到|内销至|销售到|销往|卖到|运往|交付至|发往|卖给)(?:中国)?([\u3400-\u9fffA-Za-z·]{2,24})$/.exec(q);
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
        if(/(?:到海南|在海南|用于|然后|再加工|进行加工|制成|销往|内销到|经加工)/.test(name)){note(quote,'本句将工序或流向与料件连写，请核实实际投入品名。');continue;}
        const matches=matchingRows(order,kind,name),identity=matches.length===1?rowkey(matches[0].r):key(kind,name);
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
    for(const group of seen.values())if(group.length>1){
      const allRows=group.every(p=>p.path==='materials.+'),amounts=new Set(allRows?group.map(p=>p.value.amount).filter(present):[]);
      const repeated=group.every(p=>equal(p.value,group[0].value))||allRows&&amounts.size<=1;
      if(repeated){const keep=allRows?group.find(p=>present(p.value.amount))||group[0]:group[0];keep.quotes=[...new Set(group.map(p=>p.quote))];for(const p of group)if(p!==keep)list.splice(list.indexOf(p),1);}
      else for(const p of group){p.status='review';p.reason='同一段输入对同一字段有多条记录，请分清批次或指定一个数值。';}
    }
    const imported=list.filter(p=>p.status==='ready'&&p.path==='materials.+'&&p.value.kind==='import');
    for(const p of imported){
      const info=materialIdentity(p.value.name);p.materialIdentity=info;
      if(info.origin)continue;
      const related=imported.filter(x=>{const m=materialIdentity(x.value.name);return m.origin&&m.base===info.base;});
      if(related.length===1&&(!present(p.value.amount)||!present(related[0].value.amount)||p.value.amount===related[0].value.amount)){
        const precise=related[0];precise.quotes=[...new Set([...(precise.quotes||[precise.quote]),...(p.quotes||[p.quote])])];
        if(!present(precise.value.amount)&&present(p.value.amount)){precise.value.amount=p.value.amount;precise.quote=p.quote;}
        list.splice(list.indexOf(p),1);
      }else if(related.length){p.status='review';p.reason='同名进口品有不同来源、批次或金额，须按批核对。';}
    }
    for(const kind of ['import','domestic']){
      const adding=list.filter(p=>p.status==='ready' && p.path==='materials.+' && p.value.kind===kind);
      if(adding.length>1 && adding.some(p=>aggregate(kind,p.value.name)))for(const p of adding){p.status='review';p.reason='本段同时有料件合计与逐项金额，先核对是否已包含，避免重复计入。';}
    }
    const domestic=list.filter(p=>p.status==='ready' && (p.value?.kind==='domestic' || p.anchor?.row?.kind==='domestic' || p.path==='noDomestic'));
    if(domestic.some(p=>p.path==='noDomestic') && domestic.some(p=>p.path!=='noDomestic'))for(const p of domestic){p.status='review';p.reason='同一笔说明同时声明无境内料件并列出境内料件。';}
    if(present(order.product) && list.some(p=>p.path==='product' && norm(p.value)!==norm(order.product))){
      for(const p of list){if(p.status==='ready'){p.status='review';p.reason='描述中的成品与这笔业务不同，请在对应产品的测算中核对。';}}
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
      if(p.source!=='user' || p.status!=='ready' || p.orderId!==(order.id??null))reason='请结合这批货重新核对这条建议。';
      else if(attestations.has(p.path) && !disclosedValue(p))reason='本条自述的字段或取值与用户原文不一致。';
      else if(p.path==='receipt' && p.value==='confirmed' && (!p.anchor?.expectedProof || result.receiptProof!==p.anchor.expectedProof))reason='请同时核对并选入原文对应的本批确认编号。';
      else if(p.path==='materials.+'){
        const r=p.value, identity=p.anchor?.identity;
        if(!r || !['import','domestic'].includes(r.kind) || !r.name || identity!==rowkey(r) || matchingRows(result,r.kind,r.name).length)reason='同名同来源料件已经存在或已被手工修改。';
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
      } else reason='请回到原测算核实这一项。';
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
    const hard=tax.review==='存在不符条件' || (tax.dateState==='historical'&&!tax.islandScope);
    const pending=tax.review!=='条件自述符合' || tax.rate===null || tax.conflicts.length>0 || tax.ruleEvidence?.status!=='verified';
    const receipt=tax.receiptRecorded===true;
    const no=tax.islandScope&&tax.islandScope.state!=='inForce'?false:hard || tax.pass===false;
    const title=no?'本批按已填条件不能享受加工增值免进口关税':tax.islandScope?tax.islandScope.detail:pending?'能否免进口关税仍待核实':receipt?'已记录本批确认编号，可按本批回执估算进口关税':'可按本单条件预计免进口关税，待本批确认编号';
    const math=tax.rate===null?'本批数据或适用时点尚不足以确认比例':'本批加工增值率'+calc.formatValueAddedRate(tax.rate,tax.pass);
    const state=no?'不符合':pending?'待核实':receipt?'已记录回执':'预计符合';
    const layers=[
      {label:'价格与 30% 门槛',state:tax.pass===null?'待补数据':tax.pass?'达到':'未达到',detail:math},
      {label:'本批适用条件',state:tax.review,detail:tax.outstanding.length?tax.outstanding.join('；'):'企业已记录本批流向、进口监管、主体备案、加工及例外排查结果。'},
      {label:'规则原件',state:tax.ruleEvidence?.status==='verified'?'本轮已核对':'待核当期原件',detail:tax.ruleEvidence?.detail||'等待业务日适用原件。'},
      {label:'海关办理凭据',state:tax.receipt,detail:tax.conflicts.length?tax.conflicts.join('；'):tax.islandScope?'核对本笔岛内销售的购销主体、日期、申报及税款凭据。':receipt?'核查录入的编号与本批货物一致，并按确认编号办理纳税申报。':'办理加工增值申报后，核对本批内销免征进口关税确认编号。'},
      {label:'本批进口关税',state,detail:title+'。进口环节增值税、消费税按适用情形另核。'}
    ];
    const next=[...new Set([...tax.issues,...tax.outstanding,...(!receipt && !no && !tax.islandScope?['取得并核对本批内销免征进口关税确认编号。']:[])])];
    return {title,state,layers,next,risks:tax.risks||[],cases:data.remediation?.cases||[]};
  }
  // Only operating facts about the current or contemplated plant identify the counterfactual.
  function suggestCompareMode(text) {
    const s=String(text||'').normalize('NFKC');
    const planned=/(?:拟|准备|考虑|计划|想要?|打算|希望|假如|如果|要不要|是否).{0,9}(?:来|到|在|落户)?海南.{0,5}(?:新建|设厂|建厂|建工厂|办厂|投产|设立工厂|设立生产线|开厂)|(?:迁|转移|搬)(?:厂|生产线|生产基地)?(?:去|到|往|至)海南/.test(s);
    const existing=/(?:已经|已在|一直|目前|现有|原来|一直以来|早已|此前|本来|之前|现在).{0,6}海南.{0,12}(?:生产|加工|组装|投产|运营|供货|烘焙)|海南(?:工厂|厂区|生产线).{0,8}(?:已投产|一直|已在|已经|现有)|(?:目前|已经|原来|一直).{0,3}在岛内.{0,7}(?:加工|生产|组装)|(?:已经)?在海南(?:已有|有)(?:一家|一间|自己的)?工厂/.test(s);
    const currentMainland=/(?:目前|现在|原来|原本|一直|此前|之前)(?:都|是)?在(?!海南|岛内)[^，,。！？]{2,9}?(?:生产|组装|加工|制造|烘焙)/.test(s) && /海南.{0,8}(?:加工|组装|生产|制造|烘焙)/.test(s);
    if(existing&&(planned||currentMainland))return null;
    return existing?'island':planned||currentMainland?'mainland':null;
  }

  // Only carry an explicitly named output into the order. Imported components,
  // destinations and generic remarks about doing processing cannot name it.
  function intakeProduct(text) {
    const raw=String(text||'').normalize('NFKC');
    // Stop at a quotation or hypothetical within a sentence; earlier facts still belong to the speaker.
    const otherContext=/(?:听说|据说|举例|例如|比如|假设|假如|如果|要是|(?:他人|别人|人家|对方|客户|供应商|公告|案例|资料|他们|她们)(?:方|里|中)?(?:刚才|之前)?(?:说|称|要求|表示|提到|写))/u;
    const clauses=(raw.match(/[^。；;！？!?\n]+[？?]?/gu)||[])
      .filter(sentence=>!/(?:不属于|不是|并非)(?:我们?|我厂|本批|本单)的/u.test(sentence))
      .flatMap(sentence=>sentence.split(otherContext,1)[0].split(',').map(clause=>clause.trim()));
    const producer=/^(?:我们(?:公司|工厂|企业|厂)?|我司|我厂|本(?:公司|企业|厂)|我)(?:主要|专门|刚好|正好|是|也)*(?:制造|生产|做)(?:的是)?\s*/u;
    const made=/(?:加工|组装|装配|制造|生产|压榨|榨取|研磨|烘焙|焙炒|精炼|提炼|锻造|浇铸|铸造|焊接|组焊|酿造|混配|拼配|调配|裁切|切割|冲压|编织|制|做)(?:成为|成(?![本品])|为)\s*|(?:最终产品|内销成品|成品(?:名称)?|产品(?:名称)?)(?:是|为|叫|[:：])\s*/u;
    const located=/(?:在|到)海南(?:岛内|工厂|厂里)?(?:组装|装配|加工(?!成本)|制造|生产)\s*/u;
    const soldAfter=/(?:组装|装配|制作|制备|制造|生产)(?=.{1,45}(?:以后|之后|后|然后)(?:再)?(?:内销|销往|卖到|出口))/u;
    const next=/(?:[、\s]*(?:以后|之后|然后|随后|用于|用来|并且|后|并|再)?(?:再|直接)?(?:内销|销售|销往|销至|卖往|卖给|卖到|售往|运往|发往|送往|出口)|(?:以后|之后|然后|随后|并且|后|并|再)(?:再|进行)?(?:灌装|贴标|包装|检验|检测|测试|试压)|(?:以后|之后|后)$)/u;
    const unknown=/什么|哪种|哪些|未定|没定|待定|待确认|暂未|尚未|不确定|未确定|未明确|待核|不知道|没想好|不清楚|还没|不了解|成本|费用|多少钱|关税|售价|报价|目的地|怎么|是否|能不能|或者|还是|或|、/u;
    const choices=new Set(),implied=new Set();
    for(const clause of clauses){
      const explicit=made.exec(clause);
      if(/什么|是否|能否|能不能|要不要|请问|[吗么呢？?]|^(?:听说|据说|假设)/u.test(clause))continue;
      const owned=producer.exec(clause);
      const match=explicit||located.exec(clause)||soldAfter.exec(clause)||owned;
      if(!match)continue;
      const lead=clause.slice(0,match.index);
      if(/(?:没有|不打算|不考虑|并非|不会|不能|不|未)(?:再|要|准备|在海南)?\s*$/u.test(lead))continue;
      const noun=clause.slice(match.index+match[0].length).split(next,1)[0].trim();
      const output=match===owned?noun.replace(/的$/u,''):noun;
      if(output.length<1||output.length>45||unknown.test(output)||/^(?:的?不是|并非|没有|尚未|还未)/u.test(output)||
         /^(?:后|再|然后|并|进行|销售|用于|进口|采购)|^(?:产品|商品|成品|东西|货物|生产|加工|组装|装配|包装|海南|内地|一下)$/u.test(output)||
         !/[\p{L}]/u.test(output)||!/^[\p{L}\p{N} ·×+()./\-]+$/u.test(output))continue;
      (explicit?choices:implied).add(output);
    }
    if(!choices.size&&/(?:成品|产品)(?:名称)?(?:还|尚|暂|目前)?(?:没(?:有)?(?:定|确定)|未(?:定|明确|确定)|待定|不确定)|(?:加工|做|制|生产)成(?:什么|哪种)/u.test(raw))return '';
    const outputs=choices.size?choices:implied;
    return outputs.size===1?[...outputs][0]:'';
  }

  // A preliminary screen is available while public research runs or an older draft is opened.
  function screenTrade(text, stored) {
    const raw=String(text||'').normalize('NFKC');
    if(stored && ['mainland','island','export','transit','unknown'].includes(stored.flow))return stored;
    const planned=suggestCompareMode(raw)==='mainland'&&!/(?:不去|不在|暂不|不打算|不考虑|没有计划).{0,6}海南/.test(raw);
    const processing=/(?:在|到|运到|运往)海南.{0,9}(?:生产|加工|组装|装配|制造|烘焙|榨取|灌装)|海南(?:工厂|产线|厂区).{0,8}(?:加工|生产)/.test(raw);
    const domestic=/(?:再|然后|后|产品|成品)?内销|销售?往(?:中国)?内地|销售到内地|卖(?:到|往|给)内地|运往内地/.test(raw)&&!/(?:不再|不做|没有|并非|不)(?:再|在)?内销|(?:不再|不)(?:卖|销|运)往?内地/.test(raw);
    const abroad=/(?:出口(?:到|至|境外|海外|国外)|销往(?:境外|海外|国外)|再出口|全部出口|直接出口)/.test(raw)&&!/(?:不做|不再|不|并非)出口/.test(raw);
    const transit=/(?:仅|只)(?:经|在|做|从)?海南.{0,6}(?:转运|转口|中转)|(?:经|在)海南(?:中转|转运).{0,5}(?:不加工|原样)/.test(raw);
    const local=/(?:只|仅)(?:在)?(?:海南|岛内)(?:岛内)?销售|海南岛内销售/.test(raw);
    const plant=(planned||processing)&&!/(?:不去|不在|不打算在?|暂不在?|没有计划在?).{0,3}海南.{0,5}(?:加工|组装|设厂|建厂|制造|生产)/.test(raw);
    const factory=raw.match(/(?:一家|一间|目前在|现在在|原来在)([\u3400-\u9fff]{1,8}?(?:市|县|区|州|圳|京|海|津|庆))(?:做|生产|组装|加工|制造|办厂)/);
    const directed=transit?'transit':local?'island':abroad&&!domestic?'export':domestic&&!abroad&&plant?'mainland':'unknown';
    return {flow:directed,basis:planned?'planned':processing?'stated':'unclear',currentLocation:factory?.[1]||'',product:intakeProduct(raw),plantQuote:'',salesQuote:'',processQuote:''};
  }

  function trialNumber(raw, signed=false) {
    const text=String(raw??'').trim().replace(/，/g,',');
    if(!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(text))return null;
    const value=Number(text.replace(/,/g,''));
    return (signed||value>=0)&&Number.isSafeInteger(Math.round(value*100))?value:null;
  }

  function dutyExposure(input={}) {
    if(input.quotePending)return null;
    if(input.mode==='lines')return trialNumber(input.estimate);
    if(input.mode!=='rate'){
      const paid=trialNumber(input.paid);
      return paid===null?null:Math.round(paid*100)/100;
    }
    const value=trialNumber(input.value);
    if(value===null)return null;
    const duty=moneyText.tariffCents(Math.round(value*100),input.rate);
    return duty===null?null:duty/100;
  }

  // All amounts concern the same quantity and delivery terms, in CNY per batch.
  function compareDutyTrial(input={}) {
    const duty=dutyExposure(input),extra=trialNumber(input.extra,true),base=trialNumber(input.base);
    const fields=input.mode==='rate'?['value','rate']:input.mode==='lines'?['estimate']:['paid'];
    const invalid=fields.some(k=>present(input[k])&&(k==='rate'?moneyText.tariffMicros(input[k])===null:trialNumber(input[k])===null))
      || (present(input.extra)&&extra===null) || (present(input.base)&&base===null);
    if(invalid)return {error:'请输入有效金额或税率。额外成本减少时可填负数。'};
    if(duty!==null&&base!==null&&duty>base)
      return {error:'基础关税超过现行整批综合成本。请核对金额单位，并使用包含这笔关税的同批总成本。'};
    const cents=duty!==null&&extra!==null?Math.round(duty*100)-Math.round(extra*100):null;
    if(cents!==null&&!Number.isSafeInteger(cents))return {error:'金额超出可核算范围。'};
    const net=cents===null?null:cents/100;
    if(net!==null&&base!==null&&net>base)
      return {error:'按当前数值，海南整批总成本会低于零。请核对批量和费用增减方向。'};
    const percent=net!==null&&base>0?Math.sign(net)*Math.round(Math.abs(net)/base*10000)/100:null;
    return {duty,extra,net,base,percent};
  }

  const costItems=[
    ['Logistics','整批物流费',/运费|物流费|物流成本|运输费|送货费|货运费/],
    ['Processing','整批加工费',/加工费|加工成本|组装费|代工费/],
    ['Material','整批料件成本',/料件总额|材料总额|料件成本|采购成本|原料成本/],
    ['Other','整批其他费用',/其他费用|其他成本|杂费/]
  ];
  const costBasisLabels={quote:'报价',actual:'实际发生（用户记录）',estimate:'估算'};
  // 比例已由引擎保留两位小数。即使显示精度不足，方向仍取决于按分计算的差额。
  function costPercentText(saving,percent) {
    if(!Number.isFinite(percent))return '—';
    if(percent===0 && Number.isFinite(saving) && saving!==0)return '小于 0.01';
    return Math.abs(percent).toLocaleString('zh-CN',{maximumFractionDigits:2});
  }
  function exampleDuty(order) {
    return order?.demo||/TEST[-_ ]?ONLY|虚构|假设|仅供测试|模拟|无真实凭证|演示/i.test(order?.route?.hDutyProof||'');
  }
  function complianceLimit(fig){
    const {baseCost,hCost,costSaving:gap}=fig;
    if(![baseCost,hCost,gap].every(Number.isFinite))return '';
    const cash=v=>v.toLocaleString('zh-CN',{maximumFractionDigits:2})+' 元';
    const calculation='\n\n按同一批次、同一交付数量，现行成本减海南成本为 '+cash(baseCost)+' − '+cash(hCost)+' ＝ '+cash(gap)+'。';
    if(gap<0)return '**海南方案已经多花 '+cash(-gap)+'。**还需再降这么多才持平。'+calculation;
    if(gap===0)return '**目前持平。**其他不变，海南方案再增加任何合规费用都会更贵。'+calculation;
    return '**新增合规费 '+cash(gap)+'时持平。**其他不变，超过 '+cash(gap)+'就比现行方案多花。'+calculation+
      '海南方案加上这笔费用后，'+cash(hCost)+' ＋ '+cash(gap)+' ＝ '+cash(baseCost)+'。';
  }
  // 只读成本问题。用分比较，独立方案不从当前订单补金额。
  function complianceQuestion(raw,fig={}){
    const q=moneyText.normalize(String(raw||'').trim()).replace(/\s+/g,'');
    const distinction=/(?:节税|税额|关税差|少缴)/.test(q)&&/净(?:改善|节省|省)|成本差/.test(q);
    if(!distinction&&(!/合规(?:成本|费)/.test(q)||!/省|贵|花|降幅|差多少|划算|持平|改善|打平/.test(q)))return null;
    if(/改为|改成|填入|预览|录入|如何填/.test(q))return null;
    const independent=/独立|另一笔|另一单|另外一批|无关|不用本单|不沿用|脱离本单|新假设/.test(q);
    const tell=answer=>({answer,independent});
    const cash=cents=>(cents/100).toLocaleString('zh-CN',{maximumFractionDigits:2})+' 元';
    const cents=n=>Number.isFinite(n)&&Number.isSafeInteger(Math.round(n*100))?Math.round(n*100):null;
    const delta=n=>n===0?'持平，净改善为 0 元':(n>0?'净省 ':'多花 ')+cash(Math.abs(n));
    const base=independent?null:cents(fig.baseCost),plan=independent?null:cents(fig.hCost);
    if(distinction&&!independent&&!/合规(?:成本|费)/.test(q)){
      if(base===null||plan===null)return tell('关税差额只比较税款。整批净改善还要扣除其他新增成本，先补两边的整批成本再比较。');
      const duty=cents(fig.dutySaving),net=base-plan;
      const total='两边的总成本相减，'+cash(base)+' − '+cash(plan)+' ＝ '+cash(net)+'。';
      if(duty===null)return tell('整批净改善为 '+cash(net)+'。'+total+'缺少单独核实的两边关税，不能把净改善直接当作节税额。');
      const rest=duty-net;
      return tell((rest===0?'关税差额和净改善恰好相等，都是 '+cash(net)+'。这批的其他成本合计相同。':
        '关税差额 '+cash(duty)+'，净改善 '+cash(net)+'。海南其他成本合计比现行方案'+(rest>0?'增加 ':'减少 ')+cash(Math.abs(rest))+'。')+'\n\n'+total);
    }
    const entries=[...q.matchAll(new RegExp(moneyRE.source,'gu'))];
    const clarify=()=>tell('请明确合规费由哪一边承担，以及同批、同一数量下尚未计入的人民币总额。'+
      (independent?'独立试算还要分别写出现行总成本和海南总成本，不沿用本单。':'按次、按年、外币和已经包含的费用不能直接再加。'));
    // 只把本批尚未入账的净额加一次。未含和已含不可共用同一个判断。
    const basis=q.replace(/(?:尚未|还没(?:有)?|未|没有|不)(?:包?含|包括|计[入进]|算[进入在]|列[入在]|记[入在])/g,'尚无');
    if(/(?:已(?:经)?|原本|本来|之前|原来).{0,6}(?:包?含|包括|计[入进]|算[进在入]|列[入在]|记[入在]|在.{0,8}(?:成本|费用|报价))|(?:含|包括|计入|算进)在.{0,8}(?:成本|费用|报价)/.test(basis))
      return tell('已计入的合规费不要重复相加。请核对原成本明细，只按尚未计入的差额试算。');
    if(/(?:两[方边]|双方|两种方案).{0,5}(?:都|各|均|新增)|各自|分别[加增]|均[需要]|承担|分摊|分担|报销|补贴|返还|补偿|代付|垫付|平摊/.test(q.replace(/(?:我方|我们|本企业|本公司)(?:全额|全部)?承担/g,'')))
      return tell('请明确两边各自最终承担的金额。只算本批尚未计入、扣除代付或报销后自己实际增加的费用。');
    if(/(?:每|按)[年月日次件吨箱套台人]|年度|全年|季度|多次|分期|美元|欧元|港币|[¥$%/]/.test(q))return clarify();
    if(!entries.length&&!independent&&!/\d|美元|每件|每年/.test(q))return null;
    if(entries.length!==(independent?3:1)||/[-−负]|不(?:增加|新增)|取消|减少|或者|[至到]$/.test(q)||
       /\d/.test(q.replace(new RegExp(moneyRE.source,'gu'),'')))return clarify();
    const prices={};
    let currentFee=false;
    for(const entry of entries){
      const prefix=q.slice(0,entry.index);
      const name=/(?:新增|增加|另加|额外|再加)(?:一笔)?合规(?:费(?:用)?|成本)(?:为|是|共|合计)?$/.test(prefix)?'extra':
        /现行(?:方案)?(?:整批)?总?成本(?:为|是)?$/.test(prefix)?'base':
        /海南(?:方案|加工)(?:整批)?(?:总?成本)?(?:为|是)?$/.test(prefix)?'plan':'';
      const value=amount(entry),n=value===null?null:cents(Number(value));
      if(!name||n===null||n<0||Object.hasOwn(prices,name))return clarify();
      if(name==='extra'){
        // 只查金额所在分句，避免把后面的“比现行”误当支出方。
        const subject=prefix.split(/[，,。；;？?]/).pop();
        currentFee=/现行|基准|内地|原方案|现有做法/.test(subject);
        if(currentFee&&(/海南|享惠/.test(subject)||!/海南|享惠/.test(q)))return clarify();
      }
      prices[name]=n;
    }
    const {extra,base:a=base,plan:b=plan}=prices;
    if(![a,b,extra].every(Number.isSafeInteger))return clarify();
    if(currentFee){
      const adjusted=a+extra;
      if(!Number.isSafeInteger(adjusted))return clarify();
      return tell('**海南方案相对现行'+delta(adjusted-b)+'。**新增费用只算在现行做法，海南成本不变。'+
        '\n\n现行成本 '+cash(a)+' ＋ 新增合规费 '+cash(extra)+' ＝ '+cash(adjusted)+'。海南方案 '+cash(b)+'。没有改动本单。');
    }
    const total=b+extra;
    if(!Number.isSafeInteger(total))return clarify();
    return tell('**'+delta(a-total)+'。**'+(independent?'独立试算，不使用本单。':'按本批试算，其他成本不变。')+
      '\n\n海南方案 '+cash(b)+' ＋ 新增合规费 '+cash(extra)+' ＝ '+cash(total)+'。现行成本 '+cash(a)+'。没有改动本单。');
  }
  function costSideLabels(order) {
    return order.route?.compareMode==='island'?{h:'海南享惠方案',base:'海南现行做法'}:{h:'海南加工方案',base:'现行基准方案'};
  }

  function parseCostEdit(text,order={},pickedSide) {
    const s=String(text||'').normalize('NFKC').trim();
    const matches=costItems.filter(([, , pattern])=>pattern.test(s));
    const reject=message=>({message});
    // 金额清晰并不表示同意编辑。疑问、否定、引用及相对变化必须在选路线前停下。
    const intent=s.replace(/\s+/g,'').replace(/不含税|不锈钢/g,'');
    if(/不|别|勿|禁止|取消|撤[回销]|暂[停缓]|作废|放弃|保持|维持|保留原|无[须需]|拒绝|无需|暂且|推迟|假[设如定]|举例|例子|仅供|如果|试算|模拟|假使|要是|想看|只看|[?？吗呢么]|请问|咨询|询问|可否|能否|是否|能不能|如何|何时|怎样|多少|未确认|再加|再减|追加|差价|贵(?!州)|便宜|我在想|仅询价|能把|[嘛吧]|(?:加|减|涨|降|多|少)(?:了|上|去)?(?=[\d零〇一二两三四五六七八九十百千万亿])/.test(intent))
      return reject('没有生成修改。要改成本，请只写确定的路线、费用和整批总额，核对后再确认。');
    if(!['mainland','island'].includes(order.route?.compareMode))return reject('请先在整批成本比较里选择比较对象，再录入这个方案的成本。');
    if(matches.length!==1 || /关税|销售收入|售价|卖价|单价|内销价/.test(s))return reject('请一次说明一条路线的一项整批成本，例如“海南整批物流费报价1.8万元”。');
    if(/每[件套箱吨千公]|每公斤|[元块]\s*[/／]|美元|美金|欧元|港币|港元|日元|汇率|[%％$¥€£]|(?:增加|减少|降低|节省|省了|便宜了|贵了|差额|涨到.*以内|上浮|上调|下调|下降|涨了|降了|比.{0,8}[多少贵便宜]|另加|另减)|[负－-]\s*\d|不到|超过|以上|以下|至少|范围|上限|下限|[~～至]|是否|是不是|还没|尚未|未(?:实际|最终)?(?:支付|结算|发生)|不是|没有实际|[?？]/.test(s))return reject('请给出整批人民币总额。单价、外币、调整幅度和区间不能直接替换整批金额。');
    const clean=s.replace(/(?<![\d,.])\d{1,3}(?:,\d{3})+(?:\.\d+)?(?![\d,.])/g,num=>num.replaceAll(',',''));
    const amounts=[...clean.matchAll(new RegExp(moneyRE.source,'g'))];
    if(amounts.length!==1 || /[\d]|[一二两三四五六七八九十百千万]\s*(?:到|至|和|或)/.test(clean.replace(new RegExp(moneyRE.source,'g'),'')))return reject('请保留一项明确的金额并注明元、千元或万元，每个字段单独确认。');
    const value=amount(amounts[0]);
    if(value==null||!Number.isSafeInteger(Math.round(Number(value)*100)))return reject('金额超出精度或写法不明确，请按人民币元重新填写。');
    const [suffix,label]=matches[0],labels=costSideLabels(order);
    const namedBase=String(order.route?.baseLabel||'').trim();
    const separatePlaces=/(?:从|由).{1,12}(?:到|至|往)/.test(s);
    const basePlace=namedBase.replace(/(?:一般贸易|现有工厂|加工方案|加工路线|加工厂|工厂|路线|方案).*$/,'').trim();
    const mainland=order.route?.compareMode==='mainland';
    const b=/基准(?:方案|路线)?|现行(?:方案|路线|做法|待遇)|享惠前|申请前/.test(s)||(!separatePlaces&&mainland&&/内地(?:工厂|方案|路线)|原(?:路线|方案)/.test(s))||(!separatePlaces&&namedBase.length>1&&s.includes(namedBase))||(!separatePlaces&&mainland&&basePlace.length>1&&s.includes(basePlace));
    const h=/享惠后|申请后|享惠方案/.test(s)||(!separatePlaces&&mainland&&/海南/.test(s));
    const side=['h','base'].includes(pickedSide)?pickedSide:h!==b?h?'h':'base':null;
    if(!side)return {needsSide:true,labels,message:'这笔'+label+'属于哪一边？'};
    const key=side+suffix;
    const basis=/已(?:经)?(?:支付|结算|付清)|实付|实收|实际(?:发生|支付|结算|支出)|账单金额/.test(s)?'actual':/报价|报了|开价|询价|报出/.test(s)?'quote':'estimate';
    return {key,label:labels[side]+' · '+label,value,basis,orderId:order.id,mode:order.route?.compareMode||'',before:order.route?.[key]??'',beforeBasis:order.route?.costBasis?.[key]??''};
  }

  function applyCostEdit(order,proposal) {
    const p=proposal,route=order?.route||{};
    if(!p||!costItems.some(([suffix])=>p.key==='h'+suffix||p.key==='base'+suffix)||!Object.hasOwn(costBasisLabels,p.basis)||!/^\d+(?:\.\d{1,2})?$/.test(p.value)||!Number.isSafeInteger(Math.round(Number(p.value)*100))||p.orderId!==order.id||p.mode!==(route.compareMode||'')||p.before!==(route[p.key]??'')||p.beforeBasis!==(route.costBasis?.[p.key]??'')){
      return {ok:false,message:'业务资料、比较方式或成本已有变化，请重新预览后确认。'};
    }
    const next=clone(order);
    next.route={...route,[p.key]:p.value,costBasis:{...route.costBasis,[p.key]:p.basis}};
    next.history=[...(next.history||[]),{at:new Date().toISOString(),title:'更新本批成本',detail:p.label+' · '+costBasisLabels[p.basis],before:{key:p.key,value:p.before,basis:p.beforeBasis},after:{key:p.key,value:p.value,basis:p.basis}}];
    return {ok:true,order:next};
  }
  function isCostRequest(text) {
    const s=String(text||'').normalize('NFKC').trim();
    return s.length<=160 && costItems.some(([, ,pattern])=>pattern.test(s)) &&
      /[0-9一二两三四五六七八九十百千]/.test(s) &&
      !/我是|我们是|想知道|集团|进口|销往|卖往|组装成|加工成|设厂|建厂|免关税|能否免|能不能免/.test(s);
  }
  return {fieldInfo,materialIdentity,extract,intakeAmounts,intakeQuote,intakeProduct,validateCandidates,apply,revert,assessment,suggestCompareMode,screenTrade,dutyExposure,compareDutyTrial,costBasisLabels,isCostRequest,parseCostEdit,applyCostEdit,costPercentText,exampleDuty,complianceLimit,complianceQuestion};
});


