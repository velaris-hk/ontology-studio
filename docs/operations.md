# Sync Operations Center

[简体中文](同步运维.md) · [Open locally](http://127.0.0.1:39850/#ops)

Use **同步运维** to check whether a verification feed is safe to use and to review decisions that relied on it. In the local Haohu workspace, a modeling administrator can run recovery actions. A document reviewer can inspect the dashboard and outcomes. Visitors and supplement reviewers have no access to the operations API.

## Read the timeline

The upper panel shows either one hour or 24 hours, divided into 60 equal time slots. Hover over a slot for counts. Green indicates successful syncs, red indicates at least one failure and gray indicates no attempt. The success rate counts successful syncs, including unchanged batches, divided by all completed attempts. Pauses, resumes and freshness warnings are excluded. An empty time window displays a dash.

**未闭环告警** counts unresolved alerts. **待重验案次** counts outstanding case reviews across alerts. A case using two failed feeds has two reviews. The screen refreshes every 15 seconds while visible. The navigation badge also updates outside the operations screen.

**同步日志** lists all periods, newest first, in pages of 20. Narrow by source and result or select only retries and manual recoveries. Follow **关联告警** to see the alert, cases, and review history. Earlier syncs may have no timing or trigger metadata.

## Recover a feed

1. Open **告警与补偿**. Select the incident and choose **认领告警** to acknowledge it. Acknowledging an alert has no effect on verification.
2. Read the failure reason, next scheduled attempt and the list of affected cases. Fix the upstream data, access or availability problem. The service refuses to rely on a failed, paused or expired feed.
3. If enabled, automatic retries run after 1, 5 and 15 minutes, then return to the configured schedule. The other policies wait for the next scheduled sync or pause until an operator intervenes. The local scheduler checks due work every 15 seconds while the service runs.
4. For an immediate recovery choose **人工补偿**, enter a reason and confirm. This re-reads the complete source under the saved mapping and filters, including a paused feed. A failed attempt leaves the old data blocked. A successful identical read keeps the original batch ID. New data becomes visible only after the complete batch validates.
5. With no affected cases the alert closes on recovery. Otherwise, the alert stays open until all linked cases pass review. A change to an existing signed record can also trigger review even when transport succeeded.

**演练** is available only on healthy demo feeds. It sends a one-time query that cannot match a demo company. This exercises the reader, failure policy and alert path. It temporarily blocks verification for that feed. The drill leaves the source settings and upstream records unchanged.

## Recheck and recalculate

In the linked Zhimai instance, select an entry point and up to 25 signed cases. Review the target steps and click **批量重验与重算**. Explain the reason before confirming. The review uses the approved file bytes and stored extraction, the currently valid issuer batch, the signed workflow revision, live position grants and the original published rule version. A change to the approved evidence or rule context can block a case. Cases awaiting approval must complete their original workflow first.

| Haohu example | Feed | Recalculation scope |
| --- | --- | --- |
| O04 return tracking | Local HTTP API | R10 gross profit, R12 operating contribution |
| O09 refund settlement | PostgreSQL demo table | R02 refund reversal check, R10 gross profit, R12 operating contribution |
| R12 cost allocation | Feishu Base protocol simulator | R12 operating contribution |

Each case runs in a database savepoint. Successful reviews remain recorded when a different case is blocked. Resolve its upstream problem and use **仅待处理** to rerun only unresolved cases. **重验记录** shows the reason and outcomes of each attempt. The workbench records a separate reconciliation. It never repeats a payment, submits a second delivery or rewrites the original signed result.

## Integration notes

The [operations API](../src/operations.ts) uses local session credentials. All routes are POST requests under `/api/ops/` with `?space=haohu`. Send same-origin JSON requests from the workbench. By default an alert stays in the workbench. To route new alerts to the designated handler or send Feishu, email or Webhook messages, configure [notifications and tickets](dispatch.md). Demo feeds use loopback recipients only.

| Route | Input | Result |
| --- | --- | --- |
| `overview` | Optional `feed`, `window` (60 or 1440), `filter`, `before`, `alert` | Sources, timeline, incidents and one page of logs |
| `badge` | Empty object | Unresolved incident count |
| `detail` | `alert` | Affected cases, alert revision and previous review results |
| `ack` | `alert`, `rev` | Acknowledges the selected revision |
| `compensate` | `alert`, `rev`, `reason` | Attempts a full recovery with an audit note |
| `drill` | `feed`, `reason` | Exercises a demo failure |
| `replay` | `alert`, `rev`, `batch`, `ids`, `requestKey`, `reason` | Reconciles unique affected run IDs against the current batch |

The request key is a UUID. Reusing an identical request returns its stored result. Reusing a key with different inputs is rejected. Read back the alert after each action. A changed revision, batch or case selection requires a fresh review.

Run `pnpm test:ops` and `pnpm test:ops:ui` to test the standalone service. The additional `test:ops:cases`, `test:ops:verify` and `test:ops:pilot` commands require the separate, synthetic Haohu integration with R6 and its local fixture history. The pilot deliberately interrupts demo verification for the duration of a retry cycle.
