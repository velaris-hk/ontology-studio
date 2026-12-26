# Continuous operations and controlled rollout

[简体中文操作说明](#简体中文操作说明) · [Workflow editor](compositions.md) · [Background jobs](autonomy.md) · [Partner development](market.md)

## Inspect a published workflow

1. Open [the workbench](http://127.0.0.1:39850/#center) as the workspace owner. In **智能编排 → 实施运营 → 运行优化**, select a published edition. Run it once to provide baseline observations for the optimizer.
2. Open **持续巡检与灰度实验**. Leave the comparison box clear to monitor only the existing edition. Set the inspection interval, warning ceiling and maximum sum of node durations.
3. A different reviewer opens **能力编排 → 实施运营** and checks the version, nodes, scope and protection conditions. Approving the request schedules the first check. Use **持续运营** to inspect results or request an extra check.
4. An owner with a signed-in Zhimai identity needs an active [delegation](communications.md). Keep the server and PostgreSQL running. A local demo may use separate simulated profiles. A real account cannot approve its own proposal by changing roles.

Checks support a live authorized workspace or a pinned package. Supplied files, document extraction and independent remote calls require interactive consent and cannot be scheduled here. An inspection recomputes the eligible graph read-only. This includes checking signed case receipts when the workflow contains Zhimai nodes. It does not reissue refunds, run new cases or repeat customer actions.

## Evaluate and adopt an improvement

The existing optimizer can suggest a missing relationship check, a warning gate or a reviewed installed upgrade. If enabled, a model chooses among bounded options from anonymized statistics. Rules, sampling and admission checks are evaluated on the server.

| Phase | Evidence and action |
| --- | --- |
| Trial | Select **试跑并申请灰度**. A successful trial creates a sealed candidate. The original stays published. The normal publish route cannot approve this candidate. |
| Initial review | Inspect the trial, the planned share, minimum requests per arm and automatic rollback conditions. An approved experiment replaces any baseline watch. |
| Canary | Start at 10%, 25% or 50%. The server assigns each accepted **run** once under the workspace lock. For 25%, every fourth request goes to the candidate. The client cannot pick an arm by setting a request ID. Replays with the same ID and payload never allocate a second sample. |
| Expand | Below 50%, request an increase to 50%. Each arm needs the configured number of normal requests in this phase, no incidents and a recent successful probe. An independent reviewer decides again. |
| Promote | At 50% the same gate applies before full release. The previous version remains available as a rollback target. |
| Full observation | All new requests use the candidate. Both editions are still probed. The owner requests an end to protection after meeting the sample floor again. A reviewer confirms. |
| Recovery | Request a reviewed rollback during the experiment. A failed candidate, warning excess, excessive duration or abandoned candidate execution triggers the fallback authorized in the initial decision. Recovery retains the history and original version numbers. |

**Reading the results.** The view separates scheduled probes from normal requests and reports counts, successful runs, mean milliseconds, warnings and anomalies. Each stage has a fresh eligibility count. A warning gate does not add a second copy of its input warnings. Small samples, changing live inputs and periodic traffic can bias the comparison. The thresholds are operational guardrails. They do not establish a causal business improvement. A controlled request is one Studio workflow run, which may read both native and Agent receipts.

**Recovery boundaries.** An inspection holds a 90-second database lease. The original serves during initial warm-up. An expired lease can be reclaimed. A stale decision or a changed version cannot commit. A changed policy, revoked delegation or failed dependency check stops unattended execution. A blocked experiment requires review before restoring the previous binding. A revoked module stays unavailable even if a workflow points back to it. A rollback changes the active workflow version. It cannot undo a call already sent or modify the external system's records. The service checks for abandoned 10-minute runs on access and during inspection.

## Govern partner modules

In **能力市场 → 开发者中心 → 运行治理**, choose a module version. Review affected workflows and dependencies, change input sources and limits, then submit the change. A different reviewer compares the proposed values and approves or returns the exact request. A changed dependency set requires a new submission.

| Setting | Default for a trusted version | Scope |
| --- | --- | --- |
| Input sources | Uploads, package data, workspace schema and synthetic service probes enabled | Existing installation, access and external consent checks still apply |
| Concurrent requests | 2 | Per workspace, identity issuer and immutable module digest |
| Throughput | 60 requests per rolling minute | Accepted calls include failures. Rejected attempts are shown separately |
| Time | 12,000 ms | Remote fetch deadline or local worker timeout |
| Payload | 3,000,000 bytes | Each request and response |
| Version status | Enabled | Pause is reversible. Retirement is permanent in this workspace |

For [container execution](runtime.md#container-execution) configure an immutable image on every executor and the web service. With the local development defaults, a declarative metric module runs Studio's fixed counters on a copied input in a fresh Node worker thread with an empty environment and capped JS heap. Only data declarations are accepted. The host never imports publisher-supplied executable code. An independent service runs outside Studio at an operator-bound address. Studio limits requests and validates replies. The operator must isolate the external process and set its CPU, memory, network and storage limits at the deployment layer. Node worker limits alone are not an OS security boundary.

Admission reserves capacity in PostgreSQL before releasing the workspace lock. Completion checks the reservation, current authorization, module binding and policy revision again. An expired reservation cannot accept a result. Pausing or retiring a release removes it from the active inventory and can invalidate dependent installations. Displayed call counters cover the previous minute. The execution ledger contains counts, policy revisions, source categories and status metadata. Plan storage and retention for audit and sample tables before production rollout.

## Upgrade and verify

Deploy the matching server, web bundle and module sources together. Normal startup applies [migration 034](../db/034-governance.sql). Avoid running older API instances during the switch because they cannot enforce the new controls. Preserve existing database backups and local key material. New watches and experiments require explicit approval.

Run `pnpm check` and `pnpm build`. Run `pnpm test:rollout`, `pnpm test:autonomy`, `pnpm test:market`, `pnpm test:flows` and `pnpm test:autonomy:ui` sequentially against the synthetic test environment. The browser exercise creates an empty company, installs two versions, runs the canary with separate identities, rolls back, and verifies a policy change against a second tenant.

For the optional isolated [Zhimai pilot](platform.md#verification), verify that no other test is using the host. Run `pnpm test:rollout:cases`, `pnpm test:rollout:receipts` and `pnpm test:rollout:pilot` in order. The first step creates six synthetic cases. The last step simulates approvals in two workspaces. Set `STUDIO_MARKET_AI=1` to require the configured model. By default, re-running the pilot checks the saved result. A distinct `STUDIO_ROLLOUT_ROUND` creates a new experiment over the existing receipts.

## 简体中文操作说明

1. 用工作区所有者身份打开「智能编排 → 实施运营 → 运行优化」，选择已发布的编排。先运行一次，获取优化依据。
2. 展开「持续巡检与灰度实验」。只巡检时取消勾选对照试用。申请灰度时选择新版比例、每组最低运行次数、巡检间隔、告警和耗时上限。
3. 另一位审核人进入「能力编排 → 实施运营」，核对试跑与自动回滚条件。批准后，后台开始巡检。首次巡检前由原版服务。
4. 在「持续运营」分别查看正常运行和巡检。达到样本要求后，可申请扩大至 50%、全量发布、结束保护或回滚。各阶段分别审核。新版执行失败或超出已授权的保护条件时自动回滚。
5. 在「能力市场 → 开发者中心 → 运行治理」选择模块版本，调整输入范围、并发、频率、超时和字节上限。独立审核通过后生效。暂停可恢复，退役后当前工作区不能重新启用同一版本。

灰度分配的是工作室编排请求。回读原生工作流和 Agent 的凭证不会重新发起业务操作。巡检不计入正常样本。单次演练只能验证机制，不能证明收益。独立服务的 CPU、内存和网络隔离需要部署方另行配置。
