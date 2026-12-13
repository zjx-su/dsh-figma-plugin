# 大屏展示设计稿：实现记录

> 日期：2026-11-30 初版 · 2026-12-04 三栏工作区 · 折叠 + 无限画布
> 2026-12-04 性能优化 17.1s→3.2s · 全量画布 · 整页单图渲染
> 2026-12-04 Plugin API 实时编辑 · **随包 skills**
> 实测于 DSH `0.2.2-rc.5`


## v10：悬停检查与工作区布局（2026-12-04）

- 画布悬停显示紫色描边，以及名称、类型、宽高信息卡；点击固定到右侧属性栏，悬停不会替换已经选中的属性。
- 新增 `hitMap` 读取：首次进入顶层对象读取紧凑节点索引，后续鼠标移动在本地命中检测；32ms 节流、同参数在途请求合并，缓存最多 8 个对象、60 秒。复用原有选择子树缓存。
- 移出、拖拽、缩放、窗口尺寸变化、切页、刷新及卸载时清理悬停状态和定时器，旧异步结果不再显示。
- 主工作区注入 `layout`，进入时调用 `toggleSidebar()` 收起宿主最左栏；离开时仅在原先展开且当前仍折叠时恢复。内部的页面/图层栏仍可独立开合。
- 右栏增至 292px，增加尺寸摘要、文字样本及分组分隔；输入框增高，颜色字段统一为色块加单个输入框。选中框增加四角标记。

宿主接口依据：本机 `C:/zjx/deepseek_harness/resources/app.asar` 内 `dsh-client-ui-layout/src/client/service.ts` 的 `ILayout.toggleSidebar()`；折叠状态依据该包 AppFrame 的 `data-sidebar-collapsed` 标记。未猜测或直接修改宿主 store。

本轮仅静态复核，按用户要求未运行编译测试。重启 DSH 后需验收：悬停文本和实例、连续移动、点击后右栏保持选中、移出和拖拽清理、进入/离开 Figma 时宿主侧栏状态、颜色输入是否只显示一次。首次索引仍需网络读取，复杂形状命中精度沿用 v9 边界。

## v9：矢量画布、点击选择与刷新修复（2026-12-04）

本节描述当前改动；下文 v1–v8 中关于 PNG、不能点击、仅刷新属性的说明属于历史实现。

- 画布改用 REST `format=svg`，以 CSS 实际宽高显示，移除超过 2 倍时的 `pixelated`。文字沿用 Figma 默认的路径导出，避免依赖本机字体。设计中的位图素材仍有原始分辨率限制。
- 首屏 outline 改为深度 1；属性读取增加 `depth=1`，避免为一个属性面板下载整棵子树。同参数在途读取合并，导出 URL 缓存 60 秒；强制刷新绕过缓存。
- 单击画布按页面坐标定位顶层对象，再读取该对象的完整子树，按反向绘制顺序查找可见节点；支持隐藏、透明和矩形裁剪判断。子树缓存最多 8 项、60 秒，编辑及刷新时失效。首次点击有网络等待，重复点击复用缓存。
- 选择后显示固定 1px 选框，联动属性并展开祖先图层。移动超过 4px 视为拖拽；取消手势不触发选择。
- 编辑、撤销、Refresh 同时更新画布与图层；切页重新加载对应画布。旧文件、页面和节点请求不会覆盖新的选择。
- 外部修改仍通过 5 秒轮询检查 `version` 和 `lastModified`。轮询不重叠，隐藏窗口暂停；检测到变化后刷新画布、图层、页面/画板列表和选中属性。导出失败不会提前记录已刷新的版本。

### 验证状态

按用户要求未运行编译、测试或在线文件写入；只做代码静态复核。尚无本轮耗时数据，不能将历史 PNG 的耗时套用到 SVG。

重启 DSH 后需人工验收：首屏与切页、连续点击不同控件、放大到 300%、拖拽后单击、属性编辑和撤销、外部 Figma 修改后的同步。尤其检查参考截图中的“通道数”文字是否正确命中。

### 当前边界

这是基于 REST 快照的预览器，还不是 Figma 原生编辑器。外部修改有轮询、保存和导出的延迟；大页面 SVG 首次下载与渲染仍可能较慢。命中检测依据轴对齐包围盒，不是矢量轮廓：旋转、蒙版、不规则形状和复杂重叠的选择精度仍需后续改进；不提供原生吸附、拖动编辑、测距或多人协作。

