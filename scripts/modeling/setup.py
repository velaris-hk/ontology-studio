"""Install pinned local modeling engines. No uploaded files are read or sent."""

from pathlib import Path
import argparse
import hashlib
import json
import os
import platform
import shutil
import subprocess
import sys
import tarfile
import tempfile

BASE = Path(__file__).resolve().parents[2]
LOCAL = BASE / ".local"
SOURCE = BASE / "integrations/modeling"
UPSTREAM = LOCAL / "upstream"
BIN = LOCAL / "bin"
PY = LOCAL / "engine/bin/python"
OA = "a25d1a843ecc18c63677745f8a00202b2dd75976"
NV = "70e75e5b3ea1ee206a9c6e32518574e14f301016"
MLX = "3b1b1768f8f8cf8351c712464f906e86c2b8269e"
WEIGHTS = json.loads(Path(__file__).with_name("weights.json").read_text())
ARCHIVES = {
    "oa": (
        "gogoymh/ontology-anything",
        OA,
        "c736c14e80849386400bd0224d61e9f9e992c662e78c23f07e138bf8d428a246",
    ),
    "nvidia": (
        "NVIDIA/auto-ontology",
        NV,
        "b21bbd20ec9e011ca9c4d7ab7fbe4bf0e7258f8470482e85efadcc2c265777f3",
    ),
}


def run(*args, cwd=BASE, **env):
    subprocess.run(args, cwd=cwd, env={**os.environ, **env}, check=True)


def matches(file, digest):
    if not file.is_file():
        return False
    with file.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest() == digest


def fetch(url, file, digest):
    if matches(file, digest):
        return
    file.parent.mkdir(exist_ok=True, parents=True)
    part = file.with_name(file.name + ".part")
    run(
        "curl",
        "--fail",
        "--location",
        "--show-error",
        "--proto",
        "=https",
        "--retry",
        "3",
        "--output",
        part,
        url,
    )
    if not matches(part, digest):
        raise SystemExit(f"Unexpected SHA-256 for {file.name}. Installation stopped.")
    part.replace(file)


def sources(key):
    repo, revision, digest = ARCHIVES[key]
    file = UPSTREAM / (key + ".tar.gz")
    fetch(f"https://codeload.github.com/{repo}/tar.gz/{revision}", file, digest)
    dest = UPSTREAM / (key + "-" + revision)
    if not dest.exists():
        with tempfile.TemporaryDirectory(dir=UPSTREAM) as d:
            with tarfile.open(file) as archive:
                archive.extractall(d, filter="data")
            Path(d, repo.split("/")[1] + "-" + revision).rename(dest)
    return dest


def verify(deep):
    for tool in ("ontology-anything", "oa-convert"):
        if not os.access(BIN / tool, os.X_OK):
            raise SystemExit("Missing " + tool)
    run(BIN / "ontology-anything", "--version")
    run(
        PY,
        "-B",
        "-s",
        "-c",
        "import nvidia_semantic,openpyxl,xlrd,defusedxml"
        + (", mlx_lm" if deep else ""),
        cwd=SOURCE,
        HF_HUB_OFFLINE="1",
    )
    if deep:
        for name, digest in WEIGHTS.items():
            if not matches(LOCAL / "qwen" / name, digest):
                raise SystemExit("Missing or incorrect model file " + name)
    print(
        "Checked local Ontology Anything + NVIDIA semantic module"
        + (" + MLX weights" if deep else "")
    )


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument(
        "--mlx",
        action="store_true",
        help="Also install Qwen3 1.7B 4bit for Apple Silicon",
    )
    p.add_argument(
        "--verify",
        action="store_true",
        help="Check an existing installation without downloads",
    )
    p.add_argument(
        "--upstream",
        action="store_true",
        help="Also verify the vendored NVIDIA definitions against the upstream archive",
    )
    opt = p.parse_args()
    if sys.version_info < (3, 12):
        p.error("Use Python 3.12+ (tested with Python 3.13).")
    if opt.mlx and (sys.platform != "darwin" or platform.machine() != "arm64"):
        p.error(
            "This MLX profile is for Apple Silicon macOS. Omit --mlx for standard mode."
        )
    if opt.verify:
        return verify(opt.mlx)
    os.umask(0o077)
    BIN.mkdir(parents=True, exist_ok=True)
    if not PY.exists():
        run(
            "uv",
            "venv",
            "--python",
            sys.executable,
            LOCAL / "engine",
            "--no-python-downloads",
        )
    run(
        "uv",
        "pip",
        "install",
        "--python",
        PY,
        "-r",
        SOURCE / ("requirements-mlx.txt" if opt.mlx else "requirements.txt"),
    )
    if opt.upstream:
        with tempfile.TemporaryDirectory(dir=LOCAL) as tmp:
            run(
                sys.executable,
                BASE / "scripts/modeling/vendor_nv.py",
                sources("nvidia"),
                tmp,
            )
            for name in ("NVIDIA-LICENSE", "NVIDIA-NOTICE", "nvidia_semantic.py"):
                if Path(tmp, name).read_bytes() != (SOURCE / name).read_bytes():
                    raise SystemExit("Upstream verification failed for " + name)
            print("NVIDIA definitions match the pinned archive.")
    oa = sources("oa")
    for tool, args in (("ontology-anything", ()), ("oa-convert", ("-p", "oa-convert"))):
        run(
            "cargo",
            "build",
            "--locked",
            *args,
            "--bin",
            tool,
            "-j",
            "5",
            cwd=oa,
            CARGO_PROFILE_DEV_DEBUG="0",
            CARGO_INCREMENTAL="0",
            CARGO_TARGET_DIR=str(oa / "target"),
        )
        shutil.copy2(oa / "target/debug" / tool, BIN / tool)
    if opt.mlx:
        for name, digest in WEIGHTS.items():
            fetch(
                "https://huggingface.co/mlx-community/Qwen3-1.7B-4bit/resolve/"
                + MLX
                + "/"
                + name,
                LOCAL / "qwen" / name,
                digest,
            )
    verify(opt.mlx)


if __name__ == "__main__":
    main()
