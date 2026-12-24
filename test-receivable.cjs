'use strict';

// TASK-027 询单 T。只给同币种、单次约定结清的虚构合同传值。
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {assess,summary,letter} = require('./export-receivable.js');

const order = Object.freeze({
  currency:'EUR',total:'12000',ref:'RF-027-T',basis:'acceptance',date:'2027-03-20',
  days:'45',asOf:'2027-05-10',advance:'2400',later:'3000'
});
const expected = Object.freeze({
  ok:true,currency:'EUR',received:'5400.00',balance:'6600.00',
  due:'2027-05-04',late:6,status:'late'
});
const input = patch=>Object.freeze({...order,...patch});
const compact = s=>s.replace(/[,，\s]/gu,'');
function checkDraftAmounts(row,amounts) {
  for (const lang of ['zh','en']) {
    const text = letter(row,lang).replace(/[,，]/gu,'');
    const values = text.match(/(?:CNY|USD|EUR|GBP|HKD|JPY)\s*-?\d+(?:\.\d+)?/g) || [];
    assert.deepEqual(values.map(compact).sort(),amounts.map(n=>row.currency+n).sort(),lang+' '+text);
  }
}
function check(patch,want) {
  const row = input(patch);
  assert.deepEqual(assess(row),{...expected,...want},JSON.stringify(patch));
  return row;
}
function noDraft(row) {
  for (const lang of ['zh','en']) assert.equal(letter(row,lang),'',lang+' '+JSON.stringify(row));
}
function reject(row,key) {
  const result = assess(row);
  assert.equal(result.ok,false,JSON.stringify(row));
  if (key) assert.equal(result.need,key,JSON.stringify(row));
  assert.ok(result.need && result.error.trim());
  for (const field of ['balance','received','due','late','status']) assert.ok(!(field in result),field);
  assert.ok(summary(row).trim());
  assert.doesNotMatch(compact(summary(row)),/EUR6600|2027-05-04|已逾期/);
  noDraft(row);
}

test('尾款逾期了，还有多少钱没收？按验收、签收和装运分别核对',()=>{
  check({},{});
  check({basis:'receipt',date:'2027-03-17'},{due:'2027-05-01',late:9});
  check({basis:'shipment',date:'2027-03-01'},{due:'2027-04-15',late:25});
  check({basis:'fixed',date:'2027-05-04',days:''},{});
  check({days:'0',asOf:order.date},{due:order.date,late:0,status:'today'});
  check({advance:'0',later:'0'},{received:'0.00',balance:'12000.00'});
  const note = compact(summary(order));
  for (const s of ['2027-05-10','EUR5400.00','EUR6600.00','2027-05-04','6天']) assert.ok(note.includes(s),s);
});

test('预付比例、报价、周转资金均不能替代成交和到账',()=>{
  for (const key of Object.keys(order).filter(k=>k!=='ref')) {
    reject(input({[key]:''}),key);
    const row = {...order};
    delete row[key];
    reject(Object.freeze(row),key);
  }
  reject(input({advance:'25%'}),'advance');
  reject(input({advance:'',deposit:'25',funds:'60000'}));
  reject(input({total:'',qty:'600',price:'20'}));
  reject(input({date:'',receiptDate:'2027-03-17'}));
  reject(input({later:'   '}),'later');
  for (const row of [null,[],{},42]) reject(row);
  check({ref:''},{});
});

// 到期日和日差用独立的公历日期表预先算好，不调用产品日期库生成期望值。
test('跨年、世纪闰日、夏令时切换和允许的日期两端',()=>{
  for (const [date,days,asOf,due,late,status] of [
    ['1900-01-01','99999','1900-01-01','2173-10-15',-99999,'pending'],
    ['1999-12-31','60','2000-03-01','2000-02-29',1,'late'],
    ['2099-12-31','60','2100-03-01','2100-03-01',0,'today'],
    ['2027-12-20','45','2028-02-04','2028-02-03',1,'late'],
    ['2028-02-28','1','2028-02-28','2028-02-29',-1,'pending'],
    ['2024-03-09','2','2024-03-12','2024-03-11',1,'late'],
    ['2024-11-02','2','2024-11-03','2024-11-04',-1,'pending'],
    ['9999-12-30','1','9999-12-31','9999-12-31',0,'today'],
    ['2024-02-29','366','2025-03-01','2025-03-01',0,'today'],
    ['2399-12-31','60','2400-02-29','2400-02-29',0,'today']
  ]) check({date,days,asOf},{due,late,status});
});

test('未确认事件不倒推，固定日不叠加账期，非法日期不滚入下月',()=>{
  for (const basis of ['shipment','receipt','acceptance']) {
    reject(input({basis,date:'2027-05-11'}),'date');
  }
  reject(input({basis:'fixed',date:'2027-05-04',days:'0'}),'days');
  for (const basis of ['included','arrival','constructor']) reject(input({basis}),'basis');
  for (const value of ['1899-12-31','1900-02-29','2027-02-29','2027-04-31','2100-02-29','2027-4-5','2027-03-20T00:00:00Z']) {
    reject(input({basis:'fixed',days:'',date:value}),'date');
    reject(input({asOf:value}),'asOf');
  }
  for (const days of ['-1','0.5','1e2','100000',45]) reject(input({days}),'days');
  reject(input({date:'9999-12-31',days:'1',asOf:'9999-12-31'}),'days');
});

