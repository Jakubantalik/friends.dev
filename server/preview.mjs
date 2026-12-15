// Cloud-room preview: a working copy of the host's app that teammates can
// open from the invite link while the host is away.
//
// The host's helper builds the app's front end (a Vite build, a snapshot of a
// Next.js app's pages (server/preview-next.mjs), or a plain static site as it
// is), encrypts every file with a key
// derived from the room key, and uploads it to the cloud room. The relay
// stores only ciphertext: the room key lives in the invite link's #fragment
// and never reaches it. A teammate's browser decrypts the files in a service
// worker and runs the app there, with the overlay on top.
//
// Not included: source files, .env, node_modules, anything the build doesn't
// output. Parts of the app that need the host's own server (APIs, logins, a
// database) don't work in the preview.
import { spawn } from "node:child_process";
import { createCipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, relative, sep } from "node:path";
import { stripOverlay } from "../bin/inject.mjs";
import { detectNext, snapshotNext } from "./preview-next.mjs";

export const PREVIEW_CHUNK = 256 * 1024; // bytes of a file per encrypted blob
export const PREVIEW_MAX_BYTES = 25 * 1024 * 1024; // the whole preview, before encryption
export const PREVIEW_MAX_FILES = 2000;
const FILE_MAX_BYTES = 8 * 1024 * 1024;
const BUILD_TIMEOUT_MS = 3 * 60 * 1000;
const REBUILD_QUIET_MS = 20 * 1000; // after the last edit
const REBUILD_MIN_GAP_MS = 60 * 1000;

// What a static site may ship. A build's output is taken whole (it's already
// only what the app serves), minus source maps.
const STATIC_EXT = new Set([
  ".html", ".htm", ".css", ".js", ".mjs", ".json", ".webmanifest", ".txt", ".xml",
  ".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".ico", ".bmp",
  ".woff", ".woff2", ".ttf", ".otf", ".mp4", ".webm", ".mp3", ".wav", ".ogg", ".pdf", ".wasm",
]);
const SKIP_DIRS = new Set(["node_modules", ".git", ".next", ".nuxt", ".svelte-kit", ".turbo", ".cache", ".vercel", ".netlify", "coverage", ".friends.dev"]);
const TYPES = {
  ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".json": "application/json",
  ".webmanifest": "application/manifest+json", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
  ".webp": "image/webp", ".avif": "image/avif", ".ico": "image/x-icon", ".bmp": "image/bmp",
  ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf",
  ".mp4": "video/mp4", ".webm": "video/webm", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg",
  ".pdf": "application/pdf", ".wasm": "application/wasm",
};

// The preview's own key, so a leaked preview key can't read the room's live
// sync. The browser derives the same with WebCrypto (HMAC-SHA256).
export function previewKey(roomKey) {
  return createHmac("sha256", Buffer.from(roomKey, "base64url")).update("friends.dev preview").digest();
}

// One blob: iv (12 bytes) | AES-256-GCM ciphertext | tag (16 bytes). The iv
// comes from the content, so an unchanged file encrypts to the same blob and
// isn't uploaded again. (Equal files look equal to the relay; nothing more.)
export function sealBlob(pkey, bytes) {
  const iv = createHmac("sha256", pkey).update(bytes).digest().subarray(0, 12);
  const c = createCipheriv("aes-256-gcm", pkey, iv);
  return Buffer.concat([iv, c.update(bytes), c.final(), c.getAuthTag()]);
}
export const blobId = (blob) => createHash("sha256").update(blob).digest("hex").slice(0, 40);

// The manifest gets a random iv: it changes with every build anyway.
export function sealManifest(pkey, manifest) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", pkey, iv);
  return Buffer.concat([iv, c.update(JSON.stringify(manifest), "utf8"), c.final(), c.getAuthTag()]);
}

// Frameworks that build with Vite but don't make a plain Vite build.
const NOT_YET = { nuxt: "Nuxt", "@sveltejs/kit": "SvelteKit", astro: "Astro", "@remix-run/dev": "Remix", "@react-router/dev": "React Router", "react-scripts": "Create React App" };

// How to build this project, or null. Next.js apps are built and their pages
// saved (Next 16+); Vite apps get a production build (at the root of the
// preview's own address); a folder with an index.html and no build step is
// shipped as it is.
export function detectPreview(root) {
  let pkg = null;
  try { pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")); } catch {}
  const deps = { ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}) };
  if (deps.next) return detectNext(root);
  const other = Object.keys(NOT_YET).find((d) => deps[d]);
  if (other) return { kind: "unsupported", label: NOT_YET[other] };
  const bin = join(root, "node_modules", ".bin", process.platform === "win32" ? "vite.cmd" : "vite");
  if (deps.vite && existsSync(bin)) return { kind: "vite", label: "Vite build", bin };
  if (existsSync(join(root, "index.html"))) return { kind: "static", label: "static site" };
  return null;
}

