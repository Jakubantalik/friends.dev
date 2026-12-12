// Detects which coding agent is working in this project folder, so file edits
// can be shown as "<name>'s <agent>" instead of an anonymous change.
//
// Pure + cheap: one `ps` call, plus `lsof` to read each candidate's cwd on
// macOS / /proc on Linux. No installs, no network.

import { execFileSync } from "node:child_process";
import { readlinkSync } from "node:fs";
import { resolve, sep } from "node:path";

export const AGENTS = [
  { key: "claude", label: "Claude Code", match: /(^|\/)claude$/ },
  { key: "codex", label: "Codex", match: /(^|\/)codex$/ },
  { key: "cursor", label: "Cursor", match: /(^|\/)cursor-agent$/ },
  { key: "grok", label: "Grok Build", match: /(^|\/)grok$/ },
];

export const AGENT_LABELS = Object.fromEntries(AGENTS.map((a) => [a.key, a.label]));

// Env markers for the agent hosting THIS process (e.g. the user ran the CLI
// from inside a Claude Code session). Claude/Codex first: a Claude Code shell
// started inside Cursor's terminal still carries CURSOR_* variables.
export function hostAgent(env = process.env) {
  if (env.CLAUDECODE || env.CLAUDE_CODE_ENTRYPOINT) return "claude";
  if (env.CODEX_SANDBOX || Object.keys(env).some((k) => k.startsWith("CODEX_"))) return "codex";
  if (env.CURSOR_AGENT || env.CURSOR_TRACE_ID) return "cursor";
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

// Agent CLIs whose working directory is inside `root`. Returns agent keys,
// most specific first (deduped).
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
  const found = new Set();
  for (const line of out.split("\n")) {
    const m = line.trim().match(/^(\d+)\s+(.+)$/);
    if (!m) continue;
    const [, pid, comm] = m;
    const agent = AGENTS.find((a) => a.match.test(comm.trim()));
    if (!agent || found.has(agent.key)) continue;
    const cwd = cwdOf(pid);
    // Same folder or a subfolder. (Not parents: an agent started in ~ isn't
    // necessarily working on this project.)
    if (cwd && (cwd === want || cwd.startsWith(want + sep))) {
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
