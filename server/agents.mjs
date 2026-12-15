// Detects which coding agent is working in this project folder, so file edits
// can be shown as "<name>'s <agent>" instead of an anonymous change.
//
// Pure + cheap: one `ps` call, plus `lsof` to read each candidate's cwd on
// macOS / /proc on Linux. No installs, no network.

import { execFileSync } from "node:child_process";
import { existsSync, readlinkSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";

export const AGENTS = [
  { key: "claude", label: "Claude Code", match: /(^|\/)claude$/ },
  { key: "codex", label: "Codex", match: /(^|\/)codex$/ },
  { key: "cursor", label: "Cursor", match: /(^|\/)cursor-agent$/ },
  { key: "grok", label: "Grok Build", match: /(^|\/)grok$/ },
];

export const AGENT_LABELS = Object.fromEntries(AGENTS.map((a) => [a.key, a.label]));

// The agent hosting THIS process (e.g. the user ran the CLI from inside a
// Claude Code session). Env markers first, Claude/Codex before Cursor: a
// Claude Code shell started inside Cursor's terminal still carries CURSOR_*
// variables. Grok Build sets no marker in its shells, so for the live
// environment the process tree is the fallback: the nearest agent CLI among
// this process's parents.
export function hostAgent(env = process.env) {
  if (env.CLAUDECODE || env.CLAUDE_CODE_ENTRYPOINT) return "claude";
  if (env.CODEX_SANDBOX || Object.keys(env).some((k) => k.startsWith("CODEX_"))) return "codex";
  if (env.CURSOR_AGENT || env.CURSOR_TRACE_ID) return "cursor";
  return env === process.env ? parentAgent() : null;
}

// Walks up to `depth` parents with one `ps` call each.
function parentAgent(depth = 8) {
  if (process.platform === "win32") return null;
  let pid = process.ppid;
  for (let i = 0; i < depth && pid > 1; i++) {
    let out = "";
    try {
      out = execFileSync("ps", ["-o", "ppid=,comm=", "-p", String(pid)], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 1500,
      }).trim();
    } catch {
      return null;
    }
    const m = out.match(/^(\d+)\s+(.+)$/);
    if (!m) return null;
    const agent = AGENTS.find((a) => a.match.test(m[2].trim()));
    if (agent) return agent.key;
    pid = Number(m[1]);
  }
  return null;
}

function cwdOf(pid) {
  if (process.platform === "linux") {
    try { return readlinkSync(`/proc/${pid}/cwd`); } catch { return null; }
  }
  try {
    const out = execFileSync("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 1500,
    });
    const line = out.split("\n").find((l) => l.startsWith("n"));
    return line ? line.slice(1) : null;
  } catch {
    return null;
  }
}

// The top of the git repo `root` is in (the nearest folder above it with a
// .git), or `root` itself outside git.
function repoTop(root) {
  for (let dir = root; ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git"))) return dir;
    if (dirname(dir) === dir) return root;
  }
}

// Agent CLIs working on `root`: started in it or a subfolder, or in a folder
// above it within the same git repo (an agent at the repo's top works on all
// of it, e.g. Claude Code in the repo while the app runs from demo/). Returns
// agent keys (deduped).
export function runningAgents(root) {
  if (process.platform === "win32") return [];
  let out = "";
  try {
    out = execFileSync("ps", ["-axo", "pid=,comm="], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 1500,
    });
  } catch {
    return [];
  }
  const want = resolve(root);
  const top = repoTop(want);
  const found = new Set();
  for (const line of out.split("\n")) {
    const m = line.trim().match(/^(\d+)\s+(.+)$/);
    if (!m) continue;
    const [, pid, comm] = m;
    const agent = AGENTS.find((a) => a.match.test(comm.trim()));
    if (!agent || found.has(agent.key)) continue;
    const cwd = cwdOf(pid);
    // Same folder or a subfolder, or a parent up to the repo's top. (Not
    // beyond it: an agent started in ~ isn't necessarily working on this
    // project.)
    const inside = cwd && (cwd === want || cwd.startsWith(want + sep));
    const above = cwd && top !== want && want.startsWith(cwd + sep) && (cwd === top || cwd.startsWith(top + sep));
    if (inside || above) {
      found.add(agent.key);
    }
  }
  return [...found];
}

// Cached detection, refreshed at most every `ttl` ms (ps + lsof per call).
export function agentDetector(root, ttl = 5000) {
  let last = 0;
  let cached = [];
  return () => {
    const now = Date.now();
    if (now - last > ttl) {
      last = now;
      cached = runningAgents(root);
    }
    return cached;
  };
}
