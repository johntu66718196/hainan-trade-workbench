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
    // A procedure or port is not a product. Keep the named goods when someone
    // starts with a specific checklist, and ask once for goods on a bare query.
    if(/(?:进口|出口|进出口).{0,12}(?:手续|政策|流程|要求|单证|许可|税率|税费)/u.test(text)){
      const goods=text.replace(/(?:我们|我司|这个|本单|本批|只想|想要|我想|先|想|要|核对|查一?下|办理|了解|咨询|看看|知道|自由贸易港|自贸港|口岸|海关|进出口|进口|出口|清关|报关|申报|手续|政策|流程|要求|单证|许可证?|税率|税费|退税|有关|关于|需要|哪些|怎么|如何|什么|的)/gu,'');
      if(!meaningfulNoun(goods))return {kind:'partial',need:'goods',hint:missingGoods};
    }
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
    routes: /比较示例路线|先算走海南能多赚多少|查看本单出海路线|比较进口及内销成本|进入进口准备|进入出口准备|核对岛内销售|继续核对本单去向/u,
    duty: /逐项核对示例关税|直接核对能否免税|逐项核对发运资料|逐项核对进口业务|逐项填写本单/u,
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
  const factualClause=c=>!guideIntent(c)&&!asks.test(c)&&!nonFactual(c)&&!controlNames.writing.test(c);

  // 数量、交期等分句常常没有贸易动词。只用当前原话核实漏掉的分句，不能把截短稿变成公开概述。
  function inquiryBatch(story,parts,facts){
    const hints=root.HainanTradeHints||(typeof module==='object'&&module.exports?require('./trade-fact-hints.js'):null);
    if(!hints||story.length>1200||!parts.every(factualClause)||inspect(story).kind!=='ready')return null;
    const requestOrBound=/^(?:请|麻烦|帮我|替我)|(?:超过|不足|不少于|不多于|[<>≤≥])\s*\d/u;
    if(parts.some(p=>requestOrBound.test(p)||detailUnknown.test(p)||unsettledDirection.test(p)))return null;
    const {line}=recommendLine(story,{singleShipment:true});
    if(!line)return null;
    const values=hints.suggest(story,line);
    // 解析时的 NFKC 会改变全角数字。取证仍用原句中的片段。
    const omitted=story.split(/[，,。；;！？?!\n]/u).map(p=>p.trim()).filter(p=>p&&!facts.includes(clean(p)));
    if(!values.qty||omitted.length>Object.keys(values).length)return null;
    for(const evidence of omitted){
      const candidates=Object.fromEntries(Object.entries(values).map(([key,value])=>[key,{value,evidence}]));
      if(!Object.keys(hints.suggest(story,line,candidates)).length)return null;
    }
    return {line,qty:values.qty,unit:values.unit};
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
          if(labels.includes('start')||labels.includes('routes'))messages.push('先写一句本单业务，再看首页推荐。成品发往境外时可点「查看本单出海路线」，成品卖往内地时可点「比较进口及内销成本」。也可以手动切换主线。');
          if(labels.includes('start')||labels.includes('duty'))messages.push('选好主线后，点「逐项核对发运资料」整理出口信息，或点「逐项核对进口业务」核对进口资料。去向尚未选定时，可先逐项填写本单。');
        }
        if(labels.includes('own'))messages.push(project?'算眼前这笔招标，在首页补充贵公司准备怎样供货，再按所选主线继续。想另算自己的生意，可以点「我的测算」里的「新建」。':'可以。在「我手上有一笔业务」写下货名和打算怎么处理，查看建议或手动选择主线后继续。');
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
      if(!fill&&parts.length>facts.length&&/\d/u.test(text)){
        if(previous.trim()||project||example)return {answer:'首页已有业务。要补充当前这笔，还是另算一批货？'};
        const story=String(raw).trim();
        const batch=inquiryBatch(story,parts,facts);
        if(!batch)return {answer:'还没写入首页。这批货要采用哪一组条件？'};
        const next=batch.line==='export'?'出海路线的“算报价和毛利”':'供应商询价';
        return {draft:story,prompted:false,otherQuestion:'',answer:'已按原话填入首页。先在'+next+'里核对这批 '+batch.qty+' '+batch.unit+'。'};
      }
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
      messages.push('已填入「'+facts.join('，')+'」。'+(check.kind==='ready'?'现在可以看首页的主线建议，按这笔业务继续。':check.need==='goods'?'这批货叫什么？':'你打算用它做什么，或卖到哪里？'));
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
  function guidedFacts(raw,history=[],wouldExpose){
    const lines=[...history.slice(-6),raw].map(clean);
    const seller=/(?:我们(?:公司|工厂|厂)?|我(?:司|厂)?|本(?:公司|厂|司))(?:刚好|主要|正好|就|专门|是|也)*(?:做|生产|制造|经销|销售)([^，,。；;？?]{1,35}?)(?:的)?(?:[，,。；;？?]|$)/u;
    const speakerGoods=text=>{
      const noun=seller.exec(text)?.[1]||'';
      return meaningfulNoun(noun)&&!asks.test(noun)?noun:'';
    };
    for(let i=lines.length-1;i>=0;i--){
      const text=lines[i];
      // 只检查生成这份草稿的那一轮。用到上轮品名时一并核对，不把原话复制进记录。
      const protect=(plan,usesPrior)=>
        wouldExpose?.(text,plan.story)||usesPrior&&wouldExpose?.(lines[i-1],plan.story)?{needsConfirmation:true}:plan;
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
        return protect({story,product},owner&&!ownGoods);
      }
      const facts=clauses.filter(factualClause);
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
        return protect({story,product,...(material&&meaningfulNoun(material)?{material}:{})},priorOutput&&priorOutput===product&&product!==output);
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
  // A direction on the home screen is a reading suggestion. A named sales destination
  // may come from the description; browsing an import/export checklist supplies none.
  const exportPlaces='境外|海外|国外|东南亚|欧洲|非洲|中东|香港|澳门|台湾|新加坡|越南|泰国|马来西亚|印度尼西亚|印尼|菲律宾|日本|韩国|印度|美国|英国|德国|法国|意大利|西班牙|加拿大|澳大利亚|新西兰|荷兰|瑞士|瑞典|巴西|俄罗斯|墨西哥|迪拜|阿联酋';
  const islandPlaces='海南岛内|海南岛|海南|岛内|海口|三亚|洋浦|儋州|琼海|万宁';
  const saleVerbs='卖到|卖往|卖给|销往|销到|销至|售往|售至|售给|销售到|销售至|内销到|内销至|外销到|外销至|面向';
  const transportVerbs='发货到|发货至|发货往|发到|发往|发至|运至|运到|运往|送到|送往|送至|交付到|交付至';
  const unsettledDirection=/另一批|另一笔|上一批|下一批|或(?:者)?|还是|待定|未定|没定(?!价)|还没定|没想好|尚未确定|还没决定|还没确定|可能|也许|考虑中|在考虑|说不准|说错|原本|原来|原计划|取消|撤回|改为|改成|改卖|改销|不对[,，。]|国内外|境内外|海内外/u;
  const negatesDirection=/(?:并非|并不|不是|不准备|不打算|不计划|不考虑|不能|无法|难以|不可|暂不|不再|不|未|没有|没)(?:想|会|要|再|在|向|往|给|做|直接|从海南|让|把本批货)?[\p{Script=Han}]{0,7}(?:卖|销|出口|外销|内销|发往|发到|发货|运往|运到|交付|交给)/u;
  const subjectOnly=/(?:进口|出口)(?:税|关税|报关|手续|许可证|备案|退税|规定|政策|要求|单证|业务|资质|企业|标准|等级|级)/u;
  const inquiry=/(?:核对|核查|先查|想查|了解|查询|想看|先看|想办|办理|办好|请教|怎么|如何|需要什么|想知道)/u;
  const directionWord=/卖|销|出口|出境|出岛|发货|发到|发往|运到|运往|交货|交付|交给|收货|签收|自提|目的地|去向|客户/u;
  const contingent=/假如|如果|假设|要是|例如|比如|举例/u;
  const detailUnknown=/尚未|未定|待定|待确认|(?:没有|还没|并未|尚未|还未|未)(?:确定|确认|决定|明确|谈妥|谈成|谈拢)|没(?:[有想]?定|谈妥|谈成|谈拢)|不确定|不清楚|不知道|还没想好|(?:还|仍|正在|尚在|仍在)在?(?:讨论|评估|商量|协商)|(?:还要|仍需|尚待)(?:商量|确认|讨论)/u;
  // A whole list of unsettled details can be harmless to the direction. Each
  // item must be a sourcing, processing or cost topic; an unlabelled “未定”
  // or “工序和去向未定” leaves the destination open.
  const otherTradeDetail=/^(?:(?:进口|境外|国内|境内)?(?:原材料|材料|料件|原料)(?:来源|货源|供应商|收货地址|交货地)?|付款人|付款方|是否享惠|货源|进货渠道|供应商|生产安排|生产工艺|加工安排|(?:生产|加工)?工序|工艺|(?:是否)(?:会|要)?(?:用|使用|采用|采购)?(?:进口)?(?:原料|料件)|(?:(?:目的地|目的国|目的港|出口|进口)(?:的)?)?(?:运费|税费|税率|运价|单价|价格|报价|手续))$/u;
  function onlyDetailsUncertain(clause){
    if(!detailUnknown.test(clause))return false;
    if(/^(?:(?:本批|本单|这批|成品)(?:的)?)*(?:买方注册地|付款人|付款方|原产地|产地|(?:买方|本方|我方)是否负责(?:出口|进口)?(?:报关|申报))/.test(clause)&&!/(?:去向|交货|收货|目的地)/u.test(clause))return true;
    const subject=clause.replace(detailUnknown,'').replace(/目前|暂时|尚且|同时|暂|尚|还|仍|也|都|均|已经|确定|明确|决定|\s/g,'');
    const topics=subject.split(/(?:以及|和|及|与|、)/u);
    return topics.length>0&&topics.every(item=>otherTradeDetail.test(item));
  }
  const shipmentStop=/^(?:省|市|区)?[\p{Script=Han}]{0,6}(?:铁路中转|铁路换装|仓储|装卸站|保税仓|仓库|仓储中心|物流中心|货运站|货站|货场|码头|转运站|铁路站|火车站|集散地|机场|港区|港口|保税区|港(?!澳))|^(?:省|市)?(?:中转|转运|换船|换车|候机)/u;
  const splitShipments=/(?:一半|半批|一部分|第一批|首批|分批|分[两二三]批)[\s\S]{0,120}(?:另一半|另半|另[一二]批|第二批|另一部分|剩余|剩下|余下|其余)/u;
  let directionPatterns;
  function destinationPatterns(mainlandPlaces){
    if(directionPatterns)return directionPatterns;
    const place='(?<place>'+islandPlaces+'|'+exportPlaces+'|'+mainlandPlaces+'|境内)';
    const location='(?:中国)?'+place+'(?:省(?<city>'+islandPlaces+'|'+mainlandPlaces+')市?|省|市)?';
    const address='(?:收货(?:地址|地点|地|点)|交(?:货|付)(?:地址|地点|地)|送货(?:地址|地点)|签收地)';
    const addressPrefix=address+'(?:填写|写的|写)?';
    const verb='(?<verb>'+saleVerbs+'|'+transportVerbs+'|交给|出口(?:到|至|往)?)';
    directionPatterns={
      named:new RegExp(verb+'\\s*(?:中国)?'+place,'gu'),
      address:new RegExp(addressPrefix+'(?:是|为|在|到)?[：:\\s]*'+location,'gu'),
      addressLabel:new RegExp(addressPrefix+'(?:是|为|在|到|[：:])\\s*(?=\\p{L})','gu'),
      deniedAddress:new RegExp(addressPrefix+'(?:并非|并?不(?:是|在)|并非在|不是在)\\s*'+location,'gu'),
      handoff:new RegExp(location+'(?:当地|本地)?(?:仓库|门店|工厂)?(?:交货|交付|交给|签收|收货|提货|自提)','gu'),
      deliverTo:new RegExp('(?:交到|交货到|交货至|货交|交付地点在)'+location,'gu'),
      facility:new RegExp('(?:客户|买家|买方|收货人)(?:设)?在'+location+'的(?:仓库|门店|工厂|收货点)','gu'),
      island:new RegExp('^(?:'+islandPlaces+')$','u'),
      abroad:new RegExp('^(?:'+exportPlaces+')$','u'),
      localSale:new RegExp('(?:'+islandPlaces+')(?:本地|当地|市场)?(?:销售|出售|内销)','u'),
      mainlandSale:new RegExp('(?:'+mainlandPlaces+')(?:市场)?(?:销售|出售|内销)','u'),
      exportSale:new RegExp('(?:'+exportPlaces+')(?:市场)?(?:销售|出售|外销)','u'),
      shipped:new RegExp('^(?:'+transportVerbs+')$','u'),
      shippedInText:new RegExp(transportVerbs,'u')
    };
    return directionPatterns;
  }

  const materialOrSample=/原材料|原料|料件|材料|零件|配件|样品|样机|样件|试样/u;
  const finishedGoods=/成品|产品|整批货物|本批货物|大货/u;
  const notEndpoint=/^(?:省|市)?(?:中转|转运|换船|换车|加工|组装|装配|烘焙|做包装|暂存|待转运)/u;
  const onwardByBuyer=/(?:买方|买家|客户|对方)(?:提货后|收货后|接货后|收到后|随后|再|会)?(?:自行|自己|另行|安排|负责|再|后续).{0,14}(?:转运|运[到往至]|发[到往]|出口|出境)/u;
  const severalPlaces=/^(?:省|市)?(?:市场|的?客户|的?买家)?(?:以及|以外|之外|和|与|及|、|或|\/|外(?!贸))/u;
  const transitFollows=/^(?:再|后|随后|然后|下一程|仅作|只作|用作|只是|仅|只|暂时)*(?:中转|转运|换船|换车|在那里加工|在当地加工)/u;
  const broadPlace=/^(?:海南|海南岛|海南岛内|岛内|海外|境外|国外|内地|中国内地|大陆)$/u;
  const placeFlow=(place,patterns)=>patterns.island.test(place)?'island':patterns.abroad.test(place)?'export':'mainland';
  function readDelivery(clause,patterns,delivery,flows,nextIsTransit){
    const addresses=[...clause.matchAll(patterns.address)];
    if(!nextIsTransit){
      // Keep an unrecognised labelled destination in the comparison. Ignoring
      // it could silently select the other address, even on the opposite route.
      for(const label of clause.matchAll(patterns.addressLabel)){
        if(!addresses.some(m=>m.index===label.index))delivery.unmapped.add(clause.slice(label.index+label[0].length).trim());
      }
      for(const m of clause.matchAll(patterns.deniedAddress))delivery.denied.add(m.groups.city||m.groups.place);
    }
    const matches=[...addresses,...clause.matchAll(patterns.handoff),...clause.matchAll(patterns.deliverTo)];
    if(patterns.shippedInText.test(clause))matches.push(...clause.matchAll(patterns.facility));
    for(const m of matches){
      const place=m.groups.city||m.groups.place, before=clause.slice(0,m.index), after=clause.slice(m.index+m[0].length);
      if(/(?:不(?:会|在|是|到)?|并非|不是在|不应在|不再在)\s*$/u.test(before)||notEndpoint.test(after)||transitFollows.test(after)||nextIsTransit)continue;
      if(severalPlaces.test(after)){delivery.unclear=true;continue;}
      if(place==='国内'||place==='境内'){delivery.staysInChina=true;continue;}
      if(!broadPlace.test(place))delivery.places.add(place);
      delivery.named.add(place);
      delivery.stated=true;
      flows.add(placeFlow(place,patterns));
    }
    // “不出境” excludes export, but still leaves both Hainan and the mainland possible.
    if(/(?:不|未)(?:再|会|需要)?(?:运)?出境|(?:不|未)(?:再|会)?出口/u.test(clause))delivery.staysInChina=true;
    if(/(?:不|未)(?:会|再)?出岛/u.test(clause))flows.add('island');
    else if(!deliveryNegation(clause)&&/(?:货物|成品|本批货|整批货|我们|我方|本方).{0,16}(?:运|发|送)出境/u.test(clause))flows.add('export');
  }
  function deliveryNegation(clause){return /(?:不|未|没|无须|无需|不用|不必).{0,6}(?:出境|出口|交货|交付)/u.test(clause);}

  function recommendLine(value,{singleShipment=false}={}){
    const text=clean(value);
    const insight=root.HainanVoyageInsight || (typeof module==='object' && module.exports ? require('./voyage-insight.js') : null);
    const result=(line,flow,reason,kind='unknown')=>({line,flow,kind,reason});
    const undecided=reason=>result('','',reason);
    if(!text || !insight)return undecided('写下这批货从哪里来、准备卖到哪里，就能按业务推荐主线。');
    const patterns=destinationPatterns(insight.mainlandPlaces);
    const clauses=text.split(/[，,。；;！!\n]|但是|而是/u).map(s=>s.trim()).filter(Boolean);
    const flows=new Set(), purposes=new Set();
    const delivery={places:new Set(),named:new Set(),denied:new Set(),unmapped:new Set(),stated:false,unclear:false,staysInChina:false};
    let ambiguous=false, domesticSale=false;
    const purposeOnly=()=>purposes.size===1?result([...purposes][0],'',purposes.has('import')?'你想先核对进口手续，成品去向仍可稍后确认。':'你想先了解出口业务，成品去向仍可稍后确认。'):null;
    for(const [i,original] of clauses.entries()){
      let clause=original;
      const sample=clause.search(/样品|样机|样件|试样|送样|寄样/u);
      if(sample>=0){
        // A sample shipment alone cannot establish where the finished goods will sell.
        const finished=clause.slice(sample).search(/(?:批量)?成品|大货|批量产品/u);
        if(finished<0)continue;
        clause=clause.slice(sample+finished);
      }
      if(!negatesDirection.test(clause) && !detailUnknown.test(clause)){
        for(const [word,line] of [['进口','import'],['出口','export']]){
          if(clause.includes(word) && inquiry.test(clause) && /手续|单证|申报|报关|税费|税率|关税|许可|备案|流程|要求|政策|退税/u.test(clause)
            || clause.includes('想做'+word))purposes.add(line);
        }
      }
      if(/(?:客户|买家|买方)(?:只是|仍|目前)?(?:希望|倾向|建议|考虑)/u.test(clause))continue;
      const nonDestinationDetail=onlyDetailsUncertain(clause);
      if((unsettledDirection.test(clause)||detailUnknown.test(clause)||/(?:正?在)?考虑.{0,16}(?:发往|发到|卖|销|出口)/u.test(clause)) && directionWord.test(clause)&&!nonDestinationDetail){ambiguous=true;continue;}
      // An unqualified address following the inbound materials belongs to that
      // leg. A new finished-goods subject establishes a distinct shipment.
      const prev=clauses[i-1]||'', nextIsTransit=transitFollows.test(clauses[i+1]||'');
      // 供应商交到我方工厂，不能据此认定成品也卖给这家工厂。
      const receiving=/(?:工厂|厂区)(?:收货|验收|$)|原料仓|来料验收/.test(clause)&&
        !/买家|买方|客户|售给|销售|卖到/.test(clause)&&
        (/进口|采购/.test(clause)||/进口|采购/.test(prev)&&!finishedGoods.test(prev));
      const inputLeg=!finishedGoods.test(clause)&&(materialOrSample.test(clause)||
        receiving||
        materialOrSample.test(prev)&&!finishedGoods.test(prev)&&/^(?:实际|最终)?(?:收货|交货|交付)(?:地址|地点|地)/u.test(clause));
      if(inputLeg&&receiving)purposes.add('import');
      if(!inputLeg&&!onwardByBuyer.test(clause)&&!asks.test(clause)&&!inquiry.test(clause)&&!detailUnknown.test(clause)&&!reported.test(clause))readDelivery(clause,patterns,delivery,flows,nextIsTransit);
      if(negatesDirection.test(clause)||onwardByBuyer.test(clause))continue;
      if(asks.test(clause)||inquiry.test(clause)||nonFactual(clause)||/想做(?:进口|出口)/u.test(clause))continue;
      if(/(?:出口(?:到|至|往)|运往|发往|运到|发到)(?:海南岛?|岛内|海口|三亚|洋浦)(?:加工|组装|装配|工厂|烘焙|$)/u.test(clause)
        && !finishedGoods.test(clause)&&!/(?:卖到|销往|卖给|内销|外销|再出口)/u.test(clause))continue;
      for(const m of clause.matchAll(patterns.named)){
        const {place,verb}=m.groups, after=clause.slice(m.index+m[0].length);
        // “卖给广东客户” names a counterparty. Their registered location does not place the goods.
        if(/^(?:卖给|售给|交给)$/u.test(verb))continue;
        if(severalPlaces.test(after)){ambiguous=true;continue;}
        if(patterns.shipped.test(verb)&&(inputLeg||nextIsTransit||transitFollows.test(after)||notEndpoint.test(after)||
          /^(?:省|市)?的?(?:客户|买家|买方|收货人)/u.test(after)))continue;
        if(patterns.shipped.test(verb)&&(shipmentStop.test(after)||
          patterns.island.test(place)&&!finishedGoods.test(clause)&&!/我们|我方|本方/u.test(clause)||
          /(?:运|送|发).{1,14}的(?:是)?(?:原料|料件|材料|零件|配件)/u.test(clause)))continue;
        if(place==='国内'||place==='境内'){delivery.staysInChina=true;continue;}
        delivery.named.add(place);
        flows.add(placeFlow(place,patterns));
      }
      if(/内销(?!价|税|成本)|(?:内地|国内|岛内)(?:市场)?卖/u.test(clause))domesticSale=true;
      if(/(?:一部分|另一部分|一半|其余|剩下).{0,18}(?:卖|销)(?:往|到|给)?(?:海外|境外|国外)/u.test(clause))flows.add('export');
      if(patterns.exportSale.test(clause))flows.add('export');
      if(patterns.localSale.test(clause))flows.add('island');
      if(patterns.mainlandSale.test(clause))flows.add('mainland');
      // “出口级”“出口退税” describe an item or a topic. Neither states an export sale.
      if(!subjectOnly.test(clause)&&/(?:想|打算|准备|计划|拟|要)出口(?:一批|这批|整批)|(?:出口|外销)(?=$|境外|国外|海外|至|到|新加坡)|(?:成品|产品)(?:将|要|拟|准备|计划)?(?:再|全部|直接)?出口/u.test(clause))flows.add('export');
    }
    const deniedDestination=[...delivery.denied].some(p=>delivery.named.has(p)||broadPlace.test(p)&&flows.has(placeFlow(p,patterns))||
      (p==='国内'||p==='境内')&&(flows.has('mainland')||flows.has('island')));
    const unresolvedAddress=delivery.unmapped.size>1||delivery.unmapped.size>0&&delivery.named.size>0;
    if(singleShipment&&delivery.named.size>1)return undecided('有多个交货地，请先确认本批送到哪里。');
    if(contingent.test(text)||reported.test(text)||disowned.test(text)||splitShipments.test(text)||/(?:原来|原本|原计划|更正|取消|撤回|改为|改成|说错|不对[,，。])/u.test(text)
      ||clauses.some(c=>detailUnknown.test(c)&&!onlyDetailsUncertain(c)) ||ambiguous||delivery.unclear||delivery.places.size>1||
      unresolvedAddress||deniedDestination||flows.size>1||(domesticSale||delivery.staysInChina)&&flows.has('export'))
      return ((!contingent.test(text)&&!reported.test(text)&&!disowned.test(text))&&purposeOnly())||undecided('成品去向还需核对。若有多种去向，先选这次想看的业务线。');
    const flow=[...flows][0]||'';
    const statedDelivery=delivery.stated?'按你填写的本批交货地点推荐。':'';
    if(flow==='export'){
      const kind=insight.exportKind({story:text});
      const reason=kind==='processing'?'成品卖往境外，进口料件和海南加工是出海前的环节。':kind==='transit'?'内地成品经海南发往境外，可先比较两条发货路线。':'这批货准备发往境外，可先核对出口单证和收货地要求。';
      return result('export',flow,statedDelivery+reason,kind);
    }
    if(flow==='mainland')return result('import',flow,statedDelivery+'成品准备销往内地，可沿进口主线核对货源和进入内地的条件。');
    if(flow==='island')return result('','island',statedDelivery+'成品在海南岛内销售，可保留岛内去向，再选择要核对的事项。');
    return purposeOnly()||undecided('目前还不能确定成品卖往哪里。可以补一句，也可以自己选择主线。');
  }
  const api={recommendLine,inspect,supplement,openingTurn,guideIntent,guidedFacts,asksToFillEstimate,statedProcessDetail};
  if (typeof module==='object' && module.exports) module.exports=api;
  root.HainanStoryIntake=api;
})(typeof globalThis==='object'?globalThis:this);
