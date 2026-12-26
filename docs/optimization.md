# Enterprise optimization center

[简体中文操作说明](#简体中文操作说明) · [Trial lifecycle](knowledge-trials.md) · [Impact replay](knowledge-impact.md) · [Project map](architecture.md)

Open the business workspace and ask **查看企业收益看板**. A manager can see which procedures generated rework, which trials have usable controls and which decisions await an independent review. The dashboard shares a conversation with the existing knowledge controls.

## Read the numbers

| Measure | Evidence and calculation |
| --- | --- |
| Signed contribution | Sum the final contribution in integer fen once per distinct eligible case. A case may reference multiple procedures and trigger several calculations. |
| Trial contribution difference | Within each trial, phase and entry, multiply the difference in mean contribution per case (new minus original) by the number of signed new-version cases. Sum those differences and round once to fen. |
| Estimated review savings | Multiply the difference in reviews per case (original minus new) by the observed new-version count and the price confirmed for the trial. Show the number covered by a price. A negative value means higher estimated cost. |
| Rework and duration | Count cases with at least one rejection at a linked node. Duration runs from creation to the recorded terminal update, including waiting time. |
| Shared recalculations | Require an approved supplement, a planned target and a matching recalculation trigger on the same case and rule version. Show the scenarios and signed amounts associated with each shared step. |

Only current, authorized, published case guidance qualifies. Studio checks confirmed handoff, successful completion, the matching rule, approved proof, all required recalculations, trustworthy timing, a valid reference and a signed amount. The summary covers these linked cases. It does not represent every transaction in the company. Withdrawing a source can change historical coverage. Native and Agent cases have separate case identities.

Each window uses completion time. Select 7 days, 30 days or all history. Adjacent equal-length windows show changes in total and per-case contribution when both periods have data. Daily history uses Beijing dates and shows up to 30 dates with signatures. Visible idle reports refresh every minute and on return to the tab. A refresh waits for edits or review notes. Case ingestion continues independently of the browser.

A missing price or control leaves a gap. An explicit zero is a value. Cases exposed to more than one trial count once toward signed contribution and are excluded from trial difference estimates. Shared-node totals overlap. Review savings and trial differences stay separate from signed contribution. Rehearsal records are marked and excluded from the business population if eligible operational data is present. The bundled run contract accepts synthetic records only.

## Interpret uncertainty

Open a trial to see counts for each phase and entry. The primary statistical measure is the difference in rework rates in percentage points. The [Newcombe hybrid score method](https://support.sas.com/documentation/cdl/en/statug/66103/HTML/default/statug_freq_details49.htm) uses two Wilson intervals to construct a two-sided 95% interval for the difference between independent proportions. No interval is shown for an empty arm. A range spanning zero leaves the direction unresolved.

The view highlights simulations, incomplete evidence, overlapping trials, risk holds and the additional cases needed to reach the configured minimum in each entry. This per-entry diagnostic is stricter than the original allocation rule, which uses the stage-wide minimum and requires both entries to have both groups. An expansion signal with uncertain rework results defaults to observation in the center. The reviewer can still make an explicit decision within the [existing safeguards](knowledge-trials.md).

These are descriptive intervals for a single comparison. They do not adjust for repeated looks, multiple scenarios, clustered operators or selection into signed outcomes. Scripted samples cannot establish an effect. The confidence interval applies to rework, not to money. Review failure rates and shared dependencies before changing exposure.

## From a signal to a decision

1. The authorized workspace identifies opportunities in the last 30 days of signed cases on the current edition, outside trials. Rework must affect at least two cases and at least 20% of the sample. An alternative trigger compares two consecutive 15-day windows. Mean contribution must fall by at least 10% of the absolute earlier mean in **both** entries, with at least five cases per window per entry and a nonzero baseline.
2. The workspace requests drafts in batches of up to four when idle, without requiring the report to be opened. The model chooses a preflight check, a comparison with the original record or a handoff check. Its inputs are a fixed topic, categorical signals, counts and previous trial status. No case text, price, amount, employer, account, raw feedback or business identifier is included. Local wording may use recurring known field names. An unavailable or invalid response uses a labeled local suggestion.
3. A single advisory choice is stored for each enterprise, article and evidence snapshot. Dismissing it or submitting it removes that opportunity. A change in evidence can produce a fresh draft. Drafting needs an authorized workspace session. It does not run a tenant-wide model scan when everyone is offline.
4. Review the proposed procedure, edit the target scope, inspect historical replay and submit for independent approval. Existing trials, pending changes, conflicts, duplicates, expiring guidance and obsolete scopes suppress automatic proposals. A previous organization or position is never silently widened after a directory change. Default exposure is at most 20% and the proposed minimum is at least ten per group. An operator can explicitly adjust the draft, up to 50% exposure, and must retain a handling profile.
5. Use **只看待审** to check each proposed change or trial adjustment. An independent reviewer can return or approve it. After an approved revision or rollback, existing references retain their original edition. The center keeps the signed results and decision history available.

## Access and storage

The API is `POST /api/workspace`. Read operations require the full-scope `govern` tool, audience membership and the correct workspace and issuer. A manager or owner with `share` can generate or dismiss a draft. A separately authorized reviewer can decide on submitted changes. An operator receives the assigned guidance with no enterprise totals. The server checks the session cursor, current role, policy, evidence and requested snapshot again after the model returns. No transaction is held open during provider calls.

| Action | Effect |
| --- | --- |
| `status` or `ask` | Read scoped `memory.governance.operations` with windows, evidence and opportunities. |
| `planExperiments` | Submit one to four unique opportunity keys. Responses are restricted to a fixed set of tactics. Concurrent retries share a durable result. |
| `dismissExperiment` | Retire one visible draft for its current evidence snapshot. |
| `previewImpact`, `proposeRevision`, `reviewRevision` | Reuse historical replay, guarded launch and independent approval. A proposal tied to a brief requires a trial scope. |
| `requestTrial`, `decideTrial` | Reuse the versioned decision flow for expansion, publication, revision or rollback. |

[Migration 026](../db/026-optimization.sql) adds advisory decisions and links them to the submitted change. [Case references and trial assignments](../db/025-knowledge-trials.sql) remain authoritative. Totals are computed on read from signed outcomes. A new enterprise with no linked cases sees an empty report.

## Verify

Run `pnpm check`, `pnpm build`, `pnpm test:enterprise`, `pnpm test:enterprise:ui`, `pnpm test:iam` and `pnpm test:workspace:ui` sequentially. The standalone suite checks scope, duplicate suppression, overlap, missing prices, interval limits, negative baselines, empty scopes and independent decisions.

### Optional synthetic integration

Use only the idle, dedicated local pair immediately after the [0.29 trial exercise](knowledge-trials.md#optional-local-integration), with its 42 linked cases within the current window, a configured model and simulated reviewers. Preserve local journals. This sequence changes synthetic data and can call the model. It sends no business notifications.

| Step | Command | Expected evidence |
| --- | --- | --- |
| 1 | `pnpm test:optimize:baseline` | Six additional cases, both Zhimai entries, signed results and pinned guidance. |
| 2 | `pnpm test:optimize:launch` | The workspace drafts two experiments. Simulate submission and independent approval at 50% with a two-case group minimum and ¥6 per review. |
| 3 | `pnpm test:optimize:a` then `pnpm test:optimize:b` | Two rounds of six cases. The logistics trial remains in phase two. |
| 4 | `pnpm test:optimize:receipts` | Check 18 cases, 204 rule calls, 78 Agent jobs, 36 recalculations and each browser reference. |
| 5 | `pnpm test:optimize:verify` | Check graph amounts, scenario overlap, group intervals, independent revision and negative requests in a separate manufacturing workspace. |
| 6 | Repeat steps 4 and 5 | Confirm that historical assignments and signed amounts survived the decision. |

In the local run, the 18 new cases contributed ¥4,470 to the synthetic ledger. The 60 cases in the entire window totaled ¥14,900. Fourteen trial cases had matched controls. The contribution difference was ¥0. Estimated review savings were ¥36. All six current entry-level rework intervals included zero. The test deliberately scripted returns. Treatment counts can vary with the shuffled allocation in the 75% logistics trial.

## 简体中文操作说明

在业务工作台问「查看企业收益看板」，或点「业务优化」。先看 7 天、30 天或全部时间的签收经营贡献，再展开「每日签收与收益口径」和「跨场景影响」。同一案件只计一次，共用重算节点的金额不可相加。

- 有完整权限的维护人员进入工作台后，系统会主动识别反复返工或两个入口的每案贡献同步下降。AI 根据汇总信号起草实验，模型不可用时标注「本地实验草案」。
- 点「核对实验方案」，确认操作步骤、组织、岗位、办理身份、比例和风险上限。查看历史回放，填好修订原因后送审。选「暂不试用」后，同一份依据不会再次提示。
- 审核人点「只看待审」，核对范围与回放后逐项通过或退回。没有案件数据的企业显示暂无数据。业务经办看不到企业运营统计。
- 试用期间按入口和阶段看返工率差异。区间包含零时，当前样本不能确认改善。试用差额和估算的审核费单列，均不计入签收总额。需要调整时，可送审扩大试用、全面发布、停止并修订或回滚。

本次皓湖演练中，退货物流与退款到账共用商品毛利重算，覆盖 40 案。三个场景共用经营贡献重算，覆盖 60 案。成本分摊两组返工率相同，演练审核人决定恢复原版并继续修订。长青制造没有绑定案件，未读到皓湖数据，跨企业操作被拒绝。以上结果来自本机合成数据与模拟身份，未连接生产订单、支付或总账。
