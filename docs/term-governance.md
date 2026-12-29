# Term governance

[Workspace guide](../README.md) · [Business glossary](terminology.md) · [Simplified Chinese](term-governance.zh-CN.md)

A service team calls a refund receipt a *settlement advice*. A model administrator can link that expression to the existing receipt, see how earlier questions would change, and ask a colleague to review the change. Both languages keep the same object reference. A new company can also publish a standalone term before defining its first object.

## Try a change

1. Enter **Define settlement advice** in a Haohu Retail workspace that does not have the alias yet. Open **Business glossary → Term governance**, or type **Term governance**. In an empty company, select **Workspace** on the setup screen first.
2. Under **Quality**, choose your question, select the refund receipt as the expected asset and save the label. If there are relevant published articles, select those too. The labels record your judgment independently of what the assistant returned.
3. Under **Discover**, choose a document, a spreadsheet or your recent questions. Select **Find terms**. The [example CSV](examples/term-governance.csv) gives the three Haohu aliases shown below. The scanner groups terms by their existing asset when the meaning is clear.
4. Select a candidate. Verify the source references and target. A new standalone term has a glossary ID and no business records. If you need a new object type, use the existing model review process. Resolve overlapping definitions and check any suggested translations. The editor retains approved definitions when adding aliases.
5. Select **Replay queries**. Compare lost matches and changes in article retrieval as well as new matches. Editing the proposal invalidates the preview. With no history the report explicitly shows that impact is unknown.
6. Select **Submit terms for review**. An independent reviewer opens **Business glossary**, filters for **Terms under review**, compares current and proposed wording and the replay summary, then publishes or returns the change with a comment. The author can withdraw it. A competing publication can make a proposal stale.
7. Ask the question again. Save a fresh label and compare the release groups under **Quality**. Earlier answers keep their original results.

![Three candidate aliases from the example glossary](v0.41/governance-en.png)

## What the scanner reads

| Source | Evidence |
| --- | --- |
| Word, text-based PDF, PowerPoint, Markdown or text | Text segments, including statements such as *Machine is also called production cell*. The source reference identifies the input file and segment in reading order. |
| XLSX, XLS, CSV or TSV | Ordinary sheets contribute column headings. A dictionary sheet needs a recognized name column and an alias or definition column, or two recognized name columns. Only those fields are used. References show file, visible sheet and row numbers. |
| Personal workspace history | Up to eight recent turns authorized for the same workspace, issuer, person, profile and policy. Glossary navigation is excluded. The number refers to the turn within the selected questions. |

Use headers such as **Business term**, **English name**, **Chinese name**, **Aliases**, **English definition** and **Chinese definition**. The [reader](../integrations/modeling/terminology.py) also accepts Simplified Chinese headings. It skips hidden sheets and reads cached values without running formulas. Files are handled in a temporary directory and removed when processing ends. Never upload secrets. Review any proposed text before sharing it with another person.

For file extraction, install the pinned local readers with `pnpm modeling:setup` using Python 3.12+ and uv. On Apple Silicon, `pnpm modeling:setup --mlx` also installs the optional local Qwen3 model. Verify an existing installation with `pnpm modeling:setup --verify` or add `--mlx` to check the weights. Model setup requires downloads. Discovery does not call a hosted provider. The normal assistant may use a provider if configured separately.

When the Python readers are installed but `oa-convert` is absent, term discovery reads DOCX body paragraphs and table text directly from the validated Word document. It skips embedded files, page headers, hidden runs and deleted text. It omits a whole table if its conditional styles can hide content. A broken style chain stops extraction. Existing converter errors still stop the scan. Other rich document formats and the full modeling pipeline still require the native tools. Run `.local/engine/bin/python -B -s tests/term_documents.py` to check this path offline.

The first pass accepts six files totaling 8 MiB, up to 500 segments, rows or headers combined, and up to 120,000 characters. Each batch keeps up to 80 candidates. The optional model assists with the first four entries. For other new terms, select **Draft definitions** beside a candidate. Studio checks the source phrase and language of the suggestion. Check its meaning yourself. When inference is off or the output is unusable, the scanner keeps source terms and existing definitions. Fill in missing names and definitions before submission.

## Safety and interpretation

- **Conflicts and duplicates** flags shared expressions, incompatible source definitions, object names in common and matching sets of at least two field keys and types. Structure is a lead for investigation. Studio never merges objects automatically. Resolve new ambiguous aliases in learned proposals before submission. Deliberate homonyms in the existing manual glossary still prompt for clarification.
- **Review scope** follows current record, rule and knowledge permissions. Only unrestricted model administrators with governance rights can scan. Authorized reviewers see proposed wording and aggregate replay results. Private candidates and personal questions stay with their author. Publication rechecks the current asset, term version, permission version and new collisions under the workspace lock.
- **Replay** compares the current and proposed vocabulary over the same recent personal questions and currently authorized knowledge. It uses the live resolver and knowledge matching functions. Each question can gain or lose multiple articles. This is a retrospective estimate. No rule or business case runs.
- **Measurement** uses up to 1,000 recent workspace queries from the past 30 days in the current company and policy version. Each query records the publication count at the time, its predicted asset IDs, ambiguity and retrieved article IDs. The dashboard shows up to six recent release groups. Counts combine authorized workspace activity. Administrators and reviewers label their own recent questions. Business users can also rate their latest eligible query and, with sharing rights, contribute a phrase for [semantic optimization](semantic-optimization.md). Selection bias and small samples can affect these results.

| Metric | Numerator | Denominator |
| --- | --- | --- |
| Recognition coverage | Queries that resolved to at least one asset without ambiguity | Observed queries |
| Recognition accuracy | Unambiguous predictions matching the entire expected set, including explicit expectations of no match | Labeled queries |
| Knowledge recall | Expected articles that were retrieved, counted per query | All articles marked relevant across those queries |

A dash means the denominator is zero. Unlabeled matches never count as correct by default. Editing a label replaces the previous judgment. Clearing history deletes the person's observations and private candidates in this profile. A scan replaces the previous private batch. Review records and published terms remain intact.

## Verify locally

Run `pnpm test:learning` and then `pnpm test:learning:ui` with the local readers configured. These tests create synthetic companies in the isolated test database. The browser exercises local inference when the weights are installed. The [migration](../db/037-term-learning.sql), [discovery](../src/term-discovery.ts), [replay and measurements](../src/term-impact.ts) and [review service](../src/semantics.ts) use the existing workspace and glossary identities.
