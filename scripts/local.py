"""Local development only. Never inherit an external database URL or Paperclip profile."""

import os
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

BASE = Path(__file__).resolve().parents[1]
HOME = BASE / ".local"
HOST = "127.0.0.1"
PG = int(os.environ.get("STUDIO_PG_PORT", "55473"))
PC = int(os.environ.get("STUDIO_PC_PORT", "39851"))
WEB = int(os.environ.get("STUDIO_PORT", "39850"))
PAPER = Path(os.environ.get("PAPERCLIP_DIR", BASE.parent / "paperclip-zh")).resolve()


def find_node():
    candidates = [os.environ.get("NODE24"), shutil.which("node")]
    if shutil.which("pnpm"):
        candidates.append(str(Path(shutil.which("pnpm")).parent / "node"))
    for exe in candidates:
        if (
            exe
            and Path(exe).is_file()
            and int(
                subprocess.check_output(
                    [exe, "-p", "process.versions.node.split('.')[0]"]
                ).strip()
            )
            >= 24
        ):
            return exe
    raise RuntimeError("Select Node 24+ or set NODE24=/absolute/path/to/node")


NODE = find_node()
os.umask(0o077)
HOME.mkdir(exist_ok=True, mode=0o700)
ENV = {
    "PATH": str(Path(NODE).parent) + os.pathsep + os.environ["PATH"],
    "HOME": str(HOME),
    "LANG": "en_US.UTF-8",
    "TZ": "Asia/Shanghai",
    "TMPDIR": os.environ.get("TMPDIR", "/tmp"),
    "NO_PROXY": HOST + ",localhost",
}
# Pass only operator-selected execution controls to the local service.
for setting in ("STUDIO_TASK_SLOTS", "STUDIO_WORKER_SPACE", "STUDIO_REQUIRE_CONTAINER", "STUDIO_SANDBOX_IMAGE", "DOCKER_CONTEXT", "DOCKER_CONFIG"):
    if setting in os.environ:
        ENV[setting] = os.environ[setting]
DATA = str(HOME / "pg")


def cmd(args, extra=None, **kwargs):
    return subprocess.run(
        args, cwd=BASE, env={**ENV, **(extra or {})}, check=True, **kwargs
    )


def secret(key):
    p = HOME / (key + ".key")
    if not p.exists():
        p.write_text(secrets.token_hex(24))
    return p.read_text().strip()


def dsn(user):
    return f"postgresql://{user}:{secret(user)}@{HOST}:{PG}/{user}"


def portfree(port):
    with socket.socket() as s:
        try:
            # A stopped local API can still have client sockets in TIME_WAIT.
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            s.bind((HOST, port))
            s.listen(1)
        except OSError:
            raise RuntimeError(
                f"Local port {port} already occupied. Refusing to reuse an unrelated service."
            )


def pgstatus():
    return (HOME / "pg/PG_VERSION").exists() and subprocess.run(
        ["pg_ctl", "-D", DATA, "status"],
        env=ENV,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    ).returncode == 0


def postgres():
    owner = secret("owner")
    if not (HOME / "pg/PG_VERSION").exists():
        portfree(PG)
        cmd(
            [
                "initdb",
                "--no-locale",
                "-E",
                "UTF8",
                "-U",
                "studio_owner",
                "--auth=scram-sha-256",
                "--pwfile",
                str(HOME / "owner.key"),
                "-D",
                DATA,
            ],
            stdout=subprocess.DEVNULL,
        )
    if not pgstatus():
        portfree(PG)
        cmd(
            [
                "pg_ctl",
                "-D",
                DATA,
                "-o",
                f"-h {HOST} -p {PG} -c unix_socket_directories=''",
                "-l",
                str(HOME / "postgres.log"),
                "-w",
                "start",
            ]
        )

    def query(q):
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
                "postgres",
                "-v",
                "ON_ERROR_STOP=1",
                "-Atq",
            ],
            {"PGPASSWORD": owner},
            input=q,
            text=True,
            stdout=subprocess.PIPE,
        ).stdout.strip()

    for user in ["studio", "studio_test", "zhimai"]:
        if not query(f"SELECT 1 FROM pg_roles WHERE rolname='{user}'"):
            query(f"CREATE ROLE {user} LOGIN PASSWORD '{secret(user)}'")
        if not query(f"SELECT 1 FROM pg_database WHERE datname='{user}'"):
            query(f"CREATE DATABASE {user} OWNER {user}")
        query(f"REVOKE CONNECT ON DATABASE {user} FROM PUBLIC")


