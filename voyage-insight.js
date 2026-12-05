/* Pure helpers for the journey: route preselection, exact ratios, what-if trials, the two-gate summary and report sources. */
(function (root) {
  'use strict';
  const mainlandPlaces='内地|中国内地|大陆|国内|北京|天津|上海|重庆|广州|深圳|佛山|东莞|杭州|宁波|南京|苏州|无锡|成都|武汉|长沙|青岛|济南|厦门|福州|西安|郑州|沈阳|大连|昆明|南宁|合肥|南昌|贵阳|石家庄|太原|哈尔滨|长春|广东|广西|浙江|江苏|四川|山东|福建|湖南|湖北|河南|河北|安徽|江西|云南|贵州|陕西|辽宁';
  const verbs='(?:内销到|内销至|销往|卖到|卖往|卖给|售往|销至|销到|发往|运往)';
  // The place must end the destination: "北京、迪拜", "国内外" and "北京以外" all name somewhere else too.
  const market=new RegExp(verbs+'\\s*(?:中国)?(?:'+mainlandPlaces+')(?![和与及、/外]|以外|之外)');
  // Goods moving into Hainan for processing are not a second sales route.
  const routes=new RegExp(verbs+'(?!\\s*(?:海南|海口|三亚|洋浦|儋州))','g');
  // Any second route, a change of mind or a negation leaves the choice to the person filling the order.
  const unsettled=/不(?:再|会|在|做|打算|考虑|计划)?(?:在)?(?:海南|海口|三亚|洋浦|内销|销往|卖到)|改(?:在|到|成)|另一批|转口|转运|出口|外销|境外|海外|国外|香港|澳门|台湾|岛内|或者?|还是|未定|没想好|不确定/;
  const TRIAL_LIMIT=50;

  function inferFlow(story) {
    const text=String(story ?? '').normalize('NFKC');
    return market.test(text) && !unsettled.test(text) && text.match(routes).length===1 ? 'mainland' : '';
  }

  // Amounts are compared in whole cents so a ratio is never rounded before the 30% test.
  function cents(value) {
    const text=String(value ?? '').trim();
    if(!/^\d{1,13}(?:\.\d{1,2})?$/.test(text))return null;
    const [whole,frac='']=text.split('.');
    return BigInt(whole)*100n+BigInt(frac.padEnd(2,'0'));
  }
  function ratio(sale,material) {
    const basisPoints=(sale-material)*1000000n/material;   // truncated, four decimals of a percentage
    const negative=basisPoints<0n, digits=(negative?-basisPoints:basisPoints).toString().padStart(5,'0');
    return (negative?'-':'')+digits.slice(0,-4)+'.'+digits.slice(-4)+'%';
  }
  // Pass the engine's own ratio as `expected` when the totals come from the page: if the order was priced
  // from other figures, showing a second, different percentage would mislead.
  function preciseRate(sale,material,expected) {
    const s=cents(sale), m=cents(material);
    if(s===null || m===null || m===0n)return '';
    const text=ratio(s,m);
    if(expected===undefined)return text;
    // Compare as whole ten-thousandths of a percent: the text is truncated, so the engine's ratio must truncate to it.
    const wanted=Number(expected), nudge=wanted<0?-1e-7:1e-7;
    return Number.isFinite(wanted) && expected!==null && Math.trunc(wanted*10000+nudge)===Math.round(parseFloat(text)*10000) ? text : '';
  }

  // A trial moves the sale price or the counted materials by whole percentage points. The order itself is untouched.
  function whatIf(base,salePct,materialPct) {
    const s=cents(base?.sale), m=cents(base?.material);
    const inRange=n=>Number.isInteger(n) && Math.abs(n)<=TRIAL_LIMIT;
    if(s===null || m===null || m===0n || !inRange(salePct) || !inRange(materialPct))return null;
    const sale=s*BigInt(100+salePct)/100n, material=m*BigInt(100+materialPct)/100n;
    if(material===0n)return null;
    return {sale:Number(sale)/100,material:Number(material)/100,rate:ratio(sale,material),pass:sale*10n>=material*13n};
  }

  // The ratio and the remaining conditions are separate tests; passing one says nothing about the other.
  function gates(calc,checks) {
    const known=Number.isFinite(calc?.rate) && typeof calc.pass==='boolean';
    const shown=calc?.precise || (known?calc.rate+'%':'');
    const ratioGate=!known ? {state:'wait',text:'还算不出，先补齐并核对金额'}
      : {state:calc.pass?'ok':'no',text:shown+(calc.pass?'，达到 30%':'，未达到 30%')};
    const all=Array.isArray(checks)?checks:[];
    const failed=all.filter(x=>x?.fail).length, waiting=all.filter(x=>x?.unknown&&!x.fail).length, met=all.length-failed-waiting;
    const pieces=[met+' 项已按自述符合'];
    if(waiting)pieces.push(waiting+' 项待核');
    if(failed)pieces.push(failed+' 项不符');
    const terms={state:failed?'no':waiting||!all.length?'wait':'ok',text:all.length?all.length+' 项中 '+pieces.join('，'):'尚未核对'};
    return {ratio:ratioGate,terms};
  }

  // Regulations and official catalogues support a conclusion. Press items only explain where a lead came from.
  function classifySources(refs) {
    const official=[],leads=[],seen=new Set();
    for(const ref of Array.isArray(refs)?refs:[]){
      let url;
      try{url=new URL(ref?.url);}catch{continue;}
      if(url.protocol!=='https:' && url.protocol!=='http:')continue;
      const title=String(ref.title||url.hostname);
      const notice=/(\d{4})\s*年第\s*(\d+)\s*号/.exec(title.normalize('NFKC'));
      const press=/\/(?:xinwen|news|xwzx|mtbd)\//i.test(url.pathname) || /[!！?？“”]/.test(title);
      const group=url.hostname.endsWith('.gov.cn') && !press ? official : leads;
      // One notice is listed once per issuing body. A report that cites the number never stands in for the notice.
      const issuer=notice?title.normalize('NFKC').slice(0,notice.index).replace(/公告|\s/g,''):'';
      const key=notice && group===official?'notice:'+issuer+':'+notice[1]+'-'+notice[2]:url.href;
      if(seen.has(key))continue;
      seen.add(key);
      group.push({title,url:url.href});
    }
    return {official,leads};
  }

  function shortRef(orderId) {
    const head=String(orderId ?? '').replace(/[^0-9a-z]/gi,'').slice(0,8).toUpperCase();
    return 'HN-'+(head||'草稿');
  }

  const api={inferFlow,preciseRate,whatIf,gates,classifySources,shortRef,TRIAL_LIMIT};
  if (typeof module==='object' && module.exports) module.exports=api;
  root.HainanVoyageInsight=api;
})(typeof globalThis==='object'?globalThis:this);
