"""Verify unambiguous, ad valorem 2026 MFN / temporary / general tariff columns.

calculate accepts the two complete verified source PDFs and the current catalogue's
missing-column rows, expressed as {eight_digit_code: one_based_annual_pdf_page}.
It returns only independently reproduced rows. It does not access the network,
database, model or the filesystem.
"""
from collections import defaultdict
from dataclasses import dataclass, field
from hashlib import sha256
import re

from tariff_annotations import NUMBER


ANNUAL_DIGEST = '76af4db0b3af966ef4f95f4ffc6b4b2e34f1a95ef47f68e7299670a18b337d57'
PROVISIONAL_DIGEST = '0600b251820fe1f2c838dc4bad38dbb261f144ecd9417b927308ca5f86f02e20'
PRINTED_CODE = re.compile(r'[0-9]{4}\.[0-9]{4}')
CODE = re.compile(r'[0-9]{8}')
CHAPTER = re.compile(r'[0-9]{2}\.[0-9]{2}')
PAIRED = re.compile(f'({NUMBER})[△∆]({NUMBER})')
SCOPE_NOTE = re.compile(r'仅限|配额内|配额外|额度内|仅适用|仅对|\[注[0-9]+\]|自20\d\d年|到20\d\d年|截至20\d\d年')
HEADERS = ('序号','EX[','税则号列','商品名称[','最惠国税率','暂定税率')


def _middle_x(word):
    return (word[0] + word[2]) / 2


def _middle_y(word):
    return (word[1] + word[3]) / 2


def _in_column(word, header):
    return header[0]-1 <= _middle_x(word) <= header[2]+1


def _lines(words):
    line = []
    for word in sorted(words, key=lambda w: (w[1], w[0])):
        if line and word[1]-line[0][1] > 2.5:
            yield line
            line = []
        line.append(word)
    if line:
        yield line


@dataclass
class AnnualRow:
    page: int
    y: float
    code: str
    paired: list = field(default_factory=list)
    general: list = field(default_factory=list)
    spans_pages: bool = False


def _annual_rows(document, candidates):
    rows = defaultdict(list)
    exclusions = set()
    active = None
    for page in document:
        words = page.get_text('words')
        labels = [w for w in words if w[4]=='税则号列']
        if len(labels)!=1:
            active = None
            continue
        code_header = labels[0]
        aligned = [w for w in words if abs(w[1]-code_header[1]) <= 3]
        mfn = [w for w in aligned if '最惠国税率' in w[4] and '%' in w[4]]
        general = [w for w in aligned if '普通税率' in w[4] and '%' in w[4]]
        if len(mfn)!=1 or len(general)!=1 or mfn[0][2]>=general[0][0]:
            active = None
            continue
        page_number = page.number+1
        body = (w for w in words if code_header[3]<w[1]<page.rect.height-69)
        for line in _lines(body):
            left = sorted((w for w in line if code_header[0]-9<=w[0]<=code_header[0]+22), key=lambda w:w[0])
            printed = ''.join(w[4].lower() for w in left)
            if printed.startswith('ex'):
                # EX lines may sit across the page break from their parent.
                attached = re.match(r'ex[：:]?([0-9]{4})\.?([0-9]{4})',printed)
                if attached:
                    exclusions.add(attached[1]+attached[2])
                if active:
                    exclusions.add(active.code)
                active = None
                continue
            numbers = [w for w in left if PRINTED_CODE.fullmatch(w[4])]
            if numbers:
                active = None
                if len(numbers)==1:
                    number=numbers[0]
                    code=number[4].replace('.','')
                    if code in candidates:
                        active=AnnualRow(page_number,_middle_y(number),code)
                        rows[code].append(active)
            elif any(CHAPTER.fullmatch(w[4]) for w in left):
                active = None
            if active:
                if active.page!=page_number:
                    active.spans_pages=True
                for word in line:
                    if _in_column(word,mfn[0]):
                        active.paired.append((word[4],_middle_y(word)))
                    elif _in_column(word,general[0]):
                        active.general.append((word[4],_middle_y(word)))
    return rows,exclusions


