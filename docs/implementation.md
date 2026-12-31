# Turn a policy and a workbook into a reviewed change

[简体中文](AI自主实施.md) · [Provider setup](ai-center.md) · [Code map](architecture.md) · [Open the center](http://127.0.0.1:39850/#center)

An administrator can ask one question across return tracking, refund settlement and cost allocation. What would change if the allocation limit went from ¥10 to ¥12? Studio reads the evidence, matches fields, proposes routes and compares the decisions before an independent reviewer approves publication.

![Synthetic Haohu proposal with a local comparison of archived cases and imported history](v0.15/implementation.png)

[Workspace navigation](workspace.md) covers the current home page and task inbox.

When the [optional orchestrator](orchestration.md) is connected, the owner sees automatic validation after generating a proposal. The manual simulation step below applies to a workspace without that binding.

## Try the example

1. Follow [local setup](../README.md#try-it-locally). Install the document readers with `pnpm modeling:setup` and the platform-specific local proof reader with `pnpm proofs:setup`. Start as the modeling administrator. The standalone installation can inspect the documents offline. The workflow example needs the separate Zhimai fixture described below.
2. Open **本体工作室 → 载入皓湖示例**. Alternatively, choose **上传资料** and select [the policy](../examples/implementation/returns.md) and [the workbook](../examples/implementation/returns.xlsx) together. Open **更多选项** and choose **仅读取目录** to start from the current catalog alone. Check the history limit before reading. The default is 48 completed cases and the maximum is 200.
3. Open **实施依据**. Verify what will be sent, including the policy lines and rule rows. Check matching fields and the workflow revision. Each scenario shows one connection summary. Select the scenario to see its sources or use **查找连接** to search by name, column or node. Bound sources appear first. Each page contains up to five results. Unresolved headers stay visibly unmapped. A standalone installation without a registered flow can still generate unbound modeling proposals using its own materials.
4. With an authorized [model](ai-center.md#choose-a-provider) enabled, choose **生成实施方案**. Answer any questions. Review the rules and roles in the summary. Expand **配置明细** for entries, mappings and recalculation targets. Choose **修改需求** to revise a draft. **模拟验证** runs the local rule, mapping, evidence and permissions checks. It also compares history for the requested recovery routes. Simulation rolls back its writes. Inspect the report, then choose **提交审核**.
5. A different reviewer opens either sample group under **历史影响回放** for **逐单对照**, filters changed or skipped rows, checks scope and records a reason for approval or return. Only the author can then select **发布整套配置**. Publication recomputes the report in a transaction. A changed history window, expired connection, changed configuration or mismatched report prevents publication. Reload the inputs and review a new simulation. Existing cases keep their original versions.

## Prepare your materials

| Input | How Studio uses it |
| --- | --- |
| Markdown, plain text, Word or text PDF | Locates clauses by file and line, paragraph or page. Run OCR separately for scans. |
| XLSX, XLS, CSV or TSV | Reads visible headers and infers a sample type. CSV and TSV use the filename without its extension as the sheet name. XLSX formulas use cached values only. |
| `实施规则`, `业务规则`, `字段字典` or `rules` | Includes values only for the [supported headers](../integrations/modeling/implementation.py). See the workbook for exact labels. The template names business scenarios without node codes. |
| `历史订单`, `历史回放` or `history` | Parses mapped values for local comparison. Use `入口` or `entry` with `原生工作流` or `Agent`. Use an explicit `（元）` suffix for yuan. Unmarked money fields and `（分）` use integer fen. Missing, duplicate or invalid required values can block simulation. |
| Other sheets | Shares the shape only. Row values stay out of the model request. |

Upload up to six files totaling 8 MB, 16 sheets, 48 columns per sheet, 180 clauses totaling 12,000 characters and 300 imported history rows. Keep history on its own named sheet. A document or a rule cell is policy text and can reach the provider. Remove customer data, credentials and unnecessary text before upload.

The owner-only discovery endpoint reads the currently enabled Zhimai definition for the registered version. It checks the live revision and step count against the installed workflow catalog. Node names and roles come from that catalog. Allowed field sets come from the adapter. Only enabled, healthy verification connections with a fresh batch contribute mapped columns. Studio uses their approved projection without scanning other tables, sending database credentials or fetching arbitrary row data. Ambiguous labels are excluded from automatic matching. Only the three routes below have executable recovery adapters.

| Business event | Check and evidence | Review role | Recalculate |
| --- | --- | --- | --- |
| O04 · Return shipment | Match the parcel against the carrier API | Customer service | Gross profit and operating contribution |
| O09 · Refund settlement | Compare actual and approved amounts against a PostgreSQL receipt | Finance | Refund adjustment, gross profit and operating contribution |
| R12 · Cost allocation | Check the unallocated amount and readiness against a Feishu sheet | Operations | Operating contribution |

## Read the comparison

The archive uses recorded requests for evidence on the nodes that actually ran. Studio re-evaluates those nodes on the case's original bound facts with the proposed rules. Unavailable evidence, incompatible types and paths outside the proposal are counted separately. The imported table compares the current and proposed rules on the same inputs. An invalid imported row blocks submission. At least one comparable case is required for a recovery proposal. These are decision counts. The comparison neither issues a refund nor modifies a ledger.

In the synthetic pilot, the original 48 cases spanned multiple rule versions. Of those cases, 24 used the native workflow and 24 used Agent. Four cases lost a cost allocation evidence request. Total requests went from 76 to 72. In the separate eight-row workbook, requests went from 16 to 12. The samples may overlap. Never add the two estimates. A later run uses the latest cases and can produce different numbers.

## Privacy and integration

The center uses session-scoped POSTs under `/api/center/` with the workspace query parameter. `discover` accepts `{demo:true,limit:48}`, `{files:[{name,data}],limit:48}` with base64 data, or just the limit. Pass the returned ID as `discovery` in `describe` with the request text. Subsequent calls use the proposal ID and revision. See the [lifecycle](../src/config-center.ts) and [migration](../db/016-implementation.sql).

Local parsing removes temporary uploads. The workspace database retains the input snapshot, file digests and mapped history facts for reproducibility. Protect this database and its backups. The reviewer sees the proposal, sources and decision differences. History cells, signed evidence, connection credentials and login sessions stay out of model requests. Generation sends the conversation, metadata, selected policy text, rule rows, headers and authorized projections. External provider terms and charges apply. Keep the provider off for local inspection only.

## Reproduce the checks

Run `pnpm test:implementation` and `pnpm test:implementation:ui` sequentially after installing the readers. These checks use a test database and a controlled provider or no provider. For the separate integrated pilot, start from the [reviewed Haohu configuration](ai-center.md#haohu-pilot) with the three demo feeds, the four-order scope, a ¥10 baseline and accepted cases for both entries. Use the isolated local identities and a configured model. Only on this idle fixture run the following commands in order.

```sh
pnpm test:implementation:pilot
pnpm test:implementation:cases
pnpm test:implementation:verify
```

The pilot can call the provider and publishes using two test identities. The cases command exercises each route and the three-route sequence per entry. The verifier reads recorded decisions, evidence, role grants, recalculation targets and Agent job results. Retain `.local/implementation-*` with its own database for resumption. The public repository contains synthetic inputs. The host, keys, private journals and customer data are excluded.
