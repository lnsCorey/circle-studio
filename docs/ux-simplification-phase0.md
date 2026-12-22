# Phase 0: Circle Studio UX Simplification Spec

**Target Audiences**
- **Simple Mode (Default):** Creators, freelancers, and everyday non-developer users looking to augment algorithm-driven platforms (Facebook, Instagram) with a personal, user-owned social space.
- **Advanced Mode (Opt-in Toggle in Settings / Sidebar):** Developers, power users, and builders using AI Agent Personas, agentic memory/steering, workspaces, raw JSON/DID inspection, custom SFTP/FTP hosts, proxies, and off-label workflows.

## 1. Plain-Language Vocabulary (`src/shared/copy.ts`)

| Concept | Simple Mode Label | Lay Explanation |
|---|---|---|
| `did:web` identity | **Your Verified Web Address** | Your permanent address on the open web that proves posts came from you. |
| Ed25519 signing key | **Your Digital Signature** | Like a personal wax seal stored only on your computer so nobody can fake your posts. |
| `Publish` | **Put Changes Online** | Copies your latest posts and photos to your public website. Nothing is public until you click this. |
| `Sync / Crawl Friends` | **Check for Updates** | Checks your friends' websites for new posts, photos, and replies. |
| `Endorsements` | **Likes & Replies on Your Posts** | Verified likes, shares, and comments friends left on your posts. |
| `Webring Hub` | **Community** | A shared gathering place where people discover each other and chat across their personal sites. |
| `Community Relay` | **Free Webring Hosting** | Simple, zero-setup hosting for your site — you still keep all your data and keys. |
| `audience: 'friends'` (E2EE) | **Friends Only 🔒** | Scrambled with private keys so only mutual friends you've accepted can read it. |
| `Mute` | **Hide from My Feed** | Quietly hides their posts from you. Nobody knows you hid them. |
| `Block` | **Block** | Removes them from your feed, stops syncing them, removes their comments from your site, and revokes Friends-Only access. |
| `Vault (.circlestudio-vault)` | **Account Backup File** | An encrypted backup of your posts, friends, and signature key. |
| `Seed Phrase` | **Recovery Words** | 12 or 24 words that restore your digital signature if you ever lose your computer. |
| `MCP Server` (Simple) | **Connect an AI Assistant** | Lets an AI assistant help draft posts or organize your site with your approval. |

## 2. Navigation & Information Architecture

- **Simple Mode (Default):** 5 primary task places (**Home**, **Create**, **People**, **My Site**, **Put Online**) + **Help** + **Settings** (with a 1-click **Simple / Advanced** mode switch).
- **Advanced Mode:** Full developer/agentic sidebar (Agent Memory & Notes, Workspaces, Full MCP Console, Federation, JSON Schema Output, SFTP/Analytics/AdSense/Preflight Publish tabs, Proxy/Key Rotation/Sandbox).

## 3. Task-First Help

- **Shelf A — "How do I…?":** 10 everyday 3–6 step checklists in plain language.
- **Shelf B — "How Circle Studio Works":** 6 one-page lay explainers with *"Why it's built this way"* boxes.
- **Shelf C — "Advanced & Developer Guides":** Direct access to all 13 deep technical guides.
