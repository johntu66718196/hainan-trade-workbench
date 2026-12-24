'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {basis,evaluate}=require('./export-exchange.js');

const T=Object.freeze({currency:'EUR',qty:'600',unit:'只',price:'20',fx:'7.80',goods:'72000',common:'2400',
  target:'12',deadline:'16',scopeA:'partial',feeA:'4200',daysA:'14',scopeB:'full',feeB:'6900',daysB:'16',deposit:'20',funds:'60000'});
const F=Object.freeze({currency:'USD',qty:'100',unit:'件',price:'120',fx:'7.10',goods:'70000',common:'2000',
  target:'15',deadline:'20',feeA:'3000',daysA:'22',feeB:'5000',daysB:'17'});
const split=Object.freeze({fixed:'2400',cny:'18720',rate:'7.68',fee:'0'});
const free=rate=>({fixed:'0',cny:'0',rate,fee:'0'});
const B=result=>result.options.find(row=>row.id==='B');

test('T 分笔试算只返回全程 B，不读预付款或实收状态',()=>{
  assert.deepEqual(basis(T),{ok:true,currency:'EUR',total:'12000.00'});
  const result=evaluate(T,split);
  assert.deepEqual(result,{ok:true,currency:'EUR',total:'12000.00',remaining:'9600.00',revenue:'92448.00',
    target:'12.00',options:[{id:'B',label:'方案 B',cost:'81300.00',profit:'11148.00',margin:'12.06',
      meetsTarget:true,difference:'-1152.00',breakEvenRate:'6.518750',targetRate:'7.673580'}]});
  const other={...T,deposit:'99',funds:'90000',received:'2400',later:'6000',daysB:'',deadline:''};
  assert.deepEqual(evaluate(other,split),result);
  assert.equal(T.fx,'7.80');
  assert.equal(split.fee,'0');
});

// 固定原话的 B 路数字，避开按百分数显示值反推达标。
test('T、F 整批、分笔、费用、全锁定和反向变动',()=>{
  const cases=[
    [T,free('7.80'),'93600.00','12300.00','0.00','13.14',true,'6.775000','7.698864'],
    [T,free('7.68'),'92160.00','10860.00','-1440.00','11.78',false,'6.775000','7.698864'],
    [T,{...split,fee:'100'},'92448.00','11048.00','-1252.00','11.95',false,'6.529167','7.685417'],
    [T,{fixed:'12000',cny:'93600',rate:'',fee:'0'},'93600.00','12300.00','0.00','13.14',true,null,null],
    [F,free('7.10'),'85200.00','8200.00','0.00','9.62',false,'6.416667','7.549020'],
    [F,free('6.30'),'75600.00','-1400.00','-9600.00','-1.85',false,'6.416667','7.549020'],
    [F,{fixed:'3600',cny:'25560',rate:'6.30',fee:'0'},'78480.00','1480.00','-6720.00','1.89',false,'6.123810','7.741457'],
    [F,{fixed:'3600',cny:'25560',rate:'6.30',fee:'100'},'78480.00','1380.00','-6820.00','1.76',false,'6.135715','7.755463'],
    [F,{fixed:'12000',cny:'85200',rate:'',fee:'0'},'85200.00','8200.00','0.00','9.62',false,null,null],
    [F,free('7.60'),'91200.00','14200.00','6000.00','15.57',true,'6.416667','7.549020'],
    [F,{fixed:'3600',cny:'25560',rate:'7.60',fee:'0'},'89400.00','12400.00','4200.00','13.87',false,'6.123810','7.741457']
  ];
  for(const [raw,request,...expected] of cases){
    const res=evaluate(raw,Object.freeze(request));
    assert.ok(res.ok,res.error);
    const row=B(res);
    assert.deepEqual([res.revenue,row.profit,row.difference,row.margin,row.meetsTarget,row.breakEvenRate,row.targetRate],expected);
  }
});

test('相差一分都显示 12.00%，实际只有 54.24 达标',()=>{
  const at=B(evaluate(T,{...split,fee:'54.24'}));
  const over=B(evaluate(T,{...split,fee:'54.25'}));
  assert.deepEqual([at.margin,at.meetsTarget,at.profit,at.difference,at.breakEvenRate,at.targetRate],
    ['12.00',true,'11093.76','-1206.24','6.524400','7.680000']);
  assert.deepEqual([over.margin,over.meetsTarget,over.profit,over.difference,over.breakEvenRate,over.targetRate],
    ['12.00',false,'11093.75','-1206.25','6.524402','7.680002']);
});

