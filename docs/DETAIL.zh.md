![左边是设计稿，右边是智能体的工具调用面板，中间用箭头连接](preview.svg)

## 能力

这个插件做两件事，用两条独立的通道：

**1. 给智能体 50 个 `mcp__figma__*` 工具**

- 连接 `https://mcp.figma.com/mcp`
- 读：设计上下文、截图、变量、组件库、Code Connect 映射、评论、动效数据
- 写：`use_figma` 可在文件内执行 Plugin API，创建/修改/删除节点
- 生成：图表、图像、矢量插画、shader、生成式插件

**2. 右侧面板（Figma 标签页）**

- 列出可见工程（需要 PAT）
- 粘贴 Figma 链接即可打开任意文件
- 读取文件的 frame 树并逐张预览截图
- 展示待审批的变更 diff，点「应用」才真正写入，可单步撤销
- 面板顶部会提示令牌剩余天数，不足 14 天时提醒

智能体也能调用同一个面板背后的操作：新增工具 `figma_workbench`，参数 `action` 取
`status` / `listProjects` / `describeFile` / `screenshot` / `propose` / `listProposals` /
`discardProposal` / `applyProposal` / `undo` / `undoState`。

## 为什么写操作要两步

`use_figma` 能执行任意 Plugin API，没有沙箱，一次误操作可能毁掉整个画板。
所以写入拆成两步：

```
propose（只记录，不写） → 用户在面板里看到 diff → applyProposal（真正写入）
```

写入前会快照被改动属性的旧值，`undo` 按快照回滚。实测：改一个分隔线填充色再撤销，
节点 fills 完全还原，包括原来的变量绑定。

## 凭据

| 凭据 | 用途 | 获取方式 |
|---|---|---|
| `FIGMA_MCP_TOKEN` | 读写文件内容、截图、Plugin API | Figma OAuth（scope `mcp:connect`），约 90 天过期 |
| `FIGMA_PAT` | 列工程（可选） | Figma → Settings → Security → Personal access tokens，勾 `file_read` |

`FIGMA_MCP_TOKEN` 用 `sync-figma-token.mjs` 从 Claude Code 的授权存储同步，
或自行写入 `~/.dsh/.credentials.yaml` 的 `refs`。

`FIGMA_PAT` 不配也能用：面板自动降级为「粘贴链接」，读写都不受影响，只是没有工程列表。

## 限制

- 令牌过期后工具报认证失败，需重新同步并重启 Harness（面板会提前 14 天提示）
- 无法实时同步：Figma 不给 MCP 推送通道，面板只能轮询待审提案
- 写操作没有沙箱，`use_figma` 能执行任意 Plugin API——这正是要两步审批的原因
- 只能逐个文件操作，跨文件批量改需要多次绑定 fileKey
- 大文件慎选整页：`get_design_context` 会返回巨量内容，面板只取单 frame

完整评估见 `docs/FEASIBILITY.md`，全部结论为本机实测。
