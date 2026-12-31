# Enterprise runtime

[Simplified Chinese](runtime.zh-CN.md) · [Implementation tasks](autonomy.md) · [Rollouts](rollouts.md) · [Partner modules](market.md)

## See what ran

![The enterprise runtime dashboard with worker capacity, recent calls and service targets](v0.38/runtime-en.png)

*Captured directly from the English dashboard in v0.38.0 using synthetic tasks and local worker threads.*

In **Workflows → Operations → Enterprise runtime**, open a recent trace or choose **View trace** on an implementation task. The first page of the overview refreshes every eight seconds while visible. Opening a trace pauses automatic refresh. The timeline groups retries by trace ID and shows individual attempts, wait times, module calls, model usage and failed stages. A Zhimai case uses its run ID across pauses, approvals, rule calls and recomputation batches. A reconciliation step carries the digest of the selected signed receipts. Studio measures its own calls and receipt checks. External runtimes can have additional internal work.

The 24-hour window uses start times. A sample is a finished background planning or approved execution attempt. Success is completed attempts divided by completed, failed and lost attempts. Questions and cancellations are excluded. P95 uses the discrete 95th percentile, with queue delay measured at pickup and execution time measured at completion. A recovered job can include one lost attempt and one successful attempt. A model failure followed by successful local planning still appears as a failed call. A dash indicates that no samples are available. Capacity describes eligible workers across the pool. All occupancy, traces, costs and decisions are scoped to the authenticated issuer and workspace.

## Set a service policy

1. An owner opens **Service levels**, enters limits, targets or prices, checks the diff and selects **Submit for review**.
2. A different authorized reviewer opens **Workflows → Operations → Enterprise runtime → Service levels** and approves or returns the change with a reason. The approval checks the current access version, author, actor and revision. The previous policy stays active during review.
3. Inspect the next task. Reducing capacity lets running tasks finish. The default allows 2 concurrent and 40 queued tasks per tenant, with the existing 20 unfinished tasks per author limit. Excess queue admission returns HTTP 429. Defaults for success, wait and execution are 99%, 60 s and 180 s. These are monitoring targets. No financial penalty or traffic change is automatic.

Prices are optional internal estimates. The model rate in CNY per million reported tokens equals integer microyuan per token. The module rate in CNY per ten thousand calls is multiplied by 100 for microyuan per invocation. A total of 1,000 tokens at ¥3 per million and four modules at ¥1.25 per ten thousand costs ¥0.0035. The rate revision is fixed at the beginning of each request or task attempt. A refused partner admission has no billable invocation. A dispatched failed call can still incur cost. Missing usage and unset rates are counted separately. The rolling 24-hour spending threshold is an alert in **Enterprise runtime**. Check provider invoices for actual charges and provider-specific discounts.

## Run workers

Upgrade the API, UI and workers together. Back up PostgreSQL and the existing verification key, drain earlier consumers, then apply [migration 035](../db/035-runtime.sql) through startup. Keep one Studio web process for legacy services. Use dedicated workers to scale the durable implementation queue. The local launcher provisions a separate development database. For worker commands supply the **same** dedicated `DATABASE_URL` as the running service through your deployment secret store.

Every worker needs the same release, workspace access settings, original 32-byte `.local/verification.key`, trusted catalogs, connector bindings and approved provider configuration. Mount secrets read-only on dedicated workers. Never place those files in a sandbox image. If the worker has a separate filesystem, provision the existing key before starting it. Local demo identities do not substitute for cloud delegation.

```sh
# Single machine, automatic slot sizing inside the web process
STUDIO_TASK_SLOTS=3 pnpm start

# To use independent consumers, start the web service with STUDIO_TASK_SLOTS=0 instead.
# Run either command below from a separately provisioned service environment.
STUDIO_TASK_SLOTS=2 pnpm runtime:worker
STUDIO_TASK_SLOTS=2 STUDIO_MAX_WORKERS=4 STUDIO_SCALE_DOWN_SECONDS=30 pnpm runtime:fleet
```

