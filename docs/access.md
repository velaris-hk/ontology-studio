# Configure identity and data access

[简体中文](身份与数据权限.md) · [Open the workbench](http://127.0.0.1:39850/#access) · [Assign business duties](organization.md) · [Project map](architecture.md)

**Can an operator run a refund on two orders without opening the original vouchers?** Open **身份与数据权限 → 自动配置** as the administrator. Enter the following sentence in a fresh standalone demo.

> 让业务经办只能查看订单 D1007-L2 和 D1010-L1，只能走原生工作流，不允许下载凭证。

Select **生成权限草案** or press Ctrl/Command + Enter. Compare the entries, actions, orders and number of affected members. A profile change applies to **every member with that profile**. You can inspect and edit the same draft in the other tabs. Check the publication note and choose **发布访问策略** once. If the version has changed, reload and review the new proposal.

![A local preview compares the current policy with a proposed order limit, native workflow access and an idle timeout](v0.13/access.png)

## Three ways to propose a change

1. **Local instructions** run in Studio with no model or network dependency. The Chinese grammar accepts one request per line and common combinations like the example above. Use the exact names displayed in the editor. An unknown instruction, ambiguous member, unsupported permission, duplicate change or missing order blocks the proposal.
2. **An Agent** can submit one batch of commands through a ten-minute invitation. The workbench validates it and shows the same preview. Agents do not receive an administrator cookie, an order list or a publish capability.
3. **Optional model translation** converts free text to the same bounded commands. The adapter is disabled by default. If configured, select **用 AI 理解自由描述** to opt in per request. Every proposal still needs review. A failed model request never applies a partial change.

| Goal | Example local instruction |
| --- | --- |
| Give the demo observer a visitor profile | `授予 演练观察员 业务访客` |
| Remove a profile from one member | `撤销 演练观察员 业务访客` |
| Hide a menu or restrict an action | `业务访客隐藏 本体模型` or `业务经办禁止 提交补证` |
| Reopen an allowed action or menu | `业务经办允许 查看凭证原件` or `业务访客显示 对象图谱` |
| Select orders and entry points | `业务经办只看 D1007-L2、D1010-L1`, `业务经办仅用 Agent` or `业务经办仅用 双入口` |
| Remove an order filter | `业务经办可看全部订单` |
| Change login and inactivity settings | `手动确认登录`, `自动登录` or `空闲30分钟后退出` |

## Connect an Agent

In **自动配置**, select **邀请 Agent → 复制邀请**. Keep the panel open. Give the invitation only to a trusted local tool. Send a single POST to `/v1/access/plans` on this loopback instance with a JSON content type and the temporary bearer token. Keep the token out of source, logs, URLs and command history.

```json
{
  "commands": [
    "业务经办禁止 查看凭证原件",
    "业务经办仅用 原生工作流",
    "空闲30分钟后退出"
  ]
}
```

HTTP 202 acknowledges receipt only. Reuse returns 403. The inbox is bound to the issuing session, workspace and version. Cancel in the panel or issue a new invitation to invalidate the previous one. Sessions and invitations are in memory. Restarting the service clears them. Input is limited to 20 commands. There is no command for administrator changes, connectors or arbitrary code.

The authenticated editor can also POST `{"previous": 1, "commands": ["业务经办禁止 提交补证"]}` to `/api/access/plan?space=haohu` using the current version from `/api/access/overview`. Supply `text` instead of `commands` for local instructions. The result includes the proposed policy, before/after values and affected member count. Only the administrator can publish through `/api/access/publish`, which rechecks the policy, directory, order codes and previous version. Publication records the author and reason. The Agent bearer token cannot use these endpoints.

The access editor and the [AI configuration center](ai-center.md#choose-a-provider) share the same server-side provider. Set `STUDIO_AI_PROVIDER=gemini` for Google, or `STUDIO_AI_PROVIDER=anthropic` for a compatible endpoint.

To enable an [Anthropic Messages](https://platform.claude.com/docs/en/api/messages/create) compatible translator, set `STUDIO_ACCESS_AI=1`, `ANTHROPIC_BASE_URL` (an HTTPS base before `/v1/messages`), `ANTHROPIC_MODEL` and either `ANTHROPIC_AUTH_TOKEN` or `ANTHROPIC_API_KEY` in the Studio launcher environment. Restart Studio. Only the typed request and public command vocabulary are submitted to this provider. Use synthetic identifiers and omit customer details, personal names and secrets. Never include these settings in an invitation. The built-in tests use a simulated model response.

## Enforce an organization boundary

| View | What to check |
| --- | --- |
| 登录与组织 | Verify the account, source and workspace. Use automatic sign-in or require confirmation. Idle limits are 15, 30, 60, 240 or 480 minutes. Background polling does not renew an idle session. A new workspace starts with its creator alone. |
| 成员映射 | Match active members to profiles. Host role grants and active positions bound the available choices. The current administrator must retain recovery access. Remove every mapping for a member to deny access to this organization. |
| 菜单与操作 | Select permitted menus and operations within each profile. A hidden menu disables the operations that depend solely on it. Disabled entry points also disable their launch actions. |
| 数据范围 | Use all or selected order lines and one or both entry points. Restrictions limit menus to graph, cases and tickets. Graph data follows the selected objects, edges, facts and associated sources. Cases and vouchers must match both filters. A ticket with out-of-scope cases in its entry is hidden as a whole. |
| 访问记录 | Review recent versions, author, reason, login, profile switches and denied operations. Check the host and local business duties if a permitted menu still refuses an action. |

These workspaces are logically isolated within a Studio installation and a pinned host organization. They have independent data and policy versions. The Haohu workflow connector is only bound to the Haohu workspace. Applications and workflow workers use separate scoped credentials.

**Sign-in boundary.** Standalone uses a demo directory. The isolated Haohu host uses one trusted local account and simulated role switching. A compatible private authenticated host on the same loopback hostname can reuse its session cookie. The [session adapter](../integrations/zhimai/session.ts) checks the pinned host revision and account through `/api/auth/get-session`, then checks current membership. It forwards only the matching host session cookie. The login page cannot nominate an account or host. Authenticated members retain one audit identity across profiles. Studio sign-out ends the Studio session. Sign out separately at the host to end its session.

For cloud tenants, the [delegation guide](communications.md) covers trusted gateway headers, company-bound credentials, expiration, consent and revocation. Signing out leaves a separately granted worker credential active until expiration or revocation.

A real deployment needs an explicitly provisioned organization binding, directory read access and a supported workflow connector. The bundled workflow runner is limited to the trusted local Haohu fixture. The authenticated multi-user checks use a test host. Production employee SSO, cross-domain identity federation and live merchant operations have not been verified. Keep the demo server on loopback.

## Reproduce the checks

Run `pnpm test:iam` and `pnpm test:iam:ui` sequentially with the [local prerequisites](../README.md). Browser checks include a proposal, explicit approval, conflicting versions, identity switching, order restrictions, organization creation, sign-out and five viewport widths.

On an **idle, dedicated** [Haohu fixture](organization.md) with the published organization assignments, R6 verification feeds, synthetic orders, evidence tools and loopback sinks, run these commands in order. They modify local policy versions and cases.

```sh
pnpm test:iam:configure
pnpm test:iam:cases
pnpm test:iam:verify
pnpm test:iam:pilot
pnpm test:iam:verify
```

The operator can launch both entries on four orders. O04 checks the carrier, O09 the refund receipt and R12 the allocation. Each entry also exercises a chain of all three. The operator submits evidence, the assigned human role reviews, and incident recovery compares approved receipts against their original case authors. A replay records the administrator who requested it. It never issues a second refund.
