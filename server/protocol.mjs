// Room protocol of the local room (server/room.mjs). Pure: no Node or
// Workers APIs beyond the global Web Crypto.
//
// Messages are small JSON objects keyed by `t`:
//   in  : hello | cursor | chat | user | page | agent | comment | sync | bye
//         | leave-room (room.mjs: closes this person's other tabs too)
//         | unlink (room.mjs: a helper joined as you isn't yours)
//   out : welcome | threads | join | helper | leave | cursor | chat | user | page | agent
//         | thread | activity | sync | room
//         | you-are (room.mjs: to a helper, the person it joins as) | linked
//
// The room's name (`welcome.name`, then `room` when it changes) is set only by
// the host, through its own helper. No peer message can change it.

export const ROOM_ID = /^[a-z0-9-]{4,40}$/;
// Live-sync messages carry encrypted file contents; everything else is tiny.
// 1 MB keeps under the Cloudflare WebSocket message limit (1 MiB).
export const MAX_MESSAGE = 1_000_000;
const MAX_SMALL = 32 * 1024;
export const AGENT_TTL = 90_000;

const WORDS = ["amber", "coral", "lilac", "mint", "neon", "ocean", "peach", "plum", "sky", "sun"];

export function randomHex(bytes) {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

// 40 bits: the id only names the room; the key in the invite link guards it.
export function newRoomId(bytes = 5) {
  const w = WORDS[crypto.getRandomValues(new Uint8Array(1))[0] % WORDS.length];
  return `${w}-${randomHex(bytes)}`;
}

export const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u001f]/g, "").slice(0, n);
// A room's display name: one line, 60 characters at most.
export const cleanRoomName = (s) => clean(s, 120).replace(/\s+/g, " ").trim().slice(0, 60);
const COLOR = /^#[0-9a-f]{6}$/i;

export function cleanUser(u = {}) {
  return {
    id: clean(u.id, 40) || randomHex(6),
    name: clean(u.name, 32).trim() || "Guest",
    color: COLOR.test(u.color) ? u.color : "#0071e2",
    agent: clean(u.agent, 16),
  };
}

// The host's address from anywhere (their tunnel): an https origin, nothing
// else. null: none (yet).
export function cleanLive(u) {
  if (typeof u !== "string" || u.length > 200) return null;
  try {
    const x = new URL(u);
    return x.protocol === "https:" && x.origin === u.replace(/\/$/, "") && !x.username ? x.origin : null;
  } catch { return null; }
}

export function cleanPage(p = {}) {
  return { path: clean(p?.path, 300), title: clean(p?.title, 120) };
}

export function cleanAnchor(a) {
  if (!a || typeof a !== "object") return null;
  const num = (v) => (Number.isFinite(+v) ? Math.max(-1, Math.min(2, +v)) : 0);
  return {
    s: clean(a.s, 400),
    i: Number.isInteger(a.i) ? Math.max(0, Math.min(500, a.i)) : 0,
    rx: num(a.rx), ry: num(a.ry), fx: num(a.fx), fy: num(a.fy),
  };
}

// What someone picks to comment on: the element they point at with C
// ("pick") or the one their open draft is on ("draft").
export function cleanPick(c) {
  if (!c || typeof c !== "object" || typeof c.s !== "string" || !c.s) return null;
  return { m: c.m === "draft" ? "draft" : "pick", s: clean(c.s, 400) };
}

const STATES = ["editing", "pointing", "thinking", "done", "idle", "gone"];

export function cleanAgent(m) {
  const arr = (v, n, len) => (Array.isArray(v) ? v.slice(0, n).map((x) => clean(x, len)).filter(Boolean) : []);
  return {
    t: "agent",
    id: clean(m.id, 64),
    user: cleanUser(m.user),
    agent: { key: clean(m.agent?.key, 16), label: clean(m.agent?.label, 32) || "Agent" },
    state: STATES.includes(m.state) ? m.state : "editing",
    file: clean(m.file, 200),
    component: clean(m.component, 80),
    line: Number.isInteger(m.line) ? m.line : null,
    message: clean(m.message, 140),
    selector: clean(m.selector, 300),
    target: clean(m.target, 120),
    text: arr(m.text, 16, 80),
    classes: arr(m.classes, 12, 60),
    ids: arr(m.ids, 6, 60),
    selectors: arr(m.selectors, 12, 120),
    ts: Date.now(),
  };
}

// ── comments and activity ─────────────────────────────────────────────────────
// Comments are threads pinned to an element (the same anchor as a cursor:
// selector path + where inside it) on a page. The room keeps them, plus a short
// activity log, and sends both to everyone who joins.
export const MAX_THREADS = 300;
const MAX_COMMENTS = 60;
const MAX_ACTIVITY = 200;
const MAX_TEXT = 1000;
const THREAD_CHUNK = 60_000; // characters of threads per message on join

// Like clean(), but keeps line breaks.
const cleanText = (s, n) => String(s ?? "").replace(/[\u0000-\u0009\u000b-\u001f]/g, "").slice(0, n).trim();
const person = (u) => ({ id: u.id, name: u.name, color: u.color });

