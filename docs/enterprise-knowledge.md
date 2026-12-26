# Enterprise memory and shared knowledge

[简体中文操作说明](#简体中文操作说明) · [Enterprise workspace](enterprise-workspace.md) · [Identity and permissions](access.md)

A colleague learns how to check a refund receipt. The next colleague can retrieve that guidance, see why it applies and check its source. An independent reviewer decides what the team can reuse. Only authorized people in the same workspace can retrieve it.

## From everyday work to a proposed entry

Open **业务工作台 → 企业知识**. Ask “查看经验建议” to see suggestions or “请记住：设备换班时先核对设备编号和车间” to draft a new entry. Check the title, wording, source, intended roles and validity period. Select **确认并提交审核**. A second account with **审核企业知识** can approve or return it. The record assistant quotes approved guidance and shows supporting evidence on demand.

| Type | How Studio proposes a practice | When to check again |
| --- | --- | --- |
| 业务口径 · Business definition | A field in the published model and an effective business source. Check the original passage. | Source expiry, revocation, replacement or a new model version invalidates its use. |
| 历史决策 · Past decision | A record relationship published through the reviewed change process. | The link must still exist under the same model version. |
| 常见异常 · Recurring exception | Pair one accepted native case and one Agent case for the same scenario and node. Both need approved supplements, recalculation and current evidence. | Recheck the exact historical references and current model and rule versions. Two samples establish a precedent, not an incidence rate. |
| 维护习惯 · Maintenance practice | At least three uses of the same lookup or coverage check, most recently within 90 days, by the same eligible member and profile. | Only the person sees the suggestion before submission. The default wording contains no private question or record value. |

A human can also enter a practice with a written source reference. Review that reference directly. Studio cannot validate an arbitrary text citation. To update the wording or renew a valid source, use [reviewed editions](knowledge-governance.md). To change the audience or source, retire the entry and submit a replacement. Approved knowledge expires after the validity period chosen for the proposal, 90 days by default. Expired advice and invalidated sources drop out of retrieval. Where an access policy changes before approval, return the proposal and submit it under the new policy.

## Access and memory boundaries

- Under **组织与平台 → 身份与数据权限 → 菜单与操作**, grant **查企业知识**, **提交知识建议** and **审核企业知识** by profile. Record and evidence lookup are prerequisites. Profiles with existing explicit tool lists need an explicit update to enable new tools. A reviewer cannot approve their own proposal by changing profiles on SSO.
- The audience list narrows the current grants. General entries require full data scope. Exception guidance references a specific scenario and both entry points. A restricted operator must be allowed to see that scenario and both entries. The application checks the workspace, issuer, current profile, data scope and policy again on each action. Each tenant has separate knowledge, counters and case references.
- **最近提问** retains eight questions per member, profile and policy. The independent activity counters store only activity, count and last use. Clearing questions clears this member's counters for the current workspace and profile, including older policies. It preserves submitted suggestions, shared decisions and audit history. Removing shared guidance is an explicit action.
- Suggestions are computed from current evidence when the workspace is queried. Local matching ranks the approved items by the current question and record context. For ambiguous language the configured model can classify the current question. **AI 补充核对建议** sends only predefined operation and topic descriptions to the model. It does not send source text, other conversations, case values or identities. The response is editable and has no write authority. If a provider fails, keep the local draft and retry or finish it by hand.
- A case started through Studio records the eligible article ID and revision in the same transaction as the new run. Opening the case rechecks the reader's grants, evidence, expiry and withdrawal before displaying the matching guidance. A later publication does not retroactively attach a new article. The guidance is advisory. It never changes a signed result, initiates payment, bypasses review or modifies a Zhimai rule.

## Verification

Run `pnpm check`, `pnpm build`, `pnpm test:enterprise`, `pnpm test:enterprise:ui`, `pnpm test:iam:ui` and `pnpm test:workspace:ui` sequentially. The isolated tests cover direct access denial, scoped recall, approval races, stale sources, clearing personal patterns, and a browser walkthrough from “请记住” through withdrawal.

### Optional local integration

Use the dedicated synthetic Haohu lab with the [Founder pilot baseline](founder.md#reproduce-the-checks) and the [manufacturing pilot](enterprise-workspace.md#verification) on port 39850. The service needs the Zhimai host, demo verification channels and a published Helix graph. Keep keys, private targets, case identifiers, screenshots and receipts outside the public repository.

1. `pnpm test:knowledge:prepare` finds the paired evidence for each scenario and simulates submission and independent approval. One optional model call adds a suggested check. The script resumes existing proposals and verifies authorized lookup.
2. `pnpm test:knowledge:cases` starts six synthetic cases and records the article version at creation. It resumes the existing journal on retry. Run only with the isolated lab idle.
3. `pnpm test:knowledge:verify` checks the signed decisions, rule calls, Agent jobs, recalculations, graph joins and all six case pages with a fresh browser session.
4. `pnpm test:knowledge:isolation` enables operator knowledge lookup if needed in the dedicated manufacturing exercise. It confirms a machine and workshop decision, tests a foreign cursor and attempted withdrawal by a reviewer, then switches back and reloads.

| Haohu synthetic scenario | Native contribution | Agent contribution | Shared guidance |
| --- | ---: | ---: | --- |
| Return logistics | ¥250.00 | ¥250.00 | Carrier return receipt |
| Refund settlement | ¥250.00 | ¥250.00 | Payment channel receipt |
| Cost allocation | ¥245.00 | ¥245.00 | Monthly allocation sheet |

The pilot checked six new cases, 68 rule calls, 26 Agent jobs and 12 recalculations. Each pair referenced the same reviewed article version. The manufacturing exercise used a separate enterprise and a decision linking machine A100 to workshop W21. The tests use simulated people, synthetic data and a local issuer. Production SSO, external recipients, real orders and payments are outside this exercise.

## 简体中文操作说明

在「业务工作台」直接提问，或打开「企业知识」。管理人员也可以展开「维护记录与关联 · 企业知识」。

| 目标 | 示例 |
| --- | --- |
| 找到适用的做法 | 问“退款到账差异怎么处理”，展开「查看依据和适用岗位」。 |
| 从已有资料整理 | 问“查看经验建议”，选择一条，核对原文与建议。可让 AI 补充一个容易遗漏的核对点。 |
| 记录团队做法 | 输入“请记住：设备换班时先核对设备编号和车间”。填写标题和出处，选择岗位与有效期，提交审核。 |
| 独立审核 | 审核人问“查看待审核企业知识”。核对依据、适用范围和有效期，填写意见，确认共享或退回。 |
| 修订知识 | 进入[知识治理](knowledge-governance.md#简体中文操作说明)，核对问题与原文，编辑建议并提交独立审核。 |
| 停用已共享的经验 | 打开条目，展开「停用这条知识」并说明原因。停用后旧案件保留引用记录，页面不再显示失效内容。 |
| 清除个人习惯 | 在「最近提问」中清除提问记录，当前身份的操作统计也会清空。已提交和已共享的知识不受影响。 |

首次升级时，如果经办人看不到「企业知识」，请在「身份与数据权限」中检查记录查询、资料查询和企业知识三项工具，确认成员映射和数据范围后发布访问策略。受限经办人只能复用自己有权处理的案件经验。人工审核通过的经验可供核对，实际审批和重算仍按已发布的业务规则执行。
