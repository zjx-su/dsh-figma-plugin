# 部署到别人的电脑

本插件是一个 DSH bundle（`@local/dsh-figma-mcp`）。它包含两部分能力：

| 通道 | 走什么 | 需要的凭据 |
|---|---|---|
| 56 个 `mcp__figma__*` 工具 | `https://mcp.figma.com/mcp`（OAuth） | `FIGMA_MCP_TOKEN` |
| 右侧 Figma 面板 + `figma_workbench` 工具 | `https://api.figma.com/v1`（REST）+ 同一套 MCP | `FIGMA_PAT`（可选） |

**结论先说**：目标机必须自己能登进 Figma。凭据是**账号级**的，不能靠拷插件目录带过去。

---

## 一、先决定传什么

### 方式 A：传打包好的 tgz（推荐，最省事）

在源机（本机）执行：

```powershell
cd <workspace>
npm pack --pack-destination $env:TEMP
# 产物：local-dsh-figma-mcp-1.2.0.tgz（约 125 KB，22 个文件）
```

把这个 tgz 拷到目标机。**不要**直接拷 `node_modules`、不要拷整个目录树里的 `.git`、`probe-*.mjs` 这类调试脚本（`files` 字段已经把它们排除在包外）。

### 方式 B：直接拷目录

把整个 `dsh-figma-plugin` 目录拷过去（`index.js`、`client.js`、`cordis.patch.yml`、`package.json`、`locale/`、`docs/`、`skills/`、`icon.svg`、`deploy/` 是运行必需的；`probe-locate.mjs`、`probe-pixel.mjs` 是调试脚本，可不带）。

目标机路径**不要**含中文或空格以外的怪字符；路径本身无所谓，插件里没有硬编码绝对路径（已验证 `index.js` / `client.js` 中无 `C:\` 或 `/Users/` 字面量）。

---

## 二、目标机前置条件

| 项 | 要求 | 检查 |
|---|---|---|
| DSH | `>=0.2.2-rc.5 <0.3.0` | 目标机 DSH 启动后看「设置 → 关于」，或看 `resources/app.asar/dsh/package.json` 的 `version` |
| Node | `>=20` | DSH 桌面版自带运行时，一般无需另装 |
| pnpm | 安装 bundle 时由 DSH 的 Plugin Manager 调用 | 桌面版通常已内置；缺失时 `install_bundle` 会报 `pnpm` 找不到 |
| 网络 | 能访问 `mcp.figma.com` 与 `api.figma.com` | 见下方「代理」一节 |
| Figma 账号 | 能打开要操作的设计文件 | 这是权限边界，不是插件能绕过的 |

### 代理（国内网络必看）

`mcp.figma.com` 在部分网络下直连会在 TLS 握手阶段被重置（`ECONNRESET`）。本插件对 MCP 通道自带代理支持：

- Windows：自动读注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings` 的 `ProxyServer`
- 其他平台：读环境变量 `HTTPS_PROXY` / `https_proxy`

如果自动探测不对，在 profile 的 `cordis.patch.yml` 里显式指定（覆盖 `figma-workbench` 行的 config）：

```yaml
- id: figma-workbench
  name: '@local/dsh-figma-mcp'
  config:
    proxyUrl: 'http://127.0.0.1:10808'   # 留空字符串 '' 表示强制直连
```

> 注：`mcp__figma__*` 那 56 个工具走的是 DSH 自带的 `@deepseek-ai/dsh-mcp-client`，它的代理行为由 DSH 自身决定，不受 `proxyUrl` 影响。若那批工具报网络错而 `figma_workbench` 正常，就是这一层的问题。

---

## 三、安装到目标机

### 步骤 1：确认 DSH 已至少启动过一次

首次启动会创建 `~\.dsh\`（即 `%USERPROFILE%\.dsh`）与 `~\.dsh\.credentials.yaml`。没有这个文件，后面的凭据写入会失败。

### 步骤 2：装 bundle

**方式 A（tgz）**：DSH 的 Plugin Manager 支持 `install_bundle`，`target` 传包名或本地路径。tgz 需要先解包成目录再用路径安装：

```powershell
# 目标机上
mkdir C:\dsh-plugins\dsh-figma-mcp
tar -xzf local-dsh-figma-mcp-1.2.0.tgz -C C:\dsh-plugins\dsh-figma-mcp --strip-components=1
```

然后在 DSH 里：**侧栏 → Plugins → Add plugin**，选择 `C:\dsh-plugins\dsh-figma-mcp` 目录。

**方式 B（拷目录）**：同样在 **Plugins → Add plugin** 里选那个目录。

装完检查：
- `~\.dsh\profiles\<profile>\package.json` 的 `dependencies` 出现 `"@local/dsh-figma-mcp": "link:<目标路径>"`（或 `file:`）
- `dsh.profile.bundles` 数组里出现 `@local/dsh-figma-mcp`
- Plugins 页面能看到「Figma」条目和图标

### 步骤 3：写入凭据

这是**最容易卡住的一步**。两个凭据含义不同：

#### `FIGMA_MCP_TOKEN`（必需）

Figma 的远程 MCP 只认 OAuth，且只对**白名单客户端**（VS Code / Cursor / Claude Code / Codex）开放动态注册。所以获取路径是：先用其中之一登录一次，再把 access token 拷过来。

```powershell
# 目标机上，任选其一
claude mcp add --transport http figma https://mcp.figma.com/mcp
claude mcp login plugin:figma:figma          # 浏览器里完成 Figma 授权

