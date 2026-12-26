# Capability catalog and visual editor

The workspace owner can compose an ontology check, publish its definition with a second person and reuse it with new inputs. A composition describes a directed acyclic graph. Its publication enables explicit runs in one workspace. Changing production records, granting access to a host or approving an individual business case remain separate operations.

## First run

1. Open **能力编排** in the [workspace](http://127.0.0.1:39850/#center) or [material modeling](http://127.0.0.1:39850/#modeling). Choose **行业包体检** in the header. Select the source node and a package. The check template includes synthetic samples by default. Uncheck **包含示例数据** for a schema-only run.
2. Select **关联覆盖检查** in the library to add a branch. Select **规则试算** and add **告警阈值** to insert a stop condition on its output. Click an output port and then a target to wire nodes. Remove a link in the inspector. Arrow keys move a focused node. **整理** restores an automatic layout. On small screens open the library icon and tap the zoom percentage to fit the diagram.
3. Choose **保存编排** and **试跑**. Select a node to inspect counts and warnings. Any failed step stops execution. A failed retrial supersedes an earlier successful trial. A warning alone allows review unless a threshold blocks the branch.
4. **提交审核** freezes the graph and trial ID. A different principal opens the pending version, checks the trace, chooses **审核编排** and adds a reason before approving or returning it. For local exercises only, use the simulated reviewer. Configure a separate reviewer before starting on SSO.
5. Select **运行编排** on the published version. For an empty workspace, a successful **生成初始化预览** hands the actual blueprint to the [installation review](platform.md#start-a-workspace). It needs one graph, quality and impact checks. Review the proposed data there. The composition approval alone cannot install records.

## Scope of each source

| Source | Branches and outputs |
| --- | --- |
| **需求与资料** | Provide a description or documents per run. Optionally place **联合语义提取** before semantic modeling to enrich types, properties and relationships with the local Ontology Anything and NVIDIA adapters. Candidate rules are counted. Publishing executable rules still uses the rule review. |
| **行业方案包** | Choose an operator-approved package. Verify schema, relations, sample checks and impact, including sample records only when selected. |
| **已发布本体** | Inspect the released model, authorized counts and relationship coverage. Check knowledge usage, adoption and deviations. Replay the current rule tests. Check source health where enabled. **Helix 已发布图谱** checks the approved load and violations against Helix. |
| **智脉双入口核验** | Use the released model as the source. Read approved supplements for the current company and rules. Take the latest accepted case for each scenario, supplement node and entry. Separate other graph loads and check matching pairs for valid evidence, final acceptance, complete recalculation targets, identical recalculation steps and matching contribution. |

The two entry nodes share one database read. The trace carries a digest of sorted run IDs for each side so the isolated pilot can match its six original receipts. Use the host workflow and Agent to open cases and approve evidence. The diagram cannot sign a callback or authorize an Agent. A solution installation grants no host access.

Branches run in dependency order on demand. The editor shows the last attempt and the trial used for review. Traces retain counts, timing, warnings and failure location. They omit document bodies, raw record values, token names and transport addresses. Material is submitted again for each new execution. Initial installation previews persist the proposed graph, which can include uploaded record values. The optional model switch sends the typed request. A separately deployed worker receives its typed input, potentially including rows. Check scope before confirming that transfer. Only the six worker stages support independent deployment in this release. Privileged host adapters run inside Studio.

## Distribute a template

Run `pnpm flow:export` to generate five JSON templates under `dist/flows/`. Import one JSON file through **导入模板**. Export your own with **导出模板**. Check the title and chosen aliases before sharing. Files contain declarations only. No business attachments, URL, credential, tenant, receipt or approval fields are accepted.

The public [format](../modules/flow.ts) is `studio.flow/1`. Each node has a unique ID, a capability alias and nonnegative integer coordinates. Package nodes require `pack` and `samples`. A gate requires an integer `limit` from 0 to 200. Each edge uses `from` and `to`. The service accepts 3–24 nodes, at most 40 edges, one source and one final report. Share output ports between branches. Only gates can repeat. A comparison requires one receipt of each type.

For partners, distribute the [industry package](platform.md#install-or-distribute-a-package) separately from the graph. Operators register approved [workers](platform.md#compose-and-deploy-workers) with workspace grants and token environment references. The editor presents aliases and versions from this inventory. Import validates availability in the destination. Save to bind the currently installed versions there, then trial and review again.

## Implementation and checks

- [Catalog and planner](../src/capabilities.ts) validate all ports, dependencies, parameters and available grants. [Runtime](../src/flow-runtime.ts) reuses model, knowledge, rule, receipt and worker contracts. A released workspace sends only schema to a remote quality or impact stage.
- [Commands](../src/compositions.ts) under `POST /api/compositions` use the existing Studio session and workspace selection. Owner commands include `validate`, `save`, `simulate`, `submit`, `withdraw`, `run` and `stage`. Reviewers can read and decide. The [migration](../db/029-compositions.sql) records versions and execution claims.
- Saves compare the base version under a workspace lock. The seal covers graph, author, policy, tenant, package digest and relevant bindings. Saving a revision keeps the last approved version usable until replacement. Service, policy or model drift requires a fresh draft and trial.
- Use one new request UUID per execution. Replays of the same input reuse the claim. A different input with the same key is rejected. The server rechecks access before external calls and before writing results. A claim older than ten minutes expires on the next access. Start a new run after resolving a failed service call.
- Run `pnpm check`, `pnpm build`, `pnpm test:flows` and `pnpm test:flows:ui` sequentially. The engine integration case needs the local modeling environment. Use [the isolated pilot](platform.md#verification) only with the synthetic host, no active cases and the two prepared workspaces. Run `pnpm test:flows:cases`, `pnpm test:flows:receipts`, then `pnpm test:flows:pilot`. These tests change the local fixture and simulate separate actors.

## 简体中文操作说明

在工作台或「从资料建模」中打开「能力编排」。顶部可选行业包体检、资料建模与校验、在用本体巡检、智脉双入口核验。能力库会显示当前企业可用的节点及缺少的授权或服务。点击节点查看输入输出、核验数量和告警，点击右侧端口后再选目标节点即可连线。

保存后先试跑。修改配置会重新生成草稿，原发布版继续可用。提交后由另一位审核人检查试跑记录并确认发布。新企业可以将正式运行的图谱送到初始化预览，单独确认对象、关联和记录范围后再安装。编排只核对智脉已经完成的业务回执。遇到缺项、重算不完整或金额不一致会停止。

合作伙伴可以分别交付方案包、独立服务和编排模板。企业管理员在服务端登记服务地址与授权范围。接收方导入模板后按本企业已有能力重新绑定、试跑和审核。导出前请检查标题和别名是否适合分享。
