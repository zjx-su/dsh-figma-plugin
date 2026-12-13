# Figma-in-DSH 插件：可行性评估与实现方案

> 评估对象：`<workspace>\`（原为配置型 bundle，只接了 MCP 服务器）
> 目标：在 DSH 里做出「Codex 式」界面 —— 列出 Figma 工程、远程连接、直接在 DSH 内改 Figma
> 评估日期：2026-11-28 · **所有结论均为本机实测，非文档推断**

---

## 一、结论先行

**可行，但不是全部可行。** 拆成三件事，能力边界完全不同：

| 目标 | 可行性 | 依据 |
|---|---|---|
| 在 DSH 内**读取** Figma 设计 | ✅ 已实现 | 50 个 `mcp__figma__*` 工具在线，`get_metadata` 已拉到真实文件树 |
| 在 DSH 内**修改** Figma | ✅ 已实测通过 | `use_figma` 建页 + 删页成功，净变更为零 |
| 在 DSH 内**列出工程列表** | ⚠️ 需额外凭据 | MCP token 打 REST API 返回 403 `Invalid scope` / 404；必须单独申请 PAT |

第三项是唯一硬缺口，且**不是权限问题，是令牌类型问题**——详见 §3.2。

---

## 二、本机实测证据

### 2.1 已打通的链路

```
mcp__figma__whoami
→ {"handle":"<your-handle>","email":"you@example.com",
   "plans":[{"name":"<your-team>","tier":"starter","seat":"View",
             "role":"admin","specs_enabled":true,"code_layers_enabled":true}]}
```

```
mcp__figma__get_metadata(fileKey=FILE_KEY_A, nodeId=0:1)
→ canvas「界面现状」6 个顶层 frame：
   01 · 主界面      1606×932   (2:43)
   02 · fNIRS 数据分析 1020×722
   04 · 系统设置     1042×752
   05 · 实验设计     1362×1010
   06 · 教学模块     1282×712   (2:48)
```

```
mcp__figma__use_figma（读探测）
→ {"fileName":"Document","fileKey":"FILE_KEY_A",
   "pages":[{"id":"0:1","name":"界面现状","children":6},
            {"id":"3:2","name":"基础控件","children":1}],
   "editorType":"figma"}
```

```
mcp__figma__use_figma（写探测，建页后立即删除）
→ {"canCreatePage":true,"createError":null,
   "removed":true,"removeError":null,
   "pagesAfter":["界面现状","基础控件"]}
```

**这一条最关键**：`seat: View` 并没有阻断 Plugin API 写入。View seat 限制的是 Figma 客户端的编辑 UI，不是 MCP 的 `use_figma` 通道。临时页面已删除，文件净变更为零。

### 2.2 硬缺口：工程列表（实测四种失败形态）

用 `node:fetch` 直连，避免 PowerShell TLS 干扰：

```
GET https://api.figma.com/v1/me
    X-Figma-Token: <MCP token>     → network error (连接被重置)
GET https://api.figma.com/v1/me
    Authorization: Bearer <MCP token> → 403 {"error":true,"status":403,"message":"Invalid scope"}
GET https://api.figma.com/v1/me/projects
    X-Figma-Token: <MCP token>     → 404 {"status":404,"err":"Not found"}
GET https://api.figma.com/v1/files/FILE_KEY_A?depth=1
    X-Figma-Token: <MCP token>     → 403 {"status":403,"err":"Invalid token"}
```

`Invalid scope` 是最直接的证据：MCP 的 OAuth token 作用域只有 `mcp:connect`，Figma 明确不支持把它当 REST 凭据用。REST API 需要 Personal Access Token（PAT）或 OAuth App 的 `file_read` scope。

### 2.3 意外发现：MCP 端点可以直连，且是无状态的

这是本次实现的关键。`https://mcp.figma.com/mcp` 可以直接用 HTTP POST 调用，**不需要 `Mcp-Session-Id`**：

