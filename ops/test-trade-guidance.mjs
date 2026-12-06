import assert from 'node:assert/strict';
import { tradeGuidance } from '../harness/trade-guidance.mjs';

const record = {code:'16025090', title:'其他方法制作或保藏的肉 › 牛的 › 其他', edition:'2026',
  scope:'核对加工工艺。', detail:'此页可核对商品编码和品名。出口应另查出口税率。'};
const rated = {...record, detail:'表列最惠国税率 5%，普通税率 20%。'};
const response = '1. 核对工艺。\n2. 核对有没有做成罐头。\n3. 对照记录原文。\n4. 确认配料。';
assert.equal(tradeGuidance(response, record),'核对工艺。\n核对有没有做成罐头。\n对照记录原文。\n确认配料。');
assert.equal(tradeGuidance('**（1）先核工艺。**\n（2）再核包装。', record),'先核工艺。\n再核包装。');
for (const text of ['它属于第16章，品目16.02，子目1602.50。','核对 HS 1602 项下的加工方式。','请先对照配料和工艺。']) {
  assert.equal(tradeGuidance(text,record),text);
}
for (const text of ['1. 税率15%。\n2. 看一下原文。','第16章的税号为16025091。','此处海关要求2天出报告。',
  '第02章也适用。','品目16.03也适用。','可享受５ ％。','成本是1.5元。','本单必须领证。']) {
  assert.throws(()=>tradeGuidance(text,record),/answer/);
}
assert.equal(tradeGuidance('最惠国税率为5％，普通税率为20%。',rated),'最惠国税率为5％，普通税率为20%。');
for (const text of ['普通税率为5%。','出口税率为20%。','税率为25%。','第20章的产品。']) {
  assert.throws(()=>tradeGuidance(text,rated),/answer/);
}
console.log('PASS trade records: real evidence, verified HS hierarchy, ordered lists, rates and unsupported claims');
