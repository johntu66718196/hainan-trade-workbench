/* Only the local order comparison reads current figures. The tutor receives the public lesson. */
(() => {
  'use strict';
  const dataUrl = 'classroom-curriculum.json';
  const cacheKey = 'hainan-classroom-content-v1';
  const progressKey = 'hainan-classroom-progress-v1';
  // One topic per journey page: the six eligibility questions share the conditions page.
  // 主线九页各自对应的课。首页从网站的主线讲起：海南加工增值率。
  const topics = ['hainan-value','origin','valuation','hainan-value','valuation','hainan-value',
    'hainan-conditions','comparison','capstone'];
  const deskTopics = {calc:'hainan-value',routes:'comparison',policy:'declaration',ai:'hs',world:'eu'};
  const dialog = document.createElement('dialog');
  dialog.id='tariff-classroom';
  dialog.setAttribute('aria-labelledby','course-title');
  dialog.innerHTML='<div class="course-horizon" aria-hidden="true"></div><div class="course-veil" aria-hidden="true"></div>'+
    '<header class="course-header"><h2 id="course-title"><span class="course-sun" aria-hidden="true"><svg viewBox="0 0 48 48" fill="currentColor"><path d="M24 31.2C20.2 23.5 20.2 11.5 24 4c3.8 7.5 3.8 19.5 0 27.2zM22.6 31.2C22 20.5 14.2 12.3 4.8 16.6c7.6-.3 12.4 4.8 14.2 14.6zM25.4 31.2C26 20.5 33.8 12.3 43.2 16.6c-7.6-.3-12.4 4.8-14.2 14.6zM6.3 30.9h35.4a1.3 1.3 0 010 2.6H6.3a1.3 1.3 0 010-2.6zM12.1 37.4h23.8a1.1 1.1 0 010 2.2H12.1a1.1 1.1 0 010-2.2zM19 42.6h10a1 1 0 010 2H19a1 1 0 010-2z"/></svg></span> 海南税贸 <small>关税小课堂</small></h2>'+
    '<nav aria-label="课堂操作"><button type="button" data-course-action="motion" aria-label="暂停课堂动效" aria-pressed="false">暂停动效</button>'+
    '<button type="button" data-course-action="close">返回这笔测算 ↵</button></nav></header><div class="course-body"></div>';
  document.body.append(dialog);
  const body=dialog.querySelector('.course-body');
  const escape=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const action=(id,label,cls='')=>'<button type="button" class="'+cls+'" data-course-action="'+id+'">'+escape(label)+'</button>';
  const openButton=(id,label,cls='')=>'<button type="button" class="'+cls+'" data-course-open="'+escape(id)+'">'+escape(label)+'</button>';
  // Each rehearsal changes one fact from the published lesson. It never changes the order.
  const scenes={};
  const money=value=>new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2}).format(value)+' 元';
  function thresholdTax(imported,domestic,salePrice){
    return window.HainanCalc.calculate({sale:salePrice,materials:[{kind:'import',amount:imported},{kind:'domestic',amount:domestic}]}).tax;
  }
  function localFigures(){
    const f=window.HainanClassroomOrder?.figures?.();
    const label=f?.example?'你选的首页示例':f?.samplePrices?'本单含示例报价':
      f?.estimated&&Number.isFinite(f.sale)?'按你填的目标售价试算':'你正在算的这单';
    if(!f||![f.materialTotal,f.sale].some(Number.isFinite))
      return '<aside class="course-case" data-course-local><strong>'+label+'</strong><p>填好料件金额和内销价，就能在这里看到这单的增值率。</p></aside>';
    const available=value=>Number.isFinite(value)?money(value):'待填写';
    const otherFlow=['export','island','transit'].includes(f.flow);
    const rate=otherFlow?'这单的销售去向不适用内地销售门槛':Number.isFinite(f.rate)?
      window.HainanCalc.formatValueAddedRate(f.rate,f.pass,true)+'（'+(f.pass?'达到':'未达到')+' 30% 门槛）':
      f.materialTotal===0?'料件合计为零，无法计算比例':'待核算';
    return '<aside class="course-case" data-course-local><strong>'+label+'</strong><p>计入料件合计 '+available(f.materialTotal)+' · 整批内销价 '+available(f.sale)+'</p><p>加工增值率：'+rate+'</p></aside>';
  }
  function homeExercise(role,group){
    const v=window.HainanRoleJourney.presetValues(role);
    const tax=thresholdTax(v.imported,v.domestic,v.sale);
    if(!Number.isFinite(tax.rate))return null;
    const amounts={imported:v.imported,domestic:v.domestic,sale:v.sale};
    let scenario='进口料件 '+money(v.imported)+'，境内料件 '+money(v.domestic)+'，整批内销价 '+money(v.sale)+'。';
    let outcome,reason;
    if(group.focus==='profit'){
      const trial=window.HainanGuide.compareDutyTrial({mode:'paid',paid:v.quoteOrdinaryDuty,extra:v.extra,base:v.baseline});
      if(!Number.isFinite(trial.net)||tax.pass!==true)return null;
      scenario+='两条路线售价相同。假设可免进口关税 '+money(trial.duty)+'，海南新增费用 '+money(trial.extra)+'。';
      outcome=trial.net>0?'more':trial.net<0?'less':'same';
      reason='关税减免扣掉新增费用，'+(trial.net===0?'两条路线利润相同。':'走海南整批'+(trial.net>0?'多赚':'少赚')+money(Math.abs(trial.net))+'。');
    }else{
      outcome=!tax.pass?'below':Number(v.sale)===tax.minSale?'at':'above';
      reason='料件合计 '+money(tax.materialTotal)+'，最低内销价 '+money(tax.minSale)+'。'+
        (tax.pass?'这笔报价'+(outcome==='at'?'刚好达到':'超过')+'门槛。':'这笔报价还差 '+money(tax.gapSale)+'。');
    }
    const opts=group.options.map(o=>({...o,feedback:reason}));
    return {id:role.id,title:role.role,homeCase:true,question:group.question,scenario,hint:group.hint,options:opts,
      correctOptionId:outcome,explanation:reason,takeaway:group.focus==='profit'?'同一售价下，免下的关税还要扣掉新增费用。':'达到比例后，还要核对企业、备案和加工等条件。',
      ...(group.focus==='threshold'?{amounts}:{})};
  }
  async function loadHomeExercises(){
    const l=lesson('hainan-value');
    if(!l?.homeExercises?.length||l.practice?.some(row=>row.homeCase)||!navigator.onLine)return;
    try{
      const roles=await window.HainanRoleJourney.load();
      const extra=l.homeExercises.flatMap(group=>group.caseIds.map(id=>{
        const role=roles.find(r=>r.id===id);
        return role&&homeExercise(role,group);
      })).filter(Boolean);
      l.practice=[...l.practice.filter(row=>!row.homeCase),...extra];
      write(cacheKey,course);
    }catch{/* Core lessons are still available when the public example catalogue is offline. */}
  }
  let phase='explore', setting=0, sale=77, returnStage=null, closing=false;
  let motionPaused=false, enteredViaHistory=false, backPending=false, orderReview=null;
  function sceneFact() {
    if(lessonId==='hainan-value'){
      const tax=thresholdTax(500000,100000,Math.round(sale*10000)),reached=tax.pass;
      return ['',window.HainanCalc.formatValueAddedRate(tax.rate,tax.pass,true),'加工增值率',
        '料件 50 万＋10 万＝60 万元。增值 '+Number((sale-60).toFixed(1))+' 万元，'+
        (reached?'价格已达到 30% 门槛，接着核对其他条件。':'还差 '+Number((78-sale).toFixed(1))+' 万元内销价才到价格门槛。')];
    }
    return scenes[lessonId].states[setting];
  }
  // Use the same cut-paper cranes, waves and orbital traces as the active work order.
  // A fixed artwork coordinate system keeps the cutouts registered on narrow screens too.
  const animatedPrints={cargo:2,shore:3,arcade:4,launch:6,earth:8};
  let frame=0, sceneClock=0, previousFrame=0, movingLayer=null;
  function stopPrint(){
    cancelAnimationFrame(frame);frame=0;previousFrame=0;
  }
  function paintPrint(now){
    frame=0;
    if(!dialog.open||document.hidden||!movingLayer)return;
    const {canvas,ctx,art}=movingLayer;
    if(!previousFrame||now-previousFrame>=48||motionPaused){
      if(previousFrame && !motionPaused)sceneClock+=Math.min(150,now-previousFrame)/1000;
      previousFrame=now;
      ctx.clearRect(0,0,canvas.width,canvas.height);
      window.VoyageSceneMotion.draw(ctx,{scene:art,page:animatedPrints[art],time:sceneClock,width:canvas.width,height:canvas.height,reduced:false});
    }
    if(!motionPaused)frame=requestAnimationFrame(paintPrint);
  }
  function resumePrint(){stopPrint();if(movingLayer&&dialog.open)paintPrint(performance.now());}
  function backdrop() {
    const art=scenes[lessonId]?.art || 'harbor';
    dialog.dataset.art=art;
    dialog.classList.toggle('course-night',['earth','launch'].includes(art));
    const holder=dialog.querySelector('.course-horizon');
    if(holder.lastElementChild?.dataset.art===art){resumePrint();return;}
    const layer=document.createElement('div'),img=document.createElement('img');
    layer.className='course-print';layer.dataset.art=art;img.src=art+'.webp';img.alt='';layer.append(img);
    const old=holder.lastElementChild;
    holder.append(layer);
    if(!old)layer.classList.add('visible');
    stopPrint(); movingLayer=null;
    img.decode().then(()=>{
      if(layer!==holder.lastElementChild)return;
      layer.classList.add('visible');
      if(window.VoyageSceneMotion && animatedPrints[art]!==undefined){
        const canvas=document.createElement('canvas');canvas.width=1000;canvas.height=563;
        const ctx=canvas.getContext('2d');
        if(ctx){
          window.VoyageSceneMotion.prepare(art,img);layer.append(canvas);
          movingLayer={canvas,ctx,art};sceneClock=motionPaused?4:0;
          resumePrint();
        }
      }
    }).catch(()=>layer.classList.add('visible')).finally(()=>{
      if(old)setTimeout(()=>{if(old!==holder.lastElementChild)old.remove();},550);
    });
  }
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stopPrint();else resumePrint();});
  function setPhase(value){
    phase=value;
    renderLesson();
    focusHeading();
  }
  function controlsForScene(){
    if(lessonId==='hainan-value')return '<label class="course-slider" for="course-sale">整批内销价 <output for="course-sale">'+sale+' 万元</output></label>'+
      '<input type="range" id="course-sale" min="75" max="81" step="0.1" value="'+sale+'" aria-label="教学情景内销价（万元）">';
    return '<div class="course-changes" role="group" aria-label="改变教学情景">'+scenes[lessonId].states.map((s,i)=>
      '<button type="button" data-course-setting="'+i+'" aria-pressed="'+(setting===i)+'">'+escape(s[0])+'</button>').join('')+'</div>';
  }
  const scales={
    valuation:{labels:['19 万元','21 万元'],points:[.5,.9]},
    duty:{labels:['0 元','1 万元'],points:[.8,.5]},
    comparison:{labels:['多花 4 万元','净省 4 万元'],points:[.3,.9],mark:'持平'},
    'hainan-value':{labels:['25%','35%'],mark:'30% 门槛'}
  };
  function rigMarkup(){
    const rig=scenes[lessonId].rig;
    const paper=rig==='manifest'?'<i class="course-leaf back"></i><i class="course-leaf front"></i><i class="course-seal"></i>':
      rig==='route'?'<i class="course-line"></i><i class="course-beacon one"></i><i class="course-beacon two"></i><i class="course-vessel"></i>':
      '<i class="course-bars"></i><i class="course-tide"></i><i class="course-float"></i>';
    const scale=scales[lessonId];
    const marking=scale?.mark?'<i class="course-datum">'+scale.mark+'</i>':'';
    const ends=scale?'<div class="course-scale-ends" aria-hidden="true"><span>'+scale.labels[0]+'</span><span>'+scale.labels[1]+'</span></div>':'';
    return '<figure class="course-instrument" data-rig="'+rig+'"><div class="course-mechanism" aria-hidden="true">'+paper+marking+'</div>'+ends+
      '<figcaption><small data-course-meter-label></small><strong data-course-meter></strong></figcaption></figure>';
  }
  function noteCourse(fact){
    const l=exercise();if(!l||!dialog.open)return;
    const ref=course.sources.find(s=>l.sourceIds.includes(s.id));
    window.HainanContinuity?.observe(window.HainanCompanion?.scope?.(),{
      scene:'classroom',key:l.id,label:'关税小课堂',kind:'lesson',field:fact[2],
      title:l.title,value:[fact[0],fact[1]].filter(Boolean).join(' · '),url:ref?.url||''
    });
  }
  function updateRig(){
    const el=body.querySelector('.course-instrument');
    if(!el)return;
    const fact=sceneFact(),variable=lessonId==='hainan-value';
    el.dataset.setting=variable?(sale>=78?'1':'0'):String(setting);
    el.style.setProperty('--level',variable?((sale-75)/6):(scales[lessonId]?.points[setting]??0));
    el.querySelector('[data-course-meter]').textContent=fact[1];
    el.querySelector('[data-course-meter-label]').textContent=fact[2];
    body.querySelector('[data-course-consequence]').textContent=fact[3];
    for(const button of body.querySelectorAll('[data-course-setting]'))button.setAttribute('aria-pressed',String(Number(button.dataset.courseSetting)===setting));
    const output=body.querySelector('output[for="course-sale"]');
    if(output)output.textContent=sale+' 万元';
    noteCourse(fact);
    window.HainanCompanion?.refresh();
  }

  let course=null, loading=null, lessonId='', topic='', opener=null, session=null;
  let mode='map', review=[], attempt=null, memoryProgress={}, variantId='', publishedId='', unsaved=false;
  let published=new Map(), publicationRead=0;
  function read(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
  }
  function write(key,value) {
    try { localStorage.setItem(key,JSON.stringify(value)); } catch { /* This tab remains usable without storage. */ }
  }
  function valid(value) {
    return Array.isArray(value?.levels)&&value.levels.length&&Array.isArray(value.sources)&&
      Array.isArray(value.lessons)&&value.lessons.length&&value.lessons.every(l=>l.id&&l.title&&
      value.levels.some(level=>level.id===l.level)&&Array.isArray(l.options)&&l.options.some(o=>o.id===l.correctOptionId));
  }
  function adoptCourse(current){
    course=current;
    for(const l of course.lessons)if(l.rehearsal)scenes[l.id]=l.rehearsal;
  }
  async function load(){
    if(course)return course;
    if(!navigator.onLine){
      const stored=read(cacheKey);
      if(valid(stored)){adoptCourse(stored);return course;}
    }
    if(!loading)loading=(async()=>{
      try{
        const response=await fetch(dataUrl,{cache:'no-cache',credentials:'same-origin',signal:AbortSignal.timeout(8000)});
        if(!response.ok)throw Error();
        const current=await response.json();
        if(!valid(current))throw Error();
        adoptCourse(current);
        write(cacheKey,current);
      }catch{
        const stored=read(cacheKey);
        if(valid(stored))adoptCourse(stored);
      }finally{loading=null;}
      return course;
    })();
    return loading;
  }
  const lesson=id=>course?.lessons.find(l=>l.id===id);
  async function readPublished(){
    const sequence=++publicationRead;
    try{
      const res=await fetch('api/classroom/published',{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(7000)});
      if(!res.ok)throw Error('unavailable');
      const catalog=await res.json();
      if(sequence!==publicationRead||!catalog.ok||!Array.isArray(catalog.exercises))return;
      const next=new Map();
      for(const item of catalog.exercises){
        if(lesson(item.lessonId)&&typeof item.id==='string'&&Array.isArray(item.options)&&
           item.options.length>=2&&item.options.some(o=>o.id===item.correctOptionId))next.set(item.id,item);
      }
      if(publishedId && next.get(publishedId)?.revision!==published.get(publishedId)?.revision){
        published=next;renderMap(false);return;
      }
      published=next;
      if(dialog.open && mode==='map')renderMap(false);
      else if(dialog.open && lessonId&&!publishedId){
        for(const region of body.querySelectorAll('[data-course-published-links]'))
          region.innerHTML=publishedLinks(region.dataset.coursePublishedLinks);
      }
    }catch{
      if(sequence!==publicationRead)return;
      published.clear();
      if(publishedId && dialog.open)renderMap(false);
      else if(dialog.open)for(const region of body.querySelectorAll('[data-course-published-links]'))region.replaceChildren();
    }
  }
  function publishedLinks(parent=''){
    const rows=Array.from(published.values()).filter(item=>!parent||item.lessonId===parent);
    if(!rows.length)return '';
    return '<section class="course-published"><h4>随课练习</h4><div class="course-controls">'+rows.map(item=>
      '<button type="button" data-course-published="'+escape(item.id)+'">'+escape(item.title)+' ↗</button>').join('')+'</div></section>';
  }
  function showPublished(id){
    const item=published.get(id);
    if(!item)return;
    publishedId=id;lessonId=item.lessonId;variantId='';attempt=null;mode='lesson';phase='practice';
    renderLesson();focusHeading();
  }
  function exercise(){
    const l=lesson(lessonId);
    const extension=publishedId&&published.get(publishedId);
    if(extension)return {...l,...extension,hint:extension.hint||'先找出题设中改变结论的条件，再把各选项与这个条件对照。',takeaway:extension.explanation};
    const variant=variantId&&l.practice?.find(v=>v.id===variantId);
    return variant?{...l,...variant}:l;
  }
  const level=id=>course.levels.find(l=>l.id===id);
  const lessonKey=l=>JSON.stringify([l.question,l.correctOptionId,l.options.map(o=>[o.id,o.text])]);
  function progress(){
    const p=unsaved?memoryProgress:read(progressKey)||memoryProgress;
    return {mastered:{...p?.mastered},mistakes:{...p?.mistakes},attempts:{...p?.attempts},
      current:typeof p?.current==='string'?p.current:'',variant:p?.variant||'',hasVisited:p?.hasVisited===true};
  }
  function update(fn){
    const p=progress();fn(p);memoryProgress=p;
    try{localStorage.setItem(progressKey,JSON.stringify(p));unsaved=false;}catch{unsaved=true;}
    return p;
  }
  const thresholdLesson='hainan-value';
  const thresholdCases=()=>lesson(thresholdLesson)?.practice||[];
  const thresholdCase=id=>thresholdCases().find(row=>row.id===id);
  const passed=(l,p)=>p.mastered[l.id]===lessonKey(l);
  function unlocked(l,p){
    const i=course.levels.findIndex(x=>x.id===l.level);
    const prior=new Set(course.levels.slice(0,i).map(x=>x.id));
    return course.lessons.every(x=>!prior.has(x.level)||passed(x,p));
  }
  function progressBar(p){
    const count=course.lessons.filter(l=>passed(l,p)).length;
    return '<div class="course-progress"><span>已掌握 <b>'+count+'</b> / '+course.lessons.length+' 课</span><progress value="'+count+'" max="'+course.lessons.length+'" aria-label="已掌握课数"></progress></div>';
  }
  function focusHeading(){
    body.scrollTop=0;
    body.querySelector('h3')?.focus({preventScroll:true});
  }
  function renderMap(focus=true){
    mode='map';lessonId='';variantId='';publishedId='';attempt=null;review=[];
    backdrop(); dialog.dataset.surface='map';
    const p=progress(),done=course.lessons.every(l=>passed(l,p));
    const missed=course.lessons.filter(l=>p.mistakes[l.id]===lessonKey(l));
    const related=lesson(topic);
    const current=lesson(p.current);
    const first=course.lessons.find(l=>!passed(l,p)&&unlocked(l,p));
    const resume=current&&!passed(current,p)&&unlocked(current,p)?current:first;
    const intro=done?'<h3 tabindex="-1">已结业</h3><p>你已完成全部 '+course.lessons.length+' 课。可以重做错题，或从地图重新练习。</p>':'<h3 tabindex="-1">课程地图</h3>';
    const levels=course.levels.map((lv,i)=>{
      const items=course.lessons.filter(l=>l.level===lv.id);
      const available=items.length&&unlocked(items[0],p);
      const completed=items.filter(l=>passed(l,p)).length;
      const state=available?(completed===items.length?'已完成':completed+' / '+items.length+' 课'):'完成前一级后解锁';
      return '<section class="course-level"><div class="course-level-name"><h4>'+escape(lv.title)+'</h4><span>'+state+'</span></div><p>'+escape(lv.goal)+'</p><div class="course-tiles">'+items.map(l=>{
        const label=passed(l,p)?'已掌握':available?'练习':'预习';
        return '<button type="button" data-course-open="'+escape(l.id)+'"><strong>'+escape(l.title)+'</strong><small>'+label+'</small></button>';
      }).join('')+'</div></section>';
    }).join('');
    body.innerHTML='<div class="course-intro">'+intro+progressBar(p)+'<div class="course-controls">'+
      (resume?openButton(resume.id,(p.hasVisited?'继续学习 · ':'开始学习 · ')+resume.title,'course-primary'):'')+
      (thresholdCases().length?action('threshold','练一练 30% 门槛'):'')+
      (missed.length?action('review','复习错题（'+missed.length+'）'):'')+
      (done&&lesson('capstone')?.practice?.length?action('practice','换一题 · 毕业练习'):'')+'</div></div>'+
      '<div data-course-published-links="">'+publishedLinks()+'</div>'+(related?'<div class="course-topic" data-course-topic><span>本页相关</span>'+openButton(related.id,related.title+' ↗')+'</div>':'')+levels;
    window.HainanCompanion?.refresh();
    if(focus)focusHeading();
  }
  function sourceLinks(l){
    const ids=new Set(l.sourceIds);
    return course.sources.filter(src=>ids.has(src.id)&&/^https?:\/\//i.test(src.url)).map(src=>
      '<li><a rel="noopener noreferrer" target="_blank" href="'+escape(src.url)+'">'+escape(src.title)+' ↗</a><small>'+
      escape([src.issuer,src.locator].filter(Boolean).join(' · '))+'</small></li>').join('');
  }
  function showLesson(id,{reviewing=false,resume=false,variant='',stage=null}={}){
    const l=lesson(id);if(!l)return;publishedId='';
    
    const p=progress(), available=unlocked(l,p);
    mode=reviewing?'review':'lesson';lessonId=id;
    variantId=(id===thresholdLesson || passed(l,p)) && l.practice?.some(v=>v.id===variant)?variant:'';
    const test=exercise(),stored=p.attempts[test.id];
    attempt=resume&&stored?.revision===lessonKey(test)&&(available||thresholdCase(variantId))?{...stored}:null;
    if(available)update(x=>{
      x.current=id;x.variant=variantId;x.hasVisited=true;
      if(!resume)delete x.attempts[test.id];
    });
    phase=stage?.phase || (variantId||reviewing||attempt?.submitted?'practice':'explore');
    setting=stage?.setting===1?1:0; sale=stage?.sale??77;
    renderLesson();
    focusHeading();
  }
  function lessonApplication(parent,current){
    const application=parent.application;
    if(!application?.points?.length)return '<p>'+escape(current.takeaway)+'</p>';
    const button=orderReview?action('apply',orderReview.emptyLabel||application.label,'course-apply'):'';
    return '<aside class="course-application"><h4>这节课，回到业务里怎么用？</h4><ol>'+
      application.points.map(point=>'<li>'+escape(point)+'</li>').join('')+'</ol>'+button+'</aside>';
  }
  function renderLesson(){
    const p=progress(),parent=lesson(lessonId),l=exercise(),available=unlocked(parent,p),checked=attempt?.submitted===true;
    const option=l.options.find(o=>o.id===attempt?.choice);
    const correct=checked&&option?.id===l.correctOptionId;
    const selected=attempt?.choice||'';
    const source=sourceLinks(l);
    if(phase==='practice' && option)noteCourse([checked?'已提交':'已选择',option.text,'练习选项']);
    const feedback=checked&&option?'<section class="course-feedback '+(correct?'success':'again')+'" data-course-feedback role="status"><strong>'+
      (correct?'答对了':'再想一步')+'</strong><p>'+escape(option.feedback)+'</p>'+
      (correct?lessonApplication(parent,l):'')+'</section>':'';
    const currentIndex=course.lessons.indexOf(parent);
    const seriesIndex=thresholdCases().findIndex(row=>row.id===variantId);
    const nextLabel=seriesIndex>=0 && seriesIndex+1<thresholdCases().length?'下一道判断题 →':publishedId||variantId?'回到课程地图':mode==='review'?(review.length>1?'下一道错题':'结束复习'):
      !available?'回到课程地图':currentIndex===course.lessons.length-1?'查看学习进度':'下一课';
    backdrop();
    dialog.dataset.surface=phase;
    window.HainanCompanion?.refresh();
    const context='<div class="course-breadcrumb">'+action('map','课程航线')+(seriesIndex<0 && thresholdCases().length?action('threshold','练一练 30% 门槛'):'')+'<span>教学演示 · '+escape(level(l.level).title)+(mode==='review'?' · 错题复习':available?'':' · 预习')+'</span></div>';
    const meta=(publishedId?'':'<div data-course-published-links="'+escape(lessonId)+'">'+publishedLinks(lessonId)+'</div>')+'<div class="course-meta">'+
      (source?'<details class="course-source"><summary>本课依据</summary><ul>'+source+'</ul><small>'+escape([l.jurisdiction,l.asOf].filter(Boolean).join(' · '))+'</small></details>':'')+
      action('assistant',checked?'请关税小助手讲解我的选择':'问问关税小助手')+'</div>';
    const attrs='<article data-current-lesson="'+escape(parent.id)+'" data-current-variant="'+escape(variantId)+'" data-current-published="'+escape(publishedId)+'">';
    const scene=scenes[parent.id];
    if(phase==='explore'&&scene){
      body.innerHTML=context+attrs+'<div class="course-rehearsal"><div class="course-script"><h3 tabindex="-1">'+escape(l.title)+'</h3>'+
        '<p class="course-direction">'+escape(scene.prompt)+'</p>'+controlsForScene()+'</div>'+rigMarkup()+
        '<p class="course-reading" data-course-consequence role="status"></p></div>'+(parent.id===thresholdLesson?localFigures():'')+
        '<div class="course-controls">'+action('exercise','试着判断这票货 →','course-primary')+'</div>'+meta+'</article>';
      attachLessonHelp();
      updateRig();
      return;
    }
    body.innerHTML=context+attrs+'<div class="course-exam"><h3 tabindex="-1">'+escape(l.question)+'</h3>'+
      (seriesIndex>=0?'<div class="course-controls" aria-label="选择练习题">'+thresholdCases().map((row,i)=>'<button type="button" data-threshold-case="'+escape(row.id)+'" aria-pressed="'+(i===seriesIndex)+'">'+escape(row.homeCase?row.title:'P'+(i+1))+'</button>').join('')+'</div>':'')+
      '<p class="course-case">'+escape(l.scenario)+'</p>'+
      (seriesIndex>=0?'<p class="course-direction">'+(l.homeCase?'首页行业案例 · 金额和办理情况均为练习设定。':'比赛练习表 · 模拟金额。首题将报道举例的约数按精确值练习，未披露的境内采购假设为零。其余三题由首题推导。')+'</p>':'')+
      (!available&&!publishedId&&seriesIndex<0?'<p class="course-preview">可以先练这道题。完成前一级后再作答，可计入结业进度。</p>':'')+
      '<form data-course-quiz><fieldset aria-label="'+escape(l.question)+'">'+l.options.map((o,i)=>'<label class="course-option"><input type="radio" required name="course-choice" value="'+escape(o.id)+'"'+(o.id===selected?' checked':'')+(checked?' disabled':'')+'><b aria-hidden="true">'+String.fromCharCode(65+i)+'</b><span>'+escape(o.text)+'</span></label>').join('')+
      '</fieldset>'+feedback+'<div class="course-controls">'+(checked?correct?action('next',nextLabel,'course-primary'):action('retry','重新作答','course-primary'):'<button class="course-primary" type="submit" data-course-action="check">核对我的判断</button>')+
      (checked?'':action('hint','给我一点提示'))+(!publishedId&&parent.id==='capstone'&&passed(parent,p)&&parent.practice?.length?action('practice','换一题 · 毕业练习'):'')+'</div></form><p class="course-hint" data-course-hint role="status"></p>'+
      (variantId||publishedId?'':action('explore','↶ 回看演示'))+meta+'</div></article>';
    attachLessonHelp();
  }
  function attachLessonHelp(){
    const anchor=body.querySelector('.course-script h3, .course-exam h3');
    if(anchor)window.HainanBranchQuestionHelp?.classroom(anchor,lessonId,exercise(),!!publishedId);
  }
  window.addEventListener('hainan-branch-question-help-ready',attachLessonHelp,{once:true});
  function rememberAttempt(){
    const parent=lesson(lessonId);
    if(publishedId||!parent||(!thresholdCase(variantId)&&!unlocked(parent,progress())))return;
    const l=exercise();
    update(p=>{
      p.current=parent.id;p.variant=variantId;p.hasVisited=true;
      if(attempt)p.attempts[l.id]={...attempt,revision:lessonKey(l)};
      else delete p.attempts[l.id];
    });
  }
  function check(){
    const parent=lesson(lessonId),answer=body.querySelector('[name=course-choice]:checked');
    if(!parent||!answer||attempt?.submitted)return;
    const l=exercise();
    
    attempt={choice:answer.value,submitted:true};
    if(!publishedId&&(thresholdCase(variantId)||unlocked(parent,progress()))){
      update(p=>{
        p.current=parent.id;p.variant=variantId;p.hasVisited=true;p.attempts[l.id]={...attempt,revision:lessonKey(l)};
        if(!variantId){
          if(answer.value===l.correctOptionId)p.mastered[l.id]=lessonKey(l);
          else p.mistakes[l.id]=lessonKey(l);
        }
      });
    }
    renderLesson();
    body.querySelector('[data-course-feedback]').setAttribute('tabindex','-1');
    body.querySelector('[data-course-feedback]').focus({preventScroll:true});
  }
  function next(){
    const l=lesson(lessonId),p=progress();
    if(thresholdCase(variantId)){
      const items=thresholdCases(),i=items.findIndex(row=>row.id===variantId);
      if(items[i+1]){showLesson(thresholdLesson,{variant:items[i+1].id});return;}
    }
    if(variantId||publishedId){renderMap();return;}
    if(mode==='review'){
      review.shift();
      if(review.length)showLesson(review[0],{reviewing:true});else renderMap();
      return;
    }
    if(!unlocked(l,p)){renderMap();return;}
    const pending=course.lessons.filter(x=>!passed(x,p)&&unlocked(x,p));
    const following=pending.find(x=>course.lessons.indexOf(x)>course.lessons.indexOf(l))||pending[0];
    if(following)showLesson(following.id);else renderMap();
  }
  // Reject business information before a request is created. Only the learner's
  // deliberately entered, general course question can leave the classroom.
  function privateQuestion(q){
    return globalThis.HainanContactPrivacy.has(q)||/[\w.+-]+@[\w.-]+|(?:\+?86[- ]?)?1[3-9]\d{9}|[A-Z\d]{12,}|https?:\/\/|身份证(?:号|是)|住址|信用代码(?:是|为)|银行账号|客户(?:是|叫|名称)|公司名(?:是|为)|有限公司|集团公司|我(?:们)?(?:公司|这单|这票|司|的订单)|(?:本票|这单|这票|本批).{0,20}(?:客户|实付|报价|成交)|(?:采购单价|报价|合同价)\s*(?:是|为)?\s*[\d一二两三四五六七八九十百千万]/u.test(q);
  }
  function courseContext(){
    const l=exercise();
    if(!l || dialog.dataset.surface==='loading')return {key:'map',label:'关税小课堂',intro:'第一次学关税，可以从“商品归类”开始。',suggestions:['我该从哪节课开始？']};
    const rehearsing=phase==='explore' && !!scenes[lessonId];
    const choice=l.options.find(o=>o.id===attempt?.choice);
    const packet={lessonId,action:!rehearsing && attempt?.submitted?'explain':'hint',phase:rehearsing?'explore':'practice'};
    if(variantId)packet.variantId=variantId;
    if(publishedId){packet.publishedId=publishedId;packet.revision=String(published.get(publishedId).revision);}
    if(rehearsing){
      if(lessonId==='hainan-value')packet.saleTenths=String(Math.round(sale*10));
      else packet.setting=String(setting);
    }else if(choice)packet.choiceId=choice.id;
    const fact=rehearsing?sceneFact():null;
    const reading=fact?[fact[0],fact[2]+' '+fact[1],fact[3]].filter(Boolean).join('。'):choice?
      '你选择了「'+choice.text+'」。'+(attempt.submitted?choice.feedback:l.hint):l.hint;
    const refs=new Set(l.sourceIds);
    const selectedLabel=!rehearsing && choice ? '选项 '+String.fromCharCode(65+l.options.indexOf(choice)) : '';
    const selectedReview=selectedLabel ? selectedLabel+'「'+choice.text+'」'+
      (choice.id===l.correctOptionId?'判断正确。':'判断有误。')+choice.feedback : '';
    return {key:JSON.stringify(packet),label:selectedLabel?l.title+' · '+selectedLabel:l.title,
      intro:rehearsing?reading:(selectedLabel?selectedLabel+' · '+choice.text:l.question),selectedReview,practiceHint:l.hint,
      suggestions:rehearsing?['为什么会出现这个结果？','换一个条件会怎样？']:[choice?'我选的这项该怎么判断？':'给我一个思路','这题有什么依据？'],
      packet,reading,workedExample:!!l.amounts,explanation:l.explanation,objective:l.objective,other:rehearsing&&scenes[lessonId].states[1-setting]?.[3],
      links:(publishedId&&Array.isArray(l.sources)?l.sources:course.sources.filter(src=>refs.has(src.id))).map(src=>({title:src.title,url:src.url}))};
  }
  function practiceHelp(question,ctx){
    if(ctx.packet?.phase!=='practice')return null;
    const q=question.normalize('NFKC').trim();
    if(q==='给我一个思路' && ctx.practiceHint){
      return {answer:ctx.practiceHint,source:'关税小助手 · 本课讲义',links:ctx.links};
    }
    const subject='(?:我(?:刚才)?(?:选|答)(?:的|了)?(?:这)?|这|该|当前)(?:一?个|一)?(?:项|选项|答案|选择)?';
    const judgment='(?:到底|究竟|是)?(?:对不对|对了吗|对的?吗|正确吗|错在哪|为什么[对错]|该?怎么判断)';
    if(!new RegExp('^(?:请|帮我|请帮我)?(?:'+subject+judgment+'|为什么我(?:会)?(?:选|答)[对错](?:了)?)[呢呀啊吗?。!\\s]*$','u').test(q))return null;
    return {answer:ctx.selectedReview||'请先在左边选一项，我会按你选的理由讲解。',source:'关税小助手 · 本题选项',links:ctx.links};
  }
  async function askCourse(question,{signal,context:ctx,decision}){
    const q=question.normalize('NFKC').trim();
    if(!ctx.packet)return {source:'课程航线',answer:'第一次学习可以从商品归类开始。选一节课，先改变一个条件观察结果，再用同一笔教学业务练习。已学过的课程可以从课程地图重进。'};
    const links=ctx.links;
    if(!q||q.length>240)return {answer:'这次先问一个 240 字以内的问题，方便围绕这一点讲清楚。',source:'本机',links};
    if(privateQuestion(q))return {answer:'课堂可以直接用题里的数字。实际报价和联系方式留在你自己的测算里，去掉这些信息就能继续问。',source:'本机',links};
    if(decision?.localOnly){
      if(ctx.workedExample){
        const askingForHint=/提示|思路/.test(q);
        return {answer:askingForHint?ctx.reading:ctx.explanation,source:'关税小助手 · 本题演算',links};
      }
      if(/(?:选|用|确定|判断).{0,8}税率/.test(q)&&/完税价格|计税价格/.test(q)){
        const duty=lesson('duty');
        const refs=new Set(duty?.sourceIds);
        return {answer:'先查商品税号，再按原产地和申报日期查适用税率。完税价格用来计算税额，单凭一个价格选不出税率。',source:'关税小助手 · 本课讲义',links:course.sources.filter(s=>refs.has(s.id)).map(s=>({title:s.title,url:s.url}))};
      }
      return {answer:ctx.reading||ctx.explanation,source:'关税小助手 · 本课讲义',links};
    }
    const packet={...ctx.packet,question:q};
    const localText=ctx.reading+(/换|另一|不同|改变|对比/.test(q)&&ctx.other?'\n\n另一种情形是：'+ctx.other:
      packet.phase==='practice'&&packet.action==='explain'?'\n\n'+ctx.explanation:'');
    try{
      const timeout=AbortSignal.timeout(65000);
      const response=await fetch('api/classroom/guide',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(packet),credentials:'same-origin',signal:signal?AbortSignal.any([signal,timeout]):timeout});
      const data=await response.json();
      if(response.ok&&data.ok&&data.engine==='deepseek-harness'&&data.receipt?.id&&data.guidance){
        const refs=Array.isArray(data.sources)?data.sources:data.source?[data.source]:links;
        return {answer:data.guidance,source:'在线讲解 · 本课讲义',links:refs.map(r=>({title:r.title,url:r.url})),};
      }
      if(response.status===400 && packet.publishedId){readPublished();return {answer:'这道练习刚刚更新或下架了。回到课程地图，就能看到现在可以做的题。',source:'课堂版本'};}
      return {answer:localText,source:({'billing_unavailable':'在线解读额度已用完','authentication_failed':'在线解读服务尚未就绪','rate_limited':'在线解读服务繁忙'}[data.providerStatus]||'在线解读暂不可用')+' · 当前课堂示例',links};
    }catch(error){
      if(signal?.aborted)throw error;
      return {answer:localText,source:'在线助手暂未连通 · 当前课堂示例',links};
    }
  }
  window.HainanCompanion?.register('classroom',{context:courseContext,practiceHelp,ask:askCourse,
    lessonQuestion(q,ctx){
      if(/换个话题|题外|与本课无关|先不谈这题/.test(q))return false;
      if (/^(?:为什么|怎么)(?:正好|刚好|还差一点)(?:到|没到|达到)(?:了)?门槛[呢吗？?。]*$/.test(q) && ctx.packet?.lessonId==='hainan-value') return true;
      if (/^这里(?:是)?为什么[呢呀？?。]*$/.test(q)) return true;
      return (ctx.label&&q.includes(ctx.label))||/这(?:道|一)?题|这(?:一)?课|本(?:题|课)|[哪这那]个选项|这(?:一)?项|选项\s*[A-D]|我(?:刚才)?选的|题(?:中|里|目)|讲义|这(?:一)?步怎么算|^为?什么[？?]?$|^为什么[呢？?]*$/.test(q);
    }});
  async function enter(button,requested=''){
    if(dialog.open){
      if(course&&thresholdCase(requested))showLesson(thresholdLesson,{variant:requested});
      else if(course&&lesson(requested))showLesson(requested,{resume:!passed(lesson(requested),progress())});
      return;
    }
    opener=button; closing=false;backPending=false;
    orderReview=window.HainanClassroomOrder?.reviewCurrent?.()||null;
    motionPaused=document.documentElement.dataset.voyageMotion==='paused' || matchMedia('(prefers-reduced-motion: reduce)').matches;
    reflectMotion();
    const requestedURL=new URL(location.href);
    if(!history.state?.tariffCourseBranch){
      const prior={...history.state};
      const courseURL=new URL(requestedURL);
      if(requestedURL.searchParams.get('classroom')==='1'){
        requestedURL.searchParams.delete('classroom');requestedURL.searchParams.delete('lesson');history.replaceState(prior,'',requestedURL);
      }else courseURL.searchParams.set('classroom','1');
      if(requested)courseURL.searchParams.set('lesson',requested);
      history.pushState({...prior,tariffCourseBranch:true},'',courseURL);
    }
    enteredViaHistory=true;
    dialog.querySelector('[data-course-action="close"]').textContent=button?.closest?.('#industry-cases')?'返回这笔业务 ↵':'返回这笔测算 ↵';
    const page=document.body.dataset.page;
    // On the conditions page the lesson follows the row being answered.
    const rowTopic={filing:'declaration',exceptions:'remedies',regime:'duty'}[document.body.dataset.condition];
    topic=page!==undefined?(rowTopic||topics[Number(page)]):(deskTopics[location.hash.slice(1)]||'hainan-value');
    dialog.dataset.surface='loading'; backdrop();
    dialog.showModal();window.HainanCompanion?.refresh();
    body.innerHTML='<p role="status">正在打开课堂…</p>';
    const ready=await load();
    if(!dialog.open)return;
    if(!ready){body.innerHTML='<p role="status">课程资料暂未载入。请连接网络重试，读过的课程可在本机使用。</p>'+action('reload','重新载入');return;}
    await loadHomeExercises();
    if(!dialog.open)return;
    readPublished();
    if(thresholdCase(requested))showLesson(thresholdLesson,{variant:requested});
    else if(lesson(requested))showLesson(requested,{resume:!passed(lesson(requested),progress())});
    else if(session?.topic===topic&&session.lesson&&lesson(session.lesson))showLesson(session.lesson,{resume:true,variant:session.variant,reviewing:session.reviewing,stage:returnStage});
    else if(lesson(topic))showLesson(topic,{resume:true});
    else renderMap();
  }
  function reflectMotion(){
    dialog.classList.toggle('course-still',motionPaused);
    const toggle=dialog.querySelector('[data-course-action=motion]');
    toggle.setAttribute('aria-pressed',String(motionPaused));
    toggle.setAttribute('aria-label',motionPaused?'播放课堂动效':'暂停课堂动效');
    toggle.textContent=motionPaused?'播放动效':'暂停动效';
    resumePrint();
  }
  function finishClose(){
    if(!dialog.open || closing)return;
    closing=true;
    dialog.classList.add('course-leaving');
    const reduce=motionPaused;
    setTimeout(()=>{dialog.close();dialog.classList.remove('course-leaving');closing=false;},reduce?0:240);
  }
  function leave(){
    if(backPending||closing)return;
    if(enteredViaHistory && history.state?.tariffCourseBranch){backPending=true;history.back();}
    else finishClose();
  }
  dialog.addEventListener('cancel',e=>{e.preventDefault();leave();});
  window.addEventListener('popstate',()=>{
    backPending=false;
    if(dialog.open && !history.state?.tariffCourseBranch){enteredViaHistory=false;finishClose();}
    else if(!dialog.open && history.state?.tariffCourseBranch)enter(document.activeElement,new URL(location.href).searchParams.get('lesson')||'');
  });
  document.addEventListener('click',e=>{
    const button=e.target.closest('[data-classroom-launch]');
    if(button)enter(button,button.dataset.lessonId||'');
  });
  window.addEventListener('hainan:classroom',e=>enter(document.activeElement,typeof e.detail?.lessonId==='string'?e.detail.lessonId:''));
  dialog.addEventListener('close',()=>{
    stopPrint();window.HainanCompanion?.refresh();
    returnStage={phase,setting,sale};
    session=publishedId?null:{topic,lesson:lessonId,variant:variantId,reviewing:mode==='review'};
    const here=new URL(location.href);
    if(here.searchParams.get('classroom')==='1'){here.searchParams.delete('classroom');here.searchParams.delete('lesson');history.replaceState(history.state,'',here);}
    const visible=button=>button?.isConnected&&button.getClientRects().length>0;
    const target=visible(opener)?opener:[...document.querySelectorAll('[data-classroom-launch],[data-action="radio"]')].find(visible);
    if(target)target.focus({preventScroll:true});
  });
  dialog.addEventListener('keydown',e=>e.stopPropagation());
  dialog.addEventListener('input',e=>{
    if(e.target.id==='course-sale'){sale=Number(e.target.value);updateRig();}
  });
  dialog.addEventListener('change',e=>{
    if(e.target.name==='course-choice'&&!attempt?.submitted){attempt={choice:e.target.value,submitted:false};rememberAttempt();const option=exercise().options.find(o=>o.id===e.target.value);if(option)noteCourse(['已选择',option.text,'练习选项']);window.HainanCompanion?.refresh();}
  });
  dialog.addEventListener('submit',e=>{
    e.preventDefault();e.stopPropagation();
    if(e.target.matches('[data-course-quiz]'))check();
  });
  dialog.addEventListener('click',e=>{
    const b=e.target.closest('button');if(!b)return;
    if(thresholdCase(b.dataset.thresholdCase)){showLesson(thresholdLesson,{variant:b.dataset.thresholdCase});return;}
    if(b.dataset.coursePublished){showPublished(b.dataset.coursePublished);return;}
    if(b.dataset.courseOpen){const l=lesson(b.dataset.courseOpen);if(l)showLesson(l.id,{resume:!passed(l,progress())});return;}
    if(b.dataset.courseSetting!==undefined){
      setting=Number(b.dataset.courseSetting);updateRig();return;
    }
    switch(b.dataset.courseAction){
      case 'threshold':if(thresholdCases().length)showLesson(thresholdLesson,{variant:thresholdCases()[0].id});break;
      case 'exercise':setPhase('practice');break;
      case 'explore':setPhase('explore');break;
      case 'motion':motionPaused=!motionPaused;reflectMotion();break;
      case 'apply':{
        const target=lesson(lessonId)?.application, reviewer=orderReview;
        if(!target||!reviewer||closing||backPending)break;
        dialog.addEventListener('close',()=>reviewer.open(target),{once:true});
        leave();break;
      }
      case 'close':leave();break;
      case 'reload':load().then(ready=>{if(ready&&dialog.open)showLesson(lesson(topic)?topic:course.lessons[0].id);});break;
      case 'map':renderMap();readPublished();break;
      case 'hint':window.HainanCompanion?.open('给我一个思路');break;
      case 'retry':attempt=null;rememberAttempt();renderLesson();body.querySelector('[name=course-choice]').focus();break;
      case 'review':review=course.lessons.filter(l=>progress().mistakes[l.id]===lessonKey(l)).map(l=>l.id);if(review.length)showLesson(review[0],{reviewing:true});break;
      case 'practice':{
        const l=lesson('capstone');
        if(l?.practice?.length&&passed(l,progress())){
          const i=l.practice.findIndex(v=>v.id===variantId);
          showLesson(l.id,{variant:l.practice[(i+1)%l.practice.length].id});
        }
        break;
      }
      case 'next':next();break;
      case 'assistant':window.HainanCompanion?.open(attempt?.submitted?'我选的这项该怎么判断？':undefined);break;
    }
  });
  window.addEventListener('hainan:classroom-published',()=>{if(dialog.open&&course)readPublished();});
  window.addEventListener('focus',()=>{if(dialog.open&&course)readPublished();});
  if(new URLSearchParams(location.search).get('classroom')==='1'){
    const launch=()=>enter(document.querySelector('[data-classroom-launch]'),new URLSearchParams(location.search).get('lesson')||'');
    if(document.readyState==='complete')launch();else window.addEventListener('DOMContentLoaded',launch,{once:true});
  }
})();
