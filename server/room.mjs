// The local room: a tiny WebSocket relay inside the host's helper. Every
// browser tab and every person's helper connects here; the room keeps
// presence and fans out cursor moves, cursor chat and agent activity.
//
// The protocol itself lives in protocol.mjs.

import { WebSocketServer } from "ws";
import { roomOriginAllowed } from "./origins.mjs";
import { readFileSync, writeFileSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ROOM_ID, MAX_MESSAGE, newRoomId, parse, handle, leaveMessage, freshAgents, newComments, cleanRoomName, cleanUser } from "./protocol.mjs";

export { newRoomId };

const MAX_PEERS = 50;

// Comments and activity outlive the room process: one JSON file per room,
// written a moment after each change. (Cursors and presence are never saved.)
export function fileStore(dir) {
  const file = (id) => join(dir, `${id}.json`);
  const timers = new Map();
  return {
    load(id) {
      const c = newComments();
      try {
        const data = JSON.parse(readFileSync(file(id), "utf8"));
        for (const t of data.threads || []) c.threads.set(t.id, t);
        c.activity = Array.isArray(data.activity) ? data.activity : [];
      } catch {}
      return c;
    },
    save(id, comments) {
      clearTimeout(timers.get(id));
      timers.set(id, setTimeout(() => {
        try {
          mkdirSync(dir, { recursive: true, mode: 0o700 });
          const tmp = file(id) + ".tmp";
          writeFileSync(tmp, JSON.stringify({ threads: [...comments.threads.values()], activity: comments.activity }), { mode: 0o600 });
          renameSync(tmp, file(id));
        } catch {}
      }, 400));
    },
    // The host removed the room: its comments and activity go for good. A
    // save still waiting would write the file again, so it's cancelled first.
    remove(id) {
      clearTimeout(timers.get(id));
      timers.delete(id);
      rmSync(file(id), { force: true });
      rmSync(file(id) + ".tmp", { force: true });
    },
  };
}

class Room {
  constructor(id, store, nameOf, isBlocked = () => false) {
    this.id = id;
    this.store = store;
    this.nameOf = nameOf;
    this.isBlocked = isBlocked;
    this.peers = new Map(); // ws → peer state
    this.agents = new Map(); // agent id → last agent message
    this.comments = store ? store.load(id) : newComments();
  }

  snapshot(selfConn) {
    const peers = [...this.peers.values()].filter((p) => p && p.conn !== selfConn);
    for (const [k, a] of this.agents) if (!freshAgents([a]).length) this.agents.delete(k);
    // The host's tunnel address, once it's up (their helper's "live").
    const live = peers.find((p) => p.role === "helper" && p.host && p.live)?.live;
    return {
      peers: peers.filter((p) => p.role === "browser").map(({ conn, user, page, cursor, cursorPath, pick }) => ({
        conn, user, page, cursor: cursor || null, ...(cursor && cursorPath ? { cursorPath } : {}), ...(pick ? { pick } : {}) })),
      helpers: peers.filter((p) => p.role === "helper").map(({ conn, user, host }) => ({ conn, user, ...(host ? { host: true } : {}) })),
      // A local room runs on the host's computer: while it's open, so are they.
      hostOnline: true,
      // viewers are never listed
      agents: [...this.agents.values()],
      name: this.nameOf(this.id),
      ...(live ? { live } : {}),
    };
  }

  broadcast(msg, except) {
    const data = JSON.stringify(msg);
    for (const ws of this.peers.keys()) {
      if (ws !== except && ws.readyState === 1) ws.send(data);
    }
  }