function runBuild(plan, root, outDir) {
  return new Promise((resolve, reject) => {
    // --base /: the preview has its own origin, so the app sits at its root
    // whatever base it's configured with.
    const args = ["build", "--base", "/", "--outDir", outDir, "--emptyOutDir", "--logLevel", "error"];
    const child = spawn(plan.bin, args, {
      cwd: root,
      env: { ...process.env, NODE_ENV: "production", FORCE_COLOR: "0" },
      stdio: ["ignore", "ignore", "pipe"],
      shell: process.platform === "win32",
    });
    let err = "";
    child.stderr.on("data", (d) => { if (err.length < 4000) err += d; });
    const timer = setTimeout(() => { child.kill("SIGTERM"); reject(new Error("the build took over 3 minutes")); }, BUILD_TIMEOUT_MS);
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error((err.trim().split("\n").filter(Boolean).pop() || `the build exited with code ${code}`).slice(0, 300)));
    });
  });
}

// The files to ship, as { rel (with /), abs, size } or { rel, data, type,
// size } for files made in memory. Stops at the caps.
function fileList() {
  const list = { files: [], bytes: 0, tooBig: false, seen: new Set() };
  list.add = (f) => {
    if (list.tooBig || list.seen.has(f.rel)) return;
    if (list.files.length >= PREVIEW_MAX_FILES || list.bytes + f.size > PREVIEW_MAX_BYTES) { list.tooBig = true; return; }
    list.seen.add(f.rel);
    list.bytes += f.size;
    list.files.push(f);
  };
  return list;
}

function addDir(list, dir, { staticSite = false, prefix = "" } = {}) {
  (function walk(d) {
    let entries;
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (list.tooBig) return;
      if (e.name.startsWith(".")) continue;
      const abs = join(d, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) walk(abs);
        continue;
      }
      if (!e.isFile()) continue;
      const ext = extname(e.name).toLowerCase();
      if (ext === ".map") continue;
      if (staticSite && (!STATIC_EXT.has(ext) || /secret|credential|service-account/i.test(e.name))) continue;
      let size;
      try { size = statSync(abs).size; } catch { continue; }
      if (size > FILE_MAX_BYTES) continue;
      list.add({ rel: prefix + relative(dir, abs).split(sep).join("/"), abs, size });
    }
  })(dir);
}

// Build, encrypt and upload. Returns { files, bytes, uploaded, pages } or throws.
// `paths`: pages people opened in the room (a Next.js snapshot saves them too).
export async function buildPreview({ root, roomId, roomKey, plan, upload, paths = [], signal }) {
  const list = fileList();
  let tmp = null;
  let redirects = null;
  let pages = null;
  if (plan.kind === "vite") {
    tmp = join(tmpdir(), `friends-dev-preview-${roomId}`);
    mkdirSync(tmp, { recursive: true });
    await runBuild(plan, root, tmp);
    addDir(list, tmp);
  } else if (plan.kind === "next") {
    const snap = await snapshotNext({ root, plan, paths, signal });
    for (const p of snap.pages) list.add({ ...p, size: p.data.length });
    for (const d of snap.dirs) addDir(list, d.dir, { prefix: d.prefix });
    if (Object.keys(snap.redirects).length) redirects = snap.redirects;
    pages = snap.pageCount;
  } else {
    addDir(list, root, { staticSite: true });
  }
  const { files, bytes, tooBig } = list;
  if (tooBig) throw Object.assign(new Error(`the app is over ${PREVIEW_MAX_BYTES >> 20} MB or ${PREVIEW_MAX_FILES} files`), { code: "too_big" });
  if (plan.kind !== "next" && !files.some((f) => f.rel === "index.html")) throw new Error("the build has no index.html");
  const pkey = previewKey(roomKey);
  const blobs = new Map(); // id → Buffer
  const manifest = { v: 1, kind: plan.kind, builtAt: Date.now(), entry: "index.html", files: {} };
  if (redirects) manifest.redirects = redirects;
  for (const f of files) {
    let data = f.data || readFileSync(f.abs);
    // The overlay tag the CLI added points at the host's own localhost: the
    // preview adds its own overlay instead.
    if (/\.html?$/i.test(f.rel)) {
      const text = data.toString("utf8");
      const clean = stripOverlay(text).replace(/<script\b[^>]*\bsrc="https?:\/\/(?:localhost|127\.0\.0\.1):\d+\/(?:mp|inject)\.js"[^>]*>\s*<\/script>\s*/gi, "");
      if (clean !== text) data = Buffer.from(clean, "utf8");
    }
    const ids = [];
    for (let i = 0; i < data.length || i === 0; i += PREVIEW_CHUNK) {
      const blob = sealBlob(pkey, data.subarray(i, i + PREVIEW_CHUNK));
      const id = blobId(blob);
      blobs.set(id, blob);
      ids.push(id);
      if (!data.length) break;
    }
    manifest.files[f.rel] = { type: f.type || TYPES[extname(f.rel).toLowerCase()] || "application/octet-stream", size: data.length, blobs: ids };
  }
  const uploaded = await upload({ blobs, manifest: sealManifest(pkey, manifest), bytes });
  if (tmp) { try { rmSync(tmp, { recursive: true, force: true }); } catch {} }
  return { files: files.length, bytes, uploaded, pages };
}

