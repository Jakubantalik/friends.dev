// Next.js previews. A Next app isn't a folder of files: a Node server makes
// its pages. So the host's helper runs a production build, starts it on a
// hidden local port for a moment, and saves what it serves: each page it can
// find as HTML, plus /_next/static and public/. server/preview.mjs encrypts
// and uploads the result like any other preview.
//
// Next.js 16 or later only: since 16, `next dev` writes to .next/dev and
// `next build` leaves that alone, so building doesn't break the host's
// running dev server. (Older versions share .next between the two.)
//
// In the preview, links do full page loads: the service worker answers
// Next's in-app navigation requests with a 404, and Next then loads the page
// the ordinary way. Data a page fetched on the server is frozen at the time
// of the snapshot, as a logged-out visitor sees it.
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { dirname, join } from "node:path";

export const NEXT_MIN_MAJOR = 16;
const BUILD_TIMEOUT_MS = 10 * 60 * 1000;
const START_TIMEOUT_MS = 60 * 1000;
const PAGE_MAX = 200; // pages (and route files) per snapshot
const PAGE_MAX_BYTES = 8 * 1024 * 1024;
const CRAWL_CONCURRENCY = 4;
const CONFIGS = ["next.config.js", "next.config.mjs", "next.config.ts", "next.config.cjs", "next.config.mts"];
// Pages Next makes for itself, and API routes (data, not pages).
const SKIP_ROUTE = /^\/(_not-found|_error|_app|_document|404|500)$|^\/api(\/|$)/;
const NICE = ["/usr/bin/nice", "/bin/nice"].find((p) => existsSync(p));

