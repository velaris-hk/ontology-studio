# A map of Ontology Studio

[English introduction](../README.md) · [Simplified Chinese](%E9%A1%B9%E7%9B%AE%E5%AF%BC%E8%AF%BB.md) · [Checks for contributors and AI assistants](../AGENTS.md)

[Semantic goals](semantic-goals.md) uses a [bilingual parser and measurements](../src/semantic-targets.ts), [independent approval](../src/semantic-goals.ts) and [scheduled snapshots](../src/semantic-goal-check.ts). The same worker can request a [local ranking](../integrations/modeling/semantic_plan.py) before replay. [Migration 041](../db/041-semantic-goals.sql) links goals to trials. The [goal panel](../web/semantic-goals.tsx) displays recaps alongside the existing queue.

[Semantic operations](semantic-operations.md) combines [authorized quality summaries](../src/semantic-health.ts), a [leased worker](../src/semantic-worker.ts) and the [review queue](../web/semantic-operations.tsx). The worker reuses replay and the trial service, with no authority to activate changes. [Outcome tracking](../src/semantic-outcomes.ts) links a single eligible observation to a case or relationship during its creation transaction. [Migration 040](../db/040-semantic-operations.sql) scopes schedules, check history and outcome references.

[Semantic optimization](semantic-optimization.md) reads [query signals](../src/semantic-signals.ts) and optional [local recommendations](../src/semantic-advice.ts). The [trial service](../src/semantic-tuning.ts) replays proposals, checks evidence and records independent decisions. The [query router](../src/semantic-experiment.ts) evaluates the assigned answer and the alternative under the same permissions. The [panel](../web/semantic-tuning.tsx) separates trial results from post-rollout monitoring. See [trial storage](../db/038-semantic-trials.sql) and [optional contributions](../db/039-semantic-feedback.sql).

[Term governance](term-governance.md) adds a private candidate batch and query observations in [migration 037](../db/037-term-learning.sql). The [reader](../integrations/modeling/terminology.py) and [discovery service](../src/term-discovery.ts) run outside the workspace lock. The [governance service](../src/term-learning.ts) and [replay logic](../src/term-impact.ts) reuse the live resolver. The [panel](../web/term-governance.tsx) routes approved changes through the existing glossary.

The [business glossary](terminology.md) connects the [resolver](../examples/semantics.ts) and [scoped catalog](../src/semantics.ts) to the existing conversation and [review panel](../web/terminology.tsx). [Migration 036](../db/036-terminology.sql) stores proposed and approved terms separately from records, rule programs and knowledge editions.

The [language switch](language.md) updates React views in place. The [catalog and rendering layer](../web/i18n/) run in the browser. API operations, stored identifiers and authorization do not depend on the interface language.

For [enterprise execution](runtime.md), the [scheduler](../src/scheduler.ts) reserves capacity per workspace and issuer. The [worker](../src/runtime-worker.ts) and optional [process supervisor](../src/runtime-fleet.ts) share the existing queue. [Spans and rates](../src/runtime-metrics.ts), [service policy](../src/runtime.ts) and the [runtime view](../web/runtime-desk.tsx) use [migration 035](../db/035-runtime.sql). The [container launcher](../modules/sandbox.ts) takes its image from operator configuration.

Start a new tenant through [the blank workspace](../web/launch.tsx). [Intake](../src/module-intake.ts) and [portable industry packages](../solutions/catalog.ts) feed the [module registry](../modules/registry.ts). The [review transaction](../src/modules.ts) checks the issuer, permission version and immutable proposal before writing through the catalog. [Migration 028](../db/028-modules.sql) tracks workspace selections and installations. [Deployment and tests](platform.md) explain the boundary between workers and the host adapter.

For a connected example, consider a question a refund reviewer might ask. **Which return record justified this refund, which rule used it and what happens if the record changes?** The graph describes the order and return. A published source supplies the facts. A versioned rule decides what to check. A case records which facts and approvals were used. If a verification feed fails, the operator can find and recheck the affected cases.

