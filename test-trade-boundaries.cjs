'use strict';
// 以既有订单的报价口径做双向核对。边界两侧要在原试算中得到相反结论。
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {evaluate,boundaries}=require('./export-quote.js');
const {reply}=require('./export-quote-assistant.js');
const base=Object.freeze({currency:'USD',price:'120',qty:'100',unit:'件',fx:'7.10',
  goods:'70000',common:'2000',target:'15',funds:'60000',deposit:'10',deadline:'20',
  feeA:'3000',daysA:'22',feeB:'5000',daysB:'17'});
const blank=Object.freeze({cap:null,cut:null,extra:null,other:null,required:null,minRate:null,fullGap:null});
const amount=minor=>String(minor/100n)+'.'+String(minor%100n).padStart(2,'0');
const cents=text=>BigInt(text.replace('.',''));
test('同一助手只谈客户原条件下的成本和预付界限，复核未填和范围',()=>{
  const ask=(question,delta={})=>{
    const raw=Object.freeze({...base,...delta});
    return reply(question,raw,evaluate(raw));
  };
  const cost='按方案B，客户不加价，整批成本还要降多少才能达到目标毛利？';
  const funds='本单可用资金不变，方案B至少预付百分之几才够？';
  assert.match(ask(cost),/4,580\.00.*72,420\.00.*420\.00/);
  assert.doesNotMatch(ask(cost),/2,580|甲/);
  assert.match(ask(funds),/19\.96%.*17,000\.00/);
  assert.match(ask(funds,{price:'100',funds:'0'}),/100%.*6,000\.00/);
  assert.match(ask(funds,{funds:''}),/自有资金/);
  assert.match(ask(cost,{target:''}),/毛利率/);
  assert.match(ask(cost,{price:'100'}),/全免.*11,650\.00/);
  assert.match(ask(cost,{scopeB:'partial'}),/全程/);
  assert.equal(ask('出口退税后成本还要降多少？'),'');
});
test('客户坚持每件 120 美元时，压成本与提高预付按同一原单分别谈',()=>{
  const before=evaluate(base);
  assert.equal(before.options[0].onTime,false);
  assert.equal(before.options[1].onTime,true);
  const {A,B}=boundaries(base);
  assert.deepEqual(B,{cap:'72420.00',cut:'4580.00',extra:'420.00',other:'0.00',
    required:'17000.00',minRate:'19.96',fullGap:'0.00'});
  assert.equal(A.cut,'2580.00');
  assert.equal(A.minRate,'17.61');
  assert.deepEqual(evaluate(base),before);
  assert.equal(evaluate({...base,feeB:B.extra}).options[1].meetsTarget,true);
  assert.equal(evaluate({...base,feeB:'420.01'}).options[1].meetsTarget,false);
  assert.equal(evaluate({...base,deposit:'19.95'}).options[1].headroom,'-2.60');
  assert.equal(evaluate({...base,deposit:B.minRate}).options[1].headroom,'5.92');
});
test('客户全付、路线另付全免都不够时，给剩余差额，不能要求负费用或超额预付',()=>{
  assert.deepEqual(boundaries({...base,price:'100',funds:'0'}).B,
    {cap:'60350.00',cut:'16650.00',extra:null,other:'11650.00',
      required:'77000.00',minRate:null,fullGap:'6000.00'});
  const r=boundaries({...base,target:'0',price:'150',funds:'77000',deposit:''}).B;
  assert.equal(r.extra,'34500.00');
  assert.equal(r.cut,'0.00');
  assert.equal(r.required,'0.00');
  assert.equal(r.minRate,'0.00');
});
test('未知不能填零，不拿到港价和不完整的本单作结论',()=>{
  for(const key of ['price','qty','goods','fx','common','feeB']){
    assert.deepEqual(boundaries({...base,[key]:''}).B,blank,key);
  }
  for(const scopeA of ['partial','unknown','not-sure']){
    const result=boundaries({...base,scopeA});
    assert.deepEqual(result.A,blank);
    assert.deepEqual(result.B,boundaries(base).B);
  }
  assert.deepEqual(boundaries(null),{A:blank,B:blank});
  const x=boundaries({...base,target:'',funds:''}).B;
  assert.deepEqual(x,blank);
  assert.deepEqual(boundaries({...base,deposit:'',deadline:'',daysB:''}).B,boundaries(base).B);
});
test('到分之前收入不能先取整，百分比临界值与原预付款取整一致',()=>{
  const raw={currency:'USD',qty:'1',fx:'1.005',goods:'1',common:'0',feeA:'0',funds:'0',price:'1',target:'0'};
  const result=boundaries(raw).A;
  assert.equal(result.cap,'1.00');
  assert.equal(evaluate(raw).revenue,'1.01');
  assert.equal(result.minRate,'99.01');
  const tiny=boundaries({...raw,goods:'0.01',fx:'0.005'}).A;
  assert.equal(tiny.cap,'0.00');
  assert.equal(tiny.minRate,'100.00');
  assert.equal(tiny.other,'0.01');
  assert.equal(boundaries({...raw,goods:'0.01',fx:'0.004999'}).A.fullGap,'0.01');
});
test('金额全部转原计算器验证，成本再多一分、预付少一个基点均跨界',()=>{
  let seed=99181;
  const pick=max=>(seed=seed*16807%2147483647)%max;
  let money=0,cash=0;
  for(let i=0;i<1200;i++){
    const raw={...base,price:amount(BigInt(5000+pick(40000))),target:amount(BigInt(pick(6000))),
      funds:amount(BigInt(pick(8000000))),fx:(5000000+pick(5000000))/1000000+'',deposit:''};
    const x=boundaries(raw).B;
    if(x.extra!==null){
      const fee=cents(x.extra);
      assert.equal(evaluate({...raw,feeB:amount(fee)}).options[1].meetsTarget,true);
      assert.equal(evaluate({...raw,feeB:amount(fee+1n)}).options[1].meetsTarget,false);
      money++;
    }
    if(x.minRate!==null){
      const rate=cents(x.minRate);
      assert.ok(cents(evaluate({...raw,deposit:x.minRate}).options[1].headroom)>=0n);
      if(rate>0n)assert.ok(cents(evaluate({...raw,deposit:amount(rate-1n)}).options[1].headroom)<0n);
      cash++;
    }else assert.equal(cents(evaluate({...raw,deposit:'100'}).options[1].headroom),-cents(x.fullGap));
  }
  assert.ok(money>250&&cash>700);
});
