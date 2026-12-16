// "All my rooms": the rooms you're hosting, on any of your computers.
//
// While you host, your helper tells your Friends.dev account the room is
// running (every 30 seconds, with your account key): its id, its name and this
// computer's name. That's what the account page on friends.dev and the dock's
// ⋮ menu list, and where either can ask a room to stop. The answer to each
// report says whether someone did; the helper then stops as on Ctrl-C. When
// the room stops, the helper says so and the account forgets it.
//
// Nothing else goes to the account: no code, no comments, no people. Rooms you
// joined never report (joining needs no account); "All my rooms" finds those
// on this computer from ~/.friends.dev/helpers (registry.mjs).

import { hostname } from "node:os";
import { randomBytes } from "node:crypto";

const BEAT_MS = 30 * 1000;
const api = () => (process.env.FRIENDS_API || "https://api.friends.dev").replace(/\/$/, "");
const KEY_RE = /^fd_[0-9a-f]{40}$/;

// This computer, as the account page names it ("Jakubs-MacBook-Pro").
export const machineName = () => String(hostname() || "").replace(/\.(local|lan|home|localdomain)$/i, "").slice(0, 64) || null;

async function call(path, key, { method = "GET", body, timeout = 6000, version } = {}) {
  const res = await fetch(api() + path, {
    method,
    headers: {
      authorization: "Bearer " + key,
      ...(body ? { "content-type": "application/json" } : {}),
      ...(version ? { "user-agent": `friends.dev/${version}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeout),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.detail || data.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.code = data.error;
    throw err;
  }
  return data;
}

// Report a hosted room until end(). onStop() runs once when someone asks the
// room to stop from the account page or another computer's dock.
export function reportRoom({ key, room, name, version, onStop }) {
  if (!KEY_RE.test(key || "") || !room) return null;
  const run = randomBytes(12).toString("hex");
  const started = Date.now();
  const machine = machineName();
  let ended = false;
  let asked = false;
  async function beat() {
    if (ended) return;
    try {
      const d = await call("/rooms/live", key, { method: "POST", version, body: { id: room, run, name: name() || null, machine, started, version } });
      if (d.stop && !asked && !ended) { asked = true; onStop?.(); }
    } catch {
      // Offline, or an API from before this: the room runs on regardless.
    }
  }
  beat();
  const timer = setInterval(beat, BEAT_MS);
  timer.unref?.();
  return {
    run,
    machine,
    // The room stopped. Best effort, briefly: a stop shouldn't wait on the network.
    async end() {
      if (ended) return;
      ended = true;
      clearInterval(timer);
      try { await call("/rooms/live/end", key, { method: "POST", version, body: { id: room, run }, timeout: 2500 }); } catch {}
    },
  };
}

// The rooms the account hosts now, on any computer. Null when it can't say
// (offline, or the key isn't valid).
export async function accountRooms(key, version) {
  if (!KEY_RE.test(key || "")) return null;
  try { return (await call("/rooms", key, { version, timeout: 4000 })).rooms || []; } catch { return null; }
}

// Ask a room on another computer to stop (it does at its next report).
export async function askRoomToStop(key, id, version) {
  return call("/rooms/stop", key, { method: "POST", version, body: { id } });
}
