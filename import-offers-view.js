// 同一进口订单中的可选比价。数据逐栏保存，只有最终确认才交回进口单据。
(function(root) {
  'use strict';
  const calc=root.HainanImportOffers, store=root.HainanImportOffersStore;
  const brief=root.HainanImportBrief, assistant=root.HainanCompanion;
  const trial=root.HainanSupplyTrial;
  const scenarios={
    expedite:['加急后还划算吗？','只追加这一家的整批加急费。没有确认新交期可暂留空。',['side','fee','days']],
    late:['晚到要多花多少？','按原交期，假设每晚一天都由我方承担费用。实际责任和上限请核对合同。',['daily']],
    cash:['现款够付首笔货款吗？','只核对两家分别要求的首笔货款，不计付款日期未定的费用。',['funds']]
  };
  const trialLabels={side:'哪家加急',fee:'整批加急费（元）',days:'加急后第几天能验收',daily:'每晚一天另付（元）',funds:'本次可动用的现金（元）'};
  const {money,when}=brief;
  const supplier=side=>side==='A'?'甲':'乙';
  const own=(o,k)=>Object.hasOwn(o,k);
  const bySide=key=>/[AB]$/.test(key)?key.slice(-1):'';
  const inputs={
    item:['品名、规格与验收要求','例如 6205-2RS 密封轴承','text',80],
    qty:['本批数量','整批都按这个数量报价'],unit:['计量单位','例如 套','text',12],
    place:['送到哪里验收？','例如 海口工厂收货区','text',80],
    deadline:['从确认订单到验收，最多几天？','自然日','numeric'],
    common:['共同费用（元）','如整批验收费，确认没有填 0'],
    scope:['货物、数量、起算日和验收地点一致吗？'],
    label:['供应商简称（选填）','方便自己识别','text',36],
    currency:['报价币种'],price:['原币单价','不含另列税款'],fx:['1 单位外币折合人民币','按本次比价汇率，最多六位小数'],
    freight:['国际运费 · 元','报价已含或没有，填 0'],insurance:['保险费 · 元','报价已含或没有，填 0'],
    port:['港杂费 · 元','没另收填 0'],truck:['港口到工厂的短驳费 · 元','没另收填 0'],tax:['另列税款 · 元','填写本批税款金额，未确认留空'],
    days:['确认订单后第几天能验收？','自然日','numeric'],advance:['货款首付比例 · %','全款预付填 100，没预付填 0']
  };
  const pages=[
    ['batch','采购哪一批货？','只填一次，两家共用。',['item','qty','unit']],
    ['goal','在哪里验收，几天内要验完？','两家都从确认订单当天算到同一地点验收。选哪家都要另付、金额也相同的费用只填一次。',['place','deadline','common']],
    ...['A','B'].flatMap(side=>[
      ['price','供应商怎么报价？','按供应商报价的币种填这批货的单价。单独列出的税款留到后面填。',['currency','price','fx']],
      ['carriage','运费和保险还要另付吗？','按整批填人民币金额。报价已含或确认不收就填 0，还没问清先留空。',['freight','insurance']],
      ['port','卸货后还要付多少？','按整批填人民币金额。货款、运费、保险费或共同费用里已算过的不要再填。',['port','truck','tax']],
      ['terms','什么时候到，要先付多少？','天数算到整批到厂验收。首付只按货款计算。',['days','advance','label']]
    ].map(([id,title,tip,names])=>[id+side,supplier(side)+' · '+title,tip,names.map(key=>key+side)])),
    ['scope','两家能放在一起比吗？','先核实相同规格、数量、起算日和交货范围。到港和到厂不能直接比。',['scope']]
  ];
  const partOf=key=>/^priceBasis[AB]$/.test(key)?'carriage'+bySide(key):pages.find(p=>p[3].includes(key))?.[0];
  const covered=['freight','insurance','port','truck'];
  const coveredLabel='国际运费、保险、港杂和到厂短驳';
  const canBundle=(raw,side)=>raw['price'+side]&&covered.every(key=>{
    const value=raw[key+side];
    return !value||/^0+(\.0{1,2})?$/.test(value);
  });
  const bundled=(raw,side)=>raw['priceBasis'+side]==='delivered';
  const same=(left,right)=>Object.keys({...left,...right}).every(key=>left[key]===right[key]);
  const choices=[['','还没有核实'],['same','一致，按同批到厂验收比较'],['different','不一致，先分开看']];
  const currencies=Object.entries(root.HainanDocumentQuote.currencies).map(([key,value])=>[key,key+' · '+value]);
  function element(tag,text,cls){
    const item=document.createElement(tag);
    if(text!=null)item.textContent=text;
    if(cls)item.className=cls;
    return item;
  }
  function button(text,action,value='',cls=''){
    const b=element('button',text,cls);
    b.type='button';
    b.setAttribute('data-offer-'+action,value);
    return b;
  }
  function field(key,raw){
    const side=bySide(key),name=side?key.slice(0,-1):key;
    const [label,example,kind='decimal',limit=22]=inputs[name];
    const row=element('label',null,'offer-field');
    const select=name==='currency'?currencies:name==='scope'?choices:null;
    const input=element(select?'select':'input');
    input.dataset.offerField=key;
    input.id='offer-'+key;
    input.autocomplete='off';
    if(select){
      for(const [value,text] of select)input.add(new Option(text,value));
      input.value=raw[key]||(name==='currency'?'CNY':'');
    }else{
      input.placeholder=example;
      input.inputMode=kind;
      input.maxLength=limit;
      input.value=raw[key]||'';
    }
    row.append(element('span',label),input);
    return row;
  }
  function resultTable(raw,decision) {
    const {A,B}=decision.result;
    const table=element('table');
    const tr=table.createTHead().insertRow();
    const heading=key=>supplier(key)+(raw['label'+key]?' · '+raw['label'+key]:'');
    for(const item of ['按整批比较',heading('A'),heading('B')])tr.append(element('th',item));
    const body=table.createTBody();
    for(const [label,read] of [
      ['到厂合计',o=>money(o.total)],
      ['每'+(raw.unit||'单位'),o=>o.perUnit===null?'待核':(o.perUnit/100).toFixed(2)+' 元'],
      ['到厂验收',o=>o.days===null?'待补':o.days+' 天 · '+when(o.slack)],
      ['首笔货款',o=>money(o.advance)]
    ]){
      const row=body.insertRow();
      row.append(element('th',label),element('td',read(A)),element('td',read(B)));
    }
    return table;
  }
  function detailsOf(raw,decision){
    const panel=element('details');
    panel.dataset.offerDocs='';
    const handover=element('div',null,'offer-actions');
    for(const side of ['A','B'])if(decision.result[side].document!==null){
      handover.append(button('选'+supplier(side)+'的进口单据 · '+money(decision.result[side].document),'use',side));
    }
    panel.append(element('summary','核对每笔费用和付款范围'+(handover.childElementCount?' · 选进口单据':'')));
    if(handover.childElementCount)panel.append(handover);
    for(const side of ['A','B']){
      const o=decision.result[side];
      const yuan=key=>raw[key]?.trim()?raw[key]+' 元':'待核';
      if(raw['priceBasis'+side]){
        const included=bundled(raw,side);
        panel.append(element('h4',supplier(side)+(included?' · 含费到厂报价':' · 重新确认单价范围')),
          element('p',included?'整批报价折合 '+money(o.gross)+'，已含'+coveredLabel+'。共同费用 '+yuan('common')+
            '，未含另列税款的小计 '+money(o.subtotal)+'，另列税款 '+yuan('tax'+side)+'。':
            '这份报价的条件有变，请核对哪些费用已经包括在单价里。'),
          element('p','单价未拆分，不能直接用作进口单据。请供应商分列货价、运费、保险费、港杂费和短驳费。'),
          button('核对'+supplier(side)+'的报价范围','go','carriage'+side));
        continue;
      }
      panel.append(element('h4',supplier(side)+' · 进口单据 '+money(o.document)),
        element('p','折合货款 '+money(o.gross)+'，另付国际运费 '+yuan('freight'+side)+'，保险 '+yuan('insurance'+side)+'。'),
        element('p','港杂 '+yuan('port'+side)+'，短驳 '+yuan('truck'+side)+'，共同费用 '+yuan('common')+'。未含另列税款的小计 '+money(o.subtotal)+'，另列税款 '+yuan('tax'+side)+'。'));
    }
    panel.append(element('p',decision.payment));
    return panel;
  }

  const inquiryFields=['item','qty','unit','place','deadline'];
  const requirements=raw=>Object.fromEntries(inquiryFields.filter(name=>Object.hasOwn(raw,name)).map(name=>[name,raw[name]]));
  let session,localInquiry;
  function open({id,story,adopt,inquireOnly=false,fromStart=false,fromCompany=false,stillHere}){
    if(session)return;
    const dialog=element('dialog');
    dialog.id='supply-compare';
    dialog.setAttribute('aria-labelledby','offer-title');
    const sheet=element('section',null,'offer-card');
    const top=element('div',null,'offer-top');
    const progress=element('span');
    const close=element('button',fromStart?'返回进口准备':fromCompany?'返回生产企业':'返回进口单据');
    close.type='button';
    close.dataset.offersClose='';
    close.addEventListener('click',()=>dialog.close());
    top.append(progress,close);
    const title=element('h2');
    title.id='offer-title';
    title.tabIndex=-1;
    const tip=element('p',null,'offer-hint');
    const body=element('div',null,'offer-body');
    const note=element('p',null,'offer-status');
    note.setAttribute('role','status');
    const footer=element('div',null,'offer-bottom');
    sheet.append(top,title,tip,body,note,footer);
    dialog.append(sheet);
    document.body.append(dialog);
    let raw={},pending={},step='batch',preview='',lang='zh',alert='',stale=false;
    let assumption=null;
    let directInquiry=false;
    const facts=root.HainanTradeStepFill?.create({
      kind:'import',story,
      read:()=>!stale&&!Object.keys(pending).length&&dialog.open?raw:null,
      commit(patch,expected,expectedStory){
        if(!current())return false;
        const issueText=store.validate({...raw,...patch});
        if(issueText){issue(issueText);return false;}
        const saved=inquireOnly?{ok:true,raw:requirements({...raw,...patch})}:
          store.write(id,patch,{expected,expectedStory});
        if(!saved.ok){warn(saved.error);return false;}
        raw=saved.raw;
        if(inquireOnly)localInquiry={id,story,raw};
        assumption=null;
        for(const input of body.querySelectorAll('[data-offer-field]')){
          const name=input.dataset.offerField;
          if(own(patch,name))input.value=raw[name];
        }
        issue('');
        return true;
      }
    });
    const issue=message=>{alert=message;note.textContent=message;};
    function warn(message){
      stale=true;
      body.replaceChildren();
      footer.replaceChildren(button('重新读取本单','reload','','primary'));
      title.textContent='先核对本单最新记录';
      tip.textContent='本页没有把旧报价写回订单。';
      issue(message);
      preview='';
      dialog.scrollTop=0;
      assistant.refresh();
    }
    function current(){
      if(stale)return false;
      if(inquireOnly){
        if(stillHere?.())return true;
        warn('已经切换测算。请返回本单重新核对。');
        return false;
      }
      const latest=store.read(id);
      if(!latest.ok || !same(latest.raw,raw)){
        warn(latest.error||'另一页已更新这份报价。请重新核对后再继续。');
        return false;
      }
      return true;
    }
    function load(){
      assumption=null;
      directInquiry=false;
      if(inquireOnly){
        // 去向未定时只借用前两屏。需求留在当前页，不能读取报价或走单据采用。
        if(!stillHere?.())return warn('已离开原测算，请先返回。');
        stale=false;
        pending={};
        raw=localInquiry?.id===id&&localInquiry.story===story?requirements(localInquiry.raw):{};
        show('batch');
        return;
      }
      const saved=store.read(id);
      if(!saved.ok)return warn(saved.error);
      stale=false;
      raw=saved.raw;
      pending={};
      const first=pages.find(([name, , , keys])=>{
        const side=bySide(name);
        if(name==='carriage'+side&&raw['priceBasis'+side]==='review')return true;
        return keys.some(key=>!/^label|^currency/.test(key)&&!raw[key]&&
          !(key==='fx'+side&&(raw['currency'+side]||'CNY')==='CNY')&&
          !(bundled(raw,side)&&covered.includes(key.slice(0,-1))));
      });
      show(first?.[0]||'result');
    }
    function jump(){
      const menu=element('details');
      menu.dataset.offerJump='';
      menu.append(element('summary','直接核对某一项'));
      const list=element('div',null,'offer-menu');
      list.append(button('看比价结果','go','result'));
      for(const [key,label] of pages)list.append(button(label,'go',key));
      menu.append(list);
      return menu;
    }
    function coveragePanel(side){
      const kind=raw['priceBasis'+side];
      if(kind){
        title.textContent=supplier(side)+(kind==='review'?' · 新条件下，单价还含哪些费用？':' · 已按含费到厂价比较');
        const value=raw['price'+side];
        tip.textContent=value?'当前单价 '+(raw['currency'+side]||'CNY')+' '+value+'。'+
          (kind==='review'?'条件有变，请重新确认。':'已包括'+coveredLabel+'。'):'请先核对最新单价。';
        if(!value)body.append(button('去核对单价','go','price'+side));
      }
      if(kind!=='delivered'){
        const confirm=button('确认已含运费、保险、港杂和短驳','package',side,'offer-package');
        confirm.hidden=!canBundle(raw,side);
        body.append(confirm);
      }
      if(kind){
        body.append(element('p','含费报价只用于比价。若要带回进口单据，请先向供应商核实扣除港杂和短驳后的单价。','offer-small'));
        if(raw['price'+side])body.append(button('确认单价已扣除港杂和短驳，改为分项核对','split',side));
      }
    }
    function changeCoverage(side,mode){
      if(!['A','B'].includes(side)||step!=='carriage'+side)return;
      if(mode&&!canBundle(raw,side))return issue('请先核对这家的原币单价和四项另付费用。');
      const saved=store.write(id,{['priceBasis'+side]:mode},{expected:raw});
      if(!saved.ok)return warn(saved.error);
      raw=saved.raw;
      assumption=null;
      show((mode?'port':'carriage')+side);
    }
    function fieldsForPart(page){
      const [key,heading,sub,keys]=page;
      title.textContent=heading;
      tip.textContent=inquireOnly?'只在本页暂存，不会填写报价或确定成品销售去向。':sub;
      const side=bySide(key);
      const kind=raw['priceBasis'+side];
      const carriage=key==='carriage'+side;
      const port=key==='port'+side;
      const fields=element('div',null,'offer-fields');
      const visible=keys.filter(name=>inquireOnly?inquiryFields.includes(name):
        !(kind&&(carriage||port)&&covered.includes(name.slice(0,-1))));
      if(visible.length){
        fields.append(...visible.map(name=>field(name,raw)));
        body.append(fields);
      }
      if(carriage)coveragePanel(side);
      if(port&&kind){
        title.textContent=supplier(side)+' · 税款还要另付吗？';
        tip.textContent=kind==='review'?'报价范围还需确认。请单独核对税款。':'单价已含'+coveredLabel+'。税款不确定就留空。';
        body.append(button('核对单价包含的费用','go','carriage'+side));
      }
      if(key==='terms'+side&&kind==='delivered')tip.textContent='天数算到整批到厂验收。首付按含费单价乘数量计算，请确认对方也按这个金额收取。';
      facts?.show(body,key);
      if(side && key.startsWith('price')){
        const line=fields.lastElementChild;
        line.hidden=(raw['currency'+side]||'CNY')==='CNY';
      }
      const controls=element('div',null,'offer-actions');
      if(key!=='batch')controls.append(button('上一步','back'));
      const next=pages[pages.indexOf(page)+1];
      const nextLabel=next?'下一步 · '+({batch:'本批货物',goal:'收货要求',price:'报价单价',carriage:'国际运保',port:'到厂费用',terms:'交期与首付',scope:'确认范围'}[next[0].replace(/[AB]$/,'')]):'比较到厂费用';
      if(key==='goal')controls.append(button('先写询价信','inquire','',inquireOnly?'primary':''));
      if((!inquireOnly||key==='batch')&&!(carriage&&kind==='review')){
        const label=key==='goal'?'填报价':next?.[0]==='priceB'?'填乙的报价':nextLabel;
        controls.append(button(carriage&&kind==='delivered'?'下一步 · 另列税款':label,'next','','primary'));
      }
      footer.append(controls);
      if(!inquireOnly)footer.append(jump());
    }
    function noteAt(container,terms=null){
      if(inquireOnly||!container||String(story||'').startsWith('模拟询单｜'))return;
      const at=step;
      root.HainanTradeNoteView?.mount(container,{orderId:id,type:'purchase',raw,terms,read(){
        if(!dialog.open||step!==at||stale||Object.keys(pending).length)return null;
        const latest=store.read(id);
        if(!latest.ok)return null;
        return {orderId:id,raw:latest.raw,terms:terms?trialInputs():null};
      }});
    }
    function result(){
      const decision=brief.describe(raw), {result:r}=decision;
      title.textContent=decision.title;
      tip.textContent=decision.headline;
      body.append(resultTable(raw,decision));
      const gap=r.missingScope[0]||[...r.A.missing,...r.B.missing].find(key=>!/^advance/.test(key))||
        (!raw.deadline?'deadline':'')||r.A.missing[0]||r.B.missing[0];
      const notice=element('p',decision.credit||'下单前请确认首付比例和余款支付时间。','offer-small');
      body.append(notice);
      if(gap){
        const side=bySide(gap);
        body.append(button('核对'+(side?supplier(side)+'的':'')+calc.labelOf(gap),'go',partOf(gap),'offer-gap primary'));
      }
      const operations=element('div',null,'offer-actions');
      const rush=!gap&&['A','B'].includes(r.cheaper)&&['A','B'].includes(r.timing)&&r.cheaper!==r.timing?r.cheaper:'';
      if(rush)body.append(button('向'+supplier(rush)+'补询加急费和验收日','letter',rush,'primary offer-rush'));
      for(const key of ['A','B'])if(key!==rush)operations.append(button('向'+supplier(key)+'补询','letter',key));
      if(r.same)operations.append(button('试算加急、逾期或首付','go','trial','offer-trial'));
      const details=detailsOf(raw,decision);
      body.append(operations,details);
      details.append(element('p','仅用已填金额试算。下单前核对报价有效期、交付日期和付款安排。','offer-small'));
      const noteSlot=element('div');
      details.querySelector('summary').after(noteSlot);
      noteAt(noteSlot);
      footer.append(button('上一步','back'),jump());
    }
    function letter(side){
      title.textContent=directInquiry?'给供应商的询价草稿':'给'+supplier(side)+'的补询草稿';
      tip.textContent='请核对品名、规格、数量和地点。这里只生成草稿，不会发送。';
      const build=root.HainanImportInquiry?.build;
      if(!build){issue('暂时无法生成草稿，请刷新本页。');return;}
      const content=build(directInquiry?requirements(raw):raw,side,lang);
      if(content.error)issue(content.error);
      else{
        preview=content.text;
        const previewBlock=element('pre',preview);
        previewBlock.id='offer-preview';
        const controls=element('div',null,'offer-actions');
        controls.append(button(lang==='zh'?'English':'中文','language'),button('复制草稿','copy','','primary'),button('保存文本','save'));
        body.append(controls,previewBlock);
      }
      if(directInquiry)footer.append(button('返回收货要求','go','goal'));
      else footer.append(button('返回比较','go','result'),jump());
    }
    function select(side){
      const o=calc.evaluate(raw)[side];
      title.textContent='带回'+supplier(side)+'的进口单据？';
      tip.textContent='只带回折合人民币的货款和另付的国际运费、保险费。境内采购和内销价不变。';
      if(o.document===null){issue('请先补齐货款、国际运费和保险费。');footer.append(jump());return;}
      body.append(element('h3',money(o.document)),element('p','港杂、短驳、验收及另列税款不计入进口料件。'),
        element('p',o.total===null?'到厂总额还没算全。要比较总价，请点“回去核对”补齐费用。':'本次到厂合计为 '+money(o.total)+'，不带入。'));
      if(!raw.item||!raw.unit||!raw.place||raw.scope!=='same'){
        body.append(element('p','两份报价还未确认同一范围。本次仅核对选中的一张单据。'));
      }
      if(o.slack<0)body.append(element('p','按已填交期，这份报价晚 '+(-o.slack)+' 天。'));
      const controls=element('div',null,'offer-actions');
      controls.append(button('回去核对','go','result'),button('确认带回 '+money(o.document),'confirm',side,'primary'));
      footer.append(controls);
    }
    function scenario(key){
      if(key==='trial'){
        title.textContent='这次想核对哪一项？';
        tip.textContent='只在本页试算，不改变两家原报价。';
        const choices=element('div',null,'offer-test-menu');
        for(const [mode,[heading]] of Object.entries(scenarios))choices.append(button(heading,'go',mode));
        body.append(choices);
      }else{
        const [heading,hint,keys]=scenarios[key];
        const last=assumption?.kind==='inquiry'?assumption.trial:assumption;
        title.textContent=heading;tip.textContent=hint;
        const fields=element('div',null,'offer-fields');
        for(const name of keys){
          const line=element('label',null,'offer-field');
          const control=element(name==='side'?'select':'input');
          control.dataset.trialField=name;
          if(name==='side'){
            for(const [value,label] of [['','请选择'],['A','甲'],['B','乙']])control.add(new Option(label,value));
          }else{
            control.inputMode=name==='days'?'numeric':'decimal';
            control.maxLength=name==='days'?5:16;
            control.autocomplete='off';
          }
          if(last?.kind===key)control.value=last[name]||'';
          line.append(element('span',trialLabels[name]),control);
          fields.append(line);
        }
        const answer=element('p','', 'offer-trial-readback');
        answer.dataset.trialAnswer='';
        answer.setAttribute('role','status');
        body.append(fields,answer);
        if(last?.kind===key)previewTrial();
        footer.append(button('换个问题','go','trial'));
      }
      footer.append(button('返回原报价','go','result','primary'));
    }
    function trialInputs(){
      const request={kind:step};
      for(const field of body.querySelectorAll('[data-trial-field]'))request[field.dataset.trialField]=field.value;
      return request;
    }
    function previewTrial(){
      const request=trialInputs();
      const result=trial.calculate(raw,request);
      assumption=result.ok?request:null;
      body.querySelector('[data-trial-answer]').textContent=trial.describe(raw,request);
      body.querySelector('[data-note-sheet]')?.remove();
      if(result.ok)noteAt(body,request);
    }
    function show(key){
      if(stale)return;
      if(inquireOnly&&!['batch','goal','letterA'].includes(key))return;
      if(!key.startsWith('letter'))directInquiry=false;
      const page=pages.find(p=>p[0]===key);
      const side=bySide(key);
      const testing=key==='trial'||Object.hasOwn(scenarios,key);
      if(!page && !testing && key!=='result' && !/^(letter|use)[AB]$/.test(key))return;
      step=key;
      dialog.dataset.offerStep=key;
      progress.textContent=(inquireOnly||directInquiry?'供应商询价':'到厂比价')+
        (page?' · '+(pages.indexOf(page)+1)+' / '+(inquireOnly?2:pages.length):'');
      body.replaceChildren();
      footer.replaceChildren();
      issue('');
      preview='';
      if(page)fieldsForPart(page);
      else if(testing)scenario(key);
      else if(step==='result')result();
      else if(step.startsWith('letter'))letter(side);
      else select(side);
      dialog.scrollTop=0;
      title.focus({preventScroll:true});
      assistant.refresh();
    }
    function edit(event){
      const field=event.target,key=field.dataset.offerField;
      if(field.dataset.trialField&&Object.hasOwn(scenarios,step)&&sheet.contains(field)){
        if(current())previewTrial();
        return;
      }
      if(!key||stale||!sheet.contains(field))return;
      facts?.dismiss();
      assumption=null;
      const side=bySide(key);
      pending[key]=field.value;
      const candidate={...raw,...pending,...(key.startsWith('currency')?{['fx'+side]:''}:{})};
      // 清空已确认整价的单价时，存储层会在同一笔写入中改为待核。此处只模拟校验，不替用户确认。
      if(key==='price'+side&&!candidate[key]&&bundled(raw,side))candidate['priceBasis'+side]='review';
      const issueText=store.validate(candidate);
      if(issueText){
        field.setAttribute('aria-invalid','true');
        issue(issueText+' 本次输入尚未保存。');
        return;
      }
      const saved=inquireOnly?{ok:true,raw:requirements({...raw,...pending})}:store.write(id,pending,{expected:raw});
      if(!saved.ok){warn(saved.error);return;}
      raw=saved.raw;
      const packaged=body.querySelector('[data-offer-package]');
      if(packaged)packaged.hidden=!canBundle(raw,bySide(step));
      if(inquireOnly)localInquiry={id,story,raw};
      pending={};
      for(const input of sheet.querySelectorAll('[data-offer-field]')){
        input.removeAttribute('aria-invalid');
        const k=input.dataset.offerField;
        if(input!==field)input.value=raw[k]||(k.startsWith('currency')?'CNY':'');
        if(k.startsWith('fx'))input.closest('label').hidden=(raw['currency'+side]||'CNY')==='CNY';
      }
      issue('');
    }
    function writeLetter(action){
      const text=preview;
      if(!text || !current())return;
      if(action==='copy'){
        const unavailable=()=>{if(text===preview)issue('浏览器没有允许复制，请选中上方草稿自行复制。');};
        try{
          navigator.clipboard.writeText(text).then(()=>{if(text===preview)issue('草稿已复制，未发送。');},unavailable);
        }catch{unavailable();}
        return;
      }
      const link=element('a');
      link.href=URL.createObjectURL(new Blob(['\ufeff',text],{type:'text/plain;charset=utf-8'}));
      link.download='询价草稿-'+(directInquiry?'':supplier(bySide(step))+'-')+lang+'.txt';
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),1000);
    }
    function click(event){
      const target=event.target.closest('button');
      if(!target||!sheet.contains(target)||target===close)return;
      const data=target.dataset;
      if(own(data,'offerReload')){load();return;}
      if(Object.keys(pending).length){
        sheet.querySelector('[aria-invalid=true]')?.focus();
        return;
      }
      if(!current())return;
      const index=pages.findIndex(item=>item[0]===step);
      if(own(data,'offerInquire')&&step==='goal'){directInquiry=true;lang='zh';show('letterA');}
      else if(data.offerPackage)changeCoverage(data.offerPackage,'delivered');
      else if(data.offerSplit)changeCoverage(data.offerSplit,'');
      else if(own(data,'offerNext'))show(pages[index+1]?.[0]||'result');
      else if(own(data,'offerBack'))show(index<0?'scope':pages[index-1]?.[0]||'batch');
      else if(own(data,'offerGo'))show(data.offerGo);
      else if(own(data,'offerLetter')){lang='zh';show('letter'+data.offerLetter);}
      else if(own(data,'offerLanguage')){lang=lang==='zh'?'en':'zh';show(step);}
      else if(own(data,'offerCopy'))writeLetter('copy');
      else if(own(data,'offerSave'))writeLetter('save');
      else if(own(data,'offerUse'))show('use'+data.offerUse);
      else if(data.offerConfirm && step==='use'+data.offerConfirm){
        const result=adopt(raw,data.offerConfirm);
        if(result?.ok)dialog.close();
        else issue(result?.error||'未能采用，请返回本单核对。');
      }
    }
    function refresh(event){
      if(event.type==='storage'&&event.key&&event.key!=='hainan_trade_desk_v16')return;
      if(dialog.open)current();
    }
    session={
      context:()=>({key:id,label:inquireOnly?'供应商询价':'进口到厂比价',orderId:id,
        intro:stale?'本单已更新，请重新读取。':tip.textContent,
        suggestions:inquireOnly?['向供应商询价，需要先说清什么？']:brief.ask}),
      ask(question){
        const source='本单到厂比较 · 本机';
        if(!current()||Object.keys(pending).length)return {answer:alert,source};
        if(inquireOnly)return {source,answer:'先填要买的规格和数量，再确认收货点与验收要求。点“先写询价信”可预览给供应商的草稿，不用先确定成品去向。'};
        const response=trial.turn(raw,question,assumption);
        assumption=response.context;
        if(response.next){
          const side=bySide(response.next);
          const prepared=root.HainanImportInquiry?.build(raw,side,'zh');
          if(!prepared?.text)return {answer:prepared?.error||'请核对货物和收货要求后再写补询。',source};
          const original=raw,here=step;
          const next={code:response.next,label:'预览给'+supplier(side)+'的补询草稿',open(){
            if(!dialog.open||step!==here||stale||raw!==original||Object.keys(pending).length||!current())return false;
            directInquiry=false;
            lang='zh';
            show(response.next);
            return true;
          }};
          return {answer:response.answer,source,next};
        }
        return {answer:response.answer,source};
      }
    };
    sheet.addEventListener('input',edit);
    sheet.addEventListener('click',click);
    root.addEventListener('storage',refresh);
    root.addEventListener('pageshow',refresh);
    dialog.addEventListener('close',()=>{
      root.removeEventListener('storage',refresh);
      root.removeEventListener('pageshow',refresh);
      session=null;
      assistant.refresh();
      dialog.remove();
    },{once:true});
    dialog.showModal();
    load();
  }
  root.HainanImportView={open};
  assistant?.register('offers',{
    context:()=>session?.context()||{},
    ask:question=>session?.ask(question)||{answer:'请先打开本单到厂比价。',source:'本机'}
  });
})(window);
