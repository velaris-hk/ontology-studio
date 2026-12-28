# Business glossary

[Project overview](../README.md) · [Interface languages](language.md) · [Enterprise knowledge](enterprise-knowledge.md)

Start in **Workspace**. Ask **Define refund settlement**, or open **Business glossary** in the records and links tools. Select **Compare languages** to view both entries together. The interface language controls which version you see by default. You can use either language in a question.

## How a lookup works

| Ask in an installed workspace | Result |
| --- | --- |
| **Define reverse logistics** in Haohu Retail | The `ReturnParcel` object type |
| **Define settled refund amount** | The `Receipt.paidBack` field, stored in fen |
| **Define receipt reconciliation** | The directed `confirms` relationship from a submitted refund to a receipt |
| **Define refund reconciliation** | The `O09` rule if the matching executable program has been published |
| **Show production asset records** in Changqing Manufacturing | The two sample machines visible to the caller when sample data is installed |
| **Find shared knowledge for equipment** | Approved guidance in the caller's audience that mentions the matching names or terms |

Package checks used to simulate an installation are separate from a published executable rule. A workspace without a current rule program will not show executable rule entries.

## Maintaining a term

1. Select an asset by its name, alias, industry term or stable identifier. If a phrase refers to multiple assets, inspect their types and identifiers before choosing. You can also ask **Define field:Device.hours**.
2. Choose **Edit bilingual terms**. Enter a name and definition for each language. Each language supports up to 16 aliases and 16 industry terms. Separate multiple entries with commas. To prefill an alias, ask **Add alias Lathe fleet to equipment**. The proposal stays local until you submit it.
3. Select **Submit terms for review**. The current version remains active. Another authorized reviewer opens **Business glossary**, selects **Terms under review**, checks the proposed wording and adds a comment. They can publish or return the proposal. The author can withdraw it.
4. Ask the same question in either language. The published names also appear in record results, the graph inspector and the current rule list. A reviewer can compare languages without changing the business data.

An empty workspace can publish its first standalone concept through [Term governance](term-governance.md). Naming a model asset or knowledge article still requires the published source. Custom assets begin with the original name. Studio does not invent a translation for a customer-defined name. A term may have different meanings in different organizations.

## Identity, scope and review

| Kind | Reference within the workspace | What stays unchanged |
| --- | --- | --- |
| Standalone term | `concept:<id>` | Model, business records and rules |
| Object type | `type:Device` | Object IDs, values and source names |
| Property | `field:Device.hours` | Owning type, field key, units and values |
| Relationship | `link:in_room` | Key, direction, evidence and endpoints |
| Business rule extracted from a document | `policy:<key>` | Original statement and provenance |
| Executable rule | `rule:Custom1` | Published expression, tests and execution bindings |
| Approved knowledge | `knowledge:<id>` | Original article, scope, revision and evidence |

[Migration 036](../db/036-terminology.sql) stores immutable submissions by workspace, issuer and reference. The service checks the current profile, allowed records, tool grants and knowledge audience inside the workspace transaction. The model administrator needs model and publication rights. Executable rule terms also require rule editing rights. A knowledge entry must be available to both the editor and an independent reviewer. To keep an article private, leave its existing audience unchanged.

The source fingerprint, current term version and permission version must still match at approval. Each target allows one pending revision. Replaying the same request with the same payload or the same decision is safe. A changed source definition can retire an old translation until a new one is approved. An expired, withdrawn or inaccessible article leaves the glossary. Publishing a term does not publish an ontology, an executable rule or a knowledge revision. Configuration plans track changes to the workspace's published model and rule vocabulary, so a plan based on older terminology may need to be regenerated.

## Language processing

The [resolver](../examples/semantics.ts) matches normalized Chinese and English phrases, common English plurals and full-width forms. It favors the longest overlapping phrase and uses the object type to disambiguate fields. The [solution vocabulary](../solutions/terminology.ts) supplies defaults for recognized schemas and original asset labels. Approved workspace entries take precedence.

The [workspace service](../src/workspace.ts) resolves terms against the current authorized catalog. It expands related knowledge searches only within the reviewed items already visible to the caller. The configuration assistant receives matching canonical IDs alongside its normal request and catalog. The additional hints exclude the glossary text, evidence and private articles. The existing model provider can still receive user questions according to the selected tool. Term lookup does not require a translation provider. Unregistered expressions may need a new alias or clarification. Reviewers remain responsible for the meaning of a translation.

## Local checks

Run `pnpm test:semantics` and then `pnpm test:semantics:ui` against the isolated local test database. The first suite includes a local model transport fixture to exercise the configuration boundary. The browser suite runs the application without a model provider. It uses three workspaces, checks the raw records before and after publication, tests independent review and repeats a lookup after changing companies. The tests use synthetic data and do not contact a live host or send notifications.

[English lookup](v0.40/glossary-en.png) · [Simplified Chinese lookup](v0.40/glossary-zh-CN.png) · [Side-by-side comparison](v0.40/compare.png)
