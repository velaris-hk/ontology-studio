# Goals and continuous monitoring

[Project map](architecture.md) · [Product review](#product-review) · [简体中文操作说明](#简体中文操作说明) · [技术产品复查](#技术产品复查)

## Start with an ontology

Use **目标与巡检** in the same conversation as evidence, relationships and experiments. A workspace with a published model and records can track graph quality without an order, a business connector or a language model. Try “30 天内将资料覆盖率提升至 95%，每天巡检，每周复盘”. Confirm the metric, baseline, direction, population and cadence in the preview. A separate reviewer activates the mandate. A browser can be closed immediately.

| Question | What counts | What to do next |
| --- | --- | --- |
| Which objects have evidence? | Distinct records with at least one current business fact supported by valid published evidence, divided by records in scope | Attach a source, ask another person to review it and read coverage again |
| Which fields have evidence? | Distinct supported record and property pairs divided by declared instance fields, including optional fields | Check whether the declared field should be populated and confirm its source |
| Which relationships exist? | Record and outgoing relation-type pairs with a matching edge divided by applicable pairs | Inspect missing links, propose a change, review its effect and publish through the existing relationship queue |
| How often do cases return? | Signed cases with a rejected submission at any relevant node divided by eligible signed cases | Compare groups and check the procedure and its trial before changing it |
| How long does handling take? | Mean elapsed minutes between creation and the terminal update, including waiting | Review handoffs and delay by entry |
| How much does a case contribute? | Sum final contribution in integer fen and divide by case count and 100 | Compare like populations and use trial results to investigate attribution |

The graph measures describe coverage. They cannot establish factual accuracy, mandatory field compliance or a causal effect. The graph is the authorized Studio projection at the published schema revision. A remote engine load on its own does not create a local business fact.

## From a sentence to an accountable change

1. The [parser](../src/objective-measures.ts) accepts a bounded Chinese vocabulary and normalizes units. “返工率降低 20%” means 80% of its baseline. “降至 20%” sets a ceiling of 20%, and “降低 20 个百分点” subtracts 20 points. A target includes one primary metric and an optional non-decreasing per-case contribution check for time or rework. Missing units, conflicting directions and unavailable samples produce a clarification. Rephrase the full goal after a clarification.
2. The [reader](../src/objective-sources.ts) resolves known type labels or scenario titles and freezes the list shown in the preview. Unqualified requests cover the available groups. Baseline case data cover the preceding 30 days. After activation, the primary outcome is cumulative from approval. A separate measure per procedure starts at its latest completed handoff. Source populations stay separate. Current signed results take precedence over rehearsals, and a population change suspends an existing mandate. A run is counted once across all relevant procedures and once within each procedure. Adding group totals can overcount.
3. The [workspace](../src/objectives.ts) checks the authenticated principal, effective tools, workspace, issuer and policy version. A full-scope owner with sharing rights submits the goal. Cloud sessions require the existing [delegation](communications.md). A distinct principal with review and governance tools must approve. The lab simulates separate people using local profiles. A manager with governance rights can inspect results. A restricted worker receives no goal dashboard.
4. [Background patrol](../src/objective-worker.ts) reads due rows under a three-minute lease. The host runs the worker in the Studio server process. A database lock prevents simultaneous claims. The worker checks access before and after planning, runs the model outside the transaction, and discards stale work. On restart it resumes due work after any previous lease expires. An overdue schedule produces a current catch-up observation. It cannot recreate missing historical graph snapshots. Automatic retry waits one then two minutes. The third failure blocks processing. A changed policy hides old data. Reauthorize an expired delegation, or submit a new mandate after a model, policy or population change.
5. The [planner](../src/objective-planner.ts) prioritizes up to six eligible segments per check. The provider sees metric identifiers, ordinal positions, sample counts and flags only. It chooses from three actions. Server code builds hypotheses and comparisons and resolves recipients from the current organization. For the supported 97API Gemini models, planning uses the existing chat format. Invalid or unavailable responses produce labeled local suggestions. A later successful run can replace a pending local suggestion and increment its revision. Reviewed plans and past recaps remain intact.
6. Approval of a plan opens verification tasks. The published workflow and Agent handlers can differ. Each handler sees only their current task and submits a note. The owner then confirms the handoff and triggers a reading. Without applicable posts, the owner receives a verification step. A change to knowledge, graph links, evidence, trial allocation or release still needs its own authorization. For an existing trial, review [the original comparison](optimization.md). For a qualifying new proposal, verify the replay, cohort and risk limit before a separate trial review.
7. Default duration is 30 days, checks run daily and recaps weekly. Supported bounds are 1–365 days, 1–24 hours and 1–90 days respectively. Manual checks, immediate reports, pause, resume and early closure are available to the submitting owner. At scheduled expiry the worker writes a final report. The board displays the latest 16 checks and the latest eight recaps. A report compares cumulative observations with baseline and the previous report. No notification is sent externally. An early manual end stops scheduling.

### Integration contract

| Boundary | Operation and readback |
| --- | --- |
| Conversation | `POST /api/workspace` with `status` returns the scoped cursor. Use `ask` with a Chinese request, inspect `goals.preview` and submit its server token with `submitGoal` and a new UUID. |
| Decisions | `decideGoal` and `scanGoal` require goal ID and revision. `goalPlan` requires goal ID, plan ID and plan revision. Every mutation uses the current cursor. The server reads sources again, and returns the current board. |
| Post inbox | `POST /api/objective-tasks` accepts `list` and `complete`. The active profile, permissions, organization route, entry and scenario determine visibility. An old revision or a different post cannot advance a handoff. |
| Persistence | [Migration 027](../db/027-objectives.sql) keeps the authorized goal, its lease and schedule, snapshots with recaps, and staged plans. All keys include workspace and issuer. There is no second enterprise session store. |

## Product review

The reusable product is the controlled path from intent to evidence, proposal, human decision and verified result. An ontology can be both the subject of a quality goal and the context for a business metric. Keep the authoritative write in the component that owns the resource.

| Capability | Owner | Evidence that closes the operation | Limit |
| --- | --- | --- | --- |
| Semantic discovery | [Modeling adapters](modeling-components.md) including NVIDIA Auto Ontology and Ontology Anything | Proposals with source locations enter the existing modeling review | No engine call is required for a coverage check. A suggestion cannot publish a schema. |
| Generation, versions, graph loads and identity conflicts | [Helix Foundry workbench](foundry-workbench.md) | Workspace binding and engine readback of the reviewed version and load | The new worker reads the Studio projection. A source owner must still approve any write in the relevant workflow. |
| Published model, relationships, facts and access | Studio catalog, evidence review and identity policy | Version, approved source and visible endpoints are read again | Schema changes require a fresh mandate. |
| Business outcomes | [Zhimai integration](../integrations/zhimai) and signed receipts | Entry, procedure, signed case, approval and linked recalculations agree | The included execution connector is a scoped demonstration. A new execution backend needs its own receipt adapter and authorization. |
| Learning and deployment | [Controlled trials](knowledge-trials.md) and the existing review queue | Concurrent controls, risk limits, independent authorization and subsequent outcomes | A directional gap is a reason to investigate. A small sample cannot support rollout. |
| Goal coordination | [Goal board](../web/objectives.tsx) and [post inbox](../web/objective-tasks.tsx) | A scoped work receipt plus a separately measured outcome | No external ticket delivery, unrestricted SQL metrics or autonomous publishing. |

Extend a source by defining its unit, direction, cohort, eligibility and evidence fingerprint, then implement a reader and tests for missing samples, overlap, stale grants and readback. The shipped vocabulary is finite. The [example-specific terms](../examples/domain-language.ts), fixture node codes, signing integration and demo launchers still exist behind their respective entry points. The new goal modules have no company name or fixture node switch.

## Verification

Run `pnpm check`, `pnpm build`, `pnpm test:enterprise`, `pnpm test:enterprise:ui`, `pnpm test:iam` and `pnpm test:org` sequentially. The standalone browser test creates a manufacturing space with no business connector, submits a goal, switches reviewer, checks background measurement, generates a recap and ends the goal. Database tests cover stale baselines, concurrent claims, lease expiry, scope changes between planning and commit, missed schedules and expiry.

The following optional sequence writes synthetic data. It requires the dedicated two-company fixture after the [optimization exercise](optimization.md), with 60 eligible signed cases, two running trials and the third scope restored. Use the isolated host only. These scripts can call a configured provider, simulate approvals and change the fixture.

| Command | Expected check |
| --- | --- |
| `pnpm test:goals:launch` | Freeze the 60-case baseline, reject self-approval, approve with another profile and wait for an empty post-approval observation |
| `pnpm test:goals:cases` and `pnpm test:goals:receipts` | Run three scenarios through each entry, verify six signed receipts, rule calls and recalculations, read the graph |
| `pnpm test:goals:verify` | Review three proposed handoffs, accept six post receipts and three owner acknowledgements, independently start a 20% trial, then verify isolated graph evidence in the second enterprise |
| `pnpm test:goals:followup` and `pnpm test:goals:track` | Run a second six-case cohort and check the 12 cumulative results, six post-handoff results and unchanged independent workspace |

## 简体中文操作说明

在工作台输入「30 天内把车间的资料覆盖率提升至 100%，每天巡检，每周复盘」。建模管理员核对范围和基线后提交，另一位审核人决定是否启动。即使关闭页面，只要服务和数据库在线，后台仍会按期执行。工作台能查看进度、协作任务和复盘，也能手动巡检、暂停或结束。

- 本体质量可跟踪关联覆盖率、字段完整率和资料覆盖率。未发布、已失效或无权查看的资料不计入覆盖率。字段完整率包含选填字段，关联覆盖率按适用的对象和出向关系类型组合计算。
- 已接签收数据的企业可以跟踪返工率、平均处理时长和每案经营贡献。返工率和时长还可设置「每案贡献不下降」。系统区分相对变化、绝对目标和百分点。描述不完整时按提示重新输入完整目标，最终以送审预览为准。
- 启动前用近 30 天有效签收作为基线。启动后按签收时间累计计算，每个分组另看最近一次交接后的新增样本。没有样本会显示待采样。复盘使用累计值，和基线、上次复盘对照。手动生成报告会重设下一次复盘时间。
- 发现偏差后，模型从允许的策略中选择，系统填入核对方法、样本比较和岗位。模型不可用时标注为本地规划。审核通过只启动协作。岗位在业务办理或工单页核对授权任务。负责人确认后，系统重新读取指标。知识试用、资料和关联发布仍需单独审核。
- 皓湖验收使用合成数据和模拟身份，覆盖退货物流、退款到账和成本分摊。长青使用独立的设备与车间记录验证资料覆盖。复盘结果不能用作真实收益证明。

## 技术产品复查

本体适合复用同一套目标管理和治理流程。一个空白企业从对象、字段、关系和有效依据开始，先验证资料缺失能否被发现、分派、审核和回读。接上业务系统后，再把执行结果作为另一组可核对的信号。

| 复查项 | 当前边界 |
| --- | --- |
| 去掉电商数据 | 本体质量目标、复盘、资料审核和关联维护可独立使用。目标解析、评估、规划及调度没有企业名或样例节点分支。 |
| 去掉大模型 | 定时读取、偏差计算、复盘和审批继续工作。实验使用明确标记的本地策略。 |
| 去掉智脉执行连接 | 本体质量可验证。经营指标需要符合要求的签收数据，不能凭空补数。 |
| 多产品闭环 | 建模工具提供候选依据，Helix 保有原生生成、版本和装载记录，工作室保有已审核的企业模型、授权和决策，智脉保有业务执行回执。每项动作都由相应系统写入和回读。 |
| 仍需适配 | 自定义指标、其他工作流系统的回执与岗位目录仍需开发适配。电商示例、原有流程配置和部分演练入口仍有行业逻辑。当前支持应用层工作区与权限隔离，生产环境的多租户部署需另行验证。 |