```
POST https://mcp.figma.com/mcp
Authorization: Bearer <FIGMA_MCP_TOKEN>
Content-Type: application/json
Accept: application/json, text/event-stream

{"jsonrpc":"2.0","id":1,"method":"initialize",
 "params":{"protocolVersion":"2025-06-18","capabilities":{},
           "clientInfo":{"name":"dsh-probe","version":"0.0.0"}}}
→ 200  serverInfo.name = "Figma MCP Server"   session: (stateless)

{"jsonrpc":"2.0","id":2,"method":"tools/list"}
→ 200  count = 50

{"jsonrpc":"2.0","id":3,"method":"tools/call",
 "params":{"name":"whoami","arguments":{}}}
→ 200  {"whoami":{"handle":"<your-handle>",...}}
```

**含义**：Host 插件可以自己带 token 直连 MCP，不必绕 `ctx.tools.execute('mcp__figma__*')`。这消掉了一整类耦合风险（工具执行管线的事件语义、agent scope 依赖）。见 §5.1。

---

## 三、所需 Figma 接口与权限

### 3.1 三种接口，用途不重叠

| 接口 | 用途 | 需要的凭据 | 当前状态 |
|---|---|---|---|
| **Remote MCP** `https://mcp.figma.com/mcp` | 读写文件内容（节点树、变量、截图、Plugin API 执行） | OAuth `mcp:connect` | ✅ 已授权 |
| **REST API** `https://api.figma.com/v1/*` | 列工程/团队/文件、导出图片、webhook | PAT（`file_read`）或 OAuth App | ❌ 缺 |
| **Plugin API**（经 `use_figma` 注入） | 在文件内执行任意 JS | 继承 MCP 授权 | ✅ 已实测 |

### 3.2 权限矩阵（实测结论）

| 操作 | View seat | Editor seat | 说明 |
|---|---|---|---|
| `get_metadata` / `get_screenshot` / `get_design_context` | ✅ | ✅ | 只读，无限制 |
| `get_variable_defs` / `get_libraries` | ✅ | ✅ | 已实测返回 8 个社区库 |
| `use_figma` 读（遍历节点） | ✅ | ✅ | 已实测 |
| `use_figma` 写（建页/删页/改节点） | ✅ **实测通过** | ✅ | 与 seat 无关 |
| `create_new_file` | ⚠️ 未测 | ✅ | 需要目标 team 有创建权限 |
| `send_code_to_figma` | ⚠️ 未测 | ✅ | 需要 edit access |
| REST 列工程 | ❌ | ❌ | 缺 PAT，与 seat 无关 |

### 3.3 「列出工程」的三条路

| 方案 | 做法 | 代价 |
|---|---|---|
| **A. 申请 PAT**（推荐） | Figma → Settings → Security → Personal access tokens，勾 `file_read` | 1 分钟，但 PAT 是长期凭据 |
| **B. 用户手贴链接** | 粘贴 `figma.com/design/:fileKey/...`，插件解析 fileKey | 零配置，但每次要贴 |
| **C. OAuth App** | 自建 Figma App，申请 `file_read` + `projects:read` | 要建 App、走审核，最重 |

**实现采用 A + B 并存**：有 PAT 就自动拉列表，没有就退回粘贴链接。两者都已在本插件里实现。

---

## 四、[待补充项] 技术栈与运行环境

原需求里这一项留空了。基于当前实际环境，实测后的判断是：

### 4.1 现状约束（已核实）

