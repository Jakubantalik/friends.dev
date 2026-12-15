// Shares the host's running app (their dev server on localhost) with the
// people they invite, through the Cloudflare tunnel the helper already opens.
//
// A guest's browser talks to https://<tunnel>/…; this passes each request on
// to the app as if it came from the host's own browser (Host, Origin and
// Referer say localhost, so Vite's allowedHosts and Next's allowedDevOrigins
// accept it), and passes WebSocket upgrades through too, so hot reload works.
//
// The app's pages carry the overlay tag that points at the host's helper
// (http://localhost:7340/mp.js). On a guest's machine that address is their
// own computer, so every copy of it in HTML, JS and React Server Components
// payloads becomes /__friends/mp.js: the guest overlay, served by this helper
// through the tunnel. Changing the string (not removing the tag) keeps the
// server-rendered HTML and React's hydration in agreement.
//
// Plain node:http, no dependencies.

import { request } from "node:http";

// Never forwarded either way (hop-by-hop, or the tunnel's own).
const HOP = new Set([
  "connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "proxy-connection",
  "te", "trailer", "transfer-encoding", "upgrade",
]);
const TUNNEL_HEADER = /^(cf-|x-forwarded-|forwarded$|cdn-loop$|true-client-ip$|x-real-ip$)/;
// Responses rewritten in full; everything else streams through untouched.
const REWRITE = /^(text\/html|text\/javascript|application\/javascript|application\/x-javascript|text\/x-component)\b/i;
const MAX_REWRITE = 32 * 1024 * 1024;

export const ACCESS_COOKIE = "__friends_app";

