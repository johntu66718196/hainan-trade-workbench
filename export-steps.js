// 每步保留一个业务问题。输入仍由本单原来的编辑器和存储层负责。
(function(root) {
  'use strict';
  const pages={
    batch:['这批货有多少？','填写同一批货的数量和单位，例如 100 件。',['qty','unit']],
    price:['客户愿意出什么价？','没出价可只选币种。换币种后请核对单价，重新填写外币汇率。',['currency','price','fx']],
    cost:['备好这批货要花多少钱？','填整批人民币金额。共同费用只算一次，没有填 0。目标毛利率可以稍后填。',['goods','common','target']],
    routeA:['方案 A 要另付多少钱？','填整批人民币费用。还没问清可以留空，确认没有填 0。',['labelA','scopeA','feeA']],
    routeB:['另一条路线的费用呢？','用相同交货地点和费用范围比较，只计这条路另外要付的金额。',['labelB','scopeB','feeB']],
    time:['交货还来得及吗？','从同一天起算，含备货到交付的全部时间。只知道一条就先填一条。',['deadline','daysA','daysB']],
    funding:['收尾款前要垫多少钱？','按尾款前付清成本试算。没有预付填 0。手头的钱如果已含首款，下面也会单独核对。',['deposit','funds']],
    recipient:['这次写给谁？','只准备草稿。文字留在当前页，请在离开前复制或保存。'],
    cargo:['交什么货，送到哪里？','这里只写对方可以看到的货物和交货点。'],
    pickup:['货代从哪里提货？','写清包装、毛重和体积，方便货代核算全程费用。'],
    offer:['打算向客户报多少？','报出单价由你填写，内部底价不会自动带入。'],
    pricing:['客户按什么单位要价？','只调整这份回信的计价方式。本单原有数量和客户还价不变。'],
    terms:['双方要约定哪些条件？','明确谁付哪些费用、何时起算交期和怎样收款。'],
    preview:['核对对外草稿',''],
    result:['这单怎么算？',''],
    home:['这单出口，先解决什么？','']
  };
  const names={batch:'数量和单位',price:'客户单价',cost:'整批成本',routeA:'方案 A',routeB:'方案 B',time:'交期',funding:'垫资',result:'试算结果'};
  const labels={quote:'算报价和毛利',timing:'比运费和交期',letter:'准备对外回复',funding:'估算要垫多少钱',result:'查看本单试算'};
  const action=(box,text,id='')=>{
    const el=document.createElement('button');
    el.type='button';el.textContent=text;
    if(id)el.id=id;
    box.append(el);
    return el;
  };

  function mount(host,ui,{orderId,stage,info}){
    const controller=new AbortController();
    const listen=(el,name,fn)=>el.addEventListener(name,fn,{signal:controller.signal});
    const letter=root.HainanExportCorrespondence?.mount(host,orderId,()=>{
      if(track!=='letter')return;
      if(current()==='preview'&&path.includes('offer'))index=path.indexOf('offer');
      if(current()!=='offer')return;
      if(path[index-1]==='pricing')index--;
      else path.splice(index,0,'pricing');
      draw();
    });
    const bottom=document.createElement('div');
    bottom.className='eq-nav';
    const back=action(bottom,'上一步','eq-back');
    const home=action(bottom,'换个问题','eq-home');
    const next=action(bottom,'下一步 →','eq-next');
    const jump=document.createElement('details');
    jump.id='eq-jump';
    const caption=document.createElement('summary');
    caption.textContent='查看或修改已填内容';
    jump.append(caption);
    const links=document.createElement('div');
    jump.append(links);
    host.append(bottom,jump);
    let datesOpen=false,accountsOpen=false,exchangeOpen=false;
    const accounts=root.HainanReceivableView?.mount(host,{orderId,back(){
      accountsOpen=false;
      ui.step.hidden=ui.title.hidden=false;
      draw();
    }});
    function openAccounts(){
      if(!accounts||accountsOpen||datesOpen||exchangeOpen||!host.isConnected||host.closest('[hidden]'))return false;
      accountsOpen=true;
      host.dataset.exportStep='receivable';
      closeNote();
      letter.show('');
      for(const block of [ui.step,ui.title,ui.help,ui.form,ui.choices,ui.status,ui.results,bottom,jump,checkDates])block.hidden=true;
      accounts.open(letter.language());
      root.dispatchEvent(new CustomEvent('export-step-change',{detail:{step:'receivable',orderId}}));
      return true;
    }
    const unbind=root.HainanExportDecision?.bindReceivable?.(orderId,()=>accountsOpen?accounts.current():null,openAccounts);
    const noteId=String(stage?.acceptedStory||stage?.story||'').startsWith('模拟询单｜')?'':orderId;
    const dates=root.HainanScheduleView?.mount(host,{orderId:noteId,
      read:()=>root.HainanExportDecision?.read(orderId),
      back(){
        datesOpen=false;
        dates.hide();
        ui.step.hidden=ui.title.hidden=false;
        draw(false);
        checkDates.focus();
      }
    });
    const checkDates=action(host,'按客户的截止日期核对','eq-check-dates');
    bottom.before(checkDates);
    listen(checkDates,'click',()=>{
      if(!dates||datesOpen||accountsOpen||exchangeOpen)return;
      datesOpen=true;
      closeNote();
      host.dataset.exportStep='calendar';
      for(const block of [ui.step,ui.title,ui.help,ui.form,ui.choices,ui.status,ui.results,bottom,jump,checkDates])block.hidden=true;
      dates.open();
      root.dispatchEvent(new CustomEvent('export-step-change',{detail:{step:'calendar',orderId}}));
    });
    const details=host.querySelector('#eq-breakdown');
    const exchange=root.HainanExchangeView?.mount(host,{orderId:noteId,read:()=>root.HainanExportDecision.read(orderId),back(){
      exchangeOpen=false;
      ui.step.hidden=ui.title.hidden=false;
      draw(false);
      (current()==='result'&&details.open&&!checkFx.hidden?checkFx:ui.title).focus({preventScroll:true});
    }});
    const checkFx=action(details,'换个汇率，毛利会差多少？','eq-check-fx');
    const detailCaption=details.querySelector('summary');
    const noteSlot=document.createElement('div');
    let inside;
    detailCaption.after(checkFx,noteSlot);
    function closeNote(){inside?.destroy();inside=null;}
    function mountNote(){
      closeNote();
      if(!noteId||!ui.result||ui.status.classList.contains('eq-error'))return;
      inside=root.HainanTradeNoteView?.mount(noteSlot,{orderId,type:'sale',raw:data(),read(){
        const next=root.HainanExportDecision.read(orderId);
        return current()==='result'&&!next?.local&&next?.raw?{orderId,raw:next.raw}:null;
      }});
    }
    const available=()=>!!exchange&&!datesOpen&&!accountsOpen&&!exchangeOpen&&host.isConnected&&!host.closest('[hidden]');
    function openExchange(request){
      if(!available()||!exchange.open(request))return false;
      exchangeOpen=true;
      closeNote();
      host.dataset.exportStep='exchange';
      letter?.show('');
      for(const block of [ui.step,ui.title,ui.help,ui.form,ui.choices,ui.status,ui.results,bottom,jump,checkDates])block.hidden=true;
      root.dispatchEvent(new CustomEvent('export-step-change',{detail:{step:'exchange',orderId}}));
      host.scrollIntoView({block:'nearest'});
      return true;
    }
    listen(checkFx,'click',()=>openExchange());
    const unbindFx=root.HainanExportDecision?.bindExchange?.(orderId,available,openExchange,()=>exchangeOpen?exchange.context():null);
    const taskButtons=new Map();
    for(const key of ['quote','timing','letter','funding','result']){
      const button=action(ui.choices,labels[key]);
      button.dataset.eqTask=key;
      taskButtons.set(key,button);
      listen(button,'click',()=>begin(key));
    }
    let track='',path=['home'],index=0,draftPath=null;
    const current=()=>path[index];
    const data=()=>ui.raw||{};
    const filled=key=>!!data()[key]?.trim();
    const saved=()=>['qty','price','goods','feeA','feeB','daysA','daysB','deadline','common','target'].some(filled);
    const stepKeys=page=>{
      if(page==='sendTime'){
        const via=letter.via()||'A';
        return ['scope'+via,'days'+via];
      }
      if(page==='currency')return ['currency','fx'];
      return pages[page]?.[2]||[];
    };
    function begin(task){
      if(task==='letter'&&track==='funding'&&current()==='result'&&draftPath){
        track='letter';
        path=draftPath.slice();
        index=path.length-1;
        draw();
        return;
      }
      track=task;
      if(task==='letter'){draftPath=null;path=['recipient','cargo'];}
      else if(task==='quote')path=['batch','price','cost','routeA','result'];
      else if(task==='timing'){
        // 前一问已经报过费用的路线，只在发生错误或用户主动修改时再展开。
        const needs=id=>!filled('fee'+id)||ui.result?.errors?.['fee'+id]||ui.result?.errors?.['scope'+id];
        path=['time',...['A','B'].filter(needs).map(id=>'route'+id),'result'];
      }
      else if(task==='funding')path=['funding','result'];
      else path=[task];
      index=0;
      draw();
    }
    function direct(key){
      if(!Object.hasOwn(names,key))return;
      if(track==='letter'&&key!=='result'){
        // 编辑草稿所依据的订单数字后，仍可回到当前草稿核对。
        path.splice(index+1,0,key,current());
        index++;
      }else{
        track=key==='time'?'timing':'result';
        path=key==='result'?['result']:[key,'result'];
        index=0;
      }
      draw();
    }
    for(const [key,text] of Object.entries(names)){
      const button=action(links,text);
      button.dataset.eqStep=key;
      listen(button,'click',()=>direct(key));
    }
    function reset(){
      path=['home'];track='';index=0;draw();
    }
    function forward(){
      const page=current();
      if(page==='pricing'&&!letter.checkBilling())return;
      const invalid=stepKeys(page).find(key=>ui.fields[key].control.getAttribute('aria-invalid')==='true');
      if(invalid){
        ui.fields[invalid].control.focus();
        return;
      }
      if(track==='letter'&&page==='recipient'){
        if(letter.kind()==='receivable'){
          openAccounts();
          return;
        }
        const needsBatch=!filled('qty')||!filled('unit');
        const customer=letter.kind()==='customer';
        path=['recipient',...(needsBatch?['batch']:[]),'cargo',
          ...(customer?[...(!filled('currency')?['currency']:[]),'offer','terms']:['pickup']),'preview'];
        index=0;
      }
      if(page==='offer'){
        const via=letter.via();
        const complete=via&&filled('days'+via)&&(!filled('scope'+via)||data()['scope'+via]==='full');
        path.splice(index+1,path.length,...(via&&!complete?['sendTime']:[]),'terms','preview');
      }
      if(index+1<path.length){index++;draw();}
    }
    function sync(){
      if(datesOpen||accountsOpen||exchangeOpen){
        ui.status.hidden=ui.results.hidden=true;
        if(datesOpen)dates.refresh();
        if(accountsOpen)accounts.refresh();
        if(exchangeOpen)exchange.refresh();
        return;
      }
      const page=current(),landing=page==='home',done=page==='result';
      if(done)mountNote();else closeNote();
      checkFx.hidden=!exchange||!done||!root.HainanExportExchange?.basis(data()).ok||
        !ui.result?.options.some(row=>row.cost!==null)||ui.status.classList.contains('eq-error');
      detailCaption.textContent=checkFx.hidden?'查看计算明细和待补项':'查看计算明细和待补项 · 换汇试算';
      checkDates.hidden=!dates||!(page==='time'||done&&track==='timing');
      const keys=stepKeys(page);
      ui.status.hidden=!keys.length&&!!ui.result&&!ui.status.classList.contains('eq-error');
      ui.results.hidden=!done||!ui.result;
      for(const [name,field] of Object.entries(ui.fields)){
        field.box.hidden=!keys.includes(name)||(name==='fx'&&field.control.disabled);
      }
      for(const id of ['A','B'])ui.notes[id].hidden=!keys.includes('scope'+id)||ui.fields['scope'+id].control.value==='full';
      ui.choices.hidden=!landing&&!done;
      const resumed=done&&track==='funding'&&draftPath;
      const quoted=ui.result?.options.some(row=>row.profit!==null);
      const quotedTiming=done&&track==='timing'&&quoted;
      caption.textContent=resumed||quotedTiming?'修改报价、交期或其他已填内容':'查看或修改已填内容';
      for(const [key,button] of taskButtons){
        const include=landing?key!=='funding'&&(key!=='result'||saved()):
          key!=='result'&&key!==track&&(key!=='funding'||ui.result?.revenue!=null);
        button.hidden=!include||(key==='letter'&&!letter)||
          (resumed&&key!=='letter')||(quotedTiming&&key==='quote');
        button.classList.remove('eq-priority');
        if(key==='letter')button.textContent=done&&track==='funding'&&draftPath?'返回并复核草稿':labels.letter;
      }
      if(done&&ui.result){
        // 按已经核对到的位置排列。再次核价与交期仍可从原编辑入口逐步核对。
        const delivery=track==='timing'||(!filled('goods')&&['deadline','daysA','daysB'].some(filled));
        const focus=track!=='funding'&&!delivery&&root.HainanExportQuote.quoteFocus?.(data(),ui.result);
        const primary=resumed?'letter':quotedTiming?'funding':track==='quote'?'timing':
          track==='funding'?'letter':focus?focus.next:!quoted?'quote':'timing';
        const preferred=taskButtons.get(primary);
        if(preferred&&!preferred.hidden){
          preferred.classList.add('eq-priority');
          if(ui.choices.firstElementChild!==preferred)ui.choices.prepend(preferred);
        }
        if(focus){
          ui.summary.textContent=focus.headline;
          for(const line of focus.notes){
            const hint=document.createElement('span');
            hint.className='eq-caution';
            hint.textContent=line;
            ui.summary.append(hint);
          }
        }else ui.summary.textContent=track==='funding'?root.HainanExportQuote.fundingSummary(data(),ui.result):
          delivery?root.HainanExportQuote.deliverySummary(data(),ui.result):ui.result.summary;
      }
    }
    function draw(focus=true){
      const page=current(),landing=page==='home',done=page==='result';
      const keys=stepKeys(page);
      const [title,note]=page==='currency'?['用什么币种报价？','如需在本单核算毛利，请填入采用的汇率。']:
        page==='sendTime'?['预计多少天能交付？','确认已算到约定交货点，才能在报价里写明预计交期。']:pages[page];
      const isLetter=track==='letter'&&!keys.length&&!done&&!landing;
      host.dataset.exportStep=page;
      ui.title.textContent=done&&track==='timing'?'哪条路线来得及？':
        done&&track==='funding'?'首款到账前后，资金够吗？':title;
      ui.help.textContent=note;
      ui.help.hidden=!note;
      const port=typeof stage?.exportPort==='string'?stage.exportPort.trim():'';
      ui.step.textContent=landing?([info.kind==='processing'?'加工后出口':info.kind==='transit'?'成品转运出口':'本单出口',port].filter(Boolean).join(' · ')):
        done?'按本单已填条件试算':(labels[track]||'本单')+' · '+(track==='letter'?'第 '+(index+1)+' 步':(index+1)+' / '+(path.length-(path.at(-1)==='result'?1:0)));
      ui.form.hidden=!keys.length;
      // 只在换步时调整顺序，输入中重排节点会让手机失焦。
      for(const key of keys)ui.grid.append(ui.fields[key].box);
      ui.facts?.show(ui.form,page);
      ui.choices.classList.toggle('eq-more',done);
      if(done)ui.results.after(ui.choices);
      else{
        ui.form.before(ui.choices);
        if(landing)ui.choices.append(...taskButtons.values());
      }
      letter?.show(isLetter?page:'');
      if(page==='preview'&&letter?.hasPreview())draftPath=path.slice(0,index+1);
      bottom.hidden=jump.hidden=landing;
      jump.open=false;
      home.hidden=index===0;
      back.textContent=index===0?'换个问题':'上一步';
      next.hidden=done||page==='preview'||landing;
      next.textContent=path[index+1]==='result'?'查看试算 →':path[index+1]==='preview'?'预览正文 →':'下一步 →';
      if(path[index+1]==='preview'&&keys.length)next.textContent='返回并复核草稿 →';
      sync();
      if(focus){
        ui.title.focus({preventScroll:true});
        host.scrollIntoView({block:'nearest'});
      }
      root.dispatchEvent(new CustomEvent('export-step-change',{detail:{step:page,orderId}}));
    }
    listen(next,'click',forward);
    listen(back,'click',()=>{if(!index)reset();else{index--;draw();}});
    listen(home,'click',reset);
    listen(root,'export-quote-change',event=>{if(event.detail?.orderId===orderId)sync();});
    draw(false);
    return {destroy(){controller.abort();closeNote();unbind?.();unbindFx?.();accounts?.destroy();letter?.destroy();dates?.destroy();}};
  }
  root.HainanExportSteps={mount};
})(globalThis);
