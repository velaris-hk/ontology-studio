# Ontology Studio

**English** · [简体中文](README.zh-CN.md) · [Operations guide](docs/operations.md) · [Release notes](https://github.com/velaris-hk/ontology-studio/releases)

Ontology Studio connects a business ontology to the evidence and rules that drive decisions. Model objects and relationships on a graph, review facts extracted from documents, simulate rules, and trace a workflow decision back to its source.

**New in 0.10.0** — The Sync Operations Center shows which cases depend on a failed verification feed. Operators can inspect the sync log, recover the connection, then recheck evidence and recalculate downstream results against the original workflow receipts.

![Three verification feeds in the Sync Operations Center during a simulated outage](docs/v0.10/operations.png)

*The screenshot shows a local fault drill. The workbench interface is in Simplified Chinese.*

## Try it locally

Use a regular user account with Node.js 24+, pnpm 9.15.4, Python 3.10+ and PostgreSQL 16 tools (`initdb`, `pg_ctl`, `psql`) on your PATH. The local runner has been tested on macOS. You can set `NODE24` to an absolute Node executable path.

```sh
git clone https://github.com/velaris-hk/ontology-studio.git
cd ontology-studio
pnpm install --frozen-lockfile --ignore-scripts
pnpm start
```

1. Open [Verification feeds](http://127.0.0.1:39850/#feeds) in the **皓湖电商** demo workspace. Select **O04** and **HTTP API**. Keep **演练数据** (demo data).
2. Review the mapping, select **试查连接** (preview), then **保存并同步** (save and sync). No external account is required.
3. Open [Sync operations](http://127.0.0.1:39850/#ops). Select **演练** to trigger a one-time query with no results. Inspect the alert and use **人工补偿** to run a fresh sync. See the [operator walkthrough](docs/operations.md) for alert handling and case replay.

The standalone runner creates a local PostgreSQL cluster and binds the workbench to loopback. Set `STUDIO_PORT` or `STUDIO_PG_PORT` to override ports 39850 and 55473. Run `python3 scripts/local.py status` to inspect services and `python3 scripts/local.py stop` to stop them. Keep `.local/` private. It contains credentials, logs and database files.

## What you can build

| Capability | Example |
| --- | --- |
| [Ontology and evidence](docs/接口与模型.md) | Define objects, properties and edges. Trace a fact to the approved document and model version. |
| [Assisted modeling](integrations/modeling/) | Extract proposed schema changes from documents and spreadsheets, then edit and review them before publication. |
| [Rules](src/rulebook.ts) | Simulate a rule, require a separate reviewer, and bind its inputs and actions to a workflow step or Agent. |
| [Verification feeds](docs/验真数据源.md) | Map HTTP API, PostgreSQL or Feishu Base fields to a verification template. Set predicates, refresh intervals and failure handling. |
| [Sync operations](docs/operations.md) | Monitor a shared timeline, acknowledge incidents, recover a feed, and verify affected cases in batches. |

## Running the examples

The standalone app includes the graph editor, local workspaces, synthetic source fixtures and the operations dashboard. The optional [Zhimai connector](integrations/zhimai/) requires a separately provisioned host and workflow catalog to exercise case actions. Set `PAPERCLIP_DIR` and `HAOHU_CATALOG` and use `python3 scripts/local.py start` with a compatible local host. The host, organization configuration and case histories are excluded from the repository.

The Haohu e-commerce example covers return tracking, refund settlement and cost allocation. Local integration tests exercised both native workflow and Agent entry points. They used synthetic orders, a local HTTP fixture, a PostgreSQL demo table and a simulated Feishu API. No live payment or merchant system was involved.

Optional document modeling and receipt recognition have separate [modeling](scripts/modeling/setup.py) and [recognition](scripts/proofs/setup.py) installers. Use `pnpm modeling:setup` or `pnpm proofs:setup` when needed. Image and PDF recognition use macOS Vision and PDFKit. Model weights are excluded.

## Development

```sh
pnpm check
pnpm build
pnpm test
pnpm test:feeds
pnpm test:ops
pnpm test:ops:ui
```

Run tests sequentially. Database tests use a dedicated `studio_test` database. Browser tests require Chrome and accept `CHROME_BIN`. Local role switching is for development. Do not expose the demo server to an untrusted network.

## Licensing

[Third-party notices](docs/商业化与第三方许可.md) cover the listed components. The original project code has no separate open-source license at this time.
