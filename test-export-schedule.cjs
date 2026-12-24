'use strict';
// TASK-027. All examples are fictional. Compute expected calendar days before loading the site.
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const order = Object.freeze({currency:'USD',fx:'7.10',qty:'100',unit:'件',price:'120',
  goods:'70000',common:'2000',target:'15',deadline:'20',feeA:'3000',daysA:'22',feeB:'5000',daysB:'17'});
const dates = Object.freeze({ready:'2027-03-05',due:'2027-03-21',point:'receipt'});
const delay = Object.freeze({delay:'4',extension:'fixed',point:'receipt'});
const wait = Object.freeze({...dates,point:'acceptance',acceptDays:'2'});
const ship = Object.freeze({...dates,point:'shipment',shipB:'2027-03-17'});

// Gregorian ordinal and month walking avoid Date parsing, local time and DST in the oracle.
const leap = y=>y%4===0&&(y%100!==0||y%400===0);
const lengths = y=>[31,leap(y)?29:28,31,30,31,30,31,31,30,31,30,31];
function ordinal(iso){
  const [year,month,day]=iso.split('-').map(Number);
  const n=year-1;
  const jan=365*n+Math.floor(n/4)-Math.floor(n/100)+Math.floor(n/400);
  return jan+lengths(year).slice(0,month-1).reduce((a,b)=>a+b,0)+day;
}
const two = n=>String(n).padStart(2,'0');
function plus(iso,days){
  let [y,m,d]=iso.split('-').map(Number);
  d+=days;
  while(d>lengths(y)[m-1]){
    d-=lengths(y)[m-1];
    if(++m===13){m=1;y++;}
  }
  const result=y+'-'+two(m)+'-'+two(d);
  assert.equal(ordinal(result)-ordinal(iso),days);
  return result;
}
const cases=[];
function add(group,name,raw,terms,want){
  cases.push({group,name,raw:Object.freeze(raw),terms:Object.freeze(terms),want});
  return want;
}
function check(name,raw,terms,available,a,b,group='原单'){
  const rows=[a,b].map((days,i)=>({
    id:i?'B':'A',days,slack:days===null?null:available-days,
    date:terms.ready&&days!==null?plus(terms.ready,days):''
  }));
  return add(group,name,raw,terms,{ok:true,available,point:terms.point,rows});
}
function reject(name,terms,need,raw=order){
  add('拒绝',name,raw,terms,{ok:false,need});
}
const receipt=check('图纸晚了四天，交期还赶得上吗？',order,dates,16,22,17);
const acceptance=check('截止日不变，验收再用两天',order,wait,16,24,19);
const shipment=check('只确认 B 装运，A 不从备货或全程反推',order,ship,16,null,12);
assert.deepEqual(receipt.rows[1],{id:'B',days:17,slack:-1,date:'2027-03-22'});
assert.deepEqual(acceptance.rows[1],{id:'B',days:19,slack:-3,date:'2027-03-24'});
assert.deepEqual(shipment.rows[1],{id:'B',days:12,slack:4,date:'2027-03-17'});
check('已含验收，不再相加',order,{...dates,point:'included'},16,22,17);
check('验收明确当天',order,{...wait,acceptDays:'0'},16,22,17);
check('没有具体日期，截止不变',order,delay,16,22,17);
check('没有具体日期，验收两天',order,{...delay,point:'acceptance',acceptDays:'2'},16,24,19);
check('顺延四天，保留原窗口',order,{...delay,extension:'move'},20,22,17);
check('余量负数不截零',{...order,deadline:'1',daysA:'0'},delay,-3,0,17);
check('截止早于起算三天',{...order,daysA:'0'},{...dates,due:'2027-03-02'},-3,0,17);
check('截止当天起算，零天按期',{daysA:'0',daysB:'1'},{...dates,due:dates.ready},0,0,1);
check('零期限与零延误',{deadline:'0',daysA:'0',daysB:'1'},{...delay,delay:'0'},0,0,1);
check('全程加验收两项都取输入上限',{deadline:'0',daysA:'99999',daysB:'0'},
  {...delay,delay:'99999',point:'acceptance',acceptDays:'99999'},-99999,199998,99999);

for(const [ready,due,span] of [
  ['1900-02-28','1900-03-01',1],['2000-02-28','2000-03-01',2],['2028-02-29','2028-03-01',1],
  ['2100-02-28','2100-03-01',1],['2400-02-28','2400-03-01',2],['2026-12-31','2027-01-01',1],
  ['2027-03-13','2027-03-15',2],['2027-11-06','2027-11-08',2],['2011-12-29','2011-12-31',2],
  ['1900-01-01','1900-01-02',1],['9999-12-29','9999-12-30',1]
]){
  const row=check(ready+' 至 '+due,{daysA:String(span),daysB:String(span+1)},
    {ready,due,point:'receipt'},span,span,span+1,'日历');
  assert.equal(row.rows[0].date,due);
}
check('公历上界，一路超界另一路当天',{daysA:'1',daysB:'0'},
  {ready:'9999-12-31',due:'9999-12-31',point:'receipt'},0,null,0,'日历');