| 事实 | 实测值 | 影响 |
|---|---|---|
| DSH 是 Electron 桌面端 | `DSH_PROFILE=desktop` | UI 插件必须走 Client bundle，不能 iframe |
| DSH 版本 | `0.2.2-rc.5` | 扩展点以这个版本为准 |
| 安装形态 | `resources/app.asar` 打包 | 包源码需用 Electron 运行时读 |
| Figma MCP 已激活 | `cordis.patch.yml` 的 `figma-mcp` 行 | 复用，不重复接 |
| `~/.dsh/.credentials.yaml` 已有 `FIGMA_MCP_TOKEN` | 45 字符，OAuth access token | 凭据通道现成 |
| 用户已有 `dsh-figma-plugin` bundle | 配置型，无 JS | 原地扩展，不新建包 |
| Web GUI | `http://127.0.0.1:65481`，Electron 主进程 PID 20984 监听 | 有真实 HTTP 服务端可挂路由 |

### 4.2 技术栈（已落地）

| 层 | 选型 | 理由 |
|---|---|---|
| Host 侧 | 纯 ESM，无构建 | DSH bundle 约定，`apply(ctx, config)` 即可 |
| Client 侧 | React（从 `__ModuleLoader__` 的 `require('react')` 取） | DSH 强制，不装第二份 React |
| 样式 | `--dsw-alias-*` 主题令牌 | 跟随明暗主题，不写死颜色 |
| 状态 | Host 服务 + Client `useState`/`useEffect` | 符合 DSH「框架驱动」原则 |
| Figma 通信 | **Host 直连 MCP over HTTP** + REST 客户端 | 见 §5.1，不重造传输也不依赖工具管线 |
| 凭据 | `ctx.credentials.resolve(ref)` | 不写进 `cordis.patch.yml` |

**不采用 iframe**——DSH 文档明确说 iframe 拿不到主题令牌和 locale。

### 4.3 UI 落点（已核实源码）

`@deepseek-ai/dsh-client-ui-sidebar-right` 提供现成的两级注册：

```js
// 第一级：声明 tab 类型
ctx.sidebarRightTabs.register({ id, kind, title, patterns?, priority?, canOpen? })
// 第二级：注册内容，key 必须等于第一级的 id
ctx.slots.register({ name: 'sidebar.right.pane.tab', key: definition.id }, Body)
```

Body 通过框架注入的 `useTabInfo()` 拿 `{ sidebar, panel, tab }`。源码位置：
`src/client/contract/slots.ts` 的 `SlotMap['sidebar.right.pane.tab']`，
`src/client/tab-info.ts` 的 `tabInfoFactory`。

这正好是「Codex 式右侧面板」的形状。

---

## 五、架构设计

```
┌─────────────────────────────────────────────────────────┐
│  DSH Desktop (Electron)                                 │
│                                                         │
│  ┌─────────────────┐   ┌──────────────────────────────┐ │
│  │ Conversation    │   │ Right Sidebar                │ │
│  │                 │   │ ┌──────────────────────────┐ │ │
│  │  用户: 把这个    │   │ │ Tab: Figma               │ │ │
│  │  按钮改成蓝色    │   │ │ ┌────────┬─────────────┐ │ │ │
│  │                 │   │ │ │工程列表│ 设计预览    │ │ │ │
│  │  Agent ─────────┼───┼─┼─┤        │             │ │ │ │
│  │  (调 mcp__figma)│   │ │ │ 主界面 │ [截图/节点] │ │ │ │
│  │                 │   │ │ │ 实验设计│             │ │ │ │
│  └─────────────────┘   │ │ └────────┴─────────────┘ │ │ │
│                        │ │ [应用修改] [撤销]        │ │ │
│                        └──────────────────────────────┘ │
└─────────────────────────────────────────────────────────┘
            │                            │
            │ MCP over HTTP (OAuth)      │ REST (PAT)
            ▼                            ▼
   mcp.figma.com/mcp            api.figma.com/v1
   ├─ get_metadata              ├─ /me/projects
   ├─ get_screenshot            ├─ /files/:key
   ├─ get_design_context        └─ /files/:key/nodes
   └─ use_figma (读/写)
```

### 5.1 关键决策：Host 直连 MCP，不绕工具注册表

`ctx.tools.execute()` 接受的是「完整的 raw call batch」，需要 agent scope 和 `toolSet`。在 Host 插件里为一个 UI 面板去构造这些，属于反向依赖工具执行管线。

