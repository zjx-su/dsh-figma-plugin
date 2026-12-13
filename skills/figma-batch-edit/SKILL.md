---
name: figma-batch-edit
description: Use when changing many nodes at once in Figma — restyling a page, renaming a set of layers, or applying one token across a file. Covers the batch write path, how to keep the batch atomic, and the ordering rules that prevent partial application.
---

# 批量修改 Figma 节点

目标：一次改很多处，要么都成功，要么能完整回滚，并且不因为一个坏节点毁掉整批。

## 两条写入路径

| 路径 | 适合 | 特点 |
|---|---|---|
| `editNode` | 单个节点、交互式编辑 | 每改一处一次往返 |
| `propose` + `applyProposal` | 多节点成批 | 先出提案，人工确认后一次执行 |

批量场景用第二条。原因不是性能，而是**可审查**：
一批 50 个节点的改动在直接执行后很难判断对不对，
提案列表能先看清楚再点头。

## 提案的形状

```
figma_workbench  action=propose
  fileKey=...
  changes=[
    {"op":"setFill","nodeId":"2:43","to":"#12304a"},
    {"op":"setName","nodeId":"2:44","to":"02 · fNIRS"},
    {"op":"setVisible","nodeId":"2:45","to":false}
  ]
```

支持的 op：

| op | `to` 类型 | 说明 |
|---|---|---|
| `setFill` | `"#rrggbb"` | 换成单色填充 |
| `setText` | 字符串 | 改文本内容 |
| `setName` | 字符串 | 改图层名 |
| `setVisible` | 布尔 | 显示/隐藏 |
| `move` | `{x, y}` | 移动 |
| `resize` | `{width, height}` | 改尺寸 |

`from` 是可选的期望旧值，用于校验。填了而实际不符，提案会被拒绝 ——
这是防止「改错节点」最有效的一条。

## 确认与执行

```
figma_workbench  action=listProposals      # 看有什么待办
figma_workbench  action=applyProposal  id=...
figma_workbench  action=discardProposal  id=...
```

执行前脚本会先记录每个节点的旧值，压进撤销栈。
之后 `undo` 可以整批回滚。

## 批量时的排序规则

**先读后写。** 一个批次里如果既有读又有写，读必须全部在前。
`applyProposal` 内部按顺序执行，边写边读会读到中间态。

**独立节点可以任意顺序，父子节点不行。**
改父节点的 `resize` 会影响子节点的布局，之后再改子节点坐标就错了。
涉及父子时，从叶子往上改。

**删除放最后。** 删掉节点后，同一批次里对它的其他操作都会失败。

## 一次别改太多

单个提案建议不超过 50 条变更。原因：

- 失败时定位困难（`skipped` 只给键名，不给上下文）
- 人工审查 50 条已经是上限，再多就没人真看了

超过 100 个节点时，按页面或按组件分多个提案，逐个确认。

## 验证

改完不要只看返回值。抽 3–5 个节点复查：

```
figma_workbench  action=inspectNode  fileKey=...  nodeId=<改过的>
```

对比值是否等于预期。批量操作里约 5% 的节点会因为节点类型不匹配
（比如给 FRAME 写 `characters`）被跳过，抽样能发现这类系统性问题。

## 常见错误

| 现象 | 原因 |
|---|---|
| `setText requires a string` | `to` 给了数字，需要先转字符串 |
| `setFill` 报错说颜色格式 | 给了 `rgb()` 或颜色名，只接受 `#rrggbb` |
| 提案被拒 | `from` 与实际不符，节点已被人改过 |
| 部分节点没变 | 该节点类型不支持这个 op，检查 `skipped` |
| `undo` 撤不干净 | 批次里混了父子节点，回滚顺序反了 |

## 不要做的事

- 不要在一个提案里同时改父节点尺寸和子节点坐标
- 不要在没 `listProposals` 确认的情况下直接 `applyProposal`
- 不要把 `editNode` 和 `applyProposal` 混着用在同一批节点上 ——
  两者是独立的撤销栈，回滚会互相踩
- 不要假设 `applyProposal` 是原子的 —— 它是顺序执行，中途失败会留下部分结果
