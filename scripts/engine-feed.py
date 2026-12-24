"""Provision a disposable projection service on the Foundry compose network, once."""

import json
import os
from pathlib import Path
import secrets
import subprocess
import time

ROOT = Path(__file__).resolve().parent.parent
SECRETS = ROOT / ".local" / "feed19.json"
IMAGE = "postgres:17.11-alpine@sha256:266d3c257594e195b309ae9d1805e54c788f1d7b375f56bf6c367aac6c917e7b"
NAME = "velaris-feed19"
os.umask(0o077)
SECRETS.parent.mkdir(exist_ok=True)
if not SECRETS.exists():
    with SECRETS.open("x") as out:
        json.dump(
            {k: secrets.token_hex(32) for k in ("admin", "reader", "writer")}, out
        )
keys = json.loads(SECRETS.read_text())
if not all(len(v) == 64 and v.isalnum() for v in keys.values()):
    raise ValueError("Invalid feed credentials")
if subprocess.run(
    ["docker", "container", "inspect", "--format", "{{.Name}}", NAME],
    stdout=subprocess.DEVNULL,
    stderr=subprocess.DEVNULL,
).returncode:
    subprocess.run(
        [
            "docker",
            "run",
            "-d",
            "--name",
            NAME,
            "--network",
            os.environ.get("COMPOSE_PROJECT_NAME", "ontology19") + "_default",
            "--restart",
            "unless-stopped",
            "-p",
            "127.0.0.1:39898:5432",
            "--mount",
            "type=volume,src=velaris-feed19,dst=/var/lib/postgresql/data",
            "-e",
            "POSTGRES_PASSWORD",
            "-e",
            "POSTGRES_DB=haohu",
            IMAGE,
        ],
        env=dict(os.environ, POSTGRES_PASSWORD=keys["admin"]),
        check=True,
    )
else:
    subprocess.run(["docker", "start", NAME], check=True)
for _ in range(45):
    if not subprocess.run(
        ["docker", "exec", NAME, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"],
        stdout=subprocess.DEVNULL,
    ).returncode:
        break
    time.sleep(1)
else:
    raise RuntimeError("PostgreSQL unavailable")
sql = """
BEGIN;
REVOKE ALL ON DATABASE haohu FROM public;
CREATE SCHEMA IF NOT EXISTS studio;
CREATE TABLE IF NOT EXISTS studio.reviews(
  exercise text primary key,scenario text not null,entry text not null,
  approved_steps text not null,returned integer not null, refund_fen bigint not null,
  gross_fen bigint not null,variable_fen bigint not null,contribution_fen bigint not null,
  unallocated_fen bigint not null, snapshot text not null,
  CHECK (entry IN ('native','agent')), CHECK (gross_fen-variable_fen=contribution_fen)
);
"""
for role in ("writer", "reader"):
    sql += f"""
    DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='{role}')
      THEN CREATE ROLE {role} LOGIN PASSWORD '{keys[role]}'; END IF; END $$;
    GRANT CONNECT ON DATABASE haohu TO {role};
    GRANT USAGE ON SCHEMA studio TO {role};
    GRANT SELECT ON studio.reviews TO {role};
    """
sql += "GRANT INSERT ON studio.reviews TO writer; COMMIT;"
# Use stdin. Keep passwords and raw errors outside the console.
result = subprocess.run(
    [
        "docker",
        "exec",
        "-i",
        NAME,
        "psql",
        "-X",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        "postgres",
        "-d",
        "haohu",
    ],
    input=sql,
    text=True,
    capture_output=True,
)
if result.returncode:
    raise RuntimeError("Feed schema bootstrap failed")
print("Haohu projection ready")
