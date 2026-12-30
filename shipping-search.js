(() => {
  'use strict';
  const byId=id=>document.getElementById(id);
  const make=(tag,text,className)=>{
    const el=document.createElement(tag);
    if(text)el.textContent=text;
    if(className)el.className=className;
    return el;
  };
  // Keep evidence and its limits together. Never upgrade ship/terminal cargo to a port-pair delivery.
  const endpoints=r=>r.title.split(' → ');
  const facts=r=>window.HainanFreightFacts?.[r.id];
  const signal=(r,c)=>c==='container'?(facts(r)?.containerScope||'集装箱线路'):facts(r)?.examples?.[c];
  function statusOf(rows){
    if(rows.every(row=>row.closed))return '已截止，另询下一班';
    const open=rows.filter(row=>!row.closed);
    if(open.every(row=>row.state==='暂无余舱'))return '暂无余舱';
    return '接货和费用须确认';
  }
  function scheduleLookup(){
    const box=byId('ship-sailing'), field=byId('sail-port');
    const price=byId('sail-price'), message=byId('sail-message'), copied=byId('sail-copied');
    const names=new Map([
      ['蒙德拉','Mundra · 印度'],['林查班','Laem Chabang · 泰国'],['盖梅','Cai Mep · 越南'],
      ['哈里发港','Khalifa Port · 阿联酋'],['特马','Tema · 加纳'],['长滩','Long Beach · 美国'],['雅加达','Jakarta · 印尼']
    ]);
    let inbound=false,revision=0;
    const calls=window.YangpuCalls?.mount({
      change(direction,port){
        inbound=direction;field.value=port;render();
      },
      ask(row,context,departed){
        field.value=inbound?row.from:row.to;
        render(row,context,departed);
        price.open=true;
        message.focus({preventScroll:true});
        price.scrollIntoView({block:'nearest'});
      }
    });
    function render(row,context,departed){
      revision++;
      const port=field.value.trim();
      const same=/^(?:海南|中国海南)?洋浦港?$|^(?:yangpu(?:gang|port)?|cnypg)$/i.test(port.normalize('NFKC').replace(/\s+/g,''));
      const useful=port&&!same;
      const route=inbound?port+' → 洋浦':'洋浦 → '+port;
      const hint=inbound?'起运港':'目的港';
      byId('sail-out').setAttribute('aria-pressed',String(!inbound));
      byId('sail-in').setAttribute('aria-pressed',String(inbound));
      byId('sail-fixed-label').textContent=inbound?'目的港':'起运港';
      byId('sail-edit-label').textContent=hint;
      const ends=box.querySelector('.sail-ends');
      const fixed=byId('sail-fixed'),arrow=box.querySelector('.sail-arrow');
      // Keep reading order in step with the selected direction without moving the input under the cursor.
      if(inbound&&ends.firstElementChild===fixed)ends.append(arrow,fixed);
      if(!inbound&&ends.lastElementChild===fixed)ends.prepend(fixed,arrow);
      byId('sail-name').textContent=names.get(port)||(port?'可换成其他港口':'可输入港名');
      byId('sail-365').hidden=inbound;
      byId('sail-pair').textContent=same?'两端都是洋浦，请换一个港口。':useful?'查 '+route:calls?'':('填入'+hint+'，也能查本站没收录的航线。');
      field.setAttribute('aria-invalid',String(same));
      copied.textContent='';
      message.value=useful?'请问'+route+'，货物【品名、重量和箱型箱量】，预计【日期】可交货。最近哪班能接？请给船名航次、直达或中转、预计离港和到港时间、截单和截港时间。请确认余舱，并列明币种、每箱或整批运费、两端港杂费、其他附加费、未含费用和报价有效期。':'';
      if(row)message.value=context+'\n'+message.value.replace('最近哪班能接？',departed?'下一班能接吗？':'这班能接吗？如有改期，下一班何时开？');
      message.hidden=!useful;
      byId('sail-copy').hidden=!useful;
      if(!useful)price.open=false;
      price.hidden=!useful;
      calls?.update({port,inbound,same});
    }
    byId('sail-close').onclick=()=>box.close();
    byId('sail-out').onclick=()=>{inbound=false;render();};
    byId('sail-in').onclick=()=>{inbound=true;render();};
    field.addEventListener('input',()=>render());
    field.addEventListener('focus',()=>field.select());
    byId('sail-copy').onclick=async()=>{
      const ticket=++revision;
      try{
        await navigator.clipboard.writeText(message.value);
        if(ticket===revision)copied.textContent='已复制，请补齐方括号里的内容。';
      }catch{
        if(ticket!==revision||!box.open)return;
        message.focus();message.select();
        copied.textContent='已选中文字，请手动复制。';
      }
    };
    function open(from,to){
      inbound=to==='洋浦'||(!to&&!!from&&from!=='洋浦');
      field.value=(inbound?from:to)||'';
      calls?.reset();
      price.open=false;render();
      box.showModal();box.scrollTop=0;
    }
    if(calls){
      byId('ship-calls').hidden=false;
      byId('ship-calls').onclick=()=>open('洋浦','');
    }
    return open;
  }
  function mount(routes,choose,inquire){
    const api=window.HainanFreightMarket;
    if(!api)return;
    const dialog=byId('ship-finder'), find=byId('ship-find'), card=byId('ship-market');
    const start=byId('finder-from'),end=byId('finder-to'),cargo=byId('finder-cargo'),only=byId('finder-live');
    const total=byId('finder-total'),results=byId('finder-results');
    let current=null,selectedType='',lastKey='',timer;
    const sailing=scheduleLookup(), finderSail=byId('finder-sail'), windowSail=byId('window-sail');
    windowSail.hidden=false;
    windowSail.onclick=()=>sailing(...endpoints(current));
    finderSail.onclick=()=>sailing(start.value,end.value);
    const ports=[...new Set(routes.flatMap(endpoints))];
    for(const input of [start,end]){
      input.add(new Option('不限',''));
      for(const port of ports)input.add(new Option(port,port));
    }
    cargo.add(new Option('全部货型',''));
    for(const [k,label] of Object.entries(api.cargo))cargo.add(new Option(label,k));
    function open(route,forInquiry) {
      dialog.close();
      choose(route,cargo.value);
      if(forInquiry)inquire();
      else{
        const title=byId('ship-dest');
        title.tabIndex=-1;
        title.focus({preventScroll:true});
        byId('ship-history-card').scrollIntoView({block:'start'});
      }
    }
    function result(item){
      const {route:r,live,example}=item;
      const row=make('div',null,'finder-row');
      const action=make('button',null,'finder-line');
      const label=make('strong',r.title);
      const scope=example||facts(r)?.containerScope;
      const details=live.rows.length?live.rows.length+' 份当期航次资料 · '+statusOf(live.rows):
        (scope?'历史 · '+scope:'历史线路')+' · '+(cargo.value?'接货待确认':'航次待确认');
      action.append(label,make('span',r.region+' · '+details));
      action.addEventListener('click',()=>open(r,false));
      const draft=make('button','拟询价函','finder-letter');
      draft.setAttribute('aria-label',r.title+' 拟询价函');
      draft.disabled=byId('ship-inquire').disabled;
      draft.addEventListener('click',()=>open(r,true));
      row.append(action,draft);
      return row;
    }
    function search(reset=true){
      const a=start.value,b=end.value;
      finderSail.hidden=!!((a&&b&&(a===b||(a!=='洋浦'&&b!=='洋浦')))||a==='重庆'||b==='重庆');
      const now=Date.now();
      const lines=routes.filter(r=>{
        const [a,b]=endpoints(r);
        return (!start.value||a===start.value)&&(!end.value||b===end.value);
      }).map(route=>({route,live:api.read(route.id,cargo.value,now),example:signal(route,cargo.value)}));
      const active=lines.filter(x=>x.live.rows.length);
      const matches=lines.filter(x=>!x.live.rows.length&&(!cargo.value||x.example));
      const unknown=lines.filter(x=>!x.live.rows.length&&cargo.value&&!x.example);
      const indirect=matches.filter(x=>x.example&&cargo.value!=='container'&&facts(x.route)?.indirect);
      const direct=matches.filter(x=>!indirect.includes(x));
      const problem=lines.find(x=>!x.live.rows.length&&/过期|未能载入|未通过/.test(x.live.note));
      const status=(active.length?active.length+' 个方向有当期航次资料':'暂无当期航次资料')+
        (problem?'。'+(lines.length===1?'':'部分方向')+problem.live.note+'，待确认':'');
      const summary=indirect.length?'。'+direct.length+' 条有货运方向依据，另 '+indirect.length+' 条仅为船载或港口作业记录':
        ' · '+matches.length+' 个方向有历史线索';
      total.textContent=!lines.length?
        (start.value===end.value?'起点和终点相同，请换一个不同的港口或车站。':'未收录这个方向。请换一个起点或终点，或点“重置”。船途经某港，不代表可以从那里直达目的港。'):
        only.checked?status+'。有班次也要确认是否还有舱位。没有当期资料时，可查看历史线路并向承运方询价。':
        status+summary+'。历史记录不能证明本次接货。请先问承运方是否接这批货。';
      const target=document.createDocumentFragment();
      if(active.length)target.append(make('h3','当期航次 · 以承运方确认为准'),...active.map(result));
      if(!only.checked&&direct.length)target.append(make('h3',indirect.length?'有运输方向的历史报道':'历史线路 · 选一条查看详情'),...direct.map(result));
      if(!only.checked&&indirect.length)target.append(make('h3','仅船载或港口记录 · 货物的起点或终点还不确定'),...indirect.map(result));
      if(!only.checked&&unknown.length){
        const d=make('details');
        d.open=!active.length&&!matches.length;
        d.append(make('summary',unknown.length+' 个方向缺少这类货的记录，仍可询价'),...unknown.map(result));
        target.append(d);
      }
      if(only.checked&&!active.length&&lines.length){
        const recover=make('button','查看历史线路，向承运方询价','finder-recover');
        recover.onclick=()=>{only.checked=false;search();only.focus();};
        target.append(recover);
      }
      results.replaceChildren(target);
      if(reset)dialog.scrollTop=0;
    }
    const data=()=>api.read(current.id,selectedType);
    function answer() {
      const x=data();
      const base=current.title+(selectedType?' · '+api.cargo[selectedType]:'');
      const plan=current.mode==='sea'?window.YangpuCalls?.brief(...endpoints(current)):'';
      const help=(current.mode==='sea'?'点“查这条线的船期”，选日期，再去船公司核对最新安排。':'')+'点“拟询价函”，问承运方能否接这批货、还有多少舱位、用哪种货币报价、另收哪些费用。交单、报关和进场的截止时间要分别确认。进场试算不能保证装船。';
      return base+'。'+(x.rows.length?'下面是提问时查到的第一班。再次查看时，请核对订舱栏中的有效期。\n'+api.describe(x.rows[0]).join('。'):
        (plan||x.note+'。')+'本批航次、余舱、运价均待确认。过去装卸过多少货、船现在在哪里，都不能证明这批货能订到舱位。')+'\n'+help;
    }
    function display(force=false){
      if(!current)return;
      const x=data();
      const key=JSON.stringify(x);
      if(!force&&key===lastKey)return;
      lastKey=key;
      const content=document.createDocumentFragment();
      const meta=make('div',null,'market-head');
      meta.append(make('strong',current.mode==='intermodal'?'本次联运能订吗？':'这条线现在能订舱吗？'),
        make('span',selectedType?'筛选 · '+api.cargo[selectedType]:x.rows.length?'北京时间':'待承运方确认'));
      content.append(meta);
      if(!x.rows.length){
        const values=make('div',null,'market-facts');
        for(const label of [current.mode==='intermodal'?'班次':'航次','余舱','运价']){
          const field=make('span');field.append(make('small',label),make('b','待确认'));values.append(field);
        }
        content.append(values,make('p',x.note+'。','market-note'));
      }else{
        for(const [i,item] of x.rows.entries()){
          const d=make('details',null,'market-report');
          d.open=i===0;
          const parts=api.describe(item);
          d.append(make('summary',parts[0]));
          for(const text of parts.slice(1,5))d.append(make('p',text));
          const a=make('a',parts[5]+' ↗');
          Object.assign(a,{href:item.url,rel:'noopener noreferrer',target:'_blank'});
          d.append(a,make('b',parts[6]));
          content.append(d);
        }
      }
      if(current.mode==='sea'){
        const lookup=make('button','查这条线的船期','sail-open');
        lookup.type='button';lookup.setAttribute('aria-haspopup','dialog');
        lookup.onclick=()=>sailing(...endpoints(current));
        content.append(lookup);
      }
      const actions=make('div',null,'market-actions');
      for(const [label,id] of [['拟询价函','inquire'],['比较报价','compare'],[{sea:'船期与进场',river:'核对装货时间'}[current.mode]||'核对交接','departures']]){
        if(byId('ship-'+id).hidden)continue;
        const btn=make('button',label);
        btn.type='button';btn.disabled=byId('ship-'+id).disabled;
        btn.onclick=()=>id==='inquire'?inquire():byId('ship-'+id).click();
        actions.append(btn);
      }
      content.append(actions);
      card.replaceChildren(content);
    }
    function refresh(){
      clearTimeout(timer);
      display();
      if(dialog.open) {
        const before=dialog.dataset.market;
        const after=JSON.stringify(routes.map(r=>api.read(r.id,cargo.value)));
        if(before&&before!==after)search(false);
        dialog.dataset.market=after;
      }
      const rows=window.HainanFreightPublication?.records;
      if(Array.isArray(rows)&&rows.length)timer=setTimeout(refresh,1000);
    }
    function select(route,type=''){
      current=route;selectedType=type;
      lastKey='';refresh();
    }
    function rerun(){
      delete dialog.dataset.market;
      search();refresh();
    }
    for(const input of [start,end,cargo,only])input.addEventListener('change',rerun);
    byId('finder-reverse').onclick=()=>{[start.value,end.value]=[end.value,start.value];rerun();};
    byId('finder-clear').onclick=()=>{start.value=end.value=cargo.value='';only.checked=false;rerun();start.focus();};
    byId('finder-close').onclick=()=>dialog.close();
    find.hidden=false;
    find.onclick=()=>{dialog.showModal();rerun();start.focus();};
    window.addEventListener('pageshow',refresh);
    window.addEventListener('focus',refresh);
    document.addEventListener('visibilitychange',refresh);
    window.addEventListener('beforeprint',refresh);
    return {select,answer,sailing,cargoLabel:()=>api.cargo[selectedType]||''};
  }
  window.HainanFreightSearch={mount};
})();
