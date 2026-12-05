/* One consignment, one delivery point. This compares only costs that change with the route. */
(function(root){
  'use strict';
  const opportunity=root.HainanOpportunity||(typeof module==='object'?require('./opportunity.js'):null);
  const fields=[
    ['direct','直达交付费用','direct'],
    ['taxSaving','直达比经海南多付的税费（条件估计）','direct'],
    ['toHainan','起运地至海南运费','hainan'],
    ['fromHainan','海南至交付地运费','hainan'],
    ['hainanExtra','海南路线新增加工、装卸等费用','hainan']
  ];
  const labels={origin:'起运地',via:'海南中转或加工地',destination:'交付地',scope:'同批货物与交付范围',
    savingBasis:'税费差额的适用条件及依据',...Object.fromEntries(fields.map(([key,label])=>[key,label]))};
  const own=(o,k)=>Object.hasOwn(o,k);
  const editable=new Set([...fields.map(([key])=>key),'savingBasis']);
  const money=c=>Number.isSafeInteger(c)?new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2}).format(c/100)+' 元':'待确认';
  function cents(raw){
    if(typeof raw!=='number'&&typeof raw!=='string')return null;
    const match=/^(\d{1,13})(?:\.(\d{1,2}))?$/u.exec(String(raw).trim());
    if(!match)return null;
    const value=BigInt(match[1])*100n+BigInt((match[2]||'').padEnd(2,'0'));
    return value<=100000000000000n?Number(value):null;
  }
  function evaluate(lead,overrides={}){
    const p=lead?.routePreview||{}, fees=p.fees||{};
    const edits=overrides&&typeof overrides==='object'?overrides:{};
    const out={state:'missing',rows:[],missing:[],invalid:[],directCents:null,hainanCents:null,deltaCents:null,
      assumptions:Array.isArray(p.assumptions)?p.assumptions.filter(a=>typeof a==='string'&&a.trim()):[]};
    for(const key of ['origin','via','destination','scope']){
      out[key]=typeof p[key]==='string'?p[key].trim():'';
      if(!out[key])out.missing.push(key);
    }
    for(const [key,label,side] of fields){
      const edited=own(edits,key), noCredit=key==='taxSaving'&&!edited&&!own(fees,key);
      const raw=edited?edits[key]:noCredit?0:fees[key];
      const amount=cents(raw);
      const empty=raw==null||typeof raw==='string'&&!raw.trim();
      if(amount===null)(empty?out.missing:out.invalid).push(key);
      out.rows.push({key,label,side,raw:raw??'',cents:amount,source:edited?'user':noCredit?'noCredit':'scenario'});
    }
    const tax=out.rows.find(row=>row.key==='taxSaving');
    out.conditional=tax.cents>0;
    const newTax=own(edits,'taxSaving')&&tax.cents!==cents(fees.taxSaving);
    const basis=own(edits,'savingBasis')?edits.savingBasis:newTax?'':p.savingBasis;
    out.savingBasis=typeof basis==='string'?basis.trim():'';
    if(out.conditional&&!out.savingBasis)out.missing.push('savingBasis');
    function total(side){
      const rows=out.rows.filter(row=>row.side===side);
      if(rows.some(row=>row.cents===null)||side==='direct'&&out.missing.includes('savingBasis'))return null;
      return rows.reduce((sum,row)=>sum+row.cents,0);
    }
    out.directCents=total('direct');
    out.hainanCents=total('hainan');
    if(out.invalid.length){
      out.state='invalid';
      out.message='请核对'+out.invalid.map(k=>labels[k]).join('、')+'。按人民币元填写非负金额，最多两位小数。';
    }else if(out.missing.length){
      out.message='还缺'+out.missing.map(k=>labels[k]).join('、')+'，暂时无法算出两条路线的差额。';
    }else{
      const delta=out.directCents-out.hainanCents;
      out.deltaCents=delta;
      out.state=delta>0?'saving':delta<0?'extra':'even';
      out.message=delta>0?'经海南预计省 '+money(delta)+'。':delta<0?'经海南预计多花 '+money(-delta)+'。':'两条路线预计持平。';
    }
    return out;
  }
  function exportText(lead,overrides={}){
    const r=evaluate(lead,overrides);
    const source={user:'本单填写',scenario:'情景估算',noCredit:'本次不计税惠'};
    const rowLine=row=>row.label+'：'+money(row.cents)+'（'+source[row.source]+'）';
    const lines=[lead?.title||'采购项目',r.message,'同批交付范围：'+(r.scope||'待确认'),
      '只比较随路线变化的费用。两边相同的采购、加工、税费等均不重复计入。',
      '直达：'+(r.origin||'起运地待确认')+' → '+(r.destination||'交付地待确认')+'，合计 '+money(r.directCents),
      ...r.rows.filter(row=>row.side==='direct').map(rowLine),
      '经海南：'+(r.origin||'起运地待确认')+' → '+(r.via||'海南站点待确认')+' → '+(r.destination||'交付地待确认')+'，合计 '+money(r.hainanCents),
      ...r.rows.filter(row=>row.side==='hainan').map(rowLine),
      r.conditional?'税费差额成立的条件：'+(r.savingBasis||'待填写'):'本次未计入两线税惠差额，实际应纳税额仍待核定。',
      ...r.assumptions.map(s=>'情景假设：'+s)];
    return lines.join('\n');
  }
  // Reuse the quote attached to this assessment and public notice, including its draft migration.
  function read(state,id){
    if(!state||!id)return {};
    const values={...(opportunity.quoteFor(state,id).routePreview||root.VoyageData?.routeEditsFor(id))};
    remember(id,values);
    return values;
  }
  function sessionKey(id){
    const scope=root.HainanCompanion?.scope?.();
    return scope&&id?'hainan-procurement-route-v1.'+JSON.stringify([scope,id]):null;
  }
  function remember(id,values){
    const key=sessionKey(id);
    try{if(key)root.sessionStorage.setItem(key,JSON.stringify(values));}catch{}
  }
  function forConversation(id){
    const key=sessionKey(id);
    try{return key?JSON.parse(root.sessionStorage.getItem(key)||'{}'):{};}catch{return {};}
  }
  function setValue(state,id,key,value){
    if(!state||!id||!editable.has(key))return;
    const values={...read(state,id),[key]:value};
    storeEdits(state,id,values);
  }
  function reset(state,id){
    if(!state||!id)return;
    storeEdits(state,id,{});
  }
  function storeEdits(state,id,values){
    const target=root.VoyageData?.saveRouteEdits(id,values);
    if(!target||target===(state.openingDraftId||state.orderId)||opportunity.quoteFor(state,id).routePreview){
      opportunity.setQuoteValue(state,id,'routePreview',values);
    }
    remember(id,values);
  }
  const api={evaluate,money,exportText,read,setValue,reset,forConversation};
  if(typeof module==='object'&&module.exports)module.exports=api;
  root.HainanProcurementRoute=api;
})(globalThis);
