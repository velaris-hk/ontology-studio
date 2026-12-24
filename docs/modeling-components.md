# What actually runs during modeling

[English overview](../README.md) · [简体中文](#如何核对一次建模) · [Source tree](../integrations/modeling/)

Select **本体与规则 → 自动建模** to propose objects, fields, relationships and clauses. Open **本批提取记录** under the candidate count. It shows how many documents and sheets the workers processed and whether the model returned usable terms. An older job may have no component counters. Select a candidate for the file, paragraph or cell that supports it.

| Component | What Studio executes | Limits |
| --- | --- | --- |
| [Ontology Anything](https://github.com/gogoymh/ontology-anything/tree/a25d1a843ecc18c63677745f8a00202b2dd75976) | [Readers](../integrations/modeling/readers.py) run `oa-convert` for supported rich documents and `ontology-anything extract --offline -f property_graph` on each normalized sheet. | Local CLI only. Text and Markdown are read directly. Graph entities refer to rows, not published business types. |
| [NVIDIA Auto Ontology](https://github.com/NVIDIA/auto-ontology/tree/70e75e5b3ea1ee206a9c6e32518574e14f301016) | [Selected semantic definitions](../integrations/modeling/nvidia_semantic.py) map table columns to terms. Standard mode maps deterministically. Enhanced mode calls `extract_term` through local MLX and Qwen3. It records any table that needs deterministic fallback. | The optional [NVIDIA service](engines.md) separately imports and verifies semantic catalogs. Online SQL generation and question answering are outside the extraction path. Dictionaries and explicit rules use their own parser. |
| [Helix Foundry](https://github.com/HelixDB/helix-foundry/tree/2ce501bded6a76110ca212a47a4f5a382897c8bd) | [The local service adapter](engines.md) connects source sync, generation, graph loads, API and MCP reads, questions and native tools. | Opt-in Haohu exercise. Studio owns its model publication and signed decisions. |

**Home upload** uses a [separate reader](../integrations/modeling/implementation.py) to match existing fields, review policies and prepare historical replay. It shares document conversion. The standalone reader inspects worksheets directly. With [automatic orchestration](orchestration.md) enabled, the reader also extracts offline table graphs, then Studio verifies the proposal with NVIDIA and Helix. [Insights](insights.md) operate on authorized rule and case data. Neither entry silently publishes model changes.

**From evidence to action.** A reviewer can edit, accept or reject candidates. An owner publishes the reviewed model. A clause becomes traceable evidence. To bind it, select an executable rule in **规则中心**, set **关联已发布条款**, check the condition and field mapping, then simulate, submit for independent review and publish. A workflow decision uses the published rule expression. Inspect the rule version, model revision, clause, batch and original evidence to establish provenance. An imported clause alone cannot execute a refund.

## Reproduce the checks

Use a dedicated local test database, Node 24+, PostgreSQL, Python 3.12+, uv, Rust and Chrome. The optional MLX profile requires Apple Silicon. See the [pinned installer](../scripts/modeling/setup.py). Run the checks sequentially.

```sh
pnpm modeling:setup
pnpm test:modeling:components
pnpm build
pnpm test:modeling
# Optional local semantic inference and upstream source verification
python3 scripts/modeling/setup.py --mlx --upstream
python3 scripts/modeling/setup.py --verify --mlx
MODELING_DEEP=1 pnpm test:modeling
```

The [component checks](../tests/modeling_components.py) count actual CLI and term-mapping calls. They also exercise missing tools and inject an empty model response to check the warning and fallback counts. The [browser checks](../tests/modeling.mjs) use the same synthetic Word and Excel files in both upload paths. They verify the request mode, results, source evidence, approval boundaries, published model, R12 simulation, separate approval and publication, and the link back to the source paragraph. Enhanced acceptance requires six successful table inferences. No Zhimai connection is required for these standalone checks.

## Verify linked Zhimai cases

Only use a separate synthetic Haohu lab. Keep any other tenant's pending batches and current program intact. Start with a clean workspace and [prepare the organization](organization.md) and [four-order operator scope](access.md). In enhanced mode upload the [Word policy](../examples/modeling/皓湖退款与经营贡献规范.docx), [workbook](../examples/modeling/皓湖演练台账.xlsx) and [gate conditions](../examples/modeling/补证条件.csv) together. Keep the three gate conditions unchanged during review. Publish the model, then use Studio to set up three demo connections and both entries, with the following rules. Preserve existing access. Review the simulation before publication.

| Node | Clause and source cell | Check | Source and reviewer | Recalculate |
| --- | --- | --- | --- | --- |
| O04 | 退货运单匹配, row 2 column 3 | Return parcel matches | API, customer service | R10 and R12 |
| O09 | 到账金额一致, row 3 column 3 | Receipt equals approval | PostgreSQL, finance | R02, R10 and R12 |
| R12 | 未分摊上限, row 4 column 3 | Unallocated amount ≤ 1,000 fen | Feishu, operations | R12 |

In the rule editor, choose **基于此版修改** and attach each reviewed clause to its corresponding **recovery rule**. Recheck the expressions and mapping, simulate, review and publish the linked revision. Run the three individual scenarios and the combined scenario on each entry under that revision. Use synthetic D1011-L1 for O04, D1010-L1 for O09, D1012-L1 for R12 and D1013-L1 for the chain. Verify and approve the requested proofs and accept each recalculation.

Set `STUDIO_PORT` to that lab's local Studio port and run `pnpm test:modeling:lineage`. The [read-only check](../tests/modeling-lineage.mjs) follows eight recent accepted runs through the executable rules, reviewer decisions and evidence positions, then matches all three file hashes. It expects those cases in the latest 60 runs under the current revision. An unrelated release or pending batch cannot satisfy it.

## 如何核对一次建模

- 在「本体工作室」上传资料，用于匹配已有本体、生成配置和回放历史。Word 等文档经本机转换，启用[统一调度](orchestration.md#皓湖演练)后，Excel 同时提取属性图，原始行单独回放。这里不会创建独立的自动建模批次。
- 在「本体与规则 → 自动建模」上传资料，展开「本批提取记录」。Ontology Anything 负责文档转换和表格图提取。NVIDIA 术语模块对业务表做确定性映射，增强模式调用本机 Qwen3，单独记录回退。「本体工作室 → 本体引擎」单独连接 [Helix Foundry 和 NVIDIA 官方服务](engines.md#皓湖本机验收)，查看已签收演练的图谱、语义目录及回执。
- 资料审核员逐项复核，管理员发布本体。进入「规则中心」关联已发布条款，核对执行条件、字段映射和适用入口。模拟通过后送审，复核和发布分别完成。
- 查一笔业务时，按案件引用的规则版本回看「查看条款 → 查看原始依据」。仅凭安装状态、可选菜单或一份待审核批次，无法证明该案使用了相关条款。
