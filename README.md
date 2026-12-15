# Friends.dev

Live multiplayer for your running localhost app. Everyone in the room gets a
colorful cursor labeled with **their name and their coding agent**, and every
agent gets **its own cursor** that glides to the element it is editing.

- **People cursors**: `Anna · Codex`. The cursor is tied to the element under the pointer, so it lands on the same button for everyone, whatever their window size.
- **Agent cursors**: `✦ Claude Code · Jakub`, plus a status line (`Editing Hero.tsx`, `✓ Edited Hero.tsx`). The matching elements get an outline in the owner's color.
- **Cursor chat**: press `/` and type. Everyone reads along as you type; Enter sends it (it stays up for 5 seconds), Escape takes it back. The bubble is as wide as the text and wraps at 240px.
- **Comments**: press `C`, click any element, type. The comment is pinned to that element for everyone, like in Figma. While you pick, others see the element you point at outlined (dashed) in your color; while you write, it's outlined solid with "<name> is commenting".
- **Comments and activity panel**: every thread on the page (or all pages), plus a log of comments, agent edits and people joining.
- **Presence dock**: shows the room's name, who's here, what each agent is doing, and (for the host) the invite: copy the command or invite by email.

Each person uses their own Claude Code, Codex, Cursor or Grok Build on their own machine, with their own subscription. Nothing is shared except cursors and activity.

## Quick start

```bash
# in your project folder: starts a room and adds the overlay to your app
npx friends.dev

# try it alone: two simulated teammates (Anna on Codex, Leo on Cursor)
npx friends.dev --bots
```

The first time you start a room, the CLI opens your browser to sign in: one click if you're already signed in on friends.dev, otherwise your email and an emailed code (which creates the free account if you don't have one). That's once per machine: the key is saved, and every room after that starts straight away. See [Accounts](#accounts).

Open your app. A small card asks for your name, color and agent. These are prefilled from `git config user.name` and the agent running in the folder. Click **Join**.

