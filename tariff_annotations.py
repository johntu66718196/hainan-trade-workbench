"""Conservative display of independently checked 2026 MFN / temporary / general columns."""
from functools import lru_cache
import gzip
import hashlib
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parent
PACK = ROOT / 'trade_sources' / 'tariff-annotations-2026.json'
REVIEWED = ('01061211','03021410','03031310','04062000','30069100','71011011',
            '71011091','84149011','84342000','84819010','84842000','90214000')
NUMBER = r'(?:0|[1-9]\d{0,2})(?:\.\d+)?'
MISSING = '税率列须查原页。'


@lru_cache(maxsize=1)
def load():
    return json.loads(PACK.read_text('utf-8'))


def active(annual_digest, provisional_digest):
    pack = load()
    return pack if (annual_digest, provisional_digest) == (
        pack['annual']['digest'], pack['provisional']['digest']) else None


def enrich(item, provisional_digest, stored=None):
    if (item['sourceId'] != 'tariff' or item['edition'] != '2026'
            or not item['detail'].startswith(MISSING)):
        return item
    pack = active(item['sourceDigest'],provisional_digest)
    record = (stored or pack['rows'].get(item['code'])) if pack else None
    if not record or record['annualPage'] != item['page']:
        return item
    annual, provisional = pack['annual']['url'], pack['provisional']['url']
    fields = (f"税则表列最惠国税率 {record['mfn']}%，普通税率 {record['general']}%。"
              f"同一税目另列进口暂定税率 {record['temporary']}%，对应暂定表第 {record['entry']} 项。")
    return {**item,'detail':fields+item['detail'][len(MISSING):],
            'rateCheck':{'mfn':record['mfn'],'general':record['general'],'temporary':record['temporary'],
                         'name':record['name'],'annualPage':item['page'],'provisionalPage':record['provisionalPage'],
                         'annualUrl':annual+'#page='+str(item['page']),
                         'provisionalUrl':provisional+'#page='+str(record['provisionalPage']),
                         'symbolPage':annual+'#page=7'}}


def _one(matches):
    if len(matches) != 1:
        raise ValueError('原页无法唯一定位货号、表头或单元格。')
    return matches[0]


def _cell(words, header, row):
    return _one([w[4] for w in words if header[0]-1 <= (w[0]+w[2])/2 <= header[2]+1
                 and abs(w[1]-row[1]) <= 2])


def extract(annual_pdf, provisional_pdf):
    """Reproduce the reviewed sample using both complete official files, their typeset rows and their hashes."""
    import fitz
    with gzip.open(ROOT/'official_catalog_index.json.gz','rt',encoding='utf-8') as stream:
        index = json.load(stream)
    result = {'edition':'2026','rows':{}}
    for alias, key, path in (('annual','tariff',annual_pdf), ('provisional','provisional',provisional_pdf)):
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        if digest != index[key]['sha256']:
            raise ValueError('官方原件与经过复核的版次摘要不同。')
        result[alias] = {'digest':digest,'url':index[key]['url']}
    with fitz.open(annual_pdf) as annual, fitz.open(provisional_pdf) as provisional:
        if '前置“△”标示' not in annual[6].get_text():
            raise ValueError('原件说明中的暂定税率符号不符。')
        for code in REVIEWED:
            entry, pp, scoped, name, mfn, temp = _one(index['provisionalRows'][code])
            if scoped:
                raise ValueError('含 EX 范围限定。')
            ap = index['goods'][code][0]
            words = annual[ap-1].get_text('words')
            number = _one([w for w in words if w[4] == code[:4]+'.'+code[4:]])
            mh = _one([w for w in words if '最惠国税率' in w[4] and '%' in w[4]])
            gh = _one([w for w in words if '普通税率' in w[4] and '%' in w[4]])
            raw, general = _cell(words,mh,number), _cell(words,gh,number)
            paired = re.fullmatch(f'({NUMBER})[△∆]({NUMBER})',raw)
            if not paired or paired.groups() != (mfn,temp) or not re.fullmatch(NUMBER,general):
                raise ValueError(f'{code} 税则符号、数字或两份原件列值不一致。')
            words = provisional[pp-1].get_text('words')
            row = _one([w for w in words if w[4]==code])
            headings = [_one([w for w in words if w[4]==label]) for label in ('最惠国税率','暂定税率')]
            if [_cell(words,h,row) for h in headings] != [mfn,temp]:
                raise ValueError(f'{code} 暂定附表列位置或税率有变。')
            same_line = [w for w in words if abs(w[1]-row[1])<=2]
            if any(w[4].casefold()=='ex' for w in same_line) or not any(w[4]==str(entry) and w[2]<row[0] for w in same_line):
                raise ValueError(f'{code} 暂定附表的范围或项号不能唯一核实。')
            result['rows'][code] = {'annualPage':ap,'provisionalPage':pp,'entry':entry,'name':name,
                                    'mfn':mfn,'temporary':temp,'general':general}
    return result


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('annual_pdf',type=Path)
    parser.add_argument('provisional_pdf',type=Path)
    parser.add_argument('--output',type=Path,help='Write a derived review pack; default checks the installed pack.')
    args = parser.parse_args()
    data = extract(args.annual_pdf,args.provisional_pdf)
    if args.output:
        args.output.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    elif data != load():
        raise SystemExit('Installed evidence differs from the two official originals.')
    print(f"Reproduced {len(data['rows'])} reviewed rows from both official originals.")