const valves={currency:'EUR',fx:'7.80',qty:'600',price:'20',goods:'72000',common:'2400',deadline:'16',
  scopeA:'partial',daysA:'14',feeA:'4200',scopeB:'full',daysB:'16',feeB:'6900',deposit:'20',funds:'60000'};
check('到港不等于送仓',valves,dates,16,null,16);
check('补齐末段才可比较',{...valves,scopeA:'full',feeA:'7600',daysA:'17'},dates,16,17,16);
check('交货点变更拿到新回件',{...order,feeB:'6000',daysB:'19'},dates,16,22,19);
check('两路都待核',{...order,scopeA:'unknown',scopeB:'partial'},wait,16,null,null);
check('装运早于起算只影响该路',order,{...ship,shipA:'2027-03-04'},16,null,12);
check('实际装运不依赖全程报价',{scopeA:'partial',scopeB:'unknown'},
  {...ship,shipA:dates.ready,shipB:'2027-03-22'},16,0,17);
check('两路都无装运证据',order,{...dates,point:'shipment'},16,null,null);
check('装运日期错误不能滚到三月',order,{...ship,shipA:'2027-02-30'},16,null,12);
for(const daysA of ['', '-1','2.5','1e2','100000','1,000',true,['2'],2]){
  check('错误全程 '+JSON.stringify(daysA),{...order,daysA},dates,16,null,17,'待核');
}
for(const scopeB of ['partial','unknown','port']){
  check('验收不能弥补不完整交货范围 '+scopeB,{...order,scopeB},wait,16,24,null,'待核');
}
for(const [name,raw] of Object.entries({
  未询价:{daysA:'22',daysB:'17',deadline:'20'},
  报价已变:{...order,qty:'600',price:'400',currency:'EUR',fx:'7.8',feeA:'6900',deposit:'25',funds:'0'},
  金额无效:{...order,currency:'?',fx:'-1',goods:'待询',price:'0',feeB:'1,23',target:'100',funds:'-1'}
})){
  check(name+' 签收',raw,dates,16,22,17,'金额无关');
  check(name+' 验收',raw,wait,16,24,19,'金额无关');
  check(name+' 装运',raw,ship,16,null,12,'金额无关');
  check(name+' 顺延',raw,{...delay,extension:'move'},20,22,17,'金额无关');
}

for(const key of ['ready','due']){
  for(const bad of ['', '1899-12-31','10000-01-01','1900-02-29','2100-02-29','2027-02-29','2027-04-31',
    '2027-13-01','2027-00-01','2027-01-00','2027-3-05','2027/03/05','2027-03-05T00:00:00Z',['2027-03-05'],123]){
    reject(key+' '+JSON.stringify(bad),{...dates,[key]:bad},key);
  }
}
for(const bad of ['', '-1','1.5','1e3','100000','1,000',2,false,['2']]){
  reject('验收 '+JSON.stringify(bad),{...wait,acceptDays:bad},'acceptDays');
  reject('延误 '+JSON.stringify(bad),{...delay,delay:bad},'delay');
  reject('原期限 '+JSON.stringify(bad),delay,'deadline',{...order,deadline:bad});
}
for(const extension of ['','unknown','maybe',['move']]){
  reject('未确认是否顺延 '+JSON.stringify(extension),{...delay,extension},'extension');
}
for(const point of ['','ready','port','__proto__',['receipt']]){
  reject('交付节点不明 '+JSON.stringify(point),{...dates,point},'point');
}
reject('明确日期和相对延误不能混算',{...dates,...delay});
check('装运需要实际日期，不能套相对期限',order,{...delay,point:'shipment'},16,null,null);
reject('已含验收不能再加验收时间',{...wait,point:'included'},'point');
reject('装运日期不得用来代替签收日',{...ship,point:'receipt'},'point');
reject('验收天数没有给出',{...dates,point:'acceptance'},'acceptDays');
reject('未说明顺延时必须补问',{delay:'4',point:'receipt'},'extension');
reject('只给截止日',{due:dates.due,point:'receipt'},'ready');
reject('只给起算日',{ready:dates.ready,point:'receipt'},'due');
check('原期限为最大值，等量推迟',{deadline:'99999',daysA:'99999',daysB:'0'},
  {...delay,delay:'99999',extension:'move'},99999,99999,0,'日历');
check('装运在闰日，截止日次日待运',order,
  {ready:'2028-02-28',due:'2028-02-29',shipA:'2028-02-29',shipB:'2028-03-01',point:'shipment'},1,1,2,'日历');
check('签收合法但另加验收超出年份上限',{daysA:'0',daysB:'1'},
  {...wait,ready:'9999-12-29',due:'9999-12-31'},2,2,null,'日历');
