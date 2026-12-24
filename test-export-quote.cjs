'use strict';
const assert = require('node:assert/strict');
const {evaluate} = require('./export-quote.js');

const example = Object.freeze({currency:'USD',fx:'7.10',qty:'100',unit:'件',price:'120',goods:'70000',common:'2000',
  target:'15',deadline:'20',feeA:'3000',daysA:'22',feeB:'5000',daysB:'17'});
const deal = change => evaluate({...example,...change});
const base = evaluate(example);
assert.equal(base.revenue,'85200.00');
assert.equal(base.target,'15.00');
assert.deepEqual(base.missing,[]);
assert.deepEqual(base.errors,{});
assert.deepEqual(base.options.map(x=>[x.id,x.cost,x.profit,x.margin,x.breakEven,x.floor,x.onTime,x.meetsTarget]),[
  ['A','75000.00','10200.00','11.97','105.64','124.28',false,false],
  ['B','77000.00','8200.00','9.62','108.46','127.59',true,false]
]);
assert.match(base.summary,/127\.59/);
assert.match(base.summary,/按时|交期|赶得上/);
assert.match(deal({price:'130'}).summary,/方案 B/);
assert.match(deal({price:'130',daysA:'20'}).summary,/方案 A/);
assert.match(deal({price:'130',deadline:'12'}).summary,/延|超|赶不上|加急/);
assert.equal(deal({price:''}).options[0].floor,'124.28');
assert.equal(deal({price:''}).options[1].profit,null);
assert.equal(deal({deadline:''}).options[1].onTime,null);
assert.equal(deal({daysB:''}).options[1].onTime,null);
assert.equal(deal({target:''}).options[0].floor,null);
assert.equal(deal({target:'0'}).options[0].floor,'105.64');
assert.equal(deal({price:'124.27'}).options[0].meetsTarget,false);
assert.equal(deal({price:'124.28'}).options[0].meetsTarget,true);
assert.equal(deal({currency:'CNY',fx:'9.99'}).revenue,'12000.00');
assert.equal(deal({fx:''}).options[0].profit,null);
assert.equal(deal({fx:''}).options[0].cost,'75000.00');
assert.equal(deal({feeA:''}).options[0].cost,null);
assert.equal(deal({common:''}).options[0].floor,null);
assert.equal(deal({feeB:'',daysB:''}).options[0].profit,'10200.00');
assert.equal(deal({goods:'70,000.00'}).options[0].profit,'10200.00');
assert.equal(deal({qty:'0.125',fx:'7.000001',price:'1.01'}).revenue,'0.88');
assert.equal(deal({qty:'0.125',fx:'7.000001',price:'1.01'}).options[0].profit,'-74999.12');
assert.equal(deal({price:'100'}).options[1].profit,'-6000.00');
assert.deepEqual(evaluate({qty:'1',price:'0.01',goods:'0',common:'0',feeA:'0',daysA:'0',deadline:'0',target:'99.99'}).options[0],
  {id:'A',label:'方案 A',cost:'0.00',profit:'0.01',margin:'100.00',breakEven:'0.00',floor:'0.00',days:'0',onTime:true,meetsTarget:true,funding:null,headroom:null});
assert.equal(evaluate(null).revenue,null);
for(const [field,broken] of Object.entries({qty:['0','-1','1e3','1.1111','5.','1,23',true,[],{}],currency:['CAD','__proto__'],
    fx:['0','-1','0.0000001','NaN'],price:['0','12.345','Infinity'],goods:['-2','1万','1234567890123'],common:['-2'],
    target:['100','100.00','-1','2.001','5%'],deadline:['30.4','-2'],feeA:['1.234'],daysB:['-1','1.1']})) {
  for(const value of broken) {
    const invalid=deal({[field]:value});
    assert.ok(invalid.errors[field],field+' '+String(value));
    assert.doesNotMatch(invalid.summary,/推荐|可接单/);
  }
}
// Rounding to a displayed 15.00% must never make a slightly low offer pass.
const close=evaluate({qty:'1',price:'10000',goods:'8500.01',common:'0',feeA:'0',target:'15'}).options[0];
assert.equal(close.margin,'15.00');
assert.equal(close.meetsTarget,false);
assert.equal(close.floor,'10000.02');
// For every target and rate check that the next lower cent really fails.
let tested=0;
for (const fx of ['0.049351','1','7.108','8.002311'])
  for(const qty of ['1','0.5','10.250','9999'])
    for(const target of ['0','1.25','15','99.9'])
      for(const goods of ['0.01','0.35','12.98','850.00','10000.13']) {
        const trial={fx,qty,target,goods,common:'0',feeA:'0'};
        const row=deal({...trial,price:''}).options[0];
        assert.equal(deal({...trial,price:row.floor}).options[0].meetsTarget,true);
        if(Number(row.floor)>0.01)assert.equal(deal({...trial,price:(Number(row.floor)-0.01).toFixed(2)}).options[0].meetsTarget,false);
        tested++;
      }
