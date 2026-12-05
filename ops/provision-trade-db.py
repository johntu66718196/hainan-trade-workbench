"""Provision an isolated, loopback-only PostgreSQL database for the public trade catalogue."""
import argparse
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import tempfile
import time

import psycopg2

PORT = 55433
DB = "hainan_trade_catalog"
CONTAINER = "hainan-trade-catalog-pg16"
WINDOWS = os.name == "nt"
STATE = Path(os.environ["LOCALAPPDATA"]) / "HainanTrade" / "trade-db-v1" if WINDOWS else Path("/etc/hainan-trade/catalog-db")
ADMIN = "catalog_admin"
WRITER = "catalog_ingest"
READER = "catalog_read"


def private_file(path, contents):
    fd, tmp = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            f.write(contents)
        os.replace(tmp, path)
    finally:
        Path(tmp).unlink(missing_ok=True)


def command(args, **kwargs):
    return subprocess.run([str(x) for x in args], check=True, **kwargs)


def start_windows(bindir, passwords):
    data = STATE / "data"
    pg_ctl = bindir / "pg_ctl.exe"
    if not (data / "PG_VERSION").exists():
        pwfile = STATE / "init-password.tmp"
        private_file(pwfile, passwords[ADMIN])
        try:
            command([bindir / "initdb.exe", "-D", data, "-U", ADMIN, "--locale=C", "--encoding=UTF8",
                     "--auth=scram-sha-256", "--pwfile", pwfile], stdout=subprocess.DEVNULL)
        finally:
            pwfile.unlink(missing_ok=True)
        with (data / "postgresql.conf").open("a", encoding="ascii") as f:
            f.write(f"\nlisten_addresses='127.0.0.1'\nport={PORT}\nshared_buffers='48MB'\nmax_connections=30\n")
    if subprocess.run([pg_ctl, "-D", data, "status"], stdout=subprocess.DEVNULL).returncode:
        command([pg_ctl, "-D", data, "-l", STATE / "postgres.log", "-w", "start"],
                creationflags=subprocess.CREATE_NO_WINDOW)


def start_existing_windows(bindir, data):
    if not (data / "PG_VERSION").is_file():
        raise RuntimeError("The configured user catalogue database has not been initialized.")
    args = [str(bindir / "pg_ctl.exe"), "-D", str(data)]
    opts = dict(stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                creationflags=subprocess.CREATE_NO_WINDOW, timeout=40)
    if subprocess.run(args + ["status"], **opts).returncode:
        result = subprocess.run(args + ["-l", str(data.parent / "postgres.log"), "-t", "30", "-w", "start"], **opts)
        if result.returncode and subprocess.run(args + ["status"], **opts).returncode:
            raise RuntimeError("Could not start the configured user catalogue database.")


def start_linux(passwords):
    listing = command(["docker", "ps", "-a", "--filter", "name=^/" + CONTAINER + "$", "--format", "{{.Names}}"],
                      capture_output=True, text=True).stdout.splitlines()
    if CONTAINER in listing:
        label = command(["docker", "inspect", "-f", '{{index .Config.Labels "app"}}', CONTAINER], capture_output=True, text=True)
        if label.stdout.strip() != "hainan-trade-catalog":
            raise RuntimeError("Database container name is already in use")
        command(["docker", "start", CONTAINER], stdout=subprocess.DEVNULL)
        return
    # Docker reads this root-only file. Credentials never appear in the process arguments.
    docker_env = STATE / "postgres.env"
    private_file(docker_env, f"POSTGRES_USER={ADMIN}\nPOSTGRES_PASSWORD={passwords[ADMIN]}\nPOSTGRES_DB=postgres\n")
    image_id = command(["docker","image","inspect","--format","{{.Id}}","postgres:16-alpine"],
                       capture_output=True,text=True).stdout.strip()
    command(["docker", "run", "-d", "--name", CONTAINER, "--label", "app=hainan-trade-catalog",
             "--restart", "unless-stopped", "--memory", "256m", "--pids-limit", "100",
             "--publish", f"127.0.0.1:{PORT}:5432", "--env-file", docker_env,
             "--volume", "hainan_trade_catalog_pg16:/var/lib/postgresql/data", image_id,
             "-c", "shared_buffers=48MB", "-c", "max_connections=30"], stdout=subprocess.DEVNULL)


def provision(bindir):
    STATE.mkdir(parents=True, exist_ok=True, mode=0o700)
    admin_file = STATE / "roles.json"
    if not admin_file.exists():
        private_file(admin_file, json.dumps({role:secrets.token_hex(30) for role in (ADMIN,WRITER,READER)}))
    passwords = json.loads(admin_file.read_text("utf-8"))
    if WINDOWS:
        start_windows(bindir, passwords)
    else:
        start_linux(passwords)
    params = dict(host="127.0.0.1", port=PORT, user=ADMIN, password=passwords[ADMIN], connect_timeout=3)
    for attempt in range(30):
        try:
            conn = psycopg2.connect(dbname="postgres", **params)
            break
        except psycopg2.OperationalError:
            if attempt == 29:
                raise RuntimeError("Database did not start or administrator credential differs") from None
            time.sleep(1)
    conn.autocommit = True
    with conn.cursor() as cur:
        for role in (WRITER, READER):
            cur.execute("SELECT 1 FROM pg_roles WHERE rolname=%s", (role,))
            if not cur.fetchone():
                cur.execute(f"CREATE ROLE {role} LOGIN PASSWORD %s", (passwords[role],))
        cur.execute("SELECT 1 FROM pg_database WHERE datname=%s", (DB,))
        if not cur.fetchone():
            cur.execute(f"CREATE DATABASE {DB} OWNER {WRITER} TEMPLATE template0 ENCODING 'UTF8'")
    conn.close()
    with psycopg2.connect(dbname=DB, **params) as conn:
        with conn.cursor() as cur:
            cur.execute(f"REVOKE ALL ON DATABASE {DB} FROM PUBLIC")
            cur.execute(f"GRANT CONNECT ON DATABASE {DB} TO {READER}")
            cur.execute("REVOKE CREATE ON SCHEMA public FROM PUBLIC")
            cur.execute(f"GRANT CREATE,USAGE ON SCHEMA public TO {WRITER}")
            cur.execute(f"GRANT USAGE ON SCHEMA public TO {READER}")
            cur.execute(f"ALTER DEFAULT PRIVILEGES FOR ROLE {WRITER} IN SCHEMA public GRANT SELECT ON TABLES TO {READER}")
            cur.execute(f"GRANT SELECT ON ALL TABLES IN SCHEMA public TO {READER}")
    conn.close()
    for role, name in ((READER,"READ"),(WRITER,"WRITE")):
        dsn = f"postgresql://{role}:{passwords[role]}@127.0.0.1:{PORT}/{DB}"
        private_file(STATE / (name.lower()+".env"), f"HAINAN_TRADE_PG_{name}={dsn}\n")
    print(f"PostgreSQL ready on loopback port {PORT}; separate catalogue reader and importer configured.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bin", type=Path, help="Directory of the installed Windows PostgreSQL binaries")
    parser.add_argument("--start-existing", type=Path, help="Start an initialized Windows data directory at user login")
    args = parser.parse_args()
    if WINDOWS and (not args.bin or not (args.bin / "initdb.exe").is_file()):
        parser.error("Supply the verified PostgreSQL bin directory")
    if args.start_existing:
        if not WINDOWS:
            parser.error("--start-existing is a Windows login action")
        start_existing_windows(args.bin, args.start_existing)
    else:
        provision(args.bin)