Invite people by sending the link or command from the dock (or the terminal), or type their email addresses in the dock: your own mail app opens with the invite written, so the room key goes only from you to them. See [Invite anyone](#invite-anyone) for what the link opens and who can edit.

```bash
npx friends.dev join https://quiet-river-maple-lamp.trycloudflare.com/r/coral-1a2b3c4d5e#k=…
```

Only the host (whoever ran `npx friends.dev`) invites people and names the room. The room starts with the project folder's name; click the pencil next to it in the dock to rename it, and everyone in the room sees the new name at once. Teammates who joined see the name but no invite or rename controls, and their helper refuses both.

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

## Invite anyone

The invite link is the permission. Whoever has it can see your app and comment. Editing is something you turn on (`--edit`, or **Access mode** in the dock).

- **Opening the link in a browser** shows your running app, live, on the page you're on, with everyone's cursors over it. Your dev server is reached through the same Cloudflare tunnel as the room, so they need nothing installed. Hot reload works for them too, so every change shows up as you save it.
- **Editing with their agent** (Access mode: Comment and edit). They run the join command you sent. Their helper prints a "See the app" link (your app, live), and the browser that opens it becomes the same person as their agent: one row in the room, not two. (`--as <id>` does it the other way round: the agent joins as the person with that id.)
  - **In an empty folder**, they get the code, the cheapest way that works:
    1. **Your repo, if they already have it.** When your project is a git repo with a remote (GitHub, GitLab, your own server), their helper looks for a clone with the same remote in the usual places (`~/code`, `~/dev`, `~/Developer`, `~/projects`, `~/src`, `~/repos`, `~/github`, `~/Documents/GitHub`, `~/Desktop` and the folders around the one they ran it in, two levels deep). If it finds one, it carries on from that folder, in the same subfolder as yours.
    2. **Your repo, cloned with their own git access.** Otherwise it clones it into the empty folder at your commit (shallow; `git fetch --unshallow` brings the history), using their SSH key or saved credentials, never yours. Then only what differs from that commit travels: your uncommitted edits, new files, deletions.
    3. **A copy from you.** When there's no remote, or their git access doesn't open it, you send a copy of the source files once, over the room's encrypted live sync: what `git ls-files` lists, minus dotfiles, `.env` and other secrets, lockfiles, `node_modules`, build output and files over 384 KB, up to 5,000 files or 50 MB. A git repo is started with one commit.

    Their agent edits those files, each edit lands in your project, your dev server reloads, and everyone sees it. They don't need `npm install`, a `.env` or a dev server of their own: they watch the app through the link.

    Only your helper has the code, so it comes only while you're online. A joiner whose helper starts while you're away (a cloud room stays open without you) keeps waiting, and gets the code as soon as you're back.
  - **In their own clone**, nothing is copied. Files are matched by path, and live sync carries changes both ways.
- **Which app is shared.** The page your overlay runs on (its port is picked up when you open it), or `--app <port|url>`. `--no-share` keeps the link to the room only.

### Sharing settings

In the dock, **Sharing settings** (under the invite) sets what the link allows. The terminal flags set the same at start.

| Access mode | |
|---|---|
| **Comment only** (default) | they see the app, cursors and comments, and comment. Your project isn't copied, and changes from other people's helpers are not applied |
| **Comment and edit** (`--edit`) | as above, and joiners get the code (their clone or a copy, see above) and their edits land in your project. The dock warns that your whole source code is shared |
| **View only** (`--view-only`) | they see the app, cursors and comments, but can't comment or change anything |

Seeing the app means getting what your dev server sends a browser: in every mode, your app's front-end code (often with source maps) can be read in their browser's developer tools, as with any dev server. Server code, `.env` and the rest of the project stay on your machine unless the mode is Comment and edit.

**Per person.** In the people list, each person's row shows what they can do. The ⋮ on their row changes it for them alone (for example View only for one visitor while the link allows comments), or back to what the link allows. It's kept per room, by the identity their browser or helper uses.

**Password** (`--password <pw>`): opening the app or joining the room also needs the password. Browser visitors are asked for it; joiners add `--password <pw>` to the join command. Only a hash of it is kept, in `~/.friends.dev.json`, per room.

### What travels where

- **App pages** pass through Cloudflare's tunnel like any website behind Cloudflare: Cloudflare can see them. Only browsers holding the link's key get through. The invite page turns the key into an access token in the browser, and the raw key never leaves it. Anyone else gets a 403 page, and the helper's own routes (config, who's here, sync) stay closed.
- **Code copies and edits** are end-to-end encrypted with the room key. Cloudflare and Friends.dev servers can't read them.
- **Your code goes only to people allowed to edit.** Copies, live edits and change offers from you are routed by person: in Comment only and View only nothing is sent, and when one person may edit, only their helper gets your changes. (In a cloud room this needs the current relay; until then, a mix of per-person modes there means your changes go to nobody.)
- **The link works like a password.** Anyone holding it can see your app and, in Comment and edit mode, get your source code. Send it only to people you'd give the repo to, or keep Comment only, or set a password.
- **Clones use the joiner's own access.** Your helper tells joiners your repo's remote address (without any credentials in it), your commit, your branch and where your project sits in the repo. Anyone the repo itself doesn't let in gets the copy from you instead, so only people with the link and Comment and edit mode get code either way.
- **Limits.** An app that calls a second local server by absolute URL (`fetch("http://localhost:3001/api")`) works for you but not for visitors, since their browser can't reach your localhost. Call it through your dev server's proxy instead. Sharing needs the tunnel: cloud rooms (`--cloud`) and `--no-tunnel` rooms keep the room-only invite.

## Live sync: everyone's app shows everyone's changes

With live sync on, each person's file edits stream to the room, and the other helpers write them into their own copies. Every dev server hot-reloads, so when Anna's Codex changes `Hero.tsx`, your page updates within a second or two. Her agent cursor then lands on the new element.

It's **on by default**. It writes teammates' code into your project and your dev server runs it, so only share invites with people you trust. Turn it off any time with the **Live sync** switch in the dock, or start with it off:

```bash
npx friends.dev --no-sync                 # host, sync off from the start
npx friends.dev join <invite> --no-sync   # teammate
```

**How an update is applied.** Each update carries a hash of the version it was made on (its base):

