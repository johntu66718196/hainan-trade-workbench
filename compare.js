(async function openComparison() {
  const params = new URLSearchParams(location.search);
  const status = document.getElementById('load-status');
  const leads = window.HainanLeads;
  let project;
  try {
    project = await leads.getProject(params.get('lead'));
  } catch {
    status.textContent = '暂时没能读取公告。';
    const retry = document.createElement('button');
    retry.textContent = '重新读取';
    retry.onclick = () => location.reload();
    status.append(retry);
    return;
  }
  if (!project?.routePreview) {
    status.textContent = '这条公告已结束，或尚未收录路线资料。';
    const back = document.createElement('a');
    back.href = './#lead-title';
    back.textContent = ' 回首页查看在招项目 →';
    status.append(back);
    return;
  }
  const r = project.routePreview;
  const set = (id,text) => { document.getElementById(id).textContent=text; };
  set('project',project.product || project.title);
  set('buyer',project.buyer);
  set('origin',r.origin);
  set('via',r.via);
  set('destination',r.destination);
  document.getElementById('notice').href = leads.safeUrl(project.url);
  const id = encodeURIComponent(project.id);
  document.getElementById('next').href = './?assessLead=' + id + '#story';
  const from = params.get('from');
  const back = new URL('./',location.href);
  back.searchParams.set('bid',project.id);
  back.searchParams.set('view',['list','notice','quote','supply'].includes(from)?from:'home');
  if(params.get('q')) back.searchParams.set('q',params.get('q'));
  document.getElementById('back-link').href = back.href;
  document.getElementById('edit-cost').href = './?bid='+id+'&view=route';
  document.title = (project.product || project.title) + ' · 比较路线 · 海南税贸';
  status.hidden = true;
  document.getElementById('comparison-content').hidden = false;
  const overrides = showCostComparison(project);
  leads.currentProject = () => project.id;
  leads.routeFor = selected => selected===project.id ? overrides() : {};
  window.HainanCompanion.setOrderProvider(() => window.VoyageData?.assessmentOrderId?.(project.id) || 'procurement-preview:'+project.id);
  window.HainanCompanion.register('journey',{
    context:() => ({key:'route-'+project.id,label:project.product+' · 比较路线',
      intro:'可以问这单的费用怎么算，也可以查供货和交付条件。',
      suggestions:['这单走海南省多少？','这单找谁供货？','这单怎么找货代？']}),
    ask(question) {
      if (/测算|填写|怎么用|改报价|企业资料|自己算/.test(question)) {
        return {source:'本页操作',answer:'点「用我公司进行测算」，会带入这张公告。你可以改写业务描述，再填自家的货源、工序和报价。'};
      }
      return {source:'本单采购公告',answer:'当前看的是「'+project.title+'」。你想核对采购要求、联系厂家，还是了解两条路线的费用？',
        choices:['这单要供什么？','这单找谁供货？','这单走海南省多少？']};
    }
  });
  const water=document.querySelector('#map');
  water.insertAdjacentHTML('afterbegin',mapSVG());
  const warehouse='<svg aria-hidden="true" viewBox="0 0 80 52"><path d="M3 41l28-14 43 9-28 14z" fill="#276c70"/><path d="M9 24l26-12 32 10-25 14z" fill="#e1ad7a"/><path d="M9 25l33 11v10L9 35z" fill="#b87b52"/><path d="M42 36l25-13v11L42 46z" fill="#efc699"/><path d="M15 28l5 2v7l-5-2zm9 3l5 2v7l-5-2zm9 2l4 2v7l-4-2z" fill="#294c56"/><path d="M19 22l24 8 14-7-24-8z" fill="#f1d5a8"/></svg>';
  const crane='<svg aria-hidden="true" viewBox="0 0 80 58"><path d="M4 47l35-13 36 8-33 12z" fill="#346d70"/><path d="M15 45V15h5v31M12 15l30-11 18 7-2 3-16-6-22 9z" fill="#d39a6e"/><path d="M43 8l-23 9 17 11M50 10v15" fill="none" stroke="#eab884" stroke-width="1.8"/><path d="M37 25l13-5 11 4-13 6z" fill="#f1bd7c"/><path d="M37 25l11 5v9l-11-5z" fill="#b97654"/><path d="M48 30l13-6v9l-13 6z" fill="#e2a06a"/><path d="M21 39l11-5 11 4-11 5z" fill="#a4d1bd"/><path d="M21 39l11 4v6l-11-4z" fill="#558e84"/><path d="M32 43l11-5v6l-11 5z" fill="#86b5a3"/></svg>';
  const cargo='<svg aria-hidden="true" viewBox="0 0 38 30"><path d="M2 20l16-6 17 5-16 7z" fill="#122f38" opacity=".5"/><path d="M4 11l14-7 15 6-14 8z" fill="#f6d097"/><path d="M4 11l15 7v9L4 20z" fill="#c88659"/><path d="M19 18l14-8v10l-14 7z" fill="#e7b176"/><path d="M11 8l15 7v5l-3 2v-6L8 10z" fill="#fbebca"/></svg>';
  for(const [position,icon] of [['start',warehouse],['stop',crane],['finish',warehouse],['moving direct-box',cargo],['moving via-box',cargo]]){
    const item=document.createElement('div');item.className='landmark '+position;item.innerHTML=icon;water.append(item);
  }
  const paths=[...water.querySelectorAll('.sailing')];
  const boxes=[water.querySelector('.direct-box'),water.querySelector('.via-box')];
  const quiet=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const start=performance.now();
  function draw(time){
    const t=Math.max(0,Math.min(1,(time-start)/2500));
    const directPos=.06+.87*t;
    let viaPos;
    if(t<.48) viaPos=.06+.44*t/.48;
    else if(t<.62) viaPos=.5;
    else viaPos=.5+.39*(t-.62)/.38;
    [directPos,viaPos].forEach((pos,index)=>{
      const point=paths[index].getPointAtLength(paths[index].getTotalLength()*pos);
      boxes[index].style.left=point.x/10+'%';boxes[index].style.top=point.y/2.3+'%';
    });
    if(t<1&&!quiet)requestAnimationFrame(draw);
  }
  draw(quiet?start+2500:start);
})();
function showCostComparison(order) {
  const route=order.routePreview;
  const condition=route.scenarioCondition;
  const model=window.HainanProcurementRoute;
  const saved=window.VoyageData.routeEditsFor(order.id);
  const hasEdits=Object.keys(saved).length>0;
  const savedTrial=model.evaluate(order,saved);
  const tax=savedTrial.rows.find(row=>row.key==='taxSaving');
  const canCompareDuty=tax.cents>0;
  const toggle=document.querySelector('#allow-duty');
  toggle.checked=canCompareDuty;
  document.querySelector('#tax-choice').hidden=!canCompareDuty;
  const freight=model.evaluate(order,{...saved,taxSaving:0});
  // 总节省＝运费差额＋关税差额。说明里把运费那一块也写出来，免得总数和关税数对不上。
  const freightNote=()=>{
    const gap=freight.deltaCents;
    if(!Number.isFinite(gap)||gap===0)return '其余成本和交期相同。';
    return '另外经海南拼货，运费和新增费用'+(gap>0?'少花 ':'多花 ')+model.money(Math.abs(gap))+'；交期相同。';
  };
  const sameCost=freightNote();
  const amendments=()=>canCompareDuty && !toggle.checked ? {...saved,taxSaving:0} : {...saved};
  function render() {
    const exempt=canCompareDuty && toggle.checked;
    const duty=exempt?tax.cents:0;
    const trial=model.evaluate(order,amendments());
    const result=document.querySelector('#result');
    const details=document.querySelector('#breakdown');
    result.replaceChildren();details.replaceChildren();
    if(!condition&&!Object.hasOwn(saved,'taxSaving')){
      document.querySelector('#scenario-label').textContent='路线试算';
      result.textContent='总共预计节省多少，还要核对关税';
      document.querySelector('#conditions').textContent='先确认进口料件、应缴关税和海南加工工序，再合计两条路线的差额。';
      return;
    }
    if(trial.deltaCents===null){
      document.querySelector('#scenario-label').textContent='路线试算';
      result.textContent='还缺费用，暂时算不出总差额';
      document.querySelector('#conditions').textContent=trial.message;
      return;
    }
    const cost=cents=>model.money(cents);
    const delta=trial.deltaCents;
    const label=hasEdits?'含本单填写':'情景试算';
    document.querySelector('#scenario-label').textContent=label+(exempt?(tax.source==='user'?' · 按所填税费条件':' · 假如进口关税可免'):' · 两条路线照常计税');
    if(delta===0) result.textContent='两条路线的总成本预计持平';
    else {
      result.append(delta>0?'经海南，总共预计节省 ':'直达，总共预计节省 ');
      const amount=document.createElement('em');
      amount.textContent=(Math.abs(delta)/100).toLocaleString('zh-CN');
      result.append(amount,' 元');
    }
    const explanation=document.querySelector('#conditions');
    if(exempt&&(tax.source==='user'||Object.hasOwn(saved,'savingBasis'))) explanation.textContent='本单按 '+cost(duty)+' 的税费差额试算，适用条件为“'+trial.savingBasis+'”。'+sameCost;
    else if(exempt) explanation.textContent='假设'+condition+'，直达应缴的 '+cost(duty)+' 进口关税在海南可免，'+sameCost;
    else if(canCompareDuty) explanation.textContent='两条路线都照常缴进口关税，'+sameCost.replace(/^另外/,'')+'只在海南中转不能享受加工增值免关税。';
    else explanation.textContent=condition||'本次按两条路线缴税相同试算。';
    function row(name,value){
      const dt=document.createElement('dt'),dd=document.createElement('dd');
      dt.textContent=name;dd.textContent=cost(value);details.append(dt,dd);
    }
    const fees=freight.rows;
    for(const [key,label] of [['direct','直达运费'],['toHainan','运到海南'],['fromHainan','海南到收货地'],['hainanExtra','海南新增费用']]){
      const item=fees.find(row=>row.key===key);
      row(label+(hasEdits?(item.source==='user'?'（本单填写）':'（情景估算）'):''),item.cents);
    }
    row('经海南运送及新增费用合计',freight.hainanCents);
    row(freight.deltaCents>=0?'经海南运送少花':'经海南运送多花',Math.abs(freight.deltaCents));
    row('经海南假设少缴的进口关税'+(exempt&&tax.source==='user'?'（本单填写）':''),duty);
    document.querySelector('#tax-explanation').textContent=exempt?
      (tax.source==='user'?'关税金额按本单填写，仍须核实适用条件。':'关税金额是演示假设。')+'须由符合条件的鼓励类产业备案企业在海南实际加工，增值达到30%并满足其他条件。只在海南中转不能享受这项优惠。进口环节增值税和消费税仍按规定计征。':
      '本情景的进口关税差额为 0 元。实际测算使用本批料件、加工方式和企业报价。';
  }
  toggle.addEventListener('change',render);
  render();
  return amendments;
}
function mapSVG(){
  return '<svg class="sea" viewBox="0 0 1000 230" preserveAspectRatio="none" aria-hidden="true"><defs><pattern id="waterlines" width="133" height="53" patternUnits="userSpaceOnUse"><path d="M6 20q6-4 12 0t12 0m41 20q6-3 12 0" fill="none" stroke="#8fbdb7" opacity=".20"/></pattern></defs><rect width="1000" height="230" fill="url(#waterlines)"/><g fill="#5d9891" opacity=".34"><path d="M0 56l24 4 8 15 34 9 12 14 45 9 12 25-18 11-33-5-12 10-39-5-12 9-21-2z"/><path d="M1000 48l-25 19-22 1-24 13-31 5-15 21 18 13 18 1 9 9 52-10 20 8z"/><path d="M435 145l20-8 21 3 11-10 19 4 14-4 36 14 5 10-19 12-24 4-13 10-26 2-12-6-25-6-12-12z"/></g><g fill="none" stroke="#a2c9bd" opacity=".28"><path d="M0 161l30-8 35 3 18-10 33 6 28-16-13-34-44-14-10-13-27-7"/><path d="M1000 137l-22-6-49 11-14-12-18-2-23-18 15-26 29-9"/><path d="M427 143q34-18 52-13t28-6 59 18q18 22-27 37l-30 11q-30 7-67-14t-15-33z"/></g><path class="sailing" d="M110 110 C330 7 680 7 890 110" fill="none" stroke="#dce8ce" stroke-width="2.6" stroke-dasharray="8 6" vector-effect="non-scaling-stroke"/><path class="sailing" d="M110 110 C252 129 373 161 500 161 S781 146 890 110" fill="none" stroke="#ffc387" stroke-width="3.1" vector-effect="non-scaling-stroke"/></svg>';
}
