/* Local-only material import. Retain row numbers and never execute spreadsheet formulas. */
(() => {
  'use strict';
  const MAX_FILE = 5 * 1024 * 1024;
  const MAX_XML = 8 * 1024 * 1024;
  const fail = message => { throw new Error(message); };
  const hint = '必填列为料件名称、类型、金额（元）。类型填写进口或境内。';
  const children = (element, tag) => Array.from(element.getElementsByTagNameNS('*', tag));
  function cleanHeader(value) {
    return String(value ?? '').trim().replace(/[\s（）()%％_]/g, '').toLowerCase();
  }
  const names = {
    name: ['料件名称','料件','名称','品名','name'], kind: ['料件类型','类型','来源类别','kind'],
    amount: ['金额元','采购金额元','料件金额元','金额','采购金额','amount'],
    rate: ['关税税率','基准关税税率','税率','rate'],
    localAmount: ['认定金额元','自产扣除元','自产金额元','认定金额','localamount'],
    proof: ['凭证','证据','认定凭证','proof'], batch: ['生产批号','批次','批号','batch'],
    hs: ['税号','hs','商品编码'], origin: ['原产地','原产国','origin']
  };
  const lookup = new Map(Object.entries(names).flatMap(([k,ls]) => ls.map(a => [cleanHeader(a),k])));
  function csvRows(source) {
    const delim = source.split(/\r?\n/,1)[0].includes('\t') ? '\t' : ',';
    const rows=[]; let row=[], value='', quoted=false;
    for(let i=0;i<source.length;i++) {
      const c=source[i];
      if(c==='"') {
        if(quoted && source[i+1]==='"') { value+='"'; i++; }
        else quoted=!quoted;
      } else if(!quoted && c===delim) { row.push(value); value=''; }
      else if(!quoted && (c==='\r'||c==='\n')) {
        if(c==='\r'&&source[i+1]==='\n')i++;
        row.push(value);rows.push(row);row=[];value='';
      } else value+=c;
      if(rows.length>1200)fail('一个清单最多 1,000 行，请按订单拆分。');
    }
    if(quoted) fail('CSV 引号没有闭合，请检查原文件。');
    row.push(value);rows.push(row);return rows;
  }
  async function workbookRows(buffer) {
    const bytes=new Uint8Array(buffer), view=new DataView(buffer), enc=new TextDecoder();
    const u16=n=>view.getUint16(n,true), u32=n=>view.getUint32(n,true);
    let end=bytes.length-22;
    while(end>=Math.max(0,bytes.length-65557) && u32(end)!==0x06054b50)end--;
    if(end<0 || u32(end)!==0x06054b50) fail('文件不是可读取的 XLSX 工作簿。');
    const count=u16(end+10), files=new Map(); let at=u32(end+16);
    if(count>4000) fail('工作簿包含过多内部文件。');
    for(let i=0;i<count;i++) {
      if(at+46>bytes.length || u32(at)!==0x02014b50)fail('工作簿目录损坏。');
      const len=u16(at+28), name=enc.decode(bytes.slice(at+46,at+46+len));
      files.set(name,{method:u16(at+10),size:u32(at+20),raw:u32(at+24),offset:u32(at+42)});
      at+=46+len+u16(at+30)+u16(at+32);
    }
    async function xml(name,optional=false) {
      const f=files.get(name);
      if(!f && optional)return null;
      if(!f || f.raw>MAX_XML || f.offset+30>bytes.length || u32(f.offset)!==0x04034b50)fail('读取工作簿失败，请另存为标准 XLSX 或 CSV。');
      const start=f.offset+30+u16(f.offset+26)+u16(f.offset+28);
      if(start+f.size>bytes.length)fail('工作簿数据不完整。');
      const part=bytes.slice(start,start+f.size);let data;
      if(f.method===0)data=part;
      else if(f.method===8 && 'DecompressionStream' in window) {
        const reader=new Blob([part]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
        const chunks=[];let total=0;
        while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;
          if(total>MAX_XML){await reader.cancel();fail('表格超过本机处理大小，请拆分。');}chunks.push(value);}
        data=await new Blob(chunks).arrayBuffer();
      } else fail('本浏览器无法读取此 XLSX 压缩格式，请另存 CSV。');
      const doc=new DOMParser().parseFromString(enc.decode(data),'application/xml');
      if(doc.querySelector('parsererror')) fail('工作簿 XML 损坏。');return doc;
    }
    const wb=await xml('xl/workbook.xml'), rel=await xml('xl/_rels/workbook.xml.rels');
    const sheet=children(wb,'sheet')[0];if(!sheet)fail('工作簿没有工作表。');
    const rid=Array.from(sheet.attributes).find(a=>a.localName==='id')?.value;
    const ref=children(rel,'Relationship').find(a=>a.getAttribute('Id')===rid);
    const target=ref?.getAttribute('Target');if(!target)fail('未找到第一张工作表。');
    const sheetPath=new URL(target,'https://local.invalid/xl/workbook.xml');
    if(sheetPath.host!=='local.invalid')fail('不支持外部工作表。');
    const data=await xml(sheetPath.pathname.slice(1)), strings=await xml('xl/sharedStrings.xml',true);
    const styles=await xml('xl/styles.xml',true);
    const percentStyles=new Set();
    if(styles) {
      const percentIds=new Set(['9','10']);
      for(const format of children(styles,'numFmt')) {
        const code=(format.getAttribute('formatCode')||'').replace(/"[^"]*"|\\./g,'');
        if(code.includes('%'))percentIds.add(format.getAttribute('numFmtId'));
      }
      const styleList=children(styles,'cellXfs')[0];
      if(styleList)children(styleList,'xf').forEach((xf,i)=>{
        if(percentIds.has(xf.getAttribute('numFmtId')))percentStyles.add(String(i));
      });
    }
    const ss=strings?children(strings,'si').map(si=>children(si,'t').map(x=>x.textContent).join('')):[];
    const rows=[];
    for(const r of children(data,'row')) {
      const num=Number(r.getAttribute('r') || rows.length+1);
      if(num>1500)fail('请把料件表移到第一张工作表顶部并控制在 1,000 行。');
      const row=[];
      for(const c of children(r,'c')){
        const ref=(c.getAttribute('r')||'').match(/^[A-Z]+/);if(!ref)continue;
        const col=Array.from(ref[0]).reduce((n,s)=>n*26+s.charCodeAt(0)-64,0)-1;
        if(col>127)continue;
        const raw=children(c,'v')[0]?.textContent??'';
        const type=c.getAttribute('t');
        if((type==='n'||!type) && raw!=='' && percentStyles.has(c.getAttribute('s'))) {
          row[col]=String(Number((Number(raw)*100).toFixed(10)))+'%';
        } else row[col]=type==='s'?(ss[Number(raw)]??''):type==='inlineStr'?children(c,'t').map(t=>t.textContent).join(''):raw;
      }
      rows[num-1]=row;
    }
    return {rows,sheet:sheet.getAttribute('name')};
  }
  async function readMaterials(file) {
    if(!file || file.size>MAX_FILE)fail('请选择小于 5 MB 的 CSV 或 XLSX 文件。');
    const ext=file.name.toLowerCase().split('.').pop();let rows,sheet='';
    if(ext==='xlsx')({rows,sheet}=await workbookRows(await file.arrayBuffer()));
    else if(['csv','tsv'].includes(ext)) {
      const buf=await file.arrayBuffer();let s;
      try{s=new TextDecoder('utf-8',{fatal:true}).decode(buf);}catch{s=new TextDecoder('gb18030').decode(buf);}
      rows=csvRows(s.replace(/^\uFEFF/,''));
    }else fail('支持 CSV、TSV 和 XLSX。');
    const header=rows.findIndex(row=>Array.isArray(row)&&row.some(x=>lookup.get(cleanHeader(x))==='name'));
    if(header<0)fail(hint);
    const keys=rows[header].map(v=>lookup.get(cleanHeader(v)));
    if(!['kind','amount','name'].every(k=>keys.includes(k)))fail(hint+' 当前只接受人民币元口径。');
    const result=[];
    for(let i=header+1;i<rows.length;i++){
      const row=rows[i];if(!row?.some(v=>String(v??'').trim()))continue;
      const item={sourceRow:i+1,sourceSheet:sheet,sourceFile:file.name};
      keys.forEach((k,j)=>{if(k) item[k]=String(row[j]??'').trim();});
      if(!item.name || !item.kind)fail('第 '+(i+1)+' 行缺少料件名称或类型。');
      const k=item.kind.toLowerCase();
      item.kind=['进口','进口料件','import','i'].includes(k)?'import':['境内','境内料件','境内采购','国产','国内','domestic','c'].includes(k)?'domestic':null;
      if(!item.kind)fail('第 '+(i+1)+' 行的类型无法识别。');
      for(const field of ['amount','rate','localAmount']){
        if(!item[field])continue;
        item[field]=item[field].replace(/[,，]/g,'');
        if(field==='rate')item[field]=item[field].replace(/[%％]$/,'');
        if(!/^\d+(\.\d+)?$/.test(item[field]))fail('第 '+(i+1)+' 行金额或税率需要非负数字。');
      }
      item.recognized=false;result.push(item);
    }
    if(!result.length || result.length>1000)fail('清单需包含 1 至 1,000 行料件。');
    return result;
  }
  window.HainanImport={readMaterials};
})();
