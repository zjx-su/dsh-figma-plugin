---
name: figma-design-to-code
description: Use when turning a Figma frame, component, or page into application code. Covers reading the design, extracting real tokens instead of eyeballing colours, mapping frames onto the target project's existing components, and verifying the result against the design.
---

# 从 Figma 设计到代码

目标：产出能进代码库的实现，不是一段「看起来像」的样例。

## 先确认读到的是一手数据

配色与尺寸最容易出错的地方是**肉眼取色**。截图是压缩过的，
屏幕上看到的 `#12304a` 可能实际是 `#0f2c45`。

正确做法是取节点文档里的值：

```
figma_workbench  action=inspectNode  fileKey=...  nodeId=2:43
```

要整套色板时，遍历整页节点树：

```
figma_workbench  action=outline  fileKey=...  nodeId=<pageId>
```

拿到的 `rows` 给 id 和层级，再对关键节点逐个 `inspectNode`。
统计 `fillHex` 的出现频次，高频色就是主色，低频色是状态色。
这种做法能从 30 个节点里分出「主按钮蓝」和「链接蓝」——
它们肉眼几乎一样，值却不同。

## 分清四类值

设计稿里的值有四类，不要混用：

| 类型 | 例子 | 处理方式 |
|---|---|---|
| 语义 token | 主文字、描边、强调色 | 进主题变量 |
| 结构常量 | 圆角、间距、栅格 | 进设计常量 |
| 内容数据 | 文案、数字、图标 | 进组件 props |
| 一次性样式 | 某个特殊卡片的偏移 | 就地写 |

判断依据是复用次数。Figma 里出现 100 次以上的色值一定是 token，
出现一两次的是局部样式。频次直接说明该不该抽象。

## 映射到已有组件

如果目标项目已经有设计系统，优先复用，不要按 Figma 的层级重建。
Figma 的 `INSTANCE` 提示了组件边界，但它不等于代码里的组件边界 ——
一个 Figma 里拆成 5 个 INSTANCE 的表单，代码里可能就是一个 `<Form>`。

映射顺序：

1. 列出设计里所有 `COMPONENT` / `INSTANCE` 节点的名字
2. 在目标代码库搜同名或同职责的组件
3. 能复用就复用，只补样式差异
4. 复用了不到一半时，才新建

## 对齐的是结构，不是像素

坐标（`x`/`y`）在设计稿里是绝对定位，代码里通常由布局流决定。
直接把这些数字抄进 CSS 会得到一个不能自适应的界面。

抄的是：层级关系、间距比例、字号层级、颜色。
不抄的是：绝对坐标、画布尺寸、自动布局的 padding 具体值
（除非它确实是设计意图，比如按钮的 12px 内边距）。

## 验证

产出的代码要和设计对照：

- 用 `screenshot` 拿设计的原始渲染（`maxDimension` 用 2560 才是原生尺寸，默认 1024 会糊）
- 在浏览器里打开实现，同尺寸截一张
- 逐项比：字号、行高、色值、间距、圆角

只在明显不一致时才需要再读节点确认。不要为了「保险」把每个节点都读一遍 ——
读一次是 2–5 秒，几十次就是几分钟，而多数值第一次就抄对了。

## 常见错误

| 现象 | 原因 |
|---|---|
| 颜色偏了一点 | 用截图取色，没用 `fillHex` |
| 布局在窄屏下崩 | 抄了绝对 `x`/`y` |
| 字重不对 | Figma 用 `fontWeight` 500，代码里默认 400 或 700 |
| 间距整体偏大 | 把 Figma 的 auto-layout `itemSpacing` 当成了 margin |
| 圆角不一致 | Figma 用的是单边圆角（`topLeftRadius` 等），代码里写成统一 `border-radius` |

最后一条尤其常见：Figma 允许四角分别设置，
代码里如果只写 `border-radius: 6px`，那些只圆一个角的卡片就会错。需要时读
`topLeftRadius` / `topRightRadius` / `bottomLeftRadius` / `bottomRightRadius`。

## 不要做的事

- 不要把整页节点树 dump 进上下文 —— 用 `outline`（浅）而不是无限深度
- 不要假设设计稿里的文字就是最终文案
- 不要在没看目标项目现有组件前就新建组件
- 不要把 Figma 的图层命名直接当组件名（`Frame 427` 不是组件名）
