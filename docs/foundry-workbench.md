# Helix ontology workbench

[简体中文操作说明](#简体中文操作说明) · [Project map](architecture.md) · [Single-owner lab](engines.md)

An empty Studio space can build and publish a graph with no orders, signed runs, Zhimai connection, R12 rule or local demo snapshot. Helix owns the generation, version, loaded graph and entity decisions. Studio controls access, records operations, checks the remote result and holds independent approvals. Graph publication and business-rule publication remain separate decisions.

## Configure a target

1. Provision an isolated Helix workspace, an ontology, a model and scoped service access. Assign a different Helix workspace to each Studio space. Keep the local single-owner Helix site on loopback.
2. In Studio assign the unrestricted owner and reviewer to different people. The authenticated host supplies the issuer and member identity. A new organization grants access to its creator alone, so add an independent reviewer before the first load.
3. Store the credential in `.local/inventory-key.key` with owner-only permissions. Supply a private JSON inventory in `.local/foundry-targets.json` or set `STUDIO_FOUNDRY_TARGETS` to an absolute file path. Use mode `0600` for both files. Keep them outside version control. This example uses fictional values.

```json
[
  {
    "key": "stock-model",
    "name": "库存与仓库",
    "issuer": "example-company",
    "space": "inventory",
    "origin": "https://helix.example.org",
    "storage": "https://files.example.org",
    "workspace": "inventory_workspace",
    "ontology": "inventory_ontology",
    "credential": "inventory-key"
  }
]
```

The credential is a file stem. The browser only selects from the operator's grants. Origins use HTTPS or loopback HTTP. Configure the object store's actual signed PUT origin for uploads. Omit `storage` to select existing sources only. One space can choose among multiple targets, with one active binding at a time. The server rejects an inventory that shares an instance and workspace across Studio spaces. Use a canonical origin for each Helix installation and a separate scoped service identity for each customer. The local owner's credential is suitable only for isolated tests.

Rebinding rotates the revision and clears the active publication pointer. Previously pinned cases retain their original release IDs. A stale browser, revoked grant or different issuer cannot resume an operation on another target. Rebinding a different target requires completing or archiving the active draft. Keep the previous grant available while reconciling an uncertain write.

## Operate and recover

Open **业务工作台 → 管理业务图谱**. A provisioned empty space opens the workbench directly by default. With Founder enabled, choose **用资料生成图谱** in the conversation. The separate **本体引擎演练** control continues to use the signed Haohu exercise.

| Step | What Studio checks |
| --- | --- |
| Select sources | Use at least two distinct document sets or one synced table connector. A connector includes its synced tables. Document-only requests explicitly set `noConnectors`. All requests disable automatic loads. |
| Upload | Use CSV, TSV, Markdown, plain text, JSON or JSONL, one UTF-8 file at a time, up to 4 MB. Wait for the files to become readable. Split a set spanning multiple document pages. |
| Generate or revise | Capture the generation ID and read the workspace, ontology, selected sets, actual connector tables and revision parent. Answer a question round in Studio. Cancel an active generation when needed. |
| First load | Helix requires a current load before staging. The reviewer first approves the definition. The owner initializes the Helix graph. Studio still requires a separate graph review and explicit publication before a case can pin it. |
| Later versions | Load beside the current graph. A preview can be cancelled while writing or explicitly removed before promotion. Current loads are protected. |
| Verify and review | Read the exact version and load. Check source snapshots, type counts, outstanding entity cards, read failures and rule violations. A partial graph cannot pass. A second person reviews the same evidence. A changed input invalidates approval. |
| Publish | The owner confirms the switch. Studio checks the current graph again before persisting the release. A new Zhimai case reads the pinned graph through the native API or MCP and retains the graph reference alongside its own rule revision. |

When the remote response is lost, reopen the workspace and choose **核对并恢复**. Studio records the intended operation before submitting a generation, revision, load or promotion. It can recover a unique new generation, replay a load with its original client token or confirm a promotion by the actual current load. It refuses uncertain matches. A missing revision acknowledgement cannot prove which edits were accepted. Confirm ambiguous results before ending the wait. Do not resubmit blindly. This protocol does not guarantee exactly-once delivery across the two databases.

Name ambiguity belongs to the current load. The owner explicitly links an existing entity key or marks it absent. Studio settles the review and looks up the returned decision ID. The next load must pass checks before publication. A staged card is read-only. If a preview introduces a new unresolved conflict, withdraw the preview and correct the source or draft. Generation questions use a separate endpoint.

The operator still provisions Helix instances and provider credentials. The workbench covers modeling through publication. Opt in to [Chinese Founder](founder.md) to ask questions about the published graph and prepare changes on the same page. Question scoring, use case execution and native automation approval remain in Helix.

## Implementation map

- [Target inventory](../src/foundry-targets.ts) and [remote checks](../integrations/engines/workbench.ts) enforce the scope. [The client](../integrations/engines/foundry.ts) sends only fixed paths and approved upload requests.
- [Controller](../src/foundry-workbench.ts) handles `POST /api/center/foundry` with `{revision, seq, command}`. Refresh with `{"seq":0,"command":{"action":"status"}}`. Other commands use the returned revision and sequence.
- [Bindings and releases](../db/020-foundry-bindings.sql) contain references. `engine_receipts.report.loop` retains the operation and review checkpoints. The graph remains in Helix.
- [Runtime](../src/foundry-runtime.ts) guards new cases. [Studio UI](../web/foundry.tsx) displays the current action, source selection and approval evidence.

## Verification

Run `pnpm test:foundry` against the isolated Studio test database. It injects synthetic Helix responses, including lost acknowledgements, concurrent submissions, stale revisions and approval failures. Run `pnpm check` and `pnpm build` first.

The following optional pilot requires an isolated local Zhimai company and two published synthetic graphs. It can write cases and incur model costs when generating the graphs. It uses the R14 fixture from [the previous exercise](communications.md). Never run it against customer data. Keep the original pilot journals and credentials private.

1. Bind `haohu` to a dedicated test ontology. Upload the two CSV sets from the signed projection described in [the lab guide](engines.md). Use `reviews.csv` with the rows produced by `exercises(projection)` and `scenarios.csv` with one `scenario` column and four unique scenario codes. Keep the exact Review fields, Scenario keys and `of_scenario` relation. Confirm the eight Review objects and four scenarios before publishing.
2. Create a blank Studio space named `blank23` with a separate empty Helix workspace. Upload two inventory files, generate and publish the example below. Exercise a second version with a staged load.
3. On a new exercise, run `pnpm test:foundry:cases` once. It exclusively creates the baseline journal before launching three native and three Agent cases. Resume an interrupted case run with `node tests/recovery-cases.mjs --foundry`. Run `pnpm test:foundry:verify` for the signed case, calculation, graph and isolation checks. Run `pnpm test:foundry:ui` for responsive switching and reloads. The UI check needs Chrome or `CHROME_BIN`.

## 简体中文操作说明

在「业务工作台」选择「管理业务图谱」，建模管理员绑定已授权的本体。空白工作区首次进入时直接显示建模步骤。可以上传两份 CSV，分别命名为 `stock.csv` 和 `depots.csv`。

```csv
sku,depot,units
P001,A1,20
P002,A2,9
```

```csv
code,city
A1,Nanjing
A2,Hangzhou
```

建模需求可以写成「按 sku 识别 StockItem，按 code 识别 Depot。保留整数库存 units，用 stored_in 关联商品与仓库。只用这两份资料。」

首次导入前，资料审核员核对对象和关系。建模管理员确认导入，核对图谱后送审。审核员通过后，管理员再确认发布。后续版本先预览导入结果，正式版本继续可用。右上角刷新可以重新读取远端结果。遇到网络中断先使用「核对并恢复」。

本次本机联调使用合成资料和模拟审核身份。皓湖三场景的六个新案件共执行 68 次规则调用、26 个 Agent 作业、12 次下游重算。退货物流、退款到账、成本分摊的经营贡献分别为 250 元、250 元、245 元，两个入口逐项一致。空白企业生成两件商品和两个仓库，在浏览器完成第二版预装载、审核和切换。跨空间绑定、不同绑定版本的写请求和越界装载读取均被拒绝。没有向业务收件人发送通知。

## Founder 与中文界面

[Helix Founder](https://github.com/HelixDB/helix-foundry/blob/2ce501bded6a76110ca212a47a4f5a382897c8bd/backend/agent/tools.go) 是 Foundry 内置对话助手。它能检索图谱、调用 Analyst、追问用户，按权限准备本体生成、修订、连接器同步、审核、看板和自动化操作。执行权限和人工确认仍由 Helix 管理。

从 0.24.0 起，可按工作区开通[中文本体助手](founder.md#简体中文操作说明)。图谱问答只读，建模、变更和审核沿用工作室已有流程。另提供固定版本的原生 Founder 简体中文构建，供本机所有者验收。
