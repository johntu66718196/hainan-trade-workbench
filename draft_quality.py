"""Present exact producer/product sample rows; never write them into the order's tax conditions."""
import re
import unicodedata
from draft_guidance import reference
from draft_medical import beijing_time
from medical_registry import normalized
from quality_tool import RESULTS, source_fields, verified_row


def lookup(company, product):
    import quality_store
    return quality_store.lookup(company, product)


def present(value):
    return bool(value and not re.fullmatch(r"[\s/／—–\-]+|无|未标注|未注明|不详",value))


def requested_spec(fields, known):
    """A separately typed specification takes precedence over a model in the original story."""
    explicit = (fields.get("spec") or "").split("；")[0].strip()
    if explicit.startswith(("进口料件：","原产地线索：","岛内工序：")):
        explicit = ""
    if explicit and any(normalized(explicit) == normalized(value) for value in known if present(value)):
        return explicit
    text = unicodedata.normalize("NFKC", explicit or fields.get("scenario") or "")
    clauses = re.split(r"[,。;!?\n]", text)
    mark = r"(?:规格型号|产品规格|型号|机型|规格|尺码)"
    tokens = []
    for clause in clauses:
        if not re.search(mark,clause) and not explicit:
            continue
        if re.search(r"历史|以往|上一|上次|原先|以前|不是|并非|不选|不确定|可能|待定|未定|或|还是|二选一|另有|料件|零件|原料",clause):
            return ""
        if clause.count("、") or re.search(r"[~～至到]\s*\d",clause):
            return ""
        match = re.fullmatch(r"\s*(?:本批|本票|本单|本次|成品|产品|指定的?|采用的?)?\s*"+mark+r"\s*(?:为|是|[:：])?\s*([^,;!?]{1,100}?)\s*",clause)
        if match:
            value=match[1].strip()
            if not value or re.search(mark+r"|不清楚|不知道|未确定|待确认|未知",value):
                return ""
            if (not any(normalized(value)==normalized(m) for m in known) and
                    not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._/×xX*\-]{0,48}", value)):
                return ""
            tokens.append(value)
        elif explicit and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._/-]{0,40}", clause.strip()):
            tokens.append(clause.strip())
    return tokens[0] if len({normalized(x) for x in tokens}) == 1 else ""


def attach(out, declared, fields):
    status = out["evidenceStatus"]
    status["qualityLookupVersion"] = 3
    company, product = declared.get("company"), declared.get("product")
    if (not company or not product or normalized(company) != normalized(out["subject"].get("company"))
            or normalized(product) != normalized(out["subject"].get("product"))):
        return
    result = lookup(company, product)
    outcome = status["qualityLookupStatus"] = result.get("status", "unavailable")
    if outcome not in ("matched", "review_original"):
        return
    facts = []
    spec_note = ""
    source_count = len(out["sources"])
    limitation = "历史样品结论仅适用于公告所列批次和检验项目。本票质量、海关备案及进口关税优惠须分别核实。"
    if result.get("latestSyncStatus") == "failed":
        limitation += " 最近一次取证未完成，当前引用此前保存的原件。"
    if outcome == "review_original":
        for review in result.get("reviewSources") or []:
            try:
                source = source_fields(review.get("source"))
            except (ValueError, TypeError, AttributeError):
                continue
            date = source["publishedAt"]
            sid = reference(out, "quality", source["title"], source["url"],
                            f"{date} 公告已发生订正或表行需要复核。", checkedAt=source["checkedAt"], publishedAt=date,
                            scope="海南省市场监督管理局质量抽查", freshness="archived", excerptType="summary", level="已收录官方原件")
            facts.append(dict(kind="quality_review", entity=company, product=product, role="标称生产企业",
                              headline=f"「{product}」的历史抽查记录需要重新核对公告",
                              scope=limitation, sourceIds=[sid], freshness="archived"))
    else:
        verified=[]
        for row in result.get("records") or []:
            if (not isinstance(row, dict) or normalized(row.get("producer")) != normalized(company)
                    or normalized(row.get("product")) != normalized(product)):
                continue
            try:
                _, r = verified_row(row)
            except (TypeError, ValueError):
                continue
            verified.append(r)
        models = {r["model"] for r in verified if present(r["model"])}
        selected = requested_spec(fields, models)
        if selected:
            same=[r for r in verified if present(r["model"]) and normalized(r["model"]) == normalized(selected)]
            if same:
                verified=same
            else:
                spec_note=f"已填规格「{selected}」没有对应原表行。下列为同企业同品名其他样品的历史，不能据此判断该规格。"
        elif len(models)>1 or (models and any(not present(r["model"]) for r in verified)):
            spec_note="公告列有不同规格。请确认本批规格后再选对应原行。"
        for r in verified:
            src = r["source"]
            date, taken = src["publishedAt"], src["checkedAt"]
            sid = reference(out, "quality", src["title"], src["url"], r["tableCaption"]+" ｜ "+r["quote"],
                            checkedAt=taken, publishedAt=date, scope="海南省市场监督管理局质量抽查",
                            freshness="archived", excerptType="quote", level="已收录官方原件")
            model = r["model"] if present(r["model"]) else "未列明"
            sample = f"生产日期或批号 {r['batch']}" if present(r["batch"]) else "生产日期或批号未列明"
            role = f"{r['producerAttribution']}为{r['producer']}，被检主体为{r['sampledEntity'] or '未列明'}。"
            failed = "，项目为"+r["failedItems"] if r["result"] == "nonconforming" and r["failedItems"] else ""
            headline = f"{date} 抽查「{r['product']}」，规格 {model}（{sample}，第 {r['rowNumber']} 行）：{RESULTS[r['result']]}{failed}"
            facts.append(dict(kind="quality_"+r["result"], entity=company, product=product, model=r["model"],role=r["producerAttribution"],
                              headline=headline,scope=spec_note+f"公告表中第 {r['rowNumber']} 行，取证于 {beijing_time(taken)}（北京时间）。"+role+limitation,
                              sourceIds=[sid], freshness="archived"))
    if not facts:
        return
    existing = out["publicFindings"]
    prior = [f for f in existing if normalized(f.get("entity")) == normalized(company)]
    out["publicFindings"] = [facts[0], *existing, *facts[1:]]
    lines="；".join(f["headline"] for f in facts[:4])
    overflow=f"；另有 {len(facts)-4} 行，可在原表继续查阅" if len(facts)>4 else ""
    brief=spec_note+lines+overflow+"。"+facts[0]["scope"].removeprefix(spec_note)
    status["qualityMessage"]=brief
    previous = status.get("companyMessage", "")
    if prior and previous:
        brief = previous+" "+brief
    elif out.get("providerStatus") and out.get("notice"):
        brief += " "+out["notice"]
    status.update(companyMessage=brief, items=len(out["sources"]), companyItems=len({
        sid for f in [*prior, *facts] for sid in f.get("sourceIds", [])} | {
        sid for c in out.get("companyCandidates", []) if normalized(c.get("name")) == normalized(company)
        for sid in c.get("sourceIds", [])}))
    if status.get("state") in ("unavailable", "live"):
        status["state"] = "mixed" if status["state"] == "live" else "cached"
    if status.get("state") != "conflict":
        status["message"] = brief
    trace = out["trace"]
    trace["qualityArchivedSources"] = len(out["sources"]) - source_count
    if "citations" in trace:
        trace["citations"] += trace["qualityArchivedSources"]
