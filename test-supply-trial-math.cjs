'use strict';
// TASK-027. Freeze the arithmetic and fixtures before loading the product module.
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');

const order = Object.freeze({
  item:'6205-2RS 密封轴承',qty:'1200',unit:'套',place:'海口工厂收货区',deadline:'20',common:'600',scope:'same',
  labelA:'横滨交运',currencyA:'JPY',priceA:'1100',fxA:'0.047',freightA:'7200',insuranceA:'360',
  portA:'1200',truckA:'1500',taxA:'2100',daysA:'18',advanceA:'30',
  labelB:'含运保至洋浦',currencyB:'USD',priceB:'8',fxB:'7.10',freightB:'0',insuranceB:'0',
  portB:'900',truckB:'1600',taxB:'2600',daysB:'22',advanceB:'100'
});
const expedite = (side,fee,days) => ({kind:'expedite',side,fee,...(days===undefined?{}:{days})});
const late = daily => ({kind:'late',daily});
const cash = funds => ({kind:'cash',funds});
const cases = [];
const safe = BigInt(Number.MAX_SAFE_INTEGER);

// Read each decimal as its own fraction. Only round a gross invoice or a first payment to cents.
function roundedProduct(factors, numerator=100n, denominator=1n) {
  for(const value of factors){
    const [whole,part='']=value.split('.');
    numerator*=BigInt(whole+part);
    denominator*=10n**BigInt(part.length);
  }
  const rounded=numerator/denominator+(numerator%denominator*2n>=denominator?1n:0n);
  assert.ok(rounded<=safe);
  return Number(rounded);
}
const cents=value=>roundedProduct([value]);
const count=value=>value==null||value===''?null:Number(value);
function expected(raw,req) {
  const limit=count(raw.deadline);
  function supplier(side) {
    const field=k=>raw[k+side];
    const fx=field('currency')==='CNY'?'1':field('fx');
    const gross=field('price')&&fx?roundedProduct([raw.qty,field('price'),fx]):null;
    const advance=gross!==null&&field('advance')?roundedProduct([field('advance')],BigInt(gross),100n):null;
    const remaining=req.kind==='cash'&&advance!==null?cents(req.funds)-advance:null;
    const fast=req.kind==='expedite'&&req.side===side;
    const days=count(fast?req.days:field('days'));
    const slack=days===null||limit===null?null:limit-days;
    const extra=fast?cents(req.fee):req.kind==='late'?cents(req.daily)*Math.max(0,-slack):0;
    const charges=[raw.common,...['freight','insurance','port','truck','tax'].map(field)];
    const total=gross!==null&&charges.every(Boolean)?gross+extra+charges.reduce((sum,x)=>sum+cents(x),0):null;
    assert.ok(total===null||Number.isSafeInteger(total));
    return {total,days,slack,extra,advance,remaining};
  }
  const A=supplier('A'),B=supplier('B');
  return {ok:true,A,B,delta:req.kind==='cash'?null:B.total-A.total};
}
function add(group,name,raw,req,ok=true){
  const want=ok?expected(raw,req):{ok:false};
  cases.push({group,name,raw:Object.freeze(raw),req:Object.freeze(req),want});
  return want;
}
const fixed=(name,req)=>add('原单',name,order,req);
const directed=(name,raw,req)=>add('边界',name,raw,req);
const reject=(name,req,change={})=>add('拒绝',name,{...order,...change},req,false);

const one=fixed('乙加急加1000元，第20天验收',expedite('B','1000','20'));
assert.deepEqual(one.A,{total:7500000,days:18,slack:2,extra:0,advance:1861200,remaining:null});
assert.deepEqual(one.B,{total:7486000,days:20,slack:0,extra:100000,advance:6816000,remaining:null});
assert.equal(one.delta,-14000);
assert.equal(fixed('改成加1500元，不累加',expedite('B','1500','20')).delta,36000);
const penalty=fixed('改问原报价每天800元',late('800'));
assert.deepEqual([penalty.B.days,penalty.B.extra,penalty.B.total,penalty.delta],[22,160000,7546000,46000]);
const budget=fixed('手上现金6万元，只看首笔',cash('60000'));
assert.deepEqual([budget.A.remaining,budget.B.remaining,budget.delta],[4138800,-816000,null]);
for(const [fee,delta] of [['1139.99',-1],['1140',0],['1140.01',1]]){
  assert.equal(fixed('乙加急平价边界 '+fee,expedite('B',fee,'20')).delta,delta);
}
for(const daily of ['569.99','570','570.01'])fixed('逾期平价边界 '+daily,late(daily));
for(const funds of ['0','18611.99','18612','18612.01','68159.99','68160','68160.01']){
  fixed('首笔边界 '+funds,cash(funds));
}
fixed('换回原条件',late('0'));