# 把 token 写进 DSH 凭据文件
node C:\dsh-plugins\dsh-figma-mcp\deploy\set-token.mjs --from-claude
```

如果目标机没有 Claude Code，也可以手动：

```powershell
node C:\dsh-plugins\dsh-figma-mcp\deploy\set-token.mjs --mcp figu_你的token
```

或直接编辑 `%USERPROFILE%\.dsh\.credentials.yaml`，在 `refs:` 下加一行：

```yaml
refs:
  FIGMA_MCP_TOKEN: figu_xxxxxxxxxxxxxxxx
```

**有效期约 90 天**。过期后所有 Figma 工具报认证失败，重跑登录 + `set-token.mjs` + 重启 DSH。面板会在剩余 14 天时提示。

#### `FIGMA_PAT`（可选）

只影响「工程列表」和 REST 渲染图片。没有它面板降级为「粘贴 Figma 链接」，读写仍可用。

Figma → Settings → Security → Personal access tokens → 生成，勾 `file_content:read`（旧版叫 `file_read`）。

```powershell
node C:\dsh-plugins\dsh-figma-mcp\deploy\set-token.mjs --pat figd_你的PAT
```

> 实测：PAT 走 `X-Figma-Token` 头访问 `api.figma.com/v1/me` 返回 200；但 `/v1/me/projects` 在该账号返回 404（该端点在当前 Figma API 已不是这个路径）。所以「工程列表」在部分账号上本来就拿不到，属正常降级，不是装错了。

### 步骤 4：重启 DSH

`@deepseek-ai/dsh-mcp-client` 在**启动时**解析 `${credential:FIGMA_MCP_TOKEN}`，凭据文件改动后必须重启才生效。Client 侧（右侧面板）的 JS 由 Host 快照后服务，换代码同样要重启。

### 步骤 5：验证

```
# 面板通道
figma_workbench  action=status
→ {"ok":true,"mcp":{"configured":true,...},"pat":{"configured":true,"ref":"FIGMA_PAT"}}

# 真实读取（用一个自己有权访问的文件）
figma_workbench  action=describeFile  fileKey=<真实文件 key>
→ {"ok":true,"fileKey":"...","frames":[...],"via":"rest"}
```

MCP 通道是否通的判定标准：错误信息是 **Figma 的服务端错误**（例如 `Figma could not access the requested file`）就说明隧道和 token 都通了；报 `read ECONNRESET` / `proxy CONNECT xxx` 才是网络层没通。

---

## 四、常见问题

| 现象 | 原因 | 处理 |
|---|---|---|
| `FIGMA_MCP_TOKEN is not set` | 凭据没写或写错 ref 名 | 检查 `.credentials.yaml` 的 `refs:` 段，重启 DSH |
| `read ECONNRESET` | 直连被重置 | 配 `proxyUrl`，或修目标机的系统代理 |
| `proxy CONNECT 407` | 代理要认证 | 当前实现不支持带账号密码的代理，需换本地免认证代理 |
| `MCP HTTP 401` | token 过期 | 重新 OAuth 登录 + `set-token.mjs` + 重启 |
| `no-pat` | 没配 PAT | 正常降级，粘贴 Figma 链接即可 |
| `http-404` on `listProjects` | 该账号 PAT 无工程列表权限 | 正常，用粘贴链接 |
| 面板空白 / `useTabInfo` 报错 | 右侧 Sidebar 未注入 | 确认 profile 里有 `@deepseek-ai/dsh-client-ui-sidebar-right` |
| 装完 Plugins 里没有条目 | bundle 未选中 | 在 Plugins 页面手动启用该 bundle |

---

## 五、已知限制（部署前要知道）

- **写操作无沙箱**：`use_figma` 能在文件内执行任意 Plugin API。插件把写入拆成 `propose → 用户审批 → applyProposal` 两步，`undo` 可回滚，但审批权在操作者手上。
- **MCP 读配额**：Figma 对 MCP 读类工具（`get_metadata` / `get_screenshot` / `get_design_context`）按 seat 计配额。插件已把「看图」分流到 REST 以省配额，但 `use_figma` 等写入仍走 MCP。
- **令牌 90 天**：无法自动续期，必须人工重新登录。
- **无实时同步**：Figma 不给 MCP 推送通道，面板靠轮询 `version` / `lastModified`。
- **一次一个文件**：跨文件批量操作需要逐次绑定 `fileKey`。
- **本机验证状态**：MCP 通道与 REST 通道均已实测连通；右侧面板的视觉呈现需在目标机重启后人工确认（本会话未做浏览器渲染验证）。

---

## 六、卸载

**Plugins** 页面里对「Figma」条目选择停用或移除。移除会同时：
- 从 `package.json` 的 `dsh.profile.bundles` 去掉该 bundle
- 执行 `pnpm remove`
- 不动 `.credentials.yaml` 里的两个 ref（需要时手动删）

若只是临时不用，停用即可，凭据与配置都会保留。
