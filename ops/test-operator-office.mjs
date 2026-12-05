// Exercise the private Office service with a generated file, without reading user documents.
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,rm} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const require=createRequire(join(process.env.HAINAN_HARNESS_HOME,'package.json'));
const load=async name=>import(pathToFileURL(require.resolve('@deepseek-ai/'+name)).href);
const {Context}=await load('cordis');
const {strToU8,zipSync}=require('fflate');
const data=zipSync(Object.fromEntries(Object.entries({
  '[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  '_rels/.rels':'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  'word/document.xml':'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Public procurement test fixture</w:t></w:r></w:p><w:sectPr/></w:body></w:document>',
}).map(([k,v])=>[k,strToU8(v)])));
const folder=await mkdtemp(join(tmpdir(),'dsh-office-test-'));
const ctx=new Context();
let layer;
try {
  const mod=await load('dsh-office-kit');
  layer=await ctx.plugin(mod.default||mod,{outputDirectory:folder,maxConcurrentConversions:1});
  const version=createHash('sha256').update(data).digest('hex');
  const out=await ctx.officeKit.convert({extension:'docx',priority:'foreground',
    source:{key:'synthetic-docx-probe',version,bytes:data.length,read:async()=>({bytes:data,version})}}, AbortSignal.timeout(60000));
  assert.equal(Buffer.from(out.pdf).subarray(0,5).toString(),'%PDF-');
  console.log(JSON.stringify({operation:'officeKit.convert',source:'generated DOCX',pdfBytes:out.pdf.length}));
}finally{
  if(layer) await layer.dispose();
  await rm(folder,{recursive:true,force:true});
}
