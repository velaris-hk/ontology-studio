# SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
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


# auto_ontology/semantic/models.py

class TermColumnRef(BaseModel):
    """LLM output: column assignment with a user-friendly display label."""

    model_config = ConfigDict(extra="forbid")

    source_column: str = Field(
        ...,
        description="Physical column name — must match a candidate column.",
    )
    display_name: str = Field(
        ...,
        description=(
            "User-friendly ColumnAttribute label with spaces between words "
            "(e.g. Order Date, Total Amount)."
        ),
    )

class TermAttributeAssignment(BaseModel):
    """Resolved column assignment on a Term."""

    source_column: str
    display_name: str

class RawTermProposal(BaseModel):
    """LLM output: one business Term with column assignments only."""

    model_config = ConfigDict(extra="forbid")

    name: str = Field(
        ...,
        description=(
            "User-friendly business Term name with spaces between words "
            "(e.g. Purchase Order)."
        ),
    )
    description: str = Field(default="", description="Short business definition.")
    attributes: list[TermColumnRef] = Field(
        default_factory=list,
        description=(
            "Candidate columns assigned to this Term with user-friendly display names."
        ),
    )

class RawTableTermsResult(BaseModel):
    """LLM output: Terms and column assignments for a single physical table."""

    model_config = ConfigDict(extra="forbid")

    terms: list[RawTermProposal] = Field(
        ...,
        description=(
            "Usually one Term. Propose multiple only when columns clearly belong "
            "to distinct business concepts."
        ),
    )

class TermProposal(BaseModel):
    """Sanitized Term with resolved ColumnAttribute assignments."""

    name: str
    description: str = ""
    synonyms: list[str] = Field(default_factory=list)
    attributes: list[TermAttributeAssignment] = Field(default_factory=list)

class TableTermsResult(BaseModel):
    """Sanitized Terms and column assignments for a single physical table."""

    terms: list[TermProposal] = Field(...)
    # Why these Terms are a deterministic placeholder rather than the model's
    # proposal; ``None`` when the model produced them.
    fallback_reason: str | None = None

class ColumnAttributeSpec(BaseModel):
    """Column candidate for Term assignment; display_name set by extract_term.

    ``column_description`` is the column's own description, shown to the Term
    prompt; it is never written onto the attribute.
    """

    source_column: str
    name: str
    display_name: str = ""
    datatype: str = ""
    column_description: str | None = None

# auto_ontology/semantic/deterministic.py

def _is_word_char(char: str) -> bool:
    """Letters, digits and combining marks in any script.

    Marks count so that Devanagari vowel signs or a decomposed accent stay
    inside their word; Python's ``\\w`` leaves them out.
    """
    return char.isalnum() or unicodedata.category(char).startswith("M")

def _words(text: str) -> list[str]:
    words: list[str] = []
    current: list[str] = []
    for char in text:
        if _is_word_char(char):
            current.append(char)
        elif current:
            words.append("".join(current))
            current = []
    if current:
        words.append("".join(current))
    return words

def to_term_name(table_name: str) -> str:
    """Return a human-readable fallback Term name from a physical table name.

    Words in any script are kept: ``고객`` stays ``고객`` and ``Société_Générale``
    becomes ``Société Générale``. An ASCII-only split used to turn non-Latin
    names into ``""``, a Term that is never embedded and so never retrieved.
    If nothing word-like remains, the stripped table name itself is returned,
    never an empty name.
    """
    stripped = unicodedata.normalize("NFC", table_name.strip())
    separated = re.sub(r"(?<=[A-Z])(?=[A-Z][a-z])", " ", stripped)
    separated = re.sub(r"(?<=[a-z0-9])(?=[A-Z])", " ", separated)
    name = " ".join(
        part if part.isupper() else part.capitalize() for part in _words(separated)
    )
    return name or stripped

def fk_source_columns(fks: list[dict[str, Any]]) -> set[str]:
    return {fk["source_column"] for fk in fks if fk.get("source_column")}

