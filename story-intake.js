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
  const actions = /(?:进[出]?口(?!税|关税|增值税)|進口|出口|内销|內銷|外销|转运|转口|采购|採購|进货|买入|购入|买|购进|销售|銷售|销往|銷往|销至|卖给|賣給|卖到|賣到|卖往|卖|賣|发货|交付|供货|运往|運往|发往|加工|组装|組裝|装配|制造|製造|生产|生產|制作|製作|改装|改裝|焙炒|烘焙|研磨|雕刻|镶嵌|分装|灌装|提纯|清洗|焊接|冶炼|压榨|锻造|纺织|编织|做成|制成|做|贴标|换包装|组焊|检修|维修|热处理)/u;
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
    const clauses = text.split(/[,，。;；!?！？\n]/u).map(s=>s.trim()).filter(s=>s && !unrelated.test(s) && !/^(?:没想好|还没决定要做|尚未决定|我想知道要交多少|帮我查进口关税政策)/u.test(s));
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

  const api={inspect,supplement};
  if (typeof module==='object' && module.exports) module.exports=api;
  root.HainanStoryIntake=api;
})(typeof globalThis==='object'?globalThis:this);
