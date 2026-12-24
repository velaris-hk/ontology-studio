"""Translate two pinned offline engines and source-grounded Chinese clauses into model proposals."""

import json
import re
import sys
import logging
import unicodedata
from pathlib import Path
from readers import Invalid, validate_file, tables, paragraphs
import nvidia_semantic as nv
from inference import generate_json


def normalized(value):
    return re.sub(r"[\W_]+", "", unicodedata.normalize("NFKC", value)).casefold()


def datatype(header, values=(), oa=None):
    if re.search(
        r"编号|单号|编码|标识|退款号|日期|时间|(?:^|_)id$|_code$", header, re.I
    ):
        return "string"
    if re.search(
        r"金额|实付|退款分|费用分|成本分|毛利分|贡献分|补贴分|冻结分|退分|核准分|冲减分|分摊分|[（(]分[)）]|amount|cents",
        header,
        re.I,
    ):
        return "money"
    if (
        header.startswith(("是否", "能否", "有无", "is_", "has_"))
        or oa == "boolean"
        or values
        and all(isinstance(x, bool) for x in values)
    ):
        return "boolean"
    if (
        oa == "integer"
        or re.search(r"数量|次数|件数|_count$", header)
        or values
        and all(re.fullmatch(r"-?(?:0|[1-9]\d*)", str(x)) for x in values)
    ):
        return "integer"
    return "string"


def ev(i, at, t):
    return dict(file=i, at=at[:160], text=t[:520])


def clean(s):
    return s.strip(" ●#*【】：:，。、；\t\r\n").strip()


def mentions(label, words):
    return label and len(label) <= 56 and label in words