[Continuous operations](rollouts.md) separates scheduled observations, workflow traffic and reviewed decisions. The [inspection worker and review API](../src/governance.ts) share [allocation and rollback](../src/rollout.ts) with normal execution. [Partner limits](../src/partner-limits.ts) reserve capacity before calling a worker and verify policy on return. See [migration 034](../db/034-governance.sql).

[Background implementation](autonomy.md) reuses the planner under a [leased job](../src/flow-tasks.ts). The executor checkpoints version-pinned outputs, while live inputs are reread after recovery. [Runtime measurements](../src/flow-health.ts) and [tuning](../src/tuning.ts) feed the same review workflow. The [developer center](../src/developer.ts) and [compatibility checks](../src/compatibility.ts) separate partner testing from installation. See migrations [032](../db/032-operations.sql) and [033](../db/033-flow-health.sql).

The [orchestration assistant](market.md) passes an authorized inventory and an optional model proposal to the [planner](../src/flow-planner.ts). Its [trial and impact service](../src/autonomous.ts) uses the same executor and approval process as the editor. [Partner artifacts](../modules/market.ts) become usable through [workspace orders](../src/market.ts). Migrations [030](../db/030-market.sql) and [031](../db/031-flow-preview.sql) separate publisher releases, tenant installations and optional initialization candidates.

The [capability editor](compositions.md) loads authorized [adapters and worker registrations](../src/capabilities.ts). Its [portable graph](../modules/flow.ts) connects the [visual canvas](../web/flow-board.tsx) to the [runtime](../src/flow-runtime.ts). The [review service](../src/compositions.ts) owns release and run history in [migration 029](../db/029-compositions.sql). Only a reviewed installation can alter the workspace catalog.

## Locate a task

[Goals and continuous monitoring](objectives.md) use [typed metrics](../examples/objectives.ts), [authorized observations](../src/objective-sources.ts), [target evaluation](../src/objective-measures.ts) and a [leased worker](../src/objective-worker.ts). [Goal decisions and handoffs](../src/objectives.ts) reuse the workspace identity and published organization routes. [Migration 027](../db/027-objectives.sql) stores mandates, observations, reports and proposals. A [single view](../web/objectives.tsx) links to the existing trial and evidence reviews.

For the [optimization center](optimization.md), [signed outcomes](../src/knowledge-analytics.ts) feed [case totals and statistical comparisons](../src/optimization.ts). The [planner](../src/experiment-planner.ts) identifies repeated rework and declining contribution. The [workspace](../src/workspace.ts) rechecks access before saving a scoped tactic in [migration 026](../db/026-optimization.sql). The [dashboard](../web/optimization.tsx) reuses the review and trial controls below.

For [controlled knowledge trials](knowledge-trials.md), [revision review](../src/knowledge-governance.ts) confirms the forecast and rollout scope. The [case pin](../src/knowledge-runs.ts) uses [trial allocation and decisions](../src/knowledge-trials.ts) under the workspace lock. [Evaluation](../src/trial-evaluation.ts) checks both entries and the current phase. [Migration 025](../db/025-knowledge-trials.sql) stores approved launches, assignments and decisions. The [trial panel](../web/knowledge-trial.tsx) lives inside knowledge governance.

For [knowledge change impact](knowledge-impact.md), [case observations](../src/knowledge-analytics.ts) supply node and rule evidence to the [replay and outcome calculations](../src/knowledge-impact.ts). The [review transaction](../src/knowledge-governance.ts) validates the forecast stored by [migration 024](../db/024-knowledge-impact.sql). The [comparison](../web/knowledge-impact.tsx) shows the original estimate next to newer observations. The [workspace API](../src/workspace.ts) checks access and freshness on both sides of a model call.

For [knowledge governance](knowledge-governance.md), the [analytics module](../src/knowledge-analytics.ts) joins versioned references to feedback and business outcomes. [Revision checks](../src/knowledge-governance.ts) enforce scope, independent approval and a current evidence snapshot. [Migration 023](../db/023-governance.sql) preserves the wording of each approved edition. The [governance tab](../web/governance.tsx) keeps model advice separate from operator edits.

