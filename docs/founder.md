# Chinese conversations with Helix Founder

[简体中文操作说明](#简体中文操作说明) · [Workspace setup](foundry-workbench.md) · [AI orchestration](orchestration.md)

Open **业务工作台 → 业务关系助手** at `/#center`. Describe the goal in Chinese. The same page can collect sources, show a graph answer, open a configuration proposal, run a simulation and present the next decision. The model can ask a question. The person who reviews a change must be different from its author.

## Enable the assistant

1. Follow [Configure a target](foundry-workbench.md#configure-a-target). Dedicate a Helix workspace and a scoped service identity to the enterprise. Check that Founder, the Analyst worker and a compatible model are available in Helix. Enable the Studio model gateway for language-based configuration changes.
2. Add `"founder": true` to the chosen object in the private target inventory. The default is off. Keep the inventory and key file at mode `0600`. The browser cannot choose an origin, supply credentials or submit native thread IDs.
3. Sign in as an unrestricted owner with access to Studio, source materials, downloads and applications. A reviewer sees the review controls. A restricted profile cannot query Founder. The flag grants read access to a **whole Helix workspace** through the service identity. Use it only if the owner may read all the material there. The model's page context provides a starting point for queries. It cannot enforce per-row access.
4. On an empty space choose **用资料生成图谱**, bind the authorized target, select at least two document sets or a synchronized connector, and review the goal. After binding, the selected target itself must permit Founder. Turning off the assistant leaves the approved graph and the conventional workbench available.

## What happens to a request

| Request | Service and confirmation |
| --- | --- |
| “用这两份资料建模，按车间编码关联设备。” | The [workbench](../web/foundry.tsx) carries over the goal. Select sources, answer generation questions and check the proposed types. First-load approval, loading and release review remain explicit. Helix stores the generation, versions and loads. |
| “目前有多少设备？按车间统计总工时。” | [Founder](../integrations/engines/founder.ts) starts a read-only turn on the published graph. Studio reads tool events, answers and available Analyst evidence. Follow up, respond to a question, stop a running turn or open a new conversation. |
| “把巡检记录的工时字段改为当班巡检时长。” | The [configuration center](../src/config-center.ts) queries or prepares a versioned proposal. Review the change, simulate its effects and submit it. The [job runner](jobs.md) can continue eligible work when delegation is active. |
| “确认发布。” | A message alone cannot approve or publish. The authorized reviewer checks the exact evidence in Studio. After approval the owner confirms publication. A graph release and a configuration release have independent versions. |

An attachment in the materials panel uses the existing [business intake](implementation.md) and [modeling orchestration](orchestration.md). For a Helix graph, select **用资料生成图谱** and upload the intended files inside that card. This keeps the source set explicit. A graph answer never applies a configuration change.

### State and recovery

The [server](../src/founder.ts) accepts `status`, `send`, `answer`, `stop` and `new` at `POST /api/center/founder?space=…`. It resolves the target from the authenticated issuer and space, checks the current access version and verifies the approved load before reading results back. The caller supplies an opaque cursor for changes. A retry reuses its token and the original request. Conflicting retries and stale cursors fail. Refresh to read the latest state. Use **核对并恢复** for an interrupted modeling operation.

Helix keeps the conversation. Studio's existing `engine_receipts` journal stores references and digests scoped to the space, issuer, member, access version, binding revision and release. The interface fetches up to five recent turns. **新对话** starts a separate thread and leaves the previous one in Helix. Changing the grant, binding or published load can prevent access to a previous thread. Treat native retention and access to the service account as part of the enterprise's data policy.

## Optional native Chinese client

The Studio conversation works without this client. For a single-owner lab, use the [pinned installation](engines.md) and its running local Helix service. [The locale](../integrations/founder/zh-CN.json) targets [Helix Foundry 2ce501b](https://github.com/HelixDB/helix-foundry/tree/2ce501bded6a76110ca212a47a4f5a382897c8bd). The [builder](../scripts/founder-zh.mjs) verifies source hashes and expression placeholders, then writes translated files into a separate ignored directory. Review and regenerate the mappings before changing the upstream revision. The original installation stays intact.

```sh
pnpm founder:zh
node scripts/founder-zh.mjs --check
(
  cd .local/founder-site
  corepack pnpm install --frozen-lockfile
  NEXT_DIST_DIR=.next-zh NEXT_PUBLIC_FOUNDRY_MODE=local NEXT_TELEMETRY_DISABLED=1 corepack pnpm exec next build --webpack
)
python3 -B scripts/founder-local.py start
```

The copied project pins pnpm 10.17.0. The lab launcher expects a private `.local/foundry19.key` and a backend on loopback port 39894. Use `http://127.0.0.1:39906` locally and `python3 -B scripts/founder-local.py stop` to stop it. This client uses Helix owner permissions directly. Keep it off shared networks. Use Studio for governed access.

The locale covers Founder prompts, navigation, conversations, tools, clarification cards, proposal actions and status text. Requests include a Simplified Chinese language preference. User data, previous answers, identifiers and raw supplier errors can retain their original language. The scope is Founder and its shared controls. Other Foundry administration pages have their own localization needs. See the upstream [license](../integrations/founder/LICENSE) and [notice](../integrations/founder/NOTICE).

## Reproduce the checks

Run `pnpm check`, `pnpm build`, `pnpm test:foundry`, `pnpm test:center`, `pnpm test:iam` and `pnpm test:orchestration` with the isolated test database. The Foundry tests inject remote responses for retries, follow-ups, cancellation, binding changes, access revocation and approval checks.

The remaining checks require the local **synthetic** fixtures. Model requests may incur fees. Use separate disposable targets, test roles and local notification receivers. Never point the pilot scripts at customer workspaces.

1. Prepare the [Haohu and inventory graphs](foundry-workbench.md#verification), keeping the private `.local/foundry23-plans.json` baseline. Enable Founder on both targets. `pnpm test:founder:live` starts new conversations and verifies responses, evidence and isolation. `node tests/founder-live.mjs --read` checks the saved pilot questions without starting new turns.
2. `pnpm test:founder:cases` creates six new cases in the dedicated Zhimai company. `pnpm test:founder:verify` follows the signed receipts and verifies graph reads through the native API and Agent MCP. The published graph is a projection of the signed baseline. New cases retain its release reference. The graph does not ingest the new cases automatically.
3. `pnpm test:founder:ui` checks the last pilot conversations, amount table, mobile widths, review boundary and workspace switch. Run `node tests/founder-ui.mjs --native` for the optional translated site. Adding `--send` sends a new introduction request.
4. Provision a third empty Studio space `trial24` titled **新企业 · 设备与车间** with a separate empty Helix target named **设备与车间**, exactly one enabled inventory entry, uploads and both test roles. `node tests/founder-blank.mjs --start --review --ask` binds, uploads two CSV files, generates and loads the graph, simulates both human roles and queries it. If an interruption leaves a loaded graph awaiting final submission, inspect the checkpoint first. Use `--loaded --review --ask` instead of starting over.
5. Run `node tests/founder-config.mjs` and then `node tests/founder-config.mjs --edit`. These commands simulate and publish two Studio configuration versions in that synthetic workspace, checking that the graph pin and the Haohu model stay unchanged.

### Pilot results

| Synthetic case | Native workflow | Agent | Difference |
| --- | ---: | ---: | ---: |
| Return tracking | ¥250.00 | ¥250.00 | ¥0.00 |
| Refund settlement | ¥250.00 | ¥250.00 | ¥0.00 |
| Cost allocation | ¥245.00 | ¥245.00 | ¥0.00 |

The six new cases produced 68 rule calls, 26 Agent jobs and 12 recalculations. The [comparison](../integrations/engines/contribution.ts) matches scenarios across the two graph reads, verifies the relation and checks reported contribution against revenue less variable cost in integer fen. It rejects missing or duplicate pairs. The two entry points represent the same scenarios and should never be added together.

The blank equipment enterprise used three devices, two workshops and 60 total hours. It started without an order, rule or Zhimai case. The inventory graph remained separate. The pilot uses a local issuer, separate workspaces and simulated identities. Production SSO, separate enterprise service credentials and real human sign-off require an independent deployment test.

## 简体中文操作说明

1. 管理员按[工作区绑定说明](foundry-workbench.md#简体中文操作说明)配置独立的 Helix 工作区，在对应授权项加上 `"founder": true`。只有可以查看整个目标工作区的所有者才适合开通。撤回这项授权后，已发布图谱仍可按原流程使用。
2. 打开「业务工作台」中的「业务关系助手」。输入“用设备表和车间表建模，按车间编码关联”。在当前页选择建模资料，核对字段、关系和追问。首次导入和图谱发布分别送审。
3. 发布后问“每个车间有几台设备，总工时是多少”。可展开图谱依据，继续追问或停止回答。皓湖演练的经营贡献按原生工作流与 Agent 分列，先看核算表，再按需查看模型解读。
4. 输入“把巡检记录的工时字段改为当班巡检时长”。核对影响，模拟验证后送审。审核人独立确认，所有者再发布。纯文字指令不能跳过审核。配置发布保留原图谱版本。
5. 页面刷新后会重新读取最近对话。遇到版本变化先核对当前工作区和已发布图谱。建模操作中断后使用「核对并恢复」，避免重复提交。

日常使用只需要工作室。可选的原生中文客户端供本机所有者验收，直接使用 Helix 所有者权限，请勿作为共享企业入口。
