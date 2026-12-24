# Ontology Studio · 本体工作台

在一张图上定义对象、字段和关系，从业务文档提取建模建议，模拟业务规则并交给另一岗位审核。工作台可单独运行，也能通过连接器向智脉原生工作流和 Agent 提供事实、凭证比对结果和规则判断。

**0.9.0 新增验真数据源。** 管理员可以在界面上配置 HTTP API、PostgreSQL 和飞书多维表格，调整字段映射、组合查询、同步周期、有效时长和失败处理。内置合成样例，可在没有业务账号的情况下试查。

[验真数据源指南](docs/验真数据源.md) · [接口与模型](docs/接口与模型.md) · [凭证与台账样例](examples/verification/) · [第三方许可说明](docs/商业化与第三方许可.md)

![成本分摊多维表格的查询条件、同步间隔、异常处理与试查结果](docs/v0.9/feeds-R12-preview.png)

## 在本机运行

使用普通用户。需要 Node.js 24 或更高版本、pnpm 9.15.4、Python 3.10+ 和 PostgreSQL 16 的 `initdb`、`pg_ctl`、`psql`。已在 macOS 上验证。请将这些工具放在 PATH 中，可用 NODE24 指向 Node 可执行文件。

```sh
git clone https://github.com/velaris-hk/ontology-studio.git
cd ontology-studio
pnpm install --frozen-lockfile --ignore-scripts
pnpm start
```

1. 打开[工作台](http://127.0.0.1:39850/)，在皓湖电商工作区选择[验真数据源](http://127.0.0.1:39850/#feeds)。
2. 选 O04 和 HTTP API，使用「演练数据」，查看来源字段映射，点「试查连接」和「保存并同步」。可以继续试用 O09 退款到账和 R12 成本分摊。
3. 从工作台创建独立工作区，发布对象模型，导入事实并切换到资料审核员复核。开发环境的身份切换只用于演练。

工作台使用本机回环地址和专用数据库，默认端口为 39850 和 55473。可设置 STUDIO_PORT、STUDIO_PG_PORT。运行 `python3 scripts/local.py status` 查看状态，`python3 scripts/local.py stop` 停止。数据、日志和连接凭据保存在 `.local/`，请勿上传或共享该目录。

## 验证与可选组件

```sh
pnpm check
pnpm build
pnpm test
pnpm test:feeds
pnpm test:feeds:ui
```

串行运行。数据库测试使用专用 studio_test 库，浏览器测试需要本机 Chrome，可设置 CHROME_BIN。独立模式可以完成连接试查、同步、记录回查及异常处理。

- 可选自动建模由 `pnpm modeling:setup` 安装，见[安装脚本](scripts/modeling/setup.py)和[适配层](integrations/modeling/)。可选原件识别由 `pnpm proofs:setup` 安装，图像与 PDF 识别依赖本机 macOS Vision 和 PDFKit。
- 智脉联调另需已构建组织插件和中文 UI 的 Paperclip 工作树，以及皓湖流程目录。设置 PAPERCLIP_DIR 和 HAOHU_CATALOG 后执行 `python3 scripts/local.py start`。用「规则绑定」连接验真来源，完成试识别、模拟、分岗审核与发布。详见[智脉连接器](integrations/zhimai/)。
- 本仓库提供独立产品源码、适配器、迁移、测试和合成样例。私有智脉宿主、客户流程目录、环境配置、历史案卷、模型权重和生产数据均未随包发布。未接入真实支付，本地演练不能替代生产验收。

## 许可范围

[上游许可与署名](docs/商业化与第三方许可.md)适用于列明的第三方组件。自研部分未另行指定开源许可证。
