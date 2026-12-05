"""Run against a disposable PostgreSQL, never the configured catalog cluster.

For the live-original integration set HAINAN_RATE_TEST_PG_BIN,
HAINAN_RATE_TEST_ANNUAL_PDF and HAINAN_RATE_TEST_PROVISIONAL_PDF.
"""
from contextlib import contextmanager, closing
import gzip
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import rate_evidence
import tariff_annotations
import trade_store
import trade_sync


@contextmanager
def isolated_database(binaries):
    from psycopg2.extensions import make_dsn

    def pg(name, *args):
        executable = binaries / (name + ('.exe' if os.name == 'nt' else ''))
        # Windows postmaster can inherit a pipe even after pg_ctl exits.
        # A regular log file keeps subprocess completion independent of that handle.
        command_log = Path(scratch) / f'{name}.log'
        with command_log.open('ab') as output:
            result = subprocess.run([str(executable), *map(str, args)], stdin=subprocess.DEVNULL,
                                    stdout=output, stderr=output, timeout=90,
                                    creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        if result.returncode:
            raise RuntimeError(f'{name} failed: ' + command_log.read_bytes().decode(errors='replace')[-900:])

    with tempfile.TemporaryDirectory(prefix='hainan-rate-test-') as scratch:
        cluster = Path(scratch) / 'pgdata'
        password = secrets.token_hex(24)
        pwfile = Path(scratch) / 'init.password'
        pwfile.write_text(password + '\n', encoding='ascii')
        pg('initdb', '-D', cluster, '-U', 'rates_test_admin', '-E', 'UTF8', '--locale=C',
           '--auth=scram-sha-256', '--pwfile', pwfile)
        pwfile.unlink()
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        pg('pg_ctl', '-D', cluster, '-o', f'-h 127.0.0.1 -p {port} -c shared_buffers=24MB',
           '-w', '-l', Path(scratch) / 'postgres.log', 'start')
        endpoint = dict(host='127.0.0.1', port=port, dbname='postgres')
        try:
            writer_password, reader_password = secrets.token_hex(24), secrets.token_hex(24)
            with closing(trade_store.psycopg2.connect(**endpoint, user='rates_test_admin', password=password)) as admin:
                with admin, admin.cursor() as cur:
                    cur.execute("CREATE USER rate_test_writer PASSWORD %s", (writer_password,))
                    cur.execute("CREATE USER catalog_read PASSWORD %s", (reader_password,))
                    cur.execute("GRANT CREATE ON SCHEMA public TO rate_test_writer")
            dsns = {
                'HAINAN_TRADE_PG_WRITE': make_dsn(**endpoint, user='rate_test_writer', password=writer_password),
                'HAINAN_TRADE_PG_READ': make_dsn(**endpoint, user='catalog_read', password=reader_password),
            }
            with patch.dict(os.environ, dsns):
                yield
        finally:
            pg('pg_ctl', '-D', cluster, '-m', 'fast', '-w', 'stop')


def read_status():
    with trade_store.database('read') as conn, conn.cursor() as cur:
        return rate_evidence.status(cur)


def read_pair(pair, codes):
    with trade_store.database('read') as conn, conn.cursor() as cur:
        return rate_evidence.for_codes(cur, *pair, codes)


class RateEvidenceTests(unittest.TestCase):
    def test_missing_originals_never_connect(self):
        with patch('trade_store.database', side_effect=AssertionError('unexpected database connection')):
            for inputs in [(None, b'%PDF'), (b'', b'%PDF'), ('not raw bytes', b'%PDF')]:
                with self.subTest(inputs=inputs), self.assertRaisesRegex(ValueError, '两份完整'):
                    rate_evidence.run(*inputs)

    def test_real_pair_atomic_and_readonly(self):
        keys = ('HAINAN_RATE_TEST_PG_BIN', 'HAINAN_RATE_TEST_ANNUAL_PDF', 'HAINAN_RATE_TEST_PROVISIONAL_PDF')
        if not all(os.environ.get(k) for k in keys):
            self.skipTest('Supply isolated PostgreSQL binaries and both official source PDFs')
        binary_path, annual_path, provisional_path = (Path(os.environ[k]) for k in keys)
        annual, provisional = annual_path.read_bytes(), provisional_path.read_bytes()
        pack = tariff_annotations.load()
        pair = pack['annual']['digest'], pack['provisional']['digest']
        codes = list(pack['rows'])
        with isolated_database(binary_path):
            trade_sync.sync(offline=True, fetcher=lambda _: self.fail('offline seed accessed network'))
            with trade_store.database('write') as conn, conn.cursor() as cur:
                cur.execute('GRANT SELECT ON trade_source,trade_revision,trade_check,trade_item TO catalog_read')
            self.assertFalse(read_status()['active'])
            self.assertEqual(rate_evidence.run(annual, provisional)['action'], 'inactive-sources')

            with gzip.open(trade_sync.HERE / 'official_catalog_index.json.gz', 'rt', encoding='utf-8') as f:
                index = json.load(f)
            originals = {index['tariff']['url']: annual, index['provisional']['url']: provisional}
            calls, captured = [], {}

            def fetch(url):
                calls.append(url)
                return originals[url]

            with trade_store.database('write') as conn:
                for source in ('tariff', 'provisional'):
                    self.assertEqual(trade_sync.check_one(conn, source, index, fetch, captured), 'verified')
            self.assertEqual(calls, list(originals))
            self.assertIs(captured['tariff'], annual)
            self.assertIs(captured['provisional'], provisional)
            self.assertTrue(read_status()['active'])
            self.assertEqual(read_pair(pair, codes), {})
            with self.assertRaisesRegex(ValueError, '摘要'):
                rate_evidence.run(annual, b'wrong original')
            with patch('rate_crosscheck.calculate', return_value={}), self.assertRaisesRegex(ValueError, '逐页样本'):
                rate_evidence.run(annual, provisional)
            self.assertEqual(read_status()['count'], 0)

            first = rate_evidence.run(captured['tariff'], captured['provisional'])
            self.assertEqual(first['action'], 'published')
            self.assertGreater(first['added'], len(codes))
            state = read_status()
            self.assertEqual(len(set(state['codes'])), first['verified'])
            self.assertEqual(state['count'], first['verified'])
            self.assertEqual(len(state['recent']), 4)
            self.assertTrue(all(row['code'] not in codes for row in state['recent']))
            sample = read_pair(pair, ['84819010', '04041000', 'no such code'])
            self.assertIn('04041000', sample)
            self.assertEqual((sample['84819010']['annualPage'],sample['84819010']['provisionalPage']), (1188, 24))
            self.assertEqual([sample['84819010'][k] for k in ('mfn','temporary','general')], ['8','4','30'])
            self.assertEqual(read_pair((pair[0], 'a' * 64), codes), {})
            with patch('rate_crosscheck.calculate', side_effect=AssertionError('unchanged originals were reparsed')):
                again = rate_evidence.run(annual, provisional)
            self.assertEqual(again, dict(ok=True, action='unchanged', verified=state['count'], added=0))
            self.assertEqual(read_status()['lastPublishedAt'], state['lastPublishedAt'])
            with trade_store.database('read') as conn, conn.cursor() as cur:
                cur.execute("""SELECT current_user, has_table_privilege(current_user, 'trade_rate_evidence','SELECT'),
                    has_table_privilege(current_user,'trade_rate_evidence','INSERT'),
                    has_table_privilege(current_user,'trade_rate_publication','UPDATE')""")
                self.assertEqual(cur.fetchone(), ('catalog_read', True, False, False))
            with trade_store.database('write') as conn, conn.cursor() as cur:
                cur.execute('SELECT pg_advisory_xact_lock(%s)', (rate_evidence.LOCK,))
                self.assertEqual(rate_evidence.run(annual, provisional)['action'], 'already-running')
            bad = {**pack['rows'], '04041000': {k:v for k,v in sample['04041000'].items() if k != 'publishedAt'}}
            bad['04041000']['provisionalPage'] += 1
            with patch.object(rate_evidence, 'PARSER_VERSION', 'candidate-incorrect'), patch(
                    'rate_crosscheck.calculate', return_value=bad), self.assertRaisesRegex(ValueError,'页码'):
                rate_evidence.run(annual, provisional)
            with trade_store.database('write') as conn, conn.cursor() as cur:
                cur.execute('SELECT count(*) FROM trade_rate_publication')
                self.assertEqual(cur.fetchone()[0], 1)
                cur.execute("UPDATE trade_source SET pinned=true WHERE key='tariff'")
            self.assertEqual(read_pair(pair, codes), {})
            self.assertFalse(read_status()['active'])
            with trade_store.database('write') as conn, conn.cursor() as cur:
                cur.execute("UPDATE trade_source SET pinned=false WHERE key='tariff'")
                trade_store.record_check(cur,'provisional','verified','0' * 64,'deliberate mismatching observation')
            self.assertFalse(read_status()['active'])
            with trade_store.database('write') as conn, conn.cursor() as cur:
                trade_store.record_check(cur,'provisional','failed',None,'test unavailability')
            self.assertEqual(read_pair(pair,codes), {})
            with trade_store.database('write') as conn, conn.cursor() as cur:
                trade_store.record_check(cur,'provisional','verified',pair[1],'test original reconciled')
            self.assertEqual(read_status()['count'], first['verified'])
            print(f"Verified {first['verified']} rows ({first['verified'] - len(codes)} beyond the seed), "
                  f"second run added {again['added']}; sample 84819010 pages 1188/24.")


if __name__ == '__main__':
    unittest.main()
