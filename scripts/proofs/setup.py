"""Build the local reader using the system frameworks and reuse the modeling virtualenv."""
import subprocess
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[2]
if sys.platform != "darwin":
    raise SystemExit("图片及 PDF 识别需要 macOS、Vision 和 PDFKit")
python = root / ".local/engine/bin/python"
if not python.exists():
    raise SystemExit("请先运行 pnpm modeling:setup 安装 Excel 识别依赖")
subprocess.run([python, "-I", "-c", "import openpyxl, defusedxml"], check=True)
out = root / ".local/bin/proof-reader"
out.parent.mkdir(parents=True, exist_ok=True)
frameworks = ["Foundation", "Cocoa", "PDFKit", "Vision", "CoreText", "ImageIO", "CoreGraphics"]
subprocess.run(
    ["clang", "-O2", "-fobjc-arc", *[arg for name in frameworks for arg in ("-framework", name)],
     root / "scripts/proofs/reader.m", "-o", out],
    check=True,
)
print("本机凭证识别组件已就绪")
