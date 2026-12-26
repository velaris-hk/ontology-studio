# Knowledge change impact

[Project map](architecture.md) · [Controlled trials](knowledge-trials.md) · [Knowledge governance](knowledge-governance.md) · [简体中文操作说明](#简体中文操作说明)

A refund can reach the correct amount and still take two reviews. Would checking the payment reference before submission have avoided the extra review? Studio replays the cases that actually used the previous guidance. After publication it compares new outcomes with the forecast the reviewer saw.

## From a draft to a decision

1. In the business workspace, ask **回放知识修订影响** or open **企业知识 → 知识治理**. Expand an article and choose **查看修订建议** or **起草修订**. If at least two eligible cases describe the same missing check, Studio can suggest up to three known fields locally. Only the responsible editor decides what to keep.
2. Edit the procedure. For example, add **提交前逐项核对支付流水号并留存核对记录。** The comparison refreshes as the text changes. Use **调整估算条件** to set the share of matched returns that the check might prevent, time spent on each new check and an optional review price. Switch between the native workflow, Agent and all cases.
3. Look at the sample count, covered cases, excluded records and assumptions. Try a lower prevention rate and allow time for the new check. A model, when configured, suggests one improvement and a follow-up check. The editor can copy that advice into the reason for the change. A model outage leaves the local comparison and suggestions available.
4. Choose **提交修订审核**. A different authorized reviewer asks **查看待审核修订**, checks the evidence, both texts and the frozen comparison, records an opinion and approves or returns the change. The author can withdraw it. Publication keeps the rule, data source and audience. Cases in progress retain their original edition.
5. Ask **查看发布后效果**. The last column now shows observations from the newly approved edition. Use **版本记录** for earlier comparisons. Above-forecast rework, time or reviews and lower contribution raise a **发布后偏差** finding. Check the case mix and return reasons before starting another revision.

Studio derives observations from durable case records on each authorized read. A visible governance panel with tracked articles refreshes every minute and when the tab becomes visible again. It pauses during edits and reviews. Closing the page does not lose new receipts. The next read includes them. No model training or external notification is scheduled.

## What a forecast means

The [case query](../src/knowledge-analytics.ts) selects the same workspace, issuer, article, scenario and exact referenced edition. The [replay](../src/knowledge-impact.ts) requires a valid accepted case, completed handoff, matching rule, signed contribution, ordered reviews at the bound node, approved evidence and the planned recalculations tied to that approval. Incomplete or invalid records are excluded. Feedback and adoption remain [separate measures](knowledge-governance.md#what-is-measured). The current integration uses synthetic records. Test and live populations must remain separate.

An eligible new instruction describes an affirmative check before submission. A custom field can use **提交前核对「工序卡号」**. A return reason such as **缺少「工序卡号」** can match. The parser recognizes a limited Chinese vocabulary and explicit field lists. It skips unknown causes, negative instructions and mere mentions. Removed checks are flagged for review without estimating an increase in losses. Read the recognized fields before relying on a projection.

| Measure | Original and observed cases | Projection against the same original cases |
| --- | --- | --- |
| Rework rate | Share of cases returned at least once at this node | Discount only cases where the new checks cover every rejected cycle. The assumed share defaults to 50%. |
| Elapsed time | Mean time from case creation to completion | Subtract the assumed share of each matching submission-to-resubmission interval. Add the configured check time to every case, initially zero. |
| Reviews and estimated cost | Count approvals and returns per case. Multiply by the agreed price per review. | Discount the matching reviews at the same assumed share. A blank price leaves cost unavailable. |
| Business contribution | Mean signed contribution per case | Preserve the original financial result. A wording change cannot alter the accounting rule. Review cost is shown separately. |

The comparison is a sensitivity analysis. It cannot establish causal savings, predict arbitrary policy changes or infer labor costs from wall time. Missing samples produce no estimate. Small cohorts carry a warning. A reviewer may still approve a documented clarification with no cases.

## Access and consistency

The existing [governance permissions](knowledge-governance.md) apply. The server validates identity, company, grants, audience and current sources. The impact adviser receives only counts, flags and directions of change. The governance adviser can see fixed topic labels, aggregate outcomes and missed metric names. Case IDs, raw comments, amounts, company names and draft text stay out of these prompts. The server rechecks access and freshness after a model call.

`POST /api/workspace` accepts `previewImpact` with the current cursor, article ID, token, draft wording and assumptions. Supply the preview stamp as `optimize` to request advice. For scenario revisions, `proposeRevision` and approval via `reviewRevision` require the matching `impactStamp`. The server calculates the numbers and compares the snapshot again during approval. A changed basis, draft, assumption or outcome requires another review. Retry with the same request ID only for the same proposal.

[Migration 024](../db/024-knowledge-impact.sql) stores the reviewed forecast in `lesson_changes.impact`. The original comparison stays fixed while observed figures follow later cases. Existing editions keep their history. Earlier pending requests without a forecast must be returned or withdrawn and resubmitted. No prior estimate is reconstructed.

## Reproduce the checks

Run `pnpm check`, `pnpm build`, `pnpm test:enterprise`, `pnpm test:enterprise:ui`, `pnpm test:workspace:ui` and `pnpm test:iam:ui` sequentially. The standalone tests cover multiple returns, unknown causes, alternate assumptions, absent prices, no samples, favorable and unfavorable outcomes, model input boundaries, stale proposals, independent review and role checks.

### Optional local integration

Use only the dedicated idle synthetic lab on port 39850 after the [two governance rounds](knowledge-governance.md#optional-local-integration). It needs the local Zhimai and Foundry integrations, a configured model, demo channels and the independent manufacturing fixture. The commands below create persistent synthetic cases, call a model with aggregate signals and simulate separate reviewers. They advance both workspaces. Keep local journals for retries. Earlier exercises with fixed starting counts apply at their original checkpoints.

| Command, in order | What it exercises |
| --- | --- |
| `pnpm test:impact:before` | Run the three Haohu scenarios from each entry. Record a specific missing field, resubmit, review, recalculate and sign. |
| `pnpm test:impact:baseline` | Read back all six cases, references, approvals, recalculations and results. |
| `pnpm test:impact:pilot` | Check drafts, model advice, both entries, altered wording, changed assumptions, reviewer permissions and stored comparisons. Approve three editions through simulated independent reviews. |
| `pnpm test:impact:after` | Run six more cases with the new guidance and the same deliberate returns. |
| `pnpm test:impact:verify` | Reconcile both rounds, the graph and the business workspace. Check post-release advice and refresh. Exercise cross-company denials and independently publish a manufacturing handover update on its first run. |

### Synthetic acceptance results

The local trial used 20 eligible previous cases from the relevant editions, including the first six cases above. Four earlier allocation cases belonged to an older edition. Two cases per scenario described a matching return. The test assumed a 50% chance of preventing those returns, zero extra check time and ¥6 per review. Each cell below reads **baseline → forecast → observed**. Times include local browser automation and vary by run.

| Scenario and edition | Cases, old / new | Rework | Seconds per case | Estimated review cost per case | Contribution per case across all three columns |
| --- | ---: | --- | --- | --- | ---: |
| Return logistics V1 → V2 | 8 / 2 | 100% → 87.5% → 100% | 20.056 → 19.610 → 22.375 | ¥12 → ¥11.25 → ¥12 | ¥250 |
| Refund settlement V1 → V2 | 8 / 2 | 100% → 87.5% → 100% | 15.285 → 14.644 → 17.234 | ¥12 → ¥11.25 → ¥12 | ¥250 |
| Cost allocation V2 → V3 | 4 / 2 | 100% → 75% → 100% | 15.040 → 14.012 → 17.539 | ¥12 → ¥10.50 → ¥12 | ¥245 |

All three editions missed the forecast as intended. Across the two new six-case rounds, the lab checked 136 rule calls, 52 Agent jobs and 24 recalculations. The manufacturing workspace published its own V2 with no eligible cases. Foreign previews, submissions and approvals were denied. These results verify application behavior using synthetic data and local identities. Production order outcomes and cloud SSO were outside this exercise.

## 简体中文操作说明

1. 在业务工作台问「回放知识修订影响」，展开一条知识，选择「查看修订建议」或「起草修订」。例如补充「提交前核对支付流水号」。工作台会回放引用旧版的已签收案件，按全部、工作流、Agent 分别对比。
2. 点开「调整估算条件」，填写预计可避免的退回比例、新增核对时间和审核单价。不填单价时只显示审核次数。没有可比案件时不计算收益。只有新增检查能覆盖某个案件的全部退回原因，才估算该案返工率下降。
3. 核对原文、预计变化和样本量。AI 建议可写入修订原因。提交后由另一位有权限的审核人确认。若依据、案件或权限发生变化，需退回或撤回后重新回放。
4. 发布后问「查看发布后效果」，对照「原版」「新版估算」「新版观察」。查看「发布后偏差」和退回原因，决定下一步如何调整。工作台会在读取时更新，打开治理页后也会定时刷新。「版本记录」保留历史对比。

皓湖演练在发布后继续人为退回，三个场景的返工率都为 100%，系统均提示偏差。每次审核按 6 元试算，经营贡献沿用案件签收值。长青制造独立发布设备交接 V2，没有借用皓湖的样本。演练使用模拟身份和合成案件，实际经营收益仍需用授权业务数据验证。
