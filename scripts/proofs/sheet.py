"""Bounded, local-only XLSX reader. Never evaluate cells or follow references."""

import io
import json
import sys
from zipfile import ZipFile
from defusedxml.ElementTree import fromstring
from openpyxl import load_workbook


def check(ok):
    if not ok:
        raise ValueError("unsupported workbook")


def read(data):
    with ZipFile(io.BytesIO(data)) as archive:
        names = archive.namelist()
        check(len(names) == len(set(names)) <= 120)
        check(sum(x.file_size for x in archive.infolist()) <= 12_000_000)
        check("xl/workbook.xml" in names)
        for name in names:
            check(name.endswith((".xml", ".rels")) and "externallinks" not in name.lower())
            root = fromstring(archive.read(name), forbid_dtd=True)
            for el in root.iter():
                check(el.get("TargetMode") != "External")
                check(el.tag.split("}")[-1] not in ("f", "externalReferences", "oleObjects"))
                check("macroenabled" not in el.get("ContentType", "").lower())
    book = load_workbook(io.BytesIO(data), read_only=True, keep_links=False)
    check(1 <= len(book.worksheets) <= 5)
    result = []
    for n, sheet in enumerate(book.worksheets, 1):
        check(sheet.sheet_state == "visible")
        check(0 < (sheet.max_row or 0) <= 300 and 0 < (sheet.max_column or 0) <= 32)
        matrix = list(sheet.values)
        headers = None
        for number, cells in enumerate(matrix, 1):
            row = [str(v).strip() if v is not None else "" for v in cells]
            check(all(len(v) <= 256 for v in row))
            if not any(row):
                continue
            # Both two-column forms and a header followed by a record are accepted.
            def save(line):
                result.append(dict(page=n, row=number, text=line, confidence=1))
            if headers:
                for label, value in zip(headers, row):
                    if label and value:
                        save(label + "：" + value)
            elif sum(bool(x) for x in row) > 2:
                headers = row
            else:
                save("  ".join(row))
    book.close()
    return result


if __name__ == "__main__":
    print(json.dumps(read(sys.stdin.buffer.read(5_242_881)), ensure_ascii=False))
