/* Optional international connection at Yangpu. Never infer a booked service from matching schedules. */
(() => {
  'use strict';
  const minute=60000;
  const stamp=t=>new Date(t+480*minute).toISOString().slice(0,16);
  const printable=t=>stamp(t).replace('T',' ');
  const amount=t=>/^(?:\d{1,10}|\d{1,3}(?:,\d{3}){1,2})(?:\.\d{1,2})?$/.test(t)?Math.round(Number(t.replaceAll(',',''))*100):null;
  const yuan=x=>(x/100).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2})+' 元';
  const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;};

  function evaluate(values,now) {
    const {arrival,windowEnd,minutes,confirmed,fees,same}=values;
    const result={};
    if(arrival!==null||windowEnd!==null||minutes!==''){
      if(!Number.isFinite(arrival))result.issue=['arrival','请填抵达洋浦时刻。'];
      else if(!/^\d{1,6}$/.test(minutes))result.issue=['minutes','请填非负整数分钟，含卸箱、等待和转场。'];
      else if(!Number.isFinite(windowEnd))result.issue=['windowEnd','请填下一段最晚交接时刻。'];
      else{
        const allowance=Number(minutes)*minute;
        const latest=windowEnd-allowance;
        const first=arrival+allowance;
        const gap=(latest-arrival)/minute;
        if(latest<Date.UTC(1900,0,1)-480*minute||first>Date.UTC(9999,11,31,23,59)-480*minute){
          result.issue=['minutes','预计时刻超出范围，请核对时长和年份。'];
        }else{
          const margin=gap===0?'刚好卡点，没有余量':gap<0?'预计差 '+(-gap)+' 分钟':'预计余 '+gap+' 分钟';
          const past=now>windowEnd;
          result.label=past?'下一段交接已截止':margin;
          result.desc=(past?'原计划'+margin+'。':'')+'最晚要在 '+printable(latest)+' 抵达洋浦。按输入最早 '+printable(first)+' 可交。';
          result.next=(confirmed?(values.demo?'演练假设两段同批。':'已自核两段同批。'):'两段同批与交接条件待核。')+
            (past?'请索取实际交接回执。':gap<0?'请问能否改配，另核堆存与等待费。':
             gap===0?'需向接收方核实缓冲时间。':'只按所填时间估算，未核实接收、装船或放行。')+
             (!allowance?'填了 0 分钟，请复核是否确实无需作业。':'');
          result.urgent=gap<=0||past||!confirmed||!allowance;
        }
      }
    }
    const cents=fees.map(amount);
    const bad=cents.findIndex((v,i)=>v===null&&fees[i]!=='');
    if(bad>=0)result.invalidFee=bad;
    if(bad>=0)result.cost='请用非负人民币金额，最多两位小数。';
    else if(cents.includes(null))result.cost='费用不全。未知请留空，确认无费用才填 0。';
    else if(!same)result.cost='请核对同一票、同币种和含费范围，排除重复后再合计。';
    else result.cost='两段及交接合计 '+yuan(cents.reduce((a,b)=>a+b,0))+'，只计所填物流费。';
    return result;
  }

  function page(route,sea,demo) {
    const inbound=route.id==='north';
    const rail=inbound?'洋浦 → 钦州 → 重庆':'重庆 → 钦州 → 洋浦';
    const chain=inbound?[sea.stops[0],'洋浦','广西钦州','重庆']:['重庆','广西钦州','洋浦',sea.stops.at(-1)];
    const root=el('div',null,'bridge-body');
    root.append(el('p',chain.join(' → '),'bridge-path'),
      el('p','仅模拟两段在洋浦交接，途中挂港已省略。请另查两程承运人和同批接续手续。'));
    const plot=el('button','在地球上看两段线路 →','bridge-plot');
    plot.type='button';
    plot.addEventListener('click',()=>root.dispatchEvent(new CustomEvent('hainan-connection',{
      bubbles:true,detail:{direction:route.id,sea:sea.id,demo}
    })));
    root.append(plot);
    const fields={};
    function input(where,key,label,type){
      const box=el('label',label), node=el('input');
      node.type=type; node.dataset.bridge=key; node.autocomplete='off';
      if(type==='datetime-local'){
        node.min='1900-01-01T00:00';node.max='9999-12-31T23:59';node.step='60';
      }
      if(type==='text'){node.inputMode=key==='minutes'?'numeric':'decimal';node.maxLength=16;}
      if(type==='checkbox'){box.className='bridge-check';box.prepend(node);}
      else box.append(node);
      where.append(box);fields[key]=node;
      return node;
    }
    const group=el('div');
    root.append(group);
    input(group,'arrival',inbound?'国际船预计抵洋浦':'钦州驳船预计抵洋浦','datetime-local');
    input(group,'minutes','卸箱至可交下一段（总分钟数）','text');
    input(group,'windowEnd',inbound?'洋浦往钦州最晚交接':'洋浦出海最晚交接','datetime-local');
    input(group,'confirmed',demo?'假设已核对同批交接条件':'我已核对同一票货物及洋浦交接条件','checkbox');
    const status=el('div',null,'bridge-report');
    status.setAttribute('role','status');
    const title=el('strong'), explanation=el('p'), next=el('p');
    status.append(title,explanation,next);root.append(status);
    const fees=el('details');
    fees.append(el('summary','加上两段运费，总共多少？'),el('p','人民币元。分别填整票运费。若报价已含洋浦作业，最后一项只填未包含的部分。'));
    const costFields=[input(fees,'inland','境内段 · '+rail,'text'),input(fees,'foreign','国际段 · '+sea.title,'text'),
      input(fees,'port','洋浦另付作业、转运和等待费用','text')];
    input(fees,'same',demo?'假设同票同币种，交接费未重复':'我已核对同票、人民币口径并扣除重复收费','checkbox');
    const cost=el('p',null,'bridge-total');cost.setAttribute('role','status');
    fees.append(cost);root.append(fees);
    const inquiry=el('details');
    inquiry.append(el('summary','向两段承运人问什么？'),
      el('p',route.title+'。请提供在钦州的箱号交接依据、铁路运单对应车次、船名航次和预计到发时间。'),
      el('p',sea.title+'。请核实本班是否实际挂靠洋浦、是否换船，提供实际订舱要求和预计到发。'),
      el('p','洋浦交接由哪一方负责？请注明接货点、单证要求、最晚交接时刻和时区，另列等待、查验、堆存及改配费用，注明哪一程已含。'));
    root.append(inquiry);
    const simulated=Date.parse('2026-06-09T18:00:00+08:00');
    if(demo){
      fields.arrival.value='2026-06-09T23:10';
      fields.minutes.value='90';
      fields.windowEnd.value='2026-06-10T00:35';
      fields.confirmed.checked=true;
      fields.inland.value='2800';fields.foreign.value='8100';fields.port.value='350';fields.same.checked=true;
    }
    const date=n=>n.validity.valid?(n.value?n.valueAsNumber-480*minute:null):NaN;
    function render(){
      const a=evaluate({demo,arrival:date(fields.arrival),windowEnd:date(fields.windowEnd),
        minutes:fields.minutes.value.trim(),confirmed:fields.confirmed.checked,
        fees:costFields.map(n=>n.value.trim()),same:fields.same.checked}, demo?simulated:Date.now());
      for(const n of Object.values(fields))n.removeAttribute('aria-invalid');
      if(a.issue) fields[a.issue[0]].setAttribute('aria-invalid','true');
      if(a.invalidFee!==undefined)costFields[a.invalidFee].setAttribute('aria-invalid','true');
      title.textContent=(demo?'虚构演练 · ':'')+(a.issue?a.issue[1]:a.label||'三个时间条件填完，再看余量。');
      explanation.textContent=a.desc?'北京时间。'+a.desc:'请统一用北京时间（UTC+8），含等待、查验及必要作业。';
      next.textContent=a.next||'截止请向下一程核实，不能直接拿开船时刻代替。';
      status.classList.toggle('warn',!!a.urgent||!!a.issue);
      cost.textContent=(demo?'虚构费用 · ':'')+a.cost;
    }
    const prior=new Map(Object.values(fields).map(f=>[f,f.value]));
    function changed(e){
      const f=e.target;
      if(!prior.has(f))return;
      if(prior.get(f)!==f.value){
        if(costFields.includes(f))fields.same.checked=false;
        else if(f.type!=='checkbox')fields.confirmed.checked=false;
        prior.set(f,f.value);
      }
      render();
    }
    root.addEventListener('input',changed);root.addEventListener('change',changed);
    render();
    return {root,render,fields};
  }
  function mount(host,route,routes){
    const north=route.id==='north';
    const options=routes.filter(r=>r.group===(north?'in':'out'));
    const box=el('details',null,'ship-bridge');
    const heading=el('summary',north?'国际船到洋浦，能接上去重庆的货船吗？':'抵达洋浦后，还赶得上出海吗？');
    const select=el('select');
    select.setAttribute('aria-label',north?'选择接入洋浦的国际段':'选择从洋浦出海的国际段');
    select.add(new Option('选一段国际航线作假设',''));
    for(const r of options)select.add(new Option(r.title,r.id));
    const holder=el('div'), swap=el('button','试填一例'), line=el('div',null,'bridge-top');
    swap.type='button';
    const note=el('p');
    line.append(note,swap);
    box.append(heading,select,line,holder);
    const qinzhou=host.querySelector('.ship-win-transfer');
    if(qinzhou)qinzhou.after(box);else host.append(box);
    const conflict=el('p',null,'bridge-sequence');
    conflict.setAttribute('role','status');conflict.hidden=true;
    const banner=el('p',null,'bridge-sequence');
    banner.hidden=true;box.after(banner);
    const qinHint=el('p',null,'bridge-sequence');
    qinHint.hidden=true;
    qinzhou?.querySelector('.ship-win-transfer-body')?.append(qinHint);
    const pages=new Map();
    let demo=false,active,timeout;
    const field=key=>host.querySelector('[data-time="'+key+'"]');
    const timestamp=f=>f?.value&&f.validity.valid?f.valueAsNumber:null;
    const qtime=field('transfer-arrival'), qwork=host.querySelector('[data-transfer=minutes]');
    const allowance=f=>/^\d{1,6}$/.test(f?.value.trim())?Number(f.value)*minute:0;
    function compare() {
      // 只比较本次自填的同方向计划。虚构演练不拿真实抵达时刻拼接。
      let message='';
      if(active&&!demo) {
        const yp=timestamp(active.fields.arrival);
        const qz=timestamp(qtime)??timestamp(field('arrive'));
        const first=north?yp:qz, last=north?qz:yp;
        if(first!==null&&last!==null&&first+allowance(north?active.fields.minutes:qwork)>=last) {
          message=north?'时序冲突。钦州抵港须晚于洋浦最早可交时刻。':'时序冲突。洋浦抵港须晚于钦州最早可交时刻。';
        }
        // 进场和离开是两道关口。较晚开船不能延长承运人收货窗口。
        const depart=timestamp(field('depart')),cutoff=timestamp(field('cutoff'));
        const ready=timestamp(field('ready')),handoff=timestamp(active.fields.windowEnd);
        if(!message&&yp!==null){
          const earliest=yp+allowance(active.fields.minutes);
          if(north){
            if(cutoff!==null&&earliest>cutoff)
              message='时序冲突。最早可交已晚于洋浦境内段进场截止，开船前仍可能停收。';
            else if(depart!==null&&earliest>depart)
              message='时序冲突。国际船在洋浦最早可交时刻晚于境内段始发时刻。';
            else if(ready!==null&&earliest>ready)
              message='时序冲突。所填进场早于洋浦最早可交时刻，请核对是否同票、同场站。';
            else if(cutoff!==null&&handoff!==null&&handoff!==cutoff)
              message='洋浦交接与境内段进场截止不一致。请核对两处交接地点与各自要求。';
          }else if([depart,cutoff,ready].some(t=>t!==null&&yp<=t))
            message='时序冲突。洋浦抵港须晚于重庆始发。';
        }
        if(message)message+='两处余量仅是各段算术，不能据此认定全程能接上。';
      }
      for(const note of [conflict,banner,qinHint]){
        note.hidden=!message||(note===banner&&box.open)||(note===qinHint&&!qinzhou?.open);
        if(note.textContent!==message)note.textContent=message;
      }
      active?.root.querySelector('.bridge-report')?.classList.toggle('out-of-order',!!message);
    }
    function crossChange(e){
      if(!box.contains(e.target)&&e.target.matches('input')){
        for(const entry of pages.values())if(!entry.demo)entry.fields.confirmed.checked=false;
        active?.render();
      }
      compare();
    }
    host.addEventListener('input',crossChange);
    host.addEventListener('change',crossChange);
    qinzhou?.addEventListener('toggle',compare);
    function refresh(){
      clearTimeout(timeout);
      compare();
      if(!box.open||!box.closest('dialog')?.open)return;
      active?.render();
      if(!demo&&active&&!document.hidden)timeout=setTimeout(refresh,60060-Date.now()%60000);
    }
    function show() {
      const sea=options.find(r=>r.id===select.value);
      line.hidden=!sea;holder.replaceChildren();active=null;
      if(!sea){refresh();return;}
      const key=sea.id+(demo?'#demo':'');
      if(!pages.has(key))pages.set(key,page(route,sea,demo));
      active=pages.get(key);active.demo=demo;holder.append(active.root);
      active.root.querySelector('.bridge-report').prepend(conflict);
      note.textContent=demo?'虚构演练 · 2026-06-09 18:00':'本机试算 · 刷新清空';
      swap.textContent=demo?'回到自填':'试填一例';
      refresh();
    }
    swap.addEventListener('click',()=>{demo=!demo;show();});
    select.addEventListener('change',()=>{demo=false;show();});
    box.addEventListener('toggle',refresh);
    show();
    function invalidateInquiry(){
      let touched=false;
      for(const entry of pages.values()){
        if(entry.demo)continue;
        const fields=Object.values(entry.fields);
        if(!fields.some(f=>f.type==='checkbox'?f.checked:f.value))continue;
        entry.fields.confirmed.checked=false;
        touched=true;
      }
      if(touched&&active&&!demo)active.render();
      return touched;
    }
    return {refresh,invalidateInquiry};
  }
  window.HainanBridge={mount,evaluate};
})();
