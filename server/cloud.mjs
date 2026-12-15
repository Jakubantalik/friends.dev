// Accounts and cloud rooms. Hosting any room needs a free Friends.dev
// account (an fd_ key); cloud rooms need Lite Cloud on top. The host's CLI asks the relay for a cloud room with its
// license, then keeps it alive. Teammates join with the invite link and never
// need an account.

import { spawn } from "node:child_process";
import { readPrefs, writePrefs } from "./helper.mjs";

export const DEFAULT_RELAY = "https://relay.friends.dev";
export const ACCOUNT_API = "https://api.friends.dev";
export const PRICING_PAGE = "https://friends.dev/pricing.html";
const LICENSE_RE = /^fd_[0-9a-f]{40}$/;
const RENEW_MS = 10 * 60 * 1000;
const VERIFY_TIMEOUT_MS = 4000;

export const relayUrl = (flag) => (flag || process.env.FRIENDS_RELAY || DEFAULT_RELAY).replace(/\/$/, "");
export const apiUrl = () => (process.env.FRIENDS_API || ACCOUNT_API).replace(/\/$/, "");
export const isLicense = (k) => LICENSE_RE.test(String(k || "").trim());

// The key to host with: --key, then FRIENDS_KEY, then the saved login.
export function findLicense(flag) {
  const candidates = [
    [flag, "--key"],
    [process.env.FRIENDS_KEY, "FRIENDS_KEY"],
    [readPrefs().license, "~/.friends.dev.json"],
  ];
  for (const [k, source] of candidates) if (isLicense(k)) return { key: k.trim(), source };
  return null;
}

// Returns null once saved, else the error code (see writePrefs).
export function saveLicense(key) {
  return writePrefs({ ...readPrefs(), license: key });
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
  if (!res.ok) throw new CloudError(data.error || `http_${res.status}`, data.detail, { status: res.status, upgrade: data.upgrade, data });
  return data;
}

// Create (or reuse this project's previous) cloud room. Returns
// { room, invite, expiresAt, reused, lifetimeDays, stopRenewing(), rename(name), setLifetime(days), remove() }.
// lifetimeDays: how long the room stays open after the host stops (the
// owner's pick of 1, 7 or 30, else the relay's default of 7).
export async function openCloudRoom({ relay, license, project, onLost }) {
  const prefs = readPrefs();
  const previous = prefs.cloudRooms?.[project];
  const data = await call(relay, "/v1/rooms", license, { reuse: previous || undefined });
  writePrefs({ ...readPrefs(), cloudRooms: { ...(readPrefs().cloudRooms || {}), [project]: data.room } });

  const room = {
    ...data,
    lifetimeDays: data.lifetimeDays ?? null, // null: an older relay that doesn't say
    stopRenewing: () => clearInterval(timer),
    // Only the license that owns the room can rename it.
    rename: (name) => call(relay, `/v1/rooms/${data.room}/name`, license, { name }),
    // Owner only, Lite Cloud only: 1, 7 or 30 days. Throws a CloudError
    // (invalid_lifetime, not_owner, upgrade_required, unreachable, …).
    async setLifetime(days) {
      const res = await call(relay, `/v1/rooms/${data.room}/lifetime`, license, { days });
      room.lifetimeDays = res.lifetimeDays;
      if (res.expiresAt) room.expiresAt = res.expiresAt;
      return res;
    },
    // Owner only: close the room and delete it on the relay, comments,
    // activity and preview included. Renewing stops first, so the room
    // isn't kept alive meanwhile. Throws a CloudError (not_owner,
    // not_found, unreachable, …).
    async remove() {
      clearInterval(timer);
      try {
        return await call(relay, `/v1/rooms/${data.room}/delete`, license);
      } catch (err) {
        // Still there (the relay said no, or couldn't be reached): keep it open.
        timer = startRenewing();
        timer.unref();
        throw err;
      }
    },
  };
  const startRenewing = () => setInterval(async () => {
    try {
      const res = await call(relay, `/v1/rooms/${data.room}/renew`, license);
      // Picked from another machine? Follow the relay.
      if (res.lifetimeDays != null) room.lifetimeDays = res.lifetimeDays;
      if (res.expiresAt) room.expiresAt = res.expiresAt;
    } catch (err) {
      // The relay is unreachable for a moment: try again next tick. A real
      // refusal (license lapsed, room gone) is reported once.
      if (err.code !== "unreachable") { clearInterval(timer); onLost?.(err); }
    }
  }, RENEW_MS);
  let timer = startRenewing();
  timer.unref();
  return room;
}

