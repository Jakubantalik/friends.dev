# Friends.dev

Live multiplayer for your running localhost app. Everyone in the room gets a
colorful cursor labeled with **their name and their coding agent**, and every
agent gets **its own cursor** that glides to the element it is editing.

- **People cursors**: `Anna · Codex`. The cursor is tied to the element under the pointer, so it lands on the same button for everyone, whatever their window size.
- **Agent cursors**: `✦ Claude Code · Jakub`, plus a status line (`Editing Hero.tsx`, `✓ Edited Hero.tsx`). The matching elements get an outline in the owner's color.
- **Cursor chat**: press `/`, type, press Enter.
- **Comments**: press `C`, click any element, type. The comment is pinned to that element for everyone, like in Figma.
- **Comments and activity panel**: every thread on the page (or all pages), plus a log of comments, agent edits and people joining.
- **Presence dock**: shows who's here, what each agent is doing, and an invite command you can copy.

Each person uses their own Claude Code, Codex or Cursor on their own machine, with their own subscription. Nothing is shared except cursors and activity.

## Quick start

```bash
# in your project folder: starts a room and adds the overlay to your app
npx friends.dev

# try it alone: two simulated teammates (Anna on Codex, Leo on Cursor)
npx friends.dev --bots
```

The first time you start a room, the CLI opens your browser to create a free account: your email and an emailed code, once per machine. The key is saved and the room starts. See [Accounts](#accounts).

Open your app. A small card asks for your name, color and agent. These are prefilled from `git config user.name` and the agent running in the folder. Click **Join**.

Invite teammates by sending the command from the dock (or the terminal). They run it in **their own copy** of the project, on any network:

```bash
npx friends.dev join https://quiet-river-maple-lamp.trycloudflare.com/r/coral-1a2b3c4d5e#k=…
```

The room gets a public address through a free Cloudflare tunnel, so teammates don't need to be on your wifi. See [Local rooms](#local-rooms-free-and-cloud-rooms-pro--business).

Press Ctrl-C to stop. The injected `<script>` tag is removed and your file is restored exactly. If the CLI was killed before it could clean up, `npx friends.dev stop` removes the tag.

### Which file gets the overlay

The CLI reads `package.json` to find your framework and adds one tag to its root file:

| Framework | File | What's added |
|---|---|---|
| Next.js (App Router) | `app/layout.tsx` or `src/app/layout.tsx` (`.jsx`, `.js`) | a JSX line before `</body>`, rendered only when `NODE_ENV` is `development` |
| Next.js (Pages Router) | `pages/_document.tsx` or `src/pages/_document.tsx` | the same JSX line |
| Remix, React Router 7 | `app/root.tsx` | the same JSX line |
| Astro | `src/layouts/Layout.astro` (or `BaseLayout.astro`, `Base.astro`) | `{import.meta.env.DEV && <script is:inline …>}` before `</body>` |
| SvelteKit | `src/app.html` | a `<script>` before `</body>` |
| Vite, Create React App, plain HTML | `index.html`, `public/index.html`, `src/index.html`, `app/index.html` | a `<script>` before `</body>` |
| Nuxt | none, the CLI prints a `$development` block for `nuxt.config.ts` | |

In React and Astro projects the tag only renders in development, so if it's committed by mistake it never reaches production. In a monorepo, run the CLI from the app's folder or point at the file with `--page apps/web/app/layout.tsx`. If the CLI can't add the tag (no `</body>` in the layout, or a Pages Router app without `_document`), it prints the line to paste instead. The bookmarklet on the status page works on any localhost page.

### Not published yet: run from this folder

```bash
npm install
node /path/to/friends.dev/bin/cli.mjs            # or: npm link, then `friends`
```

To see the bundled demo, run `npm run demo:app` (it serves `demo/` on :5173) and `npm run demo` (room + bots, injected into `demo/index.html`).

## Live sync: everyone's app shows everyone's changes

With live sync on, each person's file edits stream to the room, and the other helpers write them into their own copies. Every dev server hot-reloads, so when Anna's Codex changes `Hero.tsx`, your page updates within a second or two. Her agent cursor then lands on the new element.

```bash
npx friends.dev --sync                 # host, sync on from the start
npx friends.dev join <invite> --sync   # teammate
```

It's **off by default**, because it writes teammates' code into your project and your dev server runs it. Turn it on or off any time with the **Live sync** switch in the dock, and only use it with people you trust.

**How an update is applied.** Each update carries a hash of the version it was made on (its base):

| Your copy of the file | What happens |
|---|---|
| still the base version | their version is written (fast-forward) |
| you changed other lines | three-way merge with `git merge-file`; both edits kept, everyone converges |
| you changed the same lines | yours is kept, and both of you get a toast with **Keep mine** or **Take theirs**; the choice goes to the whole room |

Each helper keeps the last 12 versions of every file it touches. That way, two edits made at the same moment still find their common base and merge. The newest 4 are saved in `~/.friends.dev/sync/`, on your machine only, so merges still work after a restart. Only versions your own file really had count as a base, so a merge can't quietly undo a teammate's change.

**What never syncs:**
- git operations: checkout, pull, reset, stash and commit, detected from `.git/HEAD` and related files
- bursts of more than 25 files at once (formatters, codegen)
- dotfiles and `.env`, files named like secrets or credentials, lockfiles, `node_modules`, build output, `.git`
- files over 384 KB
- each person's injected overlay tag: the `<script>` in an HTML page, or the dev-only line in a Next.js, Remix or Astro layout. Each person keeps their own (with their own port).

If `package.json` dependencies change, you get a toast telling you to run install.

**Catching up after being away.** Live sync only reaches helpers that are connected; nothing is stored in between. So when you join, or turn sync on, everyone with sync on offers you what they changed since their last commit (outside git: since their helper started). Nothing is written yet. A toast says **Anna has 3 changes for you**, with **Get them** or **Not now** (hover it to see the files). Taking them works like any update: a fast-forward, a merge with your own changes, or a conflict toast. If Anna is on another commit, the toast says so: pull first, or some files will conflict. **Not now** stays not now until you restart. Over 100 changed files isn't work in progress, so it isn't offered: share it through git. Teammates have to be online to offer, so for anything you need later, commit and push.

**Git is still the source of truth.** Live sync covers what isn't committed yet. Commit, push and pull as usual.

**Pages without hot reload** (a plain static server) reload by themselves when synced code lands, and keep the scroll position.

**Encryption.** Every update is AES-256-GCM encrypted with the room key in the invite link's `#k=…` part. That part of a URL never reaches a server, so the cloud relay only passes along bytes it can't read. Only helpers receive sync messages; browser tabs never do.

## Comments and activity

Press **C** (or **+** in the panel), hover the page, and click the element you mean. The element under the pointer is outlined and labelled as you hover (`button “Start for free”`). Write a comment and press Enter.

- **Pins**: each thread is a pin on its element, anchored the same way cursors are, so it stays on the same button at any window size. Hover a pin to preview it, and click it to open the thread. While a thread is open, its element is outlined in the author's color.
- **Threads**: anyone can reply and resolve, and you can delete your own comments. Deleting the first comment deletes the whole thread.
- **Panel**: the button next to the dock opens it.
  - **Comments** lists threads on this page or all pages, with resolved ones optional. Click a thread to scroll to it; threads on other pages navigate there and open.
  - **Activity** is the room's log: comments, replies, resolves, agent edits (`Leo's Cursor edited Button.tsx`) and people joining.
  - A badge counts new comments from others while the panel is closed.
- **Agents**: with the MCP server added, an agent can read the open threads and reply as itself (`Jakub's Claude Code: Done, padding is now 12px`). It can also resolve a thread when the request is handled. See the tools below.
- **Storage**: a local room saves its comments to `~/.friends.dev/rooms/<room>.json`, so they survive restarts. A cloud room keeps them in its Durable Object until the room expires.

## Design and motion

The overlay, the invite page and the reference page all use the Refine design system from transitions.dev. Everything is served by your own helper, so nothing loads from a CDN:

- `http://localhost:7340/design` is a reference page with the colors, controls and every animation, in light and dark (it follows your system setting).
- `/design/refine.css` holds the tokens (color, type, shadows, motion), the components and the recipe classes. The helper also inlines it into `/mp.js`, because the overlay lives in a shadow root.
- `/design/fonts/InterVariable-latin.woff2` is Inter (variable, Latin subset, 67 KB, SIL Open Font License, see `OFL.txt`). The overlay registers it as "Refine Inter", so it never clashes with your app's own fonts.

Every transition is a transitions.dev recipe, with its timing read from the tokens:

| Recipe | Used for |
|---|---|
| Spinner to check morph (Pro) | Agent status: a spinner while the agent works, a check when it's done |
| Smoky dissolve (Pro) | Deleting a comment thread: its pin dissolves into smoke |
| 05 Menu dropdown | People popover, join card, comment thread card |
| 07 Panel reveal (Refine side panel) | Comments and activity panel |
| 16 Tabs sliding | Comments / Activity tabs, coding-agent picker |
| 27 Toggle | Live sync switch |
| 17 Tooltip | Avatar tooltips; the tooltip moves from one avatar to the next |
| 32 Banner stacking + 22 Toast | All toasts; hover the stack to spread it |
| 03 Notification badge | Unread comments, and pins popping in |
| 11 Avatar group hover | Avatars in the dock |
| 15 Shimmer text | What an agent is doing right now |
| 04 Text states swap | Cursor chat, agent status changes, Copy → Copied |
| 18 Texts reveal | New comments, panel items, the invite page |
| 01 Card resize | Pin preview, element outlines, cursor chat tags |
| 21 Accordion (chevron) | The dock chevron |

The Pro package has 11 recipes and none of them is a dropdown, panel, toast or tooltip, so those come from the base transitions.dev library. The Pro ones are used where they fit. With reduced motion on, everything appears and disappears without moving.

## Local rooms (free) and cloud rooms (Pro / Business)

| | Local room | Cloud room |
|---|---|---|
| Start | `npx friends.dev` | `npx friends.dev --cloud` |
| Who can join | anyone with the link, through a Cloudflare tunnel | anyone with the link |
| Invite link | new address each time you start | same link every time |
| Runs on | the host's laptop | Cloudflare (one Durable Object per room) |
| Host leaves | room ends | room stays open 12h for whoever is still in it |
| Price | free, with a free account | needs a paid Transitions license; **joining is always free** |

### The tunnel (local rooms)

A local room opens a [Cloudflare quick tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/) when it starts. Your laptop gets a temporary `https://….trycloudflare.com` address, and the invite uses it. No Cloudflare account is needed.

- **cloudflared**: the tunnel runs Cloudflare's own `cloudflared` program. If it isn't installed (`brew install cloudflared`), the CLI downloads the official build once from github.com/cloudflare/cloudflared into `~/.friends.dev/bin`.
- **What the tunnel reaches**: a separate port on `127.0.0.1` that serves only the room socket, this room's invite page, the design files and `/health`. Everything else is a 404, so config, who's here, agent and sync controls, the comments API and MCP can't be reached through it.
- **The address changes** each time you start, and if the tunnel drops and comes back. The CLI prints the new invite, and the dock always shows the current one.
- **Quick tunnels** are a free Cloudflare service with no uptime guarantee. For a link that never changes and a room that stays open after you stop, use a cloud room.
- **`--no-tunnel`**: no tunnel; teammates must be on your network (`http://192.168.1.20:7340/r/…`).

### Accounts

Hosting a room, local or cloud, needs an account. Joining never does. The account is the same `tra_…` license key as Transitions Agent, on the same account API (`api.transitions.dev`), so anyone already signed in to Transitions Agent is signed in here too.

- **Free account**: hosts local rooms.
- **Pro or Business**: also hosts cloud rooms. Only the host pays.

```bash
npx friends.dev                # first run: opens the browser to sign up, then starts the room
npx friends.dev login          # or sign up / sign in on its own
npx friends.dev login tra_…    # or paste the key from the sign-up email
npx friends.dev logout         # forget the saved key
```

**Sign-up flow.** The CLI asks the account API for a pending session (`POST /agent/signup/start`) and opens `friends.dev/signup.html?code=…`. There you type your email; the API emails a one-time code (`POST /agent/signup`), and the page sends it back (`POST /agent/signup/verify`). Only then does the waiting CLI get the key (`GET /agent/signup/poll`), so typing someone else's address gets you nothing. Without a `code` in the URL (from the site's own buttons), the page creates the account and the key arrives by email.

