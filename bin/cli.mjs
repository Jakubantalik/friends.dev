#!/usr/bin/env node
// friends.dev — live cursors for people and their coding agents
// on your running localhost app.
//
//   npx friends.dev                 start a room in this project
//   npx friends.dev join <invite>   join a teammate's room
//   npx friends.dev stop            remove the injected <script> tag
//   npx friends.dev mcp             MCP server for your agent

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, relative } from "node:path";
import { execFileSync } from "node:child_process";
import { userInfo } from "node:os";
import { startHelper, readPrefs, writePrefs } from "../server/helper.mjs";
import { newRoomId } from "../server/room.mjs";
import { runMcp } from "../server/mcp.mjs";
import { hostAgent } from "../server/agents.mjs";
import { newRoomKey } from "../server/sync.mjs";
import { findLicense, saveLicense, forgetLicense, isLicense, openCloudRoom, relayUrl, browserLogin, verifyLicense } from "../server/cloud.mjs";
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
    if (["--port", "--page", "--name", "--agent", "--helper", "--key", "--relay"].includes(a)) args[a.slice(2)] = argv[++i];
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
  ${c.bold("npx friends.dev --cloud")}      start a cloud room: same link every time, stays open after you stop (Pro / Business)
  ${c.bold("npx friends.dev join")} <invite> join a teammate's room (local or cloud, always free, no account)
  ${c.bold("npx friends.dev login")} [key]  sign up or sign in; the first room you start does this for you
  ${c.bold("npx friends.dev logout")}       forget the saved key on this machine
  ${c.bold("npx friends.dev stop")}         remove the injected <script> tag
  ${c.bold("npx friends.dev mcp")}          MCP server for your agent

  ${c.dim("options")}
    --page <file>   file to add the overlay to (default: found for Next.js, Remix, React Router,
                    SvelteKit and Astro, else index.html; set it for monorepos)
    --port <n>      local helper port (default 7340)
    --name <name>   your display name (default: git user.name)
    --sync          live sync: share code changes with the room as they happen
    --bots          add two simulated teammates to try it alone
    --new           start a fresh room (new invite link)
    --key <tra_…>   license key for hosting (default: saved login, TRANSITIONS_LICENSE)
    --relay <url>   cloud relay (default: https://multiplayer.transitions.dev)
    --no-inject     don't touch any file; add the <script> tag yourself
    --no-tunnel     no Cloudflare tunnel: teammates must be on your network
`);
}

// ── account (free, needed to host) ───────────────────────────────────────────
const PREFS_SOURCE = "~/.friends.dev.json";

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
    if (lic.source !== PREFS_SOURCE && lic.source !== "~/.transitions-agent.json") {
      log(c.dim(`  Fix or remove ${lic.source === "--key" ? "the --key value" : lic.source}, then run this again.\n`));
      process.exit(1);
    }
    if (lic.source === PREFS_SOURCE) forgetLicense();
  }

  log("");
  log(`  ${c.bold("Hosting a room needs a free Friends.dev account.")}`);
  log(c.dim("  It takes your email and a code, once per machine. Joining a teammate's room never needs one."));
  const res = await browserLogin({ log });
  if (!res) {
    log(c.dim("  No room started. Run this again, or sign in first: npx friends.dev login\n"));
    process.exit(1);
  }
  saveLicense(res.license);
  log(`  ${c.green("✓")} Signed in. Key saved to ${PREFS_SOURCE}`);
  return { key: res.license, source: PREFS_SOURCE };
}

// ── cloud rooms (paid) ───────────────────────────────────────────────────────
function upsell(detail, url) {
  log("");
  log(`  ${c.bold("Cloud rooms are a paid feature")}`);
  log(`  ${detail || "They're part of Transitions Pro and Business."}`);
  log(`  Upgrade: ${c.blue(url || "https://transitions.dev/pro.html")}`);
  log(c.dim("  Local rooms stay free and work from anywhere through a tunnel: run without --cloud."));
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
        else log(`\n  ${c.bold("Cloud room stopped renewing:")} ${err.message}`);
      },
    });
    room.ttlHours = Math.max(1, Math.round((room.expiresAt - Date.now()) / 3600_000));
    return room;
  } catch (err) {
    if (err.code === "upgrade_required") upsell(err.message, err.upgrade);
    else if (err.code === "invalid_license" || err.code === "missing_license") {
      log(`\n  That license key isn't valid (from ${lic.source}). Sign in again: npx friends.dev login\n`);
    } else {
      log(`\n  ${err.message}`);
      log(c.dim("  Run without --cloud for a free local room.\n"));
    }
    process.exit(1);
  }
}