For [enterprise knowledge](enterprise-knowledge.md), [signals](../src/knowledge-signals.ts) derive suggestions from approved sources, accepted case pairs, published links and personal counters. [Knowledge governance](../src/knowledge.ts) validates each scope and decision. [Run references](../src/knowledge-runs.ts) pin reviewed guidance at case creation and recheck access at readback. The [migration](../db/022-knowledge.sql) keeps private patterns, shared articles and usage references separate.

For [record and relationship maintenance](enterprise-workspace.md), the [shared conversation](../web/workspace.tsx) calls `POST /api/workspace`. [Profile tools](../examples/workspace.ts) and [scoped data](../src/workspace-data.ts) bound the [answer](../src/workspace-query.ts). The [request handler](../src/workspace.ts) checks identity, policy, revision and impact again before publication. Only the final action adds a Studio link. The existing source review and Helix workflows keep their own records.

For an existing configuration, start with [Velaris Studio](studio.md). [Intent parsing](../src/studio-language.ts) returns a [validated operation](../src/studio-contract.ts). The [catalog](../src/studio-catalog.ts) reads scoped facts. [Proposed edits](../src/studio-edits.ts) reuse the current configuration and produce the differences for review. The same code runs during preview, submission and publication.

[Navigation](../web/navigation.tsx) groups existing menu keys and computes the first available page. [The shell](../web/main.tsx) handles deep links, identity changes and unsaved input. The inbox uses `POST /api/center/tasks` for scoped summaries and passes `selected` to `overview` to fetch a permitted plan outside the recent window. [Server grants](../src/permissions.ts) and [the plan lifecycle](../src/config-center.ts) enforce the workspace, author, stage and independent reviewer. See the [operator path](workspace.md).

## Trace an automatically routed proposal

[Studio](../web/config-center.tsx) submits a requirement and material references. [Queue storage](../src/studio-jobs.ts) records owner-scoped jobs, events and decisions in PostgreSQL. The [worker](../src/studio-worker.ts) renews a lease, resolves the original principal and runs one step. The [inbox](../web/jobs.tsx) listens for server events and fetches the authorized state. See [background execution](jobs.md) for recovery and review boundaries.

For [delegated work](communications.md), the [session adapter](../integrations/zhimai/session.ts) verifies a session or a trusted gateway assertion. [Host grants](../integrations/zhimai/delegation.ts) are company-bound and expire. [Local authorization](../src/job-grants.ts) binds each key to its original account and workspace. The [outbox](../src/job-outbox.ts) records opted-in events in the job transaction. [Feishu replies](../src/job-feishu.ts) re-enter the same decision handler as the inbox. [Notification settings](../web/job-settings.tsx) show personal subscriptions and delivery receipts. A reply can resume work. It cannot authorize a release.

[The server](../src/config-center.ts) locks the draft by organization, ID and revision. [The orchestrator](../src/orchestration.ts) selects tools based on validated intent and tracks a fingerprint and receipts in the plan body. [The semantic adapter](../integrations/engines/plan.ts) verifies NVIDIA exports before [the graph adapter](../integrations/engines/plan-graph.ts) sends a minimal projection to a separate Helix tenant. [Outcome checks](../src/orchestration-outcome.ts) pair signed runs after release. See [the verification guide](orchestration.md) for input, authorization and retry boundaries.

## Trace an engine request

[Chinese Founder](founder.md) starts in the [Studio composer](../web/founder.tsx). The [router](../src/founder.ts) checks the active grant and sends read-only graph questions to [native turns](../integrations/engines/founder.ts). Modeling opens the workbench with the stated goal. Configuration requests reuse the [proposal compiler](../src/config-center.ts), background jobs and review flow. Only conversation references and digests enter the receipt journal. Helix serves the answers.

The [Helix workbench](foundry-workbench.md) accepts explicit sources in an empty or existing Studio workspace. [Target grants](../src/foundry-targets.ts) restrict the issuer, space and remote resources. [Operations](../src/foundry-workbench.ts) retain checkpoints in engine receipts and recheck the graph before publishing. [New cases](../src/foundry-runtime.ts) verify and pin the approved release.

