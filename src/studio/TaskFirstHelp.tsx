import React, { useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  Compass,
  HelpCircle,
  Lock,
  Sparkles,
  Wrench,
  ArrowRight,
} from 'lucide-react';
import type { UiMode } from '../shared/copy';

export interface HowToGuide {
  id: string;
  title: string;
  time: string;
  summary: string;
  steps: string[];
  actionLabel?: string;
  targetTab?: string;
}

export interface ExplainerCard {
  id: string;
  title: string;
  body: string;
  whyItMatters: string;
}

export const HOW_DO_I_GUIDES: HowToGuide[] = [
  {
    id: 'write-post',
    title: 'Write a post and add photos',
    time: '1 min',
    summary: 'Share an update, note, or photo on your personal website.',
    steps: [
      'Open Write & Share in the left sidebar.',
      'Write your message in the post box (you can format headings, bold text, links, and lists).',
      'To attach photos, open Photos to create an album or add images from your computer.',
      'Choose who can see it: Everyone (public) or Friends Only 🔒.',
      'Click Put Changes Online when you are ready for your website to update.',
    ],
    actionLabel: 'Go to Write & Share',
    targetTab: 'items',
  },
  {
    id: 'friends-only-post',
    title: 'Share a Friends-Only (private) post',
    time: '1 min',
    summary: 'Publish posts that only Friends you have completed a handshake with can read.',
    steps: [
      'Make sure you and your friend have completed a Friend Handshake in People.',
      'In Write & Share, switch the post audience from Everyone to Friends Only 🔒.',
      'Write your post and save it.',
      'Click Put Changes Online. Studio scrambles (encrypts) the post on your computer so only your Friends can read it.',
    ],
    actionLabel: 'Open Write & Share',
    targetTab: 'items',
  },
  {
    id: 'add-friend',
    title: 'Follow someone, become Friends & add to Your Circle',
    time: '2 min',
    summary: 'Follow a personal website, complete a Friend Handshake, and promote closest Friends into Your Circle.',
    steps: [
      'Open People in the left sidebar and enter their website address (for example, https://alex.github.io) to Follow them.',
      'Click Check for Updates so Studio fetches and verifies their digital signature.',
      'Send or accept a Friend Handshake in People so both sides exchange private reading keys and become Friends.',
      'Once they are a Friend, click ☆ Add to Circle to include them in Your Circle.',
    ],
    actionLabel: 'Open People',
    targetTab: 'friends',
  },
  {
    id: 'read-reply',
    title: 'Read and reply to friends’ posts',
    time: '1 min',
    summary: 'Catch up chronologically without an engagement algorithm.',
    steps: [
      'Open Home in the left sidebar.',
      'Click Check for Updates to pull the newest posts from your friends.',
      'Use the filter pills (Everyone, Friends Only 🔒, Inner Circle) to focus your reading.',
      'Click Comment / Reply on any post to write a reply, then click Put Changes Online so your friend sees it.',
    ],
    actionLabel: 'Go to Home',
    targetTab: 'feed',
  },
  {
    id: 'join-community',
    title: 'Join a Community',
    time: '2 min',
    summary: 'Discover other personal sites and participate in group conversations.',
    steps: [
      'Open Communities in the left sidebar (if hidden, enable Webring Hub features in Settings or connect a Hub during Setup).',
      'Enter a Community (Webring Hub) address and inspect its description and membership policy.',
      'Choose your visibility (Private, Members Only, or Public) and click Join.',
      'Once approved, use Prev, Random, or Next below Your Communities to browse members (with Follow right on the card) and optionally enable live community comment threads on your profile.',
    ],
    actionLabel: 'Open Communities',
    targetTab: 'communities',
  },
  {
    id: 'customize-site',
    title: 'Customize how my website looks',
    time: '2 min',
    summary: 'Update your bio, avatar, banner, layout, and visual template.',
    steps: [
      'Open My Profile to edit your display name, handle, bio, avatar, desktop banner (3:1), and optional mobile banner (2:1).',
      'Click the (i) Banner Sizing Guide for recommended dimensions; visitors can click your avatar or banner on your live site to view it full size.',
      'Open Site Design to pick a layout template (classic or social-style), accent color, and page sections.',
      'Preview exactly what visitors will see, then click Put Changes Online.',
    ],
    actionLabel: 'Open Site Design',
    targetTab: 'preview',
  },
  {
    id: 'put-online',
    title: 'Put my changes online',
    time: '1 min',
    summary: 'Nothing leaves your computer until you choose to publish.',
    steps: [
      'Open Put Online in the left sidebar (or click the unpublished-changes button).',
      'Open Publish & Host Setup to pick your hosting option — your active option stays pinned at the top, and inactive options can be reordered.',
      'Click Publish / Put Changes Online — Studio builds your static files, signs them, and uploads only what changed.',
    ],
    actionLabel: 'Open Put Online',
    targetTab: 'publish',
  },
  {
    id: 'hide-or-block',
    title: 'Hide or block someone',
    time: '1 min',
    summary: 'Control what enters your Studio space and what appears on your site.',
    steps: [
      'Open People and locate the person you want to hide or block.',
      'Choose Hide from My Feed (Mute) to quietly hide their posts from your view without changing your website.',
      'Choose Block to stop checking their site, remove their comments from your website, remove them from your public friends list, and revoke their Friends-Only access on your next publish.',
    ],
    actionLabel: 'Open People',
    targetTab: 'friends',
  },
  {
    id: 'backup-account',
    title: 'Back up my account and move to a new computer',
    time: '3 min',
    summary: 'Protect your posts, friends, and digital signature against a lost laptop.',
    steps: [
      'Open Backup & Data in the left sidebar.',
      'Generate and write down your 12/24 Recovery Words (from Studio’s built-in 512-word list) and keep them somewhere safe offline.',
      'Export an encrypted Account Backup File (.circlestudio-vault) — it is safe to store in iCloud, Google Drive, or a USB drive.',
      'If you set up M-of-N Social Recovery, use Copy Policy JSON or View JSON to inspect and save your policy.',
      'On a new computer, install Circle Studio and import your backup file to pick up right where you left off.',
    ],
    actionLabel: 'Open Backup & Data',
    targetTab: 'data',
  },
  {
    id: 'mobile-companion',
    title: 'Use the Mobile Companion App on my phone',
    time: '2 min',
    summary: 'Read your feed, reply with Markdown & emojis, queue posts, and add friends from your phone — without putting your private keys on a server.',
    steps: [
      'Open My Profile in Desktop Studio and scroll to Mobile Companion.',
      'Choose a Webring Hub with Mobile Bridge enabled, name your phone, choose whether to allow Auto-Publish, and generate a Pairing QR Code + 6-digit PIN.',
      'Scan the QR code with your phone camera, confirm the 6-digit PIN, and install the Companion PWA to your home screen.',
      'Use Feed (All / Friends Only 🔒), Post (with Markdown toolbar & emoji picker), Friends (with + Add Friend and public profile links), Queue (edit or cancel pending items), and Me (your profile preview & live site link).',
      'While Desktop Studio is open, it automatically polls your Hub every 5 minutes (or click Sync Now), applies your queued actions, signs and publishes your site, and pushes a fresh encrypted feed snapshot back to your phone.',
      'Tip: On Android, tap Share → Webring Companion on any friend’s website (or tap Follow+ on mobile) to queue adding them right from your phone.',
    ],
    actionLabel: 'Open My Profile',
    targetTab: 'profile',
  },
  {
    id: 'connect-ai',
    title: 'Connect an AI assistant to help manage my site',
    time: '2 min',
    summary: 'Let Claude Desktop, Antigravity, or another local AI help draft posts with your approval.',
    steps: [
      'Open Connect AI Assistant in the left sidebar.',
      'Turn on the local assistant connection and copy the setup snippet into your AI app.',
      'Ask your assistant to draft posts or summarize friends’ updates — outward actions like publishing always pause for your approval first.',
    ],
    actionLabel: 'Open Connect AI Assistant',
    targetTab: 'mcp',
  },
];

