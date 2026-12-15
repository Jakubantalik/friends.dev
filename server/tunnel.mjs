// Cloudflare quick tunnel: gives a local room a public https address, so
// teammates can join from any network while the host's helper runs.
//
// It runs Cloudflare's own `cloudflared` program (no Cloudflare account
// needed). If it isn't installed, the official release binary is downloaded
// once from github.com/cloudflare/cloudflared into
// ~/.friends.dev/bin.
//
// The tunnel points at the helper's *public* port, which serves only the room
// socket, the invite page and the design files. Nothing local-only (config,
// agent and sync controls, comments API, MCP) is reachable through it.

import { spawn, spawnSync } from "node:child_process";
import { promises as dns } from "node:dns";
import { existsSync, mkdirSync, chmodSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const BIN_DIR = join(homedir(), ".friends.dev", "bin");
const EXE = process.platform === "win32" ? "cloudflared.exe" : "cloudflared";
// A quick tunnel's address: hyphenated words (brave-otter-lamp-river).
// Never api.trycloudflare.com, which cloudflared names in its error lines.
const URL_RE = /https:\/\/[a-z0-9]+(?:-[a-z0-9]+)+\.trycloudflare\.com/;

// Release asset for this machine, from
// https://github.com/cloudflare/cloudflared/releases/latest
function releaseAsset() {
  const arch = { x64: "amd64", arm64: "arm64", arm: "arm", ia32: "386" }[process.arch];
  if (!arch) return null;
  if (process.platform === "darwin") return arch === "arm64" || arch === "amd64" ? `cloudflared-darwin-${arch}.tgz` : null;
  if (process.platform === "linux") return `cloudflared-linux-${arch}`;
  if (process.platform === "win32") return arch === "amd64" || arch === "386" ? `cloudflared-windows-${arch}.exe` : null;
  return null;
}

function works(bin) {
  try { return spawnSync(bin, ["--version"], { stdio: "ignore", timeout: 8000 }).status === 0; } catch { return false; }
}

// cloudflared on PATH (Homebrew, apt, …), then our own copy.
export function findCloudflared() {
  const candidates = [process.env.CLOUDFLARED_BIN, "cloudflared", "/opt/homebrew/bin/cloudflared", "/usr/local/bin/cloudflared", join(BIN_DIR, EXE)];
  for (const c of candidates) if (c && works(c)) return c;
  return null;
}

async function download(log) {
  const asset = releaseAsset();
  if (!asset) throw new Error(`no cloudflared build for ${process.platform}/${process.arch}`);
  const url = `https://github.com/cloudflare/cloudflared/releases/latest/download/${asset}`;
  log(`Downloading cloudflared, Cloudflare's tunnel program (one time), from github.com/cloudflare/cloudflared…`);
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  mkdirSync(BIN_DIR, { recursive: true });
  const dest = join(BIN_DIR, EXE);
  if (asset.endsWith(".tgz")) {
    const tmp = join(tmpdir(), `mp-cloudflared-${process.pid}`);
    rmSync(tmp, { recursive: true, force: true });
    mkdirSync(tmp, { recursive: true });
    writeFileSync(join(tmp, asset), bytes);
    const r = spawnSync("tar", ["-xzf", join(tmp, asset), "-C", tmp], { stdio: "ignore" });
    if (r.status !== 0 || !existsSync(join(tmp, "cloudflared"))) throw new Error("could not unpack cloudflared");
    renameSync(join(tmp, "cloudflared"), dest);
    rmSync(tmp, { recursive: true, force: true });
  } else {
    writeFileSync(dest, bytes);
  }
  if (process.platform !== "win32") chmodSync(dest, 0o755);
  if (!works(dest)) throw new Error("the downloaded cloudflared doesn't run on this machine");
  return dest;
}

// A new quick-tunnel address usually works within seconds of cloudflared
// printing it, but on slow days Cloudflare takes up to 15 minutes to publish
// it in DNS, and now and then never does. The address is announced at once
// (people can join right away), and checked meanwhile: Cloudflare's own name
// servers are asked directly, so no "not found" is left in anyone's DNS
// cache, then /health through the tunnel. A slow address is kept: a new one
// would start Cloudflare's wait over. Only one that still isn't published
// after a long wait is replaced.
let nameServers = null;
function cloudflareNameServers() {
  nameServers ??= (async () => {
    const names = await dns.resolveNs("trycloudflare.com");
    const ips = (await Promise.all(names.slice(0, 3).map((n) => dns.resolve4(n).catch(() => [])))).flat();
    if (!ips.length) throw new Error("no name servers");
    const r = new dns.Resolver({ timeout: 2000, tries: 1 });
    r.setServers(ips);
    return r;
  })().catch((e) => { nameServers = null; throw e; });
  return nameServers;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// "ok": the address works from anywhere. "published": Cloudflare's name
// servers know it, so it works for others, but /health didn't answer from
// here (this machine may still hold a "not found" for it). "dead": the name
// servers still don't know it after dnsMs (usually it takes 5 to 20 seconds,
// on slow days up to 15 minutes), so get a new one. "unsure": it couldn't be
// checked from here (a network that blocks outside DNS, a proxy). onSlow
// fires once when the name isn't published after slowMs.
export async function waitUntilReachable(url, { gone = () => false, dnsMs = 30 * 60000, slowMs = 30000, httpMs = 30000, onSlow = () => {} } = {}) {
  const host = new URL(url).hostname;
  let resolver = null;
  try { resolver = await cloudflareNameServers(); } catch {}
  let published = false;
  if (resolver) {
    const start = Date.now();
    let slow = false;
    while (!published && Date.now() - start < dnsMs && !gone()) {
      try { published = (await resolver.resolve4(host)).length > 0; } catch {}
      if (published) break;
      const waited = Date.now() - start;
      if (!slow && waited >= slowMs) { slow = true; onSlow(); }
      // Often at first, then every few seconds for the long wait.
      await sleep(waited < 60000 ? 1500 : 5000);
    }
    if (gone()) return "unsure";
    if (!published) return "dead";
  } else {
    // Cloudflare's name servers can't be asked from this network: give the
    // name the time it usually needs before anything looks it up.
    await sleep(20000);
  }
  const until = Date.now() + httpMs;
  while (Date.now() < until && !gone()) {
    try {
      const res = await fetch(url + "/health", { signal: AbortSignal.timeout(5000) });
      if (res.ok) return "ok";
    } catch {}
    await sleep(1000);
  }
  return published ? "published" : "unsure";
}

// Starts a quick tunnel to http://127.0.0.1:<port>. onChange({ state, url })
// fires with state "starting" | "on" | "off" (off carries a reason); "on"
// comes as soon as cloudflared has an address. A slow address is kept, and
// the host is told it works once Cloudflare publishes it. A dropped tunnel,
// or one whose address never works (waitUntilReachable), restarts with
// backoff; each start
// gets a new address.
export function startTunnel({ port, log = () => {}, onChange = () => {} }) {
  let child = null;
  let stopped = false;
  let backoff = 2000;
  let current = { state: "starting", url: null };
  const set = (next) => { current = next; onChange(next); };

  async function run() {
    let bin = findCloudflared();
    if (!bin) {
      try { bin = await download(log); } catch (e) {
        set({ state: "off", url: null, reason: `cloudflared unavailable (${e.message}). Install it (brew install cloudflared) or run with --no-tunnel.` });
        return;
      }
    }
    if (stopped) return;
    set({ state: "starting", url: null });
    const proc = spawn(bin, ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${port}`], { stdio: ["ignore", "pipe", "pipe"] });
    child = proc;
    const gone = () => stopped || child !== proc;
    let seen = "";
    let found = false;
    let limited = false;
    const scan = (chunk) => {
      if (found) return;
      seen = (seen + chunk.toString()).slice(-8000);
      // Cloudflare limits how many quick tunnels one network opens in a
      // while; cloudflared then exits and this tries again, later each time.
      if (!limited && /status 429/.test(seen)) {
        limited = true;
        log(`  Cloudflare is limiting new tunnels from this network for now; trying again in ${Math.round(backoff / 1000)}s…`);
      }
      const m = seen.match(URL_RE);
      if (!m) return;
      found = true;
      backoff = 2000;
      set({ state: "on", url: m[0] });
      let slow = false;
      const onSlow = () => {
        slow = true;
        log(`  Cloudflare is slow to open new links right now. Your invite starts working as soon as it does, which can take up to 15 minutes; nothing to do on your side.`);
      };
      waitUntilReachable(m[0], { gone, onSlow }).then((result) => {
        if (gone()) return;
        if (result === "ok" || result === "published") {
          if (slow) log(`  ✓ Cloudflare opened your invite link; it works now.`);
          return;
        }
        if (result !== "dead") return;
        // Exiting restarts cloudflared (with backoff) for a new address,
        // and the new invite is printed.
        log(`  Cloudflare still hasn't opened your invite link after 30 minutes; getting a new one…`);
        try { proc.kill(); } catch {}
      });
    };
    proc.stdout.on("data", scan);
    proc.stderr.on("data", scan);
    proc.on("error", (e) => set({ state: "off", url: null, reason: e.message }));
    proc.on("exit", () => {
      child = null;
      if (stopped) return;
      set({ state: "starting", url: null });
      setTimeout(run, backoff);
      backoff = Math.min(backoff * 2, 60000);
    });
  }
  run();

  return {
    status: () => current,
    stop() {
      stopped = true;
      try { child?.kill(); } catch {}
    },
  };
}
