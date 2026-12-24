# Notification and ticket routing

[简体中文](通知与工单.md) · [Open the workbench](http://127.0.0.1:39850/#dispatch) · [Recover a source](operations.md)

An **alert** records a feed problem. A **ticket** assigns responsibility for that alert to a handling role. A **notification** delivers a selected event to a channel. A single failed feed can produce two tickets if both native and Agent cases depend on it.

[Organization and permissions](organization.md) can replace the initial handler and the first escalation role for a connected workflow. The notification policy still supplies the event filters, deadlines, channels, severity and any further escalation stages. The example below uses the policy defaults.

## First run without external accounts

1. Start the [standalone workbench](../README.md). Under **验真数据源**, choose O04 and HTTP API. Keep **演练数据** selected. Preview, save and sync the connection.
2. Open **通知与工单 → 通知渠道**. Choose Feishu, email or Webhook, give the channel a name and leave **本机演练** checked. Save and select **发送测试**. Look for a local acceptance receipt in **投递日志**.
3. In **分派策略**, select the new feed and **全部入口**. Set a subject, select **同步失败**, a severity label, the logistics role and the demo channel. Select which events send messages. Choose the channel again for each escalation level.
4. For a short exercise, set the interval to 10 seconds, maximum reminders to 1, stop after claim and escalate after 20 seconds to operations. Publish. These short timings are for the demo only.
5. In **同步运维**, run **演练** on that feed. Leave the ticket unclaimed for 20 seconds and watch the timeline for a reminder and escalation. In standalone mode the administrator handles the local ticket. Enter a note and claim it.
6. Use **查看关联告警** to open the correct incident. Acknowledge it and use **人工补偿** if needed. With a connected host, recheck all impacted cases. Return to the ticket, enter the resolution and close it. Verify the delivery history.

![Cost allocation policy with a role, delivery channels, a reminder and a timed escalation](v0.11/policy.png)

## Match and timing rules

The most specific source wins, then the most specific entry, then the latest version. A disabled match or an excluded cause stops routing for that match. A policy for all sources with external destinations skips demo feeds. A local ticket is used for incidents without linked cases. Publishing a policy does not send past alerts. Existing tickets retain their original policy version.

Choose a severity label, handling role and up to eight channels at each level. A policy uses either local channels or external channels throughout. Reminders repeat every 10 seconds to seven days with a ticket-wide cap of 0–20. Zero disables reminders. Up to three escalation deadlines are measured from creation and must increase, with a maximum of 30 days. If both are due, escalation takes precedence. An escalation changes the level and returns the ticket to the new role for a fresh claim.

Choose whether claim or closure stops timers. Manual transfer keeps the current level and its channels, clears the claim and reuses the original escalation deadlines. Each action needs a note. The workbench checks the ticket revision and current assignment. Newer data leaves a stale draft blocked until the operator reloads. Pausing a channel leaves previously sent messages intact.

## Choose a destination

| Channel | Configuration | What counts as acceptance |
| --- | --- | --- |
| [Feishu custom bot](https://open.feishu.cn/document/client-docs/bot-v3/add-custom-bot?lang=zh-CN) | A group bot URL under `open.feishu.cn` and an optional signing key. Include any required bot keyword in the subject. | Successful HTTPS response and application code zero |
| [SMTP email](https://docs.python.org/3/library/smtplib.html) | TLS on port 465 or STARTTLS on 587, username, password, sender and up to ten recipients. Recipients can see each other. | All envelope recipients accepted before sending the message, followed by SMTP acceptance |
| Webhook | HTTPS endpoint on port 443, optional Bearer token. No redirects. | HTTP 2xx |

**External tests send real messages.** Only test destinations you control. Saving an external channel stores a sealed configuration. The UI never returns the URL, mailbox addresses or key. For rotation create a replacement, publish updated policies and pause the old channel when earlier tickets are accounted for. Back up the database and `.local/verification.key` privately. Private IPv4 destinations need the host and IP pair in `.local/verification-network.txt`.

Webhook JSON contains `id`, `event`, `ticket`, `subject`, `node`, `entry`, `handler`, `severity`, `count`, `at` and `message`. The `Idempotency-Key` header repeats the stable delivery ID. Free-form handling notes, raw evidence and order IDs are excluded. Keep subjects free of customer data. The email Message-ID is stable across attempts.

Inspect the most recent deliveries in **投递日志**. An unconfirmed attempt retries after one minute and then five minutes. Each cycle has at most three attempts. Re-enable a paused channel before manually retrying a failure. A timeout can hide an accepted delivery. Check the recipient log before resending. A transfer or closure suppresses further retries of obsolete reminders. A request already in flight may still arrive.

## Roles and pilot

- Administrators configure channels and policies, run recovery and initiate Agent actions. A local ticket can be handled by the administrator.
- Native tickets require the assigned Zhimai role. Choose the corresponding reviewer in the development identity picker. Agent actions require a live role process and a one-use grant. The four Haohu roles are logistics, after-sales, finance and operations.
- The document reviewer can inspect tickets. Visitors cannot access dispatch. Tickets live in Studio. The business case and original signed receipt stay in Zhimai.

The [browser scenario](../tests/dispatch.mjs) uses a local Feishu-compatible receiver for O04, SMTP for O09 and Webhook for R12. O04 escalates to operations. O09 transfers from after-sales to finance. R12 stays with finance. Run `pnpm test:dispatch` and `pnpm test:dispatch:ui` for local checks. The optional `test:dispatch:cases`, `test:dispatch:verify` and `test:dispatch:pilot` commands require the separately provisioned synthetic R6 environment and feed plans. The pilot creates demo records, briefly interrupts verification feeds and replays impacted cases. Keep it separate from real workflows.
