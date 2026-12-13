/**
 * Figma workbench — Host half.
 *
 * Two transports, kept apart because their credentials differ:
 *
 * - MCP (`https://mcp.figma.com/mcp`) carries everything that touches file
 *   content: node trees, screenshots, and Plugin API execution. It authenticates
 *   with the OAuth access token already in the credential store as
 *   `FIGMA_MCP_TOKEN`, scope `mcp:connect`. The endpoint is stateless — no
 *   `Mcp-Session-Id` is required — so a plain JSON-RPC POST suffices and this
 *   package needs no dependency on the tool-execution pipeline.
 * - REST (`https://api.figma.com/v1`) carries only the project index, which MCP
 *   cannot serve. It needs a Personal Access Token with `file_read`, stored as
 *   `FIGMA_PAT`. Without one the panel degrades to "paste a link" instead of
 *   failing.
 *
 * The Host owns every operation. The panel calls them over one loopback route
 * and the agent reaches the same functions through the registered tool, so
 * neither side keeps its own copy of the logic.
 *
 * @module @local/dsh-figma-mcp
 */

import http from 'node:http';
import https from 'node:https';
import { createRequire } from 'node:module';
import tls from 'node:tls';

/** Locale namespace shared with the Client half. */
const NS = 'figmaWorkbench';

/** MCP server exposed by the Figma integration. */
const MCP_ENDPOINT = 'https://mcp.figma.com/mcp';

/** Default REST root. */
const REST_BASE = 'https://api.figma.com/v1';

/** Exact route the panel posts to. */
const ROUTE_PATH = '/api/figma-workbench';

/** Credential names, matching `sync-figma-token.mjs` and the Phase 0 instructions. */
const REF_MCP = 'FIGMA_MCP_TOKEN';
const REF_PAT = 'FIGMA_PAT';

/** Cap on one MCP round trip; metadata calls on large files are slow. */
const MCP_TIMEOUT_MS = 120_000;

/**
 * MCP file sessions, keyed by file key.
 *
 * `use_figma` refuses to run without a `sessionId`, and the id comes from
 * `create_session`. It is created once per file and reused for the rest of the
 * process: the session is a bookkeeping handle, not a short-lived token, and
 * re-creating it on every edit would add a round trip to each write.
 */
const fileSessions = new Map();

/**
 * Get or create the MCP session for a file.
 * @param fileKey - Figma file key.
 * @param signal - optional caller cancellation.
 * @returns the session id.
 */
async function sessionFor(fileKey, signal) {
  const existing = fileSessions.get(fileKey);
  if (existing !== undefined) return existing;
  const result = await mcpCall('create_session', {
    fileKey,
    description: 'Figma workbench: browse pages, inspect layers, apply edits.',
  }, signal);
  const parsed = firstJsonObject(contentText(result));
  const id = typeof parsed?.sessionId === 'string' ? parsed.sessionId : '';
  if (id.length === 0) throw new Error('create_session returned no sessionId');
  fileSessions.set(fileKey, id);
  return id;
}

/**
 * MCP protocol revision sent on every call.
 *
 * The endpoint is stateless, but CloudFront in front of it validates this
 * header and rejects a request without it as `400 Bad Request` — a plain HTML
 * error page, not a JSON-RPC error, so the failure surfaces as a transport
 * problem rather than a protocol one. Pinned to the revision this plugin was
 * written against.
 */
const MCP_PROTOCOL_VERSION = '2025-06-18';

/**
 * `require` for this ES module.
 *
 * `index.js` is ESM, so a bare `require(...)` is a ReferenceError. Inside
 * `detectProxy`'s `try` that error is swallowed by the `catch`, which silently
 * degrades every MCP call to a direct connection — and on a machine whose only
 * route to `mcp.figma.com` is a proxy, a direct connection is reset during the
 * TLS handshake. Building one `require` here keeps that failure from hiding.
 */
const requireFromHere = createRequire(import.meta.url);

/**
 * Node's built-in `fetch` (undici) does not read the system proxy, and
 * `mcp.figma.com` is only reachable through one on this machine — a direct
 * connection is reset during the TLS handshake. `undici` is not resolvable from
 * a plugin directory, so a CONNECT tunnel is opened by hand and the request is
 * issued over a plain `https.request` on that socket.
 *
 * The proxy is discovered from the WinINET settings rather than an env var,
 * because that is where the running proxy actually registers itself on Windows.
 * When no proxy is configured, the direct path is used unchanged.
 */
function detectProxy() {
  if (process.platform !== 'win32') {
    return process.env.HTTPS_PROXY ?? process.env.https_proxy ?? '';
  }
  try {
    const { execFileSync } = requireFromHere('node:child_process');
    const out = execFileSync(
      'reg',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings', '/v', 'ProxyServer'],
      { encoding: 'utf8', windowsHide: true, timeout: 4000 },
    );
    const match = /ProxyServer\s+REG_SZ\s+(\S+)/.exec(out);
    if (match === null) return process.env.HTTPS_PROXY ?? '';
    // `host:port` or a per-scheme list such as `http=host:port;https=host:port`.
    const raw = match[1];
    const https = /https=([^;]+)/.exec(raw);
    const picked = https === null ? raw.split(';')[0].replace(/^https?=/, '') : https[1];
    return picked.includes('://') ? picked : `http://${picked}`;
  } catch {
    return process.env.HTTPS_PROXY ?? '';
  }
}

/**
 * POST JSON to the MCP endpoint through a manual CONNECT tunnel.
 *
 * @param url - the endpoint, always https.
 * @param headers - request headers.
 * @param body - the JSON body.
 * @param proxy - proxy URL, or empty for a direct connection.
 * @param signal - optional caller cancellation.
 * @returns `{ status, text, contentType }`.
 */
function postThroughProxy(url, headers, body, proxy, signal) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const payload = Buffer.from(body, 'utf8');
    const done = (error, value) => {
      if (error !== undefined) reject(error);
      else resolve(value);
    };

    const send = (socket) => {
      const req = https.request(
        {
          host: target.hostname,
          port: Number(target.port === '' ? 443 : target.port),
          path: `${target.pathname}${target.search}`,
          method: 'POST',
          headers: { ...headers, 'Content-Length': payload.length },
          // An existing tunnel socket cannot be re-used for SNI routing, so the
          // host is passed explicitly.
          servername: target.hostname,
          createConnection: () => socket,
        },
        (res) => {
          const chunks = [];
          res.on('data', (chunk) => chunks.push(chunk));
          res.on('end', () =>
            done(undefined, {
              status: res.statusCode ?? 0,
              text: Buffer.concat(chunks).toString('utf8'),
              contentType: String(res.headers['content-type'] ?? ''),
            }),
          );
        },
      );
      req.on('error', (error) => done(error));
      if (signal !== undefined) {
        signal.addEventListener('abort', () => {
          req.destroy(new Error('aborted'));
        });
      }
      req.end(payload);
    };

    if (proxy === '') {
      const socket = tls.connect({ host: target.hostname, port: 443, servername: target.hostname }, () => send(socket));
      socket.on('error', (error) => done(error));
      return;
    }

    // CONNECT handshake, then hand the raw socket to TLS.
    const proxyUrl = new URL(proxy);
    const authority = `${target.hostname}:443`;
    const connectReq = http.request({
      host: proxyUrl.hostname,
      port: Number(proxyUrl.port === '' ? 80 : proxyUrl.port),
      method: 'CONNECT',
      path: authority,
      headers: { Host: authority },
    });
    connectReq.on('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        done(new Error(`proxy CONNECT ${String(res.statusCode)}`));
        return;
      }
      const secure = tls.connect({ socket, servername: target.hostname }, () => send(secure));
      secure.on('error', (error) => done(error));
    });
    connectReq.on('error', (error) => done(error));
    connectReq.end();
  });
}

/**
 * POST JSON to the MCP endpoint, preferring a manual tunnel when a proxy exists.
 *
 * @param url - the endpoint.
 * @param headers - request headers.
 * @param body - the JSON body.
 * @param signal - optional caller cancellation.
 * @param override - explicit proxy URL from config, `''` for a direct connection.
 * @returns `{ status, text, contentType }`.
 */
async function mcpPost(url, headers, body, signal, override) {
  const proxy = override === undefined ? detectProxy() : override;
  return postThroughProxy(url, headers, body, proxy, signal);
}

/** Cap on one REST round trip. */
const REST_TIMEOUT_MS = 30_000;

/** Cap on one panel request body; the largest payload is a change list. */
const MAX_BODY_BYTES = 256 * 1024;

/**
 * Parse an event-stream body into its JSON messages.
 *
 * The server answers either `application/json` or `text/event-stream` depending
 * on negotiation, so one request shape must handle both framings.
 * @param raw - response body text.
 * @returns decoded JSON messages in arrival order; unparsable blocks are dropped.
 */
function parseEventStream(raw) {
  const messages = [];
  for (const block of raw.split(/\r?\n\r?\n/)) {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n');
    if (data.length === 0) continue;
    try {
      messages.push(JSON.parse(data));
    } catch {
      // A partial or non-JSON event is not a protocol message.
    }
  }
  return messages;
}

