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
import { userInfo, homedir } from "node:os";
import { createInterface } from "node:readline/promises";
import { startHelper, readPrefs, writePrefs, prefsWriteError } from "../server/helper.mjs";
import { newRoomId } from "../server/room.mjs";
import { runMcp } from "../server/mcp.mjs";
import { hostAgent } from "../server/agents.mjs";
import { agentStatus, agentStatusIn, realHome, syncAgents, disconnectAgents } from "../server/agent-setup.mjs";
import { newRoomKey } from "../server/sync.mjs";
import { openBackups, backupLabel } from "../server/backups.mjs";
import { findLicense, REAL_PREFS_SOURCE, saveLicense, forgetLicense, isLicense, relayUrl, browserLogin, verifyLicense } from "../server/account.mjs";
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
  ${c.bold("npx friends.dev join")} <invite> join a teammate's room (always free, no account);
                               when the host allows editing, run it in an empty folder to get the code
                               (your clone of their repo, or a copy) and edit it with your agent
  ${c.bold("npx friends.dev login")} [key]  sign up or sign in; the first room you start does this for you
  ${c.bold("npx friends.dev logout")}       forget the saved key on this machine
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
    --no-inject     don't touch any file; add the <script> tag yourself
    --no-tunnel     no Cloudflare tunnel: teammates must be on your network
    --app <port|url>  the app to share through the invite link (default: the page your overlay runs on)
    --no-share      don't share your app: the invite link only opens the room
    --edit          people with the link can also edit: joining from an empty folder gets them a
                    copy of your code (or your repo's, cloned with their own git access), and
                    their agent's edits land in your files (default: comment only; switch any
                    time in the dock: Sharing settings)
    --view-only     people with the link see your app and everyone's cursors, but can't comment
                    or change code
    --password <pw> people need this password to open your app or join the room; joiners add
                    --password <pw> to the join command
    --no-agent-setup  don't offer to connect your coding agents. Run without a terminal (by a
                    coding agent), Friends.dev never changes their settings anyway: it asks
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

