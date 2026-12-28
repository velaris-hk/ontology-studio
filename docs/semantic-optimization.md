# Semantic optimization

[Workspace guide](../README.md) · [Term governance](term-governance.md) · [Simplified Chinese](semantic-optimization.zh-CN.md)

A maintenance team calls its machines *industrial machinery*. When an initial query misses, Studio can propose the existing Machine object, replay past questions and test the new interpretation on a fraction of the team. An independent reviewer controls the trial, wider rollout and rollback. Asset IDs, source data, rule programs and knowledge articles stay intact.

## Run a trial

1. In a workspace with Changqing Manufacturing installed, ask **Define industrial machinery**. Open **View suggestions**, enter **Semantic optimization** in the assistant, or go to **Business glossary → Term governance → Optimize**.
2. Check the suggested target. For a wrong match, open **Quality**, select your question and label the correct asset and any relevant published articles. An authorized business user can also use **Rate this result** on their own latest query. Sharing a phrase and its labels is optional and requires the knowledge sharing grant.
3. Select up to four equivalent phrases in either language and a single existing asset. For a blank company, [publish a standalone concept](term-governance.md) first. A trial cannot create its own target. Check the original matches and any articles the proposal would add.
4. Choose 10%, 25% or 50% trial participation and a minimum of five or ten distinct labelers per group. The defaults are 25% and five. Only demo mode offers a one-person rehearsal. **Replay queries** shows added and lost matches, coverage, exact accuracy and expected article recall. Changing a setting requires another replay. **Request trial review** shares the selected expressions, target, article references and aggregate evidence with authorized glossary managers.
5. A different principal with review rights opens **Optimize**, checks the replay, records a reason and approves or returns the proposal. The author can withdraw a pending request. Each workspace, issuer and policy version allows up to three pending proposals and one running trial. The [operations queue](semantic-operations.md) includes manual and scheduled proposals. Earlier rollouts can coexist for distinct expressions.
6. Have different members ask matching questions. Label the actual results. The reviewer can refresh to see the two groups and the paired comparison. A recommendation alone never changes the serving state. A reviewer can roll back a running trial, approve a qualifying rollout, or roll back a rollout later.
7. After rollout, ask **Show industrial machinery records**. The packaged sample contains two machines. **After rollout** tracks subsequent queries and paired outcomes separately. Rolling back restores the regular resolver on the next lookup. Review records and previously observed results remain available.

![Replay of a suggestion from the local model](v0.43/replay-en.png)

## How Studio learns

- Every eligible lookup contributes signals as it happens. The dashboard counts the latest 1,000 eligible queries in the current workspace, issuer and access policy over 30 days. A query can produce multiple signals. An unknown expression has no matched assets. A repeat means the same normalized phrase recurred within 30 minutes for that member and role. A knowledge gap means an empty knowledge search or a missing labeled article. A wrong match requires an explicit expected set. Empty search results alone cannot establish accuracy.
- Suggestions use up to eight recent personal turns plus up to 40 explicitly shared phrase examples. A shared example is replayed as a standard definition or knowledge lookup under the administrator's current permissions. It carries no conversation, name, record focus or attachment. Other members' private questions never appear in the queue. Clearing history removes personal observations and contributions. Decisions already submitted retain the selected phrases and aggregate evidence.
- The service first considers labels and missed articles. A successful rephrasing after repeated misses or related wording can supply a tentative target. Opening **Optimize** lets the optional [local model](term-governance.md) rank up to three unresolved phrases against up to 40 editable names, with object types first. The model can only suggest a listed choice or abstain. Without weights, label-based suggestions and manual selection remain available. No cloud model is required by this feature.
- A phrase must match the complete normalized subject of an eligible workspace lookup. Short lookup prefixes, capitalization, punctuation and spacing may differ. The trial never rewrites a command, a source record or a stored glossary entry. A change to an existing match needs an explicit correction. Conflicting labels need resolution. An administrator can use the regular glossary workflow for permanent edits to the canonical definition.

## Read the numbers

**Observed groups** show the actual answers delivered. The first eligible query places the member into a shuffled block based on the trial share. Their assignment persists across language and role changes within the same identity. Each lookup checks the current viewer's grants. A hidden or stale target, article, conflicting match or policy change prevents the override from serving. An authorized reviewer can still stop a stale trial in the original policy.

**Paired queries** compare both resolvers on the same input, using the same visible assets and articles. Only the assigned answer is shown. The other result supplies comparison IDs. An improvement fixes a wrong match or reduces the count of missing expected articles without a regression. A worse match or an increase in missing expected articles counts as a loss. A loss triggers a rollback recommendation. Rollout requires the minimum number of distinct labelers in both groups, a scored query for every phrase, at least one paired improvement and no paired losses. Outside a demo rehearsal, each group needs five or more distinct members with accuracy labels and the 95% interval for the accuracy difference must lie above zero. The window is 30 days. The service rechecks the evidence and decision revision before saving.

A dash means no denominator is available. [Metric definitions](term-governance.md) distinguish coverage from accuracy and recall. Selection bias, repeated queries and small samples can affect the results. These thresholds are review gates. They do not establish statistical significance or business impact.

## Verify locally

Follow [local setup](../README.md#try-it-locally) and install the [file readers](term-governance.md). Run `pnpm test:semantic-optimization` and then `pnpm test:semantic-optimization:ui`. Both use isolated synthetic workspaces. The model check exercises local inference when the weights are available.

The integration test uses one Chinese and one English expression per proposal. It checks returns, refund settlement and cost allocation at Haohu Retail. The same expression pair resolves to a receipt in retail, a machine at Changqing Manufacturing and a newly approved restart check in an initially empty company. The last workspace retains model revision zero. Additional checks cover conflicting feedback, consent, stale evidence, role changes, independent approval and rollback.