function invalid(result,field){
  assert.deepEqual(Object.keys(result).sort(),['error','field','ok']);
  assert.equal(result.ok,false);
  assert.equal(typeof result.error,'string');
  assert.ok(result.error.trim());
  assert.equal(typeof result.field,'string');
  if(field)assert.equal(result.field,field);
}

test('无有效原币报价、整批不足最小货币单位、原单字段错误均拒绝',()=>{
  for(const raw of [null,[],true,{},'EUR'])invalid(basis(raw));
  for(const [key,values] of Object.entries({
    currency:['CNY','CAD','',null,'usd','__proto__'],qty:['0','','-1','1e2','2.2222','1,2','9999999999999',true,600],
    price:['','0','-1','2.003','1e2','2.',[],20]})){
    for(const value of values){
      const raw={...T,[key]:value};
      invalid(basis(raw),key);
      invalid(evaluate(raw,split),key);
    }
  }
  for(const [qty,price] of [['0.125','1.01'],['0.001','0.01'],['1.001','0.01']]){
    const raw={...T,qty,price};
    invalid(basis(raw));
    invalid(evaluate(raw,free('7.80')));
  }
  assert.deepEqual(basis({...T,qty:'0.125',price:'1.04'}),{ok:true,currency:'EUR',total:'0.13'});
  for(const [key,value] of [['target','100'],['target','-1'],['target','12.001'],['fx','0'],['fx','7.7800001'],
    ['goods',''],['common',''],['goods','-1'],['common','1.001']])invalid(evaluate({...T,[key]:value},split),key);
});

test('未锁、全锁、费用未知与确认无费分开，金额和汇率拒绝不精确输入',()=>{
  for(const req of [undefined,null,[],true,{}])invalid(evaluate(T,req));
  for(const [key,bad] of Object.entries({
    fixed:['','12000.01','0','2400.001'],cny:['','0','18720.123'],
    fee:['','0.001','  '],rate:['','0','7.1234567']})){
    for(const value of [...bad,undefined,null,1,true,-1,{},[],'1e3','NaN','+1','-1','1,23','0x20','1.','9'.repeat(90)])
      invalid(evaluate(T,{...split,[key]:value}),key==='fixed'&&value==='0'?'cny':key);
  }
  invalid(evaluate(T,{...split,fixed:'12000'}),'rate');
  invalid(evaluate(T,{...free('7'),fixed:''}),'fixed');
  invalid(evaluate(T,{...free('7'),cny:''}),'cny');
  assert.match(evaluate(T,{...split,fee:''}).error,/费/);
  assert.deepEqual(evaluate(T,{fixed:'2,400.00',cny:'18，720',rate:'7.680000',fee:'0.00'}),evaluate(T,split));
});

test('未明确填入的费用、原币和人民币不能由默认属性补零',()=>{
  const open=free('7.68');
  for(const key of Object.keys(open)){
    const {[key]:missing,...rest}=open;
    const inherited=Object.assign(Object.create({[key]:missing}),rest);
    invalid(evaluate(T,inherited),key);
    const accessor=Object.defineProperty(rest,key,{get:()=>assert.fail('不应执行输入中的函数')});
    invalid(evaluate(T,accessor),key);
  }
});

test('原报价汇率未填只缺差额，未设目标只缺目标判断，零目标仍可核对',()=>{
  const noTarget=evaluate({...T,fx:'',target:''},split);
  assert.equal(noTarget.target,null);
  assert.deepEqual([B(noTarget).difference,B(noTarget).meetsTarget,B(noTarget).targetRate,B(noTarget).breakEvenRate],
    [null,null,null,'6.518750']);
  const zero=B(evaluate({...T,target:'0'},split));
  assert.equal(zero.meetsTarget,true);
  assert.equal(zero.targetRate,zero.breakEvenRate);
  const covered=B(evaluate(T,{...split,cny:'93000'}));
  assert.equal(covered.breakEvenRate,'0.000000');
  assert.equal(covered.targetRate,'0.000000');
  const onlyBreak=B(evaluate(T,{...split,cny:'81300'}));
  assert.equal(onlyBreak.breakEvenRate,'0.000000');
  assert.equal(onlyBreak.targetRate,'1.154830');
});

