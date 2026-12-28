// The invitation uses the active page adapter. A visitor's reply enters the existing
// order-scoped conversation only after they choose to talk.
window.HainanInteraction = (() => {
  'use strict';
  function mount({root, launcher, refresh, current, open, askSuggestion, showIntro}) {
    const bubble=document.createElement('section');
    bubble.className='companion-invitation';
    bubble.hidden=true;
    bubble.setAttribute('aria-label','当前操作的对话提示');
    bubble.innerHTML='<p aria-live="polite"></p><div><button type="button" data-site-find>全站查找</button><button type="button" data-topic hidden></button><button type="button" data-pause>暂停提示</button></div>';
    launcher.after(bubble);
    bubble.querySelector('[data-site-find]').addEventListener('click',()=>window.HainanCompanion.searchPage(''));
    const compose=root.querySelector('.companion-compose'), panel=compose.parentElement;
    const voice=document.createElement('button');
    voice.type='button';
    voice.className='companion-voice';
    voice.textContent='朗读';
    voice.setAttribute('aria-label','中文朗读');
    voice.setAttribute('aria-pressed','false');
    bubble.querySelector('[data-pause]').before(voice);
    const synth=window.speechSynthesis;
    let spoken, voiceOn=false, idleTimer, pulse, glint;
    const voiceKey='hainan.companion.read-aloud';
    try {voiceOn=sessionStorage.getItem(voiceKey)==='1';} catch {}
    function silence() {
      if(spoken){ spoken=null; synth.cancel(); }
      delete root.dataset.speaking;
    }
    function speak(text) {
      silence();
      if(!voiceOn || !synth || !text || document.hidden)return;
      const sound=new SpeechSynthesisUtterance(text);
      sound.voice=synth.getVoices().find(v=>v.localService && /^zh(?:-|_)/i.test(v.lang)) || null;
      if(!sound.voice)return;
      sound.lang=sound.voice.lang;
      sound.onstart=()=>{if(spoken===sound)root.dataset.speaking='true';};
      sound.onend=sound.onerror=()=>{if(spoken===sound){spoken=null;delete root.dataset.speaking;}};
      spoken=sound;
      synth.speak(sound);
    }
    function voices() {
      const available=!!synth?.getVoices().some(v=>v.localService && /^zh(?:-|_)/i.test(v.lang));
      voice.hidden=!available;
      if(!available)silence();
      voice.setAttribute('aria-pressed',String(voiceOn));
    }
    voices();
    synth?.addEventListener('voiceschanged',voices);
    voice.addEventListener('click',()=>{
      voiceOn=!voiceOn;
      try {sessionStorage.setItem(voiceKey,voiceOn?'1':'0');} catch {}
      voice.setAttribute('aria-pressed',String(voiceOn));
      if(voiceOn)speak(cue?.text);else silence();
    });
    window.addEventListener('pagehide',silence);
    document.addEventListener('visibilitychange',()=>{if(document.hidden)silence();});
    function rest() {
      clearTimeout(idleTimer);
      idleTimer=setTimeout(()=>{
        if(!bubble.hidden && !bubble.contains(document.activeElement) && !spoken)clear();
      },9000);
    }
    function signal(point) {
      if(!point || matchMedia('(prefers-reduced-motion: reduce)').matches ||
          document.documentElement.dataset.voyageMotion==='paused')return;
      pulse?.remove();
      const mark=document.createElement('span');
      mark.className='companion-touch-signal';
      mark.setAttribute('aria-hidden','true');
      mark.style.left=point.x+'px';
      mark.style.top=point.y+'px';
      const host=root.closest('dialog')||document.body;
      host.append(mark);
      const face=launcher.querySelector('.companion-face').getBoundingClientRect();
      const dx=face.x+face.width/2-point.x, dy=face.y+face.height/2-point.y;
      glint?.remove();
      if(Math.hypot(dx,dy)>65){
        const light=document.createElement('span');
        light.className='companion-glint';
        light.setAttribute('aria-hidden','true');
        light.style.left=mark.style.left; light.style.top=mark.style.top;
        host.append(light);
        const flight=light.animate([
          {transform:'translate(0,0) scale(.7)',opacity:0},
          {transform:'translate('+dx*.35+'px,'+(dy*.35-18)+'px)',opacity:.9,offset:.4},
          {transform:'translate('+dx+'px,'+dy+'px) scale(.4)',opacity:0}
        ],{duration:430,easing:'ease-out'});
        flight.onfinish=()=>light.remove();
        glint=light;
      }
      mark.addEventListener('animationend',()=>mark.remove(),{once:true});
      setTimeout(()=>mark.remove(),750);
      pulse=mark;
    }
    const message=bubble.querySelector('p');
    const topic=bubble.querySelector('[data-topic]');
    let cue, frame, paused=false;
    const pauseKey='hainan.companion.pause';
    try { paused=sessionStorage.getItem(pauseKey)==='1'; } catch {}
    function pause(value) {
      paused=value;
      // 货运演练只在当前页有效。打开本机助手时，保留原测算页的暂停偏好。
      if(document.body?.hasAttribute('data-shipping'))return;
      try { sessionStorage.setItem(pauseKey,value?'1':''); } catch {}
    }
    function clear() {
      silence();
      clearTimeout(idleTimer);
      if(compose.parentElement!==panel)panel.append(compose);
      cue=null;
      bubble.hidden=true;
      delete root.dataset.invitationTop;
    }
    function toggle(opened) {
      if(opened){
        panel.insertBefore(voice,compose.parentElement===panel?compose:null);
        if(compose.parentElement!==panel)panel.append(compose);
        clearTimeout(idleTimer);
        pause(false);
        bubble.hidden=true;
        delete root.dataset.invitationTop;
      }else {
        bubble.querySelector('[data-pause]').before(voice);
        clear();
      }
    }
    function engage() {
      silence();
      refresh();
      if(!cue || cue.identity!==current().identity)return;
      const start=cue.begin;
      open();
      if(start)start();
      root.querySelector('[data-companion-scroll]').scrollTop=0;
      root.querySelector('#companion-question').focus({preventScroll:true});
    }
    topic.addEventListener('click',()=>{
      refresh();
      if(cue?.topic && cue.identity===current().identity)
        askSuggestion(cue.topic,cue.projectId);
    });
    bubble.querySelector('[data-pause]').addEventListener('click',()=>{
      pause(true);
      clear();
      launcher.focus({preventScroll:true});
    });
    function describe(view, target) {
      const control=target?.closest('input,select,textarea') || target?.closest('label')?.control;
      const spec=control && (view.adapter?.fieldSpec?.(control) || window.HainanQuestionHelp?.forControl?.(control));
      const dialog=root.closest('dialog');
      if(dialog?.id==='lead-dialog' || (!dialog && target?.closest('.lead-board,[href="#lead-title"]'))){
        const article=dialog?.querySelector('[data-current-project]');
        if(article){
          const prompts={
            route:['想比较直达和经海南两条路线吗？我可以把这单的费用分开给你看。','这单两条路线的费用怎么算？','比路线'],
            quote:['你在算这单毛利。要一起核对报价、供货成本和还能承受的运费吗？','这单报价能留多少毛利？','算毛利'],
            supply:['你在看供货和物流。要从这笔采购的供货要求开始核对吗？','这单找谁供货？','看供货'],
            notice:['你在看这条公告。要我帮你先看要供什么货、有哪些交付要求吗？','这单要供什么？','看要求']
          };
          const [text,topic,action]=prompts[article.dataset.projectView]||prompts.notice;
          return {text,topic,action,projectId:article.dataset.currentProject};
        }
        if(target?.closest('[href="#story"]'))return {text:'说说你手里的货、准备在哪里加工、最后卖到哪里。我可以跟你一起填。'};
        return {text:'你在看采购订单。想先核对供货要求，还是估算这单走海南的交付成本？'};
      }
      const journey=view.adapter?.interactionPrompt && !dialog ? view.adapter.interactionPrompt(control) : null;
      if(spec?.tip){
        return {text:spec.tip,begin:journey?.begin,question:journey?.question};
      }
      const notice=target?.closest('[data-action="next"]') && document.getElementById('notice')?.textContent.trim();
      if(notice)return {text:notice};
      if(journey){
        const flow=target?.closest('[data-flow]')?.textContent.trim();
        return {text:(flow?'你选了“'+flow+'”。':'')+journey.question,begin:journey.begin,
          caption:!journey.begin&&!!document.querySelector('#work [data-doc-ready]')};
      }
      const suggestion=view.data.suggestions?.[0];
      if(suggestion)return {text:view.data.intro||view.label,topic:suggestion,action:'问这一步',caption:true};
      return {text:view.data.intro || '你想先核对这一步的哪一项？',caption:true};
    }
    function repeatsVisibleCaption(text){
      const dialog=root.closest('dialog');
      const note=dialog?dialog.querySelector('#supply-compare[open] .offer-hint'):
        document.querySelector('#export-quote:not([hidden]) #eq-description, #work [data-doc-ready] + [data-quote-warning] .journey-notes');
      if(!note||note.closest('[hidden]')||!note.getClientRects().length)return false;
      const r=note.getBoundingClientRect();
      const compact=value=>String(value||'').replace(/\s+/gu,'');
      return r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth&&
        !!compact(text)&&compact(text)===compact(note.textContent);
    }
    function present(target) {
      if(paused || launcher.matches(':active') || document.querySelector('dialog[data-companion-exclude][open]'))return;
      refresh();
      const view=current();
      if(!view?.adapter)return;
      // 读政策时选择情形即更新结论，保留手动提问入口，避免自动气泡盖住正文。
      if(view.scene==='policy')return;
      const next=describe(view,target);
      // 同一句已在表单上时只保留助手入口，不打断正在输入的回复、主动打开的对话和字段提示。
      if(next.caption&&root.dataset.open!=='true'&&!compose.contains(document.activeElement)&&repeatsVisibleCaption(next.text)){
        clear();
        return;
      }
      const changed=cue?.text!==next.text || cue?.identity!==view.identity;
      cue={...next,identity:view.identity};
      if(changed)speak(next.text);
      const intro=next.question && next.text!==next.question ? next.text+' '+next.question : next.text;
      cue.intro=intro;
      if(root.dataset.open==='true'){
        showIntro(intro);
        return;
      }
      if(message.textContent!==next.text)message.textContent=next.text;
      topic.hidden=!next.topic;
      topic.textContent=next.action||'';
      if(next.topic)topic.title=next.topic;
      if(compose.parentElement!==bubble)bubble.insertBefore(compose,message.nextSibling);
      const input=compose.querySelector('textarea');
      input.placeholder=next.begin?'直接回复，或问这一步…':'直接问小助手…';
      const first=bubble.hidden;
      bubble.hidden=false;
      if((first || changed) && !matchMedia('(prefers-reduced-motion: reduce)').matches){
        message.animate([{opacity:.35,transform:'translateY(4px)'},{opacity:1,transform:'none'}],{duration:180});
      }
      rest();
      // Keep the clicked control usable, especially above the phone keyboard.
      delete root.dataset.invitationTop;
      const rect=el=>el?.getBoundingClientRect();
      const modal=root.closest('dialog[open]');
      // 复选框本身可能在助手左边，整行说明仍是用户要读、能点击的区域。
      const control=target?.closest?.('label.check')||target;
      const live=control?.isConnected && (!modal||modal.contains(control)) && rect(control);
      const box=root.getBoundingClientRect();
      const obscured=r=>r && r.bottom>box.top && r.top<box.bottom && r.right>box.left && r.left<box.right;
      // 在弹窗里只避开本窗的操作，不根据已不可点击的背景按钮移动助手。
      const primary=rect(modal?modal.querySelector('.primary'):document.querySelector('#controls .next'));
      if((obscured(live) || obscured(primary)) && (!live || live.top>box.height+16) &&
          !root.hasAttribute('data-window-positioned')){
        const protectedRows=modal?[]:[...document.querySelectorAll('.ship-identity,[data-order-bar],#progress,.guide-mobile-open')];
        const edge=protectedRows.reduce((bottom,node)=>{
          const nav=rect(node);
          return nav.top<innerHeight && nav.bottom>0 && nav.left<box.right && nav.right>box.left?
            Math.max(bottom,nav.bottom+6):bottom;
        },0);
        root.style.setProperty('--tc-nav-bottom',Math.ceil(edge)+'px');
        root.dataset.invitationTop='true';
      }
      // 手机填写业务时保留助手按钮，避免从底部移开的自动邀请盖住标题或主线选择。
      const page=document.body.dataset.page;
      if(!modal && matchMedia('(max-width: 600px)').matches){
        const controls=page==='0'?'#title,#story,#story-lines,#controls':
          page==='1'?'#title,#intro,#work [data-flow],#work [data-lane-workbench] :is(input,button,summary),#controls .next':
          page==='4'?'#title,#intro,#work input:focus,#controls .next':
          page==='5'?'#title,#intro,#work,#controls':corrections;
        yieldTo(controls);
      }
    }
    // 失焦的 change 在按下、松开之间触发。自动提示不能在这时截走更正按钮的点击。
    const corrections='[data-domestic-fix], [data-domestic-row] :is(.needs-fix,[aria-invalid="true"],[data-deduction-issue])';
    function yieldTo(controls){
      if(bubble.hidden || root.dataset.open==='true' || bubble.contains(document.activeElement))return;
      // 助手头像与标题栏也会接收点击，必须把它们计入纠错时的遮挡范围。
      const invite=(controls===corrections?root:bubble).getBoundingClientRect();
      if([...document.querySelectorAll(controls)].some(el=>{
        if(!el.getClientRects().length)return false;
        const r=el.getBoundingClientRect();
        return r.bottom>invite.top&&r.top<invite.bottom&&r.right>invite.left&&r.left<invite.right;
      }))clear();
    }
    // 一边输入一边出现新错误时，之前已展开的邀请也要让位。
    document.addEventListener('input',e=>{
      if(!bubble.hidden && e.target.closest?.('[data-domestic-row]') && matchMedia('(max-width: 600px)').matches)
        yieldTo(corrections);
    });
    function schedule(target,point) {
      cancelAnimationFrame(frame);
      frame=requestAnimationFrame(()=>{
        try { present(target); if(point && !paused)signal(point); } finally { frame=null; }
      });
    }
    // Let the visitor scroll past the dock without waiting for its timeout.
    document.addEventListener('scroll',e=>{
      if(!bubble.hidden && !root.contains(e.target) && !bubble.contains(document.activeElement))clear();
    },true);
    const ignore='#tariff-companion,[data-companion-exclude],.question-help-trigger,.question-help-pop,input[type=password],input[type=file],[data-help-ask]';
    function interacted(e){
      const target=e.target;
      if(!e.isTrusted || !target.closest || target.closest(ignore))return;
      // 经营方案失焦可能发生在按下与松开“保存并比较”之间。让出编辑与结果区，保留主动对话和草稿。
      if(target.closest('#domesticDetail, #exclusionBox summary, #customAdvice')){
        cancelAnimationFrame(frame);
        frame=null;
        if(root.dataset.open!=='true')clear();
        return;
      }
      if(e.type==='focusin' && !target.matches('input:focus-visible,select:focus-visible,textarea:focus-visible'))return;
      schedule(target,e.type==='click' && e.detail ? {x:e.clientX,y:e.clientY} : null);
    }
    for(const event of ['click','change','focusin'])document.addEventListener(event,interacted,true);
    document.addEventListener('keydown',e=>{
      if(e.isTrusted && e.key==='Enter' && !e.isComposing && !e.target.closest(ignore))schedule(e.target);
      if(e.key==='Escape' && !bubble.hidden){
        const inside=bubble.contains(document.activeElement);
        clear();
        if(inside)launcher.focus({preventScroll:true});
      }
    });
    // A full-page link destroys the source document before its click can paint.
    if(document.referrer && new URL(document.referrer).origin===location.origin &&
       performance.getEntriesByType('navigation')[0]?.type==='navigate')schedule(null);
    function viewChanged(sameScene) {
      const wasVisible=!bubble.hidden;
      clear();
      if(wasVisible && sameScene && !frame)schedule(null);
    }
    return {viewChanged,toggle,intro:()=>cue?.intro,
      engage, readAnswer:text=>speak(text)};
  }
  return {mount};
})();