def _own_description(col: dict[str, Any]) -> str:
    """The column's own description, not one borrowed from its attributes."""
    raw = col["own_description"] if "own_description" in col else col.get("description")
    return (raw or "").strip()

def lacks_description(col: dict[str, Any]) -> bool:
    """Whether a column's own description is blank or merely repeats its name."""
    description = _own_description(col)
    return not description or description.casefold() == col.get("name", "").casefold()

def column_attribute_specs(
    columns: list[dict[str, Any]],
    fks: list[dict[str, Any]],
    suggested_fk_columns: set[str] | None = None,
) -> list[ColumnAttributeSpec]:
    """Non-FK columns mapped 1:1 to ColumnAttribute candidates.

    A spec carries the column's own description as evidence for the Term
    prompt only; the attribute's description is written after FK resolution.
    """
    fk_cols = fk_source_columns(fks)
    if suggested_fk_columns:
        fk_cols |= suggested_fk_columns
    return [
        ColumnAttributeSpec(
            source_column=name,
            name=_column_to_attr_name(name),
            datatype=str(col.get("data_type") or ""),
            column_description=None
            if lacks_description(col)
            else _own_description(col),
        )
        for col in columns
        if (name := col.get("name", "")) and name not in fk_cols
    ]

def fk_target_table_names(fks: list[dict[str, Any]]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for fk in fks:
        tgt = fk.get("target_table")
        if tgt and tgt not in seen:
            seen.add(tgt)
            out.append(tgt)
    return out

def _column_to_attr_name(column_name: str) -> str:
    parts = re.split(r"[_\s]+", column_name.strip())
    if not parts:
        return column_name
    return parts[0].lower() + "".join(p.capitalize() for p in parts[1:] if p)

# auto_ontology/semantic/semantic_fk.py

_GENERIC_NAME_WORDS = frozenset(
    {"id", "ids", "key", "pk", "fk", "code", "no", "num", "number", "the", "of"}
)

_NAME_SPLIT = re.compile(r"[^a-z0-9]+")

_NAME_CAMEL_BOUNDARY = re.compile(r"(?<=[a-z0-9])(?=[A-Z])")

def _name_words(name: str) -> set[str]:
    """The words of a column or table name, with simple singular forms."""
    words = set(_NAME_SPLIT.split(_NAME_CAMEL_BOUNDARY.sub("_", name).lower()))
    forms: set[str] = set()
    for word in words - {""}:
        if word.endswith("ies"):
            singular = word[:-3] + "y"
        elif word.endswith("s"):
            singular = word[:-1]
        else:
            singular = word
        if {word, singular} & _GENERIC_NAME_WORDS:
            continue
        forms |= {word, singular}
    return forms - {""}

def _names_share_a_word(fk_name: str, key_name: str, table_name: str) -> bool:
    """Whether the FK's name shares a word with the target key or its table."""
    return bool(
        _name_words(fk_name) & (_name_words(key_name) | _name_words(table_name))
    )

# auto_ontology/semantic/fk_suggester.py

def declared_pk_column_names(table: dict[str, Any]) -> set[str]:
    pk = table.get("pk") or []
    if isinstance(pk, str):
        return {pk} if pk else set()
    return {str(name) for name in pk if name}

def _candidate_columns(
    columns: list[dict[str, Any]],
    *,
    excluded: set[str],
) -> list[dict[str, Any]]:
    return [
        col
        for col in columns
        if (name := col.get("name"))
        and name not in excluded
        and not col.get("is_foreign_key_target")
    ]

# auto_ontology/semantic/term_extractor.py

_INVALID = {"unnamed", "unknown", "none", ""}

def _is_display_label(label: str) -> bool:
    """Words of letters, digits and marks in any script, single-spaced, each
    starting with a letter, and the first not lowercase.

    For ASCII this is the old ``^[A-Z][A-Za-z0-9]*( [A-Za-z][A-Za-z0-9]*)*$``.
    It also accepts ``Numéro Client`` and ``受注``, which that pattern threw
    away. Scripts without letter case pass the capitalisation rule because
    their letters are never lowercase.
    """
    words = label.split(" ")
    return (
        all(word and word[0].isalpha() for word in words)
        and all(_is_word_char(char) for word in words for char in word)
        and not words[0][0].islower()
    )

_SYSTEM = """\
You propose business Terms for a relational table and assign candidate columns \
to each Term with user-friendly display labels.

Rules:
1. Strongly prefer ONE Term per table. A second Term is warranted ONLY when the \
table is a true junction between two unrelated entities. Never split a single \
entity into separate Terms for its core fields versus its metadata, lifecycle, \
or audit fields — those all belong to the same Term. If in doubt, use one Term.
2. Term names must be user-friendly with spaces between words (e.g. Purchase Order, \
not purchase_orders or PurchaseOrder).
3. Assign EVERY candidate column to exactly one Term. For each assignment return \
source_column exactly as given and a display_name — a user-friendly ColumnAttribute \
label with spaces between words (e.g. Order Date, Total Amount).
4. Do not propose IS_A, PART_OF, or ROLE relationships.
5. If the table name contains a word that indicates it is a variant of another table \
(e.g. ARC, ARCHIVE, HIST, HISTORY, STAGING, DELETED, TEMP), prefix every display_name \
with a qualifying word derived from that suffix \
(e.g. PEOPLE_ARC → "Archived Is Sales Person", ORDERS_HIST → "Historical Total Amount")."""

class _SynonymExtractionModel(BaseModel):
    model_config = ConfigDict(extra="ignore")

    synonyms: list[str] = Field(
        default_factory=list,
        description=(
            "Abbreviations, acronyms, or alternate names explicitly written in the "
            "description. Empty list if none are stated."
        ),
    )

_SYNONYM_SYSTEM = """\
Your only task is to extract alternate names for a business entity from a table description.

Look for abbreviations, acronyms, or aliases that are explicitly written — for example \
through phrases like "also referred to as", "also known as", "abbreviated as", \
"short for", "stands for", or a parenthetical directly after the entity name such as \
"business unit (BU)".

Return each alternate name verbatim as a separate entry in synonyms.
Example: "business unit (BU)" → synonyms: ["BU"]

Return an empty list if no alternate names are explicitly stated. \
Do NOT infer, guess, or add any name that is not directly written in the description."""

def _normalize_label(name: str, *, fallback: str) -> str:
    cleaned = unicodedata.normalize("NFC", name.strip())
    if cleaned.lower() in _INVALID or not _is_display_label(cleaned):
        return fallback
    return to_term_name(cleaned)

def _format_spec_line(spec: ColumnAttributeSpec) -> str:
    desc = f" — {spec.column_description}" if spec.column_description else ""
    return f"  - source_column={spec.source_column} ({spec.datatype}){desc}"

def apply_display_names_to_specs(
    table_result: TableTermsResult,
    specs: list[ColumnAttributeSpec],
) -> None:
    """Write LLM display labels back onto column specs for downstream merges."""
    by_column = {spec.source_column: spec for spec in specs}
    for term in table_result.terms:
        for attr in term.attributes:
            spec = by_column.get(attr.source_column)
            if spec is not None:
                spec.display_name = attr.display_name
    for spec in specs:
        if not spec.display_name:
            spec.display_name = spec.name

def _fallback_result(
    table: dict[str, Any],
    specs: list[ColumnAttributeSpec],
    reason: str,
) -> TableTermsResult:
    """One Term named after the table, holding every candidate column.

    A placeholder, not meaning: the result carries *reason* so the Term is
    stored as a fallback rather than passed off as the model's proposal.
    """
    logger.warning(
        "Term extraction for table %s fell back to a placeholder Term: %s",
        table["name"],
        reason,
    )
    name = to_term_name(table["name"])
    attributes = [
        TermAttributeAssignment(
            source_column=spec.source_column,
            display_name=spec.name,
        )
        for spec in specs
    ]
    result = TableTermsResult(
        terms=[
            TermProposal(
                name=name,
                description=f"Business entity represented by table {table['name']}",
                attributes=attributes,
            )
        ],
        fallback_reason=reason,
    )
    apply_display_names_to_specs(result, specs)
    return result

def _sanitize_result(
    result: RawTableTermsResult,
    *,
    table: dict[str, Any],
    specs: list[ColumnAttributeSpec],
) -> TableTermsResult:
    spec_by_column = {spec.source_column: spec for spec in specs}
    allowed_columns = set(spec_by_column)
    default_term = to_term_name(table["name"])

    sanitized_terms: list[TermProposal] = []
    seen_term_names: set[str] = set()
    assigned_columns: set[str] = set()

    for raw_term in result.terms:
        term_name = _normalize_label(raw_term.name, fallback=default_term)
        if term_name in seen_term_names:
            continue
        seen_term_names.add(term_name)

        attributes: list[TermAttributeAssignment] = []
        for raw_attr in raw_term.attributes:
            source_column = raw_attr.source_column.strip()
            if (
                not source_column
                or source_column not in allowed_columns
                or source_column in assigned_columns
            ):
                continue
            spec = spec_by_column[source_column]
            attributes.append(
                TermAttributeAssignment(
                    source_column=source_column,
                    display_name=_normalize_label(
                        raw_attr.display_name,
                        fallback=spec.name,
                    ),
                )
            )
            assigned_columns.add(source_column)

        sanitized_terms.append(
            TermProposal(
                name=term_name,
                description=raw_term.description.strip(),
                attributes=attributes,
            )
        )

    if not sanitized_terms:
        return _fallback_result(table, specs, "no proposed Term survived validation")

    # Any unassigned columns fall back to the first Term.
    primary = sanitized_terms[0]
    for spec in specs:
        if spec.source_column not in assigned_columns:
            primary.attributes.append(
                TermAttributeAssignment(
                    source_column=spec.source_column,
                    display_name=spec.name,
                )
            )
            assigned_columns.add(spec.source_column)

    table_result = TableTermsResult(terms=sanitized_terms)
    apply_display_names_to_specs(table_result, specs)
    return table_result

def _extract_synonyms(description: str) -> list[str]:
    """Dedicated LLM call to extract alternate names from a table description."""
    if not description:
        return []
    result = invoke_with_structured_output(
        get_llm_client(temperature=0.0, max_tokens=4096),
        [
            SystemMessage(content=_SYNONYM_SYSTEM),
            HumanMessage(content=f"Description: {description}"),
        ],
        _SynonymExtractionModel,
    )
    if result is None:
        return []
    return [s.strip() for s in result.synonyms if s.strip()]

def extract_term(
    table: dict[str, Any],
    ctx: dict[str, Any],
    specs: list[ColumnAttributeSpec],
    *,
    domain_summary: DomainSummary | None = None,
) -> TableTermsResult:
    """Propose one or more Terms and assign candidate column attributes to each."""
    if not specs:
        return _fallback_result(table, specs, "no candidate columns")

    description = table.get("description") or ""

    spec_lines = "\n".join(_format_spec_line(spec) for spec in specs[:40])
    domain_block = ""
    if domain_summary:
        domain_block = (
            f"\nDomains: {', '.join(domain_summary.domains[:8])}\n"
            f"Core entities: {', '.join(domain_summary.core_entities[:12])}\n"
        )
    prompt = (
        f"Table: {table['name']}\n"
        f"Description: {description}\n"
        f"Candidate columns (assign each to exactly one Term with a display_name):\n"
        f"{spec_lines}\n"
        f"{domain_block}"
    )
    result = invoke_with_structured_output(
        get_llm_client(temperature=0.0, max_tokens=4096),
        [SystemMessage(content=_SYSTEM), HumanMessage(content=prompt)],
        RawTableTermsResult,
    )
    if result is None:
        return _fallback_result(table, specs, "the model returned no structured result")

    table_result = _sanitize_result(result, table=table, specs=specs)

    synonyms = _extract_synonyms(description)
    if synonyms:
        for term in table_result.terms:
            term.synonyms = synonyms

    return table_result