test('六币种按原币最小单位核算，分和整日元都保留正负差额',()=>{
  for (const currency of ['CNY','USD','EUR','GBP','HKD','JPY']) {
    // 用已知整数分或整数日元构造独立对照，输入和期望均不做浮点运算。
    const money = n=>currency==='JPY'?String(n):Math.trunc(n/100)+'.'+String(n%100).padStart(2,'0');
    for (const [total,advance,later,received,balance,status] of [
      [30,10,20,30,0,'settled'],
      [1200000,240000,959999,1199999,1,'late'],
      [1200000,240000,960001,1200001,-1,'overpaid'],
      [99,100,1,101,-2,'overpaid'],
      [1,0,0,0,1,'late']
    ]) {
      const row = check({currency,total:money(total),advance:money(advance),later:money(later)},{
        currency,received:money(received),balance:(balance<0?'-':'')+money(Math.abs(balance)),status
      });
      if (balance<=0) noDraft(row);
      else checkDraftAmounts(row,[money(total),money(received),money(balance)]);
    }
  }
  check({total:'999999999.99',advance:'999999999.98',later:'0'},{received:'999999999.98',balance:'0.01'});
  check({total:'12,000',advance:'2,400.0',later:'3,000.00'},{});
});

test('错币、负数、非金额和超精度输入不能自动换汇或舍入',()=>{
  for (const currency of ['RMB','AUD','EUR/USD','eur']) reject(input({currency}),'currency');
  reject(input({later:'USD 3000'}),'later');
  reject(input({laterCurrency:'USD'}));
  reject(input({total:'0.00'}),'total');
  for (const key of ['total','advance','later']) {
    for (const value of ['-0.01','3.005','1,23.45','1e3','Infinity',null,12]) reject(input({[key]:value}),key);
    reject(input({currency:'JPY',[key]:'1.5'}),key);
  }
});

test('核对日列在到期前、当天、之后；结清和多收优先，不能推测实际付清时间',()=>{
  for (const [asOf,late,status,timing] of [
    ['2027-05-03',-1,'pending',/还有1天|还剩1天|距到期1天/],
    ['2027-05-04',0,'today',/当天到期|今日到期|当日到期/],
    ['2027-05-10',6,'late',/逾期6天|晚6天/]
  ]) {
    const terms = {basis:'fixed',date:'2027-05-04',days:'',asOf};
    const row = check(terms,{late,status});
    assert.match(compact(summary(row)),timing);
    for (const [later,received,balance,paid,pattern] of [
      ['9600','12000.00','0.00','settled',/结清/],
      ['9600.01','12000.01','-0.01','overpaid',/多收EUR0\.01/]
    ]) {
      const paidRow = check({...terms,later},{late,status:paid,received,balance});
      const note = compact(summary(paidRow));
      assert.match(note,pattern);
      assert.doesNotMatch(note,/逾期|提前付清|按时付清|尚未收到|催款/);
      noDraft(paidRow);
    }
    for (const lang of ['zh','en']) {
      const text = letter(row,lang);
      const body = compact(text);
      for (const fact of [asOf,order.ref,'EUR12000.00','EUR5400.00','EUR6600.00','2027-05-04']) {
        assert.ok(body.includes(fact),lang+' '+fact);
      }
      assert.doesNotMatch(body,/垫资|底价|资金|利润|路线|57900|81300|2100|25%|20%|profit|margin|bank|https?:/i);
      const ask = lang==='zh'?/预计付款|付款安排/:/expected payment date|payment schedule/i;
      if (late>0) assert.match(text,ask);
      else {
        assert.doesNotMatch(text,ask);
        assert.doesNotMatch(text,/逾期|催款|overdue|past due|immediately/i);
        assert.match(text,lang==='zh'?/核对|核实/:/check|reconcile/i);
      }
    }
  }
});

test('两单交替生成，内部字段、旧单号和未知语言不进入正文',()=>{
  const first = letter(order,'zh');
  const second = input({currency:'JPY',ref:'',total:'75',advance:'5',later:'30',date:'2027-01-01',asOf:'2027-02-01'});
  checkDraftAmounts(second,['75','35','40']);
  for (const lang of ['zh','en']) {
    const text = compact(letter(second,lang));
    assert.ok(text.includes('JPY40'));
    assert.doesNotMatch(text,/RF-027-T|EUR|2027-05|6600|undefined|null/);
    for (const key of ['profit','cost','bank','phone','otherOrder','paymentLink']) {
      const extra = input({[key]:'PRIVATE-'+key});
      assert.doesNotMatch(letter(extra,lang),/PRIVATE-/);
    }
  }
  assert.equal(letter(order,'zh'),first);
  for (const lang of [undefined,null,'','fr','zh-CN']) assert.equal(letter(order,lang),'');
});

test('对外参考号选填，限单行 60 字，不接受链接、邮箱或换行插入',()=>{
  const ref = 'A'.repeat(60);
  check({ref},{});
  assert.ok(letter(input({ref}),'en').includes(ref));
  for (const value of [ref+'1','A\nB','A\rB','A\u2028B','<em>RF</em>','https://pay.invalid/test','x@invalid.test']) {
    reject(input({ref:value}),'ref');
  }
});

// 故意使用全零的虚构联系方式。即便正文没有独立收款字段，标题也不能带出这些内容。
for (const ref of ['电话 000-00000000','银行账号 0000000000000000']) {
  test('客户草稿隔离参考号中的'+ref.split(' ')[0],()=>{
    const row = input({ref});
    const leaked = ['zh','en'].filter(lang=>letter(row,lang).includes(ref.split(' ')[1]));
    assert.deepEqual(leaked,[],'参考号泄漏至 '+leaked.join('、')+' 对外草稿');
    if (!assess(row).ok) reject(row,'ref');
  });
}
