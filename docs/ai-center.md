# Configure a business change by conversation

[简体中文](AI配置中心.md) · [Open Velaris Studio](http://127.0.0.1:39850/#center) · [Architecture](architecture.md) · [Access control](access.md)

An administrator describes an outcome. The model asks for missing conditions and returns a proposal. Studio resolves identifiers against published objects, tests the proposed behavior and shows the changes to a reviewer. One publication applies the approved model, rules, bindings, feeds and access policy together. The UI is in Simplified Chinese.

## Choose a provider

Model calls are disabled by default. Configure **one** provider in the environment of the Studio launcher. Keep credentials in your environment or a secret manager. Restart Studio after changes. The access assistant uses the same provider.

| Selection | Server settings | Request destination |
| --- | --- | --- |
| `STUDIO_AI_PROVIDER=97api` | Use a dedicated `API97_GEMINI_KEY` and an optional `STUDIO_AI_MODEL` (default `gemini-4-neon`). | `API97_BASE_URL` accepts `https://www.97api.com` (default) or `https://nocfapi.97api.com`. The gateway uses the Gemini generateContent format. |
| `STUDIO_AI_PROVIDER=gemini` | `GEMINI_API_KEY` or `ZHIMAI_GEMINI_KEY`, which takes precedence. Optional `STUDIO_AI_MODEL` overrides `ZHIMAI_KNOWLEDGE_MODEL` and the default `gemini-3.6-flash`. Select a model enabled for your account. | Google [generateContent](https://ai.google.dev/api/generate-content) |
| `STUDIO_AI_PROVIDER=anthropic` | `ANTHROPIC_BASE_URL`, `ANTHROPIC_MODEL` and a matching `ANTHROPIC_AUTH_TOKEN` for Bearer auth or `ANTHROPIC_API_KEY` for API key auth. The token has priority. | Your configured HTTPS base plus `/v1/messages` |
| `STUDIO_AI_PROVIDER=off` | Overrides the optional local choice and legacy `STUDIO_ACCESS_AI=1` flag. | No model request |

The local launcher also accepts the provider name alone in `.local/ai-provider`. The environment takes precedence. It passes the selected provider settings to Studio only. If the provider rejects authentication, Studio reports the upstream 401 or 403 separately from session errors. It never retries with another provider. Check that the credential, endpoint and model belong together.

For [document-driven implementation](implementation.md), generation also sends policy clauses, supported rule cells, sheet headers and authorized field mappings. Replay rows stay local. The launcher can read a dedicated 97API key from `.local/api97-gemini.key` (owner-only permissions, no symlink) and the gateway origin from `.local/api97-base`. A Google key is never used at this gateway.

**What leaves the machine** when you select **发送** or continue the conversation includes the conversation, type and property metadata, relation endpoints, rule labels, workflow step codes, feed kinds and role labels. The server does not attach case records, files, authentication cookies, source passwords or directory members. Use synthetic identifiers. Never paste credentials or personal information. Prompts, responses and review notes are stored in the workspace. Provider usage charges may apply.

## Try it on a standalone instance

Start with the [local setup](../README.md#try-it-locally). With a Gemini key already available to the launcher, use `STUDIO_AI_PROVIDER=gemini pnpm start`. For an existing integrated workspace keep its normal integrated launch command. Open [**本体工作室**](workspace.md) as the modeling administrator. Select **新增对象和规则** and send the example.

> 新增供应商对象 Supplier，包含必填的供应商名称 name 和合作天数 days。建立准入规则，合作满 30 天才可通过。保留现有模型。

1. Check the object fields, expression and positive and negative examples. Reply to clarify or refine the proposal.
2. Choose **模拟验证**. Review the results, then choose **提交审核**. The engine runs inside a savepoint. Only the plan, its audit event and the simulation report persist.
3. A separate authorized reviewer opens the plan, checks changes and leaves a reason with **审核通过** or **退回修改**. The local fixture can simulate different people. A signed-in user keeps the same audit identity across profiles.
4. The author chooses **发布整套配置**. The server rechecks the original dependencies, simulates again and compares the result with the reviewed report. A mismatch rolls back the transaction. Revisions prevent replay. Rewriting a plan invalidates prior approval.

![Standalone supplier review with synthetic inputs](v0.14/center.png)

## Haohu pilot

Use an idle, isolated Zhimai fixture with [the organization assignments](organization.md), [access profiles and four-order operator scope](access.md), proof recognition installed, the three demo feeds and no pending case work. Start with the following request.

> 为皓湖电商配置退货物流、退款到账和成本分摊差异的异常补证，复用原有本体，绑定智脉原生工作流和 Agent 双入口。希望补证审核后自动续办并重算，按限定的订单范围给业务经办授权。

If asked to specify the limits and reviewers, use this synthetic test policy.

> 退货物流 O04 用 API，售后审核；退款到账 O09 用 PostgreSQL，财务审核；成本分摊 R12 用飞书多维表格，运营审核，未分摊金额不能超过10元。复用现有三条演练连接和凭证模板，按各节点默认范围重算。业务经办只看 D1010-L1、D1011-L1、D1012-L1、D1013-L1，仅用双入口。会话空闲30分钟后退出。其余权限保留。

| Node | Evidence and source | Human reviewer | Recalculate |
| --- | --- | --- | --- |
| O04 return tracking | Carrier image and HTTP API | After-sales | R10, R12 |
| O09 refund settlement | Receipt PDF and PostgreSQL | Finance | R02, R10, R12 |
| R12 allocation discrepancy | Allocation workbook and Feishu Base | Operations | R12 |

The proposed ¥10 ceiling also catches the ¥12 residual on the logistics and settlement orders. The preview checks signed-off facts from the four pilot orders against the requested routes for each entry. A follow-on R12 correction reduces the residual to ¥7. The fixture preserves the ¥102 allocation total. Gross margin is ¥340 and variable costs are ¥95, giving ¥245 of operating contribution.

The integrated local run used a real model, the native workflow and Agent jobs. All eight synthetic cases completed with 108 rule calls, 40 Agent jobs, 22 reviewed file records including rejections and 18 recalculations. The upstream API, database view and Feishu table use local demo data. No customer credentials, real payments or live notifications are required.

## Reproduce the checks

Run `pnpm check`, `pnpm build`, `pnpm proofs:setup`, `pnpm test:center` and `pnpm test:center:ui` in order. The database suite uses a controlled provider response and a temporary schema for fresh feed creation. The UI suite checks the provider-off state and five widths. On a disposable standalone demo with a provider already enabled, `node tests/center.mjs --model` calls the model and publishes the sample supplier change in the demo.

On the dedicated integrated fixture only, run `pnpm test:center:pilot`, `pnpm test:center:cases` and `pnpm test:center:verify`. The first two modify local configuration and cases. The pilot checks the structured output before exercising review with fixture identities. Local journals in `.local/center-*` allow continuation. Preserve them with their database. The verifier re-reads workflow receipts, identity and scope, evidence hashes, actions, rule versions, recalculation triggers and Agent job status.

## Extension and safety boundaries

- New objects, optional additions to existing objects, links and independent comparison rules are supported. Required fields on existing types, incompatible types and ambiguous connections block simulation.
- The automatic Zhimai bindings currently cover O04, O09 and R12. A new node needs a trusted adapter, evidence mapping and test samples. Existing organization assignments take precedence. Resolve conflicts before publication.
- Studio can reuse a matching authorized feed or create a **demo** connection with mappings and interval. Provision external destinations and secrets in [verification feeds](../README.md#try-it-locally) first. A paused, stale or conflicting feed cannot silently become a demo source. Schedules stay fixed during creation. To adjust an existing feed explicitly, see [Velaris Studio](studio.md).
- The [server contract](../src/config-center.ts) accepts session-scoped POST requests under `/api/center/` with a workspace query parameter. `overview` lists plans, `converse` reads settings or proposes a change, `describe` accepts implementation materials, `preview` runs the checks, `submit` verifies the report again, `review` records a decision and `publish` applies it. Send the plan ID and revision after the first request. The model never receives an execution token. The [access-only Agent inbox](access.md#connect-an-agent) remains separate.
