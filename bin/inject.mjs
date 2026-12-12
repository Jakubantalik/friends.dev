// Adds the overlay's <script> tag to your app while multiplayer runs, and
// takes it out again when you stop, leaving the file byte-for-byte as it was.
//
// Plain HTML pages (Vite, SvelteKit's app.html, Create React App…) get a
// <script> before </body>. Next.js, Remix and React Router get one JSX line in
// the root layout, and Astro one line in its base layout. Those lines only
// render in development, so a tag committed by mistake never ships.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, extname } from "node:path";

const HTML_START = "<!-- multiplayer:start -->";
const HTML_END = "<!-- multiplayer:end -->";
const CODE_START = "{/* multiplayer:start (dev only, removed when you stop) */}";
const CODE_END = "{/* multiplayer:end */}";

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const HTML_RE = new RegExp(`${esc(HTML_START)}[\\s\\S]*?${esc(HTML_END)}\\n`, "g");
const CODE_START_RE = "\\{\\/\\* multiplayer:start[^*]*\\*\\/\\}";
// A block of whole lines (the usual case), or the inline form used when
// </body> shares its line with other code.
const CODE_BLOCK_RE = new RegExp(`^[ \\t]*${CODE_START_RE}\\r?\\n[\\s\\S]*?${esc(CODE_END)}\\r?\\n`, "gm");
const CODE_INLINE_RE = new RegExp(`${CODE_START_RE}[\\s\\S]*?${esc(CODE_END)}`, "g");

const HTML_PAGES = ["index.html", "public/index.html", "src/index.html", "app/index.html"];
const jsx = (...bases) => bases.flatMap((b) => ["tsx", "jsx", "js"].map((x) => `${b}.${x}`));

// Checked in order; the first framework found in package.json decides.
export const FRAMEWORKS = [
  { name: "Next.js", deps: ["next"], files: jsx("app/layout", "src/app/layout", "pages/_document", "src/pages/_document") },
  { name: "Remix / React Router", deps: ["@react-router/dev", "@remix-run/react", "@remix-run/dev"], files: jsx("app/root") },
  { name: "SvelteKit", deps: ["@sveltejs/kit"], files: ["src/app.html"] },
  { name: "Astro", deps: ["astro"], files: ["src/layouts/Layout.astro", "src/layouts/BaseLayout.astro", "src/layouts/Base.astro"] },
  { name: "Nuxt", deps: ["nuxt"], files: [] },
];

function readDeps(cwd) {
  try {
    const pkg = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8"));
    return { ...pkg.dependencies, ...pkg.devDependencies };
  } catch {
    return {};
  }
}

export const styleOf = (file) => {
  const ext = extname(file).toLowerCase();
  if (ext === ".html" || ext === ".htm") return "html";
  if (ext === ".astro") return "astro";
  return "jsx";
};

// Which file gets the tag. `file` is null when the framework needs a manual
// step (Nuxt, or a project without the usual root file).
export function findTarget(cwd, explicit) {
  const deps = readDeps(cwd);
  const fw = FRAMEWORKS.find((f) => f.deps.some((d) => d in deps));
  if (explicit) return { file: resolve(cwd, explicit), framework: fw?.name || null };
  if (fw) {
    const hit = fw.files.find((f) => existsSync(join(cwd, f)));
    return { file: hit ? join(cwd, hit) : null, framework: fw.name };
  }
  const page = HTML_PAGES.find((f) => existsSync(join(cwd, f)));
  return { file: page ? join(cwd, page) : null, framework: null };
}

const scriptSrc = (port) => `http://localhost:${port}/mp.js`;
const htmlTag = (port) => `<script src="${scriptSrc(port)}" defer></script>`;
const jsxTag = (port) => `{process.env.NODE_ENV === "development" && <script async src="${scriptSrc(port)}" />}`;
const astroTag = (port) => `{import.meta.env.DEV && <script is:inline async src="${scriptSrc(port)}"></script>}`;

// Removes every tag this tool added, whatever the file type.
export function stripOverlay(text) {
  return text.replace(HTML_RE, "").replace(CODE_BLOCK_RE, "").replace(CODE_INLINE_RE, "");
}

// The text with the tag added (any old one removed first), or null when a
// layout has no </body> to put it in front of. Live sync uses this too, to put
// your own tag (your port) back into a teammate's version of the file.
export function addOverlay(source, style, port) {
  const text = stripOverlay(source);

  if (style === "html") {
    const tag = `${HTML_START}\n${htmlTag(port)}\n${HTML_END}`;
    return /<\/body>/i.test(text) ? text.replace(/<\/body>/i, (m) => `${tag}\n${m}`) : `${text}${tag}\n`;
  }

  const at = text.search(/<\/body>/);
  if (at < 0) return null;
  const expr = style === "astro" ? astroTag(port) : jsxTag(port);
  const lineStart = text.lastIndexOf("\n", at - 1) + 1;
  const indent = text.slice(lineStart, at);
  let out;
  if (/^[ \t]*$/.test(indent)) {
    // </body> starts its line: add three lines, indented one level deeper.
    const child = indent + (indent.includes("\t") ? "\t" : "  ");
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    const block = `${child}${CODE_START}${eol}${child}${expr}${eol}${child}${CODE_END}${eol}`;
    out = text.slice(0, lineStart) + block + text.slice(lineStart);
  } else {
    out = text.slice(0, at) + CODE_START + expr + CODE_END + text.slice(at);
  }
  return out;
}

// Adds the tag to a file. Returns false (and leaves the file alone) when a
// layout has no </body> to put it in front of.
export function injectOverlay(file, port) {
  if (!existsSync(file)) return false;
  const out = addOverlay(readFileSync(file, "utf8"), styleOf(file), port);
  if (out == null) return false;
  writeFileSync(file, out);
  return true;
}

export function removeOverlay(file) {
  if (!file || !existsSync(file)) return false;
  const text = readFileSync(file, "utf8");
  if (!text.includes("multiplayer:start")) return false;
  writeFileSync(file, stripOverlay(text));
  return true;
}

// Every known file that still holds a tag (for `stop`).
export function injectedFiles(cwd) {
  const all = new Set([...HTML_PAGES, ...FRAMEWORKS.flatMap((f) => f.files)]);
  return [...all]
    .map((f) => join(cwd, f))
    .filter((f) => existsSync(f) && readFileSync(f, "utf8").includes("multiplayer:start"));
}

// What to add by hand when the tag can't go in automatically.
export function manualSteps(framework, port) {
  switch (framework) {
    case "Next.js":
      return { where: "the <body> of app/layout.tsx (or pages/_document.tsx)", code: jsxTag(port) };
    case "Remix / React Router":
      return { where: "the <body> of app/root.tsx", code: jsxTag(port) };
    case "Astro":
      return { where: "the <body> of your base layout", code: astroTag(port) };
    case "Nuxt":
      return {
        where: "nuxt.config.ts, inside defineNuxtConfig({ … })",
        code: `$development: { app: { head: { script: [{ src: "${scriptSrc(port)}", async: true }] } } },`,
      };
    default:
      return { where: "your app's HTML before </body> (dev only)", code: htmlTag(port) };
  }
}
