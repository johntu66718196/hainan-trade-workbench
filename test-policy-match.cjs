'use strict';
const assert=require('node:assert/strict');
const search=require('./policy-search.js');
const data={
  index:require('./policy-index.json'),industry:require('./policy-industry.json'),
  levy:require('./policy-levy.json'),companies:require('./public-company-notices.json')
};
const run=search.create(data);
const first=q=>run(q).rows[0]?.doc;
const today='2026-12-25';
const notices=q=>run(q,today).records;
assert.deepEqual(['encouraged','restricted','obsolete'].map(t=>data.industry.rows.filter(r=>r[0]===t).length),[352,231,422]);
assert.equal(data.index.projects.length,176);
assert.equal(data.index.foreignProjects.length,721);
assert.equal(new Set(data.levy.rows.map(r=>r[0])).size,2323);
for (const pressure of ['PN16','PN25','PN40','PN100','10兆帕']) {
  const q='在海南生产普通WCB碳钢球阀，'+pressure;
  assert.equal(first(q).type,'restricted');
  assert.equal(first(q).parts[0][0],97);
}
for (const q of ['不锈钢球阀','阀门零件','通用碳钢球阀 PN160','碳钢球阀 10.1MPa'])
  assert.equal(run(q).rows.some(r=>r.doc.type==='restricted'&&r.doc.text.includes('中低压碳钢阀门')),false);
assert.match(run('阀门').valve.note,/材质/);
assert.equal(first('铸铁截止阀').type,'obsolete');
assert.equal(first('加氢站严密切断氢气球阀').type,'encouraged');
assert.match(run('加氢站氢气球阀 每小时只能启闭8次').valve.note,/低于/);
assert.equal(first('外资企业生产使用温度在530℃以上的阀门').type,'foreign');
assert.equal(run('内资企业生产使用温度在530℃以上的阀门').rows.some(h=>h.doc.type==='foreign'),false);
assert.equal(first('遥感软件开发').type,'hainan');
assert.equal(first('超薄型塑料购物袋生产 厚度0.02毫米').type,'obsolete');
assert.equal(run('咖啡加工').rows.some(h=>h.doc.text.includes('咖啡因')),false);
for (const q of ['齐鲁制药','齐鲁制药(海南)有限公司','只生产阀门用零件，不制造整套阀门。','加征关税，还有一项措施不确定，能直接免税吗？'])
  assert.equal(run(q).rows.length,0,q);
assert.ok(notices('齐鲁制药（海南）有限公司')[0].exact);
assert.ok(notices('齐鲁制药(海南)有限公司温州分公司')[0].partial);
assert.ok(notices('齐鲁制药')[0].partial);
assert.equal(run('齐鲁制药','2025-11-16').records.length,0);
for(const [key,company] of [['皇隆','海南皇隆制药股份有限公司'],['福氏','海南福氏咖啡文化有限责任公司'],
    ['齐鲁','齐鲁制药(海南)有限公司'],['母山','海南农垦母山咖啡有限公司'],['畅佳','海南畅佳农旅科技有限公司']]){
  const hits=notices(key);
  assert.deepEqual(hits.map(x=>x.company),[company],key);
  assert.ok(hits[0].partial && !hits[0].exact && !hits[0].goodsMatch,key);
  assert.equal(run(key).rows.length,0,key);
}
assert.equal(run('皇隆','2025-11-16').records.length,0);
assert.equal(run('福氏','2025-12-23').records.length,0);
for(const q of ['皇','氏','海南','有限','公司','责任','集团','股份','制药','汽车','药业','盐场','咖啡','咖啡机','不是皇隆','福氏分公司'])
  assert.equal(notices(q).length,0,q);
assert.equal(notices('咖啡豆').length,2);
assert.ok(notices('咖啡豆').every(x=>x.goodsOnly && !x.exact));
assert.ok(notices('海南皇隆制药股份有限公司')[0].exact);
assert.ok(run('制药').rows.length>0);
const synthetic=search.create({companies:{filing:[{published:'2025-01-01',records:[
  {company:'海南岭芽机械有限公司'},{company:'海南岭芽海运有限公司'}]}],supplier:[]}});
assert.deepEqual(synthetic('岭芽',today).records.map(x=>x.company),['海南岭芽机械有限公司','海南岭芽海运有限公司']);
assert.ok(synthetic('岭芽',today).records.every(x=>x.partial && !x.exact));
const supplier='海南福氏咖啡文化有限责任公司';
assert.equal(notices(supplier+' 咖啡豆')[0].goodsMatch,true);
assert.equal(notices('91469035MA5TM19R3J 咖啡豆')[0].goodsMatch,true);
for(const v of ['不是咖啡豆，是咖啡粉','采购橡胶','咖啡豆浆饮料','不是 咖啡豆'])
  assert.equal(notices(supplier+' '+v).some(r=>r.goodsMatch),false);
assert.equal(notices('海南畅佳农旅科技有限公司 咖啡生豆')[0].effective,null);
assert.equal(run('HS 0801.1100').tax.row[0],'08011100');
assert.equal(run('0901110000').tax.code,'09011100');
for(const q of ['09011100','0901110000','HS09011100','HS 0901 1100 00','hs编码：0901.11.00.00',
    '税号 0901 1100','税号：0901.11.00.00','０９０１１１００００','0901 11 00 00']){
  const result=run(q);
  assert.equal(result.tax.code,'09011100',q);
  assert.equal(result.tax.goods[0],158,q);
  assert.equal(result.rows.length,0,q);
}
for(const q of ['0901','090111000','09011100000','A09011100B','91469035MA5TM19R3J'])
  assert.equal(run(q).tax.code,'',q);
for(const q of ['0901110000 咖啡渣综合开发利用','HS 09011100 咖啡渣综合开发利用']){
  const result=run(q);
  assert.equal(result.tax.code,'09011100',q);
  assert.ok(result.rows.some(x=>x.doc.text.includes('咖啡渣')),q);
}
assert.equal(run('0901').tax.code,'');
assert.equal(run('太阳岛').rows.length,0);
assert.equal(run('咖啡机').rows.some(x=>x.doc.body.includes('咖啡渣')),false);
assert.ok(run('太阳能').rows.length&&run('咖啡').rows.length);
assert.equal(run('17019910').tax.row[3],760);
assert.equal(run('99999999').tax.goods,undefined);
assert.equal(run('27101925').tax.review[0],'27101923');
assert.equal(run('85098090').tax.review[0],'85098090');
assert.equal(run('还有加征关税，只拿到一项排除').ruleQuery,true);
assert.equal(run('加工增值备案首次申请找谁？').ruleQuery,true);
assert.equal(run('加工增值免关税备案怎么申请？').filing,true);
const joint=run('海南零关税享惠主体认定和加工增值备案分别由谁受理?申请材料有什么不同?请列出政策依据。');
assert.ok(joint.recognition&&joint.filing);
assert.equal(run('首批试点转备案企业名单').filing,false);
assert.equal(search.create({})('未提供目录').records.length,0);
console.log('政策匹配通过。目录、企业与货物、压力边界、税号调整和证据缺失已核对。');
