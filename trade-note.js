// 经办人查看本次结果时才组装。只取计算结果与列明的数字，不传入对外函件。
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory({
    HainanImportBrief:require('./import-offers-brief.js'),HainanSupplyTrial:require('./import-offers-trial.js'),
    HainanExportQuote:require('./export-quote.js'),HainanExportSchedule:require('./export-schedule.js'),
    HainanExportExchange:require('./export-exchange.js')
  });
  else root.HainanTradeNote=factory(root);
})(globalThis,function(site){
  'use strict';
  const data=x=>x&&typeof x==='object'&&!Array.isArray(x);
  const number=value=>String(value).replace(/[,，]/g,'').trim().replace(/(\.\d*?)0+$/,'$1')
    .replace(/\.$/,'').replace(/\B(?=(\d{3})+(?:\.|$))/g,',');
  const unit=value=>typeof value==='string'&&/^[\p{L}㎡³²/·]{1,8}$/u.test(value.trim())?value.trim():'（单位待核）';
  const yuan=value=>number(value)+' 元';
  const side=id=>id==='A'?'甲':'乙';
  function purchase(raw,trial){
    const brief=site.HainanImportBrief;
    if(!data(raw)||!brief||!raw.qty||!raw.priceA&&!raw.priceB)return null;
    const {result:r,title,credit}=brief.describe(raw);
    if(Object.keys(r.errors).length)return null;
    let simulation='';
    if(trial){
      const trialResult=site.HainanSupplyTrial?.calculate(raw,trial);
      if(!trialResult?.ok)return null;
      // 费用可以先试，给同事复核的加急方案必须还包含新的验收时间。
      if(trial.kind==='expedite'&&trialResult[trial.side].days===null)return null;
      simulation=site.HainanSupplyTrial.describe(raw,trial);
    }
    const fees=item=>item.total!==null?brief.money(item.total):item.subtotal!==null?
      '未含另列税款小计 '+brief.money(item.subtotal)+'，税款待核':'到厂费用待核';
    const each=id=>{
      const o=r[id],day=o.days===null?'交期待核':'第 '+o.days+' 天验收'+(r.same?'，'+brief.when(o.slack):'');
      return side(id)+' '+fees(o)+'，'+day+'。';
    };
    const same=r.same,complete=same&&r.delta!==null;
    const basis=!same?'范围未确认一致，分开核对':!complete?'到厂金额待核':title;
    const gap=complete?(r.delta===0?'到厂合计相同。':side(r.cheaper)+'少 '+brief.money(Math.abs(r.delta))+'。'):'';
    const cash=same?credit||'首付款待核。':'';
    const carried=['A','B'].filter(id=>raw['priceBasis'+id]==='delivered').map(side).join('、');
    const review=['A','B'].filter(id=>raw['priceBasis'+id]==='review').map(side).join('、');
    const next=!same?'确认同一规格、数量、起算日和到厂验收点。':!complete?'核齐另付费用和税款后再比总价。':
      trial?.kind==='expedite'?'请供应商书面确认加急费、付款时点与整批验收日。':
      '确认报价有效期、整批验收日和付款节点。';
    return [
      '采购核对　'+basis+'。本批 '+number(raw.qty)+' '+unit(raw.unit)+(raw.deadline?'，最迟第 '+number(raw.deadline)+' 天验收':'，验收期限待核')+'。',
      '原报价　'+each('A')+each('B')+gap+cash,
      trial?'本次假设　'+simulation:'付款条件　甲首付 '+brief.money(r.A.advance)+'，乙首付 '+brief.money(r.B.advance)+'。另付费用的付款时间单独核对。',
      '请采购核实　'+(review?review+'的计价范围已变化，先重核。':'')+next+(carried?carried+'为含费报价，带回进口单据前须拆分。':'')
    ];
  }
  function margin(row,target){
    if(row.profit===null)return '毛利待核';
    const loss=row.profit.startsWith('-');
    return (loss?'亏损 ':'毛利 ')+yuan(row.profit.replace('-',''))+'，毛利率 '+row.margin+'%'+
      (row.meetsTarget==null?'':(row.meetsTarget?'，达到 ':'，未达 ')+number(target)+'% 目标');
  }
  function sale(raw,{calendar,exchange}={}){
    const math=site.HainanExportQuote;
    if(!data(raw)||!math||calendar&&exchange)return null;
    if(calendar&&!['shipment','receipt','acceptance','included'].includes(calendar.point))return null;
    const info=math.evaluate(raw);
    if(Object.keys(info.errors).length||!info.options.some(row=>row.cost!==null||row.days!==null))return null;
    const dates=calendar&&site.HainanExportSchedule?.assess(raw,calendar);
    const fx=exchange&&site.HainanExportExchange?.evaluate(raw,exchange);
    if(calendar&&(!dates?.ok||!dates.rows.some(row=>row.date))||exchange&&!fx?.ok)return null;
    const full=info.options.filter(row=>row.cost!==null);
    const scope=row=>raw['scope'+row.id]==='partial'?'只到港或中途点':'全程费用待核';
    const prices=info.options.map(row=>{
      if(row.cost===null){
        if(!raw['fee'+row.id]&&!raw['days'+row.id]&&!raw['scope'+row.id])return '';
        return row.id+' '+scope(row)+'。';
      }
      const applied=fx?fx.options.find(item=>item.id===row.id):row;
      if(!applied)return row.id+' 折算待核。';
      let text=row.id+' 成本 '+yuan(applied.cost)+'，'+margin(applied,info.target);
      if(fx&&applied.difference!==null){
        const difference=applied.difference;
        text+=difference==='0.00'?'，与原报价持平':(difference.startsWith('-')?'，比原报价少 ':'，比原报价多 ')+yuan(difference.replace('-',''));
      }
      if(!fx&&row.floor!==null&&row.meetsTarget!==true)text+='，目标单价至少 '+info.currency+' '+number(row.floor);
      return text+'。';
    }).join('');
    const anchor=info.currency==='CNY'?'':raw.fx?'，原汇率 '+number(raw.fx):'，原汇率待核';
    const unitLabel=unit(raw.unit);
    const price=raw.price?'客户价 '+info.currency+' '+number(raw.price)+'/'+unitLabel:'客户价待核';
    const revenue=fx?fx.revenue:info.revenue;
    const summary=(raw.qty?number(raw.qty)+' '+unitLabel:'数量待核')+'，'+price+anchor+
      (revenue===null?'，收入待核。':(fx?'，按假设折合 ':'，折合 ')+yuan(revenue)+'。');
    const timing=calendar?calendarText(raw,calendar,dates):info.options.map(row=>{
      if(raw['scope'+row.id]&&raw['scope'+row.id]!=='full')return '';
      if(!raw['fee'+row.id]&&!raw['days'+row.id])return '';
      if(row.days===null)return row.id+' 交期待核。';
      return row.id+' '+row.days+' 天'+(row.onTime===null?'，期限待核':row.onTime?'，'+(row.days===info.deadline?'刚好到限':'期限内可达'):
        '，晚 '+(Number(row.days)-Number(info.deadline))+' 天')+'。';
    }).join('');
    const hasDeadline=dates?dates.rows.filter(row=>row.date):info.options.filter(row=>row.onTime!==null);
    const late=hasDeadline.length&&hasDeadline.every(row=>dates?row.slack<0:!row.onTime);
    let lead='先核交期、收款和成本';
    if(late)lead='暂不承诺原交期';
    else if(fx)lead='重核换汇后的毛利';
    else if(full.length&&full.every(row=>row.profit?.startsWith('-')))lead='已核齐的走法均亏损，先复核价格';
    else if(full.length&&full.every(row=>row.meetsTarget===false))lead='已核齐的走法均未达毛利目标';
    else if(full.some(row=>row.headroom?.startsWith('-')))lead='先核对资金缺口';
    return ['接单核对　'+lead+'。'+summary,(fx?'换汇后':'原报价')+'　'+(prices||'整批成本待核。'),
      (calendar?'本次假设　':'交付　')+(timing||'交付节点待核。'),fx?exchangeText(exchange,fx):fundingText(math,raw,info,full)];
  }
  function calendarText(raw,terms,dates){
    const receipt=dates.point==='acceptance'?site.HainanExportSchedule.assess(raw,{
      ready:terms.ready,due:terms.due,point:'receipt'
    }):null;
    const point={shipment:'装运',receipt:'签收',acceptance:'验收',included:'验收'}[dates.point];
    const extra=dates.point==='acceptance'?'，签收后验收 '+terms.acceptDays+' 天':'';
    return terms.ready+' 起算，最迟 '+terms.due+' '+point+extra+'。'+dates.rows.map(row=>{
      if(!row.date)return row.id+' '+point+'日待核。';
      const day=receipt?.rows?.find(item=>item.id===row.id)?.date;
      const start=day?row.id+' 签收日 '+day+'，':'';
      return start+row.id+' '+row.date+' '+point+(row.slack<0?'，晚 '+(-row.slack)+' 天':row.slack===0?'，刚好到限':'，余 '+row.slack+' 天')+'。';
    }).join('');
  }
  function exchangeText(request,fx){
    return '本次假设　确定折算 '+fx.currency+' '+number(request.fixed)+'，合 '+yuan(request.cny)+'。'+
      (request.rate?'余款 '+fx.currency+' '+number(fx.remaining)+' 按 '+number(request.rate)+'。':'整批折算已确定。')+
      '另付手续费 '+yuan(request.fee)+'。请财务另核到账与资金时点。';
  }
  function fundingText(math,raw,info,full){
    if(info.advance===null||!full.length)return '请销售和财务核实　客户预付条件、尾款前支出和资金缺口待核。';
    const without=math.evaluate({...raw,deposit:'0'});
    const cash=row=>row.headroom===null?'需自筹 '+yuan(row.funding):row.headroom==='0.00'?'刚好够用':
      (row.headroom.startsWith('-')?'差 ':'余 ')+yuan(row.headroom.replace('-',''));
    return '尾款前付清成本　预付 '+number(raw.deposit)+'%'+(raw.funds?'，手头 '+yuan(raw.funds):'')+'。'+
      full.map(row=>{
        const base=without.options.find(item=>item.id===row.id);
        return row.id+' '+(base.funding===row.funding?cash(row):
          '首款先到可另用时'+cash(row)+'，未到或手头已含首款时'+cash(base))+'。';
      }).join('')+'请财务核实到账时点。';
  }
  return {sale,purchase};
});
