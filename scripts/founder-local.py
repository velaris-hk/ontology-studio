"""Optional single-owner Chinese Helix client, isolated on loopback."""
import os
import shutil
import sys
from local import HOME, HOST, alive, run, stop

name = "founder-zh"
site = HOME / "founder-site"
build = site / ".next-zh"
dist = build / "standalone"
port = 39906


def start():
    token = HOME / "foundry19.key"
    if token.is_symlink() or not token.is_file() or token.stat().st_mode & 0o077:
        raise SystemExit("Expected owner-only local Helix key")
    if not (dist / "server.js").is_file():
        raise SystemExit("Build the pinned Chinese site first")
    if alive(name):
        stop(name)
    shutil.copytree(site / "public", dist / "public", dirs_exist_ok=True)
    shutil.copytree(build / "static", dist / build.name / "static", dirs_exist_ok=True)
    # Next overwrites its process title. Keep a parent with the local runner's
    # marker so stop() recognizes and terminates only this process group.
    launcher = 'const r=require("node:child_process").spawnSync(process.execPath, ["server.js"], {stdio:"inherit"});process.exit(r.status??1)'
    run(name, port, ["-e", launcher], dist, {
        "PORT": str(port),
        "HOSTNAME": HOST,
        "HELIX_WFE_ORIGIN": "http://127.0.0.1:39894",
        "FOUNDRY_ORIGIN": f"http://{HOST}:{port}",
        "FOUNDRY_LOCAL_TOKEN_FILE": str(token),
        "FOUNDRY_TELEMETRY": "off",
        "NEXT_TELEMETRY_DISABLED": "1",
        "DO_NOT_TRACK": "1",
    }, "/")


if __name__ == "__main__":
    if sys.argv[1:] == ["stop"]:
        stop(name)
    elif sys.argv[1:] == ["start"]:
        os.umask(0o077)
        start()
    else:
        raise SystemExit("Use start or stop")