// Close a cloud room now (the owner's account only, any plan). Teammates are
// disconnected; the comments stay, and the next --cloud start reopens it with
// the same link. Resolves to { closed, wasOpen } or throws a CloudError
// (not_owner, not_found, invalid_license, unreachable, …).
export function closeCloudRoom({ relay, license, room }) {
  return call(relay, `/v1/rooms/${room}/close`, license);
}

function openBrowser(url) {
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  // No browser opener (SSH, a container, Linux without xdg-open): the link is
  // already printed, so a failed spawn must not crash the CLI.
  try { spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref(); } catch {}
}

// Browser sign-up / sign-in: the API starts a pending session, the person
// proves their email on friends.dev/signup.html, and this polls until the key
// is ready. Resolves to { license, plan } or null.
export async function browserLogin({ api = apiUrl(), log = console.log } = {}) {
  let start;
  try {
    const res = await fetch(api + "/signup/start", { method: "POST" });
    if (!res.ok) throw new Error(`start failed (${res.status})`);
    start = await res.json();
  } catch (err) {
    log(`  Couldn't start sign-in: ${err.message}`);
    return null;
  }
  // FRIENDS_SIGNUP_PAGE points a local API at a local copy of the site.
  const url = process.env.FRIENDS_SIGNUP_PAGE
    ? `${process.env.FRIENDS_SIGNUP_PAGE}?code=${encodeURIComponent(start.code)}`
    : start.url;
  log(`  Opening your browser to sign in (code ${start.code}).`);
  log(`  If it doesn't open: ${url}`);
  log("  Waiting for you to sign in. Keep this running: the room starts here once you're in.");
  openBrowser(url);
  const deadline = Date.now() + (start.expires_in || 900) * 1000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, (start.interval || 3) * 1000));
    let poll;
    try { poll = await fetch(api + "/signup/poll?secret=" + encodeURIComponent(start.secret)); } catch { continue; }
    if (poll.status === 202) continue;
    const data = await poll.json().catch(() => ({}));
    if (data.status === "ready" && data.license) return { license: data.license, plan: data.plan || "free" };
    if (data.status === "expired") break;
  }
  log("  Sign-in timed out.");
  return null;
}

// Billing pages for the signed-in key: Stripe Checkout for Lite Cloud, or the
// Customer Portal to change or cancel it. Resolves to { url } or throws a
// CloudError (already_pro, no_billing_customer, invalid_license, …).
async function billingPage(path, license, body) {
  let res;
  try {
    res = await fetch(apiUrl() + path, {
      method: "POST",
      headers: { authorization: `Bearer ${license}`, "content-type": "application/json" },
      body: JSON.stringify(body || {}),
    });
  } catch (err) {
    throw new CloudError("unreachable", `Couldn't reach ${apiUrl()} (${err.cause?.code || err.message}).`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.url) throw new CloudError(data.error || `http_${res.status}`, data.detail);
  return data;
}

export async function openCheckout({ license, plan = "monthly" }) {
  const { url } = await billingPage("/checkout", license, { plan });
  openBrowser(url);
  return url;
}

export async function openPortal({ license }) {
  const { url } = await billingPage("/portal", license);
  openBrowser(url);
  return url;
}
