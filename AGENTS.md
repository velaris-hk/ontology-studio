# Working on Ontology Studio

Read [the project map](docs/architecture.md) first. The English [README](README.md) and [Chinese introduction](README.zh-CN.md) cover installation. Operators use [sync operations](docs/operations.md) and [notifications](docs/dispatch.md).

## Choose the smallest useful check

Run from the repository root with Node 24+, pnpm 9.15.4, Python 3.10+ and PostgreSQL 16 command line tools. The local runner needs a regular user account.

| Change | Start reading | Run |
| --- | --- | --- |
| [Goals and continuous monitoring](docs/objectives.md) | `src/objective*.ts`, `web/objectives.tsx`, `web/objective-tasks.tsx`, `db/027-objectives.sql` | `pnpm test:enterprise`, `pnpm test:enterprise:ui`, `pnpm test:iam`, `pnpm test:org`, `pnpm test:center:ui`. The optional `test:goals:*` sequence changes two synthetic workspaces, including approvals, new cases and a graph evidence release. |
| [Enterprise optimization](docs/optimization.md) | `src/optimization.ts`, `src/experiment-planner.ts`, `src/workspace.ts`, `web/optimization.tsx`, `db/026-optimization.sql` | `pnpm test:enterprise`, `pnpm test:enterprise:ui`, `pnpm test:iam` and `pnpm test:workspace:ui`. The optional `test:optimize:*` steps require the completed synthetic trial lab. They create cases, call the configured model and simulate independent approvals. |
| [Controlled knowledge trials](docs/knowledge-trials.md) | `src/knowledge-trials.ts`, `src/trial-evaluation.ts`, `src/knowledge-runs.ts`, `web/knowledge-trial.tsx`, `db/025-knowledge-trials.sql` | `pnpm test:enterprise`, `pnpm test:enterprise:ui` and `pnpm test:iam`. The opt-in `test:trial:*` sequence changes two dedicated workspaces and runs synthetic native and Agent cases. |
| [Knowledge change impact](docs/knowledge-impact.md) | `src/knowledge-impact.ts`, `src/knowledge-governance.ts`, `web/knowledge-impact.tsx`, `db/024-knowledge-impact.sql` | `pnpm test:enterprise` and `pnpm test:enterprise:ui`. The opt-in `test:impact:*` sequence includes synthetic case writes and approvals in two local workspaces. |
| [Knowledge governance](docs/knowledge-governance.md) | `src/knowledge-analytics.ts`, `src/knowledge-governance.ts`, `web/governance.tsx`, `db/023-governance.sql` | `pnpm test:enterprise` and `pnpm test:enterprise:ui`. Use the optional two-round verification only in the isolated synthetic lab. |
| [Enterprise knowledge](docs/enterprise-knowledge.md) | `src/knowledge*.ts`, `src/run-validity.ts`, `web/knowledge.tsx`, `db/022-knowledge.sql` | `pnpm test:enterprise`, `pnpm test:enterprise:ui`, `pnpm test:iam:ui` and `pnpm test:workspace:ui`. The optional knowledge pilot changes only dedicated synthetic targets. |
| [Enterprise AI workspace](docs/enterprise-workspace.md) | `examples/workspace.ts`, `src/workspace*.ts`, `web/workspace.tsx`, `db/021-workspace.sql` | `pnpm test:enterprise`, `pnpm test:enterprise:ui`, `pnpm test:iam:ui`, `pnpm test:workspace:ui`. The optional pilot creates a persistent synthetic workspace. |
| [Chinese Founder](docs/founder.md) | `src/founder.ts`, `integrations/engines/founder.ts`, `web/founder.tsx`, `scripts/founder-zh.mjs` | `pnpm test:foundry`, `pnpm test:center`, `pnpm test:iam` and `pnpm test:orchestration`. Use the optional live checks only on dedicated synthetic targets. |
| [Helix workbench](docs/foundry-workbench.md) | `src/foundry-*.ts`, `integrations/engines/workbench.ts`, `web/foundry.tsx` | `pnpm test:foundry`, `pnpm test:engines` and `pnpm test:center`. Use the live verification only on explicitly isolated targets. |
| [Delegation and notifications](docs/communications.md) | `db/019-job-communications.sql`, `integrations/zhimai/delegation.ts`, `src/job-grants.ts`, `src/job-outbox.ts`, `src/job-feishu.ts`, `src/job-settings.ts`, `web/job-settings.tsx` | `pnpm test:communications`, `pnpm test:communications:ui`, `pnpm test:jobs`, `pnpm test:iam` and `pnpm test:dispatch`. Keep the R13 to R14 exercise isolated. |
| [Background work](docs/jobs.md) | `db/018-studio-jobs.sql`, `src/studio-jobs.ts`, `src/studio-worker.ts`, `src/config-center.ts`, `web/jobs.tsx` | `pnpm test:jobs`, `pnpm test:jobs:ui`, `pnpm test:iam:ui` and `pnpm test:orchestration`. The R12 to R13 exercise uses the separate Haohu pilot. |
| [AI orchestration](docs/orchestration.md) | `src/orchestration.ts`, `integrations/engines/plan.ts`, `integrations/engines/plan-graph.ts`, `web/orchestration.tsx` | `pnpm test:orchestration`, `pnpm test:engines`, `pnpm test:modeling:components`, `pnpm test:center` and `pnpm test:implementation`. The live sequence uses an isolated R11 lab and two test profiles. |
| [Workspace and task routing](docs/workspace.md) | `web/navigation.tsx`, `web/main.tsx`, `web/page-list.tsx`, `src/permissions.ts` | `pnpm test:workspace:ui`, `pnpm test:center` and the affected page suites |
| [Policy intake and history](docs/implementation.md) | `src/implementation.ts`, `integrations/modeling/implementation.py`, `src/history-replay.ts`, `web/implementation.tsx` | `pnpm test:implementation` and `pnpm test:implementation:ui` after installing readers |
| [Business insights](docs/insights.md) | `src/insight-metrics.ts`, `src/insights.ts`, `web/insights.tsx` and the plan lifecycle in `src/config-center.ts` | `pnpm test:insights`, `pnpm test:center`. Use the integration scripts only on the R10 exercise described in the guide. |
| [Velaris Studio](docs/studio.md) | `src/studio-contract.ts`, `src/studio-language.ts`, `src/studio-catalog.ts`, `src/studio-edits.ts`, `web/studio.tsx` | `pnpm test:center`, `pnpm test:workspace:ui` and `pnpm test:center:ui` |
| [Proposal compiler](docs/ai-center.md) | `src/config-center.ts`, `src/config-language.ts`, `src/config-runtime.ts`, `web/config-center.tsx` | `pnpm test:center`, `pnpm test:center:ui` after `pnpm proofs:setup` |
| [Modeling components](docs/modeling-components.md) | `integrations/modeling/`, `src/modeling.ts`, `web/modeling.tsx` | `pnpm test:modeling:components` and `pnpm test:modeling` after installing the local readers. |
| Object, relation or approval | `src/catalog.ts`, `src/modeling.ts`, `src/proposals.ts` | `pnpm test` |
| Rule, simulation, role or Agent | `src/rulebook.ts`, `src/routing.ts`, `src/runs.ts`, `integrations/zhimai/runtime.ts` | `pnpm test` |
| Evidence and verification | `src/supplements.ts`, `src/proof-store.ts`, `src/policy-engine.ts` | `pnpm test:policy`, `pnpm test:vouchers` with local recognition dependencies |
| Verification connection | `src/feeds.ts`, `src/feed-adapters.ts`, `src/feed-schema.ts` | `pnpm test:feeds`, `pnpm test:feeds:ui` |
| Recovery and replay | `src/feed-events.ts`, `src/operations.ts`, `src/feed-replay.ts` | `pnpm test:ops`, `pnpm test:ops:ui` |
| Session, scope or automatic access plan | [Access guide](docs/access.md), `integrations/zhimai/session.ts`, `src/access.ts`, `src/access-plan.ts`, `src/permissions.ts` | `pnpm test:iam`, `pnpm test:iam:ui` |
| Directory, role, user or assignment | [Operator guide](docs/organization.md), `integrations/zhimai/directory.ts`, `examples/organization.ts`, `src/organization.ts`, `src/org-access.ts` | `pnpm test:org`, `pnpm test:org:ui` |
| Ticket, timer or notification | `examples/dispatch.ts`, `src/dispatch.ts`, `src/tickets.ts`, `src/notify.ts` | `pnpm test:dispatch`, `pnpm test:dispatch:ui` |

