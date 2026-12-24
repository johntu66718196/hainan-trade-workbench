'use strict';

// TASK-027 询单 I。期望值由原始询单独立核算，金额均为人民币分。
const assert = require('node:assert/strict');
const {evaluate} = require('./import-offers.js');

const batch = {
  item:'6205-2RS 密封轴承，同图号验收', qty:'1200', unit:'套', place:'海口工厂收货区',
  scope:'same', deadline:'20', common:'600'
};
const japan = {
  labelA:'横滨交运', currencyA:'JPY', priceA:'1100', fxA:'0.047', freightA:'7200', insuranceA:'360',
  portA:'1200', truckA:'1500', taxA:'2100', advanceA:'30', daysA:'18'
};
const bundled = {
  labelB:'含运保至洋浦', currencyB:'USD', priceB:'8', fxB:'7.10', freightB:'0', insuranceB:'0',
  portB:'900', truckB:'1600', taxB:'2600', advanceB:'100', daysB:'22'
};
const order = {...batch,...japan,...bundled};
const expectedA = [6204000,6960000,7290000,7500000,6250,1861200];
const expectedB = [6816000,6816000,7126000,7386000,6155,6816000];
const amounts = x => [x.gross,x.document,x.subtotal,x.total,x.perUnit,x.advance];
const gaps = r => [r.subtotalDelta,r.delta,r.advanceDelta];
let scenarios = 0;

function read(raw) {
  const result = evaluate(Object.freeze(raw));
  scenarios++;
  for (const offer of [result.A,result.B]) {
    for (const amount of amounts(offer)) {
      assert.ok(amount === null || Number.isSafeInteger(amount), '金额应为安全整数分或 null');
    }
  }
  for (const diff of gaps(result)) {
    assert.ok(diff === null || Number.isSafeInteger(diff), '差额应为安全整数分或 null');
  }
  return result;
}
function valid(change={}, base=order) {
  const result = read({...base,...change});
  assert.deepEqual(Object.keys(result.errors),[],JSON.stringify(change));
  return result;
}
function noRanking(result, reason) {
  assert.equal(result.delta,null,reason);
  assert.ok(result.cheaper === '' || result.cheaper === null,reason);
}

const original = valid();
assert.equal(original.same,true);
assert.deepEqual(original.missingScope,[]);
assert.deepEqual([original.A.label,original.A.currency,original.B.label,original.B.currency],
  ['横滨交运','JPY','含运保至洋浦','USD']);
assert.deepEqual(amounts(original.A),expectedA);
assert.deepEqual(amounts(original.B),expectedB);
assert.deepEqual([original.A.missing,original.B.missing],[[],[]]);
assert.deepEqual(gaps(original),[164000,114000,-4954800]);
assert.deepEqual([original.A.days,original.A.slack,original.B.days,original.B.slack],[18,2,22,-2]);
assert.deepEqual([original.cheaper,original.timing],['B','A'],'便宜与按期是两个判断');

// 交换供应商，检查甲减乙的符号及各自费用归属。
const reversed = {...batch};
for (const [key,value] of Object.entries({...japan,...bundled})) {
  reversed[key.slice(0,-1)+(key.endsWith('A')?'B':'A')] = value;
}
const mirror = valid({},reversed);
assert.deepEqual(amounts(mirror.A),expectedB);
assert.deepEqual(amounts(mirror.B),expectedA);
assert.deepEqual(gaps(mirror),[-164000,-114000,4954800]);
assert.deepEqual([mirror.cheaper,mirror.timing],['A','B']);

// 乙把交期提前到第 20 天，加急费归入短驳。三组显示单价均 62.50 元。
for (const [truckB,delta,cheaper] of [['2739.99',1,'B'],['2740',0,'tie'],['2740.01',-1,'A']]) {
  const r = valid({truckB,daysB:'20'});
  assert.deepEqual([r.A.perUnit,r.B.perUnit,r.B.slack,r.timing],[6250,6250,0,'both'],truckB);
  assert.deepEqual([r.delta,r.cheaper,r.B.total],[delta,cheaper,7500000-delta],truckB);
  assert.deepEqual([r.B.document,r.B.advance],[6816000,6816000],truckB);
}
assert.equal(valid({deadline:'17'}).timing,'neither');
assert.equal(valid({deadline:'18'}).timing,'A');
assert.equal(valid({deadline:'22'}).timing,'both');
const immediate = valid({deadline:'0',daysB:'0'});
assert.deepEqual([immediate.timing,immediate.B.slack,immediate.A.slack],['B',0,-18]);
for (const change of [{deadline:''},{daysB:''}]) {
  const r = valid(change);
  assert.deepEqual([r.B.slack,r.timing,r.cheaper],[null,'unknown','B']);
}