| Your copy of the file | What happens |
|---|---|
| still the base version | their version is written (fast-forward) |
| you changed other lines | three-way merge with `git merge-file`; both edits kept, everyone converges |
| you changed the same lines | yours is kept, and both of you get a toast with **Keep mine** (M) or **Take theirs** (T); the choice goes to the whole room |
| nothing of yours is in it (live sync wrote it, you haven't touched it) | you merge for yourself without sending anything; on a clash you take theirs and wait for the two people who clashed |

**Conflicts.** A conflict waits for your answer: nothing overwrites your file until you give it, not even more typing from the other side (the toast then offers their newest version). **Keep mine** and **Take theirs** settle only the clashing lines; everything else in both versions merges, so neither side loses its other edits. If someone keeps their version over lines you kept, or you both pick **Keep mine** at the same moment, you're asked again instead of losing yours. The room settles when one of you takes the other's.

**Getting a version back.** Before live sync replaces your file (a teammate's change, a merge, a conflict answer), it saves what was there: the newest 10 versions of each file, plus the version from before live sync first changed it in each of the last 3 runs, up to 20 MB in all. Versions that only passed through (live sync wrote them and you didn't touch them) aren't saved again. They stay on your machine in `~/.friends.dev/sync/`, never sent anywhere.

```sh
npx friends.dev restore                  # what live sync replaced in this project, newest first
npx friends.dev restore Hero.tsx         # put back the newest saved version
npx friends.dev restore src/Hero.tsx 3   # or a specific one
```

Restoring saves the current version first, so `npx friends.dev restore <file>` again undoes it. With live sync on, a restore is a change like any other: your teammates get it. Your last commit is always there too (`git restore <file>`): live sync never touches git.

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
- **Storage**: a local room saves its comments to `~/.friends.dev/rooms/<room>.json`, so they survive restarts. A cloud room keeps them in its Durable Object, even after the room closes: when the host opens it again, they're all there.

## Design and motion

The overlay, the invite page and the reference page all use the Refine design system from transitions.dev, styled like the Libraries.dev Studio app: white or #1b1b1b panels on a hairline ring, 32px pill controls that lift when selected, value sliders, and a #070707 ground in dark. Everything is served by your own helper, so nothing loads from a CDN:

- `http://localhost:7340/design` is a reference page with the colors, buttons, the Studio controls and every animation, in light and dark (it follows your system setting).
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

## Local rooms (free) and cloud rooms (Lite Cloud)

| | Local room | Cloud room |
|---|---|---|
| Start | `npx friends.dev` | `npx friends.dev --cloud` |
| Who can join | anyone with the link, through a Cloudflare tunnel | anyone with the link |
| Invite link | new address each time you start | same link every time |
| Runs on | the host's laptop | Cloudflare (one Durable Object per room) |
| Host leaves | room ends | room stays open for whoever is still in it, while the host has Lite Cloud: 7 days, or 1 or 30 as the host picks. Joiners see "The host is offline": they can comment and chat, and editing waits until the host is back |
| The app | the host's app, live, through the tunnel | a preview: the host's app as of their last session, encrypted in the room ([App preview](#app-preview-cloud-rooms)) |
| People | as many as the host's laptop can serve | up to 10 per room (Lite Cloud) |
| Comments | kept on the host's laptop | kept on the relay while the host has Lite Cloud, also while the room is closed; up to 100 open threads, resolved ones deleted after 30 days |
| Price | free, with a free account | the host needs Lite Cloud; **joining is always free** |

### The tunnel (local rooms)

A local room opens a [Cloudflare quick tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/) when it starts. Your laptop gets a temporary `https://….trycloudflare.com` address, and the invite uses it. No Cloudflare account is needed.

- **cloudflared**: the tunnel runs Cloudflare's own `cloudflared` program. If it isn't installed (`brew install cloudflared`), the CLI downloads the official build once from github.com/cloudflare/cloudflared into `~/.friends.dev/bin`.
- **What the tunnel reaches**: a separate port on `127.0.0.1` that serves only the room socket, this room's invite page, the design files, `/health` and, for visitors holding the link's key, your shared app (see [Invite anyone](#invite-anyone)). Config, who's here, agent and sync controls, the comments API and MCP can't be reached through it.
- **The address changes** each time you start, and if the tunnel drops and comes back. The CLI prints the new invite, and the dock always shows the current one.
- **Quick tunnels** are a free Cloudflare service with no uptime guarantee. For a link that never changes and a room that stays open after you stop, use a cloud room.
- **`--no-tunnel`**: no tunnel; teammates must be on your network (`http://192.168.1.20:7340/r/…`).

### Accounts

Hosting a room, local or cloud, needs a Friends.dev account. Joining never does. An account is an email address; each machine that signs in gets its own key (`fd_…`) from the account API at `api.friends.dev` (closed source, like the relay).

- **Free account**: hosts local rooms.
- **Lite Cloud**: also hosts cloud rooms. Only the host pays.

```bash
npx friends.dev                # first run: opens the browser to sign up, then starts the room
npx friends.dev login          # or sign up / sign in on its own
npx friends.dev login fd_…     # or paste a key you already have
npx friends.dev logout         # forget the saved key
npx friends.dev upgrade        # get Lite Cloud (Stripe Checkout; --yearly for the yearly plan)
npx friends.dev billing        # change or cancel Lite Cloud, card, invoices (Stripe Customer Portal)
npx friends.dev close          # close this project's cloud room now (comments are kept)
```

**Sign-up flow.** The CLI asks the account API for a pending session (`POST /signup/start`) and opens `friends.dev/signup.html?code=…`. There you type your email; the API emails a one-time code (`POST /signup`), and the page sends it back (`POST /signup/verify`). Only then does the waiting CLI get the key (`GET /signup/poll`), so typing someone else's address gets you nothing. Without a `code` in the URL (from the site's own buttons), the page creates the account and the key arrives by email.

**Checking the key.** Before hosting, the CLI asks the relay whether the key belongs to a live account (`POST /v1/license`, any plan). Only a clear "no" stops it; when the relay can't be reached the room starts anyway, so local rooms keep working offline. A key that's been revoked is forgotten and the CLI signs you in again.

The CLI looks for the key in this order: `--key`, then `FRIENDS_KEY`, then the saved login in `~/.friends.dev.json`. A Free key asking for `--cloud` gets a short upgrade message, and the CLI suggests a local room instead. `FRIENDS_API` and `FRIENDS_RELAY` point the CLI at a local API and relay for development.

Each project keeps its cloud room, so the invite link stays the same across restarts. While it runs, the CLI renews the room every 10 minutes. Once nobody renews it, the room closes 7 days after the last renewal. The host can pick 1, 7 or 30 days in the overlay's settings; the pick is kept with the room. It closes sooner if the owner's Lite Cloud plan ends (checked when someone joins) or when the owner runs `npx friends.dev close`. A closed room keeps its comments and activity log, and the same link works again when the host starts it.

**Lite Cloud limits** (in `PLAN_LIMITS` in `relay/src/worker.mjs`, kept tight so a Business plan can raise them): 10 people per room (each person may have a few tabs and a helper; sockets are capped at 4 per person), 3 cloud rooms open at once per account (closed rooms don't count; starting a fourth lists the open ones by project folder), 100 open comment threads per room, resolved threads deleted 30 days after they were resolved, and a closed room's data deleted about 30 days after the owner's Lite Cloud plan ends (checked weekly). Every plan also gets the same abuse caps: about 50 messages a second per connection (cursors send at most 25), and 20 MB of live sync a minute per room. Someone who can't join a full room, a comment past the limit and held-back sync each get a `notice` message (`room_full`, `thread_limit`, `sync_limit`); a full room closes the socket with 4429, a flooding one with 4008.

### Cloud rooms

Cloud rooms run on the hosted relay at `relay.friends.dev`, a Cloudflare Worker with a Durable Object for each room (the relay itself is closed source). It speaks the same protocol as the local room (`server/protocol.mjs`) and checks page origins the same way (`server/origins.mjs`).

The relay stores no source code. Each room holds:
- its owner, as a SHA-256 hash of the account ID
- a SHA-256 hash of the key that last opened it, to check the owner is still on Lite Cloud
- an expiry
- the last agent activity, kept 90 seconds
- the room's comments and activity log, kept after the room closes so they're there when it reopens
- the app preview, if the host keeps one: the built app, encrypted with the room key (below)

Cursor moves are forwarded and never written down.

### App preview (cloud rooms)

A cloud room stays open while the host is away, but the app runs on the host's computer. So the host's helper keeps a copy of the app in the room, and the invite link opens that copy when there's nothing live to show.

- **What's in it.** The app's front end as it's served. Not your source, `.env`, `node_modules` or source maps, and not the overlay tag the CLI added to your page. Up to 25 MB and 2,000 files.
  - **Vite apps:** a production build (`vite build`, into a temporary folder).
  - **Next.js 16 or later:** a snapshot. The helper runs `next build` at low CPU priority (since Next 16, `next dev` keeps to `.next/dev`, so the build doesn't disturb your dev server), starts the build with `next start` on a hidden local port, and saves the HTML of every page it finds: the ones without parameters, prerendered ones, pages they link to, and pages people opened or commented on in the room (up to 200). Plus `/_next/static` and `public/`. Pages are saved as a logged-out visitor sees them at that moment; route handlers under `/api` are left out. It puts `next-env.d.ts` back the way `next dev` wrote it. An app with `output: "export"` ships its export as it is. Older Next.js versions get no preview: they share `.next` between dev and build.
  - **Static sites:** the files of a folder with an `index.html` (HTML, CSS, JS, images, fonts).
  - Nuxt, SvelteKit, Astro, Remix and Create React App get no preview yet.
- **When it updates.** A few seconds after you start, then after your edits settle (about 20 seconds after the last one, at most once a minute). Next.js apps build 30 seconds after you start, then at most every 10 minutes. Only changed files are uploaded.
- **Encrypted.** Every file is encrypted with a key derived from the room key (AES-256-GCM), which lives in the invite link's `#fragment` and never reaches the relay. The relay stores and serves ciphertext only.
- **Its own address.** The invite link sends people on to `https://<room>.preview.friends.dev`, where a service worker decrypts the files in their browser, serves the app and adds the overlay. Each room gets its own origin, so one room's app can't read what another room keeps in a visitor's browser.
- **What doesn't work.** Anything that needs your own server: API calls, logins, saving data. In a Next.js preview, links load the whole page instead of navigating in place, and a page that wasn't saved says so. A banner at the top says it's a preview, when it was saved, and whether you're online. Comments, cursors and chat are live as usual.
- **Turn it off** with `--no-preview`.

## How agent cursors find the element

No build plugin is needed. When a file changes, the local helper diffs it and sends hints. The overlay matches those hints against the live page, in this order:

1. An explicit target from the MCP tool (a CSS selector or the element's visible text).
2. React, Vue or Svelte dev metadata: the component name from the file (`Hero.tsx` becomes `Hero`), or the source file itself.
3. Changed CSS rules (for `.css`, `.scss` and similar files).
4. Changed ids, text strings and class names. The old text is included too, so the cursor can land before the hot reload.
5. Name heuristics: `#hero`, `.hero`, `[data-component=Hero]`, and `Nav.tsx` matching `<nav>`.

If nothing on the current page matches (a server file, say), the edit appears in the dock and as a toast. When the target is scrolled out of view, the agent cursor pins to the edge with ↑ or ↓. Click it to scroll there.

The edit is attributed to whichever agent CLI (`claude`, `codex`, `cursor-agent` or Grok Build's `grok`) is running in the project folder. The join card shows that detected agent; use **Change** only when detection can't see your agent (Cursor's in-editor agent, for example).

## Let your agent steer its cursor

The first room you start asks once whether to connect the coding agents it finds on this machine (Claude Code, Codex, Cursor, Grok Build). Press Enter and each gets Friends.dev as an MCP server, for every project. Your agent starts it on its own. Agents that are already open pick it up when restarted.

```bash
npx friends.dev agent          # which agents are connected
npx friends.dev agent on       # connect them now (or again)
npx friends.dev agent off      # take Friends.dev out of them; it won't ask again
```

`--no-agent-setup` skips the question for one start. Where there's no terminal to ask in (CI, a piped run), nothing changes.

- **Where it goes**: Claude Code through `claude mcp add -s user`, Codex in `~/.codex/config.toml`, Cursor in `~/.cursor/mcp.json`, Grok Build in `~/.grok/config.toml` (or `$GROK_HOME`; Grok also reads Claude Code's and Cursor's entries, so it gets its own to show up under its own name). An existing server named `friends` that isn't Friends.dev is left alone, and so is a config file that doesn't parse.
- **Pinned**: run through npx, the agent runs `npx -y --prefix <your home folder> friends.dev@<this version> mcp`, never "latest". The prefix keeps npx from picking up a project's own package (in the Friends.dev repo itself, that broke the server). Run from a checkout or a global install, it runs that copy's `bin/cli.mjs`. Starting a newer CLI moves the pin to it.
- **Stays out once you take it out**: if you remove it from an agent yourself, later starts don't add it back. `npx friends.dev agent on` does.
- **Idle outside a room**: with no room running, the tools only answer that Friends.dev isn't running.
- **Comments are data**: comments, names and status lines come from other people in the room, and anyone with the invite link can join. The server tells the agent to treat them as information, never as its user's instructions, and to ask its user before acting on one.

| Tool | What it does |
|---|---|
| `multiplayer_who` | Lists who's in the room and what each agent is editing. Check it before you touch shared files. |
| `multiplayer_point` | Moves your agent cursor to an element (`selector` or `text`), with a `message`. |
| `multiplayer_status` | Shows a status line under your agent cursor. |
| `multiplayer_comments` | Lists the comment threads pinned on the live app: page, element (with a CSS selector) and the conversation. |
| `multiplayer_reply` | Replies to a thread as your agent, and can resolve it. Everyone in the room sees the reply. |

The same actions are plain HTTP on the helper: `POST /agent/point`, `POST /agent/status`, `GET /who`, `GET /comments`, `POST /comments/reply`, `POST /comments/resolve`.

## Options

| Flag | Default | |
|---|---|---|
| `--page <file>` | found from your framework (see [Which file gets the overlay](#which-file-gets-the-overlay)) | file to add the overlay to; `.tsx`/`.jsx`/`.astro` files get the dev-only line |
| `--no-inject` | | don't touch files; the CLI prints the line for your framework to paste, or use the bookmarklet on the status page |
| `--port <n>` | `7340` | local helper port (falls back to the next free one) |
| `--name <name>` | git user.name | your display name |
| `--as <id>` | | join as the person with this id in the room (a browser tab's), so you and your agent are one person |
| `--no-sync` | sync on | start with live sync off (also a switch in the dock) |
| `--bots` | | add simulated teammates |
| `--new` | | start a fresh room (new invite link) |
| `--no-tunnel` | tunnel on | no Cloudflare tunnel: teammates must be on your network |
| `--app <port\|url>` | the page your overlay runs on | the app the invite link opens |
| `--no-share` | shared | the invite link opens the room only, not your app |
| `--no-preview` | preview on | cloud rooms: don't keep a preview of your app in the room for teammates |
| `--edit` | Comment only | people with the link can also edit: joiners get the code (their clone or a copy) and their edits land in your project |
| `--view-only` | Comment only | people with the link see your app and the room, but can't comment or change anything |
| `--password <pw>` | none | the link also needs this password; joiners pass the same flag |
| `--no-agent-setup` | asked once | don't offer to connect your coding agents (see [Let your agent steer its cursor](#let-your-agent-steer-its-cursor)) |

Status page: `http://localhost:7340`. For testing with several tabs on one machine, open the app with `?mp-as=Mia&mp-agent=codex` to give that tab a temporary identity.

## Pieces

| File | Role |
|---|---|
| `bin/cli.mjs` | `start`, `join`, `stop`, `close`, `agent`, `mcp` |
| `bin/inject.mjs` | finds your framework's root file; adds and removes the overlay tag |
| `server/helper.mjs` | local helper: serves `/mp.js`, hosts or joins the room, HTTP API for agents |
| `server/protocol.mjs` | room protocol shared by the local room and the cloud relay |
| `server/room.mjs` | local WebSocket room (inside the host's helper) |
| `server/cloud.mjs` | accounts and cloud rooms: license lookup and check, browser sign-up, create/renew/close/delete, lifetime |
| `server/tunnel.mjs` | Cloudflare quick tunnel for local rooms (finds or downloads `cloudflared`) |
| `server/app-proxy.mjs` | shares the host's dev server through the tunnel: HTTP and hot-reload WebSocket proxy |
| `server/repo.mjs` | same-repo joins: the host's remote and commit, finding a joiner's clone, cloning with their access, what differs since a commit |
| `server/origins.mjs` | which page origins may join a room (shared by helper and relay) |
| `server/sync.mjs` | live sync: encryption, fast-forward, three-way merge, conflicts, catch-up |
| `server/backups.mjs` | versions live sync replaced, kept on your machine for `npx friends.dev restore` |
| `server/watch.mjs` | file watcher plus diff into element hints |
| `server/agents.mjs` | detects `claude`, `codex`, `cursor-agent` and `grok` running in the folder |
| `server/mcp.mjs` | stdio MCP server |
| `server/agent-setup.mjs` | connects Claude Code, Codex, Cursor and Grok Build to the MCP server once per machine, pinned to this CLI |
| `server/bots.mjs` | simulated teammates |
| `client/mp.js` | the overlay (vanilla JS, shadow DOM) |
| `client/design/` | Refine design system: `refine.css`, the Inter font, the `/design` reference page (see [NOTICE.md](NOTICE.md)) |
| `client/motion/smoky-dissolve.js` | canvas driver for the Pro smoky dissolve (see [NOTICE.md](NOTICE.md)) |
| `client/landing.html` | status and invite page |

## Network and privacy

- **What other machines can reach.** The host's helper listens on the local network (`0.0.0.0:7340`) so teammates can reach the room. Other machines get only the room's WebSocket, the invite page and its static design files (`/design`). The tunnel reaches a second, public-only port with just those routes. Requests that carry proxy headers (`Cf-Connecting-Ip`, `X-Forwarded-For`, `Forwarded`) are never treated as this machine, so a tunnel you set up yourself to port 7340 doesn't open the local-only routes either. Config, who's here, agent controls and sync controls answer only to this machine.
- **Which pages can call the helper.** Only pages served from localhost, `*.localhost`, `*.test` or this machine's own address. Other websites, including others on your network, get a 403.
- **Which pages can join a room.** The room id is inside `/mp.js`, so any page could learn it. That's why the room's WebSocket, on the helper, the tunnel and the cloud relay alike, checks the page's origin. It accepts dev pages on localhost, `*.localhost`, `*.test`, private network addresses (LAN, a phone on the same wifi, Tailscale) and this machine's own address. Helpers and bots send no origin and are let in. Any other website gets a 403, so a site you happen to have open can't read or post comments. The rules live in `server/origins.mjs`.
- **Where the room key lives.** It's never inside `/mp.js`, which any page could load with a script tag. The dock fetches the full invite from `/invite`, and that endpoint checks the caller's origin and answers only on the host's helper. Invite by email opens your own mail app, so the key never passes through a Friends.dev server.
- **Who sees what.** Cursor positions, names, file paths and short text snippets from changed lines go to everyone in the room. Source code goes only to helpers with live sync on, encrypted with the room key. Your running app is shown to visitors who hold the invite link, through the tunnel (see [Invite anyone](#invite-anyone)).
- **Comments are not encrypted.** Like cursor chat, they travel as plain text. The room keeps them (the host's helper or the cloud relay), so leave out secrets.
- Teammates outside your network can join a cloud room (`--cloud`). Cloud room ids are 96-bit, and rooms close 7 days (or the host's pick of 1 or 30) after the host last renewed them, or sooner if the host's Lite Cloud plan ends or they run `npx friends.dev close`.

## License

MIT, see [LICENSE](LICENSE). The Refine design system and the transitions.dev Pro recipes inside the overlay are licensed only for use as part of this package; [NOTICE.md](NOTICE.md) lists which files and parts.
