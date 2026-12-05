"""Build the edition-specific name index from the two original PDFs. Build-time dependency: PyMuPDF."""
import argparse
import gzip
import hashlib
import json
import re
from pathlib import Path
import fitz

TARIFF="https://gss.mof.gov.cn/gzdt/zhengcefabu/202512/P020251231607833453633.pdf"
PROVISIONAL="https://gss.mof.gov.cn/gzdt/zhengcefabu/202512/P020251229510521217364.pdf"
NATIONAL="https://www.ndrc.gov.cn/xxgk/zcfb/fzggwl/202312/P020231229700886191069.pdf"
FOREIGN="https://zfxxgk.ndrc.gov.cn/upload/images/202511/2025112413101161.pdf"
INDUSTRY="https://zfxxgk.ndrc.gov.cn/upload/images/20242/2024219171728.pdf"


def indexed_goods(doc):
    nodes=[]
    is_exception=False
    for number,page in enumerate(doc,1):
        words=page.get_text("words")
        header=next((w for w in words if w[4]=="税则号列"),None)
        if header is None: continue
        boundary=next((w[0] for w in words if abs(w[1]-header[1])<4 and "最惠国税率" in w[4]),None)
        if not boundary: continue
        selected=sorted((w for w in words if w[1]>header[1]+5 and header[0]-16<w[0]<boundary-6),
                        key=lambda w:w[1])
        lines=[]
        for w in selected:
            if not lines or abs(w[1]-lines[-1][0][1])>2.5: lines.append([])
            lines[-1].append(w)
        for line in lines:
            line.sort(key=lambda w:w[0])
            if any(w[0]<header[0]+20 and w[4].lower().startswith("ex") for w in line):
                is_exception=True
                continue
            code=next((w[4] for w in line if w[0]<header[0]+15 and re.fullmatch(r"(?:\d{4}\.\d{4}|\d{2}\.\d{2})",w[4])),"")
            name="".join(w[4] for w in line if w[0]>header[0]+30).strip()
            if code or name.startswith(("-","—","－")):
                is_exception=False
                nodes.append([code,name,number])
            elif not is_exception and nodes and name and number-nodes[-1][2]<=1:
                nodes[-1][1]+=name
    out={}; headings={}
    for code,name,page in nodes:
        if not name:continue
        text=name.lstrip("-－—").strip().rstrip("：:")
        depth=len(name)-len(name.lstrip("-－—"))
        if re.fullmatch(r"\d{2}\.\d{2}",code):
            headings={0:text}
        elif not code:
            if depth:
                headings={i:v for i,v in headings.items() if i<depth}
                headings[depth]=text
        elif re.fullmatch(r"\d{4}\.\d{4}",code):
            headings={i:v for i,v in headings.items() if i<depth or i==0}
            parts=[*headings.values(),text]
            out.setdefault(code.replace(".",""),[page,list(dict.fromkeys(x for x in parts if x))])
    return out


def indexed_projects(doc):
    projects=[];sector="";started=False
    for page_number,page in enumerate(doc,1):
        for raw in page.get_text().splitlines():
            line=re.sub(r"\s+","",raw)
            if line=="二、海南自由贸易港新增鼓励类产业":started=True
            if not started or not line or "国家发展和改革委员会" in line or re.fullmatch(r"-\d+-",line): continue
            if line.startswith("二、"):continue
            sub=re.match(r"^（[一二三四五六七八九十]+）(.+)$",line)
            if sub:sector=sub[1];continue
            item=re.match(r"^(\d+)[．.、](.+)$",line)
            if item:projects.append([int(item[1]),sector,item[2],page_number])
            elif projects:projects[-1][2]+=line
    return projects


def indexed_foreign(doc):
    rows=[];scope=""
    for number,page in enumerate(doc,1):
        for raw in page.get_text().splitlines():
            line=re.sub(r"\s+","",raw)
            if line=="全国鼓励外商投资产业目录":scope="全国";continue
            if line=="中西部等地区外商投资优势产业目录":scope="";continue
            if line=="海南省":scope="海南省";continue
            if scope=="海南省" and re.fullmatch("[\u3400-\u9fff]{2,8}(市|省|自治区)",line):return rows
            if not scope or not line or "国家发展和改革委员会" in line or re.fullmatch(r"-\d+-",line):continue
            if re.match("^(?:（[一二三四五六七八九十]+）|[一二三四五六七八九十]+、)",line):continue
            m=re.match(r"^(\d+)[．.、](.+)$",line)
            if m and int(m[1])==(rows[-1][0]+1 if rows and rows[-1][1]==scope else 1):rows.append([int(m[1]),scope,m[2],number])
            elif rows and rows[-1][1]==scope:rows[-1][2]+=line
    return rows


