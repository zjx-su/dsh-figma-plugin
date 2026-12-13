# Figma 配额问题与 REST 分流

> 日期：2026-11-30 · 实测于 DSH `0.2.2-rc.5`

## 现象

大屏面板弹出：

```
You've reached the Figma MCP tool call limit on the Starter plan.
Upgrade your plan for more tool calls.
```

`whoami` 仍返回 200（免配额），但 `get_metadata` / `get_screenshot` 全部被拒。

## 根因：seat 与 plan 决定配额

Figma 官方 [Rate limits & access](https://developers.figma.com/docs/figma-mcp-server/rate-limits-access/)：

| Seat | Starter | Professional | Organization | Enterprise |
|---|---|---|---|---|
| View / Collab | **20 次 / 月** | 20 次 / 月 | 20 次 / 月 | 20 次 / 月 |
| Full / Dev | — | 200 次/天，10 次/分 | 200 次/天，15 次/分 | 600 次/天，20 次/分 |

当前账号：`<your-handle>`，`View` seat，`starter` tier → **每月 20 次**。

关键点：**所有读类工具都计入**——`get_metadata`、`get_screenshot`、`get_design_context` 各算一次。豁免的只有 `whoami` 和写类工具（`create_new_file`、`generate_figma_design` 等）。

而大屏每切一次画板就是一次 `get_screenshot`，20 次很快就见底。

## 解法：REST 与 MCP 配额独立

REST API 走的是普通 API 配额，**不占 MCP 那 20 次**。所以把「看图」分流到 REST。

### PAT 实测结果

用户申请了 PAT（`file_content:read` + `file_metadata:read` + `current_user:read`）：

| 端点 | 结果 | 说明 |
|---|---|---|
| `GET /v1/me` | ✅ 200 | 身份 |
| `GET /v1/images/:key?ids=...&scale=2` | ✅ 200 | **渲染，不占 MCP 配额** |
| `GET /v1/files/:key?depth=1` | ✅ 200 | 文件结构 |
| `GET /v1/teams/:id/projects` | ❌ 403 | 缺 `projects:read` scope |

### REST 渲染的优势

实测 `scale=2`：

```
2:43 → 3212×1864  (241 KB)   ← 原生 1606×932 的 2 倍
2:44 → 2040×1444  (155 KB)
```

对比 MCP 的 `maxDimension`：

| 方式 | 单次节点数 | 尺寸控制 | 配额 |
|---|---|---|---|
| MCP `get_screenshot` | 1 | `maxDimension`（最大原生，不放大） | 20 次/月 |
| REST `/v1/images` | **多个**（`ids=a,b,c`） | `scale` 1–4，**可超原生** | 独立配额 |

REST 既能批量又能真正放大，所以大屏走 REST。

## 实现

两条读路径都改成「有 PAT 走 REST，没有才走 MCP」。

### 1. 渲染图片

`index.js` 新增 `renderNodes(fileKey, nodeIds, options, signal)`：

```js
async renderNodes(fileKey, nodeIds, options, signal) {
  const pat = await credential(config.patRef);
  if (pat !== undefined) {
    const query = `ids=${ids.map(encodeURIComponent).join(',')}&format=png&scale=${scale}`;
    const result = await restCall(`/images/${key}?${query}`, signal);
    if (result.ok) {
      const usable = Object.fromEntries(
        Object.entries(result.body?.images ?? {}).filter(([, url]) => typeof url === 'string'),
      );
      if (Object.keys(usable).length > 0) return { ok: true, images: usable, via: 'rest' };
    }
    // REST 失败（scope/配额/网络）不掩盖可用的 MCP 路径
    ...
  }
  // 无 PAT 时退回 MCP
}
```

### 2. 文件结构

`describeFile` 同样分流，REST 用 `/files/:key?depth=2`。

**`depth=2` 是必须的**：`depth=1` 返回页面但把 `children` 掏空（`children=0`），拿不到 frame；`depth=2` 正好是页面 + 其 frame，响应仅 10 KB。

**读全部页面，不是只读第一页。** 这条改过一次，原因是真实使用暴露了问题。

最初版本只取第一页，理由是对齐 MCP 的 `get_metadata('0:1')`。但用户把新粘贴的两个 frame 移到自建的「新版本」页之后，面板里就完全看不到它们了：

```
PAGE "界面现状" (0:1)      6 frames
PAGE "新版本"  (48:1102)   2 frames   ← 之前被静默隐藏
PAGE "基础控件" (3:2)      1 frame
```

文件的页面划分是用户自己的组织方式，面板既然是「浏览整个文件」，就不该替用户裁掉后几页。现在：

- `restFrames` 遍历所有 `CANVAS`，每个 frame 带上 `pageId` / `pageName`
- MCP 回退路径用 `mcpPageList` 先取页面清单，再逐页 `get_metadata`（单页文件仍只花 1 次调用）
- Client 用 `groupByPage` 按页面分组显示，大屏的 chip 栏和右侧列表都分组

这也说明为什么 MCP 回退不能只打 `0:1`——它读不全多页文件。

### 3. Client

大屏改为：

```js
const result = await call('renderNodes', { fileKey: key, nodeIds: [id], scale: 2 });
setImage(result.images?.[id]);
```

## 验证

```
PASS  status reports both credentials
PASS  describeFile via REST
PASS  6 frames, first page only — 6
PASS  renderNodes via REST
PASS  batch render
PASS  MCP screenshot fallback intact
PASS  propose works / discard works / undo empty
PASS  bad file key / bad node id
```

### 降级机制被真实触发过一次

有一次回归跑出 `via: mcp` 且尺寸是 1024——因为当时 REST 请求超时，插件自动回退到 MCP。

```
FAIL  describeFile via REST
PASS  render returned an S3 url — https://www.figma.com/api/mcp/asset/…
FAIL  2x native render — 1024px wide
```

单独复跑 REST 是 200 / 1.2 秒，说明是网络抖动。**这恰好验证了降级路径有效**：REST 不可用时不报错，只是安静地退回 MCP（代价是消耗那 20 次配额、尺寸受限）。

### 修正：降级不能掩盖真实原因

上一条的降级是错的。`fetch failed` 被当成「REST 拒绝」，于是回退 MCP；MCP 随后报配额，用户看到的是 `get_metadata: tool call limit`，而真实原因是网络断了。

现在只有**真正的拒绝**（4xx/5xx、bad-json）才降级；`network` / `timeout` 直接如实返回：

```js
if (result.reason === 'network' || result.reason === 'timeout') {
  return { ok: false, reason: result.reason, message: result.message, via: 'rest' };
}
```

同时加了 `restCallWithRetry`：传输失败重试一次（实测首次 2.5s 超时、重试成功）。实测计数确认——失败时 2 次请求，成功时 1 次。

## 另一个独立限制：单文件 429

调试过程中 `FILE_KEY_B` 持续 429，而 `FILE_KEY_A` 同时正常：

```
FILE_KEY_A: 200
FILE_KEY_B: 429
   retry-after: 399129
   x-figma-rate-limit-type: low
```

**`retry-after: 399129` 秒 ≈ 4.6 天**，且只针对这一个文件。Figma 的限流按文件/团队维度计，不是全局。`x-figma-rate-limit-type: low` 说明是低配额档（View seat / Starter）。

这不是插件能修的——只能等，或升级 seat。

## 仍未解决：工程列表

`/v1/teams/:id/projects` 需要 `projects:read` scope（或旧的 `file_read`）。当前 PAT 没勾，返回：

```
403 Invalid scope: ["file_content:read","file_metadata:read","current_user:read"].
    This endpoint requires the file_read or files:read or projects:read scope.
```

两条路：
1. 重新生成 PAT，加勾 `projects:read`（推荐）
2. 不修也行——右侧面板粘贴链接照常工作，只是没有工程列表

## 当前凭据状态

```
FIGMA_MCP_TOKEN  ✅ 读写节点结构、执行 Plugin API（20 次/月）
FIGMA_PAT        ✅ 渲染图片、读文件结构（独立配额，无限接近）
```

备份：`~/.dsh/.credentials.yaml.bak-figma-pat`
