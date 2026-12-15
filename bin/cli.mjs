#!/usr/bin/env node
// friends.dev — live cursors for people and their coding agents
// on your running localhost app.
//
//   npx friends.dev                 start a room in this project
//   npx friends.dev join <invite>   join a teammate's room
//   npx friends.dev stop            remove the injected <script> tag
//   npx friends.dev mcp             MCP server for your agent

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, relative, basename, dirname, sep } from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { userInfo } from "node:os";
import { createInterface } from "node:readline/promises";
import { startHelper, readPrefs, writePrefs, prefsWriteError } from "../server/helper.mjs";
import { newRoomId } from "../server/room.mjs";
import { runMcp } from "../server/mcp.mjs";
import { hostAgent } from "../server/agents.mjs";
import { agentStatus, syncAgents, disconnectAgents } from "../server/agent-setup.mjs";
import { newRoomKey } from "../server/sync.mjs";
import { openBackups, backupLabel } from "../server/backups.mjs";
import { findLicense, saveLicense, forgetLicense, isLicense, openCloudRoom, closeCloudRoom, relayUrl, browserLogin, verifyLicense, openCheckout, openPortal, PRICING_PAGE } from "../server/cloud.mjs";
import { findTarget, injectOverlay, removeOverlay, injectedFiles, manualSteps } from "./inject.mjs";

const CWD = process.cwd();

const c = {
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
  blue: (s) => `\x1b[38;5;33m${s}\x1b[0m`,
  pink: (s) => `\x1b[38;5;205m${s}\x1b[0m`,
  green: (s) => `\x1b[38;5;35m${s}\x1b[0m`,
};
const log = (s = "") => process.stdout.write(s + "\n");

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (["--port", "--page", "--name", "--agent", "--helper", "--key", "--relay", "--app", "--password", "--as"].includes(a)) args[a.slice(2)] = argv[++i];
    else if (a === "-h") args.help = true;
    else if (a.startsWith("--no-")) args[a.slice(5)] = false;
    else if (a.startsWith("--")) args[a.slice(2)] = true;
    else args._.push(a);
  }
  return args;
}