export const HOW_IT_WORKS_CARDS: ExplainerCard[] = [
  {
    id: 'workshop-window',
    title: 'Your computer is the workshop; your website is the shop window',
    body: 'On traditional social media, a company’s servers hold your posts, photos, and friends. In Circle Studio, everything lives privately on your computer first. When you click Put Changes Online, Studio exports a clean, fast static website that anyone can read.',
    whyItMatters:
      'Even if a hosting service shuts down or changes its rules, you still have 100% of your posts, photos, friends, and identity safely on your own machine.',
  },
  {
    id: 'publish-vs-updates',
    title: 'Putting changes online vs. Checking for updates',
    body: 'Two simple actions keep your social space moving: Put Changes Online sends your new posts and edits out to your website. Check for Updates fetches new posts, photos, and replies from your friends’ websites.',
    whyItMatters:
      'Because there is no central server tracking you 24/7, you decide when to share and when to catch up — or you can turn on a gentle automatic schedule.',
  },
  {
    id: 'no-algorithm',
    title: 'Why there is no algorithm',
    body: 'Your Home feed shows posts from people you actually chose to follow, in chronological order (with optional Inner Circle and Friends-Only filters). Nobody pays to boost posts into your feed, and nothing is ranked to provoke outrage.',
    whyItMatters:
      'You can catch up with your real circle in five minutes and close the app feeling informed instead of drained.',
  },
  {
    id: 'digital-signature',
    title: 'What your Digital Signature does',
    body: 'Every time you publish, Studio stamps your files with a tiny cryptographic signature created by a private key stored in your computer’s keychain. Friends’ Studio apps automatically check that signature against your Verified Web Address.',
    whyItMatters:
      'It works like a personal wax seal: friends know a post truly came from you without needing a tech company to verify your identity.',
  },
  {
    id: 'privacy-layers',
    title: 'What is Public, Friends-Only 🔒, and Local-Only',
    body: 'Public posts are readable by anyone who visits your website. Friends-Only 🔒 posts are encrypted on your computer so only mutual friends you accepted can unlock them. Your private friends list, muted list, saved bookmarks, and drafts never leave your computer.',
    whyItMatters:
      'You can share broadly like a blog or privately like a close group chat — while keeping your personal social graph to yourself.',
  },
  {
    id: 'mobile-remote-control',
    title: 'Your phone is an encrypted remote control; your computer stays the vault',
    body: 'The Mobile Companion PWA never stores your master signing key or website publishing password. Instead, Desktop Studio encrypts a compact snapshot of your feed, friends, and profile with AES-256-GCM before uploading it to your Hub, and your phone encrypts any queued posts, likes, replies, or friend requests back to your computer.',
    whyItMatters:
      'You get a fast, installable mobile social experience while the Hub sees only scrambled ciphertext — and if you lose your phone, one click on Revoke in Desktop Studio cuts it off instantly without rotating your main identity key.',
  },
  {
    id: 'blocking-limits',
    title: 'What hiding and blocking can (and can’t) do on the open web',
    body: 'Blocking someone locks every door into your Studio space: Studio stops checking their site, removes their comments from your site, removes them from your public friends list, and revokes their key to your Friends-Only 🔒 posts on your next publish. However, because your public site is open HTML on the web, anyone can still view public pages in a regular browser.',
    whyItMatters:
      'Being honest about how the open web works helps you choose the right audience: keep sensitive updates Friends-Only 🔒, and treat public posts like a public storefront.',
  },
];

