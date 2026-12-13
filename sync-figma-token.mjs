#!/usr/bin/env node
/**
 * Sync the Figma MCP access token from Claude Code's OAuth store into the
 * DeepSeek Harness credential file (FIGMA_MCP_TOKEN).
 *
 * Why this shape: Figma's MCP server uses OAuth, and DSH has no interactive
 * OAuth flow for MCP servers. Claude Code already holds a valid token after
 * `claude mcp login plugin:figma:figma`. Copying that access token keeps a
 * single authorization source and never consumes the refresh token, so the
 * Claude Code connection stays intact.
 *
 * Usage:
 *   node sync-figma-token.mjs           # copy token, report expiry
 *   node sync-figma-token.mjs --check   # report only, never write
 *
 * When the token nears expiry:
 *   1. claude mcp login plugin:figma:figma     (browser OAuth, refreshes Claude's copy)
 *   2. node sync-figma-token.mjs               (re-copy into DSH)
 *   3. restart DeepSeek Harness                (mcp-client reads the credential at startup)
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = os.homedir();
const CLAUDE_CRED = path.join(HOME, '.claude', '.credentials.json');
const DSH_CRED = path.join(HOME, '.dsh', '.credentials.yaml');
const REF = 'FIGMA_MCP_TOKEN';
const SERVER_PREFIX = 'plugin:figma:figma';
const CHECK_ONLY = process.argv.includes('--check');

function fail(message) {
  console.error(`error: ${message}`);
  process.exit(1);
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    fail(`cannot read ${file}: ${error.message}`);
  }
}

const claude = readJson(CLAUDE_CRED);
const entries = claude?.mcpOAuth ?? {};
const key = Object.keys(entries).find((name) => name.startsWith(SERVER_PREFIX));
if (key === undefined) {
  fail(`no "${SERVER_PREFIX}" entry in ${CLAUDE_CRED} — run: claude mcp login ${SERVER_PREFIX}`);
}

const entry = entries[key];
const token = entry?.accessToken;
if (typeof token !== 'string' || token.length === 0) {
  fail(`entry "${key}" has no accessToken — re-run: claude mcp login ${SERVER_PREFIX}`);
}

const expiresAt = Number(entry.expiresAt);
const expiresOn = Number.isFinite(expiresAt) ? new Date(expiresAt) : null;
const daysLeft = expiresOn === null ? null : (expiresOn.getTime() - Date.now()) / 86400000;

console.log(`source      : ${CLAUDE_CRED}`);
console.log(`server      : ${key}`);
console.log(`token       : ${token.slice(0, 9)}… (${token.length} chars)`);
console.log(`expires     : ${expiresOn === null ? 'unknown' : expiresOn.toISOString()}` +
  (daysLeft === null ? '' : `  (${daysLeft.toFixed(1)} days left)`));
console.log(`target      : ${DSH_CRED} → refs.${REF}`);

if (daysLeft !== null && daysLeft <= 0) {
  console.error('warning: this token is already expired — re-run the claude login first');
}

if (CHECK_ONLY) {
  console.log('check only — nothing written');
  process.exit(0);
}

let raw;
try {
  raw = fs.readFileSync(DSH_CRED, 'utf8');
} catch (error) {
  fail(`cannot read ${DSH_CRED}: ${error.message}`);
}

// DSH 自己回写该文件时会带 UTF-8 BOM 和 CRLF 行尾。先剥离 BOM 再做匹配，
// 否则行首锚点 ^ 会落在 BOM 之后而失配；同时沿用原文件的换行风格，避免行尾被混写。
const hasBom = raw.charCodeAt(0) === 0xfeff;
const text = hasBom ? raw.slice(1) : raw;
const eol = text.includes('\r\n') ? '\r\n' : '\n';

const line = `  ${REF}: ${token}`;
// 关键字匹配只用空格/制表符，不吃掉 \r\n，确保插入后条目必定独占一行
const blank = '[ \\t]';
const existing = new RegExp(`^${blank}*${REF}:.*$`, 'm');

let next;
if (existing.test(text)) {
  next = text.replace(existing, line);
} else if (new RegExp(`^refs:${blank}*$`, 'm').test(text)) {
  // 已有 refs: 段但缺少该条目，直接在其下一行插入
  next = text.replace(new RegExp(`^refs:${blank}*$`, 'm'), `refs:${eol}${line}`);
} else if (/^version:/.test(text)) {
  // 完全没有 refs: 段，整体追加到文件末尾
  next = `${text.replace(/\s*$/, '')}${eol}refs:${eol}${line}${eol}`;
} else {
  fail(`${DSH_CRED} has no version: header and no refs: section — refusing to guess its shape`);
}

if (next === text) {
  console.log('credential already up to date — no write needed');
  process.exit(0);
}

// 写入前做结构自检：refs: 段唯一、条目独立成行、且 refs: 行后不再有其它内容
const refsBlocks = next.match(/^refs:/gm) ?? [];
const entryLine = new RegExp(`^${blank}+${REF}: ${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm');
const inlineAfterRefs = new RegExp(`^refs:${blank}*\\S`, 'm');
if (refsBlocks.length !== 1 || !entryLine.test(next) || inlineAfterRefs.test(next)) {
  fail('refusing to write: produced document would not be valid YAML (refs: section shape changed)');
}

const backup = `${DSH_CRED}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
fs.copyFileSync(DSH_CRED, backup);
// 保持文件原有的 BOM 状态，避免与 DSH 自身回写格式不一致
fs.writeFileSync(DSH_CRED, hasBom ? `\ufeff${next}` : next, 'utf8');

console.log(`backup      : ${backup}`);
console.log('written     : yes');
console.log('next step   : restart DeepSeek Harness so mcp-client resolves the new credential');
