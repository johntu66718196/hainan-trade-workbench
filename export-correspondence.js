// 草稿只在本页内存里，正文与内部核对提示分别渲染。没有发送接口。
(function(root) {
  'use strict';
  const localDay=()=>{
    const date=new Date();
    return [date.getFullYear(),date.getMonth()+1,date.getDate()].map(n=>String(n).padStart(2,'0')).join('-');
  };
  const select=(id,label,options)=>'<div class="eq-field"><label for="letter-'+id+'">'+label+
    '</label><select id="letter-'+id+'" name="'+id+'">'+options.map(([key,name])=>'<option value="'+key+'">'+name+'</option>').join('')+'</select></div>';
  const field=(id,label,placeholder='',attr='')=>'<div class="eq-field"><label for="letter-'+id+'">'+label+
    '</label><input id="letter-'+id+'" name="'+id+'" maxlength="180" autocomplete="off" placeholder="'+placeholder+'" '+attr+'></div>';

  function agreedDeposit(input,raw){
    if(!raw.deposit?.trim())return '';
    // 仅简化单一、明确的预付条款。可另写一项尾款日期，其他自由表述仍由业务员完整复核。
    const [first,...rest]=input.payment.normalize('NFKC').split(/[,;。、]/u).map(part=>part.trim()).filter(Boolean);
    const rate=first?.match(/^(?:(?:客户)?预付(?:款|比例)?(?:为)?\s*(\d{1,3}(?:\.\d{1,2})?)\s*%|(\d{1,3}(?:\.\d{1,2})?)\s*%\s*(?:advance|deposit|prepayment))$/iu);
    if(!rate||rest.length>1)return '';
    const percent=rate[1]||rate[2];
    if(Number(percent)!==Number(raw.deposit))return '';
    const dates=/^(?:尾款|余款)?(?:验收|交货|签收|收货|到货|发货|交付|装船)(?:前|后|时)?\s*(?:\d+\s*天内?)?\s*(?:付清|结清)(?:尾款|余款)?$/u;
    const balance=/^balance\s+(?:due\s+)?(?:on\s+delivery|within\s+\d+\s+days?(?:\s+(?:of|after)\s+(?:acceptance|receipt|delivery))?)\.?$/iu;
    if(rest.length&&!dates.test(rest[0])&&!balance.test(rest[0]))return '';
    for(const rate of input.start.normalize('NFKC').matchAll(/(\d+(?:\.\d+)?)\s*%/gu)){
      if(Number(rate[1])!==Number(percent))return '';
    }
    return percent;
  }

  function fundsReview(previous,raw,input,preview){
    if(!previous||previous.preview!==preview||previous.form!==JSON.stringify(input))return '';
    const keys=new Set([...Object.keys(previous.raw),...Object.keys(raw)]);
    const changed=[...keys].filter(key=>previous.raw[key]!==raw[key]);
    if(!changed.length||changed.some(key=>key!=='deposit'&&key!=='funds'))return '';

    const percent=agreedDeposit(input,raw);
    if(!percent)return '';

    // 草稿报出价可能与客户还价不同。用本次计价单位和选定路线对照首款可用与不可另加两种情况。
    const bill=root.HainanTradeCorrespondence.bill(raw,input);
    if(!bill.ok||Object.keys(bill.result.errors).length)return '';
    const selected=result=>result.options.find(row=>row.id===input.via);
    const early=selected(bill.result);
    if(early?.funding==null)return '';
    const late=selected(root.HainanExportQuote.evaluate({...bill.raw,deposit:'0'}));
    const amount=value=>value.replace(/[,，]/g,'').replace(/\.00$/,'').replace(/\B(?=(\d{3})+(?:\.|$))/g,',')+' 元';
    const balance=row=>row.headroom===null?'需自筹 '+amount(row.funding):row.headroom==='0.00'?'正好够用':
      row.headroom.startsWith('-')?'还差 '+amount(row.headroom.slice(1)):'还余 '+amount(row.headroom);
    const prefix='草稿仍写预付 '+percent+'%。';
    if(early.funding===late.funding)return prefix+'不另加首款，'+balance(late)+'。';
    const funds=raw.funds?.trim();
    return prefix+'首款能先用吗？'+(funds?'若另有 '+amount(funds)+'，':'')+'首款先到账可用时'+balance(early)+
      '。若'+(funds?'手头资金已含首款，或':'')+'成本先付，'+balance(late)+'。';
  }

  function mount(host,orderId,changeUnit){
    const panel=document.createElement('section');
    panel.id='eq-letter';
    panel.hidden=true;
    panel.innerHTML='<form novalidate><div class="eq-grid" data-letter-step="recipient">'+
      select('kind','收件人',[['customer','给客户回价'],['carrier','给货代询价'],['receivable','与客户核对尾款']])+
      select('lang','正文语言',[['zh','中文'],['en','English']])+'</div>'+
      '<p class="eq-note" id="letter-basis-note"></p>'+
      '<div class="eq-grid" data-letter-step="cargo">'+field('item','可对外的品名和规格')+field('place','约定交货点','请写清港口或仓库')+
      select('unitStyle','正文计量单位',[['en','英文'],['raw','保留本单单位']])+'</div>'+
      '<div class="eq-grid" data-letter-step="pickup">'+field('origin','提货点')+field('pack','件数、包装和毛重体积（选填）')+'</div>'+
      '<div class="eq-grid" data-letter-step="pricing">'+select('billing','回价方式',[['unit','按本单单位'],['box','按箱报价'],['lot','按整批报价']])+
      field('perBox','每箱装多少','填装箱量','inputmode="decimal"')+field('boxes','总箱数（选填）','按装箱量计算','inputmode="numeric"')+'</div>'+
      '<button type="button" id="letter-change-unit" data-letter-step="offer">按箱或整批报</button>'+
      '<div class="eq-grid" data-letter-step="offer">'+select('via','按哪条路线预计交期',[['','请选择'],['A','方案 A'],['B','方案 B']])+
      field('offer','本次报出单价','请单独填写','inputmode="decimal"')+field('until','报价有效至','','type="date"')+'</div>'+
      '<p id="letter-equation" aria-live="polite"></p>'+
      '<div class="eq-grid" data-letter-step="terms">'+field('basis','报价包含哪些费用，谁承担其余费用')+field('start','交期从什么条件达成后算','如收到预付款并确认图纸')+
      field('payment','付款条件','请写清比例和日期')+'</div></form>'+
      '<button type="button" id="letter-check-billing" data-check-billing hidden>核对计价单位 →</button>'+
      '<p id="letter-warning" role="status"></p><button id="letter-review" type="button" hidden>已核对本单变化，更新正文</button>'+
      '<section id="letter-result" hidden><h3>对外正文预览 · 未发送</h3><div id="letter-preview" tabindex="0" dir="auto"></div>'+
      '<div class="letter-actions"><button type="button" id="letter-copy">复制正文</button>'+
      '<button type="button" id="letter-download">保存为文本</button><span id="letter-status" role="status"></span></div></section>';
    host.append(panel);
    const get=id=>panel.querySelector('#letter-'+id);
    const form=panel.querySelector('form'),fields=form.elements;
    const events=new AbortController();
    const listen=(node,name,fn)=>node.addEventListener(name,fn,{signal:events.signal});
    let accepted='',lastPreview='',step='',priceKey='',billingError='',delivery=null,reviewKey='';
    let customerDraft=null;
    const prices=new Map();
    function showBilling(raw,input,currency){
      const box=input.billing==='box',lot=input.billing==='lot',unit=raw.unit?.trim()||'原单位';
      // 只保留当前草稿的手填价格。每箱与每只不能直接沿用同一个数。
      const key=JSON.stringify([currency,unit,input.billing,box?input.perBox.trim():lot?raw.qty:'']);
      if(priceKey&&priceKey!==key){
        prices.set(priceKey,fields.offer.value);
        fields.offer.value=input.offer=prices.get(key)||'';
      }
      priceKey=key;
      for(const name of ['perBox','boxes'])fields[name].closest('.eq-field').hidden=!box;
      fields.billing.options[0].textContent='按本单单位（'+unit+'）';
      form.querySelector('[for="letter-perBox"]').textContent='每箱装多少'+unit+'？';
      form.querySelector('[for="letter-offer"]').textContent=lot?'本次报出总额（'+currency+'）':
        '本次报出单价（'+currency+' / '+(box?'箱':unit)+'）';
      get('change-unit').textContent=lot?'按整批报价 · 更改':box?'按箱报价 · 更改':'按箱或整批报';
      const line=get('equation');
      line.hidden=!['offer','pricing'].includes(step);
      if(line.hidden)return;
      const estimate=root.HainanTradeCorrespondence.bill(raw,{...input,offer:step==='pricing'?'':input.offer});
      billingError=estimate.ok?'':estimate.field;
      line.classList.toggle('eq-error',!estimate.ok);
      if(!estimate.ok){line.textContent=estimate.error;return;}
      const count=estimate.qty+' '+estimate.unit;
      const total=estimate.total?.replace(/\B(?=(\d{3})+\.)/g,',');
      const source=box?raw.qty+' '+unit+' ÷ 每箱 '+input.perBox.trim()+' '+unit+' ＝ '+count:lot?'整批 '+raw.qty+' '+unit:count;
      line.textContent=total?(lot?'整批 '+raw.qty+' '+unit:count+' × '+currency+' '+input.offer.trim())+' ＝ '+currency+' '+total:
        (step==='pricing'||box||lot?source:'');
      line.hidden=!line.textContent;
    }
    function render(reviewed=false){
      const current=root.HainanExportDecision.read(orderId);
      const raw=current?.raw||{};
      const currency=raw.currency||'CNY';
      const input=Object.fromEntries(new FormData(form));
      const customer=input.kind==='customer';
      const translated=input.lang==='en'&&root.HainanTradeCorrespondence.englishUnit(raw.unit);
      fields.unitStyle.closest('.eq-field').hidden=!translated;
      if(translated){
        fields.unitStyle.options[0].textContent=translated+'（英文）';
        fields.unitStyle.options[1].textContent=raw.unit+'（本单原文）';
      }
      get('basis-note').hidden=input.kind==='receivable'||step==='preview';
      for(const group of form.querySelectorAll('[data-letter-step]'))group.hidden=group.dataset.letterStep!==step;
      showBilling(raw,input,currency);
      get('basis-note').textContent='本单 '+(raw.qty||'数量待填')+' '+(raw.unit||'单位待填')+
        (customer?' · 报价币种 '+currency:'')+(input.lang==='en'?'。手填文字会原样保留，请用英文填写。':'。');
      const signature=JSON.stringify(raw);
      const unavailable=!current||current.local;
      const point={origin:input.origin.trim(),place:input.place.trim(),start:input.start.trim()};
      const today=localDay();
      fields.until.min=today;
      const result=root.HainanTradeCorrespondence.draft(input,raw,today);
      const reviewTarget=JSON.stringify([signature,input,result.preview]);
      const acknowledged=reviewed&&!unavailable&&reviewKey===reviewTarget;
      if(acknowledged)accepted=signature;
      const changed=!!accepted&&accepted!==signature;
      const moved=customer&&delivery&&!acknowledged&&(delivery.place!==point.place||
        delivery.start!==point.start||delivery.origin&&delivery.origin!==point.origin);
      const fundsNote=step==='preview'&&customer&&changed&&!unavailable&&!moved&&result.ready&&
        current.result&&!Object.keys(current.result.errors).length&&
        fundsReview(customerDraft,raw,input,result.preview);
      const ready=step==='preview'&&!unavailable&&!changed&&!moved&&result.ready;
      get('warning').hidden=step!=='preview';
      get('check-billing').hidden=step!=='preview'||unavailable||changed||moved||result.field!=='billing';
      get('review').hidden=step!=='preview'||(!changed&&!moved)||unavailable;
      reviewKey=get('review').hidden?'':reviewTarget;
      get('review').textContent=moved?'已核实新条件下的全程费用和天数':fundsNote?'已核对资金，查看草稿':'已核对本单变化，更新正文';
      const days=raw['days'+input.via],fee=raw['fee'+input.via];
      const route='方案 '+input.via+' 原填全程 '+(days?days+' 天':'待补')+'，另付费用 '+(fee?fee+' 元':'待补')+'。';
      get('warning').textContent=unavailable?'本单尚有未保存的内容。请先核对上方报价。':moved?
        '提货、交货地点或起算条件有变化。'+route+'请向货代核实，必要时先改本单路线。':changed?
        fundsNote||'报价依据已更新。请核对币种、单价、数量和交期，再更新正文。':(ready?'内部核对 · ':'')+result.warning;
      get('result').hidden=!ready;
      get('preview').textContent=ready?result.preview:'';
      get('status').textContent='';
      lastPreview=ready?result.preview:'';
      if(ready){
        accepted=signature;
        if(customer)delivery=point;
        customerDraft=customer?{raw:{...raw},form:JSON.stringify(input),preview:result.preview}:null;
      }else if(acknowledged){
        customerDraft=null;
      }
      return lastPreview;
    }
    function reviewedText(){
      const previous=lastPreview;
      const current=render();
      if(!current||current!==previous){
        if(current)get('status').textContent='正文已更新，请核对后再操作。';
        return '';
      }
      return current;
    }
    listen(form,'submit',event=>event.preventDefault());
    listen(get('change-unit'),'click',changeUnit);
    listen(get('check-billing'),'click',changeUnit);
    for(const event of ['change','input'])listen(form,event,()=>render());
    listen(root,'export-quote-change',event=>{if(!panel.hidden&&event.detail?.orderId===orderId)render();});
    listen(root,'pageshow',()=>{if(!panel.hidden)render();});
    listen(get('review'),'click',()=>{
      if(panel.hidden||step!=='preview'||get('review').hidden)return;
      if(render(true)){
        get('preview').focus({preventScroll:true});
        get('result').scrollIntoView({block:'nearest'});
      }
    });
    listen(get('copy'),'click',async()=>{
      const text=reviewedText();
      if(!text)return;
      try{
        await navigator.clipboard.writeText(text);
        if(text===lastPreview)get('status').textContent='已复制正文，尚未发送。';
      }catch{
        if(text!==lastPreview)return;
        const selection=root.getSelection();
        selection?.selectAllChildren(get('preview'));
        get('status').textContent='请手动复制上方正文，或保存为文本。';
      }
    });
    listen(get('download'),'click',()=>{
      const text=reviewedText();
      if(!text)return;
      const blob=new Blob(['\ufeff',text],{type:'text/plain;charset=utf-8'});
      const link=document.createElement('a');
      link.href=URL.createObjectURL(blob);
      link.download=(fields.kind.value==='customer'?'报价草稿':'货代询价')+'-'+localDay()+'.txt';
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),5000);
      get('status').textContent='已请求保存正文，尚未发送。';
    });
    return {
      show(name){
        step=name||'';
        panel.hidden=!step;
        if(step)render();
      },
      kind:()=>fields.kind.value,
      hasPreview:()=>Boolean(lastPreview),
      language:()=>fields.lang.value,
      checkBilling(){
        render();
        if(billingError)fields[billingError].focus();
        return !billingError;
      },
      via:()=>fields.via.value,
      destroy:()=>events.abort()
    };
  }
  root.HainanExportCorrespondence={mount};
})(globalThis);
