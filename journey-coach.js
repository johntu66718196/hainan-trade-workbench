/* Branches are transient. Only enumerated teaching signals may leave this browser. */
(() => {
  'use strict';
  const money = value => new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 2}).format(value) + ' 元';
  const sign = net => net > 0 ? 'saving' : net < 0 ? 'loss' : 'even';
  const costText = net => net > 0 ? '整批净省 ' + money(net) : net < 0 ? '整批多花 ' + money(-net) : '两种方案成本持平';
  const expenseGap = extra => extra > 0 ? '海南多花 '+money(extra) : extra < 0 ? '海南少花 '+money(-extra) : '两边花费一样';
  const policyUrl = 'https://cws.mofcom.gov.cn/swcjzc/art/2025/art_aed05e0d9ef34930ad1ccfaffb7baac5.html';
  const sample = {basis:'example', duty:16000, extra:3000, base:600000};
  const button = (key, label, primary = false) => '<button type="button" data-coach="'+key+'"'+(primary?' class="coach-primary"':'')+'>'+label+'</button>';
  const field = () => document.getElementById('coach-fee');
  let session = null, observation = null, message = '', pageTopic = 'cost';
  let queued = null, inFlight = false, queueTimer = null, revision = 0;

  function practiceKey() {
    const scope=window.HainanCompanion?.scope?.();
    return scope?'hainan-practice-v1:'+scope+':'+(document.body.dataset.page||'0'):'';
  }
  function savePractice() {
    const key=practiceKey(),s=session;
    if (!key || !s || s.ownerKey!==key) return;
    try {
      // The resume record remains in this tab. It contains only this exercise, never a report submission.
      const {topic,mode,basis,base,instance,newFee,choice,outcome,answer,process,editing}=s;
      sessionStorage.setItem(key,JSON.stringify({topic,mode,basis,base,instance,newFee,choice,outcome,answer,process,editing}));
    } catch { /* The exercise continues in memory when storage is unavailable. */ }
  }
  function restorePractice() {
    const key=practiceKey();
    if (!key || session || observation) return;
    try {
      const s=JSON.parse(sessionStorage.getItem(key)||'null');
      if (!s || !['ingredient','cost','process'].includes(s.topic) || !['teach','branch'].includes(s.mode)
          || !['example','order'].includes(s.basis) || !s.base || ![s.base.duty,s.base.extra].every(Number.isFinite)
          || !['pack','make'].includes(s.process) || !['none','eligibility','cost'].includes(s.choice)
          || typeof s.newFee!=='string' || !/^-?\d{0,12}(?:\.\d{0,2})?$/.test(s.newFee)
          || typeof s.answer!=='string' || typeof s.instance!=='string') return;
      session={...s,ownerKey:key,network:'',guidance:'',lastSignal:null};
      window.HainanCompanion?.refresh();
    } catch { /* Discard an incomplete or older record. */ }
  }
  function stop() {
    revision++;
    clearTimeout(queueTimer);
    queued = null;
  }
  function reset() {
    if(session?.ownerKey){try{sessionStorage.removeItem(session.ownerKey);}catch{}}
    stop();
    session = null;
    observation = null;
    message = '';
  }
  function start(topic, context, mode = 'teach') {
    stop();
    const base = context.cost || sample;
    const isCost = topic === 'cost';
    // A real order with no calculable cost can still train against the labelled sample.
    const basis = topic === 'ingredient' ? 'example' : isCost ? base.basis : context.hasOrder ? 'order' : 'example';
    const newFee = base.basis === 'example' ? 18000 :
      base.extra >= base.duty ? Math.max(0, Math.round(base.duty * 0.8)) : Math.round(base.duty * 1.1 + 1);
    session = {topic, mode, basis, base, ownerKey:practiceKey(), instance:Date.now().toString(36), newFee:String(newFee), choice:'none', outcome:'unknown', answer:'', process:'pack',
      network:'', guidance:'', editing:mode === 'branch', lastSignal:null};
    if(topic==='ingredient')recordLesson('境内采购料件','金托','10000','元');
    refresh();
    transmit('open');
  }
  function signal(event, s) {
    return {topic:s.topic, mode:s.mode, event, basis:s.basis,
      choice:event === 'answer' ? s.choice : 'none', outcome:event === 'open' ? 'unknown' : s.outcome};
  }
  function transmit(event) {
    const s = session || observation;
    const payload = signal(event, s);
    const signature=JSON.stringify(payload);
    if(s.signature===signature && ['ready','pending'].includes(s.network)) {paintNetwork();return;}
    stop();
    s.signature=signature;
    s.lastSignal = event;
    s.network = 'pending'; s.guidance = ''; s.receipt = null; s.providerMessage = '';
    paintNetwork();
    enqueue({s, payload:signature, revision, attempt:0},event==='answer'?0:320);
  }
  function enqueue(job, delay){
    queued=job;job.ready=false;
    clearTimeout(queueTimer);
    queueTimer=setTimeout(()=>{job.ready=true;sendLatest();},delay);
  }
  async function sendLatest(){
    if(inFlight||!queued?.ready)return;
    const job=queued,s=job.s;
    queued=null;inFlight=true;
    const current=()=>revision===job.revision && (session||observation)===s;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60000);
    try{
      const response=await fetch('api/coach', {method:'POST', headers:{'Content-Type':'application/json'}, credentials:'same-origin',
        signal:controller.signal, cache:'no-store', body:job.payload});
      if(!current())return;
      const result=await response.json();
      if(!current())return;
      if(!response.ok&&['billing_unavailable','authentication_failed','rate_limited'].includes(result.providerStatus)){
        s.providerMessage = result.error;
        s.network = 'error';
        return;
      }
      if([429,503].includes(response.status)&&job.attempt<2){
        const wait=[1600,4000][job.attempt++];
        enqueue(job,wait);
        return;
      }
      if(!response.ok)throw Error();
      if(result.ok!==true||result.engine!=='deepseek-harness'||!useful(result.guidance))throw Error();
      s.network='ready';s.guidance=result.guidance;s.receipt=result.receipt;
    }catch{
      if(current())s.network='error';
    }finally{
      clearTimeout(timer);inFlight=false;
      if(current())paintNetwork();
      // An old server-side execution can continue after a fetch abort. Let it finish, then run the latest choice once.
      sendLatest();
    }
  }
  function paintNetwork() {
    const box = document.getElementById('coach-network');
    const item = session || observation;
    if (!box || !item) return;
    const {network, guidance} = item;
    box.setAttribute('aria-busy', String(network === 'pending'));
    box.replaceChildren();
    if(!network)return;
    if(network==='ready'&&useful(guidance)){
      const label=document.createElement('small'),copy=document.createElement('p');
      label.textContent='关税小助手 · 练习提示';
      if(window.HainanCompanion?.formatAnswer)window.HainanCompanion.formatAnswer(copy,guidance);
      else copy.textContent=guidance;
      box.append(label,copy);return;
    }
    if(network==='pending'){box.textContent='正在读这道练习…';return;}
    // The question and the local explanation remain usable while the online service is unavailable.
    const tip=document.createElement('p');
    tip.textContent=item.topic==='ingredient'?'看领料单上的生产工单号，能找出这盒配石应记入哪一批。':
      item.topic==='process'?'把工序写成动作，再和仅换包装、贴标签这些情形逐项比对。':'把两张报价单摆在一起。比较送到同一客户的费用，贵出来的部分会吃掉省下的关税。';
    box.append(tip);
    const retry=document.createElement('button');retry.type='button';retry.dataset.coach='retry';
    retry.textContent='再听一条练习提示';box.append(retry);
  }
  function recordLesson(field,title,value,unit=''){
    const actor=window.HainanCompanion;
    if(actor?.scope)window.HainanContinuity?.observe(actor.scope(),{scene:'classroom',kind:'lesson',
      key:'ingredient',label:'珠宝配石练习',field,title,value,unit});
  }
  function trial(extra) {
    const {duty, base} = session.base;
    return window.HainanGuide.compareDutyTrial({mode:'paid', paid:duty, base, extra});
  }
  function question() {
    const s = session, cost = s.topic === 'cost';
    const info = cost ? (s.base.blocked?'按这次填写的条件，关税能省 0 元。':'假设在海南做这批货可以少交 '+money(s.base.duty)+'进口关税。')+'客户买价一样。原先把运费、加工费等开支加起来比，'+expenseGap(s.base.extra)+'。' :
      '假设工厂把进口料件运到海南，做成产品卖到内地。这批料件还没交进口税，按成交价算出的加工增值率是 35%。';
    const label = s.basis === 'example' ? '模拟订单 · 阀门' : '用这批货试算';
    let change;
    if (s.editing) {
      change = cost ? '<label class="coach-fee-label" for="coach-fee">和原做法比，海南这批货一共多花多少元？少花填负数</label><input type="number" step="0.01" id="coach-fee" placeholder="输入整批金额">' :
        '<label class="coach-fee-label" for="coach-process">如果在海南这样加工</label><select id="coach-process"><option value="pack">仅更换包装或贴标签</option><option value="make">另有制造加工</option></select>';
    } else {
      change = '<p class="coach-question">'+(cost?'现在只改送货费，重新一比，'+expenseGap(Number(s.newFee))+'。这次变化影响的是你省下的钱，还是免税资格？':
        '假如岛内只换了包装就发货，即使增值率有 35%，能直接免关税吗？')+'</p>';
    }
    const actions = s.editing ? button('calculate',cost?'算一算':'看判断',true) :
      cost ? button('cost','这批货能省多少钱')+button('eligibility','能不能免关税') : button('cost','能，增值率已达标')+button('eligibility','不能，只换了包装');
    return '<p class="coach-kicker">'+label+'</p><p>'+info+'</p>'+change+
      '<div class="coach-actions">'+actions+'</div><p id="coach-error" role="status"></p>';
  }
  function result() {
    const s = session;
    const heading = s.mode === 'teach' ? (s.choice === (s.topic === 'cost'?'cost':'eligibility') ? '判断正确' : '再看一眼这个条件') : '算出来了';
    let detail = '';
    if (s.topic === 'cost') {
      detail = '<dl class="coach-delta"><div><dt>按原报价</dt><dd>'+costText(trial(s.base.extra).net)+'</dd></div><div><dt>按新报价</dt><dd>'+costText(trial(s.newFee).net)+'</dd></div></dl>';
    } else {
      detail = '<a class="coach-source" href="'+policyUrl+'" rel="noopener noreferrer" target="_blank">查阅海关总署公告第 158 号，第十一条 ↗</a>';
    }
    return '<p class="coach-kicker">'+(s.basis === 'example'?'模拟订单 · 阀门':'用这批货试算')+'</p><h3>'+heading+'</h3>'+detail+
      '<p id="coach-explanation"></p><div class="coach-actions">'+button('edit',s.topic==='cost'?'换个运费试算':'换个工序试算')+button('switch',s.topic==='cost'?'做一道工序题':'做一道成本题')+'</div>';
  }
  function ingredientPanel() {
    const s = session;
    const chosen = s.outcome === 'discarded' || s.outcome === 'retained';
    return '<p class="coach-kicker">教学假设 · 珠宝玉石</p><h3>这批首饰该算哪一盒配石？</h3>'+
      '<p>这批首饰用进口主石 10 万元、境内采购金托 1 万元，整批内销价 14.5 万元。仓库另有一盒境内采购的配石，金额 6,000 元。假设均已按规定计价。</p>'+
      '<p class="coach-question">领料单显示，这盒配石用在哪一批？</p><div class="coach-actions">'+
      button('discarded','全部用于另一批首饰',s.outcome==='discarded')+button('retained','全部镶在本批首饰上',s.outcome==='retained')+'</div>'+
      (chosen?'<p class="coach-ingredient-answer">'+(s.outcome==='discarded'?'配石领给了另一批首饰，这批货计入的境内料件合计 1 万元，加工增值率为 '+rateFor(0)+'。请对照两批的领料记录。':
      '配石全部镶入本批，境内料件合计 1.6 万元，加工增值率为 '+rateFor(6000)+'。请用领料单、材料清单和采购凭据核对。')+'</p><dl class="coach-delta"><div><dt>配石用于另一批</dt><dd>'+rateFor(0)+'</dd></div><div><dt>配石用于本批</dt><dd>'+rateFor(6000)+'</dd></div></dl>'+
      '<p>本例只改变配石的实际领用批次。判断能否享惠，还要核对企业、备案、加工工艺和贸易措施。</p>'+
      '<a class="coach-source" href="'+policyUrl+'" target="_blank" rel="noopener noreferrer">核对计价公式 · 海关总署第 158 号公告第四条 ↗</a>':'');
  }
  const practiceLabels = {ingredient:'珠宝料件练习',cost:'整批成本练习',process:'加工工序练习'};
  function selectedMaterial(s) {
    if (s.outcome==='retained') return '你选了配石全部镶在本批首饰上。本批境内料件合计 16,000 元。';
    if (s.outcome==='discarded') return '你选的是把这盒配石用在另一批首饰上。本批境内料件合计 10,000 元。';
    return '先看领料单对应哪一批首饰，再选这盒配石实际用在哪一批。';
  }
  function discussion() {
    const s=session;
    if (!s) return null;
    const phase=s.topic==='ingredient'?(s.outcome==='unknown'?'question':'result'):s.answer?'result':s.editing?'edit':'question';
    const selection=s.topic==='process'&&phase==='edit'?s.process:s.outcome;
    const prefix='practice:'+s.instance+':'+s.topic+':';
    const intro=s.topic==='ingredient'?selectedMaterial(s):s.answer||(s.topic==='cost'?'客户还是付同样的钱。我们来算换个地方生产，这批货到手能省多少。':'看看海南实际做的工序，有疑问就问我。');
    const suggestions=s.topic==='ingredient'?['采购金托是什么意思？','配石算进哪一批？']:s.topic==='cost'?['这笔费用是总差额吗？','多花多少就不划算了？']:['什么叫微小加工？','我选的工序影响哪项判断？'];
    return {key:prefix+[phase,selection,s.choice].join(':'),label:practiceLabels[s.topic],intro,suggestions,
      practice:s.topic,phase,selection,choice:s.choice,basis:s.basis,prefix};
  }
  function jewelSubject(q) {
    if (/金托|金属托|戒托|(?:[1一]\s*万|10[,，]?000)(?![万千\d])/.test(q)) return 'mount';
    if (/配石|辅石|6[,，]?000|六千/.test(q)) return 'side';
    if (/主石|10\s*万|十万|100[,，]?000/.test(q)) return 'center';
    return '';
  }
  function rateFor(stones) {
    return window.HainanCalc.calculate({sale:145000,materials:[{kind:'import',amount:100000},{kind:'domestic',amount:10000+stones}]}).tax.rate.toFixed(2)+'%';
  }
  function localPracticeAnswer(s,q,subject) {
    if (/继续|回到[原本这]题|刚才选|刚选|选的是|选择的是/.test(q)) {
      if (s.topic==='ingredient') return selectedMaterial(s)+' 可以直接点题里的选项继续。';
      return s.answer?s.answer+(s.topic==='cost'?' 可以换个运费再算一次。':' 可以换个工序重新判断。'):s.editing?(s.topic==='cost'?'填入海南多花的钱，再点“算一算”。':'选一道实际工序，再点“看判断”。'):'先点你认为受影响的那一项，随后可以查看解释。';
    }
    if(s.topic==='ingredient'){
      if (/退料|损耗|汇率|累计|自产|税号|税率|关税配额|原产地|部分|分摊|自制|自己做|估价|分别计价|多种|一半|按重量|进口金托|进口配石|国外买|境外买|无法|找不到|免费|赠送|补贴|折扣/.test(q)) return '';
      if (/增值率|分母|分子|公式|达标|30\s*[%％]/.test(q)) return '练习的售价是 14.5 万元。配石归另一单时，料件合计 11 万元，增值率为（14.5－11）÷11＝'+rateFor(0)+'。配石全部用于本批时，料件合计 11.6 万元，增值率为（14.5－11.6）÷11.6＝'+rateFor(6000)+'。两种情形分别高于、低于 30% 的价格门槛。';
      const simple=/是什么|是啥|什么是|什么叫|什么意思|啥意思|怎么理解|解释|指什么|算[进在到入]?哪|记[入到在]?哪|计入哪|归哪|放哪|是哪个|属于哪|怎么算|^为什么[？?。]*$|呢[？?。]*$/.test(q);
      if(!simple && !/领料单|材料清单|哪张单|什么凭据/.test(q))return '';
      if (subject==='mount') return '金托就是托住、固定宝石的金属底座，比如戒指上镶主石的戒托。“境内采购金托”就是从境内供应商买来这个底座。这道题的 1 万元是本批用掉的金托货款，计入境内采购料件。';
      if (subject==='side') return '配石是衬托主石的小宝石，比如戒指中心主石四周镶的一圈小钻。这道题的配石在境内买入，整盒 6,000 元。'+selectedMaterial(s);
      if (subject==='center') return '主石是首饰上最主要的那颗宝石。这道题进口主石用了 10 万元，算在本批的进口料件里。金托和配石分别核对采购来源和实际领用。';
      if (/领料单|材料清单|哪张单|什么凭据/.test(q)) return '先看仓库领料单上的生产工单号，再看材料清单写了什么、用了多少。采购发票能说明买价，领料和生产记录能说明这盒配石最终用在哪一批。';
    }
    if(s.topic==='cost' && !/税号|汇率|税率|入账|科目|计税|完税价格|增值税|消费税|新税|少交多少税率/.test(q)) {
      const net=trial(s.newFee).net;
      const original=trial(s.base.extra).net;
      const totals=Number.isFinite(net)?'按你现在看到的金额，'+expenseGap(Number(s.newFee))+'，抵掉关税后'+costText(net)+'。':'';
      if (/持平|打平|划算|最多.*多花|省钱.*界限|临界/.test(q)) return '两边其他条件一样时，海南多花的费用正好等于少交的关税，两地成本就持平。这道题的分界是 '+money(s.base.duty)+'。'+totals;
      if (/资格|还能免|影响免税|能不能免/.test(q) && /运费|额外|现在|变|还能免|这题/.test(q)) return '这道题只改成品送到客户那段的运费。它会改变这批货能省多少钱，原来的免税判断照旧。'+totals;
      if (/总差额|新增费用|再加|还要加|叠加|算两次|加起来|费用怎么算|原来.*现在/.test(q)) return '把同一批货的运费、加工费等分别加总，用海南的合计减去原做法的合计，就是这里填的数。'+(Number.isFinite(net)?'原报价算下来，'+expenseGap(s.base.extra)+'；新报价算下来，'+expenseGap(Number(s.newFee))+'。比较新方案时只用新差额。':'这个框可以填负数，表示海南反而少花了钱。');
      if (/这题|这道|没看懂|算一[下遍]|怎么[算选]|为什么|费用|运费|净省|节省|差额|省多少|多花|这笔钱/.test(q) && !/如果.{0,12}[\d千万元]|假如.{0,12}[\d千万元]|换成.{0,8}[\d千万元]/.test(q)) return '先看能少交的进口关税，这里按 '+money(s.base.duty)+' 算。'+(Number.isFinite(original)?'按原报价，'+costText(original)+'。':'')+totals;
    }
    if (s.topic==='process'&&/微小加工是|什么叫微小|贴标|换包装|工序影响/.test(q))
      return '题里的“微小加工”包括只换包装、贴标签等简单处理。即使账面达到题设的 35%，只有这类工序也不能按该政策免进口关税。选“另有制造加工”后，还要核实实际制造步骤及其他享惠条件。';
    return '';
  }
  const privateQuestion=/[\w.+-]+@[\w.-]+|1[3-9]\d{9}|https?:\/\/|有限公司|集团公司|(?:合同|订单|银行|客户|信用|身份证)(?:号|编号|账户|账号|名称|代码)|我(?:们)?(?:公司|司|这单|的订单)|\d{7,}|[\d一二两三四五六七八九十百千万][\d,.，一二两三四五六七八九十百千万]*\s*(?:块钱|元|美元|人民币)/iu;
  function useful(value) {
    return typeof value==='string'&&value.trim().length>=6&&!/^(请核对|请确认|请继续|请再试|好的|收到|是的|建议核实|请核实)[。！!，,\s]*$/.test(value);
  }
  async function askPractice(raw,{context,signal,history=[],decision}={}) {
    const s=session,ctx=context||discussion();
    if(!s||!ctx?.practice)return {answer:'这段练习已结束，可以从本页重新打开。',source:'练习提示'};
    const q=String(raw||'').normalize('NFKC').trim();
    const links=s.topic==='cost'?[]:[{title:'海关总署公告 2025 年第 158 号 · '+(s.topic==='ingredient'?'第四条计价公式':'第十一条微小加工'),url:policyUrl}];
    let prior='';
    for(const t of [...history].reverse())if(String(t.key).startsWith(ctx.prefix)&&(prior=jewelSubject(t.question)))break;
    const subject=jewelSubject(q)||(/^(那|它|这个|这笔|为何|为什么|怎么理解|什么意思|算在哪里|算哪一项)[^？?。]{0,10}[？?。!！]*$/.test(q)?prior:'');
    const privateReply={answer:'这句话里有这笔货的具体资料。要算自己的这批货，请回到「我的测算」填写。想接着做练习，可以直接用题里的数字。',source:'本机'};
    if(/项目(?:代号|编号)|客户(?:是|叫|名称)|供应商(?:是|叫|名称)|有限公司|实际报价/.test(q))return privateReply;
    const answer=localPracticeAnswer(s,q,subject);
    if(answer)return {answer,source:'本题讲解',links};
    if(decision?.localOnly)return privateReply;
    if(q.length>240||privateQuestion.test(q))return {answer:'请就练习问一个简短问题。实际的企业名称和报价填在你自己的测算里。',source:'练习提示'};
    if(/天气|写诗|唱歌|股价|彩票|开个玩笑|讲笑话/.test(q))return {answer:'我们接着看这批货。'+ctx.intro,source:'练习提示'};
    const packet={practice:ctx.practice,phase:ctx.phase,selection:ctx.selection,choice:ctx.choice,basis:ctx.basis,previous:prior||'none',question:q};
    // An explicit question takes precedence over the delayed automatic comment on this exercise.
    if(queued?.s===s){stop();s.network='';paintNetwork();}
    try{
      const timeout=AbortSignal.timeout(60000);
      const response=await fetch('api/coach',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},signal:signal?AbortSignal.any([signal,timeout]):timeout,body:JSON.stringify(packet)});
      const result=await response.json();
      if(response.ok&&result.ok&&result.receipt?.id&&useful(result.guidance))return {answer:result.guidance,source:'关税小助手 · 练习解读',links:result.sources|| (result.source?[result.source]:links)};
    }catch(error){if(signal?.aborted)throw error;}
    if(s.topic==='ingredient' && /领料|用量|分摊|部分|一半|退料|耗用/.test(q))
      return {answer:'先把本批领出的配石和退回仓库的余料对上，再用生产记录核对实际镶入本批的品种和数量。用相应采购单价换算这一部分的金额。石头等级或单价不同时，要分项核价，不能直接用颗数占比去分整盒的货款。',source:'本题讲义 · 本次未取得在线解读',links};
    return {answer:'这节课里没讲到这个问题，在线答疑暂时也没连上。'+ctx.intro+' 原题保留，可以继续选择。',source:'当前练习',links};
  }
  function refresh(topic) {
    if(topic)pageTopic=topic;
    const host = document.getElementById('coach-panel');
    if (!host) return;
    if(session && session.ownerKey!==practiceKey()){stop();session=null;}
    restorePractice();
    savePractice();
    if (!session) {
      const page=Number(document.body.dataset.page);
      const training=new URLSearchParams(location.search).has('coach');
      let action='';
      if(training)action=button('learn',pageTopic==='process'?'做一道工序题':pageTopic==='ingredient'?'做一道料件题':'做一道成本题')+button('branch',pageTopic==='process'?'换个工序试算':'换个运费试算');
      // Pages: 6 holds the six conditions (process among them), 7 cost, 8 report.
      else if(page===6&&document.body.dataset.condition==='process')action=button('learn','用一个例子判断工序');
      else if(page===7||page===8)action=button('branch','换个运费试算');
      host.innerHTML = (observation ? '<p id="coach-observation" class="coach-observation"></p><div id="coach-network" aria-live="polite"></div>' : '')+
        (action?'<div class="coach-launch">'+action+'</div>':'');
      if(observation){document.getElementById('coach-observation').textContent = message; paintNetwork();}
      return;
    }
    const s = session;
    host.innerHTML = '<div class="coach-active"><div class="coach-head"><strong>'+(s.topic==='ingredient'?'这盒配石算哪一批？':s.topic==='cost'?'换了运费，省多少？':'只换包装能免税吗？')+
      '</strong>'+button('dismiss','返回本页问答')+'</div>'+(s.topic==='ingredient'?ingredientPanel():s.answer ? result() : question())+
      '<div id="coach-network" aria-live="polite"></div>'+(s.topic!=='ingredient'&&new URLSearchParams(location.search).has('coach')?button('ingredient','珠宝料件练习'):'')+'</div>';
    const answer = document.getElementById('coach-explanation');
    if (answer) answer.textContent = s.answer;
    if (field()) field().value = s.newFee;
    const process = document.getElementById('coach-process');
    if (process) process.value = s.process;
    paintNetwork();
  }
  function decide(choice) {
    const s = session;
    if (!s) return;
    if (s.topic === 'cost') {
      const value = field()?.value ?? s.newFee;
      const positiveOrNegativeMoney = /^-?\d{1,12}(?:\.\d{1,2})?$/;
      const next = trial(value);
      if (!positiveOrNegativeMoney.test(value) || !Number.isFinite(next.net)) {
        document.getElementById('coach-error').textContent = next.error || '请填写整批人民币金额，最多保留两位小数。';
        field()?.focus(); return;
      }
      s.newFee = value; s.outcome = sign(next.net);
      s.answer = '换了送货报价，工厂做的货和工序都没变，免税资格的判断也一样。按题里少交的 '+money(s.base.duty)+' 关税算，'+expenseGap(Number(value))+'，最后'+costText(next.net)+'。';
    } else {
      s.process = document.getElementById('coach-process')?.value || s.process;
      s.outcome = s.process === 'pack' ? 'blocked' : 'unconfirmed';
      s.answer = s.process === 'pack' ? '只换包装或贴标属于微小处理。即使账面达到 35%，这一情形也不能享受加工增值免进口关税。' :
        '有制造工序可以继续核对。还需核实具体工艺、增值率、企业备案及其他适用条件。';
    }
    s.choice = choice;
    refresh(); transmit(s.mode === 'teach' ? 'answer' : 'change');
  }
  function command(key, context) {
    if (key === 'ingredient') { start('ingredient',context,'branch'); return; }
    if (key === 'learn' || key === 'branch') { start(context.topic, context, key==='learn'?'teach':'branch'); return; }
    if (key === 'retry' && (session || observation)) { transmit((session || observation).lastSignal || 'open'); return; }
    if (!session) return;
    if (session.topic === 'ingredient' && ['discarded','retained'].includes(key)) {
      session.outcome=key;
      recordLesson('配石领用','这盒配石',key==='retained'?'全部镶在本批首饰上':'全部用于另一批首饰');
      refresh(); window.HainanCompanion?.refresh(); transmit('change'); return;
    }
    if (key === 'dismiss') { reset(); refresh(); return; }
    if (key === 'switch') { start(session.topic === 'cost'?'process':'cost',context); return; }
    if (key === 'edit') {
      session.mode = 'branch'; session.editing = true; session.answer = ''; session.choice = 'none';
      stop(); refresh(); transmit('open'); return;
    }
    if (['calculate','cost','eligibility'].includes(key)) decide(key === 'calculate'?'none':key);
  }
  function observe(topic, text, outcome) {
    reset(); message = text;
    observation = {mode:'branch', topic, basis:'order', outcome, choice:'none', guidance:'', network:''};
    refresh(); transmit('change');
  }
  function rememberInput(target) {
    if (!session) return;
    if (target.id === 'coach-fee') session.newFee = target.value;
    if (target.id === 'coach-process') {session.process = target.value;window.HainanCompanion?.refresh();}
    savePractice();
  }
  function hasLessonAnswer(question){
    const text=String(question||'').normalize('NFKC').trim();
    return !!session&&session.ownerKey===practiceKey()&&!!localPracticeAnswer(session,text,jewelSubject(text));
  }
  window.HainanJourneyCoach = {start, reset, refresh, command, observe, rememberInput, discussion, askPractice,hasLessonAnswer,
    get active(){return !!session && session.ownerKey===practiceKey();}, get note(){return message;}, get observedTopic(){return observation?.topic;}};
})();
