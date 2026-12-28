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
  function mount(routes,choose,inquire){
    const api=window.HainanFreightMarket;
    if(!api)return;
    const dialog=byId('ship-finder'), find=byId('ship-find'), card=byId('ship-market');
    const start=byId('finder-from'),end=byId('finder-to'),cargo=byId('finder-cargo'),only=byId('finder-live');
    const total=byId('finder-total'),results=byId('finder-results');
    let current=null,selectedType='',lastKey='',timer;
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
        (start.value===end.value?'请选不同的起点和终点。':'未收录这一方向。请更换起终港或重置，途经港不单列为直达航线。'):
        only.checked?status+'。有航次不等于有余舱，缺资料时可从历史线路询价。':
        status+summary+'。历史货物不能证明本次接货。';
      const target=document.createDocumentFragment();
      if(active.length)target.append(make('h3','当期航次 · 以承运方确认为准'),...active.map(result));
      if(!only.checked&&direct.length)target.append(make('h3',indirect.length?'有运输方向的历史报道':'历史线路 · 点击查看档案'),...direct.map(result));
      if(!only.checked&&indirect.length)target.append(make('h3','仅船载或港口记录 · 货物起讫未核实'),...indirect.map(result));
      if(!only.checked&&unknown.length){
        const d=make('details');
        d.open=!active.length&&!matches.length;
        d.append(make('summary',unknown.length+' 个方向缺少该货型资料，可另询'),...unknown.map(result));
        target.append(d);
      }
      if(only.checked&&!active.length&&lines.length){
        const recover=make('button','查看历史线索，向承运方核对','finder-recover');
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
      const help='点“拟询价函”，请承运方确认本次可接货型、实际余舱、币种和附加费，分开核实截单、截关和进场。进场试算不能保证装船。';
      return base+'。'+(x.rows.length?'以下为提问时的首班回报，再次查看请以订舱栏有效期为准。\n'+api.describe(x.rows[0]).join('。'):
        x.note+'，航次、余舱、运价均待确认。历史装卸量和船位不能证明本票可订。')+'\n'+help;
    }
    function display(force=false){
      if(!current)return;
      const x=data();
      const key=JSON.stringify(x);
      if(!force&&key===lastKey)return;
      lastKey=key;
      const content=document.createDocumentFragment();
      const meta=make('div',null,'market-head');
      meta.append(make('strong',current.mode==='sea'?'当前订舱':'本次联运'),
        make('span',selectedType?'筛选 · '+api.cargo[selectedType]:x.rows.length?'北京时间':'待承运方确认'));
      content.append(meta);
      if(!x.rows.length){
        const values=make('div',null,'market-facts');
        for(const label of [current.mode==='sea'?'航次':'班次','余舱','运价']){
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
      const actions=make('div',null,'market-actions');
      for(const [label,id] of [['拟询价函','inquire'],['比较报价','compare'],[current.mode==='sea'?'船期与进场':'核对交接','departures']]){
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
    return {select,answer,cargoLabel:()=>api.cargo[selectedType]||''};
  }
  window.HainanFreightSearch={mount};
})();