directed('不填新天数，不能套回22天',order,expedite('B','200'));
directed('空天数不能变成当天',order,expedite('A','150',''));
directed('甲零加急费且当天验收',order,expedite('A','0','0'));
directed('新天数上限',order,expedite('B','0.01','99999'));
directed('未给原期限仍可核对费用',{...order,deadline:''},expedite('A','1.23','10'));
directed('对手无交期及首付仍可核对费用',{...order,daysB:'',advanceB:''},expedite('A','0'));
directed('两家均延期，分别计算',{...order,deadline:'17'},late('800'));
directed('两家都未晚到',{...order,deadline:'22'},late('800'));
directed('甲晚乙不晚',{...order,daysA:'22',daysB:'20'},late('0.01'));
directed('双方零天零期限',{...order,deadline:'0',daysA:'0',daysB:'0'},late('999999999999.99'));
directed('只缺乙首付',{...order,advanceB:''},cash('0'));
directed('甲零首付区别于未给乙比例',{...order,advanceA:'0',advanceB:''},cash('1.01'));
directed('无运保税及期限，首笔按货款',{...order,freightA:'',taxB:'',deadline:''},cash('18612'));
// Same-batch confirmation is a precondition. Shared acceptance charges are not part of a down payment.
directed('同范围缺共同费用，首笔仍可验算',{...order,common:''},cash('60000'));
directed('甲缺单价，不影响乙的余额',{...order,priceA:''},cash('60000'));
directed('乙未填换算汇率，不影响甲的余额',{...order,fxB:''},cash('60000'));
directed('十二位金额上界',order,cash('999999999999.99'));
directed('十二位加急费上界',order,expedite('B','999999999999.99','0'));
reject('未确认同范围且共同费用空白',cash('60000'),{scope:'',common:''});
reject('两份提议未确认同批',cash('60000'),{scope:''});
reject('明确不是同一批货',cash('60000'),{scope:'different'});
directed('外币六位及整批半分',{...order,priceA:'0.000125',qty:'1000.000000',fxA:'0.04',
  priceB:'0.000003',fxB:'5.000000',advanceA:'50',advanceB:'50'},cash('0.01'));
const minimal={...order,qty:'1',common:'0',deadline:'0',currencyA:'CNY',currencyB:'CNY',fxA:'',fxB:'',
  priceA:'9.91',priceB:'9.91',daysA:'0',daysB:'1000'};
for(const side of ['A','B'])for(const k of ['freight','insurance','port','truck','tax'])minimal[k+side]='0';
const atLimit=late('90071992547.40');
assert.equal(directed('安全整数分上界',minimal,atLimit).B.total,Number.MAX_SAFE_INTEGER);
directed('距上界一分',{...minimal,priceB:'9.90'},atLimit);
reject('合计超出一分',atLimit,{...minimal,priceB:'9.92'});
reject('两边同时溢出，差额可表示也不能算',late('999999999999.99'),{deadline:'0',daysA:'99999',daysB:'99999'});
reject('仅甲方超出安全分值',late('999999999999.99'),{deadline:'20',daysA:'99999',daysB:'20'});
for(const key of ['item','unit','qty','place','scope','common','priceA','fxB','freightA','insuranceB','portA','truckB','taxA']){
  for(const trial of [expedite('A','25','1'),late('5')])reject('缺少 '+key+' '+trial.kind,trial,{[key]:''});
}
for(const key of ['deadline','daysA','daysB'])reject('逾期缺少 '+key,late('1'),{[key]:''});
reject('范围明确不一致',expedite('A','0','3'),{scope:'different'});
reject('非法原币单价',late('1'),{priceA:'-1'});
reject('错误运费不当成零',expedite('B','5','20'),{freightB:'1.456'});
reject('折合不满半分',late('2'),{...minimal,priceA:'0.004999'});
for(const bad of ['', '-1', '1.234', '1e3', '1,000', '1000000000000', 'NaN', null, 3, false, ['1']]){
  for(const req of [cash(bad),late(bad),expedite('B',bad,'20')])reject(req.kind+' 无效金额 '+JSON.stringify(bad),req);
}
for(const bad of ['-1','0.1','000020','100000','1e2',null,20,false]){
  reject('无效交期 '+JSON.stringify(bad),expedite('A','0',bad));
}
for(const req of [null,{},[],{kind:'other'},expedite('C','1','20'),{kind:'expedite',fee:'1'},
  {kind:'expedite',side:'A',funds:'10'},{kind:'late',fee:'800'},{kind:'cash',daily:'100'}]){
  reject('缺少或错用字段 '+JSON.stringify(req),req);
}
for(const req of [{kind:['late'],daily:'800'},{kind:{toString:null},daily:'800'},
  {...cash('60000'),currency:'USD'},{...expedite('B','1000','20'),daily:'800'},
  {...late('800'),funds:'60000'},{...late('800'),priceB:'0'}]){
  reject('拒绝错误类别或混入其他试算字段 '+JSON.stringify(req),req);
}