export function newComments() {
  return { threads: new Map(), activity: [] };
}

function cleanTarget(t) {
  return { tag: clean(t?.tag, 24), label: clean(t?.label, 80) };
}

function addActivity(room, item) {
  const c = room.comments;
  const entry = { id: randomHex(5), at: Date.now(), ...item };
  c.activity.push(entry);
  if (c.activity.length > MAX_ACTIVITY) c.activity.splice(0, c.activity.length - MAX_ACTIVITY);
  room.commentsChanged(null);
  room.broadcast({ t: "activity", item: entry }, false);
}

// Threads go out after `welcome`, in chunks, so a busy room never makes one
// oversized message.
export function threadMessages(comments) {
  const out = [];
  let batch = [];
  let size = 0;
  for (const th of comments.threads.values()) {
    const n = JSON.stringify(th).length;
    if (batch.length && size + n > THREAD_CHUNK) { out.push({ t: "threads", threads: batch }); batch = []; size = 0; }
    batch.push(th);
    size += n;
  }
  out.push({ t: "threads", threads: batch, done: true });
  return out;
}

function handleComment(peer, msg, room) {
  const c = room.comments;
  if (!c || peer.role === "viewer") return;
  const by = person(peer.user);
  // Only a person's helper speaks for their agent (MCP replies).
  const agent = peer.role === "helper" && msg.agent ? { key: clean(msg.agent.key, 16), label: clean(msg.agent.label, 32) || "Agent" } : null;
  const text = cleanText(msg.text, MAX_TEXT);
  const th = typeof msg.thread === "string" ? c.threads.get(msg.thread) : null;
  const at = Date.now();
  const send = (t) => { room.commentsChanged(t.id); room.broadcast({ t: "thread", thread: t }, false); };

  switch (msg.op) {
    case "new": {
      if (!text || c.threads.size >= MAX_THREADS) return;
      const t = {
        id: randomHex(6),
        page: cleanPage(msg.page),
        anchor: cleanAnchor(msg.anchor),
        target: cleanTarget(msg.target),
        by, at, resolved: false,
        comments: [{ id: randomHex(5), by, agent, text, at }],
      };
      c.threads.set(t.id, t);
      send(t);
      addActivity(room, { kind: "comment", by, agent, thread: t.id, text: text.slice(0, 140), target: t.target, page: t.page.path });
      return;
    }
    case "reply": {
      if (!th || !text || th.comments.length >= MAX_COMMENTS) return;
      th.comments.push({ id: randomHex(5), by, agent, text, at });
      send(th);
      addActivity(room, { kind: "reply", by, agent, thread: th.id, text: text.slice(0, 140), target: th.target, page: th.page.path });
      return;
    }
    case "resolve": {
      if (!th) return;
      th.resolved = Boolean(msg.resolved);
      th.resolvedBy = th.resolved ? by : null;
      send(th);
      addActivity(room, { kind: th.resolved ? "resolve" : "reopen", by, agent, thread: th.id, target: th.target, page: th.page.path });
      return;
    }
    case "edit": {
      const cm = th && th.comments.find((x) => x.id === msg.comment);
      if (!cm || cm.by.id !== by.id || !text) return;
      cm.text = text;
      cm.edited = at;
      send(th);
      return;
    }
    case "delete": {
      if (!th) return;
      const i = msg.comment ? th.comments.findIndex((x) => x.id === msg.comment) : 0;
      if (i < 0 || th.comments[i].by.id !== by.id) return;
      if (i > 0) { th.comments.splice(i, 1); send(th); return; }
      // Deleting the first comment deletes the thread, and its activity.
      c.threads.delete(th.id);
      c.activity = c.activity.filter((a) => a.thread !== th.id);
      room.commentsChanged(th.id);
      room.broadcast({ t: "thread", id: th.id, deleted: true }, false);
      return;
    }
  }
}

export function parse(raw) {
  const s = typeof raw === "string" ? raw : String(raw);
  if (s.length > MAX_MESSAGE) return null;
  try {
    const m = JSON.parse(s);
    if (!m || typeof m.t !== "string") return null;
    if (m.t !== "sync" && s.length > MAX_SMALL) return null;
    return m;
  } catch {
    return null;
  }
}

