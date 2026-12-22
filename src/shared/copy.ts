/**
 * Shared plain-language vocabulary and Simple / Advanced mode helpers for Circle Studio.
 *
 * Simple Mode is tailored for creators, freelancers, and everyday non-developer users
 * augmenting algorithm-driven social platforms with a user-owned space.
 * Advanced Mode exposes full developer, Agent Persona, MCP, Federation, and raw-schema tools.
 */

export type UiMode = 'simple' | 'advanced';

export const UI_MODE_STORAGE_KEY = 'webring-studio.uiMode';

export interface CopyEntry {
  simple: string;
  advanced: string;
  explain: string;
}

export const STUDIO_COPY = {
  didIdentity: {
    simple: 'Your Verified Web Address',
    advanced: 'did:web Identity',
    explain: 'Your permanent address on the open web that proves posts really came from you.',
  },
  signingKey: {
    simple: 'Your Digital Signature',
    advanced: 'Ed25519 Signing Key',
    explain: 'Like a personal wax seal stored only on your computer so nobody can fake your posts.',
  },
  publishAction: {
    simple: 'Put Changes Online',
    advanced: 'Publish',
    explain: 'Copies your latest posts and photos to your public website. Nothing is public until you click this.',
  },
  syncAction: {
    simple: 'Check for Updates',
    advanced: 'Sync Friends',
    explain: 'Checks your friends’ websites for new posts, photos, and replies.',
  },
  endorsements: {
    simple: 'Likes & Replies on Your Posts',
    advanced: 'Back-Endorsements',
    explain: 'Verified likes, shares, and comments friends left on your posts.',
  },
  communityHub: {
    simple: 'Community',
    advanced: 'Webring Hub',
    explain: 'A shared gathering place where people discover each other and chat across their personal sites.',
  },
  relayHosting: {
    simple: 'Free Webring Hosting',
    advanced: 'Community Relay',
    explain: 'Simple, zero-setup hosting for your site — you still keep all your data and keys.',
  },
  friendsOnly: {
    simple: 'Friends Only 🔒',
    advanced: 'Friends-Only (E2EE)',
    explain: 'Scrambled with private keys so only Friends you have completed a handshake with can read it.',
  },
  muteAction: {
    simple: 'Hide from My Feed',
    advanced: 'Mute',
    explain: 'Quietly hides their posts from you. Nobody knows you hid them.',
  },
  blockAction: {
    simple: 'Block',
    advanced: 'Block',
    explain:
      'Removes them from your feed, stops checking their site, removes their comments from your site, and revokes Friends-Only access.',
  },
  vaultBackup: {
    simple: 'Account Backup File',
    advanced: 'Encrypted .circlestudio-vault',
    explain: 'An encrypted backup of your posts, friends, and signature key you can store safely in cloud drive or USB.',
  },
  recoveryPhrase: {
    simple: 'Recovery Words',
    advanced: '12/24-Word Recovery Seed Phrase',
    explain: '12 or 24 words that restore your digital signature if you ever lose your computer.',
  },
  mcpAssistant: {
    simple: 'Connect an AI Assistant',
    advanced: 'AI Agent (MCP)',
    explain: 'Lets an AI assistant (like Claude Desktop or Antigravity) help draft posts or organize your site with your approval.',
  },
  profiles: {
    simple: 'Profiles',
    advanced: 'Personas',
    explain: 'Keep separate identities (for example personal vs. creative business) completely apart.',
  },
} as const satisfies Record<string, CopyEntry>;

export type CopyKey = keyof typeof STUDIO_COPY;

export function tCopy(key: CopyKey, mode: UiMode): string {
  return STUDIO_COPY[key][mode];
}

export function loadUiMode(): UiMode {
  try {
    const raw = window.localStorage.getItem(UI_MODE_STORAGE_KEY);
    return raw === 'advanced' ? 'advanced' : 'simple';
  } catch {
    return 'simple';
  }
}

export function saveUiMode(mode: UiMode): void {
  try {
    window.localStorage.setItem(UI_MODE_STORAGE_KEY, mode);
  } catch {
    // ignore storage failures
  }
}

/** Tabs that are only shown when Advanced Mode is enabled. */
export const ADVANCED_ONLY_TABS = new Set<string>([
  'schemas',
  'memory',
  'federation',
  'advanced',
  'toolsmith',
]);

/** Publish sub-tabs hidden in Simple Mode so Publish stays focused on putting changes online. */
export const ADVANCED_ONLY_PUBLISH_SUBTABS = new Set<string>([
  'preflight',
  'local',
  'analytics',
  'adsense',
]);

export function isTabVisibleInMode(tabId: string, mode: UiMode): boolean {
  if (mode === 'advanced') return true;
  return !ADVANCED_ONLY_TABS.has(tabId);
}

/** Maps an Advanced-only tab back to a sensible Simple Mode landing tab when switching modes. */
export function fallbackTabForSimpleMode(currentTab: string): string {
  if (!ADVANCED_ONLY_TABS.has(currentTab)) return currentTab;
  if (currentTab === 'schemas') return 'preview';
  if (currentTab === 'memory') return 'items';
  if (currentTab === 'federation' || currentTab === 'advanced') return 'data';
  return 'feed';
}
