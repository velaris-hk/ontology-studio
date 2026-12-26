# From a request to a reviewed change

[简体中文](工作台导航.md) · [Local setup](../README.md#try-it-locally) · [Open the workspace](http://127.0.0.1:39850/)

Open **业务工作台** to [maintain business records](enterprise-workspace.md). Users without an enabled assistant open a permitted case or graph page. Administrators and reviewers also have the existing configuration workflow. Menu entries depend on the workspace, current profile and available integrations.

## Start with the decision

1. Describe the desired change in **业务需求**. For example, “If the amount awaiting allocation exceeds ¥10, request the monthly allocation sheet and ask operations to review it. Recalculate contribution after approval.”
2. Optionally use **上传资料** for the [synthetic policy](../examples/implementation/returns.md) and [workbook](../examples/implementation/returns-10.xlsx). Inspect **实施依据** before generating. **更多选项** controls the replay window and catalog-only discovery. A [configured provider](ai-center.md#choose-a-provider) is required to generate a proposal. The [implementation guide](implementation.md#privacy-and-integration) explains what leaves the machine.
3. Select **发送** for text or **生成实施方案** for uploaded materials. Answer the question, inspect the differences, then choose **模拟验证**. Review the results and use **提交审核** to send the proposal. [See an existing configuration change](studio.md).
4. A separate reviewer opens **日常工作 → 待办审核**, checks replay results and records a reason to approve or return the proposal. The author opens the approved task and selects **发布整套配置**. The server checks the reviewed versions again before writing. Editing requires another review.

The home page shows up to three recent plans. **方案记录** opens earlier items. A task links to its exact proposal even when it falls outside the recent list. Use the workspace selector at the top to switch or create a workspace.

## Find a tool

| First level | Second level |
| --- | --- |
| 业务工作台 | Record questions, proposed changes and reviews |
| 日常工作 | 待办审核 · 业务办理 · 资料审核 |
| 数据与规则 | 记录与关联 · 对象与字段 · 关系设计 · 从资料建模 · 规则中心 · 流程与规则 |
| 数据与运维 | 数据接入 · 核验数据源 · 同步与异常 · 通知与工单 |
| 组织与平台 | 组织与权限 · 身份与数据权限 · 变更记录 · 应用接入 |

One group opens at a time. Use **⌘K** or **Ctrl K** to search visible features. Press Enter for the first result or Escape to close. Existing links such as [cases](http://127.0.0.1:39850/#runs) and [operations](http://127.0.0.1:39850/#ops) still work. **业务办理** uses the existing 智脉联调 permission. Search and pagination operate on authorized rows loaded in this workspace. Older cases can be opened from their original case links.

## Check the integration

Use `pnpm test:workspace:ui` for isolated browser checks. For the integrated Haohu example, first complete the [¥12 implementation pilot](implementation.md#reproduce-the-checks). Keep the same isolated host, approved profiles, synthetic feeds, completed cases and model configuration. Only in that idle test environment run the commands below in order. The first can incur provider charges and publishes with distinct test identities. The second creates synthetic cases. The last reads receipts.

```sh
pnpm test:guided:pilot
pnpm test:guided:cases
pnpm test:guided:verify
```

In this run the proposed ceiling changed from ¥12 to ¥10. Replay identified 20 additional requests for cost allocation evidence among 48 archived cases. Tracking and settlement were unchanged. Four of eight separately imported rows changed. Keep those two samples separate. Each Zhimai entry completed one case per scenario and one combined case. The eight accepted cases included 108 rule calls and 18 scoped recalculations. Orders, source responses and reviewer identities were synthetic. There was no payment or production write.
