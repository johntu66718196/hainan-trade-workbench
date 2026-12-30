/* 货代和场站的实际回执只能由使用者核对，不能从历史航线、AIS 或预计时刻生成。 */
(() => {
  'use strict';
  const minute=60000, offset=480*minute;
  const dateAt=t=>new Date(t+offset).toISOString().slice(0,16);
  const at=text=>Date.parse(text+':00+08:00');
  const duration=ms=>{
    const n=Math.abs(Math.round(ms/minute));
    return [Math.floor(n/1440)+' 天',Math.floor(n/60)%24+' 小时',n%60+' 分钟']
      .filter(x=>!x.startsWith('0 ')).join(' ')||'0 分钟';
  };
  function stages(route) {
    if(route.id==='north')return [
      ['洋浦离港','船公司或货代的装船、离港回报'],
      ['广西钦州到港','码头卸箱记录和铁路接收安排'],
      ['钦州发车','同一批次的铁路承运及发车回执'],
      ['重庆到站','实际车站、到站回执和提货通知']
    ];
    if(route.id==='south')return [
      ['重庆发车','实际始发站和铁路发车回执'],
      ['广西钦州到站','到站、换装和港口接收记录'],
      ['钦州离港','接驳船装船回执和实际离港时刻'],
      ['洋浦到港','码头到港记录和国际段转运安排']
    ];
    if(route.mode==='river')return [
      [route.stops[0]+'离港','船名航次、装船回执和实际离港时刻'],
      [route.stops.at(-1)+'到港','码头靠泊、卸货记录和后续提货安排']
    ];
    return [[route.stops[0]+'离港','船名航次、装船回执和实际离港时刻'],
            [route.stops.at(-1)+'到港','码头到港、卸箱记录和后续提货安排']];
  }
  function assess(rows, now, linked) {
    const gaps=[], status=[], prev={plan:-1,actual:-1};
    let count=0, overdue=0, partial=false;
    for(const [i,r] of rows.entries()) {
      for(const name of ['plan','actual']){
        const t=r[name];
        if(t===null)continue;
        if(!Number.isFinite(t))return {i,name,error:'请填写完整有效的北京时间，或将这一格留空。'};
        if(name==='actual' && t>now)return {i,name,error:'实际时刻晚于现在。请核对时区，尚未发生请填在预计栏。'};
        if(name==='actual' && r.pending)return {i,name,error:'这条记录填写时尚未发生。请先取得实际回报，再确认或更正时刻。'};
        if(prev[name]>=0 && t<=rows[prev[name]][name])return {i,name,error:
          (name==='plan'?'预计':'实际')+'时刻须晚于“'+rows[prev[name]].title+'”，请核对跨日和交接顺序。'};
        prev[name]=i;
      }
      if(r.actual===null){
        gaps.push(i);
        const past=r.plan!==null && r.plan<=now;
        if(past)overdue++;
        status.push(past?'已到计划时间，待回报':r.plan!==null?'计划已填':'待补');
      } else {
        count++;
        if(!r.proof)partial=true;
        const delta=r.plan===null?null:r.actual-r.plan;
        status.push((r.proof?'自录':'来源待补')+(delta===null?'':delta===0?' · 准时':
          delta>0?' · 晚 '+duration(delta):' · 早 '+duration(delta)));
      }
    }
    const result={status,count,gaps,overdue,partial};
    const first=rows[0].actual, last=rows.at(-1).actual, rail=rows.length===4;
    if(rail&&linked&&rows[1].proof&&rows[2].proof&&rows[1].actual!==null&&rows[2].actual!==null)
      result.wait=duration(rows[2].actual-rows[1].actual);
    if(first!==null&&last!==null&&(!rail||linked)&&!gaps.length&&!partial)result.elapsed=duration(last-first);
    const finish=rows.at(-1);
    const stamp=t=>dateAt(t).replace('T',' ');
    const outdated=last===null&&finish.plan!==null&&rows.slice(0,-1).some(r=>r.actual!==null&&r.actual>=finish.plan);
    const expected=outdated?'原计划 '+stamp(finish.plan)+' 已被前段实际时刻超过或赶上，需重新确认到达时间':finish.plan!==null?'预计 '+stamp(finish.plan):'预计时刻待提供';
    result.eta=finish.title+' · '+(last!==null?'自录实际 '+stamp(last)+(finish.proof?'（'+finish.proof+'）':'（来源待核）'):
      expected+(finish.plan!==null&&finish.plan<=now?'，已到计划时间，尚无实际回报':'，尚无实际回报'))+'。';
    result.message=(overdue?'有 '+overdue+' 个节点已到计划时间，需确认实际情况。':'')+
      (partial?'请补回报来源。':'')+
      (rail&&!linked?'两段是否同一批待核。':'')+
      (gaps.length?'下一步查'+rows[gaps[0]].title+'，请索取'+rows[gaps[0]].ask+'。':
        result.elapsed?'按所填回报，全程 '+result.elapsed+'。到达不代表已放行或签收。':'暂不计算全程用时。');
    return result;
  }
  const element=(tag,content,cls)=>{
    const el=document.createElement(tag);
    if(content)el.textContent=content;
    if(cls)el.className=cls;
    return el;
  };
  function sheet(route, demo, schedule) {
    const rail=route.mode==='intermodal';
    const start=stages(route);
    const fixed=at('2026-06-23T12:00');
    const root=element('div',null,'fl-sheet');
    const header=element('div',null,'fl-head');
    const label=element('strong',demo?'虚构演练':'本批自填');
    const example=element('button',demo?'返回我的填写':'试填一例');
    example.type='button';example.dataset.freightDemo=demo?'back':'start';
    header.append(label,example);
    const note=element('p',demo?'演练时间固定在 2026-06-23 12:00，不影响本批。':'只在本页暂存，刷新即清空。请统一填北京时间，境外时刻先换算。');
    const headline=element('div',null,'fl-status');
    headline.setAttribute('role','status');
    const summary=element('strong'), next=element('p'), eta=element('p');
    if(demo)headline.append(element('span','虚构演练 · 6 月 23 日 12:00','fl-training'));
    headline.append(summary,eta,next);
    if(window.HainanCompanion?.open){
      const help=element('button','问小助手下一步核对什么','fl-help');
      help.type='button';
      help.addEventListener('click',()=>window.HainanCompanion.open());
      headline.append(help);
    }
    root.append(header,note,headline);
    const linked=element('input');linked.type='checkbox';linked.autocomplete='off';
    if(rail) {
      linked.checked=demo;
      const check=element('label',null,'fl-proof');
      check.append(linked,demo?'演练假设两段同批，取消可看待核情况':'我已核对两段同批次的交接凭证');
      root.append(check);
    }
    const rows=start.map(([title,ask],i)=>{
      const panel=element('details');
      const toggle=element('summary');
      const status=element('span');
      toggle.append(element('b',title),status);
      panel.append(toggle,element('p','核对'+ask+'。'));
      const fields={};
      for(const [key,text] of [['plan','预计'],['actual','实际']]) {
        const box=element('label',text+' · 北京时间');
        const input=element('input');
        Object.assign(input,{type:'datetime-local',autocomplete:'off',step:'60',min:'1900-01-01T00:00',max:'9999-12-31T23:59'});
        input.dataset.freightTime=key;
        if(demo) {
          const d=rail?[-3060,-1520,-1440,120]:[-3600,720];
          if(key==='plan'||i<start.length-1)input.value=dateAt(fixed+(d[i]+(key==='actual'?(i===0?0:20):0))*minute);
        }
        fields[key]=input;box.append(input);panel.append(box);
      }
      const proof=element('select');
      proof.setAttribute('aria-label',title+'回报来源');
      for(const text of ['来源待补','船公司通知','港口或场站记录','铁路回执','货代回报','其他自核材料'])proof.add(new Option(text,text==='来源待补'?'':text));
      if(demo&&i<start.length-1)proof.value='货代回报';
      const origin=element('label','实际回报来源');origin.append(proof);
      const error=element('p',null,'fl-error');error.setAttribute('role','alert');
      const verify=element('button','已收到该时刻的实际回报');
      verify.type='button';verify.hidden=true;verify.className='fl-verify';
      verify.addEventListener('click',()=>{
        const row=rows[i];
        if(!row.pending||read(row.actual)>(demo?fixed:Date.now()))return;
        row.pending=false;row.proof.value='';linked.checked=false;
        refresh();
        row.proof.focus();
      });
      panel.append(origin,error,verify);
      panel.open=i===0&&!demo;
      panel.addEventListener('toggle',()=>{
        if(panel.open&&root.isConnected)for(const r of rows)if(r.panel!==panel)r.panel.open=false;
      });
      root.append(panel);
      return {title,ask,panel,status,...fields,proof,error,verify,pending:false,prior:fields.actual.value,source:proof.value};
    });
    const planLink=element('button',rail?'另算进场和钦州换装余量 →':'查船期和进场截止 →','fl-action');
    planLink.type='button';planLink.addEventListener('click',schedule);
    const request=element('details',null,'fl-request');
    const ask=element('textarea');ask.readOnly=true;ask.rows=6;ask.setAttribute('aria-label','本批进度核对文字');
    request.append(element('summary','整理下一步追问'),ask,element('p','只列待核事项。核对后可手动选取文字，不代发。'));
    root.append(planLink,request);
    const read=input=>input.validity.valid?(input.value?input.valueAsNumber-offset:null):NaN;
    let current;
    function refresh(){
      const now=demo?fixed:Date.now();
      for(const r of rows){
        // 自动过点只改变“该追问了”的提示，不能把预填的未来时刻变成实际回执。
        if(r.prior!==r.actual.value)r.pending=false;
        const actual=read(r.actual);
        if(actual!==null&&actual>now)r.pending=true;
        r.verify.hidden=true;
        // 来源和同批核对只适用于原实际回报，不能借更换时刻沿用。
        if(r.prior && r.actual.value!==r.prior) {
          r.proof.value='';linked.checked=false;
        } else if(r.source && r.proof.value!==r.source)linked.checked=false;
        r.prior=r.actual.value;r.source=r.proof.value;
      }
      const values=rows.map(r=>({title:r.title,ask:r.ask,plan:read(r.plan),actual:read(r.actual),proof:r.proof.value,pending:r.pending}));
      const a=assess(values,now,linked.checked);
      current=a;
      for(const [i,r] of rows.entries()) {
        for(const key of ['plan','actual'])r[key].removeAttribute('aria-invalid');
        r.error.textContent='';
        r.status.textContent=a.status?.[i]||'待校正';
        r.panel.classList.toggle('fl-recorded',!a.error&&values[i].actual!==null);
      }
      request.hidden=!!a.error||demo;
      ask.value='';
      if(a.error) {
        const r=rows[a.i];
        r.verify.hidden=!(r.pending&&a.name==='actual'&&values[a.i].actual<=now);
        r.error.textContent=a.error;
        r[a.name].setAttribute('aria-invalid','true');
        r.status.textContent='时间有误';
        summary.textContent='请核对'+r.title;
        eta.textContent='';
        next.textContent=a.error;
        return;
      }
      summary.textContent='已录实际 '+a.count+'/'+rows.length+(a.wait?' · 钦州间隔 '+a.wait:'');
      eta.textContent=a.eta+'（北京时间）';
      next.textContent=a.message;
      const pending=values.flatMap(r=>r.actual===null?[r.title+'：'+r.ask]:!r.proof?[r.title+'：请补回报依据']:[]);
      if(rail&&!linked.checked)pending.push('请核对同一票货在钦州交接的箱号与单证对应关系');
      ask.value=['请帮我核对 '+route.title+' 这批货的运输进度。',...pending.map(p=>p+'。'),
        '请注明时区、实际或预计、信息来源及更新时间，另告知后续交付安排。'].join('\n');
    }
    root.addEventListener('input',refresh);
    root.addEventListener('change',refresh);
    refresh();
    return {root,example,refresh,demo,brief(){
      refresh();
      return (demo?'虚构演练，按 2026-06-23 12:00 演算':'当前线路自填')+' · '+summary.textContent+'。'+
        (current.error||current.eta+'均为北京时间。'+current.message)+' 仅用本页记录，未向承运方查证。';
    }};
  }
  function mount(get, schedule){
    const pages=new Map(), host=get('log'), archive=get('archive-body');
    const history=get('archive'), follow=get('follow'), load=get('load');
    let current, active;
    function show(open){
      history.setAttribute('aria-pressed',String(!open));
      follow.setAttribute('aria-pressed',String(open));
      host.hidden=!open;archive.hidden=open;
      if(load)load.hidden=true;
      get('meta').textContent=current.region+'　/　'+current.kind+(open?' · 本批自核':' · 历史线路');
      get('ask').textContent=open?'历史线路仅作参考，询价另填本批货物，不带入自填时刻。':window.HainanFreightFacts?.[current.id]?.next||current.ask;
      if(!open)return;
      const pair=pages.get(current.id);
      active=pair.demo?pair.sample:pair.mine;
      active.refresh();host.replaceChildren(active.root);
      if(load&&!active.demo&&window.HainanLoad){
        if(!pair.load){
          pair.load=document.createElement('div');
          window.HainanLoad.mount(pair.load,current);
        }
        load.replaceChildren(pair.load);load.hidden=false;
      }
      get('meta').textContent=current.region+'　/　'+current.kind+(active.demo?' · 虚构演练':' · 本批自核');
      host.dataset.sheet=active.demo?'sample':'mine';
    }
    function route(value) {
      current=value;
      if(!pages.has(value.id)){
        const pair={mine:sheet(value,false,schedule),sample:sheet(value,true,schedule),demo:false};
        for(const view of [pair.mine,pair.sample])view.example.addEventListener('click',()=>{
          pair.demo=!pair.demo;show(true);active.example.focus({preventScroll:true});
        });
        pages.set(value.id,pair);
      }
      show(false);
    }
    history.addEventListener('click',()=>show(false));
    follow.addEventListener('click',()=>show(true));
    const refresh=()=>{if(!document.hidden&&!host.hidden)active?.refresh();};
    for(const name of ['focus','pageshow'])window.addEventListener(name,refresh);
    document.addEventListener('visibilitychange',refresh);
    // Refresh only the local plan status. No remote reads or background position requests.
    const tick=()=>{refresh();setTimeout(tick,60050-Date.now()%60000);};
    setTimeout(tick,60050-Date.now()%60000);
    get('log-pick').hidden=false;
    return {route,brief:()=>host.hidden?'':active.brief(),open:()=>show(true)};
  }
  window.HainanFreightLog={mount,assess};
})();
