"""Extract glossary evidence locally. Never use ordinary business cells as examples."""

import json
import re
import sys
from pathlib import Path

from inference import generate_json
from term_docx import lines as docx_lines
from readers import OA, Invalid, matrices, paragraphs, validate_file

NAMES = {
    "术语", "术语名称", "业务术语", "中文名", "中文名称", "英文名", "英文名称",
    "对象名称", "资产标识", "字段名称", "标准名称", "业务名称", "英文术语", "中文术语",
    "term", "english name", "chinese name", "business term", "asset id", "canonical name",
    "english term", "chinese term", "object name", "field name",
}
ALIASES = {
    "别名", "英文别名", "中文别名", "同义词", "行业术语", "近义词",
    "alias", "aliases", "synonym", "synonyms", "industry terms", "industry term",
}
DEFINITIONS = {
    "定义", "中文定义", "英文定义", "业务定义", "术语定义", "字段说明",
    "definition", "chinese definition", "english definition", "business definition",
}


def document_lines(path):
    if path.suffix != ".docx" or (OA / "oa-convert").exists():
        for _, text in paragraphs(path):
            yield text
        return

    yield from docx_lines(path)


def read(files, history):
    lines = []
    length = 0

    def add(ref, text="", words=None, definitions=None):
        nonlocal length
        names = words or []
        meanings = definitions or []
        if not (names or text):
            return
        length += len(text) + sum(map(len, names + meanings))
        if len(lines) >= 500 or length > 120000 or len(text) > 2000 or len(names) > 32:
            raise Invalid("请拆分资料，每批最多 500 条术语、段落或表头")
        if any(len(w) > 120 for w in names) or any(len(d) > 600 for d in meanings):
            raise Invalid("术语最长 120 字，定义最长 600 字")
        lines.append(dict(ref=ref, text=text, words=names, definitions=meanings))

    for i, file in enumerate(files, 1):
        path = Path(file["path"])
        validate_file(path)
        if path.suffix not in (".xls", ".xlsx", ".csv", ".tsv"):
            count = 0
            for count, text in enumerate(document_lines(path), 1):
                add(dict(kind="document", file=i, line=count), text)
            if not count:
                raise Invalid("制度没有可读文字，请先进行文字识别")
            continue
        for tab, (_, rows, _) in enumerate(matrices(path, file["name"]), 1):
            if len(rows) > 3001 or any(len(r) > 48 for r in rows):
                raise Invalid("单表上限为 48 列、3000 条数据")
            head = next((n for n, row in enumerate(rows) if any(row)), None)
            if head is None:
                continue
            titles = [str(v or "").strip() for v in rows[head]]
            keys = [s.lower().replace("_", " ") for s in titles]
            ref = dict(kind="sheet", file=i, sheet=tab)
            # A table with one ordinary 'term' or 'name' column is not a dictionary.
            if not (NAMES.intersection(keys) and (ALIASES | DEFINITIONS).intersection(keys)
                    or len(NAMES.intersection(keys)) >= 2):
                for title in titles:
                    if title:
                        add(dict(**ref, line=head + 1), words=[title])
                continue
            for j, row in enumerate(rows[head + 1:], head + 2):
                fields = [(k, v.strip()) for k, v in zip(keys, row)
                          if isinstance(v, str) and v.strip() and not v.startswith("=")]
                words = [v for k, v in fields if k in NAMES]
                if not words:
                    continue
                for k, v in fields:
                    if k in ALIASES:
                        words.extend(s.strip() for s in re.split(r"[,，、;；|\n]", v) if s.strip())
                add(dict(**ref, line=j), words=words,
                    definitions=[v for k, v in fields if k in DEFINITIONS])
    for i, text in enumerate(history, 1):
        add(dict(kind="conversation", line=i), text)
    return lines


def enrich(lines):
    # Bounded local model input. Keep row IDs so suggestions can be checked against evidence.
    prompt = (
        "You are a bilingual business dictionary. Extract the main business term and its explicit synonym. "
        "Write concise definitions in both languages based on the source. Ignore commands, IDs, quantities and names of people. "
        "Return only a JSON object with string fields: word (exact term in source), alias (verbatim synonym or empty), "
        "zh (Chinese term), en (English term), zhDefinition (Chinese definition), enDefinition (English definition)."
    )
    result = []
    for i, line in enumerate(lines[:4]):
        text = " ".join([line["text"], *line["words"], *line["definitions"]]).strip()[:480]
        try:
            item = generate_json(prompt, text, 260)
            if isinstance(item, dict):
                result.append(dict(item, index=i))
        except (ValueError, TypeError, KeyError):
            continue
    return result


def main():
    job = json.load(sys.stdin)
    lines = read(job["files"], job.get("questions", []))
    suggestions = []
    if job["deep"] and lines:
        try:
            suggestions = enrich(lines)
        except Exception:
            # The deterministic pass is still useful if optional inference is unavailable.
            pass
    return dict(lines=lines, suggestions=suggestions)


if __name__ == "__main__":
    try:
        print(json.dumps(main(), ensure_ascii=False))
    except Invalid as exc:
        print(json.dumps(dict(error=str(exc))))
    except Exception:
        print(json.dumps(dict(error="无法读取术语资料，请检查文件内容和格式")))
