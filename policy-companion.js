// 与政策正文共用同一份题库。助手只接收公开题目，不从业务页提取上下文。
(() => {
  'use strict';
  const book = window.HainanPolicyCases;
  const guide = window.HainanPolicyGuide;
  const topics = new Map((book?.cases || []).map(topic => [topic.id,topic]));
  const menus = new Map([
    ['',       ['海南封关政策', 'supply', 'reexport', 'income']],
    ['buy',    ['采购与供货', 'supply', 'equipment', 'resale']],
    ['make',   ['生产与出口', 'processing', 'reexport', 'transit']],
    ['operate',['售后与经营', 'repair', 'offshore', 'income']]
  ]);
  const prompts = ['这项政策怎么用？', '有什么依据？', '下一步做什么？'];
  const unavailable = {key:'unavailable',label:'海南封关政策',intro:'暂时没能载入这项政策，请回到目录重选。'};
  const plain = text => text.normalize('NFKC').replace(/\s+/gu,'').replace(/[?。!]+$/u,'');
  const matches = (text,label) => plain(text) === plain(label);
  const alternate = option => '换成「'+option.label+'」呢？';

  function context() {
    const route = guide?.current();
    if (!route || !topics.size || !book.sources) return unavailable;
    if (!route.id) {
      const menu = menus.get(route.group);
      if (!menu) return unavailable;
      const [label,...ids] = menu;
      return {key:'menu/'+route.group,label,
        intro:'可以直接问，也可以点下面的问题。在线提问请别写公司名、单号和金额。',
        suggestions:ids.map(id=>topics.get(id)?.short)};
    }
    const topic = topics.get(route.id);
    const index = route.variant;
    const option = Number.isInteger(index) && topic?.variants[index];
    if (!option) return unavailable;
    return {key:topic.id+'/'+index, label:topic.short+' · '+option.label, topic, option,
      intro:'你选了「'+option.label+'」。在线提问请别写公司名、单号和金额。',suggestions:prompts};
  }

  function local(answer,refs=[],extra={}) {
    const links = [...new Set(refs)].map(key=>book.sources[key]).filter(Boolean)
      .map(item=>({title:item.label,url:item.url}));
    return {answer,links,source:'本机政策资料 · 核对至 '+book.checked,...extra};
  }
  function next(topic,index=0) {
    return {code:'policy-'+topic.id,label:'查看「'+topic.variants[index].label+'」',open:()=>guide.go(topic.id,index)};
  }
  function overview(topic) {
    const lines = topic.variants.map(v=>'**'+v.label+'**　'+v.verdict);
    return local([topic.scope+'　'+topic.lead,...lines].join('\n\n'),topic.variants.flatMap(v=>v.refs),{next:next(topic),procedure:topic.id==='reexport'?'export':undefined});
  }
  function conditions(topic,option,explain=true) {
    const selected = '**'+option.label+'**　'+option.verdict;
    const context = topic.scope+'　'+topic.lead;
    return [selected,option.timing,explain && option.detail,context].filter(Boolean).join('\n\n');
  }
  // review 只判断本机能答的范围。等对话任务建立后才读取公开名录，筛词留在本机。
  function publicProcedures(question,publicText,localOnly=false) {
    if (!question || question.length>300) return null;
    const q=plain(question).replace(/[“”「」『』"']/gu,'').replace(/一件事/gu,'一回事');
    const subject=/(?:零关税(?:进口)?(?:享惠)?主体|享惠主体)(?:资格)?(?:认定)?/u;
    const filing=/加工增值(?:内销)?(?:免(?:征)?(?:进口)?关?税)?(?:企业)?备案/u;
    const who=subject.test(q),file=filing.test(q);
    const unnamed=!who&&!file;
    const catalogue=/名录|自产|本地产/u.test(q);
    if (unnamed && !(catalogue && /两(?:项|个|种|道)?手续/u.test(q))) return null;
    const compare=/一回事|同一|一样|相同|区别|区分|不同|差别|差异|分别|各自|对比|比较|等于|等同|代替|替代|还(?:需要?|要|得|用)/u;
    const rest=q.replace(subject,'?').replace(filing,'?');
    const specific=who ? /条件|申报|受理|申请材料|申请渠道/u.test(rest) : /首次|初次/u.test(rest);
    const asksHow=!unnamed && /办理|申请|材料|去哪|哪[里儿]办|在哪办|怎么办|渠道|受理|手续|流程/u.test(rest);
    const procedure=who&&file?'both':who?'subject':file?'filing':undefined;
    if (!asksHow && ((who && file || unnamed) ? !compare.test(q) : !specific)) return null;
    // 首页命中隐私保护时，只取固定的公开办理说明。原句不用于名录筛选或在线追问。
    if (localOnly && !unnamed) {
      const rules=window.HainanProcessingConsult;
      const entry=who ? rules?.registration('享惠主体认定') : firstFiling(rules);
      const scope='问题只留在本机。仅说明公开手续，未核验企业、金额或本批资格。'+
        (catalogue?'名录部分未查询。请另用公开品名查名录。':'')+'其他问题请省去业务细节后另问。';
      return {answer:(entry?.answer||'暂时无法读取办理依据。')+'\n\n'+scope,links:entry?.links||[],
        source:'本机政策资料 · 未外发',independent:true,noQuery:true,procedure};
    }
    if (/(?:本|这)[单票批家]|我司|我们|公司|订单|金额|报价|税率|所得税|增值税|消费税|免.{0,5}税|最新|联网|在线|上网|实时|计算|测算|出口|补税/u.test(rest) ||
        !publicText(q,300,{policy:true}) || window.HainanContactPrivacy?.hasBusinessDetails(q)) return null;
    if (!catalogue && /另外|顺便/u.test(rest)) return null;
    const rules=window.HainanProcessingConsult;
    const entry=unnamed ? {answer:'你想比较哪两项手续？告诉我名称，我可以分别说明要满足什么条件、去哪办、看哪份文件。'} :
      who ? rules?.registration('享惠主体认定') : firstFiling(rules);
    if (!entry && !catalogue) return null;
    const reply={answer:entry?.answer||'暂时打不开办理手续的文件，我还不能确认怎么办。请稍后重试。',links:entry?.links||[],
      source:'本机政策资料 · 问题未外发',independent:true,procedure};
    if (catalogue) {
      const query=window.HainanRegistry?.intent(rest,{mixed:true});
      reply.withRegistry=()=>includeRegistry(reply,query);
    }
    return reply;
  }
  function firstFiling(rules) {
    const filing=topics.get('processing')?.variants[0];
    if (!filing || !rules?.conditions) return null;
    return local(['**加工增值首次备案**\n'+filing.next+'审核包括市县初核、省级审核和海口海关评估。',
      '先确认企业是否在海南登记、是否具有独立法人资格、加工项目是否属于鼓励类，以及实际做哪些工序。具体要交什么、能否通过，请问受理单位。',
      '**办好备案后，这批货就能免关税吗？**\n'+rules.relief+'\n'+rules.conditions].join('\n\n'),filing.refs);
  }
  async function includeRegistry(reply,query) {
    let listing;
    if (query && window.HainanRegistry?.lookup) {
      try { listing=await window.HainanRegistry.lookup(query); }
      catch { listing=null; }
    }
    return {answer:reply.answer+'\n\n**海南自产货物名录**\n'+(listing?.answer||'这次没能查到名单。请重新打开名录，或直接查看公告。'),
      links:[...reply.links,...(listing?.links||[])],registry:listing?.registry||(window.HainanRegistry?.lookup?{kind:'supplier',filter:''}:undefined),
      procedure:reply.procedure,source:listing?.source?'本机政策资料 · '+listing.source:reply.source,independent:true};
  }
  function known(question,{topic,option},publicText) {
    if (topic) {
      if (matches(question,prompts[0]) || matches(question,topic.short) || matches(question,topic.title))
        return local(conditions(topic,option),option.refs,{procedure:topic.id==='reexport'&&option===topic.variants[0]?'export':undefined});
      const proof = topic.evidence;
      if (matches(question,prompts[1]) || matches(question,proof.label)) {
        const contrast = proof.scenario && proof.scenario!==option.label ? '另一个情形 · '+proof.scenario+'\n' : '';
        return local(conditions(topic,option)+'\n\n'+contrast+'**'+proof.label+'**\n'+proof.text,[...option.refs,...proof.refs]);
      }
      if (matches(question,prompts[2]) || matches(question,'下一步')) {
        const channel = book.channels?.[option.channel];
        const help = channel ? '\n'+channel.label+' '+channel.number : '';
        const reply = local(option.next+'\n\n可以问'+option.contact+'\n“'+option.ask+'”'+help+
          '\n\n'+conditions(topic,option,false),option.refs);
        if (channel) reply.links.push({title:'核对号码 · '+channel.label,url:channel.url});
        if (option.singleWindow && book.singleWindow) reply.links.push({title:book.singleWindow.label,url:book.singleWindow.url});
        return reply;
      }
      const index = topic.variants.findIndex(v=>matches(question,v.label)||matches(question,alternate(v)));
      if (index>=0) {
        const selected = topic.variants[index];
        return local(conditions(topic,selected)+'\n\n'+selected.next,selected.refs,
          selected===option ? {} : {next:next(topic,index)});
      }
    }
    for (const item of topics.values()) {
      if (matches(question,item.short) || matches(question,item.title)) return overview(item);
    }
    return publicProcedures(question,publicText,!publicQuestion(question,publicText));
  }

  // 只查公开题库。无法外发或在线核对失败时，仍可按业务方向查看办前条件。
  // 不放宽外发检查，不从聊天或当前订单补入资料，也不将用户的原句拼进下一问。
  function screening(question) {
    if (!question || question.length>300) return;
    const q=plain(question);
    const rules=window.HainanProcessingConsult;
    const domestic=topics.get('processing'), abroad=topics.get('reexport'), income=topics.get('income');
    if (!rules || !domestic || !abroad || !income) return;
    const factory=/设厂|建厂|建生产线|搬厂|开厂|投产/u.test(q);
    const exportPlan=window.HainanAnswerGuide?.exportTopic(question);
    const inland=/内地|内销|二线/u.test(q) || !exportPlan && /加工增值|增值率/.test(q);
    const corporate=/企业所得税|企税/u.test(q);
    const lines=[],refs=[],choices=[];
    function add(topic,body,keys) {
      lines.push(body);
      refs.push(...keys);
      choices.push(topic.short);
    }
    if (factory && /海南|岛内/u.test(q)) {
      lines.push('仅凭政策还不能决定设厂。先选一种代表产品，列出进口料件、实际工序和销售去向。用原厂作对照，问清两地运费、交期、厂房和合规成本，再决定是否值得试单。');
    }
    if (inland && (factory || /加工|装配|组装|增值率|30%/u.test(q) && /免.{0,4}税|增值税|消费税|税种|关税|享惠/u.test(q))) {
      const v=domestic.variants[0];
      add(domestic,'**卖内地**　'+rules.relief+'\n'+rules.conditions+
        (factory?'':'\n'+rules.process)+'\n请先向'+v.contact+'核对'+v.prepare+'。',v.refs);
    }
    if (['threshold','destination'].includes(exportPlan) || factory && /出口|外销/u.test(q) ||
        /原产地证/.test(q) && /加工|组装|装配|出口/.test(q)) {
      const v=abroad.variants[0];
      add(abroad,'**'+v.verdict+'** 请与'+v.contact+'核对'+v.prepare+'。\n'+
        abroad.evidence.text+(factory?'\n'+abroad.variants[2].next:''),[...v.refs,...abroad.evidence.refs]);
    }
    if (corporate && /海南|实质性运营|注册|厂房|15%/.test(q)) {
      const [base,eligible]=income.variants;
      add(income,'**企业所得税**　只注册或租厂房，不能据此认定适用 15%。请先问'+base.contact+'。'+
        '\n准备'+base.prepare+'、'+eligible.prepare+'。\n'+eligible.detail,eligible.refs);
    }
    if (lines.length && !choices.length && factory) {
      lines.push('先分清成品卖内地还是直接出口，再核对在海南实际经营的安排。');
      choices.push(domestic.short,abroad.short,income.short);
    }
    if (choices.length) return {text:lines.join('\n\n'),refs,choices};
  }

  function fallback({topic,option},reason,retry=false,question='') {
    const help=screening(question);
    if (help) {
      const notice=retry?reason:'问题只留在本机，未核验企业或具体订单。';
      const source=retry?'在线未完成 · 本机政策资料':'本机政策资料 · 未外发';
      return local(help.text+'\n\n'+notice+'本机资料核对至 '+book.checked+'。',help.refs,{retry,source,choices:help.choices});
    }
    if (!topic) return {answer:reason,source:'本机提示',retry};
    const choices = topic.variants.filter(v=>v!==option).map(alternate);
    // 新问句可能已换业务。未取得答复时，不把原页的办理步骤当作这次的建议。
    const example = {label:option.label,text:conditions(topic,option,false)+'\n\n下一步，'+option.next};
    return local(reason,option.refs,{retry,choices,example});
  }

  function publicQuestion(question,publicText) {
    // 无状态复用询盘保护。对比固定的公开提示，不调用会读取原单的 publicTurn。
    if (!window.HainanContactPrivacy?.has || !window.HainanTradeHints?.suggest || !window.VoyageData?.wouldExposeOpening) return '';
    const text = publicText(question,300,{policy:true});
    if (!text) return '';
    if(window.HainanContactPrivacy.hasBusinessDetails(text))return '';
    const compact = text.replace(/\s/g,'');
    // 仅在隐私检查副本中区分公开术语与交货地址、付款比例，不修改用户的问题。
    const check = compact.replace(/(?:普通|保税)仓库/g,'仓')
      .replace(/(?:送到|运到|交到)仓(?:库)?门口(?=就|能|是否|[?,。]|$)/g,'仓门交货')
      .replace(/注册(?:一个)?(?:海南)?地址(?=就|是否|能|够|可以)/g,'注册条件')
      .replace(/(?<!\d)6个月(?=期限|时限|(?:是)?从)/g,'时限')
      .replace(/(增值率?|出口)(?:一定要|需要|要|刚好|正好)?(?:达到|满|超过|达|为)?30%/g,'$1政策比例');
    if (window.VoyageData.wouldExposeOpening(check,'公开问题',{question:true})) return '';
    return text;
  }

  function localFollowup(question,previous) {
    // 仅处理明确承接上一个本机办理主题的短问，不能凭“手续”猜测新的行业或流向。
    const q=plain(question);
    if (!previous || q.length>48 || !/申报|去哪|哪里|在哪|手续|流程|申请|怎么办|办理|材料|渠道|依据/u.test(q)) return;
    const rest=q.replace(/(?:只说|请问|请给|请|告诉我|想知道|那么|那|还|需要|要|呢|吗|的|上面|上述|这|两项|两个|两种|分别|各自|公开|政策|原文|依据|到|去|在哪|哪里|哪儿|里|找谁|什么|哪些|怎么|如何|申报|手续|流程|申请|办[理]?|准备|提供|材料|资料|渠道|[，,、。;?])/gu,'');
    if(rest || (/两项|两个|两种/u.test(q)&&previous!=='both'))return;
    if(previous==='export'){
      const option=topics.get('reexport')?.variants[0];
      if(!option)return;
      return local(['**加工后直接出口，先核对三件事**',
        '1. 进料前向主管海关确认采用哪种监管方式。走保税加工的，问清备案、料件范围和核销要求。',
        '2. 出口前，先查成品编码、目的国和原料来源，再看这类货物需要哪些报关单证和许可证件。问进口商适用哪种原产地规则、要提供什么证明。',
        '3. '+option.detail+' 如果有一部分改卖内地，记得单独确认这部分货物经过二线时怎么交税。',
        '可直接问主管海关和目的国进口商：“'+option.ask+'”'].join('\n\n'),[...option.refs,'nat'],
        {procedure:previous,source:'本机政策资料 · 未外发',noQuery:true});
    }
    const rules=window.HainanProcessingConsult;
    const entry=previous==='filing'?firstFiling(rules):rules?.registration('享惠主体认定');
    if(entry)return {...entry,procedure:previous,source:'本机政策资料 · 未外发',noQuery:true};
  }

  async function ask(question,{context:data,signal,requestTurn,publicText,previousProcedure}) {
    if (data===unavailable) return {answer:unavailable.intro,source:'本机提示'};
    const answer = question.length<=300 && (known(question,data,publicText)||localFollowup(question,previousProcedure));
    if (answer) return answer.withRegistry ? answer.withRegistry() : answer;
    const registry=window.HainanRegistry?.intent(question);
    if(registry)return window.HainanRegistry.lookup(registry);
    const text=publicQuestion(question,publicText);
    if (!text)
      return {...fallback(data,'这次提问只留在本机，补充问题还未核实。请省去企业名、单号、金额和数量，再用一句公开问题提问。也可以点下方的常见问题。',false,question),noQuery:true};
    const reference=/^换个问题/u.test(question)?{}:data;
    try {
      const response = await requestTurn({scene:'other',kind:'resolve',question:text},signal);
      if (response.action==='order')
        return fallback(reference,'要核对一笔具体订单，请回到测算页。这里没有读取或更改订单。');
      if (typeof response.answer!=='string' || !response.answer.trim()) throw Error('empty policy answer');
      // 远端回答只展示自身的依据。模型不能生成导航操作或修改页面。
      const reason=response.fallbackReason==='deadline'?'在线答复超时':'在线核对未完成';
      const status=response.evidenceMode==='partial'?'分项答复 · 部分'+reason:reason+' · 本机政策资料';
      return {answer:response.answer,source:response.fallbackReason?status:response.source||'在线公开问答',links:response.links,retry:!!response.fallbackReason,
        receipt:response.receipt.runId};
    } catch (error) {
      if (signal.aborted) throw error;
      if (error.changed) throw error;
      const reason = error.billing ? '在线解读额度已用完。' : error.limited ? '当前提问较多。' : error.deadline ? '在线答复超时。' : '暂时没有取得在线答复。';
      return fallback(reference,reason+'补充问题还未核实，可以稍后重试。',true,question);
    }
  }

  window.HainanCompanion?.register('policy',{context,ask,publicProcedures,fieldList:()=>[]});
})();