def alive(name):
    path = HOME / (name + ".pid")
    if not path.exists():
        return None
    pid = int(path.read_text())
    check = subprocess.run(
        ["ps", "-p", str(pid), "-o", "command="], capture_output=True, text=True
    )
    if str(HOME / (name + ".marker")) in check.stdout:
        return pid


def stop(name):
    pid = alive(name)
    if pid:
        os.killpg(pid, signal.SIGTERM)
        for _ in range(70):
            if not alive(name):
                return
            time.sleep(0.1)
        raise RuntimeError(name + " did not shut down")


def run(name, port, args, cwd, extra, health):
    if not alive(name):
        portfree(port)
        with (HOME / (name + ".log")).open("ab") as stream:
            proc = subprocess.Popen(
                [NODE, *args, str(HOME / (name + ".marker"))],
                cwd=cwd,
                env={**ENV, **extra},
                start_new_session=True,
                stdin=subprocess.DEVNULL,
                stdout=stream,
                stderr=stream,
            )
        (HOME / (name + ".pid")).write_text(str(proc.pid))
    for _ in range(150):
        try:
            with urllib.request.urlopen(
                f"http://{HOST}:{port}" + health, timeout=1
            ) as res:
                if res.status == 200:
                    print(f"{name} ready at http://{HOST}:{port}", flush=True)
                    return
        except Exception:
            pass
        if not alive(name):
            break
        time.sleep(0.5)
    raise RuntimeError(f"Check .local/{name}.log")


def paper():
    if not (PAPER / "packages/plugins/plugin-zhimai-org/dist/worker.js").exists():
        raise RuntimeError("Build the Zhimai org plugin in PAPERCLIP_DIR first")
    run(
        "paperclip",
        PC,
        ["--import", "tsx", "src/index.ts"],
        PAPER / "server",
        {
            "PAPERCLIP_HOME": str(HOME / "paperclip"),
            "PAPERCLIP_INSTANCE_ID": "studio",
            "PAPERCLIP_DEPLOYMENT_MODE": "local_trusted",
            "PAPERCLIP_DEPLOYMENT_EXPOSURE": "private",
            "HOST": HOST,
            "PORT": str(PC),
            "DATABASE_URL": dsn("zhimai"),
            "SERVE_UI": "true",
            "PAPERCLIP_AGENT_JWT_SECRET": secret("agent-jwt"),
            "PAPERCLIP_API_URL": f"http://{HOST}:{PC}",
            "PAPERCLIP_MIGRATION_AUTO_APPLY": "true",
            "HEARTBEAT_SCHEDULER_ENABLED": "false",
            "PAPERCLIP_TELEMETRY_DISABLED": "true",
            "NODE_ENV": "development",
        },
        "/api/health",
    )


def configure_ai(extra):
    # Opt in once per local installation. Never forward keys to the host or provisioner.
    choice = HOME / "ai-provider"
    provider = os.environ.get("STUDIO_AI_PROVIDER") or (
        choice.read_text().strip() if choice.exists() else
        ("anthropic" if os.environ.get("STUDIO_ACCESS_AI") == "1" else "off")
    )
    if provider == "off":
        return
    if provider == "97api":
        extra["STUDIO_AI_PROVIDER"] = provider
        for setting, path in (("API97_GEMINI_KEY", "api97-gemini.key"), ("API97_BASE_URL", "api97-base")):
            filename = HOME / path
            if os.environ.get(setting):
                extra[setting] = os.environ[setting]
            elif filename.is_file():
                if setting.endswith("_KEY") and (filename.is_symlink() or filename.stat().st_mode & 0o077):
                    raise RuntimeError("Restrict access to the private key file first")
                extra[setting] = filename.read_text().strip()
        if os.environ.get("STUDIO_AI_MODEL"):
            extra["STUDIO_AI_MODEL"] = os.environ["STUDIO_AI_MODEL"]
        return
    if provider not in ("gemini", "anthropic"):
        raise RuntimeError("STUDIO_AI_PROVIDER must be gemini, 97api, anthropic or off")
    extra["STUDIO_AI_PROVIDER"] = provider
    names = ("STUDIO_AI_MODEL", "ZHIMAI_KNOWLEDGE_MODEL", "ZHIMAI_GEMINI_KEY", "GEMINI_API_KEY") if provider == "gemini" else (
        "ANTHROPIC_BASE_URL", "ANTHROPIC_MODEL", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY"
    )
    for key in names:
        if os.environ.get(key):
            extra[key] = os.environ[key]


