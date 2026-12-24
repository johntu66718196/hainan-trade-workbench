/* Notes belong to one order and one browser tab. They never become submitted order fields. */
(() => {
  'use strict';
  const root=globalThis;
  if(root.HainanContinuity)return;
  // Public enquiries may discuss a phone call or a document field. Strip submitted values only.
  const privateReferences = [
    /[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/iu,
    /(?:\b0\d{2,3}[- ]\d{7,8}\b|\+[\d ()-]{7,22}\d|\b1[3-9]\d[ -]?\d{4}[ -]?\d{4}\b)/iu,
    /(?:电话(?:号码?)?|手机(?:号码?)?|联系方式|传真|Tel(?:ephone)?)[\s:：=为是]*[+(（-]?(?:\d[\s()（）-]*){6,14}\d/iu,
    /(?:电话(?:号码?)?|手机(?:号码?)?|联系方式)[\s:：=为是]*[零〇○幺一二两三四五六七八九十]{7,15}/iu,
    /(?:联系人(?:姓名)?|收货人(?:姓名)?)\s*(?:[：:=]|\s+|叫作?|登记为|为|是)\s*(?!(?:谁|什么|哪|怎|如何|否|为了|必填|选填|需要|用于|必须|应该|要填|可以|仅供|在|用来|干什么|用什么))[A-Za-z0-9\u3400-\u9fff][\w.+@\u3400-\u9fff-]{1,}/iu,
    /(?:联系人|联系方式|收货人|致电|联系|打给)\s*(?:为|是|叫|[:：])?\s*[\u3400-\u9fff]{1,4}(?:先生|女士|小姐)/iu,
    /(?:电子邮箱|邮箱|微信号?|联系方式|WhatsApp|Telegram)\s*(?:[：:=]|为|是|\s+)\s*[A-Za-z0-9_][A-Za-z0-9._@+-]{2,}/iu,
    /(?:客户|供应商)(?:联系人|代表)\s*[：:=为叫]\s*[\u3400-\u9fffA-Za-z]{2,}/iu,
    /(?:合同|订单|报关单|提单|发票|批次|回执|凭证|项目|客户|身份证)(?:编号|号码|号|代号)\s*(?:[:：=#＃]|为|是)?\s*[A-Za-z0-9][A-Za-z0-9\/_-]{2,}/iu,
    /(?:合同|订单|报关单|提单|发票|批次|回执|凭证|项目|客户|身份证)(?:编号|号码|号|代号)\s*(?:[:：=#＃]|为|是)\s*(?!(?:谁|什么|哪|怎么|如何|否|必填|选填|指|用|要填|可以|必须|需要))[\u3400-\u9fff][\w\u3400-\u9fff\/-]{1,}/iu,
  ];
  root.HainanContactPrivacy = {
    hasBusinessDetails(value) {
      const text=String(value||'').normalize('NFKC');
      const namedParty = /有限(?:责任)?公司|集团公司|股份公司|(?:公司|企业|客户|供应商|买方|卖方)(?:全称|姓名|名称(?!变更)|名为|叫|[:=])|[\u4e00-\u9fff]{3,}(?:集团|合作社|工贸公司|(?<![工看验建设驻到])厂)|\b(?:llc|ltd|inc|corporation)\b/i;
      const privateDocument = /私人报价|开户行|单证原文|号合同|厂址|[甲乙丙丁东西南北]栋|(?:合同|发票|报关单|提单|身份证)(?:照片|截图|附件|扫描件)/;
      const compact = text.replace(/\s/g,'');
      const quantity = /[半一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟\d][多余来几]?(?:柜|托|台|件|套|吨|只|箱|批|千克|公斤)|[一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟][千仟万亿]/;
      return namedParty.test(text)||namedParty.test(compact)||privateDocument.test(compact)||quantity.test(compact);
    },
    has(text) { return privateReferences.some(rule=>rule.test(String(text||'').normalize('NFKC'))); },
    redact(text) { return privateReferences.reduce((value,rule)=>value.replace(new RegExp(rule.source,'giu'),''),text); }
  };

  const prefix='hainan-order-notes.v1.';
  const cache=new Map();
  const scenes=new Set(['journey','trade','classroom','evolution','desk']);
  const kinds=new Set(['page','input','selection','lookup','lesson']);
  const clean=(v,max=180)=>typeof v==='string'||typeof v==='number'?String(v).trim().slice(0,max):'';
  const guest='guest:unassigned';
  function scope(id){const s=clean(id,256);return s?(/^(order|guest):/.test(s)?s:'order:'+s):guest;}
  function notes(id){
    if(cache.has(id))return cache.get(id);
    let records=[];
    try{const saved=JSON.parse(root.sessionStorage?.getItem(prefix+id)||'[]');if(Array.isArray(saved))records=saved.filter(e=>e&&kinds.has(e.kind)&&scenes.has(e.scene)).slice(-100);}catch{}
    cache.set(id,records);return records;
  }
  function save(id){
    try{root.sessionStorage?.setItem(prefix+id,JSON.stringify(notes(id)));}catch{/* Memory remains available in this tab. */}
  }
  function evidenceLink(url){
    try{const u=new URL(url);return u.protocol==='https:'&&!u.username&&!u.password?u.href:'';}catch{return '';}
  }
  function observe(orderId,raw={}){
    const kind=raw.kind==='select'?'selection':raw.kind;
    if(!kinds.has(kind)||!scenes.has(raw.scene))return;
    const id=scope(orderId), records=notes(id);
    const e={scene:raw.scene,kind,key:clean(raw.key,120),label:clean(raw.label,100),field:clean(raw.field,100),
      title:clean(raw.title,160),value:clean(raw.value,240),unit:clean(raw.unit,15),code:clean(raw.code,16),url:evidenceLink(raw.url),previous:clean(raw.previous,240)};
    if(kind==='lookup'&&!/^\d{2,10}$/.test(e.code))return;
    if((kind==='input'||kind==='selection')&&!e.field)return;
    const same=x=>x.scene===e.scene&&x.kind===e.kind&&x.key===e.key&&x.field===e.field;
    const previous=[...records].reverse().find(same);
    const last=records.at(-1);
    if(last&&same(last)&&last.value===e.value&&last.title===e.title&&last.code===e.code&&last.url===e.url&&last.unit===e.unit&&last.label===e.label)return;
    if(kind==='input'||kind==='selection'){
      if(previous&&e.value===previous.value)return;
      if(!e.previous&&previous)e.previous=previous.value;
      if(!e.value&&!e.previous)return;
    }
    records.push(e);if(records.length>100)records.shift();save(id);
  }
  function adoptDraft(from,to){
    const src=to===undefined?guest:scope(from),dst=scope(to===undefined?from:to);
    if(!src.startsWith('guest:')||!dst.startsWith('order:')||src===dst)return;
    const target=notes(dst);
    if(!target.some(e=>e.kind!=='page')&&notes(src).length){cache.set(dst,[...notes(src),...target].slice(-100));save(dst);}
    cache.delete(src);try{root.sessionStorage?.removeItem(prefix+src);}catch{}
  }
  const digits='零一二三四五六七八九';
  function cnNumber(value){
    // "一万五" may mean 15,000 in spoken Chinese. Only use an unambiguous written amount.
    if(/[百千万亿][一二两三四五六七八九]$/.test(value))return NaN;
    let section=0,total=0,digit=0;
    for(const c of value.replaceAll('两','二')){
      const n=digits.indexOf(c);
      if(n!==-1){digit=n;continue;}
      const unit={十:10,百:100,千:1000,万:10000,亿:100000000}[c];if(!unit)return NaN;
      if(unit<10000)section+=(digit||1)*unit;
      else{total+=(section+digit)*unit;section=0;}
      digit=0;
    }
    return total+section+digit;
  }
  function money(text){
    const normal=String(text||'').normalize('NFKC').replace(/(\d),(?=\d{3}(?:\D|$|,))/g,'$1')
      .replace(/([零一二两三四五六七八九十百千万亿]+)点([零一二三四五六七八九]+)/g,(_,whole,decimal)=>{
        const fraction=Array.from(decimal,c=>digits.indexOf(c)).join('');
        return String(cnNumber(whole))+'.'+fraction;
      });
    const units={亿:100000000,万:10000,千:1000};
    const matches=[...normal.matchAll(/(?:(\d+(?:\.\d+)?)\s*([亿万千]?)|([零一二两三四五六七八九十百千万亿]+))\s*(?:元|块钱)/g)];
    return matches.map(m=>m[1]?Number(m[1])*(units[m[2]]||1):cnNumber(m[3])).filter(Number.isFinite);
  }
  const formatted=n=>new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2}).format(n)+' 元';
  const category=text=>{
    if(/境内采购|境内料件|国内采购|国内料件/.test(text))return '境内采购料件';
    if(/进口料件|进口主石|进口材料/.test(text))return '进口料件';
    if(/内销价|成交价/.test(text))return '整批内销价格';
    if(/额外成本|额外增加|成本差额/.test(text))return '额外成本';
    return '';
  };
  const lesson=e=>e.scene==='classroom'||e.kind==='lesson';
  const fieldText=e=>[e.title,e.field].filter(Boolean).join(' · ');
  const valueText=e=>e.value+(e.unit&&!e.value.endsWith(e.unit)?e.unit:'');
  const backRef=/刚才|刚刚|之前|先前|前面|前一|上一步|上页|上一页|上次|最初|一开始|还记得|你说的|你提到|那(一笔|笔|个|条|份|一?项|一?万|[0-9]+)|刚查/;
  const focusQuestion=/重点|关注点|一直在问|关心什么|关心的|聊了哪些|聊过什么/;
  const qHistory=/问(过|了|的)(你)?(哪些|什么|啥|哪)|我(刚才|之前)的(提问|问题)|上个问题/;
  const simTurn=t=>t.scene==='classroom'||/练习|课堂|教学|教练/.test(t.label||'')||/模拟订单|练习题|这道练习|这道题/.test(t.answer||'');
  function moneyReply(q,records,history){
    const amounts=money(q);if(amounts.length!==1)return null;
    const n=amounts[0],matches=[];
    for(const e of records){
      if(e.kind==='page'||e.kind==='lookup')continue;
      const t=[e.title,e.field,valueText(e)].filter(Boolean).join(' ');
      if(money(t).includes(n))matches.push({sim:lesson(e),text:fieldText(e)||e.label,cat:category(t),title:e.title,observed:true});
    }
    for(const t of history.slice(-10)){
      if(!simTurn(t))continue;
      const clauses=String(t.answer||'').replace(/(\d),(?=\d{3})/g,'$1').split(/[，,。；;\n]/);
      for(const [index,clause] of clauses.entries()){
        const found=money(clause);
        if(found.length!==1||found[0]!==n)continue;
        const next=clauses[index+1]||'';
        const detail=/^(计入|归入|算入|属于)/.test(next)&&!money(next).length?clause+'，'+next:clause;
        if(category(detail))matches.push({sim:true,text:detail.trim().slice(0,120),cat:category(detail),key:t.key});
      }
    }
    const pool=/练习|例题|模拟|小课堂/.test(q)?matches.filter(m=>m.sim):
      /工单里|测算记录|本次测算|这笔测算|本票填|实际填/.test(q)?matches.filter(m=>!m.sim):matches;
    if(!pool.length)return '这笔 '+formatted(n)+' 还没有能对应的来源。你指的是练习里的金额，还是这批货的实际费用？';
    const options=[...new Set(pool.map(m=>(m.sim?'练习':'这批货')+' · '+(m.cat||m.text)))];
    if(options.length>1)return '我找到了多个可能的去向：'+options.join('、')+'。你指的是哪一项？确认前保留本票原值。';
    const subjects=[...new Set(pool.map(p=>p.title).filter(Boolean))];
    const specified=subjects.filter(title=>q.includes(title));
    if(subjects.length>1&&specified.length!==1)return '同一金额对应'+subjects.map(t=>'“'+t+'”').join('和')+'。你想继续问哪一项？';
    const m=(specified.length?pool.find(p=>p.title===specified[0]):pool.find(p=>p.observed))||pool.at(-1);
    if(m.sim){
      const subject=m.title?'刚才练习中的“'+m.title+'”涉及 ':'刚才练习里提到的 ';
      const detail=m.cat?'，计入“'+m.cat+'”。':'，记录的是“'+m.text+'”。';
      return subject+formatted(n)+detail+'\n这笔钱只用于教学，这批货的实际成本仍按采购价、领料记录或报价填写。';
    }
    return '你给这批货填过 '+formatted(n)+'，对应“'+(m.text||m.cat)+'”。这是当时填写的数值，是否计入本批取决于实际用途和单据。';
  }
  function recall(q,opts={}){
    q=clean(q,2000);if(!q)return null;
    const {context={},orderId}=opts,scopeId=scope(orderId);
    const history=(Array.isArray(opts.history)?opts.history:[]).filter(t=>t&&t.question&&(!t.orderId||scope(t.orderId)===scopeId));
    const records=notes(scopeId),recent=[...records].reverse();
    const result=(answer,links=[])=>({answer,source:'这笔测算的记录',links});
    if(qHistory.test(q)&&(backRef.test(q)||/^我/.test(q))){
      const last=history.filter(t=>!qHistory.test(t.question)).at(-1);
      return result(last?'你在“'+(last.label||'这笔测算')+'”问过：“'+clean(last.question,240)+'”。':'你还没在这笔测算里问过其他问题。');
    }
    if(focusQuestion.test(q)&&/我|本单|这笔|工单|测算记录|本次测算|我们/.test(q)){
      const seen=new Set(),topics=[];
      for(const t of history.slice().reverse()){
        if(focusQuestion.test(t.question)||qHistory.test(t.question)||seen.has(t.question))continue;
        seen.add(t.question);topics.push((simTurn(t)?'练习 · ':'')+clean(t.question,100));if(topics.length===3)break;
      }
      if(topics.length)return result('你最近问过这些问题：\n'+topics.map((x,i)=>String(i+1)+'. '+x).join('\n'));
      const items=recent.filter(e=>!lesson(e)&&e.field&&e.value).slice(0,3);
      return result(items.length?'你最近填过 '+items.map(e=>e.field+'“'+valueText(e)+'”').join('、')+'。目前没有单独记录你的关注重点。':'这笔测算里还没有足够的记录。');
    }
    const thisAssessment=/本次测算|这笔测算|当前测算|自己的测算|我的测算记录|本工单|这笔工单/.test(q);
    if(!thisAssessment&&!backRef.test(q)&&!(/练习|例题|刚才那/.test(q)&&money(q).length))return null;
    if((/税号|编码|海关号/.test(q)&&/查|选|看|哪|什么|多少/.test(q))||/查(看|阅|了|过|的){1,2}(哪(款|个)商品|什么商品)/.test(q)){
      const e=recent.find(x=>x.kind==='lookup'&&x.code);
      return e?result('你上次为这批货查的是 '+e.code+(e.title?' “'+e.title+'”':'')+'。这是查看过的商品记录，适用税率还取决于实际货物、原产地与业务日期。',e.url?[{url:e.url,title:e.title||'原始资料'}]:[]):result('你还没为这批货打开过具体税号。可以在税则查询中点开一条商品记录，再回来继续。');
    }
    if(/哪(一|堂|节)?课|哪(个|道)练习|什么课|什么练习|学了什么/.test(q)){
      const e=recent.find(lesson);
      return result(e?'你最近在“'+e.label+'”查看了“'+(e.title||e.field||e.value)+'”。这里记录的是教学情景。':'你还没在这笔测算里打开过课堂练习。');
    }
    if(/在哪(一|个)?(页|步)|哪(一|个)?页|在看什么|在做什么/.test(q)&&!/填|选|改|金额|税号/.test(q)){
      const e=recent.find(x=>x.scene!==context.scene||x.key!==String(context.key));
      if(e)return result('之前有操作记录的是“'+(e.label||e.field)+'”'+(e.field?'，当时查看或填写的项目是“'+e.field+'”':'')+'。');
      return result('这笔测算还没有上一页的填写记录。');
    }
    const inPractice=context.scene==='classroom'||Boolean(context.practice)||String(context.key||'').startsWith('practice:');
    if(inPractice&&!thisAssessment&&!/上一步|上一页|前一页|上页|在(哪|哪一)页|哪(个|一)步|实际工单|实际测算|本次测算|测算记录|本票已填/.test(q))return null;
    if(/业务描述/.test(q)&&/从哪.{0,4}写|怎么写|如何写|怎么填|如何填|该写什么/.test(q))return null;
    if(/说的业务|业务描述|我(们)?做什么|我(们)?是(什么|哪家)(企业|公司)/.test(q)){
      const company=/企业|公司/.test(q);
      const e=(company&&recent.find(x=>x.kind==='input'&&/企业|公司/.test(x.field)&&x.value))||
        recent.find(x=>x.field==='业务描述'&&x.value);
      return result(e?'你在“'+e.field+'”中填写的是：“'+e.value+'”。':'这笔测算尚未记录这项信息。');
    }
    if(money(q).length&&/哪|计入|算|归|意思|指|填|用|钱|元呢/.test(q)){
      const answer=moneyReply(q,records,history);if(answer)return result(answer);
    }
    const action=/选|填|改|输入|清空|做了什么|操作/.test(q);
    if(action){
      // Specific order questions need both the latest saved field and its effect on eligibility.
      // The voyage adapter can also read orders created before observation tracking existed.
      if(context.scene==='journey'&&!inPractice&&/工序|加工方式|销售去向|销售流向|销售目的地|销往哪|卖到哪/.test(q))return null;
      const priorPage=/上一步|上一页|前一页|上页/.test(q);
      const items=recent.filter(e=>q.includes('选')&&!/填|改|输入/.test(q)?e.kind==='selection':e.kind==='input'||e.kind==='selection');
      const field=items.find(e=>q.includes(e.field))?.field;
      const e=items.find(x=>(!priorPage||x.scene!==context.scene||x.key!==String(context.key))&&(!field||x.field===field)&&(!/改了|改过|改成|改动/.test(q)||x.previous));
      if(!e)return result('这笔测算里还没找到这项记录。你想查哪一栏？');
      const val=valueText(e)||'已清空';
      return result('在“'+(e.label||e.field)+'”这一步，'+e.field+(e.previous?'从“'+e.previous+'”改为“'+val+'”。':'记录为“'+val+'”。'));
    }
    if(/那(个|条|一项|项)|这个|刚才那个/.test(q)){
      const candidates=recent.filter(e=>e.kind!=='page').slice(0,3);
      if(candidates.length)return result('你指的是'+[...new Set(candidates.map(e=>'“'+(fieldText(e)||e.label||e.code)+'”'))].join('、')+'中的哪一项？');
      return result('你指的是哪个字段、商品或课堂例子？告诉我名称，我再接着解释。');
    }
    return null;
  }
  function prepare(question,{context={}}={}){
    const text=clean(question,2000),field=clean(context.publicFieldLabel||context.fieldLabel,80);
    return field&&/^(这(个|一)?(字段|项)|这里)(怎么|如何)填[？?]?$/.test(text)?'“'+field+'”应如何填写？':text;
  }
  // Form actions can reuse the visitor's own recent words in this order. A
  // different scene, a tender or an exercise starts a separate conversation.
  function formQuestions(transcript) {
    const questions=[];
    for(const turn of transcript.slice(-6).reverse()){
      if(turn.scene!=='journey'||turn.ownerOnly||turn.practice||turn.procurementId||turn.procurementOp||
          turn.tenderPreview||String(turn.key).startsWith('practice:')||/练习|课堂|教学|教练/.test(turn.label||'')||turn.source==='课堂练习')break;
      if(!turn.suggested&&typeof turn.question==='string')questions.unshift(turn.question);
    }
    return questions;
  }
  root.HainanContinuity={observe,adoptDraft,recall,prepare,money,formQuestions};
})();

/* These instructions describe the visible form. They run locally, including without a network. */
(() => {
  'use strict';
  function followups(items) {
    return [...new Set((Array.isArray(items)?items:[]).filter(s=>typeof s==='string'&&s.trim().length>1&&s.length<=100&&!/[<>\x00-\x1f]|https?:\/\//i.test(s)).map(s=>s.trim()))].slice(0,3);
  }
  function format(text) {
    return String(text??'').replace(/\r\n?/g,'\n').replace(/。{2,}/g,'。')
      .replace(/([：:；;？?。])[ \t]*(?=[1-9](?:[.、）)]\s*)?[\u3400-\u9fff])/g,'$1\n')
      .replace(/\n{3,}/g,'\n\n').trim();
  }
  function exportTopic(raw,flow) {
    const q=String(raw||'').trim();
    if(!q || flow && flow!=='export' || /招标|采购公告|找(?:海外)?客户|获客|所得税|教学示例|课堂练习|(?:上一步|上一页|上次|刚才).{0,12}(?:选|填|改)|(?:我|本单).{0,4}(?:选过|选了|填写了)|^(?:请|帮我|请帮我)?(?:打开|跳到|切换|查看页面|查询税号|删除|清空|把|将).{0,35}(?:报告|页|选为|打开|改成|改为|填为|清空|删除)/u.test(q))return null;
    const explicit=/出海|出口|出境|外销|外贸|(?:卖(?:到|往|给|向)?|销售(?:到|给)?|销往|发往|发到|供应|开拓)(?:海外|境外|国外|外国)|海外(?:市场|销售|买家|客户)/u.test(q);
    if(flow!=='export'&&!explicit)return null;
    const asking=/[?？]|什么|怎么|怎样|如何|哪些|能否|是不是|是否|能不能|可不可以|要不要|有无|多少|准备啥|有啥|吗|对比|比较/u.test(q);
    if(!asking)return null;
    if(/30\s*[%％]|百分之三十|三成|(?:加工)?增值率|增值门槛/u.test(q))return 'threshold';
    if(/原产地|原产资格|目的国|目的地(?:国|税|准入)|当地(?:税|准入|关税)|进口国|对方(?:关税|收税)|海外准入/u.test(q))return 'destination';
    if(/通关|出口报关|出境.{0,10}报关|出口关税|单一窗口|检验检疫|许可证|退税|退(?:多少|几个点)税/u.test(q))return 'customs';
    if(/运费|转运费|港杂|交期|船期|货代|物流成本/u.test(q))return 'freight';
    if(/料件|一线|零关税|进口端/u.test(q)&&/优惠|免税|少交|关税|税款|纳税|清单|手续/u.test(q))return 'import';
    if((explicit||/^(?:请问|那|这笔订单|这单|本单|这批货|我们?|现在|还|我该|该|先|需要|要|下一步|准备)/u.test(q))&&/(?:先|下一步|要|该|需要|得).{0,5}(?:查|核对|比较|准备|补哪些|做什么)|(?:要|需|准备).{0,8}(?:资料|材料|单据|条件)/u.test(q))return 'next';
    return /帮助|(?:能|可以)帮.{0,6}(?:什么|啥|哪)|帮.{0,4}解决(?:什么|哪些)|帮得上|有(?:什么|啥|哪些|没有)?(?:用|作用|好处|优势|便利|政策|优惠|价值|支持)|提供(?:什么|哪些|啥)(?:便利|服务|支持)|能(?:为.{1,12})?(?:做什么|做点什么)|划算|值不值|省(?:钱|税)|便宜|值得|能少(?:花|付|交)/u.test(q)?'overview':null;
  }
  function exportAnswer(topic,guide) {
    const {kind,cases,summary,threshold,customs,destination,tasks,sources}=guide;
    const primary=kind==='unknown'?cases:cases.slice(0,1);
    const describe=item=>[item.title,item.benefit,item.limit,item.next].filter(Boolean).join('。').replace(/。{2,}/g,'。');
    let lines;
    switch(topic){
    case 'threshold':lines=[threshold,summary];break;
    case 'destination':lines=[destination,'这里没有核定这笔货在目的国的实际税额。'];break;
    case 'customs':lines=[customs,'出口退税另按实际出口方式、货物和单证核实，本机没有核定这笔退税。'];break;
    case 'freight':lines=['请让货代按同一票货、同一目的港、同一交货条件分别报内地直发和经海南发货。对齐提货、转运、仓储、港杂和海运费用，再核对船期、预计到货时间。', '口岸公示收费只作核对。没有两条路线的实际报价和船期，还无法判断这票货哪条路更便宜或更快。'];break;
    case 'import':lines=[summary,...cases.filter(item=>item.key==='processing').map(describe),threshold];break;
    case 'next':lines=[summary,...primary.map(item=>item.next),...tasks];break;
    default:lines=[summary,...primary.map(describe),destination,customs,threshold];
    }
    return {answer:[...new Set(lines.filter(Boolean))].join('\n\n'),source:'出海指引 · 本机归档',links:sources};
  }
  function forForm(raw,active,fields) {
    const q=String(raw||'').trim();
    fields=Array.isArray(fields)?fields.filter(s=>s?.tip&&s.title):[];
    const title=s=>s?.title||s?.label||'';
    const named=fields.filter(s=>q.includes(s.title));
    const asksForm=/怎么填|如何填|怎样填|填什么|填哪|怎么选|能留空|要填吗|必须填|取数|从哪.{0,5}(?:抄|找)|带我填|教我填|逐行|每一行/;
    const asksPage=/这(?:一)?页|这个页面|这张表|各栏|逐行|每一行|每一栏|从哪.{0,3}开始/;
    const asksMissing=/(?:还缺什么|还缺哪|还要填哪|还要补哪|哪些没填)/;
    const asksHere=/^(?:(?:你|您|请|那|我|教|帮|能|该|到底|应该|要|想|知道|一下|问|这个|这格|这里|这项|这一栏|这个字段|这行|怎么|填|写|什么|才|对|如何|呢|吗|呀|啊|[？?，,。！!\s]))+$/;
    const missing=fields.filter(s=>s.missing);
    const genericMissing=/^(?:那|我|这单|本单|现在|目前|请问)*(?:还缺|还要填|还要补|哪些没填)/;
    const relevant=!!named.length||asksPage.test(q)||asksHere.test(q.split(/[?？]/)[0])||genericMissing.test(q);
    if (!relevant||(!asksForm.test(q)&&!asksMissing.test(q))) return null;
    const questionFor=s=>s.question||title(s)+'怎么填？';
    const lines=[],selected=named.length?named:(!asksPage.test(q)&&active?[active]:[]);
    if (asksForm.test(q) && selected.length) {
      for(const item of selected.slice(0,3)) {
        lines.push((title(item)?title(item)+'：':'')+item.tip+(item.example?'\n例如，'+item.example:''));
      }
    } else if(asksForm.test(q) && fields.length){
      const first=(missing.length?missing:fields).slice(0,3);
      lines.push('从这几栏填起。',first.map((s,i)=>(i+1)+'、'+s.title+'：'+s.tip).join('\n'));
    }
    if(asksMissing.test(q)&&fields.length)lines.push(missing.length?'还要补：'+missing.slice(0,4).map(title).join('、')+'。':'当前这些栏位已经填过，可按单据再核对一次。');
    return lines.length?{tip:lines.join('\n\n'),choices:followups((named.length?named:missing.length?missing:fields).map(questionFor))}:null;
  }
  function recovery(raw) {
    const q=String(raw||'').trim().replace(/[？?。！!]+$/,'');
    const named=!/怎么|如何|能否|想查|有没有|运到|出口到|进口到|发往|卖到|想问/.test(q);
    if (named&&/^[\u3400-\u9fffA-Za-z·]{2,18}(?:航空(?:公司)?|航司)$/.test(q))
      return {answer:'你想从哪个角度了解'+q+'？选一项，我就按那件事往下查。',choices:[q+'进口飞机或航材，怎么查关税？',q+'进口机上食品或用品，先核对什么？',q+'作为承运人，运货进出海南需要哪些单证？']};
    if (named&&/^[\u3400-\u9fffA-Za-z·]{2,18}(?:港|港口|码头|物流(?:公司)?|货运公司|船务(?:公司)?)$/.test(q))
      return {answer:'你想在'+q+'办哪件事？',choices:[q+'进口货物怎么准备报关资料？',q+'转运时要核对哪些单证？',q+'询问运输费用要提供哪些货物信息？']};
    if (/税率|怎么查关税|怎么归类|商品编码|税号/.test(q))
      return {answer:'这次没能查到税则原文。先找商品的规格书，记下品名、材质和用途；如果已有税号，再核对原产地和业务日期。可以用这些条件重试。'};
    if (/单证|报关资料|申报资料|许可|机上食品/.test(q))
      return {answer:'这次没能核实适用的手续。先从订单确认货物是什么、从哪里发到哪里，以及谁负责申报。带上这三项重试，才能对到具体要求。'};
    if (/运费|运输费用|货代/.test(q))
      return {answer:'询运费可以先备好起运地、收货地、货物名称、件数、重量和尺寸，让货代分列运费和附加费。实际报价以货代回复为准。'};
    return null;
  }
  function processingScenario(raw,ruleUrl) {
    const q=String(raw||'');
    if (!/海南/.test(q)||!/加工|组装|装配|制造|精炼|精馏|打磨|镶嵌|生产/.test(q)||
        !/免(?:征)?(?:进口)?关税|免税|加工增值.*优惠|享受.*优惠/.test(q)||
        /新加坡|迪拜|其他自贸|增值税率|出口退税|进口到海南.*设备自用/.test(q)) return null;
    const mainland=/卖到内地|卖去内地|销往内地|进入内地|销往大陆/.test(q);
    const sale=mainland?'你提到成品卖到内地。':'先确认买家在哪里收货。卖到内地、岛内销售、出口，要分开核对。';
    if (!ruleUrl) return {source:'查证指引',answer:sale+' 再到海关总署第 158 号公告核对加工工序、料件和企业备案。',links:[{url:'https://policy.mofcom.gov.cn/claw/clawContent.shtml?id=103436',title:'查看海关总署 2025 年第 158 号公告'}]};
    return {source:'本机政策资料',answer:'只凭在海南组装或加工，还不能确定这批货能免进口关税。'+sale+'\n\n若卖到内地，先核对三件事：用到哪些保税或零关税进口料件；海南工厂和这项鼓励类加工业务是否已备案；同批货的加工增值能否达到 30%。工序和货物也要排查公告列出的例外。'+
      (mainland?'\n\n先看料件进口报关单：这批用了哪些进口部件？':'\n\n这批成品准备送到内地、海南岛内，还是境外？'),
      links:[{url:ruleUrl,title:'海关总署 2025 年第 158 号公告 · 第二至四条、第七及第十一条'}]};
  }
  function recoveryForQuestions(raw,active,fields,ruleUrl) {
    const parts=String(raw||'').split(/(?<=[?？])|[；;]/).map(s=>s.replace(/^[，,\s]*(?:另外[，,\s]*)?/,'').trim()).filter(Boolean);
    if(parts.length<2||parts.length>4||parts.some(s=>!/[？?]|怎么|怎样|什么|哪|多少|能否|是否|如何|需要|能不能/.test(s)))return null;
    const steps=[],links=new Map(),choices=[];
    for(const [i,q] of parts.entries()){
      const help=processingScenario(q,ruleUrl)||forForm(q,active,fields)||recovery(q);
      const response=help?.answer||help?.tip;
      steps.push((i+1)+'、'+q+'\n'+(response||'这部分还需要联网核实，可以点下面的问题单独重试。'));
      if(!response)choices.push(q);
      for(const link of help?.links||[])links.set(link.url,link);
      choices.push(...(help?.choices||[]));
    }
    return {answer:steps.join('\n\n'),links:[...links.values()],choices:followups(choices)};
  }
  globalThis.HainanAnswerGuide={forForm,followups,format,recovery,processingScenario,recoveryForQuestions,exportTopic,exportAnswer};
})();
