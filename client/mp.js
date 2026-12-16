/* Friends.dev — browser overlay.
 *
 * Injected into your localhost app by the CLI. Draws live cursors for every
 * person in the room (name + their agent), agent cursors that glide to the
 * elements an agent is editing, a presence dock, and Figma-style cursor chat.
 *
 * Everything lives in one shadow root so it never touches the host page's
 * styles. Look and motion come from the Refine design system the helper
 * serves (client/design/refine.css, inlined as __MP_DESIGN) and from
 * transitions.dev recipes; the Pro smoky dissolve driver is __MP_MOTION.smoky.
 */
(function boot() {
  "use strict";
  // Frameworks load the tag async, often from <head>: wait for the page.
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
    return;
  }
  if (window.__MP_LOADED || !window.__MP_CONFIG) return;
  window.__MP_LOADED = true;

  const CFG = window.__MP_CONFIG;
  // A guest on the host's shared app (through the invite link): no helper of
  // their own, so no agent, live sync or host controls. Calls to the helper
  // quietly do nothing for them.
  const GUEST = Boolean(CFG.guest);
  // A view-only room (the host's sharing mode): guests watch, no comments.
  const CAN_COMMENT = !(GUEST && CFG.canComment === false);
  const helperFetch = (path, init) => (CFG.helper ? fetch(CFG.helper + path, init) : Promise.reject(new Error("no helper")));
  // Guests have no helper: their page's own server (the host's tunnel)
  // passes feedback on instead.
  const feedbackFetch = (init) => (CFG.feedback ? fetch(CFG.feedback, init) : helperFetch("/feedback", init));
  const AGENTS = Object.assign({}, CFG.agents || {});
  const PALETTE = ["#ff4d6d", "#ff7a1a", "#f5b400", "#1fb25a", "#00a7c4", "#0071e2", "#7c5cff", "#e64fd6"];
  const REDUCED = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Developer controls in Settings (fake people joining, leaving): on in a
  // demo room (--bots), or with ?mpdev in the URL; ?mpdev=0 turns them off.
  const DEV = (() => {
    try {
      const m = location.search.match(/[?&]mpdev(?:=(\w*))?/);
      if (m) localStorage.setItem("mp:dev", m[1] === "0" ? "0" : "1");
      const pref = localStorage.getItem("mp:dev");
      return pref === "1" || (pref !== "0" && Boolean(CFG.bots));
    } catch (e) { return Boolean(CFG.bots); }
  })();
  const SEND_MS = 40;

  // ── small utils ────────────────────────────────────────────────────────────
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  };
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const hashColor = (s) => {
    let h = 0;
    for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return PALETTE[h % PALETTE.length];
  };
  const inkFor = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    const yiq = (((n >> 16) & 255) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000;
    return yiq > 165 ? "#17181c" : "#ffffff";
  };
  const initials = (name) => String(name || "?").trim().split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  const agentLabel = (key) => (key && key !== "none" ? AGENTS[key] || key : "");
  const basename = (f) => String(f || "").split("/").pop();
  const now = () => performance.now();

  // ── identity ───────────────────────────────────────────────────────────────
  // ?mp-as=Anna&mp-agent=codex gives this tab a throwaway identity (handy for
  // trying it with two tabs on one machine).
  const qs = new URLSearchParams(location.search);
  const asName = qs.get("mp-as");
  // Your agent is detected: whichever agent CLI runs in this project folder.
  // agentChoice is "auto" unless you picked one (Cursor's in-editor agent
  // can't be seen from outside, so that one needs a pick).
  let running = (CFG.running || []).filter((k) => AGENTS[k]);
  // A guest (browser only) whose agent joined as them with the copied
  // `npx friends.dev join … --as <id>`: that helper's agent is theirs too.
  let linked = { conn: null, agent: null };
  // Everyone's helper and its agent (user id → key): a person working with a
  // coding agent always shows its badge, even when their tab doesn't say.
  const helperUser = new Map(); // helper conn → user id
  const helperAgent = new Map(); // user id → agent key
  const agentOf = (u) => (!u ? null : AGENT_PATHS[u.agent] ? u.agent : helperAgent.get(u.id) || null);
  const effectiveAgent = (choice) => {
    if (choice && choice !== "auto" && choice !== "none") return choice;
    if (choice === "none" && !linked.agent) return "none";
    return running[0] || linked.agent || CFG.me.hostAgent || "none";
  };
  let me;
  if (asName) {
    me = {
      id: "as-" + asName.toLowerCase().replace(/\W+/g, "-"),
      name: asName.slice(0, 32),
      color: qs.get("mp-color") ? "#" + qs.get("mp-color").replace("#", "") : hashColor(asName),
      agentChoice: qs.get("mp-agent") || "none",
      joined: true,
      temp: true,
    };
  } else {
    const saved = store.get("mp:me") || {};
    me = {
      // Guests have no helper to remember them: their id lives in the browser.
      id: CFG.me.id || saved.id || "g-" + Math.random().toString(36).slice(2, 12),
      name: saved.name || CFG.me.name,
      color: saved.color || CFG.me.color || PALETTE[Math.floor(Math.random() * PALETTE.length)],
      agentChoice: saved.agentChoice || CFG.me.agentChoice || "auto",
      // The host started the room, so they're in it from the first load, with
      // the name and color from their CLI (they can't leave their own room).
      // Joiners pick theirs on the join card first.
      joined: Boolean(CFG.host) || Boolean(saved.joined),
    };
  }
  me.agent = effectiveAgent(me.agentChoice);
  const publicUser = () => ({ id: me.id, name: me.name, color: me.color, agent: me.agent });
  // Until you pick a color yourself, steer clear of colors already in the room.
  let colorPicked = Boolean(qs.get("mp-color")) || Boolean((store.get("mp:me") || {}).color);
  function avoidTakenColors(list) {
    if (colorPicked) return;
    const taken = new Set((list || []).filter((p) => p.user && p.user.id !== me.id).map((p) => p.user.color));
    if (!taken.has(me.color)) return;
    const free = PALETTE.find((c) => !taken.has(c));
    if (!free) return;
    me.color = free;
    if (draft) draft.color = free;
    if (joinOpen && !me.joined) {
      renderJoin(false);
      const i = joinCard.querySelector("input");
      if (i) i.focus();
    }
  }

  // ── shadow root + styles ───────────────────────────────────────────────────
  const host = document.createElement("mp-overlay");
  host.setAttribute("data-multiplayer", "");
  host.style.cssText = "position: fixed; inset: 0; z-index: 2147483000; pointer-events: none; display: block;";
  const root = host.attachShadow({ mode: "open" });

  const ICON_SPARK = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path fill="currentColor" d="M8 0.8c.35 3.6 1.6 5.85 7.2 7.2C9.6 9.35 8.35 10.6 8 15.2 7.65 10.6 6.4 9.35.8 8 6.4 6.65 7.65 4.4 8 .8z"/></svg>';
  // Agent logos (24×24 marks, drawn in currentColor so they sit on any cursor
  // color). Paths from @lobehub/icons-static-svg; the marks belong to their owners.
  const AGENT_PATHS = {
    claude: "M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z",
    codex: "M8.086.457a6.105 6.105 0 013.046-.415c1.333.153 2.521.72 3.564 1.7a.117.117 0 00.107.029c1.408-.346 2.762-.224 4.061.366l.063.03.154.076c1.357.703 2.33 1.77 2.918 3.198.278.679.418 1.388.421 2.126a5.655 5.655 0 01-.18 1.631.167.167 0 00.04.155 5.982 5.982 0 011.578 2.891c.385 1.901-.01 3.615-1.183 5.14l-.182.22a6.063 6.063 0 01-2.934 1.851.162.162 0 00-.108.102c-.255.736-.511 1.364-.987 1.992-1.199 1.582-2.962 2.462-4.948 2.451-1.583-.008-2.986-.587-4.21-1.736a.145.145 0 00-.14-.032c-.518.167-1.04.191-1.604.185a5.924 5.924 0 01-2.595-.622 6.058 6.058 0 01-2.146-1.781c-.203-.269-.404-.522-.551-.821a7.74 7.74 0 01-.495-1.283 6.11 6.11 0 01-.017-3.064.166.166 0 00.008-.074.115.115 0 00-.037-.064 5.958 5.958 0 01-1.38-2.202 5.196 5.196 0 01-.333-1.589 6.915 6.915 0 01.188-2.132c.45-1.484 1.309-2.648 2.577-3.493.282-.188.55-.334.802-.438.286-.12.573-.22.861-.304a.129.129 0 00.087-.087A6.016 6.016 0 015.635 2.31C6.315 1.464 7.132.846 8.086.457zm-.804 7.85a.848.848 0 00-1.473.842l1.694 2.965-1.688 2.848a.849.849 0 001.46.864l1.94-3.272a.849.849 0 00.007-.854l-1.94-3.393zm5.446 6.24a.849.849 0 000 1.695h4.848a.849.849 0 000-1.696h-4.848z",
    cursor: "M22.106 5.68L12.5.135a.998.998 0 00-.998 0L1.893 5.68a.84.84 0 00-.419.726v11.186c0 .3.16.577.42.727l9.607 5.547a.999.999 0 00.998 0l9.608-5.547a.84.84 0 00.42-.727V6.407a.84.84 0 00-.42-.726zm-.603 1.176L12.228 22.92c-.063.108-.228.064-.228-.061V12.34a.59.59 0 00-.295-.51l-9.11-5.26c-.107-.062-.063-.228.062-.228h18.55c.264 0 .428.286.296.514z",
    grok: "M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815",
  };
  // Brand color for the logo on neutral surfaces (the join card, avatar badges).
  const AGENT_TINT = { claude: "#D97757" };
  const agentIcon = (key, size = 12) => AGENT_PATHS[key]
    ? `<svg class="logo" viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="${AGENT_PATHS[key]}"/></svg>`
    : ICON_SPARK;
  const ICON_CHECK = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M3.5 8.5l3 3 6-7"/></svg>';
  const ICON_COPIED = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" d="M3.5 8.5l3 3 6-7"/></svg>';
  const ICON_COPY = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><rect x="5" y="5" width="8.5" height="8.5" rx="2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10.5 3.2A1.7 1.7 0 0 0 8.8 2H4a2 2 0 0 0-2 2v4.8c0 .8.5 1.5 1.2 1.7" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
  const ICON_CHEV = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true"><path d="M4 6.5L8 10.5L12 6.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const ICON_SEND = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true"><path d="M7.99967 12.6667V3.33337M12.6663 8.00004L7.99967 3.33337L3.33301 8.00004" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const ICON_COMMENT = '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M3.25 16.75V10a6.75 6.75 0 1 1 6.75 6.75H3.25z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>';
  const ICON_X = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
  const ICON_TRASH = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 4.5h10M6.5 4.5V3.2c0-.4.3-.7.7-.7h1.6c.4 0 .7.3.7.7v1.3M4.5 4.5l.6 8.2c0 .5.5.8 1 .8h3.8c.5 0 .9-.3 1-.8l.6-8.2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const ICON_RESOLVE = '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M5.5 8.2l1.7 1.7 3.3-3.6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const ICON_RESOLVED = '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="currentColor"/><path d="M5.5 8.2l1.7 1.7 3.3-3.6" fill="none" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  // Back chevron, as in the site's ⋮ menu pages.
  const ICON_BACK = '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><g transform="translate(8,8) rotate(90) translate(-3.75,-2.25)"><path fill-rule="evenodd" clip-rule="evenodd" d="M0.21967 0.21967C0.512563 -0.0732233 0.987437 -0.0732233 1.28033 0.21967L3.75 2.68934L6.21967 0.21967C6.51256 -0.0732233 6.98744 -0.0732233 7.28033 0.21967C7.57322 0.512563 7.57322 0.987437 7.28033 1.28033L4.28033 4.28033C3.98744 4.57322 3.51256 4.57322 3.21967 4.28033L0.21967 1.28033C-0.0732233 0.987437 -0.0732233 0.512563 0.21967 0.21967Z" fill="currentColor"/></g></svg>';
  const ICON_NEXT = ICON_BACK.replace("rotate(90)", "rotate(-90)");
  const ICON_TICK = '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 8.4268L6.46155 11.19223L12 4.97001" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  // A settings page's header: back to the menu, as in the site's ⋮ menu.
  const BACK = (title) => `<button type="button" class="set-back" data-back><span class="set-back-ic">${ICON_BACK}</span><span class="set-back-title">${title}</span></button><div class="menu-divider"></div>`;
  const ICON_DOTS = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="3.5" r="1.25" fill="currentColor"/><circle cx="8" cy="8" r="1.25" fill="currentColor"/><circle cx="8" cy="12.5" r="1.25" fill="currentColor"/></svg>';
  const ICON_WARN = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true"><path d="M7.13 2.5a1 1 0 0 1 1.74 0l5.2 9.25a1 1 0 0 1-.87 1.5H2.8a1 1 0 0 1-.87-1.5l5.2-9.25Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M8 6.25v3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="8" cy="11.25" r=".85" fill="currentColor"/></svg>';
  const ICON_INFO = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="5.75" stroke="currentColor" stroke-width="1.5"/><path d="M8 7.5v3.25" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="8" cy="5.4" r=".85" fill="currentColor"/></svg>';
  const ICON_PLUS = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true"><path d="M8 3.5V12.5M3.5 8H12.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
  const ICON_PEN ='<svg viewBox="0.43 -0.43 16 16" width="14" height="14" aria-hidden="true"><path d="M10.6 2.9l2.5 2.5M3 13l.6-3.1 7.4-7.4a1.2 1.2 0 0 1 1.7 0l.8.8a1.2 1.2 0 0 1 0 1.7l-7.4 7.4L3 13z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>';
  const ARROW_PATH = "M3.2 2.4l13.6 6.1c.7.3.6 1.3-.1 1.5l-5.5 1.5c-.3.1-.6.3-.7.7l-1.6 5.4c-.2.7-1.2.8-1.5.1L2.4 3.2c-.3-.6.3-1.1.8-.8z";

  // The design system ships with /mp.js. A shadow root ignores @font-face, so
  // the local Inter is registered on the document, under its own name.
  const DESIGN = window.__MP_DESIGN || { css: "", font: "" };
  const hasFace = () => { for (const f of document.fonts) if (f.family.replace(/["']/g, "") === "Refine Inter") return true; return false; };
  if (DESIGN.font && window.FontFace && document.fonts && !hasFace()) {
    try {
      const face = new FontFace("Refine Inter", `url("${DESIGN.font}") format("woff2")`, { weight: "100 900", style: "normal", display: "swap" });
      document.fonts.add(face);
      face.load().catch(() => {});
    } catch (e) {}
  }
  root.innerHTML = `
<style>${DESIGN.css}</style>
<style>
  /* Overlay layout. Colors, type, components and motion come from the Refine
     design system above (client/design/refine.css, the Libraries.dev Studio look); every animation here uses
     its transitions.dev tokens, with the recipe named next to it. */
  :host {
    all: initial;
    position: fixed; inset: 0; z-index: 2147483000; pointer-events: none; display: block;
    font: 500 13px/1.2 var(--font);
    color: var(--c-text);
    -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale;
    /* The site's ⋮ menu surface (site/styles.css .tl-menu), used by the dock cards. */
    --pop-shadow: 0 0 0 1px rgba(0, 0, 0, 0.06), 0 2px 6px rgba(0, 0, 0, 0.05), 0 4px 42px rgba(0, 0, 0, 0.06);
    /* Descriptive text in the popovers and menus (Figma: Inter 12/18, #525252). */
    --c-desc: #525252;
  }
  @media (prefers-color-scheme: dark) {
    :host { --c-desc: #b1b1b1; }
    :host { --pop-shadow: 0 0 0 1px rgba(255, 255, 255, 0.06), 0 2px 6px rgba(0, 0, 0, 0.2), 0 4px 42px rgba(0, 0, 0, 0.32),
      inset 0 0 0 1px rgba(255, 255, 255, 0.04), inset 0 1px 0 0 rgba(255, 255, 255, 0.03); }
  }
  *, *::before, *::after { box-sizing: border-box; }
  button { font: inherit; color: inherit; }
  .layer { position: fixed; inset: 0; pointer-events: none; overflow: hidden; }
  /* 05 dropdown open, for small surfaces that mount already open */
  @keyframes dd-in { from { opacity: 0; transform: scale(var(--dropdown-pre-scale)); } to { opacity: 1; transform: none; } }
  /* 22 toast open, for dock controls arriving */
  @keyframes toast-rise { from { opacity: 0; transform: translateY(var(--toast-distance)) scale(var(--toast-scale)); filter: blur(var(--toast-blur)); }
    to { opacity: 1; transform: none; filter: none; } }

  /* ── cursors ── */
  .cursor { position: absolute; left: 0; top: 0; will-change: transform; pointer-events: none;
    opacity: 0; transition: opacity var(--duration-fast) var(--ease-smooth-out); }
  .cursor.is-visible { opacity: 1; }
  .cursor svg.arrow { display: block; width: 20px; height: 20px; overflow: visible;
    filter: drop-shadow(0 1px 2px rgba(0,0,0,0.22)); }
  .cursor svg.arrow path { stroke: #fff; stroke-width: 1.5; stroke-linejoin: round; }
  /* 01 card resize when a chat message widens the tag */
  .tag { position: absolute; left: 14px; top: 19px; display: inline-flex; align-items: center; gap: 5px;
    max-width: 260px; padding: 4px 8px 4px 7px; border-radius: 4px 10px 10px 10px;
    font-size: 12px; font-weight: 500; line-height: 14px; white-space: nowrap;
    box-shadow: 0 1px 2px rgba(0,0,0,0.12), 0 4px 12px rgba(0,0,0,0.08), inset 0 -1px 1px rgba(0,0,0,0.1);
    transform-origin: top left; transition: max-width var(--resize-dur) var(--resize-ease), border-radius var(--resize-dur) var(--resize-ease); }
  /* Same shadows as the name tags on the Friends.dev site: a soft drop and a
     shade along the bottom edge; a light top edge in dark mode. */
  @media (prefers-color-scheme: dark) {
    .tag { box-shadow: 0 1px 2px rgba(0,0,0,0.12), 0 4px 12px rgba(0,0,0,0.08), inset 0 1px 1px rgba(255,255,255,0.3); }
  }
  .tag .who { overflow: hidden; text-overflow: ellipsis; }
  .tag .sub { display: inline-flex; align-items: center; gap: 3px; opacity: 0.78; font-weight: 500; }
  .tag .sub::before { content: ""; width: 3px; height: 3px; border-radius: 50%; background: currentColor; opacity: 0.7; margin-right: 2px; }
  .tag .chat { display: none; }
  /* width: max-content, so the bubble is as wide as the text (it sits in a
     0-wide cursor, where shrink-to-fit would give one word per line), wrapping
     at 240px and growing taller from there. */
  .cursor.has-chat .tag { white-space: normal; border-radius: 4px 14px 14px 14px; padding: 6px 10px 7px; width: max-content; max-width: 240px;
    overflow-wrap: anywhere;
    flex-direction: column; align-items: flex-start; gap: 3px; }
  .cursor.has-chat .tag .who-row { font-size: 11px; opacity: 0.8; display: inline-flex; gap: 5px; }
  /* 04 text states swap for each new message */
  .cursor.has-chat .tag .chat { display: block; font-size: 13px; line-height: 17px; font-weight: 500;
    animation: t-swap-in var(--text-swap-dur) var(--text-swap-ease) both; }
  .who-row { display: inline-flex; align-items: center; gap: 5px; min-width: 0; }

  /* agent cursors */
  .agent .tag { gap: 5px; padding-left: 7px; }
  .agent .tag .spark { display: flex; }
  .who-row .sub .logo { display: inline-block; vertical-align: -1.5px; margin-right: 3px; }
  .agent[data-dir="up"] .tag::after { content: "↑"; margin-left: 2px; }
  .agent[data-dir="down"] .tag::after { content: "↓"; margin-left: 2px; }
  .agent[data-dir="up"] .tag, .agent[data-dir="down"] .tag { pointer-events: auto; cursor: pointer; }
  /* status pill: thinking orb (connecting, 16px) while the agent works, then the
     (Pro) check morph; 05 dropdown to appear */
  .status { position: absolute; left: 14px; top: 44px; display: inline-flex; align-items: center; gap: 6px;
    max-width: 280px; height: 26px; padding: 0 10px 0 6px; border-radius: 60px;
    background: var(--surface); color: var(--c-text); box-shadow: var(--menu-shadow);
    font-size: 12px; line-height: 14px; white-space: nowrap; transform-origin: top left; }
  .status[hidden] { display: none; }
  .status.is-in { animation: dd-in var(--dropdown-open-dur) var(--dropdown-ease) both; }
  .status .dot { width: 6px; height: 6px; margin: 0 4px; border-radius: 50%; flex: none; }
  .status .t-check-blur-wrap { flex: none; }
  .status[data-kind="idle"] .t-check-blur-wrap, .status:not([data-kind="idle"]) .dot { display: none; }
  .status .t-check-badge { --check-size: 14px; --check-ring-w: 2px; --check-hop: 2px; --check-mark-w: 2.6; --check-mark-len: 13; }
  .t-orb { position: absolute; left: 50%; top: 50%; width: 16px; height: 16px; margin: -8px 0 0 -8px;
    transition: opacity var(--check-revert-dur) var(--check-revert-ease); }
  .t-check-badge[data-state="done"] .t-orb { opacity: 0; transition: opacity calc(var(--check-fill-dur) * 0.5) ease; }
  .status .txt { overflow: hidden; text-overflow: ellipsis; }

  /* agent selections: drawn on one canvas (Sel), as on the Friends.dev site */
  .hl-canvas { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }

  /* own cursor chat input: 05 dropdown open */
  .mychat { position: absolute; left: 0; top: 0; pointer-events: auto; display: none; }
  .mychat.is-open { display: block; }
  /* The bubble is as wide and tall as the text: a hidden copy of it (::after)
     sizes the grid cell the textarea fills, wrapping at 240px. */
  .mychat-grow { position: absolute; left: 14px; top: 19px; display: inline-grid; width: max-content; max-width: 240px;
    border-radius: 4px 14px 14px 14px; box-shadow: 0 1px 2px rgba(0,0,0,0.12), 0 4px 12px rgba(0,0,0,0.1);
    transform-origin: top left; animation: dd-in var(--dropdown-open-dur) var(--dropdown-ease) both; }
  .mychat-grow::after { content: attr(data-value) " "; visibility: hidden; white-space: pre-wrap; overflow-wrap: anywhere; }
  .mychat-grow > textarea, .mychat-grow::after { grid-area: 1 / 1 / 2 / 2; margin: 0; padding: 7px 12px 8px; border: 0;
    font: inherit; font-size: 13px; line-height: 17px; font-weight: 500; }
  .mychat-grow > textarea { min-width: 0; resize: none; overflow: hidden; background: transparent; color: inherit; outline: none;
    white-space: pre-wrap; overflow-wrap: anywhere; }
  .mychat-grow > textarea::placeholder { color: inherit; opacity: 0.7; }
  /* Someone typing: their bubble fills in live, with a caret. */
  .cursor.is-typing .tag .chat::after { content: ""; display: inline-block; width: 1.5px; height: 14px; margin-left: 1px;
    vertical-align: -2px; background: currentColor; animation: mp-caret 1s steps(1) infinite; }
  @keyframes mp-caret { 50% { opacity: 0; } }

  /* ── dock (presence pill) ── */
  .dock { position: fixed; right: 16px; bottom: 16px; pointer-events: auto; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; }
  /* One pill: people | comments | settings, each its own button, split by
     hairlines (the Figma "Dock pill"). The end buttons round their outer
     corners to follow the pill's curve. */
  .bar { height: 42px; display: inline-flex; align-items: center; gap: 4px; padding: 0 6px 0 5px;
    border-radius: var(--r-pill); background: var(--surface); box-shadow: var(--dock-shadow);
    --dock-hover: #f2f2f3; --dock-div: rgba(217, 217, 217, 0.5);
    --dock-shadow: 0 10px 40px 0 rgba(0, 0, 0, 0.05), 0 0 0 1px rgba(0, 0, 0, 0.06), 0 1px 1px 0 rgba(0, 0, 0, 0.06), 0 2px 6px 0 rgba(0, 0, 0, 0.05);
    animation: toast-rise var(--toast-open) var(--toast-ease) backwards; }
  /* The pill's hairline lit by the join wave (waveRing, in the script): a
     ring on the hairline's own pixels (the 1px ring in --dock-shadow, just
     outside the bar), in the newcomer's colour where the wave has passed.
     Clear when no wave is out. */
  .bar { position: relative; }
  .bar::after { content: ""; position: absolute; inset: -1px; border-radius: var(--r-pill); pointer-events: none;
    border: 1px solid var(--wave-ring, transparent); -webkit-mask: var(--wave-mask, none); mask: var(--wave-mask, none); }
  @media (prefers-color-scheme: dark) {
    .bar { --dock-hover: color-mix(in srgb, #fff 10%, var(--surface)); --dock-div: rgba(255, 255, 255, 0.08);
      --dock-shadow: 0 2px 6px 0 rgba(0, 0, 0, 0.05), 0 4px 42px 0 rgba(0, 0, 0, 0.24),
        inset 0 0 0 1px rgba(255, 255, 255, 0.04), inset 0 1px 0 0 rgba(255, 255, 255, 0.02); }
    /* Here the hairline is the bar's own outer 1px, under the wave's canvas. */
    .bar::after { inset: 0; z-index: 2; }
  }
  .bar-div { flex: none; width: 1px; height: 41px; background: var(--dock-div); }
  .bar-btn[hidden] + .bar-div { display: none; }
  .pill { height: 32px; display: inline-flex; align-items: center; gap: 4px; padding: 0 6px 0 4px;
    border: none; border-radius: 16px 8px 8px 16px; background: transparent; cursor: pointer;
    transition: background 0.12s ease, scale 0.12s ease; }
  .pill:hover { background: var(--dock-hover); }
  .pill:active { scale: var(--press-scale); }
  .stack { display: flex; align-items: center; padding-left: 6px; }
  .av { position: relative; width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center;
    font-size: 10.5px; font-weight: 600; letter-spacing: 0.01em; flex: none;
    box-shadow: 0 0 0 2px var(--surface); margin-left: -6px; }
  .av .badge { position: absolute; right: -3px; bottom: -3px; width: 13px; height: 13px; border-radius: 50%;
    display: grid; place-items: center; background: var(--surface); color: var(--ac, var(--c-blue));
    box-shadow: 0 0 0 1px var(--c-hairline2); }
  .av .badge svg { width: 9px; height: 9px; }
  /* The avatar a join wave leaves from: drawn above the wave's canvas, so it
     stays as it is, live (markWaveSrc, in the script). */
  .stack .is-wave-src { z-index: 2; }
  /* Someone joins: the pill makes room for them (01 card resize, the avatar's
     width growing from 0), and their avatar comes in through a cross-blur
     and bounces (overshoot, dip, settle). As it lands, a distortion wave in
     their color rings out of it across the bar (joinWave(), in the script).
     Leaving runs it the other way, quieter. --av-t is a negative delay, so a
     re-render mid-way picks every part up where it was (AV_IN keeps the
     class long enough). */
  .stack .av.is-joining, .stack .more.is-joining {
    animation: av-room var(--duration-slow) var(--ease-smooth-out) var(--av-t, 0ms) backwards,
      av-fade-in 270ms cubic-bezier(0.22, 1, 0.36, 1) calc(var(--av-t, 0ms) + 60ms) backwards,
      av-join 650ms linear calc(var(--av-t, 0ms) + 60ms) backwards,
      av-unblur 280ms cubic-bezier(0.22, 1, 0.36, 1) calc(var(--av-t, 0ms) + 60ms) backwards; }
  @keyframes av-fade-in { from { opacity: 0; } }
  /* Someone joins into the "+N" counter: it grows in like an avatar the first
     time it shows (.is-joining); after that it bounces in place (.is-bump).
     Either way its wave is gray: the newcomer's own color would point at an
     avatar nobody can see. */
  .stack .av.is-bump, .stack .more.is-bump { animation: av-bump 600ms linear var(--av-t, 0ms) backwards; }
  @keyframes av-unblur { from { filter: blur(4px); } }
  @keyframes av-bump {
    0% { transform: none; animation-timing-function: cubic-bezier(0.22, 1, 0.36, 1); }
    30% { transform: translateY(-1.5px) scale(1.1); animation-timing-function: cubic-bezier(0.37, 0, 0.63, 1); }
    58% { transform: translateY(0.5px) scale(0.965); animation-timing-function: cubic-bezier(0.37, 0, 0.63, 1); }
    80% { transform: scale(1.02); animation-timing-function: cubic-bezier(0.37, 0, 0.63, 1); }
    100% { transform: none; } }
  .stack .av.is-leaving { pointer-events: none;
    animation: av-leave var(--duration-medium) var(--ease-smooth-out) var(--av-t, 0ms) forwards; }
  @keyframes av-room { from { width: 0; margin-left: 0; } }
  @keyframes av-join {
    0% { transform: translateY(3px) scale(0.7); animation-timing-function: cubic-bezier(0.22, 1, 0.36, 1); }
    42% { transform: translateY(-1.5px) scale(1.09); animation-timing-function: cubic-bezier(0.37, 0, 0.63, 1); }
    66% { transform: translateY(0.5px) scale(0.965); animation-timing-function: cubic-bezier(0.37, 0, 0.63, 1); }
    84% { transform: translateY(0) scale(1.02); animation-timing-function: cubic-bezier(0.37, 0, 0.63, 1); }
    100% { transform: none; } }
  @keyframes av-leave { to { width: 0; margin-left: 0; opacity: 0; transform: translateY(2px) scale(0.6); filter: blur(4px); } }
  /* Refine .tl-pill-count */
  .more { --ac: #8e8e8e; position: relative; margin-left: -6px; width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center;
    background: #060606; color: #fff; font-size: 10.5px; font-weight: 600; box-shadow: 0 0 0 2px var(--surface); }
  /* The 2px ring between stacked avatars takes the pill's own fill, so the
     overlap reads as a cut-out (a mask) rather than a white border, on hover
     and while open too. --dock-hover is opaque so the ring hides what's under it. */
  .pill .av, .pill .more { --ring: var(--surface); box-shadow: 0 0 0 2px var(--ring); transition: box-shadow 0.12s ease; }
  .pill:hover .av, .pill:hover .more, .pill[aria-expanded="true"] .av, .pill[aria-expanded="true"] .more { --ring: var(--dock-hover); }
  .pill-label { font-size: 13px; font-weight: 500; line-height: 14px; white-space: nowrap; color: var(--c-text); }
  /* The transitions.dev chevron: "v" closed, flipped to "^" when open with
     scaleY(-1) (21 accordion), 250ms smooth-out. The path is symmetric about
     the box's centre, so the flip passes through a flat line and lands on "^". */
  .pill-chev { display: inline-flex; flex: none; width: 14px; height: 14px; color: var(--c-text-faint);
    transform: scaleY(1); transform-origin: center; transition: transform var(--acc-chevron) var(--acc-ease); }
  .pill-chev svg { width: 14px; height: 14px; display: block; }
  .pill-chev path { vector-effect: non-scaling-stroke; }
  .pill[aria-expanded="true"] .pill-chev { transform: scaleY(-1); }

  /* popover + join card: 05 dropdown, growing from the dock */
  .card { position: absolute; right: 0; bottom: 50px; width: 316px; background: var(--menu-bg); border-radius: 12px;
    box-shadow: var(--pop-shadow); color: var(--c-text); overflow: hidden; }
  .card .av .badge { background: var(--menu-bg); }
  .card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 14px 14px 10px 16px; }
  .card-head h3 { margin: 0; font-size: 13px; font-weight: 600; line-height: 16px; color: var(--c-text);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .head-main { flex: 1; min-width: 0; }
  .room-title { display: flex; align-items: center; gap: 2px; min-width: 0; height: 22px; margin: -3px 0 -3px; }
  .ib { padding: 0; }
  .ib.sm { width: 22px; height: 22px; color: var(--c-text-faint); }
  .ib.sm:hover { color: var(--c-text); }
  /* Same footprint as .room-title (16px of flow, centred), so the header doesn't move while renaming. */
  .rename { margin: -5px 0 -5px -7px; }
  .rename .r-input { display: block; height: 26px; padding: 0 7px; font-size: 13px; font-weight: 600; line-height: 16px; }
  #inv-email .r-input, #pw-form .r-input { flex: 1; min-width: 0; height: 32px; font-size: 12.5px; }
  #inv-email .btn-sec, #pw-form .btn-sec { flex: none; }
  .card-head p { margin: 2px 0 0; font-size: 12px; font-weight: 400; line-height: 16px; color: var(--c-label); }
  .count { font-size: 12px; color: var(--c-text-faint); font-variant-numeric: tabular-nums; }
  .list { max-height: 300px; overflow-y: auto; padding: 0 6px 6px; display: flex; flex-direction: column; gap: 1px; scrollbar-width: thin; }
  .row { display: flex; align-items: center; gap: 10px; padding: 7px 10px; border-radius: 10px; border: none; background: transparent;
    text-align: left; cursor: pointer; width: 100%; transition: background 0.12s ease; }
  .row:hover { background: var(--c-ghost-h); }
  .row:active { background: var(--c-ghost-a); }
  .row .av { margin-left: 0; box-shadow: none; width: 28px; height: 28px; font-size: 11px; }
  .row .meta { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 2px; }
  .row .name { font-size: 13px; font-weight: 500; line-height: 16px; color: var(--c-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .row .name .you { color: var(--c-text-faint); font-weight: 400; }
  .row .line { font-size: 12px; font-weight: 400; line-height: 15px; color: var(--c-text-mut); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  /* A working agent's status shimmers (an inline-block). The line's own
     ellipsis would swap that whole block for "…", so the status truncates
     itself: a long one ends in "…" after as much as fits. */
  .row .line:has(.t-shimmer) { display: flex; gap: 0.3em; }
  .row .line .line-lead { flex: none; }
  .row .line .t-shimmer { font-weight: 500; display: block; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .row .line .t-shimmer::before { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .row .edit { flex: none; width: 28px; height: 28px; border-radius: 60px; display: grid; place-items: center; color: var(--c-text-mut); transition: background 0.12s ease; }
  .row:hover .edit { background: var(--c-sec); }
  /* Host only: ⋮ on everyone else's row opens Remove / Block. Shows on hover,
     on keyboard focus and while its menu is open; always on touch screens. */
  .row .row-more { flex: none; width: 28px; height: 28px; border-radius: 60px; display: grid; place-items: center; color: var(--c-text-mut);
    opacity: 0; transition: opacity 0.12s ease, background 0.12s ease; }
  .row:hover .row-more, .row:focus-visible .row-more, .row .row-more:focus-visible, .row .row-more[aria-expanded="true"] { opacity: 1; }
  .row .row-more:hover, .row .row-more[aria-expanded="true"] { background: var(--c-sec); }
  @media (hover: none) { .row .row-more { opacity: 1; } }
  .card.pmenu { width: 228px; bottom: auto; z-index: 2; }
  /* Host: each person's access mode on their row; the ⋮ changes it. */
  .row .row-mode { flex: none; font-size: 12px; line-height: 15px; color: var(--c-text-faint); white-space: nowrap; }
  .pmenu-in { padding: 6px; display: flex; flex-direction: column; }
  .m-item.is-danger { color: var(--c-danger); }
  .m-item:focus-visible { outline: none; background: var(--c-ghost-h); }
  .row .row-more:focus-visible { outline: 2px solid var(--c-focus); outline-offset: -2px; }
  .divider { height: 1px; background: var(--c-line); margin: 0; }
  /* Host: a big Invite button under the room name opens the invite page. */
  .inv-open-wrap { padding: 0 14px 11px; }
  .inv-open { width: 100%; height: 36px; gap: 8px; padding: 0 12px 0 10px; font-size: 13px; font-weight: 500; line-height: 16px; }
  .inv-open svg { width: 16px; height: 16px; flex: none; display: block; }
  .list.ruled { border-top: 1px solid var(--c-line); padding-top: 4px; }
  .pop-slide.pop-pages > .t-page { padding: 0; }
  .inv-back { padding: 6px 6px 0; }
  .inv-back .menu-divider { margin-bottom: 0; }
  .invite { padding: 12px 14px 14px 16px; display: flex; flex-direction: column; gap: 8px; }
  /* Invite: two tabs (16 tabs sliding), Link and Email, over two pages that
     slide past each other (08 page side-by-side). Both pages sit in one grid
     cell, so the section is as tall as the taller one and never jumps. */
  /* Secondary tabs (invite link/email, the comment filters): no track, no
     lift; the selected one sits on a flat fill and takes full ink, the rest
     stay muted. The invite pill still slides between its tabs (16 tabs
     sliding), sized to each label by placeInvPill(). */
  /* Refine secondary button (Figma "Button", Secondary): with a leading icon it
     sits 2px closer to the left edge. */
  .btn-sec.has-icon { padding-left: 10px; }
  /* transitions.dev 09 icon swap (copy → check on the Copy button). */
  :host { --icon-swap-dur: 250ms; --icon-swap-blur: 2px; --icon-swap-start-scale: 0.25; --icon-swap-ease: ease-in-out; }
  .t-icon-swap {
    position: relative;
    display: inline-grid;
  }
  .t-icon-swap .t-icon {
    grid-area: 1 / 1;
    display: grid;
    transition:
      opacity   var(--icon-swap-dur) var(--icon-swap-ease),
      filter    var(--icon-swap-dur) var(--icon-swap-ease),
      transform var(--icon-swap-dur) var(--icon-swap-ease);
  }
  .t-icon-swap[data-state="a"] .t-icon[data-icon="a"],
  .t-icon-swap[data-state="b"] .t-icon[data-icon="b"] {
    opacity: 1;
    filter: blur(0);
    transform: scale(1);
  }
  .t-icon-swap[data-state="a"] .t-icon[data-icon="b"],
  .t-icon-swap[data-state="b"] .t-icon[data-icon="a"] {
    opacity: 0;
    filter: blur(var(--icon-swap-blur));
    transform: scale(var(--icon-swap-start-scale));
  }
  @media (prefers-reduced-motion: reduce) {
    .t-icon-swap .t-icon { transition: none !important; }
  }
  .inv-tabs, .p-filters { --tab2-on: rgba(0, 0, 0, 0.05); }
  @media (prefers-color-scheme: dark) { .inv-tabs, .p-filters { --tab2-on: rgba(255, 255, 255, 0.1); } }
  .inv-tabs { display: flex; gap: 6px; }
  .inv-tabs .t-tab, .p-filters .chip { height: 28px; padding: 0 12px; font-size: 13px; font-weight: 500; }
  .inv-tabs .t-tabs-pill { background: var(--tab2-on); box-shadow: none; width: var(--pill-w, 0px); transform: translateX(var(--pill-x, 0px)); }
  .p-filters .chip { background: transparent; color: var(--c-tabs-text); box-shadow: none; }
  .p-filters .chip:hover { color: var(--c-tabs-text-h); }
  .p-filters .chip[aria-pressed="true"] { background: var(--tab2-on); color: var(--c-tabs-text-on); box-shadow: none; }
  .inv-pages { display: grid; --page-slide-dur: 250ms; --page-fade-dur: 250ms; --page-slide-distance: 8px; --page-blur: 3px; }
  .inv-pages > .t-page { grid-area: 1 / 1; min-width: 0; opacity: 0; pointer-events: none;
    transform: translateX(var(--t-page-from-x, 0px)); filter: blur(var(--page-blur));
    transition: opacity var(--page-fade-dur) var(--ease-smooth-out), transform var(--page-slide-dur) var(--ease-smooth-out),
      filter var(--page-slide-dur) var(--ease-smooth-out); }
  .inv-pages > .t-page[data-page-id="link"] { --t-page-from-x: calc(var(--page-slide-distance) * -1); }
  .inv-pages > .t-page[data-page-id="email"] { --t-page-from-x: var(--page-slide-distance); }
  .inv-pages[data-page="link"] > .t-page[data-page-id="link"],
  .inv-pages[data-page="email"] > .t-page[data-page-id="email"] { opacity: 1; pointer-events: auto; transform: none; filter: blur(0); }
  .code-row { display: flex; gap: 6px; align-items: stretch; }
  /* Same box as the email field next door (Refine .r-input): 32px, 12px
     padding, the field radius. */
  code.cmd { flex: 1; min-width: 0; display: block; height: 32px; padding: 0 12px; border-radius: var(--r-field); background: var(--c-field-bg);
    font: 400 11.5px/32px var(--font-mono); color: var(--c-text);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; user-select: all; }

  /* join card */
  .join .body { padding: 2px 16px 16px; display: flex; flex-direction: column; gap: 14px; }

  /* Settings pages slide in over the menu, as the site's ⋮ menu pages do
     (08 page side-by-side); the slide carries the height between pages. */
  .pop-slide { position: relative; overflow: hidden;
    --page-slide-dur: 250ms; --page-fade-dur: 250ms; --page-slide-distance: 8px; --page-blur: 3px;
    transition: height var(--page-slide-dur) var(--ease-smooth-out); }
  .pop-slide > .t-page { position: absolute; top: 0; left: 0; right: 0; opacity: 0; pointer-events: none;
    transform: translateX(var(--t-page-from-x, 0px)); filter: blur(var(--page-blur));
    transition: opacity var(--page-fade-dur) var(--ease-smooth-out), transform var(--page-slide-dur) var(--ease-smooth-out),
      filter var(--page-slide-dur) var(--ease-smooth-out);
    will-change: opacity, transform, filter; }
  .pop-slide > .t-page { --t-page-from-x: var(--page-slide-distance); padding: 6px; }
  .pop-slide > .t-page:first-child { --t-page-from-x: calc(var(--page-slide-distance) * -1); }
  .pop-slide > .t-page.is-active { opacity: 1; pointer-events: auto; transform: none; filter: blur(0); }
  .set-back { display: flex; align-items: center; gap: 4px; width: 100%; min-height: 32px; padding: 0 8px 0 4px;
    border: 0; border-radius: 8px; background: transparent; cursor: pointer; text-align: left;
    font-size: 13px; font-weight: 500; line-height: 16px; color: var(--c-text); transition: background 0.1s ease; }
  .set-back:hover { background: var(--c-ghost-h); }
  .set-back:active { background: var(--c-ghost-a); }
  .set-back-ic { display: flex; flex: none; color: var(--c-text-faint); }
  .set-back-ic svg { width: 16px; height: 16px; display: block; }
  .menu-divider { height: 1px; margin: 6px -6px; background: var(--c-line); }
  .pop-body { padding: 6px 4px 4px; display: flex; flex-direction: column; gap: 14px; }

  /* Settings card: the site's ⋮ menu (Refine tool dropdown), widening for the
     forms like the site's Feedback page (01 card resize). */
  .settings { --s-narrow: 264px; --s-wide: 316px; width: var(--s-narrow); transition: width var(--resize-dur, 300ms) var(--ease-smooth-out); }
  .settings.is-wide { width: var(--s-wide); }
  /* Each page is laid out at the width it's shown at, not the card's width
     mid-resize: its text never re-wraps on the way, so the height the slide
     moves to is right from the start (no bounce once the width settles). */
  .settings .pop-slide > .t-page { right: auto; width: var(--s-narrow); }
  .settings .pop-slide > .t-page[data-page-id="cursor"], .settings .pop-slide > .t-page[data-page-id="feedback"],
  .settings .pop-slide > .t-page[data-page-id="report"], .settings .pop-slide > .t-page[data-page-id="rooms"] { width: var(--s-wide); }
  /* All my rooms: a row per room (name, what it is, how long it's run) with
     its Stop button. Stop arms on the first click and stops on the second. */
  .rooms { display: flex; flex-direction: column; }
  .rooms .m-desc { padding: 6px 8px 0; }
  .room-row { display: flex; align-items: center; gap: 10px; min-height: 44px; padding: 4px 2px 4px 8px; }
  .room-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .room-name { display: flex; align-items: baseline; gap: 6px; min-width: 0; font-size: 13px; line-height: 16px; color: var(--c-text); }
  .room-name b { font-weight: 400; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .room-tag { flex: none; font-size: 11px; line-height: 14px; color: var(--c-text-faint); }
  .room-sub { font-size: 12px; line-height: 15px; color: var(--c-text-mut); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .room-row .btn-sec { flex: none; min-width: 64px; }
  .room-row .btn-sec.is-confirm { color: var(--c-danger); }
  .room-row .btn-sec[disabled] { opacity: 0.6; cursor: default; scale: 1; }
  .rooms > .m-note { margin: 6px 8px 4px; }
  .m-item { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 32px; padding: 0 8px; border: 0; border-radius: 8px;
    background: transparent; color: var(--c-text); font-size: 13px; font-weight: 400; line-height: 16px; text-align: left; cursor: pointer;
    transition: background 0.1s ease; }
  .m-item:hover { background: var(--c-ghost-h); }
  .m-item:active { background: var(--c-ghost-a); }
  .m-item.is-disabled { cursor: not-allowed; color: var(--c-text-faint); }
  .m-item.is-disabled:hover, .m-item.is-disabled:active { background: transparent; }
  /* A disabled item that says why, with a way to get it: a regular item
     (same height and padding as the rest), then its own line of help text. */
  .m-group { display: flex; flex-direction: column; }
  /* Descriptive text (notes and explanations under a title or setting) all
     reads like this: 12px on 18px, in --c-desc. */
  .m-desc { margin: 0; padding: 0 8px 8px; font-size: 12px; font-weight: 400; line-height: 18px; color: var(--c-desc); text-wrap: pretty; overflow-wrap: break-word; }
  /* Blue links: the site's footnote-link style (a quiet underline 3px below
     the text that firms up on hover), in blue. */
  .m-desc a, .p-foot a, .m-note a { color: var(--c-blue); font-weight: inherit; cursor: pointer;
    text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 3px;
    text-decoration-color: color-mix(in srgb, var(--c-blue) 30%, transparent);
    transition: text-decoration-color 150ms var(--ease-smooth-out); }
  .m-desc a:hover, .p-foot a:hover, .m-note a:hover { text-decoration-color: currentColor; }
  .m-label { flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .m-label .m-sub { color: var(--c-text-faint); font-size: 11px; }
  .m-trail { display: flex; align-items: center; gap: 4px; flex: none; margin-left: auto; }
  .m-value { font-size: 11px; line-height: 14px; color: var(--c-text-faint); }
  .m-dot { width: 10px; height: 10px; border-radius: 50%; box-shadow: inset 0 0 0 1px var(--c-swatch-ring); }
  .m-chev, .m-check { display: flex; flex: none; color: var(--c-text-faint); }
  .m-chev svg, .m-check svg { width: 16px; height: 16px; display: block; }
  .m-check { visibility: hidden; color: var(--c-text); }
  .m-item[aria-checked="true"] .m-check { visibility: visible; }
  .m-note { margin: 6px 8px 4px; font-size: 12px; font-weight: 400; line-height: 18px; color: var(--c-desc); text-wrap: pretty; overflow-wrap: break-word; }
  .m-note[data-kind="ok"] { color: var(--c-success); }
  .m-note[data-kind="err"] { color: var(--c-danger); }
  .m-note[hidden] { display: none; }

  /* Stop and remove room: the site's dialog (site/styles.css .au-modal), the
     06 modal recipe: the backdrop fades, the card scales up from 0.96, and
     closing is quicker. */
  .rm-modal { position: fixed; inset: 0; z-index: 10; display: flex; align-items: center; justify-content: center; padding: 16px; pointer-events: auto; }
  .rm-modal[hidden] { display: none; }
  .rm-backdrop { position: absolute; inset: 0; background: rgba(0, 0, 0, 0.45); opacity: 0; transition: opacity 250ms var(--ease-smooth-out); }
  .rm-card { position: relative; width: min(100%, 369px); padding: 20px; border-radius: 24px;
    display: flex; flex-direction: column; gap: 24px; background: #fff; color: #0d0d0d;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.04), inset 0 0 0 1px rgba(0, 0, 0, 0.06), inset 0 -1px 0 0 rgba(0, 0, 0, 0.06);
    opacity: 0; transform: scale(0.96); will-change: transform, opacity;
    transition: transform 250ms var(--ease-smooth-out), opacity 250ms var(--ease-smooth-out); }
  .rm-modal.is-open .rm-backdrop { opacity: 1; }
  .rm-modal.is-open .rm-card { opacity: 1; transform: none; }
  .rm-modal.is-closing .rm-backdrop { opacity: 0; transition-duration: 150ms; }
  .rm-modal.is-closing .rm-card { opacity: 0; transform: scale(0.96); transition-duration: 150ms; }
  .rm-x { position: absolute; top: 12px; right: 12px; width: 28px; height: 28px; display: grid; place-items: center;
    border: 0; border-radius: 50%; background: none; color: inherit; opacity: 0.55; cursor: pointer;
    transition: opacity 120ms ease, background-color 120ms ease, scale 120ms var(--ease-smooth-out); }
  .rm-x:hover { opacity: 0.9; background: rgba(0, 0, 0, 0.05); }
  .rm-x:active { scale: 0.9; }
  .rm-x svg { width: 14px; height: 14px; display: block; }
  .rm-intro { margin: 0; padding-right: 24px; font: 400 16px/24px var(--font); text-wrap: pretty; }
  .rm-muted { display: block; color: #8a8a8a; }
  .rm-note { margin: -12px 0 0; font: 400 13px/1.4 var(--font); color: #d62b11; text-wrap: pretty; }
  .rm-note[hidden] { display: none; }
  .rm-actions { display: flex; gap: 8px; }
  .rm-btn { flex: 1 1 0; min-width: 0; height: 40px; border: 0; border-radius: 26px; cursor: pointer; font: 500 13px/13px var(--font);
    transition: background-color 120ms ease, opacity 120ms ease, scale 120ms var(--ease-smooth-out); }
  .rm-btn:not([disabled]):active { scale: 0.96; }
  .rm-btn[disabled] { opacity: 0.6; cursor: default; }
  .rm-btn:focus-visible, .rm-x:focus-visible { outline: 2px solid var(--c-text); outline-offset: 2px; }
  .rm-cancel { background: #f5f5f5; color: #17181c; }
  .rm-cancel:not([disabled]):hover { background: #ececec; }
  .rm-go { background: #e5484d; color: #fff; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2); }
  .rm-go:not([disabled]):hover { background: #d93d42; }
  @media (prefers-color-scheme: dark) {
    .rm-card { background: #1b1b1d; color: #f2f2f2; box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.07), 0 24px 60px rgba(0, 0, 0, 0.5); }
    .rm-x:hover { background: rgba(255, 255, 255, 0.08); }
    .rm-cancel { background: rgba(255, 255, 255, 0.08); color: #ededed; }
    .rm-cancel:not([disabled]):hover { background: rgba(255, 255, 255, 0.12); }
    .rm-note { color: #ff6b5a; }
  }
  @media (prefers-reduced-motion: reduce) {
    .rm-backdrop, .rm-card, .rm-x, .rm-btn { transition: none; }
  }

  /* Feedback: the site's ⋮ menu form */
  .fb { display: flex; flex-direction: column; gap: 8px; padding: 2px 2px 4px; }
  .fb .m-note { margin: -2px 2px 0; }
  .fb-intro { margin: 0 2px 2px; font-size: 12px; line-height: 16px; color: var(--c-label); text-wrap: pretty; }
  .fb-input { width: 100%; padding: 0 12px; border: 1px solid #dcdcdc; border-radius: 10px; outline: none;
    font: 400 13px/1.4 var(--font); color: #0f0f0f; background: #fff; transition: border-color 120ms ease; }
  textarea.fb-input { min-height: 130px; padding-top: 10px; padding-bottom: 10px; resize: none; display: block; }
  input.fb-input { height: 40px; }
  .fb-input::placeholder { color: #828282; }
  .fb-input:focus { border-color: #585858; }
  .fb-input.is-error { border-color: #e23014; }
  .fb-input.is-shaking { animation: t-input-shake calc(var(--shake-dur-a) * 2 + var(--shake-dur-b) * 2) linear; }
  .fb-send { height: 40px; border: 0; border-radius: 26px; cursor: pointer; font: 500 13px/13px var(--font);
    color: #fff; background: #17181c; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2);
    transition: background-color 120ms ease, scale 120ms var(--ease-smooth-out); }
  .fb-send:hover { background: #2a2a2a; }
  .fb-send:not([disabled]):active { scale: 0.96; background: #000; }
  .fb-send[disabled] { opacity: 0.6; cursor: default; }
  @media (prefers-color-scheme: dark) {
    .fb-input { background: #151517; color: #f2f2f2; border-color: #3a3a3d; }
    .fb-input:focus { border-color: #a5a5a5; }
    .fb-send { background: #f2f2f2; color: #111; }
    .fb-send:hover { background: #e8e8e8; }
  }
  .field { display: flex; flex-direction: column; gap: 6px; }
  .field > span { font-size: 12px; font-weight: 500; color: var(--c-text-mut); }
  .swatches { display: flex; gap: 8px; }
  .sw { width: 26px; height: 26px; border-radius: 50%; border: none; padding: 0; cursor: pointer; background: var(--c);
    box-shadow: inset 0 0 0 1px var(--c-swatch-ring); transition: transform var(--duration-fast) var(--ease-bounce), box-shadow var(--duration-quick) ease; }
  .sw:hover { transform: scale(1.1); }
  .sw[aria-checked="true"] { box-shadow: 0 0 0 2px var(--menu-bg), 0 0 0 4px var(--c); }
  .ag-tabs .t-tab { font-size: 12px; padding: 0 4px; }
  .agent-row { display: flex; align-items: center; gap: 6px; height: 34px; padding: 0 4px 0 12px; border-radius: 10px; background: var(--c-field-bg);
    font-size: 13px; font-weight: 500; color: var(--c-text); min-width: 0; }
  .agent-row .spark { display: flex; color: var(--c-blue); flex: none; }
  .agent-row .what { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .agent-row .what i { font-style: normal; font-weight: 400; color: var(--c-text-faint); }
  .agent-row .none { font-weight: 400; color: var(--c-text-mut); }
  .agent-row .change { margin-left: auto; flex: none; height: 26px; padding: 0 9px; border: none; border-radius: 7px; background: transparent;
    color: var(--c-blue); font: inherit; font-size: 12px; font-weight: 500; cursor: pointer; transition: background 0.12s ease, scale 0.12s ease; }
  .agent-row .change:hover { background: var(--c-blue-bg); }
  .agent-row .change:active { scale: var(--press-scale); }
  .preview { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 12px; background: var(--c-field-bg); min-height: 56px; }
  .preview .cursor { position: relative; opacity: 1; transform: none !important; height: 36px; width: 100%; }

  /* avatar tooltip: 17 tooltip (the box itself is .t-tt) */
  .tt-in { display: inline-flex; flex-direction: column; gap: 1px; width: max-content; align-self: center; }
  .tt-name { font-weight: 500; color: var(--c-text); }
  .tt-you { color: var(--c-text-faint); font-weight: 400; }
  .tt-sub { color: var(--c-text-mut); font-weight: 400; }
  .tt-sub .t-shimmer { font-weight: 500; }

  /* live sync row (the switch is .t-toggle, 27 toggle) */
  .sync-row { display: flex; align-items: center; gap: 12px; margin: 0 6px 6px; padding: 10px 10px 10px 12px; border-radius: 10px; background: var(--c-field-bg); }
  .sync-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .sync-title { font-size: 13px; font-weight: 500; line-height: 16px; color: var(--c-text); }
  .sync-sub { font-size: 12px; font-weight: 400; line-height: 15px; color: var(--c-text-mut);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sync-sub.is-warn { color: #a3700a; }
  .sync-sub.wrap { white-space: normal; }
  .inv-note { margin: 0; font-size: 12px; font-weight: 400; line-height: 18px; color: var(--c-desc); text-wrap: pretty; overflow-wrap: break-word; }
  /* Each invite tab's own note, under both pages. */
  .inv-notes[data-page="link"] > [data-note="email"], .inv-notes[data-page="email"] > [data-note="link"] { display: none; }

  /* Sharing settings: a plain section on the invite page, always open. */
  .share-head { padding: 12px 14px 8px 16px; }
  .share-body { padding: 0 14px 14px 16px; display: flex; flex-direction: column; gap: 10px; }
  /* Sharing mode: a secondary button that opens a menu (05 menu dropdown). */
  .share-mode { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  /* Flat, like the selected secondary tab (Invite link): a soft fill, no lift. */
  .mode-btn { flex: none; gap: 4px; height: 28px; padding: 0 8px 0 12px; font-size: 13px; font-weight: 500;
    --mode-bg: rgba(0, 0, 0, 0.05); --mode-bg-h: rgba(0, 0, 0, 0.08); background: var(--mode-bg); box-shadow: none; }
  .mode-btn:hover, .mode-btn[aria-expanded="true"] { background: var(--mode-bg-h); }
  @media (prefers-color-scheme: dark) { .mode-btn { --mode-bg: rgba(255, 255, 255, 0.1); --mode-bg-h: rgba(255, 255, 255, 0.14); } }
  /* The pill's own chevron (.pill-chev). It stays put while the menu is open. */
  .card.mmenu { width: 200px; }
  /* What the mode means, as a banner: amber when the code leaves this machine. */
  .share-banner { display: flex; gap: 8px; padding: 8px 10px; border-radius: 10px; background: color-mix(in srgb, var(--c-fill) 50%, transparent); }
  .share-banner p { margin: 0; font-size: 12px; line-height: 16px; color: var(--c-label); }
  .share-banner strong { font-weight: 500; color: var(--c-text); }
  .share-banner-icon { flex: none; display: flex; padding-top: 0; color: var(--c-text-faint); }
  .share-banner-icon svg { width: 16px; height: 16px; display: block; }
  .share-banner.is-warn { background: color-mix(in srgb, var(--c-warn) 14%, transparent); }
  .share-banner.is-warn .share-banner-icon { color: #a87600; }
  @media (prefers-color-scheme: dark) { .share-banner.is-warn .share-banner-icon { color: var(--c-warn); } }
  .share-pw { display: flex; align-items: center; gap: 12px; }
  .share-sep { height: 1px; margin: 2px 0; background: var(--c-line); }
  .share-mode .sync-title, .share-pw .sync-title { font-weight: 400; }
  .link-btn { appearance: none; border: 0; background: none; padding: 0; font: inherit; color: var(--c-blue, #0071e2); cursor: pointer; }
  .t-input.is-error { box-shadow: inset 0 0 0 1px #e5484d; }

  /* toasts: one at a time (Refine toast surface, placed by the stack recipe's
     .t-stack-banner, always at depth 0) */
  .toasts { position: fixed; left: 50%; bottom: 24px; width: 0; height: 0; pointer-events: none; }
  /* Narrow windows: a wide toast would slide under the dock, so sit above it. */
  @media (max-width: 1000px) { .toasts { bottom: 84px; } }
  /* Leaving toasts (closed, or pushed out of the stack): the movement keeps
     the toast curve, but the fade runs on an even in-out curve. On the stock
     curve most of the opacity is gone in the first 50ms and the toast seems
     to vanish rather than fade. Both finish before the element is removed. */
  .toast.t-stack-banner.is-closing {
    transition: transform var(--toast-close) var(--toast-ease), opacity 300ms cubic-bezier(0.4, 0, 0.6, 1), filter 300ms cubic-bezier(0.4, 0, 0.6, 1); }
  /* Replaced by a newer toast: shrinks, blurs and fades where it is while the
     new one rises in over it. */
  .toast.t-stack-banner.is-replaced { z-index: 0; pointer-events: none; transform-origin: 50% 50%;
    transform: scale(0.9); opacity: 0; filter: blur(4px);
    transition: transform var(--toast-close) var(--toast-ease), opacity 300ms cubic-bezier(0.4, 0, 0.6, 1), filter 300ms cubic-bezier(0.4, 0, 0.6, 1); }
  .toast .dot { width: 8px; height: 8px; border-radius: 50%; flex: none; }
  .toast b { font-weight: 500; }
  .toast.has-actions { pointer-events: auto; height: 40px; padding: 0 6px 0 12px; gap: 8px; }
  .t-btn[data-take="theirs"], .t-btn[data-offer="take"] { color: var(--c-blue); }
  /* Live-sync conflict: M keeps mine, T takes theirs, on the newest conflict
     toast (.is-keyed). The keycaps match the site's live-sync card: M in a
     neutral cap, T in a blue one. Other conflict toasts wait their turn, capless. */
  .toast { --kc-bg: #f7f7f7; --kc-ring: rgba(0, 0, 0, 0.1); --kc-on: #0071e2; --kc-on-bg: #eef5fd; --kc-on-ring: rgba(0, 113, 226, 0.42); }
  @media (prefers-color-scheme: dark) {
    .toast { --kc-bg: #252525; --kc-ring: rgba(255, 255, 255, 0.1); --kc-on: #4aa3ff; --kc-on-bg: rgba(0, 113, 226, 0.16); --kc-on-ring: rgba(74, 163, 255, 0.45); }
  }
  .t-btn .kc { display: none; }
  .toast.is-keyed .t-btn:has(.kc) { padding-left: 5px; gap: 6px; }
  .toast.is-keyed .t-btn .kc { display: inline-grid; place-items: center; min-width: 18px; height: 18px; padding: 0 4px; border-radius: 5px;
    font: 500 11px/1 var(--font); color: var(--c-text); background: var(--kc-bg); box-shadow: inset 0 0 0 1px var(--kc-ring), 0 1px 0 var(--kc-ring);
    transition: transform 120ms var(--ease-smooth-out); }
  .toast.is-keyed .t-btn[data-take="theirs"] .kc { color: var(--kc-on); background: var(--kc-on-bg); box-shadow: inset 0 0 0 1px var(--kc-on-ring), 0 1px 0 var(--kc-on-ring); }
  .t-btn.is-press .kc { transform: translateY(1px) scale(0.92); }
  .toast .muted { color: var(--c-text-mut); }
  /* A room notice is a sentence: one line, cut short on narrow windows (the full text is its title). */
  .toast .t-msg { max-width: min(520px, calc(100vw - 96px)); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  /* ── comments: dock button (03 notification badge for unread) ── */
  .bar-btn { position: relative; width: 32px; height: 32px; border: none; border-radius: 6px; display: grid; place-items: center; flex: none;
    background: transparent; color: var(--c-text); cursor: pointer;
    transition: background 0.12s ease, color 0.12s ease, scale 0.12s ease; }
  .bar-btn:hover { background: var(--dock-hover); }
  #sbtn { border-radius: 6px 14px 14px 6px; }
  .bar-btn:active { scale: var(--press-scale); }
  /* Open: the panel, the people popover and settings all show it the same way. */
  .bar-btn[aria-pressed="true"], .bar-btn[aria-expanded="true"], .pill[aria-expanded="true"] { background: var(--dock-hover); }
  .bar-btn[hidden] { display: none; }
  /* Keyboard focus only, in the design's focus color (no browser ring in the
     system accent color after a click or a menu closing). */
  .pill:focus, .bar-btn:focus { outline: none; }
  .pill:focus-visible, .bar-btn:focus-visible { outline: 2px solid var(--c-focus); outline-offset: 2px; }

  /* ── comments: pick mode, hover and selection boxes (01 card resize as they follow) ── */
  .cm-catch { position: fixed; inset: 0; pointer-events: auto; display: none;
    cursor: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='26' height='26' viewBox='0 0 26 26'><path d='M3 23V13a10 10 0 1 1 10 10H3z' fill='white' stroke='black' stroke-width='1.4' stroke-linejoin='round'/><path d='M13 9v8M9 13h8' stroke='black' stroke-width='1.6' stroke-linecap='round'/></svg>") 3 23, crosshair; }
  .cm-catch.is-on { display: block; }
  .box { position: absolute; left: 0; top: 0; border-radius: 5px; pointer-events: none; opacity: 0;
    box-shadow: 0 0 0 1.5px var(--hc, var(--c-blue)); background: color-mix(in srgb, var(--hc, var(--c-blue)) 6%, transparent);
    transition: opacity var(--duration-quick) var(--ease-out), transform var(--resize-dur) var(--resize-ease),
      width var(--resize-dur) var(--resize-ease), height var(--resize-dur) var(--resize-ease); }
  .box.is-on { opacity: 1; }
  .box.is-sel { background: transparent; box-shadow: 0 0 0 1.5px var(--hc, var(--c-blue)), 0 0 0 4px color-mix(in srgb, var(--hc, var(--c-blue)) 16%, transparent); }
  .box .lbl { position: absolute; left: -1.5px; bottom: calc(100% + 5px); height: 19px; padding: 0 7px; border-radius: 5px;
    background: var(--hc, var(--c-blue)); color: var(--hink, #fff); font-size: 11px; font-weight: 500; line-height: 19px;
    white-space: nowrap; max-width: 280px; overflow: hidden; text-overflow: ellipsis; }
  .box .lbl:empty { display: none; }
  /* Someone else picking an element to comment on: a dashed outline in their
     color; once they write, solid with "<name> is commenting". */
  .box.is-peer { background: transparent; box-shadow: none; outline: 1.5px dashed var(--hc, var(--c-blue)); outline-offset: -1.5px; }
  .box.is-peer.is-draft { outline: none; box-shadow: 0 0 0 1.5px var(--hc, var(--c-blue)), 0 0 0 4px color-mix(in srgb, var(--hc, var(--c-blue)) 16%, transparent); }

  /* ── comments: pins (Figma-style bubble). Appear: 03 badge pop. Hover: 01 card resize. ── */
  .pin { position: absolute; left: 0; top: 0; width: 0; height: 0; pointer-events: none; }
  .pin-b { position: absolute; left: 0; bottom: 0; display: flex; align-items: flex-start; gap: 8px; padding: 4px;
    width: max-content; max-width: 32px; max-height: 32px; border-radius: 16px 16px 16px 3px; background: var(--surface);
    box-shadow: var(--panel-shadow); overflow: hidden; pointer-events: auto; cursor: pointer; transform-origin: 0 100%;
    transition: max-width var(--resize-dur) var(--resize-ease), max-height var(--resize-dur) var(--resize-ease),
      box-shadow var(--duration-quick) ease, scale 0.12s ease; }
  .pin.is-new .pin-b { animation: pin-pop var(--badge-pop-dur) var(--badge-pop-ease) both; }
  @keyframes pin-pop { from { opacity: 0; scale: 0; filter: blur(var(--badge-blur)); } to { opacity: 1; scale: 1; filter: blur(0); } }
  .pin-b:active { scale: var(--press-scale); }
  .pin:hover .pin-b { max-width: 270px; max-height: 120px; z-index: 2; }
  .pin.is-open .pin-b { box-shadow: 0 0 0 2px var(--pc), var(--panel-shadow); }
  .pin.is-resolved .pin-b { opacity: 0.55; }
  .pin.is-gone { visibility: hidden; }
  .pin .av { margin: 0; box-shadow: none; width: 24px; height: 24px; font-size: 10px; transform: none; }
  .pin-prev { display: flex; flex-direction: column; gap: 2px; width: 220px; padding: 2px 8px 3px 0; opacity: 0;
    transition: opacity var(--text-swap-dur) var(--text-swap-ease); }
  .pin:hover .pin-prev { opacity: 1; transition-delay: var(--duration-micro); }
  .pin-top { display: flex; align-items: baseline; gap: 6px; font-size: 12px; line-height: 15px; font-weight: 600; color: var(--c-text); white-space: nowrap; }
  .pin-top .ago { font-weight: 400; color: var(--c-text-faint); }
  .pin-text { font-size: 12px; font-weight: 400; line-height: 16px; color: var(--c-text-mut); white-space: normal;
    display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .pin-more { font-size: 11.5px; font-weight: 500; color: var(--c-blue); line-height: 15px; }

  /* ── comments: thread card (05 dropdown from its pin; new comments 18 texts reveal) ── */
  .thread { position: fixed; left: 0; top: 0; width: 304px; max-height: min(480px, calc(100vh - 24px)); display: flex; flex-direction: column;
    background: var(--surface); border-radius: var(--r-panel); box-shadow: var(--panel-shadow); }
  .th-head { display: flex; align-items: center; gap: 2px; padding: 8px 8px 6px 14px; border-bottom: 1px solid var(--c-line); }
  .th-target { flex: 1; min-width: 0; font-size: 12px; font-weight: 500; color: var(--c-text-mut); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .th-target b { color: var(--c-text); font-weight: 500; }
  .ib.is-done { color: var(--c-success); }
  .th-list { overflow-y: auto; padding: 6px 0; scrollbar-width: thin; }
  .cmt { position: relative; display: flex; gap: 10px; padding: 8px 14px; }
  .cmt .av { margin: 0; box-shadow: none; width: 24px; height: 24px; font-size: 10px; flex: none; transform: none; }
  .cmt-body { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 3px; }
  .cmt-top { display: flex; align-items: baseline; gap: 6px; font-size: 12.5px; font-weight: 600; line-height: 16px; color: var(--c-text); }
  .cmt-top .ago { font-weight: 400; font-size: 11.5px; color: var(--c-text-faint); }
  .cmt-text { font-size: 13px; font-weight: 400; line-height: 18px; color: var(--c-text); white-space: pre-wrap; overflow-wrap: anywhere; }
  .cmt .del { position: absolute; right: 8px; top: 6px; width: 24px; height: 24px; opacity: 0; transition: opacity var(--duration-quick) ease, background 0.12s ease; }
  .cmt:hover .del { opacity: 1; }
  .composer { display: flex; align-items: flex-end; gap: 6px; padding: 8px 8px 8px 12px; border-top: 1px solid var(--c-line); }
  .thread.is-draft .composer { border-top: none; }
  .composer .av { margin: 0 0 4px; box-shadow: none; width: 24px; height: 24px; font-size: 10px; flex: none; transform: none; }
  .composer textarea { flex: 1; min-width: 0; min-height: 32px; max-height: 140px; resize: none; border: none; outline: none; border-radius: 10px;
    padding: 7px 10px; background: var(--c-control-bg); color: var(--c-text); font: 400 13px/18px var(--font);
    box-shadow: inset 0 0 0 1px transparent; transition: box-shadow var(--duration-quick) ease; }
  .composer textarea::placeholder { color: var(--c-text-faint); }
  .composer textarea:focus { box-shadow: inset 0 0 0 1px var(--c-focus); }
  /* Send: the transitions builder's round send (.cm-send). Grey until there's
     text, then the site's primary CTA. */
  .send { position: relative; width: 32px; height: 32px; flex: none; padding: 0; border: 0; border-radius: 54px; display: grid; place-items: center; cursor: pointer;
    background: #17181c; color: #fff; box-shadow: 0 1px 2px 0 rgba(0, 0, 0, 0.2);
    transition: background-color 200ms var(--ease-smooth-out), color 200ms var(--ease-smooth-out), box-shadow 200ms var(--ease-smooth-out), transform 160ms var(--ease-smooth-out); }
  .send svg { width: 16px; height: 16px; display: block; }
  .send:not(:disabled):hover { background: #2a2a2a; }
  .send:not(:disabled):active { background: #000; transform: scale(0.95); }
  .send:disabled { cursor: default; background: rgba(198, 198, 198, 0.3); color: rgba(37, 37, 37, 0.5);
    box-shadow: 0 1px 3px 0 rgba(0, 0, 0, 0.04), inset 0 -1px 0 0 rgba(0, 0, 0, 0.08), inset 0 0 0 1px rgba(196, 196, 196, 0.1), inset 0 0 0 1px rgba(0, 0, 0, 0.08); }
  .send:focus-visible { outline: 2px solid var(--c-focus); outline-offset: 2px; }
  @media (prefers-color-scheme: dark) {
    .send { background: #fff; color: #0d0d0d; }
    .send:not(:disabled):hover { background: #e8e8e8; }
    .send:not(:disabled):active { background: #d8d8d8; }
    .send:disabled { background: rgba(255, 255, 255, 0.04); color: rgba(255, 255, 255, 0.4);
      box-shadow: 0 1px 1px 0 rgba(0, 0, 0, 0.24), inset 0 1px 0 0 rgba(255, 255, 255, 0.06), inset 0 0 0 1px rgba(255, 255, 255, 0.04); }
  }

  /* ── comments + activity panel: a dock card like the people popover and
     settings (05 dropdown, growing from the dock), just taller ── */
  .card.panel { width: 340px; max-width: calc(100vw - 32px); height: min(560px, calc(100vh - 88px)); display: flex; flex-direction: column; }
  .p-head { display: flex; align-items: center; gap: 4px; padding: 10px 8px 8px 10px; }
  .p-tabs { flex: 1; margin-right: 4px; }
  .t-tab .n { font-size: 11px; color: var(--c-text-faint); font-variant-numeric: tabular-nums; }
  .p-filters { display: flex; gap: 6px; padding: 0 12px 8px; }
  /* Comments and Activity are two pages that slide past each other when the
     tab changes (08 page side-by-side): the old one drifts out and blurs, the
     new one comes in from its own side. */
  .p-pages { position: relative; flex: 1; min-height: 0; overflow: hidden;
    --page-slide-dur: 250ms; --page-fade-dur: 250ms; --page-slide-distance: 8px; --page-blur: 3px; }
  .p-pages > .t-page { position: absolute; inset: 0; display: flex; flex-direction: column; opacity: 0; pointer-events: none;
    transform: translateX(var(--t-page-from-x, 0px)); filter: blur(var(--page-blur));
    transition: opacity var(--page-fade-dur) var(--ease-smooth-out), transform var(--page-slide-dur) var(--ease-smooth-out),
      filter var(--page-slide-dur) var(--ease-smooth-out);
    will-change: transform, opacity, filter; }
  .p-pages > .t-page[data-page-id="comments"] { --t-page-from-x: calc(var(--page-slide-distance) * -1); }
  .p-pages > .t-page[data-page-id="activity"] { --t-page-from-x: var(--page-slide-distance); }
  .p-pages[data-page="comments"] > .t-page[data-page-id="comments"],
  .p-pages[data-page="activity"] > .t-page[data-page-id="activity"] { opacity: 1; pointer-events: auto; transform: none; filter: blur(0); }
  .p-list { flex: 1; min-height: 0; overflow-y: auto; padding: 0 6px 6px; display: flex; flex-direction: column; gap: 1px; scrollbar-width: thin; }
  .p-item { display: flex; gap: 10px; padding: 10px; border: none; border-radius: 10px; background: transparent; text-align: left;
    width: 100%; cursor: pointer; transition: background 0.12s ease; }
  .p-item:hover { background: var(--c-ghost-h); }
  .p-item:active { background: var(--c-ghost-a); }
  .p-item.is-open { background: var(--c-control-on); box-shadow: var(--shadow-control-on); }
  .p-item.is-resolved { opacity: 0.6; }
  /* No comment text under it (joined, edited): the sentence centres on the avatar. */
  .p-item.is-line { align-items: center; }
  .p-item .av { margin: 0; box-shadow: none; width: 28px; height: 28px; font-size: 11px; flex: none; transform: none; }
  .p-body { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 4px; }
  .p-top { display: flex; align-items: baseline; gap: 6px; font-size: 13px; line-height: 16px; color: var(--c-text); min-width: 0; }
  .p-top .who { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .p-top .ago { margin-left: auto; flex: none; font-size: 11.5px; font-weight: 400; color: var(--c-text-faint); }
  .p-text { font-size: 12.5px; font-weight: 400; line-height: 17px; color: var(--c-text); white-space: pre-wrap; overflow-wrap: anywhere;
    display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
  .p-sent { font-size: 12.5px; font-weight: 400; line-height: 17px; color: var(--c-text-mut); }
  .p-sent b { color: var(--c-text); font-weight: 600; }
  .p-meta { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 11.5px; font-weight: 400; line-height: 15px; color: var(--c-text-faint); }
  .p-tgt { min-width: 0; max-width: 100%; padding: 1px 6px; border-radius: 5px; background: var(--c-field-bg); color: var(--c-text-mut);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .p-meta .ok { display: inline-flex; color: var(--c-success); }
  .p-meta > span:not(.p-tgt) { flex: none; white-space: nowrap; }
  .p-empty { margin: auto; padding: 32px 28px; text-align: center; display: flex; flex-direction: column; align-items: center; gap: 8px; }
  .p-empty b { font-size: 13px; font-weight: 600; color: var(--c-text); }
  .p-empty span { font-size: 12px; font-weight: 400; line-height: 16px; color: var(--c-label); }
  .p-foot { padding: 10px 14px 12px; border-top: 1px solid var(--c-line); font-size: 12px; line-height: 18px; font-weight: 400; color: var(--c-desc); overflow-wrap: break-word; }
  /* The room note under the shortcuts: .m-desc's type (12px on 18px in --c-desc, set on .p-foot), in balanced lines like the old ⋮ menu note. */
  .p-foot .host-note { display: block; margin-top: 6px; line-height: 18px; text-wrap: balance; }
  .p-foot .host-note a, .m-desc a.own-line { display: block; width: fit-content; margin-top: 4px; }


  @media (prefers-reduced-motion: reduce) {
    .stack .av.is-joining, .stack .av.is-leaving, .stack .more.is-joining, .stack .more.is-bump,
    .cursor, .tag, .pill, .bar, .bar-btn, .settings, .status, .status.is-in, .av, .sw, .pill-chev, .box, .pin-b, .pin-prev, .mychat-grow,
    .pop-slide, .pop-slide > .t-page, .p-pages > .t-page, .inv-pages > .t-page, .t-btn .kc, .send,
    .cursor.has-chat .tag .chat { transition: none !important; animation: none !important; }
    .cursor.is-typing .tag .chat::after { animation: none !important; }
  }
</style>
<div class="layer" id="hl-layer"></div>
<div class="layer"><div class="box is-sel" id="cm-sel"></div><div class="box" id="cm-hover"><span class="lbl"></span></div></div>
<div class="layer" id="cursor-layer"></div>
<div class="layer" id="agent-layer"></div>
<div class="layer"><div class="mychat" id="mychat"><div class="mychat-grow" id="mychat-grow"><textarea id="mychat-input" maxlength="120" rows="1" cols="1" placeholder="Say something" aria-label="Say something"></textarea></div></div></div>
<div class="cm-catch" id="cm-catch" aria-hidden="true"></div>
<div class="layer" id="pin-layer"></div>
<div class="thread t-dropdown" id="thread" data-origin="top-left" role="dialog" aria-label="Comment thread"></div>
<div class="toasts t-stack" id="toasts"></div>
<div class="t-tt" id="tt" role="tooltip" data-show="false" aria-hidden="true"></div>
<div class="rm-modal" id="rm-modal" hidden>
  <div class="rm-backdrop" data-rm-close></div>
  <div class="rm-card" role="alertdialog" aria-modal="true" aria-labelledby="rm-title" aria-describedby="rm-desc">
    <button type="button" class="rm-x" data-rm-close aria-label="Close">${ICON_X}</button>
    <p class="rm-intro"><span id="rm-title">Stop and remove this room?</span><span class="rm-muted" id="rm-desc"></span></p>
    <p class="rm-note" id="rm-note" role="alert" hidden></p>
    <div class="rm-actions">
      <button type="button" class="rm-btn rm-cancel" id="rm-cancel" data-rm-close>Cancel</button>
      <button type="button" class="rm-btn rm-go" id="rm-go">Stop and remove</button>
    </div>
  </div>
</div>
<div class="dock" id="dock">
  <div class="card popover t-dropdown" data-origin="bottom-right" id="popover" role="dialog" aria-label="People in this room"></div>
  <div class="card pmenu t-dropdown" data-origin="top-right" id="pmenu" role="menu" aria-label="Person"></div>
  <div class="card pmenu mmenu t-dropdown" data-origin="top-right" id="mmenu" role="menu" aria-label="Access mode"></div>
  <div class="card join t-dropdown" data-origin="bottom-right" id="join" role="dialog" aria-label="Join the live session"></div>
  <aside class="card panel t-dropdown" data-origin="bottom-right" id="panel" aria-label="Comments and activity"></aside>
  <div class="card settings t-dropdown" data-origin="bottom-right" id="settings" role="dialog" aria-label="Settings">
    <div class="pop-slide" id="s-slide">
      <div class="t-page is-active" data-page-id="menu" id="s-menu" role="menu"></div>
      <div class="t-page" data-page-id="cursor" inert>${BACK("Your cursor")}<div class="pop-body" id="s-cursor"></div></div>
      <div class="t-page" data-page-id="appearance" inert>${BACK("Appearance")}<div id="s-appearance" role="menu"></div></div>
      <div class="t-page" data-page-id="rooms" inert>${BACK("All my rooms")}<div class="rooms" id="s-rooms"></div></div>
      <div class="t-page" data-page-id="feedback" inert>${BACK("Feedback")}
        <form class="fb" id="s-feedback" novalidate>
          <textarea class="fb-input" rows="6" maxlength="2000" placeholder="Share your feedback, idea or comment" aria-label="Your feedback"></textarea>
          <input class="fb-input" type="email" maxlength="200" placeholder="Email (optional)" aria-label="Your email (optional)" autocomplete="email" spellcheck="false" />
          <p class="m-note" role="status" hidden></p>
          <button type="submit" class="fb-send">Send feedback</button>
        </form>
      </div>
      <div class="t-page" data-page-id="report" inert>${BACK("Report room")}
        <form class="fb" id="s-report" novalidate>
          <p class="fb-intro">Tell us what’s wrong, like illegal content, a scam or harassment. We’ll look at the room. The host isn’t told who reported it.</p>
          <textarea class="fb-input" rows="6" maxlength="2000" placeholder="What’s wrong with this room?" aria-label="What’s wrong with this room"></textarea>
          <input class="fb-input" type="email" maxlength="200" placeholder="Email (optional, so we can reply)" aria-label="Your email (optional)" autocomplete="email" spellcheck="false" />
          <p class="m-note" role="status" hidden></p>
          <button type="submit" class="fb-send">Send report</button>
        </form>
      </div>
    </div>
  </div>
  <div class="bar" id="bar">
    <button class="pill" id="pill" aria-expanded="false" aria-haspopup="dialog"></button>
    <span class="bar-div" aria-hidden="true"></span>
    <button class="bar-btn" id="cbtn" aria-pressed="false" aria-label="Comments and activity" title="Comments and activity" hidden></button>
    <span class="bar-div" aria-hidden="true"></span>
    <button class="bar-btn" id="sbtn" aria-expanded="false" aria-haspopup="dialog" aria-label="Settings" title="Settings">${ICON_DOTS}</button>
  </div>
</div>`;

  const $ = (id) => root.getElementById(id);

  // ── motion helpers (transitions.dev recipes; timings read from the tokens) ──
  function cssMs(name, fallback) {
    const v = getComputedStyle(host).getPropertyValue(name).trim();
    const n = parseFloat(v);
    if (!isFinite(n)) return fallback;
    return v.endsWith("ms") ? n : v.endsWith("s") ? n * 1000 : n;
  }
  // Restart a one-shot keyframe class.
  function replay(el, cls) {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }
  // 05 menu dropdown: .is-open, or out through .is-closing.
  const ddTimers = new WeakMap();
  function dropdown(el, open) {
    clearTimeout(ddTimers.get(el));
    if (open) { el.classList.remove("is-closing"); el.classList.add("is-open"); return; }
    if (!el.classList.contains("is-open")) return;
    el.classList.remove("is-open");
    el.classList.add("is-closing");
    ddTimers.set(el, setTimeout(() => el.classList.remove("is-closing"), cssMs("--dropdown-close-dur", 150)));
  }
  const cursorLayer = $("cursor-layer");
  const agentLayer = $("agent-layer");
  const hlLayer = $("hl-layer");
  const pill = $("pill");
  const popover = $("popover");
  const joinCard = $("join");
  const popMain = popover;
  const toastsEl = $("toasts");
  const ttEl = $("tt");
  const mychat = $("mychat");
  const mychatInput = $("mychat-input");

  (document.documentElement || document.body).appendChild(host);

  // ── state ──────────────────────────────────────────────────────────────────
  const peers = new Map(); // conn → { conn, user, page, anchor, el, x, y, shown, chatUntil }
  const agents = new Map(); // agent id → { msg, el, targets, x, y, ... }
  let myConn = null;
  // Is the host's helper in the room? Editing waits for them. The room marks
  // the host's helper (it checks the host's secret), so nobody else can pose
  // as them.
  let hostConns = new Set();
  let hostOnline = true;
  let toldHost = null; // null (nothing said yet) · "offline" · "online"
  function tellHost(online) {
    hostOnline = online;
    if (CFG.host) return;
    if (!online && toldHost !== "offline") {
      toldHost = "offline";
      toast(`<span class="dot" style="background:var(--c-warn)"></span><span><b>The host is offline</b>&nbsp;· Editing isn't available until they're back</span>`, 9000);
    } else if (online && toldHost === "offline") {
      toldHost = "online";
      toast(`<span class="dot" style="background:var(--c-success)"></span><span><b>The host is back</b>&nbsp;· Editing works again.</span>`, 4000);
    }
  }
  let ws = null;
  let connected = false;
  let backoff = 400;
  const path = () => location.pathname;
  let lastPath = path();

  // ── element anchors (so cursors land on the same element at any size) ──────
  function uniqueId(el) {
    if (!el.id || !/^[A-Za-z][\w-]*$/.test(el.id)) return null;
    try { return document.querySelectorAll("#" + CSS.escape(el.id)).length === 1 ? "#" + CSS.escape(el.id) : null; } catch (e) { return null; }
  }
  function selectorFor(el) {
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== document.body && node !== document.documentElement && parts.length < 16) {
      const id = uniqueId(node);
      if (id) { parts.unshift(id); return parts.join(">"); }
      let part = node.localName;
      const parent = node.parentElement;
      if (parent) {
        const same = Array.prototype.filter.call(parent.children, (c) => c.localName === node.localName);
        if (same.length > 1) part += ":nth-of-type(" + (same.indexOf(node) + 1) + ")";
      }
      parts.unshift(part);
      node = parent;
    }
    parts.unshift("body");
    return parts.join(">");
  }
  function docSize() {
    const d = document.documentElement;
    return { w: Math.max(d.scrollWidth, innerWidth), h: Math.max(d.scrollHeight, innerHeight) };
  }
  // The page element under a point, looking through the overlay (in comment
  // mode the overlay covers the page).
  function pageElementAt(x, y) {
    for (let el of document.elementsFromPoint(x, y)) {
      if (el === host || host.contains(el)) continue;
      if (el === document.documentElement || el === document.body) return null;
      if (el.closest && el.closest("svg") && el.localName !== "svg") el = el.closest("svg");
      return el;
    }
    return null;
  }
  function anchorAt(x, y, target) {
    const ds = docSize();
    const a = { s: "", i: 0, rx: 0, ry: 0, fx: (x + scrollX) / ds.w, fy: (y + scrollY) / ds.h };
    const el = target || pageElementAt(x, y);
    if (!el) return a;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return a;
    a.s = selectorFor(el);
    a.rx = (x - r.left) / r.width;
    a.ry = (y - r.top) / r.height;
    return a;
  }
  const elCache = new Map();
  function resolveSel(s, i) {
    const key = s + "|" + (i || 0);
    const hit = elCache.get(key);
    const t = now();
    if (hit && hit.el && hit.el.isConnected && t - hit.t < 1000) return hit.el;
    let el = null;
    try {
      if (i) el = document.querySelectorAll(s)[i] || document.querySelector(s);
      else el = document.querySelector(s);
    } catch (e) { el = null; }
    elCache.set(key, { el, t });
    if (elCache.size > 400) elCache.clear();
    return el;
  }
  function pointFor(a) {
    if (!a) return null;
    if (a.s) {
      const el = resolveSel(a.s, a.i);
      if (el) {
        const r = el.getBoundingClientRect();
        if (r.width || r.height) return { x: r.left + a.rx * r.width, y: r.top + a.ry * r.height, el };
      }
    }
    const ds = docSize();
    return { x: a.fx * ds.w - scrollX, y: a.fy * ds.h - scrollY, el: null };
  }

  // ── people cursors ─────────────────────────────────────────────────────────
  function cursorMarkup(user, opts) {
    const ink = inkFor(user.color);
    const key = agentOf(user) || user.agent;
    const sub = agentLabel(key);
    return `
      <svg class="arrow" viewBox="0 0 20 20"><path d="${ARROW_PATH}" fill="${esc(user.color)}"/></svg>
      <div class="tag" style="background:${esc(user.color)};color:${ink}">
        <span class="who-row"><span class="who">${esc(user.name)}</span>${sub ? `<span class="sub">${AGENT_PATHS[key] ? agentIcon(key, 11) : ""}${esc(sub)}</span>` : ""}</span>
        <span class="chat">${opts && opts.chat ? esc(opts.chat) : ""}</span>
      </div>`;
  }
  function ensurePeerEl(p) {
    if (p.el) return p.el;
    const el = document.createElement("div");
    el.className = "cursor";
    el.innerHTML = cursorMarkup(p.user);
    cursorLayer.appendChild(el);
    p.el = el;
    return el;
  }
  function refreshPeerEl(p) {
    if (!p.el) return;
    const chat = p.chatUntil > Date.now() ? p.chat : "";
    p.el.innerHTML = cursorMarkup(p.user, { chat });
    p.el.classList.toggle("has-chat", Boolean(chat));
    p.el.classList.toggle("is-typing", Boolean(chat) && Boolean(p.chatLive));
  }
  function removePeer(conn) {
    const p = peers.get(conn);
    if (!p) return;
    if (p.el) {
      p.el.classList.remove("is-visible");
      const el = p.el;
      setTimeout(() => el.remove(), 250);
    }
    if (p.pickBox) { const b = p.pickBox; b.classList.remove("is-on"); setTimeout(() => b.remove(), 250); }
    peers.delete(conn);
  }

  // ── agent cursors ──────────────────────────────────────────────────────────
  const kebab = (s) => String(s).replace(/([a-z0-9])([A-Z])/g, "$1-$2").replace(/[\s_]+/g, "-").toLowerCase();
  const SEMANTIC = { nav: "nav", navbar: "nav", navigation: "nav", header: "header", footer: "footer", main: "main",
    aside: "aside", sidebar: "aside", form: "form", button: "button", buttons: "button", btn: "button", input: "input",
    table: "table", dialog: "dialog", modal: "dialog", hero: "header", menu: "menu" };

  function visible(el) {
    if (!el || el === host || host.contains(el)) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }
  function topLevel(list) {
    const set = new Set(list);
    return list.filter((el) => {
      for (let p = el.parentElement; p; p = p.parentElement) if (set.has(p)) return false;
      return true;
    });
  }
  function safeAll(sel) {
    try { return Array.prototype.slice.call(document.querySelectorAll(sel), 0, 40); } catch (e) { return []; }
  }
  function allElements() {
    return Array.prototype.slice.call(document.body ? document.body.getElementsByTagName("*") : [], 0, 5000);
  }

  // React / Vue / Svelte dev metadata → elements rendered by a component/file.
  function frameworkMatches(m) {
    const comp = (m.component || "").toLowerCase();
    const file = m.file || "";
    if (!comp && !file) return [];
    const hits = [];
    let fiberKey = null;
    for (const el of allElements()) {
      if (el === host) continue;
      if (fiberKey === null || !(fiberKey in el)) {
        fiberKey = Object.keys(el).find((k) => k.startsWith("__reactFiber$")) || fiberKey;
      }
      let matched = false;
      const fiber = fiberKey && el[fiberKey];
      if (fiber) {
        let f = fiber;
        for (let d = 0; f && d < 30 && !matched; d++, f = f.return) {
          const t = f.type;
          if (t && typeof t !== "string") {
            const name = (t.displayName || t.name || (t.render && t.render.name) || "").toLowerCase();
            const src = f._debugSource && f._debugSource.fileName;
            if ((comp && name === comp) || (src && file && src.endsWith(file))) matched = true;
          }
        }
      } else if (el.__vueParentComponent) {
        for (let c = el.__vueParentComponent, d = 0; c && d < 20 && !matched; d++, c = c.parent) {
          const t = c.type || {};
          const name = String(t.__name || t.name || "").toLowerCase();
          if ((t.__file && file && t.__file.endsWith(file)) || (comp && name === comp)) matched = true;
        }
      } else if (el.__svelte_meta && el.__svelte_meta.loc && file) {
        if (String(el.__svelte_meta.loc.file).endsWith(file)) matched = true;
      }
      if (matched) hits.push(el);
    }
    return topLevel(hits);
  }

  function textMatches(texts) {
    if (!texts || !texts.length || !document.body) return [];
    const wanted = texts.map((t) => t.toLowerCase().replace(/\s+/g, " ").trim()).filter((t) => t.length >= 2);
    const exact = [];
    const partial = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        const p = n.parentElement;
        if (!p || p.closest("script,style,noscript,template") || p === host) return NodeFilter.FILTER_REJECT;
        return n.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      },
    });
    let n;
    let count = 0;
    while ((n = walker.nextNode()) && count++ < 6000) {
      const v = n.nodeValue.toLowerCase().replace(/\s+/g, " ").trim();
      for (const w of wanted) {
        if (v === w) exact.push(n.parentElement);
        else if (w.length >= 4 && v.includes(w)) partial.push(n.parentElement);
      }
    }
    return exact.length ? exact : partial;
  }

  function nameMatches(comp) {
    if (!comp) return [];
    const names = [...new Set([comp, kebab(comp), comp.toLowerCase(), comp.toLowerCase().replace(/s$/, "")])].filter((n) => /^[A-Za-z][\w-]*$/.test(n));
    for (const n of names) {
      const found = [].concat(
        safeAll("#" + n), safeAll("[data-component='" + n + "' i]"), safeAll("[data-testid='" + n + "' i]"), safeAll("." + n)
      ).filter(visible);
      if (found.length) return found;
    }
    const tag = SEMANTIC[comp.toLowerCase()];
    return tag ? safeAll(tag).filter(visible) : [];
  }

  // Ranked: explicit → text inside the component → component → CSS → ids/classes → text → names.
  function resolveTargets(m) {
    const take = (list) => topLevel([...new Set(list)].filter(visible)).slice(0, 6);
    if (m.selector) { const r = take(safeAll(m.selector)); if (r.length) return r; }
    if (m.target) { const r = take(textMatches([m.target])); if (r.length) return r; }
    const fw = take(frameworkMatches(m));
    const tx = m.text && m.text.length ? textMatches(m.text).filter(visible) : [];
    if (fw.length && tx.length) {
      const inside = tx.filter((el) => fw.some((f) => f.contains(el)));
      if (inside.length) return take(inside);
    }
    if (fw.length) return fw;
    // CSS edits: the first changed rule that matches something on this page.
    for (const s of m.selectors || []) {
      const r = take(safeAll(s));
      if (r.length) return r;
    }
    for (const list of [
      (m.ids || []).flatMap((id) => safeAll("#" + CSS.escape(id))),
      tx,
      (m.classes || []).flatMap((c) => safeAll("." + CSS.escape(c))),
      nameMatches(m.component),
    ]) {
      const r = take(list);
      if (r.length) return r;
    }
    return [];
  }

  function statusText(m) {
    const f = basename(m.file);
    if (m.message) return m.message;
    if (m.state === "editing") return f ? "Editing " + f : "Editing";
    if (m.state === "done") return f ? "Edited " + f : "Done";
    if (m.state === "thinking") return "Thinking";
    if (m.state === "pointing") return "Looking here";
    return f || "";
  }
  const busy = (m) => m.state === "editing" || m.state === "thinking";

  // Thinking orb, "connecting" state (small 20px preset, drawn at 16px): thinking-orbs
  // (libraries.dev, MIT, Jakub Antalik), its web-mode geometry and canvas
  // painter bundled with a tiny shared rAF loop. Dots are drawn 30% larger than
  // the preset. FriendsOrb.start(canvas, live) spins an orb until live() turns false.
  var FriendsOrb=(()=>{var F=Object.defineProperty;var se=Object.getOwnPropertyDescriptor;var ie=Object.getOwnPropertyNames;var ae=Object.prototype.hasOwnProperty;var ce=(e,t)=>{for(var n in t)F(e,n,{get:t[n],enumerable:!0})},ue=(e,t,n,r)=>{if(t&&typeof t=="object"||typeof t=="function")for(let s of ie(t))!ae.call(e,s)&&s!==n&&F(e,s,{get:()=>t[s],enumerable:!(r=se(t,s))||r.enumerable});return e};var de=e=>ue(F({},"__esModule",{value:!0}),e);var we={};ce(we,{start:()=>De});function k(e,t,n){return e+(t-e)*n}function j(e){return e-Math.floor(e)}function C(e,t){let n=Math.floor(e),r=Math.floor(t),s=e-n,o=t-r;s=s*s*(3-2*s),o=o*o*(3-2*o);let i=M(n,r),u=M(n+1,r),d=M(n,r+1),h=M(n+1,r+1);return i+(u-i)*s+(d-i)*o+(i-u-d+h)*s*o}function M(e,t){let n=Math.sin(e*12.9898+t*78.233)*43758.5453;return n-Math.floor(n)}function Y(e,t){let n=Math.PI*(3-Math.sqrt(5)),r=1-2*(e+.5)/t,s=Math.sqrt(1-r*r),o=e*n;return[s*Math.cos(o),r,s*Math.sin(o)]}function U(e,t,n,r,s){let o=Math.sin(t),i=Math.cos(t),u=Math.sin(e),d=Math.cos(e);return(h,g,y)=>{let c=h*d+y*u,v=-h*u+y*d,z=g*i-v*o,E=g*o+v*i;return[n+c*s,r-z*s,E]}}function H(e,t,n,r){if(!r){let o=Math.round((n?1-e:e)*255);return`rgba(${o},${o},${o},${t})`}let s=o=>Math.round(n?o*(1-e):o+(255-o)*e);return`rgba(${s(r.r)},${s(r.g)},${s(r.b)},${t})`}function pe(e,t,n,r=.3,s){var o;for(let i of t){let u=(o=i.a)!=null?o:1,d=Math.min(1,Math.max(0,i.white));e.fillStyle=H(d,u,n,s),e.beginPath(),e.arc(i.x,i.y,i.r,0,Math.PI*2),e.fill()}}function be(e,t,n,r){var s;for(let o of t){let i=(s=o.a)!=null?s:1,u=Math.min(1,Math.max(0,o.white));e.strokeStyle=H(u,i,n,r),e.lineWidth=o.w,e.beginPath(),e.moveTo(o.x1,o.y1),e.lineTo(o.x2,o.y2),e.stroke()}}function Z(e,t,n=.3){var s;let r=[];for(let o of e)((s=o.a)!=null?s:1)<.02||(o.r=Math.max(n,o.r),r.push(o));return r.sort((o,i)=>o.z-i.z),{dots:r,lines:t.filter(o=>{var i;return((i=o.a)!=null?i:1)>=.02})}}function G(e,t,n,r){t.lines.length&&be(e,t.lines,n,r),pe(e,t.dots,n,.3,r)}function J(e,t){return(e/300)**t}var Q=(e,t,n)=>{var A,L,$,I,_,q,K,W;let r=e/2,s=e/2,o=e/2*.8*((A=n.spread)!=null?A:1),i=U(t*.12,.32,r,s,o),u=J(e,(L=n.rsPow)!=null?L:.6),d=($=n.nodeN)!=null?$:30,h=(I=n.thr)!=null?I:.72,g=(_=n.nodeR)!=null?_:1.4,y=(q=n.nodeRDepth)!=null?q:1.8,c=[];for(let a=0;a<d;a++){let p=Y(a,d),l=p[0]+.3*(C(a*.31+9,t*.24)-.5)*2,b=p[1]+.3*(C(a*.53+27,t*.21)-.5)*2,m=p[2]+.3*(C(a*.77+55,t*.27)-.5)*2,f=Math.sqrt(l*l+b*b+m*m);c.push([l/f,b/f,m/f])}let v=[],z=[];for(let a=0;a<d;a++)for(let p=a+1;p<d;p++){let l=c[a][0]-c[p][0],b=c[a][1]-c[p][1],m=c[a][2]-c[p][2],f=Math.sqrt(l*l+b*b+m*m);if(f>=h)continue;let[D,w,R]=i(c[a][0],c[a][1],c[a][2]),[N,T,S]=i(c[p][0],c[p][1],c[p][2]),P=((R+S)/2+1)/2;v.push({x1:D,y1:w,x2:N,y2:T,white:.42,a:(1-f/h)*(.3+.55*P),w:Math.max(.6,((K=n.lineW)!=null?K:.8)*u)})}for(let a=0;a<d;a++){let[p,l,b]=i(c[a][0],c[a][1],c[a][2]),m=(b+1)/2,f=1+.25*Math.sin(t*1.4+a*2.7);z.push({x:p,y:l,z:b,r:(g+y*m)*f*u,white:.55-.45*m})}let E=(W=n.signals)!=null?W:5;for(let a=0;a<E;a++){let p=Math.floor(t*.55+a*7.31),l=Math.floor(M(p,a*3.1+1.7)*d),b=Math.floor(M(p,a*5.7+4.2)*d);if(l===b)continue;let m=j(t*.55+a*7.31),f=k(c[l][0],c[b][0],m),D=k(c[l][1],c[b][1],m),w=k(c[l][2],c[b][2],m),R=Math.max(1e-6,Math.sqrt(f*f+D*D+w*w)),[N,T,S]=i(f/R,D/R,w/R),P=(S+1)/2;z.push({x:N,y:T,z:S,r:(g*1.5+y*P)*u,white:.05,a:.5+.5*P})}return Z(z,v,n.rMin)};var le=[["latRings","lonDensity"],["rings","lonDensity"],["lanes","segs"]],me=["orbitN","ghostN","nodeN","strandN","signals"],fe=["iconD"],he=["rBase","rDepth","rActive","rDot","ghostR","partR","partRDepth","nodeR","nodeRDepth"];function V(e,t){let n={...e},r=new Set,s=Math.sqrt(t);for(let[o,i]of le){let u=n[o],d=n[i];u!=null&&d!=null&&!r.has(o)&&!r.has(i)&&(n[o]=Math.max(2,Math.round(u*s)),n[i]=Math.max(2,Math.round(d*s)),r.add(o),r.add(i))}for(let o of me){let i=n[o];i!=null&&i!==0&&!r.has(o)&&(n[o]=Math.max(1,Math.round(i*t)))}for(let o of fe){let i=n[o];i!=null&&(n[o]=Math.max(.02,i*t))}return n}function X(e,t){var r;let n={...e};for(let s of he){let o=n[s];o!=null&&(n[s]=o*t)}return n.rSizeMul=((r=n.rSizeMul)!=null?r:1)*t,n}var ee={globe:{latRings:17,lonDensity:44,rBase:.6,rDepth:1.7,rBoost:1,inkFar:.62,inkSpan:.54,rsPow:.6,rMin:.3},orbits:{orbitN:12,ghostN:40,ghostR:.9,ghostA:.5,particles:3,partR:1.2,partRDepth:1.6,rsPow:.6,rMin:.3},rubik:{latRings:15,lonDensity:40,moveCount:14,rBase:.6,rDepth:1.7,rActive:.3,inkFar:.62,inkSpan:.54,rsPow:.6,rMin:.3},wave:{rings:15,lonDensity:40,rBase:.6,rDepth:1.7,rsPow:.6,rMin:.3},web:{nodeN:30,thr:.72,signals:5,nodeR:1.4,nodeRDepth:1.8,lineW:.8,rsPow:.6,rMin:.3},braid:{strandN:52,turns:3,ghostN:150,rBase:1.2,rDepth:1.8,rsPow:.6,rMin:.3},ribbon:{lanes:5,segs:88,ghostN:150,rBase:1.1,rDepth:1.7,rsPow:.6,rMin:.3},ring:{lanes:5,segs:88,ghostN:0,faceOn:1,rBase:1.1,rDepth:1.7,rsPow:.6,rMin:.3},morph:{rDot:.021,iconD:1,rMin:.25}};var Me={working:"orbits",searching:"globe",solving:"rubik",listening:"wave",connecting:"web",weaving:"braid",composing:"ribbon",breathing:"ring",shaping:"morph"},xe={orbits:{64:{speed:1.885,count:1,size:1},32:{speed:2.9072,count:.4251,size:1.6849},20:{speed:3.9,count:.238,size:2.4}},globe:{64:{speed:2.015,count:.42,size:1.15,extra:{scanMul:4.08,dimBase:.45}},32:{speed:2.3803,count:.1839,size:1.4769,extra:{scanMul:4.2301,dimBase:.45}},20:{speed:2.665,count:.105,size:1.75,extra:{scanMul:4.335,dimBase:.45}}},rubik:{64:{speed:1.82,count:.35,size:1.05},32:{speed:1.8964,count:.1537,size:1.4951},20:{speed:1.95,count:.088,size:1.9}},wave:{64:{speed:4.388,count:.341,size:1},32:{speed:4.1512,count:.169,size:1.3232},20:{speed:3.998,count:.105,size:1.6}},web:{64:{speed:3.315,count:1.35,size:.95},32:{speed:5.0104,count:.4942,size:1.2571},20:{speed:6.63,count:.25,size:1.52}},braid:{64:{speed:1.625,count:.5,size:1},32:{speed:2.2234,count:.2056,size:1.2011},20:{speed:2.75,count:.1125,size:1.36}},ribbon:{64:{speed:2.34,count:.25,size:.85,extra:{spin:0,bandMul:3.9,wobMul:1}},32:{speed:2.7776,count:.0969,size:.9766,extra:{spin:0,bandMul:4.49,wobMul:1}},20:{speed:3.12,count:.051,size:1.073,extra:{spin:0,bandMul:4.94,wobMul:1}}},ring:{64:{speed:3.24,count:.25,size:.956,extra:{spin:0,bandMul:3.627,wobMul:.368}},32:{speed:3.5517,count:.0678,size:1.31,extra:{spin:0,bandMul:3.8265,wobMul:.4751}},20:{speed:3.78,count:.028,size:1.622,extra:{spin:0,bandMul:3.968,wobMul:.565}}},morph:{64:{speed:2.405,count:.702,size:.395,extra:{spread:1.45}},32:{speed:2.2057,count:.5937,size:.6916,extra:{spread:1.45}},20:{speed:2.08,count:.53,size:1.011,extra:{spread:1.45}}}},ne=new Map;function te(e,t){let n=`${e}-${t}`,r=ne.get(n);if(r)return r;let s=Me[e],o=xe[s][t],i={...ee[s]};o.count!==1&&(i=V(i,o.count)),o.size!==1&&(i=X(i,o.size)),o.extra&&(i={...i,...o.extra});let u={mode:s,speed:o.speed,opts:i};return ne.set(n,u),u}var x=20,{speed:ge,opts:ye}=te("connecting",x),ye={...ye,nodeR:ye.nodeR*1.3,nodeRDepth:ye.nodeRDepth*1.3},ve=()=>typeof matchMedia!="undefined"&&matchMedia("(prefers-reduced-motion: reduce)").matches,O=new Set,B=0;function ze(e){for(let t=e;t;t=t.parentElement){let n=getComputedStyle(t).backgroundColor.match(/rgba?\(([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.]+))?/);if(n&&(n[4]===void 0||Number(n[4])>.5))return(.299*+n[1]+.587*+n[2]+.114*+n[3])/255<.5}return!1}function oe(e,t){e.n++%30===0&&(e.dark=ze(e.canvas),e.css=e.canvas.clientWidth||x);let n=Math.min(2,devicePixelRatio||1),r=Math.round(e.css*n);e.canvas.width!==r&&(e.canvas.width=e.canvas.height=r);let s=r/x;e.ctx.setTransform(s,0,0,s,0,0),e.ctx.clearRect(0,0,x,x),G(e.ctx,Q(x,t*ge,ye),e.dark)}function re(){let e=performance.now()/1e3;for(let t of O){if(!t.canvas.isConnected||!t.live()){O.delete(t);continue}document.visibilityState!=="hidden"&&oe(t,e)}B=O.size?requestAnimationFrame(re):0}function De(e,t=()=>!0){for(let s of O)if(s.canvas===e)return;let n=e.getContext("2d");if(!n)return;let r={canvas:e,ctx:n,dark:!1,css:x,n:0,live:t};if(ve()){oe(r,.6);return}O.add(r),B||(B=requestAnimationFrame(re))}return de(we);})();

  // Agent cursors are built once and updated in place, so the status badge
  // can go from thinking orb to check (transitions.dev Pro) instead of being
  // replaced on every message.
  const CHECK_BADGE = `<span class="t-check-blur-wrap"><span class="t-check-badge" data-state="spinning" role="img" aria-label="In progress">
    <canvas class="t-orb" aria-hidden="true"></canvas>
    <span class="t-check-fill" aria-hidden="true"></span>
    <span class="t-check-disc" aria-hidden="true"><svg viewBox="0 0 24 24"><path class="t-check-mark" d="M8 12.5L10.8 15.5L16.4 9.5"/></svg></span>
  </span></span>`;
  function agentShell(a) {
    a.el.innerHTML = `
      <svg class="arrow" viewBox="0 0 20 20"><path d="${ARROW_PATH}"/></svg>
      <div class="tag"><span class="spark"></span><span class="who"></span><span class="sub"></span></div>
      <div class="status" data-kind="idle" hidden><span class="dot"></span>${CHECK_BADGE}<span class="txt"></span></div>`;
    const q = (sel) => a.el.querySelector(sel);
    a.ui = { arrow: q(".arrow path"), tag: q(".tag"), spark: q(".spark"), who: q(".who"), sub: q(".sub"),
      status: q(".status"), dot: q(".dot"), wrap: q(".t-check-blur-wrap"), badge: q(".t-check-badge"), orb: q(".t-orb"), txt: q(".txt") };
  }
  function setCheck(u, done) {
    const want = done ? "done" : "spinning";
    if (u.badge.dataset.state === want) return;
    u.badge.dataset.state = want;
    u.badge.setAttribute("aria-label", done ? "Done" : "In progress");
    if (REDUCED) return;
    // Cross-blur the whole badge through the morph, both ways.
    clearTimeout(u.blurT);
    u.wrap.classList.add("is-crossing");
    u.blurT = setTimeout(() => u.wrap.classList.remove("is-crossing"), cssMs("--check-fill-dur", 350) * 0.45);
  }
  function paintAgent(a) {
    if (!a.ui) agentShell(a);
    const m = a.msg;
    const u = a.ui;
    u.arrow.setAttribute("fill", m.user.color);
    u.tag.style.background = m.user.color;
    u.tag.style.color = inkFor(m.user.color);
    if (u.key !== m.agent.key) { u.spark.innerHTML = agentIcon(m.agent.key); u.key = m.agent.key; }
    u.who.textContent = m.agent.label;
    u.sub.textContent = m.user.name;
    const st = statusText(m);
    if (!st) { u.status.hidden = true; u.text = ""; return; }
    const kind = busy(m) ? "busy" : m.state === "done" ? "done" : "idle";
    if (u.status.hidden) { u.status.hidden = false; if (!REDUCED) replay(u.status, "is-in"); }
    u.status.dataset.kind = kind;
    u.dot.style.background = m.user.color;
    if (kind !== "idle") setCheck(u, kind === "done");
    if (kind === "busy") FriendsOrb.start(u.orb, () => !u.status.hidden && u.status.dataset.kind === "busy");
    if (u.text !== st || u.kind !== kind) {
      const changed = Boolean(u.text) && u.text !== st;
      u.txt.className = kind === "busy" ? "txt t-shimmer" : "txt";
      u.txt.textContent = st;
      u.txt.dataset.text = st;
      if (changed && !REDUCED) replay(u.txt, "t-swap-in"); // 04 text states swap
      u.text = st;
      u.kind = kind;
    }
  }

  // ── agent selections: the website's "Flicker" highlight ───────────────────
  // The same drawing as the Friends.dev site (site/room.js, variant 25 on
  // demo/highlights.html): a square-dot outline drawn out from the top centre,
  // corner handles, and a subpixel screen glowing just inside the edge in the
  // agent's color. While the agent works, dust streams out of the corners,
  // the dots flicker and the screen glows brighter, pulsing slowly; once it's done the outline
  // holds still until the agent lets go. Drawn on one canvas for the page.
  const Sel = (() => {
    function bezier(x1, y1, x2, y2) {
      return (x) => {
        if (x <= 0) return 0;
        if (x >= 1) return 1;
        let t = x;
        for (let i = 0; i < 8; i++) {
          const cx = 3 * x1 * t * (1 - t) ** 2 + 3 * x2 * t * t * (1 - t) + t ** 3 - x;
          const dx = 3 * x1 * (1 - t) ** 2 + 6 * (x2 - x1) * t * (1 - t) + 3 * (1 - x2) * t * t;
          if (Math.abs(dx) < 1e-6) break;
          t = Math.min(1, Math.max(0, t - cx / dx));
        }
        return 3 * y1 * t * (1 - t) ** 2 + 3 * y2 * t * t * (1 - t) + t ** 3;
      };
    }
    const EASE = bezier(0.22, 1, 0.36, 1); // --ease-smooth-out
    const OUT = bezier(0.16, 1, 0.3, 1);
    const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
    const lerp = (a, b, t) => a + (b - a) * t;
    const rand = (a, b) => a + Math.random() * (b - a);
    const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
    const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${clamp(a)})`;
    const dot = (c, x, y, r) => { c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); };
    const sq = (c, x, y, s) => c.fillRect(x - s / 2, y - s / 2, s, s);
    const rad = (b, r = b.r) => Math.max(0, Math.min(r, b.w / 2, b.h / 2));
    function rrPath(c, b) { c.beginPath(); c.roundRect(b.x, b.y, b.w, b.h, rad(b)); }

    // Points every ~1px around a rounded rect, clockwise from the top center.
    function perimeter(b) {
      const { x, y, w, h } = b, r = rad(b), pts = [];
      const line = (x0, y0, x1, y1) => {
        const n = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0)));
        for (let i = 0; i < n; i++) pts.push([x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n]);
      };
      const arc = (cx, cy, a0, a1) => {
        if (!r) return;
        const n = Math.max(1, Math.round(Math.abs(a1 - a0) * r));
        for (let i = 0; i < n; i++) { const a = a0 + (a1 - a0) * i / n; pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); }
      };
      const P = Math.PI;
      line(x + w / 2, y, x + w - r, y); arc(x + w - r, y + r, -P / 2, 0);
      line(x + w, y + r, x + w, y + h - r); arc(x + w - r, y + h - r, 0, P / 2);
      line(x + w - r, y + h, x + r, y + h); arc(x + r, y + h - r, P / 2, P);
      line(x, y + h - r, x, y + r); arc(x + r, y + r, P, P * 1.5);
      line(x + r, y, x + w / 2, y);
      return pts;
    }
    // Drawn from the top center in both directions, like the generation outline.
    const shown = (L, s, f) => s <= f * L / 2 || s >= L - f * L / 2;

    const STREAMS = {
      size: 1.5, gap: 5, alpha: 1, shape: "square", offset: 10, tint: 0.02,
      shimmer: "flicker", shimmerAmt: 0.6, shimmerSpeed: 1.5,
      flickerRate: 3, flickerChance: 0.39, flickerDepth: 0.6, flickerEdge: "soft",
      handleSize: 5, handleStroke: 1.2, handleDot: 1.4, handleFill: "hollow",
      rate: 14, speed: 290, reach: 0.5, trail: 8, trailGap: 4, headSize: 2.4,
      trailFlicker: 0.42, trailRate: 0.2, trailChance: 0.47, trailEdge: "soft",
      flashSize: 1.8, flashTime: 0.6,
    };
    // 25's screen: 16's tinted subpixels glowing in a band just inside the outline, with 19's pulse
    // (the band brightens and dims every `every` seconds of working time) and a light flicker (now and
    // then a dot blinks bright and `flickPop` times bigger, more often at the top of each beat).
    const SCREEN = { intensity: 0.9, pitch: 3.5, dot: 1.7, scale: 70, speed: 1, fringe: 0.7, feather: 3, reach: 30, text: "clear",
      pulse: 0.6, every: 2.8, flick: 0.05, flickRate: 4, flickPop: 1.6 };

    const shapeDot = (c, shape, x, y, s) => (shape === "round" ? dot(c, x, y, s * 0.564) : sq(c, x, y, s));
    function tint(c, T, a) { rrPath(c, T.box); c.fillStyle = rgba(T.c, a * T.A); c.fill(); }

    // Random blinks in steps, like a faulty display. Returns an opacity multiplier.
    function flicker(seed, t, rate, chance, depth, soft) {
      if (depth <= 0) return 1;
      const x = t * rate + hash(seed) * 50, step = Math.floor(x);
      const at = (k) => {
        const r = hash(seed * 0.731 + k * 17.17), r2 = hash(seed * 1.913 + k * 5.71);
        return r < chance ? 1 - depth * (0.55 + 0.45 * r2) : 1 - depth * 0.12 * r2;
      };
      if (!soft) return at(step);
      const f = x - step;
      return lerp(at(step), at(step + 1), f * f * (3 - 2 * f));
    }
    const dotAlpha = (o, T, s) => o.alpha * flicker(s, T.wt, o.flickerRate, o.flickerChance, o.flickerDepth * T.work, o.flickerEdge === "soft");

    // The square-dot outline; a dot flashes bigger and brighter for a moment after dust lands on it.
    function squareOutline(c, T, o) {
      const { P, fx } = T, L = P.length;
      for (let s = 0; s < L; s += o.gap) {
        if (!shown(L, s, T.A)) continue;
        const f = o.flashTime > 0 ? Math.max(0, 1 - (T.t - fx.flash[s]) / o.flashTime) : 0;
        const a = clamp(dotAlpha(o, T, s));
        c.fillStyle = rgba(T.c, a + (1 - a) * f);
        shapeDot(c, o.shape, P[s][0], P[s][1], o.size + o.flashSize * f);
      }
    }
    // Corner handles: a full-color outline and a center pixel. They only fade in and out.
    function handles(c, T, o) {
      const b = T.box, z = o.handleSize, w = o.handleStroke;
      if (T.A2 < 0.01) return;
      c.globalAlpha = T.A2;
      for (const [x, y] of [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]]) {
        c.fillStyle = T.surface;
        c.fillRect(x - z / 2, y - z / 2, z, z);
        if (w > 0) { c.strokeStyle = rgba(T.c, 1); c.lineWidth = w; c.strokeRect(x - z / 2 + w / 2, y - z / 2 + w / 2, z - w, z - w); }
        if (o.handleDot > 0) { c.fillStyle = rgba(T.c, 1); sq(c, x, y, o.handleDot); }
      }
      c.globalAlpha = 1;
    }
    // 13: dust streams out of the corner handles, slides along the edges and locks into place.
    function streams(c, T) {
      const { P, work, fx } = T, L = P.length, K = T.corners, o = STREAMS;
      tint(c, T, o.tint);
      squareOutline(c, T, o);
      if (!REDUCED && work > 0.01 && T.A > 0.99) {
        fx.acc += o.rate * T.dt * work;
        while (fx.acc >= 1) {
          fx.acc -= 1;
          const ci = Math.floor(Math.random() * 4), dir = Math.random() < 0.5 ? 1 : -1;
          const other = K[(ci + (dir > 0 ? 1 : 3)) % 4], len = dir > 0 ? (other - K[ci] + L) % L : (K[ci] - other + L) % L;
          const dist = Math.max(o.gap, Math.round(rand(6, Math.max(6, len * o.reach)) / o.gap) * o.gap);
          fx.dust.push({ ci, dir, dist, k: (K[ci] + dir * dist + L * 2) % L, age: 0, life: 0.3 + dist / o.speed });
        }
      }
      const n = o.trail + 1;
      for (let i = fx.dust.length - 1; i >= 0; i--) {
        const p = fx.dust[i];
        p.age += T.dt;
        if (p.age >= p.life) { fx.flash[p.k] = T.t; fx.dust.splice(i, 1); continue; }
        const at = p.dist * OUT(p.age / p.life);
        for (let j = o.trail; j >= 0; j--) {
          const d = at - j * o.trailGap;
          if (d < 0) continue;
          const q = P[Math.round(K[p.ci] + p.dir * d + L * 2) % L];
          const seed = (p.ci * 2 + (p.dir > 0 ? 1 : 0)) * 97.13 + j * 13.3 + 1;
          c.fillStyle = rgba(T.c, j ? 0.55 * (1 - j / n) * flicker(seed, T.wt, o.trailRate, o.trailChance, o.trailFlicker, o.trailEdge === "soft") : 1);
          shapeDot(c, o.shape, q[0], q[1], j ? o.size * (1 - 0.6 * j / n) : o.headSize);
        }
      }
      handles(c, T, o);
    }

    // 16: the subpixel screen, only in a band just inside the outline.
    function hueShift([r, g, b], deg) {
      r /= 255; g /= 255; b /= 255;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
      let h = 0, sat = 0;
      if (d) { sat = d / (1 - Math.abs(2 * l - 1)); h = 60 * (mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4); }
      h = (h + deg + 360) % 360;
      const C = (1 - Math.abs(2 * l - 1)) * sat, X = C * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - C / 2;
      const v = h < 60 ? [C, X, 0] : h < 120 ? [X, C, 0] : h < 180 ? [0, C, X] : h < 240 ? [0, X, C] : h < 300 ? [X, 0, C] : [C, 0, X];
      return v.map((x) => Math.round((x + m) * 255));
    }
    // Signed distance to the rounded box: negative inside.
    function sdBox(b, x, y) {
      const r = rad(b), qx = Math.abs(x - b.x - b.w / 2) - (b.w / 2 - r), qy = Math.abs(y - b.y - b.h / 2) - (b.h / 2 - r);
      return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
    }
    // Dims dots near the element's text and boxes, with a soft 8px falloff.
    function textMask(T, x, y) {
      let dmin = Infinity;
      for (const p of T.parts) {
        const dx = Math.max(p.x - x, 0, x - p.x - p.w), dy = Math.max(p.y - y, 0, y - p.y - p.h);
        dmin = Math.min(dmin, Math.hypot(dx, dy));
      }
      return 0.3 + 0.7 * Math.min(1, dmin / 8) ** 0.8;
    }
    // Dot positions per color: [x, y, depth inside the box, text mask] x n. Cached per measure.
    function lattice(T) {
      if (T.lat) return T.lat;
      const sc = SCREEN, b = T.box, rowH = sc.pitch * 0.866, lat = [[], [], []];
      let j = 0;
      for (let y = b.y + rowH / 2; y < b.y + b.h; y += rowH, j++) {
        let i = 0;
        for (let x = b.x + sc.pitch / 2 + (j & 1) * sc.pitch / 2; x < b.x + b.w; x += sc.pitch, i++) {
          const d = -sdBox(b, x, y);
          if (d > 0.5 && d < sc.reach) lat[(i + j) % 3].push(x, y, d, textMask(T, x, y)); // past reach it never shows
        }
      }
      T.lat = lat.map((a) => Float32Array.from(a));
      return T.lat;
    }
    function screenEdge(c, T) {
      const sc = SCREEN, b = T.box, lat = lattice(T), cols = T.cols;
      const k = sc.intensity * (0.5 + 0.5 * T.work) * T.A2 * (T.dark ? 1 : 0.75);
      if (k < 0.005) return;
      const t = T.wt * sc.speed + 3, TAU = Math.PI * 2, cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      // Both run on working time, so they hold still once the agent is done.
      const beat = 0.5 - 0.5 * Math.cos((T.wt / sc.every) * TAU), pulse = 1 + sc.pulse * 1.6 * (beat - 0.5);
      const litShare = sc.flick * (0.06 + 0.2 * beat), offShare = sc.flick * 0.3;
      const a1 = 0.62 + 0.25 * Math.sin(t * 0.17), a2 = a1 + 0.45 + 0.1 * Math.sin(t * 0.23);
      const u1 = Math.cos(a1) / sc.scale, v1 = Math.sin(a1) / sc.scale, u2 = Math.cos(a2) / (sc.scale * 1.17), v2 = Math.sin(a2) / (sc.scale * 1.17);
      const ds = sc.dot, fe = sc.feather;
      c.save();
      c.globalCompositeOperation = T.dark ? "lighter" : "source-over";
      for (let ch = 0; ch < 3; ch++) {
        const L = lat[ch], ph = (ch - 1) * sc.fringe * 1.3;
        c.fillStyle = rgba(cols[ch], 1);
        for (let i = 0; i < L.length; i += 4) {
          const x = L[i], y = L[i + 1], d = L[i + 2];
          const m = (fe > 0 ? Math.min(1, d / fe) : 1) * L[i + 3] * Math.max(0, 1 - d / sc.reach) ** 1.4;
          if (m < 0.02) continue;
          const rx = x - cx, ry = y - cy;
          const f = 0.5 + 0.5 * Math.sin((rx * u1 + ry * v1) * TAU + t * 1.1 + ph) * Math.cos((rx * u2 + ry * v2) * TAU - t * 0.7 + ph * 0.6);
          let a = k * m * (0.16 + 0.84 * f ** 1.6) * pulse, s = ds;
          const id = ch * 7919 + i * 0.25, r = hash(id * 0.731 + Math.floor(T.wt * sc.flickRate + hash(id) * 50) * 17.17);
          if (r < litShare) { a = Math.max(a * 2.2, k * m * 0.9); s = ds * sc.flickPop; }
          else if (r > 1 - offShare) a *= 0.2;
          if (a < 0.01) continue;
          c.globalAlpha = Math.min(1, a);
          c.fillRect(x - s / 2, y - s / 2, s, s);
        }
      }
      c.restore();
    }

    // The element's own parts (text lines, boxes), so the screen keeps off them.
    function partsOf(el, hr) {
      const out = [];
      const walk = (node) => {
        for (const ch of node.childNodes) {
          if (ch.nodeType === 3 && ch.textContent.trim()) {
            const range = document.createRange(); range.selectNodeContents(ch);
            for (const r of range.getClientRects()) if (r.width > 2) out.push({ x: r.left - hr.left, y: r.top - hr.top, w: r.width, h: r.height });
          } else if (ch.nodeType === 1) {
            const cs = getComputedStyle(ch), r = ch.getBoundingClientRect();
            const boxy = cs.backgroundColor !== "rgba(0, 0, 0, 0)" || parseFloat(cs.borderTopWidth) > 0;
            if (boxy && r.width > 4) out.push({ x: r.left - hr.left, y: r.top - hr.top, w: r.width, h: r.height });
            walk(ch);
          }
        }
      };
      walk(el);
      return out;
    }


    const PAD = 8;
    const canvas = document.createElement("canvas");
    canvas.className = "hl-canvas";
    const ctx = canvas.getContext("2d");
    const list = new Set();
    let W = 0, H = 0, T = 0, dark = false, surface = "#ffffff", themeAt = -10, painted = false;
    function resize() {
      const dpr = Math.min(2, devicePixelRatio || 1);
      W = innerWidth; H = innerHeight;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    // The page's own background: the handles are filled with it, and a dark
    // page gets the additive screen, as the site's dark theme does.
    function readTheme() {
      for (const el of [document.body, document.documentElement]) {
        const m = el && getComputedStyle(el).backgroundColor.match(/rgba?\(([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.]+))?/);
        if (m && (m[4] === undefined || Number(m[4]) > 0.5)) {
          surface = `rgb(${m[1]},${m[2]},${m[3]})`;
          dark = (0.299 * m[1] + 0.587 * m[2] + 0.114 * m[3]) / 255 < 0.5;
          return;
        }
      }
      surface = "#ffffff"; dark = false;
    }
    const hex = (c) => (/^#[0-9a-f]{6}$/i.test(c || "") ? c : "#1d78ff");
    function paint(sel, color) {
      sel.hex = hex(color);
      sel.c = rgb(sel.hex);
      sel.cols = [-34, 0, 34].map((d) => hueShift(sel.c, d));
    }
    const workAt = (sel) => lerp(sel.workTo.from, sel.workTo.to, EASE(clamp((T - sel.workTo.at) / 0.42)));
    function appear(sel) {
      const s = T - sel.vis.at;
      if (sel.vis.on) return [EASE(clamp(s / 0.52)), EASE(clamp((s - 0.22) / 0.42))];
      return [1 - EASE(clamp((s - 0.1) / 0.45)), 1 - EASE(clamp(s / 0.3))];
    }
    function add(el, color) {
      const sel = { el, w: 0, h: 0, box: null, fx: { dust: [], acc: 0, flash: new Float32Array(1) }, wt: 0,
        workTo: { from: 0, to: 0, at: T }, vis: { on: true, at: T }, partsAt: -10 };
      paint(sel, color);
      list.add(sel);
      return sel;
    }
    function setColor(sel, color) { if (hex(color) !== sel.hex) paint(sel, color); }
    function setWork(sel, on) {
      const to = on ? 1 : 0;
      if (sel.workTo.to !== to) sel.workTo = { from: workAt(sel), to, at: T };
    }
    function remove(sel) {
      if (!sel.vis.on) return;
      sel.vis = { on: false, at: T };
      sel.goneAt = T + 0.6;
    }
    // Where the element is now. The outline is built in its own coordinates,
    // so scrolling only moves it; a new size rebuilds it, and the parts the
    // screen keeps off are looked at again now and then (edits move them).
    function measure(sel) {
      if (!sel.el.isConnected) return;
      const r = sel.el.getBoundingClientRect();
      if (!r.width && !r.height) return;
      const w = r.width + PAD * 2, h = r.height + PAD * 2;
      sel.x = r.left - PAD; sel.y = r.top - PAD;
      if (Math.abs(w - sel.w) > 0.5 || Math.abs(h - sel.h) > 0.5) {
        sel.w = w; sel.h = h;
        sel.box = { x: 0, y: 0, w, h, r: 6 };
        sel.P = perimeter(sel.box);
        sel.fx = { dust: sel.fx.dust, acc: sel.fx.acc, flash: new Float32Array(sel.P.length).fill(-10) };
        sel.fx.dust = sel.fx.dust.filter((d) => d.k < sel.P.length);
        sel.corners = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => {
          const x = u * w, y = v * h;
          let best = 0, bd = Infinity;
          sel.P.forEach((p, i) => { const d = (p[0] - x) ** 2 + (p[1] - y) ** 2; if (d < bd) { bd = d; best = i; } });
          return (Math.round(best / STREAMS.gap) * STREAMS.gap) % sel.P.length;
        });
        sel.partsAt = -10;
      }
      if (T - sel.partsAt > 1.5) {
        sel.parts = partsOf(sel.el, { left: sel.x, top: sel.y });
        sel.lat = null;
        sel.partsAt = T;
      }
    }
    function draw(dt) {
      T += dt;
      if (!list.size) { if (painted) { ctx.clearRect(0, 0, W, H); painted = false; } return; }
      if (T - themeAt > 1) { readTheme(); themeAt = T; }
      ctx.clearRect(0, 0, W, H);
      painted = true;
      for (const sel of list) {
        if (sel.goneAt && T >= sel.goneAt) { list.delete(sel); continue; }
        if (!sel.box) continue;
        const work = REDUCED ? sel.workTo.to : workAt(sel);
        sel.wt = REDUCED ? 1.15 : sel.wt + dt * work;
        const [A, A2] = REDUCED ? (sel.vis.on ? [1, 1] : [0, 0]) : appear(sel);
        if (A < 0.001 && A2 < 0.001) continue;
        if (sel.x > W || sel.y > H || sel.x + sel.w < 0 || sel.y + sel.h < 0) continue;
        Object.assign(sel, { t: REDUCED ? 1.15 : T, dt, work, A, A2, dark, surface });
        ctx.save();
        ctx.translate(sel.x, sel.y);
        screenEdge(ctx, sel);
        streams(ctx, sel);
        ctx.restore();
      }
    }
    resize();
    addEventListener("resize", resize);
    return { canvas, add, remove, setWork, setColor, measure, draw };
  })();
  hlLayer.appendChild(Sel.canvas);

  // One selection per target. A re-rendered element (HMR) takes over its
  // selection, so the outline doesn't draw itself in again.
  function setHighlights(a) {
    // Your own agent's box is for the others: you know what it's changing.
    const want = a.msg.user.id === me.id ? [] : a.targets;
    while (a.hls.length < want.length) a.hls.push(Sel.add(want[a.hls.length], a.msg.user.color));
    while (a.hls.length > want.length) Sel.remove(a.hls.pop());
    a.hls.forEach((sel, i) => {
      sel.el = want[i];
      Sel.setColor(sel, a.msg.user.color);
      Sel.setWork(sel, busy(a.msg));
    });
  }

  function applyAgent(m) {
    if (m.state === "gone") return dropAgent(m.id);
    let a = agents.get(m.id);
    const fresh = !a;
    if (!a) {
      const el = document.createElement("div");
      el.className = "cursor agent";
      el.addEventListener("click", () => {
        const t = a.targets[0];
        if (t) t.scrollIntoView({ behavior: REDUCED ? "auto" : "smooth", block: "center" });
      });
      agentLayer.appendChild(el);
      a = { el, hls: [], targets: [], x: innerWidth - 60, y: innerHeight - 60, shown: false, placed: false, msg: m, key: "" };
      agents.set(m.id, a);
    }
    const prevKey = a.key;
    a.msg = m;
    a.seenAt = Date.now();
    a.key = [m.file, m.selector, m.target, (m.text || []).join("|"), (m.selectors || []).join("|"), m.component].join("#");
    paintAgent(a);
    a.el.classList.toggle("is-busy", busy(m));
    retarget(a, fresh || a.key !== prevKey);
    // HMR usually re-renders a moment after the save — look again.
    clearTimeout(a.t1); clearTimeout(a.t2);
    a.t1 = setTimeout(() => retarget(a, false), 700);
    a.t2 = setTimeout(() => retarget(a, false), 1800);
    renderDock();
  }

  function retarget(a, moved) {
    const m = a.msg;
    const prevFirst = a.targets[0];
    a.targets = resolveTargets(m);
    setHighlights(a);
    a.onPage = a.targets.length > 0;
    if (!a.onPage && moved && m.state !== "done" && (m.file || m.message)) {
      toast(`<span class="dot" style="background:${esc(m.user.color)}"></span><b>${esc(m.user.name)}’s ${esc(m.agent.label)}</b>&nbsp;${esc(statusText(m).replace(/^./, (c) => c.toLowerCase()))}`);
    }
    if (a.onPage && (moved || a.targets[0] !== prevFirst)) a.arriveAt = now() + (REDUCED ? 0 : 520);
  }

  function dropAgent(id) {
    const a = agents.get(id);
    if (!a) return;
    clearTimeout(a.t1); clearTimeout(a.t2);
    a.el.classList.remove("is-visible");
    a.hls.forEach((sel) => Sel.remove(sel));
    setTimeout(() => a.el.remove(), 260);
    agents.delete(id);
    renderDock();
  }

  // ── frame loop: resolve anchors, glide cursors, place highlights ───────────
  // How long after someone stops moving their cursor their working agent's
  // cursor takes its place again.
  const HANDS_ON_MS = 2500;
  let lastFrame = now();
  function frame() {
    const t = now();
    const dt = Math.min(64, t - lastFrame);
    lastFrame = t;
    const kHuman = REDUCED ? 1 : 1 - Math.exp(-dt / 50);
    const kAgent = REDUCED ? 1 : 1 - Math.exp(-dt / 130);
    const vw = innerWidth;
    const vh = innerHeight;
    const nowMs = Date.now();

    // One cursor per person. While their agent works on this page, everyone
    // sees the agent's cursor; while they move their own cursor here (or
    // chat with it), theirs instead, and the agent's comes back once they
    // stop or leave the page. The agent's outline stays either way.
    const agentHere = new Map(); // user id → one of their agents' cursors on this page
    for (const a of agents.values()) {
      const t = a.targets[0];
      if (t && t.isConnected && !agentHere.has(a.msg.user.id)) agentHere.set(a.msg.user.id, a);
    }
    const handsOn = new Set(); // people moving their own cursor on this page
    for (const p of peers.values()) {
      if (p.user.id === me.id || p.cursorPath !== path() || !p.anchor) continue;
      if (nowMs - (p.movedAt || 0) < HANDS_ON_MS || (p.chatUntil > nowMs && p.chat)) handsOn.add(p.user.id);
    }

    for (const p of peers.values()) {
      if (p.user.id === me.id) continue;
      const onPage = p.cursorPath === path() && p.anchor;
      const agent = agentHere.get(p.user.id);
      const pt = onPage && (!agent || handsOn.has(p.user.id)) ? pointFor(p.anchor) : null;
      if (!pt) {
        if (p.el && p.shown) { p.el.classList.remove("is-visible"); p.shown = false; }
        continue;
      }
      const el = ensurePeerEl(p);
      if (!p.shown) {
        if (!p.placed) { p.x = pt.x; p.y = pt.y; p.placed = true; }
        // Taking over from their agent: the one cursor moves from there.
        if (agent && agent.shown) { p.x = agent.x; p.y = agent.y; }
        el.classList.add("is-visible");
        p.shown = true;
      }
      p.x += (pt.x - p.x) * kHuman;
      p.y += (pt.y - p.y) * kHuman;
      el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
      if (p.chatUntil && p.chatUntil < Date.now()) { p.chatUntil = 0; refreshPeerEl(p); }
    }

    for (const a of agents.values()) {
      const m = a.msg;
      const age = nowMs - a.seenAt;
      const limit = m.state === "done" ? 25000 : m.state === "pointing" ? 60000 : 120000;
      if (age > limit) { dropAgent(m.id); continue; }
      let tx, ty;
      const first = a.targets[0];
      if (first && first.isConnected) {
        a.hls.forEach((sel) => Sel.measure(sel));
        const r = first.getBoundingClientRect();
        // Point at the element's lower edge so the label hangs below it and
        // the thing being edited stays readable.
        tx = r.left + Math.min(r.width * 0.5, 160);
        ty = r.bottom - Math.min(10, r.height * 0.35);
        // Target scrolled out of view: pin to the edge with a ↑ / ↓ hint.
        const dir = ty < 8 ? "up" : ty > vh - 70 ? "down" : "";
        if (a.el.dataset.dir !== dir) a.el.dataset.dir = dir;
        tx = Math.max(8, Math.min(vw - 150, tx));
        ty = Math.max(8, Math.min(vh - 90, ty));
      } else {
        // Nothing on this page matches (a server file, another route): the
        // dock + a toast tell the story; no floating cursor.
        if (a.shown) { a.el.classList.remove("is-visible"); a.shown = false; a.placed = false; }
        continue;
      }
      if (handsOn.has(m.user.id)) {
        // Their person has the cursor right now (see agentHere above).
        if (a.shown) { a.el.classList.remove("is-visible"); a.shown = false; }
        continue;
      }
      if (!a.shown) {
        // Back from their person's cursor: glide from where it was.
        const own = [...peers.values()].find((p) => p.user.id === m.user.id && p.placed && p.anchor && p.cursorPath === path());
        if (own) { a.x = own.x; a.y = own.y; a.placed = true; }
        if (!a.placed) {
          // Enter from the dock corner so the glide reads as "arriving".
          a.x = vw - 60; a.y = vh - 60; a.placed = true;
        }
        a.el.classList.add("is-visible");
        a.shown = true;
      }
      a.x += (tx - a.x) * kAgent;
      a.y += (ty - a.y) * kAgent;
      a.el.style.transform = `translate3d(${a.x.toFixed(1)}px, ${a.y.toFixed(1)}px, 0)`;
    }

    if (mychat.classList.contains("is-open")) {
      mychat.style.transform = `translate3d(${mouse.x}px, ${mouse.y}px, 0)`;
    }

    if (path() !== lastPath) {
      lastPath = path();
      send({ t: "page", page: { path: lastPath, title: document.title } });
      if (cm.open && threads.get(cm.open) && threads.get(cm.open).page.path !== lastPath) closeThread();
      cm.draft = null;
      renderDock();
      renderPins();
      renderPanel();
    }
    placeComments();
    Sel.draw(dt / 1000);
    requestAnimationFrame(frame);
  }

  // ── my cursor → room ───────────────────────────────────────────────────────
  const mouse = { x: -1, y: -1, inside: false, dirty: false };
  let lastSent = 0;
  addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return;
    mouse.x = e.clientX; mouse.y = e.clientY; mouse.inside = true; mouse.dirty = true;
  }, { passive: true });
  addEventListener("scroll", () => { if (mouse.inside) mouse.dirty = true; }, { passive: true, capture: true });
  const leftPage = () => { mouse.inside = false; const pick = myPick(); send({ t: "cursor", a: null, p: path(), ...(pick ? { c: pick } : {}) }); };
  document.addEventListener("pointerleave", leftPage);
  addEventListener("blur", leftPage);
  // What you're picking to comment on rides along with your cursor, so
  // others see it outlined in your color.
  let lastPick = "";
  function myPick() {
    if (cm.mode && cm.hoverEl && cm.hoverEl.isConnected) return { m: "pick", s: selectorFor(cm.hoverEl) };
    if (cm.draft && cm.draft.el && cm.draft.el.isConnected && cm.draft.page.path === path()) return { m: "draft", s: selectorFor(cm.draft.el) };
    return null;
  }
  setInterval(() => {
    if (!me.joined) return;
    const pick = myPick();
    const pk = pick ? pick.m + " " + pick.s : "";
    if (pk === lastPick && (!mouse.dirty || !mouse.inside)) return;
    const t = now();
    if (t - lastSent < SEND_MS) return;
    lastSent = t;
    mouse.dirty = false;
    lastPick = pk;
    send({ t: "cursor", a: mouse.inside ? anchorAt(mouse.x, mouse.y) : null, p: path(), ...(pick ? { c: pick } : {}) });
  }, SEND_MS / 2);

  // ── cursor chat ("/" like Figma) ───────────────────────────────────────────
  const editable = (el) => el && (el.isContentEditable || /^(input|textarea|select)$/i.test(el.tagName));
  addEventListener("keydown", (e) => {
    if (!me.joined) return;
    if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !editable(document.activeElement) && !mychat.classList.contains("is-open")) {
      if (!mouse.inside) return;
      e.preventDefault();
      openChat();
    }
  });
  // Cursor chat goes out as you type (live), at most every 60ms, so everyone
  // reads along. Enter sends it (it stays up 5s); Escape or clicking away
  // takes it back.
  const mychatGrow = $("mychat-grow");
  let chatSent = "";
  let chatAt = 0;
  let chatTimer = null;
  const sizeChat = () => { mychatGrow.dataset.value = mychatInput.value || mychatInput.placeholder; };
  function pushChat(final) {
    clearTimeout(chatTimer);
    chatTimer = null;
    const text = mychatInput.value.replace(/\s+/g, " ").trim().slice(0, 120);
    if (!final && text === chatSent) return;
    chatSent = text;
    chatAt = Date.now();
    send(final ? { t: "chat", text } : { t: "chat", text, live: true });
  }
  function openChat() {
    mychatGrow.style.background = me.color;
    mychatGrow.style.color = inkFor(me.color);
    mychat.classList.add("is-open");
    mychatInput.value = "";
    chatSent = "";
    sizeChat();
    mychatInput.focus();
  }
  function closeChat(submit) {
    if (!mychat.classList.contains("is-open")) return;
    if (submit && mychatInput.value.trim()) pushChat(true);
    else if (chatSent) { clearTimeout(chatTimer); chatTimer = null; chatSent = ""; send({ t: "chat", text: "" }); }
    chatSent = "";
    mychat.classList.remove("is-open");
    mychatInput.blur();
  }
  mychatInput.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") closeChat(false);
    if (e.key === "Enter") { e.preventDefault(); closeChat(true); }
  });
  mychatInput.addEventListener("input", () => {
    sizeChat();
    const wait = 60 - (Date.now() - chatAt);
    if (wait <= 0) pushChat(false);
    else if (!chatTimer) chatTimer = setTimeout(() => pushChat(false), wait);
  });
  mychatInput.addEventListener("blur", () => setTimeout(() => closeChat(false), 80));

  // ── toasts ─────────────────────────────────────────────────────────────────
  // One at a time, never stacked: a new toast rises in where the last one was,
  // and that one scales down, blurs and fades out in place (.is-replaced). A
  // sticky toast (one with buttons: a conflict, an offer) still needs an
  // answer, so it only steps aside and comes back when the toast that
  // replaced it closes.
  let shownToast = null; // the toast on screen
  const asideToasts = []; // sticky toasts waiting to come back, oldest first
  const toastOutMs = () => Math.max(300, cssMs("--toast-close", 250)) + 60;
  function showToast(el) {
    el.classList.remove("is-replaced", "is-closing");
    el.classList.add("is-enter");
    el.dataset.depth = "0";
    toastsEl.appendChild(el);
    void el.offsetWidth; // flush the rest pose, then release it
    el.classList.remove("is-enter");
    shownToast = el;
  }
  function replaceToast(el) {
    el.classList.add("is-replaced");
    if (el.classList.contains("has-actions")) asideToasts.push(el);
    // Out of the page once faded, unless it came back in the meantime.
    setTimeout(() => { if (el !== shownToast && el.classList.contains("is-replaced")) el.remove(); }, toastOutMs());
  }
  toastsEl.addEventListener("click", (e) => {
    if (e.target.closest("[data-rejoin]")) location.reload();
    const unlink = e.target.closest("[data-unlink]");
    if (unlink) { send({ t: "unlink" }); closeToast(unlink.closest(".toast")); }
    const again = e.target.closest("[data-retry]");
    if (again) { closeToast(again.closest(".toast")); retryFullRoom(); }
  });
  function closeToast(el) {
    if (!el) return;
    const aside = asideToasts.indexOf(el);
    if (aside >= 0) { asideToasts.splice(aside, 1); return; } // answered while aside: already gone
    if (el !== shownToast) return;
    shownToast = null;
    el.classList.add("is-closing");
    setTimeout(() => el.remove(), toastOutMs());
    const back = asideToasts.pop();
    if (back) showToast(back);
  }
  // ms === 0 → sticky (stays until closed by code).
  function toast(html, ms) {
    const el = document.createElement("div");
    el.className = "toast r-toast t-stack-banner";
    el.innerHTML = html;
    if (el.querySelector("button")) el.classList.add("has-actions");
    if (shownToast) replaceToast(shownToast);
    showToast(el);
    if (ms !== 0) setTimeout(() => closeToast(el), ms || 2600);
    return el;
  }

  // ── dock, popover, join card ───────────────────────────────────────────────
  function people() {
    // One row per person (a person may have several tabs open).
    const map = new Map();
    map.set(me.id, { user: publicUser(), pages: [path()], conns: [], self: true });
    for (const p of peers.values()) {
      if (!map.has(p.user.id)) map.set(p.user.id, { user: p.user, pages: [], conns: [], self: false });
      const row = map.get(p.user.id);
      if (!row.self) row.user = p.user;
      row.conns.push(p.conn);
      if (p.page && p.page.path) row.pages.push(p.page.path);
    }
    for (const a of agents.values()) {
      const uid = a.msg.user.id;
      if (!map.has(uid)) map.set(uid, { user: { ...a.msg.user, agent: a.msg.agent.key }, pages: [], conns: [], self: false, agentOnly: true });
    }
    return [...map.values()];
  }
  function agentFor(uid) {
    for (const a of agents.values()) if (a.msg.user.id === uid) return a;
    return null;
  }
  function avatar(u, opts) {
    const a = agentFor(u.id);
    const ink = inkFor(u.color);
    // The agent working now, else the one they picked (the line under their
    // name says it too).
    const key = a ? a.msg.agent.key : agentOf(u);
    return `<span class="av t-avatar ${a && busy(a.msg) ? "is-busy" : ""}" data-uid="${esc(u.id)}" style="background:${esc(u.color)};color:${ink};--ac:${esc(u.color)}" ${opts || ""}>
      ${esc(initials(u.name))}${key ? `<span class="badge" style="color:${AGENT_TINT[key] || "var(--c-text)"}">${agentIcon(key)}</span>` : ""}</span>`;
  }

  // ── avatar tooltip (transitions.dev tooltip: 80ms delay, 150ms in, 50ms out) ──
  let ttUid = null;
  function placeTooltip() {
    const av = ttUid && pill.querySelector(`.av[data-uid="${CSS.escape(ttUid)}"]`);
    const row = ttUid && people().find((r) => r.user.id === ttUid);
    if (!av || !row || popOpen) { hideTooltip(); return; }
    ttEl.innerHTML = `<span class="tt-in"><span class="tt-name">${esc(row.user.name)}${row.self ? ' <span class="tt-you">(you)</span>' : ""}</span><span class="tt-sub">${rowLine(row)}</span></span>`;
    const cs = getComputedStyle(ttEl);
    const w = Math.ceil(ttEl.firstElementChild.getBoundingClientRect().width + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight));
    const h = ttEl.offsetHeight;
    const r = av.getBoundingClientRect();
    // Centered over the avatar, but kept inside the window (the dock sits at its edge).
    const x = Math.round(Math.min(Math.max(r.left + r.width / 2 - w / 2, 8), innerWidth - w - 8));
    const y = Math.round(r.top - h - 8);
    const apply = () => { ttEl.style.width = w + "px"; ttEl.style.setProperty("--tt-x", x + "px"); ttEl.style.setProperty("--tt-y", y + "px"); };
    if (ttEl.dataset.show !== "true") {
      ttEl.style.transition = "none"; // hidden: snap under the avatar, only the appear plays
      apply();
      void ttEl.offsetWidth;
      ttEl.style.transition = "";
    } else apply(); // showing: it travels
    ttEl.dataset.show = "true";
    ttEl.setAttribute("aria-hidden", "false");
  }
  function hideTooltip() {
    ttUid = null;
    ttEl.dataset.show = "false";
    ttEl.setAttribute("aria-hidden", "true");
  }
  pill.addEventListener("pointerover", (e) => {
    const av = e.target.closest && e.target.closest(".av");
    if (!av || av.dataset.uid === ttUid) return;
    ttUid = av.dataset.uid;
    placeTooltip();
  });
  pill.addEventListener("pointerleave", hideTooltip);
  pill.addEventListener("pointerdown", hideTooltip);

  let popOpen = false;
  let joinOpen = false;
  let copiedUntil = 0, copiedT = 0;
  const COPIED_MS = 1600;
  // The dock's avatars, with whoever just came or went animating. A person is
  // "new" if the last render didn't show them; someone who left stays a moment
  // longer (where they were) to play their way out.
  const avAnim = { shown: null, joined: new Map(), waved: new Map(), leaving: new Map() }; // uid → { at } / { at, user, index }
  const AV_IN = 1650, AV_OUT = 350; // AV_IN: the bounce and the wave (see .is-joining)

  // The join wave: the distortion wave from libraries.dev (distortion-waves,
  // bundled as client/vendor/distortion-waves.js, window.__MP_WAVE). A ring
  // leaves the newcomer's avatar and crosses the bar: a soft swell that bends
  // the avatars and buttons it passes (WebGL, over a picture of the bar),
  // with their color on the bar's edges. It stays inside the bar, cut to its
  // rounded shape. It starts as the avatar lands: just past the top of its
  // bounce, once the pill has made room for it (av-room, 400ms; the avatars
  // beside it have stopped moving).
  // The wave draws from a picture of the bar taken as it starts, laid over
  // the live bar where it bends things. The new avatar is still settling
  // then, and a moving avatar half under a still picture of itself shows two
  // edges and two badges (a flicker). So the avatar the wave leaves from stays
  // out of it (markWaveSrc): left out of the picture (data-dw-skip) and drawn
  // live above the canvas (.is-wave-src), with its letter, badge and bounce.
  // Everything else bends, the letters and badges of the avatars beside it
  // too. Without WebGL 2, or with reduced motion, there is no wave; the
  // avatar still bounces in.
  const WAVE_DELAY = 400;
  // The source's radius. The library doesn't bend near its source (none
  // within 0.9 of this, fully from 1.8), so it's kept small: the avatars
  // beside the newcomer are 20px from its centre, and bend fully at 18px.
  const WAVE_SRC_R = 10;
  // The source, as a rectangle in the bar's own CSS pixels (from its padding
  // box's corner), centered on the element whatever its bounce is doing.
  function waveSource(el, bar) {
    const r = el.getBoundingClientRect(), b = bar.getBoundingClientRect();
    const R = WAVE_SRC_R;
    const cx = r.left + r.width / 2 - b.left - bar.clientLeft, cy = r.top + r.height / 2 - b.top - bar.clientTop;
    return { x: cx - R, y: cy - R, w: 2 * R, h: 2 * R };
  }
  // The avatar (or "+N") a wave is leaving from, and until when; marked again
  // after each render of the pill, which replaces it.
  let waveSrc = null;
  const waveSrcEl = (key) => (key === "+" ? pill.querySelector(".more") : pill.querySelector(`.av[data-uid="${CSS.escape(key)}"]`));
  function markWaveSrc() {
    if (!waveSrc) return;
    const el = waveSrcEl(waveSrc.key);
    if (performance.now() > waveSrc.until) {
      waveSrc = null;
      pill.querySelectorAll(".is-wave-src").forEach((n) => { n.classList.remove("is-wave-src"); n.removeAttribute("data-dw-skip"); });
    } else if (el && !el.classList.contains("is-wave-src")) {
      el.classList.add("is-wave-src");
      el.setAttribute("data-dw-skip", "");
    }
  }
  // The wave is laid out in points; WAVE_SCALE is CSS px per point. The
  // library never blurs less than 7 points (its near blurred copy), so a
  // small scale is what keeps the blur light (7pt = 1.4px); the lengths below
  // are the library's "center" defaults doubled to make up for it, so the
  // lens, the rim and the dots keep the size they have at 0.4.
  const WAVE_SCALE = 0.2;
  const WAVE_STYLE = {
    // The "center" type is tuned for a phone-sized card: shorter here, with
    // fewer dots, for a 200px bar. About 2.1s in all.
    anticipation: 0.156, travel: 2.21, linger: -0.26, rimFade: 1.95,
    hairlineLinger: 0.52, hairlineFade: 1.43, particleCount: 14, particleLife: 1.95,
    // About half as strong as the library's defaults: a quiet "someone's
    // here", not a moment. Half the color, rim, edge line, swell and pull,
    // half the blur (above), over a band half as wide.
    // Its own edge line is off: it would run just inside the pill's hairline,
    // not on it (the canvas can't reach past the bar). waveRing lights the
    // hairline itself instead, with the reach and fade set here.
    strength: 0.3, rimStrength: 0.3, hairlineOpacity: 0,
    amplitude: 20.4, swell: 13.2, pull: 14.4, inhale: 33.6,
    blur: 7, blurAhead: 54, blurBehind: 144,
    // The rest of its lengths, doubled for the scale.
    lensWidth: 180, lead: 156, tail: 360, rimWidth: 28, rimSoftness: 411.6, hairlineWidth: 3,
    particleSize: 3.6, particleReach: 180, particleFlight: 36, particleGap: 22,
  };
  let barWave = null;
  function joinWave(find, color) {
    const W = window.__MP_WAVE;
    if (!W || REDUCED) return;
    setTimeout(() => {
      const bar = $("bar");
      const el = find();
      if (!el || !bar.isConnected || !bar.offsetWidth) return;
      try {
        if (!barWave) barWave = new W.WaveController(bar, bar);
        barWave.update({ type: "center", scale: WAVE_SCALE, palette: color, waveStyle: WAVE_STYLE, prewarm: false });
        // Out of the wave until it's over (plus a beat for its picture).
        const left = W.duration({ ...W.defaultStyle("center"), ...WAVE_STYLE }) * 1000 + 300;
        if (waveSrc) { const prev = waveSrcEl(waveSrc.key); if (prev) { prev.classList.remove("is-wave-src"); prev.removeAttribute("data-dw-skip"); } }
        waveSrc = { key: el.dataset.uid || "+", until: performance.now() + left };
        markWaveSrc();
        setTimeout(markWaveSrc, left + 20);
        const source = waveSource(el, bar);
        barWave.play({ source });
        waveRing(bar, source, color);
      } catch (e) { console.warn("[friends.dev] join wave:", e); }
    }, WAVE_DELAY);
  }

  // The pill's hairline in the newcomer's colour, where the wave has passed:
  // the edge line the wave would draw, moved onto the hairline's own pixels
  // (.bar::after). Each frame works out the wave's front with the library's
  // own waveFront, from when the wave shows (its clock starts once its
  // picture is in), and sets a radial mask from the shader's edge-line terms:
  // lit once the front has reached a point (a ramp of lead), cleared behind it
  // as the edge line fades (hairClearRadius, over rimSoftness), under the
  // rim's rise and fall. Style changes on the bar itself don't make the wave
  // take a new picture.
  const RING_ALPHA = 0.18; // at its height: 18% of the newcomer's colour
  let ringRun = 0;
  function waveRing(bar, src, color) {
    const W = window.__MP_WAVE;
    if (!W.waveFront) return;
    const run = ++ringRun, k = WAVE_SCALE, started = performance.now();
    const style = { ...W.defaultStyle("center"), ...WAVE_STYLE };
    const total = W.duration(style) * 1000;
    const rgb = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)).join(",");
    const pt = { x: src.x / k, y: src.y / k, w: src.w / k, h: src.h / k };
    // The ring's box: 1px outside the bar, or the bar itself (dark).
    const out = -parseFloat(getComputedStyle(bar, "::after").top) || 0;
    const ss = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };
    const clear = () => { bar.style.removeProperty("--wave-ring"); bar.style.removeProperty("--wave-mask"); };
    let t0 = -1;
    const frame = (ts) => {
      if (run !== ringRun || !bar.isConnected) return; // a newer wave has the ring
      if (t0 < 0) {
        const c = bar.querySelector(":scope > canvas");
        if (!c || c.style.display === "none") {
          if (ts - started > 1000) clear(); else requestAnimationFrame(frame);
          return;
        }
        t0 = ts;
      }
      const p = (ts - t0) / total;
      if (p >= 1) return clear();
      const w = bar.clientWidth, h = bar.clientHeight;
      const f = W.waveFront(p, pt, w / k, h / k, style);
      const env = f.rim / Math.max(style.rimStrength, 1e-3);
      const ox = f.ox * k, oy = f.oy * k;
      const far = Math.max(Math.hypot(ox, oy), Math.hypot(w - ox, oy), Math.hypot(ox, h - oy), Math.hypot(w - ox, h - oy)) + 2;
      const stops = [];
      for (let i = 0; i <= 24; i++) {
        const r = (far * i) / 24, d = r / k;
        const a = (1 - ss(-0.7 * style.lead, 0.5 * style.lead, d - f.radius)) * ss(-style.rimSoftness, style.rimSoftness, d - f.hairClearRadius);
        stops.push(`rgba(0,0,0,${a.toFixed(3)}) ${r.toFixed(1)}px`);
      }
      bar.style.setProperty("--wave-ring", `rgba(${rgb},${(RING_ALPHA * env).toFixed(3)})`);
      bar.style.setProperty("--wave-mask", `radial-gradient(circle at ${(ox + out).toFixed(1)}px ${(oy + out).toFixed(1)}px,${stops.join(", ")})`);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }
  const avEl = (id) => () => pill.querySelector(`.av[data-uid="${CSS.escape(id)}"]`);
  const userColor = (u) => (/^#[0-9a-f]{6}$/i.test(u && u.color) ? u.color : "#8e8e8e");

  function stackHtml(shown) {
    const t = now(), ids = shown.map((r) => r.user.id);
    if (avAnim.shown && !REDUCED) {
      for (const id of ids) if (!avAnim.shown.ids.includes(id)) {
        avAnim.joined.set(id, { at: t });
        avAnim.leaving.delete(id);
        joinWave(avEl(id), userColor(shown.find((r) => r.user.id === id).user));
      }
      avAnim.shown.ids.forEach((id, i) => {
        if (ids.includes(id) || avAnim.leaving.has(id)) return;
        avAnim.leaving.set(id, { at: t, user: avAnim.shown.users[i], index: i });
        setTimeout(() => { avAnim.leaving.delete(id); renderDock(); }, AV_OUT + 20);
      });
    }
    avAnim.shown = { ids, users: shown.map((r) => r.user) };
    for (const [id, j] of avAnim.joined) if (t - j.at > AV_IN) avAnim.joined.delete(id);
    for (const [id, j] of avAnim.waved) if (t - j.at > AV_IN) avAnim.waved.delete(id);
    const items = shown.map((r) => {
      const id = r.user.id;
      if (avAnim.joined.has(id)) return { user: r.user, cls: "is-joining", at: avAnim.joined.get(id).at };
      if (avAnim.waved.has(id)) return { user: r.user, cls: "is-bump", at: avAnim.waved.get(id).at };
      return { user: r.user, cls: "" };
    });
    for (const [, l] of avAnim.leaving) items.splice(Math.min(l.index, items.length), 0, { user: l.user, cls: "is-leaving", at: l.at });
    return items.map((it) => {
      const html = avatar(it.user);
      if (!it.cls) return html;
      return html.replace('class="av t-avatar ', `class="av t-avatar ${it.cls} `).replace('style="', `style="--av-t:${-Math.round(t - it.at)}ms;`);
    }).join("");
  }
  // The "+N" counter for people past the fourth. Someone new among them makes
  // it bounce and pulse in gray (growing in if it wasn't showing yet): the
  // newcomer's own color would point at an avatar nobody can see.
  function moreHtml(hidden) {
    const t = now(), ids = hidden.map((r) => r.user.id);
    const prev = avAnim.more;
    if (prev && !REDUCED) {
      const fresh = hidden.find((r) => !prev.ids.includes(r.user.id));
      if (fresh) {
        avAnim.moreJoin = { at: t, grow: prev.ids.length === 0 };
        joinWave(() => pill.querySelector(".more"), "#8e8e8e");
      }
    }
    avAnim.more = { ids };
    if (!ids.length) return "";
    const j = avAnim.moreJoin && t - avAnim.moreJoin.at <= AV_IN ? avAnim.moreJoin : null;
    if (!j) return `<span class="more">+${ids.length}</span>`;
    return `<span class="more ${j.grow ? "is-joining" : "is-bump"}" style="--av-t:${-Math.round(t - j.at)}ms">+${ids.length}</span>`;
  }
  function renderDock() {
    const list = people();
    if (!me.joined) {
      pill.innerHTML = `<span class="pill-label" style="padding:0 6px">Join live session</span>`;
    } else {
      const shown = list.slice(0, 4);
      pill.innerHTML = `
        <span class="stack">${stackHtml(shown)}${moreHtml(list.slice(4))}</span>
        <span class="pill-chev">${ICON_CHEV}</span>`;
      markWaveSrc();
      if (ttUid) placeTooltip(); // the pill re-rendered under the pointer
    }
    pill.setAttribute("aria-label", me.joined ? `${list.length} in this room` : "Join live session");
    if (popOpen) renderPopover();
    if (cbtn.hidden === me.joined) renderPanel();
  }

  function rowLine(r) {
    const a = agentFor(r.user.id);
    if (a) {
      const st = statusText(a.msg);
      const label = esc(a.msg.agent.label);
      return busy(a.msg)
        ? `<span class="line-lead">${label} ·</span><span class="t-shimmer" data-text="${esc(st)}">${esc(st)}</span>`
        : `${label} · ${esc(st)}`;
    }
    const ag = agentLabel(agentOf(r.user));
    const pg = r.self ? "" : r.pages[0] ? (r.pages[0] === path() ? "here" : "on " + r.pages[0]) : r.agentOnly ? "" : "";
    return [ag, pg].filter(Boolean).map(esc).join(" · ") || (r.self ? "You" : "Online");
  }

  // The room's name. The host sets it (rename in this card); everyone gets
  // it from the room: in `welcome`, then `room` when it changes.
  let roomName = CFG.roomName || "";
  let renaming = false;
  const roomLabel = () => roomName || "This room";

  // The popover re-renders on every presence change; keep what's being typed
  // in its fields (value, caret, focus) across a render.
  function keepFields(el, render) {
    const kept = [...el.querySelectorAll("input[data-keep]")].map((i) => ({
      key: i.dataset.keep, value: i.value, focused: root.activeElement === i, a: i.selectionStart, b: i.selectionEnd,
      error: i.classList.contains("is-error"),
    }));
    render();
    for (const k of kept) {
      const i = el.querySelector(`input[data-keep="${k.key}"]`);
      if (!i) continue;
      i.value = k.value;
      if (k.error) i.classList.add("is-error");
      if (k.focused) { i.focus(); try { i.setSelectionRange(k.a, k.b); } catch (e) {} }
    }
  }

  // While the host is renaming, presence updates wait: the field stays put.
  function renderPopover() {
    if (renaming) return;
    keepFields(popover, drawPopover);
  }
  let redrawing = false;
  function drawPopover() {
    redrawing = true;
    try { paintPopover(); } finally { redrawing = false; }
  }
  function paintPopover() {
    const list = people();
    const head = renaming
      ? `<form class="rename" id="rename-form"><input class="r-input" id="rename-input" data-keep="rename" maxlength="60" aria-label="Room name"
           value="${esc(roomName)}" placeholder="Name this room" autocomplete="off" spellcheck="false" /></form>`
      : `<div class="room-title"><h3 title="${esc(roomLabel())}">${esc(roomLabel())}</h3>${CFG.host ? `<button class="ib sm" id="rename" aria-label="Rename room" title="Rename room">${ICON_PEN}</button>` : ""}</div>`;
    // The host's card has two pages (08 page side-by-side): people, with a
    // big Invite button, and the invite itself (link or email, and Sharing
    // settings), which slides in over it with a back button.
    const canInvite = CFG.host && !me.temp;
    const mainPage = `
      <div class="card-head">
        <div class="head-main">${head}</div>
        <span class="count">${list.length} ${list.length === 1 ? "person" : "people"}</span>
      </div>
      ${canInvite ? `<div class="inv-open-wrap"><button class="btn-sec inv-open" id="inv-open" type="button">${ICON_PLUS}Invite</button></div>` : ""}
      <div class="list${canInvite ? " ruled" : ""}">
        ${list.map((r) => `
          <button class="row" data-uid="${esc(r.user.id)}" ${r.self ? 'data-self="1"' : ""}>
            ${avatar(r.user)}
            <span class="meta">
              <span class="name">${esc(r.user.name)}${r.self ? ' <span class="you">(you)</span>' : ""}</span>
              <span class="line">${rowLine(r)}</span>
            </span>
            ${CFG.host && sharing && !r.self && !r.agentOnly ? `<span class="row-mode">${SHARE_MODES[personMode(r.user.id)].short}</span>` : ""}
            ${r.self ? `<span class="edit" title="Edit your cursor">${ICON_PEN}</span>`
              : CFG.host && !r.agentOnly ? `<span class="row-more" role="button" tabindex="0" aria-haspopup="menu" aria-expanded="${pm.uid === r.user.id}"
                  aria-label="More for ${esc(r.user.name)}" title="More">${ICON_DOTS}</span>` : ""}
          </button>`).join("")}
      </div>
      ${syncRow()}
      <div class="p-foot">Press <kbd>/</kbd> to chat · <kbd>C</kbd> to comment<span class="host-note">${hostNote()}</span></div>`;
    const invitePage = canInvite ? `
      <div class="inv-back">${BACK("Invite people")}</div>
      <div class="invite">
        <div class="t-tabs inv-tabs" role="tablist" aria-label="Invite" style="--n:2;--i:${inviteTab === "email" ? 1 : 0}">
          <span class="t-tabs-pill" aria-hidden="true"></span>
          <button class="t-tab" role="tab" id="inv-tab-link" aria-controls="inv-link" aria-selected="${inviteTab === "link"}" data-inv="link">Invite link</button>
          <button class="t-tab" role="tab" id="inv-tab-email" aria-controls="inv-email" aria-selected="${inviteTab === "email"}" data-inv="email">Invite by email</button>
        </div>
        <div class="inv-pages" data-page="${inviteTab}">
          <div class="t-page code-row" data-page-id="link" id="inv-link" role="tabpanel" aria-labelledby="inv-tab-link" ${inviteTab === "link" ? "" : "inert"}>
            <code class="cmd" title="${esc(fullJoin || CFG.joinCmd)}">${esc(fullJoin || CFG.joinCmd)}</code>
            <button class="btn-sec has-icon" id="copy"><span class="t-icon-swap" data-state="${now() < copiedUntil ? "b" : "a"}"><span class="t-icon" data-icon="a">${ICON_COPY}</span><span class="t-icon" data-icon="b">${ICON_COPIED}</span></span>Copy</button>
          </div>
          <form class="t-page code-row" data-page-id="email" id="inv-email" role="tabpanel" aria-labelledby="inv-tab-email" novalidate ${inviteTab === "email" ? "" : "inert"}>
            <input class="r-input t-input" id="invite-to" data-keep="email" type="text" inputmode="email" autocomplete="off" spellcheck="false"
              placeholder="Emails, separated by commas" aria-label="Email addresses, separated by commas" />
            <button class="btn-sec" type="submit">Send</button>
          </form>
        </div>
        <div class="inv-notes" data-page="${inviteTab}">${shareNote()}${mailNote()}</div>
      </div>
      ${sharingRow()}` : "";
    if (!canInvite) popPage = "main";
    const pageAttrs = (id) => `class="t-page${popPage === id ? " is-active" : ""}" data-page-id="${id}" ${popPage === id ? "" : "inert"}`;
    popMain.innerHTML = canInvite
      ? `<div class="pop-slide pop-pages" id="pop-slide"><div ${pageAttrs("main")}>${mainPage}</div><div ${pageAttrs("invite")}>${invitePage}</div></div>`
      : mainPage;
    watchPopPages();
    const open = popover.querySelector("#inv-open");
    if (open) open.addEventListener("click", () => setPopPage("invite"));
    popover.querySelectorAll("[data-back]").forEach((b) => b.addEventListener("click", () => setPopPage("main")));
    const copy = popover.querySelector("#copy");
    if (copy) copy.addEventListener("click", copyInvite);
    popover.querySelectorAll("[data-inv]").forEach((b) => b.addEventListener("click", () => setInviteTab(b.dataset.inv)));
    placeInvPill(true);
    const mail = popover.querySelector("#inv-email");
    if (mail) {
      mail.addEventListener("submit", (e) => { e.preventDefault(); emailInvite(); });
      const to = mail.querySelector("#invite-to");
      to.addEventListener("input", () => to.classList.remove("is-error"));
      to.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Escape") setPopPage("main"); });
    }
    const rn = popover.querySelector("#rename");
    if (rn) rn.addEventListener("click", () => startRename());
    const form = popover.querySelector("#rename-form");
    if (form) {
      const input = form.querySelector("input");
      form.addEventListener("submit", (e) => { e.preventDefault(); commitRename(input.value); });
      input.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Escape") { e.preventDefault(); stopRename(); } });
      input.addEventListener("blur", () => { if (renaming && !redrawing) commitRename(input.value); });
    }
    const sw = popover.querySelector("#sync-switch");
    if (sw) sw.addEventListener("click", () => setSync(!(syncState && syncState.enabled)));
    wireSharing();
    popover.querySelectorAll(".row").forEach((b) => b.addEventListener("click", (e) => {
      const more = e.target.closest(".row-more") || (e.target.closest(".row-mode") && b.querySelector(".row-more"));
      if (more) { e.stopPropagation(); togglePersonMenu(b.dataset.uid, more); return; }
      if (b.dataset.self) { setPop(false); openSettings("cursor", "people"); return; }
      jumpTo(b.dataset.uid);
    }));
    popover.querySelectorAll(".row .row-more").forEach((m) => m.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault(); e.stopPropagation();
      togglePersonMenu(m.closest(".row").dataset.uid, m);
    }));
  }

  // People ⇄ Invite: the pages are stacked in one slide whose height follows
  // the page on show. It moves with the slide when the page changes, and
  // follows at once when the page itself grows (the Sharing settings
  // accordion animates its own height).
  let popPage = "main";
  let popRO = null;
  function syncPopHeight(instant) {
    const slide = popover.querySelector("#pop-slide");
    const page = slide && slide.querySelector(`.t-page[data-page-id="${popPage}"]`);
    if (!page) return;
    if (instant) slide.style.transition = "none";
    slide.style.height = page.offsetHeight + "px";
    if (instant) { void slide.offsetHeight; slide.style.transition = ""; }
  }
  function watchPopPages() {
    if (popRO) { popRO.disconnect(); popRO = null; }
    const slide = popover.querySelector("#pop-slide");
    if (!slide) return;
    syncPopHeight(true);
    if (window.ResizeObserver) {
      popRO = new ResizeObserver(() => syncPopHeight(true));
      for (const pg of slide.children) popRO.observe(pg);
    }
  }
  function setPopPage(id) {
    if (id === popPage) return;
    popPage = id;
    closeModeMenu();
    const slide = popover.querySelector("#pop-slide");
    if (!slide) return;
    for (const p of slide.children) {
      const on = p.dataset.pageId === id;
      p.classList.toggle("is-active", on);
      p.inert = !on;
    }
    syncPopHeight(false);
    if (id === "invite") {
      placeInvPill(true);
      slide.querySelector("[data-back]")?.focus({ preventScroll: true });
    } else {
      popover.querySelector("#inv-open")?.focus({ preventScroll: true });
    }
  }

  // Invite tabs: switch in place (no re-render), so the pill and the pages
  // slide; the choice is kept for the next time the card opens.
  let inviteTab = "link";
  // Secondary tabs (invite link/email) are as wide as their
  // labels, so the pill takes its place and width from the selected one.
  function placeTabPill(tabs, on, instant) {
    const pillEl = tabs && tabs.querySelector(".t-tabs-pill");
    if (!on || !pillEl || !on.offsetWidth) return;
    if (instant) pillEl.style.transition = "none";
    tabs.style.setProperty("--pill-x", on.offsetLeft + "px");
    tabs.style.setProperty("--pill-w", on.offsetWidth + "px");
    if (instant) { void pillEl.offsetWidth; pillEl.style.transition = ""; }
  }
  function placeInvPill(instant) {
    const tabs = popover.querySelector(".inv-tabs");
    placeTabPill(tabs, tabs && tabs.querySelector(`[data-inv="${inviteTab}"]`), instant);
  }
  function setInviteTab(tab) {
    if (tab === inviteTab) return;
    inviteTab = tab;
    const tabs = popover.querySelector(".inv-tabs"), pages = popover.querySelector(".inv-pages");
    if (!tabs || !pages) return;
    tabs.style.setProperty("--i", tab === "email" ? 1 : 0);
    tabs.querySelectorAll(".t-tab").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.inv === tab)));
    placeInvPill();
    pages.dataset.page = tab;
    pages.querySelectorAll(".t-page").forEach((pg) => { pg.inert = pg.dataset.pageId !== tab; });
    const notes = popover.querySelector(".inv-notes");
    if (notes) notes.dataset.page = tab;
    if (tab === "email") popover.querySelector("#invite-to")?.focus({ preventScroll: true });
  }

  // ── host: remove or block someone (⋮ on their row) ──
  // The room lives in the host's helper, so the helper does it: it closes
  // that person's tabs and helper, and a block also turns them away when
  // they try again (until the host stops friends.dev).
  const pmenu = $("pmenu");
  const mmenu = $("mmenu");
  mmenu.addEventListener("click", (e) => {
    const b = e.target.closest("[data-mode]");
    if (b) pickMode(b.dataset.mode);
  });
  mmenu.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); closeModeMenu(true); }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const items = [...mmenu.querySelectorAll(".m-item")], i = items.indexOf(root.activeElement);
      items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length].focus();
    }
  });
  const pm = { uid: null };
  function togglePersonMenu(uid, anchor) {
    if (pm.uid === uid) return closePersonMenu();
    const row = people().find((r) => r.user.id === uid);
    if (!row) return;
    pm.uid = uid;
    const name = esc(row.user.name);
    const modes = sharing ? `${Object.entries(SHARE_MODES).map(([id, m]) =>
        `<button type="button" class="m-item" role="menuitemradio" aria-checked="${personMode(uid) === id}" data-pmode="${id}"><span class="m-label">${m.label}</span><span class="m-check">${ICON_TICK}</span></button>`).join("")}
        <div class="menu-divider"></div>` : "";
    pmenu.innerHTML = `<div class="pmenu-in">
        ${modes}
        <button class="m-item" role="menuitem" data-kick="remove"><span class="m-label">Remove ${name}</span></button>
        <button class="m-item is-danger" role="menuitem" data-kick="block"><span class="m-label">Block ${name}</span></button>
        <p class="m-desc">Removed people can rejoin with the invite. Blocked people can't, until you stop friends.dev.</p>
      </div>`;
    // Hang it under the ⋮, right edges lined up; above it if there's no room.
    const d = $("dock").getBoundingClientRect(), a = anchor.getBoundingClientRect();
    pmenu.style.right = Math.round(d.right - a.right) + "px";
    pmenu.style.top = Math.round(a.bottom + 4 - d.top) + "px";
    popover.querySelectorAll(".row .row-more").forEach((m) => m.setAttribute("aria-expanded", String(m === anchor)));
    dropdown(pmenu, true);
    const h = pmenu.offsetHeight;
    if (a.bottom + 4 + h > innerHeight - 8) {
      pmenu.style.top = Math.round(a.top - 4 - h - d.top) + "px";
      pmenu.dataset.origin = "bottom-right";
    } else pmenu.dataset.origin = "top-right";
    (pmenu.querySelector('[data-pmode][aria-checked="true"]') || pmenu.querySelector(".m-item")).focus({ preventScroll: true });
  }
  function closePersonMenu() {
    if (!pm.uid) return;
    pm.uid = null;
    dropdown(pmenu, false);
    popover.querySelectorAll(".row .row-more").forEach((m) => m.setAttribute("aria-expanded", "false"));
  }
  pmenu.addEventListener("click", (e) => {
    const mode = e.target.closest("[data-pmode]");
    if (mode && pm.uid) { setPersonMode(pm.uid, mode.dataset.pmode); return; }
    const b = e.target.closest("[data-kick]");
    if (b && pm.uid) kickPerson(pm.uid, b.dataset.kick === "block");
  });
  pmenu.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") { const m = popover.querySelector('.row-more[aria-expanded="true"]'); closePersonMenu(); m && m.focus(); }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const items = [...pmenu.querySelectorAll(".m-item")], i = items.indexOf(root.activeElement);
      items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length].focus();
    }
  });
  async function kickPerson(uid, block) {
    const row = people().find((r) => r.user.id === uid);
    const name = row ? row.user.name : "them";
    closePersonMenu();
    try {
      const r = await helperFetch("/room/remove", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: uid, block }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.detail || "Couldn't remove " + name);
      toast(`<span class="dot" style="background:var(--c-danger)"></span><b>${esc(name)}</b>&nbsp;${block ? "is blocked from this room" : "was removed from this room"}`);
    } catch (err) {
      toast(`<span class="dot" style="background:var(--c-danger)"></span>${esc(err.message || "Couldn't remove " + name)}`, 4000);
    }
  }

  // ── rename the room (host only; the helper refuses anyone else) ──
  function startRename() {
    if (!CFG.host) return;
    renaming = true;
    drawPopover();
    const i = popover.querySelector("#rename-input");
    if (i) { i.focus(); i.select(); }
  }
  function stopRename() {
    renaming = false;
    if (popOpen) renderPopover();
  }
  function commitRename(value) {
    if (!renaming) return;
    renaming = false;
    const next = String(value || "").replace(/\s+/g, " ").trim().slice(0, 60);
    if (!next || next === roomName) { if (popOpen) renderPopover(); return; }
    const before = roomName;
    roomName = next; // shown at once; the room confirms it to everyone
    if (popOpen) renderPopover();
    helperFetch("/room", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: next }) })
      .then((r) => r.json().then((j) => ({ ok: r.ok, j })))
      .then(({ ok, j }) => {
        if (!ok) throw new Error(j.detail || "Couldn't rename the room");
        roomName = j.name || next;
        if (popOpen) renderPopover();
      })
      .catch((err) => {
        roomName = before;
        if (popOpen) renderPopover();
        toast(`<span class="dot" style="background:var(--c-danger)"></span>${esc(err.message || "Couldn't rename the room")}`, 4000);
      });
  }

  // ── invite by email (host only) ──
  // Opens your own mail app with the invite filled in, so the room key (the
  // #k=… part) goes only from you to the people you invite, never through a
  // Friends.dev server.
  const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]{2,}$/;
  function emailInvite() {
    const input = popover.querySelector("#invite-to");
    if (!input) return;
    const list = input.value.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
    if (!list.length || list.length > 20 || !list.every((x) => EMAIL.test(x))) {
      shake(input);
      toast(`<span class="dot" style="background:var(--c-danger)"></span>${list.length > 20 ? "Up to 20 addresses at a time" : list.length ? "Check the email addresses" : "Type an email address"}`, 3000);
      input.focus();
      return;
    }
    // Sent by Friends.dev (the styled invite email) when this machine has an
    // account; otherwise, or if that fails to reach anyone, the mail app.
    const btn = popover.querySelector("#inv-email .btn-sec");
    if (btn) btn.disabled = true;
    helperFetch("/invite/email", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ to: list }) })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (r.ok) {
          input.value = "";
          const n = (j.sent || []).length + (j.skipped || []).length;
          toast(`<span class="dot" style="background:var(--c-success)"></span>Invite sent to ${n === 1 ? esc(list[0]) : n + " people"}`);
          return;
        }
        if (r.status === 400 && j.error === "invalid_email") { shake(input); toast(`<span class="dot" style="background:var(--c-danger)"></span>Check the email addresses`, 4000); return; }
        if (r.status === 429) { toast(`<span class="dot" style="background:var(--c-danger)"></span>That's a lot of invites for one day. Try again tomorrow, or copy the link`, 5000); return; }
        mailInvite(list, input);
      })
      .catch(() => mailInvite(list, input))
      .finally(() => { if (btn) btn.disabled = false; });
  }
  function mailInvite(list, input) {
    loadInvite().then((cmd) => {
      const command = cmd || CFG.joinCmd;
      const who = me.name || "A teammate";
      const where = reach === "network" ? ` The link works on the same network as ${who}.`
        : ` The link works while ${who} has the room open.`;
      const subject = `Join ${roomLabel() === "This room" ? "me" : roomLabel()} on Friends.dev`;
      const body = [
        "Hi,",
        "",
        `${who} invited you to ${roomName ? `"${roomName}"` : "a room"} on Friends.dev, to work on the running app together: everyone's cursors, comments and coding agents, live.`,
        "",
        "1. Open a terminal in your copy of the project.",
        "2. Run:",
        "",
        command,
        "",
        "3. Open the app. You'll see everyone who's there.",
        "",
        `Joining is free and needs no account.${where}`,
      ].join("\n");
      const href = `mailto:${list.map(encodeURIComponent).join(",")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
      const a = document.createElement("a");
      a.href = href;
      a.rel = "noopener";
      a.click();
      input.value = "";
      // The mail app usually comes to the front: the toast waits for the
      // page to have focus again before its clock starts, so it's still
      // there when you're back.
      const note = toast(`<span class="dot" style="background:var(--c-success)"></span>Invite ready in your mail app`, 0);
      setTimeout(() => {
        const close = () => setTimeout(() => closeToast(note), 3500);
        if (document.hasFocus()) close();
        else window.addEventListener("focus", close, { once: true });
      }, 800);
    });
  }
  // transitions.dev 12 error state shake: replay the shake, revert the ring.
  const shakeTimers = new WeakMap();
  function shake(el) {
    el.classList.add("is-error");
    el.classList.remove("is-shaking");
    void el.offsetWidth;
    el.classList.add("is-shaking");
    clearTimeout(shakeTimers.get(el));
    shakeTimers.set(el, setTimeout(() => el.classList.remove("is-error"), cssMs("--revert-hold", 3000)));
  }

  function jumpTo(uid) {
    const a = agentFor(uid);
    const target = a && a.targets[0];
    if (target) { target.scrollIntoView({ behavior: REDUCED ? "auto" : "smooth", block: "center" }); return; }
    for (const p of peers.values()) {
      if (p.user.id !== uid || !p.anchor) continue;
      if (p.cursorPath && p.cursorPath !== path()) { toast(`<b>${esc(p.user.name)}</b>&nbsp;is on ${esc(p.cursorPath)}`); return; }
      const el = p.anchor.s && resolveSel(p.anchor.s, p.anchor.i);
      if (el) el.scrollIntoView({ behavior: REDUCED ? "auto" : "smooth", block: "center" });
      return;
    }
  }

  // What the invite opens: your running app, shared through the tunnel.
  function shareNote() {
    const a = CFG.sharedApp;
    if (!a) return "";
    const where = a.origin ? esc(a.origin.replace(/^https?:\/\//, "")) : "your app";
    const access = sharing ? sharing.access : "comment";
    const can = access === "view" ? "They can watch; your project isn't copied."
      : access === "comment" ? "They can comment; your project isn't copied." : "With their own agent they can edit it too.";
    return `<p class="inv-note" data-note="link">The link opens ${where} in their browser. ${can}${sharing && sharing.password ? " They'll need the password." : ""}</p>`;
  }
  // How Invite by email works (sendInvite, /invite/email): two lines at most.
  function mailNote() {
    return `<p class="inv-note" data-note="email">Friends.dev emails them the link; replies come to you. No account? Your mail app opens instead.</p>`;
  }
  // Sharing settings (host): what people with the link can do, and an
  // optional password. Always open on the invite page.
  let sharing = CFG.sharing || null;
  let pwEditing = false;
  // What people with the link can do (the host picks one in a dropdown).
  const SHARE_MODES = {
    edit: { label: "Comment and edit", short: "Can edit", said: "can comment and edit", toast: "People with the link can comment and edit",
      warn: "Your whole source code is shared",
      desc: "Anyone with the link gets a copy of it (not .env, secrets or node_modules), and their agent's edits land in your files." },
    comment: { label: "Comment only", short: "Can comment", said: "can comment only", toast: "People with the link can comment",
      desc: "They see your app and comment. Your project isn't copied, and nobody else's edits land in it. Like any dev server, the app's front-end code can be read in their browser." },
    view: { label: "View only", short: "Can view", said: "can only view", toast: "People with the link can only view",
      desc: "They see your app, everyone's cursors and comments, but can't comment or change anything. Your project isn't copied; the app's front-end code can be read in their browser." },
  };
  const mm = { open: false };
  // A person's mode: what the host set for them, else the link's.
  const personMode = (id) => (sharing && sharing.people && sharing.people[id]) || (sharing && sharing.access) || "comment";
  function setPersonMode(uid, next) {
    const row = people().find((r) => r.user.id === uid);
    const name = row ? row.user.name : "They";
    closePersonMenu();
    if (!sharing || next === personMode(uid)) return;
    // Picking what the link allows drops their own setting.
    postSharing({ person: uid, name, access: next === sharing.access ? null : next }, () => {
      renderPopover();
      toast(`<span class="dot" style="background:var(--c-success)"></span>${esc(name)} ${SHARE_MODES[next].said}`);
    }).catch(() => renderPopover());
  }
  function toggleModeMenu() {
    if (mm.open) return closeModeMenu();
    const btn = popover.querySelector("#mode-btn");
    if (!btn || !sharing) return;
    mm.open = true;
    btn.setAttribute("aria-expanded", "true");
    mmenu.innerHTML = `<div class="pmenu-in">${Object.entries(SHARE_MODES).map(([id, m]) =>
      `<button type="button" class="m-item" role="menuitemradio" aria-checked="${sharing.access === id}" data-mode="${id}"><span class="m-label">${m.label}</span><span class="m-check">${ICON_TICK}</span></button>`).join("")}</div>`;
    // Hang it under the button, right edges lined up; above it if there's no room.
    const d = $("dock").getBoundingClientRect(), a = btn.getBoundingClientRect();
    mmenu.style.right = Math.round(d.right - a.right) + "px";
    mmenu.style.top = Math.round(a.bottom + 4 - d.top) + "px";
    dropdown(mmenu, true);
    const h = mmenu.offsetHeight;
    if (a.bottom + 4 + h > innerHeight - 8) {
      mmenu.style.top = Math.round(a.top - 4 - h - d.top) + "px";
      mmenu.dataset.origin = "bottom-right";
    } else mmenu.dataset.origin = "top-right";
    (mmenu.querySelector('[aria-checked="true"]') || mmenu.querySelector(".m-item")).focus({ preventScroll: true });
  }
  function closeModeMenu(focusBtn) {
    if (!mm.open) return;
    mm.open = false;
    dropdown(mmenu, false);
    const btn = popover.querySelector("#mode-btn");
    if (btn) { btn.setAttribute("aria-expanded", "false"); if (focusBtn) btn.focus({ preventScroll: true }); }
  }
  function pickMode(next) {
    closeModeMenu(true);
    if (!sharing || next === sharing.access) return;
    postSharing({ access: next }, () => {
      renderPopover();
      toast(`<span class="dot" style="background:var(--c-success)"></span>${SHARE_MODES[next].toast}`);
    }).catch(() => renderPopover());
  }
  function sharingRow() {
    if (!sharing || me.temp) return "";
    const mode = SHARE_MODES[sharing.access] || SHARE_MODES.comment;
    const pw = Boolean(sharing.password);
    const pwOn = pw || pwEditing;
    return `<div class="divider"></div>
      <div class="share">
        <div class="share-head"><span class="sync-title" id="share-title">Sharing settings</span></div>
        <div class="share-body">
          <div class="share-mode">
            <span class="sync-title" id="mode-title">Access mode</span>
            <button class="btn-sec mode-btn" id="mode-btn" type="button" aria-haspopup="menu" aria-expanded="${mm.open}"
              aria-label="Access mode: ${mode.label}">${mode.label}<span class="pill-chev">${ICON_CHEV}</span></button>
          </div>
          <div class="share-banner${mode.warn ? " is-warn" : ""}" id="share-desc" role="note">
            <span class="share-banner-icon">${mode.warn ? ICON_WARN : ICON_INFO}</span>
            <p>${mode.warn ? `<strong>${mode.warn}.</strong> ` : ""}${mode.desc}</p>
          </div>
          <div class="share-sep" role="separator"></div>
          <div class="share-pw">
            <span class="sync-text"><span class="sync-title">Password</span>
              <span class="sync-sub">${pw ? `Needed to open the link or join · <button class="link-btn" id="pw-change" type="button">Change</button>` : "Anyone with the link gets in"}</span></span>
            <button class="t-toggle" id="pw-switch" role="switch" aria-label="Password" aria-checked="${pwOn}" data-on="${pwOn}"><span class="t-toggle-thumb"></span></button>
          </div>
          ${pwEditing ? `<form class="code-row" id="pw-form" novalidate>
            <input class="r-input t-input" id="pw-input" data-keep="share-pw" type="password" autocomplete="new-password" placeholder="${pw ? "New password" : "Set a password"}" aria-label="Room password" />
            <button class="btn-sec" type="submit">Save</button>
          </form>` : ""}
        </div>
      </div>`;
  }
  function postSharing(body, done) {
    return helperFetch("/sharing", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
      .then((r) => r.json().then((j) => ({ ok: r.ok, j })))
      .then(({ ok, j }) => {
        if (!ok) throw new Error((j && j.detail) || "Couldn't save");
        sharing = j;
        if (done) done(j);
        return j;
      });
  }
  function wireSharing() {
    const acc = popover.querySelector(".share");
    if (!acc) return;
    acc.querySelector("#mode-btn").addEventListener("click", (e) => { e.stopPropagation(); toggleModeMenu(); });
    const sw = acc.querySelector("#pw-switch");
    sw.addEventListener("click", () => {
      sw.classList.add("is-init");
      if (sharing.password) {
        sw.dataset.on = "false";
        sw.setAttribute("aria-checked", "false");
        pwEditing = false;
        postSharing({ password: null }, () => {
          toast(`<span class="dot" style="background:var(--c-text-faint)"></span>Password removed`);
          setTimeout(renderPopover, REDUCED ? 0 : cssMs("--toggle-dur", 350));
        }).catch(() => renderPopover());
      } else {
        pwEditing = !pwEditing;
        sw.dataset.on = String(pwEditing);
        sw.setAttribute("aria-checked", String(pwEditing));
        setTimeout(() => { renderPopover(); popover.querySelector("#pw-input")?.focus({ preventScroll: true }); }, REDUCED ? 0 : cssMs("--toggle-dur", 350));
      }
    });
    const change = acc.querySelector("#pw-change");
    if (change) change.addEventListener("click", (e) => {
      e.stopPropagation();
      pwEditing = true;
      renderPopover();
      popover.querySelector("#pw-input")?.focus({ preventScroll: true });
    });
    const form = acc.querySelector("#pw-form");
    if (form) {
      const input = form.querySelector("#pw-input");
      input.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Escape") { e.preventDefault(); pwEditing = false; renderPopover(); }
      });
      input.addEventListener("input", () => input.classList.remove("is-error"));
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const pw = input.value.trim();
        if (pw.length < 4) { input.classList.add("is-error"); input.focus(); return; }
        postSharing({ password: pw }, () => {
          pwEditing = false;
          input.value = "";
          renderPopover();
          toast(`<span class="dot" style="background:var(--c-success)"></span>Password set. Share it with the people you invite`);
        }).catch((err) => { input.classList.add("is-error"); toast(esc(err.message || "Couldn't save the password")); });
      });
    }
  }

  // The invite with the room key (#k=…) never ships inside /mp.js; the helper
  // hands it out only to this machine's own pages.
  let fullJoin = null;
  let reach = CFG.reach || "network";
  // Where the room lives and what outlasts it, so nobody counts on a room or
  // a comment that leaves with the host. Cursors and chat are never saved.
  function hostNote() {
    // Under the shortcuts in the people popover.
    return CFG.host
      ? "This room runs on your machine and closes for everyone when you stop Friends.dev. Its comments stay saved here, so start again and they're all back."
      : "This room runs on the host's machine and closes for everyone when they stop Friends.dev. Its comments stay saved there, so they're all back when the host starts again.";
  }
  // The invite (with its key) comes from /invite, never /mp.js. A tunnel's
  // address arrives a few seconds after start and changes if it restarts, so
  // it's fetched again until it settles.
  let inviteT = 0;
  function loadInvite() {
    if (GUEST) return Promise.resolve(guestJoin());
    if (me.temp || !CFG.host) return Promise.resolve(fullJoin);
    if (fullJoin && reach !== "starting" && Date.now() - inviteT < 60000) return Promise.resolve(fullJoin);
    return helperFetch("/invite").then((r) => r.json()).then((j) => {
      const changed = j.joinCmd !== fullJoin || (j.reach && j.reach !== reach);
      fullJoin = j.joinCmd || null;
      if (j.reach) reach = j.reach;
      inviteT = Date.now();
      if (changed && popOpen) renderPopover();
      if (reach === "starting" && popOpen) setTimeout(loadInvite, 1500);
      return fullJoin;
    }).catch(() => null);
  }
  // The Copy button's icon turns into a check for a moment (09 icon swap).
  // copiedUntil (declared with popOpen) keeps it a check across re-renders.
  function showCopied() {
    copiedUntil = now() + COPIED_MS;
    const swap = () => popover.querySelector("#copy .t-icon-swap");
    swap()?.setAttribute("data-state", "b");
    clearTimeout(copiedT);
    copiedT = setTimeout(() => swap()?.setAttribute("data-state", "a"), COPIED_MS);
  }
  function copyInvite() {
    const done = () => {
      showCopied();
      toast(`<span class="dot" style="background:var(--c-success)"></span>${GUEST ? "Command copied" : "Invite command copied"}`);
    };
    loadInvite().then((cmd) => {
      const text = cmd || CFG.joinCmd;
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, done);
      else done();
    });
  }

  // A guest who wants their own agent to edit: the join command (with the key
  // the invite page kept from their link) gets them a copy of the code, and
  // their agent's edits land in the host's app, live.
  function guestKey() {
    try { return localStorage.getItem("mp:key:" + CFG.room) || ""; } catch (e) { return ""; }
  }
  // --as: the agent joins as you (this tab's id), so you and it are one
  // person in the room, not two.
  const guestJoin = () => CFG.joinCmd + (guestKey() ? "#k=" + guestKey() : "") + " --as " + me.id + (CFG.passwordRequired ? " --password <password>" : "");


  // ── live sync ──────────────────────────────────────────────────────────────
  let syncState = null;
  const seenNotices = new Set();
  const seenRecent = new Set();
  const conflictToasts = new Map();
  const offerToasts = new Map(); // teammate id → { el, sig }
  let syncPrimed = false;

  function syncRow() {
    // Guests in the browser: no sync row (they have no helper of their own).
    if (GUEST || me.temp) return "";
    const on = Boolean(syncState && syncState.enabled);
    const n = syncState && syncState.conflicts ? syncState.conflicts.length : 0;
    const offer = syncState && syncState.offers && syncState.offers[0];
    const sub = !CFG.syncAvailable
      ? "Needs a new invite link"
      : n ? `${n} conflict${n > 1 ? "s" : ""} to resolve`
      : offer ? `${offer.from.name} has ${offerCount(offer)} for you`
      : on ? "Changes land in your files"
      : "Get teammates' changes live";
    return `<div class="sync-row">
      <span class="sync-text"><span class="sync-title">Live sync</span><span class="sync-sub ${n ? "is-warn" : ""}">${esc(sub)}</span></span>
      <button class="t-toggle" id="sync-switch" role="switch" aria-label="Live sync" aria-checked="${on}" data-on="${on}" ${CFG.syncAvailable ? "" : "disabled"}><span class="t-toggle-thumb"></span></button>
    </div>`;
  }

  // 27 toggle: the switch flips at once (thumb travels via .is-init); the
  // popover re-renders with the helper's answer once the thumb has landed.
  function setSync(on) {
    const sw = $("sync-switch");
    const prev = syncState;
    if (sw) {
      sw.classList.add("is-init");
      sw.dataset.on = String(on);
      sw.setAttribute("aria-checked", String(on));
    }
    const settle = Date.now() + (REDUCED ? 0 : cssMs("--toggle-dur", 350));
    const later = (fn) => setTimeout(fn, Math.max(0, settle - Date.now()));
    helperFetch("/sync", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ on }) })
      .then((r) => r.json()).then((j) => {
        if (j && "enabled" in j) syncState = j;
        later(renderSync);
        toast(`<span class="dot" style="background:var(${on ? "--c-success" : "--c-text-faint"})"></span>Live sync ${on ? "on" : "off"}`);
      }).catch(() => { syncState = prev; later(renderSync); });
  }

  const offerCount = (o) => `${o.files.length} change${o.files.length > 1 ? "s" : ""}`;
  function answerOffer(from, take) {
    const el = offerToasts.get(from);
    if (el) { closeToast(el.el); offerToasts.delete(from); }
    helperFetch("/sync/offer", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ from, take }) })
      .then((r) => r.json()).then((j) => { if (j && "enabled" in j) { syncState = j; renderSync(); } }).catch(() => {});
  }
  // A teammate has changes you don't (made while you were away, or before you
  // turned sync on): one sticky toast each, until you take them or not.
  function renderOffers(s) {
    const live = new Map((s.offers || []).map((o) => [o.from.id, o]));
    for (const [id, t] of offerToasts) {
      if (!live.has(id)) { closeToast(t.el); offerToasts.delete(id); }
    }
    for (const o of live.values()) {
      const files = o.files.map((f) => f.file + (f.deleted ? " (deleted)" : "")).join("\n");
      const sig = files + o.otherCommit;
      const text = `<b>${esc(o.from.name)}</b>&nbsp;has ${offerCount(o)} for you${o.otherCommit ? `&nbsp;<span class="muted">· other commit</span>` : ""}`;
      const had = offerToasts.get(o.from.id);
      if (had) {
        if (had.sig !== sig) { had.el.querySelector(".offer-text").innerHTML = text; had.el.title = files; had.sig = sig; }
        continue;
      }
      const el = toast(`<span class="dot" style="background:${/^#[0-9a-f]{3,8}$/i.test(o.from.color || "") ? o.from.color : "var(--c-blue)"}"></span><span class="offer-text">${text}</span>
        <button class="btn-sec sm t-btn" data-offer="skip">Not now</button><button class="btn-sec sm t-btn" data-offer="take">Get them</button>`, 0);
      el.title = files + (o.otherCommit ? `\n\n${o.from.name} is on another commit: pull first, or some files will conflict.` : "");
      el.querySelectorAll("[data-offer]").forEach((b) => b.addEventListener("click", () => answerOffer(o.from.id, b.dataset.offer === "take")));
      offerToasts.set(o.from.id, { el, sig });
    }
  }

  function resolveConflict(file, take) {
    // Mark it, so a second press (or click) doesn't answer it twice; cleared
    // if the helper doesn't answer, so the toast can be tried again.
    const el = conflictToasts.get(file);
    if (el) {
      if (el.dataset.resolving) return;
      el.dataset.resolving = "1";
      setTimeout(() => { delete el.dataset.resolving; }, 4000);
    }
    helperFetch("/sync/resolve", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ file, take }) })
      .then((r) => r.json()).then((j) => { if (j && "enabled" in j) { syncState = j; renderSync(); } }).catch(() => {});
  }
  // M / T answer the newest conflict toast (it shows the keycaps). Only it: a
  // second conflict waits until this one is answered. The page's own keys
  // win: nothing happens while you type in a field or hold Cmd, Ctrl or Alt.
  function keyedConflict() {
    let last = null;
    for (const [file, el] of conflictToasts) last = { file, el };
    return last;
  }
  function markKeyedConflict() {
    const k = keyedConflict();
    for (const el of conflictToasts.values()) {
      const on = Boolean(k) && el === k.el;
      el.classList.toggle("is-keyed", on);
      el.querySelectorAll("[data-take]").forEach((b) => {
        if (on) b.setAttribute("aria-keyshortcuts", b.dataset.take === "mine" ? "M" : "T");
        else b.removeAttribute("aria-keyshortcuts");
      });
    }
  }
  addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat) return;
    const take = e.key === "m" || e.key === "M" ? "mine" : e.key === "t" || e.key === "T" ? "theirs" : "";
    if (!take) return;
    if (editable(document.activeElement) || editable(root.activeElement)) return;
    const k = keyedConflict();
    if (!k || k.el !== shownToast) return; // stepped aside for a newer toast
    e.preventDefault();
    if (k.el.dataset.resolving) return;
    const b = k.el.querySelector(`[data-take="${take}"]`);
    if (b) { b.classList.add("is-press"); setTimeout(() => b.classList.remove("is-press"), 140); }
    resolveConflict(k.file, take);
  });

  function renderSync() {
    if (popOpen) renderPopover();
    const s = syncState || { conflicts: [], recent: [], notices: [] };
    // Conflicts: one sticky toast each, until resolved.
    const live = new Set((s.conflicts || []).map((c) => c.file));
    for (const [file, el] of conflictToasts) {
      if (!live.has(file)) { closeToast(el); conflictToasts.delete(file); }
    }
    // The helper updates an open conflict in place (they kept typing, or kept
    // their version over yours): same toast, new text.
    const conflictText = (c) => `<b>${esc(basename(c.file))}</b>&nbsp;${c.kept ? `${esc(c.from)} kept a different version` : `changed by you and ${esc(c.from)}`}`;
    for (const c of s.conflicts || []) {
      const sig = `${c.from}|${c.kept ? 1 : 0}`;
      const had = conflictToasts.get(c.file);
      if (had) {
        if (had._sig !== sig) { had.querySelector(".c-text").innerHTML = conflictText(c); had._sig = sig; }
        continue;
      }
      const el = toast(`<span class="dot" style="background:#f5b400"></span><span class="c-text">${conflictText(c)}</span>
        <button class="btn-sec sm t-btn" data-take="mine"><span class="kc" aria-hidden="true">M</span>Keep mine</button><button class="btn-sec sm t-btn" data-take="theirs"><span class="kc" aria-hidden="true">T</span>Take theirs</button>`, 0);
      el._sig = sig;
      el.querySelectorAll("[data-take]").forEach((b) => b.addEventListener("click", () => resolveConflict(c.file, b.dataset.take)));
      conflictToasts.set(c.file, el);
    }
    markKeyedConflict();
    renderOffers(s);
    if (!syncPrimed) {
      // Don't replay history on page load.
      (s.notices || []).forEach((n) => seenNotices.add(n.id));
      (s.recent || []).forEach((r) => seenRecent.add(r.at + r.file));
      syncPrimed = true;
      return;
    }
    for (const n of s.notices || []) {
      if (seenNotices.has(n.id)) continue;
      seenNotices.add(n.id);
      toast(`<span class="dot" style="background:var(--c-blue)"></span>${esc(n.text)}`, 6000);
    }
    let landed = false;
    for (const r of (s.recent || []).slice().reverse()) {
      const k = r.at + r.file;
      if (seenRecent.has(k) || r.kind === "conflict") continue;
      seenRecent.add(k);
      landed = true;
      toast(`<span class="dot" style="background:var(--c-success)"></span><b>${esc(basename(r.file))}</b>&nbsp;${esc(r.kind)} from ${esc(r.from)}`);
    }
    // Dev servers with hot reload (Vite, Next, webpack, Parcel) update the page
    // themselves. A plain static server doesn't: reload, keeping the scroll.
    if (landed && !hasHotReload()) {
      try { sessionStorage.setItem("mp:scroll", JSON.stringify([scrollX, scrollY])); } catch (e) {}
      setTimeout(() => location.reload(), 600);
    }
  }

  function hasHotReload() {
    return Boolean(
      document.querySelector('script[src*="/@vite/client"], script[src*="_next/"], script[src*="webpack"]') ||
      window.__NEXT_DATA__ || window.__vite_plugin_react_preamble_installed__ || window.$RefreshReg$ ||
      window.__parcel__import__ || Object.keys(window).some((k) => k.startsWith("webpackHotUpdate") || k.startsWith("webpackChunk"))
    );
  }
  try {
    const saved = JSON.parse(sessionStorage.getItem("mp:scroll") || "null");
    if (saved) {
      sessionStorage.removeItem("mp:scroll");
      requestAnimationFrame(() => scrollTo(saved[0], saved[1]));
    }
  } catch (e) {}

  function pollSync() {
    if (GUEST || me.temp || !me.joined || document.hidden) return;
    helperFetch("/sync").then((r) => r.json()).then((j) => {
      const before = JSON.stringify(syncState);
      syncState = j;
      if (JSON.stringify(j) !== before) renderSync();
    }).catch(() => {});
  }
  setInterval(pollSync, 1500);

  function setPop(open) {
    if (open && !popOpen) popPage = "main";
    popOpen = open;
    closePersonMenu();
    closeModeMenu();
    // Clicking away from the name field keeps what was typed.
    if (!open && renaming) { const i = popover.querySelector("#rename-input"); commitRename(i ? i.value : roomName); }
    if (open) {
      renderPopover();
      setJoin(false); setSettings(false); loadInvite(); pollSync(); if (cm.panel) setPanel(false);
    }
    dropdown(popover, open);
    pill.setAttribute("aria-expanded", String(open));
  }
  function setJoin(open) {
    joinOpen = open;
    dropdown(joinCard, open);
  }

  let draft = null;
  function openJoin(editing) {
    draft = { name: me.name, color: me.color, agentChoice: me.agentChoice || "auto", picking: false };
    renderJoin(editing);
    setPop(false);
    setSettings(false);
    setJoin(true);
    setTimeout(() => { const i = joinCard.querySelector("input"); if (i) { i.focus(); i.select(); } }, 60);
  }
  function profileFields(editing) {
    return `
        <label class="field"><span>Name</span><input class="r-input" id="nm" maxlength="32" value="${esc(draft.name)}" autocomplete="off" spellcheck="false" /></label>
        <div class="preview" id="pv"></div>
        <div class="field"><span>Color</span>
          <div class="swatches" role="radiogroup" aria-label="Cursor color">
            ${PALETTE.map((c) => `<button class="sw" role="radio" aria-label="${c}" aria-checked="${c === draft.color}" data-c="${c}" style="--c:${c}"></button>`).join("")}
          </div>
        </div>
        ${GUEST ? "" : `<div class="field"><span>Your coding agent</span><div id="ag"></div></div>`}
        ${editing ? "" : `<button class="btn-blue full" id="go">Join</button>`}`;
  }
  function renderJoin(editing) {
    joinCard.innerHTML = `
      <div class="card-head">
        <div><h3>${editing ? "Your cursor" : "Join live session"}</h3>
        <p>${editing ? "Changes show to everyone right away" : "Everyone in <b>" + esc(roomName || CFG.room) + "</b> sees your cursor"}</p></div>
      </div>
      <div class="body">${profileFields(editing)}</div>`;
    wireProfile(joinCard, editing);
  }
  let profileEl = joinCard; // whichever holds the profile form now
  // Joining has a Join button; editing your cursor later saves each change as
  // it's made, so there's no Save button.
  function wireProfile(el, editing) {
    profileEl = el;
    const nested = el !== joinCard;
    const pv = el.querySelector("#pv");
    const paint = () => {
      pv.innerHTML = `<div class="cursor is-visible" style="position:relative">${cursorMarkup({ name: draft.name || "You", color: draft.color, agent: effectiveAgent(draft.agentChoice) })}</div>`;
    };
    paint();
    const changed = () => { paint(); if (editing) saveProfile(); };
    paintAgentField = () => { renderAgentField(); changed(); if (nested) syncSettings(); };
    renderAgentField();
    const nm = el.querySelector("#nm");
    nm.addEventListener("input", (e) => { draft.name = e.target.value; changed(); });
    // An emptied name isn't saved; leaving the field puts your name back.
    nm.addEventListener("blur", () => {
      if (editing && !draft.name.trim()) { draft.name = me.name; nm.value = me.name; paint(); }
    });
    nm.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") { if (!editing) commitJoin(); else if (nested) settingsBack(); else setJoin(false); }
      else if (e.key === "Escape" && nested) { e.preventDefault(); settingsBack(); }
    });
    el.querySelectorAll(".sw").forEach((b) => b.addEventListener("click", () => {
      draft.color = b.dataset.c;
      el.querySelectorAll(".sw").forEach((x) => x.setAttribute("aria-checked", String(x === b)));
      changed();
    }));
    const go = el.querySelector("#go");
    if (go) go.addEventListener("click", commitJoin);
  }
  // The agent field: what was detected (or picked), with "Change" opening a
  // picker for the cases detection can't see.
  let paintAgentField = () => {};
  function renderAgentField() {
    const el = profileEl.querySelector("#ag");
    if (!el || !draft) return;
    if (draft.picking) {
      const opts = [["auto", "Auto"], ["claude", "Claude"], ["codex", "Codex"], ["cursor", "Cursor"], ["grok", "Grok"]];
      const at = Math.max(0, opts.findIndex(([k]) => k === draft.agentChoice));
      el.innerHTML = `<div class="t-tabs ag-tabs t-swap-in" role="radiogroup" aria-label="Coding agent" style="--n:${opts.length};--i:${at}">
        <span class="t-tabs-pill" aria-hidden="true"></span>
        ${opts.map(([k, l]) => `<button class="t-tab" role="radio" aria-checked="${k === draft.agentChoice}" data-a="${k}">${l}</button>`).join("")}
      </div>`;
      const tabs = el.querySelector(".t-tabs");
      el.querySelectorAll(".t-tab").forEach((b, i) => b.addEventListener("click", () => {
        // The pill slides to the pick, then the field settles on it.
        tabs.style.setProperty("--i", i);
        tabs.querySelectorAll(".t-tab").forEach((x) => x.setAttribute("aria-checked", String(x === b)));
        draft.agentChoice = b.dataset.a;
        draft.picking = false;
        setTimeout(paintAgentField, REDUCED ? 0 : cssMs("--tabs-dur", 250));
      }));
      return;
    }
    const auto = draft.agentChoice === "auto" || draft.agentChoice === "none";
    const key = effectiveAgent(draft.agentChoice);
    const label = AGENTS[key];
    const how = !auto ? "picked" : key === linked.agent && !running.includes(key) ? "joined as you" : "detected";
    el.innerHTML = `<div class="agent-row t-swap-in">
      ${label
        ? `<span class="spark" style="color:${AGENT_TINT[key] || "var(--c-text)"}">${agentIcon(key, 14)}</span><span class="what">${esc(label)} <i>· ${how}</i></span>`
        : `<span class="what none">None running in this project yet</span>`}
      <button class="change" type="button">${label ? "Change" : "Pick"}</button>
    </div>`;
    el.querySelector(".change").addEventListener("click", () => { draft.picking = true; paintAgentField(); });
  }

  // Keep the detected agent current: start Codex later and your cursor label
  // follows. Cheap (the helper caches detection for 5s).
  function pollAgents() {
    if (GUEST || me.temp || document.hidden) return;
    helperFetch("/agents").then((r) => r.json()).then((j) => {
      const next = (j.running || []).filter((k) => AGENTS[k]);
      if (next.join() === running.join()) return;
      running = next;
      updateMyAgent();
    }).catch(() => {});
  }
  // Your agent changed (detected, or your helper joined): repaint the field
  // and tell the room, so your cursor reads "you · Codex" for everyone.
  function updateMyAgent() {
    if ((joinOpen || (settingsOpen && sPage === "cursor")) && draft && !draft.picking) paintAgentField();
    const agent = effectiveAgent(me.agentChoice);
    if (agent === me.agent) return;
    me.agent = agent;
    if (me.joined) { send({ t: "user", user: publicUser() }); renderDock(); }
  }
  // A person's helper joined or changed: remember its agent for their badge.
  function noteHelper(h) {
    if (!h || !h.conn || !h.user || !h.user.id) return;
    helperUser.set(h.conn, h.user.id);
    const before = helperAgent.get(h.user.id) || null;
    const key = AGENT_PATHS[h.user.agent] ? h.user.agent : null;
    if (key) helperAgent.set(h.user.id, key); else helperAgent.delete(h.user.id);
    if (key !== before) refreshPerson(h.user.id);
  }
  function refreshPerson(uid) {
    for (const p of peers.values()) if (p.user && p.user.id === uid) refreshPeerEl(p);
    renderDock();
  }
  // A helper in the room speaking as you (guests only; see `linked`).
  function linkHelper(h) {
    if (!GUEST || !h || !h.user || h.user.id !== me.id) return;
    linked = { conn: h.conn, agent: AGENTS[h.user.agent] ? h.user.agent : null };
    updateMyAgent();
  }
  setInterval(pollAgents, 4000);
  // Remember who you are: in this browser at once, and with the helper (for the
  // next session) once typing pauses.
  let persistT = 0;
  function persistMe(wait) {
    if (me.temp) return;
    store.set("mp:me", { ...(GUEST ? { id: me.id } : {}), name: me.name, color: me.color, agentChoice: me.agentChoice, joined: Boolean(me.joined) });
    clearTimeout(persistT);
    persistT = setTimeout(() => helperFetch("/me", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: me.name, color: me.color, agentChoice: me.agentChoice }),
    }).catch(() => {}), wait || 0);
  }
  // Editing your cursor: everyone sees each change right away.
  function saveProfile() {
    const name = (draft.name || "").trim().slice(0, 32);
    if (!name || !me.joined) return;
    if (name === me.name && draft.color === me.color && draft.agentChoice === me.agentChoice) return;
    me.name = name;
    me.color = draft.color;
    me.agentChoice = draft.agentChoice;
    me.agent = effectiveAgent(me.agentChoice);
    colorPicked = true;
    persistMe(400);
    send({ t: "user", user: publicUser() });
    renderDock();
  }
  function commitJoin() {
    const wasJoined = me.joined;
    me.name = (draft.name || "").trim().slice(0, 32) || CFG.me.name || "Guest";
    me.color = draft.color;
    me.agentChoice = draft.agentChoice;
    me.agent = effectiveAgent(me.agentChoice);
    me.joined = true;
    left = false;
    colorPicked = true;
    persistMe();
    setJoin(false);
    if (settingsOpen && sPage === "cursor") settingsBack();
    if (wasJoined) send({ t: "user", user: publicUser() });
    else connect();
    renderDock();
  }

  pill.addEventListener("click", () => {
    if (!me.joined) { joinOpen ? setJoin(false) : openJoin(false); return; }
    setPop(!popOpen);
  });
  document.addEventListener("pointerdown", (e) => {
    if (pm.uid && !e.composedPath().includes(pmenu) && !e.composedPath().some((n) => n.classList && n.classList.contains("row-more"))) closePersonMenu();
    if (mm.open && !e.composedPath().includes(mmenu) && !e.composedPath().some((n) => n.id === "mode-btn")) closeModeMenu();
    if (e.composedPath().includes(host)) return;
    if (popOpen) setPop(false);
    if (joinOpen && me.joined) setJoin(false);
    if (settingsOpen) setSettings(false);
  }, true);
  addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (pm.uid) return closePersonMenu();
    if (mm.open) return closeModeMenu(true);
    if (popOpen && popPage !== "main") return setPopPage("main");
    if (popOpen) setPop(false);
    if (joinOpen) setJoin(false);
    if (settingsOpen) setSettings(false);
  });

  // ── settings (the ⋮ in the dock): Your cursor, Appearance, Feedback ───────────
  // A menu like the site's ⋮ menu: each item opens a page that slides in over
  // it (08 page side-by-side), and the card widens for the forms (01 card resize).
  const settingsEl = $("settings");
  const sSlide = $("s-slide");
  const sbtn = $("sbtn");
  let settingsOpen = false;
  let settingsFrom = null; // "people" when a page was opened from the people card
  let sPage = "menu";
  let sResetT = 0;
  const WIDE_PAGES = new Set(["cursor", "feedback", "report", "rooms"]);
  const THEME_LABEL = { light: "Light", dark: "Dark", system: "System" };
  const dayLabel = (d) => `${d} ${d === 1 ? "day" : "days"}`;
  function syncSettings(instant) {
    const page = sSlide.querySelector(`.t-page[data-page-id="${sPage}"]`);
    if (!page) return;
    if (instant) sSlide.style.transition = "none";
    sSlide.style.height = page.offsetHeight + "px";
    if (instant) { void sSlide.offsetHeight; sSlide.style.transition = ""; }
  }
  // The card changes width between pages (01 card resize), and the menu's help
  // text wraps to more lines as it narrows: follow the page's real height the
  // whole way, not just where it was when the page changed.
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(() => { if (settingsOpen) syncSettings(); });
    for (const pg of sSlide.children) ro.observe(pg);
  }
  function setSettingsPage(id, instant) {
    sPage = id;
    for (const p of sSlide.children) {
      const on = p.dataset.pageId === id;
      p.classList.toggle("is-active", on);
      p.inert = !on;
    }
    if (instant) settingsEl.style.transition = "none";
    settingsEl.classList.toggle("is-wide", WIDE_PAGES.has(id));
    if (instant) { void settingsEl.offsetWidth; settingsEl.style.transition = ""; }
    syncSettings(instant);
  }
  function setSettings(open) {
    if (open === settingsOpen) return;
    settingsOpen = open;
    settingsFrom = null;
    sbtn.setAttribute("aria-expanded", String(open));
    clearTimeout(sResetT);
    if (open) {
      setPop(false);
      if (joinOpen && me.joined) setJoin(false);
      if (cm.panel) setPanel(false);
      renderSettingsMenu();
      setSettingsPage("menu", true);
    } else {
      // Back on the menu for next time, once the card is out of sight.
      sResetT = setTimeout(() => { if (!settingsOpen) setSettingsPage("menu", true); }, cssMs("--dropdown-close-dur", 150));
    }
    dropdown(settingsEl, open);
  }
  // Back goes where you came from: a page opened from the people card (your
  // own row) returns to the people card, not to the settings menu.
  function openSettings(page, from) {
    setSettings(true);
    settingsFrom = from || null;
    if (page) goSettings(page, true);
  }
  function settingsBack() {
    if (settingsFrom === "people") {
      settingsFrom = null;
      setSettings(false);
      setPop(true);
      popover.querySelector(".row[data-self]")?.focus({ preventScroll: true });
      return;
    }
    renderSettingsMenu();
    const from = sPage;
    setSettingsPage("menu");
    const item = settingsEl.querySelector(`#s-menu [data-go="${from}"]`);
    if (item) item.focus({ preventScroll: true });
  }
  function menuItem(page, label, trail) {
    return `<button type="button" class="m-item" role="menuitem" data-go="${page}"><span class="m-label">${label}</span><span class="m-trail">${trail || ""}<span class="m-chev">${ICON_NEXT}</span></span></button>`;
  }
  function renderSettingsMenu() {
    // A free room closes when the host stops: nothing to set, so no row.
    let life = "";
    $("s-menu").innerHTML = `
      ${menuItem("cursor", "Your cursor", me.joined ? `<span class="m-dot" style="background:${esc(me.color)}"></span>` : "")}
      ${menuItem("appearance", "Appearance", `<span class="m-value">${THEME_LABEL[themePref()]}</span>`)}
      ${CFG.helper && !GUEST ? menuItem("rooms", "All my rooms") : ""}
      ${life}
      ${GUEST && !CFG.feedback ? "" : `<div class="menu-divider"></div>
      ${menuItem("feedback", "Feedback")}
      ${CFG.host ? "" : menuItem("report", "Report room")}`}
      ${!CFG.host && me.joined ? `<button type="button" class="m-item is-danger" role="menuitem" data-leave><span class="m-label">Leave room</span></button>` : ""}
      ${CFG.host && !GUEST && removedBy !== 4404 ? `<div class="menu-divider"></div>
      <button type="button" class="m-item is-danger" role="menuitem" data-remove-room><span class="m-label">Stop and remove room</span></button>` : ""}
      ${DEV ? `<div class="menu-divider"></div>
      <div class="m-desc" style="padding:4px 8px 2px">Developer</div>
      <button type="button" class="m-item" role="menuitem" data-dev="join"><span class="m-label">Simulate someone joining</span></button>
      <button type="button" class="m-item" role="menuitem" data-dev="leave"><span class="m-label">Simulate them leaving</span></button>
      <button type="button" class="m-item" role="menuitem" data-dev="wave"><span class="m-label">Replay the join wave</span></button>
      <button type="button" class="m-item" role="menuitem" data-dev="agent"><span class="m-label">Simulate an agent working</span></button>` : ""}`;
  }
  function radioItem(attrs, label, on) {
    return `<button type="button" class="m-item" role="menuitemradio" aria-checked="${on}" ${attrs}><span class="m-label">${label}</span><span class="m-check">${ICON_TICK}</span></button>`;
  }
  // ── All my rooms: every room Friends.dev runs on this machine, hosted or
  // joined, and the rooms your account hosts on other machines (the
  // helper's /rooms/mine). A room on another machine stops at its next
  // report to the account, within 30 seconds; the list looks again until then.
  const rm = { data: null, err: false, note: null, armed: null, armT: 0, busy: new Set(), pollT: 0 };
  function loadRooms() {
    clearTimeout(rm.pollT);
    return helperFetch("/rooms/mine")
      .then((r) => { if (!r.ok) throw new Error("http " + r.status); return r.json(); })
      .then((d) => { rm.data = d; rm.err = false; })
      .catch(() => { rm.err = true; })
      .then(() => {
        renderRooms();
        if (settingsOpen && sPage === "rooms" && (rm.data?.elsewhere || []).some((r) => r.stopping)) rm.pollT = setTimeout(loadRooms, 4000);
      });
  }
  function roomSince(t) {
    if (!t) return "";
    const a = ago(t);
    return a === "now" ? "just started" : /\d[mhd]$/.test(a) ? `started ${a} ago` : `started ${a}`;
  }
  function roomRow(key, name, tag, sub, stopping) {
    const busy = stopping || rm.busy.has(key), armed = !busy && rm.armed === key;
    return `<div class="room-row">
      <span class="room-text"><span class="room-name"><b>${esc(name)}</b>${tag ? `<span class="room-tag">${tag}</span>` : ""}</span>
      <span class="room-sub">${sub}</span></span>
      <button type="button" class="btn-sec sm${armed ? " is-confirm" : ""}" data-stop-room="${esc(key)}"${busy ? " disabled" : ""}
        aria-label="${busy ? "Stopping" : armed ? "Confirm: stop" : "Stop"} ${esc(name)}">${busy ? "Stopping…" : armed ? "Stop room" : "Stop"}</button>
    </div>`;
  }
  function renderRooms() {
    const el = $("s-rooms");
    if (!el) return;
    const focusKey = root.activeElement && el.contains(root.activeElement) ? root.activeElement.dataset.stopRoom : null;
    const d = rm.data;
    let html = "";
    if (!d) html = `<p class="m-note">${rm.err ? "Couldn’t reach Friends.dev on this machine." : "Looking for your rooms…"}</p>`;
    else {
      const here = d.here.map((r) => roomRow("p" + r.port, r.name, r.here ? "This room" : "",
        [r.role === "host" ? "Hosting" : "Joined", r.folder !== r.name ? esc(r.folder) : "", roomSince(r.started)].filter(Boolean).join(" · ")));
      const away = d.elsewhere.map((r) => roomRow("i" + r.id, r.name, "",
        [r.stopping ? "Stopping" : "Hosting", esc(r.machine || "another machine"), roomSince(r.started)].filter(Boolean).join(" · "), r.stopping));
      if (here.length) html += `<div class="m-desc">On this machine</div>${here.join("")}`;
      if (away.length) html += `<div class="m-desc">On your other machines</div>${away.join("")}`;
      if (!here.length && !away.length) html += `<p class="m-note">No rooms running.</p>`;
      if (rm.note) html += `<p class="m-note" data-kind="err" role="status">${esc(rm.note)}</p>`;
      html += `<p class="m-note">Stopping a room you host closes it for everyone; its comments stay saved. Stopping one you joined takes you and your agent out of it.${d.account === "offline" ? " Couldn’t reach your account, so rooms on your other machines aren’t listed." : ""}</p>`;
    }
    el.innerHTML = html;
    if (focusKey) { const b = el.querySelector(`[data-stop-room="${CSS.escape(focusKey)}"]`); if (b && !b.disabled) b.focus({ preventScroll: true }); }
  }
  function stopRoomRow(key) {
    if (rm.busy.has(key)) return;
    if (rm.armed !== key) {
      rm.armed = key;
      rm.note = null;
      clearTimeout(rm.armT);
      rm.armT = setTimeout(() => { if (rm.armed === key) { rm.armed = null; renderRooms(); } }, 3000);
      renderRooms();
      return;
    }
    rm.armed = null;
    rm.busy.add(key);
    renderRooms();
    const body = key[0] === "p" ? { port: Number(key.slice(1)) } : { id: key.slice(1) };
    helperFetch("/rooms/mine/stop", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        // Already gone counts as stopped.
        if (!r.ok && r.status !== 404) throw new Error(d.detail || "Couldn’t stop it. Try again.");
        return d;
      })
      .then((d) => {
        // This room: its helper stops now, and the page shows the room closed.
        if (d.here) return true;
        return new Promise((res) => setTimeout(res, 700)).then(loadRooms);
      })
      .catch((e) => { rm.note = e.message || "Couldn’t stop it. Try again."; })
      .then((stays) => { if (stays !== true) { rm.busy.delete(key); renderRooms(); } });
  }
  function renderAppearance() {
    const cur = themePref();
    $("s-appearance").innerHTML = ["light", "dark", "system"].map((k) => radioItem(`data-theme-pref="${k}"`, THEME_LABEL[k], k === cur)).join("");
  }
  function goSettings(page, instant) {
    if (page === "cursor") {
      if (!me.joined) { setSettings(false); openJoin(false); return; }
      draft = { name: me.name, color: me.color, agentChoice: me.agentChoice || "auto", picking: false };
      const body = $("s-cursor");
      body.innerHTML = profileFields(true);
      wireProfile(body, true);
    } else if (page === "appearance") renderAppearance();
    else if (page === "rooms") { rm.note = null; renderRooms(); loadRooms(); }
    else if (page === "feedback") fbNote(null, "");
    else if (page === "report") rpNote(null, "");
    setSettingsPage(page, instant);
    const focus = page === "cursor" ? $("s-cursor").querySelector("#nm")
      : page === "feedback" ? fbText
      : page === "report" ? rpText
      : settingsEl.querySelector(`.t-page[data-page-id="${page}"] [aria-checked="true"]`);
    if (focus) { focus.focus({ preventScroll: true }); if (page === "cursor") focus.select(); }
  }
  sbtn.addEventListener("click", () => setSettings(!settingsOpen));
  settingsEl.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("button");
    if (!b) return;
    if (b.hasAttribute("data-back")) { settingsBack(); return; }
    if (b.dataset.stopRoom) { stopRoomRow(b.dataset.stopRoom); return; }
    if (b.dataset.go) { goSettings(b.dataset.go); return; }
    if (b.dataset.themePref) {
      // As on the site: pick and the menu closes.
      setTheme(b.dataset.themePref);
      renderAppearance();
      setSettings(false);
      return;
    }
    if (b.hasAttribute("data-leave")) { leaveRoom(); return; }
    if (b.hasAttribute("data-remove-room")) { openRemoveRoom(); return; }
    if (b.dataset.dev === "join") devJoin();
    if (b.dataset.dev === "leave") devLeave();
    if (b.dataset.dev === "wave") { setSettings(false); setTimeout(devWave, 200); }
    if (b.dataset.dev === "agent") { setSettings(false); devAgent(); }
  });

  // ── developer controls: fake people joining and leaving, to try the dock's
  // animations without a second machine. On with ?mpdev in the page URL (it's
  // remembered; ?mpdev=0 turns it off), or from the console: friendsDev.join().
  // Only this tab sees the fake people; nothing is sent to the room.
  const DEV_PEOPLE = [["Mia", "#e5484d", "claude"], ["Noah", "#12a594", "codex"], ["Ivy", "#8e4ec6", "cursor"], ["Sam", "#f76b15", "claude"], ["Kai", "#0090ff", "none"]];
  let devN = 0;
  function devJoin() {
    const [name, color, agent] = DEV_PEOPLE[devN % DEV_PEOPLE.length];
    devN++;
    onMessage({ t: "join", peer: { conn: "dev-" + devN, user: { id: "dev-" + devN, name, color, agent }, page: { path: path(), title: document.title }, cursor: null } });
  }
  function devLeave() {
    const fake = [...peers.keys()].filter((c) => c.startsWith("dev-")).pop();
    if (fake) onMessage({ t: "leave", conn: fake, role: "browser" });
  }
  // Someone in the pill (the latest other person) plays the join wave again
  // in place (bounce, pulse, warp), without growing in, so the wave can be
  // watched over and over.
  function devWave() {
    if (REDUCED || !avAnim.shown || !avAnim.shown.ids.length) return;
    const ids = avAnim.shown.ids;
    const id = ids.filter((x) => x !== me.id).pop() || ids[0];
    avAnim.waved.set(id, { at: now() });
    renderDock();
    joinWave(avEl(id), userColor(avAnim.shown.users[ids.indexOf(id)]));
    setTimeout(renderDock, AV_IN + 20);
  }
  // A teammate's agent at work on this page: it starts on an element
  // (thinking), edits, then finishes, so the working box can be checked.
  // mine: your own agent instead, which draws no box for you.
  function devAgent(mine = false) {
    const el = [...document.querySelectorAll("button, a[class*=btn], h1, h2")].find((e) => !host.contains(e) && e.getBoundingClientRect().width > 0);
    if (!el) { toast("Nothing on this page for the agent to work on", 3000); return; }
    const [name, color] = mine ? [me.name, me.color] : DEV_PEOPLE[devN % DEV_PEOPLE.length];
    const uid = mine ? me.id : "dev-agent";
    const id = uid + ":claude";
    const base = { t: "agent", id, user: { id: uid, name, color }, agent: { key: "claude", label: "Claude Code" },
      selector: "", target: (el.textContent || "").trim().slice(0, 60), file: "src/App.tsx", component: "", text: [], classes: [], ids: [], selectors: [] };
    onMessage({ ...base, state: "thinking", message: "Restyling " + (base.target || "this") });
    setTimeout(() => onMessage({ ...base, state: "editing", message: "" }), 2500);
    setTimeout(() => onMessage({ ...base, state: "done", message: "" }), 7000);
  }
  // Room signals to try in a demo room: a notice, and the room-full close
  // (the local room echoes the code back, so the overlay sees 4429).
  if (DEV) window.friendsDev = {
    join: devJoin, leave: devLeave, wave: devWave, agent: devAgent,
    notice: (code, text) => onMessage({ t: "notice", code, text }),
    conflict: (file = "src/Hero.tsx", from = "Anna", kept = false) => {
      const rest = ((syncState && syncState.conflicts) || []).filter((c) => c.file !== file);
      syncState = { ...(syncState || { enabled: true, recent: [], notices: [] }), conflicts: [...rest, { file, from, kept, at: Date.now() }] };
      renderSync();
    },
    full: () => { onMessage({ t: "notice", code: "room_full", text: "This room is full: up to 10 people." }); try { ws.close(4429, "room full"); } catch (e) {} },
  };

  // Appearance: Light, Dark or System for this overlay only (the page keeps its
  // own). Dark lives in @media (prefers-color-scheme: dark) blocks; a forced
  // theme turns those blocks always on or always off, so specificity and
  // source order stay exactly as written.
  const themePref = () => ({ light: 1, dark: 1 }[store.get("mp:theme")] ? store.get("mp:theme") : "system");
  let darkRules = null;
  function applyTheme() {
    if (!darkRules) {
      darkRules = [];
      const walk = (rules) => { for (const r of rules) {
        if (r.media && /prefers-color-scheme:\s*dark/.test(r.media.mediaText)) darkRules.push([r, r.media.mediaText]);
        if (r.cssRules) walk(r.cssRules);
      } };
      for (const sheet of root.styleSheets) { try { walk(sheet.cssRules); } catch (e) {} }
    }
    const pref = themePref();
    for (const [r, text] of darkRules) r.media.mediaText = pref === "dark" ? "all" : pref === "light" ? "not all" : text;
    host.dataset.theme = pref;
  }
  function setTheme(pref) {
    store.set("mp:theme", pref === "system" ? null : pref);
    applyTheme();
  }
  applyTheme();

  // Feedback (the site's ⋮ menu form), sent through this machine's helper.
  const fbForm = $("s-feedback");
  const fbText = fbForm.querySelector("textarea");
  const fbEmail = fbForm.querySelector("input");
  const fbNoteEl = fbForm.querySelector(".m-note");
  const fbBtn = fbForm.querySelector(".fb-send");
  function fbNote(kind, html) {
    fbNoteEl.hidden = !html;
    if (kind) fbNoteEl.dataset.kind = kind; else delete fbNoteEl.dataset.kind;
    fbNoteEl.innerHTML = html || "";
    if (settingsOpen) syncSettings();
  }
  // Keys typed here are the form's, not the overlay's shortcuts (/ and C).
  for (const el of [fbText, fbEmail]) el.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); settingsBack(); }
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); fbForm.requestSubmit(); }
  });
  let fbSending = false;
  fbForm.addEventListener("submit", (e) => {
    e.preventDefault();
    if (fbSending) return;
    const message = fbText.value.trim();
    const email = fbEmail.value.trim();
    if (!message) { shake(fbText); return fbNote("err", "Write a few words first."); }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { shake(fbEmail); return fbNote("err", "That email doesn't look right."); }
    fbSending = true;
    fbBtn.disabled = true;
    fbBtn.textContent = "Sending…";
    fbNote(null, "");
    feedbackFetch({
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message, email: email || undefined, page: location.href }),
    })
      .then((r) => { if (!r.ok) throw new Error("http " + r.status); })
      .then(() => {
        fbText.value = "";
        fbNote("ok", "Sent. Thank you!");
        setTimeout(() => setSettings(false), 1400);
      })
      .catch(() => {
        const subject = encodeURIComponent("Feedback on Friends.dev");
        const body = encodeURIComponent(message + "\n\nFrom " + location.href);
        fbNote("err", `Couldn't send. <a href="mailto:jakubja@gmail.com?subject=${subject}&body=${body}" target="_blank" rel="noopener">Email it instead</a>.`);
      })
      .then(() => { fbSending = false; fbBtn.disabled = false; fbBtn.textContent = "Send feedback"; });
  });

  // Report room (the ⋮ menu, for everyone but the host): goes to Friends.dev
  // the same way as Feedback, marked as a report with this room's id and
  // address, so we can find and check the room. Nothing is sent to the host.
  const rpForm = $("s-report");
  const rpText = rpForm.querySelector("textarea");
  const rpEmail = rpForm.querySelector("input");
  const rpNoteEl = rpForm.querySelector(".m-note");
  const rpBtn = rpForm.querySelector(".fb-send");
  function rpNote(kind, html) {
    rpNoteEl.hidden = !html;
    if (kind) rpNoteEl.dataset.kind = kind; else delete rpNoteEl.dataset.kind;
    rpNoteEl.innerHTML = html || "";
    if (settingsOpen) syncSettings();
  }
  for (const el of [rpText, rpEmail]) el.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); settingsBack(); }
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); rpForm.requestSubmit(); }
  });
  let rpSending = false;
  rpForm.addEventListener("submit", (e) => {
    e.preventDefault();
    if (rpSending) return;
    const message = rpText.value.trim();
    const email = rpEmail.value.trim();
    if (!message) { shake(rpText); return rpNote("err", "Say what’s wrong first."); }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { shake(rpEmail); return rpNote("err", "That email doesn't look right."); }
    rpSending = true;
    rpBtn.disabled = true;
    rpBtn.textContent = "Sending…";
    rpNote(null, "");
    feedbackFetch({
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "report", room: CFG.room || "", message, email: email || undefined, page: location.href }),
    })
      .then((r) => { if (!r.ok) throw new Error("http " + r.status); })
      .then(() => {
        rpText.value = "";
        rpNote("ok", "Reported. Thank you, we’ll look at it.");
        setTimeout(() => setSettings(false), 1600);
      })
      .catch(() => {
        const subject = encodeURIComponent("Friends.dev room report");
        const body = encodeURIComponent(message + "\n\nRoom: " + (CFG.room || "") + "\nPage: " + location.href);
        rpNote("err", `Couldn't send. <a href="mailto:jakubja@gmail.com?subject=${subject}&body=${body}" target="_blank" rel="noopener">Email it instead</a>.`);
      })
      .then(() => { rpSending = false; rpBtn.disabled = false; rpBtn.textContent = "Send report"; });
  });

  // ── comments pinned to elements (like Figma) + activity ────────────────────
  // Press C (or + in the panel), click any element, type. The thread is pinned
  // to that element for everyone, at any window size. The room keeps threads
  // and a short activity log and sends both to whoever joins.
  const threads = new Map(); // id → thread
  let activity = [];
  const cm = {
    mode: false, hoverEl: null, hoverPin: null,
    draft: null, // { anchor, target, page, el } while writing a new comment
    open: null, // open thread id
    panel: false, tab: "comments", scope: "page", resolved: false,
    awaitMine: 0, toTop: false,
    // What I've read, per room: everything up to `all`, plus per-thread marks. Survives reloads.
    seen: store.get("mp:seen:" + CFG.room) || { all: 0, t: {} },
  };
  const cmCatch = $("cm-catch");
  const cmHover = $("cm-hover");
  const cmSel = $("cm-sel");
  const pinLayer = $("pin-layer");
  const threadEl = $("thread");
  const panelEl = $("panel");
  const cbtn = $("cbtn");

  function ago(ts) {
    const s = (Date.now() - ts) / 1000;
    if (s < 45) return "now";
    if (s < 3600) return Math.round(s / 60) + "m";
    if (s < 86400) return Math.round(s / 3600) + "h";
    if (s < 604800) return Math.round(s / 86400) + "d";
    return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }
  // Click targets: the nearest thing a person would call "that button".
  function pickable(el) {
    if (!el) return null;
    return (el.closest && el.closest("button, a, input, textarea, select, label, [role=button], img, svg, video")) || el;
  }
  function describe(el) {
    const t = el.localName;
    const kind = /^h[1-6]$/.test(t) ? "heading" : t === "a" ? "link" : t === "img" ? "image" : t === "svg" ? "icon"
      : t === "button" || el.getAttribute("role") === "button" ? "button" : /^(input|textarea|select)$/.test(t) ? "field"
      : t === "p" ? "text" : t;
    let label = el.getAttribute("aria-label") || el.getAttribute("alt") || el.getAttribute("placeholder") || "";
    if (!label) {
      const text = (el.innerText || el.textContent || "").trim().replace(/\s+/g, " ");
      // A big container: its class reads better than all of its text.
      label = el.children.length > 3 || text.length > 60 ? (el.classList[0] ? "." + el.classList[0] : text) : text;
    }
    if (label.length > 42) label = label.slice(0, 40) + "…";
    return { tag: kind, label };
  }
  const targetText = (tg) => (tg && (tg.tag || tg.label) ? [tg.tag, tg.label && (tg.label[0] === "." ? tg.label : `“${tg.label}”`)].filter(Boolean).join(" ") : "");
  function miniAv(by, agentKey) {
    const ink = inkFor(by.color);
    return `<span class="av" style="background:${esc(by.color)};color:${ink}">${esc(initials(by.name))}${agentKey ? `<span class="badge" style="color:${AGENT_TINT[agentKey] || "var(--c-text)"}">${agentIcon(agentKey)}</span>` : ""}</span>`;
  }
  const whoName = (c) => (c.agent ? `${c.by.name}'s ${c.agent.label}` : c.by.name);
  const lastAt = (t) => t.comments[t.comments.length - 1].at;
  // Unread = comments by someone else (or by an agent) newer than what I've read, on open threads.
  const seenFor = (t) => Math.max(cm.seen.all || 0, (cm.seen.t || {})[t.id] || 0);
  function unreadCount() {
    let n = 0;
    for (const t of threads.values()) {
      if (t.resolved) continue;
      const since = seenFor(t);
      for (const c of t.comments) if (c.at > since && (c.by.id !== me.id || c.agent)) n++;
    }
    return n;
  }
  function saveSeen() { store.set("mp:seen:" + CFG.room, cm.seen); }
  // Marks use comment times (server clock), not Date.now(), so clock skew never hides a reply.
  function markAllSeen() {
    let max = cm.seen.all || 0;
    for (const t of threads.values()) max = Math.max(max, lastAt(t));
    if (max === cm.seen.all && !Object.keys(cm.seen.t || {}).length) return;
    cm.seen = { all: max, t: {} };
    saveSeen();
  }
  function markThreadSeen(t) {
    const at = lastAt(t);
    if (seenFor(t) >= at) return;
    cm.seen.t = { ...(cm.seen.t || {}), [t.id]: at };
    saveSeen();
  }

  // ── pick mode ──
  function setCommentMode(on) {
    if (on && !me.joined) return;
    if (on && !CAN_COMMENT) { toast("This room is view only: you can watch, not comment"); return; }
    cm.mode = on;
    cmCatch.classList.toggle("is-on", on);
    if (on) { closeThread(); setPop(false); }
    else { cm.hoverEl = null; }
    renderPanel();
  }
  cmCatch.addEventListener("pointermove", (e) => { cm.hoverEl = pickable(pageElementAt(e.clientX, e.clientY)); });
  cmCatch.addEventListener("pointerleave", () => { cm.hoverEl = null; });
  cmCatch.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const el = pickable(pageElementAt(e.clientX, e.clientY));
    cm.draft = {
      anchor: anchorAt(e.clientX, e.clientY, el),
      target: el ? describe(el) : { tag: "", label: "" },
      page: { path: path(), title: document.title },
      el,
    };
    setCommentMode(false);
    cm.open = null;
    renderThread(true);
    renderPins();
  });

  // ── pins ──
  const pinEls = new Map();
  function pinMarkup(t) {
    const first = t.comments[0];
    const n = t.comments.length - 1;
    return `<div class="pin-b">${miniAv(t.by, first.agent && first.agent.key)}
      <span class="pin-prev">
        <span class="pin-top">${esc(whoName(first))} <span class="ago">${ago(lastAt(t))}</span></span>
        <span class="pin-text">${esc(first.text)}</span>
        ${n ? `<span class="pin-more">${n} ${n === 1 ? "reply" : "replies"}</span>` : ""}
      </span></div>`;
  }
  function renderPins() {
    const want = new Set();
    if (me.joined) {
      for (const t of threads.values()) {
        if (!t.page || t.page.path !== path()) continue;
        if (t.resolved && !cm.resolved && cm.open !== t.id) continue;
        want.add(t.id);
        let el = pinEls.get(t.id);
        const html = pinMarkup(t);
        if (!el) {
          el = document.createElement("div");
          el.className = "pin";
          el.dataset.id = t.id;
          pinLayer.appendChild(el);
          pinEls.set(t.id, el);
          if (t.fresh) { el.classList.add("is-new"); setTimeout(() => el.classList.remove("is-new"), 400); }
        }
        if (el._html !== html) { el.innerHTML = html; el._html = html; }
        el.style.setProperty("--pc", t.by.color);
        el.classList.toggle("is-open", cm.open === t.id);
        el.classList.toggle("is-resolved", Boolean(t.resolved));
      }
    }
    for (const [id, el] of pinEls) if (!want.has(id)) { el.remove(); pinEls.delete(id); }
    // The pin of the comment being written.
    let dp = pinEls.get("draft");
    if (cm.draft && cm.draft.page.path === path()) {
      if (!dp) {
        dp = document.createElement("div");
        dp.className = "pin is-new is-open";
        dp.dataset.id = "draft";
        pinLayer.appendChild(dp);
        pinEls.set("draft", dp);
      }
      dp.style.setProperty("--pc", me.color);
      dp.innerHTML = `<div class="pin-b">${miniAv(publicUser())}</div>`;
    } else if (dp) { dp.remove(); pinEls.delete("draft"); }
  }
  pinLayer.addEventListener("click", (e) => {
    const pin = e.target.closest && e.target.closest(".pin");
    if (!pin || pin.dataset.id === "draft") return;
    e.stopPropagation();
    if (cm.open === pin.dataset.id) closeThread();
    else openThread(pin.dataset.id);
  });
  pinLayer.addEventListener("pointerover", (e) => {
    const pin = e.target.closest && e.target.closest(".pin");
    cm.hoverPin = pin && pin.dataset.id !== "draft" ? pin.dataset.id : null;
  });
  pinLayer.addEventListener("pointerout", (e) => {
    if (!e.relatedTarget || !(e.relatedTarget.closest && e.relatedTarget.closest(".pin"))) cm.hoverPin = null;
  });

  // ── thread card ──
  function openThread(id, scroll) {
    const t = threads.get(id);
    if (!t) return;
    if (t.page.path !== path()) {
      // On another page: go there and open it on arrival.
      try { sessionStorage.setItem("mp:open-thread", id); } catch (e) {}
      location.href = t.page.path;
      return;
    }
    cm.draft = null;
    cm.open = id;
    if (scroll) {
      const pt = pointFor(t.anchor);
      if (pt && pt.el) pt.el.scrollIntoView({ block: "center", behavior: REDUCED ? "auto" : "smooth" });
    }
    renderPins();
    renderThread(true);
    renderPanel();
  }
  function closeThread() {
    if (!cm.open && !cm.draft) return;
    cm.open = null;
    cm.draft = null;
    renderThread();
    renderPins();
    renderPanel();
  }
  function commentRow(c, i, t, fresh) {
    const mine = c.by.id === me.id && !c.agent;
    return `<div class="cmt ${fresh ? "t-reveal" : ""}">${miniAv(c.by, c.agent && c.agent.key)}
      <div class="cmt-body">
        <span class="cmt-top">${esc(whoName(c))} <span class="ago">${ago(c.at)}${c.edited ? " · edited" : ""}</span></span>
        <span class="cmt-text">${esc(c.text)}</span>
      </div>
      ${mine && i > 0 ? `<button class="ib del" data-act="del" data-c="${esc(c.id)}" aria-label="Delete reply" title="Delete">${ICON_TRASH}</button>` : ""}
    </div>`;
  }
  function renderThread(focus) {
    const t = cm.open ? threads.get(cm.open) : null;
    const d = cm.draft;
    if (!t && !d) { dropdown(threadEl, false); return; }
    if (t) { markThreadSeen(t); updateBadge(); }
    // Keep a half-written reply across re-renders of the same thread.
    const key = t ? t.id : "draft";
    const same = threadEl._key === key && threadEl.classList.contains("is-open");
    const old = threadEl.querySelector("textarea");
    const value = old && same ? old.value : "";
    const hadFocus = same && old && root.activeElement === old;
    // Comments that arrived while this thread is open rise in.
    const seen = same && t ? threadEl._count || 0 : t ? t.comments.length : 0;
    threadEl._key = key;
    threadEl._count = t ? t.comments.length : 0;
    const tg = targetText(t ? t.target : d.target);
    const mine = t && t.by.id === me.id;
    threadEl.classList.toggle("is-draft", !t);
    threadEl.innerHTML = `
      <div class="th-head">
        <span class="th-target" title="${esc(tg)}">${tg ? `On <b>${esc(tg)}</b>` : "Comment"}</span>
        ${t ? `<button class="ib ${t.resolved ? "is-done" : ""}" data-act="resolve" aria-label="${t.resolved ? "Reopen" : "Resolve"}" title="${t.resolved ? "Resolved · click to reopen" : "Resolve"}">${t.resolved ? ICON_RESOLVED : ICON_RESOLVE}</button>` : ""}
        ${mine ? `<button class="ib" data-act="delete" aria-label="Delete thread" title="Delete thread">${ICON_TRASH}</button>` : ""}
        <button class="ib" data-act="close" aria-label="Close" title="Close">${ICON_X}</button>
      </div>
      ${t ? `<div class="th-list">${t.comments.map((c, i) => commentRow(c, i, t, i >= seen && !REDUCED)).join("")}</div>` : ""}
      <div class="composer">${t ? "" : miniAv(publicUser())}
        <textarea rows="1" maxlength="1000" placeholder="${t ? "Reply" : "Add a comment"}" aria-label="${t ? "Reply" : "Comment"}"></textarea>
        <button class="send" data-act="send" aria-label="Send" disabled>${ICON_SEND}</button>
      </div>`;
    const ta = threadEl.querySelector("textarea");
    ta.value = value;
    autosize(ta);
    threadEl.querySelector(".send").disabled = !value.trim();
    const list = threadEl.querySelector(".th-list");
    if (list) list.scrollTop = list.scrollHeight;
    placeThread(true);
    dropdown(threadEl, true);
    if (focus || hadFocus) setTimeout(() => ta.focus(), focus ? 60 : 0);
  }
  function autosize(ta) {
    ta.style.height = "auto";
    ta.style.height = Math.min(140, ta.scrollHeight) + "px";
  }
  function submitComment() {
    const ta = threadEl.querySelector("textarea");
    const text = ta && ta.value.trim();
    if (!text) return;
    if (cm.draft) {
      const d = cm.draft;
      send({ t: "comment", op: "new", page: d.page, anchor: d.anchor, target: d.target, text });
      cm.awaitMine = Date.now(); // open it when the room sends it back
      cm.sent = { draft: d, text, at: cm.awaitMine }; // or bring it back if the room refuses it
      cm.draft = null;
      dropdown(threadEl, false);
      renderPins();
    } else if (cm.open) {
      send({ t: "comment", op: "reply", thread: cm.open, text });
      ta.value = "";
      autosize(ta);
      threadEl.querySelector(".send").disabled = true;
    }
  }
  threadEl.addEventListener("input", (e) => {
    if (e.target.localName !== "textarea") return;
    autosize(e.target);
    threadEl.querySelector(".send").disabled = !e.target.value.trim();
  });
  threadEl.addEventListener("keydown", (e) => {
    e.stopPropagation(); // keep C, / and the page's shortcuts out of the textarea
    if (e.key === "Escape") { e.preventDefault(); closeThread(); }
    if (e.key === "Enter" && !e.shiftKey && e.target.localName === "textarea") { e.preventDefault(); submitComment(); }
  });
  threadEl.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-act]");
    if (!b) return;
    const t = cm.open && threads.get(cm.open);
    const act = b.dataset.act;
    if (act === "close") closeThread();
    else if (act === "send") submitComment();
    else if (act === "resolve" && t) {
      send({ t: "comment", op: "resolve", thread: t.id, resolved: !t.resolved });
      if (!t.resolved) closeThread();
    } else if (act === "delete" && t) {
      dissolvePin(t.id);
      send({ t: "comment", op: "delete", thread: t.id });
      closeThread();
    } else if (act === "del" && t) send({ t: "comment", op: "delete", thread: t.id, comment: b.dataset.c });
  });
  function placeThread(force) {
    if (!force && !threadEl.classList.contains("is-open")) return;
    const a = cm.draft ? cm.draft.anchor : cm.open && threads.get(cm.open) ? threads.get(cm.open).anchor : null;
    const pt = a && pointFor(a);
    if (!pt) return;
    const w = 304;
    const h = threadEl.offsetHeight;
    const vw = innerWidth;
    const vh = innerHeight;
    let x = pt.x + 42;
    const flip = x + w > vw - 12;
    if (flip) x = pt.x - w - 12;
    x = Math.max(12, Math.min(x, vw - w - 12));
    const y = Math.max(12, Math.min(pt.y - 36, vh - h - 12));
    threadEl.style.left = Math.round(x) + "px";
    threadEl.style.top = Math.round(y) + "px";
    // Grow from the side the pin is on.
    const origin = flip ? "top-right" : "top-left";
    if (threadEl.dataset.origin !== origin) threadEl.dataset.origin = origin;
  }

  // transitions.dev Pro smoky dissolve: a deleted thread's pin shreds into
  // smoke and sinks. The snapshot is drawn by hand (bubble + avatar), so the
  // driver needs no DOM-to-image step.
  const dissolving = new Set();
  function dissolvePin(id) {
    const smoky = window.__MP_MOTION && window.__MP_MOTION.smoky;
    const pin = pinEls.get(id);
    const t = threads.get(id);
    if (!smoky || REDUCED || !pin || !t || dissolving.has(id) || pin.style.display === "none") return;
    const bubble = pin.querySelector(".pin-b");
    const rect = bubble.getBoundingClientRect();
    if (!rect.width) return;
    dissolving.add(id);
    const surface = getComputedStyle(bubble).backgroundColor;
    const canvas = document.createElement("canvas");
    canvas.className = "t-smoky-canvas";
    canvas.setAttribute("aria-hidden", "true");
    root.appendChild(canvas);
    const draw = (ctx, w, h) => {
      // Bubble: radii 16 16 16 3 (point at the bottom-left), then the avatar.
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(0, 0, w, h, [16, 16, 16, 3]);
      else ctx.rect(0, 0, w, h);
      ctx.fillStyle = surface;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(16, 16, 12, 0, Math.PI * 2);
      ctx.fillStyle = t.by.color;
      ctx.fill();
      ctx.fillStyle = inkFor(t.by.color);
      ctx.font = `600 10px ${getComputedStyle(host).getPropertyValue("--font")}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(initials(t.by.name), 16, 16.5);
    };
    smoky({
      canvas, rect, draw, tokens: host,
      onStart: () => pin.classList.add("is-gone"),
      onComplete: () => { canvas.remove(); dissolving.delete(id); },
    }).dissolve();
  }

  // ── panel: comments + activity ──
  panelEl.innerHTML = `
    <div class="p-head">
      <div class="t-tabs p-tabs" role="tablist" style="--n:2;--i:0">
        <span class="t-tabs-pill" aria-hidden="true"></span>
        <button class="t-tab" role="tab" aria-selected="true" data-tab="comments">Comments<span class="n"></span></button>
        <button class="t-tab" role="tab" aria-selected="false" data-tab="activity">Activity</button>
      </div>
      <button class="ib" data-act="close-panel" aria-label="Close" title="Close">${ICON_X}</button>
    </div>
    <div class="p-pages" data-page="comments">
      <div class="t-page" data-page-id="comments">
        <div class="p-filters">
          <button class="chip" aria-pressed="true" data-scope="page">This page</button>
          <button class="chip" aria-pressed="false" data-scope="all">All pages</button>
          <button class="chip" aria-pressed="false" data-act="resolved">${ICON_CHECK}Resolved</button>
        </div>
        <div class="p-list" data-list="comments"></div>
      </div>
      <div class="t-page" data-page-id="activity" inert>
        <div class="p-list" data-list="activity"></div>
      </div>
    </div>
    <div class="p-foot">Press <kbd>C</kbd> to comment on anything · <kbd>Esc</kbd> to cancel</div>`;
  const pq = (sel) => panelEl.querySelector(sel);
  const pTabs = pq(".p-tabs");
  const pPages = pq(".p-pages");
  const pLists = { comments: pq('[data-list="comments"]'), activity: pq('[data-list="activity"]') };
  // The dock button and its unread badge (03 notification badge).
  cbtn.innerHTML = `${ICON_COMMENT}<span class="t-badge" data-open="false"><span class="t-badge-dot"></span></span>`;
  const badge = cbtn.querySelector(".t-badge");
  const badgeDot = cbtn.querySelector(".t-badge-dot");
  function updateBadge() {
    const n = unreadCount();
    // Keep the old number on the way out so the dot shrinks with it.
    if (n) badgeDot.textContent = n > 99 ? "99+" : String(n);
    badge.dataset.open = String(n > 0);
    cbtn.setAttribute("aria-label", n ? `Comments and activity, ${n} unread` : "Comments and activity");
  }

  function setPanel(open) {
    if (open === cm.panel) return;
    cm.panel = open;
    if (open) { setPop(false); setSettings(false); if (joinOpen && me.joined) setJoin(false); cm.toTop = true; }
    renderPanel();
    dropdown(panelEl, open);
  }
  function threadItem(t) {
    const first = t.comments[0];
    const n = t.comments.length - 1;
    const tg = targetText(t.target);
    const where = t.page.path !== path() ? t.page.path : "";
    return `<button class="p-item ${cm.open === t.id ? "is-open" : ""} ${t.resolved ? "is-resolved" : ""}" data-thread="${esc(t.id)}">
      ${miniAv(t.by, first.agent && first.agent.key)}
      <span class="p-body">
        <span class="p-top"><span class="who">${esc(whoName(first))}</span><span class="ago">${ago(lastAt(t))}</span></span>
        <span class="p-text">${esc(first.text)}</span>
        <span class="p-meta">
          ${t.resolved ? `<span class="ok">${ICON_CHECK}</span>` : ""}
          ${tg ? `<span class="p-tgt">${esc(tg)}</span>` : ""}
          ${where ? `<span>${esc(where)}</span>` : ""}
          ${n ? `<span>${n} ${n === 1 ? "reply" : "replies"}</span>` : ""}
        </span>
      </span>
    </button>`;
  }
  function activityItem(a) {
    const who = esc(a.agent ? `${a.by.name}'s ${a.agent.label}` : a.by.name);
    const tg = targetText(a.target);
    const on = tg ? ` on <b>${esc(tg)}</b>` : "";
    const sentence = {
      comment: `<b>${who}</b> commented${on}`,
      reply: `<b>${who}</b> replied${on}`,
      resolve: `<b>${who}</b> resolved a comment${on}`,
      reopen: `<b>${who}</b> reopened a comment${on}`,
      edit: `<b>${who}</b> edited <b>${esc(basename(a.file))}</b>`,
      join: `<b>${who}</b> joined`,
    }[a.kind];
    if (!sentence) return "";
    const clickable = a.thread && threads.has(a.thread);
    return `<button class="p-item${a.text ? "" : " is-line"}" ${clickable ? `data-thread="${esc(a.thread)}"` : 'tabindex="-1" style="cursor:default"'}>
      ${miniAv(a.by, a.agent && a.agent.key)}
      <span class="p-body">
        <span class="p-top"><span class="p-sent">${sentence}</span><span class="ago">${ago(a.at)}</span></span>
        ${a.text ? `<span class="p-text">${esc(a.text)}</span>` : ""}
      </span>
    </button>`;
  }
  function renderPanel() {
    cbtn.hidden = !me.joined;
    cbtn.setAttribute("aria-pressed", String(cm.panel));
    if (cm.panel && cm.tab === "comments") markAllSeen();
    updateBadge();
    if (!cm.panel) return;
    const open = [...threads.values()].filter((t) => !t.resolved).length;
    pTabs.style.setProperty("--i", cm.tab === "comments" ? 0 : 1);
    pTabs.querySelectorAll(".t-tab").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === cm.tab)));
    pq(".t-tab .n").textContent = open ? String(open) : "";
    pPages.dataset.page = cm.tab;
    for (const page of pPages.children) page.inert = page.dataset.pageId !== cm.tab;
    pq('[data-scope="page"]').setAttribute("aria-pressed", String(cm.scope === "page"));
    pq('[data-scope="all"]').setAttribute("aria-pressed", String(cm.scope === "all"));
    pq('[data-act="resolved"]').setAttribute("aria-pressed", String(cm.resolved));
    // Both pages are kept filled, so the one sliding in is already there.
    // Items appear in place, without an entrance.
    const toTop = cm.toTop;
    cm.toTop = false;
    const fill = (list, items, empty) => {
      const next = items.length ? items.join("") : empty;
      if (list._html === next) { if (toTop) list.scrollTop = 0; return; }
      const scroll = toTop ? 0 : list.scrollTop;
      list.innerHTML = next;
      list._html = next;
      list.scrollTop = scroll;
    };
    fill(pLists.comments,
      [...threads.values()]
        .filter((t) => (cm.scope === "all" || t.page.path === path()) && (cm.resolved || !t.resolved))
        .sort((a, b) => lastAt(b) - lastAt(a))
        .map(threadItem),
      `<div class="p-empty"><b>${threads.size ? "Nothing here" : "No comments yet"}</b><span>Press <kbd>C</kbd>, then click anything on the page to leave a comment pinned to it.</span></div>`);
    fill(pLists.activity,
      activity.slice().reverse().map(activityItem).filter(Boolean),
      `<div class="p-empty"><b>No activity yet</b><span>Comments, agent edits and people joining show up here.</span></div>`);
  }
  panelEl.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("button");
    if (!b) return;
    if (b.dataset.tab) { if (b.dataset.tab === cm.tab) return; cm.tab = b.dataset.tab; renderPanel(); return; }
    if (b.dataset.scope) { if (b.dataset.scope === cm.scope) return; cm.scope = b.dataset.scope; cm.toTop = true; renderPanel(); return; }
    if (b.dataset.thread) { openThread(b.dataset.thread, true); return; }
    if (b.dataset.act === "resolved") { cm.resolved = !cm.resolved; cm.toTop = true; renderPanel(); renderPins(); }
    else if (b.dataset.act === "close-panel") setPanel(false);
  });
  cbtn.addEventListener("click", () => setPanel(!cm.panel));
  setInterval(() => { if (cm.panel) renderPanel(); }, 30000); // keep "2m ago" fresh

  // C: comment mode. Esc: back out one step.
  addEventListener("keydown", (e) => {
    if (!me.joined || e.metaKey || e.ctrlKey || e.altKey) return;
    if (editable(document.activeElement) || editable(root.activeElement)) return;
    if ((e.key === "c" || e.key === "C") && !e.shiftKey) { e.preventDefault(); setCommentMode(!cm.mode); }
    else if (e.key === "Escape") {
      if (cm.draft || cm.open) closeThread();
      else if (cm.mode) setCommentMode(false);
      else if (cm.panel) setPanel(false);
    }
  });
  // A click on the page closes the open thread (a draft with text stays).
  document.addEventListener("pointerdown", (e) => {
    if (e.composedPath().includes(host)) return;
    const ta = threadEl.querySelector("textarea");
    if (cm.draft && ta && ta.value.trim()) return;
    closeThread();
  }, true);

  // Boxes (hovered element in pick mode, the element of the open thread) and
  // pins follow the page every frame.
  function boxTo(box, el, color, label) {
    if (!el || !el.isConnected) { box.classList.remove("is-on"); return; }
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) { box.classList.remove("is-on"); return; }
    box.style.setProperty("--hc", color);
    box.style.setProperty("--hink", inkFor(color));
    box.style.transform = `translate3d(${(r.left - 3).toFixed(1)}px, ${(r.top - 3).toFixed(1)}px, 0)`;
    box.style.width = r.width + 6 + "px";
    box.style.height = r.height + 6 + "px";
    if (label !== undefined) {
      const l = box.querySelector(".lbl");
      if (l && l.textContent !== label) l.textContent = label;
    }
    box.classList.add("is-on");
  }
  function placeComments() {
    if (!me.joined) return;
    const vw = innerWidth;
    const vh = innerHeight;
    for (const [id, el] of pinEls) {
      const a = id === "draft" ? cm.draft && cm.draft.anchor : threads.get(id) && threads.get(id).anchor;
      const pt = a && pointFor(a);
      if (!pt || pt.x < -40 || pt.y < -40 || pt.x > vw + 40 || pt.y > vh + 40) { el.style.display = "none"; continue; }
      el.style.display = "";
      el.style.transform = `translate3d(${pt.x.toFixed(1)}px, ${pt.y.toFixed(1)}px, 0)`;
    }
    boxTo(cmHover, cm.mode ? cm.hoverEl : null, me.color, cm.hoverEl ? targetText(describe(cm.hoverEl)) : "");
    let sel = null;
    let color = me.color;
    if (cm.draft) sel = cm.draft.el;
    else {
      const t = threads.get(cm.open || cm.hoverPin);
      const pt = t && pointFor(t.anchor);
      if (pt) { sel = pt.el; color = t.by.color; }
    }
    boxTo(cmSel, cm.mode ? null : sel, color);
    // What others are picking to comment on, on this page.
    for (const p of peers.values()) {
      const pick = p.pick && p.cursorPath === path() ? p.pick : null;
      if (!pick && !p.pickBox) continue;
      if (!p.pickBox) {
        p.pickBox = document.createElement("div");
        p.pickBox.className = "box is-peer";
        p.pickBox.innerHTML = '<span class="lbl"></span>';
        cmHover.parentNode.insertBefore(p.pickBox, cmHover);
      }
      p.pickBox.classList.toggle("is-draft", Boolean(pick && pick.m === "draft"));
      const el = pick ? pickable(resolveSel(pick.s, 0)) : null;
      boxTo(p.pickBox, el, p.user.color, pick && pick.m === "draft" ? `${p.user.name} is commenting` : "");
    }
    placeThread();
  }

  // Room messages about comments.
  function onThread(m) {
    if (m.deleted) {
      dissolvePin(m.id);
      threads.delete(m.id);
      activity = activity.filter((a) => a.thread !== m.id);
      if (cm.open === m.id) closeThread();
    } else {
      const t = m.thread;
      const prev = threads.get(t.id);
      const added = t.comments.length - (prev ? prev.comments.length : 0);
      const last = t.comments[t.comments.length - 1];
      t.fresh = !prev;
      threads.set(t.id, t);
      if (!prev && t.by.id === me.id && Date.now() - cm.awaitMine < 5000) {
        cm.awaitMine = 0;
        cm.open = t.id;
      } else if (added > 0 && last.by.id !== me.id || (added > 0 && last.agent)) {
        if (cm.open !== t.id && !cm.panel) {
          const el = toast(`<span class="dot" style="background:${esc(last.by.color)}"></span><b>${esc(whoName(last))}</b>&nbsp;${prev ? "replied" : "commented"}<button class="btn-sec sm t-btn">View</button>`, 6000);
          el.querySelector(".t-btn").addEventListener("click", () => { closeToast(el); openThread(t.id, true); });
        }
      }
      if (cm.open === t.id) renderThread();
    }
    renderPins();
    renderPanel();
  }
  function openPendingThread() {
    let id = null;
    try { id = sessionStorage.getItem("mp:open-thread"); sessionStorage.removeItem("mp:open-thread"); } catch (e) {}
    if (id && threads.has(id)) setTimeout(() => openThread(id, true), 300);
  }

  // ── room connection ────────────────────────────────────────────────────────
  function send(m) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(m));
  }
  // 4001 removed · 4003 blocked: the host turned this tab away. 4429: the room
  // is full; Retry tries again.
  let removedBy = 0;
  let left = false; // you chose Leave room: stay out until you join again
  function connect() {
    if (removedBy || left) return;
    if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
    try { ws = new WebSocket(CFG.roomWs); } catch (e) { return retry(); }
    ws.onopen = () => {
      backoff = 400;
      connected = true;
      send({ t: "hello", role: "browser", user: publicUser(), page: { path: path(), title: document.title } });
      renderDock();
    };
    ws.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch (e) { return; }
      onMessage(m);
    };
    ws.onclose = (ev) => {
      connected = false;
      for (const conn of [...peers.keys()]) removePeer(conn);
      if (ev.code === 4002) { if (!left) leaveRoom(true); return; }
      if (ev.code === 4001 || ev.code === 4003) {
        removedBy = ev.code;
        for (const id of [...agents.keys()]) dropAgent(id);
        toast(ev.code === 4003
          ? `<span class="dot" style="background:var(--c-danger)"></span>The host blocked you from this room`
          : `<span class="dot" style="background:var(--c-danger)"></span>The host removed you from this room<button class="btn-sec sm" data-rejoin>Rejoin</button>`, 0);
        renderDock();
        return;
      }
      // 4404: the room was removed. The host removing it here hears it too,
      // before or after the helper answers; that answer says so instead.
      if (removedBy === 4404) return;
      if (ev.code === 4404) {
        if (rmBusy) removedBy = ev.code;
        else roomGone(false, /terms/i.test(ev.reason || ""));
        return;
      }
      if (ev.code === 4429) {
        removedBy = ev.code;
        for (const id of [...agents.keys()]) dropAgent(id);
        if (!root.querySelector("[data-retry]")) {
          toast(`<span class="dot" style="background:var(--c-danger)"></span>This room is full<button class="btn-sec sm" data-retry>Retry</button>`, 0);
        }
        renderDock();
        return;
      }
      renderDock();
      retry(); // anything else, 4008 (too many messages) included: come back
    };
    ws.onerror = () => {};
  }
  // ── Stop and remove room (the host's ⋮ menu) ─────────────────────────────
  // The site's dialog asks first. Removing deletes the room with its comments
  // and activity, lets everyone go and stops Friends.dev
  // on the host's computer (POST /room/delete). Files are never touched.
  const rmModal = $("rm-modal");
  const rmGo = $("rm-go");
  const rmCancel = $("rm-cancel");
  const rmNote = $("rm-note");
  let rmOpen = false;
  let rmBusy = false;
  let rmCloseT = 0;
  let rmFocus = null;
  function openRemoveRoom() {
    setSettings(false);
    clearTimeout(rmCloseT);
    $("rm-desc").textContent = `Everyone in it is disconnected, and all its comments and activity are deleted for good. Edits already made to files stay in your source.`;
    rmNote.hidden = true;
    rmGo.disabled = false;
    rmCancel.disabled = false;
    rmGo.textContent = "Stop and remove";
    rmFocus = sbtn;
    rmModal.hidden = false;
    rmModal.classList.remove("is-closing");
    void rmModal.offsetWidth; // from the pre-open pose
    rmModal.classList.add("is-open");
    rmOpen = true;
    rmCancel.focus({ preventScroll: true }); // the safe choice has focus
  }
  function closeRemoveRoom(force) {
    if (!rmOpen || (rmBusy && !force)) return;
    rmOpen = false;
    rmModal.classList.remove("is-open");
    rmModal.classList.add("is-closing");
    rmCloseT = setTimeout(() => { rmModal.classList.remove("is-closing"); rmModal.hidden = true; }, cssMs("--duration-quick", 150));
    if (rmFocus && rmFocus.isConnected) rmFocus.focus({ preventScroll: true });
  }
  rmModal.addEventListener("click", (e) => {
    if (e.target.closest && e.target.closest("[data-rm-close]")) closeRemoveRoom();
  });
  rmModal.addEventListener("keydown", (e) => {
    e.stopPropagation(); // the page's shortcuts (/, C, M, T) stay out of it
    if (e.key === "Escape") { e.preventDefault(); closeRemoveRoom(); return; }
    if (e.key !== "Tab") return;
    // Focus stays in the dialog.
    const items = [...rmModal.querySelectorAll("button")].filter((b) => !b.disabled);
    if (!items.length) return;
    const i = items.indexOf(root.activeElement);
    const next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : (i === items.length - 1 ? 0 : i + 1);
    e.preventDefault();
    items[next].focus();
  });
  rmGo.addEventListener("click", () => {
    if (rmBusy) return;
    rmBusy = true;
    rmGo.disabled = true;
    rmCancel.disabled = true;
    rmGo.textContent = "Removing…";
    rmNote.hidden = true;
    helperFetch("/room/delete", { method: "POST" })
      .then((r) => r.json().catch(() => ({})).then((j) => ({ ok: r.ok, j })))
      .then(({ ok, j }) => {
        if (!ok) throw new Error(j.detail || "Couldn't remove the room.");
        closeRemoveRoom(true);
        rmBusy = false;
        roomGone(true);
      })
      .catch((err) => {
        rmBusy = false;
        // The room let everyone go meanwhile, so it's gone after all.
        if (removedBy === 4404) { closeRemoveRoom(true); roomGone(false); return; }
        rmGo.disabled = false;
        rmCancel.disabled = false;
        rmGo.textContent = "Stop and remove";
        rmNote.textContent = err instanceof TypeError
          ? "Couldn't reach Friends.dev on this computer. Is it still running?"
          : err.message;
        rmNote.hidden = false;
      });
  });
  // The room is gone: removed here (mine), or by the host somewhere else.
  // Nobody is left in it and this tab doesn't try to come back.
  // takenDown: Friends.dev removed it for breaking the Terms (a report).
  function roomGone(mine, takenDown) {
    removedBy = 4404;
    connected = false;
    try { if (ws && ws.readyState < 2) ws.close(1000, "room removed"); } catch (e) {}
    setCommentMode(false);
    closeThread();
    for (const conn of [...peers.keys()]) removePeer(conn);
    for (const id of [...agents.keys()]) dropAgent(id);
    threads.clear();
    activity = [];
    renderPins();
    renderPanel();
    renderDock();
    toast(`<span class="dot" style="background:var(--c-text-faint)"></span>${mine
      ? "Room removed. Friends.dev stopped; your files are as they were"
      : takenDown ? "This room was removed for breaking the Friends.dev Terms"
      : CFG.host ? "This room was removed" : "The host removed this room"}`, 0);
  }

  // Leave room (the ⋮ menu): this tab drops out of the room and goes back to
  // how it was before you joined. Your name and color are kept for next time;
  // the pill's Join brings you back. (A helper you run keeps its own place.)
  // Your other tabs leave with it (the room closes them with 4002): leaving
  // takes you out of the list, not only this tab.
  function leaveRoom(elsewhere) {
    setSettings(false);
    setCommentMode(false);
    closeThread();
    left = true;
    me.joined = false;
    persistMe();
    try {
      if (ws && ws.readyState === 1 && !elsewhere) ws.send(JSON.stringify({ t: "leave-room" }));
      if (ws) ws.close(1000, "left");
    } catch (e) {}
    connected = false;
    for (const conn of [...peers.keys()]) removePeer(conn);
    for (const id of [...agents.keys()]) dropAgent(id);
    threads.clear();
    activity = [];
    renderPins();
    renderPanel();
    renderDock();
    toast(`<span class="dot" style="background:var(--c-text-faint)"></span>You left the room${elsewhere ? " in another tab" : ""}`, 4000);
  }
  function retry() {
    setTimeout(connect, backoff);
    backoff = Math.min(backoff * 2, 8000);
  }
  function retryFullRoom() {
    if (removedBy !== 4429) return;
    removedBy = 0;
    backoff = 400;
    // Your helper was turned away too: ask it to try again along with this tab.
    helperFetch("/room/rejoin", { method: "POST" }).catch(() => {});
    connect();
  }

  // Notices from the room when it turns something down. Say it once (the same
  // notice again within a few seconds stays quiet).
  const noticeAt = new Map();
  function onNotice(m) {
    const code = String(m.code || "");
    const text = typeof m.text === "string" ? m.text.trim().slice(0, 240) : "";
    // The room-full close right after this says it, with a Retry button.
    if (code === "room_full") return;
    // A new comment the room refused: bring the draft back so nothing is lost.
    if (code === "thread_limit" || code === "view_only") restoreRefusedDraft();
    if (!text) return;
    if (Date.now() - (noticeAt.get(code) || 0) < 8000) return;
    noticeAt.set(code, Date.now());
    toast(`<span class="dot" style="background:var(--c-warn)"></span><span class="t-msg" title="${esc(text)}">${esc(text)}</span>`, 6000);
  }
  function restoreRefusedDraft() {
    const s = cm.sent;
    cm.sent = null;
    if (!s || Date.now() - s.at > 8000 || cm.draft || cm.open) return;
    cm.awaitMine = 0;
    cm.draft = s.draft;
    renderThread(true);
    renderPins();
    const ta = threadEl.querySelector("textarea");
    if (ta) {
      ta.value = s.text;
      autosize(ta);
      const btn = threadEl.querySelector(".send");
      if (btn) btn.disabled = false;
    }
  }

  function onMessage(m) {
    switch (m.t) {
      case "welcome":
        myConn = m.you;
        if (me.temp && !colorPicked) {
          const before = me.color;
          avoidTakenColors(m.peers);
          if (me.color !== before) send({ t: "user", user: publicUser() });
        }
        (m.peers || []).forEach((p) => {
          if (p.conn === myConn) return;
          const pick = p.pick && typeof p.pick.s === "string" && p.pick.s ? p.pick : null;
          peers.set(p.conn, { ...p, anchor: p.cursor, cursorPath: p.cursorPath || (p.page && p.page.path), pick });
        });
        (m.agents || []).forEach(applyAgent);
        activity = m.activity || [];
        threads.clear();
        if (typeof m.name === "string" && m.name) roomName = m.name;
        hostConns = new Set((m.helpers || []).filter((h) => h.host).map((h) => h.conn));
        helperUser.clear(); helperAgent.clear();
        (m.helpers || []).forEach(noteHelper);
        (m.helpers || []).forEach(linkHelper);
        // An older room says nothing: take the host as online.
        tellHost(m.hostOnline !== false || hostConns.size > 0);
        // Whoever is already in the room was there before you: no join wave
        // for them on page load, reload or reconnect, only for people who
        // come in after.
        avAnim.shown = null; avAnim.more = null; avAnim.joined.clear(); avAnim.moreJoin = null;
        renderDock();
        break;
      case "helper":
        if (m.host) { hostConns.add(m.conn); tellHost(true); }
        noteHelper(m);
        linkHelper(m);
        break;
      case "linked": {
        // Your agent ran `friends.dev join` on this machine without --as and
        // the room matched it to you (room.mjs link): one person, not two.
        // Not yours? Say so and it goes back to its own name.
        const label = agentLabel(m.agent) || "Your agent";
        toast(`<span class="dot" style="background:${esc(me.color)}"></span><b>${esc(label)}</b>&nbsp;joined as you<button class="btn-sec sm" data-unlink>Not mine</button>`, 10000);
        break;
      }
      case "room":
        if (typeof m.name === "string") {
          roomName = m.name;
          if (popOpen && !renaming) renderPopover();
        }
        break;
      case "threads":
        (m.threads || []).forEach((t) => threads.set(t.id, t));
        if (m.done) { renderPins(); renderPanel(); openPendingThread(); }
        break;
      case "thread":
        onThread(m);
        break;
      case "notice":
        onNotice(m);
        break;
      case "activity":
        activity.push(m.item);
        if (activity.length > 200) activity.shift();
        if (cm.panel && cm.tab === "activity") renderPanel();
        break;
      case "join":
        if (m.peer.conn === myConn) break;
        peers.set(m.peer.conn, { ...m.peer, anchor: null, cursorPath: m.peer.page && m.peer.page.path });
        if (m.peer.user.id !== me.id && ![...peers.values()].some((p) => p.conn !== m.peer.conn && p.user.id === m.peer.user.id)) {
          const ag = agentLabel(agentOf(m.peer.user));
          toast(`<span class="dot" style="background:${esc(m.peer.user.color)}"></span><b>${esc(m.peer.user.name)}</b>&nbsp;joined${ag ? " with " + esc(ag) : ""}`);
        }
        renderDock();
        break;
      case "leave":
        if (m.role === "browser") { removePeer(m.conn); renderDock(); }
        if (m.role === "helper" && helperUser.has(m.conn)) {
          const uid = helperUser.get(m.conn);
          helperUser.delete(m.conn);
          if (![...helperUser.values()].includes(uid)) { helperAgent.delete(uid); refreshPerson(uid); }
        }
        if (m.role === "helper" && m.conn === linked.conn) { linked = { conn: null, agent: null }; updateMyAgent(); }
        break;
      case "cursor": {
        const p = peers.get(m.conn);
        if (!p) break;
        // Moved (or scrolled): they have the cursor, over their agent's.
        const at = m.a ? JSON.stringify(m.a) : "";
        if (at && at !== p.anchorKey) p.movedAt = Date.now();
        p.anchorKey = at;
        p.anchor = m.a;
        p.cursorPath = m.p;
        p.pick = m.c && typeof m.c.s === "string" && m.c.s ? m.c : null;
        if (!m.a) p.placed = false;
        break;
      }
      case "page": {
        const p = peers.get(m.conn);
        if (p) { p.page = m.page; renderDock(); }
        break;
      }
      case "user": {
        const p = peers.get(m.conn);
        if (p) { p.user = m.user; refreshPeerEl(p); renderDock(); }
        if (helperUser.has(m.conn)) noteHelper(m);
        if (m.conn === linked.conn) linkHelper(m);
        break;
      }
      case "chat": {
        const p = peers.get(m.conn);
        if (!p) break;
        const text = typeof m.text === "string" ? m.text : "";
        const showing = p.chatUntil > Date.now() && p.chat;
        p.chat = text;
        p.chatLive = Boolean(m.live) && Boolean(text);
        // Live text stays while they type; a sent message for 5s; none clears it.
        p.chatUntil = text ? Date.now() + (m.live ? 15000 : 5000) : 0;
        ensurePeerEl(p);
        // Typing: change the text in place (no swap animation per letter).
        const span = showing && text && p.el && p.el.querySelector(".tag .chat");
        if (span) {
          span.textContent = text;
          p.el.classList.toggle("is-typing", p.chatLive);
        } else refreshPeerEl(p);
        break;
      }
      case "agent":
        applyAgent(m);
        break;
    }
  }

  // ── boot ───────────────────────────────────────────────────────────────────
  renderDock();
  pollSync();
  if (me.joined) connect();
  else setTimeout(() => openJoin(false), 400);
  requestAnimationFrame(frame);

  // Before you join, agent cursors still show: a listen-only connection that
  // never announces you, closed as soon as the real one is up.
  if (!me.joined) {
    let viewer = null;
    try { viewer = new WebSocket(CFG.roomWs); } catch (e) {}
    if (viewer) {
      viewer.onopen = () => {
        connected = true;
        renderDock();
        viewer.send(JSON.stringify({ t: "hello", role: "viewer", user: { id: me.id + "-viewer", name: me.name, color: me.color } }));
      };
      viewer.onmessage = (ev) => {
        let m;
        try { m = JSON.parse(ev.data); } catch (e) { return; }
        if (me.joined) return;
        if (m.t === "agent") applyAgent(m);
        if (m.t === "helper") linkHelper(m);
        if (m.t === "welcome") {
          (m.helpers || []).forEach(linkHelper);
          (m.agents || []).forEach(applyAgent);
          avoidTakenColors(m.peers);
        }
      };
      const iv = setInterval(() => {
        if (me.joined && ws && ws.readyState === 1) { try { viewer.close(); } catch (e) {} clearInterval(iv); }
      }, 300);
    }
  }

  window.__multiplayer = { me: () => ({ ...me }), peers: () => [...peers.values()].map((p) => ({ conn: p.conn, user: p.user, path: p.cursorPath })), agents: () => [...agents.values()].map((a) => a.msg) };
})();