/**
 * Decode a JSON-RPC body in whichever framing the server chose.
 * @param raw - response body text.
 * @param contentType - the response `content-type` header.
 * @returns decoded JSON messages.
 */
function decodeRpcBody(raw, contentType) {
  if (raw.length === 0) return [];
  if (contentType.includes('text/event-stream')) return parseEventStream(raw);
  try {
    return [JSON.parse(raw)];
  } catch {
    return [];
  }
}

/**
 * Flatten one tool result's `content` array to text.
 * @param result - the JSON-RPC `result` of a `tools/call`.
 * @returns concatenated text blocks.
 */
function contentText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .filter((text) => text.length > 0)
    .join('\n');
}

/**
 * Read the first top-level JSON object out of a tool's text payload.
 *
 * Several Figma tools answer with a JSON document, but a few prefix it with a
 * sentence (a "currently selected nodes" note, for instance), so parsing the
 * whole text is not reliable.
 * @param text - tool content text.
 * @returns the parsed object, or `undefined` when none could be read.
 */
function firstJsonObject(text) {
  const start = text.indexOf('{');
  if (start === -1) return undefined;
  // Track brace depth and string state so a nested object or a brace inside a
  // string does not end the slice early.
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(start, index + 1));
        } catch {
          return undefined;
        }
      }
    }
  }
  return undefined;
}

/**
 * Read the frame list from a REST `/v1/files?depth=2` document.
 *
 * The response is `{ document: { children: [page] } }`, and each page carries
 * its frames as direct children.
 *
 * Every page is read, not just the first. An earlier version stopped at the
 * first page to mirror `get_metadata('0:1')`, but that silently hid real
 * screens the moment the user organised them onto their own page — a design
 * file's pages are the user's own grouping, and the panel is a browser of the
 * whole file. Each frame therefore carries its page so the list can group them.
 *
 * Non-frame children (loose groups, text, sections) are skipped: a page holds
 * those beside its screens, and they are not pickable screens.
 * @param body - the parsed REST document.
 * @returns `{ id, name, type, width, height, x, y, pageId, pageName }` per frame.
 */
function restFrames(body) {
  const pages = Array.isArray(body?.document?.children) ? body.document.children : [];
  const frames = [];
  for (const page of pages) {
    if (page?.type !== 'CANVAS') continue;
    for (const child of Array.isArray(page.children) ? page.children : []) {
      if (child?.type !== 'FRAME' && child?.type !== 'COMPONENT' && child?.type !== 'COMPONENT_SET') continue;
      if (typeof child.id !== 'string' || typeof child.name !== 'string') continue;
      const box = child.absoluteBoundingBox ?? {};
      frames.push({
        id: child.id,
        name: child.name,
        type: String(child.type).toLowerCase(),
        width: Math.round(box.width ?? 0),
        height: Math.round(box.height ?? 0),
        // Absolute position on the page. The canvas lays every frame out in one
        // pannable plane, so a frame's real coordinates are what keeps the
        // artboard arrangement faithful instead of stacking them in a list.
        x: Math.round(box.x ?? 0),
        y: Math.round(box.y ?? 0),
        pageId: typeof page.id === 'string' ? page.id : '',
        pageName: typeof page.name === 'string' ? page.name : '',
      });
    }
  }
  return frames;
}

/**
 * Reduce a node document to the fields an inspector panel shows.
 *
 * The raw document is large and mostly irrelevant to a viewer: `interactions`,
 * `complexStrokeProperties`, `absoluteRenderBounds` and every child's subtree
 * say nothing a person reads off a properties panel. Keeping a fixed shape also
 * means the Client renders a stable contract rather than guessing at whatever
 * Figma returned for this node type.
 * @param node - a REST node document.
 * @returns a plain object with `undefined` entries dropped.
 */
