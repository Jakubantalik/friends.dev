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
  const AGENTS = Object.assign({}, CFG.agents || {});
  const PALETTE = ["#ff4d6d", "#ff7a1a", "#f5b400", "#1fb25a", "#00a7c4", "#0071e2", "#7c5cff", "#e64fd6"];
  const REDUCED = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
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
  const effectiveAgent = (choice) => (choice && choice !== "auto" ? choice : running[0] || CFG.me.hostAgent || "none");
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
      id: CFG.me.id,
      name: saved.name || CFG.me.name,
      color: saved.color || CFG.me.color,
      agentChoice: saved.agentChoice || CFG.me.agentChoice || "auto",
      joined: Boolean(saved.joined),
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
  const ICON_COPY = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><rect x="5" y="5" width="8.5" height="8.5" rx="2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10.5 3.2A1.7 1.7 0 0 0 8.8 2H4a2 2 0 0 0-2 2v4.8c0 .8.5 1.5 1.2 1.7" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
  const ICON_CHEV = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4.5 10l3.5-3.5 3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const ICON_COMMENT = '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M3.25 16.75V10a6.75 6.75 0 1 1 6.75 6.75H3.25z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>';
  const ICON_PLUS = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
  const ICON_X = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
  const ICON_TRASH = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 4.5h10M6.5 4.5V3.2c0-.4.3-.7.7-.7h1.6c.4 0 .7.3.7.7v1.3M4.5 4.5l.6 8.2c0 .5.5.8 1 .8h3.8c.5 0 .9-.3 1-.8l.6-8.2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const ICON_UP = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 13V3.5M4 7.5l4-4 4 4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const ICON_RESOLVE = '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M5.5 8.2l1.7 1.7 3.3-3.6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const ICON_RESOLVED = '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="currentColor"/><path d="M5.5 8.2l1.7 1.7 3.3-3.6" fill="none" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const ICON_PEN ='<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M10.6 2.9l2.5 2.5M3 13l.6-3.1 7.4-7.4a1.2 1.2 0 0 1 1.7 0l.8.8a1.2 1.2 0 0 1 0 1.7l-7.4 7.4L3 13z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>';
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
     design system above (client/design/refine.css); every animation here uses
     its transitions.dev tokens, with the recipe named next to it. */
  :host {
    all: initial;
    position: fixed; inset: 0; z-index: 2147483000; pointer-events: none; display: block;
    font: 500 13px/1.2 var(--font);
    color: var(--c-text);
    -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale;
  }
  *, *::before, *::after { box-sizing: border-box; }
  button { font: inherit; color: inherit; }
  .layer { position: fixed; inset: 0; pointer-events: none; overflow: hidden; }
  /* 05 dropdown open, for small surfaces that mount already open */
  @keyframes dd-in { from { opacity: 0; transform: scale(var(--dropdown-pre-scale)); } to { opacity: 1; transform: none; } }
  /* 22 toast open, for dock controls arriving */
  @keyframes toast-rise { from { opacity: 0; transform: translateY(var(--toast-distance)) scale(var(--toast-scale)); filter: blur(var(--toast-blur)); }
    to { opacity: 1; transform: none; filter: blur(0); } }

  /* ── cursors ── */
  .cursor { position: absolute; left: 0; top: 0; will-change: transform; pointer-events: none;
    opacity: 0; transition: opacity var(--duration-fast) var(--ease-smooth-out); }
  .cursor.is-visible { opacity: 1; }
  .cursor svg.arrow { display: block; width: 20px; height: 20px; overflow: visible;
    filter: drop-shadow(0 1px 2px rgba(0,0,0,0.22)); }
  .cursor svg.arrow path { stroke: #fff; stroke-width: 1.5; stroke-linejoin: round; }
  /* 01 card resize when a chat message widens the tag */
  .tag { position: absolute; left: 14px; top: 19px; display: inline-flex; align-items: center; gap: 5px;
    max-width: 260px; padding: 4px 8px; border-radius: 4px 10px 10px 10px;
    font-size: 12px; font-weight: 500; line-height: 14px; white-space: nowrap;
    box-shadow: 0 1px 2px rgba(0,0,0,0.12), 0 4px 12px rgba(0,0,0,0.08), inset 0 0 0 1px rgba(255,255,255,0.14);
    transform-origin: top left; transition: max-width var(--resize-dur) var(--resize-ease), border-radius var(--resize-dur) var(--resize-ease); }
  .tag .who { overflow: hidden; text-overflow: ellipsis; }
  .tag .sub { display: inline-flex; align-items: center; gap: 3px; opacity: 0.78; font-weight: 500; }
  .tag .sub::before { content: ""; width: 3px; height: 3px; border-radius: 50%; background: currentColor; opacity: 0.7; margin-right: 2px; }
  .tag .chat { display: none; }
  .cursor.has-chat .tag { white-space: normal; border-radius: 4px 14px 14px 14px; padding: 6px 10px 7px; max-width: 240px;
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
  /* status pill: (Pro) spinner to check morph while the agent works, 05 dropdown to appear */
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
  .status .txt { overflow: hidden; text-overflow: ellipsis; }

  /* agent highlight (its generation style is being picked on /highlights.html) */
  .hl { position: absolute; left: 0; top: 0; border-radius: 6px; pointer-events: none;
    border: 1.5px solid var(--c); background: color-mix(in srgb, var(--c) 7%, transparent);
    opacity: 0; transition: opacity var(--duration-fast) var(--ease-smooth-out); }
  .hl.is-on { opacity: 1; }
  .hl.is-busy { animation: hl-breathe 1.6s var(--ease-smooth-out) infinite; }
  @keyframes hl-breathe { 0%, 100% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--c) 0%, transparent); }
    50% { box-shadow: 0 0 0 4px color-mix(in srgb, var(--c) 16%, transparent); } }

  /* own cursor chat input: 05 dropdown open */
  .mychat { position: absolute; left: 0; top: 0; pointer-events: auto; display: none; }
  .mychat.is-open { display: block; }
  .mychat input { position: absolute; left: 14px; top: 19px; width: 220px; height: 32px; padding: 0 12px;
    border: none; outline: none; border-radius: 4px 14px 14px 14px; font: inherit; font-size: 13px;
    box-shadow: 0 1px 2px rgba(0,0,0,0.12), 0 4px 12px rgba(0,0,0,0.1);
    transform-origin: top left; animation: dd-in var(--dropdown-open-dur) var(--dropdown-ease) both; }
  .mychat input::placeholder { color: inherit; opacity: 0.7; }

  /* ── dock (presence pill) ── */
  .dock { position: fixed; right: 16px; bottom: 16px; pointer-events: auto; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; }
  .pill { height: 40px; display: inline-flex; align-items: center; gap: 8px; padding: 0 6px 0 8px;
    border: none; border-radius: 36px; background: var(--surface); box-shadow: var(--shadow-btn); cursor: pointer;
    transition: background 0.12s ease, scale 0.12s ease; animation: toast-rise var(--toast-open) var(--toast-ease) both; }
  .pill:hover { background: var(--surface-h); }
  .pill:active { scale: var(--press-scale); }
  .stack { display: flex; align-items: center; padding-left: 4px; }
  /* 11 avatar group hover */
  .av { position: relative; width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center;
    font-size: 10.5px; font-weight: 600; letter-spacing: 0.01em; flex: none;
    box-shadow: 0 0 0 2px var(--surface); margin-left: -6px;
    transform: translateY(var(--shift, 0px)) scale(var(--scale-active, 1));
    transition: transform var(--avatar-dur) var(--avatar-ease-in); }
  .av .badge { position: absolute; right: -3px; bottom: -3px; width: 13px; height: 13px; border-radius: 50%;
    display: grid; place-items: center; background: var(--surface); color: var(--ac, var(--c-blue));
    box-shadow: 0 0 0 1px var(--c-hairline2); }
  .av .badge svg { width: 9px; height: 9px; }
  /* Refine .tl-pill-count */
  .more { margin-left: -6px; width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center;
    background: #060606; color: #fff; font-size: 10.5px; font-weight: 600; box-shadow: 0 0 0 2px var(--surface); }
  .pill-label { font-size: 13px; font-weight: 500; line-height: 14px; white-space: nowrap; color: var(--c-text); }
  .live { width: 7px; height: 7px; border-radius: 50%; background: var(--c-success); flex: none;
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--c-success) 18%, transparent); transition: background var(--duration-quick) ease; }
  .live.is-off { background: var(--c-warn); box-shadow: 0 0 0 3px color-mix(in srgb, var(--c-warn) 22%, transparent); }
  /* 21 accordion chevron flip */
  .pill-chev { display: flex; color: var(--c-text-faint); transition: transform var(--acc-chevron) var(--acc-ease); margin-right: 4px; }
  .pill[aria-expanded="true"] .pill-chev { transform: rotate(180deg); }

  /* popover + join card: 05 dropdown, growing from the dock */
  .card { position: absolute; right: 0; bottom: 48px; width: 316px; background: var(--surface); border-radius: 14px;
    box-shadow: var(--panel-shadow); color: var(--c-text); overflow: hidden; }
  .card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 14px 14px 10px 16px; }
  .card-head h3 { margin: 0; font-size: 13px; font-weight: 600; line-height: 16px; color: var(--c-text); }
  .card-head p { margin: 2px 0 0; font-size: 12px; font-weight: 400; line-height: 15px; color: var(--c-text-mut); }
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
  .row .line .t-shimmer { font-weight: 500; }
  .row .edit { flex: none; width: 28px; height: 28px; border-radius: 60px; display: grid; place-items: center; color: var(--c-text-mut); transition: background 0.12s ease; }
  .row:hover .edit { background: var(--c-sec); }
  .divider { height: 1px; background: var(--c-line); margin: 0; }
  .invite { padding: 12px 14px 14px 16px; display: flex; flex-direction: column; gap: 8px; }
  .invite .lbl { font-size: 12px; color: var(--c-text-mut); font-weight: 400; line-height: 15px;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .invite .lbl b { color: var(--c-text); font-weight: 500; }
  .code-row { display: flex; gap: 6px; align-items: stretch; }
  .where { display: flex; align-items: center; gap: 6px; font-size: 11.5px; font-weight: 400; line-height: 15px; color: var(--c-text-faint);
    white-space: nowrap; min-width: 0; }
  .where > span:not(.where-dot) { flex: none; }
  .where a { color: var(--c-blue); text-decoration: none; font-weight: 500; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .where a:hover { text-decoration: underline; }
  .where-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--c-text-faint); flex: none; }
  .where-dot.is-cloud { background: var(--c-blue); box-shadow: 0 0 0 3px color-mix(in srgb, var(--c-blue) 18%, transparent); }
  code.cmd { flex: 1; min-width: 0; display: block; padding: 9px 10px; border-radius: 8px; background: var(--c-field-bg);
    font: 400 11.5px/15px var(--font-mono); color: var(--c-text);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; user-select: all; }

  /* join card */
  .join .body { padding: 2px 16px 16px; display: flex; flex-direction: column; gap: 14px; }
  .field { display: flex; flex-direction: column; gap: 6px; }
  .field > span { font-size: 12px; font-weight: 500; color: var(--c-text-mut); }
  .swatches { display: flex; gap: 8px; }
  .sw { width: 26px; height: 26px; border-radius: 50%; border: none; padding: 0; cursor: pointer; background: var(--c);
    box-shadow: inset 0 0 0 1px var(--c-hairline2); transition: transform var(--duration-fast) var(--ease-bounce), box-shadow var(--duration-quick) ease; }
  .sw:hover { transform: scale(1.1); }
  .sw[aria-checked="true"] { box-shadow: 0 0 0 2px var(--surface), 0 0 0 4px var(--c); }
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

  /* toasts: 32 banner stacking, Refine toast surface */
  .toasts { position: fixed; left: 50%; bottom: 24px; width: 0; height: 0; pointer-events: none; }
  /* Narrow windows: a wide toast would slide under the dock, so sit above it. */
  @media (max-width: 1000px) { .toasts { bottom: 84px; } }
  .toast .dot { width: 8px; height: 8px; border-radius: 50%; flex: none; }
  .toast b { font-weight: 500; }
  .toast.has-actions { pointer-events: auto; height: 40px; padding: 0 6px 0 12px; gap: 8px; }
  .t-btn[data-take="theirs"], .t-btn[data-offer="take"] { color: var(--c-blue); }
  .toast .muted { color: var(--c-text-mut); }

  /* ── comments: dock button (03 notification badge for unread) ── */
  .dock-row { display: flex; align-items: center; gap: 8px; }
  .dock-btn { position: relative; width: 40px; height: 40px; border: none; border-radius: 36px; display: grid; place-items: center; flex: none;
    background: var(--surface); color: var(--c-text); box-shadow: var(--shadow-btn); cursor: pointer;
    transition: background 0.12s ease, color 0.12s ease, scale 0.12s ease; animation: toast-rise var(--toast-open) var(--toast-ease) both; }
  .dock-btn:hover { background: var(--surface-h); }
  .dock-btn:active { scale: var(--press-scale); }
  .dock-btn[aria-pressed="true"] { background: var(--c-text); color: var(--surface); }
  .dock-btn[hidden] { display: none; }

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
    background: var(--surface); border-radius: 14px; box-shadow: var(--panel-shadow); }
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
    padding: 7px 10px; background: var(--c-field-bg); color: var(--c-text); font: 400 13px/18px var(--font);
    box-shadow: inset 0 0 0 1px transparent; transition: box-shadow var(--duration-quick) ease; }
  .composer textarea::placeholder { color: var(--c-text-faint); }
  .composer textarea:focus { box-shadow: inset 0 0 0 1px var(--c-blue), 0 0 0 3px var(--c-blue-bg-h); }
  .send { width: 32px; height: 32px; flex: none; border: none; border-radius: 50%; display: grid; place-items: center; cursor: pointer;
    background: var(--c-blue); color: #fff; box-shadow: var(--drop-btn); transition: opacity var(--duration-quick) ease, scale 0.12s ease; }
  .send:disabled { opacity: 0.35; cursor: default; }
  .send:not(:disabled):active { scale: var(--press-scale); }

  /* ── comments + activity panel (07 panel reveal, Refine side panel) ── */
  .panel { position: fixed; top: 12px; right: 12px; bottom: 68px; width: 340px; max-width: calc(100vw - 24px); display: flex; flex-direction: column;
    background: var(--surface); border-radius: 14px; box-shadow: var(--panel-shadow); }
  .p-head { display: flex; align-items: center; gap: 4px; padding: 10px 8px 8px 10px; }
  .p-tabs { flex: 1; margin-right: 4px; }
  .t-tab .n { font-size: 11px; color: var(--c-text-faint); font-variant-numeric: tabular-nums; }
  .p-filters { display: flex; gap: 6px; padding: 0 12px 8px; }
  .p-filters[hidden] { display: none; }
  .p-list { flex: 1; overflow-y: auto; padding: 0 6px 6px; display: flex; flex-direction: column; gap: 1px; scrollbar-width: thin; }
  .p-item { display: flex; gap: 10px; padding: 10px; border: none; border-radius: 10px; background: transparent; text-align: left;
    width: 100%; cursor: pointer; transition: background 0.12s ease; }
  .p-item:hover { background: var(--c-ghost-h); }
  .p-item:active { background: var(--c-ghost-a); }
  .p-item.is-open { background: var(--c-blue-bg); }
  .p-item.is-resolved { opacity: 0.6; }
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
  .p-empty span { font-size: 12.5px; font-weight: 400; line-height: 17px; color: var(--c-text-mut); }
  .p-foot { padding: 10px 14px 12px; border-top: 1px solid var(--c-line); font-size: 11.5px; font-weight: 400; color: var(--c-text-faint); }

  @media (prefers-reduced-motion: reduce) {
    .cursor, .tag, .pill, .dock-btn, .status, .status.is-in, .hl, .av, .sw, .pill-chev, .mychat input, .box, .pin-b, .pin-prev,
    .cursor.has-chat .tag .chat { transition: none !important; animation: none !important; }
  }
</style>
<div class="layer" id="hl-layer"></div>
<div class="layer"><div class="box is-sel" id="cm-sel"></div><div class="box" id="cm-hover"><span class="lbl"></span></div></div>
<div class="layer" id="cursor-layer"></div>
<div class="layer" id="agent-layer"></div>
<div class="layer"><div class="mychat" id="mychat"><input id="mychat-input" maxlength="120" placeholder="Say something" /></div></div>
<div class="cm-catch" id="cm-catch" aria-hidden="true"></div>
<div class="layer" id="pin-layer"></div>
<div class="thread t-dropdown" id="thread" data-origin="top-left" role="dialog" aria-label="Comment thread"></div>
<aside class="panel t-panel-slide" id="panel" data-open="false" data-phase="opening" aria-label="Comments and activity"></aside>
<div class="toasts t-stack" id="toasts"></div>
<div class="t-tt" id="tt" role="tooltip" data-show="false" aria-hidden="true"></div>
<div class="dock" id="dock">
  <div class="card popover t-dropdown" data-origin="bottom-right" id="popover" role="dialog" aria-label="People in this room"></div>
  <div class="card join t-dropdown" data-origin="bottom-right" id="join" role="dialog" aria-label="Join the live session"></div>
  <div class="dock-row">
    <button class="dock-btn" id="cbtn" aria-pressed="false" aria-label="Comments and activity" title="Comments and activity" hidden></button>
    <button class="pill" id="pill" aria-expanded="false" aria-haspopup="dialog"></button>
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
  const toastsEl = $("toasts");
  const ttEl = $("tt");
  const mychat = $("mychat");
  const mychatInput = $("mychat-input");

  (document.documentElement || document.body).appendChild(host);

  // ── state ──────────────────────────────────────────────────────────────────
  const peers = new Map(); // conn → { conn, user, page, anchor, el, x, y, shown, chatUntil }
  const agents = new Map(); // agent id → { msg, el, targets, x, y, ... }
  let myConn = null;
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
    const sub = agentLabel(user.agent);
    return `
      <svg class="arrow" viewBox="0 0 20 20"><path d="${ARROW_PATH}" fill="${esc(user.color)}"/></svg>
      <div class="tag" style="background:${esc(user.color)};color:${ink}">
        <span class="who-row"><span class="who">${esc(user.name)}</span>${sub ? `<span class="sub">${AGENT_PATHS[user.agent] ? agentIcon(user.agent, 11) : ""}${esc(sub)}</span>` : ""}</span>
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
  }
  function removePeer(conn) {
    const p = peers.get(conn);
    if (!p) return;
    if (p.el) {
      p.el.classList.remove("is-visible");
      const el = p.el;
      setTimeout(() => el.remove(), 250);
    }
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

  // Agent cursors are built once and updated in place, so the status badge
  // can morph from spinner to check (transitions.dev Pro) instead of being
  // replaced on every message.
  const CHECK_BADGE = `<span class="t-check-blur-wrap"><span class="t-check-badge" data-state="spinning" role="img" aria-label="In progress">
    <span class="t-check-ring" aria-hidden="true"></span><span class="t-check-arc" aria-hidden="true"></span>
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
      status: q(".status"), dot: q(".dot"), wrap: q(".t-check-blur-wrap"), badge: q(".t-check-badge"), txt: q(".txt") };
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

  function setHighlights(a) {
    const want = a.targets.length;
    while (a.hls.length < want) {
      const h = document.createElement("div");
      h.className = "hl";
      h.style.setProperty("--c", a.msg.user.color);
      hlLayer.appendChild(h);
      a.hls.push(h);
      requestAnimationFrame(() => h.classList.add("is-on"));
    }
    while (a.hls.length > want) {
      const h = a.hls.pop();
      h.classList.remove("is-on");
      setTimeout(() => h.remove(), 260);
    }
    a.hls.forEach((h) => {
      h.style.setProperty("--c", a.msg.user.color);
      h.classList.toggle("is-busy", busy(a.msg) && !REDUCED);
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
    a.hls.forEach((h) => { h.classList.remove("is-on"); setTimeout(() => h.remove(), 260); });
    setTimeout(() => a.el.remove(), 260);
    agents.delete(id);
    renderDock();
  }

  // ── frame loop: resolve anchors, glide cursors, place highlights ───────────
  let lastFrame = now();
  function frame() {
    const t = now();
    const dt = Math.min(64, t - lastFrame);
    lastFrame = t;
    const kHuman = REDUCED ? 1 : 1 - Math.exp(-dt / 50);
    const kAgent = REDUCED ? 1 : 1 - Math.exp(-dt / 130);
    const vw = innerWidth;
    const vh = innerHeight;

    for (const p of peers.values()) {
      if (p.user.id === me.id) continue;
      const onPage = p.cursorPath === path() && p.anchor;
      const pt = onPage ? pointFor(p.anchor) : null;
      if (!pt) {
        if (p.el && p.shown) { p.el.classList.remove("is-visible"); p.shown = false; }
        continue;
      }
      const el = ensurePeerEl(p);
      if (!p.shown) {
        if (!p.placed) { p.x = pt.x; p.y = pt.y; p.placed = true; }
        el.classList.add("is-visible");
        p.shown = true;
      }
      p.x += (pt.x - p.x) * kHuman;
      p.y += (pt.y - p.y) * kHuman;
      el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
      if (p.chatUntil && p.chatUntil < Date.now()) { p.chatUntil = 0; refreshPeerEl(p); }
    }

    const nowMs = Date.now();
    for (const a of agents.values()) {
      const m = a.msg;
      const age = nowMs - a.seenAt;
      const limit = m.state === "done" ? 25000 : m.state === "pointing" ? 60000 : 120000;
      if (age > limit) { dropAgent(m.id); continue; }
      let tx, ty;
      const first = a.targets[0];
      if (first && first.isConnected) {
        a.targets.forEach((el, i) => {
          const r = el.getBoundingClientRect();
          const h = a.hls[i];
          if (!h) return;
          h.style.transform = `translate3d(${(r.left - 4).toFixed(1)}px, ${(r.top - 4).toFixed(1)}px, 0)`;
          h.style.width = r.width + 8 + "px";
          h.style.height = r.height + 8 + "px";
        });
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
      if (!a.shown) {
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
  document.addEventListener("pointerleave", () => { mouse.inside = false; send({ t: "cursor", a: null, p: path() }); });
  addEventListener("blur", () => { mouse.inside = false; send({ t: "cursor", a: null, p: path() }); });
  setInterval(() => {
    if (!me.joined || !mouse.dirty || !mouse.inside) return;
    const t = now();
    if (t - lastSent < SEND_MS) return;
    lastSent = t;
    mouse.dirty = false;
    send({ t: "cursor", a: anchorAt(mouse.x, mouse.y), p: path() });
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
  function openChat() {
    mychatInput.style.background = me.color;
    mychatInput.style.color = inkFor(me.color);
    mychat.classList.add("is-open");
    mychatInput.value = "";
    mychatInput.focus();
  }
  function closeChat() { mychat.classList.remove("is-open"); mychatInput.blur(); }
  mychatInput.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") closeChat();
    if (e.key === "Enter") {
      const text = mychatInput.value.trim();
      if (text) send({ t: "chat", text });
      closeChat();
    }
  });
  mychatInput.addEventListener("blur", () => setTimeout(closeChat, 80));

  // ── toasts ─────────────────────────────────────────────────────────────────
  // transitions.dev banner stacking: the newest toast rises in at the front,
  // older ones step back (two stay visible behind it), and hovering the stack
  // spreads it so every button is reachable. Sticky toasts (with actions)
  // are never pushed out; passing ones are.
  let banners = []; // newest first
  function restack() {
    let i = 0;
    banners = banners.filter((b) => {
      if (i > 2 && !b.classList.contains("has-actions")) {
        b.classList.add("is-leaving");
        setTimeout(() => b.remove(), cssMs("--stack-close", 250) + 60);
        return false;
      }
      b.dataset.depth = String(Math.min(i, 2));
      i++;
      return true;
    });
  }
  function closeToast(el) {
    if (!el || !banners.includes(el)) return;
    banners = banners.filter((b) => b !== el);
    el.classList.add("is-closing");
    setTimeout(() => el.remove(), cssMs("--toast-close", 250) + 60);
    restack();
  }
  // ms === 0 → sticky (stays until closed by code).
  function toast(html, ms) {
    const el = document.createElement("div");
    el.className = "toast r-toast t-stack-banner is-enter";
    el.dataset.depth = "0";
    el.innerHTML = html;
    if (el.querySelector("button")) el.classList.add("has-actions");
    banners.unshift(el);
    toastsEl.appendChild(el);
    restack();
    void el.offsetWidth; // flush the rest pose, then release it
    el.classList.remove("is-enter");
    if (ms !== 0) setTimeout(() => closeToast(el), ms || 2600);
    return el;
  }
  let spreadT = 0;
  toastsEl.addEventListener("pointerover", () => { clearTimeout(spreadT); toastsEl.classList.add("is-spread"); });
  toastsEl.addEventListener("pointerout", () => { clearTimeout(spreadT); spreadT = setTimeout(() => toastsEl.classList.remove("is-spread"), 160); });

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
    return `<span class="av t-avatar ${a && busy(a.msg) ? "is-busy" : ""}" data-uid="${esc(u.id)}" style="background:${esc(u.color)};color:${ink};--ac:${esc(u.color)}" ${opts || ""}>
      ${esc(initials(u.name))}${a ? `<span class="badge" style="color:${AGENT_TINT[a.msg.agent.key] || "var(--c-text)"}">${agentIcon(a.msg.agent.key)}</span>` : ""}</span>`;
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
  function renderDock() {
    const list = people();
    if (!me.joined) {
      pill.innerHTML = `<span class="live ${connected ? "" : "is-off"}"></span><span class="pill-label" style="padding:0 6px 0 0">Join live session</span>`;
    } else {
      const shown = list.slice(0, 4);
      pill.innerHTML = `
        <span class="stack t-avatar-group">${shown.map((r) => avatar(r.user)).join("")}${list.length > 4 ? `<span class="more">+${list.length - 4}</span>` : ""}</span>
        <span class="live ${connected ? "" : "is-off"}" title="${connected ? "Connected" : "Reconnecting…"}"></span>
        <span class="pill-chev">${ICON_CHEV}</span>`;
      wireAvatarHover(pill.querySelector(".stack"));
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
        ? `${label} · <span class="t-shimmer" data-text="${esc(st)}">${esc(st)}</span>`
        : `${label} · ${esc(st)}`;
    }
    const ag = agentLabel(r.user.agent);
    const pg = r.self ? "" : r.pages[0] ? (r.pages[0] === path() ? "here" : "on " + r.pages[0]) : r.agentOnly ? "" : "";
    return [ag, pg].filter(Boolean).map(esc).join(" · ") || (r.self ? "You" : "Online");
  }

  function renderPopover() {
    const list = people();
    popover.innerHTML = `
      <div class="card-head">
        <div><h3>In this room</h3><p>Press <b>/</b> to chat · <b>C</b> to comment</p></div>
        <span class="count">${list.length} ${list.length === 1 ? "person" : "people"}</span>
      </div>
      <div class="list">
        ${list.map((r) => `
          <button class="row" data-uid="${esc(r.user.id)}" ${r.self ? 'data-self="1"' : ""}>
            ${avatar(r.user)}
            <span class="meta">
              <span class="name">${esc(r.user.name)}${r.self ? ' <span class="you">(you)</span>' : ""}</span>
              <span class="line">${rowLine(r)}</span>
            </span>
            ${r.self ? `<span class="edit" title="Edit">${ICON_PEN}</span>` : ""}
          </button>`).join("")}
      </div>
      ${syncRow()}
      <div class="divider"></div>
      <div class="invite">
        <span class="lbl"><b>Invite</b></span>
        <div class="code-row">
          <code class="cmd" title="${esc(fullJoin || CFG.joinCmd)}">${esc(fullJoin || CFG.joinCmd)}</code>
          <button class="btn-blue" id="copy">${ICON_COPY}Copy</button>
        </div>
        ${whereLine()}
      </div>`;
    popover.querySelector("#copy").addEventListener("click", copyInvite);
    const sw = popover.querySelector("#sync-switch");
    if (sw) sw.addEventListener("click", () => setSync(!(syncState && syncState.enabled)));
    popover.querySelectorAll(".row").forEach((b) => b.addEventListener("click", () => {
      if (b.dataset.self) { setPop(false); openJoin(true); return; }
      jumpTo(b.dataset.uid);
    }));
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

  // The invite with the room key (#k=…) never ships inside /mp.js; the helper
  // hands it out only to this machine's own pages.
  let fullJoin = null;
  let reach = CFG.reach || (CFG.cloud ? "cloud" : "network");
  // Who the invite works for: cloud relay, tunnel (any network), a tunnel
  // still starting, or the same network only.
  function whereLine() {
    if (reach === "cloud") return `<span class="where"><span class="where-dot is-cloud"></span>Cloud room · works from anywhere</span>`;
    if (reach === "anywhere") {
      return `<span class="where"><span class="where-dot is-cloud"></span><span>Works from anywhere ·</span><a href="${esc(CFG.upgrade)}" target="_blank" rel="noopener">Same link with Pro</a></span>`;
    }
    if (reach === "starting") return `<span class="where"><span class="where-dot"></span><span class="t-shimmer" data-text="Opening a tunnel for teammates anywhere…">Opening a tunnel for teammates anywhere…</span></span>`;
    return `<span class="where"><span class="where-dot"></span><span>Same network only ·</span><a href="${esc(CFG.upgrade)}" target="_blank" rel="noopener">Invite anyone with Pro</a></span>`;
  }
  // The invite (with its key) comes from /invite, never /mp.js. A tunnel's
  // address arrives a few seconds after start and changes if it restarts, so
  // it's fetched again until it settles.
  let inviteT = 0;
  function loadInvite() {
    if (me.temp) return Promise.resolve(fullJoin);
    if (fullJoin && reach !== "starting" && Date.now() - inviteT < 60000) return Promise.resolve(fullJoin);
    return fetch(CFG.helper + "/invite").then((r) => r.json()).then((j) => {
      const changed = j.joinCmd !== fullJoin || (j.reach && j.reach !== reach);
      fullJoin = j.joinCmd || null;
      if (j.reach) reach = j.reach;
      inviteT = Date.now();
      if (changed && popOpen) renderPopover();
      if (reach === "starting" && popOpen) setTimeout(loadInvite, 1500);
      return fullJoin;
    }).catch(() => null);
  }
  function copyInvite() {
    const done = () => toast(`<span class="dot" style="background:var(--c-success)"></span>Invite command copied`);
    loadInvite().then((cmd) => {
      const text = cmd || CFG.joinCmd;
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, done);
      else done();
    });
  }

  // ── live sync ──────────────────────────────────────────────────────────────
  let syncState = null;
  const seenNotices = new Set();
  const seenRecent = new Set();
  const conflictToasts = new Map();
  const offerToasts = new Map(); // teammate id → { el, sig }
  let syncPrimed = false;

  function syncRow() {
    if (me.temp) return "";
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
    fetch(CFG.helper + "/sync", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ on }) })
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
    fetch(CFG.helper + "/sync/offer", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ from, take }) })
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
    fetch(CFG.helper + "/sync/resolve", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ file, take }) })
      .then((r) => r.json()).then((j) => { if (j && "enabled" in j) { syncState = j; renderSync(); } }).catch(() => {});
  }

  function renderSync() {
    if (popOpen) renderPopover();
    const s = syncState || { conflicts: [], recent: [], notices: [] };
    // Conflicts: one sticky toast each, until resolved.
    const live = new Set((s.conflicts || []).map((c) => c.file));
    for (const [file, el] of conflictToasts) {
      if (!live.has(file)) { closeToast(el); conflictToasts.delete(file); }
    }
    for (const c of s.conflicts || []) {
      if (conflictToasts.has(c.file)) continue;
      const el = toast(`<span class="dot" style="background:#f5b400"></span><span><b>${esc(basename(c.file))}</b>&nbsp;changed by you and ${esc(c.from)}</span>
        <button class="btn-sec sm t-btn" data-take="mine">Keep mine</button><button class="btn-sec sm t-btn" data-take="theirs">Take theirs</button>`, 0);
      el.querySelectorAll("[data-take]").forEach((b) => b.addEventListener("click", () => resolveConflict(c.file, b.dataset.take)));
      conflictToasts.set(c.file, el);
    }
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
    if (me.temp || !me.joined || document.hidden) return;
    fetch(CFG.helper + "/sync").then((r) => r.json()).then((j) => {
      const before = JSON.stringify(syncState);
      syncState = j;
      if (JSON.stringify(j) !== before) renderSync();
    }).catch(() => {});
  }
  setInterval(pollSync, 1500);

  function setPop(open) {
    popOpen = open;
    if (open) { renderPopover(); setJoin(false); loadInvite(); pollSync(); if (cm.panel) setPanel(false); }
    dropdown(popover, open);
    pill.setAttribute("aria-expanded", String(open));
  }
  function setJoin(open) {
    joinOpen = open;
    dropdown(joinCard, open);
  }

  // transitions.dev avatar-group hover: lift with falloff, spring back.
  function wireAvatarHover(group) {
    if (!group || REDUCED) return;
    const items = [...group.querySelectorAll(".av")];
    const cs = getComputedStyle(host);
    const lift = parseFloat(cs.getPropertyValue("--avatar-lift")) || -4;
    const falloff = parseFloat(cs.getPropertyValue("--avatar-falloff")) || 0.45;
    const scale = parseFloat(cs.getPropertyValue("--avatar-scale")) || 1.05;
    items.forEach((el, i) => el.addEventListener("mouseenter", () => {
      items.forEach((o, j) => {
        o.style.transitionTimingFunction = "var(--avatar-ease-in)";
        o.style.setProperty("--shift", (lift * Math.pow(falloff, Math.abs(i - j))).toFixed(3) + "px");
        o.style.setProperty("--scale-active", i === j ? scale : 1);
      });
    }));
    group.addEventListener("mouseleave", () => items.forEach((o) => {
      o.style.transitionTimingFunction = "var(--avatar-ease-out)";
      o.style.setProperty("--shift", "0px");
      o.style.setProperty("--scale-active", 1);
    }));
  }

  let draft = null;
  function openJoin(editing) {
    draft = { name: me.name, color: me.color, agentChoice: me.agentChoice || "auto", picking: false };
    renderJoin(editing);
    setPop(false);
    setJoin(true);
    setTimeout(() => { const i = joinCard.querySelector("input"); if (i) { i.focus(); i.select(); } }, 60);
  }
  function renderJoin(editing) {
    joinCard.innerHTML = `
      <div class="card-head">
        <div><h3>${editing ? "Your cursor" : "Join live session"}</h3>
        <p>${editing ? "Changes show to everyone right away" : "Everyone in <b>" + esc(CFG.room) + "</b> sees your cursor"}</p></div>
      </div>
      <div class="body">
        <div class="preview" id="pv"></div>
        <label class="field"><span>Name</span><input class="r-input" id="nm" maxlength="32" value="${esc(draft.name)}" autocomplete="off" spellcheck="false" /></label>
        <div class="field"><span>Color</span>
          <div class="swatches" role="radiogroup" aria-label="Cursor color">
            ${PALETTE.map((c) => `<button class="sw" role="radio" aria-label="${c}" aria-checked="${c === draft.color}" data-c="${c}" style="--c:${c}"></button>`).join("")}
          </div>
        </div>
        <div class="field"><span>Your coding agent</span><div id="ag"></div></div>
        <button class="btn-blue full" id="go">${editing ? "Save" : "Join"}</button>
      </div>`;
    const pv = joinCard.querySelector("#pv");
    const paint = () => {
      pv.innerHTML = `<div class="cursor is-visible" style="position:relative">${cursorMarkup({ name: draft.name || "You", color: draft.color, agent: effectiveAgent(draft.agentChoice) })}</div>`;
    };
    paint();
    paintAgentField = () => { renderAgentField(); paint(); };
    renderAgentField();
    joinCard.querySelector("#nm").addEventListener("input", (e) => { draft.name = e.target.value; paint(); });
    joinCard.querySelector("#nm").addEventListener("keydown", (e) => { if (e.key === "Enter") commitJoin(); e.stopPropagation(); });
    joinCard.querySelectorAll(".sw").forEach((b) => b.addEventListener("click", () => {
      draft.color = b.dataset.c;
      joinCard.querySelectorAll(".sw").forEach((x) => x.setAttribute("aria-checked", String(x === b)));
      paint();
    }));
    joinCard.querySelector("#go").addEventListener("click", commitJoin);
  }
  // The agent field: what was detected (or picked), with "Change" opening a
  // picker for the cases detection can't see.
  let paintAgentField = () => {};
  function renderAgentField() {
    const el = joinCard.querySelector("#ag");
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
    const auto = draft.agentChoice === "auto";
    const key = effectiveAgent(draft.agentChoice);
    const label = AGENTS[key];
    el.innerHTML = `<div class="agent-row t-swap-in">
      ${label
        ? `<span class="spark" style="color:${AGENT_TINT[key] || "var(--c-text)"}">${agentIcon(key, 14)}</span><span class="what">${esc(label)} <i>· ${auto ? "detected" : "picked"}</i></span>`
        : `<span class="what none">None running in this project yet</span>`}
      <button class="change" type="button">${label ? "Change" : "Pick"}</button>
    </div>`;
    el.querySelector(".change").addEventListener("click", () => { draft.picking = true; paintAgentField(); });
  }

  // Keep the detected agent current: start Codex later and your cursor label
  // follows. Cheap (the helper caches detection for 5s).
  function pollAgents() {
    if (me.temp || document.hidden) return;
    fetch(CFG.helper + "/agents").then((r) => r.json()).then((j) => {
      const next = (j.running || []).filter((k) => AGENTS[k]);
      if (next.join() === running.join()) return;
      running = next;
      if (joinOpen && draft && !draft.picking) paintAgentField();
      const agent = effectiveAgent(me.agentChoice);
      if (agent === me.agent) return;
      me.agent = agent;
      if (me.joined) { send({ t: "user", user: publicUser() }); renderDock(); }
    }).catch(() => {});
  }
  setInterval(pollAgents, 4000);
  function commitJoin() {
    const wasJoined = me.joined;
    me.name = (draft.name || "").trim().slice(0, 32) || CFG.me.name || "Guest";
    me.color = draft.color;
    me.agentChoice = draft.agentChoice;
    me.agent = effectiveAgent(me.agentChoice);
    me.joined = true;
    colorPicked = true;
    if (!me.temp) {
      store.set("mp:me", { name: me.name, color: me.color, agentChoice: me.agentChoice, joined: true });
      fetch(CFG.helper + "/me", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: me.name, color: me.color, agentChoice: me.agentChoice }),
      }).catch(() => {});
    }
    setJoin(false);
    if (wasJoined) send({ t: "user", user: publicUser() });
    else connect();
    renderDock();
  }

  pill.addEventListener("click", () => {
    if (!me.joined) { joinOpen ? setJoin(false) : openJoin(false); return; }
    setPop(!popOpen);
  });
  document.addEventListener("pointerdown", (e) => {
    if (e.composedPath().includes(host)) return;
    if (popOpen) setPop(false);
    if (joinOpen && me.joined) setJoin(false);
  }, true);
  addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (popOpen) setPop(false);
    if (joinOpen) setJoin(false);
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
    unread: 0, awaitMine: 0, stagger: false,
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

  // ── pick mode ──
  function setCommentMode(on) {
    if (on && !me.joined) return;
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
        <button class="send" data-act="send" aria-label="Send" disabled>${ICON_UP}</button>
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
      <button class="ib" data-act="new" aria-label="Add a comment" title="Add a comment (C)">${ICON_PLUS}</button>
      <button class="ib" data-act="close-panel" aria-label="Close" title="Close">${ICON_X}</button>
    </div>
    <div class="p-filters">
      <button class="chip" aria-pressed="true" data-scope="page">This page</button>
      <button class="chip" aria-pressed="false" data-scope="all">All pages</button>
      <button class="chip" aria-pressed="false" data-act="resolved">${ICON_CHECK}Resolved</button>
    </div>
    <div class="p-list"></div>
    <div class="p-foot">Press <kbd>C</kbd> to comment on anything · <kbd>Esc</kbd> to cancel</div>`;
  const pq = (sel) => panelEl.querySelector(sel);
  const pTabs = pq(".p-tabs");
  const pList = pq(".p-list");
  // The dock button and its unread badge (03 notification badge).
  cbtn.innerHTML = `${ICON_COMMENT}<span class="t-badge" data-open="false"><span class="t-badge-dot"></span></span>`;
  const badge = cbtn.querySelector(".t-badge");
  const badgeDot = cbtn.querySelector(".t-badge-dot");

  let panelT = 0;
  const shownKeys = new Set(); // list items already on screen (new ones rise in)
  function setPanel(open) {
    if (open === cm.panel) return;
    cm.panel = open;
    if (open && cm.tab === "comments") cm.unread = 0;
    if (open) { setPop(false); cm.stagger = true; }
    clearTimeout(panelT);
    panelEl.dataset.phase = open ? "opening" : "closing";
    panelEl.dataset.open = String(open);
    if (!open) {
      // Once out, rest at the far distance again so the next open travels it.
      panelT = setTimeout(() => {
        panelEl.style.transition = "none";
        panelEl.dataset.phase = "opening";
        void panelEl.offsetWidth;
        panelEl.style.transition = "";
      }, cssMs("--panel-close-dur", 350));
    }
    renderPanel();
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
    return `<button class="p-item" ${clickable ? `data-thread="${esc(a.thread)}"` : 'tabindex="-1" style="cursor:default"'}>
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
    badge.dataset.open = String(cm.unread > 0);
    if (cm.unread) badgeDot.textContent = cm.unread > 99 ? "99+" : String(cm.unread);
    if (!cm.panel) return;
    const open = [...threads.values()].filter((t) => !t.resolved).length;
    pTabs.style.setProperty("--i", cm.tab === "comments" ? 0 : 1);
    pTabs.querySelectorAll(".t-tab").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === cm.tab)));
    pq(".t-tab .n").textContent = open ? String(open) : "";
    pq('[data-act="new"]').classList.toggle("is-on", cm.mode);
    pq(".p-filters").hidden = cm.tab !== "comments";
    pq('[data-scope="page"]').setAttribute("aria-pressed", String(cm.scope === "page"));
    pq('[data-scope="all"]').setAttribute("aria-pressed", String(cm.scope === "all"));
    pq('[data-act="resolved"]').setAttribute("aria-pressed", String(cm.resolved));
    // Items: keyed, so only what is new rises in (18 texts reveal); opening
    // the panel or switching view staggers the whole list.
    let items;
    if (cm.tab === "comments") {
      items = [...threads.values()]
        .filter((t) => (cm.scope === "all" || t.page.path === path()) && (cm.resolved || !t.resolved))
        .sort((a, b) => lastAt(b) - lastAt(a))
        .map((t) => ({ key: `t:${t.id}:${t.comments.length}`, html: threadItem(t) }));
    } else {
      items = activity.slice().reverse()
        .map((a) => ({ key: `a:${a.at}:${a.kind}:${a.by && a.by.id}`, html: activityItem(a) }))
        .filter((x) => x.html);
    }
    const stagger = cm.stagger;
    cm.stagger = false;
    if (stagger) shownKeys.clear();
    let n = 0;
    const html = items.map((x) => {
      const fresh = !REDUCED && !shownKeys.has(x.key) && (stagger ? n < 12 : true);
      const d = stagger ? n++ : 0;
      shownKeys.add(x.key);
      return fresh ? x.html.replace('class="p-item', `style="--d:${d}" class="t-reveal p-item`) : x.html;
    }).join("");
    const empty = cm.tab === "comments"
      ? `<div class="p-empty"><b>${threads.size ? "Nothing here" : "No comments yet"}</b><span>Press <kbd>C</kbd>, then click anything on the page to leave a comment pinned to it.</span></div>`
      : `<div class="p-empty"><b>No activity yet</b><span>Comments, agent edits and people joining show up here.</span></div>`;
    const next = items.length ? html : empty;
    if (pList._html !== next) {
      const scroll = stagger ? 0 : pList.scrollTop;
      pList.innerHTML = next;
      pList._html = next;
      pList.scrollTop = scroll;
    }
  }
  panelEl.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("button");
    if (!b) return;
    if (b.dataset.tab) { if (b.dataset.tab === cm.tab) return; cm.tab = b.dataset.tab; cm.stagger = true; if (cm.tab === "comments") cm.unread = 0; renderPanel(); return; }
    if (b.dataset.scope) { if (b.dataset.scope === cm.scope) return; cm.scope = b.dataset.scope; cm.stagger = true; renderPanel(); return; }
    if (b.dataset.thread) { openThread(b.dataset.thread, true); return; }
    if (b.dataset.act === "resolved") { cm.resolved = !cm.resolved; cm.stagger = true; renderPanel(); renderPins(); }
    else if (b.dataset.act === "new") setCommentMode(!cm.mode);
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
        if (!(cm.panel && cm.tab === "comments")) cm.unread += added;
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
  function connect() {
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
    ws.onclose = () => {
      connected = false;
      for (const conn of [...peers.keys()]) removePeer(conn);
      renderDock();
      retry();
    };
    ws.onerror = () => {};
  }
  function retry() {
    setTimeout(connect, backoff);
    backoff = Math.min(backoff * 2, 8000);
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
        (m.peers || []).forEach((p) => { if (p.conn !== myConn) peers.set(p.conn, { ...p, anchor: p.cursor, cursorPath: p.page && p.page.path }); });
        (m.agents || []).forEach(applyAgent);
        activity = m.activity || [];
        threads.clear();
        renderDock();
        break;
      case "threads":
        (m.threads || []).forEach((t) => threads.set(t.id, t));
        if (m.done) { renderPins(); renderPanel(); openPendingThread(); }
        break;
      case "thread":
        onThread(m);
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
          const ag = agentLabel(m.peer.user.agent);
          toast(`<span class="dot" style="background:${esc(m.peer.user.color)}"></span><b>${esc(m.peer.user.name)}</b>&nbsp;joined${ag ? " with " + esc(ag) : ""}`);
        }
        renderDock();
        break;
      case "leave":
        if (m.role === "browser") { removePeer(m.conn); renderDock(); }
        break;
      case "cursor": {
        const p = peers.get(m.conn);
        if (!p) break;
        p.anchor = m.a;
        p.cursorPath = m.p;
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
        break;
      }
      case "chat": {
        const p = peers.get(m.conn);
        if (!p) break;
        p.chat = m.text;
        p.chatUntil = Date.now() + 5000;
        ensurePeerEl(p);
        refreshPeerEl(p);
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
        if (m.t === "welcome") {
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
