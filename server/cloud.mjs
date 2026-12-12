// Accounts and cloud rooms. Hosting any room needs a free account (a
// Transitions license key, same as Transitions Agent); cloud rooms need a paid
// plan on top. The host's CLI asks the relay for a cloud room with its
// license, then keeps it alive. Teammates join with the invite link and never
// need an account.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { spawn } from "node:child_process";
import { readPrefs, writePrefs } from "./helper.mjs";

export const DEFAULT_RELAY = "https://multiplayer.transitions.dev";
export const ACCOUNT_API = "https://api.transitions.dev";
// The browser half of sign-up: friends.dev hosts the page, the account API
// (shared with Transitions Agent) does the work.
export const SIGNUP_PAGE = "https://friends.dev/signup.html";
const LICENSE_RE = /^tra_[0-9a-f]{36}$/;
const RENEW_MS = 10 * 60 * 1000;
const VERIFY_TIMEOUT_MS = 4000;

export const relayUrl = (flag) => (flag || process.env.MULTIPLAYER_RELAY || DEFAULT_RELAY).replace(/\/$/, "");
export const isLicense = (k) => LICENSE_RE.test(String(k || "").trim());

// Same keys as Transitions Agent, so an existing Agent login just works.
export function findLicense(flag) {
  const fromAgent = () => {
    try { return JSON.parse(readFileSync(join(homedir(), ".transitions-agent.json"), "utf8")).license; } catch { return null; }
  };
  const candidates = [
    [flag, "--key"],
    [process.env.TRANSITIONS_LICENSE, "TRANSITIONS_LICENSE"],
    [process.env.TRANSITIONS_AGENT_LICENSE, "TRANSITIONS_AGENT_LICENSE"],
    [readPrefs().license, "~/.friends.dev.json"],
    [fromAgent(), "~/.transitions-agent.json"],
  ];
  for (const [k, source] of candidates) if (isLicense(k)) return { key: k.trim(), source };
  return null;
}

export function saveLicense(key) {
  writePrefs({ ...readPrefs(), license: key });
}

export function forgetLicense() {
  const p = readPrefs();
  delete p.license;
  writePrefs(p);
}

// Asks the relay whether a key belongs to a live account, on any plan. Only a
// definite "no" counts as invalid: offline, an older relay without this route
// or an outage all answer "unknown", so a local room still starts without
// internet. Resolves to { status: "valid" | "invalid" | "unknown", plan? }.
export async function verifyLicense({ relay, license }) {
  try {
    const res = await fetch(relay + "/v1/license", {
      method: "POST",
      headers: { authorization: `Bearer ${license}` },
      signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
    });
    if (res.status === 401) return { status: "invalid" };
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      return { status: "valid", plan: data.plan || "free" };
    }
  } catch {}
  return { status: "unknown" };
}

export class CloudError extends Error {
  constructor(code, detail, extra = {}) {
    super(detail || code);
    this.code = code;
    Object.assign(this, extra);
  }
}

async function call(relay, path, license, body) {
  let res;
  try {
    res = await fetch(relay + path, {
      method: "POST",
      headers: { authorization: `Bearer ${license}`, "content-type": "application/json" },
      body: JSON.stringify(body || {}),
    });
  } catch (err) {
    throw new CloudError("unreachable", `Couldn't reach the relay at ${relay} (${err.cause?.code || err.message}).`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new CloudError(data.error || `http_${res.status}`, data.detail, { status: res.status, upgrade: data.upgrade });
  return data;
}

// Create (or reuse this project's previous) cloud room. Returns
// { room, invite, expiresAt, reused, stopRenewing() }.
export async function openCloudRoom({ relay, license, project, onLost }) {
  const prefs = readPrefs();
  const previous = prefs.cloudRooms?.[project];
  const data = await call(relay, "/v1/rooms", license, { reuse: previous || undefined });
  writePrefs({ ...readPrefs(), cloudRooms: { ...(readPrefs().cloudRooms || {}), [project]: data.room } });

  const timer = setInterval(async () => {
    try {
      await call(relay, `/v1/rooms/${data.room}/renew`, license);
    } catch (err) {
      // The relay is unreachable for a moment: try again next tick. A real
      // refusal (license lapsed, room gone) is reported once.
      if (err.code !== "unreachable") { clearInterval(timer); onLost?.(err); }
    }
  }, RENEW_MS);
  timer.unref();
  return { ...data, stopRenewing: () => clearInterval(timer) };
}

function openBrowser(url) {
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  try { spawn(cmd, args, { stdio: "ignore", detached: true }).unref(); } catch {}
}

// Browser sign-up / sign-in through the Transitions account flow (the same
// one `npx transitions-agent` uses): the API starts a pending session, the
// human proves their email on friends.dev/signup.html, and this polls until
// the key is ready. Resolves to { license, plan } or null.
export async function browserLogin({
  api = process.env.TRANSITIONS_AGENT_API || ACCOUNT_API,
  page = process.env.MULTIPLAYER_SIGNUP_PAGE || SIGNUP_PAGE,
  log = console.log,
} = {}) {
  let start;
  try {
    const res = await fetch(api + "/agent/signup/start", { method: "POST" });
    if (!res.ok) throw new Error(`start failed (${res.status})`);
    start = await res.json();
  } catch (err) {
    log(`  Couldn't start sign-in: ${err.message}`);
    return null;
  }
  // The API's own URL points at the Transitions Agent page; send people to
  // the Friends.dev one with the same session code.
  const url = `${page}?code=${encodeURIComponent(start.code)}`;
  log(`  Opening your browser to sign in (code ${start.code}).`);
  log(`  If it doesn't open: ${url}`);
  openBrowser(url);
  const deadline = Date.now() + (start.expires_in || 900) * 1000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, (start.interval || 3) * 1000));
    let poll;
    try { poll = await fetch(api + "/agent/signup/poll?secret=" + encodeURIComponent(start.secret)); } catch { continue; }
    if (poll.status === 202) continue;
    const data = await poll.json().catch(() => ({}));
    if (data.status === "ready" && data.license) return { license: data.license, plan: data.plan || "free" };
    if (data.status === "expired") break;
  }
  log("  Sign-in timed out.");
  return null;
}
