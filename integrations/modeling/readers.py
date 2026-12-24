"""Local, bounded readers. File names on disk are server-generated."""

import csv
import io
import json
from pathlib import Path
import subprocess
from zipfile import ZipFile
from inference import ROOT

OA = ROOT / ".local/bin"


class Invalid(Exception):
    pass


def validate_file(path):
    ext = path.suffix
    with path.open("rb") as f:
        head = f.read(12)
    if ext in (".xlsx", ".docx", ".pptx"):
        with ZipFile(path) as z:
            infos = z.infolist()
            if len(infos) > 1800 or sum(i.file_size for i in infos) > 38 * 1024 * 1024:
                raise Invalid("解压后内容过大，请拆分文件")
            required = {
                ".xlsx": "xl/workbook.xml",
                ".docx": "word/document.xml",
                ".pptx": "ppt/presentation.xml",
            }[ext]
            if required not in z.namelist():
                raise Invalid("文件类型与扩展名不一致")
            for i in infos:
                if (
                    i.flag_bits & 1
                    or i.filename.lower().endswith("vbaproject.bin")
                    or "externalLinks/" in i.filename
                ):
                    raise Invalid("不支持加密、宏或外链工作簿，请导出普通文件")
    elif ext == ".pdf" and not head.startswith(b"%PDF-"):
        raise Invalid("PDF 文件头不正确")
    elif ext in (".doc", ".xls") and not head.startswith(
        bytes.fromhex("d0cf11e0a1b11ae1")
    ):
        raise Invalid("不是可读的 Office 文件")


def native(exe, args, folder):
    # The subprocess only sees local paths and has no provider credentials.
    env = {
        "HOME": str(folder),
        "PATH": "/usr/bin:/bin",
        "RAYON_NUM_THREADS": "2",
        "TOKIO_WORKER_THREADS": "2",
        "LANG": "en_US.UTF-8",
    }
    with (folder / "response").open("w+b") as output:

        def limits():
            import resource

            resource.setrlimit(resource.RLIMIT_FSIZE, (16 << 20, 16 << 20))

        try:
            p = subprocess.run(
                [str(OA / exe), *args],
                cwd=folder,
                stdin=subprocess.DEVNULL,
                stdout=output,
                stderr=subprocess.DEVNULL,
                env=env,
                timeout=40,
                preexec_fn=limits,
            )
        except (subprocess.TimeoutExpired, FileNotFoundError) as e:
            raise Invalid("Ontology Anything 未就绪或解析超时") from e
        if p.returncode or output.tell() > 15 * 1024 * 1024:
            raise Invalid("Ontology Anything 无法读取此文件，请检查格式或拆分内容")
        output.seek(0)
        return json.load(output)


def text_of(path):
    try:
        text = path.read_text(encoding="utf-8-sig")
    except UnicodeDecodeError:
        text = path.read_text(encoding="gb18030")
    if "\0" in text or len(text) > 400000:
        raise Invalid("文本过大或编码不支持，请使用 UTF-8")
    return text


def paragraphs(path):
    if path.suffix in (".txt", ".md"):
        return [
            (f"第 {i} 行", s.strip())
            for i, s in enumerate(text_of(path).splitlines(), 1)
            if s.strip()
        ]
    report = native("oa-convert", [path.name, "--json"], path.parent)
    output = []
    for idx, seg in enumerate(report.get("segments", []), 1):
        if not seg.get("text"):
            continue
        loc = seg.get("locator", {})
        at = " · ".join(
            f"{label} {loc[k]}"
            for k, label in [
                ("page", "页"),
                ("slide", "幻灯片"),
                ("paragraph", "段落"),
                ("table", "表"),
                ("row", "行"),
            ]
            if k in loc
        )
        output.append((at or f"片段 {idx}", seg["text"].strip()))
    return output


def matrices(path, name):
    if path.suffix == ".xlsx":
        import openpyxl

        # Read cached values only. Do not open links or evaluate formulas.
        book = openpyxl.load_workbook(
            path, read_only=True, data_only=True, keep_links=False
        )
        try:
            if len(book.worksheets) > 16:
                raise Invalid("单个文件最多 16 张工作表")
            for sheet in book.worksheets:
                if sheet.sheet_state != "visible":
                    continue
                if (sheet.max_row or 0) > 3001 or (sheet.max_column or 0) > 48:
                    raise Invalid("单表上限为 48 列、3000 条数据")
                yield (
                    sheet.title,
                    list(
                        sheet.iter_rows(
                            values_only=True,
                            max_row=sheet.max_row or 3001,
                            max_col=sheet.max_column or 48,
                        )
                    ),
                    True,
                )
        finally:
            book.close()
    elif path.suffix == ".xls":
        import xlrd

        book = xlrd.open_workbook(path, on_demand=True)
        try:
            if book.nsheets > 16:
                raise Invalid("单个文件最多 16 张工作表")
            for sheet in book.sheets():
                if sheet.visibility:
                    continue
                if sheet.ncols > 48 or sheet.nrows > 3001:
                    raise Invalid("单表上限为 48 列、3000 条数据")
                yield (
                    sheet.name,
                    [sheet.row_values(i) for i in range(sheet.nrows)],
                    True,
                )
        finally:
            book.release_resources()
    else:
        data = text_of(path)
        rows = list(
            csv.reader(
                io.StringIO(data), delimiter="\t" if path.suffix == ".tsv" else ","
            )
        )
        yield Path(name).stem, rows, False