function projectNode(node) {
  const box = node.absoluteBoundingBox ?? {};
  const paint = Array.isArray(node.fills) ? node.fills.find((f) => f.visible !== false) : undefined;
  const solid = paint?.type === 'SOLID' ? paint : undefined;
  const bound = paint?.boundVariables?.color?.id;

  const projected = {
    id: node.id,
    name: node.name,
    type: String(node.type ?? '').toUpperCase(),
    // Geometry
    width: round(box.width),
    height: round(box.height),
    x: round(box.x),
    y: round(box.y),
    rotation: round(node.rotation),
    // Layout
    layoutMode: node.layoutMode && node.layoutMode !== 'NONE' ? node.layoutMode : undefined,
    itemSpacing: node.itemSpacing,
    paddingTop: node.paddingTop,
    paddingRight: node.paddingRight,
    paddingBottom: node.paddingBottom,
    paddingLeft: node.paddingLeft,
    primaryAxisAlignItems: node.primaryAxisAlignItems,
    counterAxisAlignItems: node.counterAxisAlignItems,
    clipsContent: node.clipsContent,
    // Appearance
    fillHex: solid === undefined ? undefined : rgbaToHex(solid.color, solid.opacity),
    fillBound: typeof bound === 'string' ? bound : undefined,
    cornerRadius: node.cornerRadius,
    opacity: node.opacity,
    strokeWeight: node.strokeWeight,
    // Text
    characters: typeof node.characters === 'string' ? node.characters : undefined,
    fontFamily: node.style?.fontFamily,
    fontStyle: node.style?.fontStyle,
    fontSize: node.style?.fontSize,
    lineHeight: round(node.style?.lineHeightPx),
    // Instance
    componentId: typeof node.componentId === 'string' ? node.componentId : undefined,
    componentProperties:
      node.componentProperties === undefined
        ? undefined
        : Object.fromEntries(
            Object.entries(node.componentProperties).map(([propName, prop]) => [
              // Property names carry a "#id" suffix in the document; the panel
              // shows the human-facing part only.
              propName.replace(/#[^#]*$/, ''),
              prop?.value === undefined ? undefined : String(prop.value),
            ]),
          ),
    childCount: Array.isArray(node.children) ? node.children.length : 0,
  };

  // A uniform shape is easier to render than a sparse one.
  return Object.fromEntries(Object.entries(projected).filter(([, value]) => value !== undefined));
}

/**
 * Layer-outline cache, keyed by `fileKey|nodeId|depth`.
 *
 * The outline is re-requested whenever the panel mounts or the page changes,
 * and a page read costs 2–5 seconds at Figma's end. The tree behind a page
 * changes only when someone edits the file, so a short TTL trades a small
 * staleness window for an instant second visit. Bounded so a long session
 * across many files cannot grow without limit.
 */
const OUTLINE_TTL_MS = 60_000;
const OUTLINE_CACHE_MAX = 32;
const outlineCache = new Map();
const pickCache = new Map();
const renderCache = new Map();

function invalidateCanvas(fileKey) {
  for (const cache of [outlineCache, pickCache, renderCache]) {
    for (const key of cache.keys()) if (key.startsWith(`${fileKey}|`)) cache.delete(key);
  }
}

/**
 * Store one outline, evicting the oldest entry past the size cap.
 * @param key - cache key.
 * @param value - `{ at, rows, truncated }`.
 */
function rememberOutline(key, value) {
  outlineCache.set(key, value);
  while (outlineCache.size > OUTLINE_CACHE_MAX) {
    const oldest = outlineCache.keys().next().value;
    outlineCache.delete(oldest);
  }
}

/**
 * Project one node onto a compact outline row.
 *
 * The layer tree in a design tool shows a name, a kind and a nesting level —
 * not geometry. Keeping the row to those three fields plus the id keeps a
 * 300-node page under a few tens of kilobytes on the wire, which matters
 * because the tree is re-read every time a page is opened.
 * @param node - a REST node document.
 * @param depth - nesting level, root being 0.
 * @returns `{ id, name, type, depth, hasChildren }`.
 */
function projectOutlineRow(node, depth) {
  const kids = Array.isArray(node.children) ? node.children : [];
  return {
    id: String(node.id ?? ''),
    name: String(node.name ?? ''),
    type: String(node.type ?? '').toUpperCase(),
    depth,
    hasChildren: kids.length > 0,
    bounds: node.absoluteBoundingBox,
    renderBounds: node.absoluteRenderBounds,
    visible: node.visible !== false && node.opacity !== 0,
    clipsContent: node.clipsContent === true,
  };
}

/**
 * Flatten a page's subtree into outline rows.
 *
 * Depth-first, children after their parent, which is the order a layer list
 * draws in. A depth cap and a row cap are both applied: a real page can nest
 * dozens deep and hold thousands of nodes, and a tree nobody can scroll is not
 * more useful than a truncated one.
 * @param node - the page node.
 * @param maxDepth - deepest level to descend.
 * @param maxRows - most rows to emit.
 * @returns the outline rows.
 */
function flattenOutline(node, maxDepth, maxRows) {
  const rows = [];
  const walk = (current, depth) => {
    if (rows.length >= maxRows) return;
    rows.push(projectOutlineRow(current, depth));
    if (depth >= maxDepth) return;
    const kids = Array.isArray(current.children) ? current.children : [];
    for (const child of kids) {
      if (rows.length >= maxRows) return;
      walk(child, depth + 1);
    }
  };
  walk(node, 0);
  return rows;
}

/**
 * Compose `#rrggbb` from a Figma RGBA colour, folding paint opacity in.
 * @param color - `{ r, g, b }` in 0–1.
 * @param opacity - paint opacity in 0–1.
 * @returns hex text, or `undefined` when the colour is absent.
 */
function rgbaToHex(color, opacity) {
  if (color === undefined) return undefined;
  const channel = (value) =>
    Math.max(0, Math.min(255, Math.round((Number.isFinite(value) ? value : 0) * 255)))
      .toString(16)
      .padStart(2, '0');
  const hex = `#${channel(color.r)}${channel(color.g)}${channel(color.b)}`;
  // Only surface alpha when the paint is actually translucent.
  if (Number.isFinite(opacity) && opacity < 1) return `${hex}${channel(opacity)}`;
  return hex;
}

/**
 * Round to at most two decimals so a panel does not show float noise.
 * @param value - a number, or anything else.
 * @returns the rounded number, or `undefined`.
 */
function round(value) {
  if (!Number.isFinite(value)) return undefined;
  return Math.round(value * 100) / 100;
}

/**
 * The document is an XML tree whose child coordinates are relative to their
 * parent, so geometry cannot identify the screen list — a frame's `x`/`y` are
 * offsets, not absolute positions. Nesting depth is the reliable signal: the
 * addressed node is the root element, and its direct children are exactly the
 * screens a user picks from.
 * @param xml - the metadata document.
 * @returns `{ id, name, type, x, y, width, height }` for each direct child.
 */
function parseMetadataChildren(xml) {
  const children = [];
  // One pass over tags, tracking depth. Self-closing tags never open a level.
  const tag = /<(\/?)([a-zA-Z-]+)((?:\s+[a-zA-Z]+="[^"]*")*)\s*(\/?)>/g;
  let depth = 0;
  let sawRoot = false;
  let match;
  while ((match = tag.exec(xml)) !== null) {
    const [, closing, type, attributeText, selfClosing] = match;
    if (closing === '/') {
      depth -= 1;
      continue;
    }
    const isLeaf = selfClosing === '/';
    if (!sawRoot) {
      // The first element is the addressed node itself.
      sawRoot = true;
      if (!isLeaf) depth = 1;
      continue;
    }
    if (depth === 1) {
      const attributes = {};
      for (const pair of attributeText.matchAll(/([a-zA-Z]+)="([^"]*)"/g)) attributes[pair[1]] = pair[2];
      if (attributes.id !== undefined && attributes.name !== undefined) {
        children.push({
          id: attributes.id,
          name: attributes.name,
          type,
          x: Number(attributes.x ?? 0),
          y: Number(attributes.y ?? 0),
          width: Number(attributes.width ?? 0),
          height: Number(attributes.height ?? 0),
        });
      }
    }
    if (!isLeaf) depth += 1;
  }
  return children;
}

/**
 * Read how long the MCP token has left so the panel can warn before it lapses.
 *
 * The token is a JWT; its `exp` claim is readable without verifying the
 * signature, which is enough for a countdown. A non-JWT value reports
 * `unknown` rather than failing.
 * @param token - the access token.
 * @returns `{ expiresAt, daysLeft }`, both `null` when unreadable.
 */
function tokenHealth(token) {
  const parts = token.split('.');
  if (parts.length !== 3) return { expiresAt: null, daysLeft: null };
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (typeof payload.exp !== 'number') return { expiresAt: null, daysLeft: null };
    const expiresAt = new Date(payload.exp * 1000);
    return { expiresAt: expiresAt.toISOString(), daysLeft: (expiresAt.getTime() - Date.now()) / 86_400_000 };
  } catch {
    return { expiresAt: null, daysLeft: null };
  }
}

/**
 * Extract a file key from a Figma URL or accept a bare key.
 * @param input - a `figma.com/design/...` URL or a raw key.
 * @returns the key, or `undefined` when the input carries none.
 */
function parseFileKey(input) {
  const text = String(input ?? '').trim();
  if (text.length === 0) return undefined;
  const fromUrl = /\/(?:design|board|file|make|slides|spec)\/([0-9a-zA-Z]{10,})/.exec(text);
  if (fromUrl !== null) return fromUrl[1];
  return /^[0-9a-zA-Z]{10,}$/.test(text) ? text : undefined;
}

/** Operations the panel may propose. Kept as data so the Client renders them verbatim. */
const CHANGE_OPS = new Set(['setFill', 'setText', 'setName', 'setVisible', 'move', 'resize']);

/**
 * Validate one proposed change.
 * @param change - a candidate from the caller.
 * @returns an error string, or `undefined` when the change is usable.
 */
function validateChange(change) {
  if (change === null || typeof change !== 'object') return 'change must be an object';
  if (typeof change.nodeId !== 'string' || change.nodeId.length === 0) return 'change.nodeId is required';
  if (!CHANGE_OPS.has(change.op)) return `unsupported op "${String(change.op)}"`;
  if ((change.op === 'setFill' || change.op === 'setText' || change.op === 'setName') && typeof change.to !== 'string') {
    return `${change.op} requires a string "to"`;
  }
  if (change.op === 'setVisible' && typeof change.to !== 'boolean') return 'setVisible requires a boolean "to"';
  if (change.op === 'move' && (typeof change.to?.x !== 'number' || typeof change.to?.y !== 'number')) {
    return 'move requires "to" as { x, y }';
  }
  if (change.op === 'resize' && (typeof change.to?.width !== 'number' || typeof change.to?.height !== 'number')) {
    return 'resize requires "to" as { width, height }';
  }
  return undefined;
}

/**
 * Build the Plugin API program that applies a change list and reports the prior
 * values of everything it touched.
 *
 * The Plugin API has no transaction, so the batch records each prior value
 * before writing; `undo` replays that record. The program is plain source text
 * because `use_figma` executes it inside the file.
 * @param fileKey - file the program runs against.
 * @param changes - validated change list.
 * @returns the program source.
 */
function applyProgram(fileKey, changes) {
  return `(async () => {
  const plan = ${JSON.stringify({ fileKey, changes })};
  const before = [];
  const nodes = new Map();
  const find = (nodeId) => {
    if (nodes.has(nodeId)) return nodes.get(nodeId);
    let hit = null;
    for (const page of figma.root.children) {
      const candidate = page.findOne((node) => node.id === nodeId);
      if (candidate !== null) { hit = candidate; break; }
    }
    nodes.set(nodeId, hit);
    return hit;
  };
  const rgba = (hex) => {
    const text = hex.trim().replace(/^#/, '');
    const full = text.length === 3 ? text.split('').map((c) => c + c).join('') : text;
    const value = parseInt(full.slice(0, 6), 16);
    const a = full.length >= 8 ? parseInt(full.slice(6, 8), 16) / 255 : 1;
    return { r: ((value >> 16) & 255) / 255, g: ((value >> 8) & 255) / 255, b: (value & 255) / 255, a };
  };
  for (const change of plan.changes) {
    const node = find(change.nodeId);
    if (node === null) return { ok: false, reason: 'missing-node', nodeId: change.nodeId };
    if (change.op === 'setFill') {
      before.push({ nodeId: change.nodeId, op: 'setFill', value: JSON.parse(JSON.stringify(node.fills)) });
      node.fills = [{ type: 'SOLID', color: rgba(change.to) }];
    } else if (change.op === 'setText') {
      if (node.type !== 'TEXT') return { ok: false, reason: 'not-text', nodeId: change.nodeId };
      before.push({ nodeId: change.nodeId, op: 'setText', value: node.characters });
      await figma.loadFontAsync(node.fontName);
      node.characters = change.to;
    } else if (change.op === 'setName') {
      before.push({ nodeId: change.nodeId, op: 'setName', value: node.name });
      node.name = change.to;
    } else if (change.op === 'setVisible') {
      before.push({ nodeId: change.nodeId, op: 'setVisible', value: node.visible });
      node.visible = change.to;
    } else if (change.op === 'move') {
      before.push({ nodeId: change.nodeId, op: 'move', value: { x: node.x, y: node.y } });
      node.x = change.to.x; node.y = change.to.y;
    } else if (change.op === 'resize') {
      before.push({ nodeId: change.nodeId, op: 'resize', value: { width: node.width, height: node.height } });
      node.resize(change.to.width, change.to.height);
    }
  }
  return { ok: true, before, applied: plan.changes.length };
})()`;
}

/**
 * Build the Plugin API program that replays one snapshot.
 * @param fileKey - file the program runs against.
 * @param before - recorded prior values.
 * @returns the program source.
 */
function revertProgram(fileKey, before) {
  return `(async () => {
  const snapshot = ${JSON.stringify({ fileKey, before })};
  const nodes = new Map();
  const find = (nodeId) => {
    if (nodes.has(nodeId)) return nodes.get(nodeId);
    let hit = null;
    for (const page of figma.root.children) {
      const candidate = page.findOne((node) => node.id === nodeId);
      if (candidate !== null) { hit = candidate; break; }
    }
    nodes.set(nodeId, hit);
    return hit;
  };
  for (const entry of snapshot.before) {
    const node = find(entry.nodeId);
    if (node === null) continue;
    if (entry.op === 'setFill') node.fills = entry.value;
    else if (entry.op === 'setText') { await figma.loadFontAsync(node.fontName); node.characters = entry.value; }
    else if (entry.op === 'setName') node.name = entry.value;
    else if (entry.op === 'setVisible') node.visible = entry.value;
    else if (entry.op === 'move') { node.x = entry.value.x; node.y = entry.value.y; }
    else if (entry.op === 'resize') node.resize(entry.value.width, entry.value.height);
  }
  return { ok: true, reverted: snapshot.before.length };
})()`;
}

/**
 * Build the workbench service.
 *
 * Every method returns an explicit status instead of throwing for an expected
 * condition: the panel shows the reason, and an absent credential is a normal
 * state rather than an error.
 * @param ctx - the plugin's Host context.
 * @param config - resolved plugin config.
 * @returns the workbench service.
 */
function createWorkbench(ctx, config) {
  /** Snapshot stack for undo; one entry per applied batch. */
  const history = [];
  /** Proposals awaiting approval, keyed by id. */
  const proposals = new Map();
  let proposalSeq = 0;
  /**
   * Inverse patches for direct edits, most recent last.
   *
   * Bounded because a property panel produces many small edits in a row and
   * an unbounded stack would hold every `before` value for the whole session.
   */
  const editHistory = [];

  /**
   * Resolve one credential reference.
   * @param ref - credential name.
   * @returns the value, or `undefined` when unset.
   */
  async function credential(ref) {
    const resolved = await ctx.credentials.resolve(ref);
    return resolved?.value;
  }

  /**
   * Call one MCP tool.
   * @param name - tool name, without the `mcp__figma__` prefix.
   * @param args - tool arguments.
   * @param signal - optional caller cancellation.
   * @returns the raw JSON-RPC `result`.
   * @throws when the token is missing, the transport fails, or the server reports an error.
   */
  async function mcpCall(name, args, signal) {
    const token = await credential(REF_MCP);
    if (token === undefined) throw new Error('FIGMA_MCP_TOKEN is not set — run sync-figma-token.mjs');
    const timeout = AbortSignal.timeout(MCP_TIMEOUT_MS);
    const body = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    });
    const res = await mcpPost(
      config.mcpEndpoint,
      {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        // Required by the stateless endpoint: without it CloudFront answers 400
        // before the request reaches the Figma proxy, with an HTML body rather
        // than a JSON-RPC error.
        'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
      },
      body,
      signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
      config.proxyUrl === undefined ? undefined : config.proxyUrl,
    );
    const raw = res.text;
    const messages = decodeRpcBody(raw, res.contentType);
    if (res.status < 200 || res.status >= 300) throw new Error(`MCP HTTP ${String(res.status)}: ${raw.slice(0, 300)}`);
    const failure = messages.find((message) => message.error !== undefined);
    if (failure !== undefined) {
      throw new Error(`MCP ${name}: ${failure.error?.message ?? JSON.stringify(failure.error)}`);
    }
    const result = messages.find((message) => message.result !== undefined)?.result;
    if (result === undefined) throw new Error(`MCP ${name}: empty response`);
    if (result.isError === true) throw new Error(`MCP ${name}: ${contentText(result) || 'tool failed'}`);
    return result;
  }

  /**
   * Call one REST endpoint.
   * @param path - path below the configured base, starting with `/`.
   * @param signal - optional caller cancellation.
   * @returns `{ ok: true, body }` or `{ ok: false, reason, status?, message? }`.
   */
  async function restCall(path, signal) {
    const pat = await credential(config.patRef);
    if (pat === undefined) return { ok: false, reason: 'no-pat' };
    const timeout = AbortSignal.timeout(REST_TIMEOUT_MS);
    let res;
    try {
      res = await fetch(`${config.restBase}${path}`, {
        headers: {
          'X-Figma-Token': pat,
          // Reusing the pooled connection produced repeated ECONNRESET on this
          // deployment while the same request with a fresh connection succeeded
          // six times in a row. Something between this process and Figma —
          // a proxy or TLS inspector — drops idle reused sockets, and the
          // first request on a recycled socket dies before any response.
          // The cost is one handshake per call, which these payloads amortise.
          Connection: 'close',
        },
        signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
      });
    } catch (error) {
      const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
      return {
        ok: false,
        reason: timedOut ? 'timeout' : 'network',
        message: String(error?.cause?.code ?? error?.message ?? error),
      };
    }
    const text = await res.text();
    if (!res.ok) {
      return { ok: false, reason: `http-${res.status}`, status: res.status, message: text.slice(0, 300) };
    }
    try {
      return { ok: true, body: JSON.parse(text) };
    } catch {
      return { ok: false, reason: 'bad-json', message: text.slice(0, 300) };
    }
  }

  /**
   * Call REST, retrying a transport failure once.
   *
   * The Figma API is reached over a network this process does not control, and a
   * single connect timeout was observed on a request that succeeded 2.5s later on
   * retry. A retry is cheaper than falling through to MCP, which spends one of
   * the 20 monthly reads on the same flaky path.
   * @param path - path below the configured base.
   * @param signal - optional caller cancellation.
   * @returns the REST result, with `attempts` recorded.
   */
  async function restCallWithRetry(path, signal) {
    const first = await restCall(path, signal);
    if (first.ok || (first.reason !== 'network' && first.reason !== 'timeout')) return first;
    // A caller-cancelled request must not be retried.
    if (signal?.aborted === true) return first;
    const second = await restCall(path, signal);
    return { ...second, attempts: 2 };
  }

  /**
   * Read the frame list through MCP's `get_metadata`.
   *
   * Kept as the fallback for a deployment holding only the OAuth token, and as
   * the path a REST scope failure falls back to. `get_metadata` addresses one
   * node, so covering every page means asking for each page in turn; the first
   * call is against `0:1` so a single-page file costs exactly one call.
   * @param key - parsed file key.
   * @param signal - optional caller cancellation.
   * @returns `{ ok: true, fileKey, frames, via, pages }` or a typed failure.
   */
  async function describeViaMcp(key, signal) {
    try {
      const pages = await mcpPageList(key, signal);
      const targets = pages.length > 0 ? pages : [{ id: '0:1', name: '' }];
      const frames = [];
      for (const page of targets) {
        const result = await mcpCall('get_metadata', { fileKey: key, nodeId: page.id }, signal);
        for (const frame of parseMetadataChildren(contentText(result))) {
          frames.push({ ...frame, pageId: page.id, pageName: page.name });
        }
      }
      return { ok: true, fileKey: key, frames, via: 'mcp', pages: targets.length };
    } catch (error) {
      return { ok: false, reason: 'mcp', message: String(error?.message ?? error) };
    }
  }

  /**
   * The file's page ids and names, or an empty list when unknown.
   *
   * `get_metadata` on the document root lists its page children; a failure here
   * is not fatal, because the caller then falls back to the single `0:1` page.
   * @param key - parsed file key.
   * @param signal - optional caller cancellation.
   * @returns `{ id, name }` per page.
   */
  async function mcpPageList(key, signal) {
    try {
      const result = await mcpCall('get_metadata', { fileKey: key, nodeId: '0:0' }, signal);
      const pages = [];
      for (const node of parseMetadataChildren(contentText(result))) {
        pages.push({ id: node.id, name: node.name });
      }
      // The document's direct children are its canvases; keep only those.
      return pages.filter((page) => page.id !== '0:0');
    } catch {
      return [];
    }
  }

  return {
    /**
     * Report which credentials exist and how long the MCP token lasts.
     * @returns `{ ok, mcp: {configured, daysLeft, expiresAt}, pat: {configured, ref} }`.
     */
    async status() {
      const [mcp, pat] = await Promise.all([credential(REF_MCP), credential(config.patRef)]);
      const health = mcp === undefined ? { daysLeft: null, expiresAt: null } : tokenHealth(mcp);
      return {
        ok: true,
        mcp: { configured: mcp !== undefined, ...health },
        pat: { configured: pat !== undefined, ref: config.patRef },
      };
    },

    /**
     * List the projects the PAT can see.
     * @param signal - optional caller cancellation.
     * @returns `{ ok: true, projects }` or a typed failure the panel renders.
     */
    async listProjects(signal) {
      const result = await restCall('/me/projects', signal);
      if (!result.ok) return result;
      const projects = Array.isArray(result.body?.projects) ? result.body.projects : [];
      return { ok: true, projects: projects.map((project) => ({ id: project.id, name: project.name })) };
    },

    /**
     * Read one file's screen list.
     * @param fileKey - Figma file key or URL.
     * @param signal - optional caller cancellation.
     * @returns `{ ok: true, fileKey, frames }`.
     */
    /**
     * Read one file's screen list.
     *
     * REST is preferred for the same reason as rendering: `get_metadata` spends
     * the 20-reads-per-month MCP allowance, while `/v1/files?depth=2` does not.
     * Depth 2 is the exact level that returns a page's frames — depth 1 returns
     * the pages with their children elided, so the frames would be missing.
     * @param fileKey - Figma file key or URL.
     * @param signal - optional caller cancellation.
     * @returns `{ ok: true, fileKey, frames }`.
     */
    async describeFile(fileKey, signal) {
      const key = parseFileKey(fileKey);
      if (key === undefined) return { ok: false, reason: 'bad-file-key' };

      const pat = await credential(config.patRef);
      if (pat !== undefined) {
        const result = await restCallWithRetry(`/files/${key}?depth=2`, signal);
        if (result.ok) {
          const frames = restFrames(result.body);
          // `version` is Figma's monotonic file revision. The Client polls it to
          // know whether a canvas re-render is needed; without it the only
          // option is re-rendering on a timer and paying for unchanged frames.
          const body = result.body ?? {};
          return {
            ok: true,
            fileKey: key,
            frames,
            name: typeof body.name === 'string' ? body.name : undefined,
            version: typeof body.version === 'string' ? body.version : undefined,
            lastModified: typeof body.lastModified === 'string' ? body.lastModified : undefined,
            via: 'rest',
          };
        }
        // Only a genuine REST refusal (scope, quota, bad key) justifies falling
        // back to MCP. A transport failure is reported as itself: MCP would spend
        // a read on the same flaky network and then surface a misleading quota
        // error, hiding the real cause from the user.
        if (result.reason === 'network' || result.reason === 'timeout') {
          return { ok: false, reason: result.reason, message: result.message, via: 'rest' };
        }
        if (result.reason !== 'no-pat') {
          const fallback = await describeViaMcp(key, signal);
          if (fallback.ok === true) return fallback;
          // Both transports failed: report the REST refusal, which is the one
          // that carries an actionable status.
          return { ok: false, reason: result.reason, message: result.message };
        }
      }
      return describeViaMcp(key, signal);
    },

    /**
     * Render many nodes in one call.
     *
     * `/v1/images/:key?ids=a,b,c` renders a whole list in a single request, which
     * is what makes an all-frames canvas practical: measured on the 32-frame
     * reference file, one call for all 32 took 7.2 s and returned 32/32 URLs,
     * against 32 separate calls that each pay full round-trip latency.
     *
     * `scale` defaults low here because the canvas shows every frame scaled to
     * fit; the per-frame full-resolution render stays available through
     * `renderNodes` for the detail view.
     * @param fileKey - Figma file key or URL.
     * @param nodeIds - node ids to render.
     * @param options - `{ scale, format }`.
     * @param signal - optional caller cancellation.
     * @returns `{ ok: true, images: { [nodeId]: url }, missing }`.
     */
    async renderMany(fileKey, nodeIds, options, signal) {
      const key = parseFileKey(fileKey);
      if (key === undefined) return { ok: false, reason: 'bad-file-key' };
      const ids = (Array.isArray(nodeIds) ? nodeIds : [nodeIds]).filter(
        (id) => typeof id === 'string' && id.length > 0,
      );
      if (ids.length === 0) return { ok: false, reason: 'bad-node-id' };

      const scale = Number.isFinite(options?.scale) && options.scale > 0 ? Math.min(options.scale, 4) : 0.5;
      const format = options?.format === 'svg' ? 'svg' : 'png';
      const cacheKey = `${key}|${ids.join(',')}|${format}|${scale}`;
      const cached = renderCache.get(cacheKey);
      if (!options?.force && cached && Date.now() - cached.at < 60000) return cached.value;

      const pat = await credential(config.patRef);
      if (pat === undefined) return { ok: false, reason: 'no-pat' };

      // Figma caps the id list per request; chunking keeps a large page working
      // instead of failing the whole batch on one oversized call.
      const CHUNK = 40;
      const images = {};
      let missing = 0;

      for (let offset = 0; offset < ids.length; offset += CHUNK) {
        const chunk = ids.slice(offset, offset + CHUNK);
        const query = `ids=${chunk.map(encodeURIComponent).join(',')}&format=${format}&scale=${String(scale)}`;
        const result = await restCallWithRetry(`/images/${key}?${query}`, signal);
        if (result.ok !== true) return result;
        const map = result.body?.images ?? {};
        for (const id of chunk) {
          const url = map[id];
          if (typeof url === 'string') images[id] = url;
          else missing += 1;
        }
      }

      const value = { ok: true, images, missing, via: 'rest' };
      renderCache.set(cacheKey, { at: Date.now(), value });
      while (renderCache.size > 32) renderCache.delete(renderCache.keys().next().value);
      return value;
    },

    /**
     * Read just the file's revision.
     *
     * Polling `version` is far cheaper than re-reading the file: depth 1 returns
     * pages with their children elided (1.5 KB against 8.55 MB for a full read),
     * so a poll every few seconds costs almost nothing and only a changed
     * version triggers a re-render.
     * @param fileKey - Figma file key or URL.
     * @param signal - optional caller cancellation.
     * @returns `{ ok: true, version, lastModified }`.
     */
    async fileVersion(fileKey, signal) {
      const key = parseFileKey(fileKey);
      if (key === undefined) return { ok: false, reason: 'bad-file-key' };

      const cacheKey = `version|${key}`;
      const cached = outlineCache.get(cacheKey);
      // A short TTL keeps a page of many subscribers from each spending a call
      // on the same second.
      if (cached !== undefined && Date.now() - cached.at < 3000) return cached.value;

      const result = await restCallWithRetry(`/files/${key}?depth=1`, signal);
      if (result.ok !== true) return result;

      const body = result.body ?? {};
      const value = {
        ok: true,
        version: [body.version, body.lastModified].filter(Boolean).join('|'),
        lastModified: typeof body.lastModified === 'string' ? body.lastModified : '',
      };
      if (cached && cached.value.version !== value.version) invalidateCanvas(key);
      outlineCache.set(cacheKey, { at: Date.now(), value });
      return value;
    },

    /**
     * Read one page's layer outline.
     *
     * The panel's left column lists a file's pages and, under the open one, its
     * layer tree. Frames alone are not enough there: a reviewer drilling into a
     * screen needs the groups and text rows too, which `describeFile` does not
     * carry.
     *
     * The depth cap is ours, not Figma's: `/nodes` accepts a depth but the
     * response grows fast, so the panel asks for a shallow tree and re-requests
     * a subtree only when a node is expanded.
     * @param fileKey - Figma file key or URL.
     * @param nodeId - the page (or any subtree root) to outline.
     * @param options - `{ maxDepth, maxRows }`.
     * @param signal - optional caller cancellation.
     * @returns `{ ok: true, nodeId, rows }` or a typed failure.
     */
    async outline(fileKey, nodeId, options, signal) {
      const key = parseFileKey(fileKey);
      if (key === undefined) return { ok: false, reason: 'bad-file-key' };
      if (typeof nodeId !== 'string' || nodeId.length === 0) {
        return { ok: false, reason: 'bad-node-id' };
      }

      const maxDepth = Number.isFinite(options?.maxDepth) ? Math.max(1, Math.min(12, options.maxDepth)) : 6;
      const maxRows = Number.isFinite(options?.maxRows) ? Math.max(20, Math.min(2000, options.maxRows)) : 600;

      // `depth` is the single biggest cost lever here. Measured on a 32-frame
      // page: no depth = 8.55 MB / 15.3 s, depth=7 = 4.39 MB / 9.4 s,
      // depth=3 = 0.88 MB / 4.8 s, depth=2 = 0.23 MB / 3.1 s. The outline only
      // draws names and nesting, so asking for the whole subtree pays for
      // geometry the panel throws away.
      //
      // The panel opens with every row collapsed, so the first paint needs only
      // two levels; deeper levels arrive when a row is expanded (the Client
      // re-requests that subtree). One level past `maxDepth` keeps
      // `hasChildren` honest without pulling grandchildren.
      const depth = Math.min(8, maxDepth + 1);

      const cacheKey = `${key}|${nodeId}|${String(depth)}`;
      if (options?.force) invalidateCanvas(key);
      const cached = outlineCache.get(cacheKey);
      if (!options?.force && cached !== undefined && Date.now() - cached.at < OUTLINE_TTL_MS) {
        return { ok: true, nodeId, rows: cached.rows, truncated: cached.truncated, cached: true };
      }

      const result = await restCallWithRetry(
        `/files/${key}/nodes?ids=${encodeURIComponent(nodeId)}&depth=${String(depth)}`,
        signal,
      );
      if (result.ok !== true) return result;

      const entry = result.body?.nodes?.[nodeId];
      const node = entry?.document;
      if (node === undefined) return { ok: false, reason: 'no-node', message: nodeId };

      const rows = flattenOutline(node, maxDepth, maxRows);
      const truncated = rows.length >= maxRows;
      rememberOutline(cacheKey, { at: Date.now(), rows, truncated });
      return { ok: true, nodeId, rows, truncated };
    },

    /**
     * Read one node's properties, reduced to what an inspector shows.
     *
     * `/v1/files/:key/nodes` returns the full node document, which carries far
     * more than a panel can use (interactions, stroke geometry, every child's
     * subtree). This projects it onto the fields the Figma inspector exposes:
     * geometry, layout, fill, corner, opacity and — for text and instances — the
     * characters, font and component identity.
     * @param fileKey - Figma file key or URL.
     * @param nodeId - the node to inspect.
     * @param signal - optional caller cancellation.
     * @returns `{ ok: true, node }` with a stable shape, or a typed failure.
     */
    async inspectNode(fileKey, nodeId, signal) {
      const key = parseFileKey(fileKey);
      if (key === undefined) return { ok: false, reason: 'bad-file-key' };
      if (typeof nodeId !== 'string' || nodeId.length === 0) return { ok: false, reason: 'bad-node-id' };

      const result = await restCallWithRetry(`/files/${key}/nodes?ids=${encodeURIComponent(nodeId)}&depth=1`, signal);
      if (result.ok !== true) return result;

      const entry = result.body?.nodes?.[nodeId];
      const node = entry?.document;
      if (node === undefined) return { ok: false, reason: 'no-node', message: nodeId };
      return { ok: true, node: projectNode(node) };
    },

    // Shared by hover indexing and explicit selection; fetch one object only.
    async loadPickTree(fileKey, nodeId, signal) {
      const key = parseFileKey(fileKey);
      if (!key || typeof nodeId !== 'string') return { ok: false, reason: 'bad-node-id' };
      const cacheKey = `${key}|${nodeId}`;
      let entry = pickCache.get(cacheKey);
      if (!entry || Date.now() - entry.at >= 60000) {
        const result = await restCallWithRetry(`/files/${key}/nodes?ids=${encodeURIComponent(nodeId)}`, signal);
        if (!result.ok) return result;
        const tree = result.body?.nodes?.[nodeId]?.document;
        if (!tree) return { ok: false, reason: 'no-node' };
        entry = { at: Date.now(), tree };
        pickCache.set(cacheKey, entry);
        while (pickCache.size > 8) pickCache.delete(pickCache.keys().next().value);
      }
      return { ok: true, tree: entry.tree };
    },

    async hitMap(fileKey, nodeId, signal) {
      const result = await this.loadPickTree(fileKey, nodeId, signal);
      if (!result.ok) return result;
      return { ok: true, rows: flattenOutline(result.tree, Infinity, Infinity) };
    },

    async pickNode(fileKey, nodeId, point, signal) {
      if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return { ok: false, reason: 'bad-point' };
      const result = await this.loadPickTree(fileKey, nodeId, signal);
      if (!result.ok) return result;
      const contains = (box) => box && point.x >= box.x && point.y >= box.y &&
        point.x <= box.x + box.width && point.y <= box.y + box.height;
      const walk = (node, ancestors) => {
        if (node.visible === false || node.opacity === 0) return null;
        const inside = contains(node.absoluteBoundingBox);
        if (node.clipsContent && !inside) return null;
        const path = [...ancestors, projectOutlineRow(node, ancestors.length)];
        const children = node.children ?? [];
        for (let i = children.length - 1; i >= 0; i--) {
          const hit = walk(children[i], path);
          if (hit) return hit;
        }
        return inside ? { node: projectNode(node), path } : null;
      };
      const hit = walk(result.tree, []);
      return { ok: true, node: hit?.node ?? null, path: hit?.path ?? [] };
    },

    /**
     * Render one or more nodes to PNG.
     *
     * Two transports serve this, and the choice matters because their quotas are
     * separate: MCP reads are capped at 20 calls per month on a Starter/View
     * seat, while the REST image endpoint has its own allowance. So REST is
     * preferred whenever a PAT exists, and MCP is the fallback for a deployment
     * with only the OAuth token.
     *
     * REST also renders several nodes per call and accepts `scale`, which is why
     * it is the better fit for a large stage.
     * @param fileKey - Figma file key or URL.
     * @param nodeIds - one node id or a list of them.
     * @param options - `{ scale, maxDimension }`; REST uses `scale`, MCP uses `maxDimension`.
     * @param signal - optional caller cancellation.
     * @returns `{ ok: true, images: { [nodeId]: url }, via }`.
     */
    async renderNodes(fileKey, nodeIds, options, signal) {
      const key = parseFileKey(fileKey);
      if (key === undefined) return { ok: false, reason: 'bad-file-key' };
      const ids = (Array.isArray(nodeIds) ? nodeIds : [nodeIds])
        .filter((id) => typeof id === 'string' && id.length > 0);
      if (ids.length === 0) return { ok: false, reason: 'bad-node-id' };

      const scale = Number.isFinite(options?.scale) && options.scale > 0 ? Math.min(options.scale, 4) : 2;
      const pat = await credential(config.patRef);

      if (pat !== undefined) {
        const query = `ids=${ids.map(encodeURIComponent).join(',')}&format=png&scale=${scale}`;
        const result = await restCallWithRetry(`/images/${key}?${query}`, signal);
        if (result.ok) {
          const images = result.body?.images ?? {};
          // Figma answers 200 with a null entry for a node it could not render,
          // so a partial result is still a success for the nodes that worked.
          const usable = Object.fromEntries(Object.entries(images).filter(([, url]) => typeof url === 'string'));
          if (Object.keys(usable).length > 0) return { ok: true, images: usable, via: 'rest' };
          return { ok: false, reason: 'no-image', message: JSON.stringify(result.body).slice(0, 300) };
        }
        // A transport failure is reported as itself: falling through to MCP would
        // spend a monthly read on the same broken path and then blame the quota.
        if (result.reason === 'network' || result.reason === 'timeout') {
          return { ok: false, reason: result.reason, message: result.message, via: 'rest' };
        }
        // A scope or quota refusal on REST should not hide a working MCP path.
        if (result.reason !== 'no-pat') {
          const fallback = await this.screenshot(key, ids[0], options, signal);
          if (fallback.ok === true) return { ok: true, images: { [ids[0]]: fallback.url }, via: 'mcp' };
          return { ok: false, reason: result.reason, message: result.message };
        }
      }

      const fallback = await this.screenshot(key, ids[0], options, signal);
      return fallback.ok === true
        ? { ok: true, images: { [ids[0]]: fallback.url }, via: 'mcp' }
        : fallback;
    },

    /**
     * Read one node's rendered image through MCP.
     *
     * `maxDimension` controls the render's long edge. The tool defaults to 1024,
     * which downsamples a 1606px-wide frame and looks soft when the panel shows
     * it full-screen; 2560 returns the frame at native size (measured: a
     * 1606x932 frame comes back as exactly 1606x932 at 2560, and no larger at
     * 4096, so the server never upscales past native).
     * @param fileKey - Figma file key or URL.
     * @param nodeId - node to render.
     * @param options - `{ maxDimension }`; omitted keeps the tool default.
     * @param signal - optional caller cancellation.
     * @returns `{ ok: true, url }`; the MCP tool answers with a hosted PNG URL.
     */
    async screenshot(fileKey, nodeId, options, signal) {
      const key = parseFileKey(fileKey);
      if (key === undefined) return { ok: false, reason: 'bad-file-key' };
      if (typeof nodeId !== 'string' || nodeId.length === 0) return { ok: false, reason: 'bad-node-id' };
      const args = { fileKey: key, nodeId };
      const maxDimension = options?.maxDimension;
      if (Number.isInteger(maxDimension) && maxDimension > 0) args.maxDimension = Math.min(maxDimension, 65536);
      try {
        const result = await mcpCall('get_screenshot', args, signal);
        const text = contentText(result);
        const parsed = firstJsonObject(text);
        const url = parsed?.image_url ?? parsed?.url ?? /https:\/\/[^\s"')]+/.exec(text)?.[0];
        return url === undefined
          ? { ok: false, reason: 'no-image', message: text.slice(0, 300) }
          : { ok: true, url };
      } catch (error) {
        return { ok: false, reason: 'mcp', message: String(error?.message ?? error) };
      }
    },

    /**
     * Record a change set for approval. Nothing is written here.
     * @param request - `{ fileKey, changes[] }`.
     * @returns `{ ok: true, proposal }`.
     */
    propose(request) {
      const key = parseFileKey(request?.fileKey);
      if (key === undefined) return { ok: false, reason: 'bad-file-key' };
      const changes = Array.isArray(request?.changes) ? request.changes : [];
      if (changes.length === 0) return { ok: false, reason: 'no-changes' };
      for (const change of changes) {
        const problem = validateChange(change);
        if (problem !== undefined) return { ok: false, reason: 'bad-change', message: problem };
      }
      proposalSeq += 1;
      const proposal = {
        id: `p${proposalSeq}`,
        fileKey: key,
        changes: changes.map((change) => ({ ...change })),
        createdAt: new Date().toISOString(),
      };
      proposals.set(proposal.id, proposal);
      return { ok: true, proposal };
    },

    /**
     * Pending proposals, oldest first.
     * @returns `{ ok: true, proposals }`.
     */
    listProposals() {
      return { ok: true, proposals: [...proposals.values()] };
    },

    /**
     * Discard a proposal.
     * @param id - proposal id.
     * @returns `{ ok: true }`.
     */
    discardProposal(id) {
      proposals.delete(id);
      return { ok: true };
    },

    /**
     * Edit one node's properties directly through the Plugin API.
     *
     * This is the live-editing path: the write happens inside Figma's own
     * process, so every open client shows the change immediately — there is no
     * render to wait for and no poll to catch up.
     *
     * The prior values come back in the result, which the caller keeps so the
     * same properties can be restored. Unlike `propose`/`applyProposal`, this
     * is not staged: a property panel that asked for confirmation on every
     * keystroke would be unusable, so the caller decides when to commit by
     * calling this once per edit.
     * @param fileKey - Figma file key or URL.
     * @param nodeId - the node to edit.
     * @param props - property bag; see `editProgram`.
     * @param signal - optional caller cancellation.
     * @returns `{ ok: true, before, after, skipped }`.
     */
    async editNode(fileKey, nodeId, props, signal) {
      const key = parseFileKey(fileKey);
      if (key === undefined) return { ok: false, reason: 'bad-file-key' };
      if (typeof nodeId !== 'string' || nodeId.length === 0) return { ok: false, reason: 'bad-node-id' };
      if (props === null || typeof props !== 'object' || Object.keys(props).length === 0) {
        return { ok: false, reason: 'empty-patch' };
      }
      try {
        const result = await mcpCall(
          'use_figma',
          {
            fileKey: key,
            sessionId: await sessionFor(key, signal),
            code: editProgram(nodeId, props),
            description: `Edit ${String(Object.keys(props).length)} property(ies)`,
          },
          signal,
        );
        const text = contentText(result);
        const parsed = firstJsonObject(text);
        if (parsed?.ok !== true) {
          return { ok: false, reason: parsed?.reason ?? 'plugin-failed', message: text.slice(0, 500) };
        }
        // Record the inverse so the caller can roll back without a second read.
        editHistory.push({ fileKey: key, nodeId, before: parsed.before ?? {} });
        if (editHistory.length > 100) editHistory.shift();
        invalidateCanvas(key);
        return { ok: true, before: parsed.before ?? {}, after: parsed.after ?? {}, skipped: parsed.skipped ?? [] };
      } catch (error) {
        return { ok: false, reason: 'mcp', message: String(error?.message ?? error) };
      }
    },

    /**
     * Revert the most recent direct edit.
     * @param signal - optional caller cancellation.
     * @returns `{ ok: true, nodeId }`.
     */
    async undoEdit(signal) {
      const last = editHistory.pop();
      if (last === undefined) return { ok: false, reason: 'nothing-to-undo' };
      const result = await this.editNode(last.fileKey, last.nodeId, last.before, signal);
      if (result.ok !== true) {
        // Put it back so a failed revert can be retried.
        editHistory.push(last);
        return result;
      }
      return { ok: true, nodeId: last.nodeId };
    },

    /**
     * Apply an approved proposal through the Plugin API.
     * @param id - proposal id.
     * @param signal - optional caller cancellation.
     * @returns `{ ok: true, applied, snapshotId }`.
     */
    async applyProposal(id, signal) {
      const proposal = proposals.get(id);
      if (proposal === undefined) return { ok: false, reason: 'unknown-proposal' };
      try {
        const result = await mcpCall(
          'use_figma',
          {
            fileKey: proposal.fileKey,
            sessionId: await sessionFor(proposal.fileKey, signal),
            code: applyProgram(proposal.fileKey, proposal.changes),
            description: `Apply ${String(proposal.changes.length)} change(s)`,
          },
          signal,
        );
        const text = contentText(result);
        const parsed = firstJsonObject(text);
        if (parsed?.ok !== true) {
          return { ok: false, reason: parsed?.reason ?? 'plugin-failed', message: text.slice(0, 500) };
        }
        const snapshot = { id: `s${String(history.length + 1)}`, fileKey: proposal.fileKey, before: parsed.before ?? [] };
        history.push(snapshot);
        proposals.delete(id);
        return { ok: true, applied: parsed.applied ?? proposal.changes.length, snapshotId: snapshot.id };
      } catch (error) {
        return { ok: false, reason: 'mcp', message: String(error?.message ?? error) };
      }
    },

    /**
     * Revert the most recent applied batch.
     * @param signal - optional caller cancellation.
     * @returns `{ ok: true, reverted }`.
     */
    async undo(signal) {
      const snapshot = history.at(-1);
      if (snapshot === undefined) return { ok: false, reason: 'nothing-to-undo' };
      try {
        const result = await mcpCall(
          'use_figma',
          { fileKey: snapshot.fileKey, code: revertProgram(snapshot.fileKey, snapshot.before), description: 'Revert last change' },
          signal,
        );
        const text = contentText(result);
        const parsed = firstJsonObject(text);
        if (parsed?.ok !== true) return { ok: false, reason: parsed?.reason ?? 'plugin-failed', message: text.slice(0, 500) };
        history.pop();
        return { ok: true, reverted: parsed.reverted ?? snapshot.before.length };
      } catch (error) {
        return { ok: false, reason: 'mcp', message: String(error?.message ?? error) };
      }
    },

    /**
     * Report what can be undone.
     * @returns `{ ok: true, depth, snapshots }`.
     */
    undoState() {
      return {
        ok: true,
        depth: history.length,
        snapshots: history.map((snapshot) => ({
          id: snapshot.id,
          fileKey: snapshot.fileKey,
          entries: snapshot.before.length,
        })),
      };
    },
  };
}