test('按到交货点的完整成本逐路计算，不根据时效剔除，另付费用每路各一次',()=>{
  const rows=evaluate({...F,labelA:'慢船',labelB:'快船'}, {...free('7.10'),fee:'25'}).options;
  assert.deepEqual(rows.map(x=>[x.id,x.label,x.cost,x.profit,x.difference]),
    [['A','慢船','75025.00','10175.00','-25.00'],['B','快船','77025.00','8175.00','-25.00']]);
  for(const patch of [{feeA:''},{feeA:'-100'},{scopeA:'unknown'},{scopeA:'partial'},{scopeA:'bad'}]){
    assert.deepEqual(evaluate({...F,...patch},free('7.10')).options.map(x=>x.id),['B']);
    invalid(evaluate({...F,...patch,scopeB:'partial'},free('7.10')));
  }
  const zero=B(evaluate({...T,goods:'0',common:'0',feeB:'0'},free('0.000001')));
  assert.deepEqual([zero.profit,zero.margin,zero.breakEvenRate,zero.targetRate],['0.01','100.00','0.000000','0.000000']);
});

test('日元按整批整数核对，其他外币精确到分，不因换币读入上次结果',()=>{
  for(const currency of ['EUR','USD','GBP','HKD','JPY']){
    const raw=Object.freeze({...T,currency});
    const res=evaluate(raw,split);
    assert.deepEqual([res.currency,res.total,res.remaining,B(res).profit],
      [currency,currency==='JPY'?'12000':'12000.00',currency==='JPY'?'9600':'9600.00','11148.00']);
  }
  const yen={...T,currency:'JPY'};
  invalid(basis({...yen,price:'1.01',qty:'1'}));
  invalid(evaluate(yen,{...split,fixed:'0.01'}),'fixed');
  assert.deepEqual(basis({...yen,price:'0.50',qty:'2'}),{ok:true,currency:'JPY',total:'1'});
  const locked=evaluate(yen,{fixed:'12000.00',cny:'600.00',rate:'',fee:'1'});
  assert.equal(locked.remaining,'0');
  assert.equal(B(locked).profit,'-80701.00');
});

test('半分向远离零方向舍入，不能对已显示的两个毛利做减法',()=>{
  const raw={...F,qty:'1',price:'0.01',goods:'0.01',common:'0',feeB:'0',target:'0',fx:'1'};
  const half=evaluate(raw,free('0.500000'));
  assert.deepEqual([half.revenue,B(half).profit,B(half).margin,B(half).difference],['0.01','-0.01','-100.00','-0.01']);
  const before=B(evaluate(raw,free('1.499999')));
  const after=B(evaluate({...raw,fx:'1.499999'},free('1.500000')));
  assert.deepEqual([before.profit,after.profit,after.difference],['0.00','0.01','0.00']);
  const tiny=B(evaluate(raw,free('0.000001')));
  assert.deepEqual([tiny.margin,tiny.meetsTarget],['-99999900.00',false]);
});

// 独立预期采用整数商、余数和二分搜索，避免用被测函数的向上取整式自证。
function format(integer,places=2){
  const divisor=10n**BigInt(places),abs=integer<0n?-integer:integer;
  return (integer<0n?'-':'')+String(abs/divisor)+'.'+String(abs%divisor).padStart(places,'0');
}
function rounded(n,d){
  const abs=n<0n?-n:n;
  const magnitude=abs/d+(2n*(abs%d)>=d?1n:0n);
  return format(n<0n?-magnitude:magnitude);
}
function firstPassing(passes){
  if(passes(0n))return 0n;
  let low=0n,high=1n;
  while(!passes(high))high*=2n;
  while(low+1n<high){
    const mid=(low+high)/2n;
    if(passes(mid))high=mid;
    else low=mid;
  }
  return high;
}

test('超过浮点安全范围的整批金额与极端目标率仍能逐档检验',()=>{
  const qty=999999999999n,price=99999999999999n,all=qty*price;
  const raw={...T,qty:String(qty),price:format(price),fx:'1'};
  assert.equal(basis(raw).total,format(all));
  const lock=evaluate(raw,{fixed:format(all-1n),cny:format(all-1n),rate:'1',fee:'0.01'});
  assert.deepEqual([lock.remaining,lock.revenue,B(lock).difference],['0.01',format(all),'-0.01']);
  const small={...T,qty:'1',price:'0.01',goods:'999999999999.99',common:'0.01',feeB:'0',target:'99.99'};
  const required=B(evaluate(small,free('1'))).targetRate;
  assert.equal(required,'1000000000000000000.000000');
  assert.ok(B(evaluate(small,free(required))).meetsTarget);
  assert.equal(B(evaluate(small,free('999999999999999999.999999'))).meetsTarget,false);
});