def provisional_index(path):
    """Retain EX scopes and compound duties verbatim, along with the original row and page."""
    rows = {}
    numbers = []
    with fitz.open(path) as book:
        for page in book:
            for table in page.find_tables().tables:
                for cells in table.extract():
                    if not cells or not (cells[0] or "").isdigit():
                        continue
                    number, ex, code, scope, mfn, rate = (cell.replace("\n", "").strip() for cell in cells)
                    if not re.fullmatch(r"\d{8}", code) or ex.lower() not in ("", "ex") or not all((scope, mfn, rate)):
                        raise ValueError(f"Unrecognized provisional tariff on page {page.number+1}, row {number}")
                    numbers.append(int(number))
                    rows.setdefault(code, []).append([int(number), page.number+1, bool(ex), scope, mfn, rate])
    if numbers != list(range(1, 936)):
        raise ValueError("The 2026 Annex 1 must contain all 935 rows in order")
    return {"provisional": {"url": PROVISIONAL, "size": path.stat().st_size,
                            "sha256": hashlib.sha256(path.read_bytes()).hexdigest()},
            "provisionalRows": rows}


def national_index(path):
    """Keep each numbered project, section and the original pages of its text."""
    rows=[]
    section=kind=""
    segments=None
    with fitz.open(path) as doc:
        for page in doc:
            lines=[line.strip() for line in page.get_text().splitlines()]
            number=page.number+1
            if lines[:1]==[str(number)]:lines=lines[1:]
            if "第三类" in lines[:2] and "淘汰类" in lines[:3]:break
            for marker, heading, label in (("第一类","鼓励类","encouraged"),("第二类","限制类","restricted")):
                if marker in lines[:2] and heading in lines[:3]:
                    kind=label;section="";segments=None
            if not kind:continue
            for line in lines:
                if re.fullmatch(r"[一二三四五六七八九十]+、.{1,40}",line):
                    section=line;segments=None;continue
                if not section:continue
                item=re.match(r"^(\d+)．(.+)",line)
                if item:
                    segments=[];rows.append([kind,section,int(item[1]),segments]);line=item[2]
                if segments is not None:
                    if not segments or segments[-1][0]!=number:segments.append([number,""])
                    segments[-1][1]+=line
    if [sum(row[0]==kind for row in rows) for kind in ("encouraged","restricted")]!=[352,231]:
        raise ValueError("National directory entries do not match the 2024 edition")
    return {"national":{"url":NATIONAL,"size":path.stat().st_size,"sha256":hashlib.sha256(path.read_bytes()).hexdigest()},
            "nationalProjects":rows}


def build(tariff,industry,foreign,target,provisional,national):
    def meta(path,url):
        return dict(url=url,size=path.stat().st_size,sha256=hashlib.sha256(path.read_bytes()).hexdigest())
    with fitz.open(tariff) as doc:goods=indexed_goods(doc)
    with fitz.open(industry) as doc:projects=indexed_projects(doc)
    assert len(goods)>8500 and len(projects)>150 and [x[0] for x in projects]==list(range(1,len(projects)+1))
    assert "未去内壳" in goods["08011200"][1][-1] and "饮料" in projects[46][2]
    with fitz.open(foreign) as doc:foreign_rows=indexed_foreign(doc)
    assert [row[0] for row in foreign_rows if row[1]=="全国"]==list(range(1,620))
    assert [row[0] for row in foreign_rows if row[1]=="海南省"]==list(range(1,103))
    assert any(row[0]==5 and row[1]=="海南省" and "椰子" in row[2] for row in foreign_rows)
    data=dict(foreign=meta(foreign,FOREIGN),foreignProjects=foreign_rows,edition=2026,tariff=meta(tariff,TARIFF),industry=meta(industry,INDUSTRY),goods=goods,projects=projects)
    data.update(provisional_index(provisional))
    data.update(national_index(national))
    with target.open("wb") as f,gzip.GzipFile(filename="",mode="wb",fileobj=f,mtime=0) as z:
        z.write(json.dumps(data,ensure_ascii=False,separators=(",",":")).encode("utf-8"))
    print(len(goods),"commodity names;",len(projects),"industry entries;",target.stat().st_size,"compressed bytes")


if __name__=="__main__":
    cli=argparse.ArgumentParser(description=__doc__)
    for name in ("tariff","industry","foreign","target"):cli.add_argument(name,type=Path)
    cli.add_argument("--provisional",type=Path,required=True,help="2026年关税调整方案附1完整PDF")
    cli.add_argument("--national",type=Path,required=True,help="产业结构调整指导目录（2024年本）完整PDF")
    args=cli.parse_args();build(args.tariff,args.industry,args.foreign,args.target,args.provisional,args.national)