def main(action):
    if action == "rehost":
        stop("paperclip")
        action = "start"
    if action == "stop":
        stop("studio_test")
        stop("studio")
        stop("paperclip")
        if pgstatus():
            cmd(["pg_ctl", "-D", DATA, "-m", "fast", "-w", "stop"])
        return
    if action == "status":
        print(
            {
                "postgres": pgstatus(),
                "paperclip": alive("paperclip"),
                "studio": alive("studio"),
            }
        )
        return
    postgres()
    if action == "db":
        return
    if action == "runtime-test":
        cmd([NODE, "--test", "tests/runtime.test.ts"], {"DATABASE_URL": dsn("studio_test")})
        return
    if action == "governance-test":
        cmd([NODE, "--test", "tests/governance.test.ts"], {"DATABASE_URL": dsn("studio_test")})
        return
    if action == "autonomy-test":
        cmd([NODE, "--test", "tests/autonomy.test.ts"], {"DATABASE_URL": dsn("studio_test")})
        return
    if action == "market-test":
        cmd([NODE, "--test", "tests/market.test.ts"], {"DATABASE_URL": dsn("studio_test")})
        cmd([NODE, "tests/market-cli.mjs"], {"DATABASE_URL": dsn("studio_test")})
        return
    if action == "flows-test":
        cmd([NODE, "--test", "tests/flows.test.ts"], {"DATABASE_URL": dsn("studio_test")})
        return
    if action == "modules-test":
        cmd([NODE, "--test", "tests/modules-access.test.ts"], {"DATABASE_URL": dsn("studio_test")})
        return
    if action == "semantic-goals-test":
        cmd([NODE, "--test", "tests/semantic-goals.test.ts"], {"DATABASE_URL": dsn("studio_test")})
        return
    if action == "semantic-operations-test":
        cmd([NODE, "--test", "tests/semantic-operations.test.ts"], {"DATABASE_URL": dsn("studio_test")})
        return
    if action == "semantic-optimization-test":
        cmd([NODE, "--test", "tests/semantic-optimization.test.ts"], {"DATABASE_URL": dsn("studio_test")})
        return
    if action == "learning-test":
        cmd([NODE, "--test", "tests/learning.test.ts"], {"DATABASE_URL": dsn("studio_test")})
        return
    if action == "semantics-test":
        cmd([NODE, "--test", "tests/semantics.test.ts"], {"DATABASE_URL": dsn("studio_test")})
        return
    if action == "enterprise-test":
        cmd([NODE, "--test", "tests/workspace.test.ts"], {"DATABASE_URL": dsn("studio_test")})
        return
    if action == "foundry-test":
        cmd([NODE, "--test", "tests/foundry.test.ts"], {"DATABASE_URL": dsn("studio_test")})
        return
    if action == "implementation-test":
        cmd([NODE, "--test", "tests/implementation.test.ts"], {"DATABASE_URL": dsn("studio_test")})
        return
    if action in ("communications-test", "communications-ui"):
        cmd([NODE, "--test", "tests/communications.test.ts"], {
            "DATABASE_URL": dsn("studio_test"),
            "STUDIO_CLOUD_UI": "1" if action == "communications-ui" else "0",
            "CHROME_BIN": os.environ.get("CHROME_BIN", ""),
        })
        return
    if action in ("communications-pair", "communications-confirm", "communications-receipts"):
        cmd([NODE, "tests/job-chat-lab.mjs", action], {"DATABASE_URL": dsn("studio"), "ZHIMAI_ORIGIN": f"http://{HOST}:{PC}", "STUDIO_PORT": str(WEB)})
        return
    if action == "jobs-test":
        cmd([NODE, "--test", "tests/jobs.test.ts"], {"DATABASE_URL": dsn("studio_test")})
        return
    if action == "center-test":
        cmd([NODE, "--test", "tests/center.test.ts"], {"DATABASE_URL": dsn("studio_test")})
        return
    if action == "access-test":
        cmd([NODE, "--test", "tests/access.test.ts"], {"DATABASE_URL": dsn("studio_test")})
        return
    if action == "org-test":
        cmd([NODE, "--test", "tests/organization.test.ts"], {"DATABASE_URL": dsn("studio_test")})
        return
    if action == "dispatch-test":
        cmd([NODE, "--test", "tests/dispatch.test.ts"], {"DATABASE_URL": dsn("studio_test")})
        return
    if action == "ops-test":
        cmd([NODE, "--test", "tests/operations.test.ts"], {"DATABASE_URL": dsn("studio_test")})
        return
    if action == "feeds-test":
        cmd([NODE, "--test", "tests/feeds.test.ts"], {"DATABASE_URL": dsn("studio_test")})
        return
    if action == "test":
        cmd(
            [
                NODE,
                "--test",
                "tests/core.test.ts",
                "tests/proposals.test.ts",
                "tests/execution.test.ts",
            ],
            {"DATABASE_URL": dsn("studio_test")},
        )
        return
    if action in ("ui-test", "modeling-test", "canvas-test", "feeds-ui", "ops-ui", "dispatch-ui", "org-ui", "access-ui", "center-ui", "jobs-ui", "dialogue-ui", "semantic-goals-ui", "semantic-operations-ui", "semantic-optimization-ui", "learning-ui", "semantics-ui", "implementation-ui", "workspace-ui", "enterprise-ui", "modules-ui", "flows-ui", "language-ui", "market-ui", "autonomy-ui"):
        testport = int(os.environ.get("STUDIO_TEST_PORT", "39852"))
        portfree(testport)
        cmd([NODE, "scripts/build.mjs"])
        market_ai = action in ("market-ui", "autonomy-ui") and os.environ.get("STUDIO_MARKET_AI") == "1"
        planner = {}
        if market_ai:
            configure_ai(planner)
        run(
            "studio_test",
            testport,
            [{"jobs-ui": "tests/jobs-provider.mjs", "dialogue-ui": "tests/dialogue-provider.mjs"}.get(action, "src/server.ts")],
            BASE,
            {
                **planner,
                "STUDIO_REQUIRE_CERTIFICATE":"1" if action=="autonomy-ui" else "0",
                "STUDIO_STARTER": "empty" if action in ("modules-ui", "flows-ui", "language-ui", "market-ui", "autonomy-ui") else "pilot",
                "STUDIO_APP_DIR": str(HOME / "test_apps"),
                "PORT": str(testport),
                "DATABASE_URL": dsn("studio_test"),
                "LOCAL_STUDIO": "1",
            },
            "/api/health",
        )
        try:
            cmd(
                [
                    NODE,
                    {
                        "ui-test": "tests/studio.mjs",
                        "feeds-ui": "tests/feed-center.mjs",
                        "ops-ui": "tests/ops-center.mjs",
                        "org-ui": "tests/organization.mjs",
                        "access-ui": "tests/iam.mjs",
                        "center-ui": "tests/center.mjs",
                        "jobs-ui": "tests/jobs-ui.mjs",
                        "dialogue-ui": "tests/dialogue-ui.mjs",
                        "semantic-goals-ui": "tests/semantic-goals-ui.mjs",
                        "semantic-operations-ui": "tests/semantic-operations-ui.mjs",
                        "semantic-optimization-ui": "tests/semantic-optimization-ui.mjs",
                        "learning-ui": "tests/learning-ui.mjs",
                        "semantics-ui": "tests/semantics-ui.mjs",
                        "implementation-ui": "tests/implementation.mjs",
                        "workspace-ui": "tests/workspace.mjs",
                        "modules-ui": "tests/modules-ui.mjs",
                        "flows-ui": "tests/flows-ui.mjs",
                        "language-ui": "tests/language-ui.mjs",
                        "autonomy-ui": "tests/market-ui.mjs",
                        "market-ui": "tests/market-ui.mjs",
                        "enterprise-ui": "tests/workspace-enterprise.mjs",
                        "dispatch-ui": "tests/dispatch.mjs",
                        "modeling-test": "tests/modeling.mjs",
                        "canvas-test": "tests/canvas.mjs",
                    }[action],
                ],
                {
                    "STUDIO_APP_DIR": str(HOME / "test_apps"),
                    "STUDIO_PORT": str(testport),
                    "STUDIO_AUTONOMY": "1" if action=="autonomy-ui" else "0",
                    "STUDIO_MARKET_AI": "1" if market_ai else "0",
                    "CHROME_BIN": os.environ.get("CHROME_BIN", ""),
                    "MODELING_DEEP": os.environ.get("MODELING_DEEP", "0"),
                },
            )
        finally:
            stop("studio_test")
        return
    if action != "standalone":
        paper()
    if action == "paper":
        return
    extra = {"PORT": str(WEB), "DATABASE_URL": dsn("studio"), "LOCAL_STUDIO": "1"}
    if action != "standalone":
        extra["ZHIMAI_ORIGIN"] = f"http://{HOST}:{PC}"
        if os.environ.get("HAOHU_CATALOG"):
            extra["HAOHU_CATALOG"] = str(Path(os.environ["HAOHU_CATALOG"]).resolve())
        cmd(
            [
                NODE,
                "--import",
                str(PAPER / "server/node_modules/tsx/dist/loader.mjs"),
                "scripts/provision.mjs",
                str(PAPER),
            ],
            extra,
        )
    if action == "provision":
        return
    if os.environ.get("STUDIO_FOUNDRY_TARGETS"):
        extra["STUDIO_FOUNDRY_TARGETS"] = str(Path(os.environ["STUDIO_FOUNDRY_TARGETS"]).resolve())
    for key in ("STUDIO_STARTER", "STUDIO_MODULES", "STUDIO_SOLUTIONS", "STUDIO_BUILTIN_SOLUTIONS", "STUDIO_MARKET", "STUDIO_REQUIRE_CERTIFICATE"):
        if os.environ.get(key):
            extra[key] = os.environ[key]
    if extra.get("STUDIO_MODULES") or extra.get("STUDIO_MARKET"):
        extra.update({k: v for k, v in os.environ.items() if k.startswith("STUDIO_MODULE_KEY_")})
    configure_ai(extra)
    stop("studio")
    cmd([NODE, "scripts/build.mjs"])
    run("studio", WEB, ["src/server.ts"], BASE, extra, "/api/health")


