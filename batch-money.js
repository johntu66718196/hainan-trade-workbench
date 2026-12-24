// Canonicalize a complete RMB expression before any field-specific parser uses it.
(function(root) {
  'use strict';
  const invalid='〔金额待确认〕';
  const needAmount='请把这笔金额用完整数字写出，例如“进口料件 405000 元”。这次填写的金额还没改动。';
  const needBasis='这笔价格提到了含税。请先确认不含增值税的整批售价，再填入本次测算。';
  const description='(?:的)?(?:总金额|金额|总额|总成本|成本|总价|合计|价格|价款|价)?';
  const labels={
    imported:'进口(?:原材料|料件|材料|原料|零件|件)?(?:采购)?'+description,
    domestic:'(?:境内|国内)(?:采购|货源)?(?:的)?(?:原材料|料件|材料|原料|零件|配料|采购)?'+description,
    sale:'(?:内销(?:成交)?(?:总金额|金额|收入|成交价|总价|价款|价格|价)|销售(?:成交价|总额|总价|价)|整(?:单|批)(?:销售价|成交价|售价|卖价)|成交总价|成交价|售价|卖价)'
  };
  const scale={亿:100000000,万:10000,千:1000,百:100,十:10};
  const maxCents=999999999999999n;
  const token=/\d(?:(?:[.,，]+(?=\d))|[\d零〇一二两三四五六七八九十百千万亿点]|[ \t]+(?=[\d零〇十百千万亿元块]))*(?:元|块钱)?/gu;
  const arabic='(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?';
  const segment=new RegExp('('+arabic+')([亿万千百十]?)','gy');
  function decimal(cents) {
    const rest=(cents%100n).toString().padStart(2,'0').replace(/0+$/,'');
    return (cents/100n).toString()+(rest?'.'+rest:'');
  }
  function parts(raw) {
    if (/\d\s+\d/.test(raw))return null;
    const text=raw.replace(/\s/g,'').replace(/(?:元|块钱)$/,'');
    let total=0n,last=Infinity,pos=0;
    while(pos<text.length){
      const explicitZero=pos>0 && /^[零〇]/.test(text.slice(pos));
      if(explicitZero)pos++;
      segment.lastIndex=pos;
      const match=segment.exec(text);
      if(!match)return null;
      const unit=scale[match[2]]||1;
      const [whole,frac='']=match[1].replace(/,/g,'').split('.');
      if(whole.length>13||frac.length>10||unit>=last)return null;
      if(pos && (frac || Number(whole)*unit>=last))return null;
      // “40万5” can mean 400,005 or 405,000; “40万5000” and “40万零5” are explicit.
      if(pos && unit===1 && !explicitZero && whole.length<String(last-1).length)return null;
      if(frac && segment.lastIndex<text.length)return null;
      const denom=10n**BigInt(frac.length),cents=BigInt(whole+frac)*BigInt(unit)*100n;
      if(cents%denom)return null;
      total+=cents/denom;
      if(total>maxCents)return null;
      last=unit;
      pos=segment.lastIndex;
    }
    return decimal(total);
  }
  function normalize(raw) {
    const text=String(raw??'').normalize('NFKC')
      .replace(/(?<![A-Za-z0-9])(?:\d+(?:\.\d+)?[eE][+-]?\d+|\.\d+|\d+(?:\.\d+)?[kKwW](?![A-Za-z]))(?:元|块钱)?/gu,invalid)
      .replace(/([零〇一二两三四五六七八九十百千万亿]+[百千万亿][一二两三四五六七八九])(?=元|块钱|[，,。；;？！?！]|$)/gu,invalid);
    return text.replace(token,(chunk,offset,whole)=>{
      // Bare model numbers, dates, item counts and percentages retain their original spelling.
      const currency=/元$|块钱$|[零〇一二两三四五六七八九十百千万亿点]/.test(chunk);
      const grouping=chunk.includes(',');
      if(!currency&&!grouping){
        if(/^\d+\.\d{3,}$/.test(chunk)&&/^(?:[，。；;？！?!]|$)/.test(whole.slice(offset+chunk.length)))return invalid;
        return chunk;
      }
      if(/^(?:件|台|吨|箱|套|个|股|人|只|升|克|公斤|美元|美金|欧元|日元|港元|英镑)/.test(whole.slice(offset+chunk.length)))return chunk;
      const value=parts(chunk);
      return value===null?invalid:value+(currency?'元':'');
    });
  }
  // Keep a trailing tax-basis qualifier with the figure it describes, including when pasted with punctuation.
  const grossTax=/(?<![不未包])包?含\s*(?:[0-9０-９.．]+\s*[%％]|百分之|(?:增值)?税)|价税合计|增值税已含|(?<![不未]含)增值税率/;
  const specifier=new RegExp('([,，、;；]\\s*)(?=(?:(?:此价|该价|这个价|上述(?:价格|金额)|价格|上述金额)(?:为|是)?)?(?:其中)?(?:已)?(?:'+grossTax.source+'))','gu');
  function withPriceNotes(raw){return String(raw??'').replace(specifier,' ');}
  function taxIncluded(raw){return grossTax.test(raw);}
  // Only a single, fully specified CNY document can bypass the manual document editor.
  const documentPattern=new RegExp('^(?:请)?(?:把|将)?(?:本批|整批|本票|本单)?'+labels.domestic+
    '(改为|改成|是|为)?(?:人民币)?(\\d+(?:\\.\\d{1,2})?)元,?已?含(?:(\\d+(?:\\.\\d{1,6})?)%增值税|(?:增值)?税(?:率)?(\\d+(?:\\.\\d{1,6})?)%),?'+
    '(?:已含(?:运保费|运费和保险费)|(?:运保费|运费和保险费)(?:均)?已含)[。!]?$','u');
  function domesticDocument(raw){
    const normalized=normalize(raw);
    if(/\d\s+\d/.test(normalized))return null;
    const match=documentPattern.exec(normalized.replace(/\s/g,''));
    if(!match)return null;
    const taxRate=match[3]||match[4];
    if(Number(taxRate)>100)return null;
    return {documentTotal:match[2],taxRate,replace:!!match[1]?.startsWith('改')};
  }
  function entryIssue(raw) {
    const text=normalize(withPriceNotes(raw));
    if(text.includes(invalid))return needAmount;
    if(taxIncluded(text)&&new RegExp(labels.domestic).test(text))return '境内采购合计按不含增值税的到厂金额填。请在“我有单据总价”核对含税金额、增值税率及运费和保险费。这次没有改动金额。';
    if(taxIncluded(text)&&new RegExp(labels.sale).test(text))return needBasis;
    const amountAfter='(?:是|为|改为|改成|换成|填为|填入|约|：|:|\\s)*(?:\\d|[零一二两三四五六七八九十])';
    for(const label of Object.values(labels)){
      if([...text.matchAll(new RegExp(label+amountAfter,'gu'))].length>1)return '你给同一项写了两个金额。请确认本次采用哪个，再单独发给我。';
    }

    if(/(?:不是|不要|别把|别填|别改|不采用|不确定|大约|大概|估计|左右|或者|还是|可能为|约为|区间)|\d+(?:\.\d+)?元?\s*(?:到|至|~|～|—|[-–])\s*\d/.test(text)&&/\d|[零一二两三四五六七八九十]+[千万亿]/.test(text))return '这笔金额还需要确认。要记到本次测算，请说清是哪一项和采用的整批金额。';
    if(/(?:^|[,，。；;])\s*(?:本批|整批)?采购(?:价|金额|成本)?\s*(?:是|为)?\s*[\d零一二两三四五六七八九十百]/.test(text))return '这笔采购是从境外进口，还是在境内购买的？请带上来源再说一次金额。';
    if(/\d\s*(?:元|万元)?\s*[/／]\s*(?:件|台|吨|箱|套|公斤|千克|只|批)|(?:每(?:件|台|吨|箱|套|公斤|千克|只)|单价).{0,12}\d/.test(text))return '这里需要整批金额。只有单价时，可以在金额页填写数量和单价。';
    return '';
  }
  // 单税率的六位小数按整数保存。100% 对应 100000000 个单位。
  function tariffMicros(value) {
    const raw=String(value??'').trim();
    if(!/^\d{1,4}(?:\.\d{1,6})?$/.test(raw))return null;
    const [whole,frac='']=raw.split('.');
    const units=BigInt(whole+frac.padEnd(6,'0'));
    return units<=1000000000n?units:null;
  }
  function tariffCents(cents,rate) {
    const units=tariffMicros(rate);
    if(units===null||!Number.isSafeInteger(cents)||cents<0)return null;
    const rounded=(BigInt(cents)*units+50000000n)/100000000n;
    return rounded<=BigInt(Number.MAX_SAFE_INTEGER)?Number(rounded):null;
  }
  const api={normalize,withPriceNotes,taxIncluded,domesticDocument,entryIssue,labels,invalid,needAmount,needBasis,tariffMicros,tariffCents};
  if(typeof module==='object'&&module.exports)module.exports=api;
  root.HainanBatchMoney=api;
})(globalThis);