// The relay side of an upload: ask which blobs it lacks, send those, then
// the manifest with the list of blobs it uses (the relay drops the rest).
export function relayUploader({ relay, roomId, license, fetchImpl = fetch }) {
  const base = `${relay}/v1/rooms/${roomId}/preview`;
  const auth = { authorization: `Bearer ${license}` };
  const call = async (path, init) => {
    const res = await fetchImpl(base + path, { ...init, headers: { ...auth, ...(init.headers || {}) } });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      throw Object.assign(new Error(j.detail || j.error || `the relay said ${res.status}`), { code: j.error || String(res.status) });
    }
    return res.json().catch(() => ({}));
  };
  return async ({ blobs, manifest, bytes }) => {
    const ids = [...blobs.keys()];
    const { missing = ids } = await call("/missing", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids }) });
    const queue = missing.filter((id) => blobs.has(id));
    const worker = async () => {
      for (let id = queue.shift(); id; id = queue.shift()) {
        await call(`/blob/${id}`, { method: "PUT", headers: { "content-type": "application/octet-stream" }, body: blobs.get(id) });
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    await call("/manifest", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ manifest: manifest.toString("base64url"), blobs: ids, bytes }),
    });
    return missing.length;
  };
}

// Keeps the preview fresh while the host works: once at start, then after
// edits settle (Next.js apps less often: a build is heavier). log() gets one
// line on the first success and on failures. paths() lists pages people
// opened in the room.
export function startPreview({ root, roomId, roomKey, upload, log, paths = () => [] }) {
  const plan = detectPreview(root);
  const state = { state: "off", at: null, files: 0, bytes: 0, error: null, kind: plan?.kind || null };
  if (!plan || plan.kind === "unsupported") {
    log(!plan
      ? "  No preview for teammates: no Next.js or Vite app, or index.html, here. They see your app only while you're online."
      : plan.reason
        ? `  No preview for teammates: ${plan.reason}. They see your app only while you're online.`
        : `  No preview for teammates: Friends.dev can't build ${plan.label} apps yet (Next.js and Vite apps, and static sites). They see your app only while you're online.`);
    return { state, schedule() {}, stop() {} };
  }
  const quiet = plan.quiet || REBUILD_QUIET_MS;
  const minGap = plan.minGap || REBUILD_MIN_GAP_MS;
  let abort = null;
  let stopped = false;
  let timer = null;
  let running = false;
  let again = false;
  let lastRun = 0;
  let toldOk = false;
  let lastError = "";
  const run = async () => {
    if (stopped) return;
    if (running) { again = true; return; }
    running = true;
    lastRun = Date.now();
    state.state = "building";
    abort = new AbortController();
    try {
      let roomPaths = [];
      try { roomPaths = paths() || []; } catch {}
      const r = await buildPreview({ root, roomId, roomKey, plan, upload, paths: roomPaths, signal: abort.signal });
      Object.assign(state, { state: "ready", at: Date.now(), files: r.files, bytes: r.bytes, error: null });
      lastError = "";
      if (!toldOk) {
        toldOk = true;
        const size = r.bytes >= 1024 * 1024 ? `${(r.bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(r.bytes / 1024))} KB`;
        const what = r.pages ? `${r.pages} page${r.pages === 1 ? "" : "s"}, ${size}` : `${r.files} files, ${size}`;
        const when = plan.kind === "next" ? "It updates about every 10 minutes while you work." : "It updates as you work.";
        log(`  Preview saved to the cloud room (${plan.label}, ${what}). Teammates can open your app from the invite link while you're away. ${when}`);
      }
    } catch (err) {
      if (stopped || err.code === "stopped") return;
      Object.assign(state, { state: "failed", error: err.message });
      if (err.message !== lastError) log(`  Couldn't update the preview for teammates: ${err.message}`);
      lastError = err.message;
    } finally {
      running = false;
      abort = null;
      if (again && !stopped) { again = false; schedule(); }
    }
  };
  function schedule(delay = quiet) {
    if (stopped) return;
    clearTimeout(timer);
    const wait = Math.max(delay, lastRun ? lastRun + minGap - Date.now() : 0);
    timer = setTimeout(run, wait);
    timer.unref?.();
  }
  schedule(plan.firstDelay || 3000);
  return {
    state,
    schedule: () => schedule(),
    // Stops a build or snapshot under way too (its next start server included).
    stop: () => { stopped = true; clearTimeout(timer); abort?.abort(); },
  };
}
