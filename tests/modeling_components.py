"""Exercise the real local readers on disposable copies, without network or a database."""

import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "integrations/modeling"))

import extract
import implementation
import nvidia_semantic as nv
import readers


class ModelingComponents(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.files = []
        for name in ("皓湖退款与经营贡献规范.docx", "皓湖演练台账.xlsx"):
            path = self.folder / name
            shutil.copyfile(ROOT / "examples/modeling" / name, path)
            self.files.append({"path": str(path), "name": name})

    def test_modeling_executes_both_readers_and_uses_term_mapping(self):
        with (
            patch.object(readers, "native", wraps=readers.native) as cli,
            patch.object(nv, "column_attribute_specs", wraps=nv.column_attribute_specs) as columns,
            patch.object(nv, "_fallback_result", wraps=nv._fallback_result) as mapped,
            patch.object(nv, "extract_term", side_effect=AssertionError("unexpected model call")),
        ):
            result = extract.extract(self.files, False)
        self.assertEqual([c.args[0] for c in cli.call_args_list], ["oa-convert"] + ["ontology-anything"] * 6)
        for call in cli.call_args_list[1:]:
            self.assertEqual(call.args[1], ["extract", "data.csv", "--offline", "-f", "property_graph"])
        self.assertEqual(columns.call_count, 6)
        self.assertEqual(mapped.call_count, result["stats"]["nvMapped"])
        self.assertEqual(mapped.call_count, 6)
        self.assertEqual(result["stats"]["verified"], 22)

    def test_orchestrated_sheets_are_checked_without_merging_replay_rows(self):
        path = self.folder / "returns.xlsx"
        shutil.copyfile(ROOT / "examples/implementation/returns.xlsx", path)
        files = [self.files[0], {"path": str(path), "name": path.name}]
        with patch.object(readers, "native", wraps=readers.native) as cli:
            snapshot = implementation.read(files, orchestrate=True)
        self.assertEqual([c.args[0] for c in cli.call_args_list], ["oa-convert", "ontology-anything", "ontology-anything"])
        self.assertEqual(snapshot["extraction"]["graphs"], 2)
        self.assertGreater(snapshot["extraction"]["fields"], 0)
        self.assertEqual(len(snapshot["tables"][1]["samples"]), 8)
        self.assertNotIn("entities", snapshot["tables"][1])
        with patch.object(readers, "native", side_effect=readers.Invalid("offline")):
            with self.assertRaises(readers.Invalid):
                implementation.read(files[1:], orchestrate=True)

    def test_studio_matches_existing_fields_without_running_table_extraction(self):
        with (
            patch.object(readers, "native", wraps=readers.native) as cli,
            patch.object(nv, "column_attribute_specs", side_effect=AssertionError("unexpected modeling")),
        ):
            snapshot = implementation.read(self.files)
        self.assertEqual([c.args[0] for c in cli.call_args_list], ["oa-convert"])
        self.assertEqual(len(snapshot["tables"]), 6)
        self.assertEqual(len(snapshot["clauses"]), 15)

    def test_missing_tools_cannot_produce_a_successful_batch(self):
        with patch.object(readers, "OA", self.folder / "unavailable"):
            for file in self.files:
                with self.subTest(name=file["name"]), self.assertRaisesRegex(readers.Invalid, "Ontology Anything"):
                    extract.extract([file], False)

    def test_unusable_model_output_is_visible_as_fallback(self):
        # Inject only the failed model response. Run the upstream validator and the real offline CLI.
        with (
            patch.object(nv, "get_llm_client", return_value=None),
            patch.object(nv, "invoke_with_structured_output", return_value=None) as calls,
        ):
            result = extract.extract(self.files[1:], True)
        self.assertEqual(calls.call_count, 6)
        self.assertEqual(result["stats"]["llm"], 0)
        self.assertEqual(result["stats"]["nvMapped"], 6)
        self.assertEqual(sum("确定性映射" in w for w in result["warnings"]), 6)


if __name__ == "__main__":
    unittest.main(verbosity=2)
