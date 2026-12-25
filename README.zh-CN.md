# Ontology Studio · 本体工作室

[English](README.md) · **简体中文** · [项目导读](docs/项目导读.md) · [通知与工单](docs/通知与工单.md) · [开发与 AI 指南](AGENTS.md) · [版本说明](https://github.com/velaris-hk/ontology-studio/releases)

Ontology Studio 把业务决定与所用的数据、规则、凭证和审核人关联起来。用自然语言描述需求，上传业务资料，核对影响后再审核发布。

**如果退款后承运商更正了退货记录，哪些案件需要复查？** 工作台能找到依赖这条记录的案件，按岗位派单，并把重算结果与原签收记录逐项对照。皓湖样例覆盖退货物流、退款到账和成本分摊，分别从智脉原生工作流与 Agent 进入。

**0.23.0 更新 · [Helix 通用本体工作台](docs/foundry-workbench.md#简体中文操作说明)**

在「本体建模」中绑定工作区、选择资料、回答追问、预览图谱和审核发布。中断后可核对远端结果继续办理。皓湖三个场景通过智脉原生工作流与 Agent 共六个新案件，另用空白企业验证了库存建模、预装载和跨工作区隔离。

**[后台委托与飞书回复](docs/communications.md#使用说明)**

智脉单点登录后，建模管理员可以从右上角铃铛进入「通知与授权」，选择委托时长，订阅任务进度、业务追问、失败告警和完成通知。飞书私聊中引用追问，补充信息或确认，任务会继续验证。发布仍需工作室分岗审核。外部通知默认关闭。[皓湖验收](docs/communications.md#皓湖验收)使用合成数据和本机接收端。

**[后台任务与业务确认](docs/jobs.md#皓湖验收)**

提交需求后可以关闭页面。点任意页面右上角的铃铛，查看进度、回答问题或重试失败步骤。工作室会保存进度并自动重试临时故障。皓湖演练中，系统回放 48 份已办案卷，发现收紧成本分摊上限会多出 12 次补证，因此先询问是否保留变更。验证完成后仍需独立审核，作者才能发布。

**[统一 AI 调度](docs/orchestration.md#皓湖演练)**

在「本体工作室」描述业务需求，上传制度和表格。工作室追问缺失条件，按需调用 Ontology Anything 提取结构、NVIDIA Auto Ontology 核对语义目录、Helix Foundry 构建方案图谱。在同一页查看变更和历史影响，分岗审核通过后发布。办理完成后可核对双入口签收结果。

已在配置三项引擎的皓湖隔离环境跑通退货物流、退款到账、成本分摊和连续补证的 8 个合成案例。[查看操作步骤与验收结果](docs/orchestration.md#皓湖演练)。

**[Helix Foundry 与 NVIDIA Auto Ontology](docs/engines.md#皓湖本机验收)**

启用独立的本机皓湖演练环境后，打开「本体工作室 → 本体引擎」。同步已签收的合成案例，确认模型版本，核对图谱和来源，再向 Analyst 提问。工作流通过 Foundry API 验证，Agent 通过 MCP 验证。NVIDIA 官方服务负责语义目录导入与回读。完整原生界面在「原生工具」中按需打开。

**[主动式业务洞察](docs/业务洞察.md)**

打开已接入智脉的皓湖工作室，首页自动核对规则冲突、审核瓶颈、补证率和经营贡献。展开一条发现，比较可覆盖的偏差、额外审核量和验真等待时间。确认模拟后再决定是否送审。发布后可以用新案卷复查效果。

![皓湖业务洞察与优化方案](docs/v0.18/insights.png)

### [在本体工作室用自然语言配置](docs/本体工作室.md)

先问「退款到账由谁审核，多久同步一次」，再说「改为每 15 分钟同步，其他不变」。工作室会追问缺失条件，列出新旧值。看完模拟结果再决定是否送审。需要单独配置时，可从[两级菜单](docs/工作台导航.md)打开相应功能。

![本体工作室与皓湖三个业务场景](docs/v0.17/studio.png)

## 在本机运行

使用普通用户。请将 Node.js 24+、pnpm 9.15.4、Python 3.10+ 及 PostgreSQL 16 的 `initdb`、`pg_ctl`、`psql` 放在 PATH 中。已在 macOS 验证。可设置 NODE24 指定 Node 可执行文件。

```sh
git clone https://github.com/velaris-hk/ontology-studio.git
cd ontology-studio
pnpm install --frozen-lockfile --ignore-scripts
pnpm start
```

打开 [本体工作室](http://127.0.0.1:39850/) 描述业务需求。生成方案需要[配置模型](docs/AI配置中心.md)，解析资料可参阅[自主实施指南](docs/AI自主实施.md)。未接入模型时，也能按下面的步骤完成一次本地演练。

1. 在皓湖电商工作区打开[验真数据源](http://127.0.0.1:39850/#feeds)，选择 O04 和 HTTP API，使用「演练数据」。
2. 核对字段映射，点击「试查连接」和「保存并同步」。不需要外部数据账号。
3. 在[通知与工单](http://127.0.0.1:39850/#dispatch)中新建本机演练渠道，进入「分派策略」选择刚才的来源、处理岗位和接收渠道，发布策略。
4. 打开[同步运维](http://127.0.0.1:39850/#ops)，点击「演练」。在工单中查看流转记录，按[操作指南](docs/通知与工单.md)恢复并结单。演练渠道只在本机接收。测试外部渠道会实际发送消息。

独立版使用本机回环地址和专用 PostgreSQL 数据库，默认端口为 39850 和 55473。可设置 STUDIO_PORT 和 STUDIO_PG_PORT。运行 `python3 scripts/local.py status` 查看状态，`python3 scripts/local.py stop` 停止。凭据、数据库、日志和配置位于 `.local/`，请勿上传或共享。

## 用对话配置业务

[配置服务端模型](docs/AI配置中心.md)后打开 [本体工作室](http://127.0.0.1:39850/#center)，试用「新增对象和规则」建立供应商准入规则。接通智脉后可用皓湖的三个补证场景。默认不调用外部模型。

## 谁能审核，谁来处理？

打开[自动配置](http://127.0.0.1:39850/#access)，试试「限制经办范围 → 生成权限草案」。预览成员、订单、操作和入口的变化。也可以[让本机 Agent 提交草案](docs/身份与数据权限.md#agent-如何提交)，无需交出管理员会话。常用指令在本机解析，自由描述需另行配置模型服务。

以建模管理员打开[组织与权限](http://127.0.0.1:39850/#organization)。独立版点「载入示例组织」，已连接智脉时点「从智脉同步」。进入「场景职责」，选 O04 和入口，指定审核、处理及首级升级岗位，填写说明后发布。[操作指南](docs/组织与权限.md)包含双入口配置、验收方法和撤权步骤。

## 主要功能

| 功能 | 用法 |
| --- | --- |
| [本体与证据](docs/接口与模型.md) | 编辑对象、属性和关系，查看一项事实的资料出处和发布版本 |
| [AI 自主实施](docs/AI自主实施.md) | 复用已授权的节点与字段生成方案，按案卷和表格行查看历史影响 |
| [辅助建模](docs/modeling-components.md#如何核对一次建模) | 从文档与工作簿提取建议，人工修订并复核后发布 |
| [业务规则](src/rulebook.ts) | 模拟规则、分岗审核，将触发节点、取值与执行动作绑定到工作流和 Agent |
| [验真数据源](docs/验真数据源.md) | 从 HTTP API、PostgreSQL 和飞书多维表格读取台账，配置字段映射、筛选、频率与失败策略 |
| [身份与数据权限](docs/身份与数据权限.md) | 按组织映射成员和岗位，控制菜单、操作、订单、入口及凭证访问 |
| [组织与权限](docs/组织与权限.md) | 管理部门和岗位，收紧成员授权，为不同业务节点和入口指定审核、处理及升级岗位 |
| [同步运维](docs/同步运维.md) | 查看同步时间线、认领告警、恢复来源，批量复核受影响案件 |

## 从哪里开始

- 运营人员可按[同步运维指南](docs/同步运维.md)恢复来源，按[通知与工单](docs/通知与工单.md)配置分派、催办和升级。
- 开发人员可沿着[一笔退款](docs/项目导读.md)追踪数据流、权限和模块分工，阅读[项目评审](docs/review.md)了解已修问题和剩余限制。
- 贡献者和编程助手可从 [AGENTS.md](AGENTS.md) 按任务选择测试，区分只读检查和会改变本地演练数据的操作。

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
pnpm test:dispatch
pnpm test:dispatch:ui
pnpm test:org
pnpm test:org:ui
pnpm test:iam
pnpm test:iam:ui
pnpm test:center
pnpm test:center:ui
pnpm test:workspace:ui
pnpm test:implementation
pnpm test:implementation:ui
```

测试请串行运行。数据库测试使用独立的 studio_test 库。浏览器测试依赖 Chrome，可设 CHROME_BIN。身份切换用于本机开发演练，请勿将该服务直接开放到不可信网络。

## 许可

[第三方许可与署名](docs/商业化与第三方许可.md)仅覆盖列出的第三方组件。自研部分暂未指定开源许可证。