async function login(args) {
  const given = args._[1] || args.key;
  if (given) {
    if (!isLicense(given)) {
      log(`\n  That doesn't look like a license key (they start with tra_).\n`);
      process.exit(1);
    }
    const check = await verifyLicense({ relay: relayUrl(args.relay), license: given.trim() });
    if (check.status === "invalid") {
      log(`\n  That key doesn't belong to an account. Sign up instead: ${c.bold("npx friends.dev login")}\n`);
      process.exit(1);
    }
    saveLicense(given.trim());
    log(`\n  ${c.green("✓")} Saved. Start a room with: ${c.bold("npx friends.dev")}\n`);
    return;
  }
  const existing = findLicense();
  if (existing && !args.force) {
    log(`\n  Already signed in (key from ${existing.source}). Use --force to sign in again.\n`);
    return;
  }
  log("");
  const res = await browserLogin({ log });
  if (!res) process.exit(1);
  saveLicense(res.license);
  log(`  ${c.green("✓")} Signed in. Key saved to ${PREFS_SOURCE}`);
  log(`  Start a room: ${c.bold("npx friends.dev")}`);
  if (res.plan === "free") log(c.dim("  Your plan is Free: cloud rooms (--cloud) need Pro or Business (https://transitions.dev/pro.html)."));
  else log(`  Or a cloud room: ${c.bold("npx friends.dev --cloud")}`);
  log("");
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
  const helper = await startHelper({
    root: CWD,
    port: Number(args.port) || 7340,
    hosting: !joining && !cloud,
    roomId,
    remote,
    // Joining through the relay is a cloud room; any other https address is
    // a teammate's tunnel.
    cloud: Boolean(cloud) || Boolean(joining && remote && remote.host === new URL(relayUrl(args.relay)).host),
    tunnel: !joining && !cloud && args.tunnel !== false,
    name,
    key: roomKey,
    sync: Boolean(args.sync),
    bots: Boolean(args.bots),
    log: (s) => log(c.dim(s)),
  });

  // Next.js, Remix, React Router, SvelteKit, Astro or a plain index.html
  // (bin/inject.mjs); taken out again when you stop.
  const target = findTarget(CWD, args.page);
  let page = null;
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
  log(`  ${c.pink("●")} ${c.bold("Friends.dev is live")}  ${c.dim(`${joining ? "joined " : ""}${where} ${roomId}`)}`);
  if (cloud) log(c.dim(`    Works from anywhere. Stays open ${cloud.ttlHours}h after you stop, for teammates still in it.`));
  log("");
  if (page) {
    const fw = target.framework ? c.dim(` (${target.framework}, dev only)`) : "";
    log(`  ${c.green("✓")} Added the overlay to ${c.bold(relative(CWD, page))}${fw} — open your app and you'll see it`);
  } else {
    const steps = manualSteps(target.framework, helper.port);
    if (args.inject !== false && target.file) log(`  ${c.dim(`No </body> found in ${relative(CWD, target.file)}.`)}`);
    if (target.framework && !target.file && args.inject !== false) log(`  ${c.dim(`${target.framework} project: add this once; it only loads in development.`)}`);
    log(`  Add this to ${steps.where}, or use the bookmarklet at ${c.blue(`http://localhost:${helper.port}`)}:`);
    log(`    ${c.bold(steps.code)}`);
  }
  if (!joining) {
    log("");
    log(`  ${c.bold("Invite teammates")} ${c.dim("— they run this in their copy of the project:")}`);
    log(`    ${c.blue(helper.joinCmd)}`);
    const reach = helper.reach();
    if (!cloud && reach === "anywhere") log(c.dim("    Works from any network while this runs. The address changes each time you start.\n    Same link every time, open after you stop: --cloud (Pro / Business)"));
    else if (!cloud && reach === "starting") log(c.dim("    The tunnel is still starting; the dock shows the from-anywhere link once it's up."));
    else if (!cloud) {
      if (!helper.lan) log(c.dim("    (no network address found — teammates must be on this machine)"));
      log(c.dim(`    Same network only${args.tunnel === false ? "" : " (the tunnel didn't start)"}. Invite from anywhere: drop --no-tunnel, or --cloud (Pro / Business)`));
    }
  }
  log("");
  if (!roomKey) log(`  ${c.bold("Live sync")} unavailable: this invite link has no key (the #k=… part). Ask for a fresh link.`);
  else if (args.sync) log(`  ${c.bold("Live sync on")} ${c.dim("— teammates' code changes are written into this project (toggle in the dock)")}`);
  else log(`  ${c.bold("Live sync off")} ${c.dim("— turn it on in the dock, or start with --sync")}`);
  log("");
  log(`  ${c.bold("Let your agent steer its cursor")} ${c.dim("(optional, once):")}`);
  const agent = hostAgent();
  if (!agent || agent === "claude") log(`    claude mcp add friends -- npx friends.dev mcp --agent claude`);
  if (!agent || agent === "codex") log(`    codex mcp add friends -- npx friends.dev mcp --agent codex`);
  if (!agent || agent === "cursor") log(`    ${c.dim("Cursor: add it under Settings → MCP with the same command and --agent cursor")}`);
  if (args.bots) log(`\n  ${c.dim("Bots on: Anna (Codex) and Leo (Cursor) will wander around your page.")}`);
  log("");
  log(c.dim(`  Status page: http://localhost:${helper.port}   ·   Ctrl-C to stop`));
  log("");

  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    if (page && removeOverlay(page)) log(c.dim(`\n  Removed the overlay from ${relative(CWD, page)}`));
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
