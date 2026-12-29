"""Read validated DOCX body text locally for private term discovery."""

from zipfile import ZipFile

from readers import Invalid

NAMESPACES = (
    "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}",
    "{http://purl.oclc.org/ooxml/wordprocessingml/main}",
)
OFF = {"0", "false", "off"}


def events(archive, part, root):
    try:
        from defusedxml.ElementTree import iterparse
    except ImportError as exc:
        raise Invalid("缺少 Word 解析依赖 defusedxml，请检查本机建模组件") from exc

    with archive.open(part) as source:
        stream = iterparse(source, events=("start", "end"), forbid_dtd=True)
        _, first = next(stream)
        w = next((ns for ns in NAMESPACES if first.tag == ns + root), None)
        if not w:
            raise Invalid("请使用标准 DOCX 文档")
        for event, node in stream:
            yield w, event, node


def enabled(w, item):
    return item is not None and item.get(w + "val", "1").lower() not in OFF


def flags(w, properties):
    """Keep explicit off distinct from an absent, inherited property."""
    if properties is None:
        return {}
    return {
        name: enabled(w, item)
        for name in ("vanish", "webHidden", "specVanish")
        if (item := properties.find(w + name)) is not None
    }


def reference(w, node, key, default=None):
    prop = node.find(key)
    return prop.get(w + "val") if prop is not None else default


def styles(archive):
    rules, defaults, base = {}, {}, {}
    if "word/styles.xml" in archive.namelist():
        for w, event, node in events(archive, "word/styles.xml", "styles"):
            if event != "end":
                continue
            if node.tag == w + "docDefaults":
                base = flags(w, node.find(w + "rPrDefault/" + w + "rPr"))
            if node.tag == w + "style":
                name = node.get(w + "styleId")
                if name in rules or len(rules) >= 8192:
                    raise Invalid("文档样式重复或过多，请简化后上传")
                if node.get(w + "default", "0").lower() not in OFF:
                    defaults[node.get(w + "type")] = name
                visibility = flags(w, node.find(w + "rPr"))
                # Conditional table styling depends on page layout. Withhold
                # the entire table if any of its rules can hide content.
                if node.get(w + "type") == "table" and (
                    any(enabled(w, row) for row in node.iter(w + "hidden"))
                    or any(any(flags(w, part.find(w + "rPr")).values())
                           for part in node.findall(w + "tblStylePr"))
                ):
                    visibility["table"] = True
                rules[name] = reference(w, node, w + "basedOn"), visibility
                node.clear()

    def resolve(name):
        result, seen = {}, set()
        while name:
            if name in seen or len(seen) >= 64 or name not in rules:
                raise Invalid("无法确定文档样式的显示范围，请检查样式继承")
            seen.add(name)
            name, local = rules[name]
            result = local | result
        return result

    return base, defaults, resolve


def lines(path):
    # No embedded files, metadata, page headers, revision history or external links.
    with ZipFile(path) as archive:
        base, defaults, resolve = styles(archive)
        blocked = 0
        for w, event, node in events(archive, "word/document.xml", "document"):
            if blocked:
                blocked += 1 if event == "start" else -1
                if event == "end":
                    node.clear()
                continue
            if event == "start":
                if node.tag in (w + "del", w + "moveFrom", w + "txbxContent"):
                    blocked = 1
                continue
            # The remainder of the enclosing table or row follows its properties.
            if node.tag == w + "tblPr":
                style = reference(w, node, w + "tblStyle", defaults.get("table"))
                if any(resolve(style).values()):
                    blocked = 1
                continue
            if node.tag == w + "trPr" and enabled(w, node.find(w + "hidden")):
                blocked = 1
                continue
            if node.tag != w + "p":
                continue
            style = reference(w, node, w + "pPr/" + w + "pStyle", defaults.get("paragraph"))
            paragraph = base | resolve(style)
            parts = []
            for run in node.iter(w + "r"):
                style = reference(w, run, w + "rPr/" + w + "rStyle", defaults.get("character"))
                effective = paragraph | resolve(style) | flags(w, run.find(w + "rPr"))
                if any(effective.values()):
                    continue
                for token in run:
                    if token.tag == w + "t":
                        parts.append(token.text or "")
                    elif token.tag in (w + "tab", w + "br", w + "cr"):
                        parts.append(" ")
            node.clear()
            text = "".join(parts).strip()
            if text:
                yield text
