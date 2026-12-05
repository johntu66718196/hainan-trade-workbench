const assert=require('node:assert/strict');
const {lookupIntent,askPublicCompany}=require('./company.js');
const alias='精嘉阀门';
const sh='精嘉阀门集团有限公司',zj='浙江精嘉阀门有限公司';
const prior={companyLookup:{name:alias,field:alias,candidates:[{name:sh,region:'上海市嘉定区'},{name:zj,region:'浙江温州永嘉'}]}};
const ask=(q,field=alias,last=prior)=>lookupIntent(q,field,last,true);
for(const q of [alias,'你上网帮我找这家企业的信息','帮我查查这家公司','去上网搜精嘉阀门','精嘉阀门的资料',
    '帮我查这票货的生产企业线索。','可以帮我上网查吗','帮我查询工商登记','它的官网呢']){
  assert.equal(ask(q).name,alias,q);
}
assert.equal(ask('你能帮我查一下上海凯科阀门制造有限公司的信息吗').name,'上海凯科阀门制造有限公司');
assert.equal(ask('查一下“测试制造”这家公司').name,'测试制造');
assert.equal(ask('温州那家').name,zj);
assert.equal(ask('上海那家').name,sh);
for(const term of ['温州','温州的','温州市那家','我说的是温州'])assert.equal(ask(term).name,zj,term);
for(const term of ['上海','上海的','我说的是上海','我指的是上海市'])assert.equal(ask(term).name,sh,term);
const other={name:'温州市另一家阀门有限公司',region:'浙江省温州市'};
const multiple={companyLookup:{...prior.companyLookup,candidates:[...prior.companyLookup.candidates,other]}};
const sameCity=ask('温州',alias,multiple);
assert.equal(sameCity.name,'');
assert.deepEqual(sameCity.candidates,[prior.companyLookup.candidates[1],other]);
assert.equal(ask('第二家',alias,{companyLookup:sameCity}).name,other.name);
const awkward={companyLookup:{field:alias,candidates:[{name:'阀门科技有限公司',region:'上海市浦东新区'}]}};
assert.equal(ask('阀门',alias,awkward),null);
assert.equal(ask('我说的是阀门',alias,awkward).name,'');
assert.equal(ask('阀门',alias,{companyLookup:{...awkward.companyLookup,awaitName:true}}),null);
assert.equal(ask('上海的',alias,{companyLookup:{field:alias,candidates:[{name:'上海精嘉阀门有限公司',region:''}]}}).name,'上海精嘉阀门有限公司');
assert.equal(ask('上海', '', null),null);
assert.equal(ask('温州','海南海润珍珠股份有限公司'),null);

assert.equal(ask('第二家').name,zj);
assert.equal(ask('江苏那家').name,'');
assert.equal(lookupIntent('帮我查下温州泵阀','','',true,true).name,'温州泵阀');
assert.equal(lookupIntent('帮我查下温州泵阀','','',true,false),null);
assert.equal(lookupIntent('我们公司这批报价298765元，帮我看看','',null),null);
assert.equal(ask('查查这家公司','海南海润珍珠股份有限公司').name,'海南海润珍珠股份有限公司');
assert.deepEqual(ask('我刚填了供应商名，帮我查是否就是海南生产企业'),{name:alias,field:alias,roleCheck:true});
assert.equal(ask('能查一下这家公司？我刚填在生产企业那格').name,alias);
assert.equal(ask('温州那家','海南海润珍珠股份有限公司'),null);
assert.equal(ask('再查一次',alias,{companyLookup:{name:zj,field:alias}}).name,zj);
assert.equal(ask('另查一家企业').name,'');
assert.equal(ask('查这家企业','','').name,'');
assert.equal(ask('小松','',{companyLookup:{field:'',awaitName:true}}).name,'小松');
assert.equal(ask('查这家企业','采购价68000元，合同号TEST-PRIVATE',null).name,'');
for(const q of ['别帮我查这家企业的信息','我们公司以前享惠过吗','帮我查这家企业的质量抽查','采购金托是啥意思','公司的名字怎么填','查调节阀税率','查看我的测算']){
  assert.equal(ask(q),null,q);
}
(async function(){
  const sent=[];
  const aborter=new AbortController();
  global.fetch=async(path,options)=>{
    sent.push({path,data:JSON.parse(options.body),signal:options.signal});
    return {ok:true,json:async()=>({ok:true,mode:'live',answer:'有两家名称接近的企业。',
      sources:[{title:'原文',url:'https://example.com/registry'}],candidates:prior.companyLookup.candidates})};
  };
  const result=await askPublicCompany(ask('你上网帮我找这家企业的信息，我的采购价是68000元'),aborter.signal);
  assert.deepEqual(sent,[{path:'api/inquire',data:{subject:'company',company:alias},signal:aborter.signal}]);
  assert.equal(result.links[0].title,'原文');
  assert.deepEqual(result.companyLookup.candidates,prior.companyLookup.candidates);
  const empty=await askPublicCompany(ask('请查这家企业','',''),aborter.signal);
  assert.ok(empty.companyLookup.awaitName);
  assert.equal(sent.length,1);
  global.fetch=async()=>({ok:false,status:503,json:async()=>({ok:false})});
  assert.match((await askPublicCompany(ask('查查这家公司'),aborter.signal)).answer,/暂时没能/);
  console.log('企业简称、跨页指代、切换候选、最小查询请求与服务失败反馈均已通过。');
})().catch(error=>{console.error(error);process.exitCode=1;});
