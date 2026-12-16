// The local helper — one per person, on http://localhost:7340.
//
//  • serves the overlay script (/mp.js) your page loads
//  • hosts the room (when you started it) or connects to a teammate's room
//  • watches your project and turns file edits into agent-cursor events
//  • gives your coding agent a tiny HTTP API (used by the MCP server) to point
//    its cursor at an element and post a status line

import { createServer } from "node:http";
import { closeSync, existsSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { homedir, networkInterfaces } from "node:os";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import { attachRooms, fileStore } from "./room.mjs";
import { isLocalHostname, roomOriginAllowed } from "./origins.mjs";
import { startWatcher } from "./watch.mjs";
import { agentDetector, hostAgent, AGENT_LABELS } from "./agents.mjs";
import { startBots } from "./bots.mjs";
import { createSync, validKey } from "./sync.mjs";
import { startTunnel } from "./tunnel.mjs";
import { cleanRoomName } from "./protocol.mjs";
import { createAppProxy, ACCESS_COOKIE, page as guestPage } from "./app-proxy.mjs";
import { findClone, cloneInto, remoteId, cleanRemote } from "./repo.mjs";
import { registerHelper, runningHelpers } from "./registry.mjs";
import { reportRoom, accountRooms, askRoomToStop, machineName } from "./account-rooms.mjs";

const PKG_ROOT = fileURLToPath(new URL("..", import.meta.url));
const VERSION = (() => {
  try { return JSON.parse(readFileSync(join(PKG_ROOT, "package.json"), "utf8")).version; } catch { return "0"; }
})();
const PREFS = join(homedir(), ".friends.dev.json");

export const PALETTE = [
  "#ff4d6d", "#ff7a1a", "#f5b400", "#1fb25a", "#00a7c4", "#0071e2", "#7c5cff", "#e64fd6",
];

export function colorFor(seed) {
  const h = createHash("sha1").update(String(seed)).digest();
  return PALETTE[h[0] % PALETTE.length];
}

export function readPrefs() {
  try { return JSON.parse(readFileSync(PREFS, "utf8")); } catch { return {}; }
}
// Returns null once saved, else the error code (EPERM when a sandbox blocks
// it): callers that only keep a preference can ignore it.
export function writePrefs(p) {
  try { writeFileSync(PREFS, JSON.stringify(p, null, 2) + "\n"); return null; } catch (err) { return err.code || "error"; }
}

// Whether ~/.friends.dev.json can be written here, without changing it: null
// if so, else the error code. Some coding agents run commands in a sandbox
// that blocks writes to the home folder, so a key saved there would be lost.
export function prefsWriteError() {
  const existed = existsSync(PREFS);
  try {
    closeSync(openSync(PREFS, "a"));
    if (!existed) rmSync(PREFS, { force: true });
    return null;
  } catch (err) {
    return err.code || "error";
  }
}

export function lanAddress() {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")) return a.address;
    }
  }
  return null;
}

// Only your own dev pages may call the helper: localhost, *.localhost / *.test
// and this machine's own network address (an app served with --host). Other
// sites on your network, or the internet, may not.
function ownAddresses() {
  const out = new Set();
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list || []) out.add(a.family === "IPv6" || a.family === 6 ? `[${a.address}]` : a.address);
  }
  return out;
}
const OWN = ownAddresses();
function allowedOrigin(origin) {
  if (!origin) return true;
  try {
    const { hostname } = new URL(origin);
    return isLocalHostname(hostname) || OWN.has(hostname);
  } catch {
    return false;
  }
}
// The join command people copy. --fetch-retries=0: where the shell has no
// internet (a coding agent's sandbox), npx fails at once instead of retrying
// quietly for a minute, so the agent asks for network access right away.
const JOIN = "npx --fetch-retries=0 friends.dev join";
const isLoopback = (addr) => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(addr);
// Somewhere to put a copy of the code: nothing but dotfiles (.git,
// .DS_Store…), empty folders (a coding agent's app may make some, like
// Codex's outputs/ and work/) and an agent's instructions file. A file the
// copy also has is kept as it is (see receiveCopy).
const AGENT_FILES = new Set(["AGENTS.md", "CLAUDE.md", "GEMINI.md"]);
function emptyFolder(dir, depth = 0) {
  try {
    return readdirSync(dir, { withFileTypes: true }).every((e) =>
      e.name.startsWith(".") ||
      (depth === 0 && e.isFile() && AGENT_FILES.has(e.name)) ||
      (e.isDirectory() && depth < 3 && emptyFolder(join(dir, e.name), depth + 1)));
  } catch { return false; }
}

function readBody(req, limit = 16 * 1024) {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => {
      data += c;
      if (data.length > limit) req.destroy();
    });
    req.on("end", () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch { resolve({}); }
    });
    req.on("error", () => resolve({}));
  });
}

function listen(server, port, tries = 10) {
  return new Promise((resolve, reject) => {
    const attempt = (p, left) => {
      const onErr = (err) => {
        server.off("listening", onOk);
        if (err.code === "EADDRINUSE" && left > 0) attempt(p + 1, left - 1);
        else reject(err);
      };
      const onOk = () => { server.off("error", onErr); resolve(p); };
      server.once("error", onErr);
      server.once("listening", onOk);
      server.listen(p, "0.0.0.0");
    };
    attempt(port, tries);
  });
}

