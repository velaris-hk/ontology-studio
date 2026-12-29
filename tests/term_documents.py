"""Check local DOCX discovery when the optional native converter is absent."""

import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

from docx import Document
from docx.enum.style import WD_STYLE_TYPE
from docx.oxml import OxmlElement
from docx.oxml.ns import qn

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "integrations/modeling"))

import terminology


class TermDocuments(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.path = self.root / "policy.docx"
        self.enterContext(patch.object(terminology, "OA", self.root))

    def scan(self):
        return terminology.read([{"path": self.path, "name": self.path.name}], [])

    def test_formatted_body_table_and_scope(self):
        doc = Document()
        doc.sections[0].header.paragraphs[0].text = "Private header"
        doc.add_paragraph()
        p = doc.add_paragraph("渠道回执又称")
        p.add_run("结清回单").bold = True
        p.add_run("Private note").font.hidden = True
        doc.add_table(rows=1, cols=1).cell(0, 0).text = "Return\tparcel"
        doc.save(self.path)
        rows = self.scan()
        self.assertEqual([r["text"] for r in rows], ["渠道回执又称结清回单", "Return parcel"])
        self.assertEqual([r["ref"]["line"] for r in rows], [1, 2])

    def test_existing_converter_errors_are_not_retried(self):
        doc = Document()
        doc.add_paragraph("Sample")
        doc.save(self.path)
        (self.root / "oa-convert").touch()
        with patch.object(terminology, "paragraphs", side_effect=terminology.Invalid("offline")):
            with self.assertRaisesRegex(terminology.Invalid, "offline"):
                self.scan()

    def test_inherited_visibility_and_local_overrides(self):
        doc = Document()
        hidden = doc.styles.add_style("Private", WD_STYLE_TYPE.CHARACTER)
        hidden.font.hidden = True
        child = doc.styles.add_style("PrivateChild", WD_STYLE_TYPE.CHARACTER)
        child.base_style = hidden
        para = doc.styles.add_style("Notes", WD_STYLE_TYPE.PARAGRAPH)
        para.font.hidden = True
        doc.add_paragraph().add_run("Private run", hidden)
        doc.add_paragraph().add_run("Private child", child)
        doc.add_paragraph("Private paragraph", para)
        for value in ("0", "off", "false"):
            run = doc.add_paragraph().add_run("Visible " + value, child)
            run.font.hidden = False
            run._r.rPr.vanish.set(qn("w:val"), value)
        doc.add_paragraph(style=para).add_run("Public").font.hidden = False
        doc.save(self.path)
        self.assertEqual([r["text"] for r in self.scan()],
                         ["Visible 0", "Visible off", "Visible false", "Public"])

    def test_deleted_and_moved_text_stays_private(self):
        doc = Document()
        p = doc.add_paragraph("Current")
        for tag in ("w:del", "w:moveFrom"):
            change = OxmlElement(tag)
            change.append(p.add_run("Prior wording")._r)
            p._p.append(change)
        doc.save(self.path)
        self.assertEqual([r["text"] for r in self.scan()], ["Current"])

    def test_hidden_rows_and_table_styles(self):
        doc = Document()
        table = doc.add_table(rows=2, cols=1)
        table.cell(0, 0).text = "Hidden row"
        table.rows[0]._tr.get_or_add_trPr().append(OxmlElement("w:hidden"))
        table.cell(1, 0).text = "Visible row"
        hidden = doc.styles.add_style("Hidden table", WD_STYLE_TYPE.TABLE)
        hidden.font.hidden = True
        doc.add_table(rows=1, cols=1, style=hidden).cell(0, 0).text = "Internal"
        doc.add_paragraph("Public")
        doc.save(self.path)
        self.assertEqual([r["text"] for r in self.scan()], ["Visible row", "Public"])

    def test_circular_styles_reject_the_batch(self):
        doc = Document()
        left = doc.styles.add_style("First", WD_STYLE_TYPE.CHARACTER)
        right = doc.styles.add_style("Second", WD_STYLE_TYPE.CHARACTER)
        left.base_style = right
        right.base_style = left
        doc.add_paragraph().add_run("Do not guess", left)
        doc.save(self.path)
        with self.assertRaisesRegex(terminology.Invalid, "样式继承"):
            self.scan()

    def test_bounds_and_package_validation_apply_before_discovery(self):
        doc = Document()
        doc.add_paragraph("x" * 2001)
        doc.save(self.path)
        with self.assertRaisesRegex(terminology.Invalid, "请拆分资料"):
            self.scan()
        with ZipFile(self.path, "a") as archive:
            archive.writestr("word/vbaProject.bin", b"")
        with self.assertRaisesRegex(terminology.Invalid, "宏"):
            self.scan()

    def test_empty_document_is_rejected(self):
        Document().save(self.path)
        with self.assertRaisesRegex(terminology.Invalid, "制度没有可读文字"):
            self.scan()


if __name__ == "__main__":
    unittest.main(verbosity=2)
