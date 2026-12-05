"""Refresh the preview's scoped public notices from whitelisted official documents."""
from concurrent.futures import ThreadPoolExecutor, as_completed
import gzip
import hashlib
import ipaddress
from pathlib import Path
import re
import sys
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

# bs4, PyMuPDF (fitz) and psycopg2 are imported where they are used, so the parsers stay testable without them.

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from supplier_registry import compact
from trade_store import database

HN = "https://dofcom.hainan.gov.cn/dofcom/0400/"
SUPPLIERS = {
    HN+"202512/c87ca8f4560f4c0cb5be3be9822878fb.shtml": ("2025-12-24",5),
    HN+"202601/cbad3f8f5f9244b0954900d87c5120f6.shtml": ("2026-01-07",6),
    HN+"202611/dbb1cc3bc0fb42d7a00ef8b874c7c462.shtml": ("2026-11-12",4),
}
PILOT = HN+"202511/b117436d52324a57a5d3b21a71ec8836/files/3104ce2104a947e99c37ee825456df74.pdf"
PDFS = {
    PILOT: ("第一批加工增值试点转备案企业名单（2025年11月17日附件）","2025-11-17","第一批加工增值试点转备案企业名单","attachment"),
    "https://www.mofcom.gov.cn/cms_files/filemanager/1260133449/attach/20255/ff3a2a230348488b89f224b1059af9e7.pdf":
        ("海南自由贸易港禁止、限制进出口货物、物品清单（商务部2025年第43号附件）","2025-07-23","对部分货物进口执行的例外措施","attachment"),
    "https://picpolicy.mofcom.gov.cn/file/20190318/21901552895227616.pdf":
        ("禁止进口的旧机电产品目录（商务部、海关总署2018年第106号附件）","2018-12-29","显像管玻壳","attachment"),
    "https://www.tid.gov.hk/en/tradecircular/files/2023/ci2023400a.pdf":
        ("禁止进口货物目录第八批及禁止出口货物目录第七批（2023年第21号，香港工贸署转载）","2023-06-06","西布曲明","reprint"),
    "https://www.tid.gov.hk/en/tradecircular/files/2024/ci202415a.pdf":
        ("禁止进口货物目录第九批及禁止出口货物目录第八批（2023年第63号，香港工贸署转载）","2023-12-29","十溴二苯醚","reprint"),
}

SCHEMA = """
CREATE TABLE IF NOT EXISTS hn_notice_publication(
    source_url text NOT NULL, digest text NOT NULL, published date NOT NULL,
    scope text NOT NULL, html bytea, archive_pdf text REFERENCES policy_library_document(digest),
    fetched_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (source_url,digest),
    CHECK ((html IS NULL) <> (archive_pdf IS NULL)));
CREATE TABLE IF NOT EXISTS hn_notice_current(
    source_url text PRIMARY KEY, digest text NOT NULL,
    FOREIGN KEY (source_url,digest) REFERENCES hn_notice_publication);
CREATE TABLE IF NOT EXISTS hn_notice_member(
    source_url text NOT NULL, digest text NOT NULL, company text NOT NULL, company_key text NOT NULL,
    credit_code text NOT NULL, goods text NOT NULL, goods_key text NOT NULL, effective date, page int,
    PRIMARY KEY (source_url,digest,company_key,goods_key),
    FOREIGN KEY (source_url,digest) REFERENCES hn_notice_publication);
CREATE INDEX IF NOT EXISTS hn_notice_member_company ON hn_notice_member(company_key);
CREATE INDEX IF NOT EXISTS hn_notice_member_code ON hn_notice_member(credit_code);
"""


def read_official(url):
    req = Request(url,headers={"User-Agent":"Mozilla/5.0 HainanTrade-Public-Archive"})
    with urlopen(req,timeout=15) as response:
        if urlsplit(response.url).hostname != urlsplit(url).hostname:
            raise ValueError("来源主机发生变化")
        data=response.read(8_000_001)
    if len(data)>8_000_000:
        raise ValueError("原件超出预期大小")
    return gzip.decompress(data) if data.startswith(b"\x1f\x8b") else data


def supplier_rows(data, pubdate, companies):
    from bs4 import BeautifulSoup
    soup=BeautifulSoup(data.decode("utf-8"),"html.parser")
    stamp=soup.select_one('meta[name="PubDate"]')
    if not stamp or not soup.title or stamp.get("content","")[:10]!=pubdate or "拟" in soup.title.get_text():
        raise ValueError("公告发布日期或状态不符")
    tables=[tab for tab in soup.select("table") if "统一社会信用代码" in compact(tab.get_text())]
    if len(tables)!=1:
        raise ValueError("无法唯一定位公示表格")
    lines=tables[0].find_all("tr")
    header=[compact(x.get_text()) for x in lines[0].find_all(["td","th"])]
    if header[:5]!=["序号","单位名称","统一社会信用代码","货物","所在市县"] or header[5:] not in (["生效日期"],["发布日期"]):
        raise ValueError("公示表列发生变化")
    # Span carries are indexed by column. An isolated goods cell on a later row
    # must belong to the company whose cells actually span into that row.
    carry={}
    rows=[]
    for tr in lines[1:]:
        expanded={}
        for col,(value,remaining) in tuple(carry.items()):
            expanded[col]=value
            if remaining==1:
                del carry[col]
            else:
                carry[col]=(value,remaining-1)
        for cell in tr.find_all(["td","th"],recursive=False):
            col=next((i for i in range(6) if i not in expanded),None)
            value="".join(cell.get_text().split())
            if col is None or int(cell.get("colspan","1"))!=1:
                raise ValueError("公示表格单元格错位")
            expanded[col]=value
            span=int(cell.get("rowspan","1"))
            if span>1:
                carry[col]=(value,span-1)
        if len(expanded)!=6:
            raise ValueError("公示表格缺列")
        idx,company,credit,goods,_,day=[expanded[i] for i in range(6)]
        matched=re.fullmatch(r"(?:本次新增[，,])?(\d{4})年(\d{1,2})月(\d{1,2})日",day)
        if not idx.isdigit() or not re.fullmatch("[0-9A-Z]{18}",credit) or not matched or not goods or not company:
            raise ValueError("企业、货物或日期需要人工核对")
        y,m,d=matched.groups()
        effective=f"{y}-{int(m):02}-{int(d):02}" if header[5]=="生效日期" else None
        for product in goods.split("、"):
            rows.append((company,compact(company),credit,product,compact(product),effective,None))
    if carry or len({r[2] for r in rows})!=companies:
        raise ValueError("名录的企业数量与已核对版本不同")
    return rows