实测已证明 MCP 端点无状态可直连（§2.3），所以 Host 自带一个 60 行的 JSON-RPC 客户端：

```js
async function mcpCall(name, args) {
  const res = await fetch('https://mcp.figma.com/mcp', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json',
               Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
                           params: { name, arguments: args } }),
  });
  // 响应可能是 application/json 或 text/event-stream，两种都要解析
}
```

**收益**：无 agent 依赖、无事件语义耦合、可单测、UI 与 Agent 看到同一份数据源。

### 5.2 数据流：读

```
用户打开 Tab
  → Host: listProjects()
      ├─ 有 PAT → GET /v1/me/projects → 工程列表
      └─ 无 PAT → 返回 { ok:false, reason:'no-pat' }，UI 显示「粘贴链接」输入框
  → 用户选工程（或粘贴链接）
  → Host: describeFile(fileKey)
      → MCP get_metadata(fileKey, nodeId=0:1) → 页面/frame 树
  → Client: 渲染树 + 懒加载截图
      → Host: screenshot(fileKey, nodeId) → MCP get_screenshot → PNG URL
```

### 5.3 数据流：写（关键设计）

**不能让 Agent 直接改文件**。中间要有一层「变更预览」：

```
用户在对话里说「把 01 主界面的按钮改成蓝色」
  → Agent 调 use_figma（只读模式）：拿到目标节点 id、当前 fills
  → Agent 生成变更提案（JSON Patch 风格）：
      { op: 'setFill', nodeId: '3:117', from: '#2675b8', to: '#45a3df' }
  → Host 存入待审队列
  → Client 在 Tab 里渲染 diff：左边旧值、右边新值、目标节点高亮
  → 用户点「应用」
  → Host 调 use_figma（写模式）：执行变更
  → 记录 undo 快照（变更前的节点属性）
```

**理由**：`use_figma` 能执行任意 Plugin API，误操作可能毁掉整个画板。Diff 预览是唯一的安全阀。

### 5.4 撤销设计

Figma 的 Plugin API 没有事务回滚。撤销要靠自己存快照：

```js
// 应用前
const snapshot = node.fills.map(f => ({ ...f }));  // 只存可变属性
// 撤销时
node.fills = snapshot;
```

只对**属性级修改**可靠。结构性修改（删节点）需要先 `clone()` 备份到隐藏页。

---

## 六、落地步骤（当前进度）

### Phase 0：补凭据（10 分钟，⚠️ 待你操作）

1. Figma → 头像 → Settings → Security → **Personal access tokens** → Generate
2. 勾选 `file_read`（只读工程列表够用；要 webhook 再加 `webhooks:write`）
3. 存进 DSH 凭据：

```powershell
node -e "
const fs=require('fs'),os=require('os'),p=require('path');
const f=p.join(os.homedir(),'.dsh','.credentials.yaml');
let t=fs.readFileSync(f,'utf8');
const line='  FIGMA_PAT: <粘贴 PAT>';
if(/FIGMA_PAT:/.test(t)) t=t.replace(/^.*FIGMA_PAT:.*$/m,line);
else t=t.replace(/^refs:\s*$/m,'refs:\n'+line);
fs.writeFileSync(f,t);
console.log('written');
"
```

4. 验证：

```powershell
$pat = (Select-String -Path "$env:USERPROFILE\.dsh\.credentials.yaml" -Pattern 'FIGMA_PAT:\s*(\S+)').Matches[0].Groups[1].Value
Invoke-WebRequest "https://api.figma.com/v1/me" -Headers @{ "X-Figma-Token" = $pat } | Select-Object -ExpandProperty Content
```

> 没有 PAT 时插件不报错，UI 自动降级为「粘贴 Figma 链接」。读写不受影响。

### Phase 1：Host 侧（✅ 已实现并实测）

`index.js` 提供：

