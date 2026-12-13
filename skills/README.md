# Figma skills

这个目录里的 skill 是给模型看的操作手册，不是运行时依赖。
它们描述**怎么用**本插件暴露的能力，以及哪些做法会出错。

| Skill | 什么时候用 |
|---|---|
| `figma-browse` | 打开文件、列页面、浏览图层树、导出整页概览 |
| `figma-use` | 读写单个节点：属性包格式、可写属性、字体加载、撤销 |
| `figma-batch-edit` | 一次改很多节点：提案审批、排序规则、抽样验证 |
| `figma-design-to-code` | 把设计稿转成代码：取真实色值、映射已有组件、验证 |

## 它们对应的工具

这些 skill 描述的工具由本插件的 Host 半边注册：

- `figma_workbench` —— 本插件的工具，含 `describeFile` / `outline` /
  `inspectNode` / `editNode` / `undoEdit` / `propose` / `applyProposal` /
  `renderMany` / `fileVersion` 等操作
- `use_figma` —— Figma 官方 MCP 提供的 Plugin API 执行器，
  本插件通过 `mcp.figma.com/mcp` 调用

## 与 Codex 的关系

Codex 的 figma 插件（版本 25.0.0）打包了 20 多个 skill
（`figma-use`、`figma-generate-design`、`figma-generate-library`、
`figma-use-slides` 等），那套文档面向 Figma 官方 MCP 的全部工具。

这里只写了四个，覆盖本插件实际暴露的能力。没有写的是：

- Slider/Figma Make/FigJam 相关（本插件不涉及这些编辑器类型）
- Code Connect 映射（需要单独的连接配置）
- 设计系统/变量库构建（当前 Host 没有对应的写入方法）

需要时可以照 `figma-use` 的结构补写 —— 骨架就是 YAML frontmatter
加一份说明，内容以**实际验证过的行为**为准。
