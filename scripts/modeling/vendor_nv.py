"""Reproduce the Apache-2.0 NVIDIA semantic pass without importing server boot code."""

import ast
import sys
from pathlib import Path

base = Path(__file__).resolve().parents[2]
source = Path(sys.argv[1]) if len(sys.argv) > 1 else base / ".local/upstream/nv"
dest = Path(sys.argv[2]) if len(sys.argv) > 2 else base / "integrations/modeling"
keep = {
    "models": "TermColumnRef TermAttributeAssignment RawTermProposal RawTableTermsResult TermProposal TableTermsResult ColumnAttributeSpec",
    "deterministic": "_is_word_char _words to_term_name fk_source_columns _own_description lacks_description column_attribute_specs fk_target_table_names _column_to_attr_name",
    "semantic_fk": "_GENERIC_NAME_WORDS _NAME_SPLIT _NAME_CAMEL_BOUNDARY _name_words _names_share_a_word",
    "fk_suggester": "declared_pk_column_names _candidate_columns",
    "term_extractor": "_INVALID _is_display_label _SYSTEM _SynonymExtractionModel _SYNONYM_SYSTEM _normalize_label _format_spec_line apply_display_names_to_specs _fallback_result _sanitize_result _extract_synonyms extract_term",
}
chunks = [
    """# SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0
# Modified for Ontology Studio: selected definitions from NVIDIA/auto-ontology
# 70e75e5b3ea1ee206a9c6e32518574e14f301016. Server and DAL imports replaced
# with a local structured-output adapter. Reproducible with scripts/modeling/vendor_nv.py.
from __future__ import annotations

import logging
import re
import unicodedata
from typing import Any
from pydantic import BaseModel,ConfigDict,Field
from inference import HumanMessage,SystemMessage,get_llm_client,invoke_with_structured_output

logger=logging.getLogger(__name__)
"""
]
for module, symbols in keep.items():
    text = (source / "auto_ontology/semantic" / (module + ".py")).read_text()
    wanted = set(symbols.split())
    chunks.append("# auto_ontology/semantic/" + module + ".py")
    for node in ast.parse(text).body:
        name = getattr(node, "name", None)
        if isinstance(node, ast.Assign):
            name = getattr(node.targets[0], "id", None)
        if name in wanted:
            chunks.append(ast.get_source_segment(text, node))
            wanted.remove(name)
    assert not wanted, wanted
(dest / "nvidia_semantic.py").write_text("\n\n".join(chunks) + "\n")
(dest / "NVIDIA-NOTICE").write_bytes((source / "OPEN_SOURCE_NOTICE").read_bytes())
(dest / "NVIDIA-LICENSE").write_bytes((source / "LICENSE").read_bytes())