interface TaskFirstHelpProps {
  uiMode: UiMode;
  onNavigateTab: (tab: string) => void;
  onOpenTechnicalGuide: (sectionId: string) => void;
  onToggleUiMode: (mode: UiMode) => void;
  technicalGuides: Array<{ id: string; label: string }>;
}

export const TaskFirstHelp: React.FC<TaskFirstHelpProps> = ({
  uiMode,
  onNavigateTab,
  onOpenTechnicalGuide,
  onToggleUiMode,
  technicalGuides,
}) => {
  const [openGuideId, setOpenGuideId] = useState<string | null>(HOW_DO_I_GUIDES[0].id);
  const [showAdvancedGuides, setShowAdvancedGuides] = useState(uiMode === 'advanced');

  return (
    <div className="space-y-8">
      {/* Intro banner */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5 max-w-2xl">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300">
            <HelpCircle className="w-3.5 h-3.5" />
            Plain-Language Guide
          </div>
          <h3 className="text-xl font-bold text-white">How to use Circle Studio</h3>
          <p className="text-sm text-slate-300 leading-relaxed">
            Step-by-step instructions for everyday social tasks, plus plain-English explanations of
            how personal, user-owned social media works under the hood.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="text-slate-400">Interface mode:</span>
          <button
            type="button"
            onClick={() => onToggleUiMode(uiMode === 'simple' ? 'advanced' : 'simple')}
            className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold transition"
          >
            {uiMode === 'simple' ? 'Simple Mode (Switch to Advanced)' : 'Advanced Mode (Switch to Simple)'}
          </button>
        </div>
      </div>

      {/* Shelf A: How do I...? */}
      <section aria-labelledby="help-how-do-i" className="space-y-3">
        <div className="flex items-center gap-2">
          <Compass className="w-5 h-5 text-emerald-400" />
          <h3 id="help-how-do-i" className="text-lg font-bold text-white">
            How do I…?
          </h3>
          <span className="text-xs text-slate-400">Everyday tasks in 3–5 steps</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {HOW_DO_I_GUIDES.map((guide) => {
            const isOpen = openGuideId === guide.id;
            return (
              <div
                key={guide.id}
                className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden transition"
              >
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenGuideId(isOpen ? null : guide.id)}
                  className="w-full px-4 py-3.5 text-left flex items-start justify-between gap-3 hover:bg-slate-800/50 transition"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-semibold text-sm text-white flex items-center gap-2">
                      <span>{guide.title}</span>
                      <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 shrink-0">
                        {guide.time}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400">{guide.summary}</p>
                  </div>
                  {isOpen ? (
                    <ChevronDown className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                  )}
                </button>
                {isOpen && (
                  <div className="px-4 pb-4 pt-1 border-t border-slate-800/70 space-y-3">
                    <ol className="list-decimal list-inside space-y-1.5 text-xs text-slate-200 leading-relaxed">
                      {guide.steps.map((step, idx) => (
                        <li key={idx}>{step}</li>
                      ))}
                    </ol>
                    {guide.targetTab && guide.actionLabel && (
                      <button
                        type="button"
                        onClick={() => onNavigateTab(guide.targetTab!)}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/35 border border-indigo-500/30 text-indigo-200 transition"
                      >
                        <span>{guide.actionLabel}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Shelf B: How Circle Studio Works */}
      <section aria-labelledby="help-how-it-works" className="space-y-3">
        <div className="flex items-center gap-2">
          <Lock className="w-5 h-5 text-indigo-400" />
          <h3 id="help-how-it-works" className="text-lg font-bold text-white">
            How Circle Studio Works
          </h3>
          <span className="text-xs text-slate-400">
            The “how” and “why” of personal, secure social media
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {HOW_IT_WORKS_CARDS.map((card) => (
            <article
              key={card.id}
              className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col justify-between gap-3"
            >
              <div className="space-y-2">
                <h4 className="font-bold text-sm text-white">{card.title}</h4>
                <p className="text-xs text-slate-300 leading-relaxed">{card.body}</p>
              </div>
              <div className="p-3 rounded-xl bg-indigo-500/10 border border-indigo-500/20 text-xs text-indigo-200 leading-relaxed">
                <strong className="text-indigo-300">Why it’s built this way:</strong>{' '}
                {card.whyItMatters}
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* Shelf C: Advanced & Developer Guides */}
      <section className="bg-slate-900/70 border border-slate-800 rounded-2xl overflow-hidden">
        <button
          type="button"
          aria-expanded={showAdvancedGuides}
          onClick={() => setShowAdvancedGuides((v) => !v)}
          className="w-full px-5 py-4 flex items-center justify-between text-left hover:bg-slate-800/50 transition"
        >
          <div className="flex items-center gap-2.5">
            <Wrench className="w-4 h-4 text-slate-400" />
            <div>
              <h3 className="text-sm font-bold text-white">Advanced &amp; Technical Guides</h3>
              <p className="text-xs text-slate-400">
                Deep dives on GitHub Pages, SFTP, MCP automation, Bluesky/ActivityPub federation,
                and cryptographic security.
              </p>
            </div>
          </div>
          {showAdvancedGuides ? (
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
          ) : (
            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
          )}
        </button>
        {showAdvancedGuides && (
          <div className="px-5 pb-5 pt-2 border-t border-slate-800/80 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {technicalGuides.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => onOpenTechnicalGuide(g.id)}
                className="px-3 py-2.5 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-left text-xs font-medium text-slate-200 flex items-center justify-between gap-2 transition"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <BookOpen className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                  <span className="truncate">{g.label}</span>
                </span>
                <Sparkles className="w-3 h-3 text-slate-500 shrink-0" />
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