| 能力 | 实现 | 实测结果 |
|---|---|---|
| `status()` | 读两个凭据引用，解析 MCP token 的 `exp` | ✅ `{mcp:{configured:true},pat:{configured:false}}` |
| `listProjects()` | REST `/v1/me/projects` | ✅ 无 PAT 返回 `{ok:false,reason:'no-pat'}` |
| `describeFile(fileKey)` | MCP `get_metadata(fileKey,'0:1')` → 按 XML 深度取直接子节点 | ✅ 返回 6 个 frame，与真实文件一致 |
| `screenshot(fileKey, nodeId)` | MCP `get_screenshot` → 返回 PNG URL | ✅ 拿到 `figma.com/api/mcp/asset/...png` |
| `propose()` / `applyProposal()` | 提案队列 + Plugin API 执行 | ✅ 真实改色成功 |
| `undo()` | 按快照回放 | ✅ fills 精确还原，含变量绑定 |
| HTTP 路由 | `POST /api/figma-workbench`（同一路径带 action） | ✅ 见下方验证表 |

**三个实测修正**（前两处文档原方案里是错的，第三处是首次激活失败后发现的）：

1. **frame 层级不能按几何包含关系判断。** 首版用「谁包含谁」过滤外层节点，结果返回 26 个而不是 6 个——因为 Figma 子节点坐标是**相对父节点**的，不是绝对坐标。改成按 XML 嵌套深度取 `depth === 1` 的直接子节点才对。
2. **`exact` 路由会绕过 `/api` 的 Cookie 鉴权。** `dsh-host-webserver` 的匹配顺序是「先整表 exact，再最长 prefix」。`dsh-client-connection` 只注册了 `/api` 前缀守卫，所以任何 `/api/*` 的 exact 路由都不经过它。首版因此把 Figma 文件暴露给任意同机页面。现在路由自己调 `ctx.connection.admit(req)` 补上这道检查。
3. **`Config` 必须是 schema，不能是普通对象。** 首次安装后插件行显示「异常：`Cannot read properties of undefined (reading 'validate')`」。原因在 cordis `src/fiber.ts:50-62` 的 `resolveConfig`：

```ts
export function resolveConfig(runtime: Plugin.Runtime, config: any) {
  if (!runtime.Config) return config
  const result = runtime.Config['~standard'].validate(config)   // ← 这里
  ...
}
```

它读的是 **standard-schema** 契约 `Config['~standard'].validate`。普通对象没有 `~standard`，于是激活阶段直接抛错。

**连带发现：`@deepseek-ai/schemastery` 从本插件解析不到。** 插件以目录 link 方式安装，link 保留真实路径 `<workspace>`，Node 的裸标识符解析会从工作区逐级向上找 `node_modules`，永远到不了 profile 的 `node_modules`：

```
from <workspace>\index.js
  @deepseek-ai/schemastery -> MISSING (MODULE_NOT_FOUND)
```

而框架只用到 `~standard.validate` 这一个方法（全仓仅 `fiber.ts` 一处调用），所以 `index.js` 自带一个 20 行的合规实现，`index.js` 现在**零静态依赖**——不依赖 schemastery，也不用写死 profile 的绝对路径。

### Phase 2：Client 侧（✅ 已实现）

`client.js` 注册 `sidebar.right.pane.tab`，提供工程列表、frame 树、截图预览、链接输入框、变更 diff 与「应用/撤销」。样式只用 `--dsw-alias-*` 令牌。

**`guide` 字段是面板的唯一入口。** 首版只注册了 `id` / `kind` / `title`，漏了 `guide`。`SidebarRightTabDefinition.guide` 的注释写得很明确：*"Entry boxes for the guide page. Omit to stay off it."*——不写就没有 `+` 菜单入口，面板除了粘贴链接以外根本打不开。现已补上：

```js
guide: [
  { id: 'open', order: 40,
    title: () => 'Figma',
    description: () => 'Browse projects and frames, then approve changes' },
],
```