接口依据：[Figma REST file endpoints](https://developers.figma.com/docs/rest-api/file-endpoints/)。

## 需求

参照 Codex 内嵌浏览器看 Figma 的效果，在 DSH 程序内**大屏**展示当前设计界面。

## v8：随包 skills（2026-12-04）

Codex 的 figma 插件除 `.mcp.json` 之外，还有 `skills/` 下 20 多个文档
（`figma-use`、`figma-generate-design`、`figma-generate-library`、
`figma-use-slides` 等）。那不是运行时能力，是**给模型看的操作手册** ——
说明工具怎么调、参数什么格式、哪些做法会出错。

本插件现在也有了。四个 skill，覆盖实际暴露的能力：

| Skill | 内容 |
|---|---|
| `figma-browse` | 文件/页/节点层级；outline 与整页渲染的分工；配额 |
| `figma-use` | 属性包格式、可写属性、字体加载、钳制、撤销 |
| `figma-batch-edit` | 提案审批路径、父子排序、抽样验证 |
| `figma-design-to-code` | 取真实色值、映射已有组件、验证方法 |

### 打包方式

结构照 DSH 插件的既有惯例（参照 `dsh-plugin-github`）：

```
skills/
  README.md
  figma-use/SKILL.md
  figma-browse/SKILL.md
  figma-batch-edit/SKILL.md
  figma-design-to-code/SKILL.md
```

`SKILL.md` 用 YAML frontmatter，只需两个字段：

```yaml
---
name: figma-use
description: Use before calling figma_workbench with editNode, ...
---
```

`package.json` 的 `files` 加 `"skills/**/*"`，junction 安装时目录直接可见 ——
已验证 `node_modules/@local/dsh-figma-mcp/skills` 能列出四个 skill。

### 内容原则

- **只写验证过的行为。** 每条参数说明和错误对照都来自实测，
  不是照着 API 文档抄的。比如「`x` 给字符串会存成 NaN」是跑出来的。
- **区分能写和不能写。** `figma-use` 明确列出 `characters` 需要先
  `loadFontAsync`，而 `fillBound` / `componentId` 在属性面板是只读的。
- **不写没实现的能力。** Codex 的 `figma-generate-library`、
  `figma-use-slides` 覆盖的是本插件没有的写入方法，所以没写 ——
  写了会误导模型去调用不存在的操作。

`skills/README.md` 里说明了这个取舍。

## v7：Plugin API 实时编辑（2026-12-04）

用户要求对齐 Codex 插件的两项能力：**操控界面内任意控件**、**实时更新界面**。

### Codex 怎么做到的

查 `<codex-home>\plugins\cache\openai-curated-remote\figma`：

```
25.0.0/.mcp.json  →  { "mcpServers": { "figma": { "url": "https://mcp.figma.com/mcp" } } }
25.0.0/skills/    →  figma-use / figma-generate-design / ...
```

**全是 skills 文档，没有实现代码。** 一半以上篇幅在讲 `use_figma` 这个 MCP 工具。

`use_figma` 不是读取接口 —— 它在 **Figma 进程内执行 Plugin API**。这就是答案：
写入发生在 Figma 自己身上，用户打开的画布**立刻**变化，不需要轮询、不需要重新渲图。

### 两个阻塞问题，都解决了

**问题 1：CloudFront 拒绝请求**

直连 POST `mcp.figma.com/mcp` 返回 `400 Bad Request`（HTML 错误页，不是 JSON-RPC 错误）。

原因：缺 `MCP-Protocol-Version` 头。CloudFront 在请求到达 Figma 代理之前就拒了。

```js
'MCP-Protocol-Version': '2025-06-18'
```

**问题 2：Node 的 fetch 不走系统代理**

本机 `mcp.figma.com` 只能通过代理访问，直连在 TLS 握手阶段就 `ECONNRESET`。

而 Node 内置 fetch（undici）**不读** `HTTPS_PROXY` 环境变量，`undici` 也无法从插件目录 require。

解法是自己开 CONNECT 隧道：

```
http.request({ method:'CONNECT', path:'mcp.figma.com:443' })  →  200 Connection established
  → tls.connect({ socket })
    → https.request({ createConnection: () => socket })
```

代理地址从 WinINET 注册表读（`ProxyServer`），因为那才是 Windows 上代理真正注册的地方。

实测三种路径：

| 路径 | 结果 |
|---|---|
| Node fetch 直连 | `ECONNRESET` |
| Node fetch + `HTTPS_PROXY` | `ECONNRESET`（undici 不读） |
| **手动 CONNECT 隧道** | **HTTP 200，3.8s** |

### 新增能力

**Host**（`index.js`）

| 方法 | 作用 |
|---|---|
| `sessionFor(fileKey)` | 每个文件缓存一个 MCP sessionId，`use_figma` 必需 |
| `editNode(fileKey, nodeId, props)` | 任意节点任意属性，返回 `before` 供撤销 |
| `undoEdit()` | 回滚最近一次直接编辑 |
| `editProgram(nodeId, props)` | 生成 Plugin API 脚本；处理字体加载、逐属性容错 |

与旧的 `applyProgram` 区别：旧的是固定 op 列表（setFill/setText/...），
新的是**通用属性包**，任何 Plugin API 可写属性都能设 —— `x`/`y`/`width`/`height`/
`cornerRadius`/`opacity`/`visible`/`characters`/`fills`/`strokes` 等等。

**Client**（`client.js`）

属性面板从只读改成可编辑：

- 数值框 `blur` 或 `Enter` 提交，`Escape` 取消
- 颜色接受 `#rgb` / `#rrggbb` / `#rrggbbaa`
- 提交后**重新读取节点**，因为 Plugin API 会钳制值（如负宽度），
  面板要显示文档真实的状况而不是发出去的值
- 工具栏加 `Undo` 按钮

按 kind 强制类型转换是必需的：Plugin API 很严格，
把字符串 `"120"` 赋给 `x` 会存成 `NaN` 并静默损坏节点。

### 验证

真实 Figma 文件端到端跑通：

```
1. create_session          → 9653f922-...
2. 读原始状态               → { x:80, y:1092, opacity:1 }
3. editNode 改 3 个属性     → ok, skipped: []
                            before: { x:80, y:1092, opacity:1 }
                            after : { x:130, y:1122, opacity:0.85 }
4. 独立读回（模拟客户端）    → { x:130, y:1122, opacity:0.85 }   实时生效 PASS
5. undoEdit 还原            → { x:80, y:1092, opacity:1 }      完全还原 PASS
6. 改 fill 颜色             → ok
```

### 现在与 Codex 的差距

| | Codex 插件 | 本插件 |
|---|---|---|
| MCP 端点 | `mcp.figma.com/mcp` | 同一个 |
| 写能力 | `use_figma` Plugin API | **同一条路径** |
| 改属性 | ✅ | ✅ |
| 实时反映到 Figma 画布 | ✅ | ✅ |
| 全量画布 | 整页渲染 | ✅ 整页渲染 |
| 自动刷新 | 无 | 5 秒轮询 `version` |

**差距基本抹平了。** 剩下的差异是 Codex 把 20 多个 Figma skill 打包成文档
（`figma-use`、`figma-generate-design` 等），那是给模型看的操作手册，
不是运行时能力 —— 需要时可以把同样思路写成本仓的 skill。

## v6：整页单图（2026-12-04）

### 之前的误判

用户两次说「这就是 Codex 的 figma 插件」，我先认定是 Figma 客户端本身，
又猜是逐帧渲染后拼接。都错了。

查 Codex 插件实际配置：

```
<codex-home>\.tmp\plugins\plugins\figma\.mcp.json
  { "mcpServers": { "figma": { "url": "https://mcp.figma.com/mcp" } } }
```

**MCP 地址和本插件完全一样。** 差别不在传输层，在于**渲染什么节点**。

用户截图显示 8% 缩放展示整页 —— 换算下来正是一张约 7000px 宽的图。
验证：

```bash
GET /v1/images/:key?ids=48:1102&format=png&scale=1
```

得到 **7357 × 4560，1.03 MB** 的一张图，版式与用户截图完全一致。

### 结论：整页渲染，不是逐帧拼接

`/v1/images` 接受**任意节点 id**，包括 `CANVAS`（页面）。
Figma 服务端渲染器会把整页所有 frame 画在同一张图上，
**位置由渲染器保证，天然对齐**。

这比逐帧拼接好在三个维度：

| | 逐帧拼接（v5 做法） | 整页单图（v6） |
|---|---|---|
| 请求 | 1 次批量 + 32 张下载 | **1 次** |
| 数据量 | 0.91 MB（32 张） | **1.03 MB（1 张）** |
| 对齐 | 靠坐标计算，可能漂移 | **渲染器保证** |
| 解码 | 32 次 | **1 次** |
| DOM 节点 | 32 个 div + 32 个 img | **1 个 img** |
| 缩放 | 每帧重算 | **浏览器缩放 1 个元素** |

代码因此大幅简化：不再需要 `bounds` 计算、不再需要 `thumbs` 映射、
不再需要每帧定位。画布就是一张图。

```js
// 之前：32 个 div，每个算 x/y/w/h
// 现在：
h('img', { src: pageImage, width: pageSize.width * zoom, ... })
```

### Codex 快的真正原因

| 层 | Codex | 本插件 |
|---|---|---|
| 传输 | MCP (mcp.figma.com) | 同一地址，或 REST |
| 渲染对象 | **整页节点** | **整页节点（已对齐）** |
| 更新 | 无自动刷新 | 5 秒轮询 `version` |

也就是说：**用户截图里那个「快」，本插件现在也能达到** ——
因为快的来源是「只渲染一张图」，不是 Codex 有什么特殊通道。

### 仍然做不到的

Figma 客户端本身的**拖拽实时跟随**做不到，因为那是本地文档 + 本地 canvas。
本插件是「请求 → 等服务端渲图 → 下载」，最短也是秒级。

但「一屏看全部 + 秒级刷新」已经和截图一致。

## v5：全量画布与实时更新（2026-12-04）

用户问：为什么 Figma 桌面客户端能一屏显示全部界面、还特别快、还能实时跟随编辑。

答案分两部分 —— 一部分能追，一部分是架构决定的追不上。

### 能做到的部分

**1. 全量画布（一个 transform 铺完整页）**

之前每次只渲染选中那一个 frame。现在一次拿到全部 32 个的缩略图，
按 Figma 里的**真实坐标**铺在同一个平面上：

```
页面边界：(-7237,-2660) → (6228,5687)，13465 × 8347
01 · 主界面        x=80    y=80    1606×932
02 · fNIRS 分析    x=1766  y=80    1020×722
03 · EEG 分析      x=80    y=1092  1020×722
```

平面 centred + `effectiveZoom` 一次变换定位整页，每个 frame 只算自己的偏移。
所以布局和图里完全一致，不是排成列表。

**2. 批量渲染**

`/v1/images/:key?ids=a,b,c,...` 一次渲染一个列表：

| | 32 个 frame |
|---|---|
| 一次批量请求 | **1.0 s**，拿到 32/32 |
| 逐帧单独请求 | 32 × 往返延迟 |

`scale: 0.5` 的缩略图总共 **0.91 MB，平均 29 KB/张**。

**3. 实时更新**

`describeFile` 现在返回 Figma 的 `version`（单调递增的文件修订号）。
轮询走 `depth=1`，只读修订号：

| 请求 | 体积 | 耗时 |
|---|---|---|
| `depth=1`（轮询） | **1.5 KB** | 658 ms |
| `depth=2`（读文件） | 40 KB | 1060 ms |

5 秒轮询一次，`version` 没变就什么都不做；变了才重新批量渲染。
标签页隐藏时暂停轮询（`document.visibilityState`），不为没人看的东西花配额。

**4. 点击不再重渲**

选中某个 frame 时只读属性（`inspectNode`），**不再重新渲染 PNG** ——
画布上已经有它的缩略图，重渲只会为已经显示的像素再等几秒。

### 做不到的部分

Figma 桌面客户端快，是因为它**持有本地文档副本**：`.fig` 文件解析后存在内存里，
渲染是本地 canvas 绘制，编辑通过 WebSocket 推送增量。

REST API 每次都是 HTTP 往返 + 服务端渲图，没有增量通道。
所以这里能做到「一屏全量 + 秒级刷新」，做不到「拖拽实时跟随、60fps」。

| | Figma 客户端 | 本插件 |
|---|---|---|
| 数据源 | 本地文档副本 | REST HTTP |
| 渲染 | 本地 canvas | 服务端渲图片 |
| 更新 | WebSocket 增量推送 | 5 秒轮询 version |
| 全量显示 | 原生 | ✅ 一次批量 |
| 秒级刷新 | 实时 | ✅ 5 秒 |
| 拖拽 60fps | ✅ | ❌ 架构限制 |

想要真正的实时，唯一路径是 Figma Plugin API（在 Figma 里跑代码，有实时事件），
但那要求用户装一个 Figma 插件、且插件只能操作打开的那个文件。

## v4：加载性能（2026-12-04）

用户反馈「当前加载特别慢」。测下来根因很明确：`outline` 请求**没带 `depth`**，
Figma 因此返回整页完整子树 —— 包括每个节点的几何、填充、描边、子节点。

同一页面（`48:1102`，32 frames）实测：

| 请求 | 数据量 | 耗时 |
|---|---|---|
| 无 `depth`（旧） | **8.55 MB** | **17.1 s** |
| `depth=7` | 4.39 MB | 9.4 s |
| `depth=4`（新，首屏） | **1.62 MB** | **3.2 s** |
| `depth=3` | 0.88 MB | 4.8 s |
| `depth=2` | 0.23 MB | 3.1 s |

图层树只画名字和层级，几何数据全被丢掉 —— 之前是在为看不见的东西付费。

### 三处改动

**1. 请求带 `depth`**

```js
const depth = Math.min(8, maxDepth + 1);
`/files/${key}/nodes?ids=${id}&depth=${depth}`
```

多要一层是为了让 `hasChildren` 准确，但不去拉孙节点。

**2. 首屏只读浅层，展开时按需加载**

`maxDepth: 3` 是首屏预算，不是树的上限。面板打开时所有行都是折叠的，
深层节点根本不在屏幕上。展开某行时才拉那个子树并拼接进扁平列表。

拼接规则：父行的子节点是紧随其后、depth 大一的那一段连续行。
用扁平数组而非嵌套，这样现有的可见性遍历不用改。

实测拼接正确性（真实 Figma 数据）：
- 子节点紧跟父行之后 ✓
- 无重复行 ✓
- 幂等（重复拼接不变化）✓

**3. 60 秒缓存**

`outlineCache` 按 `fileKey|nodeId|depth` 缓存，上限 32 条。
切页再切回来、或面板重挂载时直接命中，不再等 2–5 秒。

**4. 首屏并行**

`loadOutline` 与首帧 `show()` 同时发起，不是等 outline 回来再渲染。
两者打的是不同端点，串行会把慢的那个的延迟加到快的上面。

**5. 渲染倍率 2 → 1**

1440px 的 frame 在 scale 1 已经是 1440px 宽。之前每次选中都付 2× 位图的代价，
换来的是 fit 视图直接丢弃的像素。

### 结果

| | 旧 | 新 |
|---|---|---|
| 首屏数据量 | 8.55 MB | 1.62 MB（5.3× 更小）|
| 首屏耗时 | 17.1 s | 3.2 s（5.4× 更快）|
| 二次访问 | 2–5 s | 命中缓存，即时 |

节省 13.9 秒。

## v3：可折叠 + 无限画布（2026-12-04）

三栏固定布局把画布挤在中间，看一张 1606px 的图要反复缩放。
这一版把左右两栏做成可折叠，并把中间从「滚动容器」换成**无限画布**。

```
折叠后：
┌──┬──────────────────────────────────────────┬──┐
│» │  32 frames      [+][−][Fit]  72%         │« │
│  ├──────────────────────────────────────────┤  │
│  │  · · · · · · · · · · · · · · · · · · ·   │  │
│  │  · · · · ┌──────────────┐ · · · · · · ·   │  │
│  │  · · · · │              │ · · · · · · ·   │  │
│  │  · · · · │   artboard   │ · · · · · · ·   │  │
│  │  · · · · │              │ · · · · · · ·   │  │
│  │  · · · · └──────────────┘ · · · · · · ·   │  │
│  │  · · · · · · · · · · · · · · · · · · ·   │  │
└──┴──────────────────────────────────────────┴──┘
```

### 折叠

- 左右栏各有一个 `«` / `»` 按钮，折叠后剩 34px 竖条，点它展开。
- 折叠状态存进 `workbenchMemory`，切走再回来保持。
- 折叠后画布变宽，`fitZoom` 通过 `ResizeObserver` 重新测量并重算，
  不是靠窗口 resize 事件（折叠不触发 resize）。

### 无限画布

旧实现是 `overflow: auto` 的滚动容器 + `width: N%` 缩放，
放大后滚动条范围有限，且百分比宽度会**非等比拉伸**图片。

新实现是**平移平面**：

```
viewport  overflow:hidden, 点阵背景
  └ plane  position:absolute; left:50%; top:50%; width:0; height:0
      └ img  position:absolute; translate(-50%,-50%)
             width = natural.width * effectiveZoom
```

- `pan = {x, y}` 是图像中心相对视口中心的偏移，**没有边界钳制**，
  所以往任意方向都能一直拖。
- `zoom === null` 表示「fit」，由 `natural` 尺寸和视口尺寸实时算出，
  不存具体数值 —— 折叠、改窗口大小都自动跟着变。
- 平面是 0×0 的，内容用 `translate(-50%,-50%)` 居中，
  所以任何缩放比例下都不依赖父容器尺寸。

### 交互

| 手势 | 行为 |
|---|---|
| 左键拖拽 | 平移（Pointer Events，全程监听） |
| Ctrl/Cmd + 滚轮 | 以光标为锚点缩放 |
| 普通滚轮 / 触控板 | 平移（`deltaX`/`deltaY` 直接加进 pan） |
| 工具栏 `+` / `−` | 以视口中心为锚点缩放 |
| `Fit` | 重置为 fit 并居中 |

普通滚轮也 `preventDefault`，否则页面会跟着滚，整个面板跑掉。

### 缩放锚点公式

这是最容易写错的一处，第一版就写反了符号，导致缩放时画面漂移 70–188px。

图像中心画在 `视口中心 + pan`，图像偏移 `i` 的点落在 `center + pan + i * zoom`。
要让屏幕点 `px` 在缩放前后不动：

```
px = cx + pan' + ((px - cx - pan) / zoom) * next
=> pan' = pan * ratio + (px - cx) * (1 - ratio)      ratio = next / zoom
```

注意是 `(1 - ratio)`，不是 `(ratio - 1)`。

用 16 项数值测试验证（`_canvas-math` 已删除，逻辑见下）：

| 用例 | 修复前漂移 | 修复后漂移 |
|---|---|---|
| 缩放 in ×3 | 69.8 px | 4.0e-14 px |
| 缩放 out ×2 | 188 px | 6.4e-14 px |
| 从 fit 状态缩放 | 125 px | 0 |
| 平移后缩放 | 43.1 px | 0 |

全部 16 项通过：光标锚定 6 项、平移无钳制 2 项、折叠重算 3 项、
极限钳制 3 项、fit→显式 2 项。

## v2：三栏工作区（2026-12-04）

初版只做了「工具栏 + 单张大图 + 属性列」，看不到图层，也没法从界面里跳到某个子节点。
按 Codex 的 Figma 面板形态改成三栏：

```
┌──────────────────────────────────────────────────────────────┐
│ 页面名 / 选中节点 id                    [Open…] [Refresh]     │
├────────────┬────────────────────────────────┬────────────────┤
│ Pages      │  24 frames            [Fit] 100% │ Properties     │
│  界面现状  │                                │  节点名         │
│  新版本    ├────────────────────────────────┤  FRAME · 2:43  │
│  基础控件  │                                │                │
├────────────┤         画布（PNG）             │  LAYOUT        │
│ Layers     │                                │   Width  1606  │
│  # Frame   │                                │   Height  932  │
│   ▣ 被试…  │                                │  APPEARANCE    │
│   T CH 01  │                                │   Fill  ▮      │
│    …       │                                │                │
└────────────┴────────────────────────────────┴────────────────┘
```

### 新增 Host 能力：`outline`

图层树需要子节点，`describeFile` 只给 frame 列表，`inspectNode` 只给单个节点。
新增 `GET /v1/files/:key/nodes?ids=<page>` 的投影：

```js
service.outline(fileKey, nodeId, { maxDepth, maxRows })
  -> { ok: true, nodeId, rows: [{ id, name, type, depth, hasChildren }], truncated }
```

`flattenOutline` 深度优先展平，`projectOutlineRow` 只保留 5 个字段。
`maxDepth` 默认 6、上限 12；`maxRows` 默认 600、上限 2000。

**实测载荷**（11 棵真实节点树，depth=6 / rows=600）：

| Frame | 行数 | 最大深度 | 载荷 |
|---|---|---|---|
| 129:2107 采集·事件 | 280 | 6 | 26.4 KB |
| 48:1474 数据分析 | 287 | 6 | 25.7 KB |
| 48:1330 数据采集 | 262 | 6 | 25.3 KB |
| 105:1475 EEG 分析 | 273 | 6 | 24.6 KB |
| 48:1607 教学模块 | 224 | 6 | 21.0 KB |
| 48:1203 实验设计 | 153 | 6 | 14.5 KB |
| 48:1105 创建实验 | 125 | 5 | 12.0 KB |
| 117:1488 被试管理 | 112 | 6 | 10.2 KB |
| 83:1089 创建实验·血氧 | 99 | 6 | 8.9 KB |
| 183:2209 系统设置 | 60 | 6 | 5.1 KB |
| 83:1468 工程类型选择 | 28 | 3 | 2.4 KB |

最大 26.4 KB，在 DSH 工具结果 48 KB 上限内，无需分页。
结构校验：1903 行合计，异常行 0（字段完整、depth 不跳级）。

### 左栏

- **Pages**：从 `describeFile` 的 frame 列表折叠得出，不额外请求。
- **Layers**：切页时拉一次 `outline`。展开/折叠只改前端 `expanded` 集合，
  不重新请求——整棵树已经在内存里。
- 可见行用「祖先全部展开」判定：`openAt` 数组按 depth 记录祖先开合状态。
- 类型字形：`FRAME #`、`INSTANCE ◈`、`TEXT T`、`GROUP ▣`、`VECTOR ✎`、`RECTANGLE ▭`。

### 中栏

画布沿用初版的 Ctrl+滚轮缩放、左键拖拽平移、Fit 复位，
但放大后不再用 `width: N%` 重排（那会把图片拉成非等比），改为按 zoom 直接设宽。

### 右栏

`InspectorPanel` 分四组：Layout / Appearance / Typography / Instance，
组头可折叠。数值用等宽小方框，`fillHex` 额外画色块。
字段定义在 `INSPECTOR_GROUPS`，`[label, key, kind]` 三元组驱动渲染。

## 为什么不学 Codex 内嵌浏览器

截图里 Codex 那个内嵌面板显示的是：

> **Figma connection could not be validated.**

Figma 对 `figma.com` 做了 `X-Frame-Options` / CSP `frame-ancestors` 限制，不允许被第三方页面 iframe 嵌入。Codex 这条路本身没跑通。

所以「和 Codex 一模一样」在这个任务里只能理解为**界面形态一致**——
三栏布局、图层树、属性面板、画布，用原生 React 画，
而不是把 figma.com 嵌进来（那在技术上做不到）。

DSH 这边更明确，`dsh-doc/references/ui-plugin.md` 写着：

> Do not serve an HTML page from the Host and embed it in an iframe: an iframe document does not receive the host's theme tokens, light/dark switching, or `ctx.locale`.

所以正确路线是**不嵌网页，直接渲染 PNG**。

## 关键实测数据

### 截图分辨率（决定清晰度）

`get_screenshot` 的 `maxDimension` 参数上限 **65536**，默认只有 1024。

对 `01 · 主界面`（1606×932）实测：

| maxDimension | 耗时 | 实际尺寸 | 体积 |
|---|---|---|---|
| 1024（默认） | 5.4s | 1024×595 | 74 KB |
| **2560** | 3.1s | **1606×932** | 108 KB |
| 4096 | 4.8s | 1606×932 | 108 KB |

**结论**：2560 就能拿到原生尺寸，再大不会放大（服务端不 upscale）。之前面板用的是默认 1024，所以看起来糊——这就是「不像大屏」的真正原因。

### 跨域可用性

```
asset host: www.figma.com
HTTP 200  content-type: image/png
access-control-allow-origin: *
cache-control: private, no-store
```

`access-control-allow-origin: *` 意味着 `<img src>` 可以直接用，**不需要把图片字节转发进 Host**。

## 实现

### 1. Host：透传 maxDimension

`index.js` 的 `screenshot(fileKey, nodeId, options, signal)` 新增 `options.maxDimension`，上限 65536，非正整数则忽略（保持工具默认）：

```js
const args = { fileKey: key, nodeId };
const maxDimension = options?.maxDimension;
if (Number.isInteger(maxDimension) && maxDimension > 0) args.maxDimension = Math.min(maxDimension, 65536);
```

路由与工具 schema 同步加了 `maxDimension` 参数。

### 2. Client：注册 `main` 槽位

`main` 是框架中央面板槽位（Conversation 就占用它），契约在
`dsh-client-ui-layout/src/client/index.ts:75`：

```ts
'main': { kind: 'keyed'; scope: 'root' }
```

注册：

```js
ctx.slots.register({ name: 'main', key: STAGE_KEY }, FigmaStage)
```

### 3. Client：注册侧栏入口

`main` 槽位是靠侧栏条目 id 选中的——`dsh-client-ui-sidebar/src/client/index.ts:58-62` 读 `sidebar.panellist` 的 `options.id`，点击时调 `ctx.layout.selectPanel(id)`。所以必须同时注册侧栏条目，否则 stage 无法到达。

对照内置实现（`dsh-client-ui-schedule`）的写法：

```ts
ctx.slots.register({
  name: 'sidebar.panellist',
  id: PANEL_ID,
  order: 10,
  locale: MANAGER_NS,
  label: () => t('panel'),   // 函数，不是字符串
}, TaskManagerIcon)          // 第二个参数是图标组件
```

两处容易错的地方：`label` 必须是函数（语言切换时重读），组件参数画的是**图标**不是页面。

### 4. 图标

Harness 的 Client 包不能当模块加载，所以图标是内联 SVG，用 `currentColor` 跟随主题：

```js
h('svg', { stroke: 'currentColor', ... }, h('rect', ...), h('path', ...))
```

## 使用

左侧栏出现 **Figma** 条目 → 点它 → 中央大屏。

- 顶部输入框粘 `figma.com` 链接或 fileKey，回车
- 下方按页面分组的按钮切换 frame
- **`Ctrl+滚轮` 缩放**，**左键拖拽平移**，工具栏有百分比读数和 `Reset`
- **记住上次打开的文件**：下次进来自动加载（`localStorage`，写失败只损失便利不影响加载）
- 加载/渲染时中央显示当前步骤（`Loading file…` / `Rendering frame…`），因为一次渲染 2–5 秒，之前只有空白看不出在等

### Left-drag pan

`grab` / `grabbing` cursors advertise it. Implementation notes:

```js
window.addEventListener('pointermove', move);
window.addEventListener('pointerup', end);
window.addEventListener('pointercancel', end);
```

Four things that are easy to get wrong:

1. **Use Pointer Events on `window`, not `mousemove` on the element.** A listener bound to the element stops firing when the cursor leaves the viewport. Binding to `window` and removing on `pointerup` keeps the gesture intact.
2. **Suppress the native image drag.** Otherwise the browser starts `dragstart` and fights the pan. Use `draggable: false` plus `onDragStart` preventDefault.
3. **Primary button only** (`event.button !== 0`); middle and right stay available to the browser.
4. **`userSelect: 'none'` while dragging**, or the drag selects the whole page.

**Cleanup is mandatory**: the `main` slot remounts on sidebar navigation, so a leaked `pointermove` listener would accumulate. `dragCleanupRef` stores `end` and the `useEffect` teardown calls it.

Pan arithmetic: `scrollLeft = start - (current - start)`, with each axis judged independently — a direction that does not overflow does not move.

## Properties inspector

The large screen shows a properties panel beside the image, built from a real
node document rather than a re-rendered canvas.

### Where the data comes from

`GET /v1/files/:key/nodes?ids=...` returns the full node document — the same one
the Figma inspector reads. The Host projects it onto the fields a person actually
reads, because the raw document carries a lot a panel cannot use
(`interactions`, `complexStrokeProperties`, `absoluteRenderBounds`, every child's
subtree):

```js
async inspectNode(fileKey, nodeId, signal) {
  const result = await restCallWithRetry(`/files/${key}/nodes?ids=...`, signal);
  return { ok: true, node: projectNode(result.body?.nodes?.[nodeId]?.document) };
}
```

`projectNode` keeps a **fixed shape** and drops `undefined` entries. That matters
for two reasons: the Client renders one stable contract instead of guessing per
node type, and a `FRAME` with no text does not emit an empty `characters` row.

### What it shows

| Section | Fields |
|---|---|
| Geometry | `width` `height` `x` `y` `rotation` |
| Auto layout | `layoutMode` `itemSpacing` padding×4 align×2 `clipsContent` |
| Appearance | `fillHex` `fillBound` `cornerRadius` `opacity` `strokeWeight` |
| Text | `characters` `fontFamily` `fontStyle` `fontSize` `lineHeight` |
| Instance | `componentId` + `componentProperties` |

A **colour swatch** renders beside `fillHex`, and `fillBound` keeps the Figma
variable id — so a bound colour is visibly bound, not just a hex value.

`componentProperties` keys arrive as `标签#3:0`; the `#id` suffix is stripped for
display because it means nothing to a reader.

### Two behaviours worth noting

- **Render and properties are fetched in parallel** (`Promise.all`). A failed
  render still leaves the inspector usable, so they settle independently.
- The panel is closable (`×`) and sits in a 260px fixed column. The stage keeps
  `flex: 1` so the image owns the space.

### Why not a clickable canvas

The obvious "click the image to select a node" idea does not work: the panel
renders a **flattened PNG**, so there is no node geometry behind a pixel. Making
it clickable would need the full node tree plus hit-testing on the client — a
different product. Selecting a frame from the chips is the honest interaction.

## Ctrl+wheel zoom

`scale = 1` 表示「适应窗口」，往上放大、往下缩小，范围 0.2–8。

**锚点是光标位置**——放大时光标指着的那一点保持不动。实现上：

```js
const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15;
const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, previous * factor));
const ratio = next / previous;
const left = (viewport.scrollLeft + px) * ratio - px;
requestAnimationFrame(() => { viewport.scrollLeft = left; ... });
```

三个容易做错的点：

1. **必须用 `scaleRef` 而不是 state**。wheel 监听器闭包会捕获旧值，连滚几下就会算错。
2. **`scale === 1` 时不能直接用 `scale * 容器宽`**。此时图片是靠 `max-width` 自适应的，实际宽度不等于容器宽。要用 `img.getBoundingClientRect().width` 读真实宽度，否则第一步缩放会跳。
3. **滚动位置要在 `requestAnimationFrame` 里设**。图片改宽后浏览器才完成布局，同步设置会被旧的滚动范围钳制。

数学验证过：放大 10 步再缩小 10 步回到 1.0000000000000004，光标点误差 < 1e-9。

### 为什么 scale 固定 2

| | 尺寸 | 体积 |
|---|---|---|
| 1x | 1606×932 | ~108 KB |
| 2x | 3212×1864 | ~241 KB |

Fit 模式下容器约 900px 宽，两种都远超显示尺寸，浏览器降采样质量足够。
但 **Actual size 是 1:1 像素对照**，只有 2x 才有意义——所以统一取 2x，不做按模式切换的过度优化。

### 一个踩过的坑：effect 必须声明在 loadFile 之后

恢复上次文件的 `useEffect` 引用了 `loadFile`。如果把它写在 `loadFile` 的 `const` 声明之前，
effect 体在挂载时闭包引用的是未初始化的绑定，触发 TDZ 错误直接白屏。
现在它声明在 `loadFile` 之后，依赖数组为 `[]`（mount-only），否则每次切 frame 都会重新加载整个文件。

## 状态持久化：两种「退出」要分开处理

框架的 `main` 槽位是这样渲染的（`dsh-client-ui-layout/src/client/AppFrame.tsx:49`）：

```jsx
renderSlot('main', {}, { entryKey: panelId ?? 'conversation' })
```

`entryKey` 变化 → React **卸载旧组件、挂载新组件** → 组件内所有 `useState` 归零。
所以「切到别的页面再回来，大屏空了」不是 bug，是框架行为。要恢复就得把状态放到组件之外。

### 三层状态，按寿命分开

| 状态 | 存哪 | 为什么 |
|---|---|---|
| 当前文件、画板、frames、图片 URL、缩放 | **模块级 `stageMemory`** | 切页面回来要立刻恢复，不能重新请求 |
| 文件 key | **`localStorage`** | 重启 DSH 后仍记得上次的文件 |
| 错误、加载中 | 组件内 `useState` | 瞬时状态，不该恢复 |

```js
const stageMemory = { fileKey: '', nodeId: '', frames: null, image: null, zoom: 'fit' };

function FigmaStage() {
  const [frames, setFrames] = React.useState(stageMemory.frames);   // 挂载时读回
  React.useEffect(() => {
    stageMemory.frames = frames;                                    // 变更时写回
  }, [fileKey, nodeId, frames, image, zoom]);
```

挂载时还要**跳过重复请求**：

```js
React.useEffect(() => {
  if (stageMemory.frames !== null) return;   // 同会话内重挂载，已有数据
  ...localStorage 恢复
}, []);
```

### 为什么图片 URL 不写进 localStorage

REST 返回的是 S3 直链（`figma-alpha-api.s3...`），实测无过期头、`HEAD 200`。
但它属于**当前会话的产物**——跨启动保存会在下次启动时指向一个可能已清理的对象，
表现是图片裂开而不是重新拉取。所以只在内存里留，重启后重新渲染即可。

## 验证

```
PASS  registers into main slot
PASS  rail entry id matches the main key
PASS  rail label is a function
PASS  stage requests a large render — 2560
PASS  host forwards maxDimension
PASS  host clamps maxDimension
PASS  right-panel tab type still registered
PASS  guide entry still present
PASS  useTabInfo still read from props
```

Host 实测四种参数组合均返回有效 URL，非法 nodeId/fileKey 正确拒绝。

## 已知限制

- **不是实时**：Figma 不给 MCP 推送通道，改完要重新点 frame 刷新
- **不是交互式**：这是 PNG，不能点击画板里的元素；要交互只能用 Figma 客户端
- **渲染有延迟**：每次切 frame 约 3–5 秒（MCP 服务端渲染）
- 需要重启 DSH 才会加载新代码（Client bundle 由 Host 快照后服务）