export async function startHelper(opts) {
  const { root, port: wantPort = 7340, hosting, roomId, remote, bots = false, log = console.log } = opts;
  const prefs = readPrefs();
  // The host started the room; everyone else joined it.
  // Only the host invites people and names the room.
  const isHost = Boolean(opts.host);
  // The host's helper shows this to its own room, which marks it as the host.
  const hostSecret = isHost ? createHash("sha256").update(String(Math.random()) + Date.now() + process.pid).digest("hex") : null;
  let roomName = cleanRoomName(opts.roomName || "");
  // This helper's file in ~/.friends.dev/helpers (registry.mjs), set once it
  // listens. Its room name follows renames, for "All my rooms".
  let registry = null;
  function noteRoomName() { registry?.update?.({ name: roomName || null }); }

  // Your identity. The browser can change it from the join card.
  // The agent is detected (agent CLIs running in this folder) unless you
  // picked one in the join card: agentChoice is "auto" or an agent key.
  const detected = hostAgent() || null;
  const choice = prefs.me?.agentChoice;
  // --as <id> (joining): take the id of the browser tab that copied the join
  // command, so that person and their agent are one person in the room. Only
  // for this run; your saved identity stays as it was.
  const asUser = !isHost && /^[a-z0-9-]{4,40}$/.test(opts.asUser || "") ? opts.asUser : null;
  const me = {
    id: asUser || prefs.me?.id || createHash("sha1").update(homedir() + Math.random()).digest("hex").slice(0, 12),
    name: opts.name || prefs.me?.name || "You",
    color: prefs.me?.color || null,
    agentChoice: choice && (AGENT_LABELS[choice] || choice === "auto") ? choice : "auto",
    agent: null,
  };
  if (!me.color) me.color = colorFor(me.id);

  const detectAgents = agentDetector(root);
  const effectiveAgent = () => (me.agentChoice !== "auto" ? me.agentChoice : detectAgents()[0] || detected || "none");
  me.agent = effectiveAgent();
  if (!asUser) writePrefs({ ...prefs, me });
  // Joined without --as, from the machine where someone has the invite open
  // in a browser: the room tells this helper that person is you (room.mjs
  // link), and it joins as them, as --as would. For this run only. "Not
  // mine" in their tab undoes it, and it isn't offered again.
  let linkedAs = null;
  let linkRefused = false;
  const ownSelf = { id: me.id, name: me.name, color: me.color };
  // Joined as a browser tab's person: take their name and color from the
  // room, and keep them in step if they change it.
  function adoptBrowserSelf() {
    if (!asUser && !linkedAs) return;
    const p = (state.peers || []).find((x) => x.user?.id === me.id);
    if (!p) return;
    const name = typeof p.user.name === "string" && p.user.name.trim() ? p.user.name.trim().slice(0, 32) : me.name;
    const color = /^#[0-9a-f]{6}$/i.test(p.user.color || "") ? p.user.color : me.color;
    if (name === me.name && color === me.color) return;
    me.name = name;
    me.color = color;
    send({ t: "user", user: me });
  }
  const server = createServer();
  const roomStore = hosting ? fileStore(join(homedir(), ".friends.dev", "rooms")) : null;
  const rooms = hosting
    ? attachRooms(server, {
        onlyRoom: roomId,
        store: roomStore,
        // Your dev pages, teammates' dev pages (through the tunnel or on your
        // network) and helpers. Not other websites you have open.
        // …and guests' pages, which come from the tunnel's own address when
        // the host shares their app.
        allowOrigin: (origin) => roomOriginAllowed(origin, OWN) || isTunnelOrigin(origin),
        allowRequest: (req) => roomAllowed(req),
        allowComment: (req, peer) => commentAllowed(req, peer),
        isHost: (req) => ownRequest(req) && same(req.headers["x-friends-host"], hostSecret),
        name: roomName,
      })
    : null;
  const port = await listen(server, wantPort);
  // Written down while it runs, so an agent's MCP server finds the helper of
  // the project it works in, on whichever port this one got.
  const unregister = registry = registerHelper({ port, root, room: roomId, name: roomName, host: isHost, version: VERSION });
  // Hosting: your account knows the room runs, so "All my rooms" (the account
  // page, or the dock on another computer) lists it and can stop it.
  const report = isHost
    ? reportRoom({ key: accountKey(), room: roomId, name: () => roomName || cleanRoomName(opts.defaultRoomName || ""), version: VERSION, onStop: () => stopAsked("account") })
    : null;
  const lan = lanAddress();

  const inviteHost = remote ? remote.host : `${lan || "localhost"}:${port}`;
  // Joined through a teammate's tunnel: their invite link opens their app
  // (when they share it) in a browser. That's the page to look at, not this
  // helper's status page.
  // The link carries who you are (u, n, c), so the browser that opens it is
  // you, and you and your agent are one person in the room.
  // Joined over the host's network (an http invite): the app opens only
  // through the host's tunnel, whose address the room passes on once it's up
  // (roomLive).
  let roomLive = null;
  const hostApp = () => {
    if (isHost || !key || !remote) return null;
    let base = remote.protocol === "https:" ? `${remote.protocol}//${remote.host}` : roomLive;
    return base
      ? `${base}/r/${roomId}#k=${key}&u=${me.id}` + (asUser ? "" : `&n=${encodeURIComponent(me.name)}&c=${String(me.color || "").replace("#", "")}`)
      : null;
  };
  const inviteProto = remote ? remote.protocol : "http:";
  const lanInvite = `${inviteProto}//${inviteHost}/r/${roomId}`;
  // The room key rides in the #fragment: browsers never send it to a server,
  // so the tunnel (or anyone who only knows the room id) can't read synced code.
  const key = validKey(opts.key) ? opts.key : null;
  // Access tokens, worked out from the key (and the room's password, if it
  // has one), so the key itself never travels: "app" opens the host's shared
  // app (a cookie), "room" joins the room socket (?a=…). A room with a
  // password turns away anyone who can't produce them.
  const tokenFor = (what, pw = "") => (key ? createHmac("sha256", Buffer.from(key, "base64url")).update(`friends.dev ${what}${pw ? "\n" + pw : ""}`).digest("base64url") : null);
  const roomQuery = remote && key ? `?a=${tokenFor("room", opts.password || "")}` : "";
  const roomWsForBrowser = remote
    ? `${remote.protocol === "https:" ? "wss:" : "ws:"}//${remote.host}/r/${roomId}/ws${roomQuery}`
    : `ws://localhost:${port}/r/${roomId}/ws`;
  const roomWsForHelper = remote ? roomWsForBrowser : `ws://127.0.0.1:${port}/r/${roomId}/ws`;
  // A hosted local room can be reached from anywhere through a Cloudflare
  // tunnel; the invite switches to the tunnel's https address once it's up.
  let tunnelState = opts.tunnel && (hosting) ? { state: "starting", url: null } : null;
  const invite = () => (tunnelState?.url ? `${tunnelState.url}/r/${roomId}` : lanInvite);
  const inviteWithKey = () => (key ? `${invite()}#k=${key}` : invite());
  const joinCmd = () => `${JOIN} ${inviteWithKey()}`;
  // Who can join: "anywhere" (tunnel, or joined through one), "starting"
  // (tunnel coming up), or "network" (same network only).
  const reach = () => {
    if (remote) return remote.protocol === "https:" ? "anywhere" : "network";
    if (tunnelState) return tunnelState.state === "on" ? "anywhere" : tunnelState.state === "starting" ? "starting" : "network";
    return "network";
  };
  let sync = null;

  // ── sharing the host's app ────────────────────────────────────────────────
  // The host's dev server, shown to anyone who opens the invite link (through
  // the tunnel). --app pins it; otherwise it's the localhost page that last
  // loaded the overlay from this helper. Gated by a cookie only the room key
  // can produce: HMAC(key), worked out in the guest's browser from the
  // link's #k= part, so the key itself never reaches the tunnel.
  const parseApp = (v) => {
    if (v == null || v === "" || v === true) return null;
    const s = String(v).trim();
    try {
      const u = new URL(/^\d+$/.test(s) ? `http://localhost:${s}` : /^https?:\/\//.test(s) ? s : `http://${s}`);
      return u.protocol === "http:" || u.protocol === "https:" ? new URL(u.origin) : null;
    } catch { return null; }
  };
  const appPinned = parseApp(opts.app);
  let appOrigin = appPinned;
  const sharing = () => Boolean(tunnelState && opts.share !== false && key);

  // Sharing settings (host): what people with the link can do, "edit"
  // (comment, and get a copy of the code; their edits land in your files),
  // "comment" (cursors, comments and chat; your code stays here) or "view"
  // (they watch: no comments, no code), and an optional password. The
  // password itself is never kept: only the tokens it makes.
  const savedSharing = () => (readPrefs().sharing || {})[roomId] || {};
  // The host removed the room (/room/delete): drop everything kept for it,
  // so the next start in this project opens a new room. The project's entry
  // goes only if it still points at this room.
  let removingRoom = false;
  function forgetRoom() {
    const p = readPrefs();
    const without = (o, k) => {
      if (!o || !Object.prototype.hasOwnProperty.call(o, k)) return o;
      const rest = { ...o };
      delete rest[k];
      return rest;
    };
    const which = "rooms";
    writePrefs({
      ...p,
      [which]: p[which]?.[root] === roomId ? without(p[which], root) : p[which],
      roomKeys: without(p.roomKeys, roomId),
      roomNames: without(p.roomNames, roomId),
      sharing: without(p.sharing, roomId),
    });
  }
  let access = "comment";
  let passwordOn = false;
  let tokens = { app: tokenFor("app"), room: tokenFor("room") };
  const setPassword = (pw) => {
    passwordOn = Boolean(pw);
    tokens = { app: tokenFor("app", pw || ""), room: tokenFor("room", pw || "") };
  };
  // The host can also set it per person (the ⋮ on their row): user id → mode.
  // Ids come from people's own browsers, like Remove and Block, so a lower
  // mode for one person holds while they keep their identity.
  const personAccess = new Map();
  const accessFor = (id) => (id && personAccess.get(id)) || access;
  function saveSharing() {
    const all = readPrefs().sharing || {};
    const people = personAccess.size ? { people: Object.fromEntries(personAccess) } : {};
    writePrefs({ ...readPrefs(), sharing: { ...all, [roomId]: { access, ...people, ...(passwordOn ? { tokens } : {}) } } });
  }
  if (isHost) {
    const saved = savedSharing();
    const known = (a) => (a === "comment" || a === "view" ? a : null);
    access = (opts.access === "edit" ? "edit" : known(opts.access)) || (!opts.access && (saved.access === "edit" ? "edit" : known(saved.access))) || "comment";
    for (const [id, a] of Object.entries(saved.people || {})) {
      if (typeof id === "string" && id.length <= 64 && (a === "edit" || known(a))) personAccess.set(id, a);
    }
    if (opts.password) setPassword(String(opts.password));
    else if (saved.tokens?.app && saved.tokens?.room) { passwordOn = true; tokens = saved.tokens; }
    if (opts.password || opts.access) saveSharing();
  }
  const sharingState = () => ({ access, password: passwordOn, people: Object.fromEntries(personAccess) });
  const isTunnelOrigin = (origin) => {
    if (!origin || !tunnelState?.url) return false;
    try { return new URL(origin).origin === new URL(tunnelState.url).origin; } catch { return false; }
  };
  function noteAppPage(ref) {
    if (appPinned || !ref) return;
    let u;
    try { u = new URL(ref); } catch { return; }
    if (!isLocalHostname(u.hostname) || Number(u.port || 80) === port) return;
    if (appOrigin?.origin === u.origin) return;
    appOrigin = new URL(u.origin);
    if (sharing()) log(`  Sharing your app (${u.host}) with everyone who opens the invite link`);
    announceLive();
  }
  // The page the host is on, so a guest lands where the host is.
  const hostPath = () => {
    const p = state.peers.find((x) => x.user?.id === me.id && typeof x.page?.path === "string" && x.page.path.startsWith("/"));
    return p ? p.page.path : "/";
  };
  const same = (got, want) => {
    if (typeof got !== "string" || !want) return false;
    const a = Buffer.from(got);
    const b = Buffer.from(want);
    return a.length === b.length && timingSafeEqual(a, b);
  };
  const hasAccess = (req) => {
    const m = String(req.headers.cookie || "").match(new RegExp(`(?:^|;\\s*)${ACCESS_COOKIE}=([A-Za-z0-9_-]+)`));
    return Boolean(m) && same(m[1], tokens.app);
  };
  // The room socket, when the room has a password: this machine's own pages,
  // a guest holding the app cookie, or a teammate's helper or page with the
  // room token.
  // This machine, not through the tunnel or a proxy: the host's own side.
  const ownRequest = (req) => {
    const proxied = Boolean(req.headers["cf-connecting-ip"] || req.headers["cf-ray"] || req.headers["x-forwarded-for"] || req.headers["forwarded"]);
    return isLoopback(req.socket.remoteAddress) && !proxied;
  };
  // View only: people with the link can't comment; the host's side can.
  const commentAllowed = (req, peer) => ownRequest(req) || accessFor(peer?.user?.id) !== "view";
  const roomAllowed = (req) => {
    if (!passwordOn) return true;
    if (ownRequest(req)) return true;
    let a = null;
    try { a = new URL(req.url, "http://x").searchParams.get("a"); } catch {}
    return hasAccess(req) || same(a, tokens.room);
  };

  // ── room connection (keeps presence for /who, sends agent events) ──────────
  let ws = null;
  let state = { peers: [], agents: new Map(), threads: new Map(), connected: false };
  // Pages people opened or commented on, newest last.
  const pagesSeen = new Set();
  function notePage(page) {
    const path = typeof page === "string" ? page : page?.path;
    if (typeof path !== "string" || !path.startsWith("/") || path.length > 400) return;
    pagesSeen.delete(path);
    pagesSeen.add(path);
    if (pagesSeen.size > 300) pagesSeen.delete(pagesSeen.values().next().value);
  }
  let backoff = 500;
  // 4001: the host removed you (a page load rejoins) · 4003: blocked ·
  // 4429: the room is full (a page load or the dock's Retry tries again).
  let removedBy = 0;
  const noticeAt = new Map();
  const outbox = [];
  const send = (m) => {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(m));
    else { outbox.push(m); if (outbox.length > 20) outbox.shift(); }
  };
  let passwordBlocked = false;
  // The host, with the tunnel up: the room gets the tunnel's address, so
  // people who joined over this network get the link to the app too. null
  // when that ends (the room also drops it when this helper leaves).
  let liveSent;
  let liveUrl = () => (isHost && tunnelState?.state === "on" && tunnelState.url) || null;
  function announceLive(force = false) {
    const u = liveUrl();
    if (!force && u === liveSent) return;
    liveSent = u;
    if (isHost && ws?.readyState === 1) ws.send(JSON.stringify({ t: "live", url: u }));
  }
  // A joiner: the room passed the host's tunnel address on (or dropped it).
  // Joined over the host's network, that's when the app link appears
  // (opts.onAppLink prints it).
  function noteLive(u) {
    const before = hostApp();
    roomLive = typeof u === "string" ? u : null;
    const now = hostApp();
    if (now && now !== before) opts.onAppLink?.(now);
  }
  // Proof that this is the host's own helper, so the room can tell joiners
  // whether the host is online: a secret only this process knows.
  const hostHeaders = () => !isHost ? {}
    : { "x-friends-host": hostSecret };
  // Joiners: is the host's helper in the room? Code and edits wait for them.
  let hostConns = new Set();
  let hostOnline = true;
  let toldHost = null; // what we last told the joiner: null (nothing yet), "offline", "online"
  const tellHost = (online) => {
    if (isHost) return;
    if (!online && toldHost !== "offline") {
      log("  The host is offline, so editing isn't available until they're back. You can comment and chat now.");
      toldHost = "offline";
    } else if (online && toldHost === "offline") {
      log("  The host is back online. Editing works again.");
      toldHost = "online";
    }
  };
  // Joiners: can this helper reach the room? A tunnel address that doesn't
  // exist (the host stopped or restarted Friends.dev, or Cloudflare hasn't
  // published a new one yet) otherwise looks just like a quiet room. The
  // CLI's banner says why (roomProblem); a room lost later is logged here.
  let reachErr = null; // the last failure: { kind, detail }
  let everConnected = false;
  let downSince = 0;
  let toldDown = false;
  let roomReachedNow;
  const roomReached = new Promise((r) => { roomReachedNow = r; });
  const NET_DOWN = new Set(["ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "ETIMEDOUT", "ECONNRESET", "EPIPE"]);
  function roomProblem() {
    if (isHost || !remote || state.connected || !reachErr) return null;
    const hostname = remote.host.replace(/:\d+$/, "");
    const cf = /\.trycloudflare\.com$/i.test(hostname);
    switch (reachErr.kind) {
      case "dns": return cf
        ? "Can't reach the room: its address doesn't exist at Cloudflare right now. Either the link is new and Cloudflare is slow to publish it (up to 15 minutes on slow days), or the host stopped or restarted Friends.dev, which gives a new link. Not connected within 15 minutes? Ask the host for a fresh link."
        : `Can't reach the room: ${hostname} doesn't resolve. Check the link, or ask the host for a fresh one.`;
      case "offline": return cf
        ? "Can't reach the room: Cloudflare has its address, but the host's machine isn't answering through it. The host may have stopped Friends.dev or lost their connection. If it doesn't connect in a few minutes, ask the host for a fresh link."
        : `Can't reach the room: ${remote.host} answered ${reachErr.detail} instead of opening it.`;
      case "no-room": return "Can't reach the room: the host's Friends.dev answers, but this room isn't on it anymore. Ask the host for a fresh link.";
      case "network": return remote.protocol === "http:"
        ? `Can't reach the host's machine at ${remote.host}. Are you on the same network? Or the host stopped Friends.dev.`
        : `Can't reach the room at ${hostname} (${reachErr.detail}). Check your connection; if it's fine, ask the host whether Friends.dev is still running.`;
      case "password": return null; // already said, once
      default: return `Can't reach the room (${reachErr.detail}).`;
    }
  }
  function connect() {
    ws = new WebSocket(roomWsForHelper, { headers: hostHeaders() });
    // One retry per attempt: an answer other than the room (say Cloudflare's
    // 530 for a tunnel that's gone) ends the attempt without a close event.
    let retried = false;
    const retry = () => {
      if (retried) return;
      retried = true;
      setTimeout(connect, backoff);
      backoff = Math.min(backoff * 2, 8000);
      // Lost a room it was in, for a while: say so once (and when it's back).
      if (everConnected && reachErr && !toldDown && Date.now() - downSince > 20000) {
        const why = roomProblem();
        if (why) { toldDown = true; log(`  Lost the room: ${why.replace(/^Can't reach the room: /, "")} Still trying every few seconds.`); }
      }
    };
    // A room with a password turns away a wrong or missing one: say so once,
    // and stop knocking.
    ws.on("unexpected-response", (req, res) => {
      const code = res.statusCode;
      res.resume();
      req.destroy();
      if (code === 401) {
        passwordBlocked = true;
        reachErr = { kind: "password", detail: "401" };
        log(opts.password
          ? "  Wrong password for this room. Check it with the host and run the command again."
          : "  This room has a password. Run the same command with --password <password>");
        return;
      }
      reachErr = code === 404 || code === 410 ? { kind: "no-room", detail: String(code) }
        : code === 530 || (code >= 502 && code <= 504) || (code >= 520 && code <= 526) ? { kind: "offline", detail: String(code) }
        : { kind: "other", detail: `HTTP ${code}` };
      retry();
    });
    ws.on("open", () => {
      backoff = 500;
      state.connected = true;
      reachErr = null;
      if (!isHost && remote) {
        if (!everConnected) { everConnected = true; roomReachedNow(true); opts.onRoomReached?.(); }
        else if (toldDown) log("  ✓ Back in the room.");
        toldDown = false;
      }
      const linking = !isHost && !asUser ? (linkedAs ? { linked: true } : linkRefused ? {} : { link: true }) : {};
      ws.send(JSON.stringify({ t: "hello", role: "helper", user: me, ...linking }));
      while (outbox.length) ws.send(JSON.stringify(outbox.shift()));
      if (liveUrl()) announceLive(true);
      // Offer teammates what you changed since your last commit. (Joined as a
      // browser tab's person: once you have their name, after the welcome.)
      if (!asUser) sync?.offerChanges();
    });
    ws.on("message", (raw) => {
      let m;
      try { m = JSON.parse(raw); } catch { return; }
      if (m.t === "welcome") {
        if (typeof m.name === "string" && m.name) { roomName = cleanRoomName(m.name); noteRoomName(); }
        state.peers = m.peers;
        for (const p of m.peers || []) notePage(p.page);
        state.agents = new Map(m.agents.map((a) => [a.id, a]));
        state.threads = new Map();
        hostConns = new Set((m.helpers || []).filter((h) => h.host).map((h) => h.conn));
        // An older room says nothing: take the host as online.
        hostOnline = m.hostOnline !== false || hostConns.size > 0;
        noteLive(m.live);
        tellHost(hostOnline);
        adoptBrowserSelf();
        if (asUser) sync?.offerChanges();
        // Waiting for the code: ask the moment the room has you.
        sync?.askCopyNow();
      } else if (m.t === "threads") {
        for (const t of m.threads || []) { state.threads.set(t.id, t); notePage(t.page); }
      } else if (m.t === "thread") {
        if (m.deleted) state.threads.delete(m.id);
        else if (m.thread) state.threads.set(m.thread.id, m.thread);
      } else if (m.t === "room") {
        if (typeof m.name === "string") { roomName = cleanRoomName(m.name); noteRoomName(); }
      } else if (m.t === "join") { state.peers.push(m.peer); notePage(m.peer?.page); adoptBrowserSelf(); }
      else if (m.t === "leave") {
        state.peers = state.peers.filter((p) => p.conn !== m.conn);
      }
      else if (m.t === "live") noteLive(m.url);
      else if (m.t === "you-are") becomeUser(m.user);
      else if (m.t === "user") {
        const p = state.peers.find((x) => x.conn === m.conn);
        if (p) p.user = m.user;
        adoptBrowserSelf();
      } else if (m.t === "page") {
        const p = state.peers.find((x) => x.conn === m.conn);
        if (p) p.page = m.page;
        notePage(m.page);
      } else if (m.t === "agent") {
        if (m.state === "gone") state.agents.delete(m.id);
        else state.agents.set(m.id, m);
      } else if (m.t === "sync") {
        sync?.onRemote(m);
      } else if (m.t === "helper") {
        if (m.host) { hostConns.add(m.conn); hostOnline = true; tellHost(true); }
        // A teammate's helper (re)joined: offer it your changes, and if you're
        // still waiting for the code, it may be the host: ask again now.
        sync?.offerChanges();
        sync?.askCopyNow();
      } else if (m.t === "notice") {
        // The room turned something down (a comment in a view-only room, or
        // a limit). Room full is said by the close below.
        const code = String(m.code || "");
        const text = typeof m.text === "string" ? m.text.trim().slice(0, 240) : "";
        if (code !== "room_full" && text && Date.now() - (noticeAt.get(code) || 0) > 30_000) {
          noticeAt.set(code, Date.now());
          log("  " + text);
        }
      }
    });
    ws.on("close", (code, why) => {
      if (state.connected) downSince = Date.now();
      state.connected = false;
      if (passwordBlocked) return;
      if (code === 4001 || code === 4003) {
        removedBy = code;
        log(code === 4003 ? "  The host blocked you from this room" : "  The host removed you from this room (reload the page to rejoin)");
        return;
      }
      if (code === 4404) {
        removedBy = code;
        // Friends.dev removed it after a report: everyone hears why, the host too.
        if (/terms/i.test(String(why || ""))) {
          log("  This room was removed for breaking the Friends.dev Terms (friends.dev/terms). Your files are as they were. Ctrl-C to stop");
          return;
        }
        // The host's own helper hears it too, as it removes the room.
        if (!isHost) log("  The host removed this room. Its comments are gone; your files are as they were. Ctrl-C to stop");
        return;
      }
      if (code === 4429) {
        if (removedBy !== 4429) log("  This room is full. Reload the page, or press Retry in the dock, to try again");
        removedBy = code;
        return;
      }
      // Anything else, 4008 (too many messages) included: come back.
      retry();
    });
    ws.on("error", (e) => {
      const code = e?.code || "";
      if (code === "ENOTFOUND" || code === "EAI_AGAIN") reachErr = { kind: "dns", detail: code };
      else if (NET_DOWN.has(code)) reachErr = { kind: "network", detail: code };
      else if (!reachErr || reachErr.kind === "other") reachErr = { kind: "other", detail: code || e?.message || "error" };
    });
  }
  connect();

  // The room says who this helper is (see linkedAs), or null: back to
  // yourself. The agent's card moves along, and the helper says hello again
  // as the new identity.
  function becomeUser(user) {
    if (isHost || asUser) return;
    const ok = user && typeof user.id === "string" && user.id && user.id.length <= 40;
    if (!ok && !linkedAs) return;
    const next = ok
      ? { id: user.id, name: String(user.name || me.name).slice(0, 32), color: /^#[0-9a-f]{6}$/i.test(user.color || "") ? user.color : me.color }
      : { ...ownSelf };
    if (!ok) linkRefused = true;
    linkedAs = ok ? next.id : null;
    if (next.id === me.id && next.name === me.name && next.color === me.color) return;
    const moved = [...lastByAgent.values()];
    for (const m of moved) send({ ...m, state: "gone" });
    lastByAgent.clear();
    Object.assign(me, next);
    for (const m of moved) {
      const id = `${me.id}:${m.agent.key}`;
      lastByAgent.set(id, { ...m, id, user: { id: me.id, name: me.name, color: me.color } });
    }
    log(ok
      ? `  You're ${me.name} in the room, as in your browser there: you and your agent are one person.`
      : `  Back to ${me.name}: the person in that browser said this agent isn't theirs.`);
    // Hello again as the new identity (the close reconnects), then the agent.
    try { ws?.close(); } catch {}
    for (const m of lastByAgent.values()) send(m);
  }

  // ── agent activity ─────────────────────────────────────────────────────────
  const lastByAgent = new Map();
  const doneTimers = new Map();
  let pending = null;
  let pendingTimer = null;

  function currentAgentKey(explicit) {
    if (explicit && AGENT_LABELS[explicit]) return explicit;
    const running = detectAgents();
    const picked = me.agentChoice !== "auto" ? me.agentChoice : null;
    if (picked && running.includes(picked)) return picked;
    if (running.length) return running[0];
    return picked || detected;
  }

  function emitAgent(fields, agentKey) {
    const key = agentKey || currentAgentKey();
    if (!key) return null;
    const id = `${me.id}:${key}`;
    const prev = lastByAgent.get(id) || {};
    const msg = {
      ...prev,
      ...fields,
      t: "agent",
      id,
      user: { id: me.id, name: me.name, color: me.color },
      agent: { key, label: AGENT_LABELS[key] || key },
    };
    lastByAgent.set(id, msg);
    send(msg);
    // Settle to "done" once the agent goes quiet.
    clearTimeout(doneTimers.get(id));
    // Thinking (from multiplayer_point) waits longer: reading code first.
    if (msg.state === "editing" || msg.state === "thinking") {
      doneTimers.set(id, setTimeout(() => {
        const cur = lastByAgent.get(id);
        if (cur && cur.state === msg.state) emitAgent({ state: "done" }, key);
      }, msg.state === "editing" ? 5000 : 180_000));
    }
    return msg;
  }

  const watcher = startWatcher(root, (edit) => {
    sync?.onLocalEdit(edit);
    // git checkout / pull, formatters: not an agent at work.
    if (edit.bulk || edit.deleted) return;
    // Coalesce bursts (an agent writing several files) to ~3 events/second.
    pending = edit;
    if (pendingTimer) return;
    pendingTimer = setTimeout(() => {
      pendingTimer = null;
      const e = pending;
      pending = null;
      // The agent said what it's on (multiplayer_point): its edits stay on
      // that element instead of jumping to whatever the diff mentions.
      const key = currentAgentKey();
      const said = key && lastByAgent.get(`${me.id}:${key}`);
      const keep = said && said.pointedAt && Date.now() - said.pointedAt < 10 * 60_000;
      const msg = emitAgent({
        state: "editing", message: "",
        selector: keep ? said.selector : "", target: keep ? said.target : "",
        file: e.file, component: e.component, line: e.line,
        text: e.text, classes: e.classes, ids: e.ids, selectors: e.selectors,
      });
      if (msg) log(`  ${msg.agent.label} edited ${e.file}`);
    }, 300);
  });

  if (key) {
    sync = createSync({
      root,
      key,
      watcher,
      send,
      log,
      online: () => state.connected && ws?.readyState === 1,
      me: () => {
        const k = currentAgentKey();
        return { ...me, agentLabel: k ? AGENT_LABELS[k] : "" };
      },
      // The host answers "can I have the code?"; comment-only rooms say no
      // and keep teammates' edits out of your files.
      copyPolicy: (id) => (isHost ? (accessFor(id) === "edit" ? "send" : accessFor(id)) : null),
      acceptEdits: (id) => !isHost || accessFor(id) === "edit",
      // Who your changes go to: only people who may edit.
      route: () => {
        if (!isHost) return null;
        const lowered = [...personAccess].filter(([, a]) => a !== "edit").map(([id]) => id);
        const raised = [...personAccess].filter(([, a]) => a === "edit").map(([id]) => id);
        if (access === "edit") return !lowered.length ? null : { except: lowered };
        return raised.length ? { only: raised } : false;
      },
      // The host's project is a git repo: join from your own clone if you
      // have one (the CLI restarts there), else clone it with your git access
      // and get only what differs. null: fall back to a full copy.
      onRepo: opts.onMove ? async (info) => {
        const id = remoteId(cleanRemote(info.remote));
        if (!id) return null;
        log(`  ${info.from}'s project is on git: ${id}${info.branch ? ` (${info.branch})` : ""}.`);
        const found = findClone(info, root);
        if (found) {
          log(`  You already have it in ${found.replace(homedir(), "~")}. Joining from there instead.`);
          opts.onMove(found, {});
          return { moved: true };
        }
        log(`  Cloning it with your git access…`);
        const got = await cloneInto(root, info, log);
        if (!got) {
          log(`  ${info.from} sends a copy of the code instead.`);
          return null;
        }
        log(`  Cloned at ${got.sha.slice(0, 7)} (shallow; git fetch --unshallow brings the history). Getting ${info.from}'s changes on top…`);
        // The host's project is a subfolder of the repo: join from there.
        if (info.prefix) {
          opts.onMove(join(root, ...info.prefix.split("/")), { FRIENDS_COPY_SINCE: got.sha });
          return { moved: true };
        }
        return { since: got.sha };
      } : null,
      onCopied: ({ files, from, skipped, since }) => {
        if (since) log(`  Got ${from}'s changes on top of the clone: ${files} ${files === 1 ? "file" : "files"}${skipped ? ` (${skipped} too large to copy)` : ""}.`);
        else log(`  Got a copy of the code from ${from}: ${files} ${files === 1 ? "file" : "files"}${skipped ? ` (${skipped} too large to copy)` : ""}.`);
        log(`  Your agent can edit it here; every change shows up in ${from}'s app, live.`);
        // The CLI adds the overlay to this copy now that it has a page.
        opts.onCopied?.();
      },
    });
    if (opts.sync) sync.setEnabled(true);
    // Joining from an empty folder: get the code from the host first. After a
    // fresh clone of a subfolder project (the CLI restarted here), only what
    // differs from that commit.
    if (!isHost && opts.copySince) sync.askCopy({ since: opts.copySince });
    else if (!isHost && emptyFolder(root)) sync.askCopy();
  }


  // The overlay's Feedback form, passed on to the Friends.dev API (the same
  // endpoint as the site's ⋮ menu). From your own tabs (/feedback) and from
  // guests on the shared app (/__friends/feedback); nothing is kept here.
  async function forwardFeedback(b) {
    const message = String(b?.message || "").trim().slice(0, 2000);
    if (!message) return { status: 400, body: { error: "empty_message" } };
    const api = (process.env.FRIENDS_API || "https://api.friends.dev").replace(/\/$/, "");
    try {
      const r = await fetch(api + "/feedback", {
        method: "POST",
        headers: { "content-type": "application/json", "user-agent": `friends.dev/${VERSION}` },
        // A report (Report room in the ⋮ menu) carries the room's id.
        body: JSON.stringify({
          message, email: typeof b.email === "string" ? b.email.slice(0, 200) : undefined, page: String(b.page || "").slice(0, 300),
          ...(b.kind === "report" ? { kind: "report", room: String(b.room || "").slice(0, 64) } : {}),
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) return { status: 502, body: { error: "send_failed" } };
    } catch { return { status: 502, body: { error: "send_failed" } }; }
    return { status: 200, body: { ok: true } };
  }

  // ── HTTP ───────────────────────────────────────────────────────────────────
  const clientJs = () => readFileSync(join(PKG_ROOT, "client/mp.js"), "utf8");
  // The Refine design system and the Pro motion drivers ship with the overlay,
  // from this machine: the CSS is inlined into /mp.js (font URLs made absolute),
  // and /design serves the same files plus a page that shows them.
  const DESIGN_DIR = join(PKG_ROOT, "client/design");
  const DESIGN_TYPES = { ".css": "text/css; charset=utf-8", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".html": "text/html; charset=utf-8" };
  const designCss = (base = `http://localhost:${port}/design`) => readFileSync(join(DESIGN_DIR, "refine.css"), "utf8")
    .replace(/url\("fonts\//g, `url("${base}/fonts/`);
  const motionJs = () => readFileSync(join(PKG_ROOT, "client/motion/smoky-dissolve.js"), "utf8");
  // The join wave in the dock (distortion-waves from libraries.dev, MIT).
  const waveJs = () => readFileSync(join(PKG_ROOT, "client/vendor/distortion-waves.js"), "utf8");
  const landing = () => readFileSync(join(PKG_ROOT, "client/landing.html"), "utf8");

  // Served inside /mp.js, which any page can load with a <script> tag, so it
  // must hold nothing secret: the invite command (with the room key) is only
  // available from /invite, which checks the caller's origin.
  function config() {
    // Removed (not blocked): the page loading again is you rejoining.
    if (removedBy === 4001 || removedBy === 4429) { removedBy = 0; connect(); }
    return {
      version: VERSION,
      room: roomId,
      roomName,
      host: isHost,
      roomWs: roomWsForBrowser,
      helper: `http://localhost:${port}`,
      invite: lanInvite,
      joinCmd: `${JOIN} ${lanInvite}`,
      hostApp: hostApp(),
      reach: reach(),
      syncAvailable: Boolean(key),
      // The app guests see through the invite link (host only), or null.
      sharedApp: isHost && sharing() ? { origin: appOrigin?.origin || null, pinned: Boolean(appPinned) } : null,
      sharing: isHost ? sharingState() : null,
      hosting: Boolean(hosting),
      // A demo room (--bots): the overlay shows its developer controls.
      bots: Boolean(bots),
      me: { ...me, agent: effectiveAgent(), hostAgent: detected },
      agents: AGENT_LABELS,
      running: detectAgents(),
    };
  }

  // The overlay for guests on the shared app: no helper of their own, so no
  // agent, sync or host controls. Their name and color live in their browser.
  function guestConfig(base) {
    const invite = `${base}/r/${roomId}`;
    return {
      version: VERSION,
      room: roomId,
      roomName,
      host: false,
      guest: true,
      // Comment-only and view-only rooms don't offer "Edit with your agent";
      // view-only ones don't let guests comment either.
      canEdit: access === "edit",
      canComment: access !== "view",
      passwordRequired: passwordOn,
      roomWs: `${base.replace(/^http/, "ws")}/r/${roomId}/ws`,
      helper: null,
      feedback: "/__friends/feedback",
      invite,
      joinCmd: `${JOIN} ${invite}`,
      reach: "anywhere",
      syncAvailable: false,
      hosting: false,
      bots: false,
      me: { id: null, name: "", color: null, agentChoice: "none", agent: "none", hostAgent: null },
      agents: AGENT_LABELS,
      running: [],
    };
  }
  function serveOverlay(res, cfg, fontBase) {
    res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    const design = { css: designCss(fontBase), font: `${fontBase}/fonts/InterVariable-latin.woff2` };
    res.end(`window.__MP_CONFIG = ${JSON.stringify(cfg)};\nwindow.__MP_DESIGN = ${JSON.stringify(design)};\n${motionJs()}\n${waveJs()}\n${clientJs()}`);
  }

  function who() {
    const people = new Map();
    for (const p of state.peers) {
      const u = p.user;
      if (!people.has(u.id)) people.set(u.id, { name: u.name, color: u.color, agent: AGENT_LABELS[u.agent] || u.agent || null, pages: [] });
      if (p.page?.path) people.get(u.id).pages.push(p.page.path);
    }
    const agents = [...state.agents.values()].map((a) => ({
      who: `${a.user.name}'s ${a.agent.label}`,
      state: a.state,
      file: a.file || null,
      message: a.message || null,
      secondsAgo: Math.round((Date.now() - a.ts) / 1000),
    }));
    const s = sync?.status();
    // Joined a teammate's room: their app, to open (the agent's answer to
    // "run the app", rather than starting this copy).
    const app = hostApp();
    let appNote = "The host's app, running live, with everyone's cursors and comments. Open it in a browser; there's no need to install or start this copy.";
    // Joined over the host's network, before their tunnel is up: no link yet.
    const waiting = !isHost && !app && key && remote?.protocol === "http:";
    const appInfo = app ? {
      app,
      appNote,
    } : waiting ? {
      appNote: "Joined over the host's network: the host's app opens only through their tunnel link, which isn't up yet (or they started without one). Once it is, `app` appears here; ask again in a minute rather than starting this copy, unless your user wants a local run.",
    } : {};
    // Joined, but the room can't be reached: the link to the host's app goes
    // through the same address, so agents shouldn't hand it out as working.
    const reachInfo = !isHost && remote ? (state.connected ? { connected: true } : {
      connected: false,
      problem: roomProblem() || "Connecting to the room…",
      ...(appInfo.app ? { appNote: "Not connected to the room right now (see `problem`), so this link won't open either until it is. Tell your user that, rather than that they're in the room; this helper keeps trying, and `connected` turns true when it works." } : {}),
    }) : {};
    return {
      room: roomId, roomName, host: isHost, ...(isHost ? { invite: invite() } : {}), ...appInfo, ...reachInfo, reach: reach(), you: me.name, people: [...people.values()], agents,
      liveSync: s ? { on: s.enabled, conflicts: s.conflicts.map((c) => c.file) } : { on: false, available: false },
    };
  }

  // Design files are public and static (CSS, the font, the reference page).
  // Also under /__friends/design, which never clashes with a shared app's
  // own routes.
  function serveDesign(req, url, res) {
    const path = url.pathname.replace(/^\/__friends(?=\/design(\/|$))/, "");
    if (req.method !== "GET" || !/^\/design(\/[a-z0-9._-]+)*\/?$/i.test(path) || path.includes("..")) return false;
    const rel = path.replace(/^\/design\/?/, "") || "index.html";
    const ext = rel.slice(rel.lastIndexOf("."));
    let body;
    try { body = readFileSync(join(DESIGN_DIR, rel)); } catch {
      res.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: "not found" }));
      return true;
    }
    res.writeHead(200, { "content-type": DESIGN_TYPES[ext] || "application/octet-stream", "cache-control": "no-cache", "access-control-allow-origin": "*" });
    res.end(body);
    return true;
  }
  // The status page. This machine gets the full config; teammates opening
  // the invite link get only what the page needs, and the key comes from
  // their own link's #fragment.
  function serveRoomPage(res, viewingRoom, local) {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    const pageConfig = local
      ? { ...config(), joinCmd: joinCmd(), viewingRoom }
      : { room: roomId, roomName, viewingRoom, reach: reach(), hosting: false, host: false, version: VERSION, appShared: sharing(), password: passwordOn };
    res.end(landing().replace("/*__CONFIG__*/null", JSON.stringify(pageConfig).replace(/</g, "\\u003c")));
  }
  const ownRoomPage = (url) => {
    const m = url.pathname.match(/^\/r\/([a-z0-9-]{4,40})\/?$/);
    return Boolean(m && m[1] === roomId);
  };

  server.on("request", async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const origin = req.headers.origin;
    if (origin && allowedOrigin(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Headers", "content-type");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Private-Network", "true");
    }
    if (req.method === "OPTIONS") { res.writeHead(204).end(); return; }
    const json = (code, body) => {
      res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
    };

    // The helper listens on your network only so teammates can reach the
    // room. Other machines get the room socket and the invite page, nothing
    // else (no config, no who-is-here, no agent or sync controls).
    // A request that came through a proxy or tunnel (cloudflared, ngrok…)
    // arrives from 127.0.0.1 too; its forwarding headers give it away.
    const proxied = Boolean(req.headers["cf-connecting-ip"] || req.headers["cf-ray"] || req.headers["x-forwarded-for"] || req.headers["forwarded"]);
    const local = isLoopback(req.socket.remoteAddress) && !proxied;
    const roomPage = req.method === "GET" && ownRoomPage(url);
    if (serveDesign(req, url, res)) return;
    if (!local && !roomPage && url.pathname !== "/health") return json(403, { error: "local only" });
    if (origin && !allowedOrigin(origin) && url.pathname !== "/mp.js") return json(403, { error: "origin not allowed" });

    if (req.method === "GET" && (url.pathname === "/mp.js" || url.pathname === "/inject.js")) {
      // The page loading it is the host's app: that's the one guests see.
      if (local && isHost) noteAppPage(req.headers.referer || req.headers.origin);
      serveOverlay(res, config(), `http://localhost:${port}/design`);
      return;
    }
    if (req.method === "GET" && url.pathname === "/config") return json(200, config());
    if (req.method === "GET" && url.pathname === "/health") return json(200, { ok: true, version: VERSION });
    if (req.method === "GET" && url.pathname === "/who") return json(200, who());
    if (req.method === "GET" && url.pathname === "/agents") return json(200, { running: detectAgents() });
    // The full invite (with the room key). Origin-checked JSON, never in /mp.js.
    // Only the host hands out invites.
    if (req.method === "GET" && url.pathname === "/invite") {
      if (!isHost) return json(403, { error: "host_only", detail: "Only the host can invite people to this room." });
      return json(200, { invite: inviteWithKey(), joinCmd: joinCmd(), syncAvailable: Boolean(key), reach: reach(), tunnelNote: tunnelState?.reason || null });
    }

    // ── live sync ──
    if (req.method === "GET" && url.pathname === "/sync") {
      return json(200, sync ? sync.status() : { enabled: false, unavailable: "This invite has no sync key. Ask for a new invite link." });
    }
    if (req.method === "POST" && url.pathname === "/sync") {
      if (!sync) return json(409, { error: "no_key", detail: "This invite has no sync key. Ask for a new invite link." });
      const b = await readBody(req);
      sync.setEnabled(Boolean(b.on));
      log(`  live sync ${sync.enabled ? "on" : "off"}`);
      return json(200, sync.status());
    }
    if (req.method === "POST" && url.pathname === "/sync/offer") {
      // A teammate's changes you don't have: take them all, or not now.
      const b = await readBody(req);
      if (!sync || !sync.takeOffer(String(b.from || ""), b.take === true)) return json(404, { error: "no such offer" });
      return json(200, sync.status());
    }
    if (req.method === "POST" && url.pathname === "/sync/resolve") {
      const b = await readBody(req);
      if (!sync || !sync.resolve(String(b.file || ""), b.take === "theirs" ? "theirs" : "mine")) return json(404, { error: "no such conflict" });
      return json(200, sync.status());
    }

    // Sharing settings (host only): what people with the link can do, and
    // the room's password. A new password signs everyone out of the shared
    // app; they open the link again and type it.
    if (req.method === "POST" && url.pathname === "/sharing") {
      if (!isHost) return json(403, { error: "host_only", detail: "Only the host can change sharing." });
      const b = await readBody(req);
      const said = {
        edit: "comment and edit (they get a copy of the code)",
        comment: "comment only (your project isn't copied)",
        view: "only view (no comments; your project isn't copied)",
      };
      // One person: their own mode, or back to the link's (access null).
      if (typeof b.person === "string" && b.person && b.person.length <= 64) {
        const who = String(b.name ?? "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, 40) || "They";
        if (b.access === "edit" || b.access === "comment" || b.access === "view") {
          if (personAccess.get(b.person) !== b.access) log(`  ${who} can now ${said[b.access]}`);
          personAccess.set(b.person, b.access);
          if (personAccess.size > 200) personAccess.delete(personAccess.keys().next().value);
        } else if (personAccess.delete(b.person)) log(`  ${who} is back to what the link allows`);
        saveSharing();
        return json(200, sharingState());
      }
      if (b.access === "edit" || b.access === "comment" || b.access === "view") {
        if (b.access !== access) log(`  People with the link can now ${said[b.access]}`);
        access = b.access;
      }
      if ("password" in b) {
        const pw = typeof b.password === "string" ? b.password.trim() : "";
        if (pw && pw.length < 4) return json(400, { error: "short_password", detail: "Use at least 4 characters." });
        if (pw.length > 128) return json(400, { error: "long_password", detail: "Use at most 128 characters." });
        setPassword(pw);
        log(pw ? "  Password set: people need it to open the link or join" : "  Password removed");
      }
      saveSharing();
      return json(200, sharingState());
    }

    // Rename the room (host only). Everyone in it sees the new name at once.
    if (req.method === "POST" && url.pathname === "/room") {
      if (!isHost) return json(403, { error: "host_only", detail: "Only the host can rename this room." });
      const b = await readBody(req);
      const next = cleanRoomName(b.name) || cleanRoomName(opts.defaultRoomName || "") || roomId;
      rooms?.setName(next);
      roomName = next;
      noteRoomName();
      writePrefs({ ...readPrefs(), roomNames: { ...(readPrefs().roomNames || {}), [roomId]: next } });
      log(`  Room renamed to "${next}"`);
      return json(200, { name: next });
    }


    // "All my rooms" (the dock's ⋮ menu): what Friends.dev runs on this
    // computer, hosted or joined (from ~/.friends.dev/helpers), and the rooms
    // your account hosts on other computers (account-rooms.mjs).
    if (req.method === "GET" && url.pathname === "/rooms/mine") {
      const order = (r) => (r.here ? 0 : r.role === "host" ? 1 : 2);
      const here = runningHelpers()
        .map((h) => ({
          port: h.port,
          room: h.room || null,
          name: h.name || basename(h.root),
          role: h.role === "host" ? "host" : "joiner",
          folder: basename(h.root),
          started: Date.parse(h.started) || null,
          here: h.pid === process.pid,
        }))
        .sort((a, b) => order(a) - order(b) || (b.started || 0) - (a.started || 0));
      const key = accountKey();
      let account = key ? "ok" : "none";
      let elsewhere = [];
      if (key) {
        const list = await accountRooms(key, VERSION);
        if (!list) account = "offline";
        else {
          const hostedHere = new Set(here.filter((r) => r.role === "host").map((r) => r.room));
          elsewhere = list.filter((r) => !hostedHere.has(r.id))
            .map((r) => ({ id: r.id, name: r.name, machine: r.machine, started: r.started, stopping: Boolean(r.stopping) }));
        }
      }
      return json(200, { here, elsewhere, account, machine: machineName() });
    }

    // Stop one of them: { port } on this computer, { id } on another (through
    // the account; it stops at its next report, within 30 seconds).
    if (req.method === "POST" && url.pathname === "/rooms/mine/stop") {
      const b = await readBody(req);
      if (b.id) {
        const key = accountKey();
        if (!key) return json(401, { error: "no_account", detail: "Sign in to stop rooms on your other machines: npx friends.dev login" });
        try {
          await askRoomToStop(key, String(b.id), VERSION);
          return json(200, { stopping: true });
        } catch (err) {
          return err.status === 404
            ? json(404, { error: "not_found", detail: "That room isn't running anymore." })
            : json(502, { error: err.code || "api_failed", detail: "Couldn't reach your account. Try again." });
        }
      }
      const h = runningHelpers().find((x) => x.port === Number(b.port));
      if (!h) return json(404, { error: "not_found", detail: "That room isn't running anymore." });
      if (h.pid === process.pid) {
        json(200, { stopped: true, here: true });
        setTimeout(() => stopAsked("dock"), 150);
        return;
      }
      return (await stopOther(h))
        ? json(200, { stopped: true })
        : json(502, { error: "stop_failed", detail: "Couldn't stop it. Press Ctrl-C where it runs." });
    }

    // Another helper's "All my rooms" stopping this one. Local only, like
    // every route but the room's own.
    if (req.method === "POST" && url.pathname === "/stop") {
      json(200, { stopped: true });
      setTimeout(() => stopAsked("dock"), 150);
      return;
    }

    // Host only: stop and remove the room (the dock's ⋮ menu, after a
    // confirm). Everyone is let go and its comments and activity are deleted
    // (the room's file here). This project
    // forgets the room, so the next start opens a new one with a new link.
    // Files are never touched: edits already made stay in the source, and
    // live sync's backups stay in ~/.friends.dev/sync. Then Friends.dev stops
    // (opts.onRemoved, once the answer is on its way).
    if (req.method === "POST" && url.pathname === "/room/delete") {
      if (!isHost) return json(403, { error: "host_only", detail: "Only the host can remove this room." });
      if (removingRoom) return json(409, { error: "removing", detail: "The room is already being removed." });
      removingRoom = true;
      if (rooms) {
        rooms.closeAll(4404, "room removed");
        roomStore.remove(roomId);
      }
      forgetRoom();
      json(200, { removed: true });
      if (opts.onRemoved) setTimeout(() => opts.onRemoved(), 150);
      else log("  Room removed: its comments and activity are deleted. Your files are unchanged.");
      return;
    }

    // Host only: email the invite. The Friends.dev API sends it (the same look
    // as every Friends.dev email), with this machine's account key; replies go
    // to the host's account email. No key or no API: the dock falls back to
    // the mail app.
    if (req.method === "POST" && url.pathname === "/invite/email") {
      if (!isHost) return json(403, { error: "host_only", detail: "Only the host can invite people to this room." });
      const license = [process.env.FRIENDS_KEY, readPrefs().license].map((k) => String(k || "").trim()).find((k) => /^fd_[0-9a-f]{40}$/.test(k));
      if (!license) return json(401, { error: "no_account", detail: "Sign in to send invites: npx friends.dev login" });
      const b = await readBody(req);
      const to = Array.isArray(b.to) ? b.to.slice(0, 20).map(String) : [];
      const api = (process.env.FRIENDS_API || "https://api.friends.dev").replace(/\/$/, "");
      try {
        const r = await fetch(api + "/invite", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: "Bearer " + license, "user-agent": `friends.dev/${VERSION}` },
          body: JSON.stringify({ to, name: me.name, room: roomName, command: joinCmd(), reach: reach() }),
          signal: AbortSignal.timeout(10_000),
        });
        const out = await r.json().catch(() => ({}));
        if (r.ok) log(`  Invite emailed to ${(out.sent || []).length + (out.skipped || []).length} ${to.length === 1 ? "person" : "people"}`);
        return json(r.status, out);
      } catch {
        return json(502, { error: "send_failed", detail: "Couldn't reach Friends.dev." });
      }
    }

    // The dock's Retry after "This room is full": try the room again.
    if (req.method === "POST" && url.pathname === "/room/rejoin") {
      if (removedBy !== 4429) return json(200, { rejoining: false });
      removedBy = 0;
      backoff = 500;
      connect();
      return json(200, { rejoining: true });
    }

    // Host only: remove someone from the room, or block them until you stop.
    if (req.method === "POST" && url.pathname === "/room/remove") {
      if (!isHost) return json(403, { error: "host_only", detail: "Only the host can remove people." });
      const b = await readBody(req);
      const id = typeof b.id === "string" ? b.id.slice(0, 40) : "";
      if (!id) return json(400, { error: "no_id", detail: "Who should be removed?" });
      if (id === me.id) return json(400, { error: "self", detail: "You can't remove yourself." });
      const block = b.block === true;
      const closed = rooms.remove(id, { block });
      log(`  ${block ? "Blocked" : "Removed"} ${id} (${closed} ${closed === 1 ? "connection" : "connections"})`);
      return json(200, { closed, blocked: block });
    }

    // Feedback from the overlay's settings, passed on to the Friends.dev API
    // (the same endpoint as the site's ⋮ menu). Sent from here, so the page's
    // origin doesn't matter; nothing is kept on this machine.
    if (req.method === "POST" && url.pathname === "/feedback") {
      const r = await forwardFeedback(await readBody(req));
      return json(r.status, r.body);
    }

    if (req.method === "POST" && url.pathname === "/me") {
      const b = await readBody(req);
      if (typeof b.name === "string" && b.name.trim()) me.name = b.name.trim().slice(0, 32);
      if (typeof b.color === "string" && /^#[0-9a-f]{6}$/i.test(b.color)) me.color = b.color;
      if (typeof b.agentChoice === "string" && (AGENT_LABELS[b.agentChoice] || b.agentChoice === "auto")) me.agentChoice = b.agentChoice;
      me.agent = effectiveAgent();
      if (!asUser && !linkedAs) { writePrefs({ ...readPrefs(), me }); Object.assign(ownSelf, { name: me.name, color: me.color }); }
      send({ t: "user", user: me });
      return json(200, { me });
    }
    if (req.method === "POST" && url.pathname === "/agent/point") {
      const b = await readBody(req);
      if (!b.selector && !b.text) return json(400, { error: "pass a CSS selector or visible text" });
      // Working on it (the box and the thinking orb) unless it only points.
      const msg = emitAgent({
        state: b.looking ? "pointing" : "thinking",
        pointedAt: Date.now(),
        selector: String(b.selector || "").slice(0, 300),
        target: String(b.text || "").slice(0, 120),
        message: String(b.message || "").slice(0, 140),
        file: String(b.file || "").slice(0, 200),
        component: "", text: [], classes: [], ids: [], selectors: [],
      }, b.agent);
      if (!msg) return json(409, { error: "no agent set — pick one in the browser" });
      return json(200, { ok: true, shownAs: `${me.name}'s ${msg.agent.label}` });
    }
    if (req.method === "POST" && url.pathname === "/agent/status") {
      const b = await readBody(req);
      const st = ["editing", "thinking", "done", "pointing"].includes(b.state) ? b.state : "thinking";
      // Done: the element it pointed at no longer holds its next edits.
      const msg = emitAgent({ state: st, message: String(b.message || "").slice(0, 140), ...(st === "done" ? { pointedAt: 0 } : {}) }, b.agent);
      if (!msg) return json(409, { error: "no agent set — pick one in the browser" });
      return json(200, { ok: true });
    }
    // ── comments (for agents, via MCP) ──
    if (req.method === "GET" && url.pathname === "/comments") {
      const all = url.searchParams.get("resolved") === "1";
      const threads = [...state.threads.values()]
        .filter((t) => all || !t.resolved)
        .map((t) => ({
          thread: t.id,
          page: t.page?.path || "/",
          element: [t.target?.tag, t.target?.label].filter(Boolean).join(" · "),
          selector: t.anchor?.s || "",
          resolved: Boolean(t.resolved),
          comments: t.comments.map((c) => ({
            from: c.agent ? `${c.by.name}'s ${c.agent.label}` : c.by.name,
            text: c.text,
            at: new Date(c.at).toISOString(),
          })),
        }));
      return json(200, { threads });
    }
    if (req.method === "POST" && (url.pathname === "/comments/reply" || url.pathname === "/comments/resolve")) {
      const b = await readBody(req);
      if (!state.threads.has(b.thread)) return json(404, { error: "no such comment thread (list them with multiplayer_comments)" });
      const k = currentAgentKey(b.agent);
      const agent = k ? { key: k, label: AGENT_LABELS[k] } : null;
      if (url.pathname === "/comments/reply") {
        if (!String(b.text || "").trim()) return json(400, { error: "pass the reply text" });
        send({ t: "comment", op: "reply", thread: b.thread, text: String(b.text).slice(0, 1000), agent });
      }
      if (url.pathname === "/comments/resolve" || b.resolve) send({ t: "comment", op: "resolve", thread: b.thread, resolved: b.resolved !== false, agent });
      return json(200, { ok: true });
    }
    if (req.method === "GET" && (url.pathname === "/" || url.pathname.startsWith("/r/"))) {
      serveRoomPage(res, url.pathname.startsWith("/r/") ? url.pathname.split("/")[2] : null, local);
      return;
    }
    json(404, { error: "not found" });
  });

  // ── tunnel: a second, public-only server for cloudflared ──────────────────
  // It listens on 127.0.0.1 only, and serves the room socket, this room's
  // invite page, the design files and /health, plus, when the host shares
  // their app, the app itself to guests holding the access cookie (see
  // app-proxy.mjs). Nothing local-only (config, who's here, agents, sync) can
  // be reached through the tunnel, whatever headers the visitor sends.
  let publicServer = null;
  let tunnel = null;
  let tunnelSettled;
  const tunnelReady = new Promise((r) => { tunnelSettled = r; });
  if (tunnelState) {
    const appProxy = createAppProxy({ target: () => appOrigin, helperPort: port });
    const own = (res, code, type, body, extra = {}) => {
      res.writeHead(code, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff", ...extra });
      res.end(body);
    };
    publicServer = createServer(async (req, res) => {
      const url = new URL(req.url, "http://localhost");
      const get = req.method === "GET" || req.method === "HEAD";
      if (url.pathname === "/health" && get) return own(res, 200, "application/json", JSON.stringify({ ok: true }));
      if (url.pathname.startsWith("/__friends/")) {
        if (serveDesign(req, url, res)) return;
        // The guest overlay, for pages of the shared app.
        if (url.pathname === "/__friends/mp.js" && get) {
          if (!sharing() || !hasAccess(req) || !tunnelState?.url) return own(res, 403, "text/javascript", "/* Friends.dev: open the invite link first */");
          return serveOverlay(res, guestConfig(tunnelState.url), `${tunnelState.url}/__friends/design`);
        }
        // The invite page trades the token worked out from #k= for a cookie.
        if (url.pathname === "/__friends/access" && req.method === "POST") {
          const b = await readBody(req, 1024);
          if (!sharing() || !same(b.token, tokens.app)) return own(res, 403, "application/json", JSON.stringify({ error: passwordOn ? "wrong_password" : "wrong_link" }));
          return own(res, 200, "application/json", JSON.stringify({ ok: true, path: hostPath(), app: Boolean(appOrigin) }), {
            "set-cookie": `${ACCESS_COOKIE}=${tokens.app}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=86400`,
          });
        }
        // Feedback from a guest's overlay (people with the invite link only).
        if (url.pathname === "/__friends/feedback" && req.method === "POST") {
          if (!sharing() || !hasAccess(req)) return own(res, 403, "application/json", JSON.stringify({ error: "no_access" }));
          const r = await forwardFeedback(await readBody(req, 8192));
          return own(res, r.status, "application/json", JSON.stringify(r.body));
        }
        return own(res, 404, "text/plain", "not found");
      }
      if (get && ownRoomPage(url)) { serveRoomPage(res, roomId, false); return; }
      if (sharing()) {
        if (hasAccess(req)) { appProxy.web(req, res); return; }
        return own(res, 403, "text/html; charset=utf-8", guestPage("Open the invite link", "This app is shared through Friends.dev. Open the whole invite link you were sent: the part after # is the key."));
      }
      if (get && serveDesign(req, url, res)) return;
      own(res, 404, "text/plain", "not found");
    });
    const otherUpgrade = (req, socket, head) => {
      // The shared app's own sockets (hot reload), for guests with access.
      if (sharing() && hasAccess(req)) { appProxy.upgrade(req, socket, head); return; }
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
    };
    if (rooms) rooms.attach(publicServer, otherUpgrade);
    else publicServer.on("upgrade", otherUpgrade);
    publicServer.listen(0, "127.0.0.1", () => {
      let lastUrl = null;
      tunnel = startTunnel({
        port: publicServer.address().port,
        log,
        onChange: (st) => {
          tunnelState = st;
          announceLive();
          if (st.state === "on" && lastUrl && st.url !== lastUrl) log(`  Tunnel restarted with a new address. New invite: ${joinCmd()}`);
          if (st.state === "on") lastUrl = st.url;
          if (st.state === "off" && st.reason) log(`  Tunnel off: ${st.reason}`);
          if (st.state !== "starting") tunnelSettled(st);
        },
      });
    });
  } else tunnelSettled(null);

  const stopBots = bots ? startBots(roomWsForHelper) : null;

  // The account key on this computer: the one this run hosts with, else the
  // saved one. Joining needs none, so a joiner may have none.
  function accountKey() {
    return [opts.accountKey, process.env.FRIENDS_KEY, readPrefs().license].map((k) => String(k || "").trim()).find((k) => /^fd_[0-9a-f]{40}$/.test(k)) || null;
  }

  // "All my rooms" stopped this room: from the dock here or on another
  // computer, or from the account page. It stops as on Ctrl-C.
  let stopAskedOnce = false;
  function stopAsked(from) {
    if (stopAskedOnce) return;
    stopAskedOnce = true;
    log(from === "account"
      ? "\n  Stopped from All my rooms (your account page on friends.dev, or the dock on another machine)."
      : "\n  Stopped from All my rooms in the dock.");
    if (opts.onStop) opts.onStop();
    else stop();
  }

  // Another helper on this computer, asked to stop. One from before /stop
  // gets the signal Ctrl-C sends, once its port still answers as Friends.dev.
  async function stopOther(h) {
    try {
      const r = await fetch(`http://127.0.0.1:${h.port}/stop`, { method: "POST", signal: AbortSignal.timeout(3000) });
      if (r.ok) return true;
      if (r.status !== 404) return false;
    } catch {}
    try {
      const r = await fetch(`http://127.0.0.1:${h.port}/health`, { signal: AbortSignal.timeout(2000) });
      if (!(await r.json()).ok) return false;
      process.kill(h.pid, "SIGINT");
      return true;
    } catch { return false; }
  }

  async function stop() {
    unregister();
    await report?.end();
    for (const [id, m] of lastByAgent) send({ ...m, id, state: "gone" });
    await new Promise((r) => setTimeout(r, 120));
    stopBots?.();
    watcher.close();
    try { ws?.removeAllListeners("close"); ws?.close(); } catch {}
    rooms?.close();
    tunnel?.stop();
    publicServer?.close();
    server.close();
  }

  return {
    port, me, lan, stop, watcher, config, reach, tunnelReady,
    // Joiners: resolves once the room is reached; why it isn't, meanwhile.
    roomReached, roomProblem,
    get connected() { return state.connected; },
    get hostApp() { return hostApp(); },
    get roomName() { return roomName; },
    get invite() { return invite(); },
    get joinCmd() { return joinCmd(); },
    sync: () => sync,
  };
}
