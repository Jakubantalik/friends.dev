// Live sync: stream each person's file edits to the room and apply teammates'
// edits to your own copy, so everyone's dev server hot-reloads the same code.
//
// Every update carries the hash of the version it was made on (its "base"):
//   • your file still equals that base      → fast-forward (write theirs)
//   • you changed the file too              → three-way merge (git merge-file)
//   • you both changed the same lines       → keep yours, report a conflict
// A conflict waits for your answer: nothing overwrites your file until you
// give it. "Keep mine" / "Take theirs" settle only the clashing lines; the
// rest of both versions merges. If someone keeps their version over lines you
// kept (or both of you pick at once), you're asked again instead of losing
// yours. Every version live sync replaces is saved on your machine first, so
// `npx friends.dev restore` can bring it back (see backups.mjs).
// Payloads are AES-256-GCM encrypted with the room key from the invite link's
// #fragment, so nobody without the link (the tunnel included) can read
// code. Git stays the source of truth: git operations are never synced.
//
// Catching up: when someone joins (or turns sync on), everyone with sync on
// offers what they changed since their last commit. Nothing is written until
// you accept: the dock shows "Anna has 3 changes you don't have · Get them".
// Offers go helper to helper, encrypted like any update; the room stores none.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { homedir, tmpdir } from "node:os";
import { ignored } from "./watch.mjs";
import { openBackups } from "./backups.mjs";
import { repoInfo, changedSince, validSha } from "./repo.mjs";
import { addOverlay, stripOverlay, styleOf } from "../bin/inject.mjs";

const MAX_FILES_PER_FLUSH = 25; // more than this at once = a tool, not an agent
const FLUSH_MS = 350;
const MAX_TRACKED = 1000;
// Encrypted + escaped, this stays under a 1 MiB WebSocket message limit.
const MAX_SYNC_BYTES = 384 * 1024;

const MAX_OFFER_FILES = 100; // more than this = a different branch, not work in progress

// A copy of the code for a teammate who joins from an empty folder: source
// files only (the same ones live sync would send), in parts that stay well
// under the room's message limit once encrypted.
const COPY_MAX_FILES = 5000;
const COPY_MAX_BYTES = 50 * 1024 * 1024;
const COPY_PART_BYTES = 300 * 1024;

// Each person's page or layout carries its own overlay tag (own port): an HTML
// block, or a JSX / Astro line in Next.js, Remix, Astro… Sync works on content
// with the tag removed, and puts your own one back when it writes a file.
const strip = (s) => (s == null ? s : stripOverlay(s));
function relocalize(file, content, localRaw) {
  if (content == null || localRaw == null || !localRaw.includes("multiplayer:start")) return content;
  const port = localRaw.match(/localhost:(\d+)\/mp\.js/)?.[1];
  if (!port) return content;
  return addOverlay(content, styleOf(file), Number(port)) ?? content;
}

export const hash = (s) => (s == null ? "none" : createHash("sha256").update(s).digest("hex").slice(0, 32));
export const newRoomKey = () => randomBytes(32).toString("base64url");
export const validKey = (k) => typeof k === "string" && /^[A-Za-z0-9_-]{43}$/.test(k);

function encrypt(key, obj) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", Buffer.from(key, "base64url"), iv);
  const body = Buffer.concat([c.update(JSON.stringify(obj), "utf8"), c.final(), c.getAuthTag()]);
  return { iv: iv.toString("base64url"), d: body.toString("base64url") };
}

function decrypt(key, iv, d) {
  try {
    const buf = Buffer.from(d, "base64url");
    const c = createDecipheriv("aes-256-gcm", Buffer.from(key, "base64url"), Buffer.from(iv, "base64url"));
    c.setAuthTag(buf.subarray(buf.length - 16));
    return JSON.parse(Buffer.concat([c.update(buf.subarray(0, buf.length - 16)), c.final()]).toString("utf8"));
  } catch {
    return null;
  }
}

