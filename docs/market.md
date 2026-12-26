# AI orchestration and capability marketplace

[简体中文操作说明](#简体中文操作说明) · [Visual editor](compositions.md) · [Modules and packages](platform.md)

## From a request to a reviewed workflow

Open **智能编排** on the [workspace home](http://127.0.0.1:39850/#center) or [modeling page](http://127.0.0.1:39850/#modeling) as an owner. Try one of these requests.

| Task | Example | Expected evidence |
| --- | --- | --- |
| Start from a spreadsheet | 设备属于车间，检查资料完整度和关联覆盖，超过 2 条告警就停止。 | Upload 设备.csv with 编号,型号,车间编号 and 车间.csv with 编号,名称. Check the two proposed types, relation and record count. |
| Inspect a package | 使用长青制造方案包的示例数据，试算规则并检查关联覆盖。 | The diagram binds the package version. The sample switch controls whether records are loaded. |
| Inspect a published workspace | 巡检已发布本体，核对关联覆盖和知识采纳。 | Authorized counts, usage and warnings for this workspace only. |
| Reconcile two Zhimai paths | 对在用本体做原生工作流与 Agent 双入口对账，核对当前规则、数据源、知识采纳和 Helix 装载。 | Matched receipts for the same scenarios, versions and recalculations. A mismatch stops the run. |

1. Enter the requirement and optionally add up to six supported files, 7 MB total and 200 tabular records. Use UTF-8 for CSV, TSV, Markdown and text. Excel, Word, PowerPoint (.pptx) and PDF need the [document conversion environment](modeling-components.md). Use one source per plan. Separate file imports from checks against current cases.
2. Check the disclosure below the input. **模型规划** sends the typed requirement, an attachment flag and generic capability identifiers to the configured [gateway](ai-center.md). Keep sensitive details out of the requirement. Filenames, file bodies, cell values, workspace rows, publisher descriptions and worker credentials stay out of that request. Local parsing can use object names and field labels to find installed checks. Independent workers receive their declared stage inputs only when authorized. Inspect the service list before enabling any.
3. Choose **生成并试跑**. Studio selects available stages, connects compatible ports, chooses parameters and executes the plan. The assistant can suggest an available marketplace listing. Installing it needs separate approval. Unapproved releases cannot enter the graph. A model response can suggest known checks. It cannot supply worker addresses, grant access or approve changes. When a provider is unavailable or its response is invalid, the planner identifies its local fallback.
4. Review **变更影响**, including the reference model version, proposed types, added or changed fields, relation types, records, warning counts and corrections. Live runs show authorized records and matching scenarios. These are observed counts and structural differences. They do not predict revenue. Select any step in **编排画布** to inspect it. Editing the workflow requires a fresh trial.
5. **提交审核** sends the tested version to a different principal. A reviewer opens **能力编排**, inspects the graph and trial, and chooses **审核编排**. Published plans can be run explicitly. A release does not update production records or open, refund or approve a business case.

### Recovery and retention

- If the headers and all data rows use a consistent alternate delimiter in an unquoted CSV or TSV, Studio adjusts the extension in memory. It preserves the cell values. Fix inconsistent rows in the original file.
- The automatic trial can repeat once. It can retry an authorized worker with its original binding or drop failed **optional** joint extraction. Explicitly required extraction, changed permissions, invalid bindings, business thresholds and inconsistent receipts block the operation. Automatic repair never relaxes a threshold. Multiple conflicting upper bounds require clarification. A limit from 0 to 200 applies to each check branch.
- `POST /api/compose-ai?space=…` accepts `action: "generate"`, a fresh UUID `id`, `question`, `files` (name and base64 data), `useModel`, optional `external` aliases and `prepare`. A persisted retry with identical request, identity and policy reuses its result. Reusing the ID for different input fails. Concurrent work is coalesced in the same process. Workers must be stateless and safe to retry. This direct endpoint is synchronous. Use [background implementation](autonomy.md) for durable work and checkpoints.
- The normal trace stores the diagram, selected parameters, aggregate results and planning notes. For a blank workspace only, **保留图谱候选用于首次安装** also stores the derived graph with record values and evidence for up to seven days of use. Expired or superseded candidates are cleaned up on subsequent access. The backend checks the workspace, issuer, author, seal, trial and fingerprint when the original owner chooses **使用已审候选**. This hands the candidate to a separate [installation review](platform.md#start-a-workspace), which has its own retention. Without that option, provide inputs again to generate an installation preview.

## Publish a partner release

Use Node 24. Download `market-publish-v0.37.0.mjs` and verify it with `SHA256SUMS` from the [release](https://github.com/velaris-hk/ontology-studio/releases/tag/v0.37.0), or run `pnpm market:bundle` in a checkout to build `dist/market-publish.mjs`. The bundled CLI runs without a Studio checkout or a dependency installation. The source equivalent is `pnpm market:publish`.

```sh
tool="$PWD/dist/market-publish.mjs"
vendor="$HOME/studio-example"
node "$tool" init "$vendor"
node "$tool" validate "$vendor/module-1.0.0.json"
node "$tool" sign "$vendor/module-1.0.0.json" "$vendor/signing.pem" "$vendor/module-signed.json"
```

Choose a new private directory outside source control. `init` creates an Ed25519 private key, a public registration example and four manifests covering two modules and two packages across two versions. Pick a unique publisher ID and update both registration and unsigned examples before signing. Never distribute `signing.pem`. Check that each version has only synthetic or distributable content. Supply the public key and publisher ID to the platform operator separately.

### Operator trust

Set `STUDIO_MARKET` to an operator-controlled file containing an **array** of trusted publishers. For a local exercise only, the following command wraps the example for workspace `studio`. In real deployments the operator independently selects the workspace IDs, destinations and token names.

```sh
node -e 'const fs=require("node:fs");fs.writeFileSync(process.argv[2],JSON.stringify([JSON.parse(fs.readFileSync(process.argv[1]))]),{flag:"wx",mode:0o600})' "$vendor/publisher.json" "$vendor/trust.json"
STUDIO_MARKET="$vendor/trust.json" pnpm start
node "$tool" sandbox "$vendor/module-signed.json" http://127.0.0.1:39850
node "$tool" publish "$vendor/module-signed.json" http://127.0.0.1:39850
```

With the standalone server running, repeat `validate`, `sign` and `publish` for `solution-1.0.0.json` and both 1.1.0 examples using fresh output filenames. The CLI posts to `/v1/market/releases` over HTTPS or HTTP loopback and verifies the returned content digest. The publisher signature authorizes a catalog submission only. Reposting an identical release returns the same receipt. Versions are immutable. An ID cannot change stage. Removing trust disables affected artifacts and dependent plans. Keep the two built-in offline examples for demos, or set `STUDIO_BUILTIN_SOLUTIONS=off` to disable the embedded packages and offline offers.

### Author a module or package

The [SDK](../modules/market.ts) checks a strict `studio.market/1` release. Give it short discovery tags, revision notes, any minimum dependencies and exactly one item. See the [examples](../solutions/market.ts).

- **Local check** — use a protocol 1 manifest with stage `quality`, `coverage` or `impact` and a nonempty `metrics` array. Supported counters are `objects`, `links`, `fields`, `missing`, `isolated`, `unused`, `sources` and `records`. The host evaluates the counters on a candidate graph.
- **Independent service** — omit `metrics`. Implement a [protocol 1](../modules/contract.ts) worker for semantic modeling, graph construction, quality, coverage, simulation or impact. It receives a validated stage input by `POST /invoke` and returns `{manifest, value}`. The manifest must exactly match the signed version. The host restricts redirects, timeout and response size. Use the [worker guide](platform.md) for the reference implementation. Studio never executes partner code inside its process.
- **Industry package** — include `item.kind = "solution"` with `item.pack` holding the versioned model, optional sample records, relations, case definitions and bounded checks. Installation adds the package to the chooser. Applying the package to a blank enterprise uses its own review. No migration of existing enterprise data is implied.
- **Dependency** — a `requires` entry such as `{"publisher":"example","id":"completeness","minimum":"1.0.0"}` requires a trusted, reviewed installation in the same workspace. Cyclic or missing prerequisites remain unavailable.

For an independent worker, the operator adds a route to that publisher's `routes` array. The signed release cannot choose its own endpoint. This example registers a separately hosted development worker.

```json
{"id":"inspector","version":"1.0.0","url":"http://127.0.0.1:39970","tokenEnv":"STUDIO_MODULE_KEY_INSPECTOR"}
```

Use an HTTPS origin outside loopback. Provide at least 24 characters of secret material through the named environment variable and the corresponding worker secret. Keep credentials out of manifests and URLs. Deploy each version independently. A route change invalidates the original approval. Publish a new version and request a fresh review.

## Install and upgrade

Use the [developer center](autonomy.md#partner-developer-center) to identify incompatible changes before requesting installation. An operator can enforce separate certification with `STUDIO_REQUIRE_CERTIFICATE=1`.

An owner opens **能力市场**, finds the publisher and version, reviews notes, dependencies and the number of published workflows on the current version, then selects **申请安装** or **申请升级**. A separate reviewer opens **待审核**, supplies a reason and authorizes or rejects it. Recheck the original grants, dependencies and routing if the application becomes stale. Withdraw and reapply as needed.

`POST /api/market?space=…` supports `status`, `request`, `withdraw` and `review`. The [market service](../src/market.ts) verifies signed releases against the current allowlist and scopes orders to both workspace and issuer. Upgrading adds a distinct version. The planner prefers the latest installed release. Published workflows continue using their original pins as long as those versions remain trusted, available and authorized.

## Verification

Run `pnpm check`, `pnpm build`, `pnpm test:market`, `pnpm test:market:ui`, `pnpm test:flows` and `pnpm test:flows:ui` sequentially. The market tests include a disposable local publisher and database schema, independent worker retry, negative access checks, published-version reuse, and a blank enterprise in Chrome. They do not require a live provider. To use a configured Gemini provider with synthetic prompts only, set `STUDIO_MARKET_AI=1` for the market UI and pilot commands.

Use [the isolated pilot](platform.md#verification) only with the prepared synthetic Zhimai fixture and no other active cases. Run `pnpm test:market:cases`, `pnpm test:market:receipts`, then `pnpm test:market:pilot`. These commands exercise three scenarios through both native workflow and Agent, change local fixture state and simulate independent reviews. The last command compares the exact signed receipt IDs and twelve recalculations before checking manufacturing isolation. It can replay the same closed cases.

## 简体中文操作说明

1. 所有者在工作台打开「智能编排」，输入「按附件建立设备和车间的关联，检查资料完整度，超过 2 条告警就停止」，上传两份带表头的表格。已安装的检查会按需求和资料结构匹配。未安装的能力可以从推荐进入市场申请。
2. 选择「生成并试跑」，在画布查看系统选用了哪些模块、自动修正了什么、哪些对象和记录会受到影响。点击失败节点查看原因。超出告警上限会停止，系统不会自行放宽上限。
3. 试跑通过后提交审核。另一位审核人核对版本和试跑结果，决定发布或退回。发布仅启用编排。空白企业如果事先勾选保留候选，原发起人可在七天内使用已审候选提交独立的初始化审核，无需再次上传。
4. 合作伙伴使用独立发布工具生成密钥、校验、签名并上传发行版。平台管理员登记公钥、授权企业和服务地址。私钥仅由合作伙伴保管。企业在「能力市场」按版本申请，另一位审核人确认安装或升级。旧编排继续使用已审核的版本。
5. 接入智脉后可说「对退货物流、退款到账和成本分摊做双入口对账，核对规则、数据源、知识采纳和 Helix 装载」。这一步读取已办结案件回执，检查两侧重算结果。它不会触发真实退款或对外通知。