function gitName() {
  try {
    return execFileSync("git", ["config", "user.name"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split(/\s+/)[0];
  } catch {
    try { return userInfo().username; } catch { return "You"; }
  }
}

function help() {
  log(`
  ${c.bold("friends.dev")} ${c.dim("— live cursors for people + their coding agents")}

  ${c.bold("npx friends.dev")}              start a room; teammates join from anywhere through a Cloudflare tunnel (free account)
  ${c.bold("npx friends.dev --cloud")}      start a cloud room: same link every time, stays open 7 days after you stop, or 1 or 30 (Lite Cloud)
  ${c.bold("npx friends.dev close")}        close this project's cloud room now; comments are kept for the next start
  ${c.bold("npx friends.dev join")} <invite> join a teammate's room (local or cloud, always free, no account);
                               when the host allows editing, run it in an empty folder to get the code
                               (your clone of their repo, or a copy) and edit it with your agent
  ${c.bold("npx friends.dev login")} [key]  sign up or sign in; the first room you start does this for you
  ${c.bold("npx friends.dev logout")}       forget the saved key on this machine
  ${c.bold("npx friends.dev upgrade")}      get Lite Cloud for cloud rooms (--yearly for the yearly plan)
  ${c.bold("npx friends.dev billing")}      change or cancel your plan, update your card, get invoices
  ${c.bold("npx friends.dev restore")} [file] [n] list the versions live sync replaced in this project, or get one back
  ${c.bold("npx friends.dev stop")}         remove the injected <script> tag
  ${c.bold("npx friends.dev agent")} [on|off] connect your coding agents (Claude Code, Codex, Cursor, Grok Build)
                               so they point at what they're changing; the first room you start asks once
  ${c.bold("npx friends.dev mcp")}          MCP server for your agent (your agent starts it)

  ${c.dim("options")}
    --page <file>   file to add the overlay to (default: found for Next.js, Remix, React Router,
                    SvelteKit and Astro, else index.html; set it for monorepos)
    --port <n>      local helper port (default 7340)
    --name <name>   your display name (default: git user.name)
    --as <id>       join as the person with this id in the room (a browser tab's), so you and your agent are one person
    --no-sync       start with live sync off (on by default: code changes are shared with the room as they happen)
    --bots          add two simulated teammates to try it alone
    --new           start a fresh room (new invite link)
    --key <fd_…>    key for hosting (default: FRIENDS_KEY, then the saved login)
    --relay <url>   cloud relay (default: https://relay.friends.dev)
    --no-inject     don't touch any file; add the <script> tag yourself
    --no-tunnel     no Cloudflare tunnel: teammates must be on your network
    --app <port|url>  the app to share through the invite link (default: the page your overlay runs on)
    --no-share      don't share your app: the invite link only opens the room
    --no-preview    cloud rooms: don't keep a preview of your app for teammates while you're away
                    (on by default for Vite apps and static sites; encrypted with the room key)
    --edit          people with the link can also edit: joining from an empty folder gets them a
                    copy of your code (or your repo's, cloned with their own git access), and
                    their agent's edits land in your files (default: comment only; switch any
                    time in the dock: Sharing settings)
    --view-only     people with the link see your app and everyone's cursors, but can't comment
                    or change code
    --password <pw> people need this password to open your app or join the room; joiners add
                    --password <pw> to the join command
    --no-agent-setup  don't offer to connect your coding agents
`);
}

// ── account (free, needed to host) ───────────────────────────────────────────
const PREFS_SOURCE = "~/.friends.dev.json";

// Said instead of a sign-in whose key couldn't be kept (see prefsWriteError):
// checked before the browser opens, so nobody signs in for a key that's lost.
function cantSaveNote(code, then) {
  log(`  ${c.bold("Your sign-in can't be saved here:")} ${PREFS_SOURCE} isn't writable ${c.dim(`(${code})`)}.`);
  log(c.dim(`  Coding agents often run commands in a sandbox that blocks it. ${then}`));
  log(`  Run this again with write access to ${PREFS_SOURCE} and ~/.friends.dev/ ${c.dim("(agents: ask for it)")}, and you sign in once.`);
  log(c.dim("  Or sign in from your own terminal: npx friends.dev login"));
}

// Hosting a room, local or cloud, needs a free account. The first time, this
// opens the browser to sign up, waits for the key and saves it, then the room
// starts as usual. Joining never comes through here.
async function ensureAccount(args) {
  const lic = findLicense(args.key);
  if (lic) {
    const check = await verifyLicense({ relay: relayUrl(args.relay), license: lic.key });
    if (check.status !== "invalid") return lic;
    log(`\n  ${c.bold("That license key isn't valid anymore")} ${c.dim(`(from ${lic.source}).`)}`);
    // A key from --key or the environment wins over a saved one, so signing
    // in again wouldn't help: say where to fix it instead.
    if (lic.source !== PREFS_SOURCE) {
      log(c.dim(`  Fix or remove ${lic.source === "--key" ? "the --key value" : lic.source}, then run this again.\n`));
      process.exit(1);
    }
    forgetLicense();
  }

  log("");
  log(`  ${c.bold("Hosting a room needs a free Friends.dev account.")}`);
  log(c.dim("  Once per machine: signed in on friends.dev, it's one click. Joining a teammate's room never needs one."));
  const cantSave = prefsWriteError();
  if (cantSave) {
    cantSaveNote(cantSave, "Stopped before sign-in, so you don't sign in twice.");
    log("");
    process.exit(1);
  }
  const res = await browserLogin({ log });
  if (!res) {
    log(c.dim("  No room started. Run this again, or sign in first: npx friends.dev login\n"));
    process.exit(1);
  }
  const notSaved = saveLicense(res.license);
  if (notSaved) log(`  ${c.green("✓")} Signed in, for this run only: the key couldn't be saved to ${PREFS_SOURCE} ${c.dim(`(${notSaved})`)}.`);
  else log(`  ${c.green("✓")} Signed in. Key saved to ${PREFS_SOURCE}`);
  return { key: res.license, source: PREFS_SOURCE };
}

// ── cloud rooms (paid) ───────────────────────────────────────────────────────
function upsell(detail, url) {
  log("");
  log(`  ${c.bold("Cloud rooms are a paid feature")}`);
  log(`  ${detail || "They're part of Friends.dev Lite Cloud."}`);
  log(`  Upgrade: ${c.bold("npx friends.dev upgrade")}  ${c.dim(`or ${url || PRICING_PAGE}`)}`);
  log(c.dim("  Local rooms stay free and work from anywhere through a tunnel: run without --cloud."));
  log("");
}

// The account already has its plan's cloud rooms open. Name them by their
// project folders (this machine knows which room is whose) so one can be closed.
function roomLimit(err) {
  const open = err.data?.open || [];
  const folders = Object.entries(readPrefs().cloudRooms || {});
  log("");
  log(`  ${c.bold(`You have ${err.data?.max || open.length} cloud rooms open, the most your plan allows.`)}`);
  for (const room of open) {
    const folder = folders.find(([, r]) => r === room)?.[0];
    log(`    ${folder ? relative(CWD, folder) || "." : c.dim("another machine")}  ${c.dim(room)}`);
  }
  log(`  Close one first: ${c.bold("npx friends.dev close")} in its folder. Or run without --cloud for a free local room.`);
  log("");
}

async function openCloud(args, lic) {
  const relay = relayUrl(args.relay);
  try {
    const room = await openCloudRoom({
      relay,
      license: lic.key,
      project: CWD,
      onLost: (err) => {
        if (err.code === "upgrade_required") upsell(err.message, err.upgrade);
        else if (err.code === "closed") {
          log(`\n  ${c.bold("The cloud room was closed")} (by ${c.bold("npx friends.dev close")} or because Lite Cloud ended).`);
          log(c.dim("  Teammates are disconnected. Comments are kept: start it again with npx friends.dev --cloud"));
        } else log(`\n  ${c.bold("Cloud room stopped renewing:")} ${err.message}`);
      },
    });
    return room;
  } catch (err) {
    if (err.code === "upgrade_required") upsell(err.message, err.upgrade);
    else if (err.code === "room_limit") roomLimit(err);
    else if (err.code === "invalid_license" || err.code === "missing_license") {
      log(`\n  That license key isn't valid (from ${lic.source}). Sign in again: npx friends.dev login\n`);
    } else {
      log(`\n  ${err.message}`);
      log(c.dim("  Run without --cloud for a free local room.\n"));
    }
    process.exit(1);
  }
}

// "7 days" from the room's lifetime (the owner's pick, else the relay's
// default); from the expiry for an older relay that doesn't say.
function lifetimeText(room) {
  const days = room.lifetimeDays;
  if (days >= 1) return `${Math.round(days)} day${Math.round(days) === 1 ? "" : "s"}`;
  const hours = Math.max(1, Math.round((room.expiresAt - Date.now()) / 3600_000));
  return hours >= 48 ? `${Math.round(hours / 24)} days` : `${hours}h`;
}

async function login(args) {
  const given = args._[1] || args.key;
  if (given) {
    if (!isLicense(given)) {
      log(`\n  That doesn't look like a Friends.dev key (they start with fd_).\n`);
      process.exit(1);
    }
    const check = await verifyLicense({ relay: relayUrl(args.relay), license: given.trim() });
    if (check.status === "invalid") {
      log(`\n  That key doesn't belong to an account. Sign up instead: ${c.bold("npx friends.dev login")}\n`);
      process.exit(1);
    }
    const notSaved = saveLicense(given.trim());
    if (notSaved) {
      log("");
      cantSaveNote(notSaved, "Nothing was saved.");
      log("");
      process.exit(1);
    }
    log(`\n  ${c.green("✓")} Saved. Start a room with: ${c.bold("npx friends.dev")}\n`);
    return;
  }
  const existing = findLicense();
  if (existing && !args.force) {
    log(`\n  Already signed in (key from ${existing.source}). Use --force to sign in again.\n`);
    return;
  }
  log("");
  // Signing in only to lose the key would waste it: stop first.
  const cantSave = prefsWriteError();
  if (cantSave) {
    cantSaveNote(cantSave, "Stopped before sign-in, so you don't sign in twice.");
    log("");
    process.exit(1);
  }
  const res = await browserLogin({ log });
  if (!res) process.exit(1);
  const notSaved = saveLicense(res.license);
  if (notSaved) {
    log(`  The key couldn't be saved to ${PREFS_SOURCE} (${notSaved}). Run this again where it can be written.\n`);
    process.exit(1);
  }
  log(`  ${c.green("✓")} Signed in. Key saved to ${PREFS_SOURCE}`);
  log(`  Start a room: ${c.bold("npx friends.dev")}`);
  if (res.plan === "free") log(c.dim("  Your plan is Free: cloud rooms (--cloud) need Lite Cloud (npx friends.dev upgrade)."));
  else log(`  Or a cloud room: ${c.bold("npx friends.dev --cloud")}`);
  log("");
}

// ── billing ──────────────────────────────────────────────────────────────────
// Both open a Stripe page for the account the saved key belongs to.
// Close this project's cloud room now. Comments stay for the next start.
async function closeRoom(args) {
  const room = readPrefs().cloudRooms?.[CWD];
  if (!room) {
    log(`\n  This project has no cloud room. Start one with: ${c.bold("npx friends.dev --cloud")}\n`);
    return;
  }
  const lic = findLicense(args.key);
  if (!lic) {
    log(`\n  Sign in first, with the account that started the room: ${c.bold("npx friends.dev login")}\n`);
    process.exit(1);
  }
  try {
    const res = await closeCloudRoom({ relay: relayUrl(args.relay), license: lic.key, room });
    log("");
    log(res.wasOpen ? `  ${c.green("✓")} Closed the cloud room ${c.dim(room)}. Everyone in it was disconnected.` : `  The cloud room ${c.dim(room)} was already closed.`);
    log(c.dim("  Its comments are kept. npx friends.dev --cloud opens it again, with the same link."));
    log(c.dim("  If a room is still running in another terminal, stop it there too.\n"));
  } catch (err) {
    if (err.code === "not_owner") log(`\n  This room belongs to another account. Sign in with the account that started it: npx friends.dev login --force\n`);
    else if (err.code === "not_found") log(`\n  The relay doesn't know this room (${room}). Nothing to close.\n`);
    else if (err.code === "invalid_license" || err.code === "missing_license") log(`\n  That key isn't valid (from ${lic.source}). Sign in again: npx friends.dev login\n`);
    else log(`\n  ${err.message}\n`);
    process.exit(1);
  }
}

// ── restore: get back a version live sync replaced ──────────────────────────
// Live sync saves each version of your files it replaces (a teammate's change,
// a merge, a conflict answer) on this machine, under ~/.friends.dev/sync.
function ago(at) {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

function restoreCmd(args) {
  const store = openBackups(CWD);
  const all = store.list();
  const files = Object.keys(all).filter((f) => all[f].length);
  const [, want, nth] = args._;
  if (!want) {
    if (!files.length) {
      log("\n  Live sync hasn't replaced any of your files in this project, so there's nothing to restore.");
      log(c.dim("  Your last commit is always there too: git restore <file>\n"));
      return;
    }
    log("\n  Versions live sync replaced in this project, newest first:\n");
    for (const f of files.slice(0, 30)) {
      log(`  ${c.bold(f)}`);
      all[f].forEach((b, i) => log(`    ${String(i + 1).padStart(2)}  ${ago(b.at).padEnd(11)} ${backupLabel(b)}${b.first ? c.dim("  (as it was before live sync first changed it)") : ""}`));
    }
    if (files.length > 30) log(c.dim(`\n  …and ${files.length - 30} more files.`));
    log(`\n  Get one back: ${c.bold("npx friends.dev restore <file> [number]")} ${c.dim("(1 is the newest)")}`);
    log(c.dim("  Your last commit is always there too: git restore <file>\n"));
    return;
  }
  // The path as given (from this folder), else a unique file name.
  const asPath = relative(CWD, resolve(CWD, want)).split(sep).join("/");
  const byName = files.filter((f) => basename(f) === basename(want));
  const file = all[asPath]?.length ? asPath : byName.length === 1 ? byName[0] : null;
  if (!file) {
    if (byName.length > 1) log(`\n  More than one file is called ${basename(want)}. Give its path: ${byName.join(", ")}\n`);
    else log(`\n  Live sync hasn't replaced ${want}. See what it has: ${c.bold("npx friends.dev restore")}\n`);
    process.exit(1);
  }
  const n = nth === undefined ? 1 : Number(nth);
  const b = all[file][n - 1];
  if (!Number.isInteger(n) || !b) {
    log(`\n  ${file} has ${all[file].length} saved version${all[file].length > 1 ? "s" : ""}: pick a number from 1 to ${all[file].length}.\n`);
    process.exit(1);
  }
  const content = store.read(b);
  if (content == null) {
    log(`\n  That saved version of ${file} is missing from ~/.friends.dev/sync. Try another number.\n`);
    process.exit(1);
  }
  const path = resolve(CWD, file);
  if (!path.startsWith(CWD + sep)) process.exit(1);
  let current = null;
  try { current = readFileSync(path, "utf8"); } catch {}
  if (current === content) {
    log(`\n  ${file} already matches that version.\n`);
    return;
  }
  // Save what's there now first, so this can be undone the same way.
  if (current != null) store.save(file, current, { kind: "restore" });
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  log("");
  log(`  ${c.green("✓")} Restored ${c.bold(file)} to the version from ${ago(b.at)} (${backupLabel(b)}).`);
  if (current != null) log(c.dim(`  The version it replaced is saved too. Undo: npx friends.dev restore ${file}`));
  log(c.dim("  If a room is running with live sync on, your teammates get this version too.\n"));
}

// ── coding agents: connected once per machine (MCP) ─────────────────────────
const listText = (xs) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

async function askYesNo(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  rl.on("SIGINT", () => { rl.close(); process.stdout.write("\n"); process.exit(130); });
  const answer = (await rl.question(question)).trim().toLowerCase();
  rl.close();
  return answer === "" || answer === "y" || answer === "yes";
}

function printAgentResults(results) {
  for (const r of results) {
    if (r.removedByUser) log(c.dim(`  ${r.label}: you took Friends.dev out of it, so it stays out. To add it back: npx friends.dev agent on`));
    else if (!r.ok) {
      log(`  Couldn't connect ${r.label}: ${r.error}.`);
      log(c.dim(`  To do it yourself, ${r.manual.split("\n").join("\n    ")}`));
    } else if (r.changed) log(`  ${c.green("✓")} ${r.added ? "Connected" : "Updated"} ${r.label}`);
  }
  if (results.some((r) => r.added)) log(c.dim("  Agents already open pick it up when restarted."));
}

// The first room on this machine asks once whether to connect the coding
// agents found here, so they can point at what they're changing. Later
// starts keep them pinned to this CLI, quietly. Returns what the live banner
// says about them.
async function agentsOnStart(args) {
  if (args["agent-setup"] === false) return { state: "skipped" };
  let found;
  try { found = agentStatus(); } catch { found = []; }
  if (!found.length) return { state: "none" };
  const setup = readPrefs().agentSetup || {};
  if (setup.answer === "no") return { state: "declined" };
  const first = setup.answer !== "yes";
  if (first) {
    // No terminal to ask in (CI, piped): change nothing, point at the command.
    if (!process.stdin.isTTY || !process.stdout.isTTY) return { state: "ask" };
    const many = found.length > 1;
    log("");
    log(`  ${c.bold(`Connect ${listText(found.map((a) => a.label))} to Friends.dev?`)} ${c.dim("Once, for every project.")}`);
    log(c.dim(`  ${many ? "They" : "It"} can then point at what ${many ? "they're" : "it's"} changing and read the room's comments.`));
    log(c.dim("  Undo any time: npx friends.dev agent off"));
    if (!(await askYesNo("  Connect? [Y/n] "))) {
      writePrefs({ ...readPrefs(), agentSetup: { answer: "no" } });
      log(c.dim("  Not connected. To connect later: npx friends.dev agent on"));
      return { state: "declined" };
    }
  }
  const { results, setup: next } = syncAgents(setup);
  writePrefs({ ...readPrefs(), agentSetup: next });
  printAgentResults(first ? results : results.filter((r) => !r.ok || r.added || r.removedByUser));
  const labels = results.filter((r) => r.ok && !r.removedByUser).map((r) => r.label);
  return labels.length ? { state: "connected", labels } : { state: "failed" };
}

function agentsBanner(agents) {
  if (agents.state === "skipped" || agents.state === "failed") return;
  log("");
  if (agents.state === "connected") {
    log(`  ${c.bold("Agents connected:")} ${listText(agents.labels)} ${c.dim("— they can point at what they're changing. Undo: npx friends.dev agent off")}`);
  } else if (agents.state === "declined") {
    log(c.dim("  Agents not connected. To let them point at what they're changing: npx friends.dev agent on"));
  } else if (agents.state === "ask") {
    log(`  ${c.bold("Let your agent point at what it's changing")} ${c.dim("(optional, once):")} npx friends.dev agent on`);
  } else {
    log(c.dim("  No coding agent found on this machine (Claude Code, Codex, Cursor, Grok Build). Once one is installed: npx friends.dev agent on"));
  }
}

// npx friends.dev agent [status|on|off]
function agentCmd(args) {
  const sub = args._[1] || "status";
  log("");
  if (sub === "on") {
    const { results, setup } = syncAgents(readPrefs().agentSetup, { fresh: true });
    writePrefs({ ...readPrefs(), agentSetup: setup });
    if (!results.length) log("  No coding agent found on this machine (Claude Code, Codex, Cursor, Grok Build).");
    for (const r of results) if (r.ok && !r.changed) log(`  ${c.green("✓")} ${r.label} was already connected`);
    printAgentResults(results);
  } else if (sub === "off") {
    const results = disconnectAgents();
    writePrefs({ ...readPrefs(), agentSetup: { answer: "no" } });
    if (!results.length) log("  No coding agent found on this machine (Claude Code, Codex, Cursor, Grok Build).");
    for (const r of results) {
      if (r.removed) log(`  ${c.green("✓")} Took Friends.dev out of ${r.label}`);
      else if (r.error) log(`  ${r.label}: ${r.error}`);
      else log(c.dim(`  ${r.label}: wasn't connected`));
    }
    log(c.dim("  Friends.dev won't ask again. To connect later: npx friends.dev agent on"));
  } else if (sub === "status") {
    const found = agentStatus();
    if (!found.length) log("  No coding agent found on this machine (Claude Code, Codex, Cursor, Grok Build).");
    const words = {
      connected: "connected",
      outdated: "connected to another copy of Friends.dev; npx friends.dev agent on moves it to this one",
      off: "not connected",
      foreign: 'has another server named "friends", left alone',
      unreadable: "its settings couldn't be read",
    };
    for (const a of found) log(`  ${a.state === "connected" ? c.green("●") : c.dim("○")} ${c.bold(a.label)}  ${words[a.state]}${a.error ? c.dim(` (${a.error})`) : ""}`);
    const on = found.find((a) => a.state === "connected");
    if (on) log(c.dim(`\n  It runs: ${on.command}`));
    log(c.dim("\n  npx friends.dev agent on    connect them   ·   npx friends.dev agent off    take it out"));
  } else {
    log(`  Unknown: npx friends.dev agent ${sub}. Use status, on or off.\n`);
    process.exit(1);
  }
  log("");
}

async function billing(args, which) {
  const lic = findLicense(args.key) || (await ensureAccount(args));
  try {
    log("");
    const url = which === "upgrade"
      ? await openCheckout({ license: lic.key, plan: args.yearly ? "yearly" : "monthly" })
      : await openPortal({ license: lic.key });
    log(`  Opening ${which === "upgrade" ? "checkout" : "your billing page"} in your browser.`);
    log(c.dim(`  If it doesn't open: ${url}`));
    if (which === "upgrade") log(c.dim("  Once it's paid, cloud rooms work right away: npx friends.dev --cloud"));
    log("");
  } catch (err) {
    if (err.code === "already_pro") log(`  You're already on Lite Cloud. To change or cancel it: ${c.bold("npx friends.dev billing")}\n`);
    else if (err.code === "no_billing_customer") log(`  This account has no plan to manage yet. Get Lite Cloud: ${c.bold("npx friends.dev upgrade")}\n`);
    else if (err.code === "invalid_license") log(`  That key isn't valid (from ${lic.source}). Sign in again: npx friends.dev login\n`);
    else log(`  ${err.message}\n`);
    process.exit(1);
  }
}

async function run(args, { joining }) {
  const prefs = readPrefs();
  const rooms = prefs.rooms || {};
  let roomId;
  let remote = null;

  let cloud = null;
  let roomKey = null;
  // Hosting needs a free account; joining never does.
  const account = joining ? null : await ensureAccount(args);
  if (args.cloud && !joining) {
    cloud = await openCloud(args, account);
    roomId = cloud.room;
    const u = new URL(cloud.invite);
    remote = { protocol: u.protocol, host: u.host };
  } else if (joining) {
    const raw = args._[1];
    if (!raw) {
      log(`\n  Paste the invite link your teammate sent:\n  ${c.bold("npx friends.dev join http://192.168.1.20:7340/r/coral-1a2b3c4d5e")}\n`);
      process.exit(1);
    }
    let u;
    try { u = new URL(/^https?:\/\//.test(raw) ? raw : `http://${raw}`); } catch { u = null; }
    const m = u && u.pathname.match(/\/r\/([a-z0-9-]{4,40})/);
    if (!m) {
      log(`\n  That doesn't look like an invite link: ${raw}\n`);
      process.exit(1);
    }
    roomId = m[1];
    remote = { protocol: u.protocol, host: u.host };
    const k = (u.hash.match(/k=([A-Za-z0-9_-]{43})/) || [])[1];
    roomKey = k || null;
  } else {
    roomId = (!args.new && rooms[CWD]) || newRoomId();
    writePrefs({ ...prefs, rooms: { ...rooms, [CWD]: roomId } });
  }
  // Host: one key per room, kept so the invite link stays the same.
  if (!joining) {
    const keys = readPrefs().roomKeys || {};
    roomKey = keys[roomId] || newRoomKey();
    writePrefs({ ...readPrefs(), roomKeys: { ...keys, [roomId]: roomKey } });
  }

  const name = args.name || prefs.me?.name || gitName();
  // The room's name: the project folder until the host renames it in the dock.
  const projectName = basename(CWD) || "My project";
  const roomName = joining ? "" : readPrefs().roomNames?.[roomId] || projectName;
  // A cloud room keeps its name on the relay; tell it the current one.
  if (cloud) await cloud.rename(roomName).catch(() => {});
  const agents = await agentsOnStart(args);
  // Joining from an empty folder when the host's repo is one you have (or
  // just cloned into a subfolder project): carry on from that folder. This
  // run hands over to a new one there, in the same terminal.
  let moving = null;
  let page = null;
  let started = null;
  const moveTo = async (dir, env) => {
    if (moving) return;
    moving = dir;
    while (!started) await new Promise((r) => setTimeout(r, 100));
    const helper = started;
    if (page && removeOverlay(page)) log(c.dim(`  Removed the overlay from ${relative(CWD, page)}`));
    await helper.stop();
    log("");
    const child = spawn(process.execPath, process.argv.slice(1), { cwd: dir, stdio: "inherit", env: { ...process.env, ...env } });
    child.on("exit", (code, signal) => process.exit(code ?? (signal ? 130 : 0)));
    child.on("error", (err) => { log(`  Couldn't continue in ${dir}: ${err.message}. Run the same command there.`); process.exit(1); });
  };
  const copySince = joining && /^[0-9a-f]{40}$/.test(process.env.FRIENDS_COPY_SINCE || "") ? process.env.FRIENDS_COPY_SINCE : null;
  delete process.env.FRIENDS_COPY_SINCE;
  // Joining through the relay is a cloud room; any other https address is a
  // teammate's tunnel.
  const cloudJoin = Boolean(joining && remote && remote.host === new URL(relayUrl(args.relay)).host);
  let roomRemoved = false;
  const helper = await startHelper({
    root: CWD,
    // The host removed the room from the dock's ⋮ menu: the helper deleted
    // it and its comments, and Friends.dev stops here.
    onRemoved: () => { roomRemoved = true; shutdown(); },
    onMove: joining ? (dir, env) => { moveTo(dir, env); } : null,
    copySince,
    // --as <id>: be the person with that id in the room (a browser tab), so
    // you and your agent are one row in the room.
    asUser: joining && /^[a-z0-9-]{4,40}$/.test(args.as || "") ? args.as : null,
    port: Number(args.port) || 7340,
    hosting: !joining && !cloud,
    host: !joining,
    roomName,
    defaultRoomName: projectName,
    cloudRoom: cloud,
    // The owner's key: the host's helper shows it to the relay, so joiners
    // can see the host is online.
    license: cloud ? account?.key : null,
    // A cloud room keeps a preview of your app for teammates (--no-preview: off).
    preview: args.preview !== false,
    roomId,
    remote,
    // Joining through the relay is a cloud room; any other https address is
    // a teammate's tunnel.
    cloud: Boolean(cloud) || cloudJoin,
    tunnel: !joining && !cloud && args.tunnel !== false,
    name,
    key: roomKey,
    sync: args.sync !== false,
    // Share your running app with everyone who opens the invite link
    // (through the tunnel); --app pins which one, --no-share turns it off.
    app: args.app,
    share: args.share !== false,
    // Sharing settings (host; also in the dock). Comment only by default:
    // your code stays here. --edit lets people with the link get a copy and
    // edit; --view-only lets them watch and nothing else; --password <pw>
    // protects the link. Joiners pass the room's password the same way.
    // (--comment-only still works: the old way to ask for the default.)
    access: args["view-only"] ? "view" : args["comment-only"] ? "comment" : args.edit ? "edit" : null,
    password: typeof args.password === "string" ? args.password : null,
    bots: Boolean(args.bots),
    log: (s) => log(c.dim(s)),
  });
  started = helper;

  // Next.js, Remix, React Router, SvelteKit, Astro or a plain index.html
  // (bin/inject.mjs); taken out again when you stop.
  const target = findTarget(CWD, args.page);
  if (args.inject !== false && target.file) {
    helper.watcher.suppress(relative(CWD, target.file));
    if (injectOverlay(target.file, helper.port)) page = target.file;
  }
  // Wait for the tunnel's address (a few seconds) so the printed invite works
  // from anywhere.
  if (!joining && !cloud && args.tunnel !== false) {
    log(c.dim("\n  Opening a Cloudflare tunnel so teammates can join from anywhere…"));
    await Promise.race([helper.tunnelReady, new Promise((r) => setTimeout(r, 25000))]);
  }
  log("");
  const where = helper.config().cloud ? "cloud room" : helper.reach() === "anywhere" && !joining ? "local room, open through a tunnel" : "local room";
  const shownName = joining ? helper.roomName : roomName;
  log(`  ${c.pink("●")} ${c.bold("Friends.dev is live")}  ${shownName ? c.bold(shownName) + "  " : ""}${c.dim(`${joining ? "joined " : ""}${where} ${roomId}`)}`);
  // Joined a teammate's tunnel: their app, live, is one link away. Agents
  // and people should open that, not this helper's status page.
  if (joining && helper.hostApp) {
    log("");
    log(`  ${c.bold("See the app")} ${c.dim(cloudJoin
      ? "— a preview of the host's app from their last session, with everyone's cursors and comments. Open it in a browser:"
      : "— the host's app, live, with everyone's cursors and comments. Open it in a browser:")}`);
    log(`    ${c.blue(helper.hostApp)}`);
  }
  if (cloud) log(c.dim(`    Works from anywhere. Stays open ${lifetimeText(cloud)} after you stop, for teammates still in it. Close it sooner: npx friends.dev close`));
  log("");
  if (page) {
    const fw = target.framework ? c.dim(` (${target.framework}, dev only)`) : "";
    // Joined a teammate's shared app: theirs is the one to look at (the link
    // above); the overlay in this copy is only for running it yourself.
    if (joining && helper.hostApp) log(c.dim(`  Also added the overlay to ${relative(CWD, page)}, for if you run this copy yourself.`));
    else log(`  ${c.green("✓")} Added the overlay to ${c.bold(relative(CWD, page))}${fw} — open your app and you'll see it`);
  } else if (!(joining && helper.hostApp && !target.file && !target.framework)) {
    // (Joined from a folder with no app of its own: the link above is the app.)
    const steps = manualSteps(target.framework, helper.port);
    if (args.inject !== false && target.file) log(`  ${c.dim(`No </body> found in ${relative(CWD, target.file)}.`)}`);
    if (target.framework && !target.file && args.inject !== false) log(`  ${c.dim(`${target.framework} project: add this once; it only loads in development.`)}`);
    log(`  Add this to ${steps.where}, or use the bookmarklet at ${c.blue(`http://localhost:${helper.port}`)}:`);
    log(`    ${c.bold(steps.code)}`);
  }
  if (!joining) {
    log("");
    const reach = helper.reach();
    const shares = (reach === "anywhere" || reach === "starting") && args.share !== false;
    const access = helper.config().sharing?.access || "comment";
    const can = access === "edit" ? "comment and edit" : access === "view" ? "only view" : "comment";
    log(`  ${c.bold("Invite anyone")} ${c.dim(shares
      ? `— people with the link can ${can}. It opens your app in their browser; to work with their agent, they run:`
      : `— people with the link can ${can}. They run this in their copy of the project:`)}`);
    log(`    ${c.blue(helper.joinCmd)}`);
    if (shares && access === "edit") log(c.dim("    In an empty folder they get the code: their clone of your repo, or a copy from you."));
    else if (shares) log(c.dim("    Your project isn't copied to them. Let them edit too: --edit, or Sharing settings in the dock."));
    if (!cloud && reach === "anywhere") log(c.dim("    Works from any network while this runs. The address changes each time you start.\n    Same link every time, open after you stop: --cloud (Lite Cloud)"));
    else if (!cloud && reach === "starting") log(c.dim("    The tunnel is still starting; the dock shows the from-anywhere link once it's up."));
    else if (!cloud) {
      if (!helper.lan) log(c.dim("    (no network address found — teammates must be on this machine)"));
      log(c.dim(`    Same network only${args.tunnel === false ? "" : " (the tunnel didn't start)"}. Invite from anywhere: drop --no-tunnel, or --cloud (Lite Cloud)`));
    }
  }
  log("");
  if (!roomKey) log(`  ${c.bold("Live sync")} unavailable: this invite link has no key (the #k=… part). Ask for a fresh link.`);
  else if (args.sync !== false) log(`  ${c.bold("Live sync on")} ${c.dim("— teammates' code changes are written into this project (toggle in the dock, or start with --no-sync)")}`);
  else log(`  ${c.bold("Live sync off")} ${c.dim("— turn it on in the dock")}`);
  agentsBanner(agents);
  if (args.bots) log(`\n  ${c.dim("Bots on: Anna (Codex) and Leo (Cursor) will wander around your page.")}`);
  log("");
  // Joined a teammate's shared app: print no localhost address. Agents' apps
  // (Codex, …) open the first one they see as a preview, and this helper's
  // status page isn't the app: the "See the app" link is.
  log(c.dim(joining && helper.hostApp
    ? `  Ctrl-C to stop`
    : `  Status page: http://localhost:${helper.port}   ·   Ctrl-C to stop`));
  log("");

  let stopping = false;
  const shutdown = async () => {
    // Handed over to a run in another folder: that one stops on Ctrl-C too,
    // and this one ends with it.
    if (moving) return;
    if (stopping) return;
    stopping = true;
    if (roomRemoved) {
      log(`\n  ${c.green("✓")} Room removed: its comments and activity are deleted. Your files are unchanged.`);
      log(c.dim("  Start a new room any time: npx friends.dev" + (cloud ? " --cloud" : "")));
    }
    if (page && removeOverlay(page)) log(c.dim(`${roomRemoved ? "" : "\n"}  Removed the overlay from ${relative(CWD, page)}`));
    cloud?.stopRenewing();
    await helper.stop();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  process.on("SIGHUP", shutdown);
}

const args = parseArgs(process.argv.slice(2));
const cmd = args._[0] || "start";

if (args.help || cmd === "help") help();
else if (cmd === "start" || cmd === "host") await run(args, { joining: false });
else if (cmd === "join") await run(args, { joining: true });
else if (cmd === "login") await login(args);
else if (cmd === "upgrade") await billing(args, "upgrade");
else if (cmd === "billing") await billing(args, "billing");
else if (cmd === "close") await closeRoom(args);
else if (cmd === "agent") agentCmd(args);
else if (cmd === "restore") restoreCmd(args);
else if (cmd === "logout") {
  forgetLicense();
  log("  Signed out on this machine. The next room you start asks you to sign in again.");
  if (findLicense()) log(c.dim(`  A key is still set in ${findLicense().source}; that one is used until you remove it.`));
}
else if (cmd === "stop") {
  const files = args.page ? [resolve(CWD, args.page)] : injectedFiles(CWD);
  const removed = files.filter((f) => removeOverlay(f));
  for (const f of removed) log(`  Removed the overlay from ${relative(CWD, f)}`);
  if (!removed.length) log("  Nothing to remove.");
} else if (cmd === "mcp") {
  runMcp({ helper: args.helper || `http://localhost:${Number(args.port) || 7340}`, agent: args.agent || hostAgent() });
} else {
  log(`  Unknown command: ${cmd}`);
  help();
  process.exit(1);
}
