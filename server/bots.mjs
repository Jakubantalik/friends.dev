// Simulated teammates for trying multiplayer alone: `--bots` adds two people
// who wander around your page, chat, and whose agents "edit" elements.

import WebSocket from "ws";

const TARGETS = ["h1", "h2", "nav", "button", "a", "img", "p", "input", "section", "footer", "li"];

const BOTS = [
  {
    user: { id: "bot-anna", name: "Anna", color: "#1d78ff", agent: "codex" },
    agent: { key: "codex", label: "Codex" },
    chats: ["this spacing feels tight", "love the new hero", "can we try a softer shadow?"],
    // Leaves one comment pinned to the headline (once per room).
    comment: { anchor: { s: "h1", i: 0, rx: 0.86, ry: 0.22, fx: 0.5, fy: 0.2 }, target: { tag: "heading", label: "Design reviews that happen on the real thing" },
      text: "Can we tighten the leading on this headline? It feels a bit airy on a 13\" screen." },
    jobs: [
      { file: "src/components/Hero.tsx", component: "Hero", selectors: [".hero h1", "h1"], message: "Tightening the hero headline" },
      { file: "src/components/Pricing.tsx", component: "Pricing", selectors: ["#pricing .card", ".card", "h2"], message: "Aligning pricing cards" },
    ],
  },
  {
    user: { id: "bot-leo", name: "Leo", color: "#1fb25a", agent: "cursor" },
    agent: { key: "cursor", label: "Cursor" },
    chats: ["on it", "button copy updated", "ship it?"],
    replyTo: "bot-anna",
    reply: "Agreed. I'll have Cursor try 1.05 and a slightly tighter tracking.",
    jobs: [
      { file: "src/components/Nav.tsx", component: "Nav", selectors: [".nav-links", "nav", "header"], message: "Adding active state to nav links" },
      { file: "src/styles/buttons.css", component: "buttons", selectors: [".btn-primary", "button"], message: "Softer button press" },
    ],
  },
];

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

function runBot(url, bot, delay) {
  let ws;
  let timers = [];
  let alive = true;
  const later = (fn, ms) => timers.push(setTimeout(fn, ms));
  const every = (fn, ms) => timers.push(setInterval(fn, ms));
  const send = (m) => ws?.readyState === 1 && ws.send(JSON.stringify(m));

  function start() {
    ws = new WebSocket(url);
    const threads = new Map();
    ws.on("message", (raw) => {
      let m;
      try { m = JSON.parse(raw); } catch { return; }
      if (m.t === "threads") {
        for (const t of m.threads || []) threads.set(t.id, t);
        if (m.done && bot.comment && ![...threads.values()].some((t) => t.by.id === bot.user.id)) {
          later(() => send({ t: "comment", op: "new", page: { path: "/", title: "" }, ...bot.comment }), delay + 7000);
        }
      } else if (m.t === "thread" && m.thread) {
        const t = m.thread;
        const fresh = !threads.has(t.id);
        threads.set(t.id, t);
        if (fresh && bot.replyTo && t.by.id === bot.replyTo && t.comments.length === 1) {
          later(() => send({ t: "comment", op: "reply", thread: t.id, text: bot.reply }), 4500);
        }
      }
    });
    ws.on("open", () => {
      send({ t: "hello", role: "browser", user: bot.user, page: { path: "/", title: "" } });
      // Cursor: hover an element, drift inside it, hop to another.
      let target = { s: pick(TARGETS), i: Math.floor(rand(0, 3)) };
      let phase = rand(0, 6);
      let hopAt = Date.now() + rand(1500, 3500);
      every(() => {
        if (Date.now() > hopAt) {
          target = { s: pick(TARGETS), i: Math.floor(rand(0, 3)) };
          hopAt = Date.now() + rand(1800, 4200);
        }
        phase += 0.05;
        send({
          t: "cursor",
          p: "/",
          a: { ...target, rx: 0.5 + Math.sin(phase) * 0.3, ry: 0.5 + Math.cos(phase * 1.3) * 0.3, fx: 0.5, fy: 0.3 },
        });
      }, 60);
      every(() => send({ t: "chat", text: pick(bot.chats) }), rand(14000, 22000));
      // Agent: edit something every few seconds, then settle.
      const agentId = `${bot.user.id}:${bot.agent.key}`;
      const doJob = () => {
        const job = pick(bot.jobs);
        send({ t: "agent", id: agentId, user: bot.user, agent: bot.agent, state: "editing", ...job });
        later(() => send({ t: "agent", id: agentId, user: bot.user, agent: bot.agent, state: "done", ...job }), rand(4000, 6000));
      };
      later(doJob, delay + 2500);
      every(doJob, rand(11000, 16000));
    });
    ws.on("close", (code) => {
      timers.forEach((t) => { clearTimeout(t); clearInterval(t); });
      timers = [];
      // 4001 / 4003: the host removed or blocked this bot · 4429: the room is full. It stays out.
      if (alive && code !== 4001 && code !== 4003 && code !== 4429) setTimeout(start, 1000);
    });
    ws.on("error", () => {});
  }
  setTimeout(start, delay);
  return () => {
    alive = false;
    send({ t: "agent", id: `${bot.user.id}:${bot.agent.key}`, user: bot.user, agent: bot.agent, state: "gone" });
    try { ws?.close(); } catch {}
  };
}

export function startBots(url) {
  const stops = BOTS.map((b, i) => runBot(url, b, 600 + i * 1800));
  return () => stops.forEach((s) => s());
}
