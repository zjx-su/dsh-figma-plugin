---
name: figma-browse
description: Use when opening a Figma file, listing its pages, browsing the layer tree, or exporting an overview render. Covers the file/page/node hierarchy, choosing between the outline and a render, and the request shapes that keep a large file fast.
---

# 浏览 Figma 文件

目标：快速建立「这个文件里有什么」的正确认知，并知道每一步花多少时间。

## 层级

```
File
 └ Page (CANVAS)           ← 页，用户在 Figma 左侧栏看到的就是这个
    └ Frame / Component   ← 屏幕、组件，绝对定位在页画布上
       └ 任意子树          ← 组、文本、矢量…
```

`nodeId` 在各层都用同一种写法：`2:43`。它是稳定的，名字不是。

## 打开一个文件

```
figma_workbench  action=describeFile  fileKey=FILE_KEY_A
```

fileKey 也可以直接给完整的 figma.com 链接，Host 会解析。

返回：

```json
{
  "fileKey": "...",
  "frames": [ { "id": "2:43", "name": "01 · 主界面",
                "pageId": "0:1", "pageName": "界面现状",
                "x": 80, "y": 80, "width": 1606, "height": 932 } ],
  "version": "2429093628430657309",
  "lastModified": "2026-12-04T10:49:12Z"
}
```

`frames` 只含顶层 FRAME / COMPONENT / COMPONENT_SET，
页面里的松散文本和小组不会出现在这里。

## 两个选择：读浅层，还是渲一张图

| 想知道 | 用 | 代价（32 个 frame 的页） |
|---|---|---|
| 有哪些节点、怎么嵌套 | `outline` | 1.6 MB / 3.2 秒 |
| 页面长什么样 | `renderMany` 传 pageId | 1.0 MB / 2–8 秒 |
| 某个节点什么属性 | `inspectNode` | 单节点，2–5 秒 |
| 文件变没变 | `fileVersion` | 1.5 KB / 0.7 秒 |

**不要**在没有 `depth` 的情况下读整页节点树 —— 那会拉回 8.55 MB、等 17 秒，
而拿到的几何数据在浏览阶段根本用不上。

`outline` 默认只读 3 层。深层节点在展开时才按需拉取，所以看起来「不全」
是正常的，展开那一行就会补上。

## 整页渲染

```
figma_workbench  action=renderMany
  fileKey=...  nodeIds=["48:1102"]  scale=1
```

传**页面 id**（不是 frame id）会得到一张包含整页所有 frame 的大图，
位置由 Figma 渲染器保证，天然对齐。这是看全局的正确方式。

传多个 frame id 会得到多张图。`scale` 建议：
浏览用 0.5，看细节用 1，检查像素用 2。

## 实时性

文件被编辑后，`version` 会变。判断是否需要重新渲染：

```
figma_workbench  action=fileVersion  fileKey=...
```

这个调用只有 1.5 KB，可以几秒轮询一次。
`version` 没变就什么都不用做 —— 不要定时重渲。

## 配额

Figma MCP 有调用限额，REST 有速率限制，两者分开计：

- REST（`describeFile` / `outline` / `renderMany` / `inspectNode`）按文件限速
- MCP（`use_figma` / `create_session`）按席位限额：View 席位 20 次/月，
  Full/Dev 席位 200 次/天

**写操作必须走 MCP**，所以浏览阶段尽量用 REST，把 MCP 配额留给编辑。

遇到 `429` 且 `retry-after` 是几万秒，说明是**单文件**限速，
换个文件能继续，同一个文件要等。

## 常见错误

| 现象 | 原因 |
|---|---|
| `frames` 是空的 | 文件里那一页只有松散节点，没有顶层 FRAME |
| `reason: bad-file-key` | 链接里没有 fileKey，或粘贴了 node 链接之外的地址 |
| `outline` 行数明显偏少 | 达到了 `maxRows` 上限，返回里有 `truncated` |
| `429 rate limit` | 单文件限速，`retry-after` 见响应头 |
| 渲染很糊 | `scale` 太低，或 `maxDimension` 用了默认 1024 |

## 不要做的事

- 不要为了「看全」而递归读每个节点 —— 先渲染整页，再按需读
- 不要用节点名字当唯一标识
- 不要假设 `pageId` 只有一个页 —— 文件通常有多页
- 不要把 `renderMany` 的结果 URL 存下来复用，那是短时有效的