/**
 * Build a Plugin API program that edits one node's arbitrary properties.
 *
 * Unlike `applyProgram`, which is limited to a fixed op list, this accepts a
 * property bag and applies each entry generically. That is what makes the
 * canvas an editor rather than a viewer: any writable Plugin API property —
 * `x`, `y`, `width`, `cornerRadius`, `opacity`, `visible`, `characters`,
 * `fills`, `strokes` — can be set from the panel without adding an op per field.
 *
 * The program reads every prior value first so `undo` has something to replay,
 * and it loads the node's own font before touching text: a TEXT node's
 * `fontName` is often a font the script has not loaded, and writing
 * `characters` without loading it throws.
 * @param nodeId - the node to edit.
 * @param props - property bag, already validated by the caller.
 * @returns the program source.
 */
function editProgram(nodeId, props) {
  return `(async () => {
  const target = ${JSON.stringify(nodeId)};
  const patch = ${JSON.stringify(props)};
  let node = null;
  for (const page of figma.root.children) {
    const hit = page.findOne((n) => n.id === target);
    if (hit !== null) { node = hit; break; }
  }
  if (node === null) return { ok: false, reason: 'missing-node', nodeId: target };

  const before = {};
  const skipped = [];

  // Text needs its current font loaded before characters can change.
  if (typeof patch.characters === 'string' && node.type === 'TEXT') {
    try {
      if (node.fontName !== figma.mixed) await figma.loadFontAsync(node.fontName);
      else {
        const seen = new Set();
        for (const seg of node.getStyledTextSegments(['fontName'])) {
          const key = seg.fontName.family + '|' + seg.fontName.style;
          if (seen.has(key)) continue;
          seen.add(key);
          await figma.loadFontAsync(seg.fontName);
        }
      }
    } catch (error) {
      return { ok: false, reason: 'font-load', message: String(error && error.message ? error.message : error) };
    }
  }

  for (const key of Object.keys(patch)) {
    const value = patch[key];
    try {
      if (key === 'characters') {
        before[key] = node.characters;
        node.characters = value;
      } else if (key === 'fills' || key === 'strokes') {
        before[key] = JSON.parse(JSON.stringify(node[key]));
        node[key] = Array.isArray(value) ? value : [];
      } else if (key === 'visible') {
        before[key] = node.visible;
        node.visible = value === true;
      } else if (key === 'name') {
        before[key] = node.name;
        node.name = String(value);
      } else {
        // Everything else is a plain assignable scalar: x, y, width, height,
        // rotation, cornerRadius, opacity, strokeWeight, ...
        if (!(key in node)) { skipped.push(key); continue; }
        before[key] = node[key];
        node[key] = value;
      }
    } catch (error) {
      // One bad property must not abandon the rest of the patch.
      skipped.push(key + ': ' + String(error && error.message ? error.message : error));
    }
  }

  const after = {};
  for (const key of Object.keys(patch)) {
    try { after[key] = key === 'fills' || key === 'strokes' ? JSON.parse(JSON.stringify(node[key])) : node[key]; }
    catch { after[key] = undefined; }
  }
  return { ok: true, nodeId: target, before, after, skipped };
})();`;
}

