/* Independent business scenarios. Public rules and in-browser arithmetic only. */
(function(root){
  'use strict';
  const calculator=root.HainanCalc;
  const context=root.HainanOrderContext;
  const insight=root.HainanVoyageInsight;
  const processing={title:'海关总署公告2025年第158号 · 第2、3、4、7、11条',url:'https://www.mofcom.gov.cn/zcfb/zgdwjjmywg/art/2026/art_5f02e313bdac4d45aca1e8358d46a98b.html'};
  const lines={title:'财关税〔2025〕12号 · 第一至三条、第十四条',url:'https://gss.mof.gov.cn/gzdt/zhengcefabu/202507/t20250722_3968309.htm'};
  const fields={imported:'进口料件价格',domestic:'境内采购料件不含税到厂价',sale:'成品内销成交价'};
  const relief='达到30%只过了比例门槛。符合其他条件的货物从海南进入内地时，仅免征进口关税。进口环节增值税、消费税照章征收，具体看商品和已缴税款。';
  const conditions='还要核对海南登记的独立法人、鼓励类产业项目、企业及料件和成品备案、未办结进口纳税手续的料件、实际加工工序和申报价格。料件与成品都要排查关税配额、贸易救济、中止减让和加征关税。只有适用的加征关税均获排除，才可排除这一项风险。其他措施仍须另核。';
  const process='按第11条，仅经过换包装、贴标、简单研磨等一种或多种微小加工的货物不适用优惠。生产中含有其中一步，不能据此一概排除。请核对完整工序和生产记录，微小加工由海南省商务厅会同省内相关单位认定。';
  function exclusions(q,scoped,hasRecord=false){
    const extraScope=/加征(?:关税)?.{0,12}排除|排除.{0,10}加征(?:关税)?/.test(q);
    const measure=extraScope||/加征(?:关税)?措施|排除(?:凭证|证明)|关税配额|贸易救济|中止关税减让/.test(q)||scoped&&/加征|配额/.test(q);
    const steps=/微小加工/.test(q)||scoped&&/贴标|换包装|重新包装|简单(?:研磨|切割)|粘贴标签/.test(q);
    if(!measure&&!steps||/美国|欧盟|出口退税|反制清单|税率查询|关税税率/.test(q))return '';
    if(!scoped&&!extraScope&&!/微小加工|第(?:十一|11)条/.test(q))return '';
    const parts=[];
    if(measure){
      const other='若涉及关税配额、贸易救济或中止关税减让义务，即使已排除加征，仍不适用这项优惠。进口料件和制成品都要查。';
      const extra='只排除一部分，或尚未查清其余措施，都不能据此按免关税报价。全部适用的加征关税均获排除，才可排除这一项。';
      const self='填写说明和勾选只记录企业自述，本机未取得官方个案核验结果。';
      const proof='请逐项对照措施公告、商品或料件的税号和原产地、有效期限及匹配本批的排除凭证。';
      if(hasRecord){
        if(/仅|只有|部分|其他项|还没查/.test(q))parts.push(extra);
      }else if(/加征|排除/.test(q)){
        const checks=/官方|核验|核实|自述/.test(q);
        const parallel=/配额|贸易救济|中止关税减让/.test(q);
        if(checks)parts.push(self);
        parts.push(...(parallel?[other,extra]:[extra,other]));
        parts.push((checks?'':self)+proof);
      }else parts.push(other);
    }
    if(steps)parts.push(process);
    return parts.join('\n\n');
  }
  const entity={title:'琼府〔2025〕40号 · 第9、10条',url:'https://hq.mof.gov.cn/tongzhitonggao/202509/t20250929_3973464.htm'};
  const timeframe='部门收到完整、有效资料后原则上5个工作日内完成审核，必要时实地核验。需补正时由单一窗口一次性告知，申报主体应在3个工作日内补齐、更正，部门收到补正资料后5个工作日内作出审核意见。省财政厅原则上按月汇总，报省政府确定名单，通过单一窗口反馈。5个工作日不等于一定获批或列入名单。';
  // 在线审核可能已逐段补足第十条。只补当前可见正文没写清的办理节点。
  function registrationReminder(answer){
    const text=String(answer).normalize('NFKC').replace(/[\s*、,]/g,'')
      .replace(/五(?=个工作日)/g,'5').replace(/三(?=个工作日)/g,'3');
    const missing=[];
    if(!/收到完整有效(?:资料|材料)(?:后|之日)?(?:起)?原则上5个工作日内(?:完成)?审核/.test(text))
      missing.push('收到完整、有效资料后原则上5个工作日内审核。');
    if(!/申报主体(?:应在|须在|在)?3个工作日内(?:补正|补齐)|补正限3个工作日/.test(text))
      missing.push('需要补正的，申报主体应在3个工作日内补齐、更正。');
    if(!/收到补正(?:资料|材料)后5个工作日内(?:作出|给出?)(?:审核)?意见/.test(text))
      missing.push('部门收到补正资料后5个工作日内作出审核意见。');
    return missing.join('');
  }
  function registration(raw){
    if(!/享惠主体|零关税.{0,8}(?:资格|主体|名单|申报)/.test(raw)||!/申报|认定|条件|流程|办理|渠道|资格|申请|区别|材料|审核|补正|时间/.test(raw))return null;
    const who='先核零关税进口主体。海南登记的独立法人企业、省内事业单位、符合核定要求的科技类或教育类民办非企业单位，可按规定申报。须均未列入经营（活动）异常名录、海关失信企业名单、严重违法失信名单。';
    const how='每月前15日通过国际贸易单一窗口填报资格申报表、签署申报承诺书。企业提交营业执照副本电子件，事业单位和民办非企业单位分别交相应法人证书或登记证书，异地登记的还须按规定提交在琼场所证明。';
    const difference='列入享惠主体名单并不等于完成加工增值备案。后一项首次申请要向省商务厅指定单位提交资料，经市县初核、省级审核和海口海关评估后向海关备案。';
    const scope=/二线|补缴|补税|税种|未达|何时生效/.test(raw)?across():[relief,conditions].join('\n\n');
    const lead='零关税享惠主体认定和加工增值备案要分开办。前者核对进口主体，后者还核对项目、料件、工艺和成品。';
    const instructions=[lead,'**谁能申报**\n'+who,'**何时办、交什么**\n'+how,
      '**从哪天算**\n'+timeframe,'**还需单独办理什么**\n'+difference].join('\n\n');
    return {topic:'零关税进口享惠主体资格',instructions,answer:[instructions,scope,process].join('\n\n'),
      reminder:registrationReminder,more:'核对主体、办理材料与第11条例外',links:[entity,lines,processing],source:'本机政策资料'};
  }
  function reference(raw,compare=false){
    if(!/累计|累加/.test(raw)||!/加工增值|上下游|两家企业|保税加工/.test(raw))return registration(raw);
    const scope='可以有条件累计，不能任意挑两家企业。先看保税进口的货物是否来自海南自贸港海关特殊监管区域或保税监管场所内的企业，或从事加工贸易的企业。再核对是否由海南境内不同备案企业在同一生产链的上下游实际加工并产生增值。';
    const formula='各企业投入的原始进口料件合计为 A，境内采购料件合计为 B。按（最终内销价 − A − B）÷（A ＋ B）× 100% 试算。内部半成品转移价用于串联批次，不能与已计入的原始投入再加一次。';
    const proof='建议先备各企业及上下游关系的备案资料、保税进口凭证、逐企料件账、领用与加工记录、转移单和最终内销单，按同一批次核对。正式材料以办理要求为准。来源或备案不明时，只能作假设试算。';
    const caution='台账或转移单齐全不等于备案和本批资格已核验。不能仅凭比例或企业自述按免税报价。';
    const taxes=/所有税|免全|全免|税种|消费税|增值税/.test(raw);
    const direct=taxes&&!compare?['不能免所有税。'+relief,caution,scope]:[scope,caution];
    return {topic:'上下游企业累计加工增值',answer:[...direct,'**哪些金额计入**\n'+formula,'**先准备哪些资料**\n'+proof,compare?across():taxes?'':relief,exclusions(raw,true)].filter(Boolean).join('\n\n'),
      reminder:'内部半成品转移价与已计入的原始料件不能重复相加。',more:'核对累计公式、投入和凭证',
      links:[{...processing,title:'海关总署公告2025年第158号 · 第2、5、7、8、11条'},...(compare?[lines]:[])],source:'本机政策资料'};
  }
  const start='财关税〔2025〕12号与海关总署2025年第158号公告自2025年12月18日封关起施行，具体按业务日期及实际申报核实。';
  function across(){
    return [
      '一线是境外进海南。先核对享惠主体名单、进口征税商品目录及禁限和特殊措施。符合条件的主体进口目录外货物，可免进口关税、进口环节增值税和消费税。',
      '二线是海南进内地。零关税货物及其制成品未达30%时，不能用加工增值免关税，通常按进口料件补缴上述三税。一线或岛内已缴、已补的对应进口税不重复补缴。岛内已缴国内环节增值税的，二线不再补缴进口环节增值税。保税等其他监管方式须另核。',
      relief,conditions,start
    ].join('\n\n');
  }
  function amountAnswer(q,values,inline=false){
    const missing=Object.keys(fields).filter(k=>!Object.hasOwn(values,k)).map(k=>fields[k]);
    if(missing.length){
      const known=Object.keys(fields).filter(k=>Object.hasOwn(values,k))
        .map(k=>fields[k]+' '+Number(values[k]).toLocaleString('zh-CN',{maximumFractionDigits:2})+' 元');
      const zero=Object.hasOwn(values,'domestic')?'':'确实没有境内采购时才请明确填 0。';
      return {answer:'独立试算还缺'+missing.join('、')+'。已识别'+known.join('、')+'。'+zero+
        '可在下一条注明“继续刚才的假设”并补齐缺项，或把三项金额放在同一条问题里重算。没有借用或改动本单。'};
    }
    const {imported,domestic,sale}=values;
    const calc=calculator.calculate({sale,materials:[{kind:'import',amount:imported},{kind:'domestic',amount:domestic}]}).tax;
    if(!Number.isFinite(calc.rate)||!calc.materialTotal)return {answer:'计入的料件总额必须大于零，各笔金额也需要在本批可计算范围内。请核对金额，没有改动本单。'};
    const exact=insight.preciseRate(sale,calc.materialTotal,calc.rate);
    if(!exact)return {answer:'请核对这三项的价格口径和精度。无法核对时不判定达标，没有改动本单。'};
    const percent=exact.replace(/\.0+%$/u,'%').replace(/(\.\d*?[1-9])0+%$/u,'$1%');
    const unit=[sale,imported,domestic].every(x=>Number(x)%100===0)?10000:1;
    const [a,b,c]=[sale,imported,domestic].map(n=>Number(n)/unit);
    const formula='金额单位为'+(unit===1?'元':'万元')+'。加工增值率＝（'+a+' − '+b+' − '+c+'）÷（'+b+' ＋ '+c+'）× 100%＝'+percent+'。';
    if(inline)return {pass:calc.pass,formula,percent,answer:formula+(calc.pass?'达到':'未达到')+' 30% 比例门槛。'};
    const verdict=calc.pass?(calc.rate===30?'恰好达到30%，比例达标。':'已超过30%，比例达标。'):'未达到30%，本情景不满足加工增值免进口关税的比例条件。';
    const empty=Number(imported)===0?'本例未列符合定义的进口投入，不能直接认定享惠。':'';
    return {pass:calc.pass,answer:formula+verdict+empty+'这是独立试算，没有改动本单。'};
  }
  function purchaseAnswer(q,purchase){
    const {values,invoice,claim,withdrawn,local,error}=purchase;
    if(error)return {answer:error};
    const money=n=>Number(n).toLocaleString('zh-CN',{maximumFractionDigits:2})+' 元';
    const price=invoice?'境内含税 '+money(invoice.amount)+' ÷（1 ＋ '+invoice.vatRate+'%）＝不含税 '+money(invoice.net)+'。':
      '以下按所列境内采购 '+money(values.domestic)+' 为不含国内增值税的到厂价试算，含运输相关费用和保险费。';
    if(!local||!values.imported||!values.sale){
      const reply=amountAnswer(q,values);
      return {...reply,answer:price+'\n\n'+reply.answer};
    }
    // 只减少条件情景的计入额，不生成虚拟认定码、回执或记录。
    const net=Math.round(Number(values.domestic)*100),deduct=Math.round(Number(claim)*100);
    if(!withdrawn&&deduct>net)return {answer:price+'扣除额 '+money(claim)+' 超过本行不含税采购金额，暂不计算扣除后的比例。请核对本批金额。没有修改本单。'};
    const before=amountAnswer(q,values,true);
    const replies=[];
    if(!withdrawn&&claim&&deduct>0){
      const counted=String((net-deduct)/100);
      const after=amountAnswer(q,{...values,domestic:counted},true);
      const result=item=>item.percent+'，'+(item.pass?'达到':'未达到')+' 30%';
      if(before.percent&&after.percent){
        replies.push('不扣除为 '+result(before)+'。若本批符合扣除条件，为 '+result(after)+'。资格待核。');
        replies.push(price+'若扣除 '+money(claim)+'，境内计入 '+money(counted)+'。');
        replies.push('未扣除的算式。'+before.formula+'\n扣除后的算式。'+after.formula);
      }else replies.push(price,before.answer,after.answer);
    }else{
      replies.push('不扣除时，'+before.answer,price);
      replies.push(withdrawn?'按本次说明不计自产扣除。':'如需比较扣除情景，请另列本批符合条件的自产货物金额。');
    }
    replies.push('请核对加工增值备案、动态公开名录、认定码和本批次凭证。企业自述不能代替官方认定。本机未核验资格，没有修改本单。');
    return {answer:replies.join('\n\n')};
  }
  // 只为本机核对提供类型和状态。原单号、金额、凭证原文均不进入咨询数据。
  function measureContext(order,scope){
    if(!order?.id||scope!=='order:'+order.id||order.demo||String(order.voyage?.story||'').startsWith('模拟询单｜'))return null;
    const applied=calculator.explicitMeasureReview(order), review=calculator.exclusionReview(order);
    const waived=order.voyage?.exceptions==='waived';
    return {labels:applied.labels,conflict:applied.conflict,state:review.state,recorded:review.recorded,
      pending:review.pending||waived,clear:order.measures?.additional==='clear',hit:order.voyage?.exceptions==='hit'};
  }
  function measureAnswer(q,record){
    if(!record||!/(?:本单|本票|本批|这单|这批|这票|这笔|当前.*记录)/.test(q)||
      !(/(?:加征|排除(?:记录|凭证|证明|依据|措施)|贸易措施|贸易救济|关税配额)/.test(q)||
        (record.labels.length||record.pending||record.hit)&&/免(?:进口)?关?税报价/.test(q))||
      !/(?:判断|能否|能不能|可以|还缺|是否|什么|为何|为什么|核对|[?？])/.test(q))return '';
    let status;
    if(record.labels.length)status='本单已标记'+record.labels.join('、')+'适用。'+(record.conflict?
      '这与总项记录冲突，请在专业台核对两处记录。':'按当前记录不适用加工增值免进口关税。');
    else if(record.hit)status='本单记录有尚未排除的贸易措施，请回专业台核对适用品项。';
    else if(record.pending)status=record.state==='self'?'本单已记录企业逐项自核，官方个案结果仍待核实。':
      record.recorded?'本单已记录排除说明，全部适用措施和凭证仍待核实。':'本单主张加征排除，仍缺本批排除凭证。';
    else status=record.clear?'本单企业自述不涉及加征。仍须核实其余贸易措施及其他享惠条件。':'本单尚未核实是否适用加征关税。';
    return status+'不能仅据此按免税报价。请逐项核对全部适用措施的公告、商品和料件税号、原产地、有效期限以及对应本批的排除凭证。'+
      '本机未作官方个案核验。另有配额、贸易救济或中止关税减让义务时，排除加征不能消除其他限制。';
  }
  function chainTrial(q,compare){
    const rules=reference(q,compare);
    const items=context.chainAmounts(q);
    const materials=[];
    if(items)for(const key of ['imported','domestic'])for(const amount of items[key])materials.push({kind:key==='imported'?'import':'domestic',amount});
    const t=items&&calculator.calculate({sale:items.sale[0],materials}).tax;
    const valid=t&&Number.isFinite(t.rate)&&t.materialTotal>0;
    let lead='还不能可靠区分各家的原始投入和转移价。请按企业分列原始进口、境内料件、转移价，另列最终内销价。未用当前订单补数。';
    if(valid){
      const money=n=>Number(n).toLocaleString('zh-CN',{maximumFractionDigits:2});
      const rate=insight.preciseRate(items.sale[0],t.materialTotal,t.rate);
      lead='按列出的原始投入试算，累计加工增值率为 '+rate+'，'+(t.pass?'达到':'未达到')+' 30% 的比例门槛。不能据此按免税报价。'+
        '\n\n单位为元。原始进口 '+items.imported.map(money).join(' ＋ ')+'，境内采购 '+items.domestic.map(money).join(' ＋ ')+'。'+
        '（'+money(items.sale[0])+' − '+money(t.importTotal)+' − '+money(t.domesticTotal)+'）÷ '+money(t.materialTotal)+' × 100%。'+
        '转移价 '+items.transfer.map(money).join('、')+' 不重复计入。请核实各家原始投入有无漏项，以及估价口径是否一致。没有改动本单。';
    }
    return {answer:lead+'\n\n'+rules.answer,independent:true,source:'独立试算 · 本机政策资料',links:rules.links};
  }
  function answer(raw,record,prior){
    if(!calculator||!context||!insight)return null;
    const q=String(raw||'').normalize('NFKC').trim();
    const subject=registration(q);
    if(subject&&!/(?:元|万元|整批金额)/.test(q))return null;
    const separate=/(?:独立|另一个|另一家|单独|另举|新的?假设|换个假设|另算一|教学示例|无关|脱离本单|不沿用|不(?:使用|讨论|读取|参照|考虑)(?:本单|这批|当前订单))/u.test(q);
    // 提到上一题并不表示同意沿用金额。只接受句首明确续算、无撤回或切单的补充。
    const referencePhrase=q.match(/^[^,。;?！!\d]{0,9}(?:刚才|上(?:一条|个|次|一问))[^,。;?！!\d]{0,18}(?:假设|例子|试算)(?=[,。;:!?\s])/u)?.[0];
    const resume=referencePhrase&&/^(?:请)?(?:还是|继续|沿用|接着|承接|补充|仍按|接上)/.test(referencePhrase)&&
      !/不(?:要|用|沿用|再|接|按|继续|算)|别|无需|取消|放弃|作废|新(?:的)?假设|另一个|本单|这批|写入|保存到|换个/.test(q);
    const example=separate||!!referencePhrase||context.isScenario(q)&&!/本批|本单|这批|原单|这笔|当前订单/.test(q);
    const scoped=/加工增值|增值率|增值比例|(?:达|满|超过|至少|不足|低于|门槛|≥)\s*(?:到)?\s*(?:30(?:\.0+)?%|百分之三十)/u.test(q);
    const compare=/(?:一线|零关税)/u.test(q)&&/(?:二线|加工增值|补缴|补税|内销|未达)/u.test(q)&&(!subject||/二线|补缴|补税/.test(q));
    const tax=scoped&&/税种|免税|免.{0,5}税|税.{0,4}免|增值税|消费税|照章|补税|缴税/u.test(q)&&!/毛利率|税率30%|首付|预付|出口退税|利润率/u.test(q);
    const input=example?context.scenarioAmounts(q.slice(referencePhrase?.length||0).replace(/补充为|补填为/g,'为')):{};
    const append=resume&&prior&&Object.keys(input).length>0&&Object.keys(input).every(k=>Object.hasOwn(fields,k)&&!Object.hasOwn(prior.values,k));
    const values=append?{...prior.values,...input}:input;
    const count=Object.keys(fields).filter(k=>Object.hasOwn(values,k)).length;
    const trial=example&&((separate||referencePhrase)&&count>0||count>=2)&&(scoped||tax||count===3||resume);
    if(!separate&&/(?:把|将).{0,15}(?:改成|改为|填为|设为)/.test(q))return null;
    const basis=append?prior.question+'\n'+q:q;
    // 单独提取假设中的前提，复用专业台对已完税、备案和微小加工的判断。绝不传入实际订单。
    const chain=example&&/累计|累加/.test(q)&&/加工增值|上下游|两家企业|保税加工/.test(q)&&/\d\s*(?:亿|万|元)/.test(q);
    const flags=trial||chain?calculator.calculate({question:basis.split(/[,，、。;；\n]/).join('\n')}).tax.risks:[];
    const has=code=>flags.some(item=>item.code===code&&item.state==='stated');
    function combined(result){
      const note=has('filing')?'备案未完成，不能直接按免税报价。请先核对企业、工艺、料件和成品的备案。':'';
      const only=has('process')?'若实际仅有微小加工，即使算到 30% 也不适用加工增值免关税。':'';
      const micro=has('process')&&!result.answer.includes(process)?process:'';
      return {...result,answer:[note,only,result.answer,micro,subject?.instructions].filter(Boolean).join('\n\n'),
        links:subject?[...result.links,entity]:result.links};
    }
    if(has('paid'))return combined({independent:true,source:'独立试算 · 本机政策资料',
      answer:['如果所列进口料件全部已完税，不能把它们当作未办结进口税收缴纳手续的料件计算这项优惠。请按报关单区分完税、保税与零关税货物，核清实际投入再算。没有改动本单。',
        compare?across():tax?relief:''].filter(Boolean).join('\n\n'),links:compare?[processing,lines]:[processing]});
    if(chain)return combined(chainTrial(q,compare));
    if(/(?:两家|上下游|累计)/.test(q)&&!compare)return null;
    const purchase=example&&!append&&(scoped||count>=2)?context.purchaseScenario(q):null;
    if(purchase){
      const source=calculator.sources.find(row=>row.id==='H2');
      const reply=purchaseAnswer(q,purchase);
      const rules=source?{title:'琼府办〔2025〕34号 · 第2、4、7、9、17、18条',url:source.url.split('#')[0]}:null;
      const references=[processing,purchase.local||/自产/.test(q)?rules:null,compare?lines:null].filter(Boolean);
      return combined({...reply,independent:true,source:'独立试算 · 本机政策资料',links:references,
        answer:[reply.answer,compare?across():tax?relief:'',exclusions(q,scoped),tax&&!compare?conditions:''].filter(Boolean).join('\n\n')});
    }
    const current=!example&&!trial&&!compare?measureAnswer(q,record):'';
    const exception=[exclusions(basis,scoped,!!current),current].filter(Boolean).join('\n\n');
    if(!trial&&!compare&&!exception){
      if(!tax)return null;
      if(/本批|这批|本票|本单|我的|这单|当前订单/u.test(q)&&!/(?:所有|全部|增值税|消费税|税种)/.test(q))return null;
    }
    const outcome=trial?amountAnswer(basis,values):{};
    if(append)outcome.answer='沿用上一条独立假设中已列的金额，补入本次缺项。'+outcome.answer;
    if(trial&&count<3&&!append)outcome.scenario={values,question:q};
    const full=trial||!exception||/税种|增值税|消费税|所有税|免全|全免|其他条件|免(?:什么|哪[几些]?)税/.test(q);
    const detail=!exception&&/工序|加工步骤|研磨|排除/u.test(q)?'\n\n'+process:'';
    const lead=!trial&&!compare&&/所有税|免全|全(?:都|部)?免/.test(q)?'不能免所有税。':'';
    const parts=compare?[across(),exception]:full?
      [lead+relief,exception,conditions+detail]:[exception];
    return combined({...outcome,independent:trial||example,answer:[outcome.answer,...parts].filter(Boolean).join('\n\n'),
      source:trial?'独立试算 · 本机政策资料':current?'本单记录 · 本机政策资料':'本机政策资料',links:compare?[lines,processing]:[processing]});
  }
  root.HainanProcessingConsult={answer,measureContext,reference,registration,timeframe,process,relief,conditions};
})(globalThis);
