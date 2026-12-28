/* Evaluate one signed-off static publication locally. All instants include a zone.
   An offer is atomic: never splice a rate or space from another sailing, box, revision or source. */
(() => {
  'use strict';
  const cargo = Object.freeze({
    container:'集装箱', lcl:'拼箱', reefer:'冷藏货', dangerous:'危险品',
    oil:'油类',fruit:'鲜果',industrial:'工业品',food:'食品'
  });
  const units = ['20GP','40GP','40HQ','20RF','40RF'];
  const validLabel = (x,n) => typeof x==='string' && x.trim()===x && x.length>0 && x.length<=n &&
    !/[<>\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(x);
  const code = x=>typeof x==='string' && /^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$/.test(x);
  function instant(value) {
    const m=typeof value==='string' && /^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))$/.exec(value);
    if(!m)return NaN;
    const day=Date.parse(m[1]);
    return Number.isFinite(day)&&new Date(day).toISOString().slice(0,10)===m[1]?Date.parse(value):NaN;
  }
  const stamp=t=>new Date(t+28800000).toISOString().slice(0,19).replace('T',' ');
  function allow(g,line,now) {
    if(!g||g.display!==true||!validLabel(g.name,50)||!code(g.id)||!code(g.approval)||
      !Array.isArray(g.lines)||!g.lines.includes(line)||!Array.isArray(g.fields)||!g.fields.includes('voyage')||
      !(instant(g.from)<=now && now<instant(g.until))||!Number.isInteger(g.maxAgeMinutes)||
      g.maxAgeMinutes<1||g.maxAgeMinutes>10080)return false;
    if(!validLabel(g.url,300)||!/^https:\/\/[^?#\s\\]+$/i.test(g.url))return false;
    try {
      const u=new URL(g.url);
      return u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&u.hostname.includes('.');
    }catch{return false;}
  }
  function offer(r,g,now) {
    const updated=instant(r.updatedAt), end=instant(r.validUntil), etd=instant(r.etd), eta=instant(r.eta);
    const limit=Math.min(end,instant(g.until),updated+g.maxAgeMinutes*60000,etd);
    if(!(updated>=instant(g.from)&&updated<=now&&updated<limit&&etd<eta)||
       !validLabel(r.ship,60)||!units.includes(r.box)||!['open','closed','unknown'].includes(r.booking))return null;
    const cutoff=r.cutoff==null?null:instant(r.cutoff);
    if(cutoff!==null && !(cutoff<=etd))return null;
    if(now>=limit)return {expired:true};
    const closed=r.booking==='closed'||(cutoff!==null&&now>=cutoff);
    const slots=!closed&&g.fields.includes('space')&&Number.isSafeInteger(r.space)&&r.space>=0?
      r.space+' × '+r.box:'待确认';
    const rate=r.rate;
    const cost=!closed&&g.fields.includes('rate')&&rate&&Number.isSafeInteger(rate.cents)&&rate.cents>0&&rate.cents<1e12&&
      ['CNY','USD','EUR','HKD','SGD','THB'].includes(rate.currency)&&rate.box===r.box&&validLabel(rate.scope,90)?
      rate.currency+' '+Math.floor(rate.cents/100).toLocaleString('en-US')+'.'+String(rate.cents%100).padStart(2,'0')+' / '+rate.box+' · '+rate.scope:'待确认';
    return {source:g.name,url:g.url,key:r.voyage,ship:r.ship,etd,eta,updated,cutoff,closed,
      expires:limit,cargo:r.cargo,box:r.box,space:slots,price:cost,
      state:closed?'本班已截止，另询下一班':slots!=='待确认'&&r.space===0?'暂无余舱':
        r.booking==='open'&&cutoff!==null&&slots!=='待确认'?'可向承运人申请，须等确认':'接单状态待确认'};
  }
  function read(line,type='',now=Date.now(),feed=window.HainanFreightPublication) {
    const rows=[];
    if(!feed||feed.schema!==1||!Array.isArray(feed.records)||!Array.isArray(feed.grants)||
       feed.records.length>1000||feed.grants.length>100)return {rows,note:'未能载入或核实订舱资料，请直接询问承运方'};
    const approved=feed.grants.filter(g=>allow(g,line,now));
    const latest=new Map();
    let expired=false, rejected=false;
    for(const r of feed.records) {
      if(!r||r.line!==line||type&&r.cargo!==type)continue;
      const g=approved.find(x=>x.id===r.source);
      if(!g||!code(r.voyage)||typeof r.cargo!=='string'||!Object.hasOwn(cargo,r.cargo)||
          feed.grants.filter(x=>x?.id===g.id).length!==1){rejected=true;continue;}
      const id=JSON.stringify([r.source,r.voyage,r.cargo,r.box]);
      const stamp=instant(r.updatedAt);
      const prev=latest.get(id);
      // A record with no trustworthy revision time could supersede any earlier quote.
      if(prev&&(!Number.isFinite(prev.stamp)||prev.stamp>stamp))continue;
      // Ties are ambiguous, even if one report would be more favorable.
      latest.set(id,{stamp,g,r,conflict:!Number.isFinite(stamp)||prev?.stamp===stamp});
    }
    for(const v of latest.values()) {
      const entry=v.conflict?null:offer(v.r,v.g,now);
      if(!entry)rejected=true;
      else if(entry.expired)expired=true;
      else rows.push(entry);
    }
    rows.sort((a,b)=>a.etd-b.etd || b.updated-a.updated);
    const note=expired?'上次收到的船期或报价已过期，请重新询价':rejected?'资料或展示授权未通过核实，请直接询问承运方':
      approved.length?'承运方暂未提供符合条件的班次，请发函询问':'还没有可公开的最新船期。请先问承运方哪天有船、能不能接这批货';
    return {rows,note};
  }
  function describe(row) {
    return [row.ship+' · '+row.key+' · '+cargo[row.cargo]+' / '+row.box,
      '预计离港 '+stamp(row.etd)+'，预计到港 '+stamp(row.eta),
      row.cutoff===null?'截单时间待确认':'截单 '+stamp(row.cutoff),
      '余舱 '+row.space,'运价 '+row.price,
      row.source+' · 更新 '+stamp(row.updated)+' · 有效至 '+stamp(row.expires)+'（北京时间）',
      row.state+'。请另外确认截关、进场和实际交货时间。'];
  }
  window.HainanFreightMarket=Object.freeze({read,describe,cargo});
})();
