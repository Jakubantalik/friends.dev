// Watches the project for file edits and turns each one into "hints" the
// browser can use to find the elements that file renders: the component name,
// changed CSS selectors, class names, ids and visible text strings.
//
// No build plugin needed — the browser matches these hints against the live
// DOM (and React / Vue / Svelte dev metadata) to place the agent cursor.

import { watch, readFileSync, statSync, readdirSync, existsSync } from "node:fs";
import { join, relative, basename, dirname, extname, sep } from "node:path";

const IGNORE_DIRS = new Set([
  "node_modules", ".git", ".hg", "dist", "build", "out", ".next", ".nuxt", ".svelte-kit",
  ".turbo", ".vercel", ".cache", ".parcel-cache", "coverage", ".output", ".expo", ".idea",
  ".vscode", ".claude", ".agents", ".cursor", "__pycache__", ".venv", "venv", "target",
]);
const TEXT_EXT = new Set([
  ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".vue", ".svelte", ".astro", ".html", ".htm",
  ".css", ".scss", ".sass", ".less", ".styl", ".md", ".mdx", ".json", ".py", ".rb", ".go",
  ".rs", ".php", ".erb", ".liquid", ".hbs", ".ejs", ".pug", ".swift", ".kt", ".java",
]);
const STYLE_EXT = new Set([".css", ".scss", ".sass", ".less", ".styl"]);
const MAX_BYTES = 512 * 1024;
const MAX_SEED_FILES = 4000;

// Also used by live sync to refuse incoming paths it would never send.
export function ignored(rel) {
  if (!rel || rel.startsWith("..")) return true;
  const parts = rel.split(sep);
  if (parts.some((p) => IGNORE_DIRS.has(p))) return true;
  const base = parts[parts.length - 1];
  if (base.startsWith(".") || base.endsWith(".log") || base.endsWith("~")) return true;
  // Next.js writes it for this machine's dev server or build: not code.
  if (base === "next-env.d.ts") return true;
  if (/lock(\.json|\.yaml)?$|\.lockb$/.test(base)) return true;
  if (/secret|credential|service-account|\.pem$|\.key$/i.test(base)) return true;
  return !TEXT_EXT.has(extname(base).toLowerCase());
}

