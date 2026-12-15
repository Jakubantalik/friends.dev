// Same repo, less copying. When the host's project is a git repo with a
// remote (GitHub, GitLab, your own server), a joiner who starts from an empty
// folder doesn't need every file sent through the tunnel:
//
//   1. They may already have a clone: we look in the usual places and, if one
//      has the same remote, join from that folder instead.
//   2. Otherwise we clone it with their own git access (their SSH key or saved
//      credentials, never the host's), at the host's commit.
//   3. Either way, only the files that differ from that commit travel: the
//      host's uncommitted work, new files, deletions.
//
// Anyone the repo itself doesn't let in falls back to the plain copy.
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

const HOST_RE = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/i;
const PATH_RE = /^[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+){0,15}$/;
const SHA_RE = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const BRANCH_RE = /^(?!-)(?!.*\.\.)(?!.*\/\/)[A-Za-z0-9._\/-]{1,200}(?<![./])$/;

// A remote URL in any of git's spellings → its parts, without credentials:
//   git@github.com:acme/lumen.git, ssh://git@github.com/acme/lumen,
//   https://token@github.com/acme/lumen.git, git://host:9418/lumen
// Local paths and file:// don't count: a teammate can't reach them.
export function parseRemote(url) {
  if (typeof url !== "string") return null;
  const s = url.trim();
  if (!s || s.length > 500) return null;
  let scheme, host, port = "", path, user = "";
  const scp = !/^[a-z][a-z0-9+.-]*:\/\//i.test(s) && /^(?:([A-Za-z0-9._-]+)@)?([^:/\s]+):(?!\/)(.+)$/.exec(s);
  if (scp) {
    [, user = "", host, path] = scp;
    scheme = "ssh";
  } else {
    let u;
    try { u = new URL(s); } catch { return null; }
    scheme = u.protocol.replace(/:$/, "").replace(/^git\+ssh$|^ssh\+git$/, "ssh");
    if (!["https", "http", "ssh", "git"].includes(scheme)) return null;
    if (scheme === "http") scheme = "https";
    host = u.hostname;
    port = u.port;
    path = decodeURIComponent(u.pathname);
    if (scheme === "ssh") user = decodeURIComponent(u.username);
  }
  path = path.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "");
  if (!HOST_RE.test(host) || (port && !/^\d{1,5}$/.test(port)) || !PATH_RE.test(path)) return null;
  if (path.split("/").some((seg) => seg === "." || seg === "..")) return null;
  if (user && !/^[A-Za-z0-9._-]{1,64}$/.test(user)) user = "";
  return { scheme, host: host.toLowerCase(), port, path, user };
}

// Remote parts that came from someone else (the host's message): checked
// field by field, so only an address we built ourselves ever reaches git.
export function cleanRemote(r) {
  if (!r || typeof r !== "object") return null;
  const { scheme, host, port = "", path, user = "" } = r;
  if (!["https", "ssh", "git"].includes(scheme) || typeof host !== "string" || !HOST_RE.test(host)) return null;
  if (typeof port !== "string" || (port && !/^\d{1,5}$/.test(port))) return null;
  if (typeof path !== "string" || !PATH_RE.test(path) || path.split("/").some((seg) => seg === "." || seg === "..")) return null;
  return { scheme, host: host.toLowerCase(), port, path, user: typeof user === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(user) ? user : "" };
}

// The same repo however it's spelled: host/path, lower case.
export const remoteId = (r) => (r ? `${r.host}${r.port && r.scheme !== "ssh" ? ":" + r.port : ""}/${r.path}`.toLowerCase() : null);

// Addresses to try, the host's own kind first: SSH works for people with a
// key, https for people with saved credentials (or a public repo).
function cloneUrls(r) {
  const ssh = `${r.user || "git"}@${r.host}:${r.path}.git`;
  const https = `https://${r.host}${r.port && r.scheme === "https" ? ":" + r.port : ""}/${r.path}.git`;
  if (r.scheme === "git") return [`git://${r.host}${r.port ? ":" + r.port : ""}/${r.path}`];
  return r.scheme === "ssh" ? [ssh, https] : [https, ssh];
}