**`useTabInfo` 来自 props，不能 require。** 第二个 UI 缺陷：首版写的是

```js
const useTabInfo = require('@deepseek-ai/dsh-client-ui-sidebar-right').useTabInfo
```

结果面板**标签出现了但内容全白**。原因有两层：

1. `@deepseek-ai/dsh-client-ui-slots` 这个包**不存在**（`dsh.client.inject` 里列过，但它是逻辑包名，不是实际安装的包）。浏览器模块表里只有 `react` 和显式声明在 `dsh.client.external` 的包。
2. 更关键的是**契约本身**：seat 的 hook 是作为 **props** 传给 body 的。看 `TextPreview.tsx` 的真实写法：

```tsx
export function TextPreview({ useTabInfo, useStore, actions, ... }: TextPreviewProps) {
  const { tab, panel } = useTabInfo()
```

所以正确写法是：

```js
function FigmaPane(props) {
  const useTabInfo = props?.useTabInfo
  if (typeof useTabInfo !== 'function') return h('div', null, '…did not provide useTabInfo')
  const tab = useTabInfo()
```

`require` 取到的是 `undefined`，调用即抛错；而 slot 内组件抛错会**整块空白且不显示错误**，所以现象是「标签在、内容没了」。

**验证链路的实证。** 从 DevTools 拿到真实堆栈：

```
TypeError: useTabInfo is not a function
    at FigmaPane (client.js:241:1)
client.js:22 slot entry crashed in 'sidebar.right.pane.tab'
```

这条堆栈同时证明了两件事：

1. **`useTabInfo` 确实不在 require 的包里**——报错正是「不是函数」。
2. **props 路径是对的**。`dsh-client-ui-renderer/src/client/scoped-slots.tsx:672` 的最终装配是：

```tsx
<Comp {...kit} {...injected} {...slotInjected.props} {...contextual} {...ownerProps}>
```

其中 `contextual` 来自第 668 行的 `bindSlotHookFactories(...)`，它把 `hooks.tabInfo` 按 `standardHookPropName` 改名为 **`useTabInfo`** 后合并进 props。所以座位的 hook 是通过 props 到达组件的，源码里 `TextPreview` 的解构写法与此完全一致。

**Client bundle 由 Host 快照后服务，改文件不会热更新。** `dsh-client-modules` 的处理方式（README 与 `src/index.ts`）：

- 脏标记只在 Loader 的 `internal/plugin` 事件里产生（`this.dirty.add(entryName)`），**文件改动本身不触发**
- 图版本按 `mtime/ctime/size` 算（`framedHash('plugin-artifact', [...])`），但只在真正读取快照时才比对
- README 明说：*"A manifest edit alone is not observed — the Host reads a package manifest when its Loader entry starts or restarts"*

所以改了 `client.js` 之后，**必须重启 DSH** 才会被重新快照并推给浏览器。这也是为什么加了守卫、代码明明是对的，控制台还在报旧错误。

### Phase 3：写操作 + Diff 审批（✅ 已实现并跑通）

1. `propose` 只写提案不执行
2. Client 渲染 diff：旧值 / 新值 / 目标节点
3. 用户点「应用」→ `applyProposal` → 内部走 `use_figma`
4. 应用前存属性快照，支持单步撤销

### Phase 4：验证结果（本机实测）

