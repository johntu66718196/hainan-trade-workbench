'use strict';
const assert=require('node:assert/strict');
const {supplyHtml}=require('./opportunity.js');
const leads=[...require('./opportunity-water.json'),...require('./opportunity-cases.json')];

const shenzhen=supplyHtml(leads.find(lead=>lead.id==='sz-hw20326069'));
assert.match(shenzhen,/DHL 全球货运新加坡办事处 <a href="tel:\+6565427668"/);
assert.match(shenzhen,/海航货运 · 美兰机场海口货运处柜台 <a href="tel:\+8689866215239"/);
assert.ok(shenzhen.includes('https://www.aviationdirectory.biz/directory/dhl-global-forwarding'));
assert.ok(shenzhen.includes('https://www.hnacargo.com/Portal2/Contact.aspx'));
const ambulance=supplyHtml(leads.find(lead=>lead.id==='ha-2026-0098'));
assert.match(ambulance,/长久物流总机，转整车业务 <a href="tel:\+861057355999"/);
assert.doesNotMatch(ambulance,/DHL 全球货运新加坡办事处/);

const legacy=supplyHtml({supply:[{role:'海外原厂',name:'格兰富',url:'https://www.grundfos.com/sg/contact'}]});
assert.match(legacy,/href="tel:\+6566819688"/);
const unsafe=supplyHtml({supply:[{kind:'forwarder',url:'javascript:alert(1)',phone:'99999999999'}]});
assert.doesNotMatch(unsafe,/javascript:|99999999999/);
assert.match(unsafe,/<section aria-label="平台提供的物流咨询">.*吴先生 <a href="tel:\+8613656001707"/);
console.log('采购与物流电话通过，含来源、适用项目、平台身份和旧草稿。');
