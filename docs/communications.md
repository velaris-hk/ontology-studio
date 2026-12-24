# Delegated tasks and Feishu replies

[Workspace](../README.md) · [Background jobs](jobs.md) · [Channels](dispatch.md) · [使用说明](#使用说明) · [皓湖验收](#皓湖验收)

An owner can close Studio and leave a proposal running. When a decision is needed, the worker stops at a checkpoint. A reply to the paired Feishu message can resume validation. Only Studio can send the resulting draft to a separate reviewer and publish an approved revision.

## Choose who receives what

Open the bell in the header and select **通知与授权**. The inbox works without external channels. Subscriptions are private to a workspace, issuer, member and author. Selecting a channel in one workspace grants no access to other workspaces.

| Destination | Content | Can reply |
| --- | --- | --- |
| Studio inbox | Full task, decisions, errors, validation and review actions for the authorized role | Yes |
| Paired Feishu app chat | Task reference, phase, instructions and the pending question | Quote the question in a one-to-one text reply |
| Feishu group robot, SMTP email, HTTPS webhook | Task reference and status. Webhooks also carry a delivery ID, event, task ID and phase. | No |

1. For **后台委托**, select 1, 8 or 24 hours. Signing out or closing a tab leaves this grant active. Choose **撤销委托** to stop future uses. Local demo owners use the fixture identity without a cloud grant.
2. In **接收设置**, get a one-time code. Privately send the exact line to the application bot within ten minutes. Keep it secret. Choose **检查绑定**, then enable **接收私聊与追问**. A binding alone sends nothing.
3. Optional group, mail and webhook channels come from **通知与工单 → 通知渠道**. Check the [destination rules](dispatch.md#choose-a-destination). Choose progress, questions, failures and/or completion. Live delivery needs explicit confirmation. Demo and live channels cannot be mixed. Clear all destinations and save for inbox only.
4. Open **投递记录** for the latest 40 receipts. Acknowledgment describes the receiving service. It does not establish that a person saw the message. After correcting a connection, choose **重新投递** on a failed row. Changing a subscription invalidates queued deliveries and replies against the previous version. Handle pending questions from the inbox in that case.

The worker coalesces progress within a phase. A finished task can overtake a pending progress message. Studio cancels obsolete messages. Failures in the notification transport do not rerun the model or change business state. Delivery attempts use a 90-second lease and up to three retries after 5, 15 and 45 seconds. An uncertain acknowledgment can lead to a repeated delivery. Deduplicate by delivery ID. The webhook uses `Idempotency-Key` and one of `studio.progress`, `studio.question`, `studio.failure` or `studio.completion`.

## Connect a private Zhimai tenant

Provision a dedicated private Studio instance with its own database, [organization binding](access.md), matching user mapping, pinned Zhimai connector and private key storage. Use the existing loopback service entry with `LOCAL_STUDIO=1`, `DATABASE_URL`, `PORT` and `ZHIMAI_ORIGIN`. Run `node src/server.ts` after building. The bundled `pnpm local` command provisions an isolated development fixture. Keep it separate from a tenant installation.

- A session host can use its existing matching Paperclip session cookie. For a cloud gateway set `STUDIO_CLOUD_STACK_ID` to the expected stack and `STUDIO_CLOUD_ORIGIN` to the canonical HTTPS origin without a trailing slash. Terminate HTTPS at the trusted gateway. Preserve the actual browser Origin, proxy to the matching loopback Host and disable buffering for the job stream. Keep the upstream private and pinned to the configured commit.
- The gateway must remove client-supplied `x-paperclip-cloud-*` headers and inject authenticated `tenant-token`, `user-id`, `user-email`, `stack-id` and `stack-role` under that prefix. Optional fields are `user-name`, `paperclip-company-id` and `paperclip-company-name`. The [adapter](../integrations/zhimai/session.ts) sends the allowed fields only to the configured host. It requires the matching stack and a host-confirmed `cloud_tenant` session for that user. Browser cookies cannot replace missing gateway headers in this mode.
- The [connector](../integrations/zhimai/delegation.ts) requests an expiring, single-company Board key under the current session. The host key carries the user's company privileges. Studio limits worker requests to identity, health, directory, governance and the return-flow definition. A host that requires narrower action scopes must support these reads before deployment. Protect the database and `.local/verification.key` separately. Cookies, trusted headers and plaintext keys stay out of job records.
- The worker verifies `/api/cli-auth/me` against the expected key, account and company, rejects instance-wide authority and rereads membership and effective owner permissions. Revocation clears the sealed local key first. If the remote host cannot confirm deletion, also revoke **Ontology Studio · 后台任务** in Zhimai. A running external call may finish. The next checkpoint rejects an expired or locally revoked grant. Reauthorize before retrying. The inbox remains available even if notifications are withheld because authority was lost.
- To use dedicated [proposal engines](orchestration.md), pin `STUDIO_PROPOSAL_ISSUER` to the exact company ID only after isolating those services for that company. The advanced local engine panel and bundled synthetic case runner retain their local-only controls.

## Connect the application bot

Enable a Feishu application robot with [send-as-bot permission](https://open.feishu.cn/document/server-docs/im-v1/message/create) and access to [one-to-one messages](https://open.feishu.cn/document/server-docs/im-v1/message/events/receive). Subscribe to `im.message.receive_v1` over a long connection. Restrict availability to the intended users. The service uses the official Node SDK. It accepts no public callback for simulated replies.

Create `.local/task-feishu.json` as a private regular file with permissions `0600` and restart Studio. Use one application and tenant per installation. Omit the file to disable direct chat. For isolated development use only the following content.

```json
{"mode":"lab","space":"haohu"}
```

For a separately authorized live installation, use `mode` set to `application` and supply `space`, `appId`, `appSecret` and `tenantKey` from private configuration. Never commit or share this file. Group robot URLs cannot receive replies. Rotating to a different app or tenant requires unbinding and pairing again.

The [reply handler](../src/job-feishu.ts) checks the application, tenant, sender, chat, parent message, event age, subscription, current authorization and decision revision. It accepts events up to five minutes old. A requirement clarification is free text. Graph answers require one line per prompt in order. For an impact decision reply **确认** or **确认继续**. Edit or reject the proposal in Studio. Repeated replies cannot advance the same decision twice.

## API and test commands

Use same-origin JSON POST requests with the current session and `?space=…`. [Migration 019](../db/019-job-communications.sql) installs the grants, subscriptions and delivery outbox. Job events and queued deliveries commit together.

| Route | Actions |
| --- | --- |
| `/api/center/delegate` | `authorize` with `hours`, or `revoke` with the grant `id` |
| `/api/center/communication` | `read` returns subscription, enabled destinations, grant state, bot state and receipts. `pair` and `unlink` require the current `version`. `save` takes `version`, `channels`, `direct`, `events` and `external`. `resend` takes the delivery `id`. |

Run `pnpm check`, `pnpm build`, `pnpm test:communications` and `pnpm test:communications:ui` sequentially. The browser suite provisions a temporary schema and mock cloud gateway, closes the browser context, injects a private lab reply, checks a validated draft and revokes the key from a fresh login. It also tests the SDK dispatcher, account and tenant mismatches, role loss, stale replies, denied mutations, redaction, retries and manual redelivery. The provider, identity host and notification receivers are isolated.

## 使用说明

打开右上角铃铛，选择「通知与授权」。智脉登录的建模管理员可以授权 1、8 或 24 小时。关闭页面和退出登录不会撤销委托。需要提前停止时，选择「撤销委托」。如果智脉未确认撤销，还需在智脉删除对应密钥。

在「接收设置」获取一次性绑定码，10 分钟内私聊发给飞书应用机器人，回工作室检查绑定。勾选私聊、其他渠道和通知类型后保存。只有已绑定私聊会收到问题正文。引用原问题补充条件，图谱问题每行回答一项，影响确认回复「确认」。如需修改方案或委托已过期，请回工作室处理。验证完成后，由作者提交，另一名审核人审核，作者再发布。

## 皓湖验收

从 [R13 演练](jobs.md#皓湖验收)开始。确认没有进行中的案件，三种通知渠道均为本机演练，飞书配置为上面的 `lab`，再重启服务。演练使用合成资料，按配置调用模型和三项建模服务，会在隔离库发布 R14。仅限专用测试环境。首次任务提交后再次运行 `pilot` 可检查状态。等待出现影响确认后执行 `confirm`，等待验证完成后执行 `review`。

```sh
pnpm test:communications:pair
pnpm test:communications:pilot
pnpm test:communications:confirm
pnpm test:communications:review
pnpm test:communications:cases
pnpm test:communications:verify
pnpm test:communications:outcome
```

这次把未分摊上限从 10 元调到 12 元。48 份已办样本的预计补证次数从 84 降到 72，上传的 8 行样本从 16 降到 12。两组独立计算。模拟飞书引用确认后，任务通过 47 项验证和 6 次凭证检查。作者自审和提前发布均被拒绝。分岗演练审核后发布。

| 场景 | 每个入口规则调用 | 每个入口重算 | 每个入口经营贡献 |
| --- | ---: | ---: | ---: |
| 退货物流 | 12 | 2 | 250 元 |
| 退款到账 | 11 | 3 | 250 元 |
| 成本分摊差异 | 11 | 1 | 245 元 |
| 三节点连续补证 | 16 | 3 | 245 元 |

原生工作流与 Agent 共 8 例，100 次规则调用、38 个 Agent 作业、18 份凭证和 18 次重算。4 组配对的入口差异和经营贡献勾稽异常均为零。两入口复用样本，金额不可相加。

四个本机接收端共确认 20 条进度、4 条追问、4 条完成通知。任务完成时另有 4 条过时进度取消。失败告警、重试和补发在独立故障测试中验证。智脉双入口使用本机隔离实例，云端委托另用模拟网关测试。未接入正式云租户、真实员工或真实订单，未向外部收件人发送消息，未执行真实退款。
