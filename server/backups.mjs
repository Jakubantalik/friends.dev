// Versions of your files that live sync replaced (a teammate's change, a
// merge, a version you took in a clash), so you can get one back with
// `npx friends.dev restore`. Kept on this machine only, under
// ~/.friends.dev/sync/<project>-backups, and never sent anywhere.

import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const PER_FILE = 10; // newest versions kept for each file
// Plus the version from before live sync first changed the file, for each of
// the last few runs, so "as it was before we started" survives a long session.
const FIRSTS = 3;
const MAX_BYTES = 20 * 1024 * 1024; // all files together; the oldest go first

const sha = (s) => createHash("sha256").update(s).digest("hex").slice(0, 32);

export const backupsDir = (root) => join(homedir(), ".friends.dev", "sync", `${sha(resolve(root))}-backups`);

// What replaced a saved version, for people: "before a change from Anna".
export function backupLabel(b) {
  const by = b.by || "a teammate";
  if (b.kind === "merged") return `before merging a change from ${by}`;
  if (b.kind === "deleted") return `before ${by} deleted it`;
  if (b.kind === "taken") return `before you took the version from ${by}`;
  if (b.kind === "restore") return "before you restored an older version";
  return `before a change from ${by}`;
}

export function openBackups(root) {
  const dir = backupsDir(root);
  const indexFile = join(dir, "index.json");
  let index = {}; // file → [{ id, at, by, kind, hash, bytes }], newest first
  try {
    const saved = JSON.parse(readFileSync(indexFile, "utf8"));
    if (saved && typeof saved === "object") index = saved;
  } catch {}

  function writeIndex() {
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(indexFile, JSON.stringify(index), { mode: 0o600 });
    } catch {}
  }
  const drop = (b) => { try { rmSync(join(dir, b.id), { force: true }); } catch {} };
  const touched = new Set(); // files saved since this process started

  // Keep `content` (what the file held) before something replaced it.
  function save(file, content, { by = "", kind = "updated" } = {}) {
    if (content == null) return;
    const list = index[file] || [];
    const h = sha(content);
    if (list[0]?.hash === h) return; // the same as the newest saved version
    const id = `${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`;
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, id), content, { mode: 0o600 });
    } catch { return; }
    const first = kind !== "restore" && !touched.has(file);
    touched.add(file);
    list.unshift({ id, at: Date.now(), by: String(by).slice(0, 80), kind, hash: h, bytes: Buffer.byteLength(content), first });
    let recent = 0;
    let firsts = 0;
    const keep = list.filter((b) => (b.first ? ++firsts <= FIRSTS : false) || ++recent <= PER_FILE);
    for (const b of list) if (!keep.includes(b)) drop(b);
    list.length = 0;
    list.push(...keep);
    // Move the file to the end, so the files changed longest ago go first.
    delete index[file];
    index[file] = list;
    let total = 0;
    for (const l of Object.values(index)) for (const b of l) total += b.bytes;
    for (const f of Object.keys(index)) {
      if (total <= MAX_BYTES) break;
      if (f === file) continue;
      for (const b of index[f]) { total -= b.bytes; drop(b); }
      delete index[f];
    }
    writeIndex();
  }

  return {
    save,
    // { file: [versions, newest first] }, the files changed most recently first.
    list: () => Object.fromEntries(Object.entries(index).reverse()),
    read(b) {
      try { return readFileSync(join(dir, b.id), "utf8"); } catch { return null; }
    },
  };
}
