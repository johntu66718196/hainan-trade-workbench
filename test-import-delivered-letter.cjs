'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {build}=require('./import-inquiry.js');
const sample={item:'6205-2RS 密封轴承',qty:'1200',unit:'套',place:'海口工厂',deadline:'20',
  priceA:'62',daysA:'18',taxA:'1000',advanceA:'30',priceB:'61.5',daysB:'22',advanceB:'80',
  labelA:'甲方内部代号',common:'600',story:'内部预算',orderId:'hidden',priceBasisB:'delivered'};
test('给含费方的信要求分拆，税空单问，另一家和内部数字不出现',()=>{
  for(const basis of ['delivered','review']){
    const raw={...sample,priceBasisB:basis};
    const zh=build(raw,'B','zh').text,en=build(raw,'B','en').text;
    assert.match(zh,/货价、国际运费、保险、港杂和到厂短驳/);
    assert.match(zh,/按哪部分金额/);
    assert.match(zh,/税费/);
    assert.match(zh,/单列加急费/);
    assert.match(en,/break down the delivered unit price/);
    assert.match(en,/taxes and duties/);
    assert.match(en,/expediting fee/);
    assert.doesNotMatch(en+zh,/hidden|内部|61\.5|62元|600|1000|1,?140|74,?400|76,?000/);
    assert.doesNotMatch(build({...raw,taxB:'0'},'B').text,/税费/);
    assert.doesNotMatch(build(raw,'A').text,/按哪部分金额|单列加急费/);
  }
});
test('损坏或矛盾的费用依据不出稿，旧报价不要求拆分',()=>{
  for(const patch of [{priceBasisB:'bad'},{priceBasisB:null},{portB:'1'},{insuranceB:'-1'}]){
    assert.equal(build({...sample,...patch},'B').text,'');
  }
  const old=build({...sample,priceBasisB:''},'B').text;
  assert.match(old,/国际运费、保险费、港杂费、到厂短驳费、税费/);
  assert.doesNotMatch(old,/按哪部分金额/);
});
