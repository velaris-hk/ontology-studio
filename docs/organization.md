# Assign a reviewer, handler and escalation role

[简体中文](组织与权限.md) · [Open the workbench](http://127.0.0.1:39850/#organization) · [Ticket routing](dispatch.md) · [Project map](architecture.md)

A return can enter through a native workflow or an Agent. In this example both need a human in after-sales to approve the evidence. The native ticket goes to fulfillment. The Agent ticket goes to finance. Both decisions can be configured from the workbench.

![The four assignments in the standalone example](v0.12/organization.png)

## Configure a scenario

1. Sign in locally as **建模管理员** and open **组织与权限**. In standalone mode, select **载入示例组织** to try the editor. With the Haohu connector, select **从智脉同步**. Check the upstream reporting tree, members and position bindings. Stop if the organization is unexpected.
2. In **组织与岗位**, add a department, select a position under **全部岗位**, and give it a department and a display name. Choose its duties. Receiving an escalation and transferring a ticket each require handling rights. Local grouping leaves the upstream reporting tree intact.
3. In **用户权限**, select a member to inspect status, host grants and permissions. Uncheck a role to restrict the member locally. Human approvals in the current adapter use the local board account. Other directory members can be organized and restricted, but this adapter does not authenticate them as separate people.
4. In **场景职责**, select O04 and **两个入口**. Choose the three roles in the first row below. Switch to **Agent** and change the handler and escalation role. Repeat for O09 and R12. Check **职责预览**, enter a publication note and select **发布方案**. An entry override takes precedence. **恢复默认** removes the selected override when you publish.
5. In [Notifications and tickets](dispatch.md), enable a policy for the source, choose channels and set the first escalation deadline. Assigning an escalation role does not create a timer. For a local test, use a demo channel. An external channel test sends a real message.

| Step | Entry | Human evidence review | Initial handler | First escalation |
| --- | --- | --- | --- | --- |
| O04 return tracking | Both | After-sales | Fulfillment | Finance |
| O04 return tracking | Agent override | After-sales | Finance | Operations |
| O09 refund settlement | Both | Finance | After-sales | Operations |
| R12 cost allocation | Both | Operations | Fulfillment | Finance |

Here **Finance** is the local label 结算与成本复核 for `finance`. The other role keys are `care`, `logistics` and `ops`. A host position needs an active identity. A native handler also needs an active user grant. An Agent handler needs a unique binding to a registered Agent. Review choices are limited by the [step definitions](../examples/recovery.ts). Agents cannot approve evidence. The original workflow retains its own execution roles.

## Determine which assignment applies

- **New case**. The run keeps the current organization and rules versions. The matching reviewer replaces only the reviewer in a supplement plan. An unmatched step keeps the rule default. A replay checks the original plan and signed receipt.
- **New incident**. The notification policy decides whether a ticket exists. A matching assignment sets its handler and first escalation role at creation. The policy controls delivery, deadlines, severity and later tiers. A new ticket for an older case can show a newer organization version. A standalone ticket without a linked host case uses the local policy.
- **Existing work**. Publication preserves previous assignments. Current host authorization and local duties still apply at each action. If an escalation role loses access, the ticket stays with its current handler, shows the reason and retries after one minute. To change active mappings and remove access, reassign affected routes in the same draft. Check outstanding assignments first. Republishing cannot move an already assigned case.

## Operate the directory

In **同步与版本**, keep manual sync or select 15, 60, 360 or 1440 minutes. The server must be running. The [adapter](../integrations/zhimai/directory.ts) reads the reporting tree, members and governance records. It retains stable references, names, status and permission labels. Scoped permissions are marked as scoped. It never writes local choices to Zhimai.

A failed sync retains the last snapshot and logs the error. Live checks can still block actions. After a plan has been published, newly discovered positions start disabled. Check affected mappings after a removal. If a publish reports a stale revision, reload, sync again and reapply edits. To return to an earlier assignment, publish a new version with the desired values. Version history records the author, time, directory revision and reason.

## Verify a change

Use `pnpm test:org` and `pnpm test:org:ui` for standalone validation. The UI test exercises four views across five widths. Use `pnpm test:dispatch` to check ticket behavior. Run database tests sequentially.

The commands below are for an **idle, isolated Haohu fixture** with the separately provisioned host, workflow catalog, test credentials, synthetic evidence, R6 feed plans and demo sinks. They change local versions and cases, simulate failures, and restore demo feeds. The public checkout excludes host data. The local identity switcher is a development tool. Production needs authenticated subjects, a tenant-specific connector and real role grants.

| Command | Check |
| --- | --- |
| `pnpm test:org:configure` | Sync, publish the four assignments and reject an outdated draft. |
| `pnpm test:org:cases` | Run three single-step cases and a chained case for each entry. |
| `pnpm test:org:verify` | Check original receipts, review positions, Agent jobs and recalculations. |
| `pnpm test:org:pilot` | Simulate three feed failures, validate six ticket histories and recheck affected cases against signed results. |
| `pnpm test:org:access` | With all tickets closed, publish a local revocation and restore the prior plan. Verify that an existing session lost access. |