def metadata(header, row):
    cells = {
        k: (i, str(x).strip())
        for i, (k, x) in enumerate(zip(header, row))
        if x is not None and str(x).strip()
    }

    def get(*keys):
        return next((cells[k] for k in keys if k in cells), (None, ""))

    _, obj = get(
        "对象名称", "对象类型", "业务对象", "所属对象", "对象", "适用对象", "实体名称"
    )
    column, prop = get("属性名称", "属性名", "属性", "字段名称", "字段名", "字段")
    _, typ = get("数据类型", "字段类型", "属性类型")
    relcol, rel = get("关系名称", "关系名", "关系", "关系类型")
    _, start = get("起点", "起点对象", "源对象", "来源对象")
    _, end = get("终点", "终点对象", "目标对象")
    rulecol, rule = get(
        "规则内容",
        "业务规则",
        "规则正文",
        "规则描述",
        "规则条款",
        "计算公式",
        "条款正文",
        "校验规则",
        "规则",
    )
    _, title = get("规则名称", "条款名称", "规则标题")
    if any(len(t) > 90 for t in (obj, prop, rel, start, end, title)) or len(rule) > 510:
        raise Invalid("字典名称或规则过长，请拆分后重试")
    if obj and prop:
        return dict(kind="property", obj=obj, label=prop, typ=typ[:32], column=column)
    if start and end and rel:
        return dict(kind="relation", obj=start, target=end, label=rel, column=relcol)
    if rule:
        return dict(
            kind="rule", obj=obj, label=title or rule[:30], rule=rule, column=rulecol
        )
    return None


def tables(path, name):
    from openpyxl.utils import get_column_letter

    for name, rows, excel in matrices(path, name):
        def present(v):
            return v is not None and str(v).strip() != ""

        used = [i for i, row in enumerate(rows) if any(present(v) for v in row)]
        if not used:
            continue
        if len(rows) > 3001 or max(map(len, rows)) > 48:
            raise Invalid("单表上限为 48 列、3000 条数据")
        # Allow a title above the real header. Keep the true source row.
        start = next(
            (i for i in used if sum(present(v) for v in rows[i]) >= 2), used[0]
        )
        body = rows[start:]
        last = max(j for row in body for j, x in enumerate(row) if present(x)) + 1
        header = [str(x).strip() if present(x) else "" for x in body[0][:last]]
        if (
            not header
            or len(header) != last
            or not all(header)
            or len(set(header)) != len(header)
            or max(map(len, header)) > 90
        ):
            raise Invalid("表头含空列、重名或过长列名，请修正后重新上传")
        row_ids = [i for i in used if i > start]
        body = [list(rows[i]) for i in row_ids]
        if any(
            len(row) > len(header) and any(present(x) for x in row[len(header) :])
            for row in body
        ):
            raise Invalid("存在超出表头的列")
        if not body:
            raise Invalid("请在表头下方至少提供一行合成样本")
        if sum(len(str(x)) for row in body for x in row) > 1200000:
            raise Invalid("表格文本过长，请拆分后上传")
        csvpath = path.parent / "data.csv"
        with csvpath.open("w", encoding="utf-8", newline="") as f:
            writer = csv.writer(f)
            writer.writerow(header)
            for row in body:
                writer.writerow((row + [None] * last)[:last])
        graph = native(
            "ontology-anything",
            ["extract", csvpath.name, "--offline", "-f", "property_graph"],
            path.parent,
        )
        if not graph.get("entities"):
            raise Invalid("未能识别数据行，请检查表头与主键列")
        columns = {}
        for typ in graph.get("schema", {}).get("entity_types", []):
            if typ.get("description", "").startswith("A row of table"):
                columns.update(
                    {
                        k: v.get("type", "string")
                        for k, v in typ.get("properties", {}).items()
                    }
                )

        def at(i, row=start):
            return (
                f"{name} · {get_column_letter(i + 1)}{row + 1}"
                if excel
                else f"第 {row + 1} 行 · 第 {i + 1} 列"
            )

        # Only explicitly marked metadata columns may become verbatim evidence.
        marked = []
        for pos, row in zip(row_ids, body):
            entry = metadata(header, row)
            if entry:
                entry["at"] = at(entry.pop("column"), pos)
                marked.append(entry)
        yield dict(
            name=name,
            marked=marked,
            header=header,
            locations=[at(i) for i in range(last)],
            values=[
                [row[i] for row in body if i < len(row) and present(row[i])]
                for i in range(last)
            ],
            count=len(body),
            columns=columns,
            graph=graph,
        )
