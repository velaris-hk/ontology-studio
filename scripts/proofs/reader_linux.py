"""Offline Linux receipt reader; the same bounded stdin/JSON contract as reader.m.
No source paths, ledger, case data, model service or generated values are used.
"""
import io
import json
import math
import re
import subprocess
import sys
import tempfile
import warnings
from pathlib import Path

LIMIT = 5 * 1024 * 1024
PIXELS = 20_000_000
MAX_DIM = 12000
BIN = Path("/usr/bin")
PDF_ACTIVE = re.compile(rb"/(?:JavaScript|JS|Launch|EmbeddedFiles?|OpenAction|Encrypt)\b")


def require(ok):
    if not ok:
        raise ValueError("invalid or unsupported voucher")


def run(name, args, data, limit):
    # Bound native PDF children, including decompression and output. The input
    # is passed on stdin, never a supplied filename or shell command.
    if not (BIN / "prlimit").is_file() or not (BIN / name).is_file():
        raise FileNotFoundError("reader dependency")
    with tempfile.TemporaryFile() as output:
        subprocess.run(
            [str(BIN / "prlimit"), "--as=805306368", "--cpu=8", f"--fsize={limit}",
             "--nofile=64", "--", str(BIN / name), *args],
            input=data, stdout=output, stderr=subprocess.DEVNULL,
            env={"PATH": "/usr/bin:/bin", "LANG": "C.UTF-8"},
            timeout=10, check=True,
        )
        require(output.tell() <= limit)
        output.seek(0)
        return output.read(limit + 1)


def pdf_pages(data):
    from pypdf import PdfReader
    require(data.startswith(b"%PDF-") and not PDF_ACTIVE.search(data))
    doc = PdfReader(io.BytesIO(data), strict=True)
    require(not doc.is_encrypted and 1 <= len(doc.pages) <= 6)
    for page in doc.pages:
        w, h = float(page.mediabox.width), float(page.mediabox.height)
        require(math.isfinite(w) and math.isfinite(h) and 0 < min(w, h) and max(w, h) < MAX_DIM)
    return len(doc.pages)


def render(data, page, scale):
    return run("pdftoppm", ["-f", str(page), "-l", str(page), "-singlefile",
                             "-scale-to", str(scale), "-png", "-"], data, 10_000_000)


def image(data, kind):
    from PIL import Image, ImageOps
    Image.MAX_IMAGE_PIXELS = PIXELS
    warnings.simplefilter("error", Image.DecompressionBombWarning)
    with Image.open(io.BytesIO(data)) as im:
        require(im.format == ("PNG" if kind == "png" else "JPEG"))
        w, h = im.size
        require(0 < min(w, h) and max(w, h) <= MAX_DIM and w * h <= PIXELS and getattr(im, "n_frames", 1) == 1)
        # Decode fully; truncated or damaged pixels are not acceptable.
        im.load()
        oriented = ImageOps.exif_transpose(im).convert("RGB")
        if "A" in im.getbands():
            alpha = ImageOps.exif_transpose(im).convert("RGBA")
            bg = Image.new("RGBA", alpha.size, "white")
            oriented = Image.alpha_composite(bg, alpha).convert("RGB")
        return oriented


def rows(boxes, page):
    """Group actual OCR boxes by vertical center and left-to-right order.
    No dictionary correction. Retain every confidence, including low scores.
    A bad box is never promoted to a verified fact.
    """
    records = []
    for box, text, confidence in boxes or []:
        require(len(box) == 4 and isinstance(text, str))
        x = [float(v[0]) for v in box]
        y = [float(v[1]) for v in box]
        c = float(confidence)
        require(all(math.isfinite(v) for v in x + y + [c]) and 0 <= c <= 1)
        height = max(y) - min(y)
        if text.strip():
            require(height > 0 and len(text) <= 4096)
            records.append((min(x), (max(y) + min(y)) / 2, height, text.strip(), c))
    records.sort(key=lambda r: (r[1], r[0]))
    groups = []
    for row in records:
        if not groups or abs(groups[-1][0][1] - row[1]) >= 0.46 * max(groups[-1][0][2], row[2]):
            groups.append([])
        groups[-1].append(row)
    result = []
    for group in groups:
        group.sort(key=lambda r: r[0])
        text = "  ".join(r[3] for r in group)
        require(len(text) <= 4096)
        result.append({"page": page, "text": text, "confidence": min(r[4] for r in group)})
    return result


def recognize(im, page, engine):
    import numpy as np
    # RapidOCR accepts BGR arrays; explicit conversion avoids channel ambiguity.
    boxes, _ = engine(np.ascontiguousarray(np.asarray(im)[:, :, ::-1]), text_score=0.0)
    return rows(boxes, page)


def main():
    require(len(sys.argv) in (2, 3))
    kind = sys.argv[1]
    require(kind in ("png", "jpg", "jpeg", "pdf") and (len(sys.argv) == 2 or kind == "pdf"))
    data = sys.stdin.buffer.read(LIMIT + 1)
    require(0 < len(data) <= LIMIT)
    engine = None

    def ocr(im, page):
        nonlocal engine
        if engine is None:
            import onnxruntime
            onnxruntime.disable_telemetry_events()
            from rapidocr_onnxruntime import RapidOCR
            engine = RapidOCR(intra_op_num_threads=1, inter_op_num_threads=1, text_score=0.0)
        return recognize(im, page, engine)

    lines = []
    if kind == "pdf":
        count = pdf_pages(data)
        if len(sys.argv) == 3:
            require(sys.argv[2].isascii() and sys.argv[2].isdigit())
            page = int(sys.argv[2])
            require(1 <= page <= count)
            png = render(data, page, 1500)
            require(png.startswith(b"\x89PNG\r\n\x1a\n"))
            sys.stdout.buffer.write(png)
            return
        for page in range(1, count + 1):
            text = run("pdftotext", ["-f", str(page), "-l", str(page), "-layout", "-enc", "UTF-8", "-", "-"], data, 512000).decode("utf-8")
            if len(text.strip()) >= 36:
                for line in text.splitlines():
                    if line.strip():
                        require(len(line) <= 4096)
                        lines.append({"page": page, "text": line.strip(), "confidence": 1})
            else:
                lines.extend(ocr(image(render(data, page, 2200), "png"), page))
    else:
        lines = ocr(image(data, kind), 1)
    require(len(lines) <= 1800)
    out = json.dumps(lines, ensure_ascii=False, allow_nan=False).encode("utf-8")
    require(len(out) <= 512000)
    sys.stdout.buffer.write(out)


if __name__ == "__main__":
    try:
        main()
    except (ImportError, FileNotFoundError):
        sys.exit(3)
    except (Exception, KeyboardInterrupt):
        # Never disclose document content or native stderr to the caller.
        sys.exit(1)
