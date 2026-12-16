// Which Friends.dev helpers run on this machine, and for which project.
//
// Each `npx friends.dev` run starts a helper on the first free port from 7340
// up, so hosting one room and joining another (or two projects at once) puts
// a second helper on 7341. While a helper runs it keeps a small file about
// itself in ~/.friends.dev/helpers/<port>.json: its port, process, project
// folder and room. An agent's MCP server (server/mcp.mjs) reads these files
// to reach the helper of the project the agent works in, instead of whichever
// one holds 7340.
//
// The files sit in the real home folder (from the system, not $HOME), and
// also under $HOME when it points elsewhere: a coding agent's sandbox may run
// either side with HOME set to a scratch folder, and may not be allowed to
// write the real one. A file whose process is gone (after a crash) is skipped.

import { mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { realHome } from "./agent-setup.mjs";

export const DEFAULT_PORT = 7340;

const registryDirs = () => [...new Set([realHome(), homedir()].map((h) => join(h, ".friends.dev", "helpers")))];

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (err) { return err.code === "EPERM"; }
}

function readEntry(file) {
  try {
    const h = JSON.parse(readFileSync(file, "utf8"));
    return Number.isInteger(h?.port) && Number.isInteger(h.pid) && typeof h.root === "string" ? h : null;
  } catch { return null; }
}

// A helper calls this once it listens. Returns the function that takes its
// file away again (on stop; also when the process exits without stopping),
// with .update({ name }) to keep the room's name current ("All my rooms" in
// the dock's ⋮ menu lists it).
export function registerHelper({ port, root, room, name, host, version }) {
  const entry = { port, pid: process.pid, root, room, name: name || null, role: host ? "host" : "joiner", version, started: new Date().toISOString() };
  const written = [];
  for (const dir of registryDirs()) {
    try {
      mkdirSync(dir, { recursive: true });
      // Files left by helpers that didn't stop cleanly.
      for (const name of readdirSync(dir)) {
        const old = /^\d+\.json$/.test(name) ? readEntry(join(dir, name)) : null;
        if (old && !alive(old.pid)) rmSync(join(dir, name), { force: true });
      }
      const file = join(dir, `${port}.json`);
      writeFileSync(file, JSON.stringify(entry, null, 2) + "\n", { mode: 0o600 });
      written.push(file);
    } catch {}
  }
  let done = false;
  const unregister = () => {
    if (done) return;
    done = true;
    process.off("exit", unregister);
    for (const file of written) {
      if (readEntry(file)?.pid === process.pid) rmSync(file, { force: true });
    }
  };
  process.on("exit", unregister);
  unregister.update = (patch) => {
    if (done) return;
    Object.assign(entry, patch);
    for (const file of written) {
      try { if (readEntry(file)?.pid === process.pid) writeFileSync(file, JSON.stringify(entry, null, 2) + "\n", { mode: 0o600 }); } catch {}
    }
  };
  return unregister;
}

// The helpers running now, one per port (the newest file wins if the real
// home and $HOME disagree).
export function runningHelpers() {
  const byPort = new Map();
  for (const dir of registryDirs()) {
    let names = [];
    try { names = readdirSync(dir); } catch { continue; }
    for (const name of names) {
      const h = /^\d+\.json$/.test(name) ? readEntry(join(dir, name)) : null;
      if (!h || !alive(h.pid)) continue;
      const seen = byPort.get(h.port);
      if (!seen || String(h.started) > String(seen.started)) byPort.set(h.port, h);
    }
  }
  return [...byPort.values()];
}

// Folders compared as the file system sees them: symlinks resolved (/tmp is
// /private/tmp on macOS), and without case where the file system ignores it.
const CASELESS = process.platform === "darwin" || process.platform === "win32";
function canonical(p) {
  let r;
  try { r = realpathSync.native(p); } catch { r = resolve(p); }
  return CASELESS ? r.toLowerCase() : r;
}
const within = (dir, root) => dir === root || dir.startsWith(root.endsWith(sep) ? root : root + sep);

// The helper for an agent working in `folders` (its MCP roots, then its
// working folder), or null. A helper whose project folder holds the agent's
// folder comes first, the deepest one if they nest. Failing that, an agent at
// the top of a monorepo gets the only helper running somewhere below it (not
// an agent in the home folder or at /, which holds every project).
export function pickHelper(helpers, folders) {
  const list = helpers.map((h) => ({ h, root: canonical(h.root) }));
  const dirs = folders.filter(Boolean).map(canonical);
  for (const dir of dirs) {
    const holding = list
      .filter((x) => within(dir, x.root))
      .sort((a, b) => b.root.length - a.root.length || String(b.h.started).localeCompare(String(a.h.started)));
    if (holding.length) return holding[0].h;
  }
  const homes = new Set([realHome(), homedir()].map(canonical));
  for (const dir of dirs) {
    if (homes.has(dir) || dirname(dir) === dir) continue;
    const below = list.filter((x) => within(x.root, dir));
    if (below.length === 1) return below[0].h;
  }
  return null;
}
