---
name: figma-use
description: Use before calling figma_workbench with editNode, or before writing any Plugin API code through use_figma. Covers how to read a node's real state, the property bag format, which properties are writable, font loading for text, and the failure modes that corrupt a node silently.
---

# 在 Figma 文件里读写节点

本指南面向 `figma_workbench` 工具与官方 Figma MCP 的 `use_figma`。
目标：把「看一眼」变成「改得动」，并且改之前知道会改到什么。

## 先读，再写

任何写入之前，必须先拿到节点的**当前真实状态**。凭名字猜属性是最常见的错误来源。

```
figma_workbench  action=inspectNode  fileKey=...  nodeId=2:43
```

返回的字段就是可以写回的字段。空值意味着该节点这个属性不存在，
写它不会报错，但也不会生效。

读事件的正确顺序：

| 想做什么 | 先调什么 |
|---|---|
| 改某个节点 | `inspectNode` |
| 看整页有哪些节点 | `outline` |
| 看页面长什么样 | `screenshot` 或 `renderMany`（传 page id） |
| 确认文件有没有变 | `fileVersion` |

`outline` 只给名字和层级，不含几何。要坐标必须 `inspectNode`。

## 属性包格式

`editNode` 接受一个属性包，键是 Plugin API 的属性名，值是最终值：

```
figma_workbench  action=editNode
  fileKey=FILE_KEY_A
  nodeId=2:45
  props={"x":130,"y":1122,"opacity":0.85}
```

一次可以给多个键。返回 `before`、`after`、`skipped`：

- `before` 是写入前的值，撤销时直接原样回传
- `after` 是写完之后文档里的值 —— **可能与给的值不同**，见下面的钳制
- `skipped` 列出没写成功的键和原因，单个键失败不会中断整批

## 可写属性

数值类，直接给数字：

| 属性 | 说明 |
|---|---|
| `x` `y` | 相对父容器的位置 |
| `width` `height` | 尺寸 |
| `rotation` | 角度 |
| `cornerRadius` | 圆角 |
| `opacity` | 0–1 |
| `strokeWeight` | 描边粗细 |
| `itemSpacing` | auto-layout 间距 |
| `paddingTop` / `Right` / `Bottom` / `Left` | auto-layout 内边距 |

布尔类：`visible`、`clipsContent`。

字符串类：`name`。

数组类，`fills` / `strokes`，必须给完整的 paint 数组而不是颜色字符串：

```json
[{ "type": "SOLID", "color": { "r": 0.07, "g": 0.19, "b": 0.29 }, "opacity": 1 }]
```

RGB 是 0–1 的浮点，不是 0–255。`#12304a` 对应 `{r:0.0706, g:0.1882, b:0.2902}`。

## 三个会静默损坏节点的坑

**1. 类型必须对**

把字符串 `"120"` 赋给 `x`，Plugin API 会存成 `NaN`，节点从画布上消失，
不报错。`editNode` 在 Host 侧已按 `kind` 做转换，但自己写 `use_figma` 脚本时必须小心。

**2. 值会被钳制**

Figma 会修正非法值：负宽度变 0，`opacity` 超过 1 变 1，
`cornerRadius` 超过短边一半会被截断。所以**永远以返回的 `after` 为准**，
不要假设写进去的就是生效的。

**3. 改文字前必须加载字体**

`characters` 是唯一需要前置动作的属性。节点当前用的字体没加载就写，会抛异常：

```js
if (node.fontName !== figma.mixed) await figma.loadFontAsync(node.fontName);
else {
  for (const seg of node.getStyledTextSegments(['fontName'])) {
    await figma.loadFontAsync(seg.fontName);
  }
}
node.characters = '新文字';
```

`figma.mixed` 表示一段文字里混了多种字体，必须逐段加载。
`editProgram` 已处理这个分支，但自己写脚本时要复制这段。

## 撤销

每次 `editNode` 都会把 `before` 压栈。撤销：

```
figma_workbench  action=undoEdit
```

只回滚最近一次。需要多步撤销就连续调用。

批量修改（`propose` + `applyProposal`）走的是另一条栈，两者互不干扰。

## 实时性

写入在 Figma 进程内执行，用户打开的客户端**立刻**看到变化。
这一点不同于读：读是 HTTP 往返，写是本地操作。

所以：

- 不要为了「让改动生效」去重新渲染整页
- 改完调 `inspectNode` 重读该节点即可，这是为了拿到钳制后的真实值，不是为了刷新

## 常见错误对照

| 现象 | 原因 |
|---|---|
| `reason: missing-node` | nodeId 不在当前文件里，或已删除 |
| `reason: bad-node-id` | nodeId 是空字符串 |
| `skipped: ["characters: ..."]` | 字体未加载 |
| `skipped: ["someKey"]` | 该节点没有这个属性（比如给 FRAME 写 `characters`） |
| `after` 与给的值不同 | 被钳制，属正常 |
| `reason: mcp` + `ECONNRESET` | MCP 传输中断，重试 |
| `MCP HTTP 400` | 缺 `MCP-Protocol-Version` 头 |

## 不要做的事

- 不要用 `name` 查找节点后直接写 —— 名字会变，id 不会
- 不要在没 `inspectNode` 的情况下批量写多个节点
- 不要假设 `fills[0]` 是纯色，可能是渐变或图片
- 不要对 INSTANCE 的子节点写入并期望它保留 —— 父组件更新会覆盖
