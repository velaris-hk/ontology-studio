# Helix Foundry and NVIDIA Auto Ontology in Studio

[English overview](../README.md) · [简体中文验收](#皓湖本机验收) · [Modeling components](modeling-components.md)

For explicit sources, workspace binding, staged loads and release approval use the [Helix workbench](foundry-workbench.md). For policy intake and proposals use [automatic orchestration](orchestration.md) on the Studio home page. The following advanced controls inspect signed cases separately.

In **本体工作室 → 本体引擎演练**, review the eight synthetic decisions. Sync the signed projection, generate an ontology and inspect the native version and its source mappings. Confirm the load, reconcile both entries and ask a question. Use **原生工具** to reach the native editors, connect a source or inspect a workflow run.

## What runs where

| Capability | Implementation and evidence |
| --- | --- |
| Studio authorization | [Engine controller](../src/engines.ts) checks the connected Haohu workspace, local implicit session, unrestricted owner and action rights on each call. It pins the work area and ontology, rejects a changed preview and stores [receipts](../db/017-engines.sql). |
| Data minimization | [Projection](../integrations/engines/snapshot.ts) takes the latest eligible signed exercise for each scenario and entry in the recent run window. It checks model and rule revisions, evidence validity, final approved steps and integer amounts. Only a derived exercise label, scenario, entry, node codes, rejection count and five financial measures leave Studio. |
| Helix sources | [File intake](../integrations/engines/foundry.ts) uploads an isolated CSV and a Markdown guide to the official object store. The CSV is the graph input. A [separate PostgreSQL projection](../integrations/engines/feed.ts) tests the read-only connector and manual sync automation. Refreshing the database alone cannot modify a loaded CSV snapshot. |
| Helix ontology | [Generation](../integrations/engines/lifecycle.ts) uses the ontology agent. The drill is unchanged: one CSV, connectors off, and the first confirmed load still requires a current version. The modeling loop answers a generation, cancels it, revises a version, compares two versions, settles a name, starts or stops People enrichment, researches a company and drafts a goal without generating, reads rule breaks, cancels a load and sets a ready load current. Each action is confirmed by a later read. Company research has no read route, so its receipt is the confirmation; a crash after Helix accepts it and before that receipt is stored can create a second row. Founder chat, question rating, use-case runs and automation approval stay on the native page because they do not change the ontology draft. |
| Graph, provenance and usage | [Verification](../integrations/engines/verify.ts) joins Review to Scenario, compares every field and computes the difference between gross and variable expenses inside HelixDB. Each row needs a matching source for its contribution and relationship. Native decisions use the graph API. Agent decisions use the fixed MCP read tool. The two Foundry use cases record these verification reads after the original Zhimai runs. |
| AI and operations | Founder runs in the native site. Studio sends read-only Analyst questions for a verified load and displays the answer and citation counts. The native question thread contains the full queries. The dashboard tracks the current load. The manual sync automation needs approval in Foundry. Studio never enables a timer, public share, email or external write automatically. |
| NVIDIA | [Interchange](../integrations/engines/nvidia.ts) imports the data catalog, business term, attributes and SQL formula through the official server. It exports by the returned database ID and validates field ownership and formula lineage. It sends no case rows. The original embedded extraction path continues to run independently. |

The optional local stack is for one trusted operator. The native sites have their own authorization. Anyone who can open the local Foundry site has local-owner access. Keep it off shared hosts and public networks. Never forward the local ports or use the demo with customer data. Studio does not transfer Zhimai permissions into these native consoles. A confirmed sandbox load has no effect on published Studio rules or signed Zhimai records.

## Start a local lab

Use the integrated Zhimai pilot with the current published model and rules. All four exercise paths need signed native and Agent runs within the latest 60 runs. The operator also needs Docker Compose, Python with uv, Node 24, pnpm, PostgreSQL 16 with vector and pg_trgm, and enough local storage for both upstream stacks. Allow only loopback access to ports 39893–39898 and 8333. Use a dedicated Docker context. The launcher defaults to `colima-ontology19` and uses the Compose project `ontology19`.

1. Start the local pilot as described in the operator guide. Confirm `http://127.0.0.1:39850` and the dedicated PostgreSQL cluster are running. Install Studio dependencies with `pnpm install --frozen-lockfile` and build with `pnpm build`.
2. Download the two pinned source archives into the ignored directory. The installer checks the archive digest before first extraction. Use a clean lab directory. Never replace an existing installation with an unreviewed upstream tree.
3. Run the installer from this repository. The [launcher](../scripts/engines.py) starts the original digest-pinned Helix images, a dedicated [projection database](../scripts/engine-feed.py), NVIDIA's backend and native Next.js development server. It provisions the dedicated catalog and binds the local Foundry project. The first installation and dependency downloads require network access.

```sh
mkdir -p .local/upstream
curl -fL https://codeload.github.com/HelixDB/helix-foundry/tar.gz/2ce501bded6a76110ca212a47a4f5a382897c8bd -o .local/upstream/helix.tar.gz
curl -fL https://codeload.github.com/NVIDIA/auto-ontology/tar.gz/70e75e5b3ea1ee206a9c6e32518574e14f301016 -o .local/upstream/nvidia.tar.gz
pnpm engines:start --install
```

On subsequent starts run `pnpm engines:start`. Use a pre-existing Docker context with `DOCKER_CONTEXT` if needed. On macOS, one tested option is `colima start ontology19 --activate=false --cpu 4 --memory 6 --disk 26 --mount none --runtime docker`. The scripts use the official [Helix release tree](https://github.com/HelixDB/helix-foundry/tree/2ce501bded6a76110ca212a47a4f5a382897c8bd) and [NVIDIA release tree](https://github.com/NVIDIA/auto-ontology/tree/70e75e5b3ea1ee206a9c6e32518574e14f301016). Keep `.local` private. The native NVIDIA console uses the local bootstrap administrator from `.local/nv19.json`. No credentials are sent to the Studio frontend.

Choose a model in Foundry Settings → AI models. For the optional tested 97api path, place the approved local key in `.local/api97-gemini.key` with owner-only permissions and use `pnpm engines:start --gemini`. [Linking](../scripts/link-foundry.mjs) preserves an active provider. The [transport](../integrations/engines/gemini-budget.mjs) runs without a host port, only accepts the configured Gemini models and raises short output budgets to accommodate reasoning tokens. It forwards requests only to the fixed 97api HTTPS chat endpoint. Provider checks, generation, use case assessments and questions may incur real fees. The compatible model's local zero-price setting is not a provider invoice.

Reopen Studio after setup. To disable this integration remove the local binding from use by moving `.local/engines.json` outside the lab. Stop the dedicated services separately. Retain the Docker volumes and NVIDIA database if the same receipt history is required.

## Check the result

- `pnpm test:engines` exercises the scope, stale input, graph, retries and semantic checks without network access.
- `pnpm test:engines:live` checks the existing verified exercise after Analyst has answered and the manual sync automation has run. It needs Chrome or `CHROME_BIN`. It verifies pinned graph reads over both protocols, the NVIDIA export, MCP discovery, negative requests and layout. It uses a separate browser session and writes access audit records. It never starts a generation or publishes a change.
- The pilot accepts an explicit graph contract. If generation chooses different labels or a different mapping, inspect the native version and correct the draft before accepting the result. No local computation substitutes for a failed graph or provenance check. Activity is tracked per preview stamp. Source changes require a fresh preview.

## 皓湖本机验收

0.19 版本的独立引擎验收使用已签收的合成演练，本体 V1、规则 R11。退货物流、退款到账、成本分摊及连续补证四条路径分别来自智脉原生工作流和 Agent。原有签收记录经只读复核，未重新办理退款。

| 核对项 | 本机结果 |
| --- | --- |
| 数据接入 | CSV、Markdown 上传成功，独立 PostgreSQL 只读同步 8 行，手动自动化执行成功。 |
| 本体与装载 | Gemini 经原生探测通过，实际生成 Review 和 Scenario，装载 12 个对象和 8 条关联。V1 当前生效，退回次数约束经模拟后进入 V2 预览。两版分别回读 8 条 Review。 |
| 双入口核对 | 工作流 API 和 Agent MCP 各 4 条，回查金额字段与关系的原始行共 16 项。经营贡献按每条 34,000 分减 9,500 分得到 24,500 分。相同案例跨入口不累加。 |
| 规则边界 | 上游 Datalog 预检拒绝直接书写减法。经营贡献使用 Helix 查询表达式 `diff` 重算，并在 Studio 比对。NVIDIA 同步等价 SQL 公式。当前图谱没有把该减法登记为 Datalog 约束。 |
| 问答与使用记录 | Founder 实际中文回答每个入口 4 条。Analyst 返回查询与引用，工作台可以输入新的中文问题。已验证看板、使用记录、审计和原生版本对比。 |
| 语义目录 | 官方服务导入、重复导入和导出成功。1 张表、10 列、1 个业务术语、10 个属性、1 条公式。已登录原生控制台并核对术语存在。关闭嵌入计算，未验收 NVIDIA 在线问答、语义自动发现或 SQL 对生产库执行。 |

本地版的工作流用量页可以查看执行详情。成员接口明确返回仅有一个所有者。云端 API 发送令牌、多成员协作、外部 SaaS 逐家授权、对外通知和生产业务数据均未验收。新方案的联调见 [0.20 统一调度](orchestration.md#皓湖演练)。