The optional [local lab](engines.md) starts in [the engine panel](../web/engines.tsx). It posts a versioned action to [the owner-only controller](../src/engines.ts) via `/api/center/engines`. [Projection](../integrations/engines/snapshot.ts) filters the signed cases. [Helix](../integrations/engines/foundry.ts) and [NVIDIA](../integrations/engines/nvidia.ts) own their respective services. [Verification](../integrations/engines/verify.ts) reads the selected load and checks amounts, provenance and graph edges. Business publication still runs through the existing approval path.

## Trace an insight

[The workspace](../web/insights.tsx) requests a local snapshot, then a model explanation when enabled. [The snapshot](../src/insights.ts) joins authorized historical traces, review events and signed amounts. [Deterministic checks](../src/insight-metrics.ts) choose candidate changes and compute their effects on the same sample. [Confirmation](../src/config-center.ts) takes an option key and snapshot fingerprint, recomputes both under the workspace lock and saves a simulated draft. Later decisions check the snapshot again. Read the [metric definitions and limits](insights.md) before interpreting an estimate.

## Trace a policy through replay

The [implementation panel](../web/implementation.tsx) reads the [bounded document parser](../integrations/modeling/implementation.py) through [discovery](../src/implementation.ts). The [workspace snapshot](../db/016-implementation.sql) separates model-visible metadata from local history. The [replay service](../src/history-replay.ts) uses the same rule evaluator as the workflow. It compares archived requests for evidence and imported cases independently. See the [input contract and example](implementation.md).

## Follow a configuration change

The [conversation](../web/config-center.tsx) sends one request to the [configuration center](../src/config-center.ts). The [provider adapter](../src/model-gateway.ts) returns either questions or a [typed proposal](../src/config-language.ts). The [compiler](../src/config-compiler.ts) resolves identifiers and constructs rule bindings. The [runtime](../src/config-runtime.ts) reuses the catalog, rule, voucher, feed and access services in one PostgreSQL transaction. A simulation rolls back its writes before saving the report. The [plan record](../db/015-ai-center.sql) binds the reviewed revision to its inputs. See [review, release and failure handling](ai-center.md).

## Follow the decision

```mermaid
flowchart TD
  A["Business documents and spreadsheets"] --> B["Model proposals and review"]
  B --> C["Published object types and relations"]
  C --> D["Facts with source and scope"]
  C --> E["Simulated and approved rules"]
  D --> F["Run with a pinned rule version"]
  E --> F
  F <--> G["Zhimai native workflow or Agent"]
  F --> H["Supplement, role review and verification"]
  I["Verification feed batch"] --> H
  H --> J["Approved continuation and recalculation"]
  I --> K["Sync failure or changed record"]
  K --> L["Alert and affected cases"]
  L --> M["Ticket by entry and handling role"]
  M --> N["Delivery queue and receipts"]
  L --> O["Recovery and comparison with signed receipts"]
  O --> P["Operator can close the ticket"]
```

| Business term | What owns the decision | Where to read |
| --- | --- | --- |
| Object, property, relation | A workspace model defines valid shapes. An object is one instance. | [Catalog](../src/catalog.ts), [core tables](../db/001-core.sql) |
| Proposed model | Extraction produces candidates. Publish reviewed changes before using them. | [Modeling](../src/modeling.ts), [proposal checks](../src/proposals.ts), [component checks](modeling-components.md) |
| Fact and evidence | A fact has source and access conditions. The evidence binding is scoped to the request. | [Bindings](../src/bindings.ts), [application access](../src/apps.ts) |
| Rule and trigger | Simulation, submission, review and publication produce a version. A binding maps a workflow step to inputs and actions. | [Rulebook](../src/rulebook.ts), [routing](../src/routing.ts), [evaluation](../src/apply-rules.ts) |
| Case and supplement | A run links to the host case. Missing evidence can pause the run. The assigned reviewer decides whether it can continue. | [Runs](../src/runs.ts), [supplements](../src/supplements.ts), [host adapter](../integrations/zhimai/) |
| Verification batch | A connector reads the issuer ledger. A verification policy compares receipt fields and the original case. | [Feed adapters](../src/feed-adapters.ts), [feeds](../src/feeds.ts), [verification](../src/policy-engine.ts) |
| Alert and impact | An alert tracks an unresolved feed incident. Each referenced run contributes one impact per alert. | [Incident collection](../src/feed-events.ts), [replay](../src/feed-replay.ts), [operations guide](operations.md) |
| Ticket and notification | A ticket records responsibility. Each selected event queues a separate delivery per channel. A receipt acknowledges delivery at the endpoint. | [Tickets](../src/tickets.ts), [sender](../src/notify.ts), [operator guide](dispatch.md) |

