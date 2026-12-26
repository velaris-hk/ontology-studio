# Portable ontology modules and industry packages

A new standalone database opens an empty **studio** workspace. This path needs no Zhimai installation, model credentials, sample orders or remote graph. A workspace owns its module selection and one initial installation. The catalog continues to own all model releases, evidence and graph records.

## Start a workspace

1. Run `pnpm start` and open [the workbench](http://127.0.0.1:39850/#center). In a new standalone installation the two local profiles simulate distinct people. For subsequent workspaces the creator starts as owner only. In a local exercise, explicitly enable the simulated reviewer during creation. On SSO, grant a second person the review profile **before** preparing an installation.
2. Choose **描述需求**. Try `仪器包含编号、名称、工时，仪器属于实验室。` Upload the two tables below, or start with only a description. Select **生成预览**. The optional model switch sends only the typed request to the configured provider. A failed model request leaves the workspace untouched. Deselect the switch to use local Chinese patterns and table inference.
3. Check types, properties, edge direction, data visibility, source rows and simulation warnings. **提交审核** freezes this version. In the same workspace the reviewer opens **审核初始化**, enters a reason and selects **通过并发布** or **退回**. To change the draft the owner can withdraw and start again.
4. Inspect the published graph, evidence, model and audit log. Further changes use the regular model, import, rule and review tools. A nonempty draft or model blocks first installation. Create another workspace to compare packages.

`仪器.csv`

```csv
编号,名称,工时,实验室编号
I4,显微镜,36,L5
I6,光谱仪,24,L5
```

`实验室.csv`

```csv
编号,名称
L5,光学实验室
```

CSV file stems and visible Excel sheet names are type names. An ID column such as `编号`, `编码` or `ID` takes precedence over column one. The type prefix keeps identical IDs in different types separate. A field such as `实验室编号` references the matching laboratory ID. Duplicate IDs and missing referenced rows block preview. Numbers with leading zeros remain text. Mark identifiers as text in Excel. Integers and booleans are inferred. Decimal values remain text until explicitly modeled.

CSV, TSV, MD and TXT work with Node alone. For Excel and rich documents run [the local reader setup](modeling-components.md). Text supplies type, field and relationship hints. Table rows supply evidence. File limits are six inputs, 7 MB total, 16 tables, 48 columns, 200 data rows and 16,000 text characters. Imported rows use the business audience. Use the scoped source intake for confidential material. The review snapshot stores proposed rows, excerpts, the typed question and file digests in PostgreSQL. Apply the same retention controls as for evidence.

## Install or distribute a package

**安装方案包** lists model sizes and versions. The default installs structure only. Selecting synthetic records adds the data below and runs the package checks.

| Package | Model | Synthetic data | Preview checks |
| --- | --- | --- | --- |
| `haohu` | 11 types and 10 relationships | 73 records, 66 links, seven case definitions | Return tracking, settled amount and allocation confirmation |
| `changqing` | Three types and two relationships | Two devices, one workshop, one work order, three links | Nonnegative operating hours |

`pnpm solution:export` writes a portable JSON array per package to `dist/solutions/`. A platform operator can supply another array with `STUDIO_SOLUTIONS`. Set `STUDIO_BUILTIN_SOLUTIONS=off` to serve only the operator catalog or no packages. Keep the catalog free of tenant data. It is shared across authorized workspaces. For example, run the following from the repository root after exporting.

```sh
STUDIO_BUILTIN_SOLUTIONS=off STUDIO_SOLUTIONS=dist/solutions/changqing-1.0.0.json pnpm start
```

Use [the strict package schema](../modules/contract.ts) and [the manufacturing example](../solutions/changqing/index.ts). Each package contains a unique ID, semantic version, title, description and blueprint. It can provide synthetic nodes, edges, case references and bounded Boolean expressions. Use unique node codes across the package. The server generates fresh record IDs, never imports credentials or tenant grants, and rechecks the exact content hash before approval. Update the version when contents change. A package refresh does not upgrade existing workspaces.

## Compose and deploy workers

[Protocol 1](../modules/contract.ts) uses stateless, bounded JSON requests. Each [built-in implementation](../modules/builtins.ts) can run in process or as a standalone Node 24 service. `pnpm module:bundle` writes one `.mjs` executable and its `.json` manifest per module to `dist/modules/`. Copy the selected files to a host with Node 24. Supply a separate random token of at least 24 characters using the service manager. Keep it out of source control, logs and browser configuration.

```sh
MODULE_PORT=4010 node dist/modules/studio-quality-1.0.0.mjs
```

For development use `pnpm module:serve studio-quality`. Both commands require `MODULE_TOKEN` in the environment. The worker listens on loopback by default. Set `MODULE_HOST` only behind a protected service endpoint. `GET /health` reports readiness. `GET /manifest` and `POST /invoke` require bearer authorization. A worker accepts the exact stage input and returns `{manifest,value}`. It has no Studio database or tenant credentials.

Provide a server-side JSON array through `STUDIO_MODULES`. The following registration makes a second implementation available only to the `studio` workspace. Give the Studio service the same secret in `STUDIO_MODULE_KEY_QUALITY`.

```json
[
  {
    "alias": "quality-lab",
    "pin": {"protocol":1,"id":"studio-quality","version":"1.0.0","title":"完整性校验","stage":"quality"},
    "url": "http://127.0.0.1:4010",
    "tokenEnv": "STUDIO_MODULE_KEY_QUALITY",
    "spaces": ["studio"]
  }
]
```

The operator controls the allowlist. Owners choose **技术模块**, select implementations, and save a versioned combination. Existing models support **检查当前结构**, which sends only types and relations through the check stages. Changes apply to future invocations. No migration of approved model data occurs.

| Stage | Input and output | Dependencies |
| --- | --- | --- |
| `semantic` | Intent and tables to a model | Required for materials |
| `graph` | Model and tables to a proposed graph | After modeling |
| `quality` | Graph to a completeness report | Required |
| `coverage` | Graph to orphan and unused relationship counts | Optional |
| `simulation` | Graph and declarative checks to counts and warnings | Required when the package declares checks |
| `impact` | Graph to counts of proposed types, relations, rows, links and facts | Last |

Packages already contain the model and graph, so they enter at validation. Simulations use the bounded Studio expression interpreter. They never change live rules. Impact here counts proposed writes. Business outcome forecasting remains in the separately governed [knowledge workflow](knowledge-impact.md).

A remote worker receives the relevant projection, which can include table cells and proposed evidence. Only authorize endpoints trusted for those data. Host identity, cookies, workspace IDs and raw uploaded files are outside the worker contract. Studio requires HTTPS or HTTP on 127.0.0.1, disables redirects, pins the route and manifest, caps each request and response at 3 MB and times out after 12 seconds per remote invocation. A failed or mismatched required worker stops the run. Correct the deployment and retry. A route change requires registration again.

## Ownership and isolation

`POST /api/modules?space=…` supports `status`, `configure`, `inspect`, `preview`, `submit`, `withdraw` and `review`. See [the controller](../src/modules.ts) and [migration 028](../db/028-modules.sql). Owner and reviewer need the corresponding menus, actions and full scope. The server verifies the session, issuer and policy before computing and again under the workspace lock. Installation checks the immutable snapshot, package hash, pipeline revision and blank state. The separate reviewer publishes the model, records, source decisions, links, case definitions and audit in one transaction. Repeated approvals return the original outcome. Stale requests require withdrawal and another preview.

The isolated Zhimai pilot stays pinned by [the host adapter](../integrations/zhimai/pilot.ts). `STUDIO_STARTER=pilot pnpm start` explicitly seeds the standalone exercise. `pnpm local` provisions the separate connected pilot. Installing a package cannot create a workflow binding, remote graph target, live payment action or SSO grant. The existing Helix, NVIDIA and Ontology Anything adapters retain their own service contracts. Identity, transactions, signed receipts, deployment credentials, host-specific flows and case approval remain under Studio or their existing systems of record. The portable modules cover onboarding, validation and structural inspection. Deploying one worker does not move the entire host integration.

## Verification

- `pnpm test:modules` builds and runs the six release artifacts outside the repository, tests local parity and stops a required service. It checks manifests, per-space routing, malformed graphs and package round trips.
- `pnpm test:modules:db` uses a dedicated database with separate issuers. It checks remote registration, stale policy and route changes, same-user role switches and concurrent approvals.
- `pnpm test:modules:ui` uses a separate local browser server. It creates blank workspaces, imports mixed sources, previews both packages with and without samples, confirms publication and probes denied requests. Excel is exercised when the reader is installed.
- `pnpm test:modules:cases` and `pnpm test:modules:receipts` are opt-in, stateful operations on the existing isolated [goals pilot](objectives.md). They require its specific trial phases and role assignments. They create six synthetic cases and verify signed results, rules, Agent jobs, recalculations and graph separation. Keep them away from production.

## 简体中文操作说明

`pnpm start` 默认进入空白工作区。点击「描述需求」或「安装方案包」，在「技术模块」选择本机或授权服务。描述可用「仪器包含编号、名称、工时，仪器属于实验室」。表格的文件名或工作表名对应对象类型，用「实验室编号」关联实验室表的「编号」。本机可读取 CSV、TSV、Markdown 与纯文本，Excel 和富文档需要安装资料读取组件。

提交前检查数据范围、关联方向、样例和试算差异。独立版初始工作区提供两种模拟身份。新建工作区默认只授予管理员，可在本机明确勾选模拟审核员。企业登录需事先授权另一位审核人。预览后由发起人提交，审核员填写意见并发布。权限、模块、方案包或空白状态变化时请撤回并重新预览。

行业包默认只装结构，示例记录需要手动勾选。皓湖和长青的样例不会迁入原企业的账号、凭证、运行历史、智脉流程授权或图谱绑定。使用外部模块前须由平台管理员核定数据去向。已安装工作区保留原有版本和业务记录。