class Proposals:
    def __init__(self, deep):
        self.deep = deep
        self.items = {}
        self.stats = dict(
            entities=0,
            edges=0,
            verified=0,
            tables=0,
            segments=0,
            terms=0,
            oaDocuments=0,
            nvMapped=0,
            llm=0,
            prose=0,
        )
        self.warnings = []
        self.alias = {}

    def put(
        self,
        kind,
        label,
        source,
        engine,
        parent="",
        target="",
        type="string",
        detail="",
        rule="",
    ):
        label = clean(label)
        if not label or len(label) > 110:
            return
        k = (
            kind,
            normalized(parent),
            normalized(label),
            normalized(target),
            normalized(rule),
        )
        if k not in self.items:
            self.items[k] = dict(
                kind=kind,
                label=label,
                parent=parent,
                target=target,
                type=type,
                detail=detail[:260],
                rule=rule,
                engines=[],
                evidence=[],
            )
        item = self.items[k]
        if source not in item["evidence"] and len(item["evidence"]) < 6:
            item["evidence"].append(source)
        if engine not in item["engines"]:
            item["engines"].append(engine)
        if kind == "property" and type != item["type"] and engine != "doc":
            item["detail"] = "多来源字段类型有差异，请核实后选择。"
        return item

    def dictionary(self, table):
        for item in table["marked"]:
            obj = item["obj"]
            name = item["label"]
            kind = item["kind"]
            if kind == "property":
                typ = item["typ"].lower()
                hint = {
                    "文本": "string",
                    "字符串": "string",
                    "string": "string",
                    "金额": "money",
                    "金额（分）": "money",
                    "money": "money",
                    "整数": "integer",
                    "int": "integer",
                    "integer": "integer",
                    "布尔": "boolean",
                    "布尔值": "boolean",
                    "boolean": "boolean",
                }.get(typ, datatype(name))
                e = ev(
                    table["idx"],
                    item["at"],
                    " · ".join(filter(None, [obj, name, item["typ"]])),
                )
                self.put("object", obj, e, "doc")
                self.put(kind, name, e, "doc", parent=obj, type=hint, detail="字段字典")
            elif kind == "relation":
                dest = item["target"]
                e = ev(table["idx"], item["at"], obj + " → " + name + " → " + dest)
                self.put("object", obj, e, "doc")
                self.put("object", dest, e, "doc")
                self.put(
                    kind, name, e, "doc", parent=obj, target=dest, detail="关系清单"
                )
            else:
                text = item["rule"]
                scope = "" if obj in ("全局", "全部", "通用") else obj
                self.put(
                    "rule",
                    name,
                    ev(table["idx"], item["at"], text),
                    "doc",
                    parent=scope,
                    rule=text,
                    detail="表格条款",
                )
        if len(table["marked"]) != table["count"]:
            self.warnings.append(table["name"] + " 存在不完整的字典行，请核对原表。")

    def table_pass(self, ts):
        # Compare distinct key sets, never merge equal names alone.
        fks = []
        for a in ts:
            for i, h in enumerate(a["header"]):
                if i == 0 or not re.search(
                    r"(?:编码|编号|单号|行号|标识|核准单|号|ID|_key|_code|_no)$",
                    h,
                    re.I,
                ):
                    continue
                matches = []
                vals = {str(v).strip() for v in a["values"][i]}
                if not vals:
                    continue
                for b in ts:
                    if a is b or a["name"] == b["name"]:
                        continue
                    pk = b["header"][0]
                    words = nv._names_share_a_word(h, pk, b["name"])
                    if normalized(h) != normalized(pk) and not (
                        words and normalized(pk) in ["id", "key", "code"]
                    ):
                        continue
                    keys = {str(v).strip() for v in b["values"][0]}
                    if len(keys) == b["count"] and vals <= keys:
                        matches.append(b)
                if len(matches) == 1:
                    fks.append((a, i, matches[0]))
                elif len(matches) > 1:
                    self.warnings.append(h + " 可连接多个表，暂不建立关联。")
        for a in ts:
            raw = a["name"]
            header = a["header"]
            cols0 = {normalized(k): v for k, v in a["columns"].items()}
            fks0 = [
                {"source_column": header[i], "target_table": b["name"]}
                for src, i, b in fks
                if src is a
            ]
            cols = [
                dict(
                    name=h,
                    data_type=datatype(h, a["values"][i], cols0.get(normalized(h))),
                )
                for i, h in enumerate(header)
            ]
            specs = nv.column_attribute_specs(cols, fks0)
            terms = None
            if self.deep:
                terms = nv.extract_term({"name": raw}, {}, specs)
                if not terms.fallback_reason:
                    self.stats["llm"] += 1
                else:
                    self.warnings.append(
                        raw + " 未返回有效术语，使用 NVIDIA 确定性映射。"
                    )
            if not terms or terms.fallback_reason:
                self.stats["nvMapped"] += 1
                terms = nv._fallback_result(
                    {"name": raw}, specs, "local schema mapping"
                )
            self.stats["terms"] += len(terms.terms)
            for j, term in enumerate(terms.terms):
                # Keep Chinese sheet names stable. An inferred alternative remains visible to the reviewer.
                label = raw if j == 0 and re.search(r"[一-鿿]", raw) else term.name
                if not label or len(label) > 100:
                    label = raw[:100]
                if j == 0:
                    self.alias[raw] = label
                evidence = ev(
                    a["idx"], a["locations"][0], raw + " · " + "、".join(header)
                )
                desc = (
                    term.description if not terms.fallback_reason else "工作表结构推导"
                )
                if term.name != label:
                    desc += " · 建议术语 " + term.name
                self.put("object", label, evidence, "nv", detail=desc)
                self.put("object", label, evidence, "oa")
                for attr in term.attributes:
                    i = header.index(attr.source_column)
                    h = header[i]
                    fact = ev(a["idx"], a["locations"][i], raw + " · " + h)
                    human = h if re.search(r"[一-鿿]", h) else attr.display_name or h
                    self.put(
                        "property",
                        human,
                        fact,
                        "nv",
                        parent=label,
                        type=cols[i]["data_type"],
                        detail="源列 " + h + " · " + str(a["count"]) + " 行",
                    )
                    if normalized(h) in cols0 or i == 0:
                        self.put(
                            "property",
                            human,
                            fact,
                            "oa",
                            parent=label,
                            type=cols[i]["data_type"],
                        )
        for a, i, b in fks:
            source = self.alias[a["name"]]
            dest = self.alias[b["name"]]
            h = a["header"][i]
            self.put(
                "relation",
                "关联" + dest,
                ev(
                    a["idx"],
                    a["locations"][i],
                    a["name"] + "." + h + " → " + b["name"] + "." + b["header"][0],
                ),
                "join",
                parent=source,
                target=dest,
                detail="同名键值均有对应，目标列样本唯一。需确认业务含义。",
            )
            self.put(
                "relation",
                "关联" + dest,
                ev(b["idx"], b["locations"][0], b["name"] + " · " + b["header"][0]),
                "join",
                parent=source,
                target=dest,
            )

    def prose(self, segments):
        sentences = []
        for idx, at, text in segments:
            for part in re.split(r"[\n。；;！？]", text):
                s = clean(re.sub(r"^\s*\d+[.、)]\s*", "", part))
                if len(s) > 2:
                    sentences.append((s, ev(idx, at, s)))
        if len(sentences) > 1200:
            raise Invalid("文档段落过多，请拆为小节")
        for s, e in sentences:
            obj = re.fullmatch(
                r"(?:对象[：:]\s*)?([\w\- ]{2,30}?)(?:表)?(?:的)?(?:包含|包括|具有|记录了|属性有|字段为|字段包括|的属性为|字段[：:]|[：:]字段[：:]?)(.{2,280})",
                s,
            )
            if obj:
                name = clean(obj[1])
                if not name or re.search("必须|不得|禁止|不能|应当|需要|不允许", name):
                    continue
                self.put("object", name, e, "doc")
                for f in re.split(r"[,，、]|以及|和|及", obj[2]):
                    f = clean(f)
                    if 0 < len(f) <= 35:
                        self.put("property", f, e, "doc", parent=name, type=datatype(f))
        for s, e in sentences:
            rel = re.fullmatch(
                r"(?:每个|每笔|每条|一条|一个)?([\w\- ]{2,30}?)(关联|对应|属于|隶属|引用|生成|连接|指向|→|->)(?:一个|一笔|一条|多个|多条|至多一个)?([\w\- ]{2,30})",
                s,
            )
            if rel:
                left, verb, right = map(clean, rel.groups())
                if not left or not right or left == right:
                    continue
                for obj in (left, right):
                    self.put("object", obj, e, "doc")
                self.put(
                    "relation",
                    ("关联" if verb in ["对应", "→", "->"] else verb) + right,
                    e,
                    "doc",
                    parent=left,
                    target=right,
                )
            if re.search(
                r"不得|不能|禁止|仅当|不允许|必须|需要|应当|不应|若.+则|如果|不超过|不可|至少|大于|小于|超过|[=＝≤≥]|(?:时|后)，?(?:须|应|需|暂停|转入)|\b(?:must|shall|if .+ then)\b",
                s,
                re.I,
            ):
                if len(s) > 510:
                    raise Invalid("规则条款过长，请按句拆分")
                names = [
                    item["label"]
                    for item in self.items.values()
                    if item["kind"] == "object" and item["label"] in s
                ]
                name = min(names, key=lambda n: (s.index(n), -len(n))) if names else ""
                label = (
                    clean(re.split(r"[=＝，,：:]|不得|必须|不能|应当|需要", s)[0])[:40]
                    or s[:30]
                )
                if re.search("[=＝]", s):
                    label += "计算口径"
                self.put("rule", label, e, "doc", parent=name, rule=s)
        if self.deep and sentences:
            self.language_pass(sentences)

    def language_pass(self, sentences):
        blocks = []
        for s, e in sentences:
            if (
                not blocks
                or len(blocks[-1]) >= 12
                or sum(len(v[0]) for v in blocks[-1]) + len(s) > 1350
            ):
                blocks.append([])
            blocks[-1].append((s, e))
        for block in blocks[:4]:
            system = '抽取中文业务概念。请返回一个 JSON 对象。格式 {"objects":[{"name":"客户","fields":["姓名"]}],"relations":[{"from":"客户","to":"订单","verb":"创建"}],"rules":[3]}。例子仅作格式参考。规则只返回符合约束或计算公式的行号整数。对象、字段与关系必须是原句中的词，各不超过5项，空结果用[]。'
            try:
                result = generate_json(
                    system,
                    "\n".join(f"{i}. {s}" for i, (s, _) in enumerate(block, 1)),
                    850,
                )
            except (ValueError, TypeError):
                self.warnings.append("部分段落仅保留原句匹配结果")
                continue
            if not isinstance(result, dict) or not all(
                isinstance(result.get(k, []), list)
                for k in ("objects", "relations", "rules")
            ):
                self.warnings.append("语义结果不完整，已保留原句匹配。")
                continue
            self.stats["prose"] += 1
            for index, (s, e) in enumerate(block, 1):
                for obj in result.get("objects") or []:
                    if (
                        not isinstance(obj, dict)
                        or not isinstance(obj.get("fields"), list)
                        or not isinstance(obj.get("name"), str)
                        or not mentions(obj["name"], s)
                    ):
                        continue
                    fs = [
                        f
                        for f in (obj.get("fields") or [])
                        if isinstance(f, str) and mentions(f, s) and f != obj["name"]
                    ]
                    existing = [
                        x["label"]
                        for x in self.items.values()
                        if x["kind"] == "property" and x["parent"] == obj["name"]
                    ]
                    fs = [
                        f
                        for f in fs
                        if len(f) > 1
                        and f not in ("编号", "类型", "名称", "金额单位")
                        and not any(f != other and f in other for other in existing)
                    ]
                    if not fs or re.search("[=＝]", s):
                        continue
                    self.put("object", obj["name"], e, "local")
                    for f in fs:
                        self.put(
                            "property",
                            f,
                            e,
                            "local",
                            parent=obj["name"],
                            type=datatype(f),
                        )
                for r in result.get("relations") or []:
                    if not isinstance(r, dict) or not all(
                        isinstance(r.get(k), str) and mentions(r[k], s)
                        for k in ("from", "to", "verb")
                    ):
                        continue
                    if r["from"] == r["to"] or not s.index(r["from"]) < s.index(
                        r["verb"]
                    ) < s.index(r["to"]):
                        continue
                    known = {
                        x["label"] for x in self.items.values() if x["kind"] == "object"
                    }
                    if any(n not in known for n in [r["from"], r["to"]]):
                        continue
                    self.put(
                        "relation",
                        ("关联" if r["verb"] == "对应" else r["verb"]) + r["to"],
                        e,
                        "local",
                        parent=r["from"],
                        target=r["to"],
                    )
                if any(
                    rule == index
                    or isinstance(rule, str)
                    and clean(rule.rstrip("。")) == s
                    for rule in result.get("rules") or []
                ):
                    existing = next(
                        (v for v in self.items.values() if v["rule"] == s), None
                    )
                    if existing:
                        if "local" not in existing["engines"]:
                            existing["engines"].append("local")
                    elif len(s) >= 12 and not re.search(r"材料|仅用于|规范", s):
                        self.put("rule", s[:35], e, "local", rule=s)
        if len(blocks) > 4:
            self.warnings.append(
                "语言模型只扩展了前四个文本分段，其余内容使用原句识别。"
            )


