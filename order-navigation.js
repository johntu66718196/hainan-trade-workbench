(() => {
  'use strict';
  const pages = {
    calc: ['加工增值明细', '看这单的加工增值比例'],
    routes: ['整批成本', '看这批货省在哪些费用'],
    ai: ['产品资料', '查这款产品要准备的资料'],
    policy: ['政策依据', '核对政策原文与适用条件'],
    orders: ['我的测算', '打开我的测算'],
    world: ['各地海关制度', '查看各地海关制度'],
    home: ['测算摘要', '查看本单摘要']
  };
  function deskUrl(page, id) {
    const url = new URL('desk.html', location.href);
    url.searchParams.set('order', id || '');
    url.hash = pages[page] ? page : 'orders';
    return url.href;
  }
  function journeyUrl(id) {
    const url = new URL('./', location.href);
    url.searchParams.set('journey', '1');
    if (id) url.searchParams.set('order', id);
    else url.searchParams.set('resume', 'draft');
    return url.href;
  }
  // 只用作本机选单提示。业务描述不能回填品名，也不能作为新的对外核查条件。
  function displayName(o) {
    const line = o.openingDraft?.story || o.product || o.orderDraft?.subject?.product || o.voyage?.story;
    return String(line || '').trim().slice(0,50) || '未命名产品';
  }
  function summarizeAssessments(orders) {
    const records=orders.filter(o=>o?.id&&!o.demo&&(o.product||o.company||o.question||o.voyage?.story||o.materials?.length));
    records.sort((a,b)=>(Date.parse(b.updated)||0)-(Date.parse(a.updated)||0));
    return {count:records.length,recent:records.slice(0,3).map(o=>({
      id:String(o.id),
      name:String(o.openingDraft?.story?.slice(0,50)||o.product||o.orderDraft?.subject?.product||o.company||'还没填品名的测算').trim(),
      step:String(o.openingDraft?'业务描述草稿':o.voyageProgress?.label||'').trim()
    }))};
  }
  function wantsSavedCalculations(question) {
    const q=String(question||'').trim();
    return /^(?:请|帮我)?(?:打开|查看|看看|找一下)?(?:测算记录|工单记录)[吗呢吧啊？?！!。\s]*$/.test(q) ||
      /(?:测算|工单)列表|(?:打开|继续|找回|回到)(?:我)?(?:刚才|上次)(?:的)?那(?:一)?笔|(?:换|切换)(?:一笔|测算)/.test(q) ||
      /^(?:请|帮我|我想|想)?(?:打开|看一下|查看|看看|找找|查一下|查)?(?:我的|我保存的)(?:测算(?:记录)?|工单)[吗呢吧啊？?！!。\s]*$/.test(q) ||
      /(?:我的(?:测算|工单)|测算记录).{0,7}(?:几笔|有多少|在哪|找不到|有哪些)/.test(q);
  }
  function nextAction(turn, scope) {
    if (turn.status !== 'done' || turn.ownerOnly || !['journey','desk'].includes(turn.scene)) return;
    if (turn.scene === 'journey' && !/^\d+$/.test(turn.key)) return;
    const q = turn.question;
    const page = /依据|政策原文|哪[一条项]+(?:规定|条款)|出处|文件怎么说/.test(q) ? 'policy'
      : wantsSavedCalculations(q) ? 'orders'
      : /增值率|加工比例|30\s*[%％]|差多少.{0,5}达标/.test(q) ? 'calc'
      : /省(?:了|下|这么|多少|钱|在哪)|成本|费用|多花|为何省|亏多少|节省/.test(q) ? 'routes'
      : /产品|型号|阀门|药品|首饰|咖啡|这款|这件/.test(q) && /查|资料|文件|规格|准备|要求|证书|许可证/.test(q) ? 'ai' : '';
    if (!page) return;
    const id = scope?.startsWith('order:') ? scope.slice(6) : '';
    if (!id && page !== 'orders') return {url:journeyUrl(''), label:'先写下这批货的情况'};
    if (location.pathname.endsWith('/desk.html') && location.hash === '#'+page) return;
    return {url:deskUrl(page,id), label:pages[page][1]};
  }
  function link(label,url) {
    const a=document.createElement('a');a.textContent=label;a.href=url;return a;
  }
  function showRelease(brand) {
    const version = document.documentElement.dataset.release;
    if (!version || !brand) return;
    const label = document.createElement('span');
    label.className = 'site-release';
    label.textContent = 'V' + version;
    label.title = '当前网站版本';
    brand.append(label);
  }
  showRelease(document.querySelector('[data-release-brand]'));
  function header(view, order, hasOrder) {
    const host=document.querySelector('[data-order-bar]');
    if (!host) return;
    const classroom=host.querySelector('[data-classroom-launch]');
    const id=hasOrder?order.id:'';
    const title=document.createElement('span');
    title.className='wb-order-title';
    if (hasOrder) {
      title.textContent=displayName(order);
      title.title=title.textContent;
    }
    const name=document.createElement('strong'); name.textContent=pages[view][0];
    document.querySelector('#place').textContent=name.textContent;
    const brand=link('海南税贸','./?intro=0');
    brand.setAttribute('aria-label','海南税贸首页');
    showRelease(brand);
    const mark=document.createElement('span');
    mark.className='wb-harbor-mark';mark.setAttribute('aria-hidden','true');
    const logo=document.querySelector('.brandmark svg');if(logo)mark.append(logo.cloneNode(true));
    brand.prepend(mark);host.replaceChildren(brand,...(hasOrder?[title]:[]),name);
    const tools=document.createElement('details'), summary=document.createElement('summary');
    summary.textContent='测算详情';tools.append(summary);
    const nav=document.createElement('nav');nav.setAttribute('aria-label','测算详情');
    Object.entries(pages).forEach(([key,v])=>{
      if(key==='world'||key===view||!id&&key!=='orders')return;
      const a=link(v[0],deskUrl(key,id));nav.append(a);
    });
    if(nav.children.length){tools.append(nav);host.append(tools);}
    if(classroom)host.append(classroom);
    const stage=hasOrder&&order.voyageProgress?.label;
    const back=link(stage?'回到「'+stage+'」':hasOrder?'继续测算':'回到业务描述',journeyUrl(id));
    back.className='wb-resume';host.append(back);
  }
  window.HainanOrderNavigation={deskUrl,journeyUrl,displayName,nextAction,wantsSavedCalculations,summarizeAssessments,header,pages};
})();
