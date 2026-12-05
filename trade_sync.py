"""Refresh versioned public trade datasets. A failed or incomplete download never replaces a usable edition."""
import argparse
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import time
from http.client import IncompleteRead
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from local_runtime import windows_state
from trade_store import SCHEMA, database, install_revision, record_check, search

HERE=Path(__file__).resolve().parent
EXTERNAL_LIBS=windows_state('trade-parser-lib-1.26.5') if os.name=='nt' else Path('/opt/hainan-trade/trade-libs')
if EXTERNAL_LIBS.is_dir():
    sys.path.insert(0,str(EXTERNAL_LIBS))
import trade_licences
import trade_notices

LOCK=513005013
BASE={
    'tariff':('税则品名及表列税率','both','2026'),
    'provisional':('进口暂定税率','import','2026'),
    'industry':('海南鼓励类产业项目','both','2024'),
    'foreign':('鼓励外商投资产业目录','both','2025'),
    'national':('产业结构调整目录 · 鼓励类和限制类','both','2024'),
}
PORTALS={'tariff-notices':('关税司公告线索','https://gss.mof.gov.cn/gzdt/zhengcefabu/'),
         'licence-notices':('许可证局公告线索','https://xkzj.mofcom.gov.cn/tzgg/index.html')}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def public_host(url):
    u=urlsplit(url)
    if (u.scheme!='https' or not u.hostname or u.username or u.password or u.port not in (None,443) or
            not any(u.hostname==h or u.hostname.endswith('.'+h) for h in ('mof.gov.cn','mofcom.gov.cn','ndrc.gov.cn'))):
        raise ValueError('资料链接不在已登记官方来源范围内')
    return url


class OfficialRedirect(HTTPRedirectHandler):
    def redirect_request(self,req,fp,code,msg,headers,newurl):
        return super().redirect_request(req,fp,code,msg,headers,public_host(newurl))


def fetch_once(url):
    path=urlsplit(public_host(url)).path
    limit=96*1024*1024 if url.startswith('https://gss.mof.gov.cn/') and path.endswith('.pdf') else 16*1024*1024
    req=Request(url,headers={'User-Agent':'HainanTradeDesk public catalogue monitor/1.18.6'})
    opener=build_opener(OfficialRedirect())
    with opener.open(req,timeout=18) as response:
        declared = response.headers.get('Content-Length')
        chunks=bytearray()
        for chunk in iter(lambda:response.read(256*1024),b''):
            chunks.extend(chunk)
            if len(chunks)>limit:
                raise ValueError('官方资料超出预期体积')
    if declared and declared.isascii() and declared.isdigit() and int(declared)!=len(chunks):
        raise IncompleteRead(b'',max(0,int(declared)-len(chunks)))
    if not chunks:
        raise ValueError('官方来源返回空响应')
    # Some official download gateways stream PDFs under extensionless URLs.
    # A truncated, otherwise valid prefix must not be recorded as a new policy edition.
    if chunks.startswith(b'%PDF-') and not chunks[-8192:].rstrip().endswith(b'%%EOF'):
        raise IncompleteRead(b'')
    return bytes(chunks)


def fetch(url):
    for attempt in range(3):
        try:
            return fetch_once(url)
        except HTTPError as exc:
            if exc.code not in (502,503,504) or attempt==2:
                raise
        except (TimeoutError,URLError,IncompleteRead,ConnectionError):
            if attempt==2:
                raise
        time.sleep(1+attempt)


def rate_text(value):
    return value+'%' if re.fullmatch(r'\d+(?:\.\d+)?',value) else value


def seed_rows(source, data, rates):
    if source=='tariff':
        for code,(page,names) in data['goods'].items():
            rate=rates.get(code)
            extra='税率列须查原页。'
            if rate and rate[2]==page:
                extra=f'税则表列最惠国税率 {rate[0]}%，普通税率 {rate[1]}%。'
            yield dict(key=code,code=code,title=' › '.join(names),page=page,
                       detail=extra+' 实际申报另核原产地、协定、暂定税率及加征等措施。')
    elif source=='provisional':
        for code,items in data['provisionalRows'].items():
            for n,page,ex,name,mfn,rate in items:
                yield dict(key=str(n),code=code,title=name,page=page,
                           detail=('EX 仅限所列产品。' if ex else '')+
                           f'附表第 {n} 项，表列最惠国税率 {rate_text(mfn)}，进口暂定税率 {rate_text(rate)}。须核具体货物范围和业务日期。')
    elif source in ('industry','foreign'):
        for n,sector,title,page in data['projects' if source=='industry' else 'foreignProjects']:
            yield dict(key=sector+'-'+str(n),title=title,page=page,
                       detail=f'{sector} · 第 {n} 项。须核实际生产活动、主体与项目条件。')
    elif source=='national':
        for kind,sector,num,segments in data['nationalProjects']:
            title=''.join(text for _,text in segments)
            label={'encouraged':'鼓励类','restricted':'限制类'}[kind]
            yield dict(key=f'{kind}/{sector}/{num}',title=title,page=segments[0][0],
                       detail=f'{label} · {sector} 第 {num} 项。平台此索引收录鼓励类及限制类，淘汰类另查原件。')


