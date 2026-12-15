// Connects Friends.dev to the coding agents on this machine (Claude Code,
// Codex, Cursor, Grok Build) as an MCP server, so an agent can point at what it's
// changing and read the room's comments. It's registered once for the user,
// not per project: with no room running, its tools only answer that
// Friends.dev isn't running.
//
// The command is pinned. Run through npx, it names this exact npm version;
// run from a checkout or a global install, it names this copy's bin/cli.mjs.
// So an agent never fetches "latest" when it starts, and a newer CLI moves
// the pin to itself when it runs.
//
// The npx form runs with --prefix set to the home folder. An agent starts the
// server in whatever project it has open, and npx looks in that project
// first: in a project whose own package is friends.dev (this repo and its
// worktrees) it found that package instead of fetching the pinned one, tried
// its `friends` bin, which isn't on PATH, and the server never started. The
// home folder always exists (npx fails on a prefix that doesn't) and is no
// one's project.
//
// An entry named "friends" that isn't ours (another tool's server that
// happens to share the name) is never overwritten or removed.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join, dirname, delimiter } from "node:path";
import { fileURLToPath } from "node:url";

export const SERVER_NAME = "friends";
const CLI = fileURLToPath(new URL("../bin/cli.mjs", import.meta.url));
const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
const WIN = process.platform === "win32";
const FROM_NPX = /[\\/]_npx[\\/]/.test(CLI);

// The command an agent runs to start the MCP server.
export function serverCommand(agent) {
  return FROM_NPX
    ? { command: "npx", args: ["-y", "--prefix", homedir(), `friends.dev@${VERSION}`, "mcp", "--agent", agent] }
    : { command: "node", args: [CLI, "mcp", "--agent", agent] };
}

