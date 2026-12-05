"""Attach already-collected, precisely attributed regulatory events to a draft, without writing the order."""
import re
from datetime import date, datetime, timedelta, timezone

from draft_guidance import reference
from medical_registry import ARTICLE, normalized


def beijing_time(stamp):
    return datetime.fromisoformat(stamp.replace('Z','+00:00')).astimezone(
        timezone(timedelta(hours=8))).strftime('%Y-%m-%d %H:%M')


def lookup(company, product):
    import medical_store
    return medical_store.lookup(company, product)


def source_fields(source):
    if not isinstance(source, dict):
        return None
    url, title = source.get('url'), source.get('title')
    try:
        if (not isinstance(url,str) or not ARTICLE.fullmatch(url) or not title
                or not re.fullmatch(r'[a-f0-9]{64}', source.get('sha256',''))):
            return None
        published = date.fromisoformat(source['publishedAt'])
        fetched = datetime.fromisoformat(source['checkedAt'].replace('Z','+00:00'))
        if not fetched.tzinfo:
            return None
    except (KeyError, TypeError, ValueError, AttributeError):
        return None
    return (title, url, published.isoformat(), source['checkedAt'])


def finding(out, event, company, product):
    """Do not turn a related holder, different device or generic announcement into an exact match."""
    if normalized(event.get('company'))!=normalized(company) or normalized(event.get('product'))!=normalized(product):
        return None
    action, number = event.get('event'), event.get('certificate')
    meta = source_fields(event.get('source'))
    if action not in ('registered','cancelled') or not number or not meta:
        return None
    title, url, published, fetched = meta
    cells = event.get('cells') or []
    if cells and isinstance(event.get('rowNumber'),int):
        detail = ' ｜ '.join(str(c) for c in cells)
        locator = '表中第 '+str(event['rowNumber'])+' 行'
    else:
        detail = event.get('excerpt') or ''
        locator = '公告正文'
    if not detail:
        return None
    sid = reference(out,'medical',title,url,detail,checkedAt=fetched,publishedAt=published,
                    scope='海南省药监局医疗器械公告',freshness='archived',excerptType='quote',level='已收录官方原件')
    verb = '公布注册' if action=='registered' else '公布注销'
    headline = f"{published} 海南省药监局{verb}「{event['product']}」，列名企业为{event['company']}（{number}）"
    scope = f'已收录官方原件，取证于 {beijing_time(fetched)}（北京时间）。出处为{locator}。该公告仅反映公布时的药监事项。当前注册状态和本票海关备案须分别核实。'
    return dict(kind='medical_'+action,entity=company,product=product,role=event.get('role',''),
                recordNo=number,headline=headline,scope=scope,sourceIds=[sid],freshness='archived')


def attach(out, declared):
    status = out['evidenceStatus']
    status['medicalLookupVersion'] = 1
    company, product = declared.get('company'), declared.get('product')
    if (not company or not product or normalized(company)!=normalized(out['subject'].get('company'))
            or normalized(product)!=normalized(out['subject'].get('product'))):
        return
    # Only the two public names are read against PostgreSQL. Order details stay in their original store.
    data = lookup(company,product)
    status['medicalLookupStatus'] = data.get('status','unavailable')
    outcome = status['medicalLookupStatus']
    if outcome not in ('registration_published','cancellation_published','review_original'):
        return
    initial_sources={s['id'] for s in out['sources']}
    facts = []
    if outcome=='review_original':
        candidates = [item.get('source') for item in data.get('reviewSources') or []]
        for event in [*(data.get('records') or []),*(data.get('conflictingRecords') or [])]:
            if (normalized(event.get('company'))==normalized(company)
                    and normalized(event.get('product'))==normalized(product)):
                candidates.append(event.get('source'))
        seen=set()
        for src in candidates:
            meta = source_fields(src)
            if not meta or meta[1] in seen:
                continue
            title,url,published,fetched = meta
            seen.add(url)
            detail = f'药监公告发布日期 {published}，已收录原文，取证于 {beijing_time(fetched)}（北京时间）。'
            sid = reference(out,'medical',title,url,detail,checkedAt=fetched,publishedAt=published,
                            freshness='archived',excerptType='summary',level='已收录官方原件')
            facts.append(dict(kind='medical_review',entity=company,product=product,
                              headline=f'请核对「{product}」涉及的药监原件',scope=detail+' '+(data.get('scope') or '请核对企业名称、产品和证号。'),
                              sourceIds=[sid],freshness='archived'))
    else:
        for event in data.get('records') or []:
            fact = finding(out,event,company,product)
            if fact:
                facts.append(fact)
        # An explicit cancellation must precede an earlier registration for the same certificate.
        facts.sort(key=lambda f:(f['headline'][:10],f['kind']=='medical_cancelled'),reverse=True)
    if not facts:
        return
    synced = data.get('latestSyncStatus')
    sync_note = ' 最近一次更新未完成，仅展示此前留存的原件。' if synced=='failed' else ''
    for f in facts:
        f['scope'] += sync_note
    existing = out['publicFindings']
    history = next((f for f in existing if f.get('kind','').startswith('past_') and normalized(f.get('entity'))==normalized(company)),None)
    first_source=next(src for src in out['sources'] if src['id']==facts[0]['sourceIds'][0])
    message = '已收录官方原件（取证日期 '+beijing_time(first_source['checkedAt'])[:10]+'，北京时间）。'+facts[0]['headline']+'。'
    if outcome=='review_original':
        message+='公告需逐份核对主体、品名和证号，当前状态尚待核实。'
    else:
        message+='公告记录的是历史药监事项。当前证书状态、本票海关备案及减免税条件仍须分别核实。'
    if history:
        message+=' '+history['headline']+'。'
    message += sync_note
    if out.get('providerStatus') and out.get('notice'):
        message += ' '+out['notice']
    # The browser keeps eight findings. Reserve its second position for customs history when available.
    out['publicFindings'] = [facts[0],*([history] if history else []),*facts[1:],*(f for f in existing if f is not history)]
    status.update(companyMessage=message,items=len(out['sources']))
    if status.get('state') in ('unavailable','live'):
        status['state']='mixed' if status['state']=='live' else 'cached'
    if status.get('state')!='conflict':
        status['message']=message
    trace=out.get('trace',{})
    trace['medicalArchivedSources']=len({s['id'] for s in out['sources']}-initial_sources)
    if 'citations' in trace:
        trace['citations']+=trace['medicalArchivedSources']
    status['companyItems']=len({sid for f in out['publicFindings'] if normalized(f.get('entity'))==normalized(company)
                                for sid in f.get('sourceIds',[])} |
                               {sid for c in out.get('companyCandidates',[]) if normalized(c.get('name'))==normalized(company)
                                for sid in c.get('sourceIds',[])})