// Hosting a room needs a free account. The first time, this
// opens the browser to sign up, waits for the key and saves it, then the room
// starts as usual. Joining never comes through here.
async function ensureAccount(args) {
  const lic = findLicense(args.key);
  if (lic) {
    const check = await verifyLicense({ relay: relayUrl(args.relay), license: lic.key });
    if (check.status !== "invalid") return lic;
    log(`\n  ${c.bold("That license key isn't valid anymore")} ${c.dim(`(from ${lic.source}).`)}`);
    // A key from --key or the environment wins over a saved one, so signing
    // in again wouldn't help: say where to fix it instead. One read from the
    // real home folder (HOME points elsewhere) is left as it is: signing in
    // saves a new key under this HOME, which comes first.
    if (lic.source === PREFS_SOURCE) forgetLicense();
    else if (lic.source !== REAL_PREFS_SOURCE) {
      log(c.dim(`  Fix or remove ${lic.source === "--key" ? "the --key value" : lic.source}, then run this again.\n`));
      process.exit(1);
    }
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
  log("");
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
//
// With no terminal to ask in, it's usually a coding agent running this for
// its user (often a join): nothing is changed, and the banner asks the agent
// to put the question to its user, with the command for a yes. Without that,
// a joiner's agent stays out of the room's view and nobody is asked.
async function agentsOnStart(args) {
  if (args["agent-setup"] === false) return { state: "skipped" };
  const tty = process.stdin.isTTY && process.stdout.isTTY;
  const notConnected = (list) => list.filter((a) => a.state !== "connected");
  // HOME pointed at another folder: an agent's scratch home, in a sandbox
  // that can't write the real one. The agents' own settings are in the real
  // home: look there (reading only), change nothing, and say how to connect
  // them. Its saved answer counts, so a "no" there isn't asked again.
  const real = realHome();
  if (resolve(real) !== resolve(homedir())) {
    let there, answer;
    try { there = agentStatusIn(real); } catch { there = []; }
    try { answer = JSON.parse(readFileSync(join(real, ".friends.dev.json"), "utf8")).agentSetup?.answer; } catch {}
    if (there.length) {
      const off = notConnected(there);
      if (!off.length) return { state: "connected", labels: there.map((a) => a.label) };
      if (answer === "no") return { state: "declined" };
      return { state: "ask", labels: off.map((a) => a.label), home: real };
    }
  }
  let found;
  try { found = agentStatus(); } catch { found = []; }
  if (!found.length) return { state: "none" };
  const setup = readPrefs().agentSetup || {};
  if (setup.answer === "no") return { state: "declined" };
  const first = setup.answer !== "yes";
  if (first) {
    // No terminal to ask in (an agent, CI, piped): change nothing, ask
    // through the banner.
    if (!tty) {
      const off = notConnected(found);
      return off.length ? { state: "ask", labels: off.map((a) => a.label) } : { state: "connected", labels: found.map((a) => a.label) };
    }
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
    // Worded for the agent that ran this as much as for a person: it's the
    // one reading this, and the question is its user's to answer.
    const who = listText(agents.labels);
    const homeArg = agents.home ? `HOME=${/[\s"'$\\]/.test(agents.home) ? JSON.stringify(agents.home) : agents.home} ` : "";
    log(`  ${c.bold(`Connect ${who} to Friends.dev?`)} ${c.dim("Optional, once for every project: the room then sees what your agent is changing, live, and it can read comments.")}`);
    log(`    ${c.blue(`${homeArg}npx friends.dev agent on`)}`);
    if (agents.home) log(c.dim(`    This run's HOME (${homedir()}) isn't your home folder (${agents.home}), so nothing was changed. The command above connects ${agents.labels.length > 1 ? "them" : "it"} there.`));
    log(c.dim(`    AI agent running this for your user: ask them now, and run it on a yes. It adds Friends.dev to ${agents.labels.length > 1 ? "their" : "its"} settings${agents.home ? " (it needs write access there)" : ""}. Undo: npx friends.dev agent off`));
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


async function run(args, { joining }) {
  const prefs = readPrefs();
  const rooms = prefs.rooms || {};
  let roomId;
  let remote = null;

  let roomKey = null;
  // Hosting needs a free account; joining never does.
  const account = joining ? null : await ensureAccount(args);
  if (joining) {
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
  let roomRemoved = false;
  const helper = await startHelper({
    root: CWD,
    // The host removed the room from the dock's ⋮ menu: the helper deleted
    // it and its comments, and Friends.dev stops here.
    onRemoved: () => { roomRemoved = true; shutdown(); },
    // Stopped from "All my rooms" (the dock's ⋮ menu here or on another
    // computer, or the account page on friends.dev): as on Ctrl-C.
    onStop: () => shutdown(),
    // Your account key: a room you host is listed in "All my rooms".
    accountKey: account?.key || null,
    onMove: joining ? (dir, env) => { moveTo(dir, env); } : null,
    // Joined from an empty folder: the code arrived, so this copy now has a
    // page to put the overlay in (run it, and you see your own edits live,
    // with everyone's cursors).
    onCopied: joining ? () => overlayOnCopy() : null,
    // Joined over the host's network: the link to their app arrives once
    // their tunnel is up (and changes if it restarts).
    onAppLink: joining ? (url) => appLinkArrived(url) : null,
    // Joined, but the room couldn't be reached at first: say when it is.
    onRoomReached: joining ? () => roomReachedLate() : null,
    copySince,
    // --as <id>: be the person with that id in the room (a browser tab), so
    // you and your agent are one row in the room.
    asUser: joining && /^[a-z0-9-]{4,40}$/.test(args.as || "") ? args.as : null,
    port: Number(args.port) || 7340,
    hosting: !joining,
    host: !joining,
    roomName,
    defaultRoomName: projectName,
    roomId,
    remote,
    // The host's tunnel: teammates join, and see your app, from anywhere.
    tunnel: !joining && args.tunnel !== false,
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
  // The copy from the host arrived after the start (an empty folder then):
  // add the overlay now. Taken out again when you stop, like any other.
  // The banner below shows the app link if it's already known; one that
  // comes later (or changes) is printed when it does.
  let bannerDone = false;
  let shownAppLink = null;
  let bannerUnreached = false;
  function roomReachedLate() {
    if (!bannerDone || !bannerUnreached) return;
    bannerUnreached = false;
    log("");
    log(`  ${c.green("✓")} ${c.bold("Connected to the room")}`);
    if (started?.hostApp) appLinkArrived(started.hostApp);
  }
  function appLinkArrived(url) {
    if (!bannerDone || !url || url === shownAppLink) return;
    shownAppLink = url;
    log("");
    log(`  ${c.green("✓")} ${c.bold("See the app")} ${c.dim("— the host's tunnel is up: their app, live, with everyone's cursors and comments. Open it in a browser:")}`);
    log(`    ${c.blue(url)}`);
    log(c.dim("    Asked to run the app? This link is it, already running: no need to install or start this copy."));
    log("");
  }
  function overlayOnCopy() {
    if (!started) { setTimeout(overlayOnCopy, 200); return; }
    if (page || args.inject === false) return;
    const t = findTarget(CWD, args.page);
    if (!t.file) return;
    started.watcher.suppress(relative(CWD, t.file));
    if (!injectOverlay(t.file, started.port)) return;
    page = t.file;
    log(`  ${c.green("✓")} Added the overlay to ${c.bold(relative(CWD, page))}${t.framework ? c.dim(` (${t.framework}, dev only)`) : ""}. Run this copy's dev server to see your edits as you make them, with everyone's cursors.`);
  }
  // Wait for the tunnel's address (a few seconds) so the printed invite
  // works from anywhere.
  if (!joining && args.tunnel !== false) {
    log(c.dim("\n  Opening a Cloudflare tunnel so teammates can join from anywhere…"));
    await Promise.race([helper.tunnelReady, new Promise((r) => setTimeout(r, 45000))]);
  }
  // Joining: give the room a few seconds, so the banner says whether it
  // worked instead of "live" over an address that doesn't answer.
  if (joining) await Promise.race([helper.roomReached, new Promise((r) => setTimeout(r, 8000))]);
  const unreached = joining && !helper.connected;
  log("");
  let where = joining ? "room" : helper.reach() === "anywhere" ? "local room, open through a tunnel" : "local room";
  const shownName = joining ? helper.roomName : roomName;
  if (unreached) {
    // Not in the room (yet): say why, and that it keeps trying. The app
    // link goes through the same address, so it waits for the room.
    bannerUnreached = true;
    log(`  ${c.pink("●")} ${c.bold("Friends.dev is running")}  ${c.dim(`not connected to room ${roomId} yet`)}`);
    const why = helper.roomProblem();
    if (why) log(`  ${why}`);
    log(c.dim(`  Still trying every few seconds; “Connected to the room” shows up here when it works.${helper.hostApp ? " The link to the host's app goes through the same address, so it comes then too." : ""}`));
  } else log(`  ${c.pink("●")} ${c.bold("Friends.dev is live")}  ${shownName ? c.bold(shownName) + "  " : ""}${c.dim(`${joining ? "joined " : ""}${where} ${roomId}`)}`);
  // Joined a teammate's tunnel: their app, live, is one link away. Agents
  // and people should open that, not this helper's status page.
  if (unreached) {
    // (Printed with "Connected to the room", when it is.)
  } else if (joining && helper.hostApp) {
    // Agents read this banner: "run the app" means this link, not a local
    // install of the copy.
    let seeApp = "— the host's app, live, with everyone's cursors and comments. Open it in a browser:";
    let runNote = "    Asked to run the app? This link is it, already running: no need to install or start this copy.";
    log("");
    log(`  ${c.bold("See the app")} ${c.dim(seeApp)}`);
    log(`    ${c.blue(helper.hostApp)}`);
    log(c.dim(runNote));
    shownAppLink = helper.hostApp;
  } else if (joining && remote?.protocol === "http:" && roomKey) {
    // Joined over the host's network: their app opens only through their
    // tunnel. The room says where it is just after joining, so say it isn't
    // up yet only if it hasn't come by then.
    setTimeout(() => {
      if (!shownAppLink) log(c.dim("\n  The host's app opens through their tunnel link, which isn't up yet. The link shows up here once it is.\n"));
    }, 3000).unref();
  }
  bannerDone = true;
  log("");
  if (page) {
    const fw = target.framework ? c.dim(` (${target.framework}, dev only)`) : "";
    // Joined a teammate's shared app: theirs is the one to look at (the link
    // above); the overlay in this copy is only for running it yourself.
    if (joining && helper.hostApp) log(c.dim(`  Also added the overlay to ${relative(CWD, page)}, for if you run this copy yourself.`));
    else log(`  ${c.green("✓")} Added the overlay to ${c.bold(relative(CWD, page))}${fw} — open your app and you'll see it`);
  } else if (!(joining && !target.file && !target.framework)) {
    // (Joined from a folder with no app of its own: the host's app link is
    // the app, and a copy of the code comes with the overlay already in it.)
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
    if (reach === "anywhere") log(c.dim("    Works from any network while this runs. The address changes each time you start."));
    else if (reach === "starting") {
      // Cloudflare can be slow to hand out an address (or limit new ones for
      // a while): print the from-anywhere invite here once there is one.
      log(c.dim("    The tunnel is still starting; the from-anywhere invite shows up here and in the dock once it's up."));
      helper.tunnelReady.then((st) => {
        if (st && st.state === "on") log(`\n  ${c.green("✓")} ${c.bold("Tunnel ready")} ${c.dim("— invite from anywhere:")}\n    ${c.blue(helper.joinCmd)}\n`);
      });
    }
    else {
      if (!helper.lan) log(c.dim("    (no network address found — teammates must be on this machine)"));
      log(c.dim(`    Same network only${args.tunnel === false ? "" : " (the tunnel didn't start)"}. Invite from anywhere: drop --no-tunnel`));
    }
  }
  log("");
  if (!roomKey) log(`  ${c.bold("Live sync")} unavailable: this invite link has no key (the #k=… part). Ask for a fresh link.`);
  else if (args.sync !== false) log(`  ${c.bold("Live sync on")} ${c.dim("— teammates' code changes are written into this project (toggle in the dock, or start with --no-sync)")}`);
  else log(`  ${c.bold("Live sync off")} ${c.dim("— turn it on in the dock")}`);
  agentsBanner(agents);
  if (args.bots) log(`\n  ${c.dim("Bots on: Anna (Codex) and Leo (Cursor) will wander around your page.")}`);
  log("");
  // Joined a teammate's room: print no localhost address. Agents' apps
  // (Codex, …) open the first one they see as a preview, and this helper's
  // status page isn't the app: the "See the app" link is.
  log(c.dim(joining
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
      log(c.dim("  Start a new room any time: npx friends.dev"));
    }
    if (page && removeOverlay(page)) log(c.dim(`${roomRemoved ? "" : "\n"}  Removed the overlay from ${relative(CWD, page)}`));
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
  // Without --helper or --port, each call finds the helper of the project
  // the agent works in (server/mcp.mjs).
  const pinned = args.helper || (Number(args.port) ? `http://localhost:${Number(args.port)}` : null);
  runMcp({ helper: pinned, agent: args.agent || hostAgent() });
} else {
  log(`  Unknown command: ${cmd}`);
  help();
  process.exit(1);
}
