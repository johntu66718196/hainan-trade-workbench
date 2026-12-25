"""Read dated public supplier/product notices separately from factory filing notices."""
from datetime import date
from functools import lru_cache
import json
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
import unicodedata

from policy_library_query import local_request
from trade_store import CatalogUnavailable, database


def compact(text):
    return "".join(unicodedata.normalize("NFKC", text).casefold().split())


def lookup(supplier, goods="", *, filing=False, as_of=None):
    if len(supplier) > 100 or len(goods) > 100:
        raise ValueError("企业和货物名称各限 100 字。")
    day = date.fromisoformat(as_of) if as_of else date.today()
    response = {
        "ok": True, "status": "need_input", "records": [],
        "coverage": "本地已收录的公开批次",
        "message": "请填写实际生产企业的全称。" if filing else "请填写供应商全称或统一社会信用代码，以及实际采购的货物。",
    }
    who, what = compact(supplier), compact(goods)
    if not who or (not filing and not what):
        return response
    scope = "filing" if filing else "supplier"
    try:
        with database() as db, db.cursor() as cur:
            cur.execute("SELECT to_regclass('public.hn_notice_member') IS NOT NULL")
            if not cur.fetchone()[0]:
                raise CatalogUnavailable()
            cur.execute("""SELECT DISTINCT n.published FROM hn_notice_publication n
                JOIN hn_notice_current c USING(source_url,digest)
                WHERE n.scope=%s AND n.published<=%s ORDER BY n.published""", (scope,day))
            dates = [r[0].isoformat() for r in cur]
            if not dates:
                response.update(status="unknown",message="这个日期以前，本地还没有收录可核对的该类公告。")
                return response
            response["coverage"] = "已收录的公开批次：" + "、".join(dates)
            cur.execute("""SELECT DISTINCT ON (r.credit_code,r.company_key,r.goods_key)
                    r.company,r.credit_code,r.goods,r.goods_key,n.published,r.effective,n.source_url,
                    n.archive_pdf,r.page
                FROM hn_notice_member r JOIN hn_notice_publication n USING(source_url,digest)
                JOIN hn_notice_current c USING(source_url,digest)
                WHERE n.scope=%s AND n.published<=%s AND (r.effective IS NULL OR r.effective<=%s)
                  AND (r.company_key=%s OR (r.credit_code<>'' AND lower(r.credit_code)=%s))
                ORDER BY r.credit_code,r.company_key,r.goods_key,n.published DESC""",
                (scope, day, day, who, who))
            rows = cur.fetchall()
    except CatalogUnavailable:
        response.update(ok=False,status="unavailable",message="暂时连不上名录，可以保留这笔测算，稍后再核对。")
        return response
    if not rows:
        response.update(status="unknown",message="在已收录的批次里还没找到这个全称。可以继续试算，稍后用备案或认定材料核对。")
        return response
    if not filing and len({row[1] for row in rows}) > 1:
        response.update(status="need_input",message="有同名供应商，请用采购单上的统一社会信用代码核对具体企业。")
        return response
    exact = rows if filing else [row for row in rows if row[3] == what]
    for company, credit, item, _, published, effective, url, pdf, page in (exact or rows):
        rec = {"company":company,"published":published.isoformat(),"sourceUrl":url,"page":page}
        if pdf:
            rec["archiveUrl"] = f"/api/policies/library/{pdf}.pdf#page={page or 1}"
        if not filing:
            rec.update(supplier=company,creditCode=credit,goods=item,effective=effective.isoformat() if effective else None)
        response["records"].append(rec)
    if filing:
        response.update(status="matched",message="在这批转备案公告里查到了同名企业。请用当前备案凭证核对本单的生产主体和备案情况。")
    elif exact:
        response.update(status="matched",message="这家供应商和这项货物在同一份名录中。请再核对这批货的认定信息和采购凭证。")
    else:
        response.update(status="goods_mismatch",message="查到了这家供应商，公告列的是其他货物。请按采购单上的具体品名再核对。")
    return response


@lru_cache(maxsize=1)
def _public_batches():
    return json.loads(Path(__file__).with_name("public-company-notices.json").read_text("utf-8"))


def _serve(handler, filing):
    if not urlsplit(handler.path).query:
        scope = "filing" if filing else "supplier"
        try:
            import policy_match_sync
            feed = policy_match_sync.read(handler.app.store.path.parent.resolve())
            batches = feed["updates"].get("companies", _public_batches())[scope]
        except (OSError, ValueError, KeyError):
            handler.fail(503, "公开名录暂时无法读取。")
            return
        result = lookup("", filing=filing)
        result.update(batches=batches, scope=scope)
        handler.json(200, result)
        return
    if not local_request(handler):
        handler.fail(404, "没有这项资源")
        return
    try:
        params = parse_qs(urlsplit(handler.path).query, keep_blank_values=True, max_num_fields=3)
        named = "company" if filing else "supplier"
        allowed = {named,"date"} if filing else {named,"goods","date"}
        if set(params)-allowed or any(len(v)!=1 for v in params.values()):
            raise ValueError("查询参数无效。")
        result=lookup(params.get(named,[""])[0],params.get("goods",[""])[0],
                      filing=filing,as_of=params.get("date",[""])[0])
    except ValueError:
        handler.fail(400,"请核对输入的企业、货物名称和业务日期。")
        return
    handler.json(200 if result["ok"] else 503,result)


def serve(handler):
    _serve(handler,False)


def serve_filing(handler):
    _serve(handler,True)