test('固定种子独立二分核对 2400 组金额、差额、门槛本档及低一档',t=>{
  let seed=20261215;
  const next=limit=>{
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    return BigInt(seed%limit);
  };
  let thresholds=0,covered=0,prior=0,locked=0;
  const scale=1000000n;
  for(let i=0;i<2400;i++){
    const currency=['EUR','GBP','USD','HKD','JPY'][i%5];
    const quantum=currency==='JPY'?100n:1n;
    const sum=(next(500000)+2n)*quantum;
    const fixed=i%12===0?sum:i%4===0?0n:next(Number(sum/quantum-1n))*quantum+quantum;
    const open=sum-fixed,known=fixed?next(2000000)+1n:0n;
    const cost=next(3000000),fee=next(9000),goal=i%11===0?0n:next(10000);
    const rate=next(14000000)+1n,original=next(12000000)+1n;
    const raw=Object.freeze({...T,currency,qty:'1',price:format(sum),common:'0',feeB:'0',goods:format(cost),
      target:format(goal),fx:format(original,6)});
    const req=Object.freeze({fixed:format(fixed),cny:format(known),fee:format(fee),rate:open?format(rate,6):''});
    const result=evaluate(raw,req);
    const context='seed=20261215 #'+i+' '+JSON.stringify({raw,req});
    assert.ok(result.ok,context);
    const income=r=>known*scale+open*r;
    const revenue=income(rate),profit=revenue-(cost+fee)*scale;
    const old=sum*original-cost*scale;
    const row=B(result);
    assert.deepEqual([result.revenue,row.cost,row.profit,row.difference,row.margin,row.meetsTarget],
      [rounded(revenue,scale),format(cost+fee),rounded(profit,scale),rounded(profit-old,scale),
        rounded(profit*10000n,revenue),profit*10000n>=revenue*goal],context);
    if(!open){
      locked++;
      assert.deepEqual([row.breakEvenRate,row.targetRate],[null,null],context);
      continue;
    }
    for(const [field,target] of [['breakEvenRate',0n],['targetRate',goal]]){
      const passes=r=>(income(r)-(cost+fee)*scale)*10000n>=income(r)*target;
      const min=firstPassing(passes);
      thresholds++;
      assert.equal(row[field],format(min,6),context);
      if(!min){covered++;continue;}
      const at=r=>B(evaluate({...raw,target:format(target)},{...req,rate:format(r,6)})).meetsTarget;
      assert.equal(at(min),true,context);
      assert.equal(passes(min-1n),false,context);
      if(min>1n){assert.equal(at(min-1n),false,context);prior++;}
    }
  }
  t.diagnostic(JSON.stringify({seed:20261215,thresholds,covered,prior,locked}));
});

test('全局脚本与 CommonJS 同口径，未访问存储、行情或用户数据',()=>{
  const vm=require('node:vm'),fs=require('node:fs');
  const forbidden=()=>assert.fail('不应有外部读写');
  const page=vm.createContext({fetch:forbidden,XMLHttpRequest:forbidden,WebSocket:forbidden,
    localStorage:{getItem:forbidden,setItem:forbidden},navigator:{sendBeacon:forbidden}});
  vm.runInContext(fs.readFileSync(require.resolve('./export-exchange.js'),'utf8'),page);
  const tool=page.HainanExportExchange;
  assert.deepEqual(Object.keys(tool).sort(),['basis','evaluate','portion']);
  assert.equal(tool.portion(T,split).remaining,'9600.00');
  assert.equal(tool.portion(T,{fixed:'12001',cny:'120'}).ok,false);
  assert.equal(tool.portion(T,{fixed:'0',cny:'8'}).ok,false);
  assert.equal(tool.portion(T,{fixed:'12000',cny:'93600'}).remaining,'0.00');
  assert.equal(JSON.stringify(tool.basis(T)),JSON.stringify(basis(T)));
  for(const req of [split,free('7.699999'),{...split,fee:''}]){
    assert.equal(JSON.stringify(tool.evaluate(T,req)),JSON.stringify(evaluate(T,req)));
  }
});
