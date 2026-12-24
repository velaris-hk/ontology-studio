# From a policy to a verified release

[Overview](../README.md) · [简体中文操作指引](#皓湖演练) · [Architecture](architecture.md) · [Engine setup](engines.md)

In a connected Haohu lab, open **本体工作室** as the modeling owner. Describe a business change, upload the [policy](../examples/implementation/returns.md) and [workbook](../examples/implementation/returns.xlsx) and choose **生成实施方案**. Clarify missing decisions in the conversation. Use the [background task inbox](jobs.md) to check progress from any page, including after closing the tab. Expand the verification line for engine results. Review the proposed changes and the separate comparisons for signed cases and spreadsheet rows.

A sample request is “按制度和规则表配置退货物流、退款到账、成本分摊的原生工作流和 Agent。保留现有权限和同步周期，复用验真连接，比较补证次数。” Both the UI and API require an independent review before release.

## How Studio selects tools

The configured model interprets the conversation and maps requested changes to typed objects, fields, rules and workflow bindings. The server chooses from a fixed set of operations based on the input formats and validated changes. The provider has no credentials for tools, permission to publish or ability to choose arbitrary endpoints.

| Input or change | Work performed | Evidence in the proposal |
| --- | --- | --- |
| Plain text or Markdown | Read locally. For rich documents run Ontology Anything's local `oa-convert`. | Clauses and source locations |
| Populated spreadsheets | Run Ontology Anything offline for each table. Check the extracted shape against the source, keep type hints and match fields against the authorized catalog. Replay the original rows separately, including duplicate entities. | Sheet and entity counts, matched fields and local replay |
| Question or missing decision | Answer from the current catalog or ask the user to clarify. | Conversation without a publishable change |
| Permission-only change | Simulate the policy under the current grants. Skip external modeling. | Access diff and local validation |
| Model, rule or workflow proposal | Run the real Studio validators in a savepoint and roll back. Compile a typed catalog with terms, column attributes and monetary units. Import into NVIDIA Auto Ontology and export by the returned database ID. Verify each table, attribute and field binding. | Test results, source checks, impact, term and field counts |
| Verified catalog | Project the approved column names into a proposal CSV. Helix Foundry generates and loads a graph in a separate tenant. Read native bindings through the graph API and Agent bindings through its MCP read tool. Check subject counts, edge values, violations and source row references. | Matched relationships and a plan fingerprint |

The Helix graph describes candidate configuration. Each `Binding` points to a `Subject` such as a workflow node or an object type. Field definitions, links and rule references become typed binding records. Studio owns the compiled domain schema, execution and approval history. The separate [advanced lab](engines.md) models signed decisions and supports native tooling. The two graphs have different purposes and separate versions.

NVIDIA receives a compiled catalog through its own import and export service. The model in Studio proposes semantics. This path uses neither NVIDIA-hosted inference nor a connection to a live order database. An optional [separate extractor](modeling-components.md) supports local inference. Only designated policy text, schema and configuration metadata enter the configured model request. The graph agent receives a narrow projection with identifiers, policy codes and integer limits. Never include customer data, secrets or account details in prompts or policy sheets.

## Operational checks

- Use a dedicated local Zhimai integration, the [document readers](implementation.md), an authorized [model](ai-center.md#choose-a-provider) and the [engine stack](engines.md). The proposal path needs the bound project and local services. The advanced signed-decision path also needs its eight completed cases. With a model provider, standalone workspaces can run local validation in the background.
- An unrestricted owner can start a task. [Session and cloud accounts](communications.md) require an active grant for background execution and a dedicated, issuer-pinned installation for the optional proposal engines. Studio rechecks the authenticated workspace, author, revision and stage on each step. The server runs a [durable queue](jobs.md) and the browser receives progress notifications. Close the page at any point after acknowledgment. Resolve outstanding questions from the bell and use **重试本步** after fixing a persistent error. A changed dependency requires a new proposal.
- The draft fingerprint covers the plan ID, organization, base versions, typed intent, discovery, conversation, model receipts and simulation. Submission and publication re-read the referenced catalog and graph. Missing, expired or inconsistent evidence blocks the decision. Editing clears previous approvals. Reviewers can return a failed proposal without calling external tools.
- **提交审核** queues the verified revision. A separate reviewer can approve or return it with a reason. The author chooses **发布整套配置**. The release transaction recomputes the report and aborts on any difference. An isolated graph load does not activate a Studio workflow. Engine objects remain in the dedicated local services for later verification.
- After running the new workflow, select **核对发布后签收** on the published proposal. Studio rechecks the engine references and compares the newest eligible synthetic receipt per scenario and entry in the recent 60 runs. It filters by organization, workflow, release time, model and rule version, and excludes invalid evidence. A pair must agree on amounts and approved steps. Each contribution must equal gross profit less variable expenses. The two entries represent the same sample. Never sum their amounts.

## Reproduce the checks

Use Node 24 or later. The first commands need no model provider. The Python reader suite needs the local modeling installation.

```sh
pnpm check
pnpm build
pnpm test:orchestration
pnpm test:engines
pnpm test:modeling:components
```

The following steps are specific to the isolated Haohu fixture after the [R11 exercise](insights.md). They call configured models, can incur charges and change synthetic cases. The review command uses two test identities to exercise the approval boundary. Keep local journals private. Do not run these commands on a shared or production tenant.

```sh
pnpm test:orchestration:pilot
pnpm test:orchestration:review
pnpm test:orchestration:cases
pnpm test:orchestration:verify
pnpm test:orchestration:outcome
```

## 皓湖演练

在本机皓湖隔离环境用建模管理员打开「本体工作室」，描述需求并上传制度和 Excel。点击「生成实施方案」，核对系统识别的触发节点、岗位、金额单位和重算范围。资料缺少关键条件时，直接在对话里补充。展开「自动验证通过」可以查看三项引擎的结果。展开「历史影响回放」可以逐行查看变化。提交后由资料审核员复核，作者在审核通过后发布。办理完成后，在同一份方案点「核对发布后签收」。

本次采用合成资料。工作室使用 Gemini 生成业务方案，Ontology Anything 读取两张工作表，提取 11 个实体。NVIDIA 服务回读 6 个术语和 12 个字段。Helix Foundry 在独立空间生成 8 个主体和 14 条关系，其中 6 条是入口绑定，8 条是对象字段。47 项规则测试、6 次凭证验真和 6 次反向拦截通过。

| 样本或场景 | 验收结果 |
| --- | --- |
| 48 份已办案卷回放 | 补证次数由 84 降至 72，12 份案卷变化 |
| 8 行上传历史订单回放 | 补证次数由 16 降至 12，4 行变化 |
| 退货物流 O04 | 售后审核，重算商品毛利和经营贡献。两入口各 250 元经营贡献 |
| 退款到账 O09 | 财务审核，重算退款冲减、商品毛利和经营贡献。两入口各 250 元 |
| 成本分摊 R12 | 运营审核，未分摊上限从 10 元调到 12 元。两入口各 245 元 |
| 三节点连续补证 | 按顺序审核、续办及重算。两入口各 245 元 |

新规则 R12 生效后，智脉原生工作流和 Agent 各完成 4 例。合计核对 100 次规则调用、38 个 Agent 作业、18 份凭证和 18 次重算。四组签收结果一致。回放是模拟估计，案例使用本机接口、PostgreSQL 演练数据和飞书协议模拟服务。没有执行真实退款。
