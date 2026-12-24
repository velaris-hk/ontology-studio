# Project review for 0.11.0

[Project map](architecture.md) · [中文导读](项目导读.md) · [Verification commands](../AGENTS.md)

The review followed a refund from the model and evidence through approval, case execution, recovery and notification. The detailed change review covers the work since 0.10.0. Findings below describe the original risk and final disposition. The examples used synthetic records.

## Standards

| Finding | Resolution |
| --- | --- |
| A refresh could move a note to the new first row. | [Queue](../web/dispatch.tsx) binds the draft to a ticket and revision. A changed assignment or revision blocks submission. |
| Polling could silently advance the version an editor used for publication. | [PolicyEditor](../web/dispatch-policy.tsx) keeps its baseline until a deliberate reload or successful publication. The [server](../src/dispatch.ts) serializes competing updates and rejects a stale version. |
| The creation event could display an undefined policy version. | [openTickets](../src/tickets.ts) reads the version in its typed query. A database test checks the resulting history. |
| Two browser commands referenced an unfinished entry point. | [The browser runner](../tests/dispatch.mjs) covers standalone and connected modes. The [local launcher](../scripts/local.py) runs the isolated path. |

The role process now uses a shared, clearly named [Studio call](../integrations/zhimai/runtime.ts). Rule and ticket authorizations retain separate routes and scopes. The entry documentation now identifies the module that owns each decision and the effect of each test.

## Spec

| Finding | Resolution |
| --- | --- |
| A note could be applied to an unrelated ticket. | The browser scenario forces escalation while an operator edits a note and checks that the old draft cannot be submitted. |
| A stale policy could overwrite another editor’s changes. | The browser scenario publishes a competing version, waits for polling and verifies the reload requirement. |
| A reminder in flight could retry after a claim or transfer. | [Ticket transitions](../src/tickets.ts) cancel obsolete reminders. [Delivery completion](../src/notify.ts) preserves the attempt result without requeuing a canceled failure. |
| An SMTP server could accept only part of a recipient list. | [The mail transport](../scripts/notice_mail.py) requires acceptance of every envelope recipient before submitting message data. An ambiguous response after submission can still lead to duplicates. |
| Role selection was detached from the live grants. | The editor checks the connected roster, publication validates the selected roles and execution rechecks authorization. The current Haohu integration supports four roles. Arbitrary organization provisioning remains outside this pilot. |

## What the checks establish

The local suites cover model and rule behavior, permissions, verification policy, receipt parsing, feed adapters, recovery and ticket delivery. The browser checks exercise five widths from 360 to 1440 pixels. The connected smoke test creates six operational tickets for three feeds and two entries. Original approvals and signed amounts stay unchanged. The [test](../tests/dispatch.mjs) checks each Agent action against its host run.

## Before a shared deployment

| Boundary | Next validation |
| --- | --- |
| Local identity switching and fixture roles | Use an authenticated session and an organization-specific connector. Validate authorization and revocation against the target roster. |
| Synthetic evidence and loopback sinks | Verify scoped read-only feeds, actual bot requirements, mail acceptance, receiver deduplication and delivery visibility with approved test accounts. |
| Local key file and in-process scheduling | Define key rotation and recovery, test crash recovery and measure queue backlog against the intended load. |
| Growing histories | Measure the unpaginated ticket list and the 200-record delivery view with realistic volume. Add server-side pagination and retention controls before high-volume use. |

## 简体中文摘要

评审沿着一笔退款检查了本体建模、取证授权、规则发布、补证复核、案件重算与运维通知。重点修复了轮询串单、策略覆盖、工单版本显示、过期催办重投和邮件部分收件人被拒后的重复投递风险。接入的岗位以皓湖四岗为范围，发布与办理会核对智脉授权。

公开仓库可以独立演练。真实组织上线前还需验证身份登录与撤权、业务来源、真实渠道、密钥轮换、重启恢复和大数据量下的分页与留存。演练回执不能证明真实用户已收信或真实退款已发生。

**Summary** — Four standards findings were addressed. The highest risk was a draft moving to another ticket. Five specification findings were reviewed. The highest risks were stale submissions and retries after reassignment. The four-role integration remains a pilot boundary.
