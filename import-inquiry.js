// 给供应商的纯文本。共用需求沿用原文，报价只决定补问哪些项目。
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.HainanImportInquiry=factory();
})(typeof window!=='undefined'?window:globalThis,function(){
  'use strict';
  const fail=error=>({text:'',error});
  const positive=s=>/^\d{1,12}(?:\.\d{1,6})?$/.test(s)&&/[1-9]/.test(s);
  const amount=s=>/^\d{1,12}(?:\.\d{1,2})?$/.test(s);
  const days=s=>/^\d{1,5}$/.test(s);
  const fees={
    freight:['国际运费','international freight'],
    insurance:['保险费','insurance'],
    port:['港杂费','port charges'],
    truck:['到厂短驳费','inland delivery'],
    tax:['税费','taxes and duties']
  };

  function read(raw,key){
    const property=Object.getOwnPropertyDescriptor(raw,key);
    if(!property)return '';
    const value=property.value;
    if(typeof value!=='string'||/[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/u.test(value))return null;
    return value.trim();
  }

  function delivery(deadline,lead,en){
    if(deadline==='')return en?
      'How many calendar days do you need from order confirmation to delivery and acceptance of the entire lot?':
      '请确认从订单确认到整批到货并完成验收，最早需要多少个自然日。';
    const limit=Number(deadline);
    const when=en?(limit===0?'on the same day as order confirmation':
      'within '+limit+' calendar '+(limit===1?'day':'days')+' of order confirmation'):
      (limit===0?'在订单确认当天':'自订单确认起 '+limit+' 个自然日内');
    const question=en?'Can you deliver the entire lot and complete acceptance '+when+'?':
      '请确认能否'+when+'整批到货并完成验收。';
    if(lead!==''&&Number(lead)<=limit)return question;
    const earliest=en?' Please give the earliest possible delivery and acceptance date':'请说明最早可交货并完成验收的日期';
    const rush=lead===''?'':en?' and quote any expediting fee separately':'，并单列加急费';
    return question+earliest+rush+(en?'.':'。');
  }

  function build(raw,side,lang='zh'){
    if(!['A','B'].includes(side)||!['zh','en'].includes(lang))return fail('请核对询价对象和正文语言。');
    if(!raw||typeof raw!=='object'||Array.isArray(raw))return fail('请核对本批采购需求。');
    const item=read(raw,'item'),place=read(raw,'place'),qty=read(raw,'qty'),unit=read(raw,'unit');
    if(!item||item.length>80)return fail('请核对货物规格及验收要求，填写 80 字内的单行文字。');
    if(!qty||!positive(qty)||!unit||unit.length>12)return fail('请核对本批数量和计量单位。');
    if(!place||place.length>80)return fail('请核对交货及验收点，填写 80 字内的单行文字。');

    // 不遍历订单，不读取另一家、内部预算、汇率、备注或供应商名称。
    const get=key=>read(raw,key+side);
    const deadline=read(raw,'deadline'),lead=get('days');
    if((deadline!==''&&!days(deadline))||(lead!==''&&!days(lead)))return fail('请核对交期要求和到厂验收天数。');
    const price=get('price'),advance=get('advance');
    if(price!==''&&!positive(price))return fail('请核对报价单价。');
    if(advance!==''&&(!amount(advance)||Number(advance)>100))return fail('请核对首付比例。');
    const en=lang==='en',missing=[];
    const basis=get('priceBasis');
    if(!['','delivered','review'].includes(basis))return fail('请先核对单价包含的费用。');
    for(const [key,labels] of Object.entries(fees)){
      const value=get(key);
      if(basis&&key!=='tax'){
        if(value!==''&&(!amount(value)||/[1-9]/.test(value)))return fail('分项费用与含费报价不一致，请先核对。');
        continue;
      }
      if(value==='')missing.push(labels[en?1:0]);
      else if(!amount(value))return fail('请核对'+labels[0]+'的填写格式。');
    }

    const lines=en?[
      'Dear Supplier,',
      'Please review the specifications and delivery point below and flag any differences.',
      'Goods and acceptance requirements — '+item+'\nQuantity — '+qty+' '+unit+'\nDelivery and acceptance point — '+place
    ]:[
      '您好！',
      '请核对以下货物规格和交货地点，如有偏差请单独说明。',
      '货物及验收要求　'+item+'\n本批数量　'+qty+' '+unit+'\n交货及验收点　'+place
    ];
    lines.push(delivery(deadline,lead,en));
    if(!price)lines.push(en?'Please quote the unit price and specify the currency.':'请提供单价并注明报价币种。');
    if(basis)lines.push(en?
      'Please break down the delivered unit price into the goods, international freight, insurance, port charges and inland delivery. Indicate any extras separately and confirm which amount the advance payment applies to.':
      '请分别列明货价、国际运费、保险、港杂和到厂短驳，标出单价已含和需另付的项目，并确认首付款按哪部分金额计算。');
    if(missing.length)lines.push(en?
      'Please mark each item below as included or excluded and quote any extra charges separately.\n• '+missing.join('\n• '):
      '请逐项确认报价是否已含'+missing.join('、')+'，需另付的请单列。');
    if(!advance)lines.push(en?'Please specify the advance payment percentage and when it is due.':'请说明首付款比例及付款节点。');
    lines.push(en?'Please confirm how long your quote is valid. Thank you.':'请一并确认报价有效期，谢谢！');
    return {text:lines.join('\n\n'),error:''};
  }
  return {build};
});
