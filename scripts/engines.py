"""Start the optional single-owner engine lab after the local Zhimai pilot."""

import argparse
import hashlib
import json
import os
import subprocess as sp
import sys
import time
import urllib.request

from local import BASE, HOME, ENV, PG, HOST, NODE, cmd, pgstatus, portfree, secret

UPSTREAM = HOME / "upstream"
HELIX = UPSTREAM / "helix-foundry-2ce501bded6a76110ca212a47a4f5a382897c8bd"
NV = UPSTREAM / "nv"
PYTHON = NV / ".runtime19/bin/python"
CONFIG = HOME / "nv19.json"
NETWORK = "ontology19_default"
os.umask(0o077)


def available(url):
    try:
        with urllib.request.urlopen(url, timeout=6) as response:
            return response.status == 200
    except OSError:
        return False


def checked(path, target, digest):
    if target.is_dir():
        return
    archive = UPSTREAM / path
    if hashlib.sha256(archive.read_bytes()).hexdigest() != digest:
        raise RuntimeError("Unexpected archive digest for " + path)
    target.mkdir(parents=True)
    sp.run(["tar", "-xzf", archive, "-C", target, "--strip-components=1"], check=True)


def launch(key, directory, args, port, health, extra):
    url = f"http://127.0.0.1:{port}/{health}"
    if available(url):
        return
    portfree(port)
    env = {**ENV, "HOME": os.environ["HOME"], **extra}
    with (HOME / f"{key}.log").open("ab") as log:
        child = sp.Popen(
            args,
            cwd=directory,
            env=env,
            stdout=log,
            stderr=sp.STDOUT,
            stdin=sp.DEVNULL,
            start_new_session=True,
        )
    (HOME / f"{key}.pid").write_text(str(child.pid))
    for _ in range(100):
        if child.poll() is not None:
            break
        if available(url):
            return
        time.sleep(1)
    raise RuntimeError(f"Cannot start {key}. Check its local log.")


def nvidia(install):
    if install:
        checked(
            "nvidia.tar.gz",
            NV,
            "b21bbd20ec9e011ca9c4d7ab7fbe4bf0e7258f8470482e85efadcc2c265777f3",
        )
        sp.run(
            [
                "uv",
                "sync",
                "--python",
                "3.12",
                "--frozen",
                "--no-dev",
                "--no-install-project",
            ],
            cwd=NV,
            env=dict(os.environ, UV_PROJECT_ENVIRONMENT=".runtime19"),
            check=True,
        )
        sp.run(
            [
                "npx",
                "--yes",
                "pnpm@10.34.3",
                "install",
                "--frozen-lockfile",
                "--ignore-scripts",
            ],
            cwd=NV / "frontend",
            check=True,
        )

    def sql(query, database="postgres"):
        return cmd(
            [
                "psql",
                "-X",
                "-h",
                HOST,
                "-p",
                str(PG),
                "-U",
                "studio_owner",
                "-d",
                database,
                "-v",
                "ON_ERROR_STOP=1",
                "-Atq",
            ],
            {"PGPASSWORD": secret("owner")},
            input=query,
            text=True,
            capture_output=True,
        ).stdout.strip()

    name = "velaris_nv19"
    if not CONFIG.exists():
        if (
            not install
            or sql("SELECT 1 FROM pg_database WHERE datname='velaris_nv19'")
            or sql("SELECT 1 FROM pg_roles WHERE rolname='velaris_nv19'")
        ):
            raise RuntimeError("A new isolated database is required for first install")
        pwd = secret("nv19db")
        if not pwd.isalnum():
            raise RuntimeError("Invalid generated password")
        sql(
            f"CREATE USER {name} PASSWORD '{pwd}'; CREATE DATABASE {name} OWNER {name};"
            f"REVOKE CONNECT ON DATABASE {name} FROM PUBLIC;"
        )
        CONFIG.write_text(
            json.dumps(
                dict(
                    POSTGRES_HOST=HOST,
                    POSTGRES_PORT=str(PG),
                    POSTGRES_USER=name,
                    POSTGRES_PASSWORD=pwd,
                    POSTGRES_DATABASE=name,
                    AUTH_SECRET=secret("nv19auth"),
                    PYTHONPATH=str(NV),
                    NEXT_TELEMETRY_DISABLED="1",
                    AUTO_ONTOLOGY_ADMIN_EMAIL="studio@local.example",
                    AUTO_ONTOLOGY_ADMIN_PASSWORD=secret("nv19-admin"),
                    AUTH_URL="http://127.0.0.1:39897",
                    BETTER_AUTH_URL="http://127.0.0.1:39897",
                )
            )
        )
    config = json.loads(CONFIG.read_text())
    if (
        config["POSTGRES_DATABASE"] != name
        or config["POSTGRES_HOST"] != HOST
        or config["POSTGRES_PORT"] != str(PG)
    ):
        raise RuntimeError("Database must match this local lab")
    env = {**ENV, **config}
    if install:
        sql(
            "CREATE EXTENSION IF NOT EXISTS pg_trgm; CREATE EXTENSION IF NOT EXISTS vector;",
            name,
        )
        with (HOME / "nv19-bootstrap.log").open("w") as log:
            sp.run(
                [NV / ".runtime19/bin/alembic", "upgrade", "head"],
                cwd=NV,
                env=env,
                check=True,
                stdout=log,
                stderr=sp.STDOUT,
            )
            for step in (["generate"], ["db", "push"]):
                sp.run(
                    ["node_modules/.bin/prisma", *step],
                    cwd=NV / "frontend",
                    env=env,
                    check=True,
                    stdout=log,
                    stderr=sp.STDOUT,
                )
    gateway = sp.check_output(
        [
            PYTHON,
            "-c",
            "from auto_ontology.infra.gateway_auth import gateway_token;"
            "print(gateway_token() or '')",
        ],
        cwd=NV,
        env=env,
    ).strip()
    if not gateway:
        raise RuntimeError("NVIDIA gateway credential missing")
    (HOME / "nv-gateway.key").write_bytes(gateway)
    launch(
        "nv19",
        NV,
        [
            PYTHON,
            "-m",
            "uvicorn",
            "auto_ontology.server.__main__:create_app",
            "--factory",
            "--host",
            HOST,
            "--port",
            "39896",
        ],
        39896,
        "api/health/live",
        config,
    )
    launch(
        "nv19ui",
        NV / "frontend",
        ["node_modules/.bin/next", "dev", "--hostname", HOST, "-p", "39897"],
        39897,
        "login",
        dict(config, PYTHON_API_URL="http://127.0.0.1:39896"),
    )