// target(): the app's origin as a URL (http://localhost:5173), or null.
// helperPort: the host helper's port, whose /mp.js tag gets swapped.
export function createAppProxy({ target, helperPort }) {
  const tagUrls = [
    `http://localhost:${helperPort}/mp.js`,
    `http://127.0.0.1:${helperPort}/mp.js`,
    `http://localhost:${helperPort}/inject.js`,
    `http://127.0.0.1:${helperPort}/inject.js`,
  ];
  const GUEST_SRC = "/__friends/mp.js";

  function upstreamHeaders(req, t) {
    const out = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (HOP.has(k) || TUNNEL_HEADER.test(k)) continue;
      out[k] = v;
    }
    out.host = t.host;
    if (out.origin) out.origin = t.origin;
    if (out.referer) {
      try {
        const r = new URL(out.referer);
        out.referer = t.origin + r.pathname + r.search;
      } catch { delete out.referer; }
    }
    // Our access cookie is ours: the app never sees it.
    if (out.cookie) {
      const rest = String(out.cookie).split(/;\s*/).filter((c) => c && !c.startsWith(ACCESS_COOKIE + "="));
      if (rest.length) out.cookie = rest.join("; ");
      else delete out.cookie;
    }
    return out;
  }

  function downstreamHeaders(headers, t) {
    const out = {};
    for (const [k, v] of Object.entries(headers)) {
      if (HOP.has(k)) continue;
      out[k] = v;
    }
    // Redirects to localhost stay on the tunnel.
    if (out.location) {
      try {
        const l = new URL(out.location, t.origin);
        if (l.origin === t.origin || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(l.hostname)) out.location = l.pathname + l.search + l.hash;
      } catch {}
    }
    // A cookie scoped to localhost would be dropped on the tunnel's domain.
    if (out["set-cookie"]) {
      out["set-cookie"] = [].concat(out["set-cookie"]).map((c) => c.replace(/;\s*domain=[^;]*/i, ""));
    }
    return out;
  }

  function swapTag(text) {
    let out = text;
    for (const u of tagUrls) out = out.split(u).join(GUEST_SRC);
    return out;
  }

  function addGuestTag(html) {
    if (html.includes(GUEST_SRC)) return html;
    const tag = `<script src="${GUEST_SRC}" defer></script>`;
    const i = html.toLowerCase().lastIndexOf("</body>");
    return i === -1 ? html + tag : html.slice(0, i) + tag + html.slice(i);
  }

  function notRunning(res, t) {
    res.writeHead(502, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(page("The app isn't running", `The host's app at <b>${t.host}</b> didn't answer. Ask them to start it, then reload.`, true));
  }

  // An HTTP request from a guest.
  function web(req, res) {
    const t = target();
    if (!t) {
      res.writeHead(503, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      res.end(page("Waiting for the host's app", "The host hasn't opened their app yet. This page reloads when they do.", true));
      return;
    }
    const headers = upstreamHeaders(req, t);
    // Uncompressed, so pages can be rewritten; Cloudflare compresses for the
    // guest anyway.
    headers["accept-encoding"] = "identity";
    const up = request({
      hostname: t.hostname.replace(/^\[|\]$/g, ""),
      port: t.port || 80,
      method: req.method,
      path: req.url,
      headers,
    }, (ur) => {
      const out = downstreamHeaders(ur.headers, t);
      const type = String(ur.headers["content-type"] || "");
      const len = Number(ur.headers["content-length"] || 0);
      const bodyless = req.method === "HEAD" || ur.statusCode === 204 || ur.statusCode === 304;
      if (bodyless || !REWRITE.test(type) || ur.headers["content-encoding"] || len > MAX_REWRITE) {
        res.writeHead(ur.statusCode || 502, out);
        ur.pipe(res);
        return;
      }
      const chunks = [];
      let size = 0;
      let passthrough = false;
      ur.on("data", (c) => {
        if (passthrough) { res.write(c); return; }
        chunks.push(c);
        size += c.length;
        if (size > MAX_REWRITE) {
          passthrough = true;
          delete out["content-length"];
          res.writeHead(ur.statusCode || 502, out);
          for (const x of chunks) res.write(x);
        }
      });
      ur.on("end", () => {
        if (passthrough) { res.end(); return; }
        let body = swapTag(Buffer.concat(chunks).toString("utf8"));
        if (/^text\/html/i.test(type) && body.trim()) body = addGuestTag(body);
        const buf = Buffer.from(body, "utf8");
        out["content-length"] = String(buf.length);
        res.writeHead(ur.statusCode || 502, out);
        res.end(buf);
      });
      ur.on("error", () => res.destroy());
    });
    up.on("error", () => { if (!res.headersSent) notRunning(res, t); else res.destroy(); });
    req.pipe(up);
  }

  // A WebSocket upgrade from a guest's page (the app's hot reload).
  function upgrade(req, socket, head) {
    const t = target();
    if (!t) { socket.end("HTTP/1.1 503 Service Unavailable\r\n\r\n"); return; }
    const headers = upstreamHeaders(req, t);
    headers.connection = "Upgrade";
    headers.upgrade = req.headers.upgrade || "websocket";
    const up = request({
      hostname: t.hostname.replace(/^\[|\]$/g, ""),
      port: t.port || 80,
      method: req.method,
      path: req.url,
      headers,
    });
    up.on("upgrade", (ur, usock, uhead) => {
      const lines = ["HTTP/1.1 101 Switching Protocols"];
      for (let i = 0; i < ur.rawHeaders.length; i += 2) lines.push(`${ur.rawHeaders[i]}: ${ur.rawHeaders[i + 1]}`);
      socket.write(lines.join("\r\n") + "\r\n\r\n");
      if (head?.length) usock.write(head);
      usock.on("error", () => socket.destroy());
      socket.on("error", () => usock.destroy());
      usock.on("close", () => socket.destroy());
      socket.on("close", () => usock.destroy());
      socket.pipe(usock);
      keepAlive(usock, socket, uhead);
    });
    up.on("response", (ur) => {
      socket.end(`HTTP/1.1 ${ur.statusCode} ${ur.statusMessage || ""}\r\n\r\n`);
      ur.resume();
    });
    up.on("error", () => socket.destroy());
    up.end();
  }

  return { web, upgrade };
}

// Cloudflare drops a WebSocket that's quiet for about 100 seconds, and a dev
// server's hot-reload socket is quiet most of the time: when it drops, Vite
// and Next reload the page or stop updating. So the app's frames are passed
// on to the guest as they come, and after 30 quiet seconds a ping is slipped
// in between two of them (never inside one). The guest's browser answers
// with a pong, which the dev server ignores, as WebSocket servers must.
const PING = Buffer.from([0x89, 0x00]);
function keepAlive(from, to, first) {
  let need = 0; // payload bytes left in the frame being passed on
  let hdr = []; // header bytes of the next frame, while incomplete
  let last = Date.now();
  const feed = (buf) => {
    let i = 0;
    while (i < buf.length) {
      if (need > 0) {
        const take = Math.min(need, buf.length - i);
        need -= take;
        i += take;
        continue;
      }
      hdr.push(buf[i++]);
      if (hdr.length < 2) continue;
      const len7 = hdr[1] & 0x7f;
      const full = 2 + (len7 === 126 ? 2 : len7 === 127 ? 8 : 0) + (hdr[1] & 0x80 ? 4 : 0);
      if (hdr.length < full) continue;
      let len = len7;
      if (len7 === 126) len = (hdr[2] << 8) | hdr[3];
      else if (len7 === 127) { len = 0; for (let k = 2; k < 10; k++) len = len * 256 + hdr[k]; }
      need = len;
      hdr = [];
    }
  };
  const pass = (buf) => {
    last = Date.now();
    feed(buf);
    if (!to.write(buf)) {
      from.pause();
      to.once("drain", () => from.resume());
    }
  };
  if (first?.length) pass(first);
  from.on("data", pass);
  to.on("data", () => { last = Date.now(); });
  const timer = setInterval(() => {
    if (Date.now() - last < 30_000 || need > 0 || hdr.length || to.destroyed) return;
    last = Date.now();
    to.write(PING);
  }, 5_000);
  const stop = () => clearInterval(timer);
  from.on("close", stop);
  to.on("close", stop);
}

// A small page in the overlay's look, for the guest-facing states.
export function page(title, html, reload = false) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Friends.dev</title>${reload ? `<meta http-equiv="refresh" content="4">` : ""}
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Inter", system-ui, sans-serif; background: #fafafa; color: #1a1a1a; }
  @media (prefers-color-scheme: dark) { body { background: #111; color: #eee; } p { color: #aaa; } }
  main { max-width: 380px; padding: 32px; text-align: center; }
  h1 { font-size: 17px; font-weight: 600; margin: 0 0 6px; }
  p { margin: 0; color: #666; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: #ff4d6d; display: inline-block; margin-bottom: 14px; }
</style></head><body><main><span class="dot"></span><h1>${title}</h1><p>${html}</p></main></body></html>`;
}