**Checking the key.** Before hosting, the CLI asks the relay whether the key belongs to a live account (`POST /v1/license`, any plan). Only a clear "no" stops it; when the relay can't be reached the room starts anyway, so local rooms keep working offline. A key that's been revoked is forgotten and the CLI signs you in again.

The CLI looks for the key in this order: `--key`, then `TRANSITIONS_LICENSE`, then `TRANSITIONS_AGENT_LICENSE`, then a saved login, then `~/.transitions-agent.json`. A Free key asking for `--cloud` gets a short upgrade message, and the CLI suggests a local room instead.

Each project keeps its cloud room, so the invite link stays the same across restarts. While it runs, the CLI renews the room every 10 minutes. Once nobody renews it, the room expires 12 hours after the last renewal.

### Cloud rooms

Cloud rooms run on the hosted relay at `multiplayer.transitions.dev`, a Cloudflare Worker with a Durable Object for each room (the relay itself is closed source). It speaks the same protocol as the local room (`server/protocol.mjs`) and checks page origins the same way (`server/origins.mjs`).

The relay stores no source code. Each room holds:
- its owner, as a SHA-256 hash of the license
- an expiry
- the last agent activity, kept 90 seconds
- the room's comments and activity log, deleted with the room when it expires

Cursor moves are forwarded and never written down.

