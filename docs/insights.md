# Proactive business insights

[简体中文](业务洞察.md) · [Open Velaris Studio](http://127.0.0.1:39850/#center) · [Provider configuration](ai-center.md#choose-a-provider) · [Architecture](architecture.md)

Open **本体工作室** in a connected Haohu workspace as a modeling administrator with full order and entry scope and access to cases, rules, bindings and verification feeds. The idle home screen checks recent activity without a prompt. Choose **业务洞察** to see the evidence. You can switch between available alternatives without changing the configuration.

The dashboard checks on mount, on return to the visible tab and every three minutes while visible. It does not run a background notification service. Only the connected O04, O09 and R12 routes are included. The standalone workbench continues to support [conversation and files](studio.md).

## Reading the signals

Studio uses up to 48 recent signed runs from the same workspace, company and workflow version. Both native and Agent runs count as individual cases. Replaying the same synthetic order through another entry is another observation. The sample is deliberately exception-heavy. A high rate in the lab is not a production estimate. Invalidated or inaccessible evidence is excluded. Expand a row for counts, reasons and limits.

| Signal | What triggers an observation | Interpretation |
| --- | --- | --- |
| Conflicting rules | Incompatible literal bounds or equalities on the same mapped field within one node and entry, contradictory recovery conditions or overlapping recovery gates | A conservative check for simple mandatory comparisons. Arbitrary expressions and disjunctions are outside the check. Version drift is shown separately. |
| Review pressure | A pending review reaches 30 minutes, the 90th percentile reaches 30 minutes, or at least 25% of decisions are returns. Distribution checks require five decisions. | Each submission is timed separately. The live queue is counted outside the signed sample. A returned file is not a timed-out review. |
| Evidence requests | At least six visits to a node with requests on at least 50% of those runs | The denominator includes only runs that visited the node. Repeated visits and uploads are counted once per run. The split by entry and the common field mismatch are shown alongside. |
| Contribution discrepancy | At least ¥5 between signed contribution and signed gross profit less the originally bound variable cost | This isolates revisions at fixed gross profit. A mismatch against the final cost formula is counted separately and blocks automatic suggestions. |

## Compare the trade-offs

For a high-rate node with a healthy bound feed and complete comparable coverage, Studio models a ten-minute interval or three minutes when the current rule requests evidence on at least 75% of visits. The candidate can only shorten an interval. Estimated minutes saved equal current requests multiplied by half the interval reduction. This assumes uniform arrival and one wait per request at fixed volume. Additional daily polls are shown separately. This is a scheduling estimate, not measured review time.

For R12, Studio looks for a stricter ceiling among the previous twelve published programs on the same flow and mapping. It runs both rules on the same pre-correction facts. A candidate must cover observed differences among previously reviewed cases. The displayed absolute amount describes the historical discrepancy under review. It does not measure revenue or savings. A combined option presents both effects separately. A hard conflict or inconsistent signed formula stops recommendation adoption.

**Two baselines.** The recommendation compares the current policy with the candidate. The full simulation compares each historical decision with the candidate. The figures can differ when the sample spans multiple rule versions.

## Confirm, review and follow up

Choose **确认并模拟**. The server accepts only the option key and snapshot fingerprint and repeats the calculation under the workspace lock. An identical confirmation reopens the existing proposal. Simulation runs the real validators in a rollback-only transaction. Check the differences and choose **提交审核**. A separate reviewer must approve. The author publishes. A changed sample, dependency or report requires a fresh check. The original signed case stays intact.

**发布后跟踪** compares newly signed runs created after publication against the previous rule while the published revision remains active, within the same rolling window. It counts witnessed extra R12 checks and the signed discrepancies on those runs. Open the reviewed proposal from that section.

## Data and checks

Local analysis works without a model. When configured, a provider can be called automatically for a qualified observation. It receives aggregated counts, rates and review times. Names, account identifiers, formulas, case IDs, documents, money totals and connection details are excluded. The model suggests a hypothesis and a next step. It cannot set values, submit a proposal or publish. Responses are cached in memory for up to one hour per snapshot and model. Failed calls fall back to local results. Provider charges may apply.

Run `pnpm test:insights` and `pnpm test:center`. Only in the isolated R10 Haohu lab with an authorized provider and the existing 48-case sample, run the following sequence. The pilot confirms and publishes the combined option under two fixture identities. The cases command creates synthetic work and exercises rejection and resubmission.

```sh
pnpm test:insights:pilot
pnpm test:insights:cases
pnpm test:insights:verify
pnpm test:insights:outcome
```

Keep the local journals private. A clean standalone installation does not contain the signed Zhimai history.
