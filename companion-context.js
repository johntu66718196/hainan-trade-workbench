/* Notes belong to one order and one browser tab. They never become submitted order fields. */
(() => {
  'use strict';
  const root=globalThis;
  if(root.HainanContinuity)return;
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
  root.HainanContinuity={observe,adoptDraft,recall,prepare};
})();
