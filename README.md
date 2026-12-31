# Ontology Studio

**English** · [Simplified Chinese](README.zh-CN.md) · [Quick start](#try-it-locally) · [Architecture](docs/architecture.md) · [Release notes](https://github.com/velaris-hk/ontology-studio/releases)

Ontology Studio turns documents and tables into a model of business objects, relationships and rules. Trace a record back to its source, test a proposed change in a visual workflow and ask a second person to review it before publication.

**[New in v0.44.0](https://github.com/velaris-hk/ontology-studio/releases/tag/v0.44.0)** · Set [semantic quality and business goals](docs/semantic-goals.md) in one request. Try **Raise recognition accuracy to 95% and contribution per case to CNY 120 within 30 days. Report weekly.** Check the baseline, then send the goals to a reviewer. Once approved, Studio monitors gaps, proposes experiments and prepares recaps even after you close the page.

![Changqing Manufacturing tracking three targets with two experiments queued for review](docs/v0.44/goals-en.png)

*In this example, two of four new queries matched correctly. The gap to the 95% target is 45 percentage points. Two trials await review. [See the approval screen](docs/v0.44/review-en.png) · [View in Simplified Chinese](docs/v0.44/goals-zh-CN.png)*

## Try it locally

Use a regular user account with Node.js 24+, pnpm 9.15.4, Python 3.10+ and PostgreSQL 16 tools (`initdb`, `pg_ctl` and `psql`) on your path. The local launcher has been tested on macOS.

```sh
git clone https://github.com/velaris-hk/ontology-studio.git
cd ontology-studio
pnpm install --frozen-lockfile --ignore-scripts
pnpm start
```

Open the [English workspace](http://127.0.0.1:39850/?lang=en#center). On a fresh install, the [default address](http://127.0.0.1:39850/) opens an empty workspace in Simplified Chinese. Select **EN** in the header for English or **ZH** for Simplified Chinese. Studio remembers your choice in this browser.

Try asking **Which records are missing links?** The answer counts only records you can access. In a blank workspace, try **Machine has ID, name and hours. Machine belongs to Workshop. Workshop has name.** Select **Generate preview** to inspect the [proposed model](docs/v0.39/preview-en.png) before submitting anything for review.

### Test a new expression with a small group

After installing Changqing Manufacturing, ask **Define industrial machinery**. Open **View suggestions** or enter **Semantic optimization**. A model administrator can group synonyms, replay previous questions and submit a trial. Members can label their own results. Reviewers compare recognition and knowledge recall across both groups and track regressions after rollout. See the [trial guide and sample requirements](docs/semantic-optimization.md).

### Teach the glossary a new expression

Type **Term governance** in the workspace. A model administrator can link a candidate to an existing asset or create a standalone term in an empty company. Optional local AI drafts bilingual definitions. Reviewers see the proposed wording and aggregate replay results. **Quality** shows recognition coverage, accuracy on labeled queries and recall of expected articles by release. See [setup, privacy and measurement](docs/term-governance.md).

### Look up and maintain a business term

Open **Workspace** and ask **Define production asset** after installing Changqing Manufacturing. Select **Compare languages** to inspect the terms for `Device`. Ask **Show equipment records** to find the two sample machines.

Try **Add alias Lathe fleet to equipment**. The assistant fills in the alias for review. A second person must approve the change before colleagues can use it. The glossary preserves source values, formulas, IDs and original knowledge articles. Each organization can give the same phrase its own meaning.

### Review a proposal in two languages

A supplier must be active for 30 days to qualify. The assistant asks for that threshold, then Studio tests the rule with 29 and 30 days. Switch languages while the proposal is open. The assistant's question and summary change together. The original request, rule expression, test results and reviewer comments stay intact.

![Supplier eligibility conversation with two passing rule tests and the proposed versions for review](docs/v0.39/dialogue-en.png)

*Captured in v0.39.0 using a local model fixture and the Studio job queue, simulator and review interface. [Compare the same proposal in Simplified Chinese](docs/v0.39/dialogue-zh-CN.png). Older or single-language replies may retain their original text. [How localization works](docs/language.md).*

### Test a manufacturing workflow

The manufacturing example runs without a model key, an external database or a Zhimai account.

1. Open **Workflows** and choose **Package validation**. Select the **Industry pack** node, choose **Changqing Manufacturing** and keep the sample data enabled.
2. Add **Link coverage** from the library. Save the workflow and select **Test**.
3. Select **Summary**. You should see **six nodes, four checks and zero alerts**. You can now inspect each branch or request an independent review. Publishing a workflow and installing its data require separate approvals.

The launcher starts a local PostgreSQL cluster. Use `STUDIO_PORT` and `STUDIO_PG_PORT` to override ports 39850 and 55473. Set `NODE24` to an absolute executable path if needed. Run `python3 scripts/local.py status` to inspect services and `pnpm stop` to stop them. Keep `.local/` private and the demo server on loopback. Local role switching is for development.

## From source files to a reviewed model

**Which workshop does machine Y1 belong to?** In this example, two CSV files describe two machines and one workshop. Studio matches the workshop IDs and proposes two object types, five fields and one relationship type. A reviewer can check both links against the original rows before publishing the three records.

![The workspace after approval, showing two object types, one relationship type and three records](docs/v0.38/studio-en.png)

Start with [your own files or an industry package](docs/platform.md#start-a-workspace). The [AI planner](docs/market.md) selects authorized modules and runs a trial. [Background tasks](docs/autonomy.md) can pause for clarification, resume after a failure or hand control back to a person.

Model calls are off by default. Configure a [provider](docs/ai-center.md#choose-a-provider) for model-assisted planning. The optional [modeling integrations](docs/orchestration.md) use Ontology Anything for extraction, NVIDIA Auto Ontology for semantic validation and [Helix Foundry](docs/foundry-workbench.md) for graph versions and loads. See the [engine setup](docs/engines.md) for prerequisites.

## Enterprise runtime

Open **Workflows → Operations → Enterprise runtime** to check worker capacity, queue delays and task outcomes over the last 24 hours. Select a call to inspect its steps. A separate reviewer approves changes to capacity, service targets and rates.

![Enterprise runtime showing one worker, two completed attempts, queue and execution times, and estimated cost](docs/v0.38/runtime-en.png)

In this run, only **2 of 34 module calls** had a configured price. The estimate covers those two calls. Studio reports unpriced calls and missing usage separately. The two completed attempts illustrate the display and provide too little data to assess production reliability.

- [Run a worker pool](docs/runtime.md#run-workers) with a shared PostgreSQL queue, workspace limits, lease recovery and automatic process scaling.
- [Isolate partner counters](docs/runtime.md#container-execution) with a pinned container image on every executor. Local development uses worker threads by default. External HTTP services need their own isolation.
- [Compare workflow versions](docs/rollouts.md) through scheduled checks, limited traffic and rollback rules. [Inspect runtime metrics and verification steps](docs/runtime.md#api-and-verification).

## Explore the platform

| Goal | Guides |
| --- | --- |
| Model objects and inspect evidence | [Workspace](docs/enterprise-workspace.md) · [Document readers](docs/modeling-components.md) · [Object and evidence model in Chinese](docs/%E6%8E%A5%E5%8F%A3%E4%B8%8E%E6%A8%A1%E5%9E%8B.md) |
| Propose a change and replay its impact | [Studio](docs/studio.md) · [Helix Founder](docs/founder.md) · [Historical replay](docs/implementation.md) · [Rules](src/rulebook.ts) |
| Build and share a workflow | [Visual editor](docs/compositions.md) · [Template export](docs/compositions.md#distribute-a-template) · [Partner releases](docs/market.md#publish-a-partner-release) |
| Manage access and approvals | [Organization](docs/organization.md) · [Data access](docs/access.md) · [Agent access](docs/access.md#connect-an-agent) · [Delegation](docs/communications.md) |
| Recover a failed sync | [Feed setup in Chinese](docs/%E9%AA%8C%E7%9C%9F%E6%95%B0%E6%8D%AE%E6%BA%90.md) · [Replay](docs/operations.md) · [Alerts and tickets](docs/dispatch.md) · [Background jobs](docs/jobs.md) |
| Maintain shared knowledge | [Knowledge capture](docs/enterprise-knowledge.md) · [Governance](docs/knowledge-governance.md) · [Impact](docs/knowledge-impact.md) · [Trials](docs/knowledge-trials.md) |
| Track business outcomes | [Goals](docs/objectives.md) · [Insights](docs/insights.md) · [Optimization](docs/optimization.md) |

### Optional Zhimai integration

The [Zhimai connector](integrations/zhimai/) supports native workflow and Agent entry points. The Haohu retail example covers return tracking, refund settlement and cost allocation. The [v0.37.0 pilot](https://github.com/velaris-hk/ontology-studio/releases/tag/v0.37.0) used synthetic orders, simulated roles and test services. No live payments were made.

A connected lab needs a compatible host and workflow catalog. Set `PAPERCLIP_DIR` and `HAOHU_CATALOG`, then run `pnpm local`. For a standalone demonstration of [verification feeds](http://127.0.0.1:39850/#feeds) and [sync recovery](http://127.0.0.1:39850/#ops), use `STUDIO_STARTER=pilot pnpm start` instead. Keep demo channels selected. Testing an external destination sends a real message.

## Development

See the [code map](docs/architecture.md), [workspace navigation](docs/workspace.md) and [contributor guide](AGENTS.md) for the relevant tests. Run database suites sequentially against the dedicated `studio_test` database. Browser tests require Chrome and accept `CHROME_BIN`. The learning suites also need the [local file readers](docs/term-governance.md#what-the-scanner-reads).

```sh
pnpm check
pnpm build
pnpm test:semantic-goals
pnpm test:semantic-goals:ui
pnpm test:semantic-operations
pnpm test:semantic-operations:ui
pnpm test:semantic-optimization
pnpm test:semantic-optimization:ui
pnpm test:learning
pnpm test:learning:ui
pnpm test:semantics
pnpm test:semantics:ui
pnpm test:language
pnpm test:language:ui
pnpm test:dialogue
pnpm test:dialogue:ui
pnpm test:flows:ui
pnpm test:autonomy:ui
```

For rich documents and receipt recognition, run [`pnpm modeling:setup`](scripts/modeling/setup.py) and [`pnpm proofs:setup`](scripts/proofs/setup.py) as needed. On macOS, image and PDF recognition use Vision and PDFKit. Linux uses local CPU RapidOCR (bundled ONNX recognition weights) and Poppler for PDF extraction and rendering; install the operating-system packages poppler-utils and util-linux before running proofs:setup. OCR needs no external model API. The Linux reader preserves the existing page/pixel bounds, measured confidence and issuance checks; unreadable, unregistered or conflicting evidence is still rejected. The repository excludes model weights, host configuration and customer data.

When Vision cannot run, the [offline reader](scripts/proofs/printed.h) can recognize clear, two-column printed receipts with minor skew. It compares Chinese text with the installed STHeiti, PingFang and Hiragino Sans GB fonts and uses multiple sizes of Menlo, Courier and Helvetica for Latin characters. Small print, pronounced skew, handwriting or different typefaces may need manual review. The reader flags ambiguous cells with zero confidence and rejects pages with no usable row. Verification still requires matching fields, issuance records and business checks.

After changing the reader, rebuild with `pnpm proofs:setup`. These checks exercise both the CPU path and the regular verification flow.

```sh
clang -O2 -fobjc-arc -framework CoreText -framework Foundation -framework CoreGraphics tests/printed-reader.m -o .local/bin/printed-test
.local/bin/printed-test
pnpm test:vouchers
pnpm test:policy
```

## Licensing

The original project code has no separate open-source license at this time. See the [third-party notices in Chinese](docs/%E5%95%86%E4%B8%9A%E5%8C%96%E4%B8%8E%E7%AC%AC%E4%B8%89%E6%96%B9%E8%AE%B8%E5%8F%AF.md) for the individual components.
