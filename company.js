/* Public company research. Orders are read only and only the explicit public fields leave the browser. */
(function (root) {
  'use strict';
  function escaped(value) {
    return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }
  function publicRequest(company, question) {
    return {subject:'company', company:company.trim(), question:question.trim()};
  }
  function safeLink(raw) {
    try {
      const url = new URL(raw);
      return ['https:','http:'].includes(url.protocol) ? url.href : '';
    } catch { return ''; }
  }
  function resultHtml(result) {
    const mode = {live:'已读取实名官方摘录',partial:'查询未完成 · 未取得可核对的实名引文',offline:'在线查询未发起 · 本地参考'}[result.mode] || '在线查询未完成';
    const trace = result.trace || {};
    const sources = (result.sources || []).map(item => {
      const url = safeLink(item.url);
      const title = url ? '<a target="_blank" rel="noopener noreferrer" href="'+escaped(url)+'">'+escaped(item.title)+'</a>' : escaped(item.title);
      return '<li>'+title+' · '+escaped(item.level)+'<div class="hint">'+escaped(item.detail)+'</div></li>';
    }).join('');
    const stamp = result.checkedAt ? ' · '+escaped(result.checkedAt) : '';
    const questions = (result.questions || []).map(escaped);
    return '<h3>'+mode+'</h3><p style="white-space:pre-line">'+escaped(result.answer)+'</p>'+
      '<p class="hint">读取 '+Number(trace.bodiesRead || 0)+' 篇正文，获得 '+Number(trace.citations || 0)+' 条实名摘录'+stamp+'</p>'+
      (sources?'<ol>'+sources+'</ol>':'')+(questions.length?'<p>下一步可核对</p><ul><li>'+questions.join('</li><li>')+'</li></ul>':'');
  }
  function mount(surface, order) {
    if (!surface) return;
    surface.classList.add('panel');
    surface.innerHTML='<h2>企业公开资料核验</h2><form data-company-form><div class="formgrid">'+
      '<label class="field"><span>企业登记全称</span><input name="company" minlength="4" maxlength="90" required placeholder="输入营业执照上的企业全称"></label>'+
      '<label class="field"><span>想核实什么？</span><input name="question" maxlength="300" placeholder="例如，该公司有哪些公开的海南产业项目？"></label></div>'+
      '<p class="hint">点击查询会向 DeepSeek 发送上面两项公开信息。请勿输入私人报价、合同号、个人信息或未公开资料。</p>'+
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
      if (body.company.length<4) {result.textContent='在线查询未发起。请输入登记全称，至少四个字符。';return;}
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
  root.HainanCompany={mount,publicRequest,resultHtml};
  if(typeof module==='object' && module.exports)module.exports=root.HainanCompany;
})(globalThis);
