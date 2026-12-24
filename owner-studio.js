/* Owner controls live inside the shared assistant and only mount on the explicit studio link. */
(() => {
  'use strict';
  const explicit = new URLSearchParams(location.search).get('studio') === '1';
  const fragment=new URLSearchParams(location.hash.slice(1));
  let ticket=fragment.has('owner-ticket')?fragment.get('owner-ticket'):null;
  const arriving=ticket!==null;
  if(arriving){
    fragment.delete('owner-ticket');
    const address=new URL(location.href);address.hash=fragment.toString();
    history.replaceState(history.state,'',address);
  }
  const manualLogin=explicit&&!arriving;
  const items = new Map(), turnItems = new Map();
  const clarifications = new Map(), scopeQuestions = new Map(), inventories = new Set();
  let active = false, area, listArea, hint, sessionEpoch = 0, exportReview, renderPriority;
  let guidanceReview,renderGuidance,inventoryRead=0;
  const reviewIds=new Map();
  const exportTarget=exercise=>exercise?.kind==='export_hint'&&exercise.version===1&&
    ['export_scope','export_received'].includes(exercise.target);
  // 预览只认已复核的两份原文及位置，不从起草理由或回执拼装动作。
  const guides={
    funding_cash:{field:'funds',where:'垫资页',button:'回到手头资金',evidenceId:'CASH-01',
      title:'手头的钱已经含首款，怎么填？',explanation:'手头资金填现在能用的合计。若其中已含首款，看‘不另加首款’这一行，避免算两次。',
      evidenceReason:'虚构双屏核对中，首款是否另计会让周转结论从有余转为不足。不能据此推断真实用户频次。'},
    exchange_fixed:{field:'fixed',where:'换汇页填已确定金额这一步',button:'回到已确定的外币金额',evidenceId:'FX-01',
      title:'这笔已到账的外币算确定了吗？',explanation:'只有已换汇或已确定折算额的部分才填在这里。只是到账，汇率还没确定，就留在未定部分。',
      evidenceReason:'虚构分批折算复核中，已收未换与已换会得到不同的目标毛利结论。不能当作实际收款记录。'}
  };
  const guideItem=row=>row?.kind==='trade_guide'||row?.exercise?.kind==='trade_guide'||
    (typeof row?.exercise?.target==='string'&&Object.hasOwn(guides,row.exercise.target));
  function approvedGuide(row){
    const e=row?.exercise;
    if(row?.kind!=='trade_guide'||e?.kind!=='trade_guide'||typeof e.target!=='string'||!Object.hasOwn(guides,e.target)||
      typeof row.id!=='string'||!/^[-a-zA-Z0-9_]{1,128}$/.test(row.id)||!Number.isSafeInteger(row.revision)||row.revision<1||
      typeof row.status!=='string'||!Object.hasOwn(statuses,row.status)||row.validation?.ok!==true)return false;
    const guide=guides[e.target];
    return Object.keys(e).length===8&&e.version===1&&Array.isArray(e.fields)&&e.fields.length===1&&e.fields[0]===guide.field&&
      ['title','explanation','evidenceId','evidenceReason'].every(key=>e[key]===guide[key]);
  }
  const guideCount=data=>data?.total===2&&Number.isInteger(data.remaining)&&data.remaining>=0&&data.remaining<=2;
  function validReview(data,catalog){
    if(!Array.isArray(data.items)||(data.catalog||'main')!==catalog)return false;
    if(catalog!=='guidance')return data.items.length<=3&&data.items.every(row=>row&&!guideItem(row)&&(row.kind==='export_hint')===(catalog==='export'));
    if(!guideCount(data)||typeof data.reason!=='string'||!data.reason.trim()||[...data.reason].length>96)return false;
    if(data.mode==='hold'||data.mode==='complete')return !data.items.length&&(data.mode==='hold'||data.remaining===0);
    return data.mode==='harness'&&data.items.length<=1&&data.items.length+data.remaining<=2&&data.items.every(approvedGuide);
  }
  const privateDetails=/客户名称|客户全称|银行账号|信用代码|身份证|有限公司|我们公司|实际报价|客户底价|[\w.+-]+@[\w.-]+|1[3-9]\d{9}/u;
  // A numeral with currency, magnitude, or a word boundary is an amount; the 一 in 统一 is not.
  const amountNearPrice = /(?:采购单价|采购价|成本|成交价|底价|运费|单价|售价|货款|报价)[^。！？!\n]{0,8}(?:[\d０-９]|[零〇一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟]{2,}|(?:为|是|约|[:：=])?\s*[零〇一二两三四五六七八九十壹贰叁肆伍陆柒捌玖拾](?=\s*(?:元|圆|块|角|分|美元|美金|欧元|人民币|[，。！？!?；;]|$)))/u;
  const sensitive = /[\w.+-]+@[\w.-]+|1[3-9]\d{9}|(?:客户|供应商)(?:全称|名称)|合同价|身份证|银行账号|信用代码|有限公司|[¥￥$]\s*\d|\d[\d,.]*\s*(?:万元|人民币|美元|元)(?!素)|[一二三四五六七八九十百千万亿]+\s*(?:万元|元钱)/u;
  const checklist=item=>item?.kind==='workflow_checklist'||item?.exercise?.kind==='workflow_checklist';
  const statuses = {draft:'草稿',published:'已发布',withdrawn:'已撤回'};
  const statusName = status => statuses[status] || '待更新';
  const el = (tag, text, cls) => {
    const node=document.createElement(tag);
    if (text) node.textContent=text;
    if (cls) node.className=cls;
    return node;
  };
  const button=(text, action)=>{const b=el('button',text);b.type='button';b.addEventListener('click',action);return b;};
  function message(text){if(hint)hint.textContent=text;}
  async function request(path, packet, signal){
    const response=await fetch('api/'+path,{method:packet?'POST':'GET',credentials:'same-origin',
      cache:'no-store',headers:packet?{'Content-Type':'application/json'}:{},body:packet?JSON.stringify(packet):undefined,signal});
    const data=await response.json();
    if(!response.ok||!data.ok)throw Object.assign(new Error(data.error||'暂时未能完成操作。'),{status:response.status});
    return data;
  }
  function updateItem(raw){
    if(!raw||typeof raw.id!=='string'||!raw.exercise||!Object.hasOwn(statuses,raw.status))return null;
    if(guideItem(raw)&&(!guidanceReview||!approvedGuide(raw)))return null;
    const saved=items.get(raw.id);
    if(saved&&(guideItem(saved)||guideItem(raw))){
      if(saved.kind!==raw.kind||saved.exercise.target!==raw.exercise.target)return null;
      // 同号重试可能晚于撤回。旧单据的题目和状态不能被回执改回去。
      if(raw.revision<=saved.revision||saved.status==='withdrawn'||raw.status==='draft')return saved;
    }
    if(!saved||Number(raw.revision)>=Number(saved.revision))items.set(raw.id,raw);
    return items.get(raw.id);
  }
  function clearSession(){
    reviewIds.clear();
    exportReview=renderPriority=null;
    guidanceReview=renderGuidance=null;
    sessionEpoch++;active=false;items.clear();turnItems.clear();clarifications.clear();scopeQuestions.clear();inventories.clear();renderHeader();
    document.querySelectorAll('[data-studio-preview]').forEach(n=>n.remove());
    window.HainanCompanion?.refresh();
  }
  async function fetchInventory(){
    const epoch=sessionEpoch,read=++inventoryRead;
    const before=new Map(items);
    const result=await request('owner/studio');
    if(epoch!==sessionEpoch||read!==inventoryRead)return;
    const previous=guidanceReview;
    guidanceReview=guideCount(result.guidanceReview)?result.guidanceReview:null;
    if(!guidanceReview)reviewIds.delete('guidance');
    const inventory=Array.isArray(result.items)?result.items.filter(item=>item&&(!guideItem(item)||guidanceReview&&approvedGuide(item))):[];
    const current=new Set(inventory.map(i=>i.id));
    for(const [id,old] of before)if(!current.has(id)&&items.get(id)===old)items.delete(id);
    inventory.forEach(updateItem);
    exportReview=result.exportReview;
    renderPriority?.();
    renderGuidance?.();
    if(previous&&!guidanceReview)renderUpdates();
    active=true;
  }
  function recover(error){
    if(error.status===401){clearSession();message('站长会话已到期，请重新登录。');}
    else message(error.status===409?'这份内容刚被更新，请按最新版本操作。':'操作暂未完成，请重试。');
  }
  async function review(control,result,catalog='main'){
    if(!active||control.disabled)return;
    const guidance=catalog==='guidance';
    if(guidance&&(!guidanceReview||control.hidden||control.isConnected===false))return;
    const epoch=sessionEpoch;
    if(!reviewIds.has(catalog))reviewIds.set(catalog,crypto.randomUUID());
    const packet={requestId:reviewIds.get(catalog)};
    if(catalog!=='main')packet.catalog=catalog;
    control.disabled=true;
    result.textContent=guidance?'正在核对两项引导的依据…':'正在核对各页已有内容和可用依据…';
    try{
      const data=await request('owner/improve',packet);
      if(epoch!==sessionEpoch||!active||reviewIds.get(catalog)!==packet.requestId)return;
      if(!validReview(data,catalog))throw Error('范围不符');
      reviewIds.delete(catalog);
      const reviewed=data.items.map(updateItem).filter(Boolean);
      renderUpdates();
      listArea.hidden=false;
      renderList();
      const summary=data.mode==='harness'&&reviewed.length?'助手已选出本轮优先项。':'';
      const count=reviewed.filter(item=>item.status==='draft').length;
      if(guidance){
        const note=count?'本轮起草了一条引导。':reviewed.length?'这条引导已处理，请查看最新状态。':
          data.mode==='complete'?'两项引导都已有记录。':'本轮暂缓起草。';
        result.textContent=note+data.reason;
        control.textContent='再次检查引导';
        guidanceReview={total:2,remaining:data.remaining};
        renderGuidance?.();
      }else{
        result.textContent=summary+data.reason+' 已检查 '+data.total+' 项，本轮有 '+count+' 份待审草稿，还有 '+data.remaining+' 项没有记录。';
        control.textContent=catalog==='export'?'再次检查出口步骤':'再次检查';
      }
      if(reviewed.length){
        const first=listArea.querySelector('[data-studio-preview="'+reviewed[0].id+'"]');
        if(first)first.closest('details').open=true;
      }
      if(catalog==='export'){
        exportReview={remaining:data.remaining};
        renderPriority?.();
        try{await fetchInventory();}
        catch(error){if(epoch===sessionEpoch)recover(error);}
      }
    }catch(error){
      if(epoch!==sessionEpoch||guidance&&reviewIds.get(catalog)!==packet.requestId)return;
      if(error.status===401){recover(error);return;}
      result.textContent=error.status===400?'未能核实改进计划，未保存本轮草稿。':'未收到完整回执。重试会核对同一次检查，不会重复起草。';
      control.textContent='重试检查';
    }finally{control.disabled=false;}
  }
  async function act(item,control){
    if(!active||control.disabled)return;
    const guide=guideItem(item),current=items.get(item.id);
    if(guide&&(!guidanceReview||control.isConnected===false||current?.revision!==item.revision||
      current.status!==item.status||current.exercise.target!==item.exercise.target||!approvedGuide(item)))return;
    const epoch=sessionEpoch;
    control.disabled=true;
    try{
      const action=item.status==='published'?'withdraw':'publish';
      const result=await request('owner/'+action,{id:item.id,revision:item.revision,requestId:item.id+'.'+item.revision+'.'+action});
      if(epoch!==sessionEpoch)return;
      if(guide&&(!guidanceReview||!approvedGuide(result.item)||result.item.id!==item.id||
        result.item.status!==(action==='publish'?'published':'withdrawn')||
        result.item.exercise.target!==item.exercise.target||result.item.revision<=item.revision))throw Error('引导状态待核');
      const latest=updateItem(result.item);
      renderUpdates();
      const msg=guide?
        (latest.status==='published'?'引导已发布。访客点按钮只会定位到当前填写栏。':'引导已撤回，访客将不再看到这个定位按钮。'):
        item.kind==='export_hint'?
        (action==='publish'?'提示已发布。客户可在对应出口步骤问关税小助手。':'提示已撤回，客户回到对应步骤时会更新。'):
        item.kind==='field_note'?
        (action==='publish'?'说明已发布。客户测算这类货物时，会在金额旁看到这段话。':'说明已撤回。重新打开这一页，金额旁将不再显示它。'):
        checklist(item)?
        (action==='publish'?'已发布，企业在对应的测算步骤可以逐项核对。':'已撤回，测算步骤只显示当前有效版本。'):
        (action==='publish'?'已发布，学员可在课程航线里作答。':'已撤回，学员再进入课堂时将使用最新题目。');
      message(msg);
      window.dispatchEvent(new CustomEvent('hainan:classroom-published'));
    }catch(error){
      if(epoch!==sessionEpoch)return;
      if(error.status && error.status!==409 && error.status<500){recover(error);return;}
      // The server may already have committed, even when the browser never received its reply.
      try{
        await fetchInventory();
        if(epoch!==sessionEpoch||!active)return;
        renderUpdates();
        const latest=items.get(item.id);
        if(latest){
          message('已重新核对。这份内容目前是第 '+latest.revision+' 版，状态为「'+statusName(latest.status)+'」。');
          window.dispatchEvent(new CustomEvent('hainan:classroom-published'));
        }else message('发布记录中已找不到这份内容。');
      }catch(next){
        if(epoch!==sessionEpoch)return;
        if(next.status===401)recover(next);
        else message('暂未收到操作回执。恢复连接后，问我“刚才那条发布了吗”。');
      }
    }finally{control.disabled=false;}
  }
  function preview(item){
    const exercise=item.exercise, box=el('section','','studio-preview');
    box.dataset.studioPreview=item.id;
    box.append(el('small',statusName(item.status)+' · 第 '+item.revision+' 版'),el('h4',exercise.title));
    if(item.kind==='trade_guide'){
      const guide=guides[exercise.target];
      const effect=item.status==='withdrawn'?'这条引导已撤回。':
        '访客在'+guide.where+'看完说明，可点“'+guide.button+'”。只定位到当前填写栏，不改值、不跳页、不存单。';
      box.append(el('p',effect),el('small',exercise.evidenceId+' · '+exercise.evidenceReason));
    }else if(item.kind==='export_hint'){
      const where=exercise.target==='export_scope'?'两条路线的报价范围':'核对实际到账';
      box.append(el('p','客户在“'+where+'”这一步打开助手时，可以点题目看说明。'));
      if(exercise.evidenceReason)box.append(el('small','检查依据 · '+exercise.evidenceReason));
    }else if(item.kind==='field_note'){
      const who=exercise.audience==='jewelry'?'测算珠宝首饰的客户':'填写'+exercise.section+'的人';
      box.append(el('p',who+'会在「'+exercise.section+'」页的金额旁看到下面这段话。'));
    }else if(checklist(item)){
      box.append(el('p','将在测算第 '+((p=>p<=8?p:p<=12?6:p-6)(Number(exercise.page))+1)+' 页显示。企业可逐项核对和记录。'));
      const checks=el('ul');
      for(const entry of exercise.checks||[]){
        const line=el('li',entry.text);if(entry.evidence)line.append(el('small',entry.evidence));checks.append(line);
      }
      box.append(checks);
    }else box.append(el('p',exercise.scenario),el('strong',exercise.question));
    const options=el('ol');options.type='A';
    for(const option of exercise.options||[]){
      const row=el('li',option.text);if(option.id===exercise.correctOptionId)row.append(el('b','  ✓'));
      if(option.feedback)row.append(el('small',option.feedback));
      options.append(row);
    }
    if(options.children.length)box.append(options);
    if(exercise.explanation)box.append(el('p',exercise.explanation));
    for(const ref of exercise.sources||[]){
      try{
        const url=new URL(ref.url);if(url.protocol!=='https:')continue;
        const a=el('a',ref.title||'查看依据');a.href=url.href;a.rel='noopener noreferrer';a.target='_blank';box.append(a);
      }catch{/* A malformed link cannot prevent previewing the rest. */}
    }
    if(item.mode==='local')box.append(el('small','已按核过依据的内容整理这份草稿。'));
    if(item.validation?.ok===true)box.append(el('small','已完成内容和依据检查。'));
    if(item.status==='published'||(item.status==='draft'&&item.validation?.ok===true)){
      const control=button(item.status==='published'?'撤回发布':item.kind==='trade_guide'?'发布这条引导':item.kind==='export_hint'?'发布到出口助手':item.kind==='field_note'?'发布到填写处':(checklist(item)?'发布到测算页面':'发布到关税小课堂'),()=>act(item,control));
      control.dataset.studioAction=item.status==='published'?'withdraw':'publish';box.append(control);
    }
    return box;
  }
  function renderList(container=listArea){
    if(!active||!container)return;
    const rows=Array.from(items.values()).sort((a,b)=>String(b.updatedAt||'').localeCompare(String(a.updatedAt||'')));
    container.replaceChildren();
    if(!rows.length){container.append(el('p','还没有保存过网站改动。'));return;}
    for(const item of rows){
      const details=el('details');
      details.append(el('summary',(item.exercise.title||'课堂练习')+' · '+statusName(item.status)),preview(item));container.append(details);
    }
  }
  function renderUpdates(){
    for(const box of document.querySelectorAll('[data-studio-preview]')){
      const item=items.get(box.dataset.studioPreview);
      if(item)box.replaceWith(preview(item));else box.remove();
    }
    document.querySelectorAll('[data-studio-inventory]').forEach(renderList);
    if(listArea&&!listArea.hidden)renderList();
  }
  function renderHeader(){
    if(!area)return;
    area.replaceChildren();listArea=null;
    area.hidden=!manualLogin&&!active;
    hint=el('p','','studio-status');hint.setAttribute('role','status');
    if(area.hidden){area.append(hint);return;}
    const title=el('strong','站长登录');
    if(active){
      const manager=el('details','','studio-toolbar');
      const summary=el('summary','管理网站内容');
      const result=el('p','','studio-status');
      result.setAttribute('role','status');
      const check=button('检查并起草',()=>review(check,result));
      const priority=el('div','','studio-export-review');
      const suggestion=el('p'),receipt=el('p','','studio-status');
      receipt.setAttribute('role','status');
      const inspect=button('检查出口步骤并起草',()=>review(inspect,receipt,'export'));
      priority.append(suggestion,inspect,receipt);
      renderPriority=()=>{
        const next=exportReview?.next;
        const retry=reviewIds.has('export');
        const available=exportTarget(next)&&!Array.from(items.values()).some(item=>
          item.exercise.kind==='export_hint'&&item.exercise.target===next.target);
        priority.hidden=!available&&!retry&&!receipt.textContent;
        inspect.hidden=!available&&!retry;
        suggestion.hidden=!available;
        suggestion.textContent=available?'建议先看「'+next.title+'」'+next.evidenceReason:'';
      };
      renderPriority();
      const guidance=el('details','','studio-guide-review');
      const guidanceStatus=el('p','','studio-status');
      guidanceStatus.setAttribute('role','status');
      const guideCheck=button('检查并起草引导',()=>review(guideCheck,guidanceStatus,'guidance'));
      guidance.append(el('summary','说明并定位'),
        el('p','助手核对两项依据，每次最多起草一条，也可暂缓。访客点按钮只会回到当前栏，改值由访客决定，是否发布由你决定。'),
        guideCheck,guidanceStatus);
      renderGuidance=()=>{
        if(!guidanceReview){
          guidance.open=false;
          guidanceStatus.textContent='';
          guideCheck.textContent='检查并起草引导';
        }
        guideCheck.hidden=!guidanceReview||(!guidanceReview.remaining&&!reviewIds.has('guidance'));
        guidance.hidden=guideCheck.hidden&&!guidanceStatus.textContent;
      };
      renderGuidance();
      const scope=el('p','助手会检查流程核对项和填写说明，每次最多起草 3 份。只使用已核资料。请逐份预览后决定是否发布。');
      listArea=el('div','','studio-list');listArea.hidden=true;
      manager.addEventListener('toggle',async()=>{
        if(!manager.open||!listArea)return;
        try{await fetchInventory();if(active&&manager.open){renderList();listArea.hidden=false;}}
        catch(error){recover(error);}
      });
      const signout=button('退出',async()=>{
        signout.disabled=true;
        try{await request('studio/logout',{});clearSession();}
        catch(e){recover(e);signout.disabled=false;}
      });
      manager.append(summary,priority,scope,check,result,guidance,listArea,signout);area.append(manager,hint);
    }else{
      const form=el('form'),label=el('label','站长口令'),input=el('input');
      input.type='password';input.autocomplete='current-password';input.required=true;input.name='studio-code';label.append(input);
      const submit=el('button','登录');submit.type='submit';form.append(label,submit);
      form.addEventListener('submit',async e=>{
        e.preventDefault();e.stopPropagation();submit.disabled=true;
        try{
          await request('studio/login',{code:input.value});input.value='';await fetchInventory();renderHeader();window.HainanCompanion?.refresh();
          message('已登录。可以预览、发布和撤回课堂练习或业务核对项。');
        }catch(error){input.value='';message(error.status===401?'口令未通过，请重新输入。':'暂未连接到站长服务。');}
        finally{submit.disabled=false;}
      });
      area.append(title,form,hint);
    }
  }
  let identityRead=0;
  let redeeming=false;
  async function init(){
    if(redeeming)return;
    const run=++identityRead;
    const scroller=document.querySelector('#tariff-companion [data-companion-scroll]');
    if(!scroller)return;
    if(ticket!==null){
      const once=ticket;ticket=null;redeeming=true;
      try{
        if(!/^[A-Za-z0-9_-]{43}$/.test(once))throw new Error('invalid ticket');
        await request('studio/redeem',{ticket:once});
      }catch{
        try{if(!(await request('studio/status')).owner)throw new Error('no session');}
        catch{
          window.HainanCompanion.open();
          const note=el('p','这次站长入口已失效，请从本机重新打开站长演示。','studio-status');
          note.setAttribute('role','status');scroller.prepend(note);return;
        }
      }finally{redeeming=false;}
    }else if(!manualLogin||area){
      try{
        const status=await request('studio/status');
        if(run!==identityRead)return;
        if(!status.owner){if(active)clearSession();return;}
        if(active)return;
      }
      catch{return;}
    }
    if(!area){
      area=el('section','','studio-header');area.setAttribute('aria-label','站长工具');scroller.prepend(area);
      if(manualLogin)window.HainanCompanion.open();
    }
    renderHeader();
    try{await fetchInventory();renderHeader();window.HainanCompanion.refresh();}
    catch(error){if(error.status!==401)message('站长服务暂未连接，可重新登录。');}
  }
  const ownerIntent=/(?:出|加|新增|新建|设计|制作|编|准备|生成|写).{0,55}(?:题|练习|课件|核对项|核对清单|资料清单|核验项)|(?:练习|题目|清单|核对项).{0,30}(?:预览|发布|撤回)|(?:我的|查看|列出|最近).{0,8}(?:练习|草稿)/u;
  function policyAction(q){
    if(/(?:政策|资料).{0,10}(?:复核|更新|刷新|核查).{0,9}(?:进度|状态|完成了吗|结束了吗|好了吗|完了吗)/.test(q))return 'status';
    return /^(?:请|麻烦|帮我|现在|立即|开始|重新|一下|再|\s)*(?:刷新|更新|复核|核对|核查)(?:一下|一下子|最新|现有|当前|全部)?(?:政策资料|政策依据|政策库)[。！!\s]*$/.test(q)?'start':'';
  }
  async function policyReply(action,signal){
    try{
      const result=await request('owner/policy-refresh',action==='start'?{}:undefined,signal);
      const raw=result.lastChecked;
      const date=raw?new Date(raw):null;
      const checked=date&&!Number.isNaN(date.getTime())?'\n最近一次完成核对：'+date.toLocaleString('zh-CN',{hour12:false})+'。':'\n目前还没有已完成的核对时间。';
      let answer;
      if(result.running)answer=result.started?'已开始核对公开政策资料，任务仍在进行。':'政策资料正在核对中。';
      else answer=action==='start'&&result.started?'刷新请求已受理。当前没有正在运行的任务，可再查看最近的核对记录。':'当前没有正在运行的政策资料复核。';
      return {source:'政策资料复核记录',answer:answer+checked};
    }catch(error){
      if(signal?.aborted)throw error;
      if(error.status===401)recover(error);
      return {source:'站长工具',answer:error.status===401?'站长会话已到期。':'暂未取得服务器回执。可以问“查看政策更新进度”核对实际状态。'};
    }
  }
  const refers=/(?:这个|这项|这一项|这道|这条|这段|刚才|上面|它|那项).{0,32}(?:做成|变成|编成|加到|放到|加入|加进|生成|整理成|改成)|(?:根据|把).{0,8}(?:刚才|上面|这项|这个).{0,20}(?:练习|核对|工序页)/u;
  const referencesContent=q=>refers.test(q)&&/练习|课件|课堂|教学题|出题|核对项|核对清单|(?:加到|放到|加入|加进).{0,10}(?:页|步骤)/.test(q);
  const pages=[['加工工序','工序|工艺|装配'],['进口料件','进口料件|进口材料'],['境内采购','境内采购|境内料件'],['备案','备案'],['例外措施','例外|贸易救济'],['内销价格','内销价格|成交价'],['整批成本','整批成本|成本比较']];
  const concepts=[['进口主石与境内金托','主石|金托'],['阀门装配','阀门|阀芯|调节阀'],['咖啡加工','咖啡'],['药品制剂','药品制剂|药用辅料'],['包装费与进口估价','包装费|进口估价|海关估价'],['商品归类','商品归类'],['原产地规则','原产地规则'],['加工增值率','加工增值率|加工增值比例'],['加工工序','加工工序|工艺核对'],['料件来源与领用','领料记录|批次领用']];
  const courseTopics={hs:'商品归类',origin:'原产地规则',valuation:'包装费与进口估价',duty:'关税税率的适用',declaration:'报关单据核对',remedies:'贸易救济措施','hainan-value':'加工增值率','hainan-conditions':'加工增值免关税的条件',eu:'欧盟进口税则',us:'美国进口归类',comparison:'整批成本比较',capstone:'跨境报价核对'};
  const termsFrom=text=>concepts.filter(([,p])=>new RegExp(p).test(text||'')).map(([name])=>name);
  const approvedTopic=value=>typeof value==='string'&&value.length>=2&&value.length<=38&&!privateDetails.test(value)&&!globalThis.HainanContactPrivacy.has(value)&&!sensitive.test(value)&&!amountNearPrice.test(value)&&!/企业|[<>＠@]|合同|报单号|\d{9}/.test(value)?value:'';
  function clarification(q,scope){
    const pending=clarifications.get(scope);
    if(!pending)return null;
    const index=/^(?:选|选择)?第?([一二三123])(?:个|项|条)?[。！! ]*$/.exec(q);
    if(index)return pending.topics[{'一':0,'二':1,'三':2,'1':0,'2':1,'3':2}[index[1]]]||null;
    return pending.topics.find(topic=>q===topic||q==='选'+topic)||null;
  }
  function resolveInstruction(q,{context:ctx,localPrior,orderScope}){
    const pending=clarifications.get(orderScope), chosen=clarification(q,orderScope);
    if(!referencesContent(q)&&!chosen)return {instruction:q};
    const want=chosen?pending.want:/练习|出题|教学题|课堂/.test(q)?'exercise':'checklist';
    let target=chosen?pending.target:pages.find(([,p])=>new RegExp(p).test(q))?.[0]||
      pages.find(([,p])=>new RegExp(p).test(ctx.label))?.[0]||'';
    let topics=[];
    if(chosen)topics=[chosen];
    else{
      const mentioned=termsFrom(q.replace(/(?:加到|放到|加入).{0,12}页/g,''));
      if(mentioned.length)topics=mentioned;
      else{
        const publicTitle=ctx.scene==='trade'&&ctx.row?approvedTopic(ctx.row.title):
          ctx.scene==='classroom'&&ctx.packet?((ctx.packet.publishedId&&approvedTopic(ctx.label))||courseTopics[ctx.packet.lessonId]||''):'';
        if(publicTitle)topics.push(publicTitle);
        if(localPrior&&(!publicTitle||/刚才|上面/.test(q))&&!(ctx.scene===localPrior.scene&&ctx.key===localPrior.key&&publicTitle)){
          const priorTerms=termsFrom(localPrior.question);
          topics.push(...(priorTerms.length?priorTerms:termsFrom(localPrior.label+' '+localPrior.answer).slice(0,2)));
        }
        if(!topics.length){
          const remembered=window.HainanContinuity?.recall('刚才我填的业务描述是什么？',{orderId:orderScope});
          topics=termsFrom(ctx.product||remembered?.answer||'');
        }
        if(!topics.length)topics=termsFrom(ctx.label);
      }
    }
    topics=[...new Set(topics)];
    if(topics.length!==1){
      if(topics.length){
        const options=topics.slice(0,3);clarifications.set(orderScope,{want,target,topics:options});
        return {answer:'你指的是哪一个主题？\n'+options.map((s,i)=>(i+1)+'. '+s).join('\n')+'\n回复编号就可以。'};
      }
      return {answer:'这里还没有能明确指到的公开主题。请告诉我“给课堂出一道关于……的练习”，或“在工序页增加……的核对项”。'};
    }
    if(want==='checklist'&&!target)target=pages.find(([,p])=>new RegExp(p).test(topics[0]))?.[0]||'';
    if(want==='checklist'&&!target)return {answer:'你想把“'+topics[0]+'”放在哪一步？例如，可以说“在工序页增加关于'+topics[0]+'的核对项”。'};
    clarifications.delete(orderScope);
    return {instruction:want==='exercise'?'给课堂出一道关于「'+topics[0]+'」的练习':'在'+target+'页增加关于「'+topics[0]+'」的资料核对项'};
  }
  const definitions=/金托|配石|完税价格|含税采购/;
  const meaning=/什么意[思义]|啥意思|是啥|是什么|指什么|怎么理解|什么区别/;
  const publicAudience=/全站|网站用户|访客|学员|人人看|谁填|每个客户|所有客户|大家|每个人|今后的客户|以后的客户|以后.{0,12}(?:用户|客户|填|看到|看见)|今后.{0,12}(?:用户|客户|填)/;
  const pageTarget=/网站|全站|平台|页面|采购页|工序页|测算页|判断页|料件页|销售页/;
  const legalOrStyle=/颜色|色调|主色|字体|动画速度|背景|布局|登录方式|法定税率|法定门槛|海关公式/;
  const onlyOrder=/(?:只|仅|就)(?:想|要|针对|处理|改|动|算|填|是|在|\s)*(?:这一?[单笔批]|本单|我的工单|这张工单|本次测算|这次测算|这笔测算|本笔测算)/;
  const orderDraft=/(?:订单|工单|测算|报价|本单|这笔货|这批货).{0,6}草稿|草稿.{0,6}(?:订单|工单|测算|报价)/;
  const declined=/(?:别|不要|不想|不用).{0,8}(?:改网站|给课堂|发布|更新网站|加到|建草稿)/;
  const personalPractice=/(?:我(?:自己)?(?:想|要|只想|来|先)?|陪我|帮我|让我|给我).{0,8}(?:做|练|来|试|出).{0,24}(?:题|练习|练练)|我只想练练/;
  const sensitiveOrder=/项目(?:代号|编号)|客户(?:是|叫)|供应商(?:是|叫)|(?:举例|示例|演示)[甲乙丙丁].{0,3}(?:厂|公司)/;
  const writeCue=/添|增加|加|放|补|挂|写|出题|编|提醒|做成|留一|看见|看到|旁边.{0,8}(?:解释|说明|提示)/;
  const exampleNumbers=/虚构|假设|演示金额|模拟金额|题设|示例金额|教学例题/;
  const privateContent=q=>privateDetails.test(q)||/项目(?:代号|编号)|客户(?:是|叫)|供应商(?:是|叫)/.test(q)||
    ((globalThis.HainanContactPrivacy.has(q)||amountNearPrice.test(q)||sensitiveOrder.test(q)||sensitive.test(q))&&!exampleNumbers.test(q));
  const itemKinds={field_note:'填写说明',exercise:'课堂练习',checklist:'核对清单'};
  const scopeAnswer='你想只改这笔测算，还是让以后用网站的人也看到这项改动？';
  // Only these categorical features can leave the browser for intent classification.
  function signalsFor(q){
    const patterns={self:personalPractice,own_order:onlyOrder,negated:declined,public:publicAudience,
      classroom:/课堂|课程|题库/,page:pageTarget,exercise:/练习|做题|一道题|出题|编题|教学题|一题|题目/,
      checklist:/核对项|检查项|核对清单|检查清单|资料清单|逐项核对/,
      note:/填写说明|字段说明|旁注|旁边|大白话|白话|顺手看到|看得懂|词义|看见.{0,16}意思|(?:提醒|填到).{0,18}(?:金托|配石|完税价格)/,
      write:writeCue,refer:/这个|这一条|这项|进去|上去|刚才那/,style:legalOrStyle,meaning};
    return Object.keys(patterns).filter(name=>patterns[name].test(q));
  }
  function recentTopic(q,ctx,prior){
    // Carry forward public product concepts only, never an order sentence or amount.
    for(const text of [q,prior?.question,ctx?.row?.title,prior?.label,ctx?.product,prior?.answer,ctx?.label]){
      if(!text)continue;
      const term=text.match(definitions)?.[0]||termsFrom(text)[0];
      if(term)return term;
    }
    return '';
  }
  function formatOf(q){
    if(/填.{0,3}说明|字段说明|旁注|旁边|词义|白话|解释|小提示/.test(q))return 'field_note';
    if(/练习|题目|课堂题|出题|做成题/.test(q))return 'exercise';
    if(/清单|核对项|检查项|核对事项/.test(q))return 'checklist';
    return '';
  }
  function completePublic(scope,state){
    const {kind,topic,page}=state;
    if(!kind||!topic||(kind==='checklist'&&!page)){
      scopeQuestions.set(scope,state);
      if(!kind)return {intent:'followup',answer:(topic?'想把“'+topic+'”':'想把这个内容')+'写成填写提示、课堂练习，还是核对清单？'};
      if(!topic)return {intent:'followup',answer:'这条'+itemKinds[kind]+'想讲哪个词或哪件事？只告诉我公开主题即可。'};
      return {intent:'followup',answer:'“'+topic+'”这条核对事项要放在哪一步？例如加工工序或境内采购。'};
    }
    scopeQuestions.delete(scope);
    const instruction=kind==='exercise'?'给课堂出一道关于「'+topic+'」的练习':kind==='field_note'?
      '在'+(topic==='完税价格'?'进口料件':'境内采购')+'页为'+topic+'添加填写说明':'在'+page+'页增加关于「'+topic+'」的资料核对项';
    return {intent:kind,instruction};
  }
  function orderReply(answer){return {intent:'order',answer};}
  function localAssessments(q,ctx){
    if(meaning.test(q)&&orderDraft.test(q))return orderReply('你这批货填到一半，也会保存成一笔测算。点「我的测算」，就能找到它接着填。');
    const listUrl=window.HainanOrderNavigation?.deskUrl('orders','')||new URL('desk.html#orders',location.href).href;
    const listLink={title:'打开我的测算',url:listUrl};
    const getRecords=window.VoyageData?.recentAssessments||ctx?.recentAssessments;
    if(!getRecords)return {intent:'order',answer:'「我的测算」里保存着你在这个浏览器填过的记录。点下面就能打开。',links:[listLink]};
    try{
      const {count,recent}=getRecords();
      if(!count)return {intent:'order',answer:'这个浏览器的「我的测算」里还没有你保存的记录。先在首页写一句这批货准备怎么做，再按推荐或手选的业务线继续。',links:[listLink]};
      const selected=/刚才那笔|刚填的那笔|最近那笔|上次那笔|之前那笔/.test(q)?recent.slice(0,1):recent;
      const summary=selected.map(row=>'「'+row.name+'」'+(row.step?'，填到“'+row.step+'”':'')).join('\n');
      const links=selected.map(row=>({title:'继续测算 · '+row.name,url:window.HainanOrderNavigation.journeyUrl(row.id)}));
      return {intent:'order',answer:'这个浏览器的「我的测算」里有 '+count+' 笔记录。'+(selected.length===1?'最近一笔是':'最近填写的是')+'\n'+summary,links};
    }catch{
      return {intent:'order',answer:'当前页面暂时读不到已保存的记录。点下面的「我的测算」再看一次。',links:[listLink]};
    }
  }
  async function route(q,scope,signal,ctx,prior,{deferLookup=false}={}){
    if(window.HainanOrderNavigation?.wantsSavedCalculations(q)||orderDraft.test(q)&&!publicAudience.test(q)&&!/(?:为|给|在).{0,8}(?:网站|课堂|课程)/.test(q))return localAssessments(q,ctx);
    if(!active){
      if(personalPractice.test(q)&&!publicAudience.test(q))return {intent:'order',practice:true};
      if(onlyOrder.test(q))return {intent:'order',orderContext:true,localOnly:true};
      return {intent:'order',localOnly:privateContent(q)};
    }
    if(/^(?:别|不必|不要|不用)(?:了|加了|改了|发布了)?[。！! ]*$/.test(q)){
      scopeQuestions.delete(scope);clarifications.delete(scope);return orderReply('好，这次不改。');
    }
    if(onlyOrder.test(q)){
      const pending=scopeQuestions.get(scope);scopeQuestions.delete(scope);clarifications.delete(scope);
      const concise=/^(?:就|仅|只|要|针对|处理|改|填|算|是|在)*(?:这一?[单笔批]|本单|这批货|这次|本次)(?:工单|订单|测算|测算记录)?[。！!，, ]*$/;
      const bare=concise.test(q)||pending&&!/(?:改[为成]|填[为成]|改到|调到|增加到|减少到)/.test(q);
      return {intent:'order',orderContext:true,localOnly:true,...(bare?{answer:'好，只改这笔测算。你要改哪一栏，改成什么？比如告诉我这批货新的运费。'}:{})};
    }
    const selfPractice=personalPractice.test(q)&&!publicAudience.test(q)&&!/(?:给|为|往|向)(?:全班|课堂|课程|题库)/.test(q.replace(/(?:不要|不用|别)(?:给|为)课堂.{0,8}[，,。]/g,''));
    if(selfPractice){scopeQuestions.delete(scope);return {intent:'order',practice:true};}
    if(declined.test(q)||meaning.test(q)&&/你.{0,4}说|[“「《\"]/.test(q))return {intent:'order'};
    const action=policyAction(q);
    if(action)return {intent:'policy',action};
    if(meaning.test(q)&&/站长工具|我的草稿与发布|管理网站内容|已撤回|网站草稿|网站改动/.test(q))return {intent:'help'};
    if(/(?:看看|查看|打开|翻出|管理|列出|我的).{0,10}(?:网站内容|草稿|发布记录|已发布)|(?:刚才|这条|那条).{0,8}发布了吗|^(?:发布|撤回)(?:吧|刚才那条|这条)?[！。]?$/u.test(q))return {intent:'inventory'};
    if(legalOrStyle.test(q)&&/(?:改|换|调|变更|替换|设为)/.test(q)&&(pageTarget.test(q)||publicAudience.test(q)||/法定|海关公式/.test(q)))return {intent:'unsupported'};
    const pending=scopeQuestions.get(scope);
    if(pending){
      const kind=formatOf(q),topic=recentTopic(q),page=pages.find(([,p])=>new RegExp(p).test(q))?.[0];
      if((!pending.shared&&publicAudience.test(q))||(pending.shared&&(kind||topic||page)&&!meaning.test(q))){
        if(privateContent(q))return {intent:'private'};
        return completePublic(scope,{shared:true,kind:kind||pending.kind,topic:topic||pending.topic,page:page||pending.page});
      }
    }
    if(clarification(q,scope))return {intent:'create',instruction:q};
    if(/(?:怎么|如何|为什么).{0,9}(?:发布|撤回|增加核对项)/.test(q))return {intent:'order'};
    const signals=signalsFor(q);
    const shared=signals.some(s=>['classroom','page','public'].includes(s));
    if(privateContent(q)||q.length>500)return {intent:shared&&writeCue.test(q)?'private':'order',localOnly:true};
    if((meaning.test(q)||/怎么填|怎么算|如何算|怎么判断/.test(q))&&(!shared||!publicAudience.test(q)&&!referencesContent(q)))return {intent:'order'};
    if(referencesContent(q)||/^(?:给|请给|帮我给|在|请在|帮我在|把).{0,18}(?:课堂|工序页|工序判断页|境内采购页).{0,26}(?:练习|核对项|资料清单)/.test(q))
      return {intent:'create',instruction:q};
    if(!shared&&signals.includes('refer')&&signals.includes('write')){
      scopeQuestions.set(scope,{shared:false,topic:recentTopic(q,ctx,prior),kind:formatOf(q)});
      return {intent:'followup',answer:scopeAnswer};
    }
    if(!shared||!signals.includes('write'))return {intent:'order'};
    if(deferLookup)return {intent:'ownerLookup'};
    let decision;
    try{decision=(await request('owner/intent',{signals},signal)).intent;}
    catch(error){
      if(signal?.aborted)throw error;
      decision=formatOf(q)||'clarify';
    }
    if(decision==='clarify'){
      return completePublic(scope,{shared:true,kind:formatOf(q),topic:recentTopic(q,ctx,prior),page:pages.find(([,p])=>new RegExp(p).test(q))?.[0]});
    }
    return {intent:decision,instruction:q};
  }
  window.HainanStudio={
    isActive:()=>active,route,
    async ask(question,options){
      const {signal,turnId,decision,orderScope}=options;
      if(!active)return {source:'本次对话',answer:'站长身份已失效。请从桌面重新打开演示。'};
      const q=decision.instruction||question;
      if(decision.intent==='followup')return {answer:decision.answer};
      if(decision.intent==='policy')return policyReply(decision.action,signal);
      if(decision.intent==='help')return {answer:'这里管的是给网站加的内容。比如你让我给课堂出一道珠宝题，写好先存成草稿，点发布后学员就能做，撤回就会下架。你这批货的报价和结果，在「我的测算」里。'};
      if(decision.intent==='inventory'){
        await fetchInventory();inventories.add(turnId);
        return {answer:items.size?'你编辑过的内容在下面。点开一条，就能看它是否已发布。':'你还没有保存过网站改动。'};
      }
      if(decision.intent==='private'||privateContent(q)||q.length>500)
        return {answer:'这句话里有这笔货的具体信息。要给其他人看，请换成通用的商品或工序，比如“阀门装配”。'};
      if(decision.intent==='unsupported')return {answer:'这项网站改动目前需要开发人员处理。网站还没有发生变化。'};
      let instruction=q;
      if(decision.intent==='field_note'){
        const term=q.match(definitions)?.[0];
        if(!term){scopeQuestions.set(orderScope,{shared:true,kind:'field_note'});return {answer:'要解释金托、配石、含税采购，还是完税价格？告诉我页面上的那个词。'};}
        instruction='在'+(term==='完税价格'?'进口料件':'境内采购')+'页为'+term+'添加填写说明';
      }else if(decision.intent==='exercise'&&!referencesContent(q)&&!ownerIntent.test(q))instruction='给课堂编一道练习。要求：'+q;
      else if(decision.intent==='checklist'&&!referencesContent(q)&&!ownerIntent.test(q))instruction='增加核对清单。要求：'+q;
      const prepared=resolveInstruction(instruction,options);
      if(prepared.answer)return {answer:prepared.answer};
      const epoch=sessionEpoch;
      try{
        const data=await request('owner/propose',{instruction:prepared.instruction,requestId:turnId},signal);
        if(epoch!==sessionEpoch||signal?.aborted)throw new DOMException('Aborted','AbortError');
        const item=updateItem(data.item);
        if(!item)throw Error('proposal');
        turnItems.set(turnId,item.id);renderUpdates();
        return {source:'站长草稿',answer:'我写好了「'+item.exercise.title+'」。'+(item.kind==='field_note'?'下面是客户填到这个词时会看到的话。':checklist(item)?'下面是客户填到这一步时会看到的核对项。':'下面是学员会看到的题和讲解。')+'你点发布后，大家才能看到。'};
      }catch(error){
        if(signal?.aborted)throw error;
        if(error.status===401)recover(error);
        return {source:'课堂编辑',answer:error.status===401?'站长会话已到期，请重新登录。':error.status===400?error.message:'这次未能取得练习草稿，可稍后再试。'};
      }
    },
    attach(node,turn){
      const item=active&&items.get(turnItems.get(turn.id));
      if(item)node.append(preview(item));
      if(active&&inventories.has(turn.id)&&items.size){const list=el('div','','studio-list');list.dataset.studioInventory='';renderList(list);node.append(list);}
    }
  };
  if(document.readyState==='loading'||!window.HainanCompanion)window.addEventListener('DOMContentLoaded',init,{once:true});else init();
  window.addEventListener('focus',init);
  window.addEventListener('pageshow',e=>{if(e.persisted)init();});
})();
/* Published checklists contain data only. Their marks and notes stay on the current order. */
(() => {
  'use strict';
  const host=document.querySelector('#work');
  if(!host)return;
  let published=[],fieldNotes=[],jewelryOrder=false,seq=0, pending=null,readingAt=0;
  const memory=new Map();
  const getScope=()=>window.HainanCompanion?.scope?.();
  const storageKey=(scope,item)=>'hainan-workflow-checklist.v1.'+encodeURIComponent(scope)+'.'+encodeURIComponent(item.id)+'.'+item.revision;
  const read=key=>{
    if(memory.has(key))return memory.get(key);
    let value;
    try{value=JSON.parse(localStorage.getItem(key)||'{}');}catch{}
    if(!value||typeof value!=='object'||Array.isArray(value))value={};
    memory.set(key,value);return value;
  };
  function save(key,data){
    memory.set(key,data);
    try{localStorage.setItem(key,JSON.stringify(data));}catch{/* Keep this tab's copy. */}
  }
  function drawFieldNotes(page){
    const fieldName=page===3?'domestic':page===2?'imported':'';
    const input=fieldName&&host.querySelector('[data-value="'+fieldName+'"]');
    const anchor=input&&input.closest('label.manifest-line');
    if(!anchor)return;
    const relevant=fieldNotes.filter(note=>note.page===page&&note.field===fieldName&&
      (note.audience==='all'||note.audience==='jewelry'&&jewelryOrder));
    const groupId='public-field-hints-'+fieldName;
    const existing=host.querySelector('#'+groupId);
    const ids=new Set((input.getAttribute('aria-describedby')||'').split(/\s+/).filter(Boolean));
    if(!relevant.length){
      existing?.remove();ids.delete(groupId);
      if(ids.size)input.setAttribute('aria-describedby',[...ids].join(' '));else input.removeAttribute('aria-describedby');
      return;
    }
    const signature=JSON.stringify(relevant.map(n=>[n.id,n.revision]));
    if(existing?.dataset.fieldHints===signature)return;
    const group=document.createElement('div');group.id=groupId;group.dataset.fieldHints=signature;
    for(const note of relevant){
      const line=document.createElement('p');line.className='journey-notes';line.dataset.fieldHintId=note.id;
      line.textContent=note.explanation;group.append(line);
    }
    if(existing)existing.replaceWith(group);else anchor.after(group);
    ids.add(groupId);input.setAttribute('aria-describedby',[...ids].join(' '));
  }
  function draw(){
    const scope=getScope(), page=Number(document.body.dataset.page);
    drawFieldNotes(page);
    const target=published.filter(item=>item.page===page);
    const existing=host.querySelector('[data-published-checklists]');
    if(!scope||!target.length){existing?.remove();return;}
    const signature=JSON.stringify([scope,page,target.map(e=>[e.id,e.revision])]);
    if(existing?.dataset.publishedChecklists===signature)return;
    existing?.remove();
    const group=document.createElement('div');group.dataset.publishedChecklists=signature;
    for(const item of target){
      const key=storageKey(scope,item), state=read(key);
      const region=document.createElement('details');region.className='journey-details published-checklist';region.dataset.workflowId=item.id;
      const title=document.createElement('summary');title.textContent=item.title;region.append(title);
      for(const entry of item.checks||[]){
        const label=document.createElement('label'), input=document.createElement('input');
        input.type='checkbox';input.checked=state[entry.id]===true;input.dataset.workflowCheck=entry.id;
        input.addEventListener('change',()=>{state[entry.id]=input.checked;save(key,state);});
        label.append(input,document.createTextNode(entry.text));region.append(label);
        if(entry.evidence){const help=document.createElement('small');help.textContent=entry.evidence;region.append(help);}
      }
      const label=document.createElement('label'), note=document.createElement('textarea');
      label.textContent='本单核对记录';note.rows=2;note.maxLength=800;note.value=typeof state.note==='string'?state.note:'';
      note.dataset.workflowNote='';note.addEventListener('input',()=>{state.note=note.value;save(key,state);});label.append(note);region.append(label);
      const footer=document.createElement('small');footer.textContent='勾选与记录保存于本机，供本单备料复核。';region.append(footer);
      group.append(region);
    }
    host.append(group);
  }
  async function load(force=false){
    draw();
    if(!force&&pending)return;
    // Page turns reuse the last reading. Publishing, refocusing or returning to the tab still forces a fresh one.
    if(!force&&Date.now()-readingAt<30000)return;
    const token=++seq;
    const work=(async()=>{
      try{
        const response=await fetch('api/classroom/published',{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(7000)});
        if(!response.ok)throw Error();
        const result=await response.json();if(token!==seq)return;
        published=result.ok&&Array.isArray(result.checklists)?result.checklists.filter(i=>i&&typeof i.id==='string'&&Number.isInteger(i.page)&&Array.isArray(i.checks)):[];
        fieldNotes=result.ok&&Array.isArray(result.fieldNotes)?result.fieldNotes.filter(n=>n?.kind==='field_note'&&typeof n.explanation==='string'):[];
      }catch{if(token===seq){published=[];fieldNotes=[];}}
      if(token===seq){readingAt=Date.now();draw();}
    })();
    pending=work;
    try{await work;}finally{if(pending===work)pending=null;}
  }
  window.addEventListener('hainan:journey-render',event=>{
    jewelryOrder=event.detail?.jewelryOrder===true;load();
  });
  window.addEventListener('hainan:classroom-published',()=>load(true));
  window.addEventListener('focus',()=>load(true));
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)load(true);});
  load();
})();
