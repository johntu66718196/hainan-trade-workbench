// Route every page through the selected input code. Names alone can describe several tariff lines.
(() => {
  'use strict';
  const table=window.OpportunityRates, catalog=window.HainanTariffList;
  if(!table||!catalog)return;
  const {groups,rows}=catalog;
  const priority=window.HainanPriority||{};
  const saved=new Map();
  const featured=['08011200','21011100','18031000','03021410','71011019'];
  const articles=window.HainanProducts||[];
  const beef=new Set(['02011000','02012000','02013000','02021000','02022000','02023000']);
  const compact=s=>s.toLowerCase().replace(/\s+/g,'');
  const publicCode=code=>typeof code==='string' && /^[0-9]{8}$/.test(code)&&Object.hasOwn(rows,code)&&table.rows[code]?.[0]>=10;
  function item(code){
    if(!publicCode(code))return null;
    if(saved.has(code))return saved.get(code);
    const [group,path,freight]=rows[code], topic=priority[code];
    const [mfn,,temp]=table.rows[code];
    const exact=articles.find(p=>p.hs===code);
    const tree=path.split(' › ');
    const leaf=tree.at(-1);
    // The final tariff label is often just “其他”. Always keep the full hierarchy available.
    const raw=topic?.name||exact?.input||(leaf.length<5?tree.slice(-2).join(' › '):leaf);
    const name=raw.length<=36?raw:raw.slice(0,16)+'…'+raw.slice(-14);
    const onlyReview=group==='review';
    const guard=onlyReview?'这个税号先核实准入、许可证和用途。本页暂不提供加工、报价或投资建议。':
      beef.has(code)?'先核实进口牛肉保障措施、原产地和配额。以往案例不能直接套用。':
      temp!==undefined?'这里另列暂定税率 '+temp+'%。请先核对适用范围、日期和原产地。':
      '先向报关人员核对原产地、协定和暂定税率，再用原方案实际交的关税算账。';
    const p={id:'hs-'+code,byCode:true,hs:code,name,group,path,freight,topic,exact,onlyReview,guard,
      blocked:beef.has(code),mfn,temp,input:topic?.name||exact?.input||path,output:topic?.make||'待确定的成品',
      process:topic?.make||'',buyer:topic?'可先问'+topic.buyer+'。请他们确认规格、首批试单量和可接受的到仓价。':'先向意向客户确认成品规格、试单量和到仓价，再选择加工工艺。',
      sourcing:topic?.check||'先索取规格书、原产地证明和同批样品，按同一交货条件比较供应商报价。',
      landing:topic?'建议先试做。'+topic.check:'本项还没有核实具体加工方案。先核对规格、工厂许可、试产损耗和买方需求。',
      terms:compact([path,name,topic?.make||'',topic?.buyer||''].join('|'))};
    saved.set(code,p);
    return p;
  }
  const score=k=>featured.includes(k)?featured.indexOf(k):priority[k]?10:rows[k][0]==='review'?40:20;
  const codes=Object.keys(rows).filter(publicCode).sort((a,b)=>score(a)-score(b)||a.localeCompare(b));
  function find({query='',group='',band='',picks=false}={}){
    const term=compact(query);
    return codes.filter(k=>{
      if(group && rows[k][0]!==group || picks && !priority[k])return false;
      const rate=table.rows[k][0];
      if(band==='above'&&rate<=10 || band==='exact'&&rate!==10 ||band==='15'&&rate<15||band==='20'&&rate<20)return false;
      return !term||(/^\d+$/.test(term)?k.startsWith(term):item(k).terms.includes(term));
    });
  }
  function csv(list){
    const quote=v=>'"'+String(v??'').replaceAll('"','""')+'"';
    const header=['税号','行业','税则品名层级','2026最惠国税率(%)','已核暂定税率(%)','税则页','筛选说明','试做方向','潜在买方类型','先核实什么','官方税则'];
    const content=list.map(k=>{
      const p=item(k);
      return ['HS '+k,groups[p.group][0],p.path,p.mfn,p.temp??'未收录',table.rows[k][1],p.guard,
        p.topic?.make,p.topic?.buyer,p.topic?.check,table.annual+'#page='+table.rows[k][1]];
    });
    return '\ufeff'+[header,...content].map(row=>row.map(quote).join(',')).join('\r\n');
  }
  // Store the last public selection per tab. Never serialize a free-text search, draft or cost field.
  const key='hainan.tariffFilter.2026';
  function remember(code,view){
    if(!publicCode(code))return;
    const query=/^\d{8}$/.test(view.query)&&view.query===code?code:'';
    const record={code,query,group:view.group,band:view.band,picks:view.picks};
    try{sessionStorage.setItem(key,JSON.stringify(record));}catch{/* Direct links still work without storage. */}
  }
  function recall(code){
    try{
      const v=JSON.parse(sessionStorage.getItem(key));
      if(publicCode(code)&&v?.code===code&&(!v.query||v.query===code)&&
        (!v.group||Object.hasOwn(groups,v.group))&&['','above','exact','15','20'].includes(v.band)&&
        typeof v.picks==='boolean'&&find(v).includes(code))return v;
    }catch{/* Ignore unreadable local preferences. */}
    return null;
  }
  // Exact public codes and distinct catalogue titles override a generic product word.
  function mentioned(text){
    const numbers=(text.match(/\d+/g)||[]).filter(n=>n.length===8||n.length===10);
    if(numbers.length)return [...new Set(numbers.map(n=>n.slice(0,8)))];
    const keys=Object.keys(priority).filter(k=>text.includes(priority[k].name));
    for(const p of articles){
      if(text.includes(p.input)||p.aliases?.some(term=>text.includes(term)))keys.push(p.hs);
    }
    return [...new Set(keys)];
  }
  window.HainanDiscovery={groups,codes,item,find,csv,remember,recall,mentioned};
})();
