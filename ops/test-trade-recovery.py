"""Exercise atomic publication, failed refresh and manual rollback in an isolated PostgreSQL transaction."""
from hashlib import sha256
from pathlib import Path
import sys
from uuid import uuid4

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from trade_store import ACTIVE, SCHEMA, database, install_revision, record_check


def run():
    a,b=(sha256(x.encode()).hexdigest() for x in ('first','second'))
    with database('write') as conn, conn.cursor() as cur:
        # The schema and all test rows disappear together on rollback.
        schema='catalog_test_'+uuid4().hex
        cur.execute('CREATE SCHEMA '+schema)
        cur.execute('SET LOCAL search_path TO '+schema)
        cur.execute(SCHEMA)
        def publish(revision,title):
            install_revision(cur,'sample','测验','import',revision,'示例','https://gss.mof.gov.cn/',
                             [{'key':'1','code':'0001','title':title}],verified=True)
        def active():
            cur.execute('SELECT i.ref,i.title'+ACTIVE)
            return cur.fetchall()
        publish(a,'原条目')
        first=active()
        publish(a,'原条目')
        assert active()==first and len(first)==1
        record_check(cur,'sample','failed',None,'读取超时')
        assert active()==first
        publish(b,'更新条目')
        second=active()
        assert len(second)==1 and second[0][0]!=first[0][0] and second[0][1]=='更新条目'
        cur.execute('UPDATE trade_source SET active_digest=%s,pinned=true WHERE key=%s',(a,'sample'))
        publish(b,'更新条目')
        assert active()==first
        cur.execute('UPDATE trade_source SET pinned=false')
        publish(b,'更新条目')
        assert active()==second
        cur.execute('SELECT count(*) FROM trade_revision')
        assert cur.fetchone()==(2,)
        conn.rollback()
    print('PASS repeated import, failed refresh, immutable versions, old references, rollback and resume.')


if __name__=='__main__':
    run()
