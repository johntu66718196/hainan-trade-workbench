// 两家到厂报价只跟随本机测算编号，采用某家单据另由用户确认。
(function(root){
  'use strict';
  const key='hainan_trade_desk_v16', previous='hainan_trade_desk_v11';
  const doc=typeof module==='object'&&module.exports ? require('./document-quote.js') : null;
  const fields={
    item:['货物型号及验收要求',80],qty:['本批数量','positive'],unit:['单位',12],place:['交货及验收点',80],
    deadline:['交期要求','days'],common:['共同费用','amount'],scope:['比较范围','scope']
  };
  const supplier={
    label:['供应商名称',36],currency:['币种','currency'],price:['原币单价','positive'],fx:['折算汇率','positive'],
    priceBasis:['单价是否含到厂费用','priceBasis'],
    freight:['国际运费','amount'],insurance:['保险费','amount'],port:['港杂费','amount'],truck:['到厂短驳费','amount'],
    tax:['另列税额','amount'],days:['验收天数','days'],advance:['首付比例','percent']
  };
  const sides=['A','B'];
  const scopeBasis=['item','qty','unit','place'];
  const charges=['freight','insurance','port','truck'];
  const hasExtra=(raw,side)=>charges.some(k=>/[1-9]/u.test(raw[k+side]||''));
  const sameOffers=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>a[k]===b[k]);
  for(const side of sides){
    for(const [field,[label,rule]] of Object.entries(supplier)){
      fields[field+side]=[(side==='A'?'甲方':'乙方')+label,rule];
    }
  }
  const fail=error=>({ok:false,raw:{},error});
  const success=raw=>({ok:true,raw,error:''});
  const damaged='本机测算记录格式异常，已保留原记录。请先在专业台核对备份。';
  const missing='本机找不到这笔测算。请回到原浏览器，在“我的测算”中重新选择。';
  const invalid='进口报价字段或格式不正确，请核对后重试。';
  const validRecord=value=>{
    if(!value||typeof value!=='object'||Array.isArray(value))return false;
    const proto=Object.getPrototypeOf(value);
    // 允许来自另一窗口的普通对象，拒绝自定义原型上继承的报价字段。
    return proto===null||(Object.getPrototypeOf(proto)===null&&Object.hasOwn(proto,'constructor')&&!Object.keys(proto).length);
  };

  function fieldError(name,value){
    if(value==='')return '';
    const [label,rule]=fields[name];
    if(typeof rule==='number')return value.length<=rule?'':label+'最多填 '+rule+' 个字。';
    if(rule==='scope')return ['same','different'].includes(value)?'':'请确认两家的比较范围。';
    if(rule==='priceBasis')return ['delivered','review'].includes(value)?'':'请核对'+label+'。';
    if(rule==='currency'){
      const codes=(doc||root.HainanDocumentQuote)?.currencies;
      if(!codes)return '币种表未加载，请刷新后重试。';
      return Object.hasOwn(codes,value)?'':'请重新选择'+label+'。';
    }
    if(rule==='days')return /^\d{1,5}$/.test(value)?'':label+'请填最多 5 位非负整数。';
    if(rule==='positive')return /^\d{1,12}(?:\.\d{1,6})?$/.test(value)&&/[1-9]/.test(value)?
      '':label+'须大于零，整数最多 12 位，小数最多 6 位。';
    if(!/^\d{1,12}(?:\.\d{1,2})?$/.test(value))return label+'请填非负数，整数最多 12 位，小数最多 2 位。';
    return rule==='percent'&&Number(value)>100?label+'不能超过 100%。':'';
  }
  function check(raw,partial){
    if(!validRecord(raw))return invalid;
    for(const name of Reflect.ownKeys(raw)){
      const field=Object.getOwnPropertyDescriptor(raw,name);
      if(!Object.hasOwn(fields,name)||!field.enumerable||typeof field.value!=='string')return invalid;
      const issue=fieldError(name,field.value);
      if(issue)return issue;
    }
    // 单独编辑汇率时币种来自本单，合并后才能核对两者。
    if(!partial)for(const side of sides){
      if(raw['fx'+side]&&(raw['currency'+side]||'CNY')==='CNY')return '人民币报价无需填写汇率，请核对报价币种。';
      if(raw['priceBasis'+side]==='delivered'){
        const name=side==='A'?'甲方':'乙方';
        if(!raw['price'+side])return '请先填写'+name+'单价，再确认是否已含到厂费用。';
        if(hasExtra(raw,side))return name+'有另付运保、港杂或短驳费，请按分项核对。';
      }
    }
    return '';
  }
  function validate(raw){
    try{return check(raw,false);}catch{return invalid;}
  }

  function snapshot(id){
    if(typeof id!=='string'||!id.trim())return fail('请先选择有编号的测算。');
    let text,book;
    try{
      text=root.localStorage.getItem(key);
      if(text===null)return fail(root.localStorage.getItem(previous)===null?missing:
        '本机只有旧版测算记录。请先在专业台打开这笔测算。');
    }catch{return fail('无法读取本机测算，请检查浏览器的存储权限。');}
    try{book=JSON.parse(text);}catch{return fail(damaged);}
    if(!Array.isArray(book?.orders)||!book.orders.every(o=>typeof o?.id==='string'&&o.id.trim()))return fail(damaged);
    const found=book.orders.filter(o=>o.id===id);
    if(!found.length)return fail(missing);
    if(found.length!==1)return fail('本机有重复的测算编号，请先在专业台核对。');
    const order=found[0];
    const recorded=order.checks?.salesFlow;
    const flow=recorded===undefined||recorded===''?order.voyage?.flow:recorded;
    if(order.openingDraft||flow!=='mainland')return fail('请先建立测算并确认成品去向为内地，再比较进口报价。');
    const saved=order.importOffers===undefined?{}:order.importOffers;
    if(!validRecord(saved)||Object.keys(saved).some(k=>k==='prototype'||Object.hasOwn(Object.prototype,k)))return fail(damaged);
    // 未知扩展保留在原单，不交给表单，也不能由报价页写入。
    const raw=Object.fromEntries(Object.entries(saved).filter(([name])=>Object.hasOwn(fields,name)));
    const issue=validate(raw);
    if(issue)return fail('本单已有进口报价需核对。'+issue);
    return {ok:true,raw,order,book,text};
  }
  function read(id){
    const state=snapshot(id);
    return state.ok?success(state.raw):state;
  }

  function write(id,patch,options){
    let edits,expected;
    try{
      const issue=check(patch,true);
      if(issue)return fail(issue);
      if(!Object.keys(patch).length)return fail('请填写要保存的报价字段。');
      const prior=validRecord(options)?Object.getOwnPropertyDescriptor(options,'expected')?.value:undefined;
      if(validate(prior))return fail('请先重新读取本单报价，核对后再保存。');
      edits={...patch};
      expected={...prior};
    }catch{return fail(invalid);}

    const guarded=new Set(Object.keys(edits));
    const confirmBasis=sides.some(side=>guarded.has('priceBasis'+side));
    const editsBatch=scopeBasis.some(k=>guarded.has(k));
    // 即使两页的确认栏都空着，也只能确认用户看到的那一批货和验收点。
    if(edits.scope==='same')for(const name of scopeBasis)guarded.add(name);
    // 币种变化也会写汇率。单价与汇率都依赖输入时所见的币种，即使两页的汇率都为空。
    for(const side of sides){
      const currency='currency'+side, fx='fx'+side, price='price'+side;
      // 同一家的四笔费用共同决定能否切换含费报价，旧页不能跨切换写回。
      const fees=charges.map(k=>k+side);
      const editsFees=fees.some(k=>guarded.has(k));
      if(editsFees)for(const name of fees)guarded.add(name);
      if(editsFees||editsBatch||guarded.has(price)||guarded.has(currency))guarded.add('priceBasis'+side);
      if(guarded.has(fx)||guarded.has(price))guarded.add(currency);
      if(Object.hasOwn(edits,currency)&&(edits[currency]||'CNY')!==(expected[currency]||'CNY')){
        if(edits[fx]&&(expected[currency]||expected[price]))return fail('请先单独切换报价币种，再填写新汇率。');
        if(!edits[fx])edits[fx]='';
        guarded.add(fx);
        // 换币会改变原币单价的含义，不能把另一页刚报的价格直接换币计价。
        guarded.add(price);
      }
    }
    // 旧记录没有依据键。明确切回后的空串仍能识别为一次新的核对。
    const value=(raw,name)=>fields[name][1]==='priceBasis'?raw[name]:raw[name]||(fields[name][1]==='currency'?'CNY':'');
    const matches=(raw,reference)=>confirmBasis?sameOffers(raw,reference):
      [...guarded].every(name=>value(raw,name)===value(reference,name));
    for(let attempt=0;attempt<3;attempt++){
      const state=snapshot(id);
      if(!state.ok)return state;
      const {book,order,raw,text}=state;
      if(options.expectedStory!==undefined&&(!options.expectedStory||order.voyage?.story!==options.expectedStory||
        !sameOffers(raw,expected)))
        return fail('另一页已修改本单，请重新核对描述与采购要求。');
      if(!matches(raw,expected))return fail(confirmBasis?'另一页已修改本单报价，请重新核对后再选择单价是否含到厂费用。':edits.scope==='same'?
        '另一页已更改本单，请核对货物、数量、单位和验收点后再确认比较范围。':
        '另一页已修改本栏或关联的单价、币种、汇率、到厂费用。请核对最新报价后再填。');
      // 每次重读后再判断，以免另一页刚确认了旧批量或收货点。首次整组填写可同时确认。
      const changed=name=>Object.hasOwn(edits,name)&&value(raw,name)!==value(edits,name);
      const batchChanged=scopeBasis.some(changed);
      const changes={...edits};
      if(raw.scope==='same'&&batchChanged)changes.scope='';
      for(const side of sides){
        const basis='priceBasis'+side;
        if(edits[basis]==='delivered'&&hasExtra(raw,side))
          return fail('已有另付运保、港杂或短驳费用，请先按分项核对，不能在确认含费时清零。');
        // 只在用户明确切回分项时解除限制，不能由改价或清空单价自动回到可采用单据的状态。
        if(raw[basis]==='delivered'&&edits[basis]!==''&&
          (batchChanged||changed('price'+side)||changed('currency'+side)))changes[basis]='review';
      }
      const next={...raw,...changes};
      const issue=validate(next);
      if(issue)return fail(issue);
      // 比对语义时缺省币种等于人民币，回执仍须确认显式输入和范围清空都已写进原单。
      const persisted=values=>Object.keys(changes).every(name=>values[name]===changes[name]);
      const same=persisted(raw);
      order.importOffers={...order.importOffers,...changes};
      try{
        const updated=same?text:JSON.stringify(book);
        if(root.localStorage.getItem(key)!==text)continue;
        if(same)return success(raw);
        root.localStorage.setItem(key,updated);
      }catch{return fail('进口报价未能保存。请检查浏览器的存储权限和剩余空间。');}
      // 写后若有新报价，不重放本页旧值。
      const actual=read(id);
      if(!actual.ok)return actual;
      if(!persisted(actual.raw)||!matches(actual.raw,next))return fail('保存后本单报价有变化，请核对最新记录。');
      return actual;
    }
    return fail('其他页面正在更新测算记录，本次未保存。请核对最新报价后重试。');
  }
  root.HainanImportOffersStore={read,write,validate};
  if(typeof module==='object'&&module.exports)module.exports=root.HainanImportOffersStore;
})(globalThis);