export const validSha = (s) => typeof s === "string" && SHA_RE.test(s);

const rootId = (dir) => {
  try { return createHash("sha256").update(realpathSync(dir)).digest("hex").slice(0, 16); } catch { return null; }
};

// ── host ─────────────────────────────────────────────────────────────────────
// What the host tells a joiner: which repo, which commit and branch, and
// where in it this project sits. Nothing private: the remote's address
// without credentials, and a hash of the folder path (so a joiner on the same
// machine never "finds" the host's own folder).
export function repoInfo(root) {
  const git = (...args) => {
    try { return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }).trim(); } catch { return null; }
  };
  const remotes = git("remote", "-v");
  if (!remotes) return null;
  const urls = new Map();
  for (const line of remotes.split("\n")) {
    const m = /^(\S+)\s+(\S+)\s+\(fetch\)$/.exec(line);
    if (m) urls.set(m[1], m[2]);
  }
  const remote = parseRemote(urls.get("origin") ?? [...urls.values()][0]);
  const head = git("rev-parse", "HEAD");
  if (!remote || !head || !SHA_RE.test(head)) return null;
  const branch = git("symbolic-ref", "--quiet", "--short", "HEAD");
  const prefix = (git("rev-parse", "--show-prefix") || "").replace(/\/+$/, "");
  // Is this commit on the remote already? If not, the joiner clones the
  // branch (or the default one) and gets the difference from there.
  const pushed = Boolean(git("branch", "-r", "--contains", head));
  return {
    remote,
    id: remoteId(remote),
    head,
    branch: branch && BRANCH_RE.test(branch) ? branch : null,
    prefix: prefix && PATH_RE.test(prefix) ? prefix : "",
    pushed,
    rootId: rootId(root),
  };
}

// The files a joiner at commit `since` is missing: tracked files that changed
// (or were deleted) since then, and new untracked ones. null when this repo
// doesn't know that commit.
export function changedSince(root, since) {
  if (typeof since !== "string" || !SHA_RE.test(since)) return null;
  const git = (args, maxBuffer = 32 << 20) => {
    try { return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer }); } catch { return null; }
  };
  if (git(["cat-file", "-e", `${since}^{commit}`]) == null) return null;
  const changed = git(["diff", "--name-only", "--no-renames", "--relative", "-z", since, "--", "."]);
  const untracked = git(["ls-files", "-o", "--exclude-standard", "-z"]);
  if (changed == null || untracked == null) return null;
  const list = [...changed.split("\0"), ...untracked.split("\0")].filter(Boolean);
  // What that commit had, to skip files whose only difference is the overlay tag.
  const before = (file) => git(["show", `${since}:./${file}`], 4 << 20);
  return { files: [...new Set(list)], before };
}

// ── joiner ───────────────────────────────────────────────────────────────────
// Where people keep their code. Each is scanned two levels deep for a .git
// folder whose remotes include the host's repo.
function searchRoots(cwd) {
  const home = homedir();
  const named = ["code", "Code", "dev", "Dev", "Developer", "projects", "Projects", "src", "repos", "Repos",
    "git", "github", "GitHub", "workspace", "Workspace", "work", "Work", "Sites", "Desktop", "Documents",
    "Documents/GitHub", "Documents/Code", "Documents/Projects"];
  const roots = [dirname(cwd), dirname(dirname(cwd)), ...named.map((n) => join(home, n)), home];
  return [...new Set(roots.map((r) => resolve(r)))].filter((r) => {
    try { return statSync(r).isDirectory(); } catch { return false; }
  });
}

function remotesOf(dir) {
  let text;
  try { text = readFileSync(join(dir, ".git", "config"), "utf8"); } catch { return []; }
  const ids = [];
  for (const m of text.matchAll(/^\s*url\s*=\s*(.+?)\s*$/gm)) {
    const id = remoteId(parseRemote(m[1]));
    if (id) ids.push(id);
  }
  return ids;
}