  attach(ws) {
    if (this.peers.size >= MAX_PEERS) {
      ws.close(1013, "room full");
      return;
    }
    this.peers.set(ws, null);
    const api = {
      roomId: this.id,
      verifiedHost: Boolean(ws.verifiedHost),
      snapshot: (self) => this.snapshot(self),
      reply: (m) => ws.readyState === 1 && ws.send(JSON.stringify(m)),
      broadcast: (m, exceptSelf) => this.broadcast(m, exceptSelf ? ws : null),
      broadcastHelpers: (m, route) => {
        const data = JSON.stringify(m);
        for (const [other, p] of this.peers) {
          if (other === ws || p?.role !== "helper" || other.readyState !== 1) continue;
          const id = p.user?.id;
          if (route?.only && !route.only.includes(id)) continue;
          if (route?.except && route.except.includes(id)) continue;
          other.send(data);
        }
      },
      setAgent: (a) => this.agents.set(a.id, a),
      dropAgent: (id) => this.agents.delete(id),
      comments: this.comments,
      commentsChanged: () => this.store && this.store.save(this.id, this.comments),
      canComment: (peer) => !ws.allowComment || ws.allowComment(peer),
    };
    ws.on("message", (raw) => {
      if (ws.removed) return;
      const msg = parse(raw);
      if (!msg) return;
      if (msg.t === "bye") return ws.close();
      // Leave room: the person leaves, not only this tab. Their other tabs
      // (another browser, or one their agent opened) close with 4002 and
      // stay out until they join again. Their helper keeps its place.
      if (msg.t === "leave-room") {
        const me = this.peers.get(ws);
        if (me?.role === "browser") {
          for (const [other, p] of this.peers) {
            if (other !== ws && p?.role === "browser" && p.user?.id === me.user.id) {
              try { other.close(4002, "left"); } catch {}
            }
          }
        }
        return ws.close(1000, "left");
      }
      // "Not mine" in a browser tab: the helper that joined as this person
      // (link() below) goes back to being itself.
      if (msg.t === "unlink") {
        const me = this.peers.get(ws);
        if (me?.role !== "browser") return;
        for (const [other, p] of this.peers) {
          if (p?.role === "helper" && p.linked && p.user.id === me.user.id && other.readyState === 1) {
            other.send(JSON.stringify({ t: "you-are", user: null }));
          }
        }
        return;
      }
      // Someone the host blocked: turned away before anyone sees them join.
      if (msg.t === "hello" && !this.peers.get(ws) && this.isBlocked(cleanUser(msg.user).id)) {
        this.drop(ws, true);
        return;
      }
      const was = this.peers.get(ws);
      const peer = handle(was, msg, api);
      this.peers.set(ws, peer);
      if (msg.t === "hello" && !was && peer) {
        // A helper back as the person it was linked to: their tabs hear it
        // (and offer "Not mine").
        if (peer.role === "helper" && peer.linked) {
          const data = JSON.stringify({ t: "linked", agent: peer.user.agent || null });
          for (const [other, p] of this.peers) if (p?.role === "browser" && p.user.id === peer.user.id && other.readyState === 1) other.send(data);
        }
        this.link();
      }
    });
    ws.on("close", () => {
      const peer = this.peers.get(ws);
      this.peers.delete(ws);
      if (peer) { this.broadcast(leaveMessage(peer)); this.link(); }
    });
  }

  // One person, one row. Someone who opened the invite in a browser and
  // then had their agent run `npx friends.dev join` without --as arrives
  // twice: their tab, and a helper under the name saved on that machine. A
  // helper that offers it (link in its hello; older ones don't) and comes
  // from the same address as exactly one person's browser tabs is that
  // person: it's told to join as them (the helper reconnects as that id, as
  // with --as). Never the host, never a person who already has a helper, and
  // not while two helpers from there wait (whose would be whose?). The
  // person's tab can say "Not mine" (unlink above). Addresses stay here.
  link() {
    const all = [...this.peers].filter(([, p]) => p);
    const hostIds = new Set(all.filter(([, p]) => p.role === "helper" && p.host).map(([, p]) => p.user.id));
    const withHelper = new Set(all.filter(([, p]) => p.role === "helper").map(([, p]) => p.user.id));
    for (const [hw, h] of all) {
      if (h.role !== "helper" || h.host || !h.linkable || h.linkSent || !hw.ip || hw.readyState !== 1) continue;
      if (all.some(([ow, o]) => o !== h && o.role === "helper" && o.linkable && !o.linkSent && ow.ip === hw.ip)) continue;
      const people = new Map();
      for (const [bw, b] of all) {
        if (b.role === "browser" && bw.ip === hw.ip && !hostIds.has(b.user.id) && !withHelper.has(b.user.id)) people.set(b.user.id, b.user);
      }
      if (people.size !== 1) continue;
      const user = [...people.values()][0];
      h.linkSent = true;
      hw.send(JSON.stringify({ t: "you-are", user: { id: user.id, name: user.name, color: user.color } }));
    }
  }

  // Close one connection for good: 4001 removed, 4003 blocked. Clients don't
  // reconnect after these codes.
  drop(ws, blocked) {
    ws.removed = true;
    try { ws.send(JSON.stringify({ t: "removed", blocked })); } catch {}
    try { ws.close(blocked ? 4003 : 4001, blocked ? "blocked" : "removed"); } catch {}
    setTimeout(() => { try { ws.terminate(); } catch {} }, 2000).unref?.();
  }

  // The host removed someone: every tab and helper of theirs, and their agents.
  remove(userId, blocked) {
    let n = 0;
    for (const [ws, p] of this.peers) {
      if (!p || p.user.id !== userId || ws.removed) continue;
      this.drop(ws, blocked);
      n++;
    }
    for (const [id, a] of this.agents) {
      if (a.user?.id !== userId) continue;
      this.agents.delete(id);
      this.broadcast({ ...a, state: "gone" });
    }
    return n;
  }
}

