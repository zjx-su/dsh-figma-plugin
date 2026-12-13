#!/usr/bin/env node
/**
 * Write Figma credentials into the DSH credential file.
 *
 * `@local/dsh-figma-mcp` resolves two references from `~/.dsh/.credentials.yaml`:
 *
 *   FIGMA_MCP_TOKEN  OAuth access token for https://mcp.figma.com/mcp (required
 *                    for every read and write of file content)
 *   FIGMA_PAT        Personal Access Token for https://api.figma.com/v1
 *                    (optional; only the project list and REST image rendering
 *                    need it)
 *
 * This script merges either or both into the `refs:` section without touching
 * the rest of the document. It keeps the file's BOM state and line endings,
 * because DSH rewrites the same file and a mixed style would show up as a diff
 * on every save.
 *
 * Usage
 *   node set-token.mjs --mcp figu_xxx
 *   node set-token.mjs --pat figd_xxx
 *   node set-token.mjs --mcp figu_xxx --pat figd_xxx
 *   node set-token.mjs --from-claude          copy the token Claude Code already holds
 *   node set-token.mjs --check                report only, never write
 *
 * Getting an MCP token on a fresh machine
 *   Figma's remote MCP server is OAuth-only and only admits clients on its
 *   catalog (VS Code, Cursor, Claude Code, Codex). The usual route is to sign in
 *   once with one of them, then copy the resulting access token here:
 *
 *     claude mcp add --transport http figma https://mcp.figma.com/mcp
 *     claude mcp login plugin:figma:figma      # browser OAuth
 *     node set-token.mjs --from-claude
 *
 *   The token lasts about 90 days. Re-run the login and this script when it
 *   stops working, then restart DSH.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = os.homedir();
const DSH_HOME = process.env.DSH_HOME ?? path.join(HOME, '.dsh');
const DSH_CRED = path.join(DSH_HOME, '.credentials.yaml');
const CLAUDE_CRED = path.join(HOME, '.claude', '.credentials.json');
const CLAUDE_SERVER_PREFIX = 'plugin:figma:figma';

const argv = process.argv.slice(2);

function flag(name) {
  return argv.includes(name);
}

function option(name) {
  const index = argv.indexOf(name);
  if (index === -1) return undefined;
  const value = argv[index + 1];
  if (value === undefined || value.startsWith('--')) {
    fail(`${name} needs a value`);
  }
  return value;
}

function fail(message) {
  console.error(`error: ${message}`);
  process.exit(1);
}

/** Read the access token Claude Code holds for the Figma MCP server. */
function tokenFromClaude() {
  let raw;
  try {
    raw = fs.readFileSync(CLAUDE_CRED, 'utf8');
  } catch (error) {
    fail(`cannot read ${CLAUDE_CRED}: ${error.message}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    fail(`${CLAUDE_CRED} is not JSON: ${error.message}`);
  }
  const entries = parsed?.mcpOAuth ?? {};
  const key = Object.keys(entries).find((name) => name.startsWith(CLAUDE_SERVER_PREFIX));
  if (key === undefined) {
    fail(`no "${CLAUDE_SERVER_PREFIX}" entry in ${CLAUDE_CRED} — sign in first: claude mcp login ${CLAUDE_SERVER_PREFIX}`);
  }
  const token = entries[key]?.accessToken;
  if (typeof token !== 'string' || token.length === 0) {
    fail(`entry "${key}" has no accessToken — re-run the login`);
  }
  const expiresAt = Number(entries[key]?.expiresAt);
  const daysLeft = Number.isFinite(expiresAt) ? (expiresAt - Date.now()) / 86400000 : null;
  console.log(`source      : ${CLAUDE_CRED} (${key})`);
  if (daysLeft !== null) {
    console.log(`expires     : ${new Date(expiresAt).toISOString()}  (${daysLeft.toFixed(1)} days left)`);
    if (daysLeft <= 0) console.error('warning: that token has already expired');
  }
  return token;
}

/** Upsert one `refs:` entry, preserving BOM and line endings. */
function upsert(text, key, value) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const blank = '[ \\t]';
  const line = `  ${key}: ${value}`;
  const existing = new RegExp(`^${blank}*${key}:.*$`, 'm');

  if (existing.test(text)) return { text: text.replace(existing, line), changed: true };

  if (new RegExp(`^refs:${blank}*$`, 'm').test(text)) {
    return {
      text: text.replace(new RegExp(`^refs:${blank}*$`, 'm'), `refs:${eol}${line}`),
      changed: true,
    };
  }

  if (/^version:/.test(text)) {
    return {
      text: `${text.replace(/\s*$/, '')}${eol}refs:${eol}${line}${eol}`,
      changed: true,
    };
  }

  fail(`${DSH_CRED} has no version: header and no refs: section — refusing to guess its shape`);
}

/** Refuse to write a document whose refs: section no longer parses as expected. */
function validate(next, keys) {
  const blank = '[ \\t]';
  const refsBlocks = next.match(/^refs:/gm) ?? [];
  const inlineAfterRefs = new RegExp(`^refs:${blank}*\\S`, 'm');
  if (refsBlocks.length !== 1 || inlineAfterRefs.test(next)) {
    fail('refusing to write: the refs: section shape changed');
  }
  for (const key of keys) {
    if (!new RegExp(`^${blank}+${key}: \\S`, 'm').test(next)) {
      fail(`refusing to write: ${key} did not land on its own line`);
    }
  }
}

const checkOnly = flag('--check');
const mcp = option('--mcp') ?? (flag('--from-claude') ? tokenFromClaude() : undefined);
const pat = option('--pat');

if (mcp === undefined && pat === undefined) {
  console.log(`usage: node set-token.mjs [--mcp <token>] [--pat <token>] [--from-claude] [--check]`);
  console.log(`target: ${DSH_CRED}`);
  process.exit(2);
}

for (const [key, value] of [['FIGMA_MCP_TOKEN', mcp], ['FIGMA_PAT', pat]]) {
  if (value === undefined) continue;
  if (/\s/.test(value)) fail(`${key} contains whitespace — a pasted value was probably truncated or wrapped`);
  if (value.length < 20) fail(`${key} looks too short (${value.length} chars) to be a token`);
}

let raw;
try {
  raw = fs.readFileSync(DSH_CRED, 'utf8');
} catch (error) {
  fail(`cannot read ${DSH_CRED}: ${error.message} — start DSH once so it creates the file`);
}

const hasBom = raw.charCodeAt(0) === 0xfeff;
const body = hasBom ? raw.slice(1) : raw;

const targets = [];
if (mcp !== undefined) targets.push(['FIGMA_MCP_TOKEN', mcp]);
if (pat !== undefined) targets.push(['FIGMA_PAT', pat]);

let next = body;
for (const [key, value] of targets) {
  next = upsert(next, key, value).text;
}

validate(next, targets.map(([key]) => key));

console.log(`target      : ${DSH_CRED}`);
for (const [key, value] of targets) {
  console.log(`  ${key}  ${value.slice(0, 6)}… (${value.length} chars)`);
}

if (checkOnly) {
  console.log('check only — nothing written');
  process.exit(0);
}

if (next === body) {
  console.log('already up to date — no write needed');
  process.exit(0);
}

const backup = `${DSH_CRED}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
fs.copyFileSync(DSH_CRED, backup);
fs.writeFileSync(DSH_CRED, hasBom ? `\ufeff${next}` : next, 'utf8');

console.log(`backup      : ${backup}`);
console.log('written     : yes');
console.log('next step   : restart DSH — the MCP client resolves credentials at startup');
