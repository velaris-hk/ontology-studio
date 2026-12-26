"""Bounded local conversion for the blank workspace path."""
import json
from pathlib import Path
import sys
from readers import validate_file, matrices, paragraphs, Invalid


def read(files):
    tables = []
    lines = []
    count = 0
    for file in files:
        path = Path(file["path"])
        validate_file(path)
        if path.suffix not in (".xlsx", ".xls"):
            parts = paragraphs(path)
            if not parts:
                raise Invalid("文档没有可读取文字，请先进行文字识别")
            lines.extend(line for _, line in parts)
            continue
        for name, rows, _ in matrices(path, file["name"]):
            if len(rows) > 201:
                raise Invalid("初始化每次最多导入 200 条记录")
            cells = [
                [str(x).strip() if x is not None else "" for x in row]
                for row in rows
            ]
            if not cells:
                continue
            count += len(cells) - 1
            if count > 200:
                raise Invalid("初始化每次最多导入 200 条记录")
            tables.append(dict(name=name, headers=cells[0], rows=cells[1:]))
    return dict(lines=lines, tables=tables)


if __name__ == "__main__":
    try:
        result = read(json.load(sys.stdin)["files"])
    except Invalid as error:
        result = dict(error=str(error))
    except Exception:
        result = dict(error="资料读取失败，请检查格式")
    print(json.dumps(result, ensure_ascii=False))
