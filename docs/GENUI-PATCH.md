# dsh-genui 的 assistant-step 渲染器缺少 inject（本机补丁记录）

> 日期：2026-11-29 · 实测于 DSH `0.2.2-rc.5` + `dsh-genui@0.3.1`
> 备份：`lib/client.js.bak-before-fix`

## 现象

网页控制台对每条助手消息刷一次：

```
TypeError: fileMentions is not a function
    at client.js:362:1
slot entry crashed in 'conversation.chat.node'
```

连带影响：助手消息里的 **markdown 渲染整块消失**，只剩 GenUI 卡片。

## 根因

`dsh-genui` 用 `priority: -1` 覆盖了 `conversation.chat.node` 的 `assistant-step` 渲染器，但**没有声明 `inject`**：

```js
// 修复前 —— 缺 inject
ctx.slots.inject("conversation.chat.node", () => ctx.slots.register({
  name: "conversation.chat.node",
  key: "assistant-step",
  priority: -1,
  locale: "chat"
}, GenuiAssistantNodeView));
```

而它的组件签名却要求这些注入：

```js
function GenuiAssistantNodeView({ node, renderMessageImages, fileMentions, t, ... })
```

`fileMentions` 在 `useMemo` 里被直接调用：

```js
line 362: const mentions = useMemo(() => owner === undefined ? void 0 : fileMentions(owner), [fileMentions, owner]);
```

`owner` 一旦有值（Turn 收起且 `finalNode` 匹配），就会执行 `undefined(owner)` → 抛错 → slot 报 `slot entry crashed` → 整块被 ErrorBoundary 吞掉。

DSH 自己的实现（`dsh-client-ui-chat/src/client/chat/register-node-renderers.ts:64-68`）：

```ts
inject: (sessionId): AssistantNodeInjected => ({
  hooks: { presentation },
  resolveFilePath: sessionFilePath(ctx, sessionId),
  fileMentions: (owner, getFileTriggerProps) => ctx.get('chatFileMentions')?.forClosing(owner, sessionId, getFileTriggerProps),
}),
```

genui 只抄了组件，没抄 `inject`。

## 补丁

在 `lib/client.js` 的注册对象里补上 `inject`：

```js
inject: (sessionId) => ({
  fileMentions: (owner, getFileTriggerProps) =>
    ctx.get("chatFileMentions")?.forClosing(owner, sessionId, getFileTriggerProps),
  resolveFilePath: (path) => {
    const binding = ctx.get("sessions");
    if (binding === void 0) return path;
    try {
      const cwd = binding.list?.getSnapshot?.().byId?.[sessionId]?.cwd;
      const current = binding.binding?.(sessionId)?.session?.projections
        ?.faceOf?.("workingDirectory")?.getSnapshot?.();
      const base = current ?? cwd;
      if (typeof base !== "string" || base.length === 0) return path;
      return path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path)
        ? path
        : base.replace(/[\\/]+$/, "") + "/" + path;
    } catch {
      return path;
    }
  }
})
```

`resolveFilePath` 的语义取自 `dsh-client-ui-chat/src/client/file-path.ts:13-19`：用会话的实时工作目录把相对路径解析成绝对路径，解析不到就原样返回。补丁用可选链逐层取值，任一层缺失都退回原路径，不会二次抛错。

## 验证

```
PASS  inject declared on the assistant-step registration
PASS  provides fileMentions
PASS  provides resolveFilePath
PASS  does not throw when chatFileMentions is absent
PASS  absolute posix path untouched
PASS  absolute windows path untouched
PASS  relative path joined to base — C:/ws/docs/a.md
PASS  trailing separator tolerated — C:/ws/a.md
PASS  missing base returns input
```

## 注意事项

- **这是对 profile 里第三方包的本地修改**，`dsh-genui` 升级会被覆盖，需要重新打。
- 回滚：`Copy-Item lib\client.js.bak-before-fix lib\client.js -Force`
- 根因在 genui 上游，正确修法是给上游提 PR，把 `inject` 补进它的 `apply`。
