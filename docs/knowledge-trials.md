# Controlled knowledge trials

[Project map](architecture.md) · [Forecasting](knowledge-impact.md) · [Governance and permissions](knowledge-governance.md) · [简体中文操作说明](#简体中文操作说明)

Would an extra return check save a second review? Start with a forecast, try the new instruction on a limited set of cases, and compare it with the original instruction during the same period. Studio keeps the approved rule, evidence and accounting treatment in force throughout the trial.

## Run a trial

1. Ask **查看知识实验** in the business workspace. Open an article in **企业知识 → 知识治理**. Check its business scenario, draft a revision and review the [historical comparison](knowledge-impact.md). A change to the underlying rule or audience goes through the original governance process.
2. In **发布方式**, choose **先小范围试用**. The article fixes the scenario. Select a direct organizational unit, a Zhimai position and a handling profile if required. An empty filter includes all eligible members for that dimension. Filters intersect the existing grants. For knowledge without a case binding, **演练试用与审核** exercises the approval path only. It receives no cases.
3. Choose the percentage of eligible new cases that should use the revised edition, from 1 to 99. The default is 20%. Adjust the minimum sample and rework threshold under **样本量与风险上限**. Enter a review price in the forecast if a cost comparison is useful.
4. Submit the proposal. A different authorized reviewer checks the text, forecast, scope and thresholds and selects **确认开始试用**. General knowledge search still returns the original instruction. The trial edition appears in the assigned cases and the authorized governance view.
5. Ask **查看试用效果**. Compare the original and trial groups across all eligible cases or by native workflow and Agent. Check the denominator and the number of incomplete or excluded cases before interpreting any differences.
6. Select **调整试用**, choose a next step and give a reason. A second reviewer confirms or returns the request. The author may withdraw it. If the basis changes before approval, return or withdraw the stale request and review the updated results.

| Decision | Effect after independent approval |
| --- | --- |
| Expand | Raise the percentage within the original scope. Start a new comparison phase. The previous sample alone cannot authorize another increase. |
| Publish to all | End the trial. New cases throughout the article's original authorized audience use the revised edition. This goes beyond the trial filters. |
| Revise | Restore the original instruction and its original expiry in a new edition. **继续修订试用版** opens the trial wording for editing. It must change and go through review again. |
| Roll back | Restore the original instruction and expiry in a new edition. Keep the trial records, decision and previous case references. |

## How cases enter the comparison

The organization screen supplies the published unit and position options. A selected unit matches the member's direct assignment. The post must be active, held by the member and permitted locally. Studio checks the current identity, policy, workspace, issuer, profile, evidence, scenario and entry. Scope selections never grant access. Only the business operator and owner handling profiles can be enrolled.

The [case creation transaction](../src/knowledge-runs.ts) holds the workspace lock while recording the knowledge reference. It allocates each entry independently using a server-generated seed and shuffled blocks. At 50%, each complete two-case block in one entry has one case in each group. At 75%, each complete four-case block has three revised cases and one original case. Small incomplete blocks may differ from the target. This is case-level allocation. The same person may handle both versions.

Cases outside the scope receive the original wording and do not enter the control group. A retry, resubmission, reassignment of the trial percentage or rollback does not change earlier assignments. Access is checked again when reading the case. Expiry and revocation still apply. [Migration 025](../db/025-knowledge-trials.sql) adds the trial plan to the existing review, references the two approved editions and records each case's group and phase. Only one trial and one pending decision may be active per article at a time.

## Interpreting the results

The [comparison](../src/trial-evaluation.ts) uses signed cases that pass the same [evidence and recalculation checks](knowledge-impact.md#what-a-forecast-means) as forecasting. It includes both adopted and declined references. It shows rework, elapsed time, reviews, estimated review cost and signed contribution. A blank review price leaves cost unknown. The displayed total cost difference is the difference in mean review costs multiplied by the number of eligible trial cases. Signed contribution is shown separately.

The minimum defaults to 10 cases per group. Both entries need outcomes in both groups. Missing, unresolved or failed observations can prevent expansion. The controls check the aggregate and each entry separately once the sample minimum is met. A rework increase of at least 10 percentage points by default, longer elapsed time by more than 25%, higher review counts or lower contribution pause allocation. Invalid data, failed trial cases and changed grants or organization versions can also stop enrollment. New cases then fall back to valid original guidance. A pause cannot publish or roll back a version.

Scoring runs on authorized reads and at assignment. Each new percentage needs fresh observations. The earlier cumulative comparison remains available. A lower rework rate, fewer reviews, higher contribution or more than 5% lower elapsed time can support a recommendation to expand after the checks pass. Observed differences do not establish causality or statistical significance. Always consider sample size, case mix, workload and shared operators.

The optional model receives a fixed topic, signal labels, counts, change directions and a suggested action. Raw notes, case and company identifiers, pricing, amounts and proposal text are excluded. The model explains the comparison. Local gates and the independent reviewer control execution. AI availability does not affect case delivery. The visible panel refreshes when idle. No training or external notifications are required.

## Verification

Run `pnpm check`, `pnpm build`, `pnpm test:enterprise`, `pnpm test:enterprise:ui`, `pnpm test:iam`, `pnpm test:org` and `pnpm test:workspace:ui` sequentially. The standalone tests cover enrollment, risk checks, missing data, stale snapshots, independent review, duplicate decisions, tenant isolation and recovery.

### Optional local integration

Use the idle synthetic pair from the [completed forecast pilot](knowledge-impact.md#optional-local-integration) with a local Zhimai host, a configured model, Foundry and simulated channels. This sequence creates cases, submits proposals and simulates approvals in both workspaces. Never run it on a customer workspace. Keep the local journals for retries.

| Step | Command | Check |
| --- | --- | --- |
| 1 | `pnpm test:trial:launch` | Check and approve three trial scopes with the matching unit, host position and operator profile. Require explicit scope confirmation. |
| 2 | `pnpm test:trial:first` | Run one new case per scenario and entry. Check the assigned edition at creation and record feedback. |
| 3 | `pnpm test:trial:second` | Complete the matching group in each entry. |
| 4 | `pnpm test:trial:receipts` | Verify both rounds against Zhimai, rule calls, evidence, recalculations and browser readback. |
| 5 | `pnpm test:trial:verify` | Verify graph results and model advice. Simulate independent decisions, then exercise the separate manufacturing workspace and denial paths. |
| 6 | Repeat steps 4 and 5 | Check that earlier references survived, the next phase needs new observations, and the revision editor restores the trial wording. |

### Local acceptance results

The exercise set a 50% allocation, a minimum of two signed cases per group, a 10-point rework limit and an assumed ¥6 per review. Each group included one native and one Agent case. The test script assigned the rework patterns deliberately. Timings depend on the local browser and host. The arrows compare original and trial groups.

| Scenario | Rework | Seconds per case | Review cost per case | Contribution per case | Simulated human decision |
| --- | --- | --- | --- | --- | --- |
| Return logistics V2 → V3 | 100% → 0% | 20.949 → 15.997 | ¥12 → ¥6 | ¥250 in both | Increase to 75%. Require new cases before another increase. |
| Refund settlement V2 → V3 | 100% → 100% | 17.676 → 14.954 | ¥12 → ¥12 | ¥250 in both | Restore the original wording in V4 and return V3 for editing. |
| Allocation V3 → V4 | 0% → 100% | 11.821 → 14.165 | ¥6 → ¥12 | ¥245 in both | Pause allocation. Restore V3 wording in V5 after review. |

The refund timing suggested expansion. The simulated reviewer chose revision because rework had remained at 100%. Across all 12 cases, the checks covered 136 rule calls, 52 Agent jobs and 24 recalculations. The manufacturing workspace independently rehearsed a scope and rollback without any bound cases. Cross-workspace requests and unauthorized actions were rejected. These results use synthetic business data and simulated identities.

## 简体中文操作说明

1. 在业务工作台问「查看知识实验」。按业务场景展开一条知识，选择「起草修订」或「查看修订建议」。修改内容后，在「发布方式」选择「先小范围试用」。
2. 选择所属组织、智脉岗位和办理身份，设置新版比例、每组最低样本数和返工率升幅上限。三个条件同时满足才参与分组。每条知识沿用绑定的场景。没有绑定案件流程时，仅演练权限和审核。
3. 另一位审核人核对历史回放与试用范围后，确认开始试用。两个入口分别分组，范围外仍使用原版。老案件保留原引用。
4. 问「查看试用效果」。按入口核对两组返工率、时长、审核成本和经营贡献，查看 AI 建议。风险超限时暂停分组。审核单价选填，空值不计算成本。
5. 选择「调整试用」，可扩大比例、向全部授权岗位发布、停止试用并修订或回滚。决定需另一位审核人确认。扩大比例后重新积累样本。修订时先恢复原版，再把试用内容带回编辑器，修改后重新送审。

本次皓湖演练人为设置了返工情况，验证了扩大试用、人工选择修订、触发风险后回滚三条路径。长青制造独立完成无样本演练。实际收益需要授权业务数据和更大样本验证。