// One step of the room state machine, independent of transport.
//   peer   : this connection's state ({ conn, role, user, page }) or null
//   msg    : parsed incoming message
//   room   : { snapshot() (peers, helpers, agents, name), broadcast(msg, exceptSelf?), broadcastHelpers(msg) (never to self),
//              reply(msg), setAgent(a), dropAgent(id), roomId,
//              comments ({ threads: Map, activity: [] }, or null), commentsChanged(threadId | null) }
// Returns the (possibly new) peer state.
export function handle(peer, msg, room) {
  if (msg.t === "hello" && !peer) {
    const p = {
      conn: randomHex(5),
      // browser = a person's tab · helper = a person's local helper (live
      // sync, agent events) · viewer = a tab that hasn't joined yet (silent)
      role: ["helper", "viewer"].includes(msg.role) ? msg.role : "browser",
      user: cleanUser(msg.user),
      page: cleanPage(msg.page),
    };
    // The host's own helper, as the room checked it when it connected (the
    // helper's own secret). Never taken from the message, so nobody else can claim it. Joiners use
    // it to tell whether the host is online.
    if (p.role === "helper" && room.verifiedHost) p.host = true;
    // A joiner's helper that came without --as may be told who it is
    // (room.mjs link); one that already was says so (its person's tabs
    // then offer "Not mine").
    if (p.role === "helper" && !p.host && msg.link === true) p.linkable = true;
    if (p.role === "helper" && !p.host && msg.linked === true) p.linked = true;
    const activity = room.comments ? room.comments.activity.slice(-80) : [];
    room.reply({ t: "welcome", you: p.conn, room: room.roomId, ...room.snapshot(p.conn), activity });
    if (room.comments) for (const m of threadMessages(room.comments)) room.reply(m);
    if (p.role === "browser") room.broadcast({ t: "join", peer: { conn: p.conn, user: p.user, page: p.page, cursor: null } }, true);
    else if (p.role === "helper") {
      room.broadcast({ t: "helper", conn: p.conn, user: p.user, ...(p.host ? { host: true } : {}) }, true);
      // One helper per person, so this is "a person joined" (tabs come and go).
      if (room.comments) addActivity(room, { kind: "join", by: person(p.user) });
    }
    return p;
  }
  if (!peer) return peer;
  switch (msg.t) {
    case "cursor":
      {
        const pick = cleanPick(msg.c);
        const a = cleanAnchor(msg.a);
        const p = clean(msg.p, 300);
        // Kept so someone who joins (or reloads) sees this cursor right away,
        // not only after it next moves.
        peer.cursor = a;
        peer.cursorPath = p;
        peer.pick = pick || null;
        room.broadcast({ t: "cursor", conn: peer.conn, a, p, ...(pick ? { c: pick } : {}) }, true);
      }
      break;
    case "page":
      peer.page = cleanPage(msg.page);
      room.broadcast({ t: "page", conn: peer.conn, page: peer.page }, true);
      break;
    case "user":
      peer.user = cleanUser({ ...msg.user, id: peer.user.id });
      room.broadcast({ t: "user", conn: peer.conn, user: peer.user }, true);
      break;
    case "live":
      // The host's tunnel is up at this address, or not any more (null), so
      // people who joined over the host's network can open the host's app
      // from it. Only the host's own helper, as the room checked it, may say
      // so. The room keeps it on the host's connection, so it goes when they
      // do.
      if (peer.role !== "helper" || !peer.host) break;
      peer.live = cleanLive(msg.url);
      room.broadcast({ t: "live", url: peer.live }, true);
      break;
    case "chat":
      // live: the text so far, sent as they type; without it, the sent
      // message. Empty text clears the bubble (they cancelled).
      room.broadcast({ t: "chat", conn: peer.conn, text: clean(msg.text, 120), ...(msg.live ? { live: true } : {}) }, true);
      break;
    case "agent": {
      const a = cleanAgent(msg);
      if (!a.id) break;
      if (a.state === "gone") room.dropAgent(a.id);
      else room.setAgent(a);
      // Agent events go to everyone, including the sender's own tabs.
      room.broadcast(a, false);
      // A finished edit goes in the activity log (once per agent and file a minute).
      if (room.comments && a.state === "done" && a.file) {
        const recent = room.comments.activity.slice(-20).some((x) => x.kind === "edit" && x.agentId === a.id && x.file === a.file && Date.now() - x.at < 60_000);
        if (!recent) addActivity(room, { kind: "edit", by: person(a.user), agent: a.agent, agentId: a.id, file: a.file, target: { tag: "", label: a.component || a.target || "" } });
      }
      break;
    }
    case "comment":
      // View only (the room's sharing mode, or what the host set for this
      // person): they watch, the host's side comments.
      if (room.canComment && !room.canComment(peer)) {
        room.reply({ t: "notice", code: "view_only", text: "You can only view in this room, so your comment wasn't posted." });
        break;
      }
      handleComment(peer, msg, room);
      break;
    case "sync":
      // Encrypted file update (live sync). Opaque to the room: only helpers
      // send it, only helpers get it, and nothing is stored.
      if (peer.role !== "helper" || typeof msg.d !== "string" || typeof msg.iv !== "string" || msg.iv.length > 32) break;
      // `only` / `except`: the sender's routing by user id (a host sends its
      // code only to people allowed to edit).
      {
        const ids = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === "string" && x.length <= 64).slice(0, 200) : null);
        room.broadcastHelpers({ t: "sync", conn: peer.conn, iv: msg.iv, d: msg.d }, { only: ids(msg.only), except: ids(msg.except) });
      }
      break;
  }
  return peer;
}

export function leaveMessage(peer) {
  return { t: "leave", conn: peer.conn, role: peer.role, ...(peer.host ? { host: true } : {}) };
}

export function freshAgents(agents) {
  const now = Date.now();
  return [...agents.values()].filter((a) => now - a.ts <= AGENT_TTL);
}
