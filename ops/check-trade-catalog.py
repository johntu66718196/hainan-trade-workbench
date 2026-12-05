"""Fingerprint the actual public search rows as the website's read-only role."""
import hashlib
import json
import argparse
from pathlib import Path
import sys

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from trade_store import database


def audit():
    sources={}
    with database() as conn, conn.cursor() as cur:
        cur.execute("""SELECT has_table_privilege(current_user,'trade_item','SELECT'),
                              has_table_privilege(current_user,'trade_item','INSERT'),
                              has_table_privilege(current_user,'trade_source','UPDATE'),
                              has_table_privilege(current_user,'trade_revision','DELETE')""")
        if cur.fetchone()!=(True,False,False,False):
            raise RuntimeError('Unexpected web role privileges')
        cur.execute("""SELECT s.key,s.active_digest,v.edition,v.row_count
                     FROM trade_source s LEFT JOIN trade_revision v ON (v.source,v.digest)=(s.key,s.active_digest)
                     ORDER BY s.key""")
        for name,revision,edition,count in cur.fetchall():
            cur.execute("""SELECT ref,line_key,code,title,detail,url,page FROM trade_item WHERE source=%s
                         AND digest=%s ORDER BY ref COLLATE "C" """,(name,revision))
            sha=hashlib.sha256()
            n=0
            for row in cur:
                sha.update(json.dumps(row,ensure_ascii=False,separators=(',',':')).encode('utf-8')+b'\n')
                n+=1
            if n!=count or n==0:
                raise RuntimeError('Incomplete dataset: '+name)
            sources[name]={'edition':edition,'rows':n,'sourceSha256':revision,'rowsSha256':sha.hexdigest()}
    return {'readerPrivileges':'SELECT only','sources':sources,'rows':sum(v['rows'] for v in sources.values())}


def history(source):
    with database() as conn, conn.cursor() as cur:
        if source:
            cur.execute("""SELECT digest,edition,row_count,loaded_at FROM trade_revision
                           WHERE source=%s ORDER BY loaded_at DESC""",(source,))
            versions=[dict(zip(('digest','edition','rows','loadedAt'),r)) for r in cur]
        else:
            versions=[]
        cur.execute("""SELECT at,source,status,digest,message FROM trade_check
                       WHERE (%s='' OR source=%s) ORDER BY id DESC LIMIT 60""",(source,source))
        return {'versions':versions,'recentChecks':[dict(zip(('at','source','status','digest','message'),r)) for r in cur]}


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--history',nargs='?',const='',metavar='SOURCE',help='Show recent checks and optional source versions')
    args=parser.parse_args()
    print(json.dumps(audit() if args.history is None else history(args.history),ensure_ascii=True,default=str))
