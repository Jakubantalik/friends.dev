// Which web pages may talk to a room. Shared by the local helper and the
// cloud relay (no Node-only imports here).
//
// Browsers always send an Origin header on a WebSocket handshake and a page
// can't fake it, so checking it stops a random site you have open from
// joining your room (/mp.js, and with it the room id, can be loaded by any
// page). Helpers and bots run in Node and send no Origin; they are let in.

// Your own dev pages: localhost, *.localhost and *.test.
export function isLocalHostname(hostname) {
  const h = String(hostname || "").toLowerCase();
  return (
    h === "localhost" || h.endsWith(".localhost") || h.endsWith(".test") ||
    h === "[::1]" || /^127\.\d+\.\d+\.\d+$/.test(h)
  );
}

// Addresses only reachable from inside a network: a teammate opening their
// app on their LAN address, a phone on the same wifi, or Tailscale (100.64/10).
// No public website can have one of these as its origin.
export function isPrivateHostname(hostname) {
  const h = String(hostname || "").toLowerCase();
  const v4 = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 10 || a === 127 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  const v6 = h.match(/^\[(.+)\]$/);
  if (v6) return v6[1] === "::1" || /^f[cd][0-9a-f]{2}:/.test(v6[1]) || /^fe[89ab][0-9a-f]:/.test(v6[1]);
  return false;
}

// May a page with this Origin open a room's live connection?
// `ownHosts` adds this machine's own addresses (the local helper knows them).
export function roomOriginAllowed(origin, ownHosts = null) {
  if (origin === undefined || origin === null || origin === "") return true; // Node helper or bot
  let hostname;
  try {
    ({ hostname } = new URL(origin));
  } catch {
    return false; // includes "null": sandboxed frames and file:// pages
  }
  return isLocalHostname(hostname) || isPrivateHostname(hostname) || Boolean(ownHosts?.has(hostname));
}
