"""Install the platform-specific local receipt reader; no document is sent anywhere."""
import subprocess
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[2]
python = root / ".local/engine/bin/python"
if not python.exists():
    raise SystemExit("请先运行 pnpm modeling:setup 安装 Excel 识别依赖")
subprocess.run([python, "-I", "-c", "import openpyxl, defusedxml, pypdf"], check=True)
if sys.platform == "linux":
    for exe in ("pdftotext", "pdftoppm", "prlimit"):
        if not Path("/usr/bin", exe).is_file():
            raise SystemExit("Linux 缺少本机工具 " + exe + "；请安装 poppler-utils 与 util-linux")
    subprocess.run([python, "-m", "pip", "install", "-r", root / "scripts/proofs/requirements-linux.txt"], check=True)
    check = """
import hashlib, json, sys
from pathlib import Path
from importlib.metadata import version
from importlib.util import find_spec
pins = json.loads(Path(sys.argv[1]).read_text())
assert version("rapidocr-onnxruntime") == pins["distribution"].split("==")[1]
base = Path(find_spec("rapidocr_onnxruntime").origin).parent / "models"
for name, digest in pins["models"].items():
    with (base / name).open("rb") as f:
        assert hashlib.file_digest(f, "sha256").hexdigest() == digest, "OCR weight checksum mismatch"
import onnxruntime
onnxruntime.disable_telemetry_events()
from rapidocr_onnxruntime import RapidOCR
from PIL import Image
RapidOCR(intra_op_num_threads=1, inter_op_num_threads=1)
"""
    subprocess.run([python, "-I", "-c", check, root / "scripts/proofs/weights-linux.json"], check=True)
    print("Linux 本机凭证识别组件已就绪（RapidOCR CPU + Poppler）")
elif sys.platform == "darwin":
    out = root / ".local/bin/proof-reader"
    out.parent.mkdir(parents=True, exist_ok=True)
    frameworks = ["Foundation", "Cocoa", "PDFKit", "Vision", "CoreText", "ImageIO", "CoreGraphics"]
    subprocess.run(
        ["clang", "-O2", "-fobjc-arc", *[arg for name in frameworks for arg in ("-framework", name)],
         root / "scripts/proofs/reader.m", "-o", out],
        check=True,
    )
    print("macOS 本机凭证识别组件已就绪")
else:
    raise SystemExit("仅支持 macOS 或 Linux 本机凭证识别")
