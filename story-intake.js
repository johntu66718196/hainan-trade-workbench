/* Decide what to ask on the opening screen. This is intake, not an eligibility check. */
(function (root) {
  'use strict';
  const clean = text => String(text ?? '').normalize('NFKC').replace(/[\u200b-\u200d\ufeff]/g, '').trim();
  const punctuation = /[\s\p{P}\p{S}]+/gu;
  const numbers = /^[\d０-９.,，\s+-]+$/u;
  const keyboard = /^(?:qwerty|asdf|zxcv|hjkl|qazwsx|abcde?|test|hello|foobar|xxx|测试|测一下|随便填|哈哈|呵呵|你好|谢谢你?|我知道了|好的|不知道|不清楚|随便|试试看|待定|未定|暂无|待补)+[a-z\d]*$/iu;
  const modelNumber = /^(?:(?:HS|税号|商品编码|型号)\s*[:：]?\s*)?(?=[a-z\d .\/-]*\d)(?:[a-z]{1,4}\s+)?[a-z\d][a-z\d.\/-]*$/iu;
  const amount = /^(?:约|大约|一共|总价|金额|售价|价格|人民币|RMB|USD|CNY|￥|¥|\$)?\s*[\d.,零〇一二三四五六七八九十百千万亿两]+\s*(?:万|亿)?(?:元|美元|人民币|欧元|件|个|吨|公斤|千克|万元|块钱|块|kg|usd|rmb)?$/iu;
  const unrelated = /(?:天气|天氣|下雨|晴天|放晴)(?:怎[么样]|如何)|(?:今天|今日|明天|海南)(?:的)?(?:天气|天氣|下雨)|(?:查询|播报|告诉我|查一下)(?:.{0,8})(?:天气|天氣)|讲(?:个|一个)笑话|写(?:个|一首)诗|(?:买|订)(?:张|一张)?(?:机票|车票|酒店)|做(?:家务|作业|游戏)|去(?:看海|度假|旅游)|旅游攻略|(?:what is|what.s|tell me|check) (?:the )?weather|tell (?:me )?a joke/iu;
  const chaff = /(?:请问|想知道|还没确定|不确定|暂时|计划|打算|准备|希望|我想|可能|能够|可以|可否|能否|能不能|能免关税吗|怎么办|怎么填|如何填|不知道|为什么|什么|哪些|哪个|多少|那里|哪里|东西|产品|成品|商品|货物|料件|零件|原料|材料|这批货|这票货|这批|货品|一些|做成|加工|生产|组装|进出口|进口|出口|销售|内销|卖到|卖往|销往|运到|运往|采购|贸易|业务|公司|企业|工厂|客户|境内|境外|国外|海外|国内|海南|内地|大陆|岛内|保税|免税|关税|免征|优惠|减免|税率|申请|政策|条件|销售地|业务描述|型号)/gu;
  const place = /^(?:(?:中国)?(?:海南|内地|国内|国外|海外|境外|大陆|岛内|海口|三亚|洋浦|广州|深圳|北京|上海|香港|美国|德国|英国|日本|法国|韩国|欧洲|东南亚|新加坡)(?:省|市|港|岛)?|[\p{Script=Han}]{1,6}(?:国|省|市|县|地区))$/u;
  const filler = /^(?:[我你他她它们的了吗呢呀是个一些只要想还得这那个批票先再把将由从到向给有在做多后往上并和及与去能为说问]|客户|打算|准备|计划|工厂|企业|公司|业务|货)*$/u;
  const actions = /(?:进[出]?口(?!税|关税|增值税)|進口|出口|内销|內銷|外销|转运|转口|采购|採購|进货|进(?=(?:一|这|几)(?:批|票|箱|吨|车))|买入|购入|买|购进|销售|銷售|销往|銷往|销至|卖给|賣給|卖到|賣到|卖往|卖|賣|发货|交付|供货|运往|運往|发往|加工|组装|組裝|装配|制造|製造|生产|生產|制作|製作|改装|改裝|焙炒|烘焙|研磨|雕刻|镶嵌|分装|灌装|提纯|清洗|焊接|冶炼|压榨|锻造|纺织|编织|做成|制成|做|贴标|换包装|组焊|检修|维修|热处理)/u;
  const englishAction = /\b(?:imports?|importing|exports?|exporting|assembl(?:e[ds]?|ing|y)|process(?:es|ed|ing)?|manufactur(?:e[ds]?|ing)|produc(?:e[ds]?|ing)|sell(?:s|ing)?|sold|ship(?:s|ped|ping)?|buy(?:s|ing)?|purchas(?:e[ds]?|ing)|roast(?:s|ed|ing)?|refin(?:e[ds]?|ing)|pack(?:s|ed|ing)?)\b/iu;
  const englishFiller = /\b(?:i|we|you|our|my|want|would|like|to|plan|can|will|the|an?|some|a|this|these|of|for|from|at|on|in|into|out|and|then|them|it|what|where|how|do|does|is|are|tax|taxes|duty|customs|hainan|mainland|china|overseas|goods?|products?|materials?|items?|cargo|something|company|customer|factory)\b/giu;
  const company = /(?:有限公司|有限责任公司|股份公司|集团|集团公司|合作社|研究院|研究所|有限公司|co\.?\s*ltd\.?|corporation|inc\.?)$/iu;
  const contextOnly = /^(?:我(?:们)?(?:是|负责)|我司|本(?:企业|公司)|帮我(?:查|找)|请(?:查|查询)|没想好|没决定|尚未决定|你知不知道|我想知道要交多少|我想了解政策|(?:怎么|如何)(?:办理|申请|计算)|(?:是否|能否|可以|怎样|要不要).*(?:免税|关税))/u;
  const preamble = /^(?:(?:帮我|请帮忙|一下|最后|接着|我们|我司|本厂|本公司|我|拟|希望|计划|打算|准备|想要?|主要|先|再|后|然后|并且?|只|也|会|要|把|将|能|在(?:海南|海口|三亚|岛内)|从(?:国内|国外|海外|境外))\s*)+/u;
  function isLocation(value){
    const name=value.replace(/^(?:从|由|在|到|往|向|给|去|经|发往|来自)/u,'').replace(/(?:的客户|客户|的工厂|当地|本地)$/u,'');
    return place.test(name) || /^(?:广东|广西|福建|浙江|山东|江苏|成都|海南岛|香港|台湾|澳门|中国|西班牙|意大利|加拿大|澳大利亚|荷兰|瑞士|瑞典|印度|墨西哥|巴西|俄罗斯|马来西亚|印度尼西亚|越南|泰国)$/u.test(name);
  }

  function meaningfulNoun(value) {
    let text = clean(value).replace(/^[\s、，。：:]+|[\s、，。：:]+$/gu, '');
    if (!text || isLocation(text) || contextOnly.test(text) || company.test(text) || amount.test(text.replace(/^(?:了|总计|总共|大约|一个)/u,'')) || modelNumber.test(text)) return false;
    if (/^(?:天气|天氣|天气预报|风景|游玩|旅游|作业|测试后?|完毕|国内外|境内外|一个亿|一批货|若干件|不清楚|还不知道|东南西北|待补)$/u.test(text)) return false;
    if (/^(?:我(?:们)?有(?:一家|一个)|(?:那里|这里|海南)是个|(?:拟|想|要)?(?:参观|旅游|度假))/u.test(text)) return false;
    text = text.replace(/(?:怎么|如何|税务|免(?:征)?(?:进口)?关税|增值|评估|帮我|是否|告诉我|给我|一点|一下|一些|一批|不清楚|不太清楚|尚不清楚|还没想好|不明白|不了解|了解一下)/gu,'').replace(chaff, '').replace(englishFiller, '').replace(punctuation, '');
    if (!text || filler.test(text) || keyboard.test(text) || /^(?:希望|帮|查|最后|进来|有关|一批|要交|税|手续|不知|没想好|要|好的|想要|先|最终|再|能|先进行|处理|简单处理|进行|然后|直接|运过来)+$/u.test(text) || /^(.)\1+$/u.test(text)) return false;
    // “做点生意、做贸易、做进出口业务”只说了在做生意，没说做什么货。
    if (/^(?:做|搞|干)?(?:点|些|一些)?(?:生意|买卖|贸易|外贸|进出口|业务|项目)*$/u.test(text)) return false;
    return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(text) || /\p{L}{2}/u.test(text);
  }

  function inspect(value) {
    const text = clean(value), compact = text.replace(punctuation, '');
    const missingGoods = '这批货具体是什么？写出一种原料、零件或成品的名字就行。';
    if (!text) return {kind:'empty', need:'goods', hint:'你准备进口或生产什么货？先写它的名字。'};
    if (numbers.test(text) || amount.test(text)) {
      const possibleCode=/^\d{6}(?:\d{2}){0,2}$/.test(text);
      const hint = possibleCode ? '这是商品编码吗？再告诉我这批货叫什么。'
        : /^\d+$/.test(text)?'这是型号吗？再告诉我这批货叫什么。':'只看到一个金额。'+missingGoods;
      return {kind:possibleCode?'partial':'invalid', need:'goods', hint};
    }
    if (!/\p{L}/u.test(compact) || /^(.)\1{2,}$/u.test(compact) || keyboard.test(compact))
      return {kind:'invalid', need:'goods', hint:'先说说你要办的这笔生意吧。'+missingGoods};
    if (modelNumber.test(text))
      return {kind:'partial', need:'goods', hint:'这是型号或商品编码吗？它对应什么货，准备怎么处理？'};
    const clauses = (text.match(/[^,，。;；!?！？\n]+[?？]?/gu)||[]).map(s=>s.trim()).filter(s=>s && !asks.test(s) && !nonFactual(s) && !notThisOrder.test(s) && !(explainsControl.test(s)&&Object.values(controlNames).some(name=>name.test(s))) && !unrelated.test(s) && !/^(?:没想好|还没决定要做|尚未决定|我想知道要交多少|帮我查进口关税政策)/u.test(s));
    if(!clauses.length)return {kind:'invalid',need:'goods',hint:'先说说你要办的这笔生意吧。'+missingGoods};
    const hasAction = clauses.some(s=>actions.test(s) || englishAction.test(s));
    const hasGoods = clauses.some(clause => {
      // An organisation's name or a question about policy alone cannot identify the goods.
      if (company.test(clause) || /^(?:如何|怎么|为什么|哪里|谁能|能不能|是否|请问)?(?:能|可以|会)?(?:免|减免|享受|申请|享受优惠|查)(?:征|进口|海南|加工增值|政策|关税|税率|条件|优惠|税|资格|吗|么|呢|如何|多少|怎样)*$/u.test(clause)) return false;
      if (!actions.test(clause) && !englishAction.test(clause)) {
        if (/^(?:在|到|从|给|向|去|卖给|交给|寄给|发给|发到|送到)/u.test(clause) || /(?:免|税|政策|划算|能省|多少).*(?:吗|么|呢)$/u.test(clause)) return false;
        return meaningfulNoun(clause.replace(/^(?:货物|货品|品名|产品|成品|原料|材料|进口件|商品)(?:名称)?(?:是|为|叫|[:：])\s*/u,''));
      }
      // Check the words supplied next to trade verbs. Ignore standalone destinations.
      const pieces = clause.split(new RegExp(actions.source+'|'+englishAction.source,'giu'));
      return pieces.some((piece, index) => {
        let noun = piece.trim();
        noun = noun.replace(preamble,'');
        if(/^(?:从|由).{1,10}(?:到|至|经).{1,10}$/u.test(noun))return false;
        noun = noun.replace(/(?:[在从向到去给](?:中国)?(?:海南|岛内|海口|三亚|内地|大陆|国内|国外|境外|海外)|\b(?:from|in|to)\s+.*$).*/iu,'');
        const destinationGoods=/^(?:到|往|至|向|给|去)?(.{1,12})的(.+)$/u.exec(noun);
        if(destinationGoods && isLocation(destinationGoods[1]) && meaningfulNoun(destinationGoods[2]))return true;
        if (index && /^(?:到|往|至|向|给|去|为).*/u.test(noun)) return false;
        if (/^(?:(?:到|往|至|给|向|去|从|在)\s*)?(?:内地|海外|国内|境外|大陆|海南|岛内|客户|工厂)|^(?:from|to|in|for)\s/iu.test(noun)) return false;
        if (index && piece===pieces[pieces.length-1] && /(?:销往|卖到|卖给|交付给|运往|发往|销至)/u.test(clause) && noun===pieces.at(-1).trim()) return false;
        return meaningfulNoun(noun);
      });
    });
    if (hasAction && hasGoods) return {kind:'ready',need:'',hint:''};
    if (!hasGoods || company.test(text)) return {kind:'partial',need:'goods',hint:company.test(text)?'知道企业名了。这家公司准备进口或生产什么货？':missingGoods};
    const label=compact.length<=16 && !company.test(text) ? '你提到“'+text+'”。' : '';
    return {kind:'partial',need:'plan',hint:label+'这批货准备怎么处理，或卖到哪里？接着写一句就行。'};
  }

  function supplement(previous,reply) {
    const first=inspect(previous),next=inspect(reply);
    if(next.kind==='ready' || first.kind!=='partial')return reply;
    // The opening prompt explicitly asks for the sales destination; a place can answer it directly.
    const detail=first.need==='plan' && isLocation(clean(reply)) ? '卖到'+clean(reply) : reply;
    return previous.trim().replace(/[。；\s]+$/u,'')+'。'+detail;
  }

  // The opening textarea contains the owner's facts. Instructions about the interface belong to chat.
  const controlNames = {
    examples: /示例|样例|范例|练习题|模拟题|例题|选个案例试算|换个案例/u,
    start: /开始测算|测算这笔业务|开始试算|开始计算/u,
    routes: /比较示例路线|先算走海南能多赚多少/u,
    duty: /逐项核对示例关税|直接核对能否免税/u,
    own: /(?:自己|自行)(?:来)?(?:测算?|试算|算一[笔下遍]|算[吗么])|(?:用|按)(?:我们?|自家)(?:公司)?(?:自己|实际)?的?(?:报价|数据|业务|订单|数字)(?:来)?[测算]/u,
    writing: /(?:能不能|能否|可否|可以|请|麻烦)?(?:你|助手)?(?:能|可以)?(?:帮我|帮忙|替我)(?:代?[写填]|录入|整理)|(?:业务描述|这[一]?栏|输入框|这一格).{0,6}(?:怎么|如何)(?:填|写)|(?:怎么|如何)(?:填写?|描述)(?:这笔业务|业务描述|这一栏)|^(?:我)?(?:不太懂|不懂|不知道|应该|该|要)?(?:怎么|如何)(?:填|写)(?:写|这笔业务|一下|啊|呢|呀|吗|这句话)?[?？]?$/u
  };
  const explainsControl = /什么|怎么|怎样|如何|干[嘛吗啥]|啥|用处|用途|作用|区别|哪里|在哪|点[击开了]|按[下了]|看不懂|看一下|介绍|解释|能否|能不能|会不会|有用|为何|为什么|意思|[?？]/u;
  const asks = /[?？]|什么|怎么|怎样|如何|哪里|哪[种个里些]|啥|为什么|是否|能否|可否|能不能|可不可以|要不要|会不会|多少|是不是|能.{0,8}吗|[吗么呢][呀啊]?$|请问|你的意思|你(?:刚才|前面)?说的/u;
  const notThisOrder = /请(?:帮我)?(?:查|搜|找|解释|介绍)|帮我(?:查|搜|找)|假如|如果|假设|比如|例如|举例|别填|不用填|不要填|不想填/u;
  const factStart = /^(?:我(?:们|司|厂)?|本[厂司]|本批|这批|成品|产品|原料|工序|货物|材料|(?:准备|计划|打算|拟|实际)[进口出组加工采销售生]|从|在|到|将|把|再|最后)/u;
  const destination = /(?:卖到|销往|卖往|运往|发往|交付到|送到)([\p{L}]{2,12})(?=[。；，,\s]|$)/u;
  const writeRequest = /(?:请|麻烦)?(?:你|帮我|替我)?(?:填入|填进|记下|记到|写进|写入|录入)(?:业务描述|表格|本单|这一栏)?[：:]?/u;
  // A trade verb inside what someone wants to look up or quotes is not an assertion about their order.
  const researchRequest=/^(?:(?:那|先|再|还|也|麻烦|请|劳驾|帮忙|帮我|替我|能不能|可否|能否|可以|你|您|给我|我(?:们)?(?:想要?|希望|需要|打算|要|来|准备))\s*)*(?:查(?:一?下|询|查|找|看)?|搜(?:一?下|索|搜)?|检索|找找|找一下|看(?:看|下|一下)|核对|了解|弄清|知道|打听|问问|请教|确认一下|告诉我|解释|介绍)/u;
  const lookupTopic=/(?:的(?:税率|税号|进口要求|出口要求|监管条件)|许可(?:证)?要求|申报要求|通关流程|办事指南|海关编码)[。？?]?$/u;
  const reported=/(?:案例|样例|示例|练习题|新闻|报道|公告|说明书|文章|例子|题目|课本|截图)(?:上|里|中|写|称|提到|说|举|显示|列)|(?:别人|人家|隔壁厂|对方|客户|你们?|他(?:们)?|她(?:们)?)(?:刚才|前面|之前|正在)?(?:说|提到|举例|问|写)|只是(?:例子|打个比方|随口问|举例)/u;
  const disowned=/(?:与|跟|和)(?:我们?|我司|本[厂司]|本单|本批|这笔).{0,5}(?:无关|没关系)|(?:不属于|不是|并非)(?:我们?|我司|本[厂司]|本单|本批|这笔)(?:的|实际|业务|货|产品|订单)|(?:不是|并非)(?:真实|实际)(?:订单|业务|情况)/u;
  const negatedTrade=/(?:不|没|并非|不是)(?:再|想|会|要|有|打算|准备)?(?:进口|出口|采购|组装|装配|加工|生产|销售|做这|做的是|卖这|卖的)/u;
  function nonFactual(part){return researchRequest.test(part)||lookupTopic.test(part)||reported.test(part)||disowned.test(part)||negatedTrade.test(part);}
  function answersGoods(part){
    return part.length<=36&&meaningfulNoun(part)&&!nonFactual(part)&&
      !/^[请你您他她咱我]|[“”「」《》？！：:]|按钮|页面|谢谢|收到|行吧|懂了|没问题|对了|帮忙|明白|知道|可以|好的|不用|退出|算了|^(?:不是|没有|不要|不想|不做|不卖|不确定)/u.test(part);
  }
  function openingTurn(raw, previous='', prompted=false, {project=false,example=false}={}) {
    const text=clean(raw), items=text.match(/[^，,。；;！？?!\n]+[？?]?/gu)||[];
    if(/(?:别|不要|不用|先不|暂不)(?:要)?(?:代?[填写]|记|录入)/u.test(text))return {answer:'好的，输入框里的描述会保留。'};
    const hypothetical=/假如|如果|假设|比如|例如|举例|假定|要是/u.test(text);
    if(hypothetical&&controlNames.writing.test(text))return {answer:'这是准备实际做的业务，还是只想用来试算的例子？先确认这一点，再写进表里。'};
    if(hypothetical&&!Object.values(controlNames).some(key=>key.test(text)))return null;
    const parts=items.map(s=>s.trim()).filter(Boolean);
    const explicitWrite=parts.some(p=>!nonFactual(p)&&(writeRequest.test(p)||controlNames.writing.test(p)));
    if(!explicitWrite){
      if(parts.some(p=>researchRequest.test(p)||lookupTopic.test(p))&&!Object.values(controlNames).some(key=>key.test(text)))return null;
      if(disowned.test(text))return {answer:'明白，这不是你这笔业务，输入框保留原样。'};
      if(reported.test(text)&&!Object.values(controlNames).some(key=>key.test(text)))return null;
    }
    const messages=[], facts=[];
    const correction=/^(?:请|帮我)?(?:把|将)?(?:销售去向|目的地|销售地|交付地|收货地|销往地)(?:更?改成|更?改为|换到|改到|填写?为|写成)([\p{L}]{2,12})[。！]?$/u.exec(text);
    if(correction){
      const target=correction[1], existing=previous.match(destination);
      if(project)return {answer:'这笔业务带着采购公告的交付要求。如果你想比较自己的送货安排，可以在描述后补充公司打算从哪里发货、经过哪里。'};
      if(asks.test(target)||/还没|未定|不知道|还是|或者|不清楚/u.test(target))return {answer:'新的销售去向还没定吗？可以先保留现有描述。'};
      if(existing&&previous.replace(existing[0],'').match(destination))return {answer:'描述里有多个送货地点。要把哪一个改成'+target+'？'};
      const draft=existing?previous.replace(existing[0],'卖到'+target):[previous.replace(/[。；\s]+$/u,''),'卖到'+target].filter(Boolean).join('。');
      const needGoods=inspect(draft).need==='goods';
      return {answer:'已把销售去向改为'+target+'。'+(needGoods?'这批货叫什么？':''),draft,prompted:needGoods};
    }
    let fill=false, otherQuestion='';
    const current=inspect(previous);
    for(const part of parts){
      if(/给.{0,8}(?:出|加|创建|生成).{0,8}(?:题|示例)|发布|修改网站|删除|更新题库/u.test(part))return null;
      const wrappedFill=/^(?:(?:我想请|能不能|能否|可否|能|可以|请|麻烦)?(?:你|您)?(?:帮我|替我|帮忙)?)把(.+?)(?:填进(?:去|来)|写进(?:去|来)|录入|填入)(?:表里|表格|输入框|业务描述|这个栏位)?(?:吗|呢|吧)?[?？]?$/u.exec(part);
      if(wrappedFill){fill=true;if(!asks.test(wrappedFill[1])&&inspect(wrappedFill[1]).kind!=='invalid')facts.push(wrappedFill[1]);continue;}
      const labels=Object.keys(controlNames).filter(key=>controlNames[key].test(part));
      const isControl=labels.length&&(explainsControl.test(text)||labels.includes('writing')||labels.includes('own')||
        /^(?:示例和练习题|练习题|样例|示例|选个案例试算|换个案例|开始测算|测算这笔业务|比较示例路线|逐项核对示例关税|先算走海南能多赚多少|直接核对能否免税)$/u.test(part));
      if(isControl){
        if(labels.includes('examples'))messages.push('点「选个案例试算」，挑一笔模拟生意，首页和后面各页都会带入案例数据，可以逐页改。想再试一笔，就点「换个案例」。');
        if(example&&(labels.includes('start')||labels.includes('routes')||labels.includes('duty')))messages.push('点「比较示例路线」，可以用这笔案例的金额比较两条路线的成本。点「逐项核对示例关税」或按回车，就能进入案例第二页，逐页核对企业、料件和售价。');
        else{
          if(labels.includes('start')||labels.includes('routes'))messages.push('「先算走海南能多赚多少」会带你比较两条路线的成本，看这笔业务走哪条更划算。');
          if(labels.includes('start')||labels.includes('duty'))messages.push('「直接核对能否免税」会带你逐页核对加工方式、生产企业、料件成本和售价，看看哪些免税条件已经满足。');
        }
        if(labels.includes('own'))messages.push(project?'算眼前这笔招标，在首页补充贵公司准备怎样供货，再点「先算走海南能多赚多少」。想另算自己的生意，可以点「我的测算」里的「新建」。':'可以。在「我手上有一笔业务」写下货名和打算怎么处理，再点「先算走海南能多赚多少」。');
        if(labels.includes('writing')){
          fill=true;
          const request=part.match(controlNames.writing);
          const fragments=[part.slice(0,request.index),part.slice(request.index+request[0].length).replace(/^(?:写|一下|一[填写]|进去|到表里|业务描述|[:：\s])+/u,'')];
          for(const fragment of fragments)if(fragment&&!asks.test(fragment)&&!notThisOrder.test(fragment)&&actions.test(fragment)&&inspect(fragment).kind!=='invalid')facts.push(fragment);
        }
        continue;
      }
      if(/(?:工厂|公司|厂子|企业|厂房).{0,5}(?:还没|没有|尚未)(?:有|建|设|注册)/u.test(part)){
        messages.push('工厂还在筹备也能先估算。到「生产企业」那一步，企业名称可以先留空。');
        continue;
      }
      if(nonFactual(part)){
        if(researchRequest.test(part)||asks.test(part))otherQuestion=[otherQuestion,part].filter(Boolean).join('，');
        continue;
      }
      if(asks.test(part)||notThisOrder.test(part)){
        if(messages.length&&/^(?:[它他这那]们?|各自|分别|这两个|那个|这俩|这个按钮|点了|我该点|会怎样)/u.test(part)&&!/税|报关|资格|许可/u.test(part))continue;
        otherQuestion=otherQuestion?[otherQuestion,part].join('，'):part;
        continue;
      }
      const explicit=part.match(writeRequest);
      const clause=explicit?part.replace(writeRequest,'').trim():part;
      if(explicit)fill=true;
      if(!clause||clause.length>480)continue;
      const check=inspect(clause);
      const declaredAction=actions.test(clause)||englishAction.test(clause);
      const named=/^(?:成品|产品|货物|原料|料件|货名|品名)(?:是|为|叫|[:：])/u.test(clause);
      if(check.kind==='invalid'||check.kind==='empty')continue;
      const goodsBeforeAction=clause.search(actions)>0&&/在|从|经|用于|用来|做成|制成|加工成|销往|卖到/u.test(clause)&&
        meaningfulNoun(clause.split(/在|从|经|用于|用来|做成|制成|加工成|销往|卖到/u)[0]);
      if(declaredAction&&(factStart.test(clause)||clause.search(actions)===0||goodsBeforeAction||englishAction.test(clause))||named){
        facts.push(clause);continue;
      }
      if(prompted&&current.need==='goods'&&check.need==='plan'&&answersGoods(clause))facts.push(clause);
      else if(prompted&&current.need==='plan'&&isLocation(clause))facts.push('卖到'+clause);
    }
    const wantWrite=fill||(!messages.length&&!otherQuestion);
    if(otherQuestion&&!fill&&!messages.length)return null;
    let draft;
    if(facts.length&&wantWrite){
      const entry=facts.join('，');
      if(previous.includes(entry))draft=previous;
      else if(project&&!fill)return {answer:'如果这是贵公司给本项目的供货安排，可以说“帮我填”再加上要补的内容。也可以直接在公告描述后补充。'};
      else if(project)draft=[previous,'我方补充：'+entry].filter(Boolean).join('\n');
      else if(!previous||current.kind==='invalid'||current.kind==='empty')draft=entry;
      else if(current.kind==='partial'||fill)draft=previous.replace(/[。；\s]+$/u,'')+'。'+entry;
      else return {answer:'这笔业务已经有描述了。你想补充原来的描述，还是另算一批货？'};
    }
    if(!messages.length&&!fill&&draft===undefined)return null;
    const check=inspect(draft??previous);
    if(draft!==undefined){
      if(draft.length>1200)return {answer:'输入框最多能放 1200 字。请只留下这批货和你准备怎么处理。'};
      messages.push('已填入「'+facts.join('，')+'」。'+(check.kind==='ready'?'现在可以点「直接核对能否免税」。':check.need==='goods'?'这批货叫什么？':'你打算用它做什么，或卖到哪里？'));
    }else if(fill){
      messages.push(project?'可以，公告里的采购要求已经带过来了。贵公司准备怎样供货？':check.kind==='ready'?'现有描述已经可以开始。想改哪一项？':check.need==='plan'?'可以，你已经写了货名。这批货准备怎么处理？':'可以。先告诉我这批货叫什么？');
    }
    return {answer:[...new Set(messages)].join('\n\n'),draft,prompted:(fill||draft!==undefined)&&check.kind!=='ready',otherQuestion};
  }

  const guideRequest=/(?:带(?:着)?我|帮我|替我|给我|请(?:你|您)?|麻烦(?:你|您)?)(?:直接|按(?:我)?刚才说的|一步步|一步一步|逐步|接着|继续|把(?:这(?:一)?页|表格?|业务描述)|来|先|自动|实际)*(?:填(?:好|一下|进去|入|写|表|上|完)?|录入|试算|测算|算(?:一下|这笔|一遍)?)/u;
  const writeDetails=/(?:帮我|替我|请(?:你|您)?|麻烦(?:你|您)?)把(?:上述|以上|刚才(?:说的)?|这些|这个|我的|本单的)?(?:信息|内容|业务描述|资料|情况)(?:填进|填入|填上|填写|录入|写入|写进)/u;
  const recordedFields=/(?:已(?:经)?填(?:写|好|入|过|完)?|填过)(?:的)?(?:内容|信息|资料|数据|项目|字段|栏目|部分)|(?:表(?:单)?里|表上|这单|本单).{0,6}填了(?:哪|些|什么)/u;
  function guideIntent(raw){
    const text=clean(raw);
    if(/(?:别|不要|不用|停止|先不|暂不).{0,8}(?:帮我|代填|填写|填表|继续|带我)/u.test(text))return 'stop';
    if(/按钮|有[什啥]么用|是什么意思|我想(?:了解|知道)(?:怎么|如何)|怎么使用|指南|教程|文档|帮我查|帮我找/u.test(text))return '';
    if(recordedFields.test(text)&&!/假如|如果|假设|别的|另(?:一笔|一张|一个)|别核对|不要核对|不用核对/u.test(text)&&/核对|过一遍|看看|看一[眼下]|看一看|复核|检查|列出|填了哪|填了什么/u.test(text))return 'review';
    if(/帮我填/u.test(text)&&!/直接|填好|一步|逐步|填表|填完/u.test(text))return '';
    if(guideRequest.test(text)||writeDetails.test(text)||/(?:按(?:我|刚才|上面|前面).{0,12}|一步一步|一步步|逐步)(?:来|开始)?(?:算一遍|试算|测算|填表)/u.test(text))return 'start';
    if(/^(?:好的?[，, ]*)?(?:下一步|(?:按当前业务)?继续(?:填|算|测算)?|接着(?:填|算)|开始测算)[吧啊呀。！!\s]*$/u.test(text))return 'next';
    return '';
  }

  // 只有在明确要求代填后才读本次对话的用户原话。带“假如”的业务保留为拟议方案。
  function guidedFacts(raw,history=[]){
    const lines=[...history.slice(-6),raw].map(clean);
    const seller=/(?:我们(?:公司|工厂|厂)?|我(?:司|厂)?|本(?:公司|厂|司))(?:刚好|主要|正好|就|专门|是|也)*(?:做|生产|制造|经销|销售)([^，,。；;？?]{1,35}?)(?:的)?(?:[，,。；;？?]|$)/u;
    const speakerGoods=text=>{
      const noun=seller.exec(text)?.[1]||'';
      return meaningfulNoun(noun)&&!asks.test(noun)?noun:'';
    };
    for(let i=lines.length-1;i>=0;i--){
      const text=lines[i];
      if(!text||text.length>1200||nonFactual(text)||/例如|举例|例子|别人|客户说|案例|公告|不用填|别填|不想算|换个话题/u.test(text))continue;
      const clauses=text.split(/[，,。；;\n]+/u).map(s=>s.trim()).filter(Boolean);
      const ownGoods=speakerGoods(text);
      const proposed=clauses.find(c=>/^(?:假如|如果|要是|假设)/u.test(c));
      if(proposed){
        const prior=lines[i-1]||'';
        const owner=ownGoods||(!nonFactual(prior)&&!asks.test(prior)?speakerGoods(prior):'');
        if(!owner&&!/^(?:假如|如果|要是|假设)(?:我们?|我司|我厂|本厂)/u.test(proposed))continue;
        let start=proposed.replace(/^(?:假如|如果|要是|假设)/u,'').replace(/(?:会)?(?:怎么样|怎样|如何|划算吗|行不行|能省多少钱|能免关税吗|可以吗)[呢吗]?\s*[?？]?$/u,'').replace(/[?？]$/u,'').trim();
        if(owner)start=start.replace(/(把|将)(?:它们?|这批货|这个产品)(?=从|在|卖到|销往|运到)/u,(_,verb)=>verb+owner);
        const rest=clauses.slice(clauses.indexOf(proposed)+1).filter(c=>!asks.test(c)&&!guideIntent(c)&&!nonFactual(c)&&actions.test(c));
        const plan=[start,...rest].join('，');
        const goods=/(?:把|将)([^，,。；;？?]{1,30}?)(?:从|在|卖到|销往|运到)/u.exec(plan)?.[1]||'';
        if(owner&&goods&&owner!==goods)return null;
        const product=goods||owner||'';
        const story=(product&&!plan.includes(product)?product+'，':'')+'拟'+plan;
        if(asks.test(plan)||/还是|或者|可能|不确定/u.test(plan)||inspect(story).kind!=='ready')continue;
        return {story,product};
      }
      const facts=clauses.filter(c=>!guideIntent(c)&&!asks.test(c)&&!nonFactual(c)&&!controlNames.writing.test(c));
      const story=facts.join('，');
      if(!story||(!facts.some(c=>factStart.test(c)||actions.test(c)&&c.search(actions)===0)))continue;
      if(inspect(story).kind==='ready'){
        const productFrom=root.HainanGuide?.intakeProduct;
        const output=productFrom?.(story)||'';
        const previous=lines[i-1]||'';
        const priorOutput=output&&!nonFactual(previous)&&/(?:我(?:们|司|厂)?|本[厂司])/u.test(previous)&&
          !/假如|如果|举例|案例|另一笔/u.test(previous)?productFrom(previous):'';
        const product=output&&priorOutput.endsWith(output)?priorOutput:productFrom?output:ownGoods;
        const material=/^(?:进口)?(?:原料|料件|原材料)(?:是|为|叫)?([^，,。；;？?]{1,45}?)(?:是)?(?:从|由|自)(?:境外|国外|海外)进口/u.exec(story)?.[1];
        return {story,product,...(material&&meaningfulNoun(material)?{material}:{})};
      }
    }
    return null;
  }
  function asksToFillEstimate(text){
    const requestsEntry=/(?:填|写|录|记)(?:进|入|到|上|在|成|为)|(?:帮我|替我|给我)填/u.test(text);
    const missingValue=/多少|几(?:[十百千]?个|公斤|千克|克|吨|元|成|倍|点|天)|百分之几|未知|不(?:清楚|知道|确定)|估[个算计]|你(?:定|猜)|行业平均/u.test(text);
    return requestsEntry&&missingValue;
  }
  // In the process step the field name supplies the meaning, even for an unfamiliar technique.
  function statedProcessDetail(raw, guided=false){
    const text=String(raw??'').trim().replace(/[。！!]+$/u,'').trim();
    if(!text||text.length>200||asks.test(text)||nonFactual(text)||notThisOrder.test(text)||
       /听说|据说|转述|对方|客户|供应商|公告|案例|示例|[他她]们|别的厂|并非|不是|不确定|不清楚|不知道|还没|尚未|暂未|未定|待定|待确认|(?:不|没|未)(?:做|采用|进行)|并不|可能|或者|还是|要是|打算|计划|估计|[“”「」]/u.test(text))return '';
    const prefix=/^(?:(?:我们(?:公司|工厂|厂)?|我司|我厂|本厂|本批|本单|这批货)(?:的)?)?(?:(?:在)?海南(?:的)?)?(?:实际(?:的)?)?(?:加工|生产)?(?:工序|工艺(?:流程)?|步骤|流程)\s*(?:(?:是|为|包括|如下)\s*[:：]?|[:：])\s*/u.exec(text);
    if(prefix){
      const detail=text.slice(prefix[0].length).trim();
      return detail&&!/^(?:不|没|未)(?:是|做|含|包括|进行|采用|有|定|明确|确定)|^(?:未知|其他|待核|未确认|暂无|无|不详)$/u.test(detail)&&/\p{L}/u.test(detail)?detail:'';
    }
    // Preserve support for short, unlabelled process answers only when the assistant asked for one.
    return guided&&/组装|装配|焊接|切削|研磨|烘焙|烘烤|精炼|成型|调温|浇模|热处理|提纯|压榨|锻造|织造/u.test(text)&&
      !/^(?:不|没|未)|(?:不|没|未)(?:做|含|包括|进行|采用|有|组装)|[他她]们|工序|工艺|流程|税率|政策|报价|价格|比例|金额/u.test(text)?text:'';
  }
  const api={inspect,supplement,openingTurn,guideIntent,guidedFacts,asksToFillEstimate,statedProcessDetail};
  if (typeof module==='object' && module.exports) module.exports=api;
  root.HainanStoryIntake=api;
})(typeof globalThis==='object'?globalThis:this);