function readText(path) {
  try {
    const st = statSync(path);
    if (!st.isFile() || st.size > MAX_BYTES) return null;
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

// Line indices in `next` that are new compared with `prev` (multiset diff, so
// moved lines don't count as edits).
// Also returns the removed lines: their text still matches the page until the
// dev server hot-reloads, so the cursor can land before the reload.
function changedLines(prev, next) {
  const lines = next.split("\n");
  if (prev == null) return { lines, idx: [], removed: [] };
  const pool = new Map();
  for (const l of prev.split("\n")) pool.set(l, (pool.get(l) || 0) + 1);
  const idx = [];
  lines.forEach((l, i) => {
    const n = pool.get(l) || 0;
    if (n > 0) pool.set(l, n - 1);
    else if (l.trim()) idx.push(i);
  });
  const removed = [];
  for (const [l, n] of pool) if (n > 0 && l.trim()) removed.push(l);
  return { lines, idx, removed: removed.slice(0, 40) };
}

const uniq = (arr, max) => [...new Set(arr.filter(Boolean))].slice(0, max);

// Selector that encloses line `i` in a stylesheet: walk up to the nearest
// line that opens a block and take the text before its `{`.
function enclosingSelector(lines, i) {
  let depth = 0;
  for (let j = i; j >= 0 && i - j < 200; j--) {
    const l = lines[j];
    const close = (l.match(/}/g) || []).length;
    const open = (l.match(/{/g) || []).length;
    if (j !== i) depth += close;
    if (open > 0 && j !== i) {
      if (depth === 0) {
        let sel = l.slice(0, l.indexOf("{")).trim();
        // multi-line selector lists: pull previous lines ending with a comma
        for (let k = j - 1; k >= 0 && /,\s*$/.test(lines[k]); k--) sel = lines[k].trim() + " " + sel;
        if (sel.startsWith("@") || !sel) return null;
        return sel;
      }
      depth -= open;
    } else if (j === i && open > 0 && /{/.test(l)) {
      const sel = l.slice(0, l.indexOf("{")).trim();
      if (sel && !sel.startsWith("@")) return sel;
    }
  }
  return null;
}

// Where the <style> block holding line `i` of an HTML-like file starts (the
// line after its <style> tag), or -1 when the line isn't CSS in a <style>.
function styleBlockStart(lines, i) {
  for (let j = i; j >= 0 && i - j < 400; j--) {
    const l = lines[j];
    const open = l.lastIndexOf("<style");
    const close = l.lastIndexOf("</style");
    if (close !== -1 && close > open) return -1;
    if (open !== -1) return j === i ? -1 : j + 1;
  }
  return -1;
}

// Pull human-visible strings, classes and ids out of changed source lines.
function extractHints(lines, idx, ext) {
  const text = [];
  const classes = [];
  const ids = [];
  const selectors = [];
  const isStyle = STYLE_EXT.has(ext);
  for (const i of idx.slice(0, 60)) {
    const l = lines[i];
    if (isStyle) {
      const sel = enclosingSelector(lines, i);
      if (sel) selectors.push(...sel.split(",").map((s) => s.trim()).filter((s) => !/[&%]|^\d/.test(s)));
      continue;
    }
    // CSS in a <style> block of a page or component (.html, .vue, .svelte,
    // .astro): its selectors, as in a stylesheet. An agent restyling the
    // header there edits no markup the box could follow otherwise.
    const from = styleBlockStart(lines, i);
    if (from !== -1) {
      const sel = enclosingSelector(lines.slice(from, i + 1), i - from);
      if (sel) selectors.push(...sel.split(",").map((s) => s.trim()).filter((s) => !/[&%]|^\d/.test(s)));
      continue;
    }
    for (const m of l.matchAll(/\b(?:class|className)\s*=\s*\{?\s*["'`]([^"'`]+)["'`]/g)) {
      classes.push(...m[1].split(/\s+/).filter((c) => /^[A-Za-z_-][\w-]*$/.test(c)));
    }
    for (const m of l.matchAll(/\bid\s*=\s*["']([\w-]+)["']/g)) ids.push(m[1]);
    // text between tags: <h1>Hello world</h1>
    for (const m of l.matchAll(/>([^<>{}]{2,80})</g)) text.push(m[1].trim());
    // a line that is only JSX/HTML text
    const bare = l.trim();
    if (/^[^<>{}=;()[\]]{3,80}$/.test(bare) && /[a-z]/i.test(bare) && !/^(import|export|return|const|let|var|function|if|else|\/\/|\*|#)/.test(bare)) {
      text.push(bare);
    }
    // string literals that read like UI copy (has a space or a capital)
    for (const m of l.matchAll(/(["'`])((?:(?!\1).){3,80})\1/g)) {
      const s = m[2].trim();
      if (/[A-Za-z]/.test(s) && /\s|^[A-Z]/.test(s) && !/[{}<>;=]|^\.|\/|\.(js|ts|css)$|^https?:/.test(s)) text.push(s);
    }
  }
  return {
    text: uniq(text.map((t) => t.replace(/\s+/g, " ")).filter((t) => t.length >= 2), 12),
    classes: uniq(classes, 12),
    ids: uniq(ids, 6),
    selectors: uniq(selectors, 12),
  };
}

// Component name a file most likely renders: Hero.tsx → Hero,
// components/hero/index.tsx → hero, PricingCard.vue → PricingCard.
function componentName(rel) {
  const ext = extname(rel);
  let name = basename(rel, ext);
  if (/^(index|page|layout|\+page|\+layout|route)$/i.test(name)) name = basename(dirname(rel)) || name;
  name = name.replace(/\.(module|styles?|component)$/i, "");
  return name;
}

// Git rewrites the working tree on checkout / pull / reset / stash. Those
// changes are everyone's own git business: not agent edits, never synced.
const GIT_MARKERS = new Set(["HEAD", "ORIG_HEAD", "FETCH_HEAD", "MERGE_HEAD", "CHERRY_PICK_HEAD", "REBASE_HEAD", "AUTO_MERGE"]);
const GIT_QUIET_MS = 2500;
// Many files in a short window = a tool (git, formatter, codegen), not an agent.
const BURST_FILES = 25;
const BURST_WINDOW_MS = 2000;
// Diff cache budget. Oldest files fall out first; an evicted file's next edit
// just has no diff hints.
const CACHE_BYTES = 64 * 1024 * 1024;

function isGitMarker(rel) {
  const parts = rel.split(sep);
  if (parts[0] !== ".git") return false;
  const name = parts[parts.length - 1];
  return GIT_MARKERS.has(name) || rel.includes(`refs${sep}stash`);
}

export function startWatcher(root, onEdit) {
  const cache = new Map(); // rel → content, oldest first
  let cacheBytes = 0;
  const suppressed = new Map();
  let gitQuietUntil = 0;
  let burstUntil = 0;
  const recent = []; // timestamps of recent distinct-file changes

  const remember = (rel, text) => {
    const old = cache.get(rel);
    if (old != null) { cacheBytes -= old.length; cache.delete(rel); }
    if (text == null) return;
    cache.set(rel, text);
    cacheBytes += text.length;
    for (const [k, v] of cache) {
      if (cacheBytes <= CACHE_BYTES) break;
      cache.delete(k);
      cacheBytes -= v.length;
    }
  };

  // Seed the cache so the first edit to a file already has a diff.
  let seeded = 0;
  (function walk(dir) {
    if (seeded >= MAX_SEED_FILES || cacheBytes >= CACHE_BYTES) return;
    let entries = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (seeded >= MAX_SEED_FILES || cacheBytes >= CACHE_BYTES) return;
      const abs = join(dir, e.name);
      const rel = relative(root, abs);
      if (e.isDirectory()) {
        if (!IGNORE_DIRS.has(e.name) && !e.name.startsWith(".")) walk(abs);
      } else if (!ignored(rel)) {
        const t = readText(abs);
        if (t != null) { remember(rel, t); seeded++; }
      }
    }
  })(root);

  const isBulk = () => {
    const now = Date.now();
    return now < gitQuietUntil || now < burstUntil;
  };

  const timers = new Map();
  const handle = (rel) => {
    const abs = join(root, rel);
    const exists = existsSync(abs);
    const next = exists ? readText(abs) : null;
    if (exists && next == null) return; // too big / not a file
    const prev = cache.has(rel) ? cache.get(rel) : undefined;
    if (prev === next) return;
    if (!exists && prev === undefined) return; // unknown file vanished
    remember(rel, next);
    const until = suppressed.get(rel);
    if (until && Date.now() < until) return;
    const file = rel.split(sep).join("/");
    const bulk = isBulk();
    if (!exists) {
      onEdit({ file, deleted: true, content: null, prev: prev ?? null, bulk });
      return;
    }
    const ext = extname(rel).toLowerCase();
    const { lines, idx, removed } = changedLines(prev ?? null, next);
    const hints = extractHints(lines, idx, ext);
    if (!STYLE_EXT.has(ext) && removed.length) {
      const old = extractHints(removed, removed.map((_, i) => i), ext);
      hints.text = uniq([...hints.text, ...old.text], 16);
      hints.classes = uniq([...hints.classes, ...old.classes], 12);
      hints.ids = uniq([...hints.ids, ...old.ids], 6);
    }
    onEdit({
      file,
      content: next,
      prev: prev ?? null,
      bulk,
      component: componentName(rel),
      line: idx.length ? idx[0] + 1 : null,
      ...hints,
    });
  };

  let watcher;
  try {
    watcher = watch(root, { recursive: true }, (_evt, name) => {
      if (!name) return;
      const rel = String(name);
      if (isGitMarker(rel)) { gitQuietUntil = Date.now() + GIT_QUIET_MS; return; }
      if (ignored(rel)) return;
      if (!timers.has(rel)) {
        const now = Date.now();
        recent.push(now);
        while (recent.length && now - recent[0] > BURST_WINDOW_MS) recent.shift();
        if (recent.length >= BURST_FILES) burstUntil = now + BURST_WINDOW_MS;
      }
      clearTimeout(timers.get(rel));
      timers.set(rel, setTimeout(() => { timers.delete(rel); handle(rel); }, 120));
    });
    // A watcher can also fail later (EMFILE in a sandbox or with a low open
    // file limit). Unhandled, that error would end the whole room: stop
    // watching instead, as when the watcher can't start.
    watcher.on("error", (err) => {
      try { watcher.close(); } catch {}
      watcher = null;
      process.stderr.write(`! file watcher stopped (${err.code || err.message}) — agent cursors will only follow MCP calls\n`);
    });
  } catch (err) {
    process.stderr.write(`! file watcher unavailable (${err.message}) — agent cursors will only follow MCP calls\n`);
  }

  return {
    // Ignore our own writes (e.g. the injected <script> tag) for a moment.
    suppress(rel, ms = 1500) { suppressed.set(rel, Date.now() + ms); },
    // Record content we wrote ourselves (live sync), so it isn't seen as an edit.
    remember(file, content) { remember(file.split("/").join(sep), content); },
    isBulk,
    close() { try { watcher?.close(); } catch {} },
  };
}
