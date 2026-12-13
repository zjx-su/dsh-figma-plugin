# Figma for DeepSeek Harness

[中文](#中文) | English

A DeepSeek Harness (DSH) bundle that puts Figma inside the harness: 56 `mcp__figma__*` agent tools over Figma's remote MCP server, plus a right-sidebar panel and a `figma_workbench` tool that browse and edit designs over Figma's REST API and Plugin API.

> Status: working against DSH `0.2.2-rc.5`. Verified on Windows; the transport code is platform-neutral.

---

## 中文

### 这是什么

一个 DSH bundle（`@local/dsh-figma-mcp`），把 Figma 接进 DeepSeek Harness。它提供两条互相独立的通道：

| 通道 | 端点 | 凭据 | 提供什么 |
|---|---|---|---|
| MCP | `https://mcp.figma.com/mcp` | `FIGMA_MCP_TOKEN` | 56 个 `mcp__figma__*` 工具：读设计上下文、截图、变量、组件库、Code Connect、评论、动效；写走 `use_figma`；还有图表/图像/矢量/shaders 生成 |
| REST + Plugin API | `https://api.figma.com/v1` | `FIGMA_PAT`（可选） | 右侧 Figma 面板、`figma_workbench` 工具：工程列表、frame 树、逐张预览、属性读写、提案审批、撤销 |

两条通道分开是因为**凭据不同**：MCP 的 OAuth token 作用域只有 `mcp:connect`，拿去打 REST 会返回 `403 Invalid scope`；REST 要 PAT。没有 PAT 时面板降级为「粘贴 Figma 链接」，读写不受影响。

### 为什么写操作要两步

`use_figma` 在 Figma 进程内执行任意 Plugin API 代码，没有沙箱，一次误操作可以毁掉整个画板。所以写入被拆开：

```
propose（只记录，不写） → 面板里看到 diff → 人点「应用」→ applyProposal（真正写入）
```

写入前快照被改动属性的旧值，`undo` 按快照回滚。实测：改一个分隔线填充色再撤销，节点的 `fills` 完整还原，**包括原来的变量绑定**。

### 安装

要求：DSH `>=0.2.2-rc.5 <0.3.0`，Node `>=20`。

```bash
# 1. 取得代码
git clone https://github.com/zjx-su/dsh-figma-plugin.git
cd dsh-figma-plugin

# 2. 在 DSH 里安装：侧栏 → Plugins → Add plugin → 选择这个目录
#    安装后 profile 的 package.json 会出现 "@local/dsh-figma-mcp": "link:<路径>"
```

一行装完（DSH 0.2.2-rc.5 起）：

```bash
dsh plugin add github:zjx-su/dsh-figma-plugin
```

也可以打成 tgz 传到别的机器：

```bash
npm pack --pack-destination .
# → local-dsh-figma-mcp-1.2.0.tgz
```

### 凭据

两个凭据都写进 `~/.dsh/.credentials.yaml` 的 `refs:` 段，或用 `deploy/set-token.mjs` 写入。

#### `FIGMA_MCP_TOKEN`（必需）

Figma 的远程 MCP 只认 OAuth，且只对**白名单客户端**（VS Code / Cursor / Claude Code / Codex）开放动态注册。所以要先在其中之一登录一次，再把 access token 拷过来：

```bash
claude mcp add --transport http figma https://mcp.figma.com/mcp
claude mcp login plugin:figma:figma        # 浏览器里完成授权
node deploy/set-token.mjs --from-claude    # 写进 DSH 凭据文件
```

或者手动：

```bash
node deploy/set-token.mjs --mcp figu_your_token_here
```

有效期约 **90 天**。过期后所有 Figma 工具报认证失败，重跑登录 + `set-token.mjs` + 重启 DSH。面板会在剩余 14 天时提示。

#### `FIGMA_PAT`（可选）

只影响「工程列表」和 REST 渲染图片。Figma → Settings → Security → Personal access tokens → 勾 `file_content:read`。

```bash
node deploy/set-token.mjs --pat figd_your_pat_here
```

### 使用

面板：左侧栏出现 **Figma** 条目 → 点开 → 粘贴 `figma.com` 链接或 fileKey → 回车。`Ctrl+滚轮` 缩放、左键拖拽平移，右侧属性面板可改可撤销。

模型侧工具：

```
figma_workbench action=status                      # 两个凭据的状态
figma_workbench action=describeFile fileKey=<key>  # frame 树（走 REST，不耗 MCP 配额）
figma_workbench action=screenshot fileKey=<key> nodeId=2:43 maxDimension=2560
figma_workbench action=propose changes=[{"op":"setFill","nodeId":"2:43","to":"#ff0000"}]
figma_workbench action=applyProposal id=<id>       # 人确认后才写
```

完整 action 列表：`status` `listProjects` `describeFile` `screenshot` `renderNodes` `inspectNode` `pickNode` `hitMap` `editNode` `undoEdit` `renderMany` `fileVersion` `outline` `propose` `listProposals` `discardProposal` `applyProposal` `undo` `undoState`。

### 配置

在 profile 的 `cordis.patch.yml` 里覆盖 `figma-workbench` 行：

```yaml
- id: figma-workbench
  name: '@local/dsh-figma-mcp'
  config:
    proxyUrl: 'http://127.0.0.1:10808'   # 留空字符串 '' 表示强制直连
    mcpEndpoint: 'https://mcp.figma.com/mcp'
    restBase: 'https://api.figma.com/v1'
    patRef: 'FIGMA_PAT'
    routePath: '/api/figma-workbench'
```

`proxyUrl` 缺省时自动探测：Windows 读注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings` 的 `ProxyServer`，其他平台读 `HTTPS_PROXY` / `https_proxy`。

### 已知限制

- **MCP 读配额**：Figma 对读类工具（`get_metadata` / `get_screenshot` / `get_design_context`）按 seat 计配额，Starter + View seat 是每月 20 次。插件已把「看图」分流到 REST 省配额，但写入和 `use_figma` 仍走 MCP。
- **令牌 90 天**：无法自动续期，必须人工重新登录。
- **无实时同步**：Figma 不给 MCP 推送通道，面板靠轮询 `version` / `lastModified`。
- **一次一个文件**：跨文件批量操作要逐次绑定 `fileKey`。
- **大文件慎选整页**：`get_design_context` 会返回巨量内容，面板只取单 frame。
- **写操作无沙箱**：`use_figma` 能执行任意 Plugin API，这正是要两步审批的原因。
- **代理只管一半**：`proxyUrl` 只作用于 `figma_workbench` 的 MCP 调用；56 个 `mcp__figma__*` 工具走 DSH 自带的 `dsh-mcp-client`，代理行为由 DSH 决定。

### 项目结构

```
index.js              Host 半边（1910 行）：MCP 客户端、REST 客户端、服务、loopback 路由、工具注册
client.js             Client 半边（2543 行）：右侧栏标签页、大屏画布、属性面板
cordis.patch.yml      bundle patch：figma-mcp + figma-workbench 两行
package.json          manifest（dsh.bundle.patch / dsh.client / engines）
locale/{zh,en}.json   插件显示名与描述
deploy/set-token.mjs  凭据写入脚本
skills/               4 个给模型看的操作手册
docs/                 设计记录与实测报告
```

### 文档

| 文件 | 内容 |
|---|---|
| [docs/DETAIL.zh.md](docs/DETAIL.zh.md) | 插件能力与设计取舍（插件详情页） |
| [docs/DEPLOY.zh.md](docs/DEPLOY.zh.md) | 部署到其他机器的完整步骤与排错 |
| [docs/FEASIBILITY.md](docs/FEASIBILITY.md) | 可行性评估：链路实测、能力边界、阻塞问题 |
| [docs/QUOTA.md](docs/QUOTA.md) | Figma 配额机制与 REST 分流方案 |
| [docs/STAGE.md](docs/STAGE.md) | 大屏画布的实现记录（v1–v10） |
| [docs/GENUI-PATCH.md](docs/GENUI-PATCH.md) | 与本插件无关的本机补丁记录 |

### 技能

`skills/` 下 4 份 SKILL.md 是给模型看的操作手册，不是运行时依赖。它们描述**怎么用**本插件暴露的能力，以及哪些做法会出错。内容以实际验证过的行为为准。

---

## English

### What it is

A DSH bundle (`@local/dsh-figma-mcp`) that brings Figma into DeepSeek Harness over two separate transports:

| Transport | Endpoint | Credential | Provides |
|---|---|---|---|
| MCP | `https://mcp.figma.com/mcp` | `FIGMA_MCP_TOKEN` | 56 `mcp__figma__*` tools: design context, screenshots, variables, libraries, Code Connect, comments, motion; writes via `use_figma`; diagram/image/vector/shader generation |
| REST + Plugin API | `https://api.figma.com/v1` | `FIGMA_PAT` (optional) | Right-sidebar panel and the `figma_workbench` tool: project list, frame tree, per-frame previews, property read/write, proposal approval, undo |

They stay apart because their credentials differ: the MCP OAuth token carries only the `mcp:connect` scope and returns `403 Invalid scope` against REST, which needs a PAT. Without a PAT the panel falls back to "paste a Figma link"; reading and writing still work.

### Why a write takes two steps

`use_figma` runs arbitrary Plugin API code inside the Figma process with no sandbox, so one mistaken call can ruin a whole board. Writing is therefore split:

```
propose (records only, writes nothing) → diff in the panel → a human presses Apply → applyProposal (writes)
```

Before writing, the prior value of every touched property is snapshotted; `undo` replays it. Verified on a real file: changing a divider's fill and then undoing restored the node's `fills` exactly, including its original variable binding.

### Install

Requires DSH `>=0.2.2-rc.5 <0.3.0` and Node `>=20`.

```bash
git clone https://github.com/zjx-su/dsh-figma-plugin.git
cd dsh-figma-plugin
# Then in DSH: sidebar → Plugins → Add plugin → pick this directory
```

One line, on DSH 0.2.2-rc.5 and later:

```bash
dsh plugin add github:zjx-su/dsh-figma-plugin
```

Or pack it for another machine:

```bash
npm pack --pack-destination .
# → local-dsh-figma-mcp-1.2.0.tgz
```

### Credentials

Both go into the `refs:` section of `~/.dsh/.credentials.yaml`, or through `deploy/set-token.mjs`.

**`FIGMA_MCP_TOKEN`** (required) — Figma's remote MCP is OAuth-only and admits only catalog clients (VS Code, Cursor, Claude Code, Codex), so sign in with one of them and copy the access token:

```bash
claude mcp add --transport http figma https://mcp.figma.com/mcp
claude mcp login plugin:figma:figma
node deploy/set-token.mjs --from-claude
```

It lasts about **90 days**. When it expires every Figma tool fails authentication: log in again, re-run the script, restart DSH. The panel warns 14 days ahead.

**`FIGMA_PAT`** (optional) — only the project list and REST image rendering need it. Create one at Figma → Settings → Security → Personal access tokens with `file_content:read`.

```bash
node deploy/set-token.mjs --pat figd_your_pat_here
```

### Usage

Panel: a **Figma** entry appears in the left sidebar; open it, paste a `figma.com` link or file key, press Enter. `Ctrl+scroll` zooms, left-drag pans, and the properties panel on the right is editable and undoable.

Agent-side tool:

```
figma_workbench action=status
figma_workbench action=describeFile fileKey=<key>
figma_workbench action=screenshot fileKey=<key> nodeId=2:43 maxDimension=2560
figma_workbench action=propose changes=[{"op":"setFill","nodeId":"2:43","to":"#ff0000"}]
figma_workbench action=applyProposal id=<id>
```

Full action list: `status` `listProjects` `describeFile` `screenshot` `renderNodes` `inspectNode` `pickNode` `hitMap` `editNode` `undoEdit` `renderMany` `fileVersion` `outline` `propose` `listProposals` `discardProposal` `applyProposal` `undo` `undoState`.

### Limitations

- **MCP read quota** — Figma meters read tools (`get_metadata`, `get_screenshot`, `get_design_context`) per seat: 20/month on Starter with a View seat. The plugin routes image reading to REST to save that quota, but writes and `use_figma` still spend it.
- **90-day token** — no automatic renewal; sign in again by hand.
- **No live sync** — Figma gives MCP no push channel, so the panel polls `version` / `lastModified`.
- **One file at a time** — a cross-file batch means binding a new `fileKey` each time.
- **Avoid whole pages on large files** — `get_design_context` returns enormous output; the panel reads one frame at a time.
- **Writes have no sandbox** — `use_figma` runs arbitrary Plugin API code, which is exactly why approval is two steps.
- **The proxy covers half the surface** — `proxyUrl` applies to `figma_workbench`'s MCP calls only; the 56 `mcp__figma__*` tools go through DSH's own `dsh-mcp-client`.

### Layout

```
index.js              Host half (1910 lines): MCP client, REST client, service, loopback route, tool registration
client.js             Client half (2543 lines): sidebar tab, full-page canvas, properties panel
cordis.patch.yml      Bundle patch: the figma-mcp and figma-workbench rows
package.json          Manifest (dsh.bundle.patch / dsh.client / engines)
locale/{zh,en}.json   Display name and description
deploy/set-token.mjs  Credential writer
skills/               Four agent-facing playbooks
docs/                 Design records and measurement reports
```

### Docs

| File | Contents |
|---|---|
| [docs/DETAIL.md](docs/DETAIL.md) | Capabilities and design tradeoffs (the plugin detail page) |
| [docs/DEPLOY.zh.md](docs/DEPLOY.zh.md) | Deploying to another machine, with troubleshooting (Chinese) |
| [docs/FEASIBILITY.md](docs/FEASIBILITY.md) | Feasibility assessment: measured links, boundaries, blockers (Chinese) |
| [docs/QUOTA.md](docs/QUOTA.md) | Figma's quota model and the REST split (Chinese) |
| [docs/STAGE.md](docs/STAGE.md) | Full-page canvas implementation record, v1–v10 (Chinese) |

---

## License

MIT