const valves={currency:'EUR',fx:'7.80',qty:'600',unit:'只',price:'20',goods:'72000',common:'2400',
  target:'12',deadline:'16',feeA:'4200',daysA:'14',scopeA:'partial',feeB:'6900',daysB:'16',
  scopeB:'full',deposit:'20',funds:'60000'};
const trial=edit=>evaluate({...valves,...edit});
const one=trial({});
assert.match(one.summary,/到港/);
assert.match(one.summary,/2,580/);
assert.match(one.summary,/缓冲/);
for(const scopeA of ['unknown','partial','unsupported']) {
  for(const key of ['days','onTime','cost','profit','margin','floor','breakEven','meetsTarget','funding','headroom'])
    assert.equal(trial({scopeA}).options[0][key],null,key);
}
assert.equal(one.advance,'18720.00');
assert.equal(one.options[1].profit,'12300.00');
const {quoteFocus}=require('./export-quote.js');
const focus=raw=>quoteFocus(raw,evaluate(raw));
const cashFocus=focus(valves);
assert.match(cashFocus.headline,/方案 B 刚好按时，没有缓冲，整批毛利 12,300\.00 元，已达标。达到 12.00% 至少报 EUR 19\.75/);
assert.match(cashFocus.notes[0],/预付可用.*2,580\.00/);
assert.match(cashFocus.notes[1],/方案 A 只到港.*费用和天数/);
assert.equal(cashFocus.next,'funding');
assert.equal(focus({...valves,deposit:'25'}).next,'letter');
assert.equal(focus({...valves,deposit:'0'}).notes[0],'按尾款前付清成本试算，还差 21,300.00 元。');
assert.equal(focus({...valves,deposit:''}).notes.length,1);
assert.match(focus(example).headline,/方案 B 预计按时，整批毛利 8,200\.00 元，未达目标.*127\.59/);
assert.match(focus(example).notes[0],/方案 A.*赶不上/);
assert.match(focus({...example,price:'100'}).headline,/整批亏损 6,000\.00/);
assert.match(focus({...example,target:''}).headline,/保本单价 USD 108\.46/);
assert.equal(focus({...example,deadline:''}).next,'timing');
assert.equal(focus({...example,deadline:'12'}),null);
assert.equal(focus({...example,price:''}),null);
assert.equal(focus({...example,scopeB:'unknown'}),null);
assert.equal(focus({...example,feeB:'lOO'}),null);
assert.match(focus({...example,daysA:'17',feeA:'5000'}).headline,/方案 A/);
assert.equal(one.options[1].funding,'62580.00');
assert.equal(one.options[1].headroom,'-2580.00');
assert.equal(trial({deposit:'25'}).options[1].headroom,'2100.00');
assert.equal(trial({deposit:''}).options[1].funding,null);
assert.equal(trial({deposit:'0'}).options[1].funding,'81300.00');
assert.equal(trial({deposit:'100'}).options[1].funding,'0.00');
assert.equal(trial({funds:''}).options[1].headroom,null);
assert.equal(trial({funds:'0'}).options[1].headroom,'-62580.00');
assert.equal(trial({price:''}).advance,null);
assert.ok(trial({deposit:'100.01'}).errors.deposit);
assert.ok(trial({funds:'-1'}).errors.funds);
assert.ok(trial({scopeB:'port'}).errors.scopeB);
const complete=trial({scopeA:'full',feeA:'7600',daysA:'17'});
assert.equal(complete.options[0].onTime,false);
assert.equal(complete.options[0].cost,'82000.00');
assert.equal(complete.options[1].cost,'81300.00');
assert.equal(complete.options[1].onTime,true);
assert.match(complete.summary,/方案 B/);
assert.match(trial({scopeB:'unknown'}).summary,/交货点|到港/);
console.log('出口接单计算、交货范围与垫资、'+tested+' 组逐分边界通过');
