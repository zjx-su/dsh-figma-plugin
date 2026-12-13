![A design file on the left and the agent's tool call panel on the right, connected by an arrow](preview.svg)

## What it does

Two things, over two separate transports.

**1. Fifty `mcp__figma__*` tools for the agent**

- Connects `https://mcp.figma.com/mcp`
- Read: design context, screenshots, variables, libraries, Code Connect maps, comments, motion data
- Write: `use_figma` runs the Plugin API inside a file, creating, changing, and deleting nodes
- Generate: diagrams, images, vector illustrations, shaders, generative plugins

**2. A right-Sidebar panel (the Figma tab)**

- Lists visible projects (needs a PAT)
- Opens any file from a pasted Figma link
- Reads the file's frame tree and previews each screen
- Shows a pending change as a diff; nothing is written until you press Apply, and one step can be undone
- Warns in the toolbar when the token has under 14 days left

The agent reaches the same operations through a new `figma_workbench` tool, whose `action`
is one of `status`, `listProjects`, `describeFile`, `screenshot`, `propose`, `listProposals`,
`discardProposal`, `applyProposal`, `undo`, or `undoState`.

## Why a write takes two steps

`use_figma` runs arbitrary Plugin API code with no sandbox, so one mistaken call can ruin a
whole board. Writing is therefore split:

```
propose (records only, writes nothing) → you see the diff in the panel → applyProposal (writes)
```

Before writing, the prior value of every touched property is snapshotted; `undo` replays it.
Verified on a real file: changing a divider's fill and then undoing restored the node's
`fills` exactly, including its original variable binding.

## Credentials

| Credential | Purpose | How to get it |
|---|---|---|
| `FIGMA_MCP_TOKEN` | Read and write file content, screenshots, Plugin API | Figma OAuth (scope `mcp:connect`); expires after about 90 days |
| `FIGMA_PAT` | List projects (optional) | Figma → Settings → Security → Personal access tokens, with `file_read` |

`FIGMA_MCP_TOKEN` is synced from Claude Code's authorization store by `sync-figma-token.mjs`,
or written directly under `refs` in `~/.dsh/.credentials.yaml`.

`FIGMA_PAT` is optional: without it the panel falls back to "paste a link", and reading and
writing both still work — only the project list is missing.

## Limitations

- An expired token fails every Figma tool until it is re-synced and Harness restarts (the panel warns 14 days ahead)
- No live sync: Figma gives MCP no push channel, so the panel polls for pending proposals
- Writes have no sandbox — `use_figma` runs arbitrary Plugin API code, which is exactly why approval is two steps
- One file at a time; a cross-file batch means binding a new file key each time
- Avoid whole pages on large files: `get_design_context` returns enormous output, so the panel reads one frame at a time

The full assessment, measured on this machine, is in `docs/FEASIBILITY.md`.
