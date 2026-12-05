"""Publish a verified revision-bound DSH receipt after catalogue sync."""
import argparse
import json
import os
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import evolution_service
import notice_evidence
import rate_evidence
import medical_store
import quality_store


def key():
    value = os.getenv('DEEPSEEK_API_KEY', '').strip()
    if not value and os.name == 'nt':
        for file in (ROOT/'deepseek_key.txt', ROOT.parent/'deepseek_key.txt'):
            if file.is_file():
                value = file.read_text('utf-8-sig').strip()
                break
    return value


def review_trade(sync):
    """Review one completed collection attempt, including partially successful attempts."""
    pdfs={}
    try:
        states = sync(verified_pdfs=pdfs)
    except Exception:
        return 1, {'ok':False,'sync':{'ok':False,'error':'同步未能完成。'},
                   'review':{'ok':False,'action':'sync-aborted'}}
    if 'skipped' in states:
        return 0, {'ok':True,'sync':{'ok':True,'action':'already-running'},
                   'review':{'ok':True,'action':'skipped-with-sync'}}
    if not states:
        return 1, {'ok':False,'sync':{'ok':False,'error':'本次没有来源核查结果。'},
                   'review':{'ok':False,'action':'no-source-results'}}
    # Any changed, failed, missing, or unfamiliar state remains a visible collection failure.
    complete = set(states)==set(evolution_service.PLUGINS) and all(v=='verified' for v in states.values())
    result = {'sync':{'ok':complete,'sources':states}}
    if all(states.get(k)=='verified' for k in ('tariff','provisional')):
        try:
            result['rateEvidence']=rate_evidence.run(pdfs.get('tariff'),pdfs.get('provisional'))
        except Exception:
            result['rateEvidence']={'ok':False,'action':'failed','error':'两份官方原件本轮未能完成税率交叉核对，未发布新记录。'}
    else:
        result['rateEvidence']={'ok':True,'action':'skipped-unverified-pair'}
    pdfs.clear()
    if states.get('tariff-notices') == 'verified':
        try:
            evidence = notice_evidence.run()
            result['noticeEvidence'] = {k:v for k,v in evidence.items() if k != 'items'}
        except Exception:
            result['noticeEvidence'] = {'ok':False,'action':'failed','error':'本轮正文插件未能完成，既有原文版本可继续查阅。'}
    else:
        result['noticeEvidence'] = {'ok':True,'action':'skipped-unverified-list'}
    try:
        evolution_service.initialize()
        result['review'] = evolution_service.write_review(key())
    except evolution_service.harness_runtime.HarnessUnavailable as exc:
        result['review'] = {**exc.public(),'action':'failed','error':str(exc)}
    except Exception:
        result['review'] = {'ok':False,'action':'failed','error':'复核未完成，已保留既有正式回执。'}
    result['ok'] = bool(complete and result['review']['ok'] and result['noticeEvidence']['ok'] and result['rateEvidence']['ok']
                        and not result['noticeEvidence'].get('failed'))
    if not complete:
        return 2, result
    return (0 if result['ok'] else 1), result


def sync_and_review(sync, *, medical_sync=None, quality_sync=None):
    try:
        code, result = review_trade(sync)
    except Exception:
        code, result = 1, {'ok':False,'sync':{'ok':False,'error':'关税资料处理未完成。'},
                           'review':{'ok':False,'action':'failed'}}
    for name,collect,unavailable in (('medicalRegistry', medical_sync,'药监公告采集未完成。'),
                                     ('qualityInspection',quality_sync,'产品质量抽查公告采集未完成。')):
        if collect is None:
            continue
        # Each collector owns its lock. A concurrent tariff run must not suppress either collection.
        try:
            result[name]=collect()
        except Exception:
            result[name]={'ok':False,'action':'failed','error':unavailable}
        if not result[name].get('ok'):
            result['ok']=False
            code=code or 1
    return code, result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--init', action='store_true', help='Create the review history table with the ingest role.')
    mode.add_argument('--write', action='store_true', help='Review this catalogue fingerprint once with the ingest role.')
    mode.add_argument('--preview', action='store_true', help='Run a read-only trial.')
    mode.add_argument('--sync-and-review', action='store_true', help='Refresh sources and review all completed attempts.')
    parser.add_argument('--source', choices=sorted(evolution_service.PLUGINS), help='Optional source for a preview.')
    args = parser.parse_args()
    if args.source and not args.preview:
        parser.error('--source requires --preview')
    try:
        code = 0
        if args.sync_and_review:
            from trade_sync import sync
            code, reply = sync_and_review(sync, medical_sync=medical_store.run, quality_sync=quality_store.run)
        elif args.init:
            evolution_service.initialize()
            reply = {'ok':True, 'action':'initialized'}
        elif args.write:
            reply = evolution_service.write_review(key())
        else:
            reply = evolution_service.preview(key(), {'sourceId':args.source} if args.source else {})
        print(json.dumps(reply, ensure_ascii=False))
        return code
    except (evolution_service.trade_store.CatalogUnavailable, evolution_service.harness_runtime.HarnessUnavailable,
            ValueError) as exc:
        print(json.dumps({'ok':False,'error':str(exc)},ensure_ascii=False),file=sys.stderr)
    except Exception:
        print('Catalogue review failed. Existing catalogue and prior receipts were retained.',file=sys.stderr)
    return 1


if __name__ == '__main__':
    sys.exit(main())
