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
import { existsSync, mkdirSync, chmodSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const BIN_DIR = join(homedir(), ".friends.dev", "bin");
const EXE = process.platform === "win32" ? "cloudflared.exe" : "cloudflared";
const URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;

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

// Starts a quick tunnel to http://127.0.0.1:<port>. onChange({ state, url })
// fires with state "starting" | "on" | "off" (off carries a reason). A dropped
// tunnel restarts with backoff; each start gets a new address.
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
    child = spawn(bin, ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${port}`], { stdio: ["ignore", "pipe", "pipe"] });
    let seen = "";
    const scan = (chunk) => {
      if (current.state === "on") return;
      seen = (seen + chunk.toString()).slice(-8000);
      const m = seen.match(URL_RE);
      if (m) { backoff = 2000; set({ state: "on", url: m[0] }); }
    };
    child.stdout.on("data", scan);
    child.stderr.on("data", scan);
    child.on("error", (e) => set({ state: "off", url: null, reason: e.message }));
    child.on("exit", () => {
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