if __name__ == "__main__":
    operation = sys.argv[1] if len(sys.argv) > 1 else "start"
    if operation not in [
        "start",
        "paper",
        "db",
        "standalone",
        "test",
        "status",
        "stop",
        "provision",
        "rehost",
        "ui-test",
        "modeling-test",
        "canvas-test",
        "feeds-test",
        "ops-test",
        "center-ui",
        "communications-test",
        "communications-ui",
        "communications-pair",
        "communications-confirm",
        "communications-receipts",
        "jobs-test",
        "jobs-ui",
        "dialogue-ui",
        "semantics-ui",
        "semantics-test",
        "semantic-goals-test",
        "semantic-goals-ui",
        "semantic-operations-test",
        "semantic-operations-ui",
        "semantic-optimization-test",
        "semantic-optimization-ui",
        "learning-test",
        "learning-ui",
        "center-test",
        "implementation-ui",
        "workspace-ui",
        "autonomy-ui",
        "autonomy-test",
        "runtime-test",
        "governance-test",
        "market-test",
        "market-ui",
        "flows-test",
        "flows-ui",
        "language-ui",
        "modules-test",
        "modules-ui",
        "enterprise-test",
        "enterprise-ui",
        "implementation-test",
        "foundry-test",
        "access-test",
        "access-ui",
        "org-test",
        "org-ui",
        "dispatch-test",
        "dispatch-ui",
        "ops-ui",
        "feeds-ui",
    ]:
        raise SystemExit("Unknown operation")
    main(operation)
