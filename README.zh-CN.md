# Ontology Studio · 本体工作室

[English](README.md) · **简体中文** · [快速上手](#在本机运行) · [项目导读](docs/项目导读.md) · [版本说明](https://github.com/velaris-hk/ontology-studio/releases/tag/v0.44.0)

本体工作室把文档和表格里的业务对象、关系和规则整理成可维护的模型。你可以追溯一条记录来自哪份资料，在画布上试跑改动，再交给另一位同事审核发布。

**v0.44.0 新增[语义质量与业务收益目标](docs/semantic-goals.zh-CN.md)**。在工作台输入「30 天内识别准确率达到 95%，每案经营贡献至少 120 元，每周复盘」。核对基线后提交审核。获批后，即使关闭页面，工作室也会按期检查偏差、规划实验并生成复盘。

![长青制造的三项目标和两项待审实验](docs/v0.44/goals-zh-CN.png)

*长青制造演练中，获批后的 4 次查询有 2 次匹配正确，距 95% 的目标还差 45 个百分点，两项实验等待审核。[查看目标审核页](docs/v0.44/review-en.png) · [查看英文界面](docs/v0.44/goals-en.png)*

## 在本机运行

请使用普通用户，将 Node.js 24+、pnpm 9.15.4、Python 3.10+ 和 PostgreSQL 16 的 `initdb`、`pg_ctl`、`psql` 加入 PATH。已在 macOS 验证本机启动流程。

```sh
git clone https://github.com/velaris-hk/ontology-studio.git
cd ontology-studio
pnpm install --frozen-lockfile --ignore-scripts
pnpm start
```

打开[中文工作台](http://127.0.0.1:39850/?lang=zh-CN#center)或[英文工作台](http://127.0.0.1:39850/?lang=en#center)。首次访问默认使用简体中文。点右上角 **EN** 切到英文，点 **ZH** 切回中文。浏览器会记住上次选择。

试着问「哪些记录缺少关联？」。系统只统计你有权查看的记录。在空白企业输入「设备包含编号、名称、工时，设备属于车间，车间包含名称」，点「生成预览」，可以在送审前核对对象和关联。

### 试用一种新说法

安装长青制造后，输入「Define industrial machinery」。点「查看优化建议」，核对目标资产是否为设备。管理员选择同义表达，回放受影响的提问，再提交试用审核。成员可以标注自己的查询。审核人比较两组的识别和知识召回情况，在推广后继续跟踪退步。[查看试用步骤和样本要求](docs/semantic-optimization.zh-CN.md)。

### 发现和审核新术语

在工作台输入「打开术语治理」。建模管理员可以将候选关联到已有资产，或在空白企业先创建独立术语。本机 AI 可辅助起草中英文定义。另一位审核人查看变更和回放汇总后决定是否发布。在「识别与召回」中标注提问，按发布批次观察识别覆盖率、准确率和知识召回率。文件测试需要先[安装本机解析组件](docs/term-governance.zh-CN.md)。

### 查询和维护企业术语

安装长青制造方案包后，在「业务工作台」输入「解释生产设备」，点「中英文对照」查看同一个设备类型的两种名称。输入「查询机台记录」或「Show equipment records」，都能找到两台样例设备。

试着输入「为设备新增别名生产机台」。助手会预填别名。建模管理员提交后，由另一位审核人在「业务术语」里核对并发布。新名称随后可用于查询，原始记录、规则表达式、知识原文和资产标识保持不变。不同企业可以为同一个词指定不同含义。

### 用两种语言审核同一份方案

以供应商准入为例，助手先追问合作天数。确认满 30 天才能准入后，工作室分别用 29 天和 30 天验证规则。切换语言时，助手追问和建议一起变化。用户原话、字段名、规则表达式、实测结果和审核意见保持原样。

![供应商准入方案的中文对话、两项规则测试和审核报告](docs/v0.39/dialogue-zh-CN.png)

*上图为 v0.39.0 本机实拍。模型回复使用固定测试样例，任务队列、规则模拟和审核界面均由工作室实际运行。[查看同一份方案的英文界面](docs/v0.39/dialogue-en.png)。切换语言不会请求外部翻译服务。旧对话或缺少有效对照译文的回复会保留原文。*

### 试跑长青制造流程

首次启动会进入空白工作区。试跑长青制造流程无需配置模型密钥、外部数据库或智脉账号。

1. 打开「能力编排」，选择「行业包体检」。点选「行业方案包」节点，选择「长青制造」，保留「包含示例数据」。
2. 在能力库点选「关联覆盖检查」，保存编排后点击「试跑」。
3. 选中「汇总报告」，应看到 **6 个节点、4 个检查分支、0 条告警**。可以逐个检查分支，或提交给另一人审核。发布编排和安装数据需要分别审核。

启动程序会创建本地 PostgreSQL 实例。工作台和数据库的默认端口是 39850 和 55473，可用 `STUDIO_PORT` 和 `STUDIO_PG_PORT` 修改。可将 `NODE24` 设为 Node 可执行文件的绝对路径。用 `python3 scripts/local.py status` 查看服务状态，`pnpm stop` 停止服务。请保护 `.local/` 目录，仅在本机使用支持演练身份切换的开发服务。

## 从资料到审核发布

**设备 Y1 属于哪个车间？** 本例用两份 CSV 表格描述两台设备和一个车间。工作室按车间编号匹配，提出 2 类对象、5 个字段和 1 类关系。审核人可以回到原表逐行核对两条关联，确认后发布 3 条记录。

![资料审核发布后的业务工作台，显示两类对象、一类关系和三条记录](docs/v0.38/studio-zh-CN.png)

可以[导入自己的资料或安装行业方案包](docs/platform.md#简体中文操作说明)。[智能编排](docs/market.md#简体中文操作说明)会从已授权模块中选择能力并试跑。[后台任务](docs/autonomy.md#简体中文操作说明)遇到关键问题会暂停追问，失败后可从断点继续，也可由人接管。

模型调用默认关闭。需要模型辅助规划时，先[配置模型](docs/AI配置中心.md)。可选的[统一调度](docs/orchestration.md#皓湖演练)可调用 Ontology Anything 提取结构、NVIDIA Auto Ontology 校验语义，以及 [Helix Foundry](docs/foundry-workbench.md#简体中文操作说明) 管理图谱版本和装载。环境要求见[引擎接入说明](docs/engines.md)。

## 企业运行

打开「能力编排 → 实施运营 → 企业运行」，查看最近 24 小时的执行器容量、排队耗时和任务结果。点击一条调用可以逐步查看执行过程。更改资源上限、服务目标和单价需由另一位审核人批准。

![企业运行概览展示在线执行器、两次已完成任务、排队与执行耗时和费用估算](docs/v0.38/runtime-zh-CN.png)

这次演练的 **34 次模块调用中只有 2 次已配置单价**，费用估算只计入这两次。未计价和用量未知会单独显示。图中的两次成功执行仅用于演示，样本量不足以判断生产环境的可靠性。

- [部署执行器](docs/runtime.zh-CN.md#部署与恢复)，共享 PostgreSQL 任务队列，按工作区控制并发，支持故障接管和进程自动扩缩。
- [隔离合作伙伴指标](docs/runtime.zh-CN.md#容器隔离)，在各执行端指定固定镜像。本机默认使用隔离线程，独立 HTTP 服务由部署方另行隔离。
- [对比编排版本](docs/rollouts.md#简体中文操作说明)，配置巡检、小流量试用和回滚条件。查看[指标口径与验证范围](docs/runtime.zh-CN.md#验证范围)。

## 按任务查找指南

| 想做什么 | 操作指南 |
| --- | --- |
| 建模并追溯依据 | [企业工作空间](docs/enterprise-workspace.md#简体中文操作说明) · [解析资料](docs/modeling-components.md) · [对象与依据](docs/接口与模型.md) |
| 提出变更并回放影响 | [本体工作室](docs/本体工作室.md) · [Helix Founder](docs/founder.md#简体中文操作说明) · [历史回放](docs/AI自主实施.md) · [业务规则](src/rulebook.ts) |
| 编排与共享能力 | [可视化编辑](docs/compositions.md#简体中文操作说明) · [导出模板](docs/compositions.md#distribute-a-template) · [能力市场](docs/market.md#简体中文操作说明) |
| 管理授权与审核 | [组织岗位](docs/组织与权限.md) · [数据权限](docs/身份与数据权限.md) · [Agent 接入](docs/access.md#connect-an-agent) · [后台委托](docs/communications.md#使用说明) |
| 处理同步失败 | [验真数据源](docs/验真数据源.md) · [补偿与重验](docs/同步运维.md) · [通知与工单](docs/通知与工单.md) · [后台任务](docs/jobs.md#皓湖验收) |
| 维护企业共享知识 | [知识沉淀](docs/enterprise-knowledge.md#简体中文操作说明) · [治理](docs/knowledge-governance.md#简体中文操作说明) · [影响预测](docs/knowledge-impact.md#简体中文操作说明) · [对照实验](docs/knowledge-trials.md#简体中文操作说明) |
| 跟踪经营效果 | [目标巡检](docs/objectives.md#简体中文操作说明) · [业务洞察](docs/业务洞察.md) · [优化运营](docs/optimization.md#简体中文操作说明) |

### 可选的智脉接入

[智脉连接器](integrations/zhimai/)支持原生工作流和 Agent 两个入口。皓湖电商示例涵盖退货物流、退款到账和成本分摊。[版本验收](docs/runtime.zh-CN.md#验证范围)使用合成订单、演练身份和测试服务，未执行真实支付。

联调需另行准备兼容的智脉主机和流程目录。设置 `PAPERCLIP_DIR` 与 `HAOHU_CATALOG` 后运行 `pnpm local`。如只想演练[验真数据源](http://127.0.0.1:39850/#feeds)与[同步恢复](http://127.0.0.1:39850/#ops)，可用 `STUDIO_STARTER=pilot pnpm start` 启动独立示例。请保持演练渠道，测试外部渠道会实际发送消息。

## 开发验证

参阅[项目导读](docs/项目导读.md)、[工作台导航](docs/工作台导航.md)和[开发与 AI 指南](AGENTS.md)。数据库测试使用独立的 `studio_test`，请依次运行。浏览器测试需要 Chrome，可通过 `CHROME_BIN` 指定路径。

```sh
pnpm check
pnpm build
pnpm test:semantic-goals
pnpm test:semantic-goals:ui
pnpm test:semantic-operations
pnpm test:semantic-operations:ui
pnpm test:semantic-optimization
pnpm test:semantic-optimization:ui
pnpm test:learning
pnpm test:learning:ui
pnpm test:semantics
pnpm test:semantics:ui
pnpm test:dialogue
pnpm test:dialogue:ui
pnpm test:language
pnpm test:language:ui
pnpm test:flows:ui
pnpm test:autonomy:ui
```

按需运行 [`pnpm modeling:setup`](scripts/modeling/setup.py) 和 [`pnpm proofs:setup`](scripts/proofs/setup.py) 安装资料解析与凭证识别工具。macOS 使用本机 Vision 和 PDFKit；Linux 使用本机 CPU RapidOCR（随安装包提供 ONNX 识别权重）与 Poppler 提取、渲染 PDF，先安装 poppler-utils 和 util-linux 再执行 proofs:setup。不依赖外部模型 API，不传输凭证。页数、像素限制、实际置信度和原有签发核对均保留；无法识别、未登记或冲突的资料仍会拦截。仓库不包含模型权重、主机配置或客户数据。

Vision 无法执行时，[本机识别组件](scripts/proofs/printed.h) 可核对清晰、两列排版的印刷凭证，支持轻微倾斜。中文参考本机可用的华文黑体、苹方和冬青黑体字形，数字及英文字母参考多个字号的 Menlo、Courier 和 Helvetica。小字号、明显倾斜、手写或其他字体的材料可能需要人工复核。无法确认的单元格会标记为待复核，置信度为零。整页没有有效行时停止读取。验真仍须通过字段、签发台账和业务条件核对。

更新组件后重新执行 `pnpm proofs:setup`。以下命令可单独验证 CPU 识别，再检查常规凭证与策略流程。

```sh
clang -O2 -fobjc-arc -framework CoreText -framework Foundation -framework CoreGraphics tests/printed-reader.m -o .local/bin/printed-test
.local/bin/printed-test
pnpm test:vouchers
pnpm test:policy
```

## 许可

项目自研代码目前没有单独的开源许可证。各组件的许可见[商业化与第三方许可](docs/商业化与第三方许可.md)。
