# Ontology Studio · 本体工作台

[English](README.md) · **简体中文** · [同步运维指南](docs/同步运维.md) · [版本说明](https://github.com/velaris-hk/ontology-studio/releases)

Ontology Studio 把业务本体、证据和规则连在一起。从图谱定义对象和关系，审核文档中提取的事实，模拟并发布规则，从一次业务决策追溯到采用的资料与模型版本。

**0.10.0 新增同步运维中心。** 当验真数据源出现故障，运维人员可以查看同步日志、定位受影响的案件、补偿同步，再分批复核原件并按原工作流签收凭据核对重算结果。

![同步运维中心的三类来源与故障演练](docs/v0.10/operations.png)

*本图来自本机故障演练。工作台界面使用简体中文。*

## 在本机运行

使用普通用户。请将 Node.js 24+、pnpm 9.15.4、Python 3.10+ 及 PostgreSQL 16 的 `initdb`、`pg_ctl`、`psql` 放在 PATH 中。已在 macOS 验证。可设置 NODE24 指定 Node 可执行文件。

```sh
git clone https://github.com/velaris-hk/ontology-studio.git
cd ontology-studio
pnpm install --frozen-lockfile --ignore-scripts
pnpm start
```

1. 在皓湖电商工作区打开[验真数据源](http://127.0.0.1:39850/#feeds)，选择 O04 和 HTTP API，使用「演练数据」。
2. 核对字段映射，点击「试查连接」和「保存并同步」。不需要外部数据账号。
3. 打开[同步运维](http://127.0.0.1:39850/#ops)，点击「演练」触发一次空查询。查看告警，用「人工补偿」恢复来源。详细步骤见[同步运维指南](docs/同步运维.md)。

独立版使用本机回环地址和专用 PostgreSQL 数据库，默认端口为 39850 和 55473。可设置 STUDIO_PORT 和 STUDIO_PG_PORT。运行 `python3 scripts/local.py status` 查看状态，`python3 scripts/local.py stop` 停止。凭据、数据库、日志和配置位于 `.local/`，请勿上传或共享。

## 主要功能

| 功能 | 用法 |
| --- | --- |
| [本体与证据](docs/接口与模型.md) | 编辑对象、属性和关系，查看一项事实的资料出处和发布版本 |
| [辅助建模](integrations/modeling/) | 从文档与工作簿提取建议，人工修订并复核后发布 |
| [业务规则](src/rulebook.ts) | 模拟规则、分岗审核，将触发节点、取值与执行动作绑定到工作流和 Agent |
| [验真数据源](docs/验真数据源.md) | 从 HTTP API、PostgreSQL 和飞书多维表格读取台账，配置字段映射、筛选、频率与失败策略 |
| [同步运维](docs/同步运维.md) | 查看同步时间线、认领告警、恢复来源，批量复核受影响案件 |

## 演练与联调

独立版提供图谱编辑、工作区、合成数据源和同步运维。启用[智脉连接器](integrations/zhimai/)需另备已构建组织插件及中文 UI 的宿主和流程目录。设置 `PAPERCLIP_DIR` 和 `HAOHU_CATALOG` 后运行 `python3 scripts/local.py start`。宿主、组织配置与历史案卷不在仓库内。

皓湖电商样例覆盖退货物流、退款到账和成本分摊。联调使用原生工作流和 Agent 两个入口，数据来自合成订单、本地 HTTP 接口、PostgreSQL 演练表及飞书协议模拟服务，不会执行真实支付。

可选组件通过 `pnpm modeling:setup` 和 `pnpm proofs:setup` 安装，详见[自动建模安装脚本](scripts/modeling/setup.py)与[凭证识别安装脚本](scripts/proofs/setup.py)。图片与 PDF 识别依赖 macOS Vision 和 PDFKit。模型权重不随仓库分发。

## 开发验证

```sh
pnpm check
pnpm build
pnpm test
pnpm test:feeds
pnpm test:ops
pnpm test:ops:ui
```

测试请串行运行。数据库测试使用独立的 studio_test 库。浏览器测试依赖 Chrome，可设 CHROME_BIN。身份切换用于本机开发演练，请勿将该服务直接开放到不可信网络。

## 许可

[第三方许可与署名](docs/商业化与第三方许可.md)仅覆盖列出的第三方组件。自研部分暂未指定开源许可证。