def _provisional_rows(document):
    rows=defaultdict(list)
    for page in document:
        words=page.get_text('words')
        columns=[[w for w in words if w[4].startswith(label)] for label in HEADERS]
        if any(len(group)!=1 for group in columns):
            raise ValueError('暂定表的表头不能唯一定位。')
        order,ex,code_head,name_head,mfn,temp=(group[0] for group in columns)
        if not order[2]<ex[0]<code_head[0]<name_head[0]<mfn[0]<temp[0]:
            raise ValueError('暂定表列顺序与原件校验规则不符。')
        # Find printed grid lines, not the first/last word near the same baseline.
        edges=sorted({round(d['rect'].y0,2) for d in page.get_drawings()
                      if d['rect'].width>450 and d['rect'].height<2})
        for anchor in words:
            if not CODE.fullmatch(anchor[4]) or abs(_middle_x(anchor)-_middle_x(code_head))>12:
                continue
            code=anchor[4]
            record={}
            rows[code].append(record)  # retain ambiguous rows, so a second row always excludes the code
            upper=[y for y in edges if y<_middle_y(anchor)]
            lower=[y for y in edges if y>_middle_y(anchor)]
            if not upper or not lower:
                continue
            top,bottom=max(upper),min(lower)
            printed=[w for w in words if top<_middle_y(w)<bottom]
            def values(header):
                return [w[4] for w in printed if _in_column(w,header)]
            ids,codes,most,temporary=map(values,(order,code_head,mfn,temp))
            if codes!=[code] or len(ids)!=1 or not re.fullmatch(r'[0-9]{1,3}',ids[0]):
                continue
            if len(most)!=1 or len(temporary)!=1 or not all(re.fullmatch(NUMBER,n) for n in most+temporary):
                continue
            if any(order[2]<_middle_x(w)<code_head[0] for w in printed):
                continue
            name_words=sorted((w for w in printed if code_head[2]<w[0] and w[2]<mfn[0]+2),
                              key=lambda w:(round(w[1]/2),w[0]))
            name=''.join(w[4] for w in name_words).strip()
            if not name or SCOPE_NOTE.search(name):
                continue
            record.update(entry=int(ids[0]),name=name,mfn=most[0],temporary=temporary[0],provisionalPage=page.number+1)
    return rows


def _as_verified(code,page,annual,provisional,excluded):
    if code in excluded or len(annual)!=1 or len(provisional)!=1 or not provisional[0]:
        return None
    row=annual[0]
    if row.page!=page or row.spans_pages or len(row.paired)!=1 or len(row.general)!=1:
        return None
    raw,y1=row.paired[0]
    ordinary,y2=row.general[0]
    parsed=PAIRED.fullmatch(raw)
    if not parsed or not re.fullmatch(NUMBER,ordinary) or max(abs(row.y-y1),abs(row.y-y2))>2.8:
        return None
    extra=provisional[0]
    if parsed.groups()!=(extra['mfn'],extra['temporary']):
        return None
    if any(not 0<=float(v)<=250 for v in (*parsed.groups(),ordinary)):
        return None
    return dict(annualPage=page, general=ordinary, **extra)


def calculate(annual_bytes: bytes, provisional_bytes: bytes, candidates: dict[str,int]) -> dict[str,dict]:
    if sha256(annual_bytes).hexdigest()!=ANNUAL_DIGEST or sha256(provisional_bytes).hexdigest()!=PROVISIONAL_DIGEST:
        raise ValueError('原件摘要与核验规则对应的官方版次不同。')
    if not isinstance(candidates,dict) or any(not isinstance(k,str) or not CODE.fullmatch(k)
            or type(v) is not int or v<1 for k,v in candidates.items()):
        raise ValueError('候选项需要八位税号和从一开始的年度 PDF 页码。')
    if not candidates:
        return {}
    import fitz
    with fitz.open(stream=annual_bytes,filetype='pdf') as annual, fitz.open(stream=provisional_bytes,filetype='pdf') as provisional:
        if '前置“△”标示' not in annual[6].get_text() or 'ex表示实施暂定税率的商品应在该税则号列范围内' not in provisional[-1].get_text():
            raise ValueError('年度税则符号或暂定表范围说明发生变化。')
        groups,excluded=_annual_rows(annual,candidates)
        interim=_provisional_rows(provisional)
    result={}
    for code,page in sorted(candidates.items()):
        row=_as_verified(code,page,groups.get(code,()),interim.get(code,()),excluded)
        if row:
            result[code]=row
    return result