// copyPolicy(): "send" (you're the host and copies are on), "off" (host,
// copies off) or null (not yours to answer). onCopied({ files, from }) runs
// once a copy you asked for has arrived. onWrite(file) runs after live sync
// writes a teammate's version of a file here.
// acceptEdits(): false keeps teammates' changes out of your files (a
// comment-only room); yours still go out to them.
export function createSync({ root, key, me, send, watcher, online = () => true, log = () => {}, copyPolicy = () => null, onCopied = () => {}, onWrite = () => {}, acceptEdits = () => true, onRepo = null, route = () => null }) {
  const debug = process.env.MP_DEBUG ? (...a) => log("  [sync] " + a.join(" ")) : () => {};
  const synced = new Map(); // file → content the room last agreed on
  const origin = new Map(); // file → hash of the version before this session touched it
  const conflicts = new Map(); // file → { theirs, theirsHash, from, at, base, kept }
  // Files whose lines clashed with someone's and where you haven't taken
  // theirs: a teammate "keeping" their version over yours asks you first.
  const mine = new Map(); // file → { base }
  const edited = new Map(); // file → true: you changed it yourself this run
  const wrote = new Map(); // file → hash of what live sync last wrote there
  const backups = openBackups(root);
  // Recent versions of each file by hash, so a teammate's update can find the
  // base it was made on even after we've moved on (concurrent edits).
  // Only versions your file really had (or that your file builds on): a merge
  // against anything else could quietly undo someone's change.
  const history = new Map(); // file → Map(hash → content)
  const VERSIONS = 12;
  // Recent versions survive a restart, so coming back later still merges
  // cleanly. Kept on this machine only, next to your other multiplayer files.
  const KEPT = 4;
  const historyFile = join(homedir(), ".friends.dev", "sync", `${hash(resolve(root))}.json`);
  let saveT = null;
  const notices = []; // { id, text, at }
  const recent = []; // { file, from, at, kind }
  // Teammates' changes you don't have yet, waiting for "Get them".
  const offers = new Map(); // `${fromId}\n${file}` → { file, content, base, hash, from, who, otherCommit, at }
  const declined = new Set(); // `${fromId}\n${file}\n${hash}`: don't ask again
  const offerLogT = new Map();
  let enabled = false;
  let pending = new Map();
  let flushTimer = null;
  let noticeId = 0;

  const abs = (file) => {
    const p = resolve(root, file.split("/").join(sep));
    if (!p.startsWith(resolve(root) + sep)) throw new Error("path outside project");
    return p;
  };
  const readRaw = (file) => {
    try { return readFileSync(abs(file), "utf8"); } catch { return null; }
  };
  const readLocal = (file) => strip(readRaw(file));
  const git = (args, maxBuffer = 2 << 20) => {
    try {
      return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer });
    } catch { return null; }
  };
  // "./" keeps the path relative to the project, also when it sits inside a
  // bigger repo (a monorepo app folder).
  const gitHead = (file) => git(["show", `HEAD:./${file}`]);
  let headCache = { at: 0, sha: null };
  const headSha = () => {
    if (Date.now() - headCache.at > 2000) headCache = { at: Date.now(), sha: (git(["rev-parse", "HEAD"]) || "").trim() || null };
    return headCache.sha;
  };
  const track = (map, k, v) => {
    map.delete(k);
    map.set(k, v);
    if (map.size > MAX_TRACKED) map.delete(map.keys().next().value);
  };
  const seen = (file, content) => {
    if (content == null) return;
    let h = history.get(file);
    if (!h) {
      h = new Map();
      history.set(file, h);
      if (history.size > MAX_TRACKED) history.delete(history.keys().next().value);
    }
    const k = hash(content);
    h.delete(k);
    h.set(k, content);
    while (h.size > VERSIONS) h.delete(h.keys().next().value);
    if (!saveT) saveT = setTimeout(saveHistory, 1500);
  };
  function saveHistory() {
    saveT = null;
    const out = {};
    for (const [file, h] of history) {
      const kept = [...h.values()].filter((c) => c.length <= MAX_SYNC_BYTES).slice(-KEPT);
      if (kept.length) out[file] = kept;
    }
    try {
      mkdirSync(dirname(historyFile), { recursive: true });
      writeFileSync(historyFile, JSON.stringify(out), { mode: 0o600 });
    } catch {}
  }
  try {
    const saved = JSON.parse(readFileSync(historyFile, "utf8"));
    for (const [file, versions] of Object.entries(saved)) {
      if (!Array.isArray(versions)) continue;
      const h = new Map();
      for (const c of versions) if (typeof c === "string") h.set(hash(c), c);
      if (h.size) history.set(file, h);
    }
  } catch {}
  const agree = (file, content) => { track(synced, file, content); seen(file, content); };
  const baseFor = (file, baseHash) => {
    const hit = history.get(file)?.get(baseHash);
    if (hit !== undefined) return hit;
    const head = gitHead(file);
    return head != null && hash(head) === baseHash ? head : undefined;
  };
  const notice = (text) => {
    notices.push({ id: ++noticeId, text, at: Date.now() });
    if (notices.length > 20) notices.shift();
  };
  const note = (file, from, kind) => {
    recent.unshift({ file, from, kind, at: Date.now() });
    if (recent.length > 30) recent.pop();
  };

  // `why` ({ by, kind }) saves what the file held first, unless live sync
  // wrote that itself and you haven't touched it since (a teammate's version
  // passing through): the backups keep versions with your work in them.
  function writeLocal(file, normalized, why = null) {
    const p = abs(file);
    const before = readRaw(file);
    const content = relocalize(file, normalized, before);
    if (why && before != null && before !== content && hash(strip(before)) !== wrote.get(file)) backups.save(file, before, why);
    track(wrote, file, hash(normalized));
    watcher.remember(file, content); // so the watcher doesn't echo it back
    if (content == null) {
      try { unlinkSync(p); } catch {}
    } else {
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, content);
    }
    // The watcher stays quiet about this write (above), so tell whoever else
    // follows the files.
    onWrite(file);
  }

  // Three-way merge with git's own algorithm. Returns { clean, text }.
  // favor "ours" / "theirs" settles clashing lines for that side.
  function merge(mine, base, theirs, favor = null) {
    const dir = mkdtempSync(join(tmpdir(), "mp-merge-"));
    try {
      const [a, b, c] = ["mine", "base", "theirs"].map((n) => join(dir, n));
      writeFileSync(a, mine); writeFileSync(b, base); writeFileSync(c, theirs);
      try {
        const text = execFileSync("git", ["merge-file", "-p", ...(favor ? [`--${favor}`] : []), "-L", "yours", "-L", "base", "-L", "theirs", a, b, c], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
        return { clean: true, text };
      } catch (err) {
        // exit code > 0 = number of conflicts; stdout still has the merged text
        return { clean: false, text: err.stdout ? String(err.stdout) : null };
      }
    } catch {
      return { clean: false, text: null };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // ── outgoing ───────────────────────────────────────────────────────────────
  const sender = (u = me()) => ({ id: u.id, name: u.name, color: u.color, agent: u.agentLabel || "" });
  // Your files go only to the helpers of people allowed to edit (route():
  // null everyone, { only } / { except } user ids, false nobody). The room
  // delivers by those ids, so code never reaches anyone else's machine.
  function sendFile(file, content, base, from = me(), extra = null) {
    const r = route();
    if (r === false) return;
    const payload = { file, content, base, hash: hash(content), from: sender(from), ...extra };
    debug("send", file, "base", base.slice(0, 6), "→", payload.hash.slice(0, 6));
    send({ t: "sync", ...encrypt(key, payload), ...(r || {}) });
  }

  function flush() {
    flushTimer = null;
    const batch = pending;
    pending = new Map();
    if (!enabled) return;
    if (batch.size > MAX_FILES_PER_FLUSH || watcher.isBulk()) {
      // A tool rewrote many files: treat as everyone's own business.
      for (const [file] of batch) agree(file, readLocal(file));
      log(`  live sync: skipped ${batch.size} files changed at once (git / formatter)`);
      return;
    }
    for (const [file, e] of batch) {
      // Send what's on disk NOW, not what the edit event saw: a teammate's
      // update may have been merged in while this edit waited to go out.
      const content = readLocal(file);
      const prevSynced = synced.has(file) ? synced.get(file) : undefined;
      if (prevSynced !== undefined && prevSynced === content) continue; // already shared
      const baseContent = prevSynced !== undefined ? prevSynced : e.prev !== null ? e.prev : gitHead(file);
      const base = hash(baseContent);
      agree(file, content);
      if (content != null && content.length > MAX_SYNC_BYTES) {
        notice(`${file} is too large to live-sync; share it through git.`);
        continue;
      }
      sendFile(file, content, base);
    }
  }

  // Called for every local file change the watcher sees.
  function onLocalEdit(raw) {
    const e = { ...raw, content: strip(raw.content), prev: strip(raw.prev) };
    if (e.content === e.prev && !e.deleted) return; // only the overlay tag changed
    seen(e.file, e.prev);
    seen(e.file, e.content);
    // What a newcomer most likely has: the file as it was before this session.
    if (!origin.has(e.file)) track(origin, e.file, hash(e.prev !== null ? e.prev : gitHead(e.file)));
    if (e.bulk) { agree(e.file, e.content); return; }
    if (synced.has(e.file) && synced.get(e.file) === e.content) return; // our own write
    track(edited, e.file, true);
    if (!enabled) return;
    const had = pending.get(e.file);
    pending.set(e.file, had ? { ...e, prev: had.prev } : e); // keep the earliest base
    if (!flushTimer) flushTimer = setTimeout(flush, FLUSH_MS);
  }

  // ── a copy of the code ─────────────────────────────────────────────────────
  // The invite link is the permission: whoever joins with it from an empty
  // folder gets the project's source files from the host (dotfiles, .env,
  // secrets, lockfiles, node_modules and build output never go), then live
  // sync carries every edit both ways.
  let copyWant = null; // joiner: { count, queue, from, tries, timer }
  const refusedAt = new Map(); // comment-only room: teammate id → last refusal logged
  const copiedTo = new Map(); // host: asker id → when it was sent

  let repoCache = { at: 0, info: null };
  function repoNow() {
    if (Date.now() - repoCache.at > 15_000) repoCache = { at: Date.now(), info: repoInfo(root) };
    return repoCache.info;
  }

  function projectFiles() {
    const listed = git(["ls-files", "-co", "--exclude-standard", "-z"], 32 << 20);
    const all = listed != null ? listed.split("\0").filter(Boolean) : walk();
    return [...new Set(all)].filter((f) => !ignored(f.split("/").join(sep)));
  }
  function walk(rel = "", out = []) {
    if (out.length > COPY_MAX_FILES * 4) return out;
    let entries;
    try { entries = readdirSync(rel ? join(root, rel) : root, { withFileTypes: true }); } catch { return out; }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!e.name.startsWith(".") && !ignored([...r.split("/"), "x.js"].join(sep))) walk(r, out);
      } else if (e.isFile()) out.push(r);
    }
    return out;
  }

  function answerCopy(p) {
    const policy = copyPolicy(p.from?.id);
    debug("copy-ask from", p.from?.name, "policy", policy, "repo", p.repo, "since", p.since || "-", "online", online());
    if (!policy || !p.from?.id) return;
    // Only the asker's helper gets the answer (the room routes by `only`).
    const reply = (extra) => send({ t: "sync", ...encrypt(key, { to: p.from.id, from: sender(), ...extra }), only: [p.from.id] });
    // Comment-only or view-only room: the code stays here.
    if (policy !== "send") { reply({ kind: "copy-off", reason: policy === "view" ? "view" : "off" }); return; }
    if (!online()) return;
    // A git repo with a remote: a joiner who can, gets it from there (their
    // own clone, or a fresh one with their own git access) and asks again
    // with the commit they have.
    const since = validSha(p.since) ? p.since : null;
    if (p.repo && !since) {
      const info = repoNow();
      if (info) { reply({ kind: "copy-repo", ...info }); return; }
    }
    // The joiner asks again until the first part arrives: answer once.
    if (Date.now() - (copiedTo.get(p.from.id) || 0) < 60_000) return;
    copiedTo.set(p.from.id, Date.now());
    // Only what differs from their commit; the whole project if this repo
    // doesn't know it.
    const delta = since ? changedSince(root, since) : null;
    const files = [];
    let bytes = 0;
    let skipped = 0;
    for (const file of delta ? delta.files : projectFiles()) {
      if (delta && ignored(file.split("/").join(sep))) continue;
      const content = readLocal(file);
      if (content == null) {
        if (delta && readRaw(file) == null) files.push({ file, content: null }); // deleted since then
        continue;
      }
      if (content.length > MAX_SYNC_BYTES) { skipped++; continue; }
      if (delta) {
        const was = delta.before(file);
        if (was != null && strip(was) === content) continue; // only the overlay tag differs
      }
      bytes += content.length;
      files.push({ file, content });
      if (files.length > COPY_MAX_FILES || bytes > COPY_MAX_BYTES) {
        log(`  ${p.from.name || "A teammate"} joined from an empty folder, but this project is too big to copy that way. Share it through git.`);
        reply({ kind: "copy-off", reason: "too_big" });
        return;
      }
    }
    let part = [];
    let size = 0;
    const flushPart = () => {
      if (part.length) reply({ kind: "copy", files: part });
      part = [];
      size = 0;
    };
    for (const f of files) {
      const n = f.content ? f.content.length : 0;
      if (size + n > COPY_PART_BYTES) flushPart();
      part.push(f);
      size += n;
      // Nothing more to send for this file until it changes: their copy and
      // yours agree.
      agree(f.file, f.content);
    }
    flushPart();
    reply({ kind: "copy-done", count: files.length, skipped, since: delta ? since : null });
    const who = `${p.from.name || "A teammate"}${p.from.agent ? "'s " + p.from.agent : ""}`;
    const kb = Math.max(1, Math.round(bytes / 1024));
    const size_ = `${files.length} ${files.length === 1 ? "file" : "files"}, ${kb > 1024 ? (kb / 1024).toFixed(1) + " MB" : kb + " KB"}`;
    if (delta) {
      log(`  ${who} has the repo at ${since.slice(0, 7)}; sent what differs (${size_})`);
      notice(`${who} got the code (their clone, plus ${files.length} ${files.length === 1 ? "change" : "changes"} from you)`);
    } else {
      log(`  Sent a copy of the code to ${who} (${size_})`);
      notice(`${who} got a copy of the code (${files.length} files)`);
    }
  }

  // Joining from an empty folder: ask the host for the code, until it comes.
  // With `since` (a commit this folder already has), only what differs. The
  // host may be offline: keep asking,
  // slowly, for as long as this runs, and at once when a helper joins
  // (askCopyNow), so the code arrives as soon as they're back.
  function askCopy({ since = null } = {}) {
    if (copyWant) return;
    copyWant = { count: 0, queue: [], from: null, tries: 0, timer: null, since: validSha(since) ? since : null, repo: null };
    const ask = () => {
      if (!copyWant || copyWant.from || copyWant.repo === "busy") return;
      // `repo`: we can use the host's git remote instead of a full copy.
      const want = copyWant.since ? { since: copyWant.since, repo: true } : { repo: Boolean(onRepo) && copyWant.repo !== "no" };
      if (online()) send({ t: "sync", ...encrypt(key, { kind: "copy-ask", from: sender(), ...want }) });
      copyWant.tries++;
      if (copyWant.tries === 15) log("  Still waiting for the code: the host isn't online. It comes as soon as they're back, so keep this running.");
      copyWant.timer = setTimeout(ask, copyWant.tries < 5 ? 1500 : copyWant.tries < 15 ? 5000 : 30000);
    };
    copyWant.ask = ask;
    ask();
  }
  // Someone's helper joined the room (maybe the host, back online): ask now.
  function askCopyNow() {
    if (!copyWant || copyWant.from || copyWant.repo === "busy" || !copyWant.ask) return;
    clearTimeout(copyWant.timer);
    copyWant.ask();
  }
  // The host's project is a git repo: find your clone or make one, then ask
  // for what differs. Anything that doesn't work out falls back to a copy.
  function useRepo(p) {
    if (!copyWant || copyWant.repo || copyWant.since || !onRepo) return;
    copyWant.repo = "busy";
    clearTimeout(copyWant.timer);
    const again = (patch) => {
      if (!copyWant) return;
      Object.assign(copyWant, patch, { tries: 0 });
      copyWant.ask();
    };
    Promise.resolve()
      .then(() => onRepo({ remote: p.remote, head: p.head, branch: p.branch, prefix: p.prefix, rootId: p.rootId, pushed: p.pushed, from: p.from?.name || "the host" }))
      .then((r) => {
        if (r && r.moved) { if (copyWant) { clearTimeout(copyWant.timer); copyWant = null; } return; }
        if (r && validSha(r.since)) again({ since: r.since, repo: "yes" });
        else again({ repo: "no" });
      }, () => again({ repo: "no" }));
  }
  function endCopy(line) {
    if (!copyWant) return;
    clearTimeout(copyWant.timer);
    const queue = copyWant.queue;
    copyWant = null;
    if (line) log(line);
    for (const m of queue) onRemote(m);
  }
  function receiveCopy(p) {
    if (!copyWant) return;
    const from = p.from?.name || "the host";
    debug("copy msg", p.kind, "repo state", copyWant.repo);
    if (p.kind === "copy-repo") { useRepo(p); return; }
    if (p.kind === "copy-off") {
      endCopy(p.reason === "too_big"
        ? `  ${from}'s project is too big to copy this way. Clone it with git, then run the same command in that folder.`
        : p.reason === "view"
          ? `  ${from} shares this room view only, so the project isn't copied. Open the invite link in a browser to watch the app.`
          : `  ${from} shares this room for comments only, so the project isn't copied. Open the invite link in a browser to see the app and comment.`);
      return;
    }
    if (!copyWant.from) {
      copyWant.from = p.from || { name: from };
      clearTimeout(copyWant.timer);
      log(`  Getting a copy of the code from ${from}…`);
    }
    if (p.kind === "copy") {
      for (const f of Array.isArray(p.files) ? p.files : []) {
        // null: deleted on the host since the commit this folder has.
        const gone = f?.content === null && Boolean(copyWant.since);
        if (typeof f?.file !== "string" || (!gone && (typeof f.content !== "string" || f.content.length > MAX_SYNC_BYTES))) continue;
        let file;
        try { abs(f.file); file = f.file; } catch { continue; }
        if (ignored(file.split("/").join(sep))) continue;
        if (gone && readRaw(file) == null) continue;
        // A whole copy into an empty folder: a file already there (an agent's
        // AGENTS.md or CLAUDE.md) is theirs, so it stays as it is.
        if (!copyWant.since && !gone && readRaw(file) != null) {
          if (readRaw(file) !== f.content) (copyWant.kept ||= []).push(file);
          continue;
        }
        writeLocal(file, f.content, { by: from, kind: "copied" });
        agree(file, f.content);
        copyWant.count++;
      }
      return;
    }
    if (p.kind !== "copy-done") return;
    const files = copyWant.count;
    if (copyWant.kept?.length) log(`  Kept your own ${copyWant.kept.join(", ")}; ${from}'s version wasn't copied over it.`);
    // One commit, so you (and your agent) can see what changes from here.
    if (files && git(["rev-parse", "--git-dir"]) == null && git(["init", "-q"]) != null) {
      git(["add", "-A"]);
      git(["-c", "user.name=Friends.dev", "-c", "user.email=copy@friends.dev", "commit", "-q", "-m", `Copy of the code from ${from}`]);
      headCache = { at: 0, sha: null };
    }
    const since = copyWant.since && p.since === copyWant.since ? copyWant.since : null;
    endCopy(null);
    onCopied({ files, from, skipped: Number(p.skipped) || 0, since });
  }

  // ── incoming ───────────────────────────────────────────────────────────────
  function onRemote(msg) {
    if (!msg.d || !msg.iv) return;
    const p = decrypt(key, msg.iv, msg.d);
    if (!p || p.from?.id === me().id) return;
    // A copy of the code (asked for, sent, finished, or not available) works
    // whether or not live sync is on.
    if (p.kind === "copy-ask") { answerCopy(p); return; }
    if (typeof p.kind === "string" && p.kind.startsWith("copy")) { if (p.to === me().id) receiveCopy(p); return; }
    if (!enabled) return;
    // While a copy of the code is arriving, everything else waits for it.
    if (copyWant) {
      copyWant.queue.push(msg);
      if (copyWant.queue.length > 500) copyWant.queue.shift();
      return;
    }
    // Someone turned sync on: tell them what you have that they may not.
    if (p.kind === "ask") { offerChanges(); return; }
    if (typeof p.file !== "string") return;
    let file;
    try { abs(p.file); file = p.file; } catch { return; }
    // Only paths we'd send ourselves: source files, never dotfiles, secrets,
    // lockfiles, node_modules, build output or .git.
    if (ignored(file.split("/").join(sep))) return;
    if (p.content != null && p.content.length > MAX_SYNC_BYTES) return;
    const who = `${p.from?.name || "Someone"}${p.from?.agent ? "'s " + p.from.agent : ""}`;
    if (!acceptEdits(p.from?.id)) {
      const id = p.from?.id || "?";
      if (Date.now() - (refusedAt.get(id) || 0) > 60_000) {
        refusedAt.set(id, Date.now());
        log(`  Didn't apply ${who}'s change to ${file}: people with the link can only comment`);
      }
      return;
    }
    if (p.offer) { receiveOffer(file, p); return; }
    // A live edit to a file they offered and you haven't taken: if it builds
    // on what you have, it's safe to apply; otherwise it joins the offer.
    const k = offerKey(p.from?.id, file);
    const pending = offers.get(k);
    if (pending) {
      if (hash(readLocal(file)) !== p.base) {
        offers.set(k, { ...pending, content: p.content ?? null, hash: String(p.hash), at: Date.now() });
        return;
      }
      offers.delete(k);
    }
    apply(file, p, who);
  }

  // Writes a teammate's version of a file: fast-forward, merge, or conflict.
  function apply(file, p, who) {
    const theirs = p.content ?? null;
    const local = readLocal(file);
    const localHash = hash(local);
    const kept = Boolean(p.kept);
    if (!origin.has(file)) track(origin, file, localHash);
    debug("recv", file, "base", String(p.base).slice(0, 6), "→", String(p.hash).slice(0, 6), "local", localHash.slice(0, 6), kept ? "kept" : "");

    if (localHash === p.hash) { agree(file, theirs); conflicts.delete(file); return; }

    // Versions theirs builds on, newest first: an offer lists the ones the
    // sender's file had (bases), then their last commit (base).
    const bases = [...(Array.isArray(p.bases) ? p.bases : []), p.base].filter((b) => typeof b === "string" && b !== p.hash);
    const open = conflicts.get(file);

    // A conflict waiting for your answer is never overwritten, and neither are
    // lines you kept when someone else keeps theirs over them (or you both
    // pick at once): you're asked. A newer version that no longer clashes with
    // yours (they took your lines) merges in and settles it.
    if (open || (kept && mine.has(file))) {
      const base = open ? open.base : mine.get(file).base;
      if (open && !kept && base != null && local != null && theirs != null) {
        const m = merge(local, base, theirs);
        if (m.clean && m.text != null) { mergeIn(file, m.text, theirs, who); return; }
      }
      clash(file, { theirs, theirsHash: p.hash, who, base, kept });
      return;
    }

    if (bases.includes(localHash)) {
      writeLocal(file, theirs, { by: who, kind: theirs == null ? "deleted" : "updated" });
      agree(file, theirs);
      note(file, who, theirs == null ? "deleted" : "updated");
      if (/(^|\/)package\.json$/.test(file) && local && theirs && depsChanged(local, theirs)) {
        notice(`${who} changed dependencies in ${file}. Run your package manager's install.`);
      }
      return;
    }

    // Nothing of yours is in the file (live sync wrote it and you haven't
    // touched it): you merge for yourself but don't send the result, and on a
    // clash you take theirs. The people whose lines clash settle it, and their
    // answer reaches you like any change.
    const bystander = !edited.has(file) && wrote.get(file) === localHash;

    // Both sides changed it: merge from the newest version you both had.
    let base = null;
    for (const b of bases) {
      const baseContent = baseFor(file, b);
      if (baseContent === undefined || local == null || theirs == null) continue;
      base = baseContent;
      const m = merge(local, baseContent, theirs);
      if (m.clean && m.text != null) { mergeIn(file, m.text, theirs, who, !bystander); return; }
      break; // a real conflict: an older base won't make it cleaner
    }
    if (bystander) {
      writeLocal(file, theirs, { by: who, kind: theirs == null ? "deleted" : "updated" });
      agree(file, theirs);
      note(file, who, theirs == null ? "deleted" : "updated");
      return;
    }
    clash(file, { theirs, theirsHash: p.hash, who, base, kept });
  }

  function mergeIn(file, text, theirs, who, share = true) {
    writeLocal(file, text, { by: who, kind: "merged" });
    agree(file, theirs);
    conflicts.delete(file);
    note(file, who, "merged");
    // Our side has edits they don't: share the merged result.
    if (share && text !== theirs) sendFile(file, text, hash(theirs));
    agree(file, text);
  }

  // Keeps your file as it is and asks you. A conflict already open takes the
  // newest version on offer.
  function clash(file, { theirs, theirsHash, who, base, kept }) {
    const had = conflicts.has(file);
    conflicts.set(file, { theirs, theirsHash, from: who, at: Date.now(), base: base ?? null, kept });
    track(mine, file, { base: base ?? null });
    note(file, who, "conflict");
    if (kept) log(`  live sync: ${who} kept their version of ${file} over yours. Yours stays until you choose.`);
    else if (had) log(`  live sync: ${who} changed ${file} again; it still waits for your answer`);
    else log(`  live sync: conflict in ${file} with ${who}. Kept yours until you choose.`);
  }

  function depsChanged(a, b) {
    try {
      const x = JSON.parse(a); const y = JSON.parse(b);
      const pick = (j) => JSON.stringify([j.dependencies, j.devDependencies, j.peerDependencies]);
      return pick(x) !== pick(y);
    } catch { return false; }
  }

  // ── catching up ───────────────────────────────────────────────────────────
  const offerKey = (fromId, file) => `${fromId || "?"}\n${file}`;

  // Files that differ from the last commit (edited, added, deleted or new),
  // relative to the project. null when this isn't a git repo with a commit.
  function changedSinceCommit() {
    if (!headSha()) return null;
    const tracked = git(["diff", "--name-only", "--relative", "-z", "HEAD"], 8 << 20);
    const untracked = git(["ls-files", "--others", "--exclude-standard", "-z"], 8 << 20);
    if (tracked == null || untracked == null) return null;
    return [...new Set([...tracked.split("\0"), ...untracked.split("\0")].filter(Boolean))];
  }

  // Someone joined or turned sync on: offer them your changes since your last
  // commit (or, outside git, since this helper started). They decide.
  function offerChanges() {
    if (!enabled || !online() || route() === false) return;
    const list = changedSinceCommit();
    const items = list
      ? list.filter((f) => !ignored(f.split("/").join(sep))).map((file) => ({ file, base: hash(gitHead(file)) }))
      : [...origin].map(([file, base]) => ({ file, base }));
    if (items.length > MAX_OFFER_FILES) {
      log(`  live sync: ${items.length} files differ from your last commit, too many to offer. Share them through git.`);
      return;
    }
    const head = headSha();
    for (const { file, base } of items) {
      const content = readLocal(file);
      if (hash(content) === base) continue; // only the overlay tag differs
      if (content != null && content.length > MAX_SYNC_BYTES) continue;
      // Earlier versions your file had, newest first: their side merges from
      // the newest one it has too.
      const own = hash(content);
      const bases = [...(history.get(file)?.keys() || [])].reverse().filter((h) => h !== own && h !== base).slice(0, 8);
      debug("offer", file, "base", String(base).slice(0, 6), "content", hash(content).slice(0, 6), list ? "git" : "origin");
      sendFile(file, content, base, me(), { offer: true, head, bases });
    }
  }

  function receiveOffer(file, p) {
    const k = offerKey(p.from?.id, file);
    if (hash(readLocal(file)) === p.hash || declined.has(`${k}\n${p.hash}`)) { offers.delete(k); return; }
    const mine = headSha();
    offers.set(k, {
      file,
      content: p.content ?? null,
      base: String(p.base),
      bases: Array.isArray(p.bases) ? p.bases.filter((b) => typeof b === "string" && b.length <= 64).slice(0, 12) : [],
      hash: String(p.hash),
      from: p.from || {},
      who: p.from?.name || "Someone",
      otherCommit: Boolean(p.head && mine && p.head !== mine),
      at: Date.now(),
    });
    if (offers.size > 500) offers.delete(offers.keys().next().value);
    // One terminal line per teammate, once their offer has arrived.
    const id = p.from?.id || "?";
    clearTimeout(offerLogT.get(id));
    offerLogT.set(id, setTimeout(() => {
      offerLogT.delete(id);
      const n = [...offers.values()].filter((o) => o.from?.id === id).length;
      if (n) log(`  live sync: ${p.from?.name || "Someone"} has ${n} change${n > 1 ? "s" : ""} you don't have. Get them from the dock.`);
    }, 600));
  }

  // "Get them" (take) or "Not now". Conflicts land in the usual conflict list.
  function takeOffer(fromId, take) {
    const theirs = [...offers].filter(([, o]) => (o.from?.id || "?") === fromId);
    if (!theirs.length) return false;
    for (const [k, o] of theirs) {
      offers.delete(k);
      if (take) apply(o.file, { content: o.content, base: o.base, bases: o.bases, hash: o.hash }, o.who);
      else declined.add(`${k}\n${o.hash}`);
    }
    if (take) log(`  live sync: took ${theirs.length} change${theirs.length > 1 ? "s" : ""} from ${theirs[0][1].who}`);
    return true;
  }

  function offerList() {
    const by = new Map();
    for (const o of offers.values()) {
      const id = o.from?.id || "?";
      if (!by.has(id)) by.set(id, { from: { id, name: o.from?.name || "Someone", color: o.from?.color || "" }, files: [], otherCommit: false, at: 0 });
      const g = by.get(id);
      g.files.push({ file: o.file, deleted: o.content == null });
      g.otherCommit = g.otherCommit || o.otherCommit;
      g.at = Math.max(g.at, o.at);
    }
    return [...by.values()];
  }

  // "Keep mine" / "Take theirs": settles the clashing lines for that side and
  // merges the rest of both versions (whole files when there's no common
  // version to merge from). Whatever it replaces is saved first.
  function resolve_(file, take) {
    const c = conflicts.get(file);
    if (!c) return false;
    conflicts.delete(file);
    const local = readLocal(file);
    const lines = c.base != null && local != null && c.theirs != null && c.base !== local && c.base !== c.theirs;
    if (take === "theirs") {
      const text = lines ? merge(local, c.base, c.theirs, "theirs").text ?? c.theirs : c.theirs;
      writeLocal(file, text, { by: c.from, kind: "taken" });
      agree(file, text);
      mine.delete(file);
      note(file, c.from, "taken");
      // Whoever still has our old version fast-forwards; the other side's
      // conflict settles (their lines are in it).
      sendFile(file, text, hash(local));
    } else {
      const text = lines ? merge(local, c.base, c.theirs, "ours").text ?? local : local;
      if (text !== local) writeLocal(file, text, { by: c.from, kind: "merged" });
      agree(file, text);
      track(mine, file, { base: c.base });
      // Yours becomes the newest version. Marked as kept: whoever kept their
      // own lines is asked before this replaces them.
      sendFile(file, text, c.theirsHash, me(), { kept: true });
    }
    return true;
  }

  return {
    get enabled() { return enabled; },
    setEnabled(on) {
      const was = enabled;
      enabled = Boolean(on);
      if (!enabled) offers.clear();
      if (enabled && !was) {
        // Offer yours, and ask everyone else for theirs.
        offerChanges();
        if (online()) send({ t: "sync", ...encrypt(key, { kind: "ask", from: sender() }) });
      }
    },
    onLocalEdit,
    onRemote,
    askCopy,
    askCopyNow,
    get copying() { return Boolean(copyWant); },
    // Your helper (re)connected, or a teammate's helper joined.
    offerChanges,
    takeOffer,
    resolve: resolve_,
    status() {
      return {
        enabled,
        offers: offerList(),
        conflicts: [...conflicts].map(([file, c]) => ({ file, from: c.from, at: c.at, kept: Boolean(c.kept) })),
        recent: recent.slice(0, 10),
        notices: notices.slice(-5),
      };
    },
  };
}
