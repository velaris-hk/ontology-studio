# Semantic operations

[Studio](../README.md) · [Simplified Chinese](semantic-operations.zh-CN.md) · [Goals and recaps](semantic-goals.md) · [Trial guide](semantic-optimization.md)

Ask **Semantic operations** in the workspace or open **Business glossary → Term governance → Operations**. Model administrators schedule checks and propose changes. Independent reviewers control what goes live. A member who can only look up records can label an answer and, when eligible, track a later operation without gaining access to the review queue.

![Operations with language breakdown and review queue](v0.43/operations-en.png)

## Read the dashboard

The dashboard uses the latest 1,000 eligible lookups in 30 days for the current workspace, identity issuer and policy version. Coverage counts queries with an unambiguous match. Accuracy compares the returned set with an explicit expected set. Recall counts expected knowledge articles that were returned. Each percentage shows its own numerator and denominator. A dash means there was no usable denominator. See [metric definitions](term-governance.md).

Open **Quality and sample sizes by language** to compare the two languages. The query subject determines the bucket, independent of the interface language. Han characters take precedence over Latin letters. Other scripts and older records without a language marker have a separate row. This heuristic does not identify every language. Repeated questions, missing terms, knowledge gaps and incorrect matches can overlap. Arrows show changes in percentage points since the last completed check.

## Schedule a check

1. Open **Schedule and history**. Pick one, six or 24 hours and enable monitoring. Six hours is the default interval. Monitoring starts off. The first check is due immediately. The owner can request a fresh check or pause future work. A running server and valid delegation are required for cloud identities.
2. By default the service considers up to 40 phrases that other members explicitly shared. Separately opt in to extracting subjects from the scheduling administrator's last eight turns. This can share proposed phrases with glossary reviewers. A check stores aggregate counts, excluding raw conversation text. Only the authorized local catalog and eligible phrases are used by the optional [local model](term-governance.md).
3. The worker ranks candidate targets by evidence. Explicit corrections and missing articles can qualify immediately. Weaker signals and model suggestions need repeated observations. A group can contain up to four expressions for one target. Conflicting labels, changes without a measurable replay effect and regressions cannot advance. The same scheduled evidence and target will not be queued twice.
4. Open **Review queue**. At most three pending proposals share the queue with manual submissions. Scheduled trials propose a 50% share and at least five distinct labelers per arm. Each proposal remains pending until a different authorized person starts it. An author can withdraw a pending proposal. A reviewer can return one, start one trial at a time, approve a rollout or roll it back. Reasons and evidence are recorded.

A database lease expires after six minutes. The service checks the lease, policy, membership, grants, catalog and proposal inputs again after local inference. Pausing fences out late results. A stale input set is retried after 15 seconds. Authorization failures block further work. Other failures are retried after one and two minutes and block on the third failure. Restore access and re-enable monitoring to resume. Inspect the latest 12 completed checks. Snapshots older than 30 days are pruned on subsequent checks. Trials and decisions remain separately recorded.

## Decide whether to roll out

![Two-person rehearsal with sample limits and decision controls](v0.43/trial-en.png)

Assignment is stable per member across language and role switches. The quality counters include repeated lookups. For the accuracy interval only the first lookup with an expected asset set per member counts, in query order. The service computes the trial minus control difference in percentage points using the two independent Wilson score intervals combined by the Newcombe method. No interval is computed for an empty arm.

A rollout requires all of the following within the 30-day evidence window.

- At least five independent accuracy labels per arm and the configured number of distinct labelers in each arm.
- A positive lower bound for the 95% accuracy difference interval.
- Every proposed expression scored, at least one paired improvement and no paired regression.

Only demo mode permits one labeler per arm for a workflow rehearsal. This exception carries an insufficient-sample warning. Historic settings of three still need five independent accuracy labels. Repeated inspection, multiple trials, voluntary labeling and sample selection can bias results. The interval is a review aid for one metric at one point in time. It cannot establish financial impact. New evidence, linked results or a different revision invalidate a pending decision. A reviewer can still stop a stale trial.

## Follow a business outcome

From an eligible answer, open **Track the outcome of this query**. Choose a scenario and **Track next case**, or **Track next link change** for a compatible relationship. Stop tracking from that answer or replace it with a new selection. Tracking expires 30 minutes after the query. No case or relationship is created by this choice.

The next matching operation by the same company, issuer, policy, member and role can consume the selection once. The write rechecks the model, asset versions, trial stage and matching scope. Each case or change can be linked to at most one observation. Clearing query history removes those live links. Review snapshots retain aggregate evidence.

**Scenario impact and business outcomes** separates possible reach from observed operations. Reach uses compatible object types and visible published knowledge. The view groups records by scenario or relationship, entry point, source and cohort. A matching control is required for differences in completion, average duration, rework and mean contribution. The denominator for contribution includes only signed results with a recorded amount. Rework counts closed cases with a rejected supplement. Returns, invalidated sources and outstanding recalculations are flagged. A relationship counts as complete after publication. The review queue flags adverse differences for investigation, without automatically stopping an experiment.

Post-rollout observations appear separately. Linked results use the latest 30 days of query observations. Check summaries include current trials, rollouts and the eight most recent archived experiments visible in the queue. The bundled workflow adapter uses synthetic cases. They remain separate from published relationship changes. Voluntary tracking and historical comparisons cannot establish causality.

## Verify locally

After [local setup](../README.md#try-it-locally), run `pnpm test:semantic-operations` and `pnpm test:semantic-operations:ui` sequentially. Install the optional [local readers and weights](term-governance.md) for model checks.

- Haohu Retail uses ten simulated members per scenario across returns, refund settlement and cost allocation. Both workflow entry types exercise the transaction that links a case. Thirty accepted fixtures count toward completed outcomes and three returned fixtures are excluded from duration and contribution.
- Changqing Manufacturing tests a separate interpretation for the same bilingual phrase, including one relationship through proposal, approval and publication. The browser leaves the app before the check finishes, then returns to review the proposal.
- A blank company begins with no inherited terms, schedules or decisions. It publishes its own restart check without changing the ontology revision.

All checks use an isolated database. They exercise local application behavior without connecting to a production host, sending notifications or measuring real revenue.
