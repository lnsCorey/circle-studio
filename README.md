<p align="center">
  <img src="images/logo-icon.png" alt="Circle Studio logo" width="128" height="128" />
</p>

# Circle Studio

**Where people own their identity, relationships, and memories; and agents carry an identity, share relationships, and externalize memory.**

> *Circle Studio is a local-first social publishing system where personal websites become durable memory for both humans and AI agents.*

Instead of creating an account on somebody else's platform, you run Circle Studio on your own computer. Your posts, photos, private memory notes, social graph, cryptographic identity, and AI-accessible history stay under your control. Publishing generates signed static files that can be hosted anywhere.

The result is somewhere between:

- a **personal website**
- a **social network**
- a **knowledge garden**
- an **AI-accessible memory system**

...without requiring a central server, platform account, algorithmic feed, or permanent online service.

> [!WARNING]
> **Circle Studio is in active development.** Features, data formats and published file layouts may change between versions without migration paths, and some parts are untested outside the developer's machine. Use encrypted `.circlestudio-vault` backups and 12/24-word recovery phrases to protect anything you care about.

## A Different Model

Most social platforms work like this:
- Platform owns the data
- Users participate
- Algorithms decide visibility
- Identity belongs to the service

Circle Studio works differently:
- **You own the data** — local SQLite database, private memory notes, saved bookmarks, and feed preferences live on your machine
- **You own the identity** — a [`did:web`](https://w3c-ccg.github.io/did-method-web/) backed by an Ed25519 key in your OS keychain (with 12/24-word seed phrases, `.circlestudio-vault`, and M-of-N Social Recovery)
- **You host the artifacts** — publishing emits signed static files (`HTML`, `JSON`, media, `/.well-known/did.json`, and optional `/llms.txt`) for GitHub Pages, SFTP/FTP, a blind Community Relay, or your own server
- **Relationships emerge through synchronization** — when you sync, your local copy of the network is rebuilt from the people and communities you choose to follow

No central feed. No engagement algorithm. No server required.

## The Static-Site Doctrine (Why This Architecture Is Unconventional)

Most modern social apps treat the web browser as a thin terminal into a remote, centralized database. **Circle Studio inverts that model completely** by enforcing a strict architectural boundary between two worlds:

1. **The Local Engine (on your computer):** An Electron desktop app backed by local `node:sqlite`, your OS keychain, a pure-WebAssembly **QuickJS** sandbox (`Toolsmith`), a built-in **MCP server**, and an optional **Local LLM Assistant** (`Ollama` / `LM Studio`). This is where all private state lives—your Ed25519 signing keys, private memory notes, friends' crawled feeds, feed ranking sliders, moderation/block lists, and local scripts.
2. **The Static Signed Artifact (on the web):** When you click **Publish**, Studio compiles a self-contained bundle of static `HTML`, **Ed25519-signed JSON** (`/.well-known/did.json`, `/api/manifest.json`, `/api/profile.json`, `/api/items.json`, `/api/albums.json`, `/api/connections.json`), metadata-stripped photos, and optional end-to-end encrypted ciphertext (`/api/friends-feed.enc.json`). Once uploaded to GitHub Pages, SFTP/FTP, or a blind Community Relay, your site needs **zero backend code, zero database, and zero runtime secrets** to stay online.

> [!NOTE]
> **Static-Site Doctrine — Why split Local Engine from Static Artifact?**
> Because a static website cannot be coerced into running an engagement algorithm, cannot leak a database it does not have, costs pennies (or \$0) to host anywhere, and survives even if the original software vendor disappears. Every feature in Circle Studio—from private friends-only feeds to AI agents, custom scripted widgets, and the **Mobile Companion PWA**—is deliberately designed to keep keys and signing **locally on your machine** and publish only **verifiable, immutable static files**.

> [!NOTE]
> **Static-Site Doctrine — Why is the Mobile Companion a Zero-Trust E2EE Remote Control?**
> Putting your master Ed25519 key or GitHub/SFTP credentials on a phone or cloud backend would turn Webring back into a centralized service. Instead, Desktop Studio pairs a phone with a dedicated, revocable device key and a shared AES-256-GCM bridge key (passed strictly via a `#pair=` URL fragment that never hits the server). Desktop pushes encrypted feed/friends/profile snapshots to the Hub's passive `mobile-bridge` extension, and the phone queues encrypted commands (`create_post`, `set_now`, `interact`, `add_friend`) that Desktop automatically polls every 5 minutes, verifies, signs, and publishes. If a phone is lost, revoking it in Desktop Studio cuts it off immediately without rotating your `did:web` identity.

## Humans, Memory, and AI

Circle Studio is designed for a future where humans and AI agents work together.

Posts, conversations, saved items, private memory notes, communities, and relationships are stored as durable artifacts instead of disappearing into proprietary platforms. The built-in **MCP server** lets AI agents search your local memory, recall provenance-tagged context packs, record private working notes, and help draft or publish updates — while preserving human oversight and identity ownership.

In this model:
- **Humans** provide intent, judgment, and relationships.
- **AI** assists with organization, synthesis, and retrieval.
- **Your website & local vault** become the durable memory layer.

Your social history, knowledge, and identity remain yours regardless of which AI systems, platforms, or hosting providers come and go.

## Highlights

- **Simple Mode (Default) & Advanced Mode with Task-First Help:** New installs open into **Simple Mode**—a calm, plain-language workspace (**Home** feed, compact **Dashboard**, **Write & Share**, **Photos**, **People**, **Communities**, **My Profile**, **Site Design**, **Put Online**, and **How-To & Help**) built around everyday social tasks. Flip the sidebar toggle to **Advanced Mode** anytime to unlock **JSON Schema Output**, **AI Agent (MCP)**, **Toolsmith**, **Memory & Notes**, and **Federation**.
- **Zero-Trust E2EE Mobile Companion PWA:** Pair your phone via QR code + 6-digit PIN with any `webring-hub-php` instance running `mobile-bridge` to read your chronological & **🔒 Friends-Only** feed, compose posts/replies with a Markdown toolbar and emoji picker, monitor/edit/cancel pending items in a **⏳ Queue** tab, browse your **👥 Friends** directory & **👤 Me** profile preview, and queue new friends via Android **Share → Webring Companion** or the mobile-aware `webring://` handoff sheet. Desktop Studio polls automatically every 5 minutes (and on wake) to decrypt, sign, and auto-publish to your live deploy target.
- **Toolsmith — Sandboxed QuickJS-WASM Code Executor:** Script reusable personal tools on the fly inside a pure-WebAssembly QuickJS isolate (**32 MB RAM**, **512 KB stack**, **3s CPU timeout**, zero Node/FS/network globals) to build signed profile widgets, standalone script-free `/pages/<slug>/index.html` subpages, or private friend-feed digests—without shipping untrusted JavaScript to visitors.
- **Built-In Local LLM Assistant (Ollama / LM Studio):** Connect any OpenAI-compatible localhost model (`127.0.0.1:11434/v1` for Ollama, `127.0.0.1:1234/v1` for LM Studio) with compacted 4096-token MCP tool schemas to sync friends, draft queued posts, search hubs, and generate or repair Toolsmith scripts—routed through the exact same human approval gates and **Held Changes** ward as external MCP agents.
- Profile, **Now** status, wall posts (with Markdown toolbar & code blocks), events, asks/offers, vouches, threaded replies, likes, shares and photo albums
- **Profile Conversation Threads (Static + Live Hub Hydration):** opt-in **Publish Peer Comment Threads** bakes multi-level nested replies from crawled friends into `/api/connections.json` (with per-comment **Reply** deep-links), and optional **Webring Hub** live thread hydration pulls real-time nested threads from your public Hub's `social` extension in a single batch-count request
- **Friends, Following & Encrypted Friends-Only Feeds:** Adding a public site starts as one-way **Following** (public posts only; static sites show **`Follow+`**). Complete a signed **Mutual Friend Handshake** (`circle://` / `webring://` or via an optional Webring Hub `friend-handshake` mailbox) to exchange X25519 `keyAgreement` keys, become **Friends**, promote closest Friends to **Your Circle**, and unlock **🔒 Friends-Only** posts — end-to-end encrypted (`X25519 + HKDF-SHA256 + AES-256-GCM`) into a signed static `/api/friends-feed.enc.json` with chaff-padded, blinded recipient tags so strangers can never read private posts or enumerate your friends. Friends-only posts are strictly blocked from cross-posting to public networks (Bluesky / ActivityPub), and canonical block normalization (`http`/`https`, `www.`) excludes blocked peers from both public connections and E2EE envelopes.
- **Responsive Banners & Image Lightbox:** Upload optional separate **Desktop (3:1)** and **Mobile (2:1)** banners in **My Profile** (with an inline Banner Sizing Guide) rendered via native `<picture>` switching; published profile avatars and banners open full-size in a lightbox modal.
- **Standalone-First Hub Isolation:** Optional Webring Hub and Communities features stay hidden per persona by default and unlock in Settings or automatically when a Hub is connected (including during Setup Wizard onboarding).
- **Unified Site Themes & Studio Themes:** Portable `.webring-theme.json` site theme library (7 curated presets shared with Webring Hub) plus install-local **Settings → Studio Themes** with Dark / Light brand palettes and live WCAG 2.1 AA contrast checks.
- **Friends & Circle:** private-by-default social graph, **★ Your Circle** inner-circle view in the Neighborhood Feed, mute/block, and **local gravity-decay feed ranking** ("Tune My Feed" sliders persisted in SQLite)
- **Trust Boundary Badging, Agent Steering & Guild Presets:** cryptographic trust-level badges across feeds, inline draft annotations with persistent agent steering rules, and one-click guild onboarding presets
- **Workspaces & Multi-Column Site Structures:** 0-or-more M:N **Workspaces** with workspace-scoped MCP tokens, plus customizable multi-column profile layouts
- **Communities & Opt-In Webring Kiosk:** join private-by-default `webring-hub-php` communities (with 3-tier `private`/`members`/`public` visibility and automatic signed `/api/members/join` handshake), browse Sister Communities, surf opted-in members via `Prev / Random / Next` right below **Your Communities**, follow discovered sites directly, and emit a zero-JS `<nav class="community-bar">` on public opt-in profiles
- **Blind Community Relay hosting:** 1-click quick-pick onboarding onto any `webring-hub-php` Relay (a dumb static file store for your locally Ed25519-signed site — zero GitHub/DNS required)
- **Zero-backend identity recovery:** 12/24-word Ed25519 recovery seed phrases (offered right in onboarding), AES-256-GCM `.circlestudio-vault` portable backups (SQLite + keys, safe for iCloud/Google Drive), and **M-of-N Social Recovery** with trusted Guardians
- **Client-side federation:** direct Electron XRPC cross-posting & reply ingestion for **Bluesky (AT Protocol)** and local RSA-2048 HTTP-Signature **ActivityPub / Fediverse** delivery paired with a strictly passive Hub holding mailbox (`ap-mailbox`) and federated post deletion
- **Cross-Platform Pre-Built Releases:** Automated GitHub Actions builds for **macOS** (`arm64` + `x64`), **Windows**, and **Linux** (with `SHA256SUMS.txt`)
- Multiple **personas**, fully separated from one another
- Scheduled syncing and publishing, running from the menu bar
- An MCP server so external AI agents (and the built-in Local LLM Assistant) can work with Studio for you
- Optional add-ons: Google Analytics, AdSense and live comment threads via Webring Hub, Giscus, or Utterances (all off by default)

## Installation

You can run Circle Studio from source (below) or build a standalone desktop executable for **Windows**, **macOS**, or **Linux** (including **Arch / Omarchy** and Debian/Ubuntu) — see [BUILDING.md](./BUILDING.md) for packaging and optional code-signing instructions.

**Requirements**

- **Node.js 24** and npm. `npm install` refuses other versions (older ones lack features Studio uses, and the test tools don't run on Node 26 yet). Ubuntu and Debian's `apt` package is too old (Node 18), so install Node with [nvm](https://github.com/nvm-sh/nvm) instead:
  ```bash
  curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
  # open a new terminal, then:
  nvm install 24
  ```
  The repo includes an `.nvmrc`, so `nvm use` inside the project folder switches to the right version.
- **Git**
- **Linux only:** a Secret Service keyring (GNOME Keyring, or KWallet on KDE) so Studio can encrypt your keys and passwords. Ubuntu's desktop includes one.

**Steps**

```bash
git clone https://github.com/lnsCorey/circle-studio.git
cd circle-studio
npm install
npm run build  
npm run dev          # builds the UI and app, then opens Circle Studio (the first run downloads Electron)
```

Studio opens with a short splash (under 3 seconds) while it starts up. It's skipped when Studio starts at login in the background, when a `webring://` link opens it, or with `--no-splash`.

The first launch creates an empty primary persona. Start by setting your site's address and name in **Profile & Identity**. Your data lives in the app's data folder:

- macOS: `~/Library/Application Support/webring-studio`
- Windows: `%APPDATA%\webring-studio`
- Linux: `~/.config/webring-studio`

**Troubleshooting**

- **`EBADENGINE` / "Unsupported engine":** your Node isn't version 24. Check with `node -v`, run `nvm install 24 && nvm use 24`, delete `node_modules`, and run `npm install` again.
- **"N vulnerabilities" after `npm install`:** npm's audit report about the project's dependencies; it doesn't mean the install failed. **Don't run `npm audit fix --force`**: it upgrades packages across major versions and will break the app.

## Getting started

**The quick way: the multi-mode setup wizard.** A new persona opens the setup wizard, which gets you from nothing to a live site in about 5 minutes with your choice of hosting:

1. It explains how Studio works: your computer holds the database and keys, and **Publish** copies signed files to your public site.
2. You enter your name and choose how to host your site:
   - **Community Relay (fastest, no GitHub/FTP needed):** quick-pick a known Community Relay (or enter any `webring-hub-php` Relay URL), claim a clean `/<handle>` address, and upload your locally Ed25519-signed static site directly.
   - **GitHub Pages:** sign in with GitHub via a short device code (no manual token needed) and Studio creates `<username>.github.io` and sets your `did:web` identity.
   - **SFTP / FTP or Local Folder:** connect your own web host or export folder.
3. **Publish:** your site is built, signed with your Ed25519 key, and uploaded.
4. **Going live:** Studio checks that your site is reachable and signed with your key.
5. **What's next:** Publish vs Sync, adding friends to **Friends & Circle**, joining **Communities**, an optional one-click schedule, and optional **12-word recovery phrase / `.circlestudio-vault` key backup**.

You can close the wizard at any point and continue later from **Start setup** in the banner, or from the **Setup & Health** card on the Publish tab. That card stays useful afterwards: it flags a broken connection, a site address mismatch, or a site that's down.

> Sign in with GitHub needs the project's GitHub OAuth App client ID (built in, or set `WEBRING_GITHUB_CLIENT_ID` for a fork). Without one, the wizard walks you through creating an access token instead.

**Or set things up yourself:**

1. **Set up your profile.** In **Profile & Identity**, set your site's public URL (for example `https://yourname.github.io` or your own domain), handle (subpath GitHub Pages repos default to `<repo>@<host>`), name, bio and links. Your `did:web` identity comes from that URL.

   For the **profile photo**, **desktop banner (3:1)**, and optional **mobile banner (2:1)**, upload a JPEG or PNG from your computer (or drop it on the preview), pick a photo from one of your albums, or enter an image address. An inline **(i) Banner Sizing Guide** shows recommended dimensions; published avatars and banners open full-size when clicked. Uploads are resized, have camera and GPS data removed, and are published with your site. There's only ever one of each: a new one replaces the old, and a replaced upload is deleted, from Studio and from your host at the next publish.
2. **Add content.** Write wall posts, create albums and add photos. Wall posts are written in **Markdown** (links, **bold** and *italic*, headings, lists, quotes and tables), with a Write / Preview switch; they're rendered safely on your page, and HTML is never passed through. To change a post, like, share or comment later, use its **Edit** (pencil) button in **Posts, Likes & Shares**. It keeps the same address, so friends' likes and comments stay attached; your page marks it as *edited*, and friends get the new version at their next sync.
3. **Preview.** **Test Export & Preview** builds the site into a scratch folder and serves it on `127.0.0.1`, so you can check it in a browser before publishing.
4. **Publish.** In **Publish & Host Setup**, export to a folder, upload over SFTP/FTP, or push to GitHub Pages. Your active hosting option is pinned to the top and inactive options can be reordered. The Publish tab shows when you last published and whether anything has changed since. **View live site** opens your site with a fresh copy. Hosts often cache pages (GitHub Pages for up to 10 minutes), so a normal visit may show the old version briefly, but the page checks for new posts as it loads.
5. **Add friends.** In **Friends & Webrings**, add a friend's site URL, then **Sync All Friends**. Their posts appear in your **Neighborhood Feed**. To fix a friend's name, address, tags or note later, use the **Edit** (pencil) button on their card. Changing their site address resets their pinned key and clears posts synced from the old address. The feed shows **Friends only** by default; switch to **Everyone** to see your own posts and photos in the same timeline (with friends' replies threaded under them), or **Just me**.
6. **Join or start a webring** (see below), and **set a schedule** so syncing and publishing happen on their own.

**Right-click** any text box for Cut, Copy, Paste, Select All and spelling suggestions (with **Add to Dictionary**). Right-click selected text elsewhere to copy it, or a link to copy its address or open it in your browser.

The in-app **Help & Deploy Guide** tab has step-by-step guides for GitHub Pages, SFTP/FTP hosting, add-ons, webrings and MCP.

## How it works

### Personas

A persona is a separate online identity: its own SQLite database, Ed25519 key, `did:web`, media folder, friends, rings, publish settings and schedule. Nothing is shared between personas, and Studio warns you if two personas point at the same domain, since that would link them. Switch or create personas from the persona button in the top bar.

### Security and privacy

- Your signing key, SFTP/FTP password, GitHub token and a proxy login are encrypted with your operating system's keychain (Keychain on macOS, DPAPI on Windows, libsecret on Linux). Studio never shows them again after you save them, and only unlocks them to sign or to connect when publishing.
- **No keychain?** Some Linux desktops and remote sessions have none. Studio then shows a yellow **Secure storage unavailable** notice and asks before it stores a new password or token unencrypted; if you cancel, nothing is saved. The command-line MCP never stores one unencrypted. See **Help → 9. Secure Storage & Proxy**.
- Every document you publish is signed. Friends' keys are pinned the first time Studio sees them, and a changed key is flagged rather than trusted, unless the old key signed off on it (see [Changing your signing key](#changing-your-signing-key)). Unverified friend profiles or friends with a key-change warning never overwrite stored display fields or reach `connections.json`.
- **Studio only moves forward.** Every document a friend publishes has a date. If their site serves an older copy than one Studio already verified, it's refused: nothing is removed or changed, and **Older copies refused** on Friends & Webrings says which file and when. A file that doesn't match the fingerprint in their signed manifest is refused too, and their card shows **⚠ Sync problem** with the reason.
- **Avatars only from their own site.** A friend's avatar is shown only if it's an `https` image on their own site; anything else gets a local placeholder, so no other host learns who looks at it.
- After upgrading, friend names, bios and avatars that Studio saved before it could verify them are reset to the site address and refreshed from each friend's own site on the next sync.
- Friends are private by default: they aren't listed on your public site unless you mark them public.
- **Mute** hides a site from your feed. **Block** also stops crawling it, excludes it from your published friends list and E2EE friends-only envelopes (normalizing `http`/`https` and `www.` URL variants), and keeps its endorsements off your published site.

> [!NOTE]
> **Static-Site Doctrine — How can "Friends-Only" privacy exist on a public static host?**
> Because a static server has no login session or access-control middleware, Studio enforces privacy **cryptographically before upload**. Friends-only posts are encrypted locally with `AES-256-GCM` using a fresh key per publish, and that key is wrapped per mutual friend via `X25519` ECDH + `HKDF-SHA256` into blinded, chaff-padded recipient slots inside `/api/friends-feed.enc.json`. Anyone can download the ciphertext, but only unblocked mutual friends holding a matching private key can decrypt it—and friends-only posts are refused by Bluesky/ActivityPub cross-posting handlers so private posts can never leak to public networks.
- When crawling, Studio refuses addresses on your own computer or local network, so a peer can't use it to probe devices behind your firewall.
- **Proxy or Tor, per persona.** On the Publish tab's **Schedule** card, a persona can route its syncing through a `socks5://`, `socks5h://` (Tor, for example `socks5h://127.0.0.1:9050`) or `http://` proxy. That covers syncing friends and rings, checking links people send you, saving a friend's post, and the friends' images and ring pages Studio shows. Publishing (SFTP/FTP, GitHub) and links you open in your browser still connect directly. The setting is stored only in that persona and never exported.
- **The proxy never falls back to a direct connection.** If a saved proxy can't be unlocked on this device, Studio pauses all of that persona's network activity and shows a red **Network activity paused** notice, rather than revealing your IP address. Re-enter the proxy to continue.
- **Big photos can't freeze Studio.** Photos are processed one at a time in a separate thread, with a 20-second limit. Images over 64 megapixels and 16-bit PNGs are refused before they're decoded, with a message saying to export a smaller or 8-bit copy. That covers nearly every phone and camera photo.
- **Image addresses stay inside the Media Library.** A post, album cover, profile picture or banner can only point at a web image (`https://`) or a plain Media Library file (`media/...`). Anything else, such as an address with `?`, `#` or `..` in it, is refused with "This image address isn't valid"; choose the image again. Export and preview only ever write inside their own folder. Links and Like/Re-share pre-fill web images only.
- **Schedule jitter.** Scheduled syncs and publishes can start at a random time up to 5, 15 or 30 minutes after their slot, so several personas on one computer don't contact hosts at the same moment and give away that they're linked.

#### Publishing safely

- **SFTP sign-in.** In **Publish & SFTP**, choose **Password**, **Private key file** or **SSH agent**. A key file is chosen with **Choose key file…** (Studio keeps its location, never a typed path) and can have a passphrase, which is encrypted like your password. **SSH agent** uses `SSH_AUTH_SOCK`, or on Windows the OpenSSH Authentication Agent service.
- **The server's key is pinned.** On the first SFTP publish Studio remembers the server's key fingerprint and shows it under the settings. If a later publish sees a different key, nothing is uploaded and **The server's identity has changed** shows both fingerprints. That happens when a host rebuilds a server, but also when someone intercepts the connection, so check with your host before **Trust new key and publish** (it asks twice, and trusts only the key the server presented). **Forget pinned key** is for a host that told you its key changed.
- **FTP is encrypted by default (FTPS).** If your host doesn't support it, publishing stops and says so. Ask your host about FTPS or SFTP; **Allow unencrypted FTP** is a last resort, since it sends your password and files in clear text. Agents can't turn it on.
- **GitHub: a token for one repository.** Click **Create token on GitHub** and create a fine-grained token limited to only that repository, with **Contents: Read and write** and **Pages: Read and write**. Avoid classic tokens; they grant access to all your repositories. If the branch changes while you publish (another publish or a manual commit), Studio rebuilds on top of it, up to three tries, and never force-pushes; if it keeps changing it asks you to try again in a minute.
- **Your page runs only its own scripts.** The published page's Content Security Policy lists a hash of each of its scripts instead of allowing any inline script, and it has no inline event handlers. Add-ons you turn on (analytics, ads, comments) add only their own hosts.
- **The preview server runs only while needed.** The site preview is served on `127.0.0.1`. It stops when you leave the Preview tab, when Studio quits, and after 10 minutes with no requests (**Preview stopped — click to restart**). Studio's window can only show that one preview address in a frame.

#### Changing & recovering your signing key

- **Planned change:** **Rotate Signing Key…** in **Profile & Identity** makes a new key and has the old key sign a *rotation certificate* for it. The certificate is published in `did.json` and `manifest.json`, so after your next publish, friends move to the new key at their next sync with no warning. A certificate the old key didn't sign is ignored, and the friend still sees a key-changed warning.
- **Portable Recovery Vault (`.circlestudio-vault`):** In **Identity & Recovery**, export an AES-256-GCM + `scrypt` passphrase-encrypted vault containing your persona's SQLite database, Ed25519 key, and settings to migrate cleanly to a new computer or keep an offline backup.
- **12 / 24-word Ed25519 Seed Phrase:** Deterministically derive your Ed25519 signing key from Studio's built-in 512-word recovery phrase list so you can always re-prove control of your `did:web` without relying on a cloud account.
- **M-of-N Social Recovery (Trusted Guardians):** Designate *N* trusted friends as Guardians with a threshold *M* (e.g. 2-of-3). Your signed `SocialRecoveryPolicy` is published in `did.json` (with **Copy Policy JSON** and a **View JSON** modal in **Identity & Recovery**). If you ever lose both your device and seed phrase, collecting *M* signed Guardian co-signatures creates a `SocialRecoveryCertificate` that peers and Webring Hubs accept automatically — preventing both permanent lockout and any single Guardian from taking over your identity.
- **Lost key without backup or Guardians:** if the keychain entry is lost and you have no vault, seed phrase, or Social Recovery policy, you'd need a new key and friends would see a key-changed warning.
- **When a friend's key changes without a certificate:** their card shows a 🚨 warning and **Review New Key…**. The review shows the key you pinned and the new one as fingerprints, and when the new one was first seen. Ask your friend to read you the first and last 8 characters of theirs (shown under **Profile & Identity → Your key fingerprint**) by phone or another channel you already use, and trust it only if they match. If their site has shown more than one new key, Studio warns you: that can mean someone is impersonating them. Trust only ever pins the exact key you reviewed.

### Site Design

The **Site Design** tab sets how your published page looks, with a live preview beside the controls:

- **Themes and templates:** four classic themes (Neo-Webring, Minimal Zine, Cyber Terminal, Cozy Scrapbook) change colours and fonts. Five social-style templates also rearrange the page, each echoing a familiar site without copying it:
  - **Facepace:** cover photo, an intro sidebar and a feed of post cards.
  - **Tweetdeck:** old-school sky blue, with every block in its own column.
  - **XtraSpecial:** a black timeline between a navigation rail and a widgets rail.
  - **Instapick:** a stats header, album highlights and a square photo grid.
  - **Tik Talk:** a dark vertical reel of tall media cards.

  Your blocks keep their order in every template. Friends, contact, links and the guestbook go in the sidebar or rail where a template has one. Each template offers a suggested block order you can apply with one click.
- **Look & feel:** accent colour (with a warning if it's hard to read on your theme), font, corner style, card or flat sections, background (theme, accent glow or blurred banner), banner height, profile photo shape and interactive extras.
- **Interactive extras** (on by default, in every theme and template): clicking a photo, profile avatar, or banner opens it full size, with previous/next (arrow keys or swipe) and its caption for album photos. **⤢ Open** shows a post in a larger view, and the address (`#post-…`, `#photo-…`) links straight to it. Tables in text blocks sort when you click a column heading. Like, Share, Comment, **Follow+** and Join ring first show a short note that the action happens in Circle Studio, with an **Open in Circle Studio** button and, for visitors without the app, the link to copy or share. Visitors can tick **Don't ask again on this site** to skip it. It's a few KB of built-in script with no library and nothing loaded from elsewhere. Turn it off in Site Design for a page with no extras.
- **Page layout:** your banner, photo, name, bio and links always stay at the top. Below them, arrange **blocks** by dragging (or with the arrow buttons): photo albums (grid or carousel, all or chosen albums), posts and shares (filter by kind, limit the count), friends, **text** (Markdown, including tables), an image, link buttons, a featured post or album, contact links and a guestbook. Hide a block without deleting it, rename its heading, or reset to the default layout.

Your design is saved in your signed `profile.json`, so it travels with your site. The published page and the preview come from the same code, so what you see is what gets published. Text blocks are rendered safely: HTML and unsafe links are never passed through.

**About the browser's "Open …?" prompt:** when a visitor confirms an action, the browser asks before opening Circle Studio. That prompt is part of the browser, so no page can change or skip it. Chrome and Edge offer **Always allow** for that site (on https pages). While you run Studio from source, the prompt names it "Electron", because browsers show the name of the program that registered `webring://`. An installed (packaged) build shows "Circle Studio".

### Media Library

The **Media Library** tab holds your photo albums. Add JPEG or PNG photos with **Add Photos** or by dropping them on an album, then caption them, add alt text, reorder them, pick a cover, or replace and delete photos.

Album descriptions are written in **Markdown** (headings, links, lists, quotes and tables), with a Write / Preview switch. They're rendered safely on your page: HTML and unsafe links are never passed through. Site Design text blocks use the same editor.

- **Post to feed and Card / Expanded:** each album has a **Post to feed** checkbox (off for new albums) that also announces it in your posts as "posted an album", and a **Card / Expanded** choice for Photos. Card shows the cover, title and photo count; Expanded shows every photo.
- **Album pages and link previews:** every album gets its own page at `albums/<name>/`, whose address is fixed when the album is created, so renaming it never breaks a shared link. Shared links show the album's cover and title as a preview.
- **What gets published:** a web copy of each photo (longest side up to 2048 px) and a 480 px thumbnail, rotated upright, with all camera metadata, including GPS location, removed. Your originals stay on your computer.
- **Signed album manifests:** each album is published with `media/albums/<album>/manifest.json`, signed with your key, listing every photo and the exact file behind it (URL, SHA-256 hash, size, dimensions). File names are based on the content, so a replaced photo gets a new URL and nobody sees a stale copy.
- **Publishing only sends changes:** to a local folder, SFTP/FTP or GitHub Pages, Studio uploads only new or changed files and removes photos you deleted. It only ever removes files it published itself; anything else on your server or in your repo is left alone. If files there were changed by hand, use **Re-upload everything at next publish**.
- **Friends see changes on their next sync:** replaced photos update, and removed ones disappear from their feed.

### Feed window, local ranking, saved posts and older posts

History grows forever, so Studio keeps syncing small and puts you in charge of your timeline:

- **Local gravity-decay feed ranking ("Tune My Feed"):** Switch between **Chronological** and **Smart (Gravity Decay)** on the Neighborhood Feed. Open **Tune My Feed** to adjust recency decay, mutual-friend boost, and tag preferences — all computed locally in SQLite with no server-side algorithm or engagement tracking.

- **Your feed keeps a window.** On the Neighborhood Feed, **Keep** sets how long friends' posts stay: 1 week, 1 month, 3 months (the default), 1 year or forever. Older posts aren't synced and are cleared from your feed. Friends' likes and comments on *your* posts are always kept.
- **Albums are one card.** A friend's album appears as one card, with a **N new** badge when they add photos, never one entry per photo. Click it to open the album view, where you can like, share, comment or save the album or any photo. Albums a friend didn't post to their feed aren't shown; use **Albums ↗** on their card in Friends to open their Photos section.
- **Save what matters.** **☆ Save** on a friend's post or photo keeps a private copy under **Saved**, with a local copy of its image (re-encoded without metadata) and your own note. Saved posts stay after they leave your feed window or your friend removes them, and they're never published.
- **Unchanged files aren't downloaded.** Each friend's signed manifest lists a fingerprint for each of their files, so a friend with nothing new costs one small request. See [Syncing many friends](#syncing-many-friends).
- **You publish recent posts, with archives.** Your `items.json` holds the last 90 days of posts (at least your 50 newest). Older ones move to signed monthly archives (`api/archive/items-YYYY-MM.json`), so friends download less. `items.json` lists each archive's SHA-256, so a copy can be checked against your signed index. Your page lists them under **Older posts**, and each month loads when a visitor opens it. Studio itself still shows all your posts.

### Syncing many friends

Sync is built to stay quick with hundreds or thousands of friends:

- **16 friends at a time.** **Sync All** checks 16 friends' sites at once. While it runs, the status message shows a running count (for example *Syncing friends… 340 / 1000*), and the feed refreshes as posts come in.
- **One request when nothing changed.** Your signed manifest lists a fingerprint for each of your files. When a friend's manifest hasn't changed, or lists the same fingerprints as last time, Studio downloads nothing else from them. Publishing unchanged content produces byte-identical files, so a republish doesn't make friends download everything again.
- **Compressed downloads.** Studio asks for gzip/brotli, which cuts downloads about 5× on hosts that compress JSON (most do, including GitHub Pages).
- **Unreachable friends wait.** If a friend's site fails, Sync All skips it for 15 minutes, then 30, doubling up to a day, so dead sites don't slow every sync. Syncing that one friend from their card always tries, and a successful sync clears the wait.
- **Problems are shown, not hidden.** When one of a friend's files can't be used (it doesn't parse, or doesn't match their manifest), the rest of their sync still runs and their card shows **⚠ Sync problem**. The Sync All message counts them; click it to see just those friends. A missing file isn't a problem.

**Expected sync times.** These come from the sync load test (`npm run loadtest:sync`), with a 150 ms round trip to each friend's host, typical for a host on another continent. Hosts nearer to you are faster: at 50 ms, times are about a third of these.

| Friends | First sync | Sync, nothing new | Sync, 20% posted | Download, nothing new | Download per month (hourly sync) |
|---:|---:|---:|---:|---:|---:|
| 100 | 8 s | 3 s | 3 s | 0.05 MB | ~40 MB |
| 250 | 20 s | 7 s | 8 s | 0.12 MB | ~100 MB |
| 500 | 40 s | 14 s | 16 s | 0.24 MB | ~200 MB |
| 1,000 | 1.3 min | 29 s | 31 s | 0.5 MB | ~390 MB |
| 2,000 | 2.7 min | 57 s | 63 s | 1 MB | ~0.8 GB |

- The first sync downloads everything: about 22 MB for 1,000 friends, each with 60 posts and 24 photos' details. (Photos themselves load from friends' sites when you view them.)
- When friends' sites are down, the first sync that finds them takes longer, since Studio waits up to 10 s for each. With 7% of 1,000 friends failing, that sync took about 55 s. The next one skips them and is back to about 27 s.
- Studio stays responsive while syncing. The longest pause measured was under 0.2 s, even at 2,000 friends.
- Before these changes, Studio checked friends one at a time and re-requested all six files. A 1,000-friend sync with nothing new took about 20 minutes and 6,000 requests. It now takes about 29 seconds and 1,000 requests.

For the **Sync friends & rings** schedule, every 15 minutes is fine up to around 1,000 friends. With more than that, hourly keeps each sync well inside its interval. The times above are estimates from a local test with network delay added, not measurements on real hosts. [tests/load/README.md](tests/load/README.md) explains how they're calculated and how to run the test yourself.

### Letting people know you added them

Studio has no server or inbox, so adding someone as a friend doesn't notify them. Instead:

- **Send a signed link.** **Let them know** on a friend's card makes a private `webring://friend-notice` link, signed with your key, to send however you like: **Copy Link**, **Copy Markdown**, or **Show QR Code** to scan from another device. Their Studio checks it's addressed to them, under 30 days old and signed by your site's key, then lists you under **Added you** with **Add back**, **Dismiss** and **Block**. Your site must be published first. Nothing is added automatically.
- **Mutual friends.** When you sync a friend whose signed, public friends list includes you, their card shows **↔ Mutual**.
- **People in your rings.** When rings sync, members whose public friends list includes you appear under **Added you**, even if you haven't added them yet. Studio only checks ring members (at most 200 per sync) and skips your friends and anyone blocked.

Private friends are never published, so they can't be discovered. "Added you" and Mutual status stay on your computer.

### Webrings

A webring is a circle of sites linked by **← Prev**, **Next →** and **Random**. Each ring has a **maintainer** who decides who's in it. Everything still runs on static files:

- The maintainer publishes a **signed member list** (the ring's *ring file*, `api/rings/<name>.json`) and a plain directory page (`rings/<name>/`). The page's address is the **ring address** people share and paste to join.
- **To join:** paste the ring address into **Join a Webring**. Studio verifies the ring and gives you a private, signed **request link** to send the maintainer however you like (as a link, Markdown or a QR code). Once they approve it and publish, your next sync makes you a member, and your next publish shows the ring's bar. Requests are never published.
- **To host:** create a ring under **Rings You Host**, share its ring address, and paste the request links people send you into **Review a Join Request** to approve, decline or ban. One persona can host several rings, separate from its friend list.
- **Leaving and removal:** if you remove a ring and publish, the maintainer's next sync drops you. If a maintainer removes, bans or closes a ring, members' Studios pick that up on their next sync. Maintainers can also hide a member from Prev/Next/Random without removing them.
- **Navigation:** Prev/Next are written into your page when you publish. When a visitor clicks them, the page re-reads the ring file so removed sites are skipped, falling back to the saved link if that fails.

Studio only trusts a ring file signed by its maintainer's key, served from the maintainer's own site, and never older than the last copy it saw. Unsigned or unverified ring files never update saved membership, neighbors, or status, and only verified rings (`hubVerified`) are published in `connections.json`.

### Webring Hubs

A Webring Hub is an optional website that lists Webring sites so people can find each other, and can offer more through extensions. Anyone can run one. Studio works fine without them, and your site never depends on one.

- **Add a Webring Hub** in the **Publish** tab with its address. Adding it doesn't list you.
- **Find people:** in the **Friends** tab, search a hub and click **Use in Add Friend**. Studio then reads and checks that person's own site, exactly as if you'd typed the address. Search results aren't saved.
- **List my site** (optional, per hub): once your site is published, the hub reads and checks your signed files itself. Turning it off sends a removal request signed with your site's key.
- **Keeping your listing fresh:** after each publish, from the app, a schedule or an MCP agent, Studio waits until your live site shows the new version, then asks each hub that lists you to re-read it. If the host hasn't updated yet, Studio tries again after 2, 6 and 15 minutes and at every **Sync All**, and gives up after 24 hours. If a hub's operator removed or blocked your listing, Studio doesn't list you again.
- **Your key and the hub:** a hub pins your site's key the first time it lists you, the same way Studio pins friends' keys. **Rotate Signing Key…** keeps your listing, because the hub follows the signed rotation certificate. A key that changes without one is refused until the hub's operator accepts it, so whoever takes over your domain doesn't take over your listing.
- **Extensions:** hubs can offer extra features, shown as badges next to each hub. Studio refreshes each hub's list once a day. With the **Key witness** extension, the **Check with Webring Hubs** button on a friend card compares the key Studio pinned for that friend with the keys the hub has seen. That's useful when Studio warns that a friend's key changed. It's one more opinion, not proof: nothing is saved, and your pinned key isn't changed.

Webring Hub settings are kept per persona, go through that persona's proxy, and are never published.

> [!NOTE]
> **Static-Site Doctrine — Why is Webring Hub strictly optional and zero-trust?**
> If a Hub ever held your signing keys, hosted your sole copy of your posts, or required Hub login to view your site, it would quietly become another centralized platform. Instead, Webring Hub acts only as a **discovery directory, passive offline mailbox** (for `friend-handshake` and `ap-mailbox`), or **blind static relay**. It verifies your site's Ed25519 signatures from your own published files—and if a Hub disappears tomorrow, your static site, your `did:web`, and your direct peer-to-peer friend ring keep working without interruption.

**Running your own hub.** A hub is a separate project, [`webring-hub-php`](https://github.com/lnsCorey/webring-hub-php): a PHP 8.1+ and MySQL (or SQLite) server for ordinary shared hosting, with an operator page at `/admin` for reviewing, blocking and re-checking listings, managing **Community Relay** hosted sites & invite codes, and managing **ActivityPub Passive Mailboxes**. Its README and `docs/` cover deployment and extensions (`social`, `groups`, `webhook-sync`, `relay`, `ap-mailbox`, `news`, `music-lab`, `key-witness`, `arcade`). The design is in [docs/architecture/webring-hub.md](docs/architecture/webring-hub.md).

### Toolsmith (Sandboxed QuickJS-WASM Code Executor)

In **Advanced Mode → Toolsmith**, you (or an AI assistant via MCP or the built-in Local LLM) can write reusable personal JavaScript tools that extend what your static site and local Studio can do—such as generating a profile topic index widget, building a standalone `/pages/bookshelf/index.html` reading list, or summarizing your friends' last 7 days into a private memory note.

- **True WebAssembly Isolation (`quickjs-emscripten`):** Scripts execute inside a pure-WASM QuickJS runtime with hard **32 MB heap**, **512 KB stack**, and **3s CPU interrupt** limits. Zero Node.js APIs (`fs`, `process`, `require`, `fetch`, `Buffer`) exist inside the sandbox, and zero native C++ binaries are required across Windows, macOS, or Linux.
- **Explicit Least-Privilege Capabilities:** Every tool declares only the `studio` methods it needs (`read:profile`, `read:own-items`, `read:friends-feed`, `write:memory-note`, `write:draft-post`, `emit:static-block`). Private keys, credentials, and your own friends-only posts are never exposed.
- **Strict Peer-Feed Isolation:** `studio.getFriendsFeed()` strips both decrypted friends-only peer posts and unverified rows, and Studio refuses to save or run any tool combining `read:friends-feed` with `emit:static-block` so crawled peer data can never leak onto your public static site.
- **Dry-Run First & Strict-CSP Static Output:** Runs default to dry-run preview. Applying emitted static blocks either upserts a signed Markdown `text` widget into `profile.layout` or writes a standalone `/pages/<slug>/index.html` rendered through `renderMarkdown()` with `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; base-uri 'none'; form-action 'none';`. Stored scripts (`user_tools`) stay strictly local in SQLite and are never exported.

> [!NOTE]
> **Static-Site Doctrine — Why run user/AI scripts locally at build time instead of in visitors' browsers?**
> Allowing dynamic user plugins or LLM-written JavaScript to run live on a published social page would turn every profile into an XSS vector and break Circle Studio's hash-pinned Content Security Policy. By executing tools **locally inside a QuickJS-WASM sandbox at build time** and emitting only **sanitized, signed static Markdown/HTML**, you get malleable, customizable personal software while every visitor still receives a fast, zero-tracking, script-hardened static page.

### Built-In Local LLM Assistant (Ollama / LM Studio)

In **Advanced Mode → AI Agent (MCP)**, you can connect a local OpenAI-compatible model (such as **Ollama** on `http://127.0.0.1:11434/v1` or **LM Studio** on `http://127.0.0.1:1234/v1`) to manage Circle Studio on your behalf—syncing friends, summarizing your neighborhood feed, drafting queued posts, searching hubs, or drafting & repairing **Toolsmith** scripts—with zero cloud API keys required.

- **Loopback-Only by Default:** Rejects non-localhost endpoints unless you explicitly opt in to a LAN/remote OpenAI-compatible server; optional API keys are sealed via Electron's OS keychain (`safeStorage`) and fail closed if unavailable.
- **4096-Token Compact Tool Schemas:** Curated MCP tools are automatically compacted so local 7B–14B models (like `qwen2.5:7b` or `llama3.1:8b`) fit comfortably inside a default `4096`-token context window.
- **Identical Security Gate & Persona Pinning:** Every tool call the local model makes routes through `WebringMcpServer.handleJsonRpc` with `personaId` unconditionally pinned to the active persona—so local writes stay **Held** for review and outward actions (like publishing or saving/running Toolsmith scripts) pause in **Pending Approvals** for your confirmation.

> [!NOTE]
> **Static-Site Doctrine — Why route a Local LLM through MCP approval gates instead of direct database writes?**
> Even a local model running on your own GPU reads untrusted text when summarizing your friends' posts, making prompt injection a real risk. Routing every local-model action through the exact same **MCP tier policy, persona pinning, Held Changes queue, and human Pending Approvals** guarantees that an untrusted peer post can never silently publish, alter your `did:web`, or cross persona boundaries.

### Zero-Trust Federation (Bluesky & ActivityPub / Fediverse)

In the **Federation** tab, you can reach wider social networks while keeping your static Webring site as the canonical source of truth:

- **Bluesky (AT Protocol):** Connect using your Bluesky handle and an App Password (sealed in your OS keychain). Cross-post directly from Studio, pull likes/reposts/replies back into Studio, and reply inline.
- **ActivityPub / Fediverse:** Studio generates and seals an RSA-2048 HTTP-Signature keypair locally, publishes `api/actor.json` and `api/webfinger.json` on your static site, and signs outbound `Create(Note)` and `Accept(Follow)` deliveries directly from your computer. Connect a Hub's passive **`ap-mailbox`** extension to hold inbound follows and replies while your laptop is offline — the Hub never holds your private keys, and disconnecting in Studio automatically releases your mailbox handle (`POST /v1/unregister`).
- **Federated Post Deletion:** Deleting a cross-posted item in **Posts, Likes & Shares** lets you optionally remove it remotely too (`com.atproto.repo.deleteRecord` on Bluesky and signed `Delete(Tombstone)` activities to ActivityPub followers).

### Scheduling

In the **Publish** tab, the **Schedule** card sets two jobs per persona:

- **Sync friends & rings**, from every 15 minutes up to weekly
- **Publish if anything changed**, to your export folder, SFTP/FTP host or GitHub Pages, optionally syncing first

Each job can also add a random delay of up to 5, 15 or 30 minutes (**jitter**), so personas sharing a computer don't all run at the same moment.

Every persona with a schedule runs, even when it isn't the one you have open. Scheduled publishes are skipped when nothing has changed. Jobs run one at a time and never overlap a sync or publish you start by hand.

Schedules run while Studio is running. With **background mode** on (the default), closing the window leaves Studio in the menu bar / system tray so schedules keep going. Quit from the tray icon or with Cmd+Q. You can also have Studio **start at login**. If your computer was asleep or Studio was closed, each missed job runs once when it's back. Failures are recorded on the Schedule card and can raise a notification. Local changes made by an MCP agent are held from automatic publishing until you review them or publish manually.

## Connecting an MCP agent

Studio includes a [Model Context Protocol](https://modelcontextprotocol.io) server, so an AI agent (Claude Code, Claude Desktop, Cursor, or your own scripts) can read and manage your personas, posts, friends, rings, schedules and publishing. The **AI Agent (MCP)** tab lists every tool, shows the agent's requests and recent decisions, and (in development builds only) has a console for trying tools.

**Guided setup by an agent.** The server tells agents about the `guided-setup` prompt, which walks a new user through signing in to GitHub, creating their site, publishing and checking it's live. It uses the same steps as the in-app wizard. The tools are `webring_get_setup_status`, `webring_github_login_start` / `webring_github_login_poll` (the user approves a code on github.com, and the agent never sees the token), `webring_setup_github_site`, `webring_publish` and `webring_check_live_site`. Signing in, creating the site and publishing need the live connection below.

**Webring Hubs from an agent.** `webring_hubs` lists, adds and removes hubs; `webring_search_hub` searches one; `webring_set_hub_listing` lists or unlists your site; and `webring_check_key_with_hubs` compares a friend's pinned key with what key-witness hubs have seen. `webring_publish` and `webring_crawl_all_friends` also notify hubs, as the app does.

There are two ways to connect.

**1. Live connection to the running app (recommended)**

While Studio is open, it serves MCP on `127.0.0.1` with a fixed port. This is the only route that can **publish**, since signing needs the keychain, and agent actions show up in the app immediately.

- In the **AI Agent (MCP)** tab, click **Copy config** (a JSON block for clients that take one) or **Copy Claude Code command**. For Claude Code that's:

  ```bash
  claude mcp add --transport http webring-studio http://127.0.0.1:<port>/mcp --header "Authorization: Bearer <token>"
  ```

- Any other client: add a Streamable HTTP server at `http://127.0.0.1:<port>/mcp` and send the header `Authorization: Bearer <token>` with every request.

Every route on the loopback HTTP/SSE server (`/mcp`, `/mcp/message`, `/mcp/sse`, and `/mcp/health`) requires the token in that header, whether or not an `Origin` header is sent. A token in the URL (`?token=`) isn't accepted: URLs end up in logs, shell history and process lists. Web pages are always refused. Treat the token like a password. It's kept in `mcp-http.json` in Studio's data folder (see [Installation](#installation) for where that is), which is inside your user profile; on Windows that's what protects it (the file's `0600` mode has no effect there). To issue a new token, quit Studio, delete `mcp-http.json`, and reopen it.

**MCP safety controls:**

- **Read-only by default, and remembered.** Agents start in read-only mode: they can read, but not change anything, and Studio makes **no network requests** for them (a hub list comes from what's stored; searching a hub or checking the live site needs writes allowed). **Allow Local Writes** in the MCP tab lifts it. The choice is saved, and the command-line server follows it.
- **Private data stays private.** Until you turn on **Allow agents to read private data**, agents see only public friends, no saved posts, and your profile without publishing settings (hosts, user names, local paths) or add-on ids. Results say what was left out. Content from friends' posts can contain instructions aimed at your agent, so only allow this for agents you trust. No tool can change either setting.
- **Each call stays in its persona.** A call for another persona (`personaId`) never touches the active one, and switching persona in the app during a call doesn't redirect it. Switching or creating a persona is itself an outward action.
- **Outward actions need your approval.** Tools are `read`, `local-write` or `outward`. Outward ones (publishing, deleting, keys, the proxy, profile and site address changes, analytics/ad add-ons, GitHub sign-in, adding or removing a hub, and turning on scheduled or automatic publishing) pop up an approval: what the agent wants in plain words, the persona, and any local file in full. **Deny** is the default and Enter never approves. A request expires after 30 minutes; at most 20 wait at once. The MCP tab keeps the last decisions.
- **Agent changes are held from publishing.** Anything an agent changes that would appear on your site is held: auto-publish, scheduled publishes and an agent's own publish skip it ("Held — agent changes need review"), even after a restart. Review it in the **Agent changes waiting for your review** panel and **Release for publishing**, or publish manually (Studio asks first).
- **The export folder is yours to choose.** Only **Change folder…** in the app sets it, and Studio only writes into an empty folder or one it exported to before (marked `.webring-studio-export`). An agent's export always goes to that folder.
- **Untrusted feed isolation:** `webring_get_neighborhood_feed` excludes unverified entries by default and labels peer-authored content as untrusted data.

**2. Standalone stdio server**

This works even when Studio is closed. It can read, post, sync and edit schedules, but it **can't publish**.

```bash
npm run build:electron
```

Then configure your MCP client to run:

| Field | Value |
|---|---|
| Command | the full path to `node` (for example `/usr/local/bin/node`) |
| Arguments | `<repo>/dist-electron/electron/mcp/cli.js`, `--data-dir`, `<your data folder>` |

`npm run mcp` starts the same server from the terminal.

## Development

Requires Node 24 (see .nvmrc). Run `nvm use` before `npm ci`.

| Command | What it does |
|---|---|
| `npm run dev` | Build the UI and the Electron code, then launch the app |
| `npm run build` | Build both without launching |
| `npm run build:vite` / `npm run build:electron` | Build just the UI / just the Electron code |
| `npm test` | Run the test suite (Vitest, `tests/*.test.ts`) |
| `npm run loadtest:sync` | Measure how syncing scales with 50–2000 friends ([tests/load/README.md](tests/load/README.md)) |
| `npx tsc -p tsconfig.json --noEmit` | Type-check the UI |
| `npx tsc -p tsconfig.electron.json --noEmit` | Type-check the Electron code |
| `npm run mcp` | Build and start the stdio MCP server |
| `node scripts/brand-dev-electron.mjs` | macOS: show "Circle Studio" and its icon in the Dock and app menu when running from source (runs automatically after `npm install` and before `npm run dev`) |
| `python3 scripts/generate-icons.py` | Regenerate every app icon and branded image from `images/logo-icon.png` (macOS) |

**No native modules.** Storage uses Node's built-in `node:sqlite`, available in Node 24 (tests, stdio MCP server) and in Electron 45's bundled Node 24 (the app), so nothing is compiled during install. If `ELECTRON_RUN_AS_NODE=1` is set in your shell (some editors set it), `npm run dev` will fail to open a window; unset it first.

**Testing against local sites.** Studio refuses `http://` and local-network addresses for friends, rings and hubs. To test with a site or hub on `127.0.0.1` (for example `php -S 127.0.0.1:8080 index.php` in `webring-hub-php`), start Studio with `WEBRING_ALLOW_PRIVATE_PEERS=1` set. Never set it for everyday use.

**Project layout**

| Path | Contents |
|---|---|
| `electron/main.ts`, `electron/preload.ts` | App lifecycle, tray, IPC |
| `electron/editContextMenu.ts` | The right-click menu (Cut/Copy/Paste, spelling, link actions) |
| `electron/db/database.ts` | SQLite schema and queries, and the signed site bundle |
| `electron/services/` | Friend crawler, webrings, site generator, publisher (SFTP/FTP, GitHub Pages, Community Relay), personas, scheduler, guided setup (`setupService.ts`, `githubAuth.ts`), identity recovery (`identityRecovery.ts`), local feed ranking (`feedRanking.ts`), QuickJS-WASM Toolsmith (`toolExecutor.ts`), Local LLM Agent bridge (`localLlmAgent.ts`), and federation bridges (`atprotoBridge.ts`, `activityPubBridge.ts`) |
| `electron/mcp/` | MCP server (stdio CLI, and loopback HTTP/SSE) |
| `electron/security/` | Keychain encryption, private-network guard, SOCKS5/HTTP proxy for syncing and the Studio window |
| `src/shared/schema.ts` | Data schemas (zod), signing and verification, `did:web` |
| `src/shared/friendsCrypto.ts` | End-to-end encrypted (`X25519 + HKDF-SHA256 + AES-256-GCM`) Friends-Only static feed envelopes with chaff-padded recipient slots |
| `src/shared/copy.ts` | Simple vs. Advanced Mode definitions, plain-language copy dictionary, and mode fallback routing |
| `src/studio/App.tsx` | The Studio UI (Simple Mode & Advanced Mode navigation) |
| `src/studio/ToolsmithPanel.tsx` | Advanced-Mode QuickJS-WASM Toolsmith workshop UI (templates, capability picker, dry-run, Local LLM drafting & repair) |
| `src/studio/LocalLlmPanel.tsx` | Built-in Ollama / LM Studio assistant chat & provider auto-detection UI |
| `src/studio/TaskFirstHelp.tsx` | Simple-Mode task-first onboarding & plain-English static-social guides |
| `src/studio/SiteDesignPanel.tsx` | Site Design: look & feel options and page layout blocks |
| `src/studio/SetupWizard.tsx` | The first-run setup wizard and the Setup & Health card |
| `src/studio/FriendEditor.tsx` | The inline editor for a friend's details |
| `src/studio/QrCodeSvg.tsx` | Copy Link / Copy Markdown / QR code for `webring://` links (built-in QR encoder) |
| `src/shared/markdown.ts` | Safe Markdown renderer for text blocks (also embedded in published pages) |
| `electron/services/webringHubService.ts` | Webring Hubs: search, listing, signed unlisting, pings after publish, key check |
| `src/studio/WebringHubPanels.tsx` | The Webring Hub panels in the Publish and Friends tabs |
| `src/studio/IdentityRecoveryTab.tsx` | Portable Recovery Vaults, 12/24-word seed phrases, and M-of-N Social Recovery UI |
| `src/studio/FederationSettingsView.tsx` | Bluesky (AT Protocol) and ActivityPub / Fediverse bridge settings, followers & replies |
| `docs/architecture/federation.md` | How federation, signing and webrings fit together |
| `docs/architecture/webring-hub.md` | Webring Hub design, extensions and roadmap |

`AGENTS.md` and `SPEC.md` describe the project's goals and conventions for contributors, human or AI.

## Legal

**Use at your own risk.** Circle Studio is experimental software provided **"as is", without warranty of any kind**, express or implied, including fitness for a particular purpose and non-infringement. To the maximum extent permitted by law, the authors and contributors are not liable for any loss or damage arising from its use. That includes lost or corrupted data, lost or leaked keys and credentials, content published by mistake, and charges or penalties from hosting providers or third-party services.

You are responsible for:

- **Backups:** keep your own copies of your data folder and anything you publish.
- **What you publish:** everything in your export is public. Check it before publishing, and make sure you have the rights to the text, photos and links you share.
- **Third-party terms:** your hosting provider (GitHub, your SFTP/FTP host) and any add-on you enable (Google Analytics, Google AdSense, Giscus/Utterances) has its own terms and privacy obligations. For example, analytics and ads may require a cookie notice or consent in your region.
- **Other people's data:** friends' content you sync stays on your computer, but treat it with the same care you'd want for yours.

### License

Circle Studio is open-source software, licensed under the [Apache License, Version 2.0](LICENSE) (`Apache-2.0`). See [LICENSE](LICENSE) and [NOTICE](NOTICE) for full terms and trademark notices.

Your own content (profile, posts, photos and links) stays yours; the license covers the program, not what you write or upload with it.
