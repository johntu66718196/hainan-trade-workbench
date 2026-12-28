/* Local simulation only. Never identify the carrier by geographic proximity. */
(() => {
  'use strict';
  const ports={
    yangpu:{title:'洋浦',code:'CNYPG001',bounds:[19.55,108.85,19.90,109.35]},
    haikou:{title:'海口',code:'CNHAK001',bounds:[19.98,110.05,20.18,110.45]},
    qinzhou:{title:'钦州',code:'CNQZH001',bounds:[21.50,108.45,21.82,108.80]}
  };
  const stateMessages={
    unconfigured:['尚未接入港区船位','可到下方外站查哪些船预计到港、近期进出港或正在港内。也可以用虚构船位练习。'],
    stale:['演练已过期','请重新开始虚构演练。']
  };
  const stamp=t=>new Date((t+28800)*1000).toISOString().slice(0,16).replace('T',' ');
  const now=()=>Math.floor(Date.now()/1000);
  const finite=(x,min,max)=>Number.isFinite(x)&&x>=min&&x<=max;
  const kind=t=>!Number.isInteger(t)?'船型待核':t>=70&&t<80?'货船':t>=80&&t<90?'液货船':
    t>=60&&t<70?'客船':t===30?'渔船':t===52?'拖轮':t>0&&t<=99?'船型代码 '+t:'船型待核';
  const freshSec=1800;
  function simulation(port, start) {
    const [s,w,n,e]=ports[port].bounds;
    const base={source:'虚构演练',status:'ok',checked:start};
    base.ships=[{name:'演练货轮甲',kind:70,speed:11.2,course:136,destination:'示例港',seen:start-180,lat:s+(n-s)*.43,lon:w+(e-w)*.51},
      {name:'演练货轮乙',kind:70,speed:0,course:null,destination:'',seen:start-480,lat:s+(n-s)*.34,lon:w+(e-w)*.41}]
      .filter(v=>now()-v.seen<freshSec);
    if(!base.ships.length)base.status='stale';
    return base;
  }
  function mount(globe,tracker) {
    const q=id=>document.getElementById('ports-'+id);
    const ship=id=>document.getElementById('ship-'+id);
    const dialog=ship('ports'), trigger=ship('ports-open'), plot=q('plot');
    const buttons=[...dialog.querySelectorAll('[data-port]')];
    let port='yangpu',sample=false,started=0,timer,chosen=0,report;
    function pick(i) {
      if(chosen===-1)q('note').textContent=report.note;
      chosen=i;
      const vessel=report.ships[i];
      [...q('list').children].forEach((b,j)=>b.setAttribute('aria-pressed',String(i===j)));
      const {name,mmsi,lat,lon,speed,course,seen,destination}=vessel;
      const fields=[
        ['回报时间',stamp(seen)+' 北京时间'],
        ['经纬度',lon.toFixed(4)+'° E　'+lat.toFixed(4)+'° N'],
        ['航速 / 航迹向',(finite(speed,0,102.1999)?speed+' 节':'未报')+' / '+(finite(course,0,359.99)?course+'°':'未报')],
        ['船报目的地',destination||'未报']
      ];
      if(!sample)fields.unshift(['船舶识别号',mmsi]);
      q('detail').replaceChildren(...fields.flatMap(([key,value])=>[
        Object.assign(document.createElement('dt'),{textContent:key}),Object.assign(document.createElement('dd'),{textContent:value})]));
      plot.textContent=globe?.available()&&tracker?(sample?'在地球上看虚构船位':'在地球上标记这次回报'):'地球未就绪，可先看文字';
      plot.disabled=!globe?.available()||!tracker;
      plot.setAttribute('aria-label',plot.textContent+' · '+name);
    }
    function display(reset=true) {
      clearTimeout(timer);
      const before=report?.ships?.[chosen];
      const info=ports[port];
      buttons.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.port===port)));
      q('sample').setAttribute('aria-pressed',String(sample));
      q('sample').textContent=sample?'退出虚构演练':'体验虚构船位';
      q('arrivals').href='https://www.vesselfinder.com/ports/'+info.code;
      q('arrivals').textContent='查'+info.title+'港预抵与到离记录 ↗';
      report=sample?simulation(port,started):{status:'unconfigured'};
      const live=report.status==='ok', ships=report.ships||[];
      const [title,help]=live?[
        info.title+'附近 · '+ships.length+(sample?' 艘虚构船':' 艘有近 30 分钟回报'),
        sample?'仅作操作演练。船名、时刻及位置均为虚构。':
          (report.partial?'仅显示部分回报。':'')+'船位来自港区附近，不能证明靠泊、可订舱或承运本单。'
      ]:stateMessages[report.status];
      q('source').textContent=sample?'虚构演练 · 非真实船位':report.source?
        report.source+' · '+stamp(report.checked)+' 取样（北京时间）':'待接入 · '+info.title+'港';
      q('status').textContent=title;
      report.note=help;
      q('note').textContent=help;
      q('credit').textContent=report.credit||'';
      dialog.dataset.demo=String(sample);
      q('list').replaceChildren();
      q('detail').replaceChildren();
      q('selection').hidden=!live;
      if(!live)return;
      ships.forEach((v,i)=>{
        const button=document.createElement('button');
        button.type='button';
        const line=document.createElement('strong'),meta=document.createElement('small');
        line.textContent=v.name;
        meta.textContent=kind(v.kind)+' · '+stamp(v.seen).slice(11);
        button.append(line,meta);
        button.addEventListener('click',()=>pick(i));
        q('list').append(button);
      });
      const index=reset?0:ships.findIndex(v=>v.mmsi===before?.mmsi&&v.name===before?.name);
      // A selected report can expire while the user is deciding. Never silently retarget the action.
      if(index<0) {
        chosen=-1;
        q('note').textContent='原选船位已过期，请重新选船。'+help;
        plot.disabled=true;
        plot.textContent='请重新选船';
        plot.removeAttribute('aria-label');
        for(const b of q('list').children)b.setAttribute('aria-pressed','false');
      } else pick(index);
      const expires=(Math.min(...ships.map(v=>v.seen))+freshSec)*1000;
      timer=setTimeout(()=>{if(dialog.open)display(false);},Math.max(50,expires-Date.now()+5));
    }
    function load() {
      tracker?.clearPort();
      sample=false;
      display();
    }
    function open() {
      dialog.showModal();dialog.scrollTop=0;load();
    }
    trigger.hidden=false;trigger.addEventListener('click',open);
    q('another').addEventListener('click',open);
    q('back').addEventListener('click',()=>ship('unmark').click());
    q('close').addEventListener('click',()=>dialog.close());
    dialog.addEventListener('close',()=>{
      clearTimeout(timer);
      if(dialog.returnValue!=='plot')trigger.focus({preventScroll:true});
      dialog.returnValue='';
    });
    for(const b of buttons)b.addEventListener('click',()=>{port=b.dataset.port;display();});
    q('sample').addEventListener('click',()=>{
      sample=!sample;started=now();display();dialog.scrollTop=0;
      (sample?q('list').firstElementChild:q('close'))?.focus({preventScroll:true});
    });
    plot.addEventListener('click',()=>{
      const v=report?.ships?.[chosen];
      if(!v||report.status!=='ok'||v.seen>now()||now()-v.seen>=freshSec){display(false);return;}
      const name=ports[port].title+' · '+v.name;
      const prefix=sample?'虚构演练':report.source;
      const done=tracker?.showPort({
        lat:v.lat,lon:v.lon,stamp:stamp(v.seen),source:'sample',
        title:ports[port].title+'附近船位',label:(sample?'虚构 · ':'')+name,caption:prefix+' · 北京时间 · 航次未核',
        course:v.speed>0&&finite(v.course,0,359.99)?v.course:null,
        expires:(v.seen+freshSec)*1000,
        summary:prefix+' · '+name+' · '+stamp(v.seen)+' 北京时间。'+(sample?'虚构船位，仅供演练。':'仅标记最近回报，未核对本航次。')
      });
      if(!done){display(false);return;}
      q('badge').textContent=prefix+'　/　'+ports[port].title+'附近 · '+kind(v.kind);
      q('ship').textContent=v.name;
      q('description').textContent=sample?'虚构示例，仅供练习。不代表港区实际船舶。':'仅显示上次收到的位置，不推算后续航迹。';
      q('readout').replaceChildren(...Array.from(q('detail').children,n=>n.cloneNode(true)));
      q('scope').textContent='这里的船位没有和上方的历史线路关联。请向货代核实本班船名和识别号，再确认船上是否有这批货。';
      q('attribution').textContent=report.credit||'';
      dialog.close('plot');
      ship('unmark').focus({preventScroll:true});
      ship('globe').scrollIntoView({block:'center'});
    });
    function sync() {
      if(dialog.open && !document.hidden && report?.status==='ok' &&
        (report.ships.some(v=>now()-v.seen>=freshSec || now()<v.seen)||plot.disabled))display(false);
    }
    document.addEventListener('visibilitychange',sync);
    window.addEventListener('focus',sync);
    window.addEventListener('pageshow',sync);
    new MutationObserver(sync).observe(ship('loading'),{attributes:true,attributeFilter:['hidden']});
    return {open};
  }
  window.HainanPorts={mount};
})();