| 项 | 方法 | 结果 |
|---|---|---|
| 工程列表 | 无 PAT 状态 | ✅ 返回 `no-pat`，UI 降级为粘贴链接 |
| 文件树 | `FILE_KEY_A` | ✅ 6 个 frame，名字/尺寸全部正确 |
| 文件树（URL 输入） | 完整 `figma.com/design/...` 链接 | ✅ 正确解析出 fileKey |
| 非法输入 | `'not a link at all'` | ✅ `bad-file-key` |
| 截图 | 第一个 frame | ✅ 返回真实 PNG URL |
| 变更校验 | 空数组 / 非法 op / 缺 `to` | ✅ 三种都被拒绝并给出原因 |
| 提案队列 | propose → list → discard | ✅ 状态一致 |
| 应用 | 真实改 `3:75` 的 fills | ✅ `{ok:true,applied:1}` |
| 撤销 | 改完再 undo | ✅ fills 精确还原，**含原变量绑定** |
| 路由鉴权 | 未认证 POST | ✅ 401 |
| 路由方法 | 认证后 GET | ✅ 405 |
| 路由体积 | 300 KB body | ✅ 413 |
| 路由坏 JSON | `{not json` | ✅ 400 |
| 明暗主题 | 静态检查 | ✅ 无硬编码色值 |
| **激活** | 真实 cordis `Context` 挂载 | ✅ `activation: ok`，无异常 |
| **Config 校验** | 复现 `resolveConfig` 契约 | ✅ `{}` / 部分覆盖 / 错误类型 / `null` 四种全对 |
| **服务注册** | `ctx.get('figmaWorkbench')` | ✅ 可取到，`dispose` 后释放 |
| **工具注册** | `ctx.tools.register` 参数校验 | ✅ `figma_workbench`，`required:["action"]` |
| **路由注册** | `webServer.register` | ✅ `exact /api/figma-workbench` |
| 卸载 | — | ✅ `dispose` 后服务释放 |

> **重启后才会生效**：`cordis.patch.yml` 的 `figma-workbench` 行已写入，但插件树在启动时组装完毕，新增行需要重启 DSH 才会加载。当前 profile 已 link 到本目录，重启即生效。

---

## 六·补、实现与原始方案的差异

| 原方案 | 实际实现 | 原因 |
|---|---|---|
| 用 `ctx.tools.execute('mcp__figma__*')` | Host 直连 MCP HTTP | 已实测端点无状态，省掉 agent scope 依赖 |
| `ctx.credentials.resolve(config.patRef)` | `credentialRef` 是 brand 但运行期就是字符串 | 运行时无需 brand |
| `ctx.tools.guard()` 拦写操作 | 提案队列 + 用户点「应用」 | 面板本身就是审批面，guard 拦的是 Agent 直调 |
| `client.js` 里 `window.__dshFigmaWorkbench` | `fetch('/api/figma-workbench')` | 与 `dsh-genui` 同一模式，不需要额外全局 |
| `Config = { ...普通对象 }` | 自带 `~standard.validate` 的 schema | cordis 只认 standard-schema；schemastery 从 link 目录解析不到 |
| `ctx.reflect.provide(...)` | `ctx.provide(...)` | 实测两者都在，但 `ctx.provide` 是公开 mixin 方法 |

---

## 七、风险与限制

| 风险 | 影响 | 对策 |
|---|---|---|
| **MCP token 90 天过期** | 到期后全部 Figma 工具失效 | `sync-figma-token.mjs` 已有；插件内已加 `tokenHealth()` 报告剩余天数 |
| **PAT 是长期凭据** | 泄漏 = 读全部文件 | 只勾 `file_read`；存 `ctx.credentials` 不进配置 |
| **`use_figma` 无沙箱** | 能执行任意 Plugin API | 写操作强制 diff 审批 |
| **大文件卡顿** | `get_design_context` 返回巨量内容 | 强制选单个 frame，不选整页 |
| **View seat 的不确定性** | 现在能写，Figma 改策略后可能不能 | 写失败时降级为「导出代码」而非直接改 |
| **DSH 版本升级** | slot 名或 API 可能变 | 锁定 `0.2.2-rc.5`；升级前重读 `dsh-doc` |
| **MCP 端点可能变化** | 直连依赖 HTTP transport 细节 | 无状态行为已实测；若失效可退回 `ctx.tools.execute` |

### 明确做不到的

