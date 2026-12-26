# Enterprise knowledge governance

[Project map](architecture.md) · [Revision forecasts and follow-up](knowledge-impact.md) · [Shared knowledge](enterprise-knowledge.md) · [简体中文操作说明](#简体中文操作说明)

A logistics case can finish successfully after an operator replaces a rejected document. Looking only at the final decision would hide that extra work. Studio links each case to the guidance it started with, records an explicit response from the person handling it, and checks the eventual receipt and recalculations.

## Follow a revision

1. In the business workspace, ask **哪些知识有冲突、过期或执行偏差** or open **企业知识 → 知识治理**. The summary covers all published editions in the current audience. Expand one entry to see signals for its current edition. Open **统计口径** for denominators and **版本记录** for previous wording and results.
2. Compare the current wording and evidence with the flagged issue. **查看修订建议** opens an editable local draft. When a model is configured, **加入 AI 建议** copies its suggested check into that draft. If a historical source is no longer valid, restore the evidence or use the original submission process.
3. Confirm the exact wording and reason with **提交修订审核**. The author can withdraw the request. Another eligible person can ask **查看待审核修订**, compare both texts, record a decision and choose **确认发布新版** or **退回修订**.
4. Publication creates an edition and renews the original validity period in the same transaction. The source, audience, scenario and rule remain fixed. To change these, retire the article and submit a new one. A new case uses the current eligible edition. An existing case keeps the original reference. Its wording is visible only while its own validity, the publication, the reader's grants and the underlying source still permit it.

## How the checks work

| Signal | Local evidence | Decision for a reviewer |
| --- | --- | --- |
| Possible conflict | Two active entries in the same category and scenario have overlapping audiences and similar topics. A threshold, comparison or directive differs. | Compare the two sources. Check applicable dates, units and exceptions before choosing the wording. |
| Possible duplicate | Similar normalized Chinese character pairs in guidance. The similarity threshold is 82% with related titles, or 95% for close matches. | Confirm whether the two procedures cover distinct cases. The system retains both until a human acts. |
| Expiry or stale evidence | The validity period has at most 14 days left, has ended, or a bound source, rule or relationship is no longer current. | Renew through review if the source still holds. Invalid sources block revisions and hide the wording. |
| Post-release gap | A newer edition has completed cases and missed the estimate reviewed before publication. | Check the [case mix, assumptions and observed results](knowledge-impact.md) by entry before drafting another change. |
| Execution deviation | A valid terminal case required a supplement to be replaced, had a proof issue, or missed a completion check. Negative feedback can independently trigger a review. | Inspect the node before changing guidance. Rework and final success can coexist. |

Each authorized workspace read evaluates current records. A maintainer opening the governance tab also requests model review for up to four eligible flagged articles on the visible page. The provider receives only an ordinal, a fixed topic label, known signal names and aggregate counts for each article. Feedback about a month or accounting period is classified locally. The request excludes raw feedback, article text, evidence, identifiers and amounts. Studio rejects unknown priorities, duplicate ordinals and stale results. If the provider is unavailable, local findings and drafts remain usable.

The model can prioritize a detected risk and suggest a check. Humans decide the final wording. No model training, automatic merging, autonomous publication or scheduled offline scan is involved. The checks use a limited vocabulary and text similarity. Rephrased policies may be missed and different contexts may look similar. These signals support review.

## What is measured

| Measure | Computation |
| --- | --- |
| Frequency | Count distinct case and article pairs pinned at case start. Show the past 30 days, cumulative count and native / Agent counts. Opening the page again has no effect. |
| Adoption | Explicitly adopted divided by all explicit responses. Only the originating operator or owner with current entry and record access can respond once while a case needs evidence or waits for confirmation. Declining requires a reason. |
| Success after adoption | Among explicit adoptions with valid terminal outcomes, count accepted cases with a completed and accepted handoff, a contribution value, an approved supplement at the bound node and matching recalculations for every planned target. Each recalculation must reference that supplement and the case rule version. |
| Rework | Count references with at least one rejected supplement at the bound node. Proof issues are counted separately. Several signals may apply to the same case. |

The two rates use all observations in scope, with no rate when the denominator is empty. Terminal outcomes include accepted, blocked, manual and error states. In-flight, stopped and invalid cases do not enter the outcome denominator. Historical citations without an explicit decision remain unmarked. Articles derived solely from a document or a relationship have no case outcomes until a supported case source exists. These measures describe observed results. They cannot establish the causal effect of a policy change.

## Authority and storage

- Under **身份与数据权限**, enable **分析知识效果与治理** alongside record, evidence and knowledge access. Owners and managers need submission rights. Reviewers need independent knowledge review rights. Only full data scope covering both entries is eligible. Explicit tool lists on older profiles may require an update. Operators can give feedback on eligible cases without seeing governance data.
- Studio checks workspace, issuer, current policy, profile and audience. Both maintainer and reviewer need access to the publication for in-place revision. If the reviewer is outside the shared audience, use a new submission with an appropriate audience. An SSO principal changing profiles cannot approve their own request.
- [Migration 023](../db/023-governance.sql) backfills V1 for published articles and keeps internal lifecycle revision numbers for case joins. `lesson_editions` stores each published wording, `lesson_feedback` records a single response per reference and `lesson_changes` permits one open revision per article. Publication rechecks the edition, effective policy, sources, related findings and current metrics. If they changed, return or withdraw the request and prepare it again.
- `POST /api/workspace` handles `refineRevision`, `proposeRevision` and `reviewRevision`. `POST /api/knowledge/feedback` resolves the actor from the session. Both use the existing workspace parameter. No change writes into a signed business receipt, graph publication or rule definition.

## Reproduce the checks

Run `pnpm check`, `pnpm build`, `pnpm test:enterprise`, `pnpm test:enterprise:ui`, `pnpm test:workspace:ui` and `pnpm test:iam:ui` sequentially. The database tests exercise conflicts, duplication, expiry, source invalidation, concurrent decisions, hidden content, model scope and stale review. The standalone manufacturing browser test uses separate simulated roles to revise a shift handover procedure.

### Optional local integration

Start with the [completed knowledge exercise](enterprise-knowledge.md#optional-local-integration), the dedicated local Zhimai host, a configured model and demo channels. The pilot expects the original six synthetic citations and three approved articles. Use the idle local fixture on port 39850 only. The case commands create real local test records. The review script simulates a maintainer and a separate reviewer. Keep journals, private host details, screenshots and credentials in ignored local storage.

1. `pnpm test:governance:cases` runs the three scenarios through both entries and records five adoptions and one decline. `pnpm test:governance:verify` checks both ledgers, the graph and browser readback.
2. `pnpm test:governance:pilot` checks the model advice and publishes a human-selected clarification about cross-period allocation. The manufacturing workspace must reject foreign article identifiers, a foreign cursor and unauthorized writes.
3. `pnpm test:governance:revised` runs six additional cases. `pnpm test:governance:readback` verifies the current editions and statistics. Rerun `pnpm test:governance:verify` and `pnpm test:knowledge:verify` to verify that existing cases still reference V1.

| Synthetic scenario | First round, native and Agent | Second round, native and Agent | Contribution per case |
| --- | --- | --- | ---: |
| Return logistics | V1 | V1 | ¥250.00 |
| Refund settlement | V1 | V1 | ¥250.00 |
| Cost allocation | V1 | V2 | ¥245.00 |

The two rounds produced 12 signed test cases, 136 rule calls, 52 Agent jobs and 24 recalculations. Including the six older citations gives 18 references, 12 scripted decisions, 11 adoptions and 11 successful adopted outcomes. All cases deliberately include rework. The exercise uses synthetic data, local identities and simulated reviews. It does not measure real adoption or production impact.

## 简体中文操作说明

修订前可[回放历史案件，发布后跟踪效果](knowledge-impact.md#简体中文操作说明)。

在「业务工作台」问「哪些知识需要修订」或「哪些知识有执行偏差」。有治理权限的维护人可以从「企业知识 → 知识治理」查看提醒。默认先显示本页的摘要，点开一条再看原文、依据与相关记录。

- **经办人**在补证或等待确认时，展开「办理时引用的企业知识」，选择「本案采纳」或「未采纳」。未采纳需说明原因。每案每条知识只能反馈一次。
- **管理者**查看近 30 天的引用次数、累计采纳率和采纳后达标率。没有反馈的引用不计入采纳率。最终签收但中途退回的案件，仍会显示返工。点击「查看修订建议」，核实后编辑文字和原因，再送审。
- **审核人**问「查看待审核修订」，对照原文、拟发布内容和依据。通过后新案使用新版，旧案仍保留原版本。有效期、权限或办理结果变化时，退回重审。
- **管理员**在「身份与数据权限」中配置「分析知识效果与治理」。有完整数据范围、两个入口权限和相应知识权限的岗位才能使用。旧策略显式指定了工具清单时，需要补充授权。共享岗位或依据变更需按原共享流程核对。

每次读取工作台都会检查授权范围内的知识。进入治理页后，已配置的模型会按本页异常类型、预设主题和汇总数提出建议。原文、案件标识、凭证和反馈原话保留在本地。皓湖演练中，成本分摊 V1 有 4 次历史引用，V2 有 2 次新引用。长青制造的设备交接知识单独维护。演练中的采纳选择和退回步骤均由测试指定，不能据此推算真实收益。