def helix(install, gemini):
    if install:
        checked(
            "helix.tar.gz",
            HELIX,
            "5b3865c6499b72bb423420b3d7ec0d58f11911bf38ae1868daaa5f2284cd3d4c",
        )
    compose = HELIX / "local/studio.yaml"
    source = (HELIX / "local/compose.yaml").read_text()
    compose.write_text(
        source.replace("127.0.0.1:3000:3000", "127.0.0.1:39893:3000").replace(
            "http://localhost:3000", "http://127.0.0.1:39893"
        )
    )
    env = dict(
        ENV,
        HOME=os.environ["HOME"],
        DOCKER_CONTEXT=os.environ.get("DOCKER_CONTEXT", "colima-ontology19"),
        COMPOSE_FILE=str(compose),
        COMPOSE_PROJECT_NAME="ontology19",
        FOUNDRY_MCP_PORT="39894",
        FOUNDRY_TELEMETRY="off",
        DO_NOT_TRACK="1",
    )

    def docker(*args, **kwargs):
        return sp.run(["docker", *args], env=env, check=True, **kwargs)

    docker(
        "compose",
        "up",
        "-d",
        "--no-build",
        "--pull",
        "missing" if install else "never",
        "site",
        "foundry",
        "ontology-agent",
    )
    token = docker(
        "compose", "exec", "-T", "site", "cat", "/secrets/site-token", stdout=sp.PIPE
    ).stdout
    if not token.strip():
        raise RuntimeError("Missing Helix site token")
    (HOME / "foundry19.key").write_bytes(token)
    sp.run([sys.executable, "scripts/engine-feed.py"], env=env, check=True)
    if gemini:
        label = "velaris-budget19"
        existing = docker(
            "ps", "-a", "--filter", "name=^/" + label + "$", "-q", stdout=sp.PIPE
        ).stdout
        if existing:
            docker("start", label)
        else:
            image = (
                docker("compose", "images", "-q", "site", stdout=sp.PIPE)
                .stdout.decode()
                .splitlines()[0]
            )
            docker(
                "run",
                "-d",
                "--name",
                label,
                "--network",
                NETWORK,
                "--cap-drop=ALL",
                "--security-opt=no-new-privileges",
                "--read-only",
                "--restart",
                "unless-stopped",
                "--entrypoint",
                "node",
                image,
                "--input-type=module",
                "-e",
                (BASE / "integrations/engines/gemini-budget.mjs").read_text(),
            )
    for _ in range(30):
        if available("http://127.0.0.1:39893/ask"):
            break
        time.sleep(1)
    cmd([NODE, "scripts/link-foundry.mjs", *(["--gemini"] if gemini else [])])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--install",
        action="store_true",
        help="Extract pinned archives and install dependencies",
    )
    parser.add_argument(
        "--gemini",
        action="store_true",
        help="Use the 97api adapter. Provider calls can incur fees.",
    )
    args = parser.parse_args()
    os.chdir(BASE)
    if not pgstatus():
        raise RuntimeError("Start Studio first")
    nvidia(args.install)
    helix(args.install, args.gemini)
