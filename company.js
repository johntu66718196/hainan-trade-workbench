/* Public company research. Orders are read only and only the explicit public fields leave the browser. */
(function (root) {
  'use strict';
  function escaped(value) {
    return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }
  function publicRequest(company, question) {
    return {subject:'company', company:company.trim(), question:question.trim()};
  }
  // Only this public name is sent to the search service. Conversation and order details stay in the tab.
  function publicName(value) {
    const name=String(value||'').trim();
    if(!/^[\p{L}\p{N}（）()·&.－ -]{2,90}$/u.test(name)||!/\p{L}/u.test(name))return '';
    if(/合同(?:号|编号)|项目(?:代号|编号)|客户(?:是|叫|名称|全称)|供应商(?:是|叫)|联系方式|私人|未公开|报价|单价|货款|身份证|账号|电话|\d{7,}|(?:\d|[一二两三四五六七八九十百千万亿])(?:百|千|万|亿)?元/u.test(name))return '';
    return name;
  }
  const businessSuffix=/(?:公司|集团|合作社|合伙企业|工厂|制造厂|制药厂|研究院|研究所|Co\.? Ltd\.?|Limited|Inc\.?|GmbH|Corporation)$/i;
  const relativeCompany=/(?:这家|那家|该|这间|这个|上一家|当前|填写的|刚才(?:提到|填|说)的)(?:生产|加工)?(?:企业|公司|厂家|工厂)|(?:这个|那个)牌子|(?:之前|刚才|先前|上面|填的)(?:查过|查的|提到的)?(?:那|这)家|这(?:票|批)货的生产(?:企业|厂家)/;
  const publicTopic=/(?:工商(?:登记|信息|资料)?|登记全称|注册(?:地址|地点|地|资本)|统一社会信用代码|(?:企业|公司)(?:的)?(?:全称|介绍|简介|情况|资料|信息|背景|官网|地址)|官网|经营范围|主营(?:业务|产品)?|做什么的|生产什么|有哪些产品|在哪(?:里|儿)注册|公开资料|公开信息)/;
  const businessNoun=/企业|公司|厂家|工厂/;
  const fieldTerms=/^(?:(?:这|那|该|本|我们|我的|页面上|刚才|上面|前面|另一|一)(?:一?家|个|间|填的|提到的|说的)?|生产|制造|加工|实际|登记)*(?:企业|公司|主体|厂家|工厂|名称|名字|资料|信息|它|它们|哪家|一家)?$/;
  const outsideLookup=/注册证|药监|药品注册|医疗器械注册|质量抽查|抽检|免(?:关)?税|享惠|税率|税则|监管条件|监管要求|怎么填|如何填|哪一栏|练习|那道题|案例里|假设/;
  const queryVerb=/(?:查询|查找|查看|查(?:一下|一查|查|下)?|找(?:一下|一找|找|下)?|搜索|搜(?:一下|一搜|搜|下)?|核实(?:一下)?|了解(?:一下)?|介绍(?:一下|下)?|看看|看一下)/;
  function matchesPlace(candidate,place) {
    const short=place.replace(/(?:特别行政区|自治区|自治州|省|市|县|区)$/,'');
    if(short.length<2)return false;
    if(String(candidate.region||'').includes(short))return true;
    if(!candidate.name.startsWith(short))return false;
    // A name alone supports a location only when its prefix is recognisably geographical.
    return /^(?:省|市|区|县|自治区|特别行政区)/.test(candidate.name.slice(short.length))||
      /^(?:北京|天津|上海|重庆|河北|山西|辽宁|吉林|黑龙江|江苏|浙江|安徽|福建|江西|山东|河南|湖北|湖南|广东|海南|四川|贵州|云南|陕西|甘肃|青海|台湾|内蒙古|广西|西藏|宁夏|新疆|香港|澳门)$/.test(short);
  }
  function lookupIntent(question,fieldValue,prior,companyStep=false,companyFocused=false) {
    const q=String(question||'').trim().replace(/[。！!？?]+$/,'').replace(/(?:吗|呢|吧|么)$/,'').trim();
    const field=publicName(fieldValue);
    const last=prior?.companyLookup;
    const named=name=>({name,field});
    if(!q||outsideLookup.test(q)||/(?:别|不要|不必|不用|不想|先不).{0,12}(?:查|搜|找)/.test(q))return null;
    if(/(?:供应商|供货商|供货方)/.test(q)&&/(?:查|核实|核对|确认)/.test(q)&&/生产(?:企业|厂家|主体|商)|制造商|工厂/.test(q)){
      return {...named(companyStep?field:''),roleCheck:true};
    }
    if(companyStep&&field&&q===field)return named(field);
    if(/(?:改查|换查|再查|查查|另查|换成?|查)(?:别的|另一家|其他|一家)(?:企业|公司|厂家)?$/.test(q))return named('');
    const retry=/^(?:你|可以|能否|能不能|请|麻烦|帮我|再|重新|上网|联网|在线|去)*(?:查|搜|找|再查(?:一遍|一次|一下|查)?|查一下|搜一下|继续查|再试一次|重试)$/;
    const current=field===(last?.field||'')&&last?.name?publicName(last.name):field;
    if(retry.test(q)&&(last||companyStep))return named(current||'');
    const options=field===(last?.field||'')&&Array.isArray(last?.candidates)?last.candidates:[];
    if(options.length){
      const ordinal=q.match(/^(?:选|我要查|我指的是|是)?第([一二三四五1-5])(?:个|家|条)(?:候选|公司|企业)?$/)?.[1];
      const index=ordinal?Math.max('一二三四五'.indexOf(ordinal),'12345'.indexOf(ordinal)):-1;
      if(index>=0)return options[index]?named(options[index].name):{...named(''),candidates:options};
      const exact=options.find(c=>c.name===q);
      if(exact)return named(exact.name);
      const specified=q.match(/^(?:我指的是|我说的是|我要查|帮我查|继续查|查一下|查查|查|选|是)?([\p{L}]{2,18}?)(?:的)?(?:那家|这家)(?:企业|公司|工厂)?$/u)?.[1];
      const shortReply=q.match(/^(?:我指的是|我说的是|是)?([\p{L}]{2,12}?)(?:的)?$/u)?.[1];
      const place=specified||shortReply;
      if(place&&!queryVerb.test(place)){
        const matches=options.filter(c=>matchesPlace(c,place));
        if(matches.length===1)return named(matches[0].name);
        if(matches.length>1)return {...named(''),candidates:matches};
        if(specified||/^(?:我指的是|我说的是)/.test(q)&&!businessSuffix.test(place))return {...named(''),candidates:options};
      }
    }
    const verb=q.match(queryVerb);
    const quoted=q.match(/[“「『"]([^”」』"]{2,90})[”」』"]/);
    const change=q.match(/^(?:我(?:指|说|要查)的是|是这家|换成|改查|再查(?:一下)?|那就查)[：:，, ]*(.+)$/);
    const raw=(quoted?.[1]||change?.[1]||(verb?q.slice(verb.index+verb[0].length):q)).split(/[，,。；;？?]/,1)[0].trim();
    const topicSuffix=/(?:这家(?:公司|企业|厂家)|这间公司)?(?:的)?(?:公开资料|公开信息|(?:公司|企业)(?:资料|信息|介绍|背景|简介)|工商(?:登记|信息|资料)|基本信息|相关资料|背景资料|资料|信息|介绍|简介|情况|官网|经营范围|主营业务|注册资本|注册地址|是做什么的|的全称|在哪里注册)$/;
    const term=quoted?raw:raw.replace(topicSuffix,'').replace(/的$/,'').trim();
    const candidate=publicName(term);
    const isName=Boolean(candidate)&&!fieldTerms.test(candidate)&&!relativeCompany.test(candidate)&&
      !/[的我你您么]/.test(candidate)&&!/^(?:哪|该|此|这|那|另|一家|想|怎|为什|是否|能不能|填|查|找|搜|请|网站|上网|联网|网上)/.test(candidate);
    const nameRequested=verb||publicTopic.test(q)||last&&change||term!==raw&&candidate===field;
    if(isName&&nameRequested&&(candidate===field||businessSuffix.test(candidate)||quoted||
         Boolean(change&&last)||Boolean(verb&&(term!==raw||companyFocused&&q.endsWith(term)&&term.length<=45))))return named(candidate);
    if(last?.awaitName&&!options.length&&isName&&!verb&&term===raw&&q===raw&&!/[如何怎么为啥什么]/.test(q))return named(candidate);
    const isRelative=relativeCompany.test(q)||/^(?:它|他们|他家|这家|那家|这家公司)/.test(q);
    const requestsBusiness=verb&&businessNoun.test(q.slice(verb.index+verb[0].length));
    if(requestsBusiness&&term&&!candidate&&!isRelative)return named('');
    if(verb&&isRelative||requestsBusiness&&fieldTerms.test(term)||
       publicTopic.test(q)&&(isRelative||last||companyStep)){
      return named(current||'');
    }
    return null;
  }
  async function askPublicCompany(lookup,signal) {
    if(!lookup.name){
      const choices=lookup.candidates?.map(c=>c.name+(c.region?'（'+c.region+'）':'')).join('、');
      const nameHint=lookup.roleCheck?'供应商和实际生产方可能是两家公司。把供货方的公开名称告诉我，我先帮你查登记资料。':'你想查哪家公司？告诉我企业全称或平时用的简称就行。';
      return {answer:choices?'仅凭这个说法还分不清是哪家。刚才找到的是'+choices+'。你想继续查哪家？':nameHint,source:'企业查询',companyLookup:{...lookup,awaitName:true}};
    }
    try {
      const response=await fetch('api/inquire',{method:'POST',credentials:'same-origin',signal,
        headers:{'Content-Type':'application/json'},body:JSON.stringify({subject:'company',company:lookup.name})});
      const result=await response.json();
      if(!response.ok||result.ok!==true||!result.answer){
        const detail=response.status===429?'查询请求较多，请稍等片刻再试。':'公开查询服务暂时没能返回资料。可以稍后对我说“再查一次”。';
        return {answer:'我查的是“'+lookup.name+'”。'+detail,source:'企业查询',companyLookup:lookup};
      }
      const candidates=(Array.isArray(result.candidates)?result.candidates:[]).slice(0,8)
        .filter(c=>publicName(c?.name)).map(c=>({name:c.name,region:String(c.region||'').slice(0,90)}));
      const scope=lookup.roleCheck?'供应商和实际生产方可能是两家公司。登记地址能核对主体；要确认这批货是谁在海南加工，还得对生产记录或出厂单。\n\n':'';
      return {answer:scope+result.answer,source:result.mode==='offline'?'企业查询':'企业公开资料',links:Array.isArray(result.sources)?result.sources:[],companyLookup:{...lookup,candidates}};
    }catch(error){
      if(signal?.aborted)throw error;
      return {answer:'查询“'+lookup.name+'”时没连上服务。稍后说“再查一次”，我会接着查。',source:'企业查询',companyLookup:lookup};
    }
  }
  function safeLink(raw) {
    try {
      const url = new URL(raw);
      return ['https:','http:'].includes(url.protocol) ? url.href : '';
    } catch { return ''; }
  }
  function resultHtml(result) {
    const mode = {live:'查到的企业公开资料',partial:'部分信息仍待核实',offline:'在线查询暂不可用'}[result.mode] || '在线查询未完成';
    const trace = result.trace || {};
    const sources = (result.sources || []).map(item => {
      const url = safeLink(item.url);
      const title = url ? '<a target="_blank" rel="noopener noreferrer" href="'+escaped(url)+'">'+escaped(item.title)+'</a>' : escaped(item.title);
      return '<li>'+title+' · '+escaped(item.level)+'<div class="hint">'+escaped(item.detail)+'</div></li>';
    }).join('');
    const stamp = result.checkedAt ? ' · '+escaped(result.checkedAt) : '';
    const questions = (result.questions || []).map(escaped);
    return '<h3>'+mode+'</h3><p style="white-space:pre-line">'+escaped(result.answer)+'</p>'+
      '<p class="hint">读取 '+Number(trace.bodiesRead || 0)+' 篇正文，获得 '+Number(trace.citations || 0)+' 条原文记录'+stamp+'</p>'+
      (sources?'<ol>'+sources+'</ol>':'')+(questions.length?'<p>下一步可核对</p><ul><li>'+questions.join('</li><li>')+'</li></ul>':'');
  }
  function mount(surface, order) {
    if (!surface) return;
    surface.classList.add('panel');
    surface.innerHTML='<h2>企业公开资料核验</h2><form data-company-form><div class="formgrid">'+
      '<label class="field"><span>要查的企业</span><input name="company" minlength="2" maxlength="90" required placeholder="输入企业全称或常用简称"></label>'+
      '<label class="field"><span>想核实什么？</span><input name="question" maxlength="300" placeholder="例如，该公司有哪些公开的海南产业项目？"></label></div>'+
      '<p class="hint">点击查询会向在线查询服务发送上面两项公开信息。请勿输入私人报价、合同号、个人信息或未公开资料。</p>'+
      '<div class="flow-actions"><button type="submit" class="btn primary">查询企业公开资料</button></div></form>'+
      '<div data-company-result aria-live="polite"><p class="hint">在线查询尚未发起。可核对主体、产业项目和备案的公开记录。企业资格和本单回执需要分别核对。</p></div>';
    const form = surface.querySelector('form');
    const result = surface.querySelector('[data-company-result]');
    const button = form.querySelector('button');
    form.elements.company.value=typeof order?.company==='string'?order.company.slice(0,90):'';
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (button.disabled) return;
      const body = publicRequest(form.elements.company.value,form.elements.question.value);
      if (body.company.length<2) {result.textContent='请输入企业全称或常用简称。';return;}
      button.disabled=true;result.textContent='正在核对公开主体名称、产业项目和备案依据…';
      try {
        const response=await fetch('api/inquire', {method:'POST',credentials:'same-origin',
          headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
        const data=await response.json();
        if(!response.ok || !data.ok) throw Object.assign(new Error(data.error || '服务暂时没有返回结果。'),{status:response.status,started:data.started});
        result.innerHTML=resultHtml(data);
      } catch(err) {
        const detail=err instanceof SyntaxError?'服务暂时无法返回可读取的结果，请稍后重试。':err instanceof TypeError?'无法连接查询服务，请检查网络后重试。':([401,403].includes(err.status)?'查询请求未获处理，请稍后重试。':err.message);
        result.textContent=(err.status===400||err.started===false?'在线查询未发起。':'在线查询未完成。')+(detail || '请稍后重试。');
      } finally {button.disabled=false;}
    });
  }
  root.HainanCompany={mount,publicRequest,resultHtml,lookupIntent,askPublicCompany};
  if(typeof module==='object' && module.exports)module.exports=root.HainanCompany;
})(globalThis);
