# Query and change a live configuration in Velaris Studio

[简体中文](本体工作室.md) · [Open 本体工作室](http://127.0.0.1:39850/#center) · [Provider setup](ai-center.md#choose-a-provider) · [Navigation](workspace.md)

Start in the intended workspace as a modeling administrator. The Chinese interface calls this page **本体工作室**. The three labeled points on the Haohu diagram fill the input. Select **发送**, or press **⌘ Enter** / **Ctrl Enter**, to ask. With the provider disabled, common keywords still search local settings. A provider is required for drafting.

## Try the Haohu example

Use a connected exercise workspace with published routes and comparable case snapshots. These numbers belong to the example.

1. Ask “查询退货物流、退款到账和成本分摊的双入口审核岗位、同步频率和未分摊上限。” Expand a row for formulae, mappings, sources and routing. The server builds the answer from workspace records. A query creates no proposal.
2. Follow up with “把退货物流的同步间隔改为 5 分钟，退款到账改为 15 分钟，同时调整未分摊上限。” Answer the question about the missing amount with “12 元”. Check each current and proposed value. An ambiguous feed needs a unique name.
3. Choose **模拟验证**. Inspect the test totals and expand **历史影响回放**. A change in the number of evidence requests does not imply that a refund was paid. The transaction rolls back simulated business writes. The draft, report and audit entry remain available.
4. Choose **提交审核**. An independent reviewer opens the proposal in the same workspace, checks the differences and records an approval or return reason. Only the author can choose **发布整套配置** after approval. Revisions and dependency changes can invalidate a proposal. Refresh the facts and regenerate the proposal if prompted.

## Coverage

| Area | Read in Studio | Propose in conversation |
| --- | --- | --- |
| Model and graph | Objects, properties, links and their endpoints | Rename existing objects, properties and links while keeping identifiers. [Creation](ai-center.md) also supports additional objects, links and optional properties. |
| Decisions | Expressions, workflow entries, mapped fields and evidence requirements | Edit independent expressions and custom samples. Change supported recovery routes, entries, reviewer, evidence template name, existing feed, recalculation targets and R12 threshold. |
| Verification and operations | Feed type, interval, failure policy, alerts and ticket routing | Change an existing feed's interval or failure action. Adjust a bound feed's ticket severity, handler, reminders and first escalation. |
| People and access | Routing assignments, login policy, menus, actions and order scope | Change existing reviewer, handler and escalation assignments. Use [supported access commands](access.md) to revise scoped privileges. |
| Work and records | Personal proposal queue, case and material counts, modeling batches, recent audit events and integration status | Read-only. Use the authorized operational tool for a case decision, a sync job or a delivery. |

**Boundaries.** The connected recovery adapter covers O04, O09 and R12. External connections, credentials and outbound channel setup stay in their dedicated tools. Keep personal data and secrets out of prompts. The configured provider can receive conversation text, proposed edits, schema labels, rule names, roles, route settings and feed timing. Actual query rows, raw evidence, case history and connection secrets stay local. [Uploaded materials](implementation.md) have a separate disclosure and review path.

## Contract and verification

Use session-scoped POST requests to `/api/center/{action}?space=…`. `converse` accepts `text` and optionally the last query's `previous: {question, stamp}`. It returns a transient `reading` or a plan ID and stage. Fetch the selected plan with `overview`. Send its current `id` and `revision` on each follow-up and action. The sequence is `preview → submit → review → publish`. The server checks the author, role, current versions and report before committing. `simulate` remains available for legacy plans. The model has no execution endpoint.

Run `pnpm test:center`, `pnpm test:center:ui` and `pnpm test:workspace:ui` with [local prerequisites](../AGENTS.md). The versioned integration exercise requires the isolated R9 fixture with the three routes, 48 signed synthetic snapshots, 1 and 10 minute feed intervals, a ¥10 cap and an authorized provider. `pnpm test:dialogue:pilot` uses two fixture identities to publish the example. `pnpm test:dialogue:cases` creates synthetic cases. `pnpm test:dialogue:verify` checks the saved receipts. These scripts require the separate Zhimai lab. Keep `.local/studio17-*` private.