- `STUDIO_WORKER_SPACE` optionally restricts a consumer to one space. Use explicit scopes on all consumers for dedicated pools. An unscoped worker may serve any tenant whose delegation and issuer it can validate. One workspace cannot borrow another's approval or queue limit. Workers are trusted services with database access.
- PostgreSQL serializes reservations on a workspace and issuer row. It skips locked or saturated lanes, favors the least recently served lane and picks the earliest queued task. It rechecks capacity under the lock. The scheduler polls once a second, grows to 1–16 slots per process, then releases slots after five idle polls.
- The optional supervisor adds one local process per poll up to the configured ceiling (1–16). It caps demand by tenant parallelism and uses a cooldown before draining surplus processes. It restarts failed children with backoff. Size database connections for up to eight per process plus the web service and supervisor. This scales Node processes on provisioned hosts. Machine provisioning and database failover belong to the deployment environment.
- A worker renews its 45 s lease every 10 s. Worker capacity disappears after 15 s without a heartbeat. SIGTERM drains in-flight tasks. After a crash another worker can claim expired work. A stale lease cannot commit a checkpoint or final state. Uploaded material resumes from verified checkpoints, and live workspace inputs are checked again. A lost external reply can require another remote call. Use idempotent workers and check the original business receipt before repeating any external effect.
- If no worker is online, check database access, trusted bindings, the deployment key and the configured space. For a failed task, restore authorization or the failed dependency, then select **Resume from checkpoint**. A human takeover or cancellation fences the prior lease. Integration sessions, scheduled inspections, legacy Studio jobs and business cases keep their existing authorization and recovery paths.

## Container execution

Build the reviewed counter image with a Docker daemon dedicated to this workload. The build context contains the bundled counter, its dependency license and a Dockerfile pinned to the Node 24 base image. You can also run `pnpm runtime:bundle` to create the same context in `dist/sandbox`. The release zip contains the context for a local build.

```sh
export STUDIO_REQUIRE_CONTAINER=1
STUDIO_SANDBOX_IMAGE="$(node scripts/sandbox.mjs)"
export STUDIO_SANDBOX_IMAGE
pnpm test:container
```

Pass both settings to the web process and every worker. Use an immutable local image ID or preloaded repository digest. Docker never pulls on dispatch. For a non-default local Docker context pass `DOCKER_CONFIG` and `DOCKER_CONTEXT` explicitly to the launcher. When required, a missing, mutable or unavailable image blocks execution. Workers preflight the locally installed image before registering; the runtime status reports unavailable engine/image, and every dispatch rechecks the pinned image without pulling or falling back. A successful inspection is not a substitute for the live Docker security/resource-limit tests. Without either setting local development uses memory-limited worker threads for installed counters.

Only the platform counter reads the validated graph and metric declarations on stdin. The container has no business credentials, mounts or network. It runs as UID/GID 65532 with a read-only root, dropped capabilities, no privilege escalation, 0.5 CPU, 192 MiB, 32 processes and a bounded response. A timeout triggers removal. The trusted host process controls the Docker daemon. Keep daemon access away from partner and user code. The partner manifest cannot supply image names, scripts, CLI flags or addresses. Separately deployed HTTP workers still require isolation and limits at their own hosts. Built-in trusted functions run inside Studio.

## API and verification

`POST /api/runtime?space=<workspace>` uses the same session and role checks as the workbench. The status action accepts an optional UUID `trace` and numeric `offset`. Responses contain up to twelve recent traces and up to 500 steps for a requested trace. Other tenants' trace IDs return 404. Traced interactive responses include `X-Studio-Trace-Id`. Background jobs expose `trace_id` in their scoped status. Telemetry stores fixed labels, durations, IDs, numeric counters, sanitized error classes and evidence hashes. It excludes prompts, documents, record values, raw provider errors and access tokens. The 24-hour display window does not delete history. Set a storage retention and backup policy for the database.

Run `pnpm check` and `pnpm build`. Run `pnpm test:runtime`, `pnpm test:autonomy:ui` and `pnpm test:rollout` sequentially. Runtime tests terminate a process after claiming work and advance the lease deadline in the isolated test database. They verify two independent workers, scale-out and scale-in, cross-workspace denial, reviewer separation, missing model usage and price revision history. The container suite additionally inspects the live container while waiting for stdin.

With the [isolated synthetic pilot](rollouts.md#upgrade-and-verify) prepared, run `pnpm test:runtime:cases`, `pnpm test:runtime:receipts`, then `pnpm test:runtime:pilot`. Use `STUDIO_MARKET_AI=1` on the last command only with an authorized provider. These scripts create synthetic cases, use simulated separate roles and modify reviewed fixture versions. Run them only on the dedicated lab. A new `STUDIO_ROLLOUT_ROUND` creates a separate evaluation against the same verified receipts.