def remember_attachment(cur,key,sha,content):
    cur.execute("""INSERT INTO trade_attachment(source,digest,body) VALUES(%s,%s,%s)
                   ON CONFLICT DO NOTHING""",(key,sha,content))


def seed(conn,data):
    with gzip.open(HERE/'trade_sources'/'tariff-rates-2026.json.gz','rt',encoding='utf-8') as f:
        rates=json.load(f)
    if rates['sourceSha256']!=data['tariff']['sha256']:
        raise ValueError('税率与税则品名来源版本不匹配')
    with conn,conn.cursor() as cur:
        cur.execute(SCHEMA)
        cur.execute("""CREATE TABLE IF NOT EXISTS trade_attachment(
          source text NOT NULL,digest text NOT NULL,body bytea NOT NULL,PRIMARY KEY(source,digest),
          FOREIGN KEY(source,digest) REFERENCES trade_revision(source,digest))""")
        cur.execute("SELECT key FROM trade_source WHERE active_digest IS NOT NULL")
        active={r[0] for r in cur}
        for key,(label,direction,edition) in BASE.items():
            if key not in active:
                meta=data[key]
                install_revision(cur,key,label,direction,meta['sha256'],edition,meta['url'],
                                 list(seed_rows(key,data,rates['rates'])),verified=False)
        for direction,meta in trade_licences.LICENCES.items():
            key='licence-'+direction
            if key in active:
                continue
            content=(HERE/'trade_sources'/meta['filename']).read_bytes()
            if digest(content)!=meta['sha256']:
                raise ValueError('许可原件哈希与登记值不符')
            rows=trade_licences.parse_licence(content,direction)
            install_revision(cur,key,meta['title'],direction,meta['sha256'],str(meta['year']),meta['publication_url'],rows,verified=False)
            remember_attachment(cur,key,meta['sha256'],content)
        for key,(label,_) in PORTALS.items():
            cur.execute("""INSERT INTO trade_source(key,label,direction) VALUES(%s,%s,'both') ON CONFLICT DO NOTHING""",(key,label))


def check_one(conn,key,data,fetcher,verified_pdfs=None):
    with conn.cursor() as cur:
        if key in BASE:
            meta=data[key]
            raw=fetcher(meta['url'])
            if not (raw.startswith(b'%PDF-') and b'%%EOF' in raw[-4096:]):
                raise ValueError('官方资料未返回完整 PDF')
            sha=digest(raw)
            matches=sha==meta['sha256'] and len(raw)==meta['size']
            record_check(cur,key,'verified' if matches else 'changed',sha,'已按 SHA-256 核对原件' if matches else '原件变化，待重新建索引与核查')
            if matches and verified_pdfs is not None and key in ('tariff','provisional'):
                verified_pdfs[key]=raw
            return 'verified' if matches else 'changed'
        if key in PORTALS:
            label,url=PORTALS[key]
            rows=(trade_notices.read_notices if key=='tariff-notices' else trade_notices.read_licence_notices)(fetcher)
            if not rows:
                raise ValueError('官方列表本次无可验证公告')
            sha=digest(json.dumps(rows,sort_keys=True,ensure_ascii=False,separators=(',',':')).encode())
            install_revision(cur,key,label,'both',sha,'官网公告',url,rows,verified=True)
            return 'verified'
        direction=key.removeprefix('licence-')
        meta=trade_licences.read_licence(direction,fetcher)
        sha=meta['sha256']
        cur.execute("SELECT active_digest,pinned FROM trade_source WHERE key=%s",(key,))
        active,pinned=cur.fetchone()
        if active==sha:
            record_check(cur,key,'pinned' if pinned else 'verified',sha,'已按官网公告重新发现附件并核对 SHA-256')
            return 'verified'
        try:
            rows=trade_licences.parse_licence(meta['pdf'],direction)
        except (ValueError,RuntimeError):
            record_check(cur,key,'changed',sha,'官方附件变化，解析未通过，保留已知完整版本')
            return 'changed'
        install_revision(cur,key,meta['title'],direction,sha,str(meta['year']),meta['publication_url'],rows,verified=True)
        remember_attachment(cur,key,sha,meta['pdf'])
    return 'verified'


