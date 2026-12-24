# Background tasks and decisions

[Workspace](../README.md) · [Engine setup](engines.md) · [Verification](orchestration.md) · [皓湖验收](#皓湖验收)

## Submit once

Open **本体工作室** as the modeling owner. Describe what should change. If the proposal depends on a policy or workbook, attach it, wait for the intake summary and check the selected materials. Choose **发送** or **生成实施方案**. When the progress panel appears the server has accepted the request. You can switch pages or close the browser.

The bell in the header opens **后台任务** for the current workspace and identity. It shows up to 40 recent tasks with unread decisions and results first. Open one to see its current step and up to 20 recent events. A result notification stays unread until you open it. A question also clears when answered. The inbox is always available. [Optional subscriptions](communications.md) can send notifications to Feishu, SMTP email or HTTPS webhooks. Only the paired direct chat receives the question text.

| What appears | What to do |
| --- | --- |
| A question about the requirement | Answer in **需求对话**. The same task uses the new revision. |
| A proposed restriction or additional evidence requests | Inspect **变更预览** and the two replay populations. Choose **确认并继续** or **修改需求**. Access changes and edits to roles, entry points, recalculation scope, verification connections or expressions also prompt a check. |
| A graph mapping question | Answer each prompt. Studio sends the answers against the specific Helix round and checks the returned answers. A stale or conflicting reply requires a fresh proposal. |
| **等待重试** | Leave the task running. Temporary failures receive up to three retries per step after 5, 15 and 45 seconds. |
| **需要处理** | Check the error. Fix a missing credential or connection, then choose **重试本步**. For outdated inputs, revise the proposal or start a new one. |
| A completed query | Read the answer and ask a follow-up. Queries do not create a release. |
| A verified proposal | Choose **提交审核**. A different reviewer can approve or return it. The author chooses **发布整套配置** after approval. |

## How it continues

- Intake reads the selected files before submission. The worker starts with the saved material references and prompt. The model routes a query, requests clarification or proposes a change. Studio simulates writes inside a rolled-back savepoint, checks the impact and selects the required [engines](orchestration.md). The connected Haohu lab can verify a catalog, stage an isolated graph and check its relationships. Local proposals can finish without external engines.
- [Migration 018](../db/018-studio-jobs.sql) adds the job queue and event log to the existing database. The Studio server starts two workers. They select due jobs with `FOR UPDATE SKIP LOCKED`, renew a 30-second lease every 8 seconds and save progress only while holding the current lease. A stopped server resumes eligible work when it starts again. A running Helix generation is checked every four seconds. A paused question has no worker lease.
- Each completed step and its plan update commit together. A restart can repeat an uncommitted external request. Previously saved semantic imports, graph generation IDs and documents are checked before reuse. Studio also checks the original account and current owner grants on every claim. Editing a draft invalidates the previous approvals. An obsolete worker cannot commit over a newer lease.
- Authenticated calls use the regular workspace session. The worker resolves local owners in `demo` and `local_implicit` workspaces. Owners in `session` and `cloud_tenant` mode must explicitly [delegate to the worker](communications.md). The queue stores a grant reference. Browser cookies and cloud headers stay out of the database.
- The worker has no action for submitting, approving or publishing. The service checks the author, revision, state and receipts again at each release gate.

## API

Send requests with the current session, same origin and the normal `space` query parameter. Write requests use JSON. An event stream carries wakeups only. The client rereads job state after a notification or reconnect, with a 15-second fallback.

| Operation under `/api/center/` | Contract |
| --- | --- |
| `POST overview` | `background` indicates that the provider supports queued requests for this owner. When `needsGrant` is true, obtain explicit consent before queueing. Proposals include a scoped `job_id` when available. |
| `POST describe` or `POST converse` | Add a new `background` UUID to the usual prompt and optional discovery reference. Save the returned `job`. Retry an interrupted submission with its original UUID. For a clarification also include the displayed plan ID and revision. |
| `GET job-stream` | Server-sent events announce a connection or a change. |
| `POST jobs` | Send an empty object for the inbox. An optional `id` promotes a specific task. |
| `POST job` | Send `id`. The response includes the saved phase, state, question or reading and newest events first. |
| `POST job-action` | Supply `id`, the latest event `seq` as a string and `action`. Use `seen`, `retry`, `confirm` or `answer` with an ordered `answers` array. Stale decisions fail. Marking a prior event seen preserves later notifications. |
| `POST orchestrate` | Locate a task for an older engine draft or queue it from its stored step. Only the worker advances a job. |

## Reproduce the checks

Run `pnpm check` and `pnpm build`. Run the following suites sequentially. The queue tests use the dedicated `studio_test` database. The mobile browser exercise uses a test-only model fixture that returns an authentication rejection, a temporary error and a clarification. The graph adapter test includes an expired or conflicting answer.

```sh
pnpm test:jobs
pnpm test:jobs:ui
pnpm test:orchestration
pnpm test:iam:ui
```

The next sequence requires the isolated [R12 exercise](orchestration.md#皓湖演练), its configured provider, three engines and no active cases. It calls paid model endpoints if configured and publishes only in the isolated test workspace. The first command closes its browser after acknowledgment. Wait for the impact question before confirming. Wait for a verified draft before running the two-profile review fixture. If the model requests other details, answer them from the bell. Keep the local journals private.

```sh
pnpm test:jobs:pilot
pnpm test:jobs:confirm
pnpm test:jobs:review
pnpm test:jobs:cases
pnpm test:jobs:verify
pnpm test:jobs:outcome
```

## 皓湖验收

在「本体工作室」上传[退货制度](../examples/implementation/returns.md)和[10 元上限规则表](../examples/implementation/returns-10.xlsx)，要求保留现有权限和同步周期，按表格配置智脉原生工作流与 Agent。提交后关闭浏览器，再从顶栏铃铛进入任务。

本次演练使用 Gemini、已配置的三项引擎和合成数据。系统回放 48 份已办案卷，补证预计由 84 次增加到 96 次。另有 8 行上传样本，补证预计由 12 次增加到 16 次。系统询问是否保留从 12 元降到 10 元的未分摊上限。为检验增加补证后的处理路径，演练选择继续。

在 Helix 构图期间重启工作室。恢复后任务编号、方案及版本、语义库、生成编号和文档编号均未变化。工作室通过 47 项规则校验和 6 次凭证验真。Ontology Anything 解析两张表，提取 11 个实体。NVIDIA Auto Ontology 回读 6 个术语和 12 个字段。Helix Foundry 验证 8 个主体和 14 条关系。完成时工作台产生未读通知。

分岗测试拒绝了作者自审和未审核发布。通过审核后，作者在隔离环境发布规则版本 R13。每个场景均从两个入口分别执行。

| 场景 | 每个入口的规则调用 | 每个入口的下游重算 | 每个入口的经营贡献 |
| --- | ---: | ---: | ---: |
| 退货物流 | 14 | 2 | 245 元 |
| 退款到账 | 13 | 3 | 245 元 |
| 成本分摊 | 11 | 1 | 245 元 |
| 三节点连续补证 | 16 | 3 | 245 元 |

共 8 例、108 次规则调用、40 个 Agent 作业、22 份凭证和 18 次重算。工作台从签收记录复核四组配对，入口差异和经营贡献勾稽异常均为零。两个入口复用同一批样本，金额不能相加。验真连接使用本机接口、测试数据库及飞书协议模拟服务。没有执行真实退款。
