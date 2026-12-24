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
        intro:'点下方问题看不同情形。在线追问只需描述公开问题，请省略公司、单号和金额。',
        suggestions:ids.map(id=>topics.get(id)?.short)};
    }
    const topic = topics.get(route.id);
    const index = route.variant;
    const option = Number.isInteger(index) && topic?.variants[index];
    if (!option) return unavailable;
    return {key:topic.id+'/'+index, label:topic.short+' · '+option.label, topic, option,
      intro:'按「'+option.label+'」解读。在线追问请省略公司、单号和金额。',suggestions:prompts};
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
    return local([topic.scope+'　'+topic.lead,...lines].join('\n\n'),topic.variants.flatMap(v=>v.refs),{next:next(topic)});
  }
  function conditions(topic,option,explain=true) {
    const selected = '**'+option.label+'**　'+option.verdict;
    const context = topic.scope+'　'+topic.lead;
    return [selected,option.timing,explain && option.detail,context].filter(Boolean).join('\n\n');
  }
  function known(question,{topic,option}) {
    if (topic) {
      if (matches(question,prompts[0]) || matches(question,topic.short) || matches(question,topic.title))
        return local(conditions(topic,option),option.refs);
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

  function review(question,data,publicText) {
    if (data===unavailable || question.length>300 || known(question,data)) return null;
    const text=publicQuestion(question,publicText);
    if (!text) return null;
    return {text,topic:data.topic ? data.topic.title+' · '+data.option.label : ''};
  }

  async function ask(question,{context:data,signal,requestTurn,publicText,approval}) {
    if (data===unavailable) return {answer:unavailable.intro,source:'本机提示'};
    const answer = question.length<=300 && known(question,data);
    if (answer) return answer;
    const candidate=review(question,data,publicText);
    if (!candidate || !approval || approval.text!==candidate.text || approval.topic!==candidate.topic)
      return fallback(data,'这次提问只留在本机，补充问题还未核实。请省去企业名、单号、金额和数量，再用一句公开问题提问。也可以点下方的常见问题。',false,question);
    const {text}=candidate;
    const topic=approval.alone ? '' : candidate.topic;
    const reference=topic ? data : {};
    try {
      const response = await requestTurn({scene:'other',kind:'resolve',question:text,topic},signal);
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

  window.HainanCompanion?.register('policy',{context,review,ask,fieldList:()=>[]});
})();
