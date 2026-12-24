'use strict';

const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {build}=require('./import-inquiry.js');

const batch={item:'6205-2RS 密封轴承，同图号验收',qty:'1200',unit:'套',place:'海口工厂收货区',deadline:'20'};
const example=Object.freeze({...batch,scope:'same',common:'600',
  labelA:'横滨交运',currencyA:'JPY',priceA:'1100',fxA:'0.047',freightA:'7200',insuranceA:'360',
  portA:'1200',truckA:'1500',taxA:'2100',advanceA:'30',daysA:'18',
  labelB:'含运保至洋浦',currencyB:'USD',priceB:'8',fxB:'7.10',freightB:'0',insuranceB:'0',
  portB:'900',truckB:'1600',taxB:'2600',advanceB:'100',daysB:'22',
  orderId:'SECRET',story:'内部备忘',delta:'1140',advanceDelta:'49548',allowedRush:'1140'});
let previews=0;
function preview(row,side,lang){
  const result=build(row,side,lang);
  assert.deepEqual(Object.keys(result).sort(),['error','text']);
  assert.equal(result.error,'');
  assert.equal(typeof result.text,'string');
  assert.ok(result.text.trim());
  previews++;
  return result.text;
}
function blocked(row,side='A',lang='zh'){
  const result=build(row,side,lang);
  assert.equal(result.text,'');
  assert.equal(typeof result.error,'string');
  assert.ok(result.error.trim());
  assert.doesNotMatch(result.error,/SECRET|横滨交运|含运保至洋浦|内部备忘/);
}

const context={window:{}};
vm.runInNewContext(fs.readFileSync(require.resolve('./import-inquiry.js'),'utf8'),context);
assert.equal(typeof context.window.HainanImportInquiry.build,'function');
assert.equal(preview(example,'A'),preview(example,'A','zh'));
const rush=/加急费|expedit/i;
const earliest=/最早|earliest/i;
const topics={
  price:/单价|unit price/i,freight:/国际运费|international freight/i,insurance:/保险|insurance/i,
  port:/港杂|port charges/i,truck:/短驳|inland delivery/i,tax:/税费|taxes/i,
  advance:/首付|advance payment/i
};
for(const lang of ['zh','en']){
  const a=preview(example,'A',lang),b=preview(example,'B',lang);
  for(const [side,letter] of [['A',a],['B',b]]){
    assert.equal(context.window.HainanImportInquiry.build(example,side,lang).text,letter);
    assert.ok(letter.includes(batch.item)&&letter.includes(batch.place));
    assert.match(letter,/1200 套/);
    assert.match(letter,lang==='zh'?/订单确认.*20 个自然日.*验收/:/20 calendar days.*order confirmation/i);
    assert.match(letter,lang==='zh'?/核对/:/review/i);
    // 货号、数量与要求天数是这份询单中仅有的数字，收件方原报价也不能出现。
    assert.deepEqual(letter.match(/\d+/g),['6205','2','1200','20']);
    assert.doesNotMatch(letter,/横滨交运|含运保至洋浦|甲|乙|[AB]\b|JPY|USD|SECRET|内部备忘|汇率|exchange rate|垫资|差价/);
    for(const pattern of Object.values(topics))assert.doesNotMatch(letter,pattern);
  }
  assert.match(b,rush);
  assert.match(b,earliest);
  assert.match(b,lang==='zh'?/单列/:/separately/i);
  assert.doesNotMatch(a,rush);
  assert.equal(preview({...example,daysA:'22'},'A',lang),b);
  assert.equal(preview({...example,daysB:'20'},'B',lang),a);
  for(const side of ['A','B']){
    const other=side==='A'?'B':'A';
    const base={...example,['days'+side]:'20'};
    for(const [field,pattern] of Object.entries(topics)){
      const missing={...base,[field+side]:''};
      const letter=preview(missing,side,lang);
      assert.match(letter,pattern);
      for(const [name,otherPattern] of Object.entries(topics))if(name!==field)assert.doesNotMatch(letter,otherPattern);
      assert.equal(preview(missing,other,lang),preview(base,other,lang));
      if(field!=='price')assert.equal(preview({...base,[field+side]:'0'},side,lang),a);
    }
    const unknown=preview({...base,deadline:'', ['days'+side]:''},side,lang);
    assert.doesNotMatch(unknown,rush);
    assert.doesNotMatch(unknown,/20 个自然日|20 calendar days/);
    assert.match(unknown,/自然日|calendar days/i);
    assert.equal(preview({...base,deadline:''},side,lang),unknown);
    const unscheduled=preview({...base,['days'+side]:''},side,lang);
    assert.match(unscheduled,/20 个自然日|20 calendar days/);
    assert.match(unscheduled,earliest);
    assert.doesNotMatch(unscheduled,rush);
    const today={...base,deadline:'0',['days'+side]:'0'};
    assert.match(preview(today,side,lang),/当天|same day/i);
    assert.doesNotMatch(preview(today,side,lang),rush);
    assert.match(preview({...today,['days'+side]:'1'},side,lang),rush);
    const blank=preview(batch,side,lang);
    for(const pattern of Object.values(topics))assert.match(blank,pattern);
    assert.doesNotMatch(blank,/undefined|null|NaN|汇率|exchange rate/i);

    // 七项补问任意组合。另一家的缺项取相反值，防止混入对手的询价范围。
    const keys=Object.keys(topics);
    for(let mask=0;mask<2**keys.length;mask++){
      const order={...base};
      keys.forEach((key,i)=>{order[key+((mask>>i)&1?side:other)]='';});
      const letter=preview(Object.freeze(order),side,lang);
      keys.forEach(key=>assert.equal(topics[key].test(letter),order[key+side]==='',key+' '+mask));
    }
  }
}

