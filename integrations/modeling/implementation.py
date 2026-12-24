"""Read only policy clauses, tabular shape and explicitly designated replay fields."""

import json
import sys
from pathlib import Path
from readers import Invalid, validate_file, matrices, paragraphs, tables

RULE_FIELDS = {
    "业务场景",
    "验真来源",
    "审核岗位",
    "重算范围",
    "未分摊上限（元）",
    "业务规则",
    "条件",
    "动作",
    "字段说明",
    "字段名称",
    "字段类型",
    "对象名称",
    "触发节点",
    "入口",
}


def read(files, orchestrate=False):
    receipt = dict(graphs=0, entities=0, documents=0, fields=0)
    output = []
    clauses = []
    total = 0
    for i, file in enumerate(files):
        path = Path(file["path"])
        validate_file(path)
        if path.suffix not in (".xlsx", ".xls", ".csv", ".tsv"):
            parts = paragraphs(path)
            if path.suffix not in (".md", ".txt"):
                receipt["documents"] += 1
            if not parts:
                raise Invalid("制度没有可读文字，请先进行文字识别")
            for at, line in parts:
                if len(line) > 2000:
                    raise Invalid("请把较长的制度段落拆分成条款")
                clauses.append(dict(file=i, at=at, text=line))
            continue
        for name, rows, _ in matrices(path, file["name"]):
            data = [
                (num, row)
                for num, row in enumerate(rows, 1)
                if any(v is not None and str(v).strip() for v in row)
            ]
            if not data:
                continue
            if len(data) > 3001 or any(len(row) > 48 for _, row in data):
                raise Invalid("单表上限为 48 列、3000 条数据")
            head, titles = data[0]
            cols = [
                (j, str(v).strip())
                for j, v in enumerate(titles)
                if v is not None and str(v).strip()
            ]
            names = [v for j, v in cols]
            if (
                not names
                or len(names) > 48
                or len(set(names)) != len(names)
                or any(len(v) > 90 for v in names)
            ):
                raise Invalid("请检查重复表头、列数与列名长度")
            is_history = name in ("历史订单", "历史回放", "history")
            is_rule = name in ("实施规则", "业务规则", "字段字典", "rules")
            if is_history and len(data) > 301:
                raise Invalid("单表最多回放 300 行历史数据")
            fields = []
            for j, title in cols:
                first = next(
                    (
                        row[j]
                        for _, row in data[1:]
                        if j < len(row) and row[j] is not None
                    ),
                    None,
                )
                kind = (
                    "boolean"
                    if isinstance(first, bool)
                    else "number" if isinstance(first, (float, int)) else "text"
                )
                fields.append(dict(name=title, kind=kind))
            samples = []
            for num, row in data[1:]:
                cells = [
                    str(row[j]).strip() if j < len(row) and row[j] is not None else ""
                    for j, _ in cols
                ]
                if is_rule:
                    values = [
                        k + "=" + v
                        for k, v in zip(names, cells)
                        if k in RULE_FIELDS and v
                    ]
                    if values:
                        clauses.append(
                            dict(
                                file=i,
                                at=f"{name} · 第 {num} 行",
                                text="，".join(values),
                            )
                        )
                if is_history:
                    if any(len(v) > 180 for v in cells):
                        raise Invalid("历史单元格过长")
                    samples.append(dict(line=num, values=cells))
            total += len(samples)
            output.append(
                dict(
                    file=i,
                    name=name,
                    row=head,
                    fields=fields,
                    count=len(data) - 1,
                    history=is_history,
                    samples=samples,
                )
            )
        if not any(t["file"] == i for t in output):
            raise Invalid("找不到可读工作表")
    if (
        total > 300
        or len(output) > 16
        or len(clauses) > 180
        or sum(len(c["text"]) for c in clauses) > 12000
    ):
        raise Invalid(
            "资料过多，请分批读取。上限为 16 张表、300 行回放、180 条制度与 12000 字"
        )
    result = dict(clauses=clauses, tables=output)
    if not orchestrate:
        return result
    # The graph can coalesce repeated entities. Keep every source row for replay.
    for i, file in enumerate(files):
        shapes = [t for t in output if t["file"] == i and t["count"]]
        if not shapes:
            continue
        graphs = tables(Path(file["path"]), file["name"])
        for shape, graph in zip(shapes, graphs, strict=True):
            if (shape["name"] != graph["name"] or shape["count"] != graph["count"]
                    or graph["header"] != [f["name"] for f in shape["fields"]]):
                raise Invalid("Ontology Anything 与工作表结构不符，请核对表头和记录数")
            receipt["graphs"] += 1
            receipt["entities"] += len(graph["graph"]["entities"])
            for field in shape["fields"]:
                # Do not assume a normalized or primary key column is the same field.
                kind = graph["columns"].get(field["name"])
                if kind in ("string", "number", "boolean", "integer"):
                    field["inferred"] = kind
                    receipt["fields"] += 1
    if receipt["documents"] or receipt["graphs"]:
        result["extraction"] = receipt
    return result


if __name__ == "__main__":
    try:
        params = json.load(sys.stdin)
        print(json.dumps(read(params["files"], params.get("orchestrate")), ensure_ascii=False))
    except Invalid as error:
        print(json.dumps({"error": str(error)}, ensure_ascii=False))
    except Exception:
        print(
            json.dumps(
                {"error": "检查资料的文件格式、表头与解析依赖"}, ensure_ascii=False
            )
        )
