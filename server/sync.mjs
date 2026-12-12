// Live sync: stream each person's file edits to the room and apply teammates'
// edits to your own copy, so everyone's dev server hot-reloads the same code.
//
// Every update carries the hash of the version it was made on (its "base"):
//   • your file still equals that base      → fast-forward (write theirs)
//   • you changed the file too              → three-way merge (git merge-file)
//   • you both changed the same lines       → keep yours, report a conflict
// Payloads are AES-256-GCM encrypted with the room key from the invite link's
// #fragment, so neither the cloud relay nor anyone without the link can read
// code. Git stays the source of truth: git operations are never synced.
//
// Catching up: when someone joins (or turns sync on), everyone with sync on
// offers what they changed since their last commit. Nothing is written until
// you accept: the dock shows "Anna has 3 changes you don't have · Get them".
// Offers go helper to helper, encrypted like any update; the room stores none.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { homedir, tmpdir } from "node:os";
import { ignored } from "./watch.mjs";
import { addOverlay, stripOverlay, styleOf } from "../bin/inject.mjs";

const MAX_FILES_PER_FLUSH = 25; // more than this at once = a tool, not an agent
const FLUSH_MS = 350;
const MAX_TRACKED = 1000;
// Encrypted + escaped, this stays under the relay's 1 MiB message limit.
const MAX_SYNC_BYTES = 384 * 1024;

const MAX_OFFER_FILES = 100; // more than this = a different branch, not work in progress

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

export function createSync({ root, key, me, send, watcher, online = () => true, log = () => {} }) {
  const debug = process.env.MP_DEBUG ? (...a) => log("  [sync] " + a.join(" ")) : () => {};
  const synced = new Map(); // file → content the room last agreed on
  const origin = new Map(); // file → hash of the version before this session touched it
  const conflicts = new Map(); // file → { theirs, from, at }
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

  function writeLocal(file, normalized) {
    const p = abs(file);
    const content = relocalize(file, normalized, readRaw(file));
    watcher.remember(file, content); // so the watcher doesn't echo it back
    if (content == null) {
      try { unlinkSync(p); } catch {}
    } else {
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, content);
    }
  }

  // Three-way merge with git's own algorithm. Returns { clean, text }.
  function merge(mine, base, theirs) {
    const dir = mkdtempSync(join(tmpdir(), "mp-merge-"));
    try {
      const [a, b, c] = ["mine", "base", "theirs"].map((n) => join(dir, n));
      writeFileSync(a, mine); writeFileSync(b, base); writeFileSync(c, theirs);
      try {
        const text = execFileSync("git", ["merge-file", "-p", "-L", "yours", "-L", "base", "-L", "theirs", a, b, c], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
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
  function sendFile(file, content, base, from = me(), extra = null) {
    const payload = { file, content, base, hash: hash(content), from: sender(from), ...extra };
    debug("send", file, "base", base.slice(0, 6), "→", payload.hash.slice(0, 6));
    send({ t: "sync", ...encrypt(key, payload) });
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
    if (!enabled) return;
    const had = pending.get(e.file);
    pending.set(e.file, had ? { ...e, prev: had.prev } : e); // keep the earliest base
    if (!flushTimer) flushTimer = setTimeout(flush, FLUSH_MS);
  }

  // ── incoming ───────────────────────────────────────────────────────────────
  function onRemote(msg) {
    if (!enabled || !msg.d || !msg.iv) return;
    const p = decrypt(key, msg.iv, msg.d);
    if (!p || p.from?.id === me().id) return;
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
    if (!origin.has(file)) track(origin, file, localHash);
    debug("recv", file, "base", String(p.base).slice(0, 6), "→", String(p.hash).slice(0, 6), "local", localHash.slice(0, 6));

    if (localHash === p.hash) { agree(file, theirs); conflicts.delete(file); return; }

    // Versions theirs builds on, newest first: an offer lists the ones the
    // sender's file had (bases), then their last commit (base).
    const bases = [...(Array.isArray(p.bases) ? p.bases : []), p.base].filter((b) => typeof b === "string" && b !== p.hash);
    if (bases.includes(localHash)) {
      writeLocal(file, theirs);
      agree(file, theirs);
      conflicts.delete(file);
      note(file, who, theirs == null ? "deleted" : "updated");
      if (/(^|\/)package\.json$/.test(file) && local && theirs && depsChanged(local, theirs)) {
        notice(`${who} changed dependencies in ${file}. Run your package manager's install.`);
      }
      return;
    }

    // Both sides changed it: merge from the newest version you both had.
    for (const b of bases) {
      const baseContent = baseFor(file, b);
      if (baseContent === undefined || local == null || theirs == null) continue;
      const m = merge(local, baseContent, theirs);
      if (m.clean && m.text != null) {
        writeLocal(file, m.text);
        agree(file, theirs);
        conflicts.delete(file);
        note(file, who, "merged");
        // Our side has edits they don't: share the merged result.
        if (m.text !== theirs) sendFile(file, m.text, hash(theirs));
        agree(file, m.text);
        return;
      }
      break; // a real conflict: an older base won't make it cleaner
    }
    conflicts.set(file, { theirs, theirsHash: p.hash, from: who, at: Date.now() });
    note(file, who, "conflict");
    log(`  live sync: conflict in ${file} with ${who} — kept yours`);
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
    if (!enabled || !online()) return;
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

  function resolve_(file, take) {
    const c = conflicts.get(file);
    if (!c) return false;
    conflicts.delete(file);
    if (take === "theirs") {
      const mine = readLocal(file);
      writeLocal(file, c.theirs);
      agree(file, c.theirs);
      note(file, c.from, "taken");
      // Tell the room: whoever still has our old version fast-forwards, and
      // the other side's conflict clears (their file already matches).
      sendFile(file, c.theirs, hash(mine));
    } else {
      // Keep yours: it becomes the newest version for everyone.
      const mine = readLocal(file);
      agree(file, mine);
      sendFile(file, mine, c.theirsHash);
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
    // Your helper (re)connected, or a teammate's helper joined.
    offerChanges,
    takeOffer,
    resolve: resolve_,
    status() {
      return {
        enabled,
        offers: offerList(),
        conflicts: [...conflicts].map(([file, c]) => ({ file, from: c.from, at: c.at })),
        recent: recent.slice(0, 10),
        notices: notices.slice(-5),
      };
    },
  };
}