// 非公开信息既不进入正文，也不能影响补问选择。
const opaque={...example};
for(const key of [...Object.keys(example).filter(key=>key.endsWith('B')),
  'common','scope','labelA','fxA','orderId','story','allowedRush','advanceDelta','delta']){
  Object.defineProperty(opaque,key,{get(){throw new Error('越界读取 '+key);}});
}
assert.equal(preview(opaque,'A'),preview(example,'A'));
assert.equal(preview({...example,priceA:'750.000001',freightA:'9901',taxA:'0',advanceA:'44.09'},'A'),preview(example,'A'));
const typed={...batch,qty:'0.000001',unit:'kg',deadline:'99999',daysA:'99999'};
assert.match(preview(typed,'A','en'),/0\.000001 kg/);
assert.match(preview({...typed,qty:'999999999999.999999'},'A'),/999999999999\.999999 kg/);
for(const key of ['item','qty','unit','place']){
  for(const value of [undefined,'','   ',null,{},'a\nSECRET','a\u202eSECRET'])blocked({...example,[key]:value});
}
for(const [key,value] of Object.entries({item:'I'.repeat(81),unit:'u'.repeat(13),place:'P'.repeat(81),
  qty:'1.0000001',daysA:'000020',deadline:'100000',advanceA:'100.01',priceA:'0',taxA:'1.234'})){
  blocked({...example,[key]:value});
}
for(const bad of ['0','-1','1000000000000','1e2','1.2.3','NaN',1])blocked({...example,qty:bad});
for(const bad of ['-1','1.1','000020','1e2',null,20])blocked({...example,deadline:bad});
for(const value of [null,undefined,[],{},'A',Object.create(batch)])blocked(value);
for(const side of ['','a','C','__proto__','constructor',null])blocked(example,side);
blocked(example,'A','fr');
blocked(example,'A',null);
const injected={...example};
Object.defineProperty(injected,'place',{get(){throw new Error('不应执行外部 getter');}});
blocked(injected);
assert.equal(preview(example,'B','zh'),build(example,'B').text);
console.log('供应商补询通过，核对 '+previews+' 份中英预览，另测异常输入、双端导出与敏感信息隔离。');
