# Ontology Studio

**English** · [简体中文](README.zh-CN.md) · [Project map](docs/architecture.md) · [Operator guide](docs/dispatch.md) · [Contributor and AI guide](AGENTS.md) · [Release notes](https://github.com/velaris-hk/ontology-studio/releases)

Ontology Studio connects an enterprise ontology, source evidence, AI-assisted modeling, controlled experiments and human approvals. Start with a quality goal for your own objects and relationships. Connect a workflow or an Agent when you also want to measure execution.

**New in 0.37.0 · [Enterprise runtime](docs/runtime.md)**

Open **实施运营 → 企业运行** to see queue pressure, task reliability, model usage and estimated costs. Follow one trace through the worker, workflow steps and module calls. A second person reviews each change to service targets, capacity and prices. Run a [worker pool](docs/runtime.md#run-workers) against shared PostgreSQL and [isolate partner counters in containers](docs/runtime.md#container-execution).

**[Continuous operations and governed rollout](docs/rollouts.md)**

Compare two reviewed workflow versions with scheduled checks and a controlled share of normal requests. Set failure, warning and duration safeguards before the first request. Inspect the evidence before expanding, promoting or rolling back. Manage partner input permissions, concurrency, throughput and release retirement independently in each workspace.

**[Background implementation, runtime optimization and partner testing](docs/autonomy.md)**

Select **后台自主实施** in **智能编排** to let work continue after you leave. Reopen **实施运营** to answer a question, take over a plan or compare module results. An optimization runs against the approved version only after a successful trial and independent review. In **能力市场 → 开发者中心**, test a manifest on synthetic fixtures, inspect affected workflows and certify the exact release for your workspace.

**[AI orchestration and capability marketplace](docs/market.md)**

Describe a task or add files in **智能编排**. Studio finds authorized capabilities, assembles a workflow, tests it and shows what would change. A second person reviews the result before publication. Partners can [sign and publish](docs/market.md#publish-a-partner-release) modules and industry packages with the standalone Node 24 tool. Each workspace approves installations and upgrades independently. Published workflows keep their original versions.

**[Capability catalog and visual editor](docs/compositions.md)**

Open **能力编排** to connect modeling, validation and governance steps. Compare signed workflow and Agent outcomes, inspect each branch and ask another person to review before publishing. Export the diagram for another workspace to bind and test. [Build a template](docs/compositions.md#distribute-a-template) or generate the five examples with `pnpm flow:export`.

**[Portable modules and industry packages](docs/platform.md)**

Start from a blank workspace. Describe your data, import documents and tables, or install a versioned retail or manufacturing solution. Review the proposed structure, links, evidence and simulation before another person publishes. Run the six onboarding modules in process or deploy them separately using Node 24. [See the worker contract, examples and verification steps](docs/platform.md#compose-and-deploy-workers).

**[Goals and continuous monitoring](docs/objectives.md)**

In the Chinese workspace, try “30 天内将资料覆盖率提升至 95%，每天巡检，每周复盘”. Review the baseline and scope before authorizing background checks. Inspect deviations, compare proposed experiments, assign work through the current directory and verify published changes against the next reading. [Product boundaries and integration review](docs/objectives.md#product-review) covers what each connected system owns.

**What happens when the carrier corrects a return record after a refund?** Studio can identify the affected cases, assign work by role and compare the recalculated results with the original signed decisions. The Haohu example follows return tracking, refund settlement and cost allocation through native workflows and Agents.

**[Enterprise optimization center](docs/optimization.md)**

Follow signed business contribution across workflows and Agents. Compare trial results with concurrent controls, inspect uncertainty and check which scenarios depend on the same recalculations. Studio drafts a scoped experiment when rework repeats or contribution drops in both entries. A second person reviews it before any cases are assigned.

**[Controlled knowledge trials](docs/knowledge-trials.md)**

Try revised guidance in a specific organization, position and business scenario. Studio assigns eligible cases to the original or trial edition, compares signed outcomes and pauses allocation when risk limits are reached. An independent reviewer decides whether to expand, revise, roll back or publish to the full authorized audience.

**[Knowledge change impact](docs/knowledge-impact.md)**

Would an earlier check have avoided a second review? Edit a procedure to replay completed cases and compare rework, elapsed time, review cost and business contribution. Reviewers see the assumptions alongside the forecast. After approval, compare outcomes from the native workflow and Agent against the original estimate.

**[Enterprise knowledge governance](docs/knowledge-governance.md)**

Ask which guidance needs attention. Studio flags possible conflicts, overlapping procedures, expiring guidance and cases that required rework. Compare references, explicit adoption and verified outcomes by edition. A second person reviews the proposed wording before it becomes available to new cases. Earlier cases retain their original references.

**[Enterprise memory and shared knowledge](docs/enterprise-knowledge.md)**

Turn a verified source, a reviewed decision or a recurring exception into guidance colleagues can reuse. Choose the audience and expiry, then ask another person to approve it. Both Zhimai entry points record the guidance version applied to each new case. The local pilot checked six new cases and confirmed that the manufacturing workspace could not access Haohu knowledge.

**[Enterprise AI workspace](docs/enterprise-workspace.md)**

Ask which workshop uses a machine, check its evidence and propose a missing connection from one conversation. Each enterprise controls its own model, records, tools and access policy. A manager verifies the impact, an independent reviewer decides and a modeling administrator publishes. Personal record questions stay separate across workspaces and profiles.

**New in 0.24.0 · [Chinese conversations with Helix Founder](docs/founder.md)**

Describe a model, query a published graph or propose a configuration change from one Studio conversation. Check Analyst evidence and simulation results before independent review. The pilot compared three Haohu scenarios across both Zhimai entry points and built a separate equipment graph from two CSV files in an empty enterprise workspace.

**[Helix ontology workbench](docs/foundry-workbench.md)**

Bind a workspace, select documents or synced connectors and describe a graph. Answer questions, preview a version and recover interrupted operations in Studio. An independent reviewer checks the evidence before release. The pilot verified six new Zhimai cases and a separate inventory graph in an empty enterprise workspace.

**[Delegated tasks and Feishu replies](docs/communications.md)**

An owner signed in with Zhimai can authorize a time-limited background task and choose where to receive progress, questions, failures and results. Reply to a quoted Feishu direct message to continue validation. A separate reviewer must still approve the proposal in Studio. Delivery is opt-in. The [Haohu exercise](docs/communications.md#皓湖验收) used local receivers and synthetic data.

**[Background tasks and decisions](docs/jobs.md)**

Submit a change and close the tab. Open the bell in any workspace view to check progress, answer a question or resume a failed step. Studio retries temporary errors and saves each completed step. A tighter cost limit in the Haohu exercise would have added 12 evidence requests across 48 signed examples. Studio paused for the owner's decision before continuing. A separate reviewer still has to approve the release.

**[AI orchestration from one workspace](docs/orchestration.md)**

Describe a change and attach a policy or spreadsheet. Studio asks for missing details, selects tools and shows the expected impact. Ontology Anything extracts structure, NVIDIA Auto Ontology verifies the semantic catalog and Helix Foundry builds a separate graph for the proposal. Reviewers see the evidence before release. The owner can compare signed results from both Zhimai entries on the same page.

The connected Haohu lab passed eight synthetic cases across return tracking, refund settlement, cost allocation and a combined recovery path. The optional engines require local setup. [See the walkthrough and test results](docs/orchestration.md#皓湖演练).

**[Helix Foundry and NVIDIA Auto Ontology](docs/engines.md)**

Open **业务工作台 → 本体引擎演练** in the optional single-owner Haohu lab. Trace a signed decision from a source row into HelixDB, compare a staged graph with the current version and ask Analyst for supporting evidence. The native and Agent verification paths use the Foundry API and MCP respectively. NVIDIA's own service imports the semantic catalog and exports it for field and formula checks. The pinned upstream services run separately and require local setup.

**[Proactive business insights](docs/insights.md)**

In the connected Haohu workspace, Studio checks for incompatible rules, slow or repeated reviews, frequent evidence requests and contribution discrepancies. Start with a finding, compare the expected coverage and workload, then confirm a simulation. A separate reviewer must approve publication. After release, compare newly signed cases with the previous rule.

![A simulation comparing verification intervals and cost allocation checks](docs/v0.18/insights.png)

### [Configure by conversation in Velaris Studio](docs/studio.md)

Ask who reviews a refund and how often its settlement data syncs. Follow up with a change in the same conversation. Studio asks for missing values, shows each difference and runs a simulation before you submit it for independent review. The [two-level menu](docs/workspace.md) keeps individual tools available. The interface is in Simplified Chinese.

![Velaris Studio with three interactive Haohu scenarios](docs/v0.17/studio.png)

## Try it locally

Use a regular user account with Node.js 24+, pnpm 9.15.4, Python 3.10+ and PostgreSQL 16 tools (`initdb`, `pg_ctl`, `psql`) on your PATH. The local runner has been tested on macOS. You can set `NODE24` to an absolute Node executable path.

```sh
git clone https://github.com/velaris-hk/ontology-studio.git
cd ontology-studio
pnpm install --frozen-lockfile --ignore-scripts
pnpm start
```

Open the [Velaris Studio](http://127.0.0.1:39850/) to describe a request. See [provider setup](docs/ai-center.md#choose-a-provider) for generation and [materials and replay](docs/implementation.md) for document readers. A fresh standalone installation opens an [empty workspace](docs/platform.md#start-a-workspace). Local intake works without an AI key. Choose **安装方案包** for a guided example, then use the separate simulated reviewer to publish.

For the legacy verification exercise below, run `STUDIO_STARTER=pilot pnpm start` to seed the isolated demo.

1. Open [Verification feeds](http://127.0.0.1:39850/#feeds) in the **皓湖电商** demo workspace. Select **O04** and **HTTP API**. Keep **演练数据** (demo data).
2. Review the mapping, select **试查连接** (preview), then **保存并同步** (save and sync). No external account is required.
3. Open [Notifications and tickets](http://127.0.0.1:39850/#dispatch). Add a demo channel in **通知渠道**. Select your feed in **分派策略**, choose the role and channels, then publish.
4. Select **演练** in [Sync operations](http://127.0.0.1:39850/#ops). Find the new ticket, inspect its timeline and [follow the recovery steps](docs/dispatch.md). Demo messages stay on loopback. Testing an external destination sends a real message.

The standalone runner creates a local PostgreSQL cluster and binds the workbench to loopback. Set `STUDIO_PORT` or `STUDIO_PG_PORT` to override ports 39850 and 55473. Run `python3 scripts/local.py status` to inspect services and `python3 scripts/local.py stop` to stop them. Keep `.local/` private. It contains credentials, logs and database files.

## Configure by conversation

[Choose a model](docs/ai-center.md#choose-a-provider) on the server, then open the [studio](http://127.0.0.1:39850/#center). Try **新增对象和规则** to model supplier eligibility. A connected Zhimai lab adds the [three Haohu scenarios](docs/ai-center.md#haohu-pilot). Model calls are off by default.

## Who can do what?

Open [Identity and data access](http://127.0.0.1:39850/#access) and try **限制经办范围 → 生成权限草案**. Check which members can see which orders and what they can do. [Connect an Agent](docs/access.md#connect-an-agent) to submit a proposal without sharing an administrator session. Local instructions work offline. Optional model translation requires an explicitly configured provider.

Open [Organization and permissions](http://127.0.0.1:39850/#organization) as **建模管理员**. Choose **载入示例组织** to try the standalone example, or **从智脉同步** on a connected host. In **场景职责**, select O04, choose the entry, assign a reviewer, a handler and a first escalation role, then add a reason and publish. The [walkthrough](docs/organization.md) explains how to check the result and revoke access.

## What you can build

| Capability | Example |
| --- | --- |
| [Implementation and replay](docs/implementation.md) | Turn a policy into a proposal and inspect changed evidence requests for each order before release. |
| [Ontology and evidence](docs/接口与模型.md) | Define objects, properties and edges. Trace a fact to the approved document and model version. |
| [Assisted modeling](docs/modeling-components.md) | Extract proposed schema changes from documents and spreadsheets, then edit and review them before publication. |
| [Rules](src/rulebook.ts) | Simulate a rule, require a separate reviewer, and bind its inputs and actions to a workflow step or Agent. |
| [Verification feeds](docs/验真数据源.md) | Map HTTP API, PostgreSQL or Feishu Base fields to a verification template. Set predicates, refresh intervals and failure handling. |
| [Identity and data access](docs/access.md) | Map users to profiles and scope menus, actions, order lines, workflow entries and voucher access by workspace. |
| [Organization and permissions](docs/organization.md) | Group positions, limit a user's existing roles and configure who reviews evidence, handles tickets and receives escalations. |
| [Sync operations](docs/operations.md) | Monitor a shared timeline, acknowledge incidents, recover a feed, and verify affected cases in batches. |

## Where to start

- **Operators** can [recover a failed source](docs/operations.md) or [route its alerts](docs/dispatch.md).
- **Engineers** can [trace one decision through the code](docs/architecture.md) and read [the review and remaining limits](docs/review.md).
- **Contributors and coding agents** can use [AGENTS.md](AGENTS.md) to select the smallest relevant checks and identify commands that change local case data.

## Running the examples

The standalone app includes the graph editor, local workspaces, synthetic source fixtures and the operations dashboard. The optional [Zhimai connector](integrations/zhimai/) requires a separately provisioned host and workflow catalog to exercise case actions. Set `PAPERCLIP_DIR` and `HAOHU_CATALOG` and use `python3 scripts/local.py start` with a compatible local host. The host, organization configuration and case histories are excluded from the repository.

The Haohu e-commerce example covers return tracking, refund settlement and cost allocation. Local integration tests exercised both native workflow and Agent entry points. They used synthetic orders, a local HTTP fixture, a PostgreSQL demo table and a simulated Feishu API. No live payment or merchant system was involved.

Optional document modeling and receipt recognition have separate [modeling](scripts/modeling/setup.py) and [recognition](scripts/proofs/setup.py) installers. Use `pnpm modeling:setup` or `pnpm proofs:setup` when needed. Image and PDF recognition use macOS Vision and PDFKit. Model weights are excluded.

## Development

```sh
pnpm check
pnpm build
pnpm test
pnpm test:feeds
pnpm test:ops
pnpm test:ops:ui
pnpm test:dispatch
pnpm test:dispatch:ui
pnpm test:org
pnpm test:org:ui
pnpm test:iam
pnpm test:iam:ui
pnpm test:center
pnpm test:center:ui
pnpm test:workspace:ui
pnpm test:implementation
pnpm test:implementation:ui
```

Install the [local readers](docs/implementation.md#try-the-example) for the evidence and implementation tests. Run tests sequentially. Database tests use a dedicated `studio_test` database. Browser tests require Chrome and accept `CHROME_BIN`. Local role switching is for development. Do not expose the demo server to an untrusted network.

## Licensing

[Third-party notices](docs/商业化与第三方许可.md) cover the listed components. The original project code has no separate open-source license at this time.