// What marks an entry as pinned to this CLI, as it appears in the agents'
// JSON and TOML (both quote strings the way JSON.stringify does). An npx entry
// needs --prefix too, so one written before it existed counts as outdated and
// is rewritten.
const PINS = (FROM_NPX ? [`friends.dev@${VERSION}`, "--prefix"] : [CLI]).map((s) => JSON.stringify(s));
const pinned = (text) => PINS.every((pin) => String(text).includes(pin));
const ours = (text) => /friends\.dev|[\\/]bin[\\/]cli\.mjs/.test(String(text));
const shown = (spec) => [spec.command, ...spec.args].map((a) => (/[\s"']/.test(a) ? JSON.stringify(a) : a)).join(" ");

function onPath(bin) {
  const exts = WIN ? (process.env.PATHEXT || ".EXE;.CMD").split(";") : [""];
  return (process.env.PATH || "").split(delimiter).some((d) => d && exts.some((e) => existsSync(join(d, bin + e))));
}
const readText = (file) => (existsSync(file) ? readFileSync(file, "utf8") : "");
// Throws on a file that doesn't parse, so a broken config is left alone.
const readJson = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {});
function writeText(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

// ── Codex: ~/.codex/config.toml ──────────────────────────────────────────────
// Our [mcp_servers.friends] table (and any [mcp_servers.friends.*] sub-table)
// runs from its header to the next table header. Everything else is kept as is.
const OUR_TABLE = /^\s*\[\s*mcp_servers\s*\.\s*(friends|"friends")\s*(\]|\.)/;
const TABLE_HEADER = /^\s*\[\[?\s*[A-Za-z0-9_\-"'.]+(\s*\.\s*[A-Za-z0-9_\-"'.]+)*\s*\]\]?\s*(#.*)?$/;
function splitToml(text) {
  const keep = [];
  const mine = [];
  let inMine = false;
  for (const line of text.split("\n")) {
    if (TABLE_HEADER.test(line) || OUR_TABLE.test(line)) inMine = OUR_TABLE.test(line);
    (inMine ? mine : keep).push(line);
  }
  return { rest: keep.join("\n"), mine: mine.length ? mine.join("\n") : null };
}
const tomlTable = (spec, extra = "") =>
  `[mcp_servers.${SERVER_NAME}]\ncommand = ${JSON.stringify(spec.command)}\nargs = [${spec.args.map((a) => JSON.stringify(a)).join(", ")}]\n${extra}`;
// Codex and Grok Build keep MCP servers in the same TOML shape.
const tomlAdapter = (file, extra) => ({
  current: () => splitToml(readText(file())).mine,
  add(spec) {
    const rest = splitToml(readText(file())).rest.replace(/\s+$/, "");
    writeText(file(), (rest ? rest + "\n\n" : "") + tomlTable(spec, extra));
  },
  remove() {
    writeText(file(), splitToml(readText(file())).rest.replace(/\s+$/, "") + "\n");
  },
});

// ── adapters ─────────────────────────────────────────────────────────────────
// The user's own home folder, from the system rather than $HOME. A coding
// agent may run Friends.dev with HOME pointed at a scratch folder (its
// sandbox can't write the real one); the agents' settings are still in the
// real home.
export function realHome() {
  try { return userInfo().homedir || homedir(); } catch { return homedir(); }
}
let homeFor = null; // set while agentStatusIn() looks in another home
const home = () => homeFor || homedir();
const claudeJson = () => join(home(), ".claude.json");
const codexToml = () => join(home(), ".codex", "config.toml");
const cursorJson = () => join(home(), ".cursor", "mcp.json");
const grokHome = () => process.env.GROK_HOME || join(home(), ".grok");
const grokToml = () => join(grokHome(), "config.toml");
const claudeCli = (args) => execFileSync("claude", args, { stdio: "pipe", timeout: 20000, shell: WIN });

const ADAPTERS = [
  {
    key: "claude",
    label: "Claude Code",
    installed: () => onPath("claude"),
    // User-scope servers sit at the top of ~/.claude.json. Claude Code
    // rewrites that file often, so it's only read here; changes go through
    // its own CLI.
    current() {
      const s = readJson(claudeJson()).mcpServers?.[SERVER_NAME];
      return s ? JSON.stringify(s) : null;
    },
    add(spec, current) {
      if (current) claudeCli(["mcp", "remove", "-s", "user", SERVER_NAME]);
      claudeCli(["mcp", "add", "-s", "user", SERVER_NAME, "--", spec.command, ...spec.args]);
    },
    remove: () => claudeCli(["mcp", "remove", "-s", "user", SERVER_NAME]),
    manual: (spec) => `claude mcp add -s user ${SERVER_NAME} -- ${shown(spec)}`,
  },
  {
    key: "codex",
    label: "Codex",
    installed: () => onPath("codex") || existsSync(join(home(), ".codex")),
    ...tomlAdapter(codexToml),
    manual: (spec) => `add to ~/.codex/config.toml:\n${tomlTable(spec)}`,
  },
  {
    key: "cursor",
    label: "Cursor",
    installed: () => existsSync(join(home(), ".cursor")),
    current() {
      const s = readJson(cursorJson()).mcpServers?.[SERVER_NAME];
      return s ? JSON.stringify(s) : null;
    },
    add(spec) {
      const j = readJson(cursorJson());
      j.mcpServers = { ...(j.mcpServers || {}), [SERVER_NAME]: { command: spec.command, args: spec.args } };
      writeText(cursorJson(), JSON.stringify(j, null, 2) + "\n");
    },
    remove() {
      const j = readJson(cursorJson());
      if (j.mcpServers) delete j.mcpServers[SERVER_NAME];
      writeText(cursorJson(), JSON.stringify(j, null, 2) + "\n");
    },
    manual: (spec) => `in Cursor: Settings → MCP → add "${SERVER_NAME}": ${shown(spec)}`,
  },
  {
    key: "grok",
    label: "Grok Build",
    installed: () => onPath("grok") || existsSync(grokHome()),
    // Grok Build also loads ~/.claude.json and .cursor/mcp.json, so without
    // an entry of its own it would borrow Claude Code's or Cursor's and show
    // up in the room under their name. Its own [mcp_servers.friends] in
    // $GROK_HOME/config.toml replaces those. The longer startup timeout
    // covers npx downloading the pinned version on a cold start (Grok's
    // default handshake timeout is 30s).
    ...tomlAdapter(grokToml, "startup_timeout_sec = 60\n"),
    manual: (spec) => `grok mcp add ${SERVER_NAME} -- ${shown(spec)}`,
  },
];

const installed = () => ADAPTERS.filter((a) => { try { return a.installed(); } catch { return false; } });
const errText = (err) => String(err?.stderr || err?.message || err).trim().split("\n")[0];

// Agents found on this machine and where each stands. state: "connected"
// (pinned to this CLI), "outdated" (ours, pinned to another copy or version),
// "off", "foreign" (another tool's "friends" server) or "unreadable".
export function agentStatus() {
  return installed().map((a) => {
    const base = { key: a.key, label: a.label, command: shown(serverCommand(a.key)) };
    let cur;
    try { cur = a.current(); } catch (err) { return { ...base, state: "unreadable", error: errText(err) }; }
    if (!cur) return { ...base, state: "off" };
    if (!ours(cur)) return { ...base, state: "foreign" };
    return { ...base, state: pinned(cur) ? "connected" : "outdated" };
  });
}

// agentStatus() for another home folder (the real one, when HOME points
// elsewhere). It only reads.
export function agentStatusIn(dir) {
  homeFor = dir;
  try { return agentStatus(); } finally { homeFor = null; }
}

function connectOne(a) {
  const spec = serverCommand(a.key);
  const r = { key: a.key, label: a.label, manual: a.manual(spec) };
  let cur;
  try { cur = a.current(); } catch (err) {
    return { ...r, ok: false, error: `couldn't read its settings, left them as they are (${errText(err)})` };
  }
  if (cur && !ours(cur)) return { ...r, ok: false, error: `it already has another server named "${SERVER_NAME}"` };
  if (cur && pinned(cur)) return { ...r, ok: true, changed: false };
  try { a.add(spec, cur); } catch (err) { return { ...r, ok: false, error: errText(err) }; }
  return { ...r, ok: true, changed: true, added: !cur };
}

// Bring the agents in line with the user's yes (saved as `setup`, the
// agentSetup prefs): connect each agent found here, or move its pin to this
// CLI. An agent the user disconnected by hand stays off, unless `fresh`
// (npx friends.dev agent on) starts over. Returns the results and the prefs
// to save.
export function syncAgents(setup = {}, { fresh = false } = {}) {
  const connected = new Set(fresh ? [] : setup.connected || []);
  const declined = new Set(fresh ? [] : setup.declined || []);
  const results = [];
  for (const a of installed()) {
    if (declined.has(a.key)) continue;
    let cur;
    try { cur = a.current(); } catch { cur = undefined; }
    if (connected.has(a.key) && cur === null) {
      // We set it up and it's gone: the user removed it. Respect that.
      connected.delete(a.key);
      declined.add(a.key);
      results.push({ key: a.key, label: a.label, ok: true, changed: false, removedByUser: true });
      continue;
    }
    const r = connectOne(a);
    if (r.ok) connected.add(a.key);
    results.push(r);
  }
  return { results, setup: { answer: "yes", connected: [...connected], declined: [...declined] } };
}

// Take Friends.dev out of every agent here (only entries that are ours).
export function disconnectAgents() {
  return installed().map((a) => {
    const r = { key: a.key, label: a.label };
    let cur;
    try { cur = a.current(); } catch (err) { return { ...r, removed: false, error: `couldn't read its settings (${errText(err)})` }; }
    if (!cur) return { ...r, removed: false };
    if (!ours(cur)) return { ...r, removed: false, error: `its "${SERVER_NAME}" server isn't Friends.dev, left it` };
    try { a.remove(); } catch (err) { return { ...r, removed: false, error: errText(err) }; }
    return { ...r, removed: true };
  });
}