// Your own clone of the host's repo, if you have one nearby: the folder to
// join from (inside it, the same subfolder as the host's project).
export function findClone(info, cwd) {
  const id = remoteId(cleanRemote(info?.remote));
  const prefix = typeof info?.prefix === "string" && PATH_RE.test(info.prefix) ? info.prefix : "";
  if (!id) return null;
  const skip = new Set(["node_modules", "Library", "Applications", "Pictures", "Music", "Movies", "Downloads", "Public"]);
  const me = resolve(cwd);
  let budget = 4000; // folders looked at, in all
  const seen = new Set();
  const check = (dir) => {
    if (seen.has(dir) || dir === me) return null;
    seen.add(dir);
    if (!existsSync(join(dir, ".git", "config"))) return null;
    if (!remotesOf(dir).includes(id)) return null;
    const project = prefix ? join(dir, ...prefix.split("/")) : dir;
    if (!existsSync(project)) return null;
    // The host's own folder, on this same machine: not a copy of yours.
    if (info.rootId && rootId(project) === info.rootId) return null;
    return project;
  };
  const scan = (dir, depth) => {
    const hit = check(dir);
    if (hit || depth === 0) return hit;
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return null; }
    for (const e of entries) {
      if (--budget < 0) return null;
      if (!e.isDirectory() || e.name.startsWith(".") || skip.has(e.name)) continue;
      const found = scan(join(dir, e.name), depth - 1);
      if (found) return found;
    }
    return null;
  };
  for (const r of searchRoots(cwd)) {
    const found = scan(r, r === resolve(homedir()) ? 1 : 2);
    if (found) return found;
    if (budget < 0) break;
  }
  return null;
}

function run(root, args, timeout = 180_000) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  // Never wait on a password or a new host key: if your key or saved
  // credentials don't open it, we fall back to the host's copy.
  if (!env.GIT_SSH_COMMAND) env.GIT_SSH_COMMAND = "ssh -o BatchMode=yes -o ConnectTimeout=15";
  return new Promise((done) => {
    execFile("git", args, { cwd: root, env, timeout, maxBuffer: 8 << 20 }, (err, stdout) => done(err ? null : String(stdout).trim()));
  });
}

// Clone the host's repo into this (empty) folder with your own git access, at
// the host's commit when the remote has it, else at their branch. Shallow, so
// it's quick; `git fetch --unshallow` brings the history. Returns the commit
// checked out, or null (and leaves the folder as it was).
export async function cloneInto(root, info, log = () => {}) {
  const r = cleanRemote(info?.remote);
  if (!r || !validSha(info.head)) return null;
  const branch = info.branch && BRANCH_RE.test(info.branch) ? info.branch : null;
  const hadGit = existsSync(join(root, ".git"));
  if (hadGit) return null;
  const undo = () => { try { rmSync(join(root, ".git"), { recursive: true, force: true }); } catch {} };
  if ((await run(root, ["init", "-q"])) == null) return null;
  for (const url of cloneUrls(r)) {
    await run(root, ["remote", "remove", "origin"]);
    if ((await run(root, ["remote", "add", "origin", url])) == null) continue;
    let sha = null;
    if ((await run(root, ["fetch", "-q", "--depth", "1", "origin", info.head])) != null) sha = info.head;
    else if (branch && (await run(root, ["fetch", "-q", "--depth", "1", "origin", `refs/heads/${branch}`])) != null) {
      sha = await run(root, ["rev-parse", "FETCH_HEAD"]);
    }
    if (!validSha(sha)) continue;
    const checkout = branch ? ["checkout", "-q", "-B", branch, sha] : ["checkout", "-q", "--detach", sha];
    if ((await run(root, checkout)) == null) break;
    return { sha, url };
  }
  undo();
  log("  Couldn't clone it with your git access.");
  return null;
}

