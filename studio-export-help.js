// 只读站长已发布的填写说明。位置由本页决定，文字只进入同一助手的问答。
(function(root){
  'use strict';
  const host=document.getElementById('export-quote');
  if(!host)return;
  const fields={export_scope:['scopeA','scopeB'],export_received:['advance','later']};
  // 站长逐项公开的定位说明。网址、选择器、脚本和表单值均不能由回包指定。
  const guides={
    funding_cash:{step:'funding',field:'funds',id:'eq-funds',label:'回到手头资金',
      title:'手头的钱已经含首款，怎么填？',
      explanation:'手头资金填现在能用的合计。若其中已含首款，看‘不另加首款’这一行，避免算两次。'},
    exchange_fixed:{step:'exchange',field:'fixed',id:'eq-fx-fixed',label:'回到已确定的外币金额',
      title:'这笔已到账的外币算确定了吗？',
      explanation:'只有已换汇或已确定折算额的部分才填在这里。只是到账，汇率还没确定，就留在未定部分。'}
  };
  let generation=0,reading=false,loadedAt=0,visit=0,orderId='';
  const fresh=()=>loadedAt>0&&Date.now()-loadedAt>=0&&Date.now()-loadedAt<30000;
  function entry(config){
    if(host.hidden||host.dataset.exportStep!==config.step)return null;
    const node=document.getElementById(config.id);
    if(!node||!node.isConnected||!host.contains(node)||node.disabled||node.readOnly||node.closest('[hidden]')||
      !node.getClientRects().length||document.querySelectorAll('#'+config.id).length!==1)return null;
    if(config.step==='exchange'&&!node.closest('#eq-exchange[data-fx-step="fixed"]'))return null;
    return node;
  }
  let hints=new Map();
  function target(){
    if(host.hidden)return '';
    const step=host.dataset.exportStep;
    if(step==='routeA'||step==='routeB')return 'export_scope';
    for(const [key,config] of Object.entries(guides))if(entry(config))return key;
    if(step==='receivable'&&host.querySelector('#eq-receivable:not([hidden])[data-ar-page="received"]'))return 'export_received';
    return '';
  }
  function current(){
    return fresh()?hints.get(target())||null:null;
  }
  function accepted(rows){
    const result=new Map();
    for(const row of Array.isArray(rows)?rows:[]){
      if(row?.kind!=='export_hint'||row.version!==1||!Object.hasOwn(fields,row.target)||
         typeof row.id!=='string'||!row.id||!Number.isInteger(row.revision)||row.revision<1||
         JSON.stringify(row.fields)!==JSON.stringify(fields[row.target]))continue;
      if(typeof row.title!=='string'||!row.title.trim()||row.title.length>56||
         typeof row.explanation!=='string'||!row.explanation.trim()||row.explanation.length>280)continue;
      if(!result.has(row.target))result.set(row.target,Object.freeze({title:row.title,explanation:row.explanation}));
    }
    return result;
  }
  function readGuides(rows){
    const seen=new Set();
    for(const row of Array.isArray(rows)?rows:[]){
      if(!Object.hasOwn(guides,row?.target))continue;
      const key=row.target,config=guides[key];
      if(seen.has(key)){hints.delete(key);continue;}
      seen.add(key);
      if(row.kind!=='trade_guide'||row.version!==1||Object.keys(row).length!==8||
        typeof row.id!=='string'||!row.id.trim()||!Number.isSafeInteger(row.revision)||row.revision<1||
        row.title!==config.title||row.explanation!==config.explanation||
        !Array.isArray(row.fields)||row.fields.length!==1||row.fields[0]!==config.field)continue;
      hints.set(key,Object.freeze({title:config.title,explanation:config.explanation,target:key}));
    }
  }
  function locate(id){
    const active=current();
    if(!id||id!==orderId||!active||!Object.hasOwn(guides,active.target))return null;
    const config=guides[active.target],node=entry(config),original=visit;
    if(!node)return null;
    const valid=()=>visit===original&&orderId===id&&active===current()&&entry(config)===node;
    let accepted=false,used=false;
    return {code:'focus-'+config.field,label:config.label,valid,open(){
      if(accepted||!valid())return false;
      accepted=true;
      return true;
    },afterClose(){
      if(used||!accepted||!valid())return;
      used=true;
      node.focus({preventScroll:true});
      node.scrollIntoView({block:'center',inline:'nearest'});
    }};
  }
  function refresh(){root.HainanCompanion?.refresh();}
  async function load(force=false){
    if(force){generation++;hints.clear();reading=false;loadedAt=0;refresh();}
    if(!target()||reading||fresh())return;
    const pass=++generation;
    reading=true;
    try{
      const response=await fetch('api/classroom/published',{cache:'no-store',credentials:'same-origin',
        referrerPolicy:'no-referrer',signal:AbortSignal.timeout(7000)});
      if(!response.ok)throw Error('未取得公开提示');
      const content=await response.json();
      if(pass===generation){
        hints=accepted(content.ok?content.exportHints:null);
        if(content.ok)readGuides(content.tradeGuides);
      }
    }catch{
      // 过期说明不能代替最新发布状态，服务不可用时保留原来三个问题。
      if(pass===generation)hints.clear();
    }finally{
      if(pass===generation){reading=false;loadedAt=Date.now();refresh();}
    }
  }
  root.HainanExportHelp=Object.freeze({current,locate});
  root.addEventListener('export-step-change',event=>{
    visit++;
    orderId=event?.detail?.orderId||'';
    return load();
  });
  root.addEventListener('hainan:exchange-view',()=>{visit++;return load();});
  root.addEventListener('hainan:companion-toggle',event=>{if(event?.detail?.open)return load();});
  root.addEventListener('hainan:receipt-view',()=>{refresh();load();});
  root.addEventListener('hainan:classroom-published',()=>load(true));
  root.addEventListener('focus',()=>load(true));
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)load(true);});
})(window);