def sync(offline=False, selected=None, fetcher=fetch, *, verified_pdfs=None):
    if verified_pdfs is not None:
        verified_pdfs.clear()
    with gzip.open(HERE/'official_catalog_index.json.gz','rt',encoding='utf-8') as f:
        data=json.load(f)
    keys=list(BASE)+['licence-import','licence-export']+list(PORTALS)
    if selected and selected not in keys:
        raise ValueError('未知数据来源')
    with database('write') as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT pg_try_advisory_lock(%s)",(LOCK,))
            if not cur.fetchone()[0]:
                return {'skipped':'另一官方资料更新任务正在运行'}
        # Hold the session lock across commits, so each source can succeed independently.
        seed(conn,data)
        summary={}
        for key in ([] if offline else ([selected] if selected else keys)):
            try:
                with conn:
                    summary[key]=check_one(conn,key,data,fetcher,verified_pdfs)
            except Exception as exc:
                with conn,conn.cursor() as cur:
                    record_check(cur,key,'failed',None,'更新失败，保留存档。'+type(exc).__name__)
                summary[key]='failed'
        return summary


def pin(source,digest_value):
    with database('write') as conn,conn.cursor() as cur:
        cur.execute("SELECT pg_advisory_xact_lock(%s)",(LOCK,))
        if digest_value=='resume':
            cur.execute("UPDATE trade_source SET pinned=false,state='snapshot' WHERE key=%s",(source,))
            if not cur.rowcount:raise ValueError('来源不存在')
            record_check(cur,source,'snapshot',None,'已解除锁定，下一次核对后发布可用版本')
        else:
            cur.execute("SELECT 1 FROM trade_revision WHERE source=%s AND digest=%s",(source,digest_value))
            if not cur.fetchone():raise ValueError('历史版本不存在')
            cur.execute("UPDATE trade_source SET active_digest=%s,pinned=true WHERE key=%s",(digest_value,source))
            record_check(cur,source,'pinned',digest_value,'管理员恢复指定版本')


def compare_cloud():
    """Compare published versions after local refresh. Keep independent clocks and archive failures."""
    local = search('')['catalog']
    official_site = 'https://indusmind.ai/hainan-trade/api/trade/search'
    status, message = 'matched', '所有来源的发布指纹及记录数一致'
    try:
        req = Request(official_site, headers={'Accept':'application/json'})
        with build_opener().open(req,timeout=15) as response:
            if response.geturl()!=official_site:
                raise ValueError('非预期的网站地址')
            cloud = json.loads(response.read(128*1024))['catalog']
        def signatures(catalog):
            if catalog['backend']!='PostgreSQL' or not catalog['sources']:
                raise ValueError('未收到资料库清单')
            return {s['id']:(s['edition'],s['digest'],s['rows']) for s in catalog['sources']}
        left,right=signatures(local),signatures(cloud)
        difference=sorted(key for key in left.keys()|right.keys() if left.get(key)!=right.get(key))
        if difference:
            status,message='different','资料版本不同：'+', '.join(difference)
    except (OSError,ValueError,KeyError,TypeError) as exc:
        status,message='unavailable','云端核对未完成。'+type(exc).__name__
    with database('write') as conn, conn.cursor() as cur:
        cur.execute("INSERT INTO trade_check(source,status,message) VALUES('cloud-parity',%s,%s)",(status,message))
    return status


if __name__=='__main__':
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--compare-cloud',action='store_true',help='同步后核对本机和线上发布的资料版本')
    modes=cli.add_mutually_exclusive_group()
    modes.add_argument('--seed-only',action='store_true')
    modes.add_argument('--source')
    modes.add_argument('--pin',nargs=2,metavar=('SOURCE','DIGEST_OR_RESUME'))
    args=cli.parse_args()
    if args.pin:
        pin(*args.pin)
    else:
        result=sync(args.seed_only,args.source)
        if args.compare_cloud:
            result['cloud-parity']=compare_cloud()
        print(json.dumps(result,ensure_ascii=True))
        if any(state in ('failed','changed','different','unavailable') for state in result.values()):
            sys.exit(2)