const seed=27015;
let state=seed;
function pick(limit){
  state^=state<<13;
  state^=state>>>17;
  state^=state<<5;
  return (state>>>0)%limit;
}
function decimal(n,places=2){
  const digits=String(n).padStart(places+1,'0');
  return digits.slice(0,-places)+'.'+digits.slice(-places);
}
for(let i=0;i<512;i++){
  const raw={...order,qty:decimal(1000000+pick(1e9),6),common:decimal(pick(3e5)),deadline:String(pick(41))};
  for(const side of ['A','B']){
    const code=['CNY','JPY','USD','EUR','SGD'][pick(5)];
    raw['currency'+side]=code;
    raw['fx'+side]=code==='CNY'?'':decimal(10000+pick(8e6),6);
    raw['price'+side]=decimal(1000000+pick(2e9),6);
    raw['days'+side]=String(pick(51));
    raw['advance'+side]=decimal(pick(10001));
    for(const key of ['freight','insurance','port','truck','tax'])raw[key+side]=decimal(pick(3e5));
  }
  const trial=(name,req,base=raw)=>add('随机',i+' '+name,base,req);
  const original=trial('原价',late('0'));
  const gap=original.delta;
  const side=gap>0?'A':'B';
  for(const offset of [-1,0,1]){
    const fee=Math.abs(gap)+offset;
    if(fee<0)continue;
    const outcome=trial('加急平价 '+offset,expedite(side,decimal(fee),i%2?raw.deadline:undefined));
    assert.equal(outcome.delta,side==='A'&&offset!==0?-offset:offset);
  }
  trial('逾期',late(decimal(pick(5e5))));
  trial('余款',cash(decimal(pick(1e9))));
  trial('首笔缺一侧',cash(decimal(pick(1e9))),{...raw,['advance'+(i%2?'A':'B')]:''});
  const swapped={...raw};
  for(const k of Object.keys(raw))if(k.endsWith('A')){
    const b=k.slice(0,-1)+'B';
    swapped[k]=raw[b];
    swapped[b]=raw[k];
  }
  const reversed=trial('甲乙对调',late('0'),swapped);
  assert.deepEqual(reversed.A,original.B);
  assert.deepEqual(reversed.B,original.A);
  assert.equal(reversed.delta+gap,0);
}

function compare(calculate){
  const failures=[];
  for(const {group,name,raw,req,want} of cases){
    let actual;
    try{
      actual=calculate(raw,req);
      assert.equal(actual.ok,want.ok);
      if(!want.ok){
        assert.match(actual.error,/\S/);
        assert.ok(actual.delta==null,'拒绝时不能输出差额');
        continue;
      }
      for(const side of ['A','B']){
        for(const key of Object.keys(want[side])){
          assert.equal(actual[side][key],want[side][key],side+'.'+key);
        }
      }
      assert.equal(actual.delta,want.delta,'B 减 A');
    }catch(error){
      failures.push({group,name,raw,req,want,actual,reason:error.message});
    }
  }
  return failures;
}

const sha=text=>createHash('sha256').update(text).digest('hex');
if(process.argv.includes('--vectors')){
  console.log(JSON.stringify(cases));
}else{
  const counts={};
  for(const {group} of cases)counts[group]=(counts[group]||0)+1;
  console.log(JSON.stringify({seed,counts,n:cases.length,vectors:sha(JSON.stringify(cases))}));
  if(!process.argv.includes('--oracle')){
    const target='./import-offers-trial.js';
    const fs=require('node:fs');
    console.log('模块 SHA256',sha(fs.readFileSync(require.resolve(target))));
    const {calculate}=require(target);
    assert.equal(typeof calculate,'function');
    const failures=compare(calculate);
    console.log(JSON.stringify({passed:cases.length-failures.length,failed:failures.length}));
    for(const failure of failures)console.log(JSON.stringify(failure));
    if(failures.length)process.exitCode=1;
  }
}
