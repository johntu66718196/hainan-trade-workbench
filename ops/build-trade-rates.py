"""Extract unambiguous simple MFN/general percentage cells from the verified 2026 tariff PDF."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path
import re
import fitz


def extract(pdf, index):
    file_hash = hashlib.sha256(pdf.read_bytes()).hexdigest()
    if file_hash != index['tariff']['sha256']:
        raise ValueError('Annual tariff PDF differs from the edition used by the commodity name index')
    result = {}
    active = None
    last_code = None

    def finish():
        if active and not active['exception'] and all(len(c)==1 for c in active['cells']):
            a,b = (col[0] for col in active['cells'])
            if all(re.fullmatch(r'\d+(?:\.\d+)?',v) and 0<=float(v)<=250 for v in (a,b)):
                result[active['code']] = [a,b,active['page']]

    with fitz.open(pdf) as doc:
        for page_no,page in enumerate(doc,1):
            words=page.get_text('words')
            header=next((w for w in words if w[4]=='税则号列'),None)
            if not header:
                continue
            header_row=[w for w in words if abs(w[1]-header[1])<=3]
            mfn=next((w for w in header_row if '最惠国税率' in w[4] and '%' in w[4]),None)
            general=next((w for w in header_row if '普通税率' in w[4] and '%' in w[4]),None)
            if not mfn or not general:
                finish(); active=None
                continue
            # Only count words inside these columns, using the two printed headers as anchors.
            bands=[(h[0]-2,h[2]+2) for h in (mfn,general)]
            selected=[w for w in words if header[3]<w[1]<page.rect.height-69]
            selected.sort(key=lambda w:w[1])
            lines=[]
            for w in selected:
                if not lines or w[1]-lines[-1][0][1]>2.4:
                    lines.append([])
                lines[-1].append(w)
            for line in lines:
                left=[w for w in line if header[0]-9<=w[0]<=header[0]+22]
                codeword=next((w for w in left if re.fullmatch(r'\d{4}\.\d{4}',w[4])),None)
                if codeword:
                    finish();active=None
                    code=codeword[4].replace('.','')
                    if code in index['goods'] and index['goods'][code][0]==page_no:
                        active={'code':code,'page':page_no,'exception':False,'cells':[[],[]]}
                        last_code=code
                elif any(w[4].lower().startswith('ex') for w in left):
                    if active: active['exception']=True
                    if last_code: result.pop(last_code,None)
                elif any(re.fullmatch(r'\d{2}\.\d{2}',w[4]) for w in left):
                    finish();active=None;last_code=None
                if active:
                    for band,values in zip(bands,active['cells']):
                        values.extend(w[4] for w in line if band[0]<=(w[0]+w[2])/2<=band[1])
    finish()
    if len(result)<7000:
        raise ValueError(f'Incomplete rate extraction ({len(result)} rows)')
    return {'edition':'2026','sourceSha256':file_hash,'rates':result}


if __name__=='__main__':
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('pdf',type=Path)
    cli.add_argument('--output',type=Path,default=Path(__file__).resolve().parents[1]/'trade_sources/tariff-rates-2026.json.gz')
    args=cli.parse_args()
    with gzip.open(Path(__file__).resolve().parents[1]/'official_catalog_index.json.gz','rt',encoding='utf-8') as f:
        data=extract(args.pdf,json.load(f))
    with args.output.open('wb') as f,gzip.GzipFile(filename='',mode='wb',mtime=0,fileobj=f) as g:
        g.write(json.dumps(data,separators=(',',':'),sort_keys=True).encode())
    print('Simple rate pairs:',len(data['rates']))