## Trace one example

1. Follow `O04` for carrier tracking, `O09` for refund settlement and `R12` for cost allocation in the [Haohu example](../examples/recovery.ts). These identifiers are workflow nodes. The case, feed and ticket each have their own identifiers.
2. In [runs.ts](../src/runs.ts), follow `processRun` to [the workflow adapter](../integrations/zhimai/flow.ts). The native entry checks board permissions. The Agent entry starts a role process. Both consult [the current roster](../integrations/zhimai/runtime.ts).
3. For a discrepancy, follow `submitSupplement` and `decideSupplement` in [supplements.ts](../src/supplements.ts). Compare the evidence policy to the original case and the selected feed. The source of a fact and the feed used to verify a receipt serve different purposes.
4. When the feed changes, `incident` collects dependencies from the submitted plan. `openTickets` reads the routing policy and stores its version on each ticket. `finishAlert` uses the recovery and impact records. `handle` also checks freshness, revision and ownership before closure.
5. For an accepted case, replay compares scoped results against the pinned version and host receipt. Only the original workflow can approve an outstanding case. A message receipt, ticket claim or recovered feed alone cannot authorize a refund.

## Trace an access decision

1. [Session verification](../integrations/zhimai/session.ts) reads the installed host and matches the account to a live directory member. [Workspace access](../src/access.ts) resolves membership, the selected profile and current policy on each request.
2. [Profile capabilities](../examples/access.ts) set the ceiling. [Server checks](../src/permissions.ts) filter data and authorize actions before the business handlers run. A member still needs the applicable duty and host grant.
3. [Automatic configuration](../src/access-plan.ts) compiles local instructions, model output or a single-use Agent submission to a proposed diff. The [editor](../web/access-assistant.tsx) previews it. Publishing revalidates the whole policy and locks its base version. [Migration 014](../db/014-access.sql) records versions and access events separately from operational duties.

See [Identity and data access](access.md) for sample commands, session boundaries and integration tests.

## Follow a role assignment

The [Zhimai adapter](../integrations/zhimai/directory.ts) projects reporting lines, membership and governance into a read-only directory. [Organization management](../src/organization.ts) stores a separate versioned plan, checked against the current directory revision. [Shared policy](../examples/organization.ts) resolves entry-specific assignments before shared ones. [Access checks](../src/org-access.ts) apply current restrictions to the original role at action time.

Trace `org_directory → org_versions → runs.org_version` for evidence or `incident_tickets.org_version` for incidents. The two versions can differ if a new plan was published between case creation and the later incident. For schema and examples, see [migration 013](../db/013-organization.sql) and the [operator guide](organization.md).

## Runtime and review boundaries

- The [local runner](../scripts/local.py) builds the React app, prepares local PostgreSQL and starts [the HTTP server](../src/server.ts) on loopback. [main.tsx](../web/main.tsx) owns navigation and selection of authorized profiles. The server checks authorization independently.
- The current connector targets a local Haohu fixture and its four provisioned roles. The workbench stores operational tickets. Zhimai provides role authorization, Agent execution and the original business case. A deployment with a different organization needs a compatible adapter and identity provider.
- [Database migrations](../src/db.ts) run in numerical order. [Operations](../db/011-operations.sql) and [dispatch](../db/012-dispatch.sql) have distinct records. Follow `proof_alerts → incident_tickets → ticket_events → notice_queue → notice_attempts`. Use `proof_impacts → proof_replays` for affected cases.
- Timers run inside the server. PostgreSQL stores deadlines, leases and attempt history. Stop the server and due work waits until it starts again. External messages can be repeated after an uncertain network result. Deduplicate by delivery ID.
- [Review findings](review.md) record the reliability fixes, remaining limits and tests for 0.11.0. For a first change, use the [task-to-test table](../AGENTS.md).
