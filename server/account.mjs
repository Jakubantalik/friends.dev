// Accounts. Hosting a room needs a free Friends.dev account (an fd_ key);
// teammates join with the invite link and never need one. This signs in
// through the browser, keeps the key in ~/.friends.dev.json, and asks the
// account service whether a key is still good.

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { readPrefs, writePrefs } from "./helper.mjs";
import { realHome } from "./agent-setup.mjs";

export const DEFAULT_RELAY = "https://relay.friends.dev";
export const ACCOUNT_API = "https://api.friends.dev";
const LICENSE_RE = /^fd_[0-9a-f]{40}$/;
const VERIFY_TIMEOUT_MS = 4000;

export const relayUrl = (flag) => (flag || process.env.FRIENDS_RELAY || DEFAULT_RELAY).replace(/\/$/, "");
export const apiUrl = () => (process.env.FRIENDS_API || ACCOUNT_API).replace(/\/$/, "");
export const isLicense = (k) => LICENSE_RE.test(String(k || "").trim());

// The key to host with: --key, then FRIENDS_KEY, then the saved login, then
// the one saved in the user's own home folder when HOME points elsewhere.
export function findLicense(flag) {
  const candidates = [
    [flag, "--key"],
    [process.env.FRIENDS_KEY, "FRIENDS_KEY"],
    [readPrefs().license, "~/.friends.dev.json"],
    [realHomeLicense(), REAL_PREFS_SOURCE],
  ];
  for (const [k, source] of candidates) if (isLicense(k)) return { key: k.trim(), source };
  return null;
}

// A coding agent may run Friends.dev with HOME pointed at a scratch folder
// (its sandbox can't write the real one). The person is still signed in on
// this machine: their key is in their own home folder, read here (never
// changed from such a run).
export const REAL_PREFS_SOURCE = "~/.friends.dev.json in your home folder";
function realHomeLicense() {
  const real = realHome();
  if (resolve(real) === resolve(homedir())) return null;
  try { return JSON.parse(readFileSync(join(real, ".friends.dev.json"), "utf8")).license; } catch { return null; }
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

// Asks the account service whether a key belongs to a live account. Only a
// definite "no" counts as invalid: offline, an older service without this
// route or an outage all answer "unknown", so a room still starts without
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

export function openBrowser(url) {
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  // No browser opener (SSH, a container, Linux without xdg-open): the link is
  // already printed, so a failed spawn must not crash the CLI.
  try { spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref(); } catch {}
}

// Browser sign-up / sign-in: the API starts a pending session, the person
// proves their email on friends.dev/signup.html, and this polls until the key
// is ready. Resolves to { license, plan } or null.
//
// The session is saved (pendingLogin) until its key arrives. A coding agent
// that runs this for its user often can't keep the command running until
// they've signed in, and may end its turn: the next run picks up the same
// session, and the key the API kept for it, so nobody signs in twice.
export async function browserLogin({ api = apiUrl(), log = console.log } = {}) {
  const forget = () => { const p = readPrefs(); if (p.pendingLogin) { delete p.pendingLogin; writePrefs(p); } };
  // "ready" (with the key), "pending", "expired", or null when unreachable.
  const poll = async (secret) => {
    let res;
    try { res = await fetch(api + "/signup/poll?secret=" + encodeURIComponent(secret)); } catch { return null; }
    if (res.status === 202) return { status: "pending" };
    const data = await res.json().catch(() => ({}));
    if (data.status === "ready" && data.license) return { status: "ready", license: data.license, plan: data.plan || "free" };
    return data.status === "expired" ? { status: "expired" } : null;
  };
  const done = (r) => { forget(); return { license: r.license, plan: r.plan }; };

  let start = null;
  const saved = readPrefs().pendingLogin;
  if (saved?.secret && saved.api === api) {
    const r = await poll(saved.secret);
    if (r?.status === "ready") {
      log(`  Picked up the sign-in from before (code ${saved.code}).`);
      return done(r);
    }
    if (r?.status === "pending" && saved.expires > Date.now() + 10000) start = saved;
    else if (r?.status === "expired") forget();
  }
  const resumed = Boolean(start);
  if (!start) {
    try {
      const res = await fetch(api + "/signup/start", { method: "POST" });
      if (!res.ok) throw new Error(`start failed (${res.status})`);
      const s = await res.json();
      start = { api, secret: s.secret, code: s.code, url: s.url, interval: s.interval || 3, expires: Date.now() + (s.expires_in || 900) * 1000 };
    } catch (err) {
      log(`  Couldn't start sign-in: ${err.message}`);
      return null;
    }
    writePrefs({ ...readPrefs(), pendingLogin: start });
  }
  // FRIENDS_SIGNUP_PAGE points a local API at a local copy of the site.
  const url = process.env.FRIENDS_SIGNUP_PAGE
    ? `${process.env.FRIENDS_SIGNUP_PAGE}?code=${encodeURIComponent(start.code)}`
    : start.url;
  log(resumed
    ? `  Still waiting for the sign-in started before (code ${start.code}). Sign in at: ${url}`
    : `  Opening your browser to sign in (code ${start.code}).`);
  if (!resumed) log(`  If it doesn't open: ${url}`);
  log("  Waiting for you to sign in. Keep this running: it carries on here once you're in.");
  // A coding agent reads this, not the person: it has to pass the link on,
  // and come back to it.
  if (!process.stdout.isTTY) log("  AI agent running this for your user: give them the link and the code now. If this command can't keep running until they've signed in, run the same command again once they have: it picks up their sign-in.");
  if (!resumed) openBrowser(url);
  while (Date.now() < start.expires) {
    await new Promise((r) => setTimeout(r, start.interval * 1000));
    const r = await poll(start.secret);
    if (r?.status === "ready") return done(r);
    if (r?.status === "expired") break;
  }
  forget();
  log("  Sign-in timed out.");
  return null;
}