## How agent cursors find the element

No build plugin is needed. When a file changes, the local helper diffs it and sends hints. The overlay matches those hints against the live page, in this order:

1. An explicit target from the MCP tool (a CSS selector or the element's visible text).
2. React, Vue or Svelte dev metadata: the component name from the file (`Hero.tsx` becomes `Hero`), or the source file itself.
3. Changed CSS rules (for `.css`, `.scss` and similar files).
4. Changed ids, text strings and class names. The old text is included too, so the cursor can land before the hot reload.
5. Name heuristics: `#hero`, `.hero`, `[data-component=Hero]`, and `Nav.tsx` matching `<nav>`.

If nothing on the current page matches (a server file, say), the edit appears in the dock and as a toast. When the target is scrolled out of view, the agent cursor pins to the edge with ↑ or ↓. Click it to scroll there.

The edit is attributed to whichever agent CLI (`claude`, `codex`, `cursor-agent` or Grok Build's `grok`) is running in the project folder. The join card shows that detected agent; use **Change** only when detection can't see your agent (Cursor's in-editor agent, for example).

## Let your agent steer its cursor (optional)

```bash
claude mcp add friends -- npx friends.dev mcp --agent claude
codex  mcp add friends -- npx friends.dev mcp --agent codex
```

For Cursor, add the same command with `--agent cursor` under Settings → MCP.

| Tool | What it does |
|---|---|
| `multiplayer_who` | Lists who's in the room and what each agent is editing. Check it before you touch shared files. |
| `multiplayer_point` | Moves your agent cursor to an element (`selector` or `text`), with a `message`. |
| `multiplayer_status` | Shows a status line under your agent cursor. |
| `multiplayer_comments` | Lists the comment threads pinned on the live app: page, element (with a CSS selector) and the conversation. |
| `multiplayer_reply` | Replies to a thread as your agent, and can resolve it. |

The same actions are plain HTTP on the helper: `POST /agent/point`, `POST /agent/status`, `GET /who`, `GET /comments`, `POST /comments/reply`, `POST /comments/resolve`.

## Options

| Flag | Default | |
|---|---|---|
| `--page <file>` | found from your framework (see [Which file gets the overlay](#which-file-gets-the-overlay)) | file to add the overlay to; `.tsx`/`.jsx`/`.astro` files get the dev-only line |
| `--no-inject` | | don't touch files; the CLI prints the line for your framework to paste, or use the bookmarklet on the status page |
| `--port <n>` | `7340` | local helper port (falls back to the next free one) |
| `--name <name>` | git user.name | your display name |
| `--sync` | off | live sync on from the start (also a switch in the dock) |
| `--bots` | | add simulated teammates |
| `--new` | | start a fresh room (new invite link) |
| `--no-tunnel` | tunnel on | no Cloudflare tunnel: teammates must be on your network |

Status page: `http://localhost:7340`. For testing with several tabs on one machine, open the app with `?mp-as=Mia&mp-agent=codex` to give that tab a temporary identity.

## Pieces

| File | Role |
|---|---|
| `bin/cli.mjs` | `start`, `join`, `stop`, `mcp` |
| `bin/inject.mjs` | finds your framework's root file; adds and removes the overlay tag |
| `server/helper.mjs` | local helper: serves `/mp.js`, hosts or joins the room, HTTP API for agents |
| `server/protocol.mjs` | room protocol shared by the local room and the cloud relay |
| `server/room.mjs` | local WebSocket room (inside the host's helper) |
| `server/cloud.mjs` | accounts and cloud rooms: license lookup and check, browser sign-up, create/renew |
| `server/tunnel.mjs` | Cloudflare quick tunnel for local rooms (finds or downloads `cloudflared`) |
| `server/origins.mjs` | which page origins may join a room (shared by helper and relay) |
| `server/sync.mjs` | live sync: encryption, fast-forward, three-way merge, conflicts, catch-up |
| `server/watch.mjs` | file watcher plus diff into element hints |
| `server/agents.mjs` | detects `claude`, `codex`, `cursor-agent` and `grok` running in the folder |
| `server/mcp.mjs` | stdio MCP server |
| `server/bots.mjs` | simulated teammates |
| `client/mp.js` | the overlay (vanilla JS, shadow DOM) |
| `client/design/` | Refine design system: `refine.css`, the Inter font, the `/design` reference page (see [NOTICE.md](NOTICE.md)) |
| `client/motion/smoky-dissolve.js` | canvas driver for the Pro smoky dissolve (see [NOTICE.md](NOTICE.md)) |
| `client/landing.html` | status and invite page |

## Network and privacy

- **What other machines can reach.** The host's helper listens on the local network (`0.0.0.0:7340`) so teammates can reach the room. Other machines get only the room's WebSocket, the invite page and its static design files (`/design`). The tunnel reaches a second, public-only port with just those routes. Requests that carry proxy headers (`Cf-Connecting-Ip`, `X-Forwarded-For`, `Forwarded`) are never treated as this machine, so a tunnel you set up yourself to port 7340 doesn't open the local-only routes either. Config, who's here, agent controls and sync controls answer only to this machine.
- **Which pages can call the helper.** Only pages served from localhost, `*.localhost`, `*.test` or this machine's own address. Other websites, including others on your network, get a 403.
- **Which pages can join a room.** The room id is inside `/mp.js`, so any page could learn it. That's why the room's WebSocket, on the helper, the tunnel and the cloud relay alike, checks the page's origin. It accepts dev pages on localhost, `*.localhost`, `*.test`, private network addresses (LAN, a phone on the same wifi, Tailscale) and this machine's own address. Helpers and bots send no origin and are let in. Any other website gets a 403, so a site you happen to have open can't read or post comments. The rules live in `server/origins.mjs`.
- **Where the room key lives.** It's never inside `/mp.js`, which any page could load with a script tag. The dock fetches the full invite from `/invite`, and that endpoint checks the caller's origin.
- **Who sees what.** Cursor positions, names, file paths and short text snippets from changed lines go to everyone in the room. Source code goes only to helpers with live sync on, encrypted with the room key.
- **Comments are not encrypted.** Like cursor chat, they travel as plain text. The room keeps them (the host's helper or the cloud relay), so leave out secrets.
- Teammates outside your network can join a cloud room (`--cloud`). Cloud room ids are 96-bit, and rooms expire unless the host renews them.

## License

MIT, see [LICENSE](LICENSE). The Refine design system and the transitions.dev Pro recipes inside the overlay are licensed only for use as part of this package; [NOTICE.md](NOTICE.md) lists which files and parts.
