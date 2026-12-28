// 本机检索只返回可复查的候选。产业条目、备案记录和海关税号互不授予资格。
((root, factory) => {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HainanPolicySearch = factory();
})(globalThis, () => {
  'use strict';
  const norm = s => String(s||'').normalize('NFKC').toLowerCase().replace(/[\s()（）·]/gu,'');
  const stop = new Set(('我们 计划 想在 海南 内地 项目 相关 查询 是不 是否 适用 政策 公司 有限 企业 工厂 生产 制造 达到 条件 申报 备案 属于 哪些 鼓励 限制 淘汰 目录 成品 产品 货物 原料 材料 零件 成套 设备 用途 制品 普通 通用 工业 商业 行业 领域 其他 各类 以上 以下 以及 国家 技术 加工 研发 投资 开发 建设 服务 过程 系统 采用 使用 进口 出口 加增 增值 免关 关税 免税 享受 申请 是否 包括 经营 相关 贸易 进行 境内 国内 经营 全部 关于 原产 产品 类别 失信 工艺 需要 重点 符合 地区 支持 清单 中国 供应 销售 金额 信息 独立 税号 压力 温度 制作 开展 可以 自产 鼓励类 限制类 淘汰类 加工增值 鼓励类产业 企业名单').split(' '));
  const ignore = /(?:我们|想在|计划在|属于|请帮我|能否|可以|怎么办|有没有|政策|海南省?|准备|有限公司|股份有限|集团公司|加工增值|适用|符合|是否|属于|鼓励类|限制类|淘汰类|外商投资|外资企业|企业名单|备案企业|免关税|制造项目|公司|生产企业|怎么|有什么|查一下|哪些|需要|请问|我是一家|我要|行业|内销|人民币|国内|未收录)/g;
  // 剔除口语虚词和制度用语，再对产品描述做检索，避免“措施”命中污染防治设备。
  const administrative=/查询|咨询|需不需要|税收|增值税|加征关税|税款|减免|贸易救济|信用代码|自产货物|享惠主体|申请|备案|一线|二线|措施|排除|关税配额|所有税|进口环节|消费税|简单加工|微小加工|贴标|换包装|整套|下一步|直接|达到|怎么|给我|普通|通用|生产|制造|销售|做什么|相关|问题|工作压力|公称压力|境外|只能|使用温度/g;
  function tokens(value) {
    // 用连续词段找技术名称，保留括号内的参数，每条目录都使用同一种检索方式。
    const terms=new Set();
    for(const part of norm(value).replace(ignore,' ').match(/[\u3400-\u9fff]+|[a-z]{3,}/g)||[]) {
      for(let i=0;i<part.length-1;i++) {
        const pair=part.slice(i,i+2);
        if(!stop.has(pair) && !/^[a-z]{2}$/.test(pair)) terms.add(pair);
      }
      if(/^[a-z]{3,}$/.test(part))terms.add(part);
    }
    return terms;
  }
  function documents(index,industry) {
    const docs=[];
    function push(type,chapter,number,parts,source) {
      const title=chapter+' · 第'+number+'项';
      const text=parts.map(row=>row[1]).join('');
      docs.push({type,title,parts,text,body:norm(text),source});
    }
    for(const row of industry?.rows||[])push(...row,industry.url);
    for(const [number,chapter,text,page] of index?.projects||[])
      push('hainan',chapter,number,[[page,text]],index.industry.url);
    for(const [number,scope,text,page] of index?.foreignProjects||[])
      push('foreign',scope,number,[[page,text]],index.foreign.url);
    const postings=new Map();
    docs.forEach(doc=>{
      for(const term of tokens(doc.text)) {
        if(!postings.has(term))postings.set(term,[]);
        postings.get(term).push(doc);
      }
    });
    return {docs,postings};
  }
  const valveName=/(?:阀门|球阀|闸阀|蝶阀|截止阀|止回阀|安全阀|调节阀|控制阀|减压阀|旋塞阀|切断阀)/;
  function valveFacts(text) {
    const q=norm(text);
    if(!valveName.test(q))return null;
    const mpa=[...q.matchAll(/(?:pn(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)(?:mpa|兆帕))/g)]
      .map(m=>m[1]?Number(m[1])/10:Number(m[2])).filter(x=>x>0);
    const part=/阀门?(?:用)?(?:零部?件|配件)|只[做生产制造]+阀[体芯杆座]|不[制造生产]+整/.test(q);
    const steel=/(碳钢|wcb)/.test(q)&&!/(?:非|不是|不含|不采用|不用)(?:wcb|碳钢)|不锈钢|铸铁/.test(q);
    const hydrogen=/加氢站|氢气球阀/.test(q);
    const cast=q.includes('铸铁截止阀');
    const frequency=q.match(/(?:每小时|每h|启闭频次(?:为)?|频率)(?:只能|启闭|约|达|为|每小时)*(\d+(?:\.\d+)?)(?:次|cycle)/);
    let note='请补充阀体材质、压力等级、具体用途，以及在海南做整阀还是只做零件。';
    if(part)note='先核对零件用途和实际工序。整阀的限制条目不能直接套在阀体或零件上。';
    else if(cast)note='目录把铸铁截止阀列为淘汰类产品。请带上型号和加工工艺，问准备设厂的市县发展改革部门。确认前，先别把优惠算进收益。';
    else if(hydrogen)note='先核对加氢站用途、严密切断功能、工作压力和每小时启闭次数。'+
      (frequency&&Number(frequency[1])<10?'你填的启闭次数低于每小时 10 次，不符合这一项的频次要求。':'这些技术条件都要逐一确认。');
    else if(steel&&mpa.length) {
      const levels=[...new Set(mpa)].join('、');
      note='按你填的压力等级，约为 '+levels+' MPa。请对照产品执行标准确认。'+(mpa.some(n=>n<=10)?
        '限制类目录提到通用类中低压碳钢阀门制造项目，10 兆帕也在“10 兆帕及以下”的范围内。请先确认你的产品是否属于这一类，确认前别把免税算进收益。':
        '你填的压力高于 10 兆帕。仅凭压力还不能判断项目是否属于鼓励类。');
    } else if(steel)note='请补充压力等级及用途。限制类目录提到的是 10 兆帕及以下的通用类中低压碳钢阀门制造项目。';
    return {steel,hydrogen,part,cast,mpa,note};
  }
  function rank(book,value) {
    const q=norm(value);
    const facts=valveFacts(q),foreign=/(?:外资|外商投资)/.test(q)&&!/(?:非外资|无外资|没有外资|内资|不是外资)/.test(q);
    const terms=tokens(q.replace(administrative,'，'));
    for(const unit of ['mpa','nps','class','psi','bar','wcb'])terms.delete(unit);
    if(facts?.part)for(const weak of ['阀门','门用','用零','整阀','套阀'])terms.delete(weak);
    if(facts&&!facts.part)terms.add('阀门');
    const hits=new Map();
    for(const key of terms){
      const group=book.postings.get(key)||[];
      if(group.length>160)continue;
      for(const doc of group){
        let hit=hits.get(doc);
        if(!hit){hit={doc,words:[],score:0};hits.set(doc,hit);}
        hit.words.push(key);
        hit.score+=Math.log(2000/(group.length+1));
      }
    }
    for(const [doc,h] of hits){
      // 短名称仅共享一个双字片段时，避免把企业名等误引到相似的产业词。
      if(!facts&&/^[\u4e00-\u9fff]{3,4}$/.test(q)&&h.words.length===1&&h.words[0].length===2&&!doc.body.includes(q)){
        hits.delete(doc);continue;
      }
      const valveRisk=doc.type==='restricted'&&doc.body.includes('中低压碳钢阀门');
      if(facts&&doc.type==='encouraged'&&doc.body.includes('关键泵、阀部件')&&
          !facts.hydrogen&&(facts.steel||facts.part||/普通|不锈钢|碳钢/.test(q))&&
          !/抗气蚀|旋转控制阀|psa|超高压聚乙烯|储氢|输气管线/.test(q)){hits.delete(doc);continue;}
      if((h.words.length===1&&h.words[0]==='咖啡'&&doc.body.includes('咖啡因')&&!q.includes('咖啡因'))||
        (h.words.length===1&&['门用','用零','用的','所有','只能','成品','有关','消费','咨询','其他','未办','核实','免征','范围','环节','适合','处理','使用'].includes(h.words[0]))||
        (facts&&/阀门/.test(doc.body)&&doc.body.includes('陶瓷阀门')&&!q.includes('陶瓷')&&q!=='阀门')||
        (facts?.part&&h.words.length===1&&h.words[0]==='阀门')){hits.delete(doc);continue;}
      if((doc.type==='foreign'&&!foreign)||(valveRisk&&facts&&(facts.part||facts.cast||facts.hydrogen||
          /不锈钢|非碳钢|不是碳钢/.test(q)||facts.mpa.length&&facts.mpa.every(x=>x>10)))){hits.delete(doc);continue;}
      if(valveRisk&&facts&&facts.steel)h.score+=110;
      if(doc.type==='foreign'&&foreign)h.score+=15;
      if(doc.type==='hainan')h.score+=1;
      if(['obsolete','restricted'].includes(doc.type))h.score+=1;
      const direct=doc.body.length>=3&&q.includes(doc.body);
      if(direct)h.score+=90;
      if(q.length>=2&&doc.body.includes(q))h.score+=12;
      if(h.words.length===1&&!direct&&(/^(?:研制|汽车|材料|工程|基础|配套|压力|加氢|阀门|塑料|供水|检测|标准|运行|切断|液体|温度|海洋|管道|合金|试点|碳钢|公称|高压|加工|管理|一般|供货|通用|管道|批发|贸易)$/.test(h.words[0])&&
        q.length>3&&!(facts&&h.words[0]==='阀门')))hits.delete(doc);
    }
    const sorted=Array.from(hits.values()).sort((a,b)=>b.score-a.score||a.doc.text.length-b.doc.text.length);
    const threshold=Math.min(29,(sorted[0]?.score||0)*.40);
    return sorted.filter(h=>h.score>=threshold);
  }

  function companies(data,value,today,book) {
    const q=norm(value),result=[],duplicates=new Set();
    const fields=String(value).normalize('NFKC').split(/[\s,;、:，。？?]+/u).map(norm).filter(Boolean);
    // 两字只作独立简称线索。品名和已有产业词仍走原来的产品检索，避免用公司名替代品名。
    const shortName=/^[\u3400-\u9fff]{2}$/u.test(q)&&!stop.has(q)&&!book.postings.has(q)&&
      !/^(?:股份|责任|集团|实业|药业|科技|文化|制药|食品|盐场|农旅)$/.test(q)&&
      !(data?.supplier||[]).some(b=>b.published<=today&&b.records.some(row=>norm(row.goods).includes(q)));
    for(const scope of ['filing','supplier']){
      const batches=(data?.[scope]||[]).filter(x=>x.published<=today).sort((a,b)=>b.published.localeCompare(a.published));
      for(const {records,published,sourceUrl} of batches)for(const row of records){
        const name=norm(row.company);
        const id=norm(row.creditCode);
        const sameCode=Boolean(id&&fields.includes(id));
        const otherEntity=/分公司|分厂|子公司|办事处|曾用名|更名前|不是|并非/.test(q);
        const exact=!otherEntity&&(fields.includes(name)||sameCode||q===name);
        const alias=name.replace(/^海南(?:省)?/,'').replace(/(?:海南)?(?:股份)?(?:有限责任|有限|集团)?公司$/,'');
        const partial=!exact&&(q.includes(name)||sameCode||alias.length>=3&&q.includes(alias)||
          shortName&&alias.includes(q)||q.length>=3&&name.includes(q)&&!['有限公司','有限责任公司','股份有限公司'].includes(q));
        const goods=norm(row.goods);
        // 只将独立输入的企业与品名列为双线索。长句可能是否定、举例或同名衍生品。
        const goodsMatch=Boolean(goods&&fields.includes(goods)&&
          (fields.length===1||fields.length===2&&exact));
        const goodsOnly=goodsMatch&&!exact&&!partial&&!/(?:公司|企业|供应商|信用代码)/.test(q);
        if(!exact&&!partial&&!goodsOnly)continue;
        const key=[scope,id||name,goods].join('|');
        if(duplicates.has(key))continue;
        duplicates.add(key);
        result.push({...row,scope,published,sourceUrl,exact,partial,goodsOnly,goodsMatch,shortName:shortName&&partial,
          future:Boolean(row.effective&&row.effective>today)});
      }
    }
    return result.sort((a,b)=>Number(b.exact)-Number(a.exact)||Number(b.goodsMatch)-Number(a.goodsMatch));
  }
  function codeDigits(value){
    const digits=String(value).normalize('NFKC').trim().replace(/^(?:HS(?:编码)?|税号|税目)\s*:?\s*/i,'').replace(/[.\s]/g,'');
    return /^\d+$/.test(digits)?digits:'';
  }
  function codeOf(value){
    const digits=codeDigits(value);
    if(digits)return [8,10].includes(digits.length)?digits.slice(0,8):'';
    const match=String(value).normalize('NFKC').match(/(?:^|[^A-Za-z0-9]|HS|税号)([0-9]{4})[. ]?([0-9]{4})([0-9]{2})?(?![0-9A-Za-z])/i);
    return match?match[1]+match[2]:'';
  }
  function tariff(index,levy,value) {
    const code=codeOf(value),q=norm(value);
    const review=levy?.tariffReview?.rows?.find(([prev,list])=>prev===code||list.includes(code));
    const related=code?[]:(levy?.rows||[]).filter(row=>
      q.length>=2&&(norm(row[1]).includes(q)||norm(row[1]).length>=3&&q.includes(norm(row[1]))));
    return {code,review,related,goods:index?.goods?.[code],row:code&&levy?.rows.find(x=>x[0]===code)};
  }
  function create({index,industry,levy,companies:registry}) {
    const book=documents(index,industry);
    return (value,today=new Date(Date.now()+8*3600000).toISOString().slice(0,10))=>{
      const records=companies(registry,value,today,book);
      const tax=tariff(index,levy,value);
      const entity=records.some(r=>r.exact||r.partial)||/(?:有限(?:责任)?公司|供应商|企业全称|信用代码|企业名单)/.test(value);
      // 仅按用户明示的产品或工艺查产业，不能从税则品名或企业名称反推生产项目。
      const product=entity||codeDigits(value)?'':String(value);
      const rows=product?rank(book,product):[];
      const filing=/加工增值(?:免(?:征)?(?:进口)?关税)?(?:企业)?备案|加工增值.{0,8}(?:首次申请|受理)/.test(norm(value));
      const recognition=/享惠主体|零关税.{0,6}(?:认定|申请|受理)/.test(norm(value));
      return {records,tax,rows,valve:product?valveFacts(product):null,companyQuery:Boolean(entity||records.length||/公司|企业名单|供应商|信用代码|转备案/.test(value)),
        filing,recognition,ruleQuery:filing||recognition||/加征|配额|贸易救济|反倾销|微小加工|排除|免什么税|免所有税|零关税|一线|二线|失信|减让|换包装|贴标|备案条件/.test(value)};
    };
  }
  return {create,codeDigits,codeOf,valveFacts};
});