// 已含、未知、另付必须区分。哪一层缺项，只停止受影响的结论。
for (const key of ['freightB','insuranceB','portB','truckB','taxB']) {
  const r = valid({[key]:''});
  assert.deepEqual(amounts(r.A),expectedA,key);
  assert.ok(r.B.missing.includes(key),key);
  assert.equal(r.B.document,['freightB','insuranceB'].includes(key)?null:6816000,key);
  assert.equal(r.B.subtotal,key==='taxB'?7126000:null,key);
  assert.equal(r.subtotalDelta,key==='taxB'?164000:null,key);
  assert.deepEqual([r.B.total,r.B.perUnit,r.B.gross,r.B.advance],[null,null,6816000,6816000],key);
  noRanking(r,key);
}
const freeFreight = valid({freightA:'0'});
assert.deepEqual(amounts(freeFreight.A),[6204000,6240000,6570000,6780000,5650,1861200]);
assert.equal(freeFreight.cheaper,'A');
const noTax = valid({taxB:'0'});
assert.deepEqual([noTax.B.total,noTax.delta],[7126000,374000]);
const taxFlip = valid({taxB:'3740.01'});
assert.deepEqual([taxFlip.subtotalDelta,taxFlip.delta,taxFlip.cheaper],[164000,-1,'A']);
assert.deepEqual([taxFlip.B.document,taxFlip.B.advance],[6816000,6816000]);
const noCommon = valid({common:''});
assert.deepEqual([noCommon.A.document,noCommon.B.document,noCommon.A.subtotal,noCommon.B.total],
  [6960000,6816000,null,null]);
noRanking(noCommon,'验收费未问');
const commonZero = valid({common:'0'});
assert.deepEqual([commonZero.A.total,commonZero.B.total],[7440000,7326000]);
assert.deepEqual(gaps(commonZero),gaps(original));
const deposit = valid({advanceB:''});
assert.deepEqual([deposit.B.advance,deposit.advanceDelta,deposit.cheaper],[null,null,'B']);
assert.deepEqual(gaps(valid({advanceB:'0'})),[164000,114000,1861200]);
const noFx = valid({fxA:''});
assert.deepEqual(amounts(noFx.A),Array(6).fill(null));
assert.deepEqual(amounts(noFx.B),expectedB);
noRanking(noFx,'日元汇率缺失');

// 同一终点、批量和起算条件未确认时，不能把单方试算当作可比差价。
for (const key of ['scope','item','qty','unit','place']) {
  const r = valid({[key]:''});
  assert.ok(r.missingScope.includes(key),key);
  assert.deepEqual(gaps(r),[null,null,null],key);
  noRanking(r,key);
}
const different = valid({scope:'different'});
assert.deepEqual(gaps(different),[null,null,null]);
noRanking(different,'两份报价交付边界不同');
for (const [base,side,expected] of [[japan,'A',expectedA],[bundled,'B',expectedB]]) {
  const r = valid({},{...batch,...base});
  assert.deepEqual(amounts(r[side]),expected);
  noRanking(r,'只询一家');
}
const blank = valid({},{});
assert.deepEqual([blank.A.total,blank.B.total,blank.timing],[null,null,'unknown']);
noRanking(blank,'新单');

// 小批耗用、六位汇率与半分边界。先把整批货款折合到分，再按货款计首付。
const fractional = valid({
  qty:'0.125625', unit:'吨', item:'同牌号线材', priceA:'81.394755', currencyA:'USD', fxA:'7.000001',
  freightA:'0.01', insuranceA:'0.02', portA:'1.24', truckA:'2.67', common:'0.02', taxA:'1.17', advanceA:'33.33'
},{...batch,...japan});
assert.deepEqual(amounts(fractional.A),[7158,7161,7554,7671,61063,2386]);
const halfCent = valid({},{
  ...batch,qty:'3',priceA:'0.335',common:'0',freightA:'0',insuranceA:'0',portA:'0',truckA:'0',taxA:'0',advanceA:'50'
});
assert.equal(halfCent.A.currency,'CNY');
assert.deepEqual(amounts(halfCent.A),[101,101,101,101,34,51]);

// 错值标出原字段。无效的成交依据不能把乙排成更省，甲仍可独立算。
for (const [key,value] of [
  ['qty','0'],['qty','0.0000001'],['qty','1000000000000'],['deadline','100000'],['deadline','-1'],
  ['common','0.001'],['priceB','0'],['priceB','8.0000001'],['fxB','0'],['fxB','7.0000001'],
  ['currencyB','__proto__'],['freightB','-1'],['insuranceB','1.001'],['portB','1e3'],
  ['truckB','-0.01'],['taxB','1000000000000'],['daysB','1.5'],['advanceB','100.01'],['advanceB','1.111']
]) {
  const r = read({...order,[key]:value});
  const reason = key+'='+value;
  assert.equal(typeof r.errors[key],'string',reason);
  assert.match(r.errors[key],/[\u4e00-\u9fff]/,reason);
  if (key.endsWith('B')) assert.deepEqual(amounts(r.A),expectedA,reason);
  if (!['deadline','daysB','advanceB'].includes(key)) noRanking(r,reason);
  if (key==='daysB'||key==='deadline') assert.equal(r.B.slack,null,reason);
  if (key==='advanceB') assert.equal(r.B.advance,null,reason);
}

// 单个输入合法，乘积或单位均价仍可能超过安全整数分。
const huge = read({...order,qty:'999999999999',priceA:'999999999999'});
assert.equal(huge.A.document,null);
noRanking(huge,'单据折合溢出');
const tiny = read({...order,qty:'0.000001',truckB:'999999999999.99'});
assert.equal(tiny.B.perUnit,null,'超出安全整数分的单价不得给出近似值');
assert.deepEqual(amounts(valid().A),expectedA,'回到原询单应恢复原金额');
console.log('进口到厂采购决策通过，共 '+scenarios+' 组独立验算。');