Run `pnpm check` and `pnpm build` for TypeScript and UI changes. Run database suites sequentially. They use `studio_test` and retain fixtures between runs. Browser tests use Chrome and accept `CHROME_BIN`. The workbench speaks Simplified Chinese. Follow [DESIGN.md](DESIGN.md), preserve keyboard access and test narrow screens.

## Local boundaries

- Use synthetic materials for discovery tests. Keep historical cells out of model input and compare the archive and imported samples separately. The [implementation pilot](docs/implementation.md#reproduce-the-checks) can call a provider and publish in the isolated fixture.
- Use the [guided pilot](docs/workspace.md#check-the-integration) only after the isolated implementation pilot. It changes the synthetic ceiling, requires separate test roles and can call the configured provider.
- The center tests use a simulated provider or no provider. The separate `test:center:pilot` command can call a configured model and publish in the isolated Haohu fixture. Verify the [pilot prerequisites](docs/ai-center.md#haohu-pilot) before running it.
- `pnpm start` starts the standalone service. `pnpm local` provisions a separate Zhimai integration and needs the external host and catalog. The `:cases` and `:pilot` scripts change synthetic cases and can temporarily interrupt demo feeds. Use only with that fixture and no other active case work.
- `test:iam:configure` publishes two local demo policy versions. Use the [isolated sequence](docs/access.md#reproduce-the-checks). Keep Agent invitations single-use and model credentials outside the repository. Test a denied direct request as well as the visible UI.
- `test:org:configure` and `test:org:access` publish real local configuration versions in the isolated Haohu fixture. Never run them on a shared tenant. See the [sequence and prerequisites](docs/organization.md). Scope overrides select a role. Only the current host grant and local duty together authorize action.
- Edit sources in `src/`, `web/`, `integrations/` or `examples/`. Rebuild `dist/`. For a schema change add a numbered SQL file under `db/` and register it in `src/db.ts`. Installed migrations are tracked by name.
- Keep new routes scoped by space and actor. Check role grants at execution, conditional updates by revision and idempotency on retry. Keep approvals, signed receipts and original case versions intact.
- Use demo channels for tests. An external channel test can send a real message. Do not print or commit `.local/`, credentials, uploaded proofs, role IDs, signed runs, screenshots of private data or build output. Keep public examples synthetic.
- Report what actually ran. Distinguish standalone, both Zhimai entries, loopback protocol acceptance and external delivery. Record any unavailable dependency.
