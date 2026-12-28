# Semantic goals and scheduled recaps

[Studio](../README.md) · [Simplified Chinese](semantic-goals.zh-CN.md) · [Semantic operations](semantic-operations.md)

Ask **Semantic goals** in Workspace or choose **Business glossary → Term governance → Operations → Semantic goals**. A model administrator can preview one to five targets together. A different reviewer must approve the set before tracking starts. Each workspace, identity issuer and access policy version has room for one pending or active set.

## Start with one request

> Raise recognition accuracy to 95% and contribution per case to CNY 120 within 30 days. Check every 6 hours. Report weekly.

Studio extracts the numbers, units, direction, time horizon and cadence with a bounded bilingual parser. Check the preview before submitting. The administrator and reviewer see the baseline, sample sizes, thresholds, case source, schedule and sharing scope. Editing the request requires another preview. A changed baseline invalidates the preview. The reviewer can return a pending request with a reason. The author can withdraw it.

- Set a horizon of 1 to 365 days, expressed in days or weeks. The default is 30 days. Checks run every 1, 6 or 24 hours. A new schedule defaults to six hours. If monitoring is already active, the same administrator must use the existing frequency and sharing scope.
- Ask for daily, weekly or monthly recaps, or a recap every 1 to 90 days. The default is seven days. Monthly means a fixed 30 days.
- With an 80% baseline, **increase recognition accuracy by 5%** targets 84%. **Increase recognition accuracy by 5 percentage points** targets 85%. A relative percentage needs a positive baseline. For a blank company, start with an absolute target.
- Case metrics use live records by default. Explicitly request **synthetic cases** for a rehearsal. A set cannot mix both sources. Semantic quality covers eligible workspace queries in either mode. Relationship publication requires actual tracked changes.

![A reviewer checks the baseline and tracking scope](v0.44/review-en.png)

## Read the measurements

The baseline covers the last 30 days at submission. Each check uses up to the last 30 days since approval, bounded by the deadline. Query measures use at most 1,000 eligible lookups per window. A missing denominator leaves the result pending. Repeated queries count toward quality. Trial confidence uses a separate [independent member calculation](semantic-operations.md).

| Target | What counts | Desired direction |
| --- | --- | --- |
| Recognition coverage | Unambiguous matches divided by eligible lookups | Higher |
| Recognition accuracy | Exact matches divided by labeled lookups | Higher |
| Knowledge recall | Retrieved relevant articles divided by marked relevant articles | Higher |
| Case completion rate | Valid signed cases divided by tracked cases | Higher |
| Rework rate | Signed cases with rejected evidence divided by signed cases | Lower |
| Average handling time | Minutes from creation to completion per valid signed case | Lower |
| Contribution per case | Total contribution in CNY divided by signed cases with an amount | Higher |
| Link publication rate | Published links divided by tracked relationship requests | Higher |

Business measures use [explicit tracking](semantic-operations.md) across eligible trials in this workspace. A missing amount contributes neither a zero nor an extra case to the average. Look at each scenario and entry point separately before drawing conclusions. A change in the aggregate can reflect the mix of cases. It cannot establish the effect of a trial.

## Follow the plan

1. After approval, keep the Studio service and database running. The page can close. The worker uses the submitting administrator's authorization. New schedules use voluntarily shared expressions. Personal questions require a separate, existing opt-in.
2. Checks prioritize shortfalls relative to their targets. Until new data arrives, a measured baseline gap can guide planning. Only new observations determine current attainment. Quality signals constrain the candidate expressions. A business gap requires linked evidence in a scenario or relationship the proposal can affect.
3. The optional local model can propose targets for eligible expressions. A separate ranking step sees only numbered groups, signal types, correction counts, observation counts, language counts and priority metrics. Invalid or unavailable rankings fall back to evidence. Studio rechecks authority, data and catalog after inference. Replay must change an answer without observed regressions.
4. The review queue holds up to three pending proposals, including manual ones. Scheduled trials propose a 50% share with at least five distinct labelers per arm. A reviewer decides separately on each start, wider rollout and rollback. Approval of a goal grants no publishing authority.
5. Review the initial, scheduled, on-demand and final recaps. Each records samples, gaps, previous readings, priorities, trial counts and risks. A requested recap preserves the next scheduled date. After downtime, the next successful check records one current reading. The panel shows up to six reports per set and four recent closed sets.

![Changqing Manufacturing reviewing goals and pending experiments](v0.44/goals-en.png)

A reviewer may close a goal early. Closing or reaching the deadline blocks new starts for its outstanding proposals. Return or withdraw them to free queue slots. Existing trials and rollouts still require separate decisions. A schedule created for these goals pauses at closure. An existing independent schedule continues. If authorization fails, restore the grant and resume with the approved settings. A new policy version starts a separate scope.

## Verify locally

Run `pnpm test:semantic-goals` and `pnpm test:semantic-goals:ui` sequentially. The first uses PostgreSQL and synthetic receipts for three Haohu Retail scenarios, Changqing Manufacturing and a new company. The browser test checks both languages, independent review, background work after leaving the page and layouts at 360 and 390 pixels. Tests advance the due date to exercise scheduled and final recaps. No external notification or production host is needed.