/**
 * Answer one workbench request.
 * @param service - the workbench service.
 * @param action - operation name.
 * @param payload - operation arguments.
 * @returns the operation result.
 */
async function dispatch(service, action, payload) {
  switch (action) {
    case 'status':
      return service.status();
    case 'listProjects':
      return service.listProjects();
    case 'describeFile':
      return service.describeFile(payload?.fileKey);
    case 'screenshot':
      return service.screenshot(payload?.fileKey, payload?.nodeId, {
        maxDimension: payload?.maxDimension,
      });
    case 'renderNodes':
      return service.renderNodes(payload?.fileKey, payload?.nodeIds, { scale: payload?.scale });
    case 'inspectNode':
      return service.inspectNode(payload?.fileKey, payload?.nodeId);
    case 'pickNode':
      return service.pickNode(payload?.fileKey, payload?.nodeId, payload?.point);
    case 'hitMap':
      return service.hitMap(payload?.fileKey, payload?.nodeId);
    case 'editNode':
      return service.editNode(payload?.fileKey, payload?.nodeId, payload?.props);
    case 'undoEdit':
      return service.undoEdit();
    case 'renderMany':
      return service.renderMany(payload?.fileKey, payload?.nodeIds, {
        scale: payload?.scale,
        format: payload?.format,
        force: payload?.force,
      });
    case 'fileVersion':
      return service.fileVersion(payload?.fileKey);
    case 'outline':
      return service.outline(payload?.fileKey, payload?.nodeId, {
        maxDepth: payload?.maxDepth,
        maxRows: payload?.maxRows,
        force: payload?.force,
      });
    case 'propose':
      return service.propose(payload);
    case 'listProposals':
      return service.listProposals();
    case 'discardProposal':
      return service.discardProposal(payload?.id);
    case 'applyProposal':
      return service.applyProposal(payload?.id);
    case 'undo':
      return service.undo();
    case 'undoState':
      return service.undoState();
    default:
      return { ok: false, reason: 'unknown-action', message: String(action) };
  }
}