def pilot_rows(doc):
    lines=[x.strip() for x in doc[0].get_text().splitlines()]
    lines=lines[lines.index("企业名称")+1:]
    rows=[]
    for expected in range(1,26):
        if not lines or lines.pop(0)!=str(expected):
            raise ValueError("首批企业序号发生变化")
        if lines and re.search(r"[（(][0-9]+\s*家[)）]",lines[0]):
            lines.pop(0)
        name=lines.pop(0)
        if not name.endswith("公司"):
            raise ValueError("首批企业表格需要复核")
        rows.append((name,compact(name),"","","",None,1))
    if any(re.fullmatch(r"\d+",x) or x.endswith("公司") for x in lines):
        raise ValueError("首批企业表格存在其他条目")
    return rows


def parse_notice(url):
    data=read_official(url)
    digest=hashlib.sha256(data).hexdigest()
    if url in SUPPLIERS:
        day,count=SUPPLIERS[url]
        return url,digest,day,"supplier",data,None,[],supplier_rows(data,day,count)
    title,day,marker,kind=PDFS[url]
    if not data.startswith(b"%PDF-"):
        raise ValueError("下载内容不是 PDF")
    import fitz
    with fitz.open(stream=data,filetype="pdf") as doc:
        pages=[]
        for p in doc:
            text=p.get_text("text",sort=True).replace("\x00","")
            pages.append((p.number+1,text,compact(text)))
        if not pages or not any(compact(marker) in p[2] for p in pages):
            raise ValueError("PDF正文与公告内容不符")
        members=pilot_rows(doc) if url==PILOT else []
    return url,digest,day,"filing" if members else "restriction",data,(title+".pdf",kind),pages,members


def save_notice(cur,entry):
    from psycopg2.extras import execute_values
    url,digest,published,scope,data,pdf,pages,rows=entry
    if pdf:
        title,kind=pdf
        cur.execute("""INSERT INTO policy_library_document(digest,filename,kind,pdf,page_count,byte_count)
            VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING digest""",
            (digest,title,kind,data,len(pages),len(data)))
        if cur.fetchone():
            execute_values(cur,"INSERT INTO policy_library_page(digest,page,body,search_text) VALUES %s",
                           [(digest,*r) for r in pages])
        cur.execute("""INSERT INTO policy_library_origin(digest,url,method) VALUES (%s,%s,'official_download')
            ON CONFLICT DO NOTHING""",(digest,url))
        cur.execute("""INSERT INTO policy_library_current(filename,digest) VALUES (%s,%s)
            ON CONFLICT(filename) DO UPDATE SET digest=excluded.digest
            WHERE policy_library_current.digest IS DISTINCT FROM excluded.digest""",(title,digest))
    cur.execute("""INSERT INTO hn_notice_publication(source_url,digest,published,scope,html,archive_pdf)
        VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING""",
        (url,digest,published,scope,None if pdf else data,digest if pdf else None))
    if rows:
        execute_values(cur,"""INSERT INTO hn_notice_member(source_url,digest,company,company_key,credit_code,
            goods,goods_key,effective,page) VALUES %s ON CONFLICT DO NOTHING""",
            [(url,digest,*r) for r in rows])
    cur.execute("""INSERT INTO hn_notice_current(source_url,digest) VALUES (%s,%s)
        ON CONFLICT(source_url) DO UPDATE SET digest=excluded.digest
        WHERE hn_notice_current.digest IS DISTINCT FROM excluded.digest""",(url,digest))


def main():
    failed=[]
    sources=list(SUPPLIERS)+list(PDFS)
    with database("write") as conn, conn.cursor() as cur:
        cur.execute("SELECT current_database(),host(inet_server_addr())")
        db,host=cur.fetchone()
        if db!="hainan_trade_catalog" or not ipaddress.ip_address(host).is_loopback:
            raise RuntimeError("需要连接本机政策库")
        cur.execute("SELECT pg_advisory_xact_lock(hashtext('hainan-public-lists'))")
        cur.execute(SCHEMA)
        with ThreadPoolExecutor(max_workers=3) as pool:
            jobs={pool.submit(parse_notice,url):url for url in sources}
            for job in as_completed(jobs):
                try:
                    entry=job.result()
                except (OSError,RuntimeError,ValueError) as exc:
                    failed.append(jobs[job])
                    print("待核对",jobs[job],str(exc))
                    continue
                save_notice(cur,entry)
                print(entry[2],entry[3],entry[1],"页",len(entry[6]),"名录行",len(entry[7]))
    return int(bool(failed))


if __name__=="__main__":
    sys.exit(main())