def extract(files, deep):
    p = Proposals(deep)
    ts = []
    segments = []
    for i, file in enumerate(files):
        path = Path(file["path"])
        validate_file(path)
        if path.suffix in (".xlsx", ".xls", ".csv", ".tsv"):
            before = len(ts)
            for t in tables(path, file["name"]):
                t["idx"] = i
                ts.append(t)
                g = t.pop("graph")
                p.stats["entities"] += len(g["entities"])
                p.stats["edges"] += len(g.get("relations", []))
                p.stats["verified"] += sum(
                    any(s.get("verified") for s in item.get("provenance", []))
                    for item in g["entities"]
                )
            if len(ts) == before:
                raise Invalid("没有可读取的工作表")
        else:
            items = paragraphs(path)
            if path.suffix not in (".txt", ".md"):
                p.stats["oaDocuments"] += 1
            if not items:
                raise Invalid("未找到可读文本。扫描件请先做文字识别。")
            segments.extend((i, at, t) for at, t in items)
    if (
        len(ts) > 16
        or sum(len(t["header"]) for t in ts) > 240
        or sum(len(s) for _, _, s in segments) > 160000
    ):
        raise Invalid("批次过大，请拆分表格或文档")
    p.stats.update(tables=len(ts), segments=len(segments))
    p.table_pass([t for t in ts if not t["marked"]])
    for t in ts:
        if t["marked"]:
            p.dictionary(t)
    p.prose(segments)
    if len(p.items) > 0 and not ts and not deep:
        p.warnings.append(
            "本批只有文档，采用原文结构和条款识别。可另用本机语义增强发现未显式列出的属性。"
        )
    if not p.items:
        raise Invalid(
            "未识别到对象、关系或规则，请提供含表头的工作簿，或尝试本机语义增强"
        )
    if len(p.items) > 360:
        raise Invalid("候选超过 360 条，请分批导入")
    return dict(items=list(p.items.values()), stats=p.stats, warnings=p.warnings[:20])


if __name__ == "__main__":
    logging.disable(logging.CRITICAL)
    req = json.load(sys.stdin)
    try:
        result = extract(req["files"], req["deep"])
    except Invalid as e:
        result = {"error": str(e)}
    except Exception as e:
        print(type(e).__name__, file=sys.stderr)
        result = {"error": "无法解析文件，请检查格式、大小及本机引擎配置"}
    print(json.dumps(result, ensure_ascii=False))