check('最晚起算对最早截止',{daysA:'0',daysB:'0'},
  {...dates,ready:'9999-12-31',due:'1900-01-01'},ordinal('1900-01-01')-ordinal('9999-12-31'),0,0,'日历');
check('具体日期独立于原单错误期限',{...order,deadline:'-3'},dates,16,22,17);

const seed=27027;
let state=seed;
function pick(n){
  state=(Math.imul(state,1664525)+1013904223)>>>0;
  return Math.floor(n*state/4294967296);
}
for(let i=0;i<384;i++){
  const year=1900+pick(8098);
  const origin=plus(year+'-01-01',pick(leap(year)?366:365));
  const deadline=pick(121),late=pick(141),extra=pick(11);
  const ready=plus(origin,late),due=plus(origin,deadline);
  const available=ordinal(due)-ordinal(ready);
  assert.equal(available,deadline-late);
  const a=pick(120),b=Math.max(0,available+i%3-1);
  const row={deadline:String(deadline),daysA:String(a),daysB:String(b)};
  const at={ready,due,point:'receipt'};
  const relative={delay:String(late),extension:'fixed',point:'receipt'};
  const trial=(name,terms,n,x,y,raw=row)=>check(i+' '+name,raw,terms,n,x,y,'随机');
  trial('按日期',at,available,a,b);
  trial('不顺延',relative,available,a,b);
  trial('等量顺延',{...relative,extension:'move'},deadline,a,b);
  trial('另加验收',{...at,point:'acceptance',acceptDays:String(extra)},available,a+extra,b+extra);
  trial('交期已含验收',{...at,point:'included'},available,a,b);
  const sailingA=pick(90),sailingB=pick(90);
  trial('单独装运',{...at,point:'shipment',shipA:plus(ready,sailingA),shipB:plus(ready,sailingB)},
    available,sailingA,sailingB);
  trial('仅一条全程',at,available,null,b,{...row,scopeA:i%2?'unknown':'partial'});
  trial('可用天数原样对照',{...relative,delay:'0'},deadline,a,b);
}

const sha=input=>createHash('sha256').update(input).digest('hex');
const counts={};
for(const {group} of cases)counts[group]=(counts[group]||0)+1;
console.log(JSON.stringify({seed,counts,n:cases.length,vectors:sha(JSON.stringify(cases))}));
function verify(actual,want){
  assert.equal(actual.ok,want.ok);
  if(!want.ok){
    assert.match(actual.error,/[\u4e00-\u9fff]/);
    assert.match(actual.need,/\S/);
    if(want.need)assert.equal(actual.need,want.need);
    return;
  }
  assert.equal(actual.point,want.point);
  assert.equal(actual.available,want.available);
  assert.equal(actual.rows.length,2);
  for(const [i,row] of actual.rows.entries()){
    const {id,days,slack,date,reason}=row;
    assert.deepEqual({id,days,slack,date},want.rows[i]);
    if(days===null)assert.match(reason,/[\u4e00-\u9fff]/);
  }
}

function run({assess,describe}){
  assert.equal(typeof assess,'function');
  assert.equal(typeof describe,'function');
  const {evaluate}=require('./export-quote.js');
  const failures=[];
  let matched=0;
  for(const c of cases){
    let actual;
    try{
      actual=assess(c.raw,c.terms);
      verify(actual,c.want);
      // Moving the deadline by the full delay must leave the original quote's timing unchanged.
      if(c.want.ok&&c.terms.point==='receipt'&&(c.terms.delay==='0'||c.terms.extension==='move')){
        const before=evaluate(c.raw).options;
        assert.deepEqual(actual.rows.map(r=>r.slack===null?null:r.slack>=0),before.map(r=>r.onTime));
        matched++;
      }
    }catch(error){
      failures.push({...c,actual,error:error.message});
    }
  }
  console.log(JSON.stringify({passed:cases.length-failures.length,failed:failures.length,matched}));
  for(const item of failures)console.log(JSON.stringify(item));
  if(failures.length)process.exitCode=1;
  for(const [terms,date,gap] of [[dates,'2027-03-22',/晚\s*1\s*天/],
    [wait,'2027-03-24',/晚\s*3\s*天/],[ship,'2027-03-17',/提前\s*4\s*天/]]){
    const text=describe(order,terms);
    assert.equal(typeof text,'string');
    assert.ok(/16\s*天/.test(text)&&text.includes(date),text);
    assert.match(text,gap);
    assert.doesNotMatch(text,/70,?000|85,?200|127\.59/);
  }
  const expired=describe(order,{...dates,due:'2027-03-02'});
  assert.match(expired,/已过截止日\s*3\s*天|已过期\s*3\s*天|剩余\s*-3\s*天/);
  assert.match(expired,/晚\s*20\s*天/);
}
if(!process.argv.includes('--oracle')){
  const target='./export-schedule.js';
  console.log('Module SHA256',sha(require('node:fs').readFileSync(require.resolve(target))));
  run(require(target));
}
