// The local room: a tiny WebSocket relay inside the host's helper. Every
// browser tab and every person's helper connects here; the room keeps
// presence and fans out cursor moves, cursor chat and agent activity.
//
// The protocol itself lives in protocol.mjs and is shared with the cloud
// relay (closed source), so local and cloud rooms behave the same.

import { WebSocketServer } from "ws";
import { roomOriginAllowed } from "./origins.mjs";
import { readFileSync, writeFileSync, mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { ROOM_ID, MAX_MESSAGE, newRoomId, parse, handle, leaveMessage, freshAgents, newComments } from "./protocol.mjs";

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
  };
}

class Room {
  constructor(id, store) {
    this.id = id;
    this.store = store;
    this.peers = new Map(); // ws → peer state
    this.agents = new Map(); // agent id → last agent message
    this.comments = store ? store.load(id) : newComments();
  }

  snapshot(selfConn) {
    const peers = [...this.peers.values()].filter((p) => p && p.conn !== selfConn);
    for (const [k, a] of this.agents) if (!freshAgents([a]).length) this.agents.delete(k);
    return {
      peers: peers.filter((p) => p.role === "browser").map(({ conn, user, page }) => ({ conn, user, page, cursor: null })),
      helpers: peers.filter((p) => p.role === "helper").map(({ conn, user }) => ({ conn, user })),
      // viewers are never listed
      agents: [...this.agents.values()],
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
      snapshot: (self) => this.snapshot(self),
      reply: (m) => ws.readyState === 1 && ws.send(JSON.stringify(m)),
      broadcast: (m, exceptSelf) => this.broadcast(m, exceptSelf ? ws : null),
      broadcastHelpers: (m) => {
        const data = JSON.stringify(m);
        for (const [other, p] of this.peers) {
          if (other !== ws && p?.role === "helper" && other.readyState === 1) other.send(data);
        }
      },
      setAgent: (a) => this.agents.set(a.id, a),
      dropAgent: (id) => this.agents.delete(id),
      comments: this.comments,
      commentsChanged: () => this.store && this.store.save(this.id, this.comments),
    };
    ws.on("message", (raw) => {
      const msg = parse(raw);
      if (!msg) return;
      if (msg.t === "bye") return ws.close();
      this.peers.set(ws, handle(this.peers.get(ws), msg, api));
    });
    ws.on("close", () => {
      const peer = this.peers.get(ws);
      this.peers.delete(ws);
      if (peer) this.broadcast(leaveMessage(peer));
    });
  }
}

// Mounts rooms on an existing http.Server under /r/<room-id>/ws.
// Pages from other websites are turned away (see origins.mjs).
export function attachRooms(server, { onlyRoom = null, store = null, allowOrigin = roomOriginAllowed } = {}) {
  const rooms = new Map();
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE });

  const onUpgrade = (req, socket, head) => {
    const m = (req.url || "").match(/^\/r\/([^/?#]+)\/ws(?:\?|$)/);
    if (!m || !ROOM_ID.test(m[1]) || (onlyRoom && m[1] !== onlyRoom)) {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return;
    }
    if (!allowOrigin(req.headers.origin)) {
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const id = m[1];
      if (!rooms.has(id)) rooms.set(id, new Room(id, store));
      ws.isAlive = true;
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
    // Serve the same rooms on another server too (the tunnel's public port).
    attach: (other) => other.on("upgrade", onUpgrade),
    close() { clearInterval(beat); wss.close(); },
  };
}