/** Chinese copy for the tool description. */
const zh = {
  toolDescription:
    '读取与修改 Figma 设计：列工程、看 frame 树、取截图、提交变更提案、应用与撤销。写操作必须先 propose 再由用户确认 applyProposal。',
  actionParameter:
    '要执行的操作：status / listProjects / describeFile / screenshot / propose / listProposals / discardProposal / applyProposal / undo / undoState。',
  fileKeyParameter: 'Figma 文件 key，或完整的 figma.com 链接。',
  nodeIdParameter: '节点 id，例如 "2:43"，用于截图。',
  maxDimensionParameter:
    '截图长边像素。默认 1024（会被缩放，偏糊）；大屏展示用 2560 可拿到原生尺寸。上限 65536。',
  changesParameter:
    'propose 用：变更数组，每项 { op, nodeId, from?, to }。op 取值 setFill（to 为 "#rrggbb"）、setText（to 为字符串）、setName、setVisible（to 为布尔）、move（to 为 {x,y}）、resize（to 为 {width,height}）。',
  idParameter: '提案 id，用于 discardProposal 与 applyProposal。',
};

/** English copy for the tool description. */
const en = {
  toolDescription:
    'Read and modify Figma designs: list projects, inspect frames, fetch screenshots, propose changes, then apply and undo them. A write must be proposed first and approved by the user before applyProposal.',
  actionParameter:
    'Operation: status / listProjects / describeFile / screenshot / propose / listProposals / discardProposal / applyProposal / undo / undoState.',
  fileKeyParameter: 'Figma file key, or a full figma.com URL.',
  nodeIdParameter: 'Node id such as "2:43", for screenshot.',
  maxDimensionParameter:
    'Long-edge pixels for a screenshot. Defaults to 1024 (downscaled, soft); use 2560 for a native-size render on a large display. Maximum 65536.',
  changesParameter:
    'For propose: an array of { op, nodeId, from?, to }. op is setFill (to is "#rrggbb"), setText (to is a string), setName, setVisible (to is a boolean), move (to is {x,y}), or resize (to is {width,height}).',
  idParameter: 'Proposal id, for discardProposal and applyProposal.',
};

