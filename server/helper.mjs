// The local helper — one per person, on http://localhost:7340.
//
//  • serves the overlay script (/mp.js) your page loads
//  • hosts the room (when you started it) or connects to a teammate's room
//  • watches your project and turns file edits into agent-cursor events
//  • gives your coding agent a tiny HTTP API (used by the MCP server) to point
//    its cursor at an element and post a status line

import { createServer } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir, networkInterfaces } from "node:os";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import { attachRooms, fileStore } from "./room.mjs";
import { isLocalHostname, roomOriginAllowed } from "./origins.mjs";
import { startWatcher } from "./watch.mjs";
import { agentDetector, hostAgent, AGENT_LABELS } from "./agents.mjs";
import { startBots } from "./bots.mjs";
import { createSync, validKey } from "./sync.mjs";
import { startTunnel } from "./tunnel.mjs";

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
export function writePrefs(p) {
  try { writeFileSync(PREFS, JSON.stringify(p, null, 2) + "\n"); } catch {}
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
const isLoopback = (addr) => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(addr);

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

  // Your identity. The browser can change it from the join card.
  // The agent is detected (agent CLIs running in this folder) unless you
  // picked one in the join card: agentChoice is "auto" or an agent key.
  const detected = hostAgent() || null;
  const choice = prefs.me?.agentChoice;
  const me = {
    id: prefs.me?.id || createHash("sha1").update(homedir() + Math.random()).digest("hex").slice(0, 12),
    name: opts.name || prefs.me?.name || "You",
    color: prefs.me?.color || null,
    agentChoice: choice && (AGENT_LABELS[choice] || choice === "auto") ? choice : "auto",
    agent: null,
  };
  if (!me.color) me.color = colorFor(me.id);

  const detectAgents = agentDetector(root);
  const effectiveAgent = () => (me.agentChoice !== "auto" ? me.agentChoice : detectAgents()[0] || detected || "none");
  me.agent = effectiveAgent();
  writePrefs({ ...prefs, me });
  const server = createServer();
  const rooms = hosting
    ? attachRooms(server, {
        onlyRoom: roomId,
        store: fileStore(join(homedir(), ".friends.dev", "rooms")),
        // Your dev pages, teammates' dev pages (through the tunnel or on your
        // network) and helpers. Not other websites you have open.
        allowOrigin: (origin) => roomOriginAllowed(origin, OWN),
      })
    : null;
  const port = await listen(server, wantPort);
  const lan = lanAddress();

  const inviteHost = remote ? remote.host : `${lan || "localhost"}:${port}`;
  const inviteProto = remote ? remote.protocol : "http:";
  const lanInvite = `${inviteProto}//${inviteHost}/r/${roomId}`;
  const roomWsForBrowser = remote
    ? `${remote.protocol === "https:" ? "wss:" : "ws:"}//${remote.host}/r/${roomId}/ws`
    : `ws://localhost:${port}/r/${roomId}/ws`;
  const roomWsForHelper = remote ? roomWsForBrowser : `ws://127.0.0.1:${port}/r/${roomId}/ws`;
  // The room key rides in the #fragment: browsers never send it to a server,
  // so the relay (or anyone who only knows the room id) can't read synced code.
  const key = validKey(opts.key) ? opts.key : null;
  // A hosted local room can be reached from anywhere through a Cloudflare
  // tunnel; the invite switches to the tunnel's https address once it's up.
  let tunnelState = opts.tunnel && hosting ? { state: "starting", url: null } : null;
  const invite = () => (tunnelState?.url ? `${tunnelState.url}/r/${roomId}` : lanInvite);
  const inviteWithKey = () => (key ? `${invite()}#k=${key}` : invite());
  const joinCmd = () => `npx friends.dev join ${inviteWithKey()}`;
  // Who can join: "cloud" (relay), "anywhere" (tunnel, or joined through
  // one), "starting" (tunnel coming up), or "network" (same network only).
  const reach = () => {
    if (opts.cloud) return "cloud";
    if (remote) return remote.protocol === "https:" ? "anywhere" : "network";
    if (tunnelState) return tunnelState.state === "on" ? "anywhere" : tunnelState.state === "starting" ? "starting" : "network";
    return "network";
  };
  let sync = null;

  // ── room connection (keeps presence for /who, sends agent events) ──────────
  let ws = null;
  let state = { peers: [], agents: new Map(), threads: new Map(), connected: false };
  let backoff = 500;
  const outbox = [];
  const send = (m) => {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(m));
    else { outbox.push(m); if (outbox.length > 20) outbox.shift(); }
  };
  function connect() {
    ws = new WebSocket(roomWsForHelper);
    ws.on("open", () => {
      backoff = 500;
      state.connected = true;
      ws.send(JSON.stringify({ t: "hello", role: "helper", user: me }));
      while (outbox.length) ws.send(JSON.stringify(outbox.shift()));
      // Offer teammates what you changed since your last commit.
      sync?.offerChanges();
    });
    ws.on("message", (raw) => {
      let m;
      try { m = JSON.parse(raw); } catch { return; }
      if (m.t === "welcome") {
        state.peers = m.peers;
        state.agents = new Map(m.agents.map((a) => [a.id, a]));
        state.threads = new Map();
      } else if (m.t === "threads") {
        for (const t of m.threads || []) state.threads.set(t.id, t);
      } else if (m.t === "thread") {
        if (m.deleted) state.threads.delete(m.id);
        else if (m.thread) state.threads.set(m.thread.id, m.thread);
      } else if (m.t === "join") state.peers.push(m.peer);
      else if (m.t === "leave") state.peers = state.peers.filter((p) => p.conn !== m.conn);
      else if (m.t === "user") {
        const p = state.peers.find((x) => x.conn === m.conn);
        if (p) p.user = m.user;
      } else if (m.t === "page") {
        const p = state.peers.find((x) => x.conn === m.conn);
        if (p) p.page = m.page;
      } else if (m.t === "agent") {
        if (m.state === "gone") state.agents.delete(m.id);
        else state.agents.set(m.id, m);
      } else if (m.t === "sync") {
        sync?.onRemote(m);
      } else if (m.t === "helper") {
        // A teammate's helper (re)joined: offer it your changes.
        sync?.offerChanges();
      }
    });
    ws.on("close", () => {
      state.connected = false;
      setTimeout(connect, backoff);
      backoff = Math.min(backoff * 2, 8000);
    });
    ws.on("error", () => {});
  }
  connect();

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
    if (msg.state === "editing") {
      doneTimers.set(id, setTimeout(() => {
        const cur = lastByAgent.get(id);
        if (cur && cur.state === "editing") emitAgent({ state: "done" }, key);
      }, 5000));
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
      const msg = emitAgent({
        state: "editing", message: "", selector: "", target: "",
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
    });
    if (opts.sync) sync.setEnabled(true);
  }

  // ── HTTP ───────────────────────────────────────────────────────────────────
  const clientJs = () => readFileSync(join(PKG_ROOT, "client/mp.js"), "utf8");
  // The Refine design system and the Pro motion drivers ship with the overlay,
  // from this machine: the CSS is inlined into /mp.js (font URLs made absolute),
  // and /design serves the same files plus a page that shows them.
  const DESIGN_DIR = join(PKG_ROOT, "client/design");
  const DESIGN_TYPES = { ".css": "text/css; charset=utf-8", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".html": "text/html; charset=utf-8" };
  const designCss = () => readFileSync(join(DESIGN_DIR, "refine.css"), "utf8")
    .replace(/url\("fonts\//g, `url("http://localhost:${port}/design/fonts/`);
  const motionJs = () => readFileSync(join(PKG_ROOT, "client/motion/smoky-dissolve.js"), "utf8");
  const landing = () => readFileSync(join(PKG_ROOT, "client/landing.html"), "utf8");

  // Served inside /mp.js, which any page can load with a <script> tag, so it
  // must hold nothing secret: the invite command (with the room key) is only
  // available from /invite, which checks the caller's origin.
  function config() {
    return {
      version: VERSION,
      room: roomId,
      roomWs: roomWsForBrowser,
      helper: `http://localhost:${port}`,
      invite: lanInvite,
      joinCmd: `npx friends.dev join ${lanInvite}`,
      reach: reach(),
      syncAvailable: Boolean(key),
      hosting: Boolean(hosting),
      cloud: Boolean(opts.cloud),
      upgrade: "https://transitions.dev/pro.html",
      me: { ...me, agent: effectiveAgent(), hostAgent: detected },
      agents: AGENT_LABELS,
      running: detectAgents(),
    };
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
    return {
      room: roomId, invite: invite(), reach: reach(), you: me.name, people: [...people.values()], agents,
      liveSync: s ? { on: s.enabled, conflicts: s.conflicts.map((c) => c.file) } : { on: false, available: false },
    };
  }

  // Design files are public and static (CSS, the font, the reference page).
  function serveDesign(req, url, res) {
    if (req.method !== "GET" || !/^\/design(\/[a-z0-9._-]+)*\/?$/i.test(url.pathname) || url.pathname.includes("..")) return false;
    const rel = url.pathname.replace(/^\/design\/?/, "") || "index.html";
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
      : { room: roomId, viewingRoom, cloud: Boolean(opts.cloud), reach: reach(), hosting: false, version: VERSION };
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
      res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" });
      const design = { css: designCss(), font: `http://localhost:${port}/design/fonts/InterVariable-latin.woff2` };
      res.end(`window.__MP_CONFIG = ${JSON.stringify(config())};\nwindow.__MP_DESIGN = ${JSON.stringify(design)};\n${motionJs()}\n${clientJs()}`);
      return;
    }
    if (req.method === "GET" && url.pathname === "/config") return json(200, config());
    if (req.method === "GET" && url.pathname === "/health") return json(200, { ok: true, version: VERSION });
    if (req.method === "GET" && url.pathname === "/who") return json(200, who());
    if (req.method === "GET" && url.pathname === "/agents") return json(200, { running: detectAgents() });
    // The full invite (with the room key). Origin-checked JSON, never in /mp.js.
    if (req.method === "GET" && url.pathname === "/invite") {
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

    if (req.method === "POST" && url.pathname === "/me") {
      const b = await readBody(req);
      if (typeof b.name === "string" && b.name.trim()) me.name = b.name.trim().slice(0, 32);
      if (typeof b.color === "string" && /^#[0-9a-f]{6}$/i.test(b.color)) me.color = b.color;
      if (typeof b.agentChoice === "string" && (AGENT_LABELS[b.agentChoice] || b.agentChoice === "auto")) me.agentChoice = b.agentChoice;
      me.agent = effectiveAgent();
      writePrefs({ ...readPrefs(), me });
      send({ t: "user", user: me });
      return json(200, { me });
    }
    if (req.method === "POST" && url.pathname === "/agent/point") {
      const b = await readBody(req);
      if (!b.selector && !b.text) return json(400, { error: "pass a CSS selector or visible text" });
      const msg = emitAgent({
        state: "pointing",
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
      const msg = emitAgent({ state: st, message: String(b.message || "").slice(0, 140) }, b.agent);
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
  // invite page, the design files and /health. Everything else is a 404, so
  // nothing local-only can be reached through the tunnel, whatever headers
  // the visitor sends.
  let publicServer = null;
  let tunnel = null;
  let tunnelSettled;
  const tunnelReady = new Promise((r) => { tunnelSettled = r; });
  if (tunnelState) {
    publicServer = createServer((req, res) => {
      const url = new URL(req.url, "http://localhost");
      res.setHeader("x-content-type-options", "nosniff");
      if (req.method !== "GET") { res.writeHead(405).end(); return; }
      if (url.pathname === "/health") { res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true })); return; }
      if (serveDesign(req, url, res)) return;
      if (ownRoomPage(url)) { serveRoomPage(res, roomId, false); return; }
      res.writeHead(404, { "content-type": "text/plain" }).end("not found");
    });
    rooms.attach(publicServer);
    publicServer.listen(0, "127.0.0.1", () => {
      let lastUrl = null;
      tunnel = startTunnel({
        port: publicServer.address().port,
        log,
        onChange: (st) => {
          tunnelState = st;
          if (st.state === "on" && lastUrl && st.url !== lastUrl) log(`  Tunnel restarted with a new address. New invite: ${joinCmd()}`);
          if (st.state === "on") lastUrl = st.url;
          if (st.state === "off" && st.reason) log(`  Tunnel off: ${st.reason}`);
          if (st.state !== "starting") tunnelSettled(st);
        },
      });
    });
  } else tunnelSettled(null);

  const stopBots = bots ? startBots(roomWsForHelper) : null;

  async function stop() {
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
    get invite() { return invite(); },
    get joinCmd() { return joinCmd(); },
    sync: () => sync,
  };
}
