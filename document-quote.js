/* Original-currency quote lines. Stored rows are never re-priced on page load. */
(function(root) {
  'use strict';
  const currencies={CNY:'人民币',USD:'美元',EUR:'欧元',HKD:'港元',JPY:'日元',GBP:'英镑',SGD:'新加坡元',AUD:'澳元',CAD:'加元',CHF:'瑞士法郎',KRW:'韩元',THB:'泰铢',MYR:'马来西亚林吉特',IDR:'印尼盾',INR:'印度卢比',NZD:'新西兰元',VND:'越南盾',AED:'阿联酋迪拉姆'};
  if(typeof Intl.supportedValuesOf==='function'&&typeof Intl.DisplayNames==='function'){
    const names=new Intl.DisplayNames(['zh-CN'],{type:'currency'});
    for(const code of Intl.supportedValuesOf('currency')){
      if(!Object.hasOwn(currencies,code))currencies[code]=names.of(code)||code;
    }
  }
  const scale=1000000n;
  function scaled(raw,places=6){
    const value=String(raw??'').trim();
    if(!/^\d{1,12}(?:\.\d+)?$/.test(value))return null;
    const [whole,part='']=value.split('.');
    return part.length>places?null:BigInt(whole+part.padEnd(places,'0'));
  }
  const rounded=(n,d)=>(n*2n+d)/(2n*d);
  function convert(row,amount,quantity,code,fxKey,label){
    if(!Object.hasOwn(currencies,code))throw new Error('请选择'+label+'的币种。');
    const fx=code==='CNY'?scale:scaled(row[fxKey]);
    if(fx===null||fx===0n)throw new Error('请补充'+currencies[code]+'折人民币的汇率。');
    return rounded(amount*quantity*fx*100n,scale**3n);
  }
  function number(row,key,label){
    const n=scaled(row[key]);
    if(n===null)throw new Error('请补充或核对'+label+'。');
    return n;
  }
  function charge(row,key,label){
    const status=row[key+'Status'];
    if(status==='included')return 0n;
    if(status!=='extra')throw new Error('请确认'+label+'是否另付，尚未询到可稍后再算。');
    const amount=number(row,key+'Amount',label);
    return convert(row,amount,scale,row[key+'Currency'],key+'Fx',label);
  }
  function calculate(kind,row){
    if(!['imported','domestic','sale'].includes(kind))throw new Error('请选择金额用途。');
    if(kind==='imported'&&row.importBasis==='unsplit')throw new Error('这张单据只给了含税包价，请先确认其中的货款和另列税款。');
    const unit=row.mode==='unit';
    if(!unit&&row.mode!=='total')throw new Error('请选择按总价或单价填写。');
    const price=number(row,unit?'unitPrice':'documentTotal',unit?'单价':'本批总价');
    const qty=unit?number(row,'quantity','本批数量'):scale;
    if(unit&&!qty)throw new Error('本批数量须大于零。');
    let gross=convert(row,price,qty,row.currency,'exchange','货款');
    if(kind==='sale'&&String(row.discount||'').trim()){
      const discount=convert(row,number(row,'discount','整批折扣'),scale,row.currency,'exchange','折扣');
      if(discount>gross)throw new Error('整批折扣超过销售金额。');
      gross-=discount;
    }
    if(kind!=='imported'){
      if(!['net','gross'].includes(row.taxBasis))throw new Error('请确认单据上是含税价还是未税价。');
      if(row.taxBasis==='gross'){
        const vat=number(row,'taxRate','单据内含的增值税率');
        if(vat>100n*scale)throw new Error('请核对单据上的增值税率。');
        gross=rounded(gross*100n*scale,100n*scale+vat);
      }
    }
    if(kind!=='sale'){
      gross+=charge(row,'freight','运费')+charge(row,'insurance','保险费');
    }
    if(gross>=10n**15n)throw new Error('折合人民币超过本批金额上限，请核对单位。');
    return gross;
  }
  const empty=(mode='total')=>({documentVersion:1,mode,currency:'CNY',freightCurrency:'CNY',insuranceCurrency:'CNY'});
  function update(row,key,value){
    const next={...row,[key]:value};
    for(const [currency,fx] of [['currency','exchange'],['freightCurrency','freightFx'],['insuranceCurrency','insuranceFx']]){
      if(key===currency&&value!==row[key]){delete next[fx];delete next[fx+'Source'];delete next[fx+'Date'];}
      if(key===fx){
        next[fx+'Source']='手填汇率';
        next[fx+'Date']=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});
      }
    }
    return next;
  }
  function moved(row){
    return ['unitPrice','documentTotal','quantity','freightAmount','insuranceAmount','discount','taxRate'].some(k=>String(row[k]??'').trim()!=='');
  }
  function fields(kind,row){
    const result=[];
    const add=(name,label,tip,choices)=>result.push({name,label,tip,choices});
    const currency=(key,label)=>add(key,label,'照报价单这一项的币种选择。',Object.entries(currencies).map(([code,name])=>[code,name+' '+code]));
    const rate=(code,key)=>{
      if(code==='CNY')return;
      add(key,'1 '+(currencies[code]||'单位外币')+'折合多少人民币','可以用本单采用的汇率，也可以取欧洲央行公布的参考值做报价试算。');
    };
    const charges=(key,label)=>{
      add(key+'Status',label,'只计算本批实际承担的这段费用；已含在报价中的费用只算一次。',[['','请选择'],['included','报价已含或无此费用'],['extra','另付'],['unknown','还没问']]);
      if(row[key+'Status']==='extra'){
        add(key+'Amount','另付'+label,kind==='domestic'?'填本批另付的不含增值税到厂费用。':'填本批到境内输入地点起卸前另付的费用。');
        currency(key+'Currency',label+'币种');rate(row[key+'Currency'],key+'Fx');
      }
    };
    currency('currency','单据币种');
    if(row.mode==='unit'){
      add('unitPrice','单价（'+row.currency+'）','抄单据上的每件、每台或每公斤报价。');
      add('quantity',kind==='sale'?'本批销售数量':'本批耗用数量',kind==='sale'?'按单价使用的单位填本批卖出的数量。':'买了 1,000 个，这次用了 200 个，就填 200。按领料单核对，单位与单价一致。');
      add('unit','数量单位（选填）','照报价单写“件”“台”或“公斤”，数量与单价用同一单位。');
    }else add('documentTotal','本批总价（'+row.currency+'）','填归属本批的整笔货款。整张订单分几批用时，只取本批用掉的部分。');
    rate(row.currency,'exchange');
    if(kind==='imported')add('importBasis','单据金额指什么？','按单据区分货款和含进口税费的包价。只有包价时，先向供货方索取货款和税费明细。',[['','货款（另列的进口税费已剔除）'],['unsplit','含进口税费的包价，尚未拆分']]);
    if(kind!=='imported'){
      add('taxBasis','单据怎么写？','照发票或报价单选择；拿不准可以先保存，确认后再算。',[['','请选择'],['net','未税价'],['gross','含增值税'],['unknown','还没确认']]);
      if(row.taxBasis==='gross')add('taxRate','价内增值税率（%）','按单据标明的税率填，例如税率 13% 就填 13。');
    }
    if(kind==='sale')add('discount','整批折扣或返利（'+row.currency+'，可留空）','只有尚未从本行货款扣减的折扣才填，沿用单据的含税口径。');
    else{charges('freight','运费');charges('insurance','保险费');}
    return result;
  }
  function describe(kind,row){
    const rate=(code,key)=>code==='CNY'?'':('，折人民币汇率 '+(row[key]||'待补')+
      (row[key+'Date']?'（'+(row[key+'Source']==='ECB'?'欧洲央行参考值':'手填')+' '+row[key+'Date']+'）':''));
    const price=(row.mode==='unit'?(row.unitPrice||'待补')+' '+row.currency+' × '+(row.quantity||'待补')+' '+(row.unit||''):(row.documentTotal||'待补')+' '+row.currency)+rate(row.currency,'exchange');
    const sections=[price];
    if(kind==='imported'&&row.importBasis==='unsplit')sections.push('含进口税费的包价待拆分');
    if(kind!=='imported')sections.push(row.taxBasis==='gross'?'价内增值税 '+(row.taxRate||'待补')+'%':row.taxBasis==='net'?'未税价':'含税口径待确认');
    if(kind==='sale'&&row.discount)sections.push('另扣折扣 '+row.discount+' '+row.currency);
    if(kind!=='sale')for(const [key,name] of [['freight','运费'],['insurance','保险费']]){
      sections.push(row[key+'Status']==='extra'?name+' '+(row[key+'Amount']||'待补')+' '+row[key+'Currency']+rate(row[key+'Currency'],key+'Fx'):
        row[key+'Status']==='included'?name+'已含或无此费用':name+'待确认');
    }
    return sections.join('；');
  }
  function importFreight(state){
    try{
      const mode=JSON.parse(state.quoteModes||'{}').imported;
      const rows=JSON.parse(state.lineDrafts||'{}').imported;
      if(mode!=='lines'||!Array.isArray(rows)||!rows.length||rows.some(r=>r?.documentVersion!==1))return {available:false};
      let amount=0n;
      for(const row of rows)amount+=charge(row,'freight','运费');
      return {available:true,amount:Number(amount)/100,allIncluded:rows.every(r=>r.freightStatus==='included')};
    }catch{return {available:false};}
  }
  const api={currencies,empty,calculate,update,moved,fields,describe,importFreight};
  root.HainanDocumentQuote=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
