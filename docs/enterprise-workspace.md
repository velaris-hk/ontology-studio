# Enterprise AI workspace

[简体中文操作说明](#简体中文操作说明) · [Access policy](access.md) · [Graph modeling with Founder](founder.md)

A maintenance team can answer “Which workshop uses this machine, and where did that information come from?” on **业务工作台**. A colleague can propose a missing connection in the same conversation. A manager checks the impact, a different reviewer examines the basis, and a modeling administrator publishes it. Everyone queries the updated records using their own permissions.

For the additional knowledge tools and the distinction between recent questions, personal patterns and approved team practices, see [enterprise memory](enterprise-knowledge.md).

## Configure one enterprise

Create a workspace and map its members under **组织与平台 → 身份与数据权限 → 成员映射**. In **菜单与操作**, select a profile and choose **业务助手能做什么**. Set the record scope under **数据范围**. Publish the access policy with a reason. Repeat separately in each enterprise.

| Profile | Tools available within the profile limit |
| --- | --- |
| 业务经办 | Look up visible records, relationships and approved evidence. Propose a connection. |
| 业务管理者 | Check missing links within scope. Propose a connection or verify its impact and send it to review. |
| 审核人 (资料审核员 in the role picker) | Check sources and coverage, then approve or return someone else's proposal with a reason. |
| 建模管理员 | Maintain sources, check proposals and publish reviewed connections. Existing modeling and configuration tools have their own permission checks. |
| 业务访客 | No assistant by default. An administrator may enable record and evidence lookup. |

Tool selection can narrow the role limit. **记录与关联** is required. A restricted record or workflow scope disables verification for submission, approval and publication. Pre-existing operator profiles without a tool selection start with lookup only. To enable suggestions, select **提出关联建议** and publish. Mapping a new manager profile also requires an access policy update. Scoped case approvers retain their existing case duties.

## What the assistant reads and writes

- Each Studio workspace owns its published data model, records, links, sources and policy versions. Both ends must be visible for a link to be counted, returned or proposed. A record with no visible links might have connections outside the reader's scope. An empty space never borrows Haohu records.
- Lookup uses current business evidence. Pending, expired, revoked, superseded and finance-only evidence is excluded. The evidence tool controls field values, quotations and supporting references in the assistant. A proposal's short reason is visible to the participants. Include a reference suitable for those readers.
- Record questions retain the last eight questions, their interpreted intent and focus references per workspace, identity issuer, account, profile and access policy version. Answers are recomputed. **最近提问 → 清除提问记录** clears that profile's lookup history in this workspace, including earlier policy versions. It preserves other profiles, Helix conversations, submitted requests and audit history.
- Common queries run locally. If the configured model is needed to interpret ambiguous language, the record assistant sends the current question with classification instructions. Do not paste secrets or sensitive details into a question. It sends no additional rows, history or attachments. The server checks the returned intent and retrieves the authorized rows. The model cannot submit, approve or publish. Existing Founder and configuration workflows have separate [data handling rules](founder.md).
- A new connection must use an existing relation in the published Studio model, in its declared direction. Preview shows the two endpoints and existing connections of the same kind. Submitting saves a request. The author and the person who verified the impact cannot approve it. The reviewer cannot publish it. A changed model or changed connections after submission for review require a fresh check. Return the stale request and submit a corrected one. Only publication writes the link and audit entry in one transaction.
- This flow adds links to **Studio business records**. It preserves existing links and field values. It does not update a native Helix load, rewrite signed decisions, run payments or trigger external notifications. An authorized administrator can use **管理业务图谱** on the same page for the separate Helix workflow.

## 简体中文操作说明

进入「业务工作台」，在「业务关系助手」输入问题。管理员也可以展开「维护记录与关联」。先问“我能做什么”，助手会按当前企业和身份列出可用操作。

| 想做的事 | 说法或操作 |
| --- | --- |
| 查清设备归属 | 问“查 A100 的关联”，再问“这条记录的依据是什么”。展开「查看依据」核对出处。 |
| 补充资料 | 建模管理员输入“为包装机 A100 补充资料”，填写原文、位置和字段值。审核人输入“审核资料”，核对后决定是否通过。 |
| 找缺失的关联 | 管理者问“哪些记录还没有关联”。这只统计自己能看到的记录和关联。 |
| 提出新关联 | 经办人输入“把包装机 A100 关联到一号车间 W21，依据设备交接单第 3 行”。核对起点、终点、关联方向和依据，预览影响后提交。已有相同关联时无需重复添加。 |
| 核对、审核和发布 | 管理者问“我的待办”，填写核对意见并送审。另一位审核人独立通过或退回。建模管理员最后确认发布。经办人再次查询 A100 即可核实结果。 |

「记录」指一台具体设备、一个车间等业务条目。「字段」描述条目的信息，例如设备编号。「关联」说明两条记录之间的业务关系，例如设备所在的车间。「依据」说明这项信息来自哪份资料、哪个位置。

## Verification

The server applies [migration 021](../db/021-workspace.sql) on startup. Use Node 24, pnpm, PostgreSQL and Chrome as described in the [contributor guide](../AGENTS.md). Run the suites sequentially.

```sh
pnpm check
pnpm build
pnpm test:enterprise
pnpm test:enterprise:ui
pnpm test:iam:ui
pnpm test:workspace:ui
```

The browser test creates a synthetic manufacturing workspace, seeds a published model and two records, then uses the UI for evidence intake, review, a proposed connection, verification, independent approval, release, readback and history clearing. It checks four display widths and another browser session.

The optional `pnpm test:enterprise:pilot` persists a new `plant25` workspace in the dedicated local Haohu lab on port 39850. It refuses to replace an existing pilot. It uses synthetic documents and simulated local identities. Real SSO must use separate accounts for independent approval. This exercise does not certify cloud identity provisioning or production tenant isolation.