// A connection's address: the visitor's behind the tunnel (cloudflared
// connects from this machine and passes it on), else the socket's own.
// Forwarding headers count only from this machine, so nobody on the network
// can claim someone else's address.
function clientAddress(req) {
  const own = String(req.socket?.remoteAddress || "").replace(/^::ffff:/, "");
  const loopback = own === "::1" || own.startsWith("127.");
  const fwd = loopback ? String(req.headers["cf-connecting-ip"] || String(req.headers["x-forwarded-for"] || "").split(",")[0] || "").trim() : "";
  return (fwd.replace(/^::ffff:/, "") || own) || null;
}

// Mounts rooms on an existing http.Server under /r/<room-id>/ws.
// Pages from other websites are turned away (see origins.mjs).
// The room's name belongs to the host: it comes from `name` here, and only
// setName() (the host's own helper) changes it.
// allowRequest(req): false turns a connection away (401), e.g. a room with
// a password and a visitor who can't prove they know it.
export function attachRooms(server, { onlyRoom = null, store = null, allowOrigin = roomOriginAllowed, allowRequest = () => true, allowComment = () => true, isHost = () => false, name = "" } = {}) {
  const rooms = new Map();
  // People the host blocked, by user id. Kept until the helper stops.
  const blocked = new Set();
  const isBlocked = (id) => blocked.has(id);
  let roomName = cleanRoomName(name);
  const nameOf = () => roomName;
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE });
  // Set once the host removed the room: nobody gets in again.
  let removed = false;

  // other: what a server attached with a fallback does with upgrades that
  // aren't a room socket (the tunnel passes them to the host's shared app,
  // for its hot reload).
  const onUpgrade = (req, socket, head, other = null) => {
    const m = (req.url || "").match(/^\/r\/([^/?#]+)\/ws(?:\?|$)/);
    if (!m && other) { other(req, socket, head); return; }
    if (!m || !ROOM_ID.test(m[1]) || (onlyRoom && m[1] !== onlyRoom) || removed) {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return;
    }
    if (!allowOrigin(req.headers.origin)) {
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
      return;
    }
    if (!allowRequest(req)) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const id = m[1];
      // Where it comes from, to tell a person's tab and helper apart from
      // others' (Room.link). Kept on the connection, never sent.
      ws.ip = clientAddress(req);
      if (!rooms.has(id)) rooms.set(id, new Room(id, store, nameOf, isBlocked));
      ws.isAlive = true;
      // The host's own helper (isHost checks its secret), marked for joiners.
      ws.verifiedHost = Boolean(isHost(req));
      // Checked on every comment, so a change of sharing mode applies at once.
      ws.allowComment = (peer) => allowComment(req, peer);
      ws.on("pong", () => { ws.isAlive = true; });
      rooms.get(id).attach(ws);
    });
  };
  server.on("upgrade", onUpgrade);

  const beat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      ws.isAlive = false;
      try { ws.ping(); } catch {}
    }
    for (const [id, r] of rooms) if (r.peers.size === 0) rooms.delete(id);
  }, 15_000);
  beat.unref();

  return {
    room: (id) => rooms.get(id),
    get name() { return roomName; },
    // Rename, and tell everyone in the room.
    setName(next) {
      roomName = cleanRoomName(next);
      for (const r of rooms.values()) r.broadcast({ t: "room", name: roomName });
      return roomName;
    },
    // Host only (the helper checks): close someone's connections; a block
    // also turns them away when they come back. Returns connections closed.
    remove(userId, { block = false } = {}) {
      if (block) blocked.add(userId);
      let n = 0;
      for (const r of rooms.values()) n += r.remove(userId, block);
      return n;
    },
    unblock: (userId) => blocked.delete(userId),
    // The host removed the room: close every connection with 4404 (clients
    // don't reconnect after it), save nothing more, and turn newcomers away.
    // Returns connections closed.
    closeAll(code = 4404, reason = "room removed") {
      removed = true;
      let n = 0;
      for (const r of rooms.values()) {
        r.store = null;
        for (const ws of r.peers.keys()) {
          ws.removed = true;
          try { ws.close(code, reason); } catch {}
          setTimeout(() => { try { ws.terminate(); } catch {} }, 2000).unref?.();
          n++;
        }
      }
      return n;
    },
    // Serve the same rooms on another server too (the tunnel's public port).
    attach: (other, fallback = null) => other.on("upgrade", (req, socket, head) => onUpgrade(req, socket, head, fallback)),
    close() { clearInterval(beat); wss.close(); },
  };
}