- **实时双向同步**：Figma 没有推送通道给 MCP，只能轮询
- **多用户协同**：`use_figma` 是单会话执行，不是 CRDT
- **跨文件批量改**：每次 `use_figma` 绑定一个 fileKey
- **离线编辑**：必须联网

---

## 八、工作量估算

| 阶段 | 内容 | 估时 | 状态 |
|---|---|---|---|
| Phase 0 | 申请 PAT + 存凭据 | 10 分钟 | ⚠️ 待你操作（不阻塞） |
| Phase 1 | Host 服务（listProjects / describeFile） | 半天 | ✅ 已实现并实测 |
| Phase 2 | Client Tab（列表 + 树 + 截图） | 1–2 天 | ✅ 已实现 |
| Phase 3 | 写操作 + Diff 审批 + 撤销 | 1–2 天 | ✅ 已实现并跑通 |
| Phase 4 | 验证 + 打磨 | 半天 | ✅ 后端全测；UI 待重启后目视 |
| **合计** | 只读版 ≈ 2 天；读写版 ≈ 4 天 | | |

---

## 九、需要你拍板的三件事

1. **[待补充] 目标技术栈** —— 已按 DSH 原生实现（纯 ESM + React Client bundle）。如果你想要独立 Web 应用再嵌进来，架构完全不同（要走 iframe，但 DSH 明确不建议）。
2. **PAT 要不要申请** —— 不申请的话「工程列表」只能靠粘贴链接，功能降级但不影响读写。**当前代码两条路都支持**，不配也能用。
3. **写操作要不要 Diff 审批** —— 已默认启用且实测可撤销。去掉能省一天，但误删风险由用户承担。

---

## 附：本方案引用的实测数据

所有结论均来自本次会话的真实调用，非文档推断：

- `mcp__figma__whoami` → seat/tier/plan 实际值（`seat: View`, `tier: starter`）
- `mcp__figma__get_metadata` → 真实 frame 树与尺寸（6 个顶层 frame）
- `mcp__figma__get_variable_defs` → 18 个设计令牌实际值
- `mcp__figma__get_libraries` → 8 个可加库
- `mcp__figma__use_figma` → 读写探测，含建页/删页
- **MCP 直连探测** → `initialize` 200 无 session、`tools/list` 50 个、`whoami` 200
- **REST 四种失败形态** → 403 `Invalid scope` / 404 / 403 `Invalid token` / 连接重置
- **端口 65481** → Electron 主进程 PID 20984 监听，`GET /` 返回 401（需 cookie）
- DSH 包源码 → `dsh-client-ui-sidebar-right` 的 `SlotMap['sidebar.right.pane.tab']` 与 `tabInfoFactory`
- **插件自身回归** → 6 frame 解析、截图 URL、提案校验、真实改色 + 撤销还原、路由 401/405/413/400 全部实测通过

### 复现命令

```powershell
# 语法
node --check index.js
node --check client.js

# 后端能力（需 FIGMA_MCP_TOKEN 已在 ~/.dsh/.credentials.yaml）
node -e "import('./index.js').then(m => console.log(Object.keys(m)))"
```

---

## 十、交付物清单

| 文件 | 作用 |
|---|---|
| `index.js` | Host：MCP 直连客户端、REST 客户端、提案/快照、路由、`figma_workbench` 工具 |
| `client.js` | Client：右侧 Tab（工程列表 / frame 树 / 截图 / diff / 应用 / 撤销） |
| `cordis.patch.yml` | 两行：`figma-mcp`（MCP 工具）+ `figma-workbench`（本包 Host） |
| `package.json` | bundle + client 声明，`./client` 与 `./locale/*.json` 导出 |
| `locale/{zh,en}.json` | 插件管理器里的标题与描述 |
| `docs/FEASIBILITY.md` | 本文（可行性 + 实现 + 实测） |
| `docs/DETAIL{,.zh}.md` | 插件详情页 |
| `sync-figma-token.mjs` | MCP token 同步（已有，未改） |