// The plan for a Next app, or why there can't be one.
export function detectNext(root) {
  let pkgPath;
  try { pkgPath = createRequire(join(root, "package.json")).resolve("next/package.json"); } catch {
    return { kind: "unsupported", label: "Next.js", reason: "Next.js isn't installed in this folder yet (run npm install)" };
  }
  let version = "0";
  try { version = JSON.parse(readFileSync(pkgPath, "utf8")).version || "0"; } catch {}
  if (!(parseInt(version, 10) >= NEXT_MIN_MAJOR)) {
    return { kind: "unsupported", label: "Next.js", reason: `this app uses Next.js ${version}, and previews need Next.js ${NEXT_MIN_MAJOR} or later (older versions can't build while next dev runs)` };
  }
  const config = CONFIGS.map((f) => join(root, f)).find((f) => existsSync(f));
  let text = "";
  try { text = config ? readFileSync(config, "utf8") : ""; } catch {}
  if (/isolatedDevBuild\s*:\s*false/.test(text)) {
    return { kind: "unsupported", label: "Next.js", reason: "isolatedDevBuild is off in your Next config, so a build would clash with next dev" };
  }
  return {
    kind: "next", label: "Next.js", version,
    bin: join(dirname(pkgPath), "dist", "bin", "next"),
    distDir: (text.match(/distDir\s*:\s*["'`]([^"'`]+)["'`]/) || [])[1] || ".next",
    // A build takes a while and works the CPU: wait for the dev server to
    // settle at start, and rebuild at most every 10 minutes.
    firstDelay: 30 * 1000, quiet: 60 * 1000, minGap: 10 * 60 * 1000,
  };
}

function childEnv() {
  const env = { ...process.env, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", FORCE_COLOR: "0", NO_COLOR: "1" };
  for (const k of Object.keys(env)) if (k.startsWith("FRIENDS_")) delete env[k];
  delete env.PORT;
  return env;
}

// `next build` rewrites next-env.d.ts to point at the build's types (and may
// add them to tsconfig.json). Put both back as they were for next dev.
function guardTypeFiles(root) {
  const saved = [];
  for (const name of ["next-env.d.ts", "tsconfig.json"]) {
    const path = join(root, name);
    try { saved.push({ name, path, text: readFileSync(path, "utf8") }); } catch {}
  }
  const bare = (s) => s.replace(/"\.next\/(dev\/)?types\/\*\*\/\*\.ts"/g, "").replace(/[\s,]/g, "");
  return () => {
    for (const s of saved) {
      let now;
      try { now = readFileSync(s.path, "utf8"); } catch { continue; }
      if (now === s.text) continue;
      // tsconfig.json: only undo Next's own include lines, never your edits.
      if (s.name === "tsconfig.json" && bare(now) !== bare(s.text)) continue;
      try { writeFileSync(s.path, s.text); } catch {}
    }
  };
}

// The line of build output that says what went wrong.
function buildError(out, code) {
  const lines = out.split("\n").map((l) => l.trim()).filter(Boolean);
  const i = lines.findIndex((l) => /Type error|Module not found|Failed to compile|Error:|error TS\d+/.test(l) && !/^at /.test(l));
  if (i < 0) return (lines.pop() || `next build exited with code ${code}`).slice(0, 300);
  let line = lines[i];
  if (/^Failed to compile/.test(line) && lines[i + 1]) line = lines.slice(i + 1, i + 3).join(" ");
  else if (i > 0 && /^\.?\.?\/?[\w@./-]+:\d+(:\d+)?$/.test(lines[i - 1])) line = `${lines[i - 1]} ${line}`;
  return `next build failed: ${line}`.slice(0, 300);
}

function nextBuild(plan, root, signal) {
  return new Promise((resolve, reject) => {
    const args = [plan.bin, "build"];
    // Low CPU priority, so the host's own work comes first.
    const child = spawn(NICE || process.execPath, NICE ? ["-n", "10", process.execPath, ...args] : args, {
      cwd: root, env: childEnv(), stdio: ["ignore", "pipe", "pipe"], signal,
    });
    let out = "";
    const keep = (d) => { out += d; if (out.length > 20000) out = out.slice(-20000); };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    const timer = setTimeout(() => { child.kill("SIGTERM"); reject(new Error("next build took over 10 minutes")); }, BUILD_TIMEOUT_MS);
    child.on("error", (e) => { clearTimeout(timer); reject(e.name === "AbortError" ? Object.assign(new Error("stopped"), { code: "stopped" }) : e); });
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else if (!signal?.aborted) reject(new Error(buildError(out, code)));
    });
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.unref();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function nextStart(plan, root, signal) {
  const port = await freePort();
  const child = spawn(process.execPath, [plan.bin, "start", "-p", String(port), "-H", "127.0.0.1"], {
    cwd: root, env: childEnv(), stdio: ["ignore", "pipe", "pipe"], signal,
  });
  let out = "";
  const keep = (d) => { out += d; if (out.length > 8000) out = out.slice(-8000); };
  child.stdout.on("data", keep);
  child.stderr.on("data", keep);
  child.on("error", () => {});
  const stop = () => new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode) return resolve();
    child.once("exit", () => resolve());
    child.kill("SIGTERM");
    setTimeout(() => { child.kill("SIGKILL"); resolve(); }, 5000).unref();
  });
  const base = `http://127.0.0.1:${port}`;
  const until = Date.now() + START_TIMEOUT_MS;
  while (true) {
    if (child.exitCode !== null) {
      const last = out.trim().split("\n").filter(Boolean).pop() || `exit code ${child.exitCode}`;
      throw new Error(`next start stopped: ${last.slice(0, 200)}`);
    }
    if (signal?.aborted) { await stop(); throw Object.assign(new Error("stopped"), { code: "stopped" }); }
    try {
      const r = await fetch(base + "/", { redirect: "manual", signal: AbortSignal.timeout(3000) });
      await r.body?.cancel();
      break;
    } catch {}
    if (Date.now() > until) { await stop(); throw new Error("next start didn't answer within a minute"); }
    await sleep(300);
  }
  return { base, stop };
}

const readJson = (path) => { try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; } };
const decode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

// Same-site page links in a page's HTML (paths only, no files or Next's own).
function pageLinks(html, pageUrl) {
  const out = [];
  for (const m of html.matchAll(/<a\b[^>]*?\shref\s*=\s*(["'])(.*?)\1/gis)) {
    let u;
    try { u = new URL(m[2].replace(/&amp;/g, "&"), pageUrl); } catch { continue; }
    if (u.origin !== new URL(pageUrl).origin) continue;
    if (u.pathname.includes("/_next/") || /\.[a-z0-9]{1,8}$/i.test(u.pathname)) continue;
    out.push(u.pathname);
  }
  return out;
}

// Fetch pages breadth first from `seeds`, following links. Returns
// { pages: Map(path → { type, data }), redirects: { path: target } }.
export async function crawl(base, seeds, { max = PAGE_MAX, signal } = {}) {
  const pages = new Map();
  const redirects = {};
  const seen = new Set();
  const queue = [];
  const add = (p) => {
    if (typeof p !== "string" || !p.startsWith("/") || p.startsWith("//") || p.length > 400) return;
    if (seen.has(p) || seen.size >= max) return;
    seen.add(p);
    queue.push(p);
  };
  seeds.forEach(add);
  const one = async (path) => {
    if (signal?.aborted) return;
    let res;
    try {
      res = await fetch(base + path, {
        redirect: "manual",
        headers: { accept: "text/html,application/xhtml+xml,*/*;q=0.8", "user-agent": "Friends.dev preview" },
        signal: AbortSignal.timeout(30000),
      });
    } catch { return; }
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel();
      const loc = res.headers.get("location");
      if (!loc) return;
      const to = new URL(loc, base + path);
      if (to.origin === base) { redirects[path] = to.pathname + to.search; add(to.pathname); }
      else if (/^https?:$/.test(to.protocol)) redirects[path] = to.href;
      return;
    }
    if (!res.ok || Number(res.headers.get("content-length") || 0) > PAGE_MAX_BYTES) { await res.body?.cancel(); return; }
    const data = Buffer.from(await res.arrayBuffer());
    if (data.length > PAGE_MAX_BYTES) return;
    const type = res.headers.get("content-type") || "application/octet-stream";
    pages.set(path, { type, data });
    if (type.startsWith("text/html")) for (const link of pageLinks(data.toString("utf8"), base + path)) add(link);
  };
  await new Promise((resolve) => {
    let active = 0;
    const pump = () => {
      while (active < CRAWL_CONCURRENCY && queue.length) {
        active++;
        one(queue.shift()).catch(() => {}).finally(() => { active--; pump(); });
      }
      if (!active && !queue.length) resolve();
    };
    pump();
  });
  return { pages, redirects };
}

// Where a crawled path lives in the preview's file list.
export function pageFile(path, type) {
  const rel = decode(path).replace(/^\/+/, "");
  if (!type.startsWith("text/html")) return rel || "index.html";
  if (!rel) return "index.html";
  if (rel.endsWith("/")) return rel + "index.html";
  return /\.html?$/i.test(rel) ? rel : rel + ".html";
}

// Build, run and save the app. Returns what server/preview.mjs ships:
// { dirs: [{ dir, prefix }], pages: [{ rel, type, data }], redirects, pageCount }.
// `paths` are pages people opened in the room, saved even when nothing links there.
export async function snapshotNext({ root, plan, paths = [], signal }) {
  const restore = guardTypeFiles(root);
  try { await nextBuild(plan, root, signal); } finally { restore(); }
  const dist = join(root, plan.distDir);

  // output: "export" — the build already wrote plain files.
  const exported = readJson(join(dist, "export-detail.json"));
  if (exported?.success && exported.outDirectory && existsSync(exported.outDirectory)) {
    return { dirs: [{ dir: exported.outDirectory, prefix: "" }], pages: [], redirects: {}, pageCount: null };
  }

  const routes = readJson(join(dist, "routes-manifest.json")) || {};
  const basePath = typeof routes.basePath === "string" ? routes.basePath.replace(/\/$/, "") : "";
  const prerendered = Object.keys(readJson(join(dist, "prerender-manifest.json"))?.routes || {});
  const seeds = [
    basePath || "/",
    ...(routes.staticRoutes || []).map((r) => r.page).filter((p) => p && !SKIP_ROUTE.test(p)).map((p) => basePath + (p === "/" && basePath ? "" : p)),
    ...prerendered.filter((p) => !SKIP_ROUTE.test(p)).map((p) => basePath + (p === "/" && basePath ? "" : p)),
    ...paths.filter((p) => typeof p === "string").map((p) => p.split(/[?#]/)[0]).filter((p) => p.startsWith("/") && !p.startsWith("/__fd")),
  ];

  const server = await nextStart(plan, root, signal);
  let result;
  try { result = await crawl(server.base, seeds, { signal }); } finally { await server.stop(); }
  if (signal?.aborted) throw Object.assign(new Error("stopped"), { code: "stopped" });

  const pages = [...result.pages].map(([path, { type, data }]) => ({ rel: pageFile(path, type), type, data }));
  const htmlPages = pages.filter((p) => p.type.startsWith("text/html")).length;
  if (!htmlPages) throw new Error("next start served no pages to save");
  const redirects = { ...result.redirects };
  if (basePath && !redirects["/"]) redirects["/"] = basePath;
  const pre = basePath.replace(/^\//, "");
  return {
    dirs: [
      { dir: join(dist, "static"), prefix: (pre ? pre + "/" : "") + "_next/static/" },
      { dir: join(root, "public"), prefix: pre ? pre + "/" : "" },
    ],
    pages, redirects, pageCount: htmlPages,
  };
}
