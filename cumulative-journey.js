/* A separate worksheet. Never load a workbook or post this draft to the assistant. */
(function (root) {
  'use strict';
  const C = root.HainanCalc;
  const prefix = 'hainan-trade-chain.v1.';
  const esc = x => String(x ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const name = i => i < 26 ? String.fromCharCode(65+i) : '第 '+(i+1)+' 家';
  const yuan = value => Number(value).toLocaleString('zh-CN',{maximumFractionDigits:2})+' 元';
  const emptyRow = () => ({imported:'',domestic:'',transfer:''});
  const initial = () => ({rows:[emptyRow(),emptyRow()],unused:[],sale:'',bonded:'',linked:'',filing:'',proof:''});
  const questions = {
    bonded:['谁以保税方式进口料件？','海关特殊监管区域内企业','保税监管场所内企业','从事加工贸易的企业'],
    linked:['不同备案企业在海南接续加工同一批货？','是，已核对上下游工序'],
    filing:['备案覆盖直接上下游及本批料件、成品和工艺？','是，已核对备案资料'],
    proof:['各家原始投入与转移记录能逐批对应？','是，已核对凭证']
  };
  function number(raw) {
    const value=root.HainanBatchMoney.normalize(String(raw ?? '').trim()).replace(/元$/,'');
    return /^\d{1,13}(?:\.\d{1,2})?$/.test(value) ? value : null;
  }
  function edit(draft,step,key,value){
    const target=step>0&&step<=draft.rows.length?draft.rows[step-1]:draft;
    if(target[key]===value)return;
    target[key]=value;
    // The declaration about supporting documents belongs to the figures actually reviewed.
    if(key!=='proof'&&draft.proof&&draft.proof!=='no')draft.proof='';
  }
  function resize(draft,more){
    if(!more&&draft.rows.length<=2)return;
    // An intermediate transfer and a final sale belong to different scenarios.
    draft.rows.at(-1).terminalSale=draft.sale;
    if(more)draft.rows.push(draft.unused.pop()||emptyRow());
    else draft.unused.push(draft.rows.pop());
    draft.sale=draft.rows.at(-1).terminalSale??'';
    for(const key of ['linked','filing','proof'])draft[key]='';
  }
  function assess(draft) {
    const gaps=[], blocks=[], transfers=[], inputs=[];
    const add=(step,text)=>gaps.push({step,text});
    for(const [key,[label,...choices]] of Object.entries(questions)){
      if(draft[key]==='no' && key!=='proof')blocks.push(label.replace(/？$/,'')+' → 不符合');
      else if(!choices.includes(draft[key]))add(['bonded','linked'].includes(key)?0:draft.rows.length+1,label.replace(/？$/,''));
    }
    let missing=false;
    draft.rows.forEach((row,i)=>{
      for(const [key,kind,label] of [['imported','import','进口'],['domestic','domestic','境内采购']]){
        const amount=number(row[key]);
        if(amount===null){missing=true;add(i+1,name(i)+' 原始'+label+'金额');}
        inputs.push({kind,amount});
      }
      if(i){
        const amount=number(row.transfer);
        if(amount===null)add(i+1,name(i-1)+' → '+name(i)+' 转移价');
        transfers.push({kind:'domestic',amount,transfer:true});
      }
    });
    const sale=number(draft.sale);
    if(sale===null||Number(sale)===0){missing=true;add(draft.rows.length+1,name(draft.rows.length-1)+' 最终内销成交价须大于零');}
    const result={gaps,blocks,rate:null,pass:null,duplicate:null};
    if(missing)return result;
    // Use the desk's exact fen comparison. Omit approval properties even when all self-checks are positive.
    const materials=[...inputs.slice(-2),...transfers];
    const tax=C.calculate({sale,materials,cumulative:{enabled:true,materials:inputs.slice(0,-2)}}).tax;
    if(tax.importTotal===0)blocks.push('未计入保税进口料件');
    if(tax.materialTotal===0)blocks.push('原始投入合计为零，无法计算比例');
    // Contrast the common mistake of adding upstream imports to the last firm's purchases.
    // That purchase includes the intermediate product, not the upstream firm's domestic items again.
    if(transfers.at(-1).amount!==null){
      const duplicate=C.calculate({sale,materials:[...inputs.filter(r=>r.kind==='import'),inputs.at(-1),transfers.at(-1)]}).tax;
      if(Number.isFinite(duplicate.rate))result.duplicate=duplicate;
    }
    return {...result,rate:tax.conditionalRate,pass:tax.conditionalPass,total:tax.materialTotal,
      imported:tax.importTotal,domestic:tax.domesticTotal,sale};
  }

  // Only the local draft for this order can be written. Refuse to replace another tab's newer copy.
  function draftFor(id,storage) {
    const draft=initial();
    const key=id?prefix+id:'';
    let previous=null,warning='';
    try{
      if(!key||!storage)warning='没有可用的本机存储，关闭后不保留草稿。';
      else if((previous=storage.getItem(key))!==null){
        const saved=JSON.parse(previous);
        if(!Array.isArray(saved?.rows)||saved.rows.length<2)throw Error('invalid draft');
        const copy=(target,record)=>{
          for(const k of Object.keys(target))if(typeof target[k]==='string'){
            if(typeof record?.[k]!=='string')throw Error('invalid draft');
            target[k]=record[k];
          }
          return target;
        };
        const readRow=record=>copy({...emptyRow(),terminalSale:''},{terminalSale:'',...record});
        const clean=copy(initial(),saved);
        clean.rows=saved.rows.map(readRow);
        clean.unused=(saved.unused??[]).map(readRow);
        if(saved.legacySale!==undefined){
          if(typeof saved.legacySale!=='string')throw Error('invalid draft');
          clean.legacySale=saved.legacySale;
        }
        if(saved.saleFirm===undefined){
          // Older multi-firm drafts had one unlabelled price for every chain length.
          if(clean.sale&&(clean.rows.length>2||clean.unused.length)){
            clean.legacySale=clean.sale;
            clean.sale='';
            clean.proof='';
          }
        }else if(saved.saleFirm!==clean.rows.length)throw Error('invalid draft');
        Object.assign(draft,clean);
      }
    }catch{
      warning='无法读取原草稿，本次只在弹窗内试算，不覆盖原记录。';
    }
    function save(){
      if(warning)return warning;
      try{
        if(storage.getItem(key)!==previous)return warning='另一标签已改过这份草稿，本窗口暂不保存。';
        const next=JSON.stringify({...draft,saleFirm:draft.rows.length});
        storage.setItem(key,next);
        previous=next;
      }catch{
        warning='本机未能保存，关闭前请自行记下试算数据。';
      }
      return warning;
    }
    return {draft,warning,save};
  }
  function entry(state,calc){
    if(calc.scope!=='mainland')return '';
    const current=Number.isFinite(calc.rate)?C.formatValueAddedRate(calc.rate,calc.pass):'';
    return '<button type="button" class="chain-entry quiet" data-chain-open="'+esc(state.orderId||'')+
      '" data-chain-rate="'+esc(current)+'">上下游都在海南加工？单独试算保税累计 →</button>';
  }
  const basic = '<p class="chain-note">仅供独立试算，不改本单及专业台。</p>';
  const rule = () => root.HainanVoyageReport.ruleLink('第五条、第七条');
  const btn=(op,label,primary=false)=>'<button type="button" data-chain-do="'+op+'"'+(primary?' class="chain-next"':'')+'>'+label+'</button>';
  function select(d,key){
    const [label,...choices]=questions[key];
    const options=[['','待核验'],...choices.map(option=>[option,option]),['no',key==='bonded'?'不属于上述保税进口':key==='proof'?'凭证不足':'否']];
    return '<label>'+label+'<select data-chain-field="'+key+'">'+options.map(([value,text])=>
      '<option value="'+value+'"'+(d[key]===value?' selected':'')+'>'+text+'</option>').join('')+'</select></label>';
  }
  function hint(raw,key){
    const value=number(raw);
    if(!String(raw).trim())return key==='sale'?'同批不含增值税的成交价':key==='transfer'?'只作交接核对，不计入累计投入':'无此项填 0，不确定先留空';
    if(value===null)return '请输入非负人民币金额，精确到分';
    if(key==='sale'&&Number(value)===0)return '成交价须大于零';
    return yuan(value)+(Number(value)>=10000?' · '+(Number(value)/10000).toLocaleString('zh-CN',{maximumFractionDigits:6})+' 万元':'');
  }
  function amount(row,key,label){
    return '<label>'+label+'（元）<input data-chain-field="'+key+'" autocomplete="off" inputmode="decimal" placeholder="待核验" value="'+esc(row[key])+'">'+
      '<small>'+hint(row[key],key)+'</small></label>';
  }
  function example(){
    const sample={...initial(),rows:[{imported:'100万',domestic:'20万'},{imported:'0',domestic:'30万',transfer:'160万'}],sale:'200万'};
    const r=assess(sample);
    return '<details><summary>看 A → B 虚构算例</summary><p>A 进口 100 万元，境内采购 20 万元，半成品以 160 万元交给 B。B 另购境内料件 30 万元，内销 200 万元。</p>'+
      '<p>把 A 的进口 100 万元与 B 采购的 160 ＋ 30 万元相加，按 100 ＋ 190 万元算为 '+C.formatValueAddedRate(r.duplicate.rate,r.duplicate.pass)+'。半成品价已包含 A 的投入，进口部分重复了。</p>'+
      '<p>按各家原始投入，合计 100 + 20 + 30 = 150 万元。累计增值率为（200 − 150）÷ 150 ≈ '+C.formatValueAddedRate(r.rate,r.pass)+'，仍须核实适用条件。</p></details>';
  }
  function result(d,current){
    const r=assess(d);
    const rate=Number.isFinite(r.rate)?C.formatValueAddedRate(r.rate,r.pass):r.total===0?'无法计算':'待补金额';
    const status=r.blocks.length?'存在不符条件，仅看算式':r.gaps.length?'待核验 · 条件情景':'已按自述核对 · 仍需海关核验';
    const tally=Number.isFinite(r.rate)?'<p>进口 '+yuan(r.imported)+' ＋ 境内 '+yuan(r.domestic)+' = '+yuan(r.total)+'。</p>'+
      '<p>（'+yuan(r.sale)+' − '+yuan(r.total)+'）÷ '+yuan(r.total)+'。按原金额'+(r.pass?'达到':'未达到')+' 30% 数值门槛。</p>':'';
    const duplicate=r.duplicate&&r.duplicate.materialTotal!==r.total?'<p>若把末家买入的半成品价与新增境内采购相加，再计入各家进口，合计 '+yuan(r.duplicate.materialTotal)+
      '，算出 '+C.formatValueAddedRate(r.duplicate.rate,r.duplicate.pass)+'。半成品价包含上游投入，容易重复计入，不能代替原始料件。</p>':'';
    const source=current?'<p>打开时本单显示 '+esc(current)+'，沿用本单已录入口径。这里的草稿独立计算。</p>':'';
    const missing=r.gaps.map(item=>'<li>'+btn(item.step,esc(item.text)+' →')+'</li>').join('');
    return '<p class="chain-status">'+status+'</p><strong data-chain-result>'+rate+'</strong>'+tally+
      (r.blocks.length?'<p class="chain-alert">'+r.blocks.map(esc).join('。')+'。</p>':'')+
      (missing?'<p>还需核对</p><ul>'+missing+'</ul>':'')+source+duplicate+
      '<p>各参与企业的原始料件只计一次。转移价不进入累计分母，单企采购数据保留在本单内。</p>'+
      '<p>比例不能证明免税资格。还要核实备案、工序与排除情形。</p>'+rule();
  }
  function show(trigger){
    let storage;
    try{storage=root.localStorage;}catch{storage=null;}
    const session=draftFor(trigger.dataset.chainOpen,storage), d=session.draft;
    const dialog=document.createElement('dialog');
    dialog.className='chain-dialog';
    // This worksheet has no order fields. Keep the order assistant in its original page.
    dialog.setAttribute('data-companion-exclude','');
    dialog.setAttribute('aria-labelledby','chain-heading');
    dialog.innerHTML='<header><span></span>'+btn('close','关闭')+'</header><section></section><footer><small role="status"></small><nav></nav></footer>';
    const page=dialog.querySelector('section'),status=dialog.querySelector('small');
    status.textContent=session.warning||'草稿按本单编号保存在本机。';
    let step=0;
    function save(){status.textContent=session.save()||'已存为本机草稿，本单和专业台未改。';}
    function draw(){
      const n=d.rows.length, last=step===n+2;
      let title,html;
      if(!step){
        title='哪些企业能一起算？';
        html='<p>不能任意合并。先查保税进口方式，再查海南直接上下游备案关系。</p>'+
          '<p class="chain-note">这里只试算一条连续加工链。多家并行供料时，请勿填成前后接续。</p>'+
          select(d,'bonded')+select(d,'linked')+(d.sale?btn(n+2,'直接看这份草稿的结果'):'')+example()+'<p>'+rule()+'</p>'+basic;
      }else if(step<=n){
        const i=step-1,row=d.rows[i];
        title=name(i)+' 自己投入了多少？';
        html='<p>只填本批实际新增、应计入的原始料件。境内采购按不含增值税的到厂价。</p>'+
          amount(row,'imported','新增进口料件')+amount(row,'domestic','新增境内采购')+
          (i?amount(row,'transfer',name(i-1)+' → '+name(i)+' 半成品转移价')+'<p class="chain-note">交接价只供核对。不要把它填进新增采购。</p>':'')+
          (step===n?btn('more','还有下游企业，继续添加')+(n>2?btn('fewer','本次只算到 '+name(i-1)):''):'');
      }else if(!last){
        title='交接和销售记录对得上吗？';
        html=(d.legacySale?'<p class="chain-note">旧草稿的售价“'+esc(d.legacySale)+'”未标明内销企业。请核实归属，本次只用下方所填售价。</p>':'')+
          amount(d,'sale',name(n-1)+' 的最终内销成交价')+select(d,'filing')+select(d,'proof')+
          '<p>可对照各家原始采购、领料记录、上游累计码和半成品交接凭证。无须上传单据。</p>';
      }else{
        title='保税累计增值率';
        html=result(d,trigger.dataset.chainRate);
      }
      dialog.querySelector('header span').textContent='保税累计 · '+(step+1)+' / '+(n+3);
      page.innerHTML='<h2 tabindex="-1" id="chain-heading">'+title+'</h2>'+html;
      dialog.querySelector('nav').innerHTML=(step?btn('prev','上一步'):'')+btn(last?'close':'next',last?'返回本单':step===n+1?'查看累计结果':'下一步',true);
      page.scrollTop=0;
      if(dialog.open)page.querySelector('h2').focus({preventScroll:true});
    }
    dialog.addEventListener('input',event=>{
      const field=event.target,key=field.dataset.chainField;
      if(!key)return;
      edit(d,step,key,field.value);
      if(key!=='proof'&&dialog.querySelector('[data-chain-field="proof"]')){
        dialog.querySelector('[data-chain-field="proof"]').value=d.proof;
      }
      if(field.tagName==='INPUT'){
        const value=number(field.value);
        field.setAttribute('aria-invalid',String(Boolean(field.value.trim())&&(value===null||key==='sale'&&Number(value)===0)));
        field.nextElementSibling.textContent=hint(field.value,key);
      }
      save();
    });
    dialog.addEventListener('click',event=>{
      const action=event.target.closest('button')?.dataset.chainDo;
      if(!action)return;
      if(action==='close'){dialog.close();return;}
      if(action==='more'||action==='fewer'){resize(d,action==='more');step=d.rows.length;save();}
      else if(action==='prev')step--;
      else if(action==='next')step++;
      else step=Number(action);
      draw();
    });
    dialog.addEventListener('close',()=>{dialog.remove();if(trigger.isConnected)trigger.focus({preventScroll:true});},{once:true});
    document.body.append(dialog);
    draw();
    dialog.showModal();
    page.querySelector('h2').focus({preventScroll:true});
  }
  if(typeof document!=='undefined')document.addEventListener('click',event=>{
    const trigger=event.target.closest?.('[data-chain-open]');
    if(trigger)show(trigger);
  });
  const api={entry,assess,initial,draftFor,number,edit,resize};
  root.HainanCumulativeJourney=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