export const name = 'figma-workbench';

/** Required services; `webServer` is injected separately so a headless profile still loads. */
export const inject = ['credentials', 'tools'];

/**
 * Build a config schema in the shape Cordis validates.
 *
 * Cordis runs `Config['~standard'].validate(raw)` before activation and treats
 * a returned `issues` array as a load failure. `@deepseek-ai/schemastery` is
 * the usual source of that shape, but it is not resolvable from a plugin
 * installed by directory link: a linked package keeps its real path, so bare
 * specifier resolution walks up from the workspace and never reaches the
 * profile's `node_modules`. Rather than depend on an absolute path into the
 * profile, this declares the same `~standard` contract directly — Cordis reads
 * nothing else from `Config`.
 * @param {Record<string, { type: 'string'|'number'|'boolean', default?: unknown }>} fields - field descriptors.
 * @returns a schema exposing `~standard.validate`.
 */
function configSchema(fields) {
  return {
    '~standard': {
      version: 1,
      vendor: 'dsh-figma-workbench',
      /**
       * Validate and fill defaults.
       * @param {unknown} raw - the row's `config` from `cordis.patch.yml`.
       * @returns `{ value }` on success or `{ issues }` on failure.
       */
      validate(raw) {
        const source = raw === null || typeof raw !== 'object' ? {} : raw;
        const value = {};
        const issues = [];
        for (const [key, field] of Object.entries(fields)) {
          const provided = source[key];
          if (provided === undefined) {
            if ('default' in field) value[key] = field.default;
            continue;
          }
          if (typeof provided !== field.type) {
            issues.push({ message: `expected ${field.type}`, path: [key] });
            continue;
          }
          value[key] = provided;
        }
        return issues.length > 0 ? { issues } : { value };
      },
    },
  };
}

