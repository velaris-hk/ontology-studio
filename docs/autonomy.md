# Background implementation, operations and partner testing

[简体中文操作说明](#简体中文操作说明) · [AI planning](market.md) · [Visual workflows](compositions.md) · [Partner publishing](market.md#publish-a-partner-release)

## Leave a task running

1. Open [the workbench](http://127.0.0.1:39850/#center) as the workspace owner. Choose **智能编排**, describe a goal, attach supporting material and select **后台自主实施**. The direct trial remains available for work you prefer to complete in the foreground.
2. Check the model and service disclosures. **提交后台任务** returns a task identifier. You can leave the page once accepted. The Studio server and database must be running for work to advance. Signed-in Zhimai owners need an active delegation in **后台任务 → 通知与授权**. No browser session cookie is stored in the task.
3. In **实施运营 → 实施任务**, follow completed nodes and the current state. A vague goal such as “请帮我建模”, conflicting alert limits or an ambiguous package request can prompt a clarification. Open **载入原要求** and edit the full instruction. The replacement starts a fresh plan using the original attachments. Existing approvals remain separate.
4. **人工接管** prevents the previous worker from committing another checkpoint or completing the draft. If a plan already exists, **转到画布手动编辑** ends background processing and hands the structure to the editor. Save and test it before submitting for review. The handoff clears temporary files. Supply new input if a manual run requires it.
5. **从断点继续** preserves the plan and eligible steps. **取消任务** discards pending work. Neither action can retract an external call already sent. An expired grant needs renewal. A changed permission policy requires a fresh task.
6. Open **查看编排** to inspect the trial and request an [independent review](compositions.md). A first installation requires its own review. A successful plan alone does not write business records.

### Recovery contract

The [worker](../src/flow-tasks.ts) processes one task at a time per server. PostgreSQL row locks and time-limited claims support multiple instances. A heartbeat renews a 45-second lease. A new worker can reclaim abandoned work. Task changes check workspace, issuer, actor, subject and revision. The worker resolves the owner again through the existing identity and delegation path. It checks authority and lease ownership before committing results.

The host encrypts the temporary input and checkpoint with the local secret store. Keep the existing local key private and available to all processes serving that database. A plan can reuse its verified prefix when its source is an upload or a pinned package. For a live workspace the plan is retained and live evidence is read again. Changes to a pin or model require replanning. Screens show counts and state. Only the original authorized actor can retrieve a paused instruction. Completion, cancellation or expiry clears temporary data. The worker expires unfinished plans at seven days. Separately requested [first-install candidates](market.md#recovery-and-retention) have a separate lifetime.

A worker can repeat an in-flight request if the process stops before its checkpoint commits. Implement stateless, retry-safe workers. A user-initiated retry of a failed approved run uses a fresh execution identifier. Ordinary recovery reuses the original identifier.

## Measure and improve a published workflow

For scheduled inspections and staged adoption, see [Controlled rollouts](rollouts.md). The direct path below publishes an approved improvement in one step.

**实施运营 → 运行优化** shows the most recent 30 completed or failed operational runs per published edition. Trials and staging are excluded. The latest 40 published workflows are available in the view. A module that never executed contributes no observations. Each row shows successes, attempted calls, mean elapsed milliseconds and warning totals. The overall warning count excludes gate echoes. The [measurement service](../src/flow-health.ts) updates the aggregate during run completion.

The [optimizer](../src/tuning.ts) checks current permissions, versions and dependencies. It can add a missing relationship coverage check, add a gate at an observed warning peak, or test an already installed successor of a pinned module or package. It never loosens an existing gate. Plans that depend on uploads or external workers require fresh input or consent through the editor. The optional model chooses among bounded proposals using anonymous numeric statistics and change categories. Local ordering is used when the model is disabled or unavailable.

**试跑并提交审核** tests one proposal with the current authorized workspace or pinned package. A failed trial leaves the published edition in place. A stale observation, policy or service binding prevents submission. A successful trial creates a pending revision and a waiting execution. A different reviewer inspects its rationale, sample counts and trace before approving or returning it. Approval publishes the exact revision and queues one execution under the original owner's authority. Withdrawal or rejection cancels that execution. The before-and-after view reports success counts, warnings per run and elapsed time. Treat small samples and changes to the input population as limitations. The view does not estimate causal or financial benefit.

## Partner developer center

A partner can test a signed manifest remotely with the standalone Node 24 tool after [publisher registration](market.md#operator-trust). The sandbox endpoint verifies the signature, tests the submitted data and returns a report without adding an artifact to the catalog. Only the separate publish command registers a version.

```sh
node dist/market-publish.mjs sandbox "$HOME/studio-example/module-signed.json" http://127.0.0.1:39850
node dist/market-publish.mjs publish "$HOME/studio-example/module-signed.json" http://127.0.0.1:39850
```

Inside an authorized workspace, open **能力市场 → 开发者中心**. An owner can paste or import an unsigned JSON release under **在线沙箱**. Start with either example. Keep private signing keys offline. The sandbox accepts declarative releases only. Code, connection addresses and credentials are outside the manifest schema.

| Item | Test input | Evidence |
| --- | --- | --- |
| Metric module | Fixed synthetic graph and empty graph | Metric counters, response contract and boundary handling |
| Industry package | The samples included in the declaration | Graph validity, coverage, bounded rule simulation, impact and warnings |
| Independent worker | A fixed synthetic protocol fixture after explicit consent in **版本认证** | Exact registered manifest, validated responses and two matching invocations |

A manifest-only preview does not call an independent service. Testing or submitting a service for certification sends the synthetic fixture twice per probe to the operator-bound endpoint. Sandbox results do not grant access to real data.

### Certify and upgrade

Select a registered version under **版本认证**. Compare its fields, relationships, checks, metrics, protocol and dependencies with the installed release. The report lists published workflows using the current version and installed dependents in this workspace. A data-transfer mode change, removed metric, incompatible field change or removed relationship blocks a normal upgrade. Added required fields deserve manual review. Installing a new package does not migrate an existing enterprise model.

Run **兼容性测试**, review the results and select **提交认证**. Studio repeats the test and matches its receipt. A second reviewer decides. The certificate is scoped to the workspace, identity issuer, policy, release digest, service binding and resolved dependencies. A change to the affected workflows before the decision requires a new test. Certification and installation are separate operations.

Set `STUDIO_REQUIRE_CERTIFICATE=1` on the server to require a valid certificate for a new installation or upgrade. Existing deployments retain the previous optional policy unless the operator enables this flag. Existing installation and workflow reviews remain mandatory. Trust revocation disables the affected release. A certificate is an internal workspace decision, not an external security audit or a guarantee of business correctness.

## Verification

Run `pnpm check` and `pnpm build`. Run the following database and browser checks one at a time against the isolated test environment.

```sh
pnpm test:autonomy
pnpm test:autonomy:ui
pnpm test:market
pnpm test:market:ui
pnpm test:flows
pnpm test:flows:ui
```

The autonomy UI test uses mandatory certification, creates an empty enterprise, resolves conflicting instructions, leaves the page, reviews a candidate, upgrades a module, initializes from the approved graph and verifies an optimization after publication. The database suite interrupts a real loopback call chain, fences stale workers, tests takeover and checks cross-tenant denial.

The optional [Zhimai pilot](platform.md#verification) needs a prepared synthetic host, two dedicated workspaces and no active case work. Run `pnpm test:autonomy:cases`, `pnpm test:autonomy:receipts`, then `pnpm test:autonomy:pilot`. The scripts create six synthetic cases and simulate reviews. Set `STUDIO_MARKET_AI=1` for the UI test or pilot to require a configured Gemini model. The pilot checks exact receipt identifiers, twelve recalculations, Helix and active rules, manufacturing isolation and approved follow-up runs. Do not run it against a production workspace.

## 简体中文操作说明

- **后台实施**　在「智能编排」勾选「后台自主实施」，提交后可以离开页面。打开「实施运营」查看进度。遇到追问时载入原要求，补充完整说明后继续。修改需求会重新规划，并保留原附件。
- **接管与恢复**　人工接管后可从断点继续，或把已有编排交给画布手动编辑。恢复表格和方案包任务时复用已完成节点。涉及实时本体或案件回执时重新读取。未完成任务的资料加密暂存，最多七天。
- **持续优化**　「运行优化」按发布版本统计最近 30 次实际运行。选择「试跑并提交审核」，由另一人核对样本量、改进原因和验证结果。批准后后台执行一次，对比新版和原版。退回、撤回或权限失效时不会自动执行。
- **开发者中心**　合作伙伴在本地签名后可通过命令行调用在线沙箱。企业所有者在「能力市场 → 开发者中心」导入清单，查看兼容性和升级影响。只有明确授权后，才会向登记的独立服务发送合成样本。认证与安装分别审核。
- **启用强制认证**　服务端设置 `STUDIO_REQUIRE_CERTIFICATE=1`。默认兼容旧版部署。认证范围限于当前工作区，其他企业须独立申请。