/**
 * Plugin config schema.
 *
 * Every field has a default, so the patch row's `config: {}` is valid.
 */
export const Config = configSchema({
  mcpEndpoint: { type: 'string', default: MCP_ENDPOINT },
  restBase: { type: 'string', default: REST_BASE },
  patRef: { type: 'string', default: REF_PAT },
  routePath: { type: 'string', default: ROUTE_PATH },
  // Proxy for the MCP transport. Absent keeps the platform autodetect (WinINET
  // on Windows, HTTPS_PROXY elsewhere); an empty string forces a direct
  // connection, which is what a machine with no proxy needs when a stale
  // HTTPS_PROXY is exported in its shell.
  proxyUrl: { type: 'string', default: undefined },
});

/**
 * Host plugin body.
 * @param ctx - plugin context.
 * @param config - resolved config.
 */
export function apply(ctx, config) {
  const service = createWorkbench(ctx, config);
  ctx.effect(() => ctx.provide('figmaWorkbench', service), 'figma-workbench: service');

  // The loopback route the panel posts to. A headless composition has no
  // `webServer`, and then only the tool below is reachable.
  //
  // This is an `exact` route, and route matching prefers the exact table over
  // the `/api` prefix that `dsh-client-connection` guards. An exact route
  // therefore never reaches that guard, so the browser-cookie check has to run
  // here: without it any page in the browser could read this user's Figma files
  // through the loopback listener.
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(
      () =>
        webCtx.webServer.register({
          kind: 'exact',
          path: config.routePath,
          handler: async (req, res) => {
            const refuse = (status, reason) => {
              res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
              res.end(JSON.stringify({ ok: false, reason }));
            };
            // Resolve the connection service per request, never once at
            // registration: plugin activation order is not fixed, so reading it
            // when this route registers can observe `undefined` and then skip the
            // check forever. A composition with no browser carrier has no
            // connection service at all, which is the one case that proceeds
            // without a cookie.
            const connection = webCtx.get('connection');
            if (connection !== undefined) {
              let admitted = false;
              try {
                admitted = connection.admit(req).peer !== undefined;
              } catch {
                admitted = false;
              }
              if (!admitted) {
                refuse(401, 'unauthenticated');
                return;
              }
            }
            if (req.method !== 'POST') {
              res.writeHead(405, { 'Content-Type': 'application/json', Allow: 'POST' });
              res.end(JSON.stringify({ ok: false, reason: 'method-not-allowed' }));
              return;
            }
            const chunks = [];
            let total = 0;
            for await (const chunk of req) {
              total += chunk.length;
              if (total > MAX_BODY_BYTES) {
                refuse(413, 'body-too-large');
                return;
              }
              chunks.push(chunk);
            }
            let body;
            try {
              body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            } catch {
              refuse(400, 'bad-json');
              return;
            }
            let result;
            try {
              result = await dispatch(service, body?.action, body?.payload);
            } catch (error) {
              result = { ok: false, reason: 'exception', message: String(error?.message ?? error) };
            }
            res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify(result));
          },
        }),
      'figma-workbench: route',
    );
  });

  // The agent's entry point into the same operations the panel calls.
  ctx.effect(
    () =>
      ctx.tools.register({
        name: 'figma_workbench',
        description: zh.toolDescription,
        parameters: {
          type: 'object',
          properties: {
            action: { type: 'string', description: zh.actionParameter },
            fileKey: { type: 'string', description: zh.fileKeyParameter },
            nodeId: { type: 'string', description: zh.nodeIdParameter },
            maxDimension: { type: 'integer', description: zh.maxDimensionParameter },
            changes: { type: 'array', items: { type: 'object' }, description: zh.changesParameter },
            id: { type: 'string', description: zh.idParameter },
          },
          required: ['action'],
        },
        output: {
          schema: { type: 'object' },
          render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
        },
        async execute(args) {
          return dispatch(service, args?.action, args);
        },
      }),
    'figma-workbench: tool',
  );
}
