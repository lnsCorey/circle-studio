import * as path from 'path';
import * as fs from 'fs';
import * as crypto from 'crypto';
import { resolveFriendAvatarUrl } from '../../src/shared/avatar';
import {
  DraftAnnotationRecord,
  formatAnnotationBlock,
  formatSteeringRulesContextBlock,
  isSteeringCategory,
  SteeringCategory,
  SteeringRuleRecord,
} from '../../src/shared/annotations';
import {
  AdsAddon,
  AlbumDisplay,
  AlbumItem,
  AlbumManifest,
  Appearance,
  AppearanceSchema,
  DEFAULT_LAYOUT,
  LayoutBlock,
  MAX_LAYOUT_BLOCKS,
  parseLayout,
  AlbumsDocument,
  albumDisplay,
  slugifyAlbumTitle,
  AnalyticsAddon,
  assertAllowedMediaReference,
  buildCanonicalUrl,
  buildPostSlug,
  postPageUrl,
  isAllowedMediaReference,
  buildDidDocument,
  canonicalizeJson,
  CompleteSiteBundle,
  ConnectionState,
  ConnectionsDocument,
  createKeyRotationCertificate,
  createSocialRecoveryPolicy,
  createSocialRecoveryRequest,
  EndorsementItem,
  FriendConnection,
  FriendKeyStatus,
  FriendVisibility,
  generateIdentityKeyPair,
  GuardianCoSignature,
  isValidAdSlotId,
  isUrlWithinSite,
  isValidGa4MeasurementId,
  ItemsDocument,
  KeyRotationCertificate,
  KeyRotationEntry,
  KeyRotationEntrySchema,
  RecoveryGuardian,
  signSocialRecoveryAsGuardian,
  SocialRecoveryCertificate,
  SocialRecoveryCertificateSchema,
  SocialRecoveryPolicy,
  SocialRecoveryPolicySchema,
  SocialRecoveryRequest,
  SocialRecoveryRequestSchema,
  verifySocialRecoveryCertificate,
  normalizeRingPagePath,
  computeRingNeighbors,
  documentFingerprint,
  ModerationAction,
  normalizeAdSensePublisherId,
  PLACEHOLDER_DISPLAY_NAME,
  PLACEHOLDER_SITE_URL,
  normalizeSiteUrl,
  PhotoItem,
  ProfileDocument,
  ProfileNow,
  ProfileNowSchema,
  ProfileTheme,
  SharedItem,
  SharedItemType,
  ItemAudience,
  ItemEvent,
  ItemEventSchema,
  ItemListing,
  ItemListingSchema,
  ItemVouch,
  ItemVouchSchema,
  signDocument,
  siteUrlToDidWeb,
  verifyKeyRotationChain,
  WEBRING_SCHEMA_VERSION,
  publicKeyFingerprint,
  WebringHubDocument,
  WebringManifest,
  WebringMembership,
  ProfileThemeSchema,
} from '../../src/shared/schema';
import { markdownToPlainText } from '../../src/shared/markdown';
import {
  deriveX25519KeyPairFromEd25519,
  encryptFriendsFeed,
  FriendsFeedEnvelope,
} from '../../src/shared/friendsCrypto';
import {
  isAvailable as isKeyCipherAvailable,
  isEncryptedKey,
  KeyCipher,
  openPrivateKey,
  openSecret,
  sealPrivateKey,
  sealSecret,
  SecretStorageUnavailableError,
} from '../security/keyVault';
import {
  isValidToolCapability,
  ToolCapability,
  UserToolRecord,
} from '../services/toolExecutor';
import {
  DEMO_PEER_SITE_URL,
  LEGACY_DEMO_ALBUM,
  LEGACY_DEMO_FRIEND,
  LEGACY_DEMO_ITEMS,
  LEGACY_DEMO_PHOTOS,
  LEGACY_DEMO_PROFILE,
  LEGACY_DEMO_WEBRING,
} from './legacyDemoContent';

/** Publishing credentials, sealed at rest and never returned by getProfile(). */
const SECRET_PUBLISH_FIELDS = ['password', 'githubToken', 'sftpKeyPassphrase'] as const;
type SecretPublishField = (typeof SECRET_PUBLISH_FIELDS)[number];

/**
 * What getProfile() shows in place of a stored credential. Sending it back unchanged (e.g. from
 * the Publish form) keeps the stored value; '' clears it; anything else replaces it.
 */
export const STORED_SECRET_PLACEHOLDER = '••••••••';

/**
 * A public key's fingerprint: SHA-256 of its SPKI DER bytes, in lowercase hex. The same key in
 * any PEM wrapping has the same fingerprint. An unreadable key falls back to its trimmed text.
 */
export function spkiFingerprint(publicKeyPem: string): string {
  try {
    const der = crypto.createPublicKey(publicKeyPem).export({ type: 'spki', format: 'der' });
    return crypto.createHash('sha256').update(der).digest('hex');
  } catch {
    return publicKeyPem.trim();
  }
}

/** A fingerprint as typed or shown (any case, spaces or colons) in the stored form. */
function normalizeFingerprint(value: string): string {
  return value.replace(/[\s:]/g, '').toLowerCase();
}

/** local_settings key: how many friend profiles migration 2 reset, for a one-time notice. */
const PROFILES_RESET_NOTICE_KEY = 'notice:friend_profiles_reset';

const sha256Hex = (text: string) => crypto.createHash('sha256').update(text).digest('hex');

/**
 * Canonical site key for moderation/block matching: ignores http vs https and optional leading `www.`
 * so blocking `https://alice.example` also matches `https://www.alice.example` and `http://alice.example`.
 */
export function canonicalBlockSiteKey(rawUrl: string): string {
  const norm = normalizeSiteUrl(rawUrl);
  try {
    const parsed = new URL(norm);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const port = parsed.port ? `:${parsed.port}` : '';
    const pathname = parsed.pathname.replace(/\/+$/, '');
    return `${host}${port}${pathname}`.toLowerCase();
  } catch {
    return norm.toLowerCase();
  }
}

/** A friend's feed row: one per (friend, canonical URL), so two friends never share a row. */
export const feedRowId = (friendUrl: string, url: string) => `feed-${sha256Hex(`${friendUrl}\0${url}`)}`;

/** An endorsement row: one per (author, source item URL). */
export const endorsementRowId = (authorUrl: string, url: string) => `end-${sha256Hex(`${authorUrl}\0${url}`)}`;

/**
 * A versioned schema change, run once in order of `version` and recorded in `PRAGMA user_version`.
 * The column probes in initializeSchema are the version 0 baseline.
 */
interface SchemaMigration {
  version: number;
  name: string;
  /** Runs inside a transaction; throwing rolls it back. */
  up: () => void;
}

/** The published files behind a Media Library photo (see electron/services/mediaLibrary.ts). */
export interface LocalPhotoMedia {
  url: string;
  thumbUrl: string;
  sha256: string;
  bytes: number;
  mimeType: string;
  width: number;
  height: number;
  thumbSha256: string;
  thumbBytes: number;
  thumbWidth: number;
  thumbHeight: number;
  originalPath: string;
}

/** Reads the stored Site Design columns; anything invalid is dropped rather than failing. */
function readDesign(row: Record<string, unknown>): { appearance?: Appearance; layout?: LayoutBlock[] } {
  const parse = (value: unknown) => {
    try {
      return value ? JSON.parse(String(value)) : undefined;
    } catch {
      return undefined;
    }
  };
  const appearance = AppearanceSchema.parse(parse(row.appearance_json) ?? {});
  const layoutRaw = parse(row.layout_json);
  return {
    ...(Object.keys(appearance).some((k) => appearance[k as keyof Appearance] !== undefined) ? { appearance } : {}),
    ...(Array.isArray(layoutRaw) ? { layout: parseLayout(layoutRaw) } : {}),
  };
}

/** Only the fields that have a value, so empty ones stay out of signed documents. */
function optionalText<T extends Record<string, string | undefined>>(fields: T): Partial<T> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value)) as Partial<T>;
}

/** A Media Library path (media/…) as an absolute URL on the site; https URLs pass through. */
function absoluteOnSite(url: string | undefined, siteUrl: string): string {
  const value = (url || '').trim();
  if (/^https:\/\//i.test(value)) return value;
  return value.startsWith('media/') ? `${siteUrl}/${value}` : '';
}

/** Reads a joined ring's stored rotation; anything that isn't a list of strings becomes empty. */
function parseRotationUrls(value: unknown): string[] {
  try {
    const parsed = JSON.parse(String(value || '[]'));
    return Array.isArray(parsed) ? parsed.filter((url): url is string => typeof url === 'string') : [];
  } catch {
    return [];
  }
}

export function albumManifestPath(albumId: string): string {
  return `media/albums/${albumId.replace(/[^a-zA-Z0-9_-]/g, '')}/manifest.json`;
}

export interface ToolPageRecord {
  slug: string;
  title: string;
  markdown: string;
  toolId?: string;
  updatedAt: string;
}

export interface PairedMobileDeviceRecord {
  deviceId: string;
  hubUrl: string;
  deviceLabel: string;
  devicePublicKeyPem: string;
  /** Sealed AES-256-GCM symmetric bridge key (never returned in plaintext to renderer). */
  hasBridgeKey: boolean;
  allowAutoPublish: boolean;
  status: 'active' | 'revoked';
  createdAt: string;
  updatedAt: string;
  lastSyncedAt?: string;
}

/** Guided-setup bookkeeping for a persona (see `setupService.ts`). Never exported. */
export interface SetupState {
  /** When the user closed the wizard without finishing; it then stops opening by itself */
  dismissedAt?: string;
  /** The last live-site check, so the Setup & Health card can show it without a network call */
  lastLiveCheck?: { at: string; state: string; message: string };
}

/** An extension a Webring Hub advertises in `/api/info` (see docs/architecture/webring-hub.md). */
export interface WebringHubExtensionInfo {
  id: string;
  version: string;
  apiVersion: number;
}

/**
 * A Webring Hub this persona uses (see `electron/services/webringHubService.ts` and
 * `docs/architecture/webring-hub.md`). Local only, never exported.
 */
export interface WebringHubRecord {
  /** The hub's base address, e.g. https://hub.example */
  url: string;
  /** The hub's own title from `/api/info`, for display only. */
  title: string;
  addedAt: string;
  /** The user chose to list this persona's site here (opt-in; off when added). */
  listMe: boolean;
  state: 'not-listed' | 'listed' | 'blocked' | 'key-changed' | 'error';
  /** Whether Studio emits a signed webhook ping to this hub after publish (default true). */
  pingEnabled?: boolean;
  lastListedAt?: string;
  lastPingAt?: string;
  /** HTTP status code of the last webhook ping attempt (or 0 on network/timeout failure). */
  lastPingStatus?: number | null;
  /** `updatedAt` of the published manifest the hub should be asked to re-read. */
  pendingPingFor?: string;
  pendingSince?: string;
  lastError?: string;
  /** Extensions the hub advertised in `/api/info` when last checked. Metadata only. */
  extensions?: WebringHubExtensionInfo[];
  infoCheckedAt?: string;
  /** Phase C4 Community membership state & cached metadata. */
  membership?: 'none' | 'pending' | 'member' | 'rejected' | 'removed';
  visibility?: 'private' | 'members' | 'public';
  webringOptIn?: boolean;
  joinedAt?: string;
  requestedAt?: string;
  memberCount?: number;
  hubCount?: number;
  joinPolicy?: 'approval' | 'open';
  publicDirectory?: boolean;
  publicSearch?: boolean;
  bannerUrl?: string;
  description?: string;
}

export const HUB_FEED_CACHE_LIMIT = 500;

/**
 * Isolated per-Hub feed cache row (`hub_feed_cache`). Never mixed with `network_feed`,
 * `items`, `friends`, or `endorsements`, and never exported to the user's static site.
 */
export interface HubFeedCacheRow {
  hubId: string;
  itemUri: string;
  authorDid: string;
  authorSiteUrl: string;
  publishedAt: string;
  rawSignedJson: string;
  verifiedAt: string;
}

export interface HubFeedEntry {
  hubId: string;
  itemUri: string;
  itemId: string;
  authorDid: string;
  authorSiteUrl: string;
  authorName: string;
  authorHandle: string;
  authorAvatarUrl: string;
  entryType: SharedItemType;
  title: string;
  targetUrl: string;
  category: string;
  commentary: string;
  mediaUrl: string;
  rating?: number;
  tags: string[];
  publishedAt: string;
  updatedAt?: string;
  verifiedAt: string;
  rawSignedJson: string;
}

export type SftpAuthMethod = 'password' | 'privateKey' | 'agent';

/** The SFTP sign-in method, for settings saved before it was stored. */
export function sftpAuthMethodOf(settings: { sftpAuthMethod?: string; sftpUseAgent?: boolean; sftpPrivateKeyPath?: string }): SftpAuthMethod {
  if (settings.sftpAuthMethod === 'password' || settings.sftpAuthMethod === 'privateKey' || settings.sftpAuthMethod === 'agent') {
    return settings.sftpAuthMethod;
  }
  if (settings.sftpUseAgent) return 'agent';
  if (settings.sftpPrivateKeyPath) return 'privateKey';
  return 'password';
}

/** The last time an SFTP server presented a different key than the pinned one. */
export interface SftpHostKeyMismatch {
  host: string;
  port: number;
  expectedFingerprint: string;
  presentedFingerprint: string;
  at: string;
}

export type DeployMethod = 'github' | 'remote' | 'relay' | 'local';

export interface LastDeployedTarget {
  method: DeployMethod;
  siteUrl: string;
  label: string;
  publishedAt: string;
}

/**
 * Resolves the active Deploy Site method for a persona.
 * Defaults to `'github'`, except for existing personas that already have an SFTP/FTP host,
 * a Community Relay, or a Local Folder workspace explicitly configured.
 */
export function resolveDeployMethod(settings?: Partial<PublishSettings> | null): DeployMethod {
  if (
    settings?.deployMethod === 'github' ||
    settings?.deployMethod === 'remote' ||
    settings?.deployMethod === 'relay' ||
    settings?.deployMethod === 'local'
  ) {
    return settings.deployMethod;
  }
  const hasRemote = Boolean(settings?.host?.trim());
  const hasGithub = Boolean(settings?.githubOwner?.trim() || settings?.githubRepo?.trim());
  const hasRelay = Boolean(settings?.relayUrl?.trim() && settings?.relayHandle?.trim());
  const hasLocal = Boolean(settings?.exportPath?.trim());
  if (hasRelay && !hasGithub && !hasRemote) return 'relay';
  if (hasRemote && !hasGithub) return 'remote';
  if (hasLocal && !hasGithub && !hasRemote && !hasRelay) return 'local';
  return 'github';
}

/**
 * True when the persona was previously published to a different host method than `targetMethod`.
 */
export function isHostSwitchPending(
  settings?: Partial<PublishSettings> | null,
  targetMethod?: DeployMethod
): boolean {
  const prev = settings?.lastDeployedTarget?.method;
  if (!prev) return false;
  const next = targetMethod ?? resolveDeployMethod(settings);
  return prev !== next;
}

export interface PublishSettings {
  exportPath: string;
  protocol: 'sftp' | 'ftp';
  host: string;
  port: number;
  username: string;
  password?: string;
  /** Set only by the main-process key picker (studio:pick-sftp-key), never from the window. */
  sftpPrivateKeyPath?: string;
  sftpUseAgent?: boolean;
  /** How SFTP signs in. Older settings derive it: agent, else a key file, else the password. */
  sftpAuthMethod?: SftpAuthMethod;
  /** The key file's passphrase, sealed like the password. */
  sftpKeyPassphrase?: string;
  ftpAllowInsecure?: boolean;
  remotePath: string;
  atprotoPdsUrl?: string;
  publishFriendsList?: boolean;
  stripRelationshipTags?: boolean;
  publishComments?: boolean;
  publishEndorsements?: boolean;
  publishWebringHub?: boolean;
  redactItemSourceAuthors?: boolean;
  /** Opt-in: emit a static, zero-JS /llms.txt public knowledge index at the site root. */
  publishLlmsTxt?: boolean;
  commentProvider?: 'none' | 'giscus' | 'utterances' | 'webring-hub';
  giscusRepo?: string;
  giscusRepoId?: string;
  giscusCategory?: string;
  giscusCategoryId?: string;
  commentHubUrl?: string;
  // Add-On 1: Google Analytics (GA4)
  analyticsEnabled?: boolean;
  analyticsMeasurementId?: string;
  analyticsRespectDnt?: boolean;
  analyticsAnonymizeIp?: boolean;
  analyticsTrackRingInteractions?: boolean;
  // Add-On 2: Google AdSense / Ads Monetization
  adsEnabled?: boolean;
  adsPublisherId?: string;
  adsEnableAutoAds?: boolean;
  adsGenerateAdsTxt?: boolean;
  adsHeaderSlotId?: string;
  adsInFeedSlotId?: string;
  adsFooterSlotId?: string;
  // Add-On 3: GitHub Pages Deploy
  githubOwner?: string;
  githubRepo?: string;
  githubBranch?: string;
  githubToken?: string;
  githubCustomDomain?: string;
  // Phase D: Community Relay Deploy (zero-trust static hosting)
  relayUrl?: string;
  relayHandle?: string;
  relayInviteCode?: string;
  /** Optional secondary fallback Community Relay (mirrors public static site only; never .circlestudio-vault). */
  fallbackRelayUrl?: string;
  fallbackRelayHandle?: string;
  fallbackRelayInviteCode?: string;
  /** Set once the old single webring hub has been converted into a hosted ring. */
  legacyHubMigrated?: boolean;
  /** Set once sample content seeded by earlier versions has been cleaned up. */
  legacyDemoContentRemoved?: boolean;
  /** Active mutually-exclusive Deploy Site method ('github' | 'remote' | 'relay'). */
  deployMethod?: DeployMethod;
  /** Per-persona opt-in for optional Webring Hub features (Communities, Relay, Mobile Companion, Hub Mailboxes). */
  hubFeaturesEnabled?: boolean;
  /** Snapshot of the last remote/GitHub target actually published, for host-switch detection. */
  lastDeployedTarget?: LastDeployedTarget;
  // Snapshot bookkeeping: when the static site was last generated and what it contained
  lastPublishedAt?: string;
  lastPublishedCounts?: PublishedCounts;
  /** Content fingerprint of the last published site, used to skip publishes with no changes. */
  lastPublishedFingerprint?: string;
}

export interface PublishedCounts {
  albumCount: number;
  photoCount: number;
  itemCount: number;
  friendCount: number;
  webringCount: number;
  endorsementCount: number;
}

export interface BlueskyFederationSettings {
  enabled: boolean;
  handle: string;
  pdsUrl: string;
  did: string;
  defaultCrossPost: boolean;
  pullRepliesOnSync: boolean;
  hasAppPassword: boolean;
  /** Only populated inside the main process when `includeSecret: true` is passed. */
  appPassword?: string;
}

export interface KeyBackupStatus {
  seedPhraseBackedUpAt?: string;
  lastVaultExportAt?: string;
  hasSocialGuardians: boolean;
  dismissedReminder?: boolean;
  guardianQuorumStatus?: 'none' | 'healthy' | 'degraded' | 'broken';
  guardianHealthyCount?: number;
  guardianThreshold?: number;
}

export interface SyncSessionClock {
  cumulativeActiveDays: number;
  lastUserSyncAt?: string;
  totalSyncSessions: number;
}

export type GuardianHeartbeatStatus = 'healthy' | 'quiet' | 'unreachable' | 'key-changed' | 'unverified';

export interface GuardianHealthEntry {
  did: string;
  siteUrl: string;
  displayName: string;
  status: GuardianHeartbeatStatus;
  lastVerifiedAt?: string;
  consecutiveFailures: number;
  inactiveActiveDays: number;
  detail: string;
}

export interface GuardianHealthReport {
  hasPolicy: boolean;
  threshold: number;
  totalGuardians: number;
  healthyCount: number;
  quorumStatus: 'none' | 'healthy' | 'degraded' | 'broken';
  cumulativeActiveDays: number;
  guardians: GuardianHealthEntry[];
}

export interface PrimaryRelayHealth {
  consecutiveFailures: number;
  firstFailureAt?: string;
  lastFailureAt?: string;
  lastSuccessAt?: string;
  lastError?: string;
  /** True only after >=3 consecutive failures spanning >=30 minutes (hysteresis anti-flap guard). */
  degraded: boolean;
}

export interface MemoryNoteRecord {
  id: string;
  title: string;
  content: string;
  tags: string[];
  sourceUrl?: string;
  relatedDid?: string;
  authorKind: 'human' | 'agent';
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export type MemoryCorpus = 'own' | 'notes' | 'saved' | 'circle' | 'friends' | 'people';

export interface MemorySearchResult {
  id: string;
  corpus: MemoryCorpus;
  provenance:
    | 'own'
    | 'private-note'
    | 'saved-bookmark'
    | 'verified-circle'
    | 'verified-friend'
    | 'relationship';
  verified: boolean;
  title: string;
  snippet: string;
  tags: string[];
  canonicalUrl?: string;
  authorName?: string;
  authorSiteUrl?: string;
  createdAt: string;
  score: number;
}

export interface MemoryContextPack {
  query: string;
  generatedAt: string;
  identity: {
    displayName: string;
    did: string;
    siteUrl: string;
    nowText?: string;
  };
  steeringContextBlock?: string;
  steeringRules?: SteeringRuleRecord[];
  stats: {
    totalMatches: number;
    byCorpus: Record<string, number>;
  };
  items: MemorySearchResult[];
}

export interface MemoryStats {
  ownPosts: number;
  privateNotes: number;
  savedBookmarks: number;
  circleFriends: number;
  totalFriends: number;
  verifiedFeedEntries: number;
  communities: number;
  topTags: Array<{ tag: string; count: number }>;
}

export interface ActivityPubFederationSettings {
  enabled: boolean;
  handle: string;
  mailboxHubUrl: string;
  inboxUrl: string;
  defaultCrossPost: boolean;
  rsaPublicKeyPem: string;
  hasRsaPrivateKey: boolean;
  /** Only populated inside the main process when `includeSecret: true` is passed. */
  rsaPrivateKeyPem?: string;
}

export interface ActivityPubFollowerRecord {
  actorId: string;
  inboxUrl: string;
  handle: string;
  displayName: string;
  followedAt: string;
}

export interface FederatedSyndicationRecord {
  itemId: string;
  network: 'bluesky' | 'activitypub';
  externalUri: string;
  externalCid: string;
  webUrl: string;
  postedAt: string;
  lastError: string;
}

export interface FederatedReplyRecord {
  id: string;
  itemId: string;
  network: 'bluesky' | 'activitypub';
  externalUri: string;
  externalCid: string;
  rootUri: string;
  rootCid: string;
  authorHandle: string;
  authorName: string;
  authorAvatar: string;
  body: string;
  webUrl: string;
  createdAt: string;
  fetchedAt?: string;
}

export interface SiteKey {
  siteUrl: string;
  did: string;
  publicKeyPem: string;
  keyStatus: 'pinned' | 'changed';
  firstSeenAt: string;
}

export type JoinedRingStatus = 'requested' | 'member' | 'removed' | 'closed' | 'legacy';

/** A ring this persona has joined (or asked to join), as tracked locally. */
export interface JoinedRing {
  id: string;
  name: string;
  hubUrl: string;
  description: string;
  status: JoinedRingStatus;
  maintainerUrl: string;
  maintainerDid: string;
  prevSiteUrl?: string;
  nextSiteUrl?: string;
  memberCount: number;
  directoryUrl?: string;
  /** The other sites in rotation at the last sync, for Random when the hub can't be read. */
  rotationUrls: string[];
  hubVerified: boolean;
  hubUpdatedAt?: string;
  lastSyncedAt?: string;
  requestToken?: string;
  syncWarning?: string;
  joinedAt: string;
}

export interface HostedRingMember {
  siteUrl: string;
  displayName: string;
  did: string;
  keyFingerprint: string;
  position: number;
  joinedAt: string;
  confirmedAt?: string;
  lastVerifiedAt?: string;
  failCount: number;
  hidden: boolean;
  /** From the member's verified profile.json, for the ring page. */
  avatarUrl: string;
  tagline: string;
}

export interface HostedRingBan {
  siteUrl: string;
  did: string;
  keyFingerprint: string;
  reason: string;
  createdAt: string;
}

/** A ring this persona maintains and publishes. */
export interface HostedRing {
  id: string;
  slug: string;
  name: string;
  description: string;
  hubPath: string;
  hubUrl: string;
  directoryPath: string;
  directoryUrl: string;
  maintainerIsMember: boolean;
  status: 'active' | 'closed';
  /** Ring page design. `rules` is Markdown; `bannerUrl` is a Media Library path or https URL. */
  tagline: string;
  rules: string;
  bannerUrl: string;
  accent: string;
  createdAt: string;
  updatedAt: string;
  members: HostedRingMember[];
  bans: HostedRingBan[];
}

export interface ModerationEntry {
  siteUrl: string;
  action: ModerationAction;
  createdAt: string;
}

/**
 * Counts of rows a curated view left out, so the UI can show what moderation is hiding.
 */
export interface CuratedExclusions {
  muted: number;
  blocked: number;
  unverified: number;
}

export interface CuratedView<T> {
  entries: T[];
  excluded: CuratedExclusions;
}

export interface NetworkFeedEntry {
  id: string;
  friendSiteUrl: string;
  friendName: string;
  friendAvatarUrl: string;
  friendDid: string;
  entryType: 'photo' | 'album' | 'post' | 'like' | 'share' | 'recommendation' | 'comment';
  title: string;
  canonicalUrl: string;
  targetUrl: string;
  commentary: string;
  mediaUrl: string;
  tags: string[];
  /** Album rows: the newest photo's createdAt (or the album's, if it's empty). */
  createdAt: string;
  verifiedSignature: boolean;
  /** 'public' (default) or 'friends' (decrypted from a mutual friend's /api/friends-feed.enc.json). */
  audience?: ItemAudience;
  /** Photo rows: the canonical URL of the album they belong to. Photo rows aren't in the main feed. */
  albumUrl?: string;
  /** Album rows: how many photos the album has. */
  photoCount?: number;
  /** Album rows: photos first seen since the album was last opened. */
  newCount?: number;
  /** Album rows: up to 3 absolute thumbnail URLs for the card. */
  peekUrls?: string[];
}

/** A friend's post or photo the user saved: a private copy kept outside the feed window. */
export type FriendNoticeSource = 'link' | 'ring';

/** A change an agent made, held from publishing until the user releases it. */
export interface HeldAgentChange {
  tool: string;
  summary: string;
  at: string;
}

export type FriendSyncNoticeKind = 'rollback_blocked';

/**
 * Something a friend's sync refused that the user should know about (friend_sync_notices).
 * 'rollback_blocked': the friend served an older copy of a document than one already verified.
 */
export interface FriendSyncNotice {
  siteUrl: string;
  friendName: string;
  kind: FriendSyncNoticeKind;
  doc: string;
  servedUpdatedAt: string;
  lastVerifiedUpdatedAt: string;
  createdAt: string;
}

/** Someone who added this persona as a friend (database.ts friend_notices). Never exported. */
export interface FriendNotice {
  siteUrl: string;
  displayName: string;
  avatarUrl: string;
  /** 'link': they sent a signed link. 'ring': seen in a shared ring member's connections.json. */
  source: FriendNoticeSource;
  ringName: string;
  firstSeenAt: string;
  lastSeenAt: string;
  dismissedAt?: string;
}

export interface SavedPost {
  id: string;
  canonicalUrl: string;
  friendSiteUrl: string;
  friendName: string;
  friendAvatarUrl: string;
  entryType: NetworkFeedEntry['entryType'];
  title: string;
  commentary: string;
  targetUrl: string;
  /** The image on the friend's site. */
  mediaUrl: string;
  /** Studio's copy of the image (media/saved/...), never published; empty if it couldn't be saved. */
  localMediaUrl: string;
  tags: string[];
  note: string;
  createdAt: string;
  savedAt: string;
  verifiedSignature: boolean;
}

interface SqlStatementAdapter {
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
  run(...params: unknown[]): unknown;
}

interface SqlDatabaseAdapter {
  exec(sql: string): void;
  prepare(sql: string): SqlStatementAdapter;
  close(): void;
}

/**
 * Opens the database with Node's built-in `node:sqlite` (Node 22.13+, and Electron 45+'s
 * bundled Node 24), so no native module has to be compiled during install.
 */
function openSqliteAdapter(dbPath: string): SqlDatabaseAdapter {
  let nodeSqlite: { DatabaseSync: new (path: string) => SqlDatabaseAdapter & { prepare(sql: string): SqlStatementAdapter } };
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    nodeSqlite = require('node:sqlite');
  } catch {
    throw new Error(
      `Circle Studio needs Node.js 22.13 or newer (built-in node:sqlite); this is Node ${process.versions.node}.`
    );
  }
  const db = new nodeSqlite.DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  return {
    exec: (sql: string) => db.exec(sql),
    prepare: (sql: string) => {
      const stmt = db.prepare(sql);
      return {
        get: (...params: unknown[]) => stmt.get(...params),
        all: (...params: unknown[]) => stmt.all(...params),
        run: (...params: unknown[]) => stmt.run(...params),
      };
    },
    close: () => db.close(),
  };
}

export interface StudioDatabaseOptions {
  /** Seals the private key at rest. Without one, the key is stored and read as plaintext. */
  keyCipher?: KeyCipher;
  defaultExportPath?: string;
  initialProfile?: {
    siteUrl?: string;
    handle?: string;
    displayName?: string;
    tagline?: string;
    bio?: string;
    location?: string;
    avatarUrl?: string;
    bannerUrl?: string;
    interests?: string[];
    theme?: ProfileTheme;
    atprotoHandle?: string;
  };
}

/** Friends' posts stay in the feed this many days unless the user picks another window (0 = forever). */
export const DEFAULT_FEED_RETENTION_DAYS = 90;

/** A network_feed row; album fields only on album rows, albumUrl only on photos in an album. */
function mapNetworkFeedRow(r: Record<string, unknown>): NetworkFeedEntry {
  const entryType = r.entry_type as NetworkFeedEntry['entryType'];
  const albumUrl = String(r.album_url || '');
  return {
    id: String(r.id),
    friendSiteUrl: String(r.friend_site_url),
    friendName: String(r.friend_name),
    friendAvatarUrl: String(r.friend_avatar_url || ''),
    friendDid: String(r.friend_did || ''),
    entryType,
    title: String(r.title),
    canonicalUrl: String(r.canonical_url),
    targetUrl: String(r.target_url),
    commentary: String(r.commentary || ''),
    mediaUrl: String(r.media_url || ''),
    tags: JSON.parse(String(r.tags_json || '[]')),
    createdAt: String(r.created_at),
    verifiedSignature: Boolean(r.verified_signature),
    audience: (r.audience === 'friends' ? 'friends' : 'public') as ItemAudience,
    ...(albumUrl ? { albumUrl } : {}),
    ...(entryType === 'album'
      ? {
          photoCount: Number(r.photo_count || 0),
          newCount: Number(r.new_count || 0),
          peekUrls: JSON.parse(String(r.peek_json || '[]')) as string[],
        }
      : {}),
  };
}

/** A published document's content, ignoring its own `updatedAt` and signature. */
function publishedContentHash(doc: Record<string, unknown>): string {
  const { updatedAt: _updatedAt, proof: _proof, ...content } = doc;
  return crypto.createHash('sha256').update(canonicalizeJson(content)).digest('hex');
}

/** Sync All skips an unreachable friend for 15 min after a failure, doubling up to a day. */
const SYNC_BACKOFF_BASE_MS = 15 * 60 * 1000;
const SYNC_BACKOFF_MAX_MS = 24 * 60 * 60 * 1000;

/** Published items.json keeps the last PUBLISH_WINDOW_DAYS, and never fewer than PUBLISH_MIN_RECENT items. */
export const PUBLISH_WINDOW_DAYS = 90;
export const PUBLISH_MIN_RECENT = 50;

/** Splits items (newest first) into the recent ones for items.json and the older ones for archives. */
export function splitItemsForPublishing(items: SharedItem[], nowMs: number): { recent: SharedItem[]; archived: SharedItem[] } {
  const sorted = [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const cutoff = new Date(nowMs - PUBLISH_WINDOW_DAYS * 86400000).toISOString();
  let split = sorted.findIndex((item, index) => index >= PUBLISH_MIN_RECENT && item.createdAt < cutoff);
  if (split === -1) split = sorted.length;
  return { recent: sorted.slice(0, split), archived: sorted.slice(split) };
}

/**
 * Validates event details for a post (null/undefined = none). Throws a readable error so the
 * compose form and MCP tools can show what's wrong.
 */
function validateItemEvent(type: SharedItemType, value: unknown): ItemEvent | null {
  if (value === undefined || value === null) return null;
  if (type !== 'post') throw new Error('Only posts can be events.');
  const parsed = ItemEventSchema.safeParse(value);
  if (!parsed.success) throw new Error(`Event details are not valid: ${parsed.error.issues.map((i) => i.message).join('; ')}`);
  const e = parsed.data;
  return {
    startsAt: e.startsAt,
    ...(e.endsAt ? { endsAt: e.endsAt } : {}),
    ...(e.allDay ? { allDay: true } : {}),
    ...(e.location && e.location.trim() ? { location: e.location.trim() } : {}),
    ...(e.url && e.url.trim() ? { url: e.url.trim() } : {}),
  };
}

/** Validates ask/offer details for a post (null/undefined = none). */
function validateItemListing(type: SharedItemType, value: unknown): ItemListing | null {
  if (value === undefined || value === null) return null;
  if (type !== 'post') throw new Error('Only posts can be asks or offers.');
  const parsed = ItemListingSchema.safeParse(value);
  if (!parsed.success) throw new Error('An ask or offer needs kind "ask" or "offer" and status "open" or "closed".');
  return parsed.data;
}

/** Validates vouch details for a post (null/undefined = none). */
function validateItemVouch(type: SharedItemType, value: unknown): ItemVouch | null {
  if (value === undefined || value === null) return null;
  if (type !== 'post') throw new Error('Only posts can be vouches.');
  const parsed = ItemVouchSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(`Vouch details are not valid: ${parsed.error.issues.map((i) => i.message).join('; ')}`);
  }
  const v = parsed.data;
  const skill = v.kind === 'skill' && v.skill ? v.skill.trim().slice(0, 60) : undefined;
  return {
    subjectDid: v.subjectDid.trim(),
    subjectSiteUrl: v.subjectSiteUrl.trim().replace(/\/+$/, ''),
    ...(v.subjectName && v.subjectName.trim() ? { subjectName: v.subjectName.trim().slice(0, 120) } : {}),
    kind: v.kind,
    ...(skill ? { skill } : {}),
  };
}

function parseStoredJson<T>(raw: unknown, schema: { safeParse: (v: unknown) => { success: boolean; data?: T } }): T | undefined {
  if (typeof raw !== 'string' || raw === '') return undefined;
  try {
    const parsed = schema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** An item's title, or one derived from its text when left empty (as when it was created). */
function defaultItemTitle(type: SharedItemType, title: string | undefined, commentary: string | undefined, targetAuthorName?: string): string {
  const trimmed = (title || '').trim();
  if (trimmed) return trimmed;
  if (type === 'post') {
    // Posts are Markdown: the title is the first line of their plain text
    const firstLine = markdownToPlainText(commentary || '').split('\n').find((line) => line.trim()) || 'Wall Post';
    const line = firstLine.trim();
    return line.length > 72 ? `${line.slice(0, 69)}...` : line;
  }
  if (type === 'comment') return targetAuthorName ? `Comment on ${targetAuthorName}'s post` : 'Comment';
  return 'Shared Item';
}

export class StudioDatabase {
  private db: SqlDatabaseAdapter;
  private keyCipher?: KeyCipher;
  public readonly dbPath: string;

  constructor(
    storageDir: string,
    dbFileName = 'webring-studio.sqlite',
    options?: StudioDatabaseOptions
  ) {
    if (!fs.existsSync(storageDir)) {
      fs.mkdirSync(storageDir, { recursive: true });
    }
    this.dbPath = path.join(storageDir, dbFileName);
    this.db = openSqliteAdapter(this.dbPath);
    this.keyCipher = options?.keyCipher;
    this.initializeSchema();
    this.ensureDefaultProfile(options);
    this.sealPrivateKeyAtRest();
    this.sealPublishSecretsAtRest();
    this.sealProxyAtRest();
    this.migrateLegacyHub();
    this.removeLegacyDemoContent();
  }

  /**
   * Earlier versions seeded sample content (a sample profile, album, posts, the fictional friend
   * "Maya Lin" and a fake webring) that would otherwise end up on the user's published site.
   * Removes it once, row by row, only where it still matches what was seeded. Anything the user
   * edited is kept. Everything crawled from the fictional demo peer goes regardless.
   */
  private removeLegacyDemoContent(): void {
    const stored = this.readStoredPublishSettings();
    if (stored.legacyDemoContentRemoved) return;

    this.transaction(() => {
      const run = (sql: string, ...params: unknown[]) => this.db.prepare(sql).run(...params);

      // The fictional friend and everything crawled from her site
      run(
        'DELETE FROM friends WHERE id = ? AND site_url = ? AND display_name = ?',
        LEGACY_DEMO_FRIEND.id,
        LEGACY_DEMO_FRIEND.siteUrl,
        LEGACY_DEMO_FRIEND.displayName
      );
      run('DELETE FROM network_feed WHERE friend_site_url = ?', DEMO_PEER_SITE_URL);
      run('DELETE FROM endorsements WHERE author_site_url = ?', DEMO_PEER_SITE_URL);
      run('DELETE FROM site_keys WHERE site_url = ?', DEMO_PEER_SITE_URL);
      run('DELETE FROM moderation WHERE site_url = ?', DEMO_PEER_SITE_URL);

      run('DELETE FROM webrings WHERE id = ? AND hub_url = ?', LEGACY_DEMO_WEBRING.id, LEGACY_DEMO_WEBRING.hubUrl);
      for (const item of LEGACY_DEMO_ITEMS) {
        run('DELETE FROM items WHERE id = ? AND title = ?', item.id, item.title);
      }
      for (const photo of LEGACY_DEMO_PHOTOS) {
        run('DELETE FROM photos WHERE id = ? AND url = ? AND album_id = ?', photo.id, photo.url, LEGACY_DEMO_ALBUM.id);
      }
      run(
        `DELETE FROM albums WHERE id = ? AND title = ?
           AND NOT EXISTS (SELECT 1 FROM photos WHERE album_id = albums.id)`,
        LEGACY_DEMO_ALBUM.id,
        LEGACY_DEMO_ALBUM.title
      );

      // Reset sample profile fields the user never changed
      const legacy = LEGACY_DEMO_PROFILE;
      const resets: Array<[string, string, string]> = [
        ['site_url', legacy.siteUrl, PLACEHOLDER_SITE_URL],
        ['handle', legacy.handle, new URL(PLACEHOLDER_SITE_URL).hostname],
        ['display_name', legacy.displayName, PLACEHOLDER_DISPLAY_NAME],
        ['tagline', legacy.tagline, ''],
        ['bio', legacy.bio, ''],
        ['location', legacy.location, ''],
        ['avatar_url', legacy.avatarUrl, ''],
        ['banner_url', legacy.bannerUrl, ''],
        ['interests_json', JSON.stringify(legacy.interests), '[]'],
        ['atproto_handle', legacy.atprotoHandle, ''],
      ];
      for (const [column, seeded, replacement] of resets) {
        run(`UPDATE profile SET ${column} = ? WHERE id = 1 AND ${column} = ?`, replacement, seeded);
      }

      this.db
        .prepare('UPDATE profile SET publish_settings_json = ? WHERE id = 1')
        .run(JSON.stringify({ ...this.readStoredPublishSettings(), legacyDemoContentRemoved: true }));
    });
  }

  /**
   * The old "publish webring hub" setting published an unsigned api/webring-hub.json listing the
   * user plus their public friends. Convert it, once, into a hosted ring at the same path with the
   * same members, so existing links keep working.
   */
  private migrateLegacyHub(): void {
    const profile = this.getProfile();
    if (!profile.publishSettings.publishWebringHub || profile.publishSettings.legacyHubMigrated) {
      return;
    }
    const existing = this.db
      .prepare("SELECT id FROM hosted_rings WHERE hub_path = 'api/webring-hub.json'")
      .get();
    if (!existing) {
      const ring = this.createHostedRing({
        name: `${profile.displayName}'s Webring Circle`,
        description: `Federated friend ring maintained by ${profile.displayName}`,
        hubPath: 'api/webring-hub.json',
      });
      for (const friend of this.getFriends().filter((f) => f.visibility === 'public')) {
        this.addRingMember(ring.id, {
          siteUrl: friend.siteUrl,
          displayName: friend.displayName,
          did: friend.did || siteUrlToDidWeb(friend.siteUrl),
          keyFingerprint: friend.pinnedPublicKeyPem ? publicKeyFingerprint(friend.pinnedPublicKeyPem) : '',
          joinedAt: friend.addedAt,
        });
      }
    }
    const row = this.db.prepare('SELECT publish_settings_json FROM profile WHERE id = 1').get() as {
      publish_settings_json: string;
    };
    const stored = JSON.parse(String(row.publish_settings_json || '{}'));
    this.db
      .prepare('UPDATE profile SET publish_settings_json = ? WHERE id = 1')
      .run(JSON.stringify({ ...stored, publishWebringHub: false, legacyHubMigrated: true }));
  }

  /**
   * Encrypts a plaintext private key (new or from an older build) once a cipher is available.
   */
  private sealPrivateKeyAtRest(): void {
    if (!this.keyCipher?.isAvailable()) return;
    const row = this.db.prepare('SELECT private_key_pem FROM profile WHERE id = 1').get() as
      | { private_key_pem: string }
      | undefined;
    if (!row || isEncryptedKey(row.private_key_pem)) return;
    this.db
      .prepare('UPDATE profile SET private_key_pem = ? WHERE id = 1')
      .run(sealPrivateKey(row.private_key_pem, this.keyCipher));
  }

  private readStoredPublishSettings(): Record<string, unknown> {
    const row = this.db.prepare('SELECT publish_settings_json FROM profile WHERE id = 1').get() as
      | { publish_settings_json: string }
      | undefined;
    return JSON.parse(String(row?.publish_settings_json || '{}'));
  }

  /** True when the OS keychain can seal secrets for this persona now. */
  public isKeyVaultAvailable(): boolean {
    return isKeyCipherAvailable(this.keyCipher);
  }

  /**
   * Refuses to store a new secret unencrypted unless the user agreed to (`allowPlaintext`): with no
   * keychain, sealSecret would keep it as plain text in the database file.
   */
  private assertSecretCanBeStored(value: string | undefined, options: { allowPlaintext?: boolean }): void {
    if (!value || isEncryptedKey(value) || options.allowPlaintext || this.isKeyVaultAvailable()) return;
    throw new SecretStorageUnavailableError();
  }

  /**
   * Seals a proxy URL stored as plain text (by an older build, or saved while the keychain was
   * unavailable) once the keychain is available. Runs at every start; migration 4 runs it once too.
   */
  private sealProxyAtRest(): void {
    if (!this.isKeyVaultAvailable()) return;
    const row = this.db.prepare("SELECT value FROM local_settings WHERE key = 'proxySettingsJson'").get() as
      | { value: string }
      | undefined;
    if (!row?.value) return;
    let parsed: { enabled?: unknown; proxyUrl?: unknown };
    try {
      parsed = JSON.parse(row.value);
    } catch {
      return;
    }
    const raw = typeof parsed.proxyUrl === 'string' ? parsed.proxyUrl.trim() : '';
    if (!raw || isEncryptedKey(raw)) return;
    this.db
      .prepare("UPDATE local_settings SET value = ? WHERE key = 'proxySettingsJson'")
      .run(JSON.stringify({ ...parsed, proxyUrl: sealSecret(raw, this.keyCipher) }));
  }

  /** Encrypts plaintext publishing credentials (from older builds or the MCP CLI) once a cipher is available. */
  private sealPublishSecretsAtRest(): void {
    if (!this.keyCipher?.isAvailable()) return;
    const stored = this.readStoredPublishSettings();
    let changed = false;
    for (const field of SECRET_PUBLISH_FIELDS) {
      const value = stored[field];
      if (typeof value === 'string' && value && !isEncryptedKey(value)) {
        stored[field] = sealSecret(value, this.keyCipher);
        changed = true;
      }
    }
    if (changed) {
      this.db
        .prepare('UPDATE profile SET publish_settings_json = ? WHERE id = 1')
        .run(JSON.stringify(stored));
    }
  }

  /**
   * The real publishing credentials, decrypted. Only the publisher should call this, right before
   * connecting. Throws KeyVaultUnavailableError outside the app (where nothing can publish anyway).
   */
  public getPublishCredentials(): { password: string; githubToken: string; sftpKeyPassphrase: string } {
    const stored = this.readStoredPublishSettings();
    const open = (field: SecretPublishField) => {
      const value = stored[field];
      return typeof value === 'string' && value ? openSecret(value, this.keyCipher) : '';
    };
    return { password: open('password'), githubToken: open('githubToken'), sftpKeyPassphrase: open('sftpKeyPassphrase') };
  }

  /**
   * Fills placeholder or missing credentials in `settings` with the stored ones, so settings that
   * came from the (masked) Publish form can be used to connect.
   */
  public withStoredCredentials<T extends Partial<PublishSettings>>(settings: T): T {
    const needsStored = SECRET_PUBLISH_FIELDS.some(
      (field) => settings[field] === undefined || settings[field] === STORED_SECRET_PLACEHOLDER
    );
    if (!needsStored) return settings;
    const credentials = this.getPublishCredentials();
    const result = { ...settings };
    for (const field of SECRET_PUBLISH_FIELDS) {
      if (result[field] === undefined || result[field] === STORED_SECRET_PLACEHOLDER) {
        result[field] = credentials[field];
      }
    }
    return result;
  }

  private initializeSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS profile (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        site_url TEXT NOT NULL,
        handle TEXT NOT NULL,
        display_name TEXT NOT NULL,
        tagline TEXT NOT NULL DEFAULT '',
        bio TEXT NOT NULL DEFAULT '',
        location TEXT NOT NULL DEFAULT '',
        avatar_url TEXT NOT NULL DEFAULT '',
        banner_url TEXT NOT NULL DEFAULT '',
        interests_json TEXT NOT NULL DEFAULT '[]',
        custom_links_json TEXT NOT NULL DEFAULT '[]',
        theme TEXT NOT NULL DEFAULT 'neo-webring',
        atproto_handle TEXT NOT NULL DEFAULT '',
        public_key_pem TEXT NOT NULL,
        private_key_pem TEXT NOT NULL,
        publish_settings_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS albums (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        cover_url TEXT NOT NULL DEFAULT '',
        tags_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS photos (
        id TEXT PRIMARY KEY,
        album_id TEXT NOT NULL,
        url TEXT NOT NULL,
        thumb_url TEXT NOT NULL,
        local_source_path TEXT NOT NULL DEFAULT '',
        caption TEXT NOT NULL DEFAULT '',
        alt_text TEXT NOT NULL DEFAULT '',
        tags_json TEXT NOT NULL DEFAULT '[]',
        width INTEGER,
        height INTEGER,
        taken_at TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (album_id) REFERENCES albums(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS items (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        target_url TEXT NOT NULL,
        target_author_url TEXT NOT NULL DEFAULT '',
        target_author_name TEXT NOT NULL DEFAULT '',
        via_url TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT 'general',
        commentary TEXT NOT NULL DEFAULT '',
        media_url TEXT NOT NULL DEFAULT '',
        rating INTEGER,
        tags_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS friends (
        id TEXT PRIMARY KEY,
        site_url TEXT NOT NULL UNIQUE,
        did TEXT NOT NULL DEFAULT '',
        display_name TEXT NOT NULL,
        handle TEXT NOT NULL DEFAULT '',
        avatar_url TEXT NOT NULL DEFAULT '',
        bio TEXT NOT NULL DEFAULT '',
        relationship_json TEXT NOT NULL DEFAULT '["friend"]',
        visibility TEXT NOT NULL DEFAULT 'private',
        in_circle INTEGER NOT NULL DEFAULT 0,
        pinned_public_key_pem TEXT NOT NULL DEFAULT '',
        key_status TEXT NOT NULL DEFAULT 'unverified',
        last_crawled_at TEXT,
        added_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS webrings (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        hub_url TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL DEFAULT '',
        prev_site_url TEXT NOT NULL DEFAULT '',
        next_site_url TEXT NOT NULL DEFAULT '',
        joined_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS endorsements (
        id TEXT PRIMARY KEY,
        target_canonical_url TEXT NOT NULL,
        author_site_url TEXT NOT NULL,
        author_name TEXT NOT NULL,
        author_avatar_url TEXT NOT NULL DEFAULT '',
        type TEXT NOT NULL,
        commentary TEXT NOT NULL DEFAULT '',
        source_item_url TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        verified_signature INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS network_feed (
        id TEXT PRIMARY KEY,
        friend_site_url TEXT NOT NULL,
        friend_name TEXT NOT NULL,
        friend_avatar_url TEXT NOT NULL DEFAULT '',
        friend_did TEXT NOT NULL DEFAULT '',
        entry_type TEXT NOT NULL,
        title TEXT NOT NULL,
        canonical_url TEXT NOT NULL UNIQUE,
        target_url TEXT NOT NULL,
        commentary TEXT NOT NULL DEFAULT '',
        media_url TEXT NOT NULL DEFAULT '',
        tags_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        verified_signature INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS feed_viewed_items (
        canonical_url TEXT PRIMARY KEY,
        viewed_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS site_keys (
        site_url TEXT PRIMARY KEY,
        did TEXT NOT NULL DEFAULT '',
        public_key_pem TEXT NOT NULL,
        key_status TEXT NOT NULL DEFAULT 'pinned',
        first_seen_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS hosted_rings (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        hub_path TEXT NOT NULL UNIQUE,
        maintainer_is_member INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ring_members (
        ring_id TEXT NOT NULL,
        site_url TEXT NOT NULL,
        display_name TEXT NOT NULL,
        did TEXT NOT NULL DEFAULT '',
        key_fingerprint TEXT NOT NULL DEFAULT '',
        position INTEGER NOT NULL DEFAULT 0,
        joined_at TEXT NOT NULL,
        confirmed_at TEXT,
        last_verified_at TEXT,
        fail_count INTEGER NOT NULL DEFAULT 0,
        hidden INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (ring_id, site_url)
      );

      CREATE TABLE IF NOT EXISTS ring_bans (
        ring_id TEXT NOT NULL,
        site_url TEXT NOT NULL,
        did TEXT NOT NULL DEFAULT '',
        key_fingerprint TEXT NOT NULL DEFAULT '',
        reason TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        PRIMARY KEY (ring_id, site_url)
      );

      CREATE TABLE IF NOT EXISTS publish_ledger (
        destination TEXT NOT NULL,
        path TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        published_at TEXT NOT NULL,
        PRIMARY KEY (destination, path)
      );

      CREATE TABLE IF NOT EXISTS moderation (
        site_url TEXT PRIMARY KEY,
        action TEXT NOT NULL CHECK (action IN ('mute', 'block')),
        created_at TEXT NOT NULL
      );

      -- Local-only preferences (never exported), e.g. how long friends' posts stay in the feed
      CREATE TABLE IF NOT EXISTS local_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      -- Phase E1: Local-only record of syndicated external posts (Bluesky / Fediverse)
      CREATE TABLE IF NOT EXISTS federated_syndications (
        item_id TEXT NOT NULL,
        network TEXT NOT NULL,
        external_uri TEXT NOT NULL DEFAULT '',
        external_cid TEXT NOT NULL DEFAULT '',
        web_url TEXT NOT NULL DEFAULT '',
        posted_at TEXT NOT NULL,
        last_error TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (item_id, network)
      );

      -- Phase E1: Local-only cache of inbound replies from federated networks
      CREATE TABLE IF NOT EXISTS federated_replies (
        id TEXT PRIMARY KEY,
        item_id TEXT NOT NULL,
        network TEXT NOT NULL,
        external_uri TEXT NOT NULL,
        external_cid TEXT NOT NULL,
        root_uri TEXT NOT NULL,
        root_cid TEXT NOT NULL,
        author_handle TEXT NOT NULL DEFAULT '',
        author_name TEXT NOT NULL DEFAULT '',
        author_avatar TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL DEFAULT '',
        web_url TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        fetched_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_federated_replies_item ON federated_replies(item_id, created_at);

      -- Phase E2: Local-only ActivityPub / Fediverse followers
      CREATE TABLE IF NOT EXISTS ap_followers (
        actor_id TEXT PRIMARY KEY,
        inbox_url TEXT NOT NULL,
        handle TEXT NOT NULL DEFAULT '',
        display_name TEXT NOT NULL DEFAULT '',
        followed_at TEXT NOT NULL
      );

      -- When each of our published documents last changed, so republishing unchanged content
      -- gives byte-identical files (stable ETags for friends, nothing to re-upload)
      CREATE TABLE IF NOT EXISTS published_documents (
        key TEXT PRIMARY KEY,
        content_hash TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      -- HTTP validators for friends' JSON files, so unchanged files aren't downloaded again
      CREATE TABLE IF NOT EXISTS fetch_cache (
        url TEXT PRIMARY KEY,
        site_url TEXT NOT NULL,
        etag TEXT NOT NULL DEFAULT '',
        last_modified TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL DEFAULT '',
        fingerprint TEXT NOT NULL DEFAULT ''
      );

      -- Friends' posts and photos the user saved: a private copy, kept beyond the feed window
      CREATE TABLE IF NOT EXISTS saved_posts (
        id TEXT PRIMARY KEY,
        canonical_url TEXT NOT NULL UNIQUE,
        friend_site_url TEXT NOT NULL,
        friend_name TEXT NOT NULL DEFAULT '',
        friend_avatar_url TEXT NOT NULL DEFAULT '',
        entry_type TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        commentary TEXT NOT NULL DEFAULT '',
        target_url TEXT NOT NULL DEFAULT '',
        media_url TEXT NOT NULL DEFAULT '',
        local_media_url TEXT NOT NULL DEFAULT '',
        tags_json TEXT NOT NULL DEFAULT '[]',
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        saved_at TEXT NOT NULL,
        verified_signature INTEGER NOT NULL DEFAULT 0
      );

      -- People who added this persona as a friend (a signed link they sent, or their signed
      -- connections.json seen while syncing). Local only, never exported.
      CREATE TABLE IF NOT EXISTS friend_notices (
        site_url TEXT PRIMARY KEY,
        display_name TEXT NOT NULL DEFAULT '',
        avatar_url TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL CHECK (source IN ('link', 'ring')),
        ring_name TEXT NOT NULL DEFAULT '',
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        dismissed_at TEXT
      );

      -- Things a friend's sync did that the user should know about, e.g. an older copy of a
      -- document refused (rollback_blocked). Local only, never exported.
      CREATE TABLE IF NOT EXISTS friend_sync_notices (
        site_url TEXT NOT NULL,
        kind TEXT NOT NULL,
        doc TEXT NOT NULL,
        served_updated_at TEXT NOT NULL DEFAULT '',
        last_verified_updated_at TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        dismissed_at TEXT,
        PRIMARY KEY (site_url, kind, doc)
      );

      -- Webring Hubs this persona uses (up to 250 hubs). Local only, never exported.
      CREATE TABLE IF NOT EXISTS webring_hubs (
        url TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        added_at TEXT NOT NULL,
        list_me INTEGER NOT NULL DEFAULT 0,
        state TEXT NOT NULL DEFAULT 'not-listed',
        ping_enabled INTEGER NOT NULL DEFAULT 1,
        last_listed_at TEXT,
        last_ping_at TEXT,
        last_ping_status INTEGER,
        pending_ping_for TEXT,
        pending_since TEXT,
        last_error TEXT,
        extensions_json TEXT NOT NULL DEFAULT '[]',
        info_checked_at TEXT
      );

      -- Isolated zero-trust Hub feed cache (strictly separated from direct friends' network_feed).
      CREATE TABLE IF NOT EXISTS hub_feed_cache (
        hub_id TEXT NOT NULL,
        item_uri TEXT NOT NULL,
        author_did TEXT NOT NULL,
        author_site_url TEXT NOT NULL,
        published_at TEXT NOT NULL,
        raw_signed_json TEXT NOT NULL,
        verified_at TEXT NOT NULL,
        PRIMARY KEY (hub_id, item_uri)
      );
      CREATE INDEX IF NOT EXISTS idx_hub_feed_cache_hub_pub
        ON hub_feed_cache(hub_id, published_at DESC, item_uri DESC);
    `);

    // Safe migration for existing databases lacking friends.visibility or TOFU key pinning columns
    const columns = this.db
      .prepare('PRAGMA table_info(friends)')
      .all() as Array<{ name: string }>;
    if (!columns.some((c) => c.name === 'visibility')) {
      this.db.exec(`ALTER TABLE friends ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private';`);
    }
    if (!columns.some((c) => c.name === 'pinned_public_key_pem')) {
      this.db.exec(`ALTER TABLE friends ADD COLUMN pinned_public_key_pem TEXT NOT NULL DEFAULT '';`);
    }
    if (!columns.some((c) => c.name === 'key_status')) {
      this.db.exec(`ALTER TABLE friends ADD COLUMN key_status TEXT NOT NULL DEFAULT 'unverified';`);
    }
    // When a friend's verified connections.json last listed this persona (local only, never exported)
    if (!columns.some((c) => c.name === 'lists_me_at')) {
      this.db.exec('ALTER TABLE friends ADD COLUMN lists_me_at TEXT;');
    }
    // Sync backoff for unreachable friends (local only, never exported)
    if (!columns.some((c) => c.name === 'sync_failures')) {
      this.db.exec('ALTER TABLE friends ADD COLUMN sync_failures INTEGER NOT NULL DEFAULT 0;');
    }
    if (!columns.some((c) => c.name === 'retry_after')) {
      this.db.exec('ALTER TABLE friends ADD COLUMN retry_after TEXT;');
    }
    // Saved copies of friends' small documents (manifest, did.json, profile), used when the host answers 304
    const fetchCacheColumns = this.db.prepare('PRAGMA table_info(fetch_cache)').all() as Array<{ name: string }>;
    if (!fetchCacheColumns.some((c) => c.name === 'body')) {
      this.db.exec("ALTER TABLE fetch_cache ADD COLUMN body TEXT NOT NULL DEFAULT '';");
    }
    // Fingerprint of the copy last verified, compared with the friend's manifest `documents`
    if (!fetchCacheColumns.some((c) => c.name === 'fingerprint')) {
      this.db.exec("ALTER TABLE fetch_cache ADD COLUMN fingerprint TEXT NOT NULL DEFAULT '';");
    }
    // Sync prunes by friend and by date; without these each prune scans the whole feed
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_network_feed_friend ON network_feed(friend_site_url);
      CREATE INDEX IF NOT EXISTS idx_network_feed_created ON network_feed(created_at);
      CREATE INDEX IF NOT EXISTS idx_endorsements_author ON endorsements(author_site_url);
    `);

    // Album cards: a friend's album is one row, and its photos are rows linked to it by album_url
    const feedColumns = this.db.prepare('PRAGMA table_info(network_feed)').all() as Array<{ name: string }>;
    const addFeedColumn = (name: string, ddl: string) => {
      if (feedColumns.some((c) => c.name === name)) return false;
      this.db.exec(`ALTER TABLE network_feed ADD COLUMN ${name} ${ddl};`);
      return true;
    };
    // The next sync reprocesses every friend's albums, turning per-photo rows into album cards
    if (addFeedColumn('album_url', "TEXT NOT NULL DEFAULT ''")) this.clearFetchCache();
    addFeedColumn('photo_count', 'INTEGER NOT NULL DEFAULT 0');
    addFeedColumn('new_count', 'INTEGER NOT NULL DEFAULT 0');
    addFeedColumn('peek_json', "TEXT NOT NULL DEFAULT '[]'");
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_network_feed_album ON network_feed(album_url);');

    // Joined-ring tracking. Rows that predate it become 'legacy' (still published, never auto-removed)
    const ringColumns = this.db
      .prepare('PRAGMA table_info(webrings)')
      .all() as Array<{ name: string }>;
    const addRingColumn = (name: string, ddl: string) => {
      if (!ringColumns.some((c) => c.name === name)) {
        this.db.exec(`ALTER TABLE webrings ADD COLUMN ${name} ${ddl};`);
      }
    };
    addRingColumn('status', "TEXT NOT NULL DEFAULT 'legacy'");
    addRingColumn('maintainer_url', "TEXT NOT NULL DEFAULT ''");
    addRingColumn('maintainer_did', "TEXT NOT NULL DEFAULT ''");
    addRingColumn('member_count', 'INTEGER NOT NULL DEFAULT 0');
    addRingColumn('directory_url', "TEXT NOT NULL DEFAULT ''");
    addRingColumn('rotation_urls', "TEXT NOT NULL DEFAULT '[]'");
    addRingColumn('hub_verified', 'INTEGER NOT NULL DEFAULT 0');
    addRingColumn('hub_updated_at', 'TEXT');
    addRingColumn('last_synced_at', 'TEXT');
    addRingColumn('request_token', "TEXT NOT NULL DEFAULT ''");
    addRingColumn('sync_warning', "TEXT NOT NULL DEFAULT ''");

    // Hosted ring pages: a chosen address ('' = rings/<slug>/) and their design
    const addColumns = (table: string, columns: Array<[string, string]>) => {
      const existing = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
      for (const [name, ddl] of columns) {
        if (!existing.some((c) => c.name === name)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${ddl};`);
      }
    };
    addColumns('hosted_rings', [
      ['directory_path', "TEXT NOT NULL DEFAULT ''"],
      ['tagline', "TEXT NOT NULL DEFAULT ''"],
      ['rules', "TEXT NOT NULL DEFAULT ''"],
      ['banner_url', "TEXT NOT NULL DEFAULT ''"],
      ['accent', "TEXT NOT NULL DEFAULT ''"],
    ]);
    addColumns('ring_members', [
      ['avatar_url', "TEXT NOT NULL DEFAULT ''"],
      ['tagline', "TEXT NOT NULL DEFAULT ''"],
    ]);
    addColumns('friends', [
      ['last_published_at', 'TEXT'],
      ['is_agent', 'INTEGER NOT NULL DEFAULT 0'],
      ['connection_state', "TEXT NOT NULL DEFAULT 'following'"],
      ['x25519_public_key', "TEXT NOT NULL DEFAULT ''"],
      ['handshake_accepted_at', 'TEXT'],
    ]);
    addColumns('items', [['audience', "TEXT NOT NULL DEFAULT 'public'"]]);
    addColumns('network_feed', [['audience', "TEXT NOT NULL DEFAULT 'public'"]]);
    addColumns('friend_notices', [
      ['x25519_public_key', "TEXT NOT NULL DEFAULT ''"],
      ['note', "TEXT NOT NULL DEFAULT ''"],
      ['nonce', "TEXT NOT NULL DEFAULT ''"],
    ]);
    addColumns('profile', [
      ['is_agent', 'INTEGER NOT NULL DEFAULT 0'],
      ['mobile_banner_url', "TEXT NOT NULL DEFAULT ''"],
    ]);

    // Site Design: look & feel options and the page's content blocks (JSON; empty = defaults)
    const profileColumns = this.db.prepare('PRAGMA table_info(profile)').all() as Array<{ name: string }>;
    for (const column of ['appearance_json', 'layout_json']) {
      if (!profileColumns.some((c) => c.name === column)) {
        this.db.exec(`ALTER TABLE profile ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`);
      }
    }

    // Media Library: the exact published files behind each local photo
    const photoColumns = this.db
      .prepare('PRAGMA table_info(photos)')
      .all() as Array<{ name: string }>;
    const addPhotoColumn = (name: string, ddl: string) => {
      if (!photoColumns.some((c) => c.name === name)) {
        this.db.exec(`ALTER TABLE photos ADD COLUMN ${name} ${ddl};`);
      }
    };
    addPhotoColumn('sha256', "TEXT NOT NULL DEFAULT ''");
    addPhotoColumn('byte_size', 'INTEGER');
    addPhotoColumn('mime_type', "TEXT NOT NULL DEFAULT ''");
    addPhotoColumn('thumb_sha256', "TEXT NOT NULL DEFAULT ''");
    addPhotoColumn('thumb_byte_size', 'INTEGER');
    addPhotoColumn('thumb_width', 'INTEGER');
    addPhotoColumn('thumb_height', 'INTEGER');
    addPhotoColumn('position', 'INTEGER NOT NULL DEFAULT 0');

    // Album cards: a stable page address plus feed and display settings
    const albumColumns = this.db.prepare('PRAGMA table_info(albums)').all() as Array<{ name: string }>;
    const addAlbumColumn = (name: string, ddl: string) => {
      if (!albumColumns.some((c) => c.name === name)) {
        this.db.exec(`ALTER TABLE albums ADD COLUMN ${name} ${ddl};`);
      }
    };
    addAlbumColumn('slug', 'TEXT');
    addAlbumColumn('post_to_feed', 'INTEGER NOT NULL DEFAULT 1');
    addAlbumColumn('display', "TEXT NOT NULL DEFAULT 'card'");
    const unslugged = this.db
      .prepare('SELECT id, title FROM albums WHERE slug IS NULL ORDER BY created_at ASC')
      .all() as Array<{ id: string; title: string }>;
    for (const row of unslugged) {
      this.db.prepare('UPDATE albums SET slug = ? WHERE id = ?').run(this.uniqueAlbumSlug(row.title), row.id);
    }

    // Edited items keep their id and canonical URL; updated_at records the last edit
    const itemColumns = this.db.prepare('PRAGMA table_info(items)').all() as Array<{ name: string }>;
    if (!itemColumns.some((c) => c.name === 'updated_at')) {
      this.db.exec('ALTER TABLE items ADD COLUMN updated_at TEXT;');
    }
    if (!itemColumns.some((c) => c.name === 'slug')) {
      this.db.exec('ALTER TABLE items ADD COLUMN slug TEXT;');
    }
    const unsluggedPosts = this.db
      .prepare("SELECT id, title FROM items WHERE type = 'post' AND (slug IS NULL OR slug = '') ORDER BY created_at ASC")
      .all() as Array<{ id: string; title: string }>;
    for (const row of unsluggedPosts) {
      this.db.prepare('UPDATE items SET slug = ? WHERE id = ?').run(buildPostSlug(row.id, row.title), row.id);
    }

    // One pinned key per site, shared by friends, ring hubs, applicants and members
    this.db.exec(`
      INSERT OR IGNORE INTO site_keys (site_url, did, public_key_pem, key_status, first_seen_at)
      SELECT site_url, did, pinned_public_key_pem,
             CASE WHEN key_status = 'changed' THEN 'changed' ELSE 'pinned' END, added_at
      FROM friends WHERE pinned_public_key_pem != '';
    `);

    this.migrateLegacyAbsoluteCustomLinks();

    // Everything above is the version 0 baseline; versioned changes follow
    this.runMigrations();
  }

  /** The schema version this database is at (`PRAGMA user_version`). */
  public getSchemaVersion(): number {
    const row = this.db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined;
    return Number(row?.user_version || 0);
  }

  /**
   * Runs each migration above the stored `user_version`, in order, each in its own transaction
   * with the version bump. A failure rolls that migration back and is thrown, naming it, so a
   * half-upgraded database is never used silently.
   */
  private runMigrations(): void {
    const current = this.getSchemaVersion();
    for (const migration of this.schemaMigrations()) {
      if (migration.version <= current) continue;
      this.db.exec('BEGIN');
      try {
        migration.up();
        this.db.exec(`PRAGMA user_version = ${Math.floor(migration.version)}`);
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        const message = err instanceof Error ? err.message : String(err);
        throw new Error(`Database upgrade ${migration.version} (${migration.name}) failed: ${message}`);
      }
      console.info(`[webring-studio] Database upgraded to version ${migration.version} (${migration.name}).`);
    }
  }

  private schemaMigrations(): SchemaMigration[] {
    return [
      {
        version: 1,
        name: 'feed_endorsement_scoped_unique',
        up: () => this.migrateFeedAndEndorsementKeys(),
      },
      {
        version: 2,
        name: 'reset_unverified_friend_profiles',
        up: () => this.resetUnverifiedFriendProfiles(),
      },
      {
        version: 3,
        name: 'friend_candidate_keys',
        up: () => this.moveCandidateKeysToFriends(),
      },
      {
        // A plaintext proxy is sealed when the keychain is available; otherwise it stays as it is
        // and the security banner says so (sealProxyAtRest also runs at every start)
        version: 4,
        name: 'reseal_proxy',
        up: () => this.sealProxyAtRest(),
      },
      {
        // Security phase 9: an image field holding an unsafe media/ address (for example with
        // `?/../`) could make export write outside its folder. Such values are cleared.
        version: 5,
        name: 'clear_unsafe_media_addresses',
        up: () => this.clearUnsafeMediaAddresses(),
      },
      {
        // Dedicated webring_hubs table (with ping_enabled, last_ping_at, last_ping_status) and
        // isolated zero-trust hub_feed_cache table, migrating any saved webringHubsJson entries.
        version: 6,
        name: 'webring_hubs_and_feed_cache',
        up: () => this.migrateWebringHubsTableAndFeedCache(),
      },
      {
        // Posts can carry event details or an ask/offer listing (published as optional
        // `event` / `listing` fields in items.json).
        version: 7,
        name: 'item_event_and_listing',
        up: () => {
          const cols = this.db.prepare('PRAGMA table_info(items)').all() as Array<{ name: string }>;
          if (!cols.some((c) => c.name === 'event_json')) this.db.exec('ALTER TABLE items ADD COLUMN event_json TEXT;');
          if (!cols.some((c) => c.name === 'listing_json')) this.db.exec('ALTER TABLE items ADD COLUMN listing_json TEXT;');
        },
      },
      {
        // Posts can carry a signed vouch about another member (`vouch` field in items.json).
        version: 8,
        name: 'item_vouch',
        up: () => {
          const cols = this.db.prepare('PRAGMA table_info(items)').all() as Array<{ name: string }>;
          if (!cols.some((c) => c.name === 'vouch_json')) this.db.exec('ALTER TABLE items ADD COLUMN vouch_json TEXT;');
        },
      },
      {
        // Profiles can carry a short "Now" status (`now: { text, updatedAt }` in profile.json).
        version: 9,
        name: 'profile_now',
        up: () => {
          const cols = this.db.prepare('PRAGMA table_info(profile)').all() as Array<{ name: string }>;
          if (!cols.some((c) => c.name === 'now_json')) this.db.exec('ALTER TABLE profile ADD COLUMN now_json TEXT;');
        },
      },
      {
        // "Your Circle" inner-circle membership flag on friends (Phase C3).
        version: 10,
        name: 'friends_circle',
        up: () => {
          const cols = this.db.prepare('PRAGMA table_info(friends)').all() as Array<{ name: string }>;
          if (!cols.some((c) => c.name === 'in_circle')) {
            this.db.exec('ALTER TABLE friends ADD COLUMN in_circle INTEGER NOT NULL DEFAULT 0;');
          }
        },
      },
      {
        // Phase C4 Community membership metadata JSON on webring_hubs.
        version: 11,
        name: 'community_membership',
        up: () => {
          const cols = this.db.prepare('PRAGMA table_info(webring_hubs)').all() as Array<{ name: string }>;
          if (!cols.some((c) => c.name === 'community_meta_json')) {
            this.db.exec("ALTER TABLE webring_hubs ADD COLUMN community_meta_json TEXT NOT NULL DEFAULT '{}';");
          }
        },
      },
      {
        // Phase L2 Local-only private memory notes (never published; included in .circlestudio-vault).
        version: 12,
        name: 'memory_notes',
        up: () => {
          this.db.exec(`
            CREATE TABLE IF NOT EXISTS memory_notes (
              id TEXT PRIMARY KEY,
              title TEXT NOT NULL,
              content TEXT NOT NULL DEFAULT '',
              tags_json TEXT NOT NULL DEFAULT '[]',
              source_url TEXT,
              related_did TEXT,
              author_kind TEXT NOT NULL DEFAULT 'human',
              pinned INTEGER NOT NULL DEFAULT 0,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_memory_notes_updated ON memory_notes(pinned DESC, updated_at DESC);
          `);
        },
      },
      {
        // Phase 2 / Epic 2: Local-only agent draft annotations and steering rules (strictly per-persona).
        version: 13,
        name: 'agent_steering_loop',
        up: () => {
          this.db.exec(`
            CREATE TABLE IF NOT EXISTS agent_draft_annotations (
              id TEXT PRIMARY KEY,
              draft_id TEXT NOT NULL,
              persona_id TEXT NOT NULL,
              category TEXT CHECK(category IN ('FACTUAL', 'SECURITY', 'TONE_STYLE', 'ARCHITECTURAL')) NOT NULL,
              target_snippet TEXT NOT NULL,
              feedback TEXT NOT NULL,
              instruction TEXT NOT NULL,
              status TEXT CHECK(status IN ('revision_requested', 'resolved')) NOT NULL DEFAULT 'revision_requested',
              created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS agent_steering_rules (
              id TEXT PRIMARY KEY,
              persona_id TEXT NOT NULL,
              category TEXT CHECK(category IN ('FACTUAL', 'SECURITY', 'TONE_STYLE', 'ARCHITECTURAL')) NOT NULL,
              rule_summary TEXT NOT NULL,
              rule_details TEXT NOT NULL,
              originating_annotation_id TEXT,
              tags_json TEXT NOT NULL DEFAULT '[]',
              created_at TEXT NOT NULL,
              hit_count INTEGER NOT NULL DEFAULT 0,
              is_active INTEGER NOT NULL DEFAULT 1,
              FOREIGN KEY (originating_annotation_id) REFERENCES agent_draft_annotations(id) ON DELETE SET NULL
            );
            CREATE INDEX IF NOT EXISTS idx_steering_persona ON agent_steering_rules(persona_id, category, is_active);
            CREATE INDEX IF NOT EXISTS idx_annotations_draft ON agent_draft_annotations(draft_id);
          `);
        },
      },
      {
        // Toolsmith Phase 1: Local-only sandboxed user/LLM tools (strictly per-persona, never exported).
        version: 14,
        name: 'user_tools',
        up: () => {
          this.db.exec(`
            CREATE TABLE IF NOT EXISTS user_tools (
              id TEXT PRIMARY KEY,
              name TEXT NOT NULL,
              description TEXT NOT NULL DEFAULT '',
              code TEXT NOT NULL,
              capabilities_json TEXT NOT NULL DEFAULT '[]',
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              last_run_at TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_user_tools_updated ON user_tools(updated_at DESC);
          `);
        },
      },
      {
        // Toolsmith Phase 2: Tool-emitted standalone static Markdown pages (/pages/<slug>/index.html).
        version: 15,
        name: 'tool_pages',
        up: () => {
          this.db.exec(`
            CREATE TABLE IF NOT EXISTS tool_pages (
              slug TEXT PRIMARY KEY,
              title TEXT NOT NULL,
              markdown TEXT NOT NULL DEFAULT '',
              tool_id TEXT,
              updated_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_tool_pages_updated ON tool_pages(updated_at DESC);
          `);
        },
      },
      {
        // Mobile Companion Phase 2: Paired mobile PWA devices (local-only, never exported).
        version: 16,
        name: 'paired_mobile_devices',
        up: () => {
          this.db.exec(`
            CREATE TABLE IF NOT EXISTS paired_mobile_devices (
              device_id TEXT PRIMARY KEY,
              hub_url TEXT NOT NULL,
              device_label TEXT NOT NULL DEFAULT 'Mobile Device',
              device_public_key_pem TEXT NOT NULL,
              bridge_key_sealed TEXT NOT NULL,
              allow_auto_publish INTEGER NOT NULL DEFAULT 1,
              status TEXT NOT NULL DEFAULT 'active',
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              last_synced_at TEXT
            );
          `);
        },
      },
    ];
  }

  /**
   * Migration 6. Ensures `webring_hubs` and `hub_feed_cache` exist with all ping/cache columns,
   * and migrates any legacy `directoriesJson` / `webringHubsJson` records from `local_settings`.
   */
  private migrateWebringHubsTableAndFeedCache(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS webring_hubs (
        url TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        added_at TEXT NOT NULL,
        list_me INTEGER NOT NULL DEFAULT 0,
        state TEXT NOT NULL DEFAULT 'not-listed',
        ping_enabled INTEGER NOT NULL DEFAULT 1,
        last_listed_at TEXT,
        last_ping_at TEXT,
        last_ping_status INTEGER,
        pending_ping_for TEXT,
        pending_since TEXT,
        last_error TEXT,
        extensions_json TEXT NOT NULL DEFAULT '[]',
        info_checked_at TEXT
      );
      CREATE TABLE IF NOT EXISTS hub_feed_cache (
        hub_id TEXT NOT NULL,
        item_uri TEXT NOT NULL,
        author_did TEXT NOT NULL,
        author_site_url TEXT NOT NULL,
        published_at TEXT NOT NULL,
        raw_signed_json TEXT NOT NULL,
        verified_at TEXT NOT NULL,
        PRIMARY KEY (hub_id, item_uri)
      );
      CREATE INDEX IF NOT EXISTS idx_hub_feed_cache_hub_pub
        ON hub_feed_cache(hub_id, published_at DESC, item_uri DESC);
    `);

    const existingHubCols = this.db.prepare('PRAGMA table_info(webring_hubs)').all() as Array<{ name: string }>;
    for (const [col, ddl] of [
      ['ping_enabled', 'INTEGER NOT NULL DEFAULT 1'],
      ['last_ping_at', 'TEXT'],
      ['last_ping_status', 'INTEGER'],
    ] as const) {
      if (!existingHubCols.some((c) => c.name === col)) {
        this.db.exec(`ALTER TABLE webring_hubs ADD COLUMN ${col} ${ddl};`);
      }
    }

    for (const settingKey of ['webringHubsJson', 'directoriesJson'] as const) {
      const row = this.db
        .prepare('SELECT value FROM local_settings WHERE key = ?')
        .get(settingKey) as { value: string } | undefined;
      if (!row?.value) continue;
      try {
        const parsed = JSON.parse(row.value) as unknown;
        if (Array.isArray(parsed)) {
          const insert = this.db.prepare(`
            INSERT OR IGNORE INTO webring_hubs (
              url, title, added_at, list_me, state, ping_enabled,
              last_listed_at, last_ping_at, last_ping_status,
              pending_ping_for, pending_since, last_error,
              extensions_json, info_checked_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);
          for (const item of parsed) {
            if (!item || typeof item !== 'object') continue;
            const d = item as Partial<WebringHubRecord>;
            if (typeof d.url !== 'string' || !d.url.trim()) continue;
            insert.run(
              d.url.trim(),
              typeof d.title === 'string' && d.title.trim() ? d.title.trim() : d.url.trim(),
              typeof d.addedAt === 'string' && d.addedAt ? d.addedAt : new Date().toISOString(),
              d.listMe ? 1 : 0,
              typeof d.state === 'string' ? d.state : 'not-listed',
              d.pingEnabled === false ? 0 : 1,
              d.lastListedAt ?? null,
              d.lastPingAt ?? null,
              typeof d.lastPingStatus === 'number' ? d.lastPingStatus : null,
              d.pendingPingFor ?? null,
              d.pendingSince ?? null,
              d.lastError ?? null,
              Array.isArray(d.extensions) ? JSON.stringify(d.extensions) : '[]',
              d.infoCheckedAt ?? null
            );
          }
        }
      } catch {
        // Ignore malformed legacy JSON
      }
      this.db.prepare('DELETE FROM local_settings WHERE key = ?').run(settingKey);
    }
  }

  /** Migration 5. Clears image fields whose media/ address isn't a safe Media Library path. */
  private clearUnsafeMediaAddresses(): void {
    const targets: Array<[table: string, column: string, label: string]> = [
      ['items', 'media_url', 'title'],
      ['albums', 'cover_url', 'title'],
      ['profile', 'avatar_url', 'display_name'],
      ['profile', 'banner_url', 'display_name'],
      ['hosted_rings', 'banner_url', 'name'],
    ];
    const tables = new Set(
      (this.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map((t) => t.name)
    );
    for (const [table, column, label] of targets) {
      if (!tables.has(table)) continue;
      const rows = this.db
        .prepare(`SELECT rowid AS rid, ${column} AS value, ${label} AS label FROM ${table} WHERE ${column} LIKE 'media/%'`)
        .all() as Array<{ rid: number; value: string; label: string }>;
      for (const row of rows) {
        if (isAllowedMediaReference(row.value)) continue;
        this.db.prepare(`UPDATE ${table} SET ${column} = '' WHERE rowid = ?`).run(row.rid);
        console.warn(`[webring-studio] Cleared an invalid image address in ${table} "${row.label}".`);
      }
    }
  }

  /**
   * Migration 3. A changed key seen while syncing (the "candidate") moves from local_settings into
   * the friend's row, with its fingerprint and when it was first seen, so the one the user reviews
   * is the one that gets trusted.
   */
  private moveCandidateKeysToFriends(): void {
    const existing = this.db.prepare('PRAGMA table_info(friends)').all() as Array<{ name: string }>;
    for (const [name, ddl] of [
      ['candidate_key_pem', "TEXT NOT NULL DEFAULT ''"],
      ['candidate_fingerprint', "TEXT NOT NULL DEFAULT ''"],
      ['candidate_first_seen_at', "TEXT NOT NULL DEFAULT ''"],
      ['candidate_conflict', 'INTEGER NOT NULL DEFAULT 0'],
    ] as const) {
      if (!existing.some((c) => c.name === name)) this.db.exec(`ALTER TABLE friends ADD COLUMN ${name} ${ddl}`);
    }
    const rows = this.db.prepare("SELECT key, value FROM local_settings WHERE key LIKE 'candidate_key:%'").all() as Array<{
      key: string;
      value: string;
    }>;
    const now = new Date().toISOString();
    const update = this.db.prepare(
      `UPDATE friends SET candidate_key_pem = ?, candidate_fingerprint = ?, candidate_first_seen_at = ?, candidate_conflict = 0
       WHERE site_url = ?`
    );
    for (const row of rows) {
      const pem = row.value.trim();
      if (pem) update.run(pem, spkiFingerprint(pem), now, normalizeSiteUrl(row.key.slice('candidate_key:'.length)));
    }
    this.db.exec("DELETE FROM local_settings WHERE key LIKE 'candidate_key:%'");
  }

  /**
   * Migration 2. Builds before the fixes stored friends' names, bios and avatars from documents
   * that never verified. A friend with no saved verified profile copy, or whose key isn't pinned,
   * goes back to what its address alone proves (hostname and did:web) and is re-crawled first on
   * the next sync. The count is kept for a one-time notice.
   */
  private resetUnverifiedFriendProfiles(): void {
    const friendColumns = this.db.prepare('PRAGMA table_info(friends)').all() as Array<{ name: string }>;
    if (!friendColumns.some((c) => c.name === 'needs_recrawl')) {
      this.db.exec('ALTER TABLE friends ADD COLUMN needs_recrawl INTEGER NOT NULL DEFAULT 0');
    }
    const friends = this.db.prepare('SELECT id, site_url, key_status FROM friends').all() as Array<{
      id: string;
      site_url: string;
      key_status: string;
    }>;
    const hasVerifiedProfileCopy = (siteUrl: string) =>
      (
        this.db.prepare("SELECT body FROM fetch_cache WHERE site_url = ? AND body != ''").all(siteUrl) as Array<{
          body: string;
        }>
      ).some((row) => {
        try {
          const doc = JSON.parse(row.body) as { displayName?: unknown; siteUrl?: unknown };
          return typeof doc.displayName === 'string' && normalizeSiteUrl(String(doc.siteUrl || '')) === siteUrl;
        } catch {
          return false;
        }
      });
    const reset = this.db.prepare(
      `UPDATE friends SET display_name = ?, bio = '', avatar_url = '', handle = '', did = ?, needs_recrawl = 1
       WHERE id = ?`
    );
    let count = 0;
    for (const friend of friends) {
      if (friend.key_status === 'pinned' && hasVerifiedProfileCopy(friend.site_url)) continue;
      let hostname = friend.site_url;
      try {
        hostname = new URL(friend.site_url).hostname;
      } catch {
        // keep the stored address as the name
      }
      reset.run(hostname, siteUrlToDidWeb(friend.site_url), friend.id);
      count++;
    }
    if (count > 0) {
      this.db
        .prepare(
          'INSERT INTO local_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
        )
        .run(PROFILES_RESET_NOTICE_KEY, String(count));
    }
  }

  /**
   * The one-time notices left by upgrades, removed as they're read so each is shown once.
   */
  public takeUpgradeNotices(): string[] {
    const row = this.db.prepare('SELECT value FROM local_settings WHERE key = ?').get(PROFILES_RESET_NOTICE_KEY) as
      | { value: string }
      | undefined;
    if (!row) return [];
    this.db.prepare('DELETE FROM local_settings WHERE key = ?').run(PROFILES_RESET_NOTICE_KEY);
    const n = Number(row.value) || 0;
    return n > 0
      ? [
          `Studio reset ${n} friend profile${n === 1 ? '' : 's'} it couldn't verify. ` +
            `${n === 1 ? 'It refreshes' : 'They refresh'} from ${n === 1 ? 'their' : 'their own'} verified site on the next sync.`,
        ]
      : [];
  }

  /** Clears the "re-crawl first" flag once a sync has verified a friend's profile again. */
  public clearNeedsRecrawl(siteUrl: string): void {
    this.db.prepare('UPDATE friends SET needs_recrawl = 0 WHERE site_url = ?').run(normalizeSiteUrl(siteUrl));
  }

  /** Friends flagged by an upgrade to be re-crawled before the others. */
  public getNeedsRecrawlUrls(): Set<string> {
    const rows = this.db.prepare('SELECT site_url FROM friends WHERE needs_recrawl = 1').all() as Array<{ site_url: string }>;
    return new Set(rows.map((r) => r.site_url));
  }

  /**
   * Migration 1. Feed and endorsement rows were unique per URL across all friends, and rows saved
   * before phase 3 used a shorter id, so every later upsert of them hit the URL constraint and the
   * friend's feed silently stopped updating. Rows are now unique per (friend, URL) and their ids
   * are recomputed. When two old rows map to the same new key, the verified one is kept (the
   * newest if both are verified).
   */
  private migrateFeedAndEndorsementKeys(): void {
    const keepBetter = <T extends { verified_signature: number; created_at: string }>(a: T, b: T): T => {
      if (Boolean(a.verified_signature) !== Boolean(b.verified_signature)) return a.verified_signature ? a : b;
      return b.created_at >= a.created_at ? b : a;
    };

    this.db.exec(`
      CREATE TABLE network_feed_v1 (
        id TEXT PRIMARY KEY,
        friend_site_url TEXT NOT NULL,
        friend_name TEXT NOT NULL,
        friend_avatar_url TEXT NOT NULL DEFAULT '',
        friend_did TEXT NOT NULL DEFAULT '',
        entry_type TEXT NOT NULL,
        title TEXT NOT NULL,
        canonical_url TEXT NOT NULL,
        target_url TEXT NOT NULL,
        commentary TEXT NOT NULL DEFAULT '',
        media_url TEXT NOT NULL DEFAULT '',
        tags_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        verified_signature INTEGER NOT NULL DEFAULT 0,
        album_url TEXT NOT NULL DEFAULT '',
        photo_count INTEGER NOT NULL DEFAULT 0,
        new_count INTEGER NOT NULL DEFAULT 0,
        peek_json TEXT NOT NULL DEFAULT '[]',
        audience TEXT NOT NULL DEFAULT 'public',
        UNIQUE (friend_site_url, canonical_url)
      );
      CREATE TABLE endorsements_v1 (
        id TEXT PRIMARY KEY,
        target_canonical_url TEXT NOT NULL,
        author_site_url TEXT NOT NULL,
        author_name TEXT NOT NULL,
        author_avatar_url TEXT NOT NULL DEFAULT '',
        type TEXT NOT NULL,
        commentary TEXT NOT NULL DEFAULT '',
        source_item_url TEXT NOT NULL,
        created_at TEXT NOT NULL,
        verified_signature INTEGER NOT NULL DEFAULT 0,
        UNIQUE (author_site_url, source_item_url)
      );
    `);

    type FeedRow = Record<string, unknown> & { verified_signature: number; created_at: string };
    const feed = new Map<string, FeedRow>();
    for (const row of this.db.prepare('SELECT * FROM network_feed').all() as FeedRow[]) {
      const id = feedRowId(String(row.friend_site_url), String(row.canonical_url));
      const existing = feed.get(id);
      feed.set(id, existing ? keepBetter(existing, row) : row);
    }
    const insertFeed = this.db.prepare(`
      INSERT INTO network_feed_v1 (
        id, friend_site_url, friend_name, friend_avatar_url, friend_did, entry_type, title,
        canonical_url, target_url, commentary, media_url, tags_json, created_at, verified_signature,
        album_url, photo_count, new_count, peek_json, audience
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const [id, r] of feed) {
      insertFeed.run(
        id,
        String(r.friend_site_url),
        String(r.friend_name ?? ''),
        String(r.friend_avatar_url ?? ''),
        String(r.friend_did ?? ''),
        String(r.entry_type),
        String(r.title ?? ''),
        String(r.canonical_url),
        String(r.target_url ?? ''),
        String(r.commentary ?? ''),
        String(r.media_url ?? ''),
        String(r.tags_json ?? '[]'),
        String(r.created_at),
        r.verified_signature ? 1 : 0,
        String(r.album_url ?? ''),
        Number(r.photo_count ?? 0),
        Number(r.new_count ?? 0),
        String(r.peek_json ?? '[]'),
        r.audience === 'friends' ? 'friends' : 'public'
      );
    }

    type EndorsementRow = Record<string, unknown> & { verified_signature: number; created_at: string };
    const endorsements = new Map<string, EndorsementRow>();
    for (const row of this.db.prepare('SELECT * FROM endorsements').all() as EndorsementRow[]) {
      const id = endorsementRowId(String(row.author_site_url), String(row.source_item_url));
      const existing = endorsements.get(id);
      endorsements.set(id, existing ? keepBetter(existing, row) : row);
    }
    const insertEndorsement = this.db.prepare(`
      INSERT INTO endorsements_v1 (
        id, target_canonical_url, author_site_url, author_name, author_avatar_url,
        type, commentary, source_item_url, created_at, verified_signature
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const [id, r] of endorsements) {
      insertEndorsement.run(
        id,
        String(r.target_canonical_url),
        String(r.author_site_url),
        String(r.author_name ?? ''),
        String(r.author_avatar_url ?? ''),
        String(r.type),
        String(r.commentary ?? ''),
        String(r.source_item_url),
        String(r.created_at),
        r.verified_signature ? 1 : 0
      );
    }

    this.db.exec(`
      DROP TABLE network_feed;
      ALTER TABLE network_feed_v1 RENAME TO network_feed;
      DROP TABLE endorsements;
      ALTER TABLE endorsements_v1 RENAME TO endorsements;
      CREATE INDEX IF NOT EXISTS idx_network_feed_friend ON network_feed(friend_site_url);
      CREATE INDEX IF NOT EXISTS idx_network_feed_created ON network_feed(created_at);
      CREATE INDEX IF NOT EXISTS idx_network_feed_album ON network_feed(album_url);
      CREATE INDEX IF NOT EXISTS idx_endorsements_author ON endorsements(author_site_url);
    `);

    // Why a friend's last sync couldn't use one of their documents (local only, never exported)
    const friendColumns = this.db.prepare('PRAGMA table_info(friends)').all() as Array<{ name: string }>;
    if (!friendColumns.some((c) => c.name === 'last_sync_error')) {
      this.db.exec("ALTER TABLE friends ADD COLUMN last_sync_error TEXT NOT NULL DEFAULT ''");
    }
    if (!friendColumns.some((c) => c.name === 'last_sync_error_at')) {
      this.db.exec("ALTER TABLE friends ADD COLUMN last_sync_error_at TEXT NOT NULL DEFAULT ''");
    }
  }

  /**
   * Early builds seeded the default "My Webring Feed" / "DID Identity" custom links as root-absolute
   * paths (e.g. `/api/manifest.json`). Those 404 once the site is exported to a subfolder (e.g. a
   * GitHub Pages project site at `username.github.io/repo-name/`), since the browser resolves them
   * against the domain root instead of the page's own folder. Rewrites them to relative paths
   * in-place for any already-seeded profile; leaves anything the user customized untouched.
   */
  private migrateLegacyAbsoluteCustomLinks(): void {
    const legacyToFixed: Record<string, string> = {
      '/api/manifest.json': './api/manifest.json',
      '/.well-known/did.json': './.well-known/did.json',
    };
    const row = this.db
      .prepare('SELECT custom_links_json FROM profile WHERE id = 1')
      .get() as { custom_links_json?: string } | undefined;
    if (!row?.custom_links_json) return;

    let links: Array<{ label: string; url: string }>;
    try {
      links = JSON.parse(row.custom_links_json);
    } catch {
      return;
    }
    if (!Array.isArray(links)) return;

    let changed = false;
    const fixedLinks = links.map((link) => {
      if (link && typeof link.url === 'string' && legacyToFixed[link.url]) {
        changed = true;
        return { ...link, url: legacyToFixed[link.url] };
      }
      return link;
    });

    if (changed) {
      this.db
        .prepare('UPDATE profile SET custom_links_json = ? WHERE id = 1')
        .run(JSON.stringify(fixedLinks));
    }
  }

  private ensureDefaultProfile(options?: StudioDatabaseOptions): void {
    const existing = this.db.prepare('SELECT id FROM profile WHERE id = 1').get();
    if (!existing) {
      const { publicKeyPem, privateKeyPem } = generateIdentityKeyPair();
      const now = new Date().toISOString();
      const init = options?.initialProfile;

      // New profiles start empty: a placeholder address the user replaces with their real site
      const siteUrl = normalizeSiteUrl(init?.siteUrl || PLACEHOLDER_SITE_URL);
      let defaultHandle = init?.handle || '';
      if (!defaultHandle) {
        try {
          defaultHandle = new URL(siteUrl).hostname;
        } catch {
          defaultHandle = new URL(PLACEHOLDER_SITE_URL).hostname;
        }
      }

      const defaultInterests = init?.interests || [];
      // Relative, not root-absolute: these must still resolve correctly when the exported site is
      // hosted in a subfolder (e.g. a GitHub Pages project site at username.github.io/repo-name/).
      const defaultLinks = [
        { label: 'My Webring Feed', url: './api/manifest.json' },
        { label: 'DID Identity', url: './.well-known/did.json' },
      ];
      this.db
        .prepare(
          `INSERT INTO profile (
            id, site_url, handle, display_name, tagline, bio, location,
            avatar_url, banner_url, interests_json, custom_links_json,
            theme, atproto_handle, public_key_pem, private_key_pem, publish_settings_json, updated_at
          ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          siteUrl,
          defaultHandle,
          init?.displayName || PLACEHOLDER_DISPLAY_NAME,
          init?.tagline ?? '',
          init?.bio ?? '',
          init?.location ?? '',
          init?.avatarUrl ?? '',
          init?.bannerUrl ?? '',
          JSON.stringify(defaultInterests),
          JSON.stringify(defaultLinks),
          init?.theme || 'neo-webring',
          init?.atprotoHandle ?? '',
          publicKeyPem,
          privateKeyPem,
          JSON.stringify({
            exportPath: options?.defaultExportPath || '',
            protocol: 'sftp',
            host: '',
            port: 22,
            username: '',
            remotePath: '/var/www/html',
            atprotoPdsUrl: 'https://bsky.social',
            publishFriendsList: false,
            stripRelationshipTags: true,
            publishComments: false,
            publishEndorsements: false,
            publishWebringHub: false,
            redactItemSourceAuthors: false,
          }),
          now
        );
    }
  }

  public getProfile(): ProfileDocument & { publicKeyPem: string; publishSettings: PublishSettings } {
    const row = this.db.prepare('SELECT * FROM profile WHERE id = 1').get() as Record<string, unknown>;
    const siteUrl = normalizeSiteUrl(String(row.site_url));
    const did = siteUrlToDidWeb(siteUrl);
    const storedPublish = JSON.parse(String(row.publish_settings_json || '{}'));
    const publishSettings: PublishSettings = {
      exportPath: '',
      protocol: 'sftp',
      host: '',
      port: 22,
      username: '',
      password: '',
      remotePath: '/var/www/html',
      atprotoPdsUrl: 'https://bsky.social',
      publishFriendsList: false,
      stripRelationshipTags: true,
      publishComments: false,
      publishEndorsements: false,
      publishWebringHub: false,
      redactItemSourceAuthors: false,
      commentProvider: 'none',
      giscusRepo: '',
      giscusRepoId: '',
      giscusCategory: 'General',
      giscusCategoryId: '',
      commentHubUrl: '',
      analyticsEnabled: false,
      analyticsMeasurementId: '',
      analyticsRespectDnt: true,
      analyticsAnonymizeIp: true,
      analyticsTrackRingInteractions: true,
      adsEnabled: false,
      adsPublisherId: '',
      adsEnableAutoAds: true,
      adsGenerateAdsTxt: true,
      adsHeaderSlotId: '',
      adsInFeedSlotId: '',
      adsFooterSlotId: '',
      githubOwner: '',
      githubRepo: '',
      githubBranch: 'gh-pages',
      githubToken: '',
      githubCustomDomain: '',
      ...storedPublish,
    };
    if (typeof storedPublish.hubFeaturesEnabled !== 'boolean') {
      const hasHubRows = Boolean(this.db.prepare('SELECT 1 FROM webring_hubs LIMIT 1').get());
      const hasActiveMobile = Boolean(
        this.db.prepare("SELECT 1 FROM paired_mobile_devices WHERE status = 'active' LIMIT 1").get()
      );
      publishSettings.hubFeaturesEnabled = Boolean(
        publishSettings.deployMethod === 'relay' ||
          (publishSettings.relayUrl && publishSettings.relayUrl.trim()) ||
          publishSettings.commentProvider === 'webring-hub' ||
          hasHubRows ||
          hasActiveMobile
      );
    }
    // Credentials never leave the database in readable form; see getPublishCredentials()
    for (const field of SECRET_PUBLISH_FIELDS) {
      publishSettings[field] = storedPublish[field] ? STORED_SECRET_PLACEHOLDER : '';
    }

    const cleanCommentHubUrl = (publishSettings.commentHubUrl || '').trim().replace(/\/+$/, '');
    const commentConfig =
      publishSettings.commentProvider && publishSettings.commentProvider !== 'none'
        ? {
            provider: publishSettings.commentProvider,
            giscusRepo: publishSettings.giscusRepo || '',
            giscusRepoId: publishSettings.giscusRepoId || '',
            giscusCategory: publishSettings.giscusCategory || 'General',
            giscusCategoryId: publishSettings.giscusCategoryId || '',
            ...(publishSettings.commentProvider === 'webring-hub' && cleanCommentHubUrl
              ? { hubUrl: cleanCommentHubUrl }
              : {}),
          }
        : undefined;

    const cleanGa4Id = (publishSettings.analyticsMeasurementId || '').trim().toUpperCase();
    const analyticsAddon: AnalyticsAddon | undefined =
      publishSettings.analyticsEnabled && isValidGa4MeasurementId(cleanGa4Id)
        ? {
            enabled: true,
            measurementId: cleanGa4Id,
            respectDoNotTrack: publishSettings.analyticsRespectDnt !== false,
            anonymizeIp: publishSettings.analyticsAnonymizeIp !== false,
            trackRingInteractions: publishSettings.analyticsTrackRingInteractions !== false,
          }
        : undefined;

    const cleanPubId = normalizeAdSensePublisherId(publishSettings.adsPublisherId);
    const adsAddon: AdsAddon | undefined =
      publishSettings.adsEnabled && cleanPubId
        ? {
            enabled: true,
            publisherId: cleanPubId,
            enableAutoAds: publishSettings.adsEnableAutoAds !== false,
            generateAdsTxt: publishSettings.adsGenerateAdsTxt !== false,
            headerSlotId: isValidAdSlotId(publishSettings.adsHeaderSlotId)
              ? publishSettings.adsHeaderSlotId!.trim()
              : '',
            inFeedSlotId: isValidAdSlotId(publishSettings.adsInFeedSlotId)
              ? publishSettings.adsInFeedSlotId!.trim()
              : '',
            footerSlotId: isValidAdSlotId(publishSettings.adsFooterSlotId)
              ? publishSettings.adsFooterSlotId!.trim()
              : '',
          }
        : undefined;

    return {
      schemaVersion: WEBRING_SCHEMA_VERSION,
      did,
      siteUrl,
      handle: String(row.handle),
      displayName: String(row.display_name),
      tagline: String(row.tagline || ''),
      bio: String(row.bio || ''),
      location: String(row.location || ''),
      avatarUrl: String(row.avatar_url || ''),
      bannerUrl: String(row.banner_url || ''),
      mobileBannerUrl: String(row.mobile_banner_url || ''),
      interests: JSON.parse(String(row.interests_json || '[]')),
      ...((() => {
        const now = parseStoredJson<ProfileNow>(row.now_json, ProfileNowSchema);
        return now ? { now } : {};
      })()),
      customLinks: JSON.parse(String(row.custom_links_json || '[]')),
      theme: ProfileThemeSchema.catch('neo-webring').parse(row.theme),
      ...readDesign(row),
      atprotoHandle: String(row.atproto_handle || ''),
      ...(Number(row.is_agent || 0) === 1 ? { isAgent: true } : {}),
      commentConfig,
      analyticsAddon,
      adsAddon,
      updatedAt: String(row.updated_at),
      publicKeyPem: String(row.public_key_pem),
      publishSettings,
    };
  }

  public getKeys(): { publicKeyPem: string; privateKeyPem: string } {
    const row = this.db
      .prepare('SELECT public_key_pem, private_key_pem FROM profile WHERE id = 1')
      .get() as { public_key_pem: string; private_key_pem: string };
    return {
      publicKeyPem: row.public_key_pem,
      privateKeyPem: openPrivateKey(row.private_key_pem, this.keyCipher),
    };
  }

  /**
   * Signed key rotation certificates (standard key rotations and M-of-N social recovery certificates)
   * for this persona's current site URL, published in did.json and manifest.json so peers who pinned
   * an earlier key can verify the rotation chain.
   */
  public getKeyRotations(): KeyRotationEntry[] {
    const row = this.db
      .prepare("SELECT value FROM local_settings WHERE key = 'keyRotationsJson'")
      .get() as { value: string } | undefined;
    if (!row?.value) return [];
    try {
      const parsed = JSON.parse(row.value);
      if (!Array.isArray(parsed)) return [];
      const siteUrl = normalizeSiteUrl(this.getProfile().siteUrl);
      const did = siteUrlToDidWeb(siteUrl);
      const valid: KeyRotationEntry[] = [];
      for (const item of parsed) {
        const res = KeyRotationEntrySchema.safeParse(item);
        if (res.success && normalizeSiteUrl(res.data.siteUrl) === siteUrl && res.data.did === did) {
          valid.push(res.data);
        }
      }
      return valid;
    } catch {
      return [];
    }
  }

  public getKeyBackupStatus(): KeyBackupStatus {
    const row = this.db
      .prepare("SELECT value FROM local_settings WHERE key = 'keyBackupStatusJson'")
      .get() as { value: string } | undefined;
    let stored: Partial<KeyBackupStatus> = {};
    if (row?.value) {
      try {
        stored = JSON.parse(row.value) as Partial<KeyBackupStatus>;
      } catch {
        stored = {};
      }
    }
    const policy = this.getSocialRecoveryPolicy();
    const health = this.getGuardianHealthReport();
    return {
      ...(typeof stored.seedPhraseBackedUpAt === 'string' && stored.seedPhraseBackedUpAt
        ? { seedPhraseBackedUpAt: stored.seedPhraseBackedUpAt }
        : {}),
      ...(typeof stored.lastVaultExportAt === 'string' && stored.lastVaultExportAt
        ? { lastVaultExportAt: stored.lastVaultExportAt }
        : {}),
      ...(stored.dismissedReminder === true ? { dismissedReminder: true } : {}),
      hasSocialGuardians: Boolean(policy && policy.guardians.length > 0),
      guardianQuorumStatus: health.quorumStatus,
      guardianHealthyCount: health.healthyCount,
      guardianThreshold: health.threshold,
    };
  }

  public getSyncSessionClock(): SyncSessionClock {
    const row = this.db
      .prepare("SELECT value FROM local_settings WHERE key = 'syncSessionClockJson'")
      .get() as { value: string } | undefined;
    if (!row?.value) {
      return { cumulativeActiveDays: 0, totalSyncSessions: 0 };
    }
    try {
      const parsed = JSON.parse(row.value) as Partial<SyncSessionClock>;
      return {
        cumulativeActiveDays:
          typeof parsed.cumulativeActiveDays === 'number' && Number.isFinite(parsed.cumulativeActiveDays)
            ? Math.max(0, parsed.cumulativeActiveDays)
            : 0,
        ...(typeof parsed.lastUserSyncAt === 'string' && parsed.lastUserSyncAt
          ? { lastUserSyncAt: parsed.lastUserSyncAt }
          : {}),
        totalSyncSessions:
          typeof parsed.totalSyncSessions === 'number' && Number.isFinite(parsed.totalSyncSessions)
            ? Math.max(0, Math.floor(parsed.totalSyncSessions))
            : 0,
      };
    } catch {
      return { cumulativeActiveDays: 0, totalSyncSessions: 0 };
    }
  }

  /**
   * Advances the relative user sync-delta clock. Gaps longer than 7 days between user sync
   * sessions (digital detox / offline holiday) pause the clock so guardian staleness checks
   * never fire false alarms when the user returns.
   */
  public recordSyncSessionTick(now: Date = new Date()): SyncSessionClock {
    const prev = this.getSyncSessionClock();
    const nowMs = now.getTime();
    let nextActiveDays = prev.cumulativeActiveDays;
    if (prev.lastUserSyncAt) {
      const prevMs = Date.parse(prev.lastUserSyncAt);
      if (Number.isFinite(prevMs) && nowMs > prevMs) {
        const deltaDays = (nowMs - prevMs) / 86_400_000;
        if (deltaDays <= 7) {
          nextActiveDays = Math.round((nextActiveDays + deltaDays) * 1000) / 1000;
        }
      }
    }
    const next: SyncSessionClock = {
      cumulativeActiveDays: nextActiveDays,
      lastUserSyncAt: now.toISOString(),
      totalSyncSessions: prev.totalSyncSessions + 1,
    };
    this.db
      .prepare(
        "INSERT INTO local_settings (key, value) VALUES ('syncSessionClockJson', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      )
      .run(JSON.stringify(next));
    return next;
  }

  private readGuardianHeartbeats(): Record<
    string,
    {
      lastVerifiedAt?: string;
      lastHealthyActiveDay?: number;
      lastManifestUpdatedAt?: string;
      lastManifestChangedActiveDay?: number;
      consecutiveFailures: number;
    }
  > {
    const row = this.db
      .prepare("SELECT value FROM local_settings WHERE key = 'guardianHeartbeatsJson'")
      .get() as { value: string } | undefined;
    if (!row?.value) return {};
    try {
      const parsed = JSON.parse(row.value);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  public recordGuardianSyncOutcome(
    rawSiteUrl: string,
    outcome: {
      success: boolean;
      verifiedSignature: boolean;
      keyChanged?: boolean;
      manifestUpdatedAt?: string;
    },
    now: Date = new Date()
  ): void {
    const policy = this.getSocialRecoveryPolicy();
    if (!policy || !policy.guardians.length) return;
    const normalized = normalizeSiteUrl(rawSiteUrl);
    const isGuardian = policy.guardians.some((g) => normalizeSiteUrl(g.siteUrl) === normalized);
    if (!isGuardian) return;

    const clock = this.getSyncSessionClock();
    const map = this.readGuardianHeartbeats();
    const cur = map[normalized] || { consecutiveFailures: 0 };

    if (outcome.success && outcome.verifiedSignature && !outcome.keyChanged) {
      const manifestChanged =
        Boolean(outcome.manifestUpdatedAt) && outcome.manifestUpdatedAt !== cur.lastManifestUpdatedAt;
      map[normalized] = {
        lastVerifiedAt: now.toISOString(),
        lastHealthyActiveDay: clock.cumulativeActiveDays,
        lastManifestUpdatedAt: outcome.manifestUpdatedAt || cur.lastManifestUpdatedAt,
        lastManifestChangedActiveDay:
          manifestChanged || cur.lastManifestChangedActiveDay === undefined
            ? clock.cumulativeActiveDays
            : cur.lastManifestChangedActiveDay,
        consecutiveFailures: 0,
      };
    } else if (!outcome.success) {
      map[normalized] = {
        ...cur,
        consecutiveFailures: (cur.consecutiveFailures || 0) + 1,
      };
    }

    this.db
      .prepare(
        "INSERT INTO local_settings (key, value) VALUES ('guardianHeartbeatsJson', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      )
      .run(JSON.stringify(map));
  }

  public getGuardianHealthReport(): GuardianHealthReport {
    const policy = this.getSocialRecoveryPolicy();
    const clock = this.getSyncSessionClock();
    if (!policy || !policy.guardians.length) {
      return {
        hasPolicy: false,
        threshold: 0,
        totalGuardians: 0,
        healthyCount: 0,
        quorumStatus: 'none',
        cumulativeActiveDays: clock.cumulativeActiveDays,
        guardians: [],
      };
    }

    const heartbeats = this.readGuardianHeartbeats();
    const friends = this.getFriends();
    const friendByUrl = new Map(friends.map((f) => [normalizeSiteUrl(f.siteUrl), f]));

    const entries: GuardianHealthEntry[] = policy.guardians.map((g) => {
      const norm = normalizeSiteUrl(g.siteUrl);
      const friend = friendByUrl.get(norm);
      const hb = heartbeats[norm];
      const consecutiveFailures = hb?.consecutiveFailures || 0;
      const lastVerifiedAt = hb?.lastVerifiedAt || friend?.lastCrawledAt;
      const anchorDay = hb?.lastManifestChangedActiveDay ?? hb?.lastHealthyActiveDay ?? 0;
      const inactiveActiveDays = Math.max(0, Math.round((clock.cumulativeActiveDays - anchorDay) * 10) / 10);

      let status: GuardianHeartbeatStatus = 'healthy';
      let detail = 'Verified and active.';

      if (friend?.keyStatus === 'changed') {
        status = 'key-changed';
        detail = 'Uncertified key change detected — verify with this friend or rotate guardian.';
      } else if (consecutiveFailures >= 5) {
        status = 'unreachable';
        detail = `Unreachable across ${consecutiveFailures} consecutive sync attempts.`;
      } else if (!lastVerifiedAt) {
        status = 'unverified';
        detail = 'Not yet verified by a sync session.';
      } else if (inactiveActiveDays >= 180) {
        status = 'quiet';
        detail = `Site is reachable, but no newly signed updates seen in ${Math.floor(inactiveActiveDays)} active sync days.`;
      }

      return {
        did: g.did,
        siteUrl: norm,
        displayName: friend?.displayName || g.displayName || norm,
        status,
        ...(lastVerifiedAt ? { lastVerifiedAt } : {}),
        consecutiveFailures,
        inactiveActiveDays,
        detail,
      };
    });

    const usableCount = entries.filter((e) => e.status === 'healthy' || e.status === 'quiet').length;
    const fullyHealthyCount = entries.filter((e) => e.status === 'healthy').length;
    let quorumStatus: 'healthy' | 'degraded' | 'broken' = 'healthy';
    if (usableCount < policy.threshold) {
      quorumStatus = 'broken';
    } else if (
      fullyHealthyCount < policy.threshold ||
      (usableCount === policy.threshold && entries.length > policy.threshold)
    ) {
      quorumStatus = 'degraded';
    }

    return {
      hasPolicy: true,
      threshold: policy.threshold,
      totalGuardians: entries.length,
      healthyCount: usableCount,
      quorumStatus,
      cumulativeActiveDays: clock.cumulativeActiveDays,
      guardians: entries,
    };
  }

  public getPrimaryRelayHealth(): PrimaryRelayHealth {
    const row = this.db
      .prepare("SELECT value FROM local_settings WHERE key = 'primaryRelayHealthJson'")
      .get() as { value: string } | undefined;
    if (!row?.value) {
      return { consecutiveFailures: 0, degraded: false };
    }
    try {
      const parsed = JSON.parse(row.value) as Partial<PrimaryRelayHealth>;
      return {
        consecutiveFailures: Math.max(0, Math.floor(Number(parsed.consecutiveFailures) || 0)),
        ...(parsed.firstFailureAt ? { firstFailureAt: String(parsed.firstFailureAt) } : {}),
        ...(parsed.lastFailureAt ? { lastFailureAt: String(parsed.lastFailureAt) } : {}),
        ...(parsed.lastSuccessAt ? { lastSuccessAt: String(parsed.lastSuccessAt) } : {}),
        ...(parsed.lastError ? { lastError: String(parsed.lastError) } : {}),
        degraded: Boolean(parsed.degraded),
      };
    } catch {
      return { consecutiveFailures: 0, degraded: false };
    }
  }

  /**
   * Records primary Community Relay health with hysteresis: marks `degraded` only after
   * >=3 consecutive failures spanning >=30 minutes so brief host restarts never trigger flapping.
   */
  public recordPrimaryRelayOutcome(
    ok: boolean,
    error?: string,
    now: Date = new Date()
  ): PrimaryRelayHealth {
    const prev = this.getPrimaryRelayHealth();
    const nowIso = now.toISOString();
    let next: PrimaryRelayHealth;
    if (ok) {
      next = {
        consecutiveFailures: 0,
        lastSuccessAt: nowIso,
        degraded: false,
      };
    } else {
      const failures = prev.consecutiveFailures + 1;
      const firstFailureAt = prev.firstFailureAt || nowIso;
      const firstMs = Date.parse(firstFailureAt);
      const elapsedMs = Number.isFinite(firstMs) ? Math.max(0, now.getTime() - firstMs) : 0;
      const degraded = failures >= 3 && elapsedMs >= 30 * 60 * 1000;
      next = {
        consecutiveFailures: failures,
        firstFailureAt,
        lastFailureAt: nowIso,
        ...(prev.lastSuccessAt ? { lastSuccessAt: prev.lastSuccessAt } : {}),
        ...(error ? { lastError: error.slice(0, 300) } : {}),
        degraded,
      };
    }
    this.db
      .prepare(
        "INSERT INTO local_settings (key, value) VALUES ('primaryRelayHealthJson', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      )
      .run(JSON.stringify(next));
    return next;
  }

  public getFriendMirrorUrls(rawSiteUrl: string): string[] {
    const norm = normalizeSiteUrl(rawSiteUrl);
    const row = this.db
      .prepare("SELECT value FROM local_settings WHERE key = 'friendMirrorUrlsJson'")
      .get() as { value: string } | undefined;
    if (!row?.value) return [];
    try {
      const map = JSON.parse(row.value) as Record<string, string[]>;
      const list = map?.[norm];
      return Array.isArray(list) ? list.filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u)).slice(0, 3) : [];
    } catch {
      return [];
    }
  }

  public setFriendMirrorUrls(rawSiteUrl: string, mirrorUrls: string[]): void {
    const norm = normalizeSiteUrl(rawSiteUrl);
    const clean = Array.from(
      new Set(
        mirrorUrls
          .map((u) => String(u || '').trim())
          .filter((u) => /^https:\/\//i.test(u) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(u))
          .map((u) => normalizeSiteUrl(u))
          .filter((u) => u !== norm)
      )
    ).slice(0, 3);
    const row = this.db
      .prepare("SELECT value FROM local_settings WHERE key = 'friendMirrorUrlsJson'")
      .get() as { value: string } | undefined;
    let map: Record<string, string[]> = {};
    if (row?.value) {
      try {
        const parsed = JSON.parse(row.value);
        if (parsed && typeof parsed === 'object') map = parsed as Record<string, string[]>;
      } catch {
        map = {};
      }
    }
    if (clean.length) {
      map[norm] = clean;
    } else {
      delete map[norm];
    }
    this.db
      .prepare(
        "INSERT INTO local_settings (key, value) VALUES ('friendMirrorUrlsJson', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      )
      .run(JSON.stringify(map));
  }

  // ==================== Phase L2: Local Agentic Memory & Private Notes ====================

  private rowToMemoryNote(row: Record<string, unknown>): MemoryNoteRecord {
    let tags: string[] = [];
    try {
      const parsed = JSON.parse(String(row.tags_json || '[]'));
      if (Array.isArray(parsed)) tags = parsed.map((t) => String(t).trim()).filter(Boolean);
    } catch {
      tags = [];
    }
    return {
      id: String(row.id),
      title: String(row.title || ''),
      content: String(row.content || ''),
      tags,
      ...(row.source_url ? { sourceUrl: String(row.source_url) } : {}),
      ...(row.related_did ? { relatedDid: String(row.related_did) } : {}),
      authorKind: row.author_kind === 'agent' ? 'agent' : 'human',
      pinned: Boolean(row.pinned),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  public listMemoryNotes(
    opts: { query?: string; tag?: string; pinnedOnly?: boolean; authorKind?: 'human' | 'agent'; limit?: number } = {}
  ): MemoryNoteRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM memory_notes ORDER BY pinned DESC, updated_at DESC')
      .all() as Array<Record<string, unknown>>;
    const q = (opts.query || '').trim().toLowerCase();
    const tag = (opts.tag || '').trim().toLowerCase();
    const limit = Math.min(Math.max(1, Math.floor(opts.limit || 200)), 500);
    return rows
      .map((r) => this.rowToMemoryNote(r))
      .filter((n) => {
        if (opts.pinnedOnly && !n.pinned) return false;
        if (opts.authorKind && n.authorKind !== opts.authorKind) return false;
        if (tag && !n.tags.some((t) => t.toLowerCase() === tag)) return false;
        if (q) {
          const hay = `${n.title}\n${n.content}\n${n.tags.join(' ')}\n${n.sourceUrl || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .slice(0, limit);
  }

  public createMemoryNote(input: {
    title: string;
    content?: string;
    tags?: string[];
    sourceUrl?: string;
    relatedDid?: string;
    authorKind?: 'human' | 'agent';
    pinned?: boolean;
  }): MemoryNoteRecord {
    const title = String(input.title || '').trim().slice(0, 200);
    if (!title) throw new Error('Memory note title is required.');
    const content = String(input.content || '').slice(0, 50_000);
    const tags = Array.from(
      new Set((input.tags || []).map((t) => String(t).trim().toLowerCase()).filter(Boolean))
    ).slice(0, 24);
    const sourceUrl = input.sourceUrl ? String(input.sourceUrl).trim().slice(0, 500) : null;
    const relatedDid = input.relatedDid ? String(input.relatedDid).trim().slice(0, 255) : null;
    const authorKind = input.authorKind === 'agent' ? 'agent' : 'human';
    const pinned = input.pinned ? 1 : 0;
    const id = `note-${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO memory_notes (id, title, content, tags_json, source_url, related_did, author_kind, pinned, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, title, content, JSON.stringify(tags), sourceUrl, relatedDid, authorKind, pinned, now, now);
    const row = this.db.prepare('SELECT * FROM memory_notes WHERE id = ?').get(id) as Record<string, unknown>;
    return this.rowToMemoryNote(row);
  }

  public updateMemoryNote(
    id: string,
    updates: {
      title?: string;
      content?: string;
      tags?: string[];
      sourceUrl?: string | null;
      relatedDid?: string | null;
      pinned?: boolean;
    }
  ): MemoryNoteRecord | undefined {
    const existing = this.db.prepare('SELECT * FROM memory_notes WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) return undefined;
    const cur = this.rowToMemoryNote(existing);
    const title = updates.title !== undefined ? String(updates.title).trim().slice(0, 200) || cur.title : cur.title;
    const content = updates.content !== undefined ? String(updates.content).slice(0, 50_000) : cur.content;
    const tags =
      updates.tags !== undefined
        ? Array.from(new Set(updates.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean))).slice(0, 24)
        : cur.tags;
    const sourceUrl =
      updates.sourceUrl === null
        ? null
        : updates.sourceUrl !== undefined
          ? String(updates.sourceUrl).trim().slice(0, 500) || null
          : cur.sourceUrl || null;
    const relatedDid =
      updates.relatedDid === null
        ? null
        : updates.relatedDid !== undefined
          ? String(updates.relatedDid).trim().slice(0, 255) || null
          : cur.relatedDid || null;
    const pinned = updates.pinned !== undefined ? (updates.pinned ? 1 : 0) : cur.pinned ? 1 : 0;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE memory_notes
         SET title = ?, content = ?, tags_json = ?, source_url = ?, related_did = ?, pinned = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(title, content, JSON.stringify(tags), sourceUrl, relatedDid, pinned, now, id);
    const row = this.db.prepare('SELECT * FROM memory_notes WHERE id = ?').get(id) as Record<string, unknown>;
    return this.rowToMemoryNote(row);
  }

  public deleteMemoryNote(id: string): boolean {
    const res = this.db.prepare('DELETE FROM memory_notes WHERE id = ?').run(id) as { changes?: number };
    return Number(res?.changes || 0) > 0;
  }

  public promoteMemoryNoteToPost(id: string): SharedItem {
    const row = this.db.prepare('SELECT * FROM memory_notes WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) throw new Error(`Memory note not found: ${id}`);
    const note = this.rowToMemoryNote(row);
    return this.createItem({
      type: 'post',
      title: note.title,
      commentary: note.content,
      tags: note.tags,
      category: 'status',
    });
  }

  public searchMemory(opts: {
    query?: string;
    corpora?: MemoryCorpus[];
    tag?: string;
    authorSiteUrl?: string;
    since?: string;
    limit?: number;
  } = {}): MemorySearchResult[] {
    const corpora = new Set<MemoryCorpus>(
      opts.corpora && opts.corpora.length ? opts.corpora : ['own', 'notes', 'saved', 'circle', 'friends', 'people']
    );
    const rawQuery = (opts.query || '').trim().toLowerCase();
    const tokens = rawQuery.split(/\s+/).filter((t) => t.length >= 2);
    const tagFilter = (opts.tag || '').trim().toLowerCase();
    const authorFilter = opts.authorSiteUrl ? normalizeSiteUrl(opts.authorSiteUrl).toLowerCase() : '';
    const sinceMs = opts.since ? Date.parse(opts.since) : NaN;
    const limit = Math.min(Math.max(1, Math.floor(opts.limit || 30)), 100);

    const scoreMatch = (title: string, body: string, tags: string[], createdAt: string, pinnedBonus = 0): number => {
      const tLow = title.toLowerCase();
      const bLow = body.toLowerCase();
      const tagLow = tags.map((t) => t.toLowerCase());
      if (tagFilter && !tagLow.includes(tagFilter)) return -1;
      if (Number.isFinite(sinceMs)) {
        const ms = Date.parse(createdAt);
        if (Number.isFinite(ms) && ms < sinceMs) return -1;
      }
      if (!rawQuery) {
        const ageDays = Math.max(0, (Date.now() - (Date.parse(createdAt) || 0)) / 86_400_000);
        return 10 + pinnedBonus + Math.max(0, 5 - ageDays / 30);
      }
      let score = pinnedBonus;
      if (tLow.includes(rawQuery)) score += 12;
      if (tagLow.some((t) => t === rawQuery)) score += 10;
      if (bLow.includes(rawQuery)) score += 6;
      let matchedTokens = 0;
      for (const tok of tokens) {
        if (tLow.includes(tok)) {
          score += 4;
          matchedTokens++;
        } else if (tagLow.some((t) => t.includes(tok))) {
          score += 3;
          matchedTokens++;
        } else if (bLow.includes(tok)) {
          score += 2;
          matchedTokens++;
        }
      }
      if (score <= pinnedBonus || (tokens.length > 1 && matchedTokens === 0)) return -1;
      return Math.round(score * 100) / 100;
    };

    const makeSnippet = (text: string): string => {
      const plain = markdownToPlainText(text || '').replace(/\s+/g, ' ').trim();
      return plain.length > 260 ? `${plain.slice(0, 257)}…` : plain;
    };

    const profile = this.getProfile();
    const mySiteUrl = normalizeSiteUrl(profile.siteUrl);
    const friends = this.getFriends();
    const circleUrls = new Set(friends.filter((f) => f.inCircle).map((f) => normalizeSiteUrl(f.siteUrl)));
    const results: MemorySearchResult[] = [];

    if (corpora.has('own') && (!authorFilter || authorFilter === mySiteUrl.toLowerCase())) {
      for (const item of this.getItems()) {
        const score = scoreMatch(item.title, item.commentary || '', item.tags || [], item.createdAt, 1);
        if (score < 0) continue;
        results.push({
          id: item.id,
          corpus: 'own',
          provenance: 'own',
          verified: true,
          title: item.title,
          snippet: makeSnippet(item.commentary || item.title),
          tags: item.tags || [],
          canonicalUrl: item.canonicalUrl,
          authorName: profile.displayName,
          authorSiteUrl: mySiteUrl,
          createdAt: item.createdAt,
          score,
        });
      }
    }

    if (corpora.has('notes') && !authorFilter) {
      for (const note of this.listMemoryNotes({ limit: 500 })) {
        const score = scoreMatch(note.title, note.content, note.tags, note.updatedAt, note.pinned ? 3 : 0.5);
        if (score < 0) continue;
        results.push({
          id: note.id,
          corpus: 'notes',
          provenance: 'private-note',
          verified: true,
          title: note.title,
          snippet: makeSnippet(note.content || note.title),
          tags: note.tags,
          ...(note.sourceUrl ? { canonicalUrl: note.sourceUrl } : {}),
          authorName: note.authorKind === 'agent' ? 'AI Agent (local note)' : profile.displayName,
          createdAt: note.updatedAt,
          score,
        });
      }
    }

    if (corpora.has('saved')) {
      for (const saved of this.getSavedPosts()) {
        if (authorFilter && normalizeSiteUrl(saved.friendSiteUrl || '').toLowerCase() !== authorFilter) continue;
        const body = `${saved.note || ''}\n${saved.commentary || ''}`;
        const score = scoreMatch(saved.title, body, saved.tags || [], saved.savedAt, 1.5);
        if (score < 0) continue;
        results.push({
          id: saved.id,
          corpus: 'saved',
          provenance: 'saved-bookmark',
          verified: true,
          title: saved.title,
          snippet: makeSnippet(saved.note ? `Note: ${saved.note} — ${saved.commentary}` : saved.commentary || saved.title),
          tags: saved.tags || [],
          canonicalUrl: saved.canonicalUrl,
          authorName: saved.friendName || undefined,
          authorSiteUrl: saved.friendSiteUrl || undefined,
          createdAt: saved.savedAt,
          score,
        });
      }
    }

    if (corpora.has('circle') || corpora.has('friends')) {
      for (const entry of this.getNetworkFeed().slice(0, 300)) {
        const normAuthor = normalizeSiteUrl(entry.friendSiteUrl);
        if (authorFilter && normAuthor.toLowerCase() !== authorFilter) continue;
        const inCircle = circleUrls.has(normAuthor);
        if (inCircle && !corpora.has('circle') && !corpora.has('friends')) continue;
        if (!inCircle && !corpora.has('friends')) continue;
        const score = scoreMatch(entry.title, entry.commentary || '', entry.tags || [], entry.createdAt, inCircle ? 1.5 : 0);
        if (score < 0) continue;
        results.push({
          id: entry.id,
          corpus: inCircle ? 'circle' : 'friends',
          provenance: inCircle ? 'verified-circle' : 'verified-friend',
          verified: true,
          title: entry.title,
          snippet: makeSnippet(entry.commentary || entry.title),
          tags: entry.tags || [],
          canonicalUrl: entry.canonicalUrl,
          authorName: entry.friendName,
          authorSiteUrl: normAuthor,
          createdAt: entry.createdAt,
          score,
        });
      }
    }

    if (corpora.has('people')) {
      for (const friend of friends) {
        const normUrl = normalizeSiteUrl(friend.siteUrl);
        if (authorFilter && normUrl.toLowerCase() !== authorFilter) continue;
        const body = `${friend.handle || ''} ${friend.bio || ''} ${friend.siteUrl} ${(friend.relationship || []).join(' ')}`;
        const score = scoreMatch(friend.displayName, body, friend.relationship || [], friend.addedAt, friend.inCircle ? 2 : 0);
        if (score < 0) continue;
        results.push({
          id: friend.id,
          corpus: 'people',
          provenance: 'relationship',
          verified: friend.keyStatus === 'pinned',
          title: `${friend.displayName}${friend.inCircle ? ' ★ (Your Circle)' : ''}`,
          snippet: makeSnippet(friend.bio || `${friend.siteUrl} · ${(friend.relationship || []).join(', ')}`),
          tags: friend.relationship || [],
          canonicalUrl: normUrl,
          authorName: friend.displayName,
          authorSiteUrl: normUrl,
          createdAt: friend.addedAt,
          score,
        });
      }
    }

    results.sort((a, b) => b.score - a.score || (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
    return results.slice(0, limit);
  }

  public recallMemoryContext(opts: { topic?: string; person?: string; maxItems?: number } = {}): MemoryContextPack {
    const profile = this.getProfile();
    const maxItems = Math.min(Math.max(1, Math.floor(opts.maxItems || 16)), 50);
    let authorSiteUrl: string | undefined;
    if (opts.person) {
      const pLow = opts.person.trim().toLowerCase();
      const matchedFriend = this.getFriends().find(
        (f) =>
          f.displayName.toLowerCase().includes(pLow) ||
          (f.handle || '').toLowerCase().includes(pLow) ||
          f.siteUrl.toLowerCase().includes(pLow)
      );
      if (matchedFriend) authorSiteUrl = matchedFriend.siteUrl;
    }
    const query = [opts.topic, !authorSiteUrl ? opts.person : ''].filter(Boolean).join(' ').trim();
    const items = this.searchMemory({ query, authorSiteUrl, limit: maxItems });
    const byCorpus: Record<string, number> = {};
    for (const item of items) {
      byCorpus[item.corpus] = (byCorpus[item.corpus] || 0) + 1;
    }
    const activeRules = this.listSteeringRules({ activeOnly: true });
    if (activeRules.length > 0) {
      this.incrementSteeringRuleHits(activeRules.map((r) => r.id));
    }
    const steeringContextBlock = formatSteeringRulesContextBlock(
      profile.displayName || 'active-persona',
      activeRules
    );
    return {
      query: query || opts.person || '*',
      generatedAt: new Date().toISOString(),
      identity: {
        displayName: profile.displayName,
        did: siteUrlToDidWeb(normalizeSiteUrl(profile.siteUrl)),
        siteUrl: normalizeSiteUrl(profile.siteUrl),
        ...(profile.now?.text ? { nowText: profile.now.text } : {}),
      },
      ...(steeringContextBlock ? { steeringContextBlock, steeringRules: activeRules } : {}),
      stats: {
        totalMatches: items.length,
        byCorpus,
      },
      items,
    };
  }

  // =========================================================================
  // Phase 2 / Epic 2: Agent Draft Annotations & Persistent Steering Rules
  // =========================================================================

  private rowToDraftAnnotation(row: Record<string, unknown>): DraftAnnotationRecord {
    return {
      id: String(row.id),
      draftId: String(row.draft_id),
      personaId: String(row.persona_id),
      category: String(row.category) as SteeringCategory,
      targetSnippet: String(row.target_snippet || ''),
      feedback: String(row.feedback || ''),
      instruction: String(row.instruction || ''),
      status: String(row.status) === 'resolved' ? 'resolved' : 'revision_requested',
      createdAt: String(row.created_at),
    };
  }

  private rowToSteeringRule(row: Record<string, unknown>): SteeringRuleRecord {
    let tags: string[] = [];
    try {
      const parsed = JSON.parse(String(row.tags_json || '[]'));
      if (Array.isArray(parsed)) tags = parsed.map((t) => String(t)).filter(Boolean);
    } catch {
      tags = [];
    }
    return {
      id: String(row.id),
      personaId: String(row.persona_id),
      category: String(row.category) as SteeringCategory,
      ruleSummary: String(row.rule_summary || ''),
      ruleDetails: String(row.rule_details || ''),
      ...(row.originating_annotation_id
        ? { originatingAnnotationId: String(row.originating_annotation_id) }
        : {}),
      tags,
      hitCount: Number(row.hit_count || 0),
      isActive: Number(row.is_active ?? 1) === 1,
      createdAt: String(row.created_at),
    };
  }

  public saveDraftAnnotation(input: {
    draftId: string;
    personaId: string;
    category: SteeringCategory;
    targetSnippet: string;
    feedback: string;
    instruction: string;
  }): DraftAnnotationRecord {
    if (!isSteeringCategory(input.category)) {
      throw new Error(`Invalid steering category: ${String(input.category)}`);
    }
    const draftId = String(input.draftId || '').trim();
    const personaId = String(input.personaId || '').trim() || 'default';
    const targetSnippet = String(input.targetSnippet || '').trim();
    const feedback = String(input.feedback || '').trim();
    const instruction = String(input.instruction || '').trim();
    if (!draftId) throw new Error('draftId is required.');
    if (!feedback) throw new Error('feedback is required.');
    if (!instruction) throw new Error('instruction is required.');

    const id = `ann-${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO agent_draft_annotations
          (id, draft_id, persona_id, category, target_snippet, feedback, instruction, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'revision_requested', ?)`
      )
      .run(id, draftId, personaId, input.category, targetSnippet, feedback, instruction, now);
    const row = this.db
      .prepare('SELECT * FROM agent_draft_annotations WHERE id = ?')
      .get(id) as Record<string, unknown>;
    return this.rowToDraftAnnotation(row);
  }

  public listDraftAnnotations(opts: {
    draftId?: string;
    status?: 'revision_requested' | 'resolved' | 'all';
  } = {}): DraftAnnotationRecord[] {
    const status = opts.status || 'revision_requested';
    const clauses: string[] = [];
    const params: Array<string> = [];
    if (opts.draftId && opts.draftId.trim()) {
      clauses.push('draft_id = ?');
      params.push(opts.draftId.trim());
    }
    if (status !== 'all') {
      clauses.push('status = ?');
      params.push(status);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`SELECT * FROM agent_draft_annotations ${where} ORDER BY created_at ASC`)
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map((r) => this.rowToDraftAnnotation(r));
  }

  public resolveDraftAnnotations(draftId: string): number {
    const res = this.db
      .prepare(
        `UPDATE agent_draft_annotations SET status = 'resolved' WHERE draft_id = ? AND status = 'revision_requested'`
      )
      .run(draftId) as { changes?: number };
    return Number(res?.changes || 0);
  }

  public getDraftAnnotationBundle(draftId: string): {
    draftId: string;
    title: string;
    originalText: string;
    annotatedText: string;
    annotations: DraftAnnotationRecord[];
  } {
    const item = this.getItems().find((i) => i.id === draftId);
    const annotations = this.listDraftAnnotations({ draftId, status: 'revision_requested' });
    const originalText = item?.commentary || '';
    const blocks = annotations.map((a) =>
      formatAnnotationBlock({
        category: a.category,
        targetSnippet: a.targetSnippet,
        feedback: a.feedback,
        instruction: a.instruction,
      })
    );
    const annotatedText =
      blocks.length > 0
        ? [originalText.trim(), ...blocks].filter(Boolean).join('\n\n')
        : originalText;
    return {
      draftId,
      title: item?.title || draftId,
      originalText,
      annotatedText,
      annotations,
    };
  }

  public recordSteeringRule(input: {
    personaId: string;
    category: SteeringCategory;
    ruleSummary: string;
    ruleDetails: string;
    originatingAnnotationId?: string;
    tags?: string[];
  }): SteeringRuleRecord {
    if (!isSteeringCategory(input.category)) {
      throw new Error(`Invalid steering category: ${String(input.category)}`);
    }
    const personaId = String(input.personaId || '').trim() || 'default';
    const ruleSummary = String(input.ruleSummary || '').trim();
    const ruleDetails = String(input.ruleDetails || '').trim();
    if (!ruleSummary) throw new Error('ruleSummary is required.');
    if (!ruleDetails) throw new Error('ruleDetails is required.');
    const tags = Array.isArray(input.tags)
      ? Array.from(new Set(input.tags.map((t) => String(t || '').trim().toLowerCase()).filter(Boolean)))
      : [];
    const originatingId = input.originatingAnnotationId?.trim() || null;
    const validOriginating =
      originatingId &&
      Boolean(
        this.db.prepare('SELECT id FROM agent_draft_annotations WHERE id = ?').get(originatingId)
      )
        ? originatingId
        : null;

    const id = `rule-${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO agent_steering_rules
          (id, persona_id, category, rule_summary, rule_details, originating_annotation_id, tags_json, created_at, hit_count, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 1)`
      )
      .run(id, personaId, input.category, ruleSummary, ruleDetails, validOriginating, JSON.stringify(tags), now);
    const row = this.db
      .prepare('SELECT * FROM agent_steering_rules WHERE id = ?')
      .get(id) as Record<string, unknown>;
    return this.rowToSteeringRule(row);
  }

  public listSteeringRules(opts: {
    category?: SteeringCategory;
    activeOnly?: boolean;
  } = {}): SteeringRuleRecord[] {
    const clauses: string[] = [];
    const params: Array<string | number> = [];
    if (opts.category && isSteeringCategory(opts.category)) {
      clauses.push('category = ?');
      params.push(opts.category);
    }
    if (opts.activeOnly) {
      clauses.push('is_active = 1');
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`SELECT * FROM agent_steering_rules ${where} ORDER BY is_active DESC, created_at DESC`)
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map((r) => this.rowToSteeringRule(r));
  }

  public updateSteeringRule(
    id: string,
    patch: {
      category?: SteeringCategory;
      ruleSummary?: string;
      ruleDetails?: string;
      isActive?: boolean;
      tags?: string[];
    }
  ): SteeringRuleRecord | undefined {
    const existing = this.db
      .prepare('SELECT * FROM agent_steering_rules WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    if (!existing) return undefined;
    const category =
      patch.category && isSteeringCategory(patch.category)
        ? patch.category
        : (String(existing.category) as SteeringCategory);
    const ruleSummary =
      patch.ruleSummary !== undefined ? String(patch.ruleSummary).trim() : String(existing.rule_summary);
    const ruleDetails =
      patch.ruleDetails !== undefined ? String(patch.ruleDetails).trim() : String(existing.rule_details);
    const isActive =
      patch.isActive !== undefined ? (patch.isActive ? 1 : 0) : Number(existing.is_active ?? 1);
    const tagsJson =
      patch.tags !== undefined
        ? JSON.stringify(
            Array.from(new Set(patch.tags.map((t) => String(t || '').trim().toLowerCase()).filter(Boolean)))
          )
        : String(existing.tags_json || '[]');
    this.db
      .prepare(
        `UPDATE agent_steering_rules
         SET category = ?, rule_summary = ?, rule_details = ?, is_active = ?, tags_json = ?
         WHERE id = ?`
      )
      .run(category, ruleSummary, ruleDetails, isActive, tagsJson, id);
    const row = this.db
      .prepare('SELECT * FROM agent_steering_rules WHERE id = ?')
      .get(id) as Record<string, unknown>;
    return this.rowToSteeringRule(row);
  }

  public deleteSteeringRule(id: string): boolean {
    const res = this.db
      .prepare('DELETE FROM agent_steering_rules WHERE id = ?')
      .run(id) as { changes?: number };
    return Number(res?.changes || 0) > 0;
  }

  public incrementSteeringRuleHits(ids: string[]): void {
    if (!ids.length) return;
    const stmt = this.db.prepare(
      'UPDATE agent_steering_rules SET hit_count = hit_count + 1 WHERE id = ?'
    );
    for (const id of ids) {
      stmt.run(id);
    }
  }

  public getMemoryStats(): MemoryStats {
    const items = this.getItems();
    const notes = this.listMemoryNotes({ limit: 500 });
    const saved = this.getSavedPosts();
    const friends = this.getFriends();
    const feedCountRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM network_feed').get() as { cnt: number } | undefined;
    const hubs = this.getWebringHubs();
    const tagCounts = new Map<string, number>();
    for (const item of items) {
      for (const t of item.tags || []) {
        const k = t.trim().toLowerCase();
        if (k) tagCounts.set(k, (tagCounts.get(k) || 0) + 1);
      }
    }
    for (const note of notes) {
      for (const t of note.tags) {
        const k = t.trim().toLowerCase();
        if (k) tagCounts.set(k, (tagCounts.get(k) || 0) + 1);
      }
    }
    const topTags = Array.from(tagCounts.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 15);
    return {
      ownPosts: items.length,
      privateNotes: notes.length,
      savedBookmarks: saved.length,
      circleFriends: friends.filter((f) => f.inCircle).length,
      totalFriends: friends.length,
      verifiedFeedEntries: Number(feedCountRow?.cnt || 0),
      communities: hubs.length,
      topTags,
    };
  }

  public recordKeyBackup(patch: {
    seedPhraseBackedUpAt?: string;
    lastVaultExportAt?: string;
    dismissedReminder?: boolean;
  }): KeyBackupStatus {
    const current = this.getKeyBackupStatus();
    const next = {
      ...(current.seedPhraseBackedUpAt ? { seedPhraseBackedUpAt: current.seedPhraseBackedUpAt } : {}),
      ...(current.lastVaultExportAt ? { lastVaultExportAt: current.lastVaultExportAt } : {}),
      ...(current.dismissedReminder ? { dismissedReminder: true } : {}),
      ...(patch.seedPhraseBackedUpAt !== undefined ? { seedPhraseBackedUpAt: patch.seedPhraseBackedUpAt } : {}),
      ...(patch.lastVaultExportAt !== undefined ? { lastVaultExportAt: patch.lastVaultExportAt } : {}),
      ...(patch.dismissedReminder !== undefined ? { dismissedReminder: Boolean(patch.dismissedReminder) } : {}),
    };
    this.db
      .prepare(
        "INSERT INTO local_settings (key, value) VALUES ('keyBackupStatusJson', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      )
      .run(JSON.stringify(next));
    return this.getKeyBackupStatus();
  }

  public getFeedRankingConfig(): Record<string, unknown> | null {
    const row = this.db
      .prepare("SELECT value FROM local_settings WHERE key = 'feedRankingConfigJson'")
      .get() as { value: string } | undefined;
    if (!row?.value) return null;
    try {
      const parsed = JSON.parse(row.value);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }

  public setFeedRankingConfig(config: Record<string, unknown>): Record<string, unknown> {
    const clean = config && typeof config === 'object' ? config : {};
    this.db
      .prepare(
        "INSERT INTO local_settings (key, value) VALUES ('feedRankingConfigJson', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      )
      .run(JSON.stringify(clean));
    return clean;
  }

  /**
   * Returns the persona's signed M-of-N Social Recovery policy (if configured and matching the
   * current site URL and DID), published in /.well-known/did.json.
   */
  public getSocialRecoveryPolicy(): SocialRecoveryPolicy | null {
    const row = this.db
      .prepare("SELECT value FROM local_settings WHERE key = 'socialRecoveryPolicyJson'")
      .get() as { value: string } | undefined;
    if (!row?.value) return null;
    try {
      const parsed = SocialRecoveryPolicySchema.safeParse(JSON.parse(row.value));
      if (!parsed.success) return null;
      const siteUrl = normalizeSiteUrl(this.getProfile().siteUrl);
      const did = siteUrlToDidWeb(siteUrl);
      if (normalizeSiteUrl(parsed.data.siteUrl) !== siteUrl || parsed.data.did !== did) {
        return null;
      }
      return parsed.data;
    } catch {
      return null;
    }
  }

  /**
   * Configures and signs an M-of-N Social Recovery policy using pinned Ed25519 keys from the
   * persona's trusted friends list. Clears published document stamps so did.json is re-published.
   */
  public setSocialRecoveryPolicy(threshold: number, guardianSiteUrls: string[]): SocialRecoveryPolicy {
    const profile = this.getProfile();
    const { privateKeyPem } = this.getKeys();
    const friends = this.getFriends();
    const byUrl = new Map(friends.map((f) => [normalizeSiteUrl(f.siteUrl), f]));

    const guardians: RecoveryGuardian[] = [];
    const seenDids = new Set<string>();
    for (const rawUrl of guardianSiteUrls) {
      const norm = normalizeSiteUrl(rawUrl);
      const friend = byUrl.get(norm);
      if (!friend) {
        throw new Error(`Friend not found for guardian URL: ${rawUrl}`);
      }
      if (!friend.pinnedPublicKeyPem || !friend.did) {
        throw new Error(`Friend "${friend.displayName || friend.siteUrl}" does not have a pinned Ed25519 key yet. Sync their site first.`);
      }
      if (seenDids.has(friend.did)) continue;
      seenDids.add(friend.did);
      guardians.push({
        did: friend.did,
        siteUrl: normalizeSiteUrl(friend.siteUrl),
        publicKeyPem: friend.pinnedPublicKeyPem,
        publicKeyFingerprint: publicKeyFingerprint(friend.pinnedPublicKeyPem),
        displayName: friend.displayName || friend.handle || friend.siteUrl,
      });
    }

    if (guardians.length === 0) {
      throw new Error('Select at least 1 guardian with a pinned Ed25519 key.');
    }
    const clampedThreshold = Math.floor(threshold);
    if (!Number.isFinite(clampedThreshold) || clampedThreshold < 1 || clampedThreshold > guardians.length) {
      throw new Error(`Threshold M must be between 1 and ${guardians.length}.`);
    }

    const policy = createSocialRecoveryPolicy({
      siteUrl: profile.siteUrl,
      threshold: clampedThreshold,
      guardians,
      ownerPrivateKeyPem: privateKeyPem,
    });

    this.transaction(() => {
      this.db
        .prepare(
          "INSERT INTO local_settings (key, value) VALUES ('socialRecoveryPolicyJson', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
        )
        .run(JSON.stringify(policy));
      this.db.exec('DELETE FROM published_documents');
    });

    return policy;
  }

  /**
   * Removes the configured Social Recovery policy and clears published stamps so did.json updates.
   */
  public clearSocialRecoveryPolicy(): void {
    this.transaction(() => {
      this.db.prepare("DELETE FROM local_settings WHERE key = 'socialRecoveryPolicyJson'").run();
      this.db.exec('DELETE FROM published_documents');
    });
  }

  /**
   * On a replacement device (which has a fresh Ed25519 keypair), creates a signed
   * SocialRecoveryRequest asking guardians to co-sign a key handover from `oldPublicKeyPem`
   * to this device's current public key.
   */
  public createSocialRecoveryRequestForLostKey(oldPublicKeyPem: string): SocialRecoveryRequest {
    const trimmedOld = oldPublicKeyPem.trim();
    if (!trimmedOld.includes('BEGIN PUBLIC KEY')) {
      throw new Error('Please provide the lost key’s Ed25519 public key PEM.');
    }
    const profile = this.getProfile();
    const { publicKeyPem } = this.getKeys();
    if (trimmedOld === publicKeyPem.trim()) {
      throw new Error('The lost public key is identical to this device’s current public key.');
    }
    return createSocialRecoveryRequest({
      siteUrl: profile.siteUrl,
      oldPublicKeyPem: trimmedOld,
      newPublicKeyPem: publicKeyPem,
    });
  }

  /**
   * Called by a Recovery Guardian to co-sign a friend's SocialRecoveryRequest using this persona's
   * Ed25519 private key.
   */
  public coSignFriendRecoveryRequest(rawRequest: unknown): GuardianCoSignature {
    const parsed = SocialRecoveryRequestSchema.safeParse(rawRequest);
    if (!parsed.success) {
      throw new Error('Invalid SocialRecoveryRequest JSON.');
    }
    const req = parsed.data;
    const profile = this.getProfile();
    const { publicKeyPem, privateKeyPem } = this.getKeys();
    return signSocialRecoveryAsGuardian({
      request: req,
      guardianSiteUrl: profile.siteUrl,
      guardianPublicKeyPem: publicKeyPem,
      guardianPrivateKeyPem: privateKeyPem,
    });
  }

  /**
   * Verifies a completed M-of-N SocialRecoveryCertificate against its embedded old-key-signed
   * policy and appends it to this persona's published `keyRotations` chain so peers and hubs
   * automatically advance their TOFU pin to this device's new key on the next publish.
   */
  public applySocialRecoveryCertificate(rawCert: unknown): {
    certificate: SocialRecoveryCertificate;
    rotationCount: number;
  } {
    const parsed = SocialRecoveryCertificateSchema.safeParse(rawCert);
    if (!parsed.success) {
      throw new Error('Invalid SocialRecoveryCertificate JSON.');
    }
    const cert = parsed.data;
    const profile = this.getProfile();
    const siteUrl = normalizeSiteUrl(profile.siteUrl);
    const did = siteUrlToDidWeb(siteUrl);
    const { publicKeyPem } = this.getKeys();

    if (normalizeSiteUrl(cert.siteUrl) !== siteUrl || cert.did !== did) {
      throw new Error(`Certificate siteUrl/DID (${cert.siteUrl}) does not match this persona (${siteUrl}).`);
    }
    if (cert.newPublicKeyPem.trim() !== publicKeyPem.trim()) {
      throw new Error('Certificate newPublicKeyPem does not match this device’s current Ed25519 public key.');
    }
    if (
      !verifySocialRecoveryCertificate({
        cert,
        did,
        siteUrl,
        pinnedPublicKeyPem: cert.oldPublicKeyPem,
      })
    ) {
      throw new Error('SocialRecoveryCertificate failed cryptographic verification (check policy signature and guardian threshold).');
    }

    const existing = this.getKeyRotations();
    const updatedRotations: KeyRotationEntry[] = [...existing, cert].slice(-10);

    this.transaction(() => {
      this.db
        .prepare(
          "INSERT INTO local_settings (key, value) VALUES ('keyRotationsJson', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
        )
        .run(JSON.stringify(updatedRotations));
      this.db.exec('DELETE FROM published_documents');
    });

    return {
      certificate: cert,
      rotationCount: updatedRotations.length,
    };
  }

  /**
   * Installs an existing Ed25519 keypair (e.g. restored from a Portable Recovery Vault or derived
   * from a 12/24-word recovery seed phrase), verifies that the public and private keys match,
   * and seals the private key into this machine's OS keychain.
   */
  public installKeyPair(
    publicKeyPem: string,
    privateKeyPem: string,
    options: { clearPublishedStamps?: boolean } = {}
  ): { publicKeyPem: string; publicKeyFingerprint: string } {
    const probe = Buffer.from('webring-studio-keypair-verify');
    const sig = crypto.sign(null, probe, privateKeyPem);
    const verified = crypto.verify(null, probe, publicKeyPem, sig);
    if (!verified) {
      throw new Error('The provided Ed25519 public and private keys do not match.');
    }
    const sealed = sealPrivateKey(privateKeyPem, this.keyCipher);
    const now = new Date().toISOString();
    this.transaction(() => {
      this.db
        .prepare('UPDATE profile SET public_key_pem = ?, private_key_pem = ?, updated_at = ? WHERE id = 1')
        .run(publicKeyPem, sealed, now);
      if (options.clearPublishedStamps) {
        this.db.exec('DELETE FROM published_documents');
      }
    });
    return {
      publicKeyPem,
      publicKeyFingerprint: publicKeyFingerprint(publicKeyPem),
    };
  }

  /**
   * Generates a fresh Ed25519 signing keypair (or uses a caller-supplied deterministic pair from
   * a seed phrase), signs a KeyRotationCertificate with the previous private key endorsing the
   * new public key, seals the new private key in the OS keychain, and clears published document
   * stamps so the next publish re-signs everything.
   */
  public rotateSigningKeys(customPair?: { publicKeyPem: string; privateKeyPem: string }): {
    publicKeyPem: string;
    publicKeyFingerprint: string;
    rotationCertificate: KeyRotationCertificate;
    rotationCount: number;
  } {
    const profile = this.getProfile();
    const { publicKeyPem: oldPublicKeyPem, privateKeyPem: oldPrivateKeyPem } = this.getKeys();
    const { publicKeyPem: newPublicKeyPem, privateKeyPem: newPrivateKeyPem } =
      customPair ?? generateIdentityKeyPair();
    const now = new Date().toISOString();

    const cert = createKeyRotationCertificate({
      siteUrl: profile.siteUrl,
      oldPublicKeyPem,
      oldPrivateKeyPem,
      newPublicKeyPem,
      rotatedAt: now,
    });

    const existing = this.getKeyRotations();
    const updatedRotations = [...existing, cert].slice(-10);
    const sealedNewPrivate = sealPrivateKey(newPrivateKeyPem, this.keyCipher);

    this.transaction(() => {
      this.db
        .prepare('UPDATE profile SET public_key_pem = ?, private_key_pem = ?, updated_at = ? WHERE id = 1')
        .run(newPublicKeyPem, sealedNewPrivate, now);
      this.db
        .prepare(
          "INSERT INTO local_settings (key, value) VALUES ('keyRotationsJson', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
        )
        .run(JSON.stringify(updatedRotations));
      this.db.exec('DELETE FROM published_documents');
    });

    return {
      publicKeyPem: newPublicKeyPem,
      publicKeyFingerprint: publicKeyFingerprint(newPublicKeyPem),
      rotationCertificate: cert,
      rotationCount: updatedRotations.length,
    };
  }

  public updateProfile(
    updates: Partial<Omit<ProfileDocument, 'now'>> & { now?: ProfileNow | null; publishSettings?: Partial<PublishSettings> },
    options: { allowPlaintext?: boolean } = {}
  ): ProfileDocument {
    assertAllowedMediaReference(updates.avatarUrl, 'profile picture');
    assertAllowedMediaReference(updates.bannerUrl, 'banner');
    assertAllowedMediaReference(updates.mobileBannerUrl, 'mobile banner');
    for (const field of SECRET_PUBLISH_FIELDS) {
      const incoming = updates.publishSettings?.[field];
      if (incoming !== STORED_SECRET_PLACEHOLDER) this.assertSecretCanBeStored(incoming, options);
    }
    const current = this.getProfile();
    const siteUrl = updates.siteUrl ? normalizeSiteUrl(updates.siteUrl) : current.siteUrl;
    const now = new Date().toISOString();

    const storedPublish = this.readStoredPublishSettings();
    const mergedPublish: Record<string, unknown> = {
      ...current.publishSettings,
      ...(updates.publishSettings || {}),
    };
    const incomingHubFlag = updates.publishSettings?.hubFeaturesEnabled;
    if (incomingHubFlag === undefined) {
      const enablingHubSurface = Boolean(
        updates.publishSettings?.deployMethod === 'relay' ||
          (typeof updates.publishSettings?.relayUrl === 'string' && updates.publishSettings.relayUrl.trim()) ||
          updates.publishSettings?.commentProvider === 'webring-hub'
      );
      if (enablingHubSurface) {
        mergedPublish.hubFeaturesEnabled = true;
      } else if (typeof storedPublish.hubFeaturesEnabled !== 'boolean') {
        delete mergedPublish.hubFeaturesEnabled;
      }
    }
    // current.publishSettings carries placeholders; store sealed values instead
    for (const field of SECRET_PUBLISH_FIELDS) {
      const incoming = updates.publishSettings?.[field];
      if (incoming === undefined || incoming === STORED_SECRET_PLACEHOLDER) {
        mergedPublish[field] = storedPublish[field] || '';
      } else {
        mergedPublish[field] = incoming ? sealSecret(incoming, this.keyCipher) : '';
      }
    }

    let nextNow: ProfileNow | null = current.now ?? null;
    if (updates.now === null) {
      nextNow = null;
    } else if (updates.now !== undefined) {
      const text = String(updates.now.text || '').trim().slice(0, 140);
      nextNow = text ? { text, updatedAt: updates.now.updatedAt || now } : null;
    }

    this.db
      .prepare(
        `UPDATE profile SET
          site_url = ?,
          handle = ?,
          display_name = ?,
          tagline = ?,
          bio = ?,
          location = ?,
          avatar_url = ?,
          banner_url = ?,
          mobile_banner_url = ?,
          interests_json = ?,
          custom_links_json = ?,
          theme = ?,
          atproto_handle = ?,
          publish_settings_json = ?,
          appearance_json = ?,
          layout_json = ?,
          now_json = ?,
          is_agent = ?,
          updated_at = ?
        WHERE id = 1`
      )
      .run(
        siteUrl,
        updates.handle ?? current.handle,
        updates.displayName ?? current.displayName,
        updates.tagline ?? current.tagline,
        updates.bio ?? current.bio,
        updates.location ?? current.location,
        updates.avatarUrl ?? current.avatarUrl,
        updates.bannerUrl ?? current.bannerUrl,
        updates.mobileBannerUrl ?? current.mobileBannerUrl ?? '',
        JSON.stringify(updates.interests ?? current.interests),
        JSON.stringify(updates.customLinks ?? current.customLinks),
        updates.theme ?? current.theme,
        updates.atprotoHandle ?? current.atprotoHandle ?? '',
        JSON.stringify(mergedPublish),
        // Validated here, so whatever the UI or an MCP agent sends, only known, valid options are stored
        JSON.stringify(
          updates.appearance !== undefined ? AppearanceSchema.parse(updates.appearance) : current.appearance ?? {}
        ),
        updates.layout !== undefined
          ? JSON.stringify(parseLayout(updates.layout))
          : current.layout
            ? JSON.stringify(current.layout)
            : '',
        nextNow ? JSON.stringify(nextNow) : null,
        (updates.isAgent !== undefined ? Boolean(updates.isAgent) : Boolean(current.isAgent)) ? 1 : 0,
        now
      );

    return this.getProfile();
  }

  /** Sets or clears the short "Now" status on the profile (<=140 chars). */
  public setNow(text: string | null): ProfileDocument {
    const trimmed = typeof text === 'string' ? text.trim() : '';
    if (trimmed.length > 140) {
      throw new Error('Now status must be 140 characters or fewer.');
    }
    return this.updateProfile({
      now: trimmed ? { text: trimmed, updatedAt: new Date().toISOString() } : null,
    });
  }

  public getAlbums(): AlbumItem[] {
    const profile = this.getProfile();
    const albumRows = this.db
      .prepare('SELECT * FROM albums ORDER BY created_at DESC')
      .all() as Array<Record<string, unknown>>;

    return albumRows.map((a) => {
      const albumId = String(a.id);
      const photoRows = this.db
        .prepare('SELECT * FROM photos WHERE album_id = ? ORDER BY position ASC, created_at ASC')
        .all(albumId) as Array<Record<string, unknown>>;

      const photos: PhotoItem[] = photoRows.map((p) => {
        const photoId = String(p.id);
        return {
          id: photoId,
          canonicalUrl: buildCanonicalUrl(profile.siteUrl, 'photos', photoId),
          url: String(p.url),
          thumbUrl: String(p.thumb_url || p.url),
          caption: String(p.caption || ''),
          altText: String(p.alt_text || p.caption || ''),
          tags: JSON.parse(String(p.tags_json || '[]')),
          width: p.width ? Number(p.width) : undefined,
          height: p.height ? Number(p.height) : undefined,
          takenAt: p.taken_at ? String(p.taken_at) : undefined,
          createdAt: String(p.created_at),
          ...(p.sha256
            ? {
                sha256: String(p.sha256),
                bytes: p.byte_size ? Number(p.byte_size) : undefined,
                mimeType: String(p.mime_type || '') || undefined,
                thumbSha256: String(p.thumb_sha256 || '') || undefined,
                thumbBytes: p.thumb_byte_size ? Number(p.thumb_byte_size) : undefined,
                thumbWidth: p.thumb_width ? Number(p.thumb_width) : undefined,
                thumbHeight: p.thumb_height ? Number(p.thumb_height) : undefined,
              }
            : {}),
        };
      });

      const coverUrl = String(a.cover_url || '') || (photos[0] ? photos[0].thumbUrl : '');

      return {
        id: albumId,
        canonicalUrl: buildCanonicalUrl(profile.siteUrl, 'albums', albumId),
        title: String(a.title),
        description: String(a.description || ''),
        coverUrl,
        tags: JSON.parse(String(a.tags_json || '[]')),
        photos,
        createdAt: String(a.created_at),
        updatedAt: String(a.updated_at),
        manifestUrl: albumManifestPath(albumId),
        slug: String(a.slug),
        pageUrl: `albums/${String(a.slug)}/`,
        postToFeed: a.post_to_feed !== 0,
        display: albumDisplay({ display: String(a.display) }),
      };
    });
  }

  private uniqueAlbumSlug(title: string): string {
    const base = slugifyAlbumTitle(title);
    let slug = base;
    for (let n = 2; this.db.prepare('SELECT 1 FROM albums WHERE slug = ?').get(slug); n++) {
      slug = `${base}-${n}`;
    }
    return slug;
  }

  public createAlbum(input: {
    title: string;
    description?: string;
    coverUrl?: string;
    tags?: string[];
    postToFeed?: boolean;
    display?: AlbumDisplay;
  }): AlbumItem {
    assertAllowedMediaReference(input.coverUrl, 'album cover');
    const id = `album-${crypto.randomBytes(4).toString('hex')}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO albums (id, title, description, cover_url, tags_json, created_at, updated_at, slug, post_to_feed, display)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.title,
        input.description || '',
        input.coverUrl || '',
        JSON.stringify(input.tags || []),
        now,
        now,
        this.uniqueAlbumSlug(input.title),
        input.postToFeed ? 1 : 0,
        albumDisplay(input)
      );

    return this.getAlbums().find((a) => a.id === id)!;
  }

  public deleteAlbum(albumId: string): void {
    this.db.prepare('DELETE FROM albums WHERE id = ?').run(albumId);
  }

  public addPhotoToAlbum(input: {
    albumId: string;
    url: string;
    thumbUrl?: string;
    localSourcePath?: string;
    caption?: string;
    tags?: string[];
    width?: number;
    height?: number;
    altText?: string;
    media?: LocalPhotoMedia;
  }): PhotoItem {
    const id = `photo-${crypto.randomBytes(4).toString('hex')}`;
    const now = new Date().toISOString();
    const media = input.media;
    const url = media?.url || input.url;
    const thumb = media?.thumbUrl || input.thumbUrl || url;
    const next = this.db
      .prepare('SELECT COALESCE(MAX(position), 0) + 1 AS n FROM photos WHERE album_id = ?')
      .get(input.albumId) as { n: number };

    this.db
      .prepare(
        `INSERT INTO photos (id, album_id, url, thumb_url, local_source_path, caption, alt_text, tags_json, width, height, taken_at, created_at, position)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.albumId,
        url,
        thumb,
        media?.originalPath || input.localSourcePath || '',
        input.caption || '',
        input.altText || input.caption || '',
        JSON.stringify(input.tags || []),
        media?.width ?? input.width ?? null,
        media?.height ?? input.height ?? null,
        now,
        now,
        next.n
      );
    if (media) this.writePhotoMedia(id, media);
    this.touchAlbum(input.albumId);
    return this.getPhoto(id)!;
  }

  public getPhoto(photoId: string): PhotoItem | undefined {
    for (const album of this.getAlbums()) {
      const photo = album.photos.find((p) => p.id === photoId);
      if (photo) return photo;
    }
    return undefined;
  }

  public getPhotoAlbumId(photoId: string): string | undefined {
    return this.photoAlbumId(photoId);
  }

  /** Local photos imported before the Media Library (no recorded hash yet). */
  public getLegacyLocalPhotos(): Array<{ id: string; albumId: string; url: string }> {
    return (
      this.db
        .prepare("SELECT id, album_id, url FROM photos WHERE url LIKE 'media/%' AND sha256 = ''")
        .all() as Array<{ id: string; album_id: string; url: string }>
    ).map((r) => ({ id: r.id, albumId: r.album_id, url: r.url }));
  }

  private photoAlbumId(photoId: string): string | undefined {
    const row = this.db.prepare('SELECT album_id FROM photos WHERE id = ?').get(photoId) as
      | { album_id: string }
      | undefined;
    return row?.album_id;
  }

  private touchAlbum(albumId: string | undefined): void {
    if (!albumId) return;
    this.db.prepare('UPDATE albums SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), albumId);
  }

  private writePhotoMedia(photoId: string, media: LocalPhotoMedia): void {
    this.db
      .prepare(
        `UPDATE photos SET url = ?, thumb_url = ?, local_source_path = ?, width = ?, height = ?,
           sha256 = ?, byte_size = ?, mime_type = ?, thumb_sha256 = ?, thumb_byte_size = ?,
           thumb_width = ?, thumb_height = ?
         WHERE id = ?`
      )
      .run(
        media.url,
        media.thumbUrl,
        media.originalPath,
        media.width,
        media.height,
        media.sha256,
        media.bytes,
        media.mimeType,
        media.thumbSha256,
        media.thumbBytes,
        media.thumbWidth,
        media.thumbHeight,
        photoId
      );
  }

  /** Swaps a photo's image for a new one, keeping its id, caption and place in the album. */
  public replacePhotoMedia(photoId: string, media: LocalPhotoMedia): PhotoItem {
    if (!this.photoAlbumId(photoId)) throw new Error(`Photo "${photoId}" not found.`);
    this.writePhotoMedia(photoId, media);
    this.touchAlbum(this.photoAlbumId(photoId));
    return this.getPhoto(photoId)!;
  }

  public updatePhotoDetails(
    photoId: string,
    updates: { caption?: string; altText?: string; tags?: string[] }
  ): PhotoItem {
    const current = this.getPhoto(photoId);
    if (!current) throw new Error(`Photo "${photoId}" not found.`);
    this.db
      .prepare('UPDATE photos SET caption = ?, alt_text = ?, tags_json = ? WHERE id = ?')
      .run(
        updates.caption ?? current.caption,
        updates.altText ?? current.altText,
        JSON.stringify(updates.tags ?? current.tags),
        photoId
      );
    this.touchAlbum(this.photoAlbumId(photoId));
    return this.getPhoto(photoId)!;
  }

  public movePhoto(photoId: string, direction: 'up' | 'down'): void {
    const albumId = this.photoAlbumId(photoId);
    const album = this.getAlbums().find((a) => a.id === albumId);
    if (!album) return;
    const ids = album.photos.map((p) => p.id);
    const idx = ids.indexOf(photoId);
    const swap = direction === 'up' ? idx - 1 : idx + 1;
    if (idx === -1 || swap < 0 || swap >= ids.length) return;
    [ids[idx], ids[swap]] = [ids[swap], ids[idx]];
    this.transaction(() => {
      ids.forEach((id, i) => this.db.prepare('UPDATE photos SET position = ? WHERE id = ?').run(i + 1, id));
    });
    this.touchAlbum(albumId);
  }

  public updateAlbum(
    albumId: string,
    updates: {
      title?: string;
      description?: string;
      tags?: string[];
      coverUrl?: string;
      postToFeed?: boolean;
      display?: AlbumDisplay;
    }
  ): AlbumItem {
    const current = this.getAlbums().find((a) => a.id === albumId);
    if (!current) throw new Error(`Album "${albumId}" not found.`);
    assertAllowedMediaReference(updates.coverUrl, 'album cover');
    const storedCover = (this.db.prepare('SELECT cover_url FROM albums WHERE id = ?').get(albumId) as {
      cover_url: string;
    }).cover_url;
    this.db
      .prepare(
        'UPDATE albums SET title = ?, description = ?, tags_json = ?, cover_url = ?, post_to_feed = ?, display = ?, updated_at = ? WHERE id = ?'
      )
      .run(
        updates.title?.trim() || current.title,
        updates.description ?? current.description,
        JSON.stringify(updates.tags ?? current.tags),
        updates.coverUrl ?? storedCover,
        (updates.postToFeed ?? current.postToFeed) ? 1 : 0,
        updates.display ?? albumDisplay(current),
        new Date().toISOString(),
        albumId
      );
    return this.getAlbums().find((a) => a.id === albumId)!;
  }

  public deletePhoto(photoId: string): void {
    const albumId = this.photoAlbumId(photoId);
    const photo = this.getPhoto(photoId);
    this.db.prepare('DELETE FROM photos WHERE id = ?').run(photoId);
    // Don't leave the album pointing at a cover that no longer exists
    if (albumId && photo) {
      this.db
        .prepare("UPDATE albums SET cover_url = '' WHERE id = ? AND cover_url IN (?, ?)")
        .run(albumId, photo.thumbUrl, photo.url);
    }
    this.touchAlbum(albumId);
  }

  /**
   * Every Media Library file still in use: photos' web copies, thumbnails and originals, plus
   * post images, album covers and profile images that point at library files.
   */
  public getLocalMediaReferences(): { urls: Set<string>; originals: Set<string> } {
    const rows = this.db.prepare('SELECT url, thumb_url, local_source_path FROM photos').all() as Array<{
      url: string;
      thumb_url: string;
      local_source_path: string;
    }>;
    const urls = new Set<string>();
    const originals = new Set<string>();
    for (const row of rows) {
      if (row.url.startsWith('media/')) urls.add(row.url);
      if (row.thumb_url.startsWith('media/')) urls.add(row.thumb_url);
      if (row.local_source_path) originals.add(row.local_source_path);
    }
    // Post images, album covers and profile images can point at library files too
    const others = [
      ...(this.db.prepare("SELECT media_url AS u FROM items WHERE media_url LIKE 'media/%'").all() as Array<{ u: string }>),
      ...(this.db.prepare("SELECT cover_url AS u FROM albums WHERE cover_url LIKE 'media/%'").all() as Array<{ u: string }>),
      ...(this.db.prepare("SELECT avatar_url AS u FROM profile WHERE avatar_url LIKE 'media/%'").all() as Array<{ u: string }>),
      ...(this.db.prepare("SELECT banner_url AS u FROM profile WHERE banner_url LIKE 'media/%'").all() as Array<{ u: string }>),
      ...(this.db.prepare("SELECT mobile_banner_url AS u FROM profile WHERE mobile_banner_url LIKE 'media/%'").all() as Array<{ u: string }>),
      ...(this.db.prepare("SELECT banner_url AS u FROM hosted_rings WHERE banner_url LIKE 'media/%'").all() as Array<{ u: string }>),
    ];
    for (const { u } of others) urls.add(u);
    return { urls, originals };
  }

  /**
   * Signed manifests for every album: what's in it and the exact files (with hashes) behind each
   * photo. Published at media/albums/<id>/manifest.json, next to the photos.
   */
  public buildSignedAlbumManifests(): Array<{ path: string; doc: AlbumManifest }> {
    const albums = this.getAlbums();
    if (albums.length === 0) return [];
    const profile = this.getProfile();
    const siteUrl = normalizeSiteUrl(profile.siteUrl);
    const did = siteUrlToDidWeb(siteUrl);
    const { privateKeyPem } = this.getKeys();
    return albums.map((album) => {
      const unsigned: AlbumManifest = {
        schemaVersion: WEBRING_SCHEMA_VERSION,
        type: 'webring-album-manifest',
        siteUrl,
        did,
        updatedAt: album.updatedAt,
        album: {
          id: album.id,
          canonicalUrl: album.canonicalUrl,
          title: album.title,
          description: album.description,
          coverUrl: album.coverUrl,
          tags: album.tags,
          createdAt: album.createdAt,
        },
        photos: album.photos.map((p) => ({
          id: p.id,
          canonicalUrl: p.canonicalUrl,
          caption: p.caption,
          altText: p.altText,
          tags: p.tags,
          ...(p.takenAt ? { takenAt: p.takenAt } : {}),
          createdAt: p.createdAt,
          image: {
            url: p.url,
            ...(p.sha256 ? { sha256: p.sha256 } : {}),
            ...(p.bytes ? { bytes: p.bytes } : {}),
            ...(p.mimeType ? { mimeType: p.mimeType } : {}),
            ...(p.width ? { width: p.width } : {}),
            ...(p.height ? { height: p.height } : {}),
          },
          thumbnail: {
            url: p.thumbUrl,
            ...(p.thumbSha256 ? { sha256: p.thumbSha256 } : {}),
            ...(p.thumbBytes ? { bytes: p.thumbBytes } : {}),
            ...(p.mimeType ? { mimeType: p.mimeType } : {}),
            ...(p.thumbWidth ? { width: p.thumbWidth } : {}),
            ...(p.thumbHeight ? { height: p.thumbHeight } : {}),
          },
        })),
      };
      return { path: albumManifestPath(album.id), doc: signDocument(unsigned, did, privateKeyPem) };
    });
  }

  // ---------------------------------------------------------------------------
  // Publish ledger: what Studio last put at each destination, so publishing can upload only
  // changes and delete only files it created

  public getPublishLedger(destination: string): Map<string, string> {
    const rows = this.db
      .prepare('SELECT path, sha256 FROM publish_ledger WHERE destination = ?')
      .all(destination) as Array<{ path: string; sha256: string }>;
    return new Map(rows.map((r) => [r.path, r.sha256]));
  }

  public setPublishLedgerEntry(destination: string, filePath: string, sha256: string | null): void {
    if (sha256 === null) {
      this.db.prepare('DELETE FROM publish_ledger WHERE destination = ? AND path = ?').run(destination, filePath);
      return;
    }
    this.db
      .prepare(
        `INSERT INTO publish_ledger (destination, path, sha256, published_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(destination, path) DO UPDATE SET sha256 = excluded.sha256, published_at = excluded.published_at`
      )
      .run(destination, filePath, sha256, new Date().toISOString());
  }

  /** Forgets every destination's publish history, so the next publish anywhere uploads everything. */
  public clearAllPublishLedgers(): void {
    this.db.exec('DELETE FROM publish_ledger');
  }

  /** Forgets what was published to a destination, so the next publish uploads everything. */
  public clearPublishLedger(destination: string): void {
    this.db.prepare('DELETE FROM publish_ledger WHERE destination = ?').run(destination);
  }

  public getItems(): SharedItem[] {
    const profile = this.getProfile();
    const rows = this.db
      .prepare('SELECT * FROM items ORDER BY created_at DESC')
      .all() as Array<Record<string, unknown>>;

    return rows.map((r) => {
      const id = String(r.id);
      const canonicalUrl = buildCanonicalUrl(profile.siteUrl, 'items', id);
      // A post points at itself; one written before the site URL was set (or changed) still has
      // its old address, so follow the current one
      const storedTarget = String(r.target_url);
      const targetUrl = storedTarget.endsWith(`/api/items.json#item-${id}`) ? canonicalUrl : storedTarget;
      const itemType = (r.type as SharedItemType) || 'like';
      const postSlug =
        itemType === 'post' ? (r.slug ? String(r.slug) : buildPostSlug(id, String(r.title))) : undefined;
      return {
        id,
        canonicalUrl,
        type: itemType,
        audience: (r.audience === 'friends' ? 'friends' : 'public') as ItemAudience,
        title: String(r.title),
        targetUrl,
        targetAuthorUrl: r.target_author_url ? String(r.target_author_url) : undefined,
        targetAuthorName: r.target_author_name ? String(r.target_author_name) : undefined,
        viaUrl: r.via_url ? String(r.via_url) : undefined,
        category: String(r.category || 'general'),
        commentary: String(r.commentary || ''),
        mediaUrl: String(r.media_url || ''),
        rating: r.rating ? Number(r.rating) : undefined,
        tags: JSON.parse(String(r.tags_json || '[]')),
        createdAt: String(r.created_at),
        ...(r.updated_at ? { updatedAt: String(r.updated_at) } : {}),
        ...(postSlug ? { slug: postSlug, pageUrl: postPageUrl(postSlug) } : {}),
        ...((() => {
          const event = r.type === 'post' ? parseStoredJson<ItemEvent>(r.event_json, ItemEventSchema) : undefined;
          return event ? { event } : {};
        })()),
        ...((() => {
          const listing = r.type === 'post' ? parseStoredJson<ItemListing>(r.listing_json, ItemListingSchema) : undefined;
          return listing ? { listing } : {};
        })()),
        ...((() => {
          const vouch = r.type === 'post' ? parseStoredJson<ItemVouch>(r.vouch_json, ItemVouchSchema) : undefined;
          return vouch ? { vouch } : {};
        })()),
      };
    });
  }

  public createItem(input: {
    type: SharedItemType;
    audience?: ItemAudience;
    title?: string;
    targetUrl?: string;
    targetAuthorUrl?: string;
    targetAuthorName?: string;
    viaUrl?: string;
    category?: string;
    commentary?: string;
    mediaUrl?: string;
    rating?: number;
    tags?: string[];
    event?: ItemEvent | null;
    listing?: ItemListing | null;
    vouch?: ItemVouch | null;
  }): SharedItem {
    assertAllowedMediaReference(input.mediaUrl);
    const event = validateItemEvent(input.type, input.event);
    const listing = validateItemListing(input.type, input.listing);
    const vouch = validateItemVouch(input.type, input.vouch);
    const id = `item-${crypto.randomBytes(4).toString('hex')}`;
    const now = new Date().toISOString();
    const profile = this.getProfile();
    const selfCanonicalUrl = buildCanonicalUrl(profile.siteUrl, 'items', id);

    const resolvedTargetUrl =
      input.targetUrl && input.targetUrl.trim() ? input.targetUrl.trim() : selfCanonicalUrl;

    const resolvedTitle = defaultItemTitle(input.type, input.title, input.commentary, input.targetAuthorName);
    const postSlug = input.type === 'post' ? buildPostSlug(id, resolvedTitle) : null;

    const resolvedAudience: ItemAudience = input.audience === 'friends' ? 'friends' : 'public';
    this.db
      .prepare(
        `INSERT INTO items (
          id, type, audience, title, target_url, target_author_url, target_author_name,
          via_url, category, commentary, media_url, rating, tags_json, created_at, event_json, listing_json, vouch_json, slug
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.type,
        resolvedAudience,
        resolvedTitle,
        resolvedTargetUrl,
        input.targetAuthorUrl || '',
        input.targetAuthorName || '',
        input.viaUrl || '',
        input.category || (input.type === 'post' ? 'status' : input.type === 'comment' ? 'comment' : 'general'),
        input.commentary || '',
        input.mediaUrl || '',
        input.rating ?? null,
        JSON.stringify(input.tags || []),
        now,
        event ? JSON.stringify(event) : null,
        listing ? JSON.stringify(listing) : null,
        vouch ? JSON.stringify(vouch) : null,
        postSlug
      );

    return this.getItems().find((i) => i.id === id)!;
  }

  /**
   * Edits one of the user's own items. Its id, canonical URL (which friends' likes and comments
   * point at), type and creation time stay the same; `updatedAt` records the edit.
   */
  public updateItem(
    itemId: string,
    updates: {
      audience?: ItemAudience;
      title?: string;
      targetUrl?: string;
      targetAuthorUrl?: string;
      targetAuthorName?: string;
      category?: string;
      commentary?: string;
      mediaUrl?: string;
      rating?: number | null;
      tags?: string[];
      /** New event details, or null to make the post a plain post again. */
      event?: ItemEvent | null;
      /** New ask/offer details (e.g. status "closed"), or null to remove them. */
      listing?: ItemListing | null;
      /** New vouch details, or null to remove them. */
      vouch?: ItemVouch | null;
    }
  ): SharedItem {
    const current = this.getItems().find((i) => i.id === itemId);
    if (!current) throw new Error(`Item "${itemId}" not found.`);
    assertAllowedMediaReference(updates.mediaUrl);
    const event = updates.event === undefined ? current.event ?? null : validateItemEvent(current.type, updates.event);
    const listing = updates.listing === undefined ? current.listing ?? null : validateItemListing(current.type, updates.listing);
    const vouch = updates.vouch === undefined ? current.vouch ?? null : validateItemVouch(current.type, updates.vouch);
    const text = (value: string | undefined, fallback: string) => (value === undefined ? fallback : value.trim());
    const commentary = text(updates.commentary, current.commentary);
    const targetAuthorName = text(updates.targetAuthorName, current.targetAuthorName || '');
    // A title that was derived from the text follows the text, unless the user changed it
    const wasDerived = current.title === defaultItemTitle(current.type, '', current.commentary, current.targetAuthorName);
    const requestedTitle = text(updates.title, current.title);
    const title = defaultItemTitle(
      current.type,
      wasDerived && requestedTitle === current.title ? '' : requestedTitle,
      commentary,
      targetAuthorName
    );
    const targetUrl = text(updates.targetUrl, current.targetUrl) || current.canonicalUrl;
    const rating =
      updates.rating === undefined ? current.rating ?? null : updates.rating === null ? null : Math.min(5, Math.max(1, Math.round(updates.rating)));
    const tags = updates.tags === undefined ? current.tags : updates.tags.map((t) => t.trim()).filter(Boolean);
    const audience: ItemAudience =
      updates.audience === undefined ? (current.audience || 'public') : updates.audience === 'friends' ? 'friends' : 'public';
    this.db
      .prepare(
        `UPDATE items SET audience = ?, title = ?, target_url = ?, target_author_url = ?, target_author_name = ?, category = ?,
          commentary = ?, media_url = ?, rating = ?, tags_json = ?, updated_at = ?, event_json = ?, listing_json = ?, vouch_json = ? WHERE id = ?`
      )
      .run(
        audience,
        title,
        targetUrl,
        text(updates.targetAuthorUrl, current.targetAuthorUrl || ''),
        targetAuthorName,
        text(updates.category, current.category) || current.category,
        commentary,
        text(updates.mediaUrl, current.mediaUrl),
        rating,
        JSON.stringify(tags),
        new Date().toISOString(),
        event ? JSON.stringify(event) : null,
        listing ? JSON.stringify(listing) : null,
        vouch ? JSON.stringify(vouch) : null,
        itemId
      );
    return this.getItems().find((i) => i.id === itemId)!;
  }

  public deleteItem(itemId: string): void {
    this.db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
  }

  public getFriends(): FriendConnection[] {
    const rows = this.db
      .prepare('SELECT * FROM friends ORDER BY added_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.rowToFriend(r));
  }

  /** One friend by site URL, without reading the whole list (sync does this for every friend). */
  public getFriendBySiteUrl(siteUrl: string): FriendConnection | undefined {
    const normalized = normalizeSiteUrl(siteUrl);
    const row = this.db
      .prepare('SELECT * FROM friends WHERE site_url = ? OR LOWER(site_url) = LOWER(?) LIMIT 1')
      .get(normalized, normalized) as Record<string, unknown> | undefined;
    return row ? this.rowToFriend(row) : undefined;
  }

  private getFriendById(id: string): FriendConnection | undefined {
    const row = this.db.prepare('SELECT * FROM friends WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? this.rowToFriend(row) : undefined;
  }

  private rowToFriend(r: Record<string, unknown>): FriendConnection {
    return {
      id: String(r.id),
      siteUrl: String(r.site_url),
      did: r.did ? String(r.did) : siteUrlToDidWeb(String(r.site_url)),
      displayName: String(r.display_name),
      handle: String(r.handle || ''),
      avatarUrl: resolveFriendAvatarUrl(String(r.avatar_url || ''), String(r.site_url)),
      bio: String(r.bio || ''),
      relationship: JSON.parse(String(r.relationship_json || '["friend"]')),
      visibility: (r.visibility === 'public' ? 'public' : 'private') as FriendVisibility,
      connectionState: (
        r.connection_state === 'friend' ||
        r.connection_state === 'pending_out' ||
        r.connection_state === 'pending_in'
          ? r.connection_state
          : 'following'
      ) as ConnectionState,
      ...(r.x25519_public_key ? { x25519PublicKey: String(r.x25519_public_key) } : {}),
      ...(r.handshake_accepted_at ? { handshakeAcceptedAt: String(r.handshake_accepted_at) } : {}),
      inCircle: Number(r.in_circle || 0) === 1,
      ...(Number(r.is_agent || 0) === 1 ? { isAgent: true } : {}),
      pinnedPublicKeyPem: r.pinned_public_key_pem ? String(r.pinned_public_key_pem) : undefined,
      keyStatus: (r.key_status === 'pinned' || r.key_status === 'changed'
        ? r.key_status
        : 'unverified') as FriendKeyStatus,
      lastCrawledAt: r.last_crawled_at ? String(r.last_crawled_at) : undefined,
      lastPublishedAt:
        (r.last_published_at ? String(r.last_published_at) : undefined) ||
        this.getDocumentFreshnessMark(`${normalizeSiteUrl(String(r.site_url))}/api/manifest.json`),
      addedAt: String(r.added_at),
      ...(r.last_sync_error
        ? { lastSyncError: String(r.last_sync_error), lastSyncErrorAt: String(r.last_sync_error_at || '') }
        : {}),
      // Local only, for reviewing a changed key; the export copies its own list of fields
      ...(r.pinned_public_key_pem ? { pinnedFingerprint: spkiFingerprint(String(r.pinned_public_key_pem)) } : {}),
      ...(r.candidate_fingerprint
        ? {
            candidateFingerprint: String(r.candidate_fingerprint),
            candidateFirstSeenAt: String(r.candidate_first_seen_at || ''),
            candidateConflict: Boolean(r.candidate_conflict),
          }
        : {}),
    };
  }

  public addOrUpdateFriend(input: {
    siteUrl: string;
    displayName: string;
    handle?: string;
    avatarUrl?: string;
    bio?: string;
    did?: string;
    relationship?: string[];
    visibility?: FriendVisibility;
    pinnedPublicKeyPem?: string;
    keyStatus?: FriendKeyStatus;
    /** Set only by the crawler, so manual edits don't look like a sync. */
    lastCrawledAt?: string;
    /** Set only by the crawler from the verified manifest.updatedAt. */
    lastPublishedAt?: string;
    /** Set by the crawler from the verified profile.isAgent flag. */
    isAgent?: boolean;
    /** Local connection state ('following' | 'pending_out' | 'pending_in' | 'friend'). */
    connectionState?: ConnectionState;
    /** Pinned X25519 keyAgreement public key (base64url) from verified did.json or handshake. */
    x25519PublicKey?: string;
    handshakeAcceptedAt?: string;
  }): FriendConnection {
    const normalizedUrl = normalizeSiteUrl(input.siteUrl);
    const did = input.did || siteUrlToDidWeb(normalizedUrl);
    const now = new Date().toISOString();

    const existing = this.db
      .prepare('SELECT id FROM friends WHERE site_url = ? OR LOWER(site_url) = LOWER(?) LIMIT 1')
      .get(normalizedUrl, normalizedUrl) as { id: string } | undefined;

    if (existing) {
      this.db
        .prepare(
          `UPDATE friends SET
            display_name = ?,
            handle = COALESCE(NULLIF(?, ''), handle),
            avatar_url = COALESCE(NULLIF(?, ''), avatar_url),
            bio = COALESCE(NULLIF(?, ''), bio),
            did = ?,
            relationship_json = COALESCE(?, relationship_json),
            visibility = COALESCE(?, visibility),
            pinned_public_key_pem = COALESCE(NULLIF(?, ''), pinned_public_key_pem),
            key_status = COALESCE(?, key_status),
            last_crawled_at = COALESCE(?, last_crawled_at),
            last_published_at = COALESCE(?, last_published_at),
            is_agent = COALESCE(?, is_agent),
            connection_state = COALESCE(?, connection_state),
            x25519_public_key = COALESCE(NULLIF(?, ''), x25519_public_key),
            handshake_accepted_at = COALESCE(?, handshake_accepted_at)
          WHERE id = ?`
        )
        .run(
          input.displayName,
          input.handle || '',
          input.avatarUrl || '',
          input.bio || '',
          did,
          input.relationship ? JSON.stringify(input.relationship) : null,
          input.visibility ?? null,
          input.pinnedPublicKeyPem || '',
          input.keyStatus ?? null,
          input.lastCrawledAt ?? null,
          input.lastPublishedAt ?? null,
          input.isAgent !== undefined ? (input.isAgent ? 1 : 0) : null,
          input.connectionState ?? null,
          input.x25519PublicKey || '',
          input.handshakeAcceptedAt ?? null,
          existing.id
        );
      return this.getFriendById(existing.id)!;
    }

    const id = `friend-${crypto.randomBytes(4).toString('hex')}`;
    this.db
      .prepare(
        `INSERT INTO friends (id, site_url, did, display_name, handle, avatar_url, bio, relationship_json, visibility, pinned_public_key_pem, key_status, last_crawled_at, last_published_at, is_agent, connection_state, x25519_public_key, handshake_accepted_at, added_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        normalizedUrl,
        did,
        input.displayName,
        input.handle || new URL(normalizedUrl).hostname,
        input.avatarUrl || '',
        input.bio || '',
        JSON.stringify(input.relationship || ['friend']),
        input.visibility || 'private',
        input.pinnedPublicKeyPem || '',
        input.keyStatus || (input.pinnedPublicKeyPem ? 'pinned' : 'unverified'),
        input.lastCrawledAt ?? null,
        input.lastPublishedAt ?? null,
        input.isAgent ? 1 : 0,
        input.connectionState || 'following',
        input.x25519PublicKey || '',
        input.handshakeAcceptedAt ?? null,
        now
      );
    this.db.prepare('DELETE FROM friend_notices WHERE site_url = ?').run(normalizedUrl);

    return this.getFriendById(id)!;
  }

  /**
   * Updates only key verification state and crawl timestamp for an existing friend without
   * overwriting profile metadata (used when verification fails or a key change is pending).
   */
  public updateFriendVerificationState(
    siteUrl: string,
    input: {
      keyStatus: FriendKeyStatus;
      lastCrawledAt: string;
      pinnedPublicKeyPem?: string;
    }
  ): FriendConnection | null {
    const normalizedUrl = normalizeSiteUrl(siteUrl);
    const existing = this.db
      .prepare('SELECT id FROM friends WHERE site_url = ? OR LOWER(site_url) = LOWER(?) LIMIT 1')
      .get(normalizedUrl, normalizedUrl) as { id: string } | undefined;
    if (!existing) return null;
    this.db
      .prepare(
        `UPDATE friends SET
          pinned_public_key_pem = COALESCE(NULLIF(?, ''), pinned_public_key_pem),
          key_status = ?,
          last_crawled_at = ?
        WHERE id = ?`
      )
      .run(
        input.pinnedPublicKeyPem || '',
        input.keyStatus,
        input.lastCrawledAt,
        existing.id
      );
    return this.getFriendById(existing.id)!;
  }

  public setFriendVisibility(friendId: string, visibility: FriendVisibility): FriendConnection | undefined {
    this.db
      .prepare('UPDATE friends SET visibility = ? WHERE id = ?')
      .run(visibility, friendId);
    return this.getFriends().find((f) => f.id === friendId);
  }

  public setFriendInCircle(friendId: string, inCircle: boolean): FriendConnection | undefined {
    this.db
      .prepare('UPDATE friends SET in_circle = ? WHERE id = ?')
      .run(inCircle ? 1 : 0, friendId);
    return this.getFriends().find((f) => f.id === friendId);
  }

  public setFriendConnectionState(
    friendIdOrUrl: string,
    connectionState: ConnectionState,
    x25519PublicKey?: string
  ): FriendConnection | undefined {
    const byId = this.getFriendById(friendIdOrUrl);
    const target = byId || (friendIdOrUrl.startsWith('http') ? this.getFriendBySiteUrl(friendIdOrUrl) : undefined);
    if (!target) return undefined;
    const acceptedAt = connectionState === 'friend' ? target.handshakeAcceptedAt || new Date().toISOString() : null;
    this.db
      .prepare(
        `UPDATE friends
         SET connection_state = ?,
             x25519_public_key = COALESCE(NULLIF(?, ''), x25519_public_key),
             handshake_accepted_at = COALESCE(?, handshake_accepted_at)
         WHERE id = ?`
      )
      .run(connectionState, x25519PublicKey || '', acceptedAt, target.id);
    return this.getFriendById(target.id);
  }

  public getX25519Keys(): { publicKeyPem: string; privateKeyPem: string; publicKeyBase64Url: string } {
    const { privateKeyPem } = this.getKeys();
    return deriveX25519KeyPairFromEd25519(privateKeyPem);
  }

  /**
   * Edits a friend's details in place, keeping their id and addedAt. If their website URL changes,
   * crawled entries and cached validators for the old URL are removed and key status is updated for
   * the new URL.
   */
  public updateFriend(
    friendId: string,
    updates: {
      siteUrl?: string;
      displayName?: string;
      handle?: string;
      avatarUrl?: string;
      bio?: string;
      relationship?: string[];
      visibility?: FriendVisibility;
    }
  ): FriendConnection {
    const current = this.getFriendById(friendId);
    if (!current) {
      throw new Error(`Friend "${friendId}" not found.`);
    }
    const nextSiteUrl =
      updates.siteUrl !== undefined && updates.siteUrl.trim()
        ? normalizeSiteUrl(updates.siteUrl)
        : current.siteUrl;
    if (nextSiteUrl !== current.siteUrl) {
      const taken = this.db
        .prepare('SELECT id, display_name FROM friends WHERE site_url = ? AND id != ?')
        .get(nextSiteUrl, friendId) as { id: string; display_name: string } | undefined;
      if (taken) {
        throw new Error(`"${taken.display_name}" already uses ${nextSiteUrl}.`);
      }
    }

    const displayName =
      (updates.displayName !== undefined ? updates.displayName.trim() : '') || current.displayName;
    const oldDefaultHandle = (() => {
      try {
        return new URL(current.siteUrl).hostname;
      } catch {
        return '';
      }
    })();
    const newDefaultHandle = (() => {
      try {
        return new URL(nextSiteUrl).hostname;
      } catch {
        return '';
      }
    })();
    const handle =
      updates.handle !== undefined
        ? updates.handle.trim() || newDefaultHandle
        : nextSiteUrl !== current.siteUrl && current.handle === oldDefaultHandle
        ? newDefaultHandle
        : current.handle;
    const avatarUrl = updates.avatarUrl !== undefined ? updates.avatarUrl.trim() : current.avatarUrl;
    const bio = updates.bio !== undefined ? updates.bio.trim() : current.bio;
    const relationship =
      updates.relationship !== undefined
        ? updates.relationship.map((r) => r.trim()).filter(Boolean)
        : current.relationship;
    const visibility: FriendVisibility =
      updates.visibility === 'public'
        ? 'public'
        : updates.visibility === 'private'
        ? 'private'
        : current.visibility || 'private';

    this.transaction(() => {
      if (nextSiteUrl !== current.siteUrl) {
        this.db.prepare('DELETE FROM network_feed WHERE friend_site_url = ?').run(current.siteUrl);
        this.db.prepare('DELETE FROM endorsements WHERE author_site_url = ?').run(current.siteUrl);
        this.db.prepare('DELETE FROM fetch_cache WHERE site_url = ?').run(current.siteUrl);
        this.db.prepare('DELETE FROM friend_notices WHERE site_url = ?').run(nextSiteUrl);
        const siteKey = this.getSiteKey(nextSiteUrl);
        const did = siteKey?.did || siteUrlToDidWeb(nextSiteUrl);
        const pinnedPublicKeyPem = siteKey?.publicKeyPem || '';
        const keyStatus: FriendKeyStatus = siteKey ? siteKey.keyStatus : 'unverified';
        this.db
          .prepare(
            `UPDATE friends SET
              site_url = ?,
              did = ?,
              display_name = ?,
              handle = ?,
              avatar_url = ?,
              bio = ?,
              relationship_json = ?,
              visibility = ?,
              pinned_public_key_pem = ?,
              key_status = ?,
              last_crawled_at = NULL,
              lists_me_at = NULL,
              sync_failures = 0,
              retry_after = NULL
            WHERE id = ?`
          )
          .run(
            nextSiteUrl,
            did,
            displayName,
            handle,
            avatarUrl,
            bio,
            JSON.stringify(relationship),
            visibility,
            pinnedPublicKeyPem,
            keyStatus,
            friendId
          );
      } else {
        this.db
          .prepare(
            `UPDATE friends SET
              display_name = ?,
              handle = ?,
              avatar_url = ?,
              bio = ?,
              relationship_json = ?,
              visibility = ?
            WHERE id = ?`
          )
          .run(
            displayName,
            handle,
            avatarUrl,
            bio,
            JSON.stringify(relationship),
            visibility,
            friendId
          );
      }
    });

    return this.getFriendById(friendId)!;
  }

  /**
   * Removes a friend along with everything crawled from their site, so their posts and
   * endorsements don't linger in the feed or the next export.
   */
  public deleteFriend(friendId: string): void {
    const row = this.db.prepare('SELECT site_url FROM friends WHERE id = ?').get(friendId) as
      | { site_url: string }
      | undefined;
    this.transaction(() => {
      if (row) {
        this.db.prepare('DELETE FROM network_feed WHERE friend_site_url = ?').run(row.site_url);
        this.db.prepare('DELETE FROM endorsements WHERE author_site_url = ?').run(row.site_url);
        this.db.prepare('DELETE FROM fetch_cache WHERE site_url = ?').run(row.site_url);
        this.db.prepare('DELETE FROM friend_sync_notices WHERE site_url = ?').run(row.site_url);
      }
      this.db.prepare('DELETE FROM friends WHERE id = ?').run(friendId);
    });
  }

  /** Records whether a friend's verified connections.json lists this persona. */
  public setFriendListsMe(siteUrl: string, listsMe: boolean): void {
    this.db
      .prepare('UPDATE friends SET lists_me_at = ? WHERE site_url = ?')
      .run(listsMe ? new Date().toISOString() : null, normalizeSiteUrl(siteUrl));
  }

  /** Friends whose verified connections.json lists this persona (shown as "Mutual"). */
  public getMutualFriendUrls(): string[] {
    const rows = this.db.prepare('SELECT site_url FROM friends WHERE lists_me_at IS NOT NULL').all() as Array<{
      site_url: string;
    }>;
    return rows.map((r) => r.site_url);
  }

  /**
   * Records that a site added this persona as a friend. Ignored for existing friends, blocked sites
   * and this persona's own site. A dismissed notice comes back only for a new signed link.
   */
  public upsertFriendNotice(input: {
    siteUrl: string;
    displayName: string;
    avatarUrl?: string;
    source: FriendNoticeSource;
    ringName?: string;
  }): FriendNotice | undefined {
    const siteUrl = normalizeSiteUrl(input.siteUrl);
    if (siteUrl === normalizeSiteUrl(this.getProfile().siteUrl)) return undefined;
    if (this.getModerationAction(siteUrl) === 'block') return undefined;
    if (this.db.prepare('SELECT 1 FROM friends WHERE site_url = ?').get(siteUrl)) return undefined;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO friend_notices (site_url, display_name, avatar_url, source, ring_name, first_seen_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(site_url) DO UPDATE SET
           display_name = excluded.display_name,
           avatar_url = COALESCE(NULLIF(excluded.avatar_url, ''), avatar_url),
           source = CASE WHEN excluded.source = 'link' THEN 'link' ELSE source END,
           ring_name = COALESCE(NULLIF(excluded.ring_name, ''), ring_name),
           last_seen_at = excluded.last_seen_at,
           dismissed_at = CASE WHEN excluded.source = 'link' THEN NULL ELSE dismissed_at END`
      )
      .run(
        siteUrl,
        input.displayName.slice(0, 120),
        input.avatarUrl || '',
        input.source,
        input.ringName || '',
        now,
        now
      );
    return this.getFriendNotices({ includeDismissed: true }).find((n) => n.siteUrl === siteUrl);
  }

  /** People who added this persona and haven't been added back, dismissed or blocked. */
  public getFriendNotices(options: { includeDismissed?: boolean } = {}): FriendNotice[] {
    const rows = this.db
      .prepare(
        `SELECT n.* FROM friend_notices n
         WHERE NOT EXISTS (SELECT 1 FROM friends f WHERE f.site_url = n.site_url)
           AND NOT EXISTS (SELECT 1 FROM moderation m WHERE m.site_url = n.site_url AND m.action = 'block')
           ${options.includeDismissed ? '' : 'AND n.dismissed_at IS NULL'}
         ORDER BY n.last_seen_at DESC`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      siteUrl: String(r.site_url),
      displayName: String(r.display_name || ''),
      avatarUrl: String(r.avatar_url || ''),
      source: r.source === 'link' ? 'link' : 'ring',
      ringName: String(r.ring_name || ''),
      firstSeenAt: String(r.first_seen_at),
      lastSeenAt: String(r.last_seen_at),
      ...(r.dismissed_at ? { dismissedAt: String(r.dismissed_at) } : {}),
    }));
  }

  public dismissFriendNotice(siteUrl: string): void {
    this.db
      .prepare('UPDATE friend_notices SET dismissed_at = ? WHERE site_url = ?')
      .run(new Date().toISOString(), normalizeSiteUrl(siteUrl));
  }

  /** Runs `fn` in one transaction. `fn` must be synchronous: nothing may await inside it. */
  public transaction(fn: () => void): void {
    this.db.exec('BEGIN');
    try {
      fn();
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /**
   * Deletes a friend's feed rows that weren't present in their latest verified documents
   * (i.e. they removed the post or photo). `scope` limits pruning to the document that was fetched.
   */
  public pruneFriendFeed(
    friendSiteUrl: string,
    scope: 'photos' | 'items',
    keepCanonicalUrls: string[],
    /** The friend publishes only items from here on (items.json `archive.since`); older ones are archived, not deleted. */
    sinceIso?: string
  ): number {
    const keep = new Set(keepCanonicalUrls);
    const rows = this.db
      .prepare('SELECT id, canonical_url, entry_type, created_at FROM network_feed WHERE friend_site_url = ?')
      .all(normalizeSiteUrl(friendSiteUrl)) as Array<{ id: string; canonical_url: string; entry_type: string; created_at: string }>;
    const stale = rows.filter(
      (r) =>
        (scope === 'photos') === (r.entry_type === 'photo' || r.entry_type === 'album') &&
        !keep.has(r.canonical_url) &&
        (!sinceIso || r.created_at >= sinceIso)
    );
    this.transaction(() => {
      for (const r of stale) {
        this.db.prepare('DELETE FROM network_feed WHERE id = ?').run(r.id);
      }
    });
    return stale.length;
  }

  /**
   * Deletes endorsements from a friend whose source item is no longer in their items.json.
   */
  public pruneEndorsementsFrom(authorSiteUrl: string, keepSourceItemUrls: string[], sinceIso?: string): number {
    const keep = new Set(keepSourceItemUrls);
    const rows = this.db
      .prepare('SELECT id, source_item_url, created_at FROM endorsements WHERE author_site_url = ?')
      .all(normalizeSiteUrl(authorSiteUrl)) as Array<{ id: string; source_item_url: string; created_at: string }>;
    // Endorsements older than the friend's published window are in their archives, not deleted
    const stale = rows.filter((r) => !keep.has(r.source_item_url) && (!sinceIso || r.created_at >= sinceIso));
    this.transaction(() => {
      for (const r of stale) {
        this.db.prepare('DELETE FROM endorsements WHERE id = ?').run(r.id);
      }
    });
    return stale.length;
  }

  // ---------------------------------------------------------------------------
  // Feed window and fetch cache

  /** How many days friends' posts stay in the feed; 0 = forever. */
  public getFeedRetentionDays(): number {
    const row = this.db.prepare("SELECT value FROM local_settings WHERE key = 'feedRetentionDays'").get() as
      | { value: string }
      | undefined;
    const days = row ? Number(row.value) : DEFAULT_FEED_RETENTION_DAYS;
    return Number.isFinite(days) && days >= 0 ? Math.floor(days) : DEFAULT_FEED_RETENTION_DAYS;
  }

  /**
   * Changes the feed window and applies it now. A wider window forgets the fetch cache, so the
   * next sync downloads friends' files again and brings back the older entries.
   */
  public setFeedRetentionDays(days: number): { days: number; pruned: number } {
    const next = Math.max(0, Math.floor(Number(days) || 0));
    const previous = this.getFeedRetentionDays();
    this.db
      .prepare("INSERT INTO local_settings (key, value) VALUES ('feedRetentionDays', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(String(next));
    if (next === 0 || (previous !== 0 && next > previous)) this.clearFetchCache();
    return { days: next, pruned: this.pruneFeedOutsideWindow() };
  }

  /** Oldest createdAt the feed keeps, or null for forever. */
  public feedCutoffIso(nowMs = Date.now()): string | null {
    const days = this.getFeedRetentionDays();
    return days > 0 ? new Date(nowMs - days * 86400000).toISOString() : null;
  }

  /**
   * Removes feed rows older than the window. Saved posts and endorsements aren't touched. An album
   * in the window (its newest photo is) keeps all its photos, so the album view is never partial.
   */
  public pruneFeedOutsideWindow(nowMs = Date.now()): number {
    const cutoff = this.feedCutoffIso(nowMs);
    if (!cutoff) return 0;
    const result = this.db
      .prepare(
        `DELETE FROM network_feed WHERE created_at < ?
           AND NOT (entry_type = 'photo' AND album_url != '' AND album_url IN (
             SELECT canonical_url FROM network_feed WHERE entry_type = 'album' AND created_at >= ?))`
      )
      .run(cutoff, cutoff) as { changes?: number | bigint };
    return Number(result.changes || 0);
  }

  public getFetchValidators(url: string): { etag: string; lastModified: string } | null {
    const row = this.db.prepare('SELECT etag, last_modified FROM fetch_cache WHERE url = ?').get(url) as
      | { etag: string; last_modified: string }
      | undefined;
    return row && (row.etag || row.last_modified) ? { etag: row.etag, lastModified: row.last_modified } : null;
  }

  /** The saved copy of a document with its validators and fingerprint, when a copy was saved. */
  public getCachedDocument(url: string): { etag: string; lastModified: string; body: string; fingerprint: string } | null {
    const row = this.db.prepare('SELECT etag, last_modified, body, fingerprint FROM fetch_cache WHERE url = ?').get(url) as
      | { etag: string; last_modified: string; body: string; fingerprint: string }
      | undefined;
    return row && row.body
      ? { etag: row.etag, lastModified: row.last_modified, body: row.body, fingerprint: row.fingerprint }
      : null;
  }

  /** Fingerprint (`documentFingerprint`) of the copy of this document last verified, if known. */
  public getFetchedFingerprint(url: string): string {
    const row = this.db.prepare('SELECT fingerprint FROM fetch_cache WHERE url = ?').get(url) as
      | { fingerprint: string }
      | undefined;
    return row?.fingerprint || '';
  }

  /**
   * Remembers a verified document: its validators, its fingerprint, and (`body`) a copy to reuse
   * after a 304. With none of those it's forgotten, so it's downloaded in full next time.
   */
  public setFetchValidators(
    url: string,
    siteUrl: string,
    validators: { etag?: string; lastModified?: string },
    body = '',
    fingerprint = ''
  ): void {
    if (!validators.etag && !validators.lastModified && !fingerprint) {
      this.db.prepare('DELETE FROM fetch_cache WHERE url = ?').run(url);
      return;
    }
    this.db
      .prepare(
        `INSERT INTO fetch_cache (url, site_url, etag, last_modified, body, fingerprint) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(url) DO UPDATE SET site_url = excluded.site_url, etag = excluded.etag,
           last_modified = excluded.last_modified, body = excluded.body, fingerprint = excluded.fingerprint`
      )
      .run(url, normalizeSiteUrl(siteUrl), validators.etag || '', validators.lastModified || '', body, fingerprint);
  }

  /** Friends Sync All should skip for now, with the time each may be tried again. */
  public getSyncRetryTimes(nowMs = Date.now()): Map<string, string> {
    const rows = this.db
      .prepare('SELECT site_url, retry_after FROM friends WHERE retry_after IS NOT NULL AND retry_after > ?')
      .all(new Date(nowMs).toISOString()) as Array<{ site_url: string; retry_after: string }>;
    return new Map(rows.map((r) => [r.site_url, r.retry_after]));
  }

  /**
   * Records a failed sync of a friend and returns when Sync All may try again: 15 minutes after
   * the first failure, doubling each time, at most a day.
   */
  public recordSyncFailure(siteUrl: string, nowMs = Date.now()): string | undefined {
    const normalized = normalizeSiteUrl(siteUrl);
    const row = this.db.prepare('SELECT sync_failures FROM friends WHERE site_url = ?').get(normalized) as
      | { sync_failures: number }
      | undefined;
    if (!row) return undefined;
    const failures = Number(row.sync_failures || 0) + 1;
    const waitMs = Math.min(SYNC_BACKOFF_BASE_MS * 2 ** (failures - 1), SYNC_BACKOFF_MAX_MS);
    const retryAfter = new Date(nowMs + waitMs).toISOString();
    this.db
      .prepare('UPDATE friends SET sync_failures = ?, retry_after = ? WHERE site_url = ?')
      .run(failures, retryAfter, normalized);
    return retryAfter;
  }

  public clearSyncFailures(siteUrl: string): void {
    this.db
      .prepare('UPDATE friends SET sync_failures = 0, retry_after = NULL WHERE site_url = ? AND sync_failures > 0')
      .run(normalizeSiteUrl(siteUrl));
  }

  /**
   * Records why the last sync couldn't use one of a friend's documents (or clears it with '').
   * Local only: shown as "Sync problem" in the friends list, never exported.
   */
  public setFriendSyncError(siteUrl: string, message: string): void {
    const clean = message.replace(/\s+/g, ' ').trim().slice(0, 500);
    this.db
      .prepare('UPDATE friends SET last_sync_error = ?, last_sync_error_at = ? WHERE site_url = ?')
      .run(clean, clean ? new Date().toISOString() : '', normalizeSiteUrl(siteUrl));
  }

  /** Forgets cached validators (all, or one site's), so the next sync downloads everything. */
  public clearFetchCache(siteUrl?: string): void {
    if (siteUrl) this.db.prepare('DELETE FROM fetch_cache WHERE site_url = ?').run(normalizeSiteUrl(siteUrl));
    else this.db.exec('DELETE FROM fetch_cache');
  }

  public getModeration(): ModerationEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM moderation ORDER BY created_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      siteUrl: String(r.site_url),
      action: r.action as ModerationAction,
      createdAt: String(r.created_at),
    }));
  }

  public getModerationAction(siteUrl: string): ModerationAction | undefined {
    const row = this.db
      .prepare('SELECT action FROM moderation WHERE site_url = ?')
      .get(normalizeSiteUrl(siteUrl)) as { action: ModerationAction } | undefined;
    return row?.action;
  }

  /**
   * Sets (or with `null`, clears) the mute/block action for a site.
   */
  public setModeration(siteUrl: string, action: ModerationAction | null): ModerationEntry[] {
    const normalized = normalizeSiteUrl(siteUrl);
    if (action) {
      this.db
        .prepare('INSERT OR REPLACE INTO moderation (site_url, action, created_at) VALUES (?, ?, ?)')
        .run(normalized, action, new Date().toISOString());
      if (action === 'block') {
        this.db.prepare('DELETE FROM friend_notices WHERE site_url = ?').run(normalized);
        this.db.prepare('DELETE FROM hub_feed_cache WHERE author_site_url = ?').run(normalized);
      }
    } else {
      this.db.prepare('DELETE FROM moderation WHERE site_url = ?').run(normalized);
    }
    // Muting or blocking can hide or drop their entries; download in full next time
    this.clearFetchCache(normalized);
    return this.getModeration();
  }

  /**
   * The rings published in connections.json: only joined rings with status 'member' whose ring
   * file verified (hubVerified), and hosted rings the maintainer belongs to, built from local
   * tables so the maintainer never has to fetch their own hub.
   */
  public getWebrings(): WebringMembership[] {
    const joined: WebringMembership[] = this.getJoinedRings()
      .filter((r) => r.status === 'member' && r.hubVerified)
      .map((r) => ({
        id: r.id,
        name: r.name,
        hubUrl: r.hubUrl,
        description: r.description,
        prevSiteUrl: r.prevSiteUrl,
        nextSiteUrl: r.nextSiteUrl,
        joinedAt: r.joinedAt,
        ...(r.memberCount ? { memberCount: r.memberCount } : {}),
        ...(r.directoryUrl ? { directoryUrl: r.directoryUrl } : {}),
        ...(r.rotationUrls.length ? { rotationUrls: r.rotationUrls } : {}),
      }));
    const mySiteUrl = normalizeSiteUrl(this.getProfile().siteUrl);
    const hosted: WebringMembership[] = this.getHostedRings()
      .filter((ring) => ring.status === 'active' && ring.maintainerIsMember)
      .map((ring) => {
        const members = this.hubMembersFor(ring);
        const neighbors = computeRingNeighbors(members, mySiteUrl);
        return {
          id: ring.id,
          name: ring.name,
          hubUrl: ring.hubUrl,
          description: ring.description,
          prevSiteUrl: neighbors.prevSiteUrl,
          nextSiteUrl: neighbors.nextSiteUrl,
          joinedAt: ring.createdAt,
          memberCount: neighbors.memberCount,
          directoryUrl: ring.directoryUrl,
          ...(neighbors.rotationUrls.length ? { rotationUrls: neighbors.rotationUrls } : {}),
        };
      });
    return [...hosted, ...joined];
  }

  public getJoinedRings(): JoinedRing[] {
    const rows = this.db
      .prepare('SELECT * FROM webrings ORDER BY joined_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      hubUrl: String(r.hub_url),
      description: String(r.description || ''),
      status: (String(r.status || 'legacy') as JoinedRingStatus),
      maintainerUrl: String(r.maintainer_url || ''),
      maintainerDid: String(r.maintainer_did || ''),
      prevSiteUrl: r.prev_site_url ? String(r.prev_site_url) : undefined,
      nextSiteUrl: r.next_site_url ? String(r.next_site_url) : undefined,
      memberCount: Number(r.member_count || 0),
      directoryUrl: r.directory_url ? String(r.directory_url) : undefined,
      rotationUrls: parseRotationUrls(r.rotation_urls),
      hubVerified: Boolean(r.hub_verified),
      hubUpdatedAt: r.hub_updated_at ? String(r.hub_updated_at) : undefined,
      lastSyncedAt: r.last_synced_at ? String(r.last_synced_at) : undefined,
      requestToken: r.request_token ? String(r.request_token) : undefined,
      syncWarning: r.sync_warning ? String(r.sync_warning) : undefined,
      joinedAt: String(r.joined_at),
    }));
  }

  /**
   * Inserts or updates a joined ring by hub URL. Unlike the old INSERT OR REPLACE, the row's id
   * and joined_at survive re-syncs. Only the fields passed are changed on update.
   */
  public upsertJoinedRing(input: {
    hubUrl: string;
    name?: string;
    description?: string;
    status?: JoinedRingStatus;
    maintainerUrl?: string;
    maintainerDid?: string;
    prevSiteUrl?: string | null;
    nextSiteUrl?: string | null;
    memberCount?: number;
    directoryUrl?: string;
    rotationUrls?: string[];
    hubVerified?: boolean;
    hubUpdatedAt?: string;
    lastSyncedAt?: string;
    requestToken?: string;
    syncWarning?: string;
  }): JoinedRing {
    const hubUrl = input.hubUrl.trim();
    const existing = this.getJoinedRings().find((r) => r.hubUrl === hubUrl);
    if (!existing) {
      this.db
        .prepare(
          `INSERT INTO webrings (id, name, hub_url, description, prev_site_url, next_site_url, joined_at, status)
           VALUES (?, ?, ?, ?, '', '', ?, ?)`
        )
        .run(
          `ring-${crypto.randomBytes(4).toString('hex')}`,
          input.name || hubUrl,
          hubUrl,
          input.description || '',
          new Date().toISOString(),
          input.status || 'requested'
        );
    }
    const columns: Array<[string, unknown]> = [
      ['name', input.name],
      ['description', input.description],
      ['status', input.status],
      ['maintainer_url', input.maintainerUrl],
      ['maintainer_did', input.maintainerDid],
      ['prev_site_url', input.prevSiteUrl === null ? '' : input.prevSiteUrl],
      ['next_site_url', input.nextSiteUrl === null ? '' : input.nextSiteUrl],
      ['member_count', input.memberCount],
      ['directory_url', input.directoryUrl],
      ['rotation_urls', input.rotationUrls === undefined ? undefined : JSON.stringify(input.rotationUrls)],
      ['hub_verified', input.hubVerified === undefined ? undefined : input.hubVerified ? 1 : 0],
      ['hub_updated_at', input.hubUpdatedAt],
      ['last_synced_at', input.lastSyncedAt],
      ['request_token', input.requestToken],
      ['sync_warning', input.syncWarning],
    ];
    const changed = columns.filter(([, value]) => value !== undefined);
    if (changed.length > 0) {
      this.db
        .prepare(
          `UPDATE webrings SET ${changed.map(([col]) => `${col} = ?`).join(', ')} WHERE hub_url = ?`
        )
        .run(...changed.map(([, value]) => value), hubUrl);
    }
    return this.getJoinedRings().find((r) => r.hubUrl === hubUrl)!;
  }

  /** Manual edits, only offered for pre-redesign 'legacy' rings. */
  public updateWebring(
    ringId: string,
    updates: {
      name?: string;
      hubUrl?: string;
      description?: string;
      prevSiteUrl?: string;
      nextSiteUrl?: string;
    }
  ): JoinedRing {
    const current = this.getJoinedRings().find((w) => w.id === ringId);
    if (!current) {
      throw new Error(`Webring membership "${ringId}" not found.`);
    }
    const merged = { ...current, ...updates };
    this.db
      .prepare(
        `UPDATE webrings SET name = ?, hub_url = ?, description = ?, prev_site_url = ?, next_site_url = ?
         WHERE id = ?`
      )
      .run(
        merged.name,
        merged.hubUrl.trim(),
        merged.description || '',
        merged.prevSiteUrl || '',
        merged.nextSiteUrl || '',
        ringId
      );
    return this.getJoinedRings().find((w) => w.id === ringId)!;
  }

  public deleteWebring(ringId: string): void {
    this.db.prepare('DELETE FROM webrings WHERE id = ?').run(ringId);
  }

  // ---------------------------------------------------------------------------
  // Site keys (trust on first use, one key per site)

  public getSiteKey(siteUrl: string): SiteKey | undefined {
    const row = this.db
      .prepare('SELECT * FROM site_keys WHERE site_url = ?')
      .get(normalizeSiteUrl(siteUrl)) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    return {
      siteUrl: String(row.site_url),
      did: String(row.did || ''),
      publicKeyPem: String(row.public_key_pem),
      keyStatus: row.key_status === 'changed' ? 'changed' : 'pinned',
      firstSeenAt: String(row.first_seen_at),
    };
  }

  /**
   * Pins a site's key the first time it's seen. If a different key is presented later, verifies
   * whether `keyRotations` carries a valid Ed25519-signed rotation chain from the pinned key to
   * the new key; if so, advances the pinned key to the new one. Otherwise reports 'changed' and
   * keeps the original key pinned.
   */
  public pinSiteKey(
    siteUrl: string,
    did: string,
    publicKeyPem: string,
    keyRotations?: KeyRotationEntry[]
  ): 'pinned' | 'changed' {
    const normalized = normalizeSiteUrl(siteUrl);
    const existing = this.getSiteKey(normalized);
    const existingFriend = this.getFriendBySiteUrl(normalized);
    const priorPinnedPem = existing?.publicKeyPem || existingFriend?.pinnedPublicKeyPem || '';

    if (!existing && !priorPinnedPem) {
      this.db
        .prepare(
          'INSERT INTO site_keys (site_url, did, public_key_pem, key_status, first_seen_at) VALUES (?, ?, ?, ?, ?)'
        )
        .run(normalized, did, publicKeyPem, 'pinned', new Date().toISOString());
      return 'pinned';
    }

    if (spkiFingerprint(priorPinnedPem) === spkiFingerprint(publicKeyPem)) {
      if (!existing) {
        this.db
          .prepare(
            'INSERT INTO site_keys (site_url, did, public_key_pem, key_status, first_seen_at) VALUES (?, ?, ?, ?, ?)'
          )
          .run(normalized, did, publicKeyPem, 'pinned', new Date().toISOString());
      } else {
        this.db.prepare('UPDATE site_keys SET key_status = ? WHERE site_url = ?').run('pinned', normalized);
      }
      return 'pinned';
    }

    const effectiveDid = did || existing?.did || siteUrlToDidWeb(normalized);
    const rotationVerified = verifyKeyRotationChain({
      pinnedPublicKeyPem: priorPinnedPem,
      targetPublicKeyPem: publicKeyPem,
      did: effectiveDid,
      siteUrl: normalized,
      certificates: keyRotations,
    });

    if (rotationVerified) {
      this.transaction(() => {
        if (!existing) {
          this.db
            .prepare(
              'INSERT INTO site_keys (site_url, did, public_key_pem, key_status, first_seen_at) VALUES (?, ?, ?, ?, ?)'
            )
            .run(normalized, effectiveDid, publicKeyPem, 'pinned', new Date().toISOString());
        } else {
          this.db
            .prepare('UPDATE site_keys SET did = ?, public_key_pem = ?, key_status = ? WHERE site_url = ?')
            .run(effectiveDid, publicKeyPem, 'pinned', normalized);
        }
        this.db
          .prepare('UPDATE friends SET pinned_public_key_pem = ?, key_status = ? WHERE site_url = ?')
          .run(publicKeyPem, 'pinned', normalized);
        this.db
          .prepare('UPDATE ring_members SET key_fingerprint = ? WHERE site_url = ?')
          .run(publicKeyFingerprint(publicKeyPem), normalized);
      });
      return 'pinned';
    }

    if (!existing) {
      this.db
        .prepare(
          'INSERT INTO site_keys (site_url, did, public_key_pem, key_status, first_seen_at) VALUES (?, ?, ?, ?, ?)'
        )
        .run(normalized, effectiveDid, priorPinnedPem, 'changed', new Date().toISOString());
    } else {
      this.db.prepare('UPDATE site_keys SET key_status = ? WHERE site_url = ?').run('changed', normalized);
    }
    return 'changed';
  }

  /**
   * Records the key a friend's site now presents when it doesn't match the pinned one and no
   * signed rotation explains it (the "candidate"). The first candidate is kept: seeing it again
   * changes nothing, and a different key sets `candidate_conflict` without replacing it, so the key
   * the user reviews can't be swapped underneath them.
   */
  public recordFriendCandidateKey(friendUrl: string, publicKeyPem: string): void {
    const siteUrl = normalizeSiteUrl(friendUrl);
    const pem = publicKeyPem.trim();
    if (!pem) return;
    const fingerprint = spkiFingerprint(pem);
    const row = this.db.prepare('SELECT candidate_fingerprint FROM friends WHERE site_url = ?').get(siteUrl) as
      | { candidate_fingerprint: string }
      | undefined;
    if (!row) return;
    if (!row.candidate_fingerprint) {
      this.db
        .prepare(
          `UPDATE friends SET candidate_key_pem = ?, candidate_fingerprint = ?, candidate_first_seen_at = ?, candidate_conflict = 0
           WHERE site_url = ?`
        )
        .run(pem, fingerprint, new Date().toISOString(), siteUrl);
    } else if (row.candidate_fingerprint !== fingerprint) {
      this.db.prepare('UPDATE friends SET candidate_conflict = 1 WHERE site_url = ?').run(siteUrl);
    }
  }

  /** Forgets a recorded candidate key, once the friend's site presents its pinned key again. */
  public clearFriendCandidateKey(friendUrl: string): void {
    this.db
      .prepare(
        `UPDATE friends SET candidate_key_pem = '', candidate_fingerprint = '', candidate_first_seen_at = '', candidate_conflict = 0
         WHERE site_url = ? AND candidate_fingerprint != ''`
      )
      .run(normalizeSiteUrl(friendUrl));
  }

  /**
   * Pins the candidate key a friend's site presented, after the user reviewed it. Emergency
   * recovery for a friend who lost their key and couldn't sign a rotation certificate.
   * `expectedFingerprint` is the fingerprint the user was shown: it must match the stored
   * candidate, so a key that changed after the review is never trusted. With no candidate (for
   * example a friend flagged before this upgrade), trust is refused until a sync records one.
   */
  public trustNewFriendKey(friendId: string, expectedFingerprint: string): FriendConnection {
    const current = this.getFriendById(friendId);
    if (!current) throw new Error(`Friend "${friendId}" not found.`);
    if (typeof expectedFingerprint !== 'string' || !expectedFingerprint.trim()) {
      throw new Error('Trusting a new key needs the fingerprint you reviewed.');
    }
    const normalized = normalizeSiteUrl(current.siteUrl);
    const row = this.db
      .prepare('SELECT candidate_key_pem, candidate_fingerprint FROM friends WHERE id = ?')
      .get(friendId) as { candidate_key_pem: string; candidate_fingerprint: string } | undefined;
    if (!row?.candidate_key_pem || !row.candidate_fingerprint) {
      throw new Error(
        `Studio hasn't recorded a new key for ${current.displayName} yet. Re-check their site, then review the key it shows.`
      );
    }
    if (normalizeFingerprint(expectedFingerprint) !== row.candidate_fingerprint) {
      throw new Error("That fingerprint doesn't match the candidate key detected for this friend, so it wasn't trusted.");
    }
    const pem = row.candidate_key_pem;
    this.transaction(() => {
      this.db.prepare('DELETE FROM fetch_cache WHERE site_url = ?').run(normalized);
      const did = current.did || siteUrlToDidWeb(normalized);
      this.db
        .prepare(
          `INSERT INTO site_keys (site_url, did, public_key_pem, key_status, first_seen_at)
           VALUES (?, ?, ?, 'pinned', ?)
           ON CONFLICT(site_url) DO UPDATE SET did = excluded.did, public_key_pem = excluded.public_key_pem, key_status = 'pinned'`
        )
        .run(normalized, did, pem, new Date().toISOString());
      this.db
        .prepare(
          `UPDATE friends SET pinned_public_key_pem = ?, key_status = 'pinned', sync_failures = 0, retry_after = NULL,
             candidate_key_pem = '', candidate_fingerprint = '', candidate_first_seen_at = '', candidate_conflict = 0
           WHERE id = ?`
        )
        .run(pem, friendId);
    });
    return this.getFriendById(friendId)!;
  }

  // ---------------------------------------------------------------------------
  // Per-persona outbound proxy settings (local only, never exported)

  /**
   * The persona's outbound proxy. `unavailable` means a proxy is saved but can't be unlocked on this
   * device (sealed with a keychain that isn't available): callers must not connect at all
   * (proxyAgent.requireUsableProxy), rather than silently going direct.
   */
  public getProxySettings(): { enabled: boolean; proxyUrl: string; unavailable?: boolean } {
    const row = this.db
      .prepare("SELECT value FROM local_settings WHERE key = 'proxySettingsJson'")
      .get() as { value: string } | undefined;
    if (!row?.value) return { enabled: false, proxyUrl: '' };
    let parsed: { enabled?: unknown; proxyUrl?: unknown };
    try {
      parsed = JSON.parse(row.value);
    } catch {
      return { enabled: false, proxyUrl: '' };
    }
    const raw = typeof parsed.proxyUrl === 'string' ? parsed.proxyUrl.trim() : '';
    if (!raw) return { enabled: false, proxyUrl: '' };
    let unsealed: string;
    try {
      unsealed = openSecret(raw, this.keyCipher).trim();
    } catch {
      return { enabled: true, proxyUrl: '', unavailable: true };
    }
    return {
      enabled: Boolean(parsed.enabled && unsealed),
      proxyUrl: unsealed,
    };
  }

  public setProxySettings(
    input: { enabled?: boolean; proxyUrl?: string },
    options: { allowPlaintext?: boolean } = {}
  ): {
    enabled: boolean;
    proxyUrl: string;
  } {
    const current = this.getProxySettings();
    if (current.unavailable && input.proxyUrl === undefined) {
      throw new Error("The saved proxy can't be unlocked on this device. Re-enter it to continue.");
    }
    const nextUrl = input.proxyUrl !== undefined ? input.proxyUrl.trim() : current.proxyUrl;
    if (nextUrl) {
      let parsed: URL;
      try {
        parsed = new URL(nextUrl);
      } catch {
        throw new Error(
          'Invalid proxy URL. Expected socks5h://127.0.0.1:9050, socks5://host:port, or http://host:port.'
        );
      }
      const proto = parsed.protocol.toLowerCase();
      if (proto !== 'socks5:' && proto !== 'socks5h:' && proto !== 'http:') {
        throw new Error(
          `Unsupported proxy protocol "${parsed.protocol}". Use socks5h:// (recommended for Tor), socks5://, or http://.`
        );
      }
      const port = Number(parsed.port);
      if (!parsed.hostname || !Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error('Proxy URL must include a valid hostname and port (e.g. socks5h://127.0.0.1:9050).');
      }
    }
    // A proxy login is a secret: without the keychain it's stored only with the user's consent
    let hasCredentials = false;
    try {
      const parsedUrl = nextUrl ? new URL(nextUrl) : null;
      hasCredentials = Boolean(parsedUrl && (parsedUrl.username || parsedUrl.password));
    } catch {
      hasCredentials = false;
    }
    if (hasCredentials) this.assertSecretCanBeStored(nextUrl, options);
    const nextEnabled =
      input.enabled !== undefined ? Boolean(input.enabled && nextUrl) : Boolean(current.enabled && nextUrl);
    const storedUrl = nextUrl ? sealSecret(nextUrl, this.keyCipher) : '';
    const next = { enabled: nextEnabled, proxyUrl: nextUrl };
    this.db
      .prepare(
        "INSERT INTO local_settings (key, value) VALUES ('proxySettingsJson', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      )
      .run(JSON.stringify({ enabled: nextEnabled, proxyUrl: storedUrl }));
    if (next.enabled !== current.enabled || next.proxyUrl !== current.proxyUrl) {
      this.clearFetchCache();
    }
    return next;
  }

  /**
   * Checks whether `updatedAt` is at least as new as the last verified timestamp for `docUrl`.
   * If `record` is true and the check passes, saves the new timestamp.
   */
  public checkDocumentFreshness(docUrl: string, updatedAt?: string, record = false): boolean {
    // A document with no date can't be shown to be newer than the last verified copy
    if (!updatedAt) return false;
    const nextTs = Date.parse(updatedAt);
    if (!Number.isFinite(nextTs)) return false;
    const key = `doc_updated_at:${docUrl}`;
    const row = this.db.prepare('SELECT value FROM local_settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    if (row?.value) {
      const prevTs = Date.parse(row.value);
      if (Number.isFinite(prevTs) && nextTs < prevTs) {
        return false;
      }
    }
    if (record) {
      this.db
        .prepare(
          'INSERT INTO local_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
        )
        .run(key, updatedAt);
    }
    return true;
  }

  /**
   * Changes an agent made that aren't published yet: no auto-publish, scheduled publish or agent
   * publish puts them on the site until the user releases them. Stored per persona, so the hold
   * survives a restart.
   */
  public getHeldAgentChanges(): HeldAgentChange[] {
    const row = this.db.prepare("SELECT value FROM local_settings WHERE key = 'agent_changes_held'").get() as
      | { value: string }
      | undefined;
    if (!row?.value) return [];
    try {
      const parsed = JSON.parse(row.value) as unknown;
      return Array.isArray(parsed)
        ? parsed
            .filter((c): c is HeldAgentChange => Boolean(c) && typeof (c as HeldAgentChange).summary === 'string')
            .map((c) => ({ tool: String(c.tool || ''), summary: c.summary, at: String(c.at || '') }))
        : [];
    } catch {
      return [];
    }
  }

  public addHeldAgentChange(change: HeldAgentChange): HeldAgentChange[] {
    const next = [...this.getHeldAgentChanges(), change].slice(-200);
    this.db
      .prepare(
        "INSERT INTO local_settings (key, value) VALUES ('agent_changes_held', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      )
      .run(JSON.stringify(next));
    return next;
  }

  /** Releases the hold (the user reviewed the changes). */
  public clearHeldAgentChanges(): void {
    this.db.prepare("DELETE FROM local_settings WHERE key = 'agent_changes_held'").run();
  }

  /** The `updatedAt` of the newest verified copy of a document, as recorded by checkDocumentFreshness. */
  public getDocumentFreshnessMark(docUrl: string): string | undefined {
    const row = this.db.prepare('SELECT value FROM local_settings WHERE key = ?').get(`doc_updated_at:${docUrl}`) as
      | { value: string }
      | undefined;
    return row?.value || undefined;
  }

  /**
   * Records that a friend served an older copy of a document than one already verified, so Studio
   * kept the newer one. One notice per friend and document; a new rollback brings a dismissed one back.
   */
  public addFriendSyncNotice(
    siteUrl: string,
    kind: FriendSyncNoticeKind,
    details: { doc: string; servedUpdatedAt: string; lastVerifiedUpdatedAt: string }
  ): void {
    this.db
      .prepare(
        `INSERT INTO friend_sync_notices (site_url, kind, doc, served_updated_at, last_verified_updated_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(site_url, kind, doc) DO UPDATE SET
           served_updated_at = excluded.served_updated_at,
           last_verified_updated_at = excluded.last_verified_updated_at,
           created_at = excluded.created_at,
           dismissed_at = NULL`
      )
      .run(
        normalizeSiteUrl(siteUrl),
        kind,
        details.doc,
        details.servedUpdatedAt.slice(0, 40),
        details.lastVerifiedUpdatedAt.slice(0, 40),
        new Date().toISOString()
      );
  }

  /** Undismissed sync notices, newest first, with the friend's current name. */
  public getFriendSyncNotices(): FriendSyncNotice[] {
    const rows = this.db
      .prepare(
        `SELECT n.*, f.display_name AS friend_name FROM friend_sync_notices n
         JOIN friends f ON f.site_url = n.site_url
         WHERE n.dismissed_at IS NULL
         ORDER BY n.created_at DESC`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      siteUrl: String(r.site_url),
      friendName: String(r.friend_name || r.site_url),
      kind: 'rollback_blocked',
      doc: String(r.doc),
      servedUpdatedAt: String(r.served_updated_at || ''),
      lastVerifiedUpdatedAt: String(r.last_verified_updated_at || ''),
      createdAt: String(r.created_at),
    }));
  }

  public dismissFriendSyncNotice(siteUrl: string, kind: FriendSyncNoticeKind, doc: string): void {
    this.db
      .prepare('UPDATE friend_sync_notices SET dismissed_at = ? WHERE site_url = ? AND kind = ? AND doc = ?')
      .run(new Date().toISOString(), normalizeSiteUrl(siteUrl), kind, doc);
  }

  public getSftpHostKeyFingerprint(host: string, port: number): string | null {
    const key = `sftp_host_key:${host.trim().toLowerCase()}:${port}`;
    const row = this.db
      .prepare('SELECT value FROM local_settings WHERE key = ?')
      .get(key) as { value: string } | undefined;
    return row ? row.value : null;
  }

  public setSftpHostKeyFingerprint(host: string, port: number, fingerprint: string): void {
    const key = `sftp_host_key:${host.trim().toLowerCase()}:${port}`;
    const upsert = this.db.prepare(
      'INSERT INTO local_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    );
    upsert.run(key, fingerprint);
    upsert.run(`sftp_host_key_at:${host.trim().toLowerCase()}:${port}`, new Date().toISOString());
  }

  /** The pinned server key for a host, with when it was pinned (null before the first publish). */
  public getSftpHostKey(host: string, port: number): { host: string; port: number; fingerprint: string; pinnedAt: string } | null {
    const fingerprint = this.getSftpHostKeyFingerprint(host, port);
    if (!fingerprint) return null;
    const at = this.db
      .prepare('SELECT value FROM local_settings WHERE key = ?')
      .get(`sftp_host_key_at:${host.trim().toLowerCase()}:${port}`) as { value: string } | undefined;
    return { host, port, fingerprint, pinnedAt: at?.value || '' };
  }

  /** Forgets a pinned server key: the next publish pins whatever key the server presents. */
  public forgetSftpHostKey(host: string, port: number): void {
    const h = host.trim().toLowerCase();
    this.db
      .prepare('DELETE FROM local_settings WHERE key IN (?, ?)')
      .run(`sftp_host_key:${h}:${port}`, `sftp_host_key_at:${h}:${port}`);
    this.clearSftpHostKeyMismatch();
  }

  public recordSftpHostKeyMismatch(mismatch: SftpHostKeyMismatch): void {
    this.db
      .prepare(
        "INSERT INTO local_settings (key, value) VALUES ('sftp_host_key_mismatch', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      )
      .run(JSON.stringify(mismatch));
  }

  public getSftpHostKeyMismatch(): SftpHostKeyMismatch | null {
    const row = this.db.prepare("SELECT value FROM local_settings WHERE key = 'sftp_host_key_mismatch'").get() as
      | { value: string }
      | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.value) as SftpHostKeyMismatch;
    } catch {
      return null;
    }
  }

  public clearSftpHostKeyMismatch(): void {
    this.db.prepare("DELETE FROM local_settings WHERE key = 'sftp_host_key_mismatch'").run();
  }

  /**
   * Re-pins a server's new key after the user reviewed it, but only the exact key it presented in
   * the last recorded mismatch: anything else is refused.
   */
  public trustSftpHostKey(presentedFingerprint: string): { host: string; port: number; fingerprint: string } {
    const mismatch = this.getSftpHostKeyMismatch();
    const given = presentedFingerprint.replace(/[\s:]/g, '').toLowerCase();
    if (!mismatch || !given || mismatch.presentedFingerprint !== given) {
      throw new Error("That isn't the key the server presented at the last failed publish, so it wasn't trusted.");
    }
    this.setSftpHostKeyFingerprint(mismatch.host, mismatch.port, given);
    this.clearSftpHostKeyMismatch();
    return { host: mismatch.host, port: mismatch.port, fingerprint: given };
  }

  // ---------------------------------------------------------------------------
  // Webring Hubs this persona uses (local only, never exported). Search results are never
  // stored; Hub feed items live strictly in `hub_feed_cache`, isolated from `network_feed`.

  private mapWebringHubRow(row: Record<string, unknown>): WebringHubRecord {
    let extensions: WebringHubExtensionInfo[] | undefined;
    try {
      const parsed = JSON.parse(String(row.extensions_json || '[]')) as unknown;
      if (Array.isArray(parsed)) {
        extensions = parsed.filter(
          (e): e is WebringHubExtensionInfo =>
            Boolean(e) && typeof e === 'object' && typeof (e as WebringHubExtensionInfo).id === 'string'
        );
      }
    } catch {
      extensions = undefined;
    }
    const rawStatus = row.last_ping_status;
    const lastPingStatus =
      rawStatus !== null && rawStatus !== undefined && Number.isFinite(Number(rawStatus))
        ? Number(rawStatus)
        : undefined;
    let cMeta: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(String(row.community_meta_json || '{}')) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        cMeta = parsed as Record<string, unknown>;
      }
    } catch {
      cMeta = {};
    }
    const listMe = Boolean(row.list_me);
    const derivedMembership: WebringHubRecord['membership'] =
      typeof cMeta.membership === 'string' &&
      ['none', 'pending', 'member', 'rejected', 'removed'].includes(cMeta.membership)
        ? (cMeta.membership as WebringHubRecord['membership'])
        : listMe || String(row.state) === 'listed'
          ? 'member'
          : 'none';
    const derivedVisibility: WebringHubRecord['visibility'] =
      typeof cMeta.visibility === 'string' && ['private', 'members', 'public'].includes(cMeta.visibility)
        ? (cMeta.visibility as WebringHubRecord['visibility'])
        : derivedMembership === 'member'
          ? 'public'
          : 'members';

    return {
      url: String(row.url),
      title: String(row.title || row.url),
      addedAt: String(row.added_at),
      listMe,
      state: (String(row.state || 'not-listed') as WebringHubRecord['state']),
      pingEnabled: row.ping_enabled === undefined || row.ping_enabled === null ? true : Boolean(row.ping_enabled),
      membership: derivedMembership,
      visibility: derivedVisibility,
      webringOptIn: Boolean(cMeta.webringOptIn),
      ...(typeof cMeta.joinedAt === 'string' && cMeta.joinedAt ? { joinedAt: cMeta.joinedAt } : {}),
      ...(typeof cMeta.requestedAt === 'string' && cMeta.requestedAt ? { requestedAt: cMeta.requestedAt } : {}),
      ...(typeof cMeta.memberCount === 'number' ? { memberCount: cMeta.memberCount } : {}),
      ...(typeof cMeta.hubCount === 'number' ? { hubCount: cMeta.hubCount } : {}),
      ...(cMeta.joinPolicy === 'approval' || cMeta.joinPolicy === 'open' ? { joinPolicy: cMeta.joinPolicy } : {}),
      ...(typeof cMeta.publicDirectory === 'boolean' ? { publicDirectory: cMeta.publicDirectory } : {}),
      ...(typeof cMeta.publicSearch === 'boolean' ? { publicSearch: cMeta.publicSearch } : {}),
      ...(typeof cMeta.bannerUrl === 'string' && cMeta.bannerUrl ? { bannerUrl: cMeta.bannerUrl } : {}),
      ...(typeof cMeta.description === 'string' && cMeta.description ? { description: cMeta.description } : {}),
      ...(row.last_listed_at ? { lastListedAt: String(row.last_listed_at) } : {}),
      ...(row.last_ping_at ? { lastPingAt: String(row.last_ping_at) } : {}),
      ...(lastPingStatus !== undefined ? { lastPingStatus } : {}),
      ...(row.pending_ping_for ? { pendingPingFor: String(row.pending_ping_for) } : {}),
      ...(row.pending_since ? { pendingSince: String(row.pending_since) } : {}),
      ...(row.last_error ? { lastError: String(row.last_error) } : {}),
      ...(extensions !== undefined ? { extensions } : {}),
      ...(row.info_checked_at ? { infoCheckedAt: String(row.info_checked_at) } : {}),
    };
  }

  private drainLegacyWebringHubsJson(): void {
    for (const settingKey of ['webringHubsJson', 'directoriesJson'] as const) {
      const row = this.db
        .prepare('SELECT value FROM local_settings WHERE key = ?')
        .get(settingKey) as { value: string } | undefined;
      if (!row) continue;
      if (row.value) {
        try {
          const parsed = JSON.parse(row.value) as unknown;
          if (Array.isArray(parsed)) {
            const insert = this.db.prepare(`
              INSERT OR IGNORE INTO webring_hubs (
                url, title, added_at, list_me, state, ping_enabled,
                last_listed_at, last_ping_at, last_ping_status,
                pending_ping_for, pending_since, last_error,
                extensions_json, info_checked_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `);
            for (const item of parsed) {
              if (!item || typeof item !== 'object') continue;
              const d = item as Partial<WebringHubRecord>;
              if (typeof d.url !== 'string' || !d.url.trim()) continue;
              insert.run(
                d.url.trim(),
                typeof d.title === 'string' && d.title.trim() ? d.title.trim() : d.url.trim(),
                typeof d.addedAt === 'string' && d.addedAt ? d.addedAt : new Date().toISOString(),
                d.listMe ? 1 : 0,
                typeof d.state === 'string' ? d.state : 'not-listed',
                d.pingEnabled === false ? 0 : 1,
                d.lastListedAt ?? null,
                d.lastPingAt ?? null,
                typeof d.lastPingStatus === 'number' ? d.lastPingStatus : null,
                d.pendingPingFor ?? null,
                d.pendingSince ?? null,
                d.lastError ?? null,
                Array.isArray(d.extensions) ? JSON.stringify(d.extensions) : '[]',
                d.infoCheckedAt ?? null
              );
            }
          }
        } catch {
          // ignore malformed JSON
        }
      }
      this.db.prepare('DELETE FROM local_settings WHERE key = ?').run(settingKey);
    }
  }

  public getWebringHubs(): WebringHubRecord[] {
    this.drainLegacyWebringHubsJson();
    const rows = this.db
      .prepare('SELECT * FROM webring_hubs ORDER BY added_at ASC, url ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapWebringHubRow(r));
  }

  public saveWebringHubs(hubs: WebringHubRecord[]): void {
    this.transaction(() => {
      const existing = (this.db.prepare('SELECT url FROM webring_hubs').all() as Array<{ url: string }>).map(
        (r) => r.url
      );
      const keep = new Set(hubs.map((h) => h.url));
      for (const oldUrl of existing) {
        if (!keep.has(oldUrl)) {
          this.db.prepare('DELETE FROM webring_hubs WHERE url = ?').run(oldUrl);
          this.db.prepare('DELETE FROM hub_feed_cache WHERE hub_id = ?').run(oldUrl);
        }
      }
      const upsert = this.db.prepare(`
        INSERT INTO webring_hubs (
          url, title, added_at, list_me, state, ping_enabled,
          last_listed_at, last_ping_at, last_ping_status,
          pending_ping_for, pending_since, last_error,
          extensions_json, info_checked_at, community_meta_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(url) DO UPDATE SET
          title = excluded.title,
          added_at = excluded.added_at,
          list_me = excluded.list_me,
          state = excluded.state,
          ping_enabled = excluded.ping_enabled,
          last_listed_at = excluded.last_listed_at,
          last_ping_at = excluded.last_ping_at,
          last_ping_status = excluded.last_ping_status,
          pending_ping_for = excluded.pending_ping_for,
          pending_since = excluded.pending_since,
          last_error = excluded.last_error,
          extensions_json = excluded.extensions_json,
          info_checked_at = excluded.info_checked_at,
          community_meta_json = excluded.community_meta_json
      `);
      for (const h of hubs) {
        const cMeta = {
          ...(h.membership ? { membership: h.membership } : {}),
          ...(h.visibility ? { visibility: h.visibility } : {}),
          ...(h.webringOptIn !== undefined ? { webringOptIn: Boolean(h.webringOptIn) } : {}),
          ...(h.joinedAt ? { joinedAt: h.joinedAt } : {}),
          ...(h.requestedAt ? { requestedAt: h.requestedAt } : {}),
          ...(typeof h.memberCount === 'number' ? { memberCount: h.memberCount } : {}),
          ...(typeof h.hubCount === 'number' ? { hubCount: h.hubCount } : {}),
          ...(h.joinPolicy ? { joinPolicy: h.joinPolicy } : {}),
          ...(typeof h.publicDirectory === 'boolean' ? { publicDirectory: h.publicDirectory } : {}),
          ...(typeof h.publicSearch === 'boolean' ? { publicSearch: h.publicSearch } : {}),
          ...(h.bannerUrl ? { bannerUrl: h.bannerUrl } : {}),
          ...(h.description ? { description: h.description } : {}),
        };
        upsert.run(
          h.url,
          h.title || h.url,
          h.addedAt || new Date().toISOString(),
          h.listMe ? 1 : 0,
          h.state || 'not-listed',
          h.pingEnabled === false ? 0 : 1,
          h.lastListedAt ?? null,
          h.lastPingAt ?? null,
          h.lastPingStatus !== undefined && h.lastPingStatus !== null ? Number(h.lastPingStatus) : null,
          h.pendingPingFor ?? null,
          h.pendingSince ?? null,
          h.lastError ?? null,
          JSON.stringify(h.extensions || []),
          h.infoCheckedAt ?? null,
          JSON.stringify(cMeta)
        );
      }
    });
    if (hubs.length > 0) {
      this.enableHubFeaturesIfUnset();
    }
  }

  private enableHubFeaturesIfUnset(): void {
    const row = this.db.prepare('SELECT publish_settings_json FROM profile WHERE id = 1').get() as
      | { publish_settings_json?: string }
      | undefined;
    if (!row) return;
    let stored: Record<string, unknown> = {};
    try {
      stored = JSON.parse(String(row.publish_settings_json || '{}'));
    } catch {
      stored = {};
    }
    if (stored.hubFeaturesEnabled !== true) {
      stored.hubFeaturesEnabled = true;
      this.db
        .prepare('UPDATE profile SET publish_settings_json = ? WHERE id = 1')
        .run(JSON.stringify(stored));
    }
  }

  public setWebringHubPingEnabled(url: string, enabled: boolean): WebringHubRecord {
    const normalized = url.trim().replace(/\/+$/, '');
    const res = this.db
      .prepare('UPDATE webring_hubs SET ping_enabled = ? WHERE url = ?')
      .run(enabled ? 1 : 0, normalized) as { changes?: number | bigint };
    if (!Number(res.changes || 0)) {
      throw new Error(`${normalized} isn't in your Webring Hubs.`);
    }
    const row = this.db.prepare('SELECT * FROM webring_hubs WHERE url = ?').get(normalized) as Record<string, unknown>;
    return this.mapWebringHubRow(row);
  }

  public recordWebringHubPingStatus(
    url: string,
    update: {
      lastPingAt: string;
      lastPingStatus: number | null;
      state?: WebringHubRecord['state'];
      listMe?: boolean;
      lastError?: string | null;
      pendingPingFor?: string | null;
      pendingSince?: string | null;
    }
  ): void {
    const sets: string[] = ['last_ping_at = ?', 'last_ping_status = ?'];
    const params: unknown[] = [update.lastPingAt, update.lastPingStatus];
    if (update.state !== undefined) {
      sets.push('state = ?');
      params.push(update.state);
    }
    if (update.listMe !== undefined) {
      sets.push('list_me = ?');
      params.push(update.listMe ? 1 : 0);
    }
    if (update.lastError !== undefined) {
      sets.push('last_error = ?');
      params.push(update.lastError);
    }
    if (update.pendingPingFor !== undefined) {
      sets.push('pending_ping_for = ?');
      params.push(update.pendingPingFor);
    }
    if (update.pendingSince !== undefined) {
      sets.push('pending_since = ?');
      params.push(update.pendingSince);
    }
    params.push(url);
    this.db.prepare(`UPDATE webring_hubs SET ${sets.join(', ')} WHERE url = ?`).run(...params);
  }

  // ---------------------------------------------------------------------------
  // Isolated Zero-Trust Hub Feed Cache (`hub_feed_cache`)

  /**
   * Upserts verified Hub feed items for one Hub and automatically prunes older rows so each Hub
   * keeps at most `maxItemsPerHub` (default 500) newest items. Never touches `network_feed`.
   */
  public upsertHubFeedCacheEntries(
    hubId: string,
    rows: HubFeedCacheRow[],
    maxItemsPerHub = HUB_FEED_CACHE_LIMIT
  ): { upserted: number; pruned: number } {
    const cleanHubId = hubId.trim().replace(/\/+$/, '');
    const cap = Math.max(1, Math.floor(maxItemsPerHub));
    let upserted = 0;
    let pruned = 0;

    this.transaction(() => {
      if (rows.length > 0) {
        const stmt = this.db.prepare(`
          INSERT INTO hub_feed_cache (
            hub_id, item_uri, author_did, author_site_url, published_at, raw_signed_json, verified_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(hub_id, item_uri) DO UPDATE SET
            author_did = excluded.author_did,
            author_site_url = excluded.author_site_url,
            published_at = excluded.published_at,
            raw_signed_json = excluded.raw_signed_json,
            verified_at = excluded.verified_at
        `);
        for (const r of rows) {
          stmt.run(
            cleanHubId,
            r.itemUri,
            r.authorDid,
            normalizeSiteUrl(r.authorSiteUrl),
            r.publishedAt,
            r.rawSignedJson,
            r.verifiedAt
          );
          upserted++;
        }
      }

      const pruneRes = this.db
        .prepare(
          `DELETE FROM hub_feed_cache
           WHERE hub_id = ?
             AND item_uri NOT IN (
               SELECT item_uri FROM hub_feed_cache
               WHERE hub_id = ?
               ORDER BY published_at DESC, item_uri DESC
               LIMIT ?
             )`
        )
        .run(cleanHubId, cleanHubId, cap) as { changes?: number | bigint };
      pruned = Number(pruneRes.changes || 0);
    });

    return { upserted, pruned };
  }

  /**
   * Reads cached verified Hub feed entries for `hubId`, ordered newest first and filtered
   * against the persona's local mute/block moderation list.
   */
  public getHubFeedCache(
    hubId: string,
    options: { before?: string; limit?: number; contentType?: SharedItemType } = {}
  ): HubFeedEntry[] {
    const cleanHubId = hubId.trim().replace(/\/+$/, '');
    const limit = Math.min(Math.max(Math.floor(options.limit || 500), 1), HUB_FEED_CACHE_LIMIT);
    const where = ['hub_id = ?'];
    const params: unknown[] = [cleanHubId];

    if (options.before && options.before.trim()) {
      const beforeTs = options.before.split('|')[0];
      if (beforeTs) {
        where.push('published_at < ?');
        params.push(beforeTs);
      }
    }

    const rows = this.db
      .prepare(
        `SELECT hub_id, item_uri, author_did, author_site_url, published_at, raw_signed_json, verified_at
         FROM hub_feed_cache
         WHERE ${where.join(' AND ')}
         ORDER BY published_at DESC, item_uri DESC
         LIMIT ?`
      )
      .all(...params, limit) as Array<Record<string, unknown>>;

    const moderation = new Map(this.getModeration().map((m) => [m.siteUrl, m.action]));
    const friendsByUrl = new Map(this.getFriends().map((f) => [normalizeSiteUrl(f.siteUrl), f]));

    const entries: HubFeedEntry[] = [];
    for (const r of rows) {
      const authorSiteUrl = normalizeSiteUrl(String(r.author_site_url || ''));
      const mod = moderation.get(authorSiteUrl);
      if (mod === 'block' || mod === 'mute') continue;

      const rawSignedJson = String(r.raw_signed_json || '{}');
      let parsed: Record<string, unknown> = {};
      try {
        const decoded = JSON.parse(rawSignedJson) as unknown;
        if (decoded && typeof decoded === 'object') parsed = decoded as Record<string, unknown>;
      } catch {
        continue;
      }

      const itemObj =
        parsed.item && typeof parsed.item === 'object'
          ? (parsed.item as Record<string, unknown>)
          : parsed;

      const entryType = (typeof itemObj.type === 'string' ? itemObj.type : 'post') as SharedItemType;
      if (options.contentType && entryType !== options.contentType) continue;

      const friend = friendsByUrl.get(authorSiteUrl);
      let fallbackHost = authorSiteUrl;
      try {
        fallbackHost = new URL(authorSiteUrl).hostname;
      } catch {
        // keep siteUrl
      }

      const authorName =
        (typeof parsed.authorName === 'string' && parsed.authorName.trim()) ||
        friend?.displayName ||
        fallbackHost;
      const authorHandle =
        (typeof parsed.authorHandle === 'string' && parsed.authorHandle.trim()) ||
        friend?.handle ||
        fallbackHost;
      const rawAvatar =
        (typeof parsed.authorAvatarUrl === 'string' && parsed.authorAvatarUrl.trim()) ||
        friend?.avatarUrl ||
        '';
      const authorAvatarUrl =
        rawAvatar.startsWith('https://') && isUrlWithinSite(rawAvatar, authorSiteUrl) ? rawAvatar : '';

      const rawMedia = typeof itemObj.mediaUrl === 'string' ? itemObj.mediaUrl.trim() : '';
      const mediaUrl =
        /^https:\/\//i.test(rawMedia)
          ? rawMedia
          : rawMedia.startsWith('media/') && isAllowedMediaReference(rawMedia)
            ? `${authorSiteUrl}/${rawMedia}`
            : '';

      entries.push({
        hubId: String(r.hub_id),
        itemUri: String(r.item_uri),
        itemId: typeof itemObj.id === 'string' ? itemObj.id : String(r.item_uri),
        authorDid: String(r.author_did),
        authorSiteUrl,
        authorName,
        authorHandle,
        authorAvatarUrl,
        entryType,
        title: typeof itemObj.title === 'string' ? itemObj.title : '',
        targetUrl: typeof itemObj.targetUrl === 'string' ? itemObj.targetUrl : String(r.item_uri),
        category: typeof itemObj.category === 'string' ? itemObj.category : 'general',
        commentary: typeof itemObj.commentary === 'string' ? itemObj.commentary : '',
        mediaUrl,
        ...(typeof itemObj.rating === 'number' ? { rating: itemObj.rating } : {}),
        tags: Array.isArray(itemObj.tags)
          ? itemObj.tags.filter((t): t is string => typeof t === 'string').slice(0, 20)
          : [],
        publishedAt: String(r.published_at),
        ...(typeof itemObj.updatedAt === 'string' ? { updatedAt: itemObj.updatedAt } : {}),
        verifiedAt: String(r.verified_at),
        rawSignedJson,
      });
    }
    return entries;
  }

  public countHubFeedCache(hubId: string): number {
    const cleanHubId = hubId.trim().replace(/\/+$/, '');
    const row = this.db
      .prepare('SELECT COUNT(*) AS n FROM hub_feed_cache WHERE hub_id = ?')
      .get(cleanHubId) as { n: number } | undefined;
    return Number(row?.n || 0);
  }

  public clearHubFeedCache(hubId?: string): void {
    if (hubId) {
      this.db.prepare('DELETE FROM hub_feed_cache WHERE hub_id = ?').run(hubId.trim().replace(/\/+$/, ''));
    } else {
      this.db.exec('DELETE FROM hub_feed_cache');
    }
  }

  // ---------------------------------------------------------------------------
  // Guided setup (local only, never exported). Progress itself is read from the real settings;
  // this only remembers whether the wizard was dismissed and the last live-site check.

  public getSetupState(): SetupState {
    const row = this.db
      .prepare("SELECT value FROM local_settings WHERE key = 'setupStateJson'")
      .get() as { value: string } | undefined;
    if (!row?.value) return {};
    try {
      const parsed = JSON.parse(row.value) as SetupState;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  public updateSetupState(changes: Partial<SetupState>): SetupState {
    const next: SetupState = { ...this.getSetupState(), ...changes };
    for (const key of Object.keys(next) as Array<keyof SetupState>) {
      if (next[key] === undefined) delete next[key];
    }
    this.db
      .prepare(
        "INSERT INTO local_settings (key, value) VALUES ('setupStateJson', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      )
      .run(JSON.stringify(next));
    return next;
  }

  /** `updatedAt` of the manifest at the last publish, to tell a live copy that's out of date. */
  public getPublishedManifestUpdatedAt(): string | undefined {
    const row = this.db.prepare("SELECT updated_at FROM published_documents WHERE key = 'manifest'").get() as
      | { updated_at: string }
      | undefined;
    return row?.updated_at || undefined;
  }

  // ---------------------------------------------------------------------------
  // Hosted rings (this persona is the maintainer)

  public getHostedRings(): HostedRing[] {
    const siteUrl = normalizeSiteUrl(this.getProfile().siteUrl);
    const rows = this.db
      .prepare('SELECT * FROM hosted_rings ORDER BY created_at ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => {
      const id = String(r.id);
      const slug = String(r.slug);
      const hubPath = String(r.hub_path);
      const directoryPath = String(r.directory_path || '') || `rings/${slug}/index.html`;
      const members = (
        this.db
          .prepare('SELECT * FROM ring_members WHERE ring_id = ? ORDER BY position ASC, joined_at ASC')
          .all(id) as Array<Record<string, unknown>>
      ).map((m) => ({
        siteUrl: String(m.site_url),
        displayName: String(m.display_name),
        did: String(m.did || ''),
        keyFingerprint: String(m.key_fingerprint || ''),
        position: Number(m.position || 0),
        joinedAt: String(m.joined_at),
        confirmedAt: m.confirmed_at ? String(m.confirmed_at) : undefined,
        lastVerifiedAt: m.last_verified_at ? String(m.last_verified_at) : undefined,
        failCount: Number(m.fail_count || 0),
        hidden: Boolean(m.hidden),
        avatarUrl: String(m.avatar_url || ''),
        tagline: String(m.tagline || ''),
      }));
      const bans = (
        this.db
          .prepare('SELECT * FROM ring_bans WHERE ring_id = ? ORDER BY created_at DESC')
          .all(id) as Array<Record<string, unknown>>
      ).map((b) => ({
        siteUrl: String(b.site_url),
        did: String(b.did || ''),
        keyFingerprint: String(b.key_fingerprint || ''),
        reason: String(b.reason || ''),
        createdAt: String(b.created_at),
      }));
      return {
        id,
        slug,
        name: String(r.name),
        description: String(r.description || ''),
        hubPath,
        hubUrl: `${siteUrl}/${hubPath}`,
        directoryPath,
        directoryUrl: `${siteUrl}/${directoryPath.replace(/index\.html$/, '')}`,
        maintainerIsMember: Boolean(r.maintainer_is_member),
        status: r.status === 'closed' ? 'closed' : 'active',
        tagline: String(r.tagline || ''),
        rules: String(r.rules || ''),
        bannerUrl: String(r.banner_url || ''),
        accent: String(r.accent || ''),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
        members,
        bans,
      };
    });
  }

  public getHostedRing(ringId: string): HostedRing {
    const ring = this.getHostedRings().find((r) => r.id === ringId);
    if (!ring) throw new Error(`Hosted ring "${ringId}" not found.`);
    return ring;
  }

  public createHostedRing(input: {
    name: string;
    description?: string;
    hubPath?: string;
    directoryPath?: string;
  }): HostedRing {
    const base =
      input.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'ring';
    let slug = base;
    for (let n = 2; this.db.prepare('SELECT 1 FROM hosted_rings WHERE slug = ?').get(slug); n++) {
      slug = `${base}-${n}`;
    }
    const directoryPath = input.directoryPath ? this.checkRingPagePath(input.directoryPath) : '';
    const id = `hosted-${crypto.randomBytes(4).toString('hex')}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO hosted_rings (id, slug, name, description, hub_path, directory_path, maintainer_is_member, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, 'active', ?, ?)`
      )
      .run(
        id,
        slug,
        input.name.trim(),
        input.description?.trim() || '',
        input.hubPath || `api/rings/${slug}.json`,
        directoryPath,
        now,
        now
      );
    return this.getHostedRing(id);
  }

  /** A usable ring page path that no other hosted ring already has. */
  private checkRingPagePath(input: string, ringId?: string): string {
    const directoryPath = normalizeRingPagePath(input);
    const taken = this.getHostedRings().find((r) => r.id !== ringId && r.directoryPath === directoryPath);
    if (taken) throw new Error(`"${taken.name}" already uses /${directoryPath.replace(/\/index\.html$/, '')}.`);
    return directoryPath;
  }

  public updateHostedRing(
    ringId: string,
    updates: {
      name?: string;
      description?: string;
      maintainerIsMember?: boolean;
      status?: 'active' | 'closed';
      directoryPath?: string;
      tagline?: string;
      rules?: string;
      bannerUrl?: string;
      accent?: string;
    }
  ): HostedRing {
    const current = this.getHostedRing(ringId);
    const accent = updates.accent?.trim();
    if (accent && !/^#[0-9a-f]{6}$/i.test(accent)) {
      throw new Error('The accent colour must be a hex colour, such as #6366f1.');
    }
    const bannerUrl = updates.bannerUrl?.trim();
    if (bannerUrl && !bannerUrl.startsWith('media/') && !/^https:\/\//i.test(bannerUrl)) {
      throw new Error('The banner must be a Media Library image or an https:// address.');
    }
    assertAllowedMediaReference(bannerUrl, 'banner');
    this.db
      .prepare(
        `UPDATE hosted_rings SET name = ?, description = ?, maintainer_is_member = ?, status = ?,
           directory_path = ?, tagline = ?, rules = ?, banner_url = ?, accent = ? WHERE id = ?`
      )
      .run(
        updates.name?.trim() || current.name,
        updates.description ?? current.description,
        (updates.maintainerIsMember ?? current.maintainerIsMember) ? 1 : 0,
        updates.status ?? current.status,
        updates.directoryPath === undefined ? current.directoryPath : this.checkRingPagePath(updates.directoryPath, ringId),
        (updates.tagline ?? current.tagline).trim().slice(0, 200),
        (updates.rules ?? current.rules).slice(0, 10000),
        bannerUrl ?? current.bannerUrl,
        accent ?? current.accent,
        ringId
      );
    this.touchHostedRing(ringId);
    return this.getHostedRing(ringId);
  }

  /**
   * Turns a pre-redesign ring entry that points at this persona's own site into a ring it hosts,
   * with its page at the old address, so links people already have start working once published.
   */
  public hostLegacyRing(joinedRingId: string): HostedRing {
    const legacy = this.getJoinedRings().find((r) => r.id === joinedRingId);
    if (!legacy || legacy.status !== 'legacy') {
      throw new Error('Only older ring entries can be converted.');
    }
    const siteUrl = normalizeSiteUrl(this.getProfile().siteUrl);
    if (!isUrlWithinSite(legacy.hubUrl, siteUrl)) {
      throw new Error(`${legacy.hubUrl} isn't on your site (${siteUrl}), so it can't be hosted here.`);
    }
    // The old address becomes the ring page, unless it pointed at a JSON file
    const sitePath = new URL(siteUrl).pathname.replace(/\/+$/, '');
    const pagePath = new URL(legacy.hubUrl).pathname.slice(sitePath.length);
    let ring!: HostedRing;
    this.transaction(() => {
      ring = this.createHostedRing({
        name: legacy.name,
        description: legacy.description,
        ...(/\.json$/i.test(pagePath) ? {} : { directoryPath: pagePath }),
      });
      this.deleteWebring(legacy.id);
    });
    return ring;
  }

  /**
   * Deletes a ring this persona hosts, with its members and bans. Only a closed ring that has been
   * published since its last change can go: members' Studios learn a ring ended by syncing its
   * signed "closed" hub file, and hosts often keep old files after they stop being published, so
   * deleting earlier could leave a stale "active" file that members would trust indefinitely.
   */
  public deleteHostedRing(ringId: string): void {
    const ring = this.getHostedRing(ringId);
    if (ring.status !== 'closed') {
      throw new Error(`Close "${ring.name}" and publish before deleting it.`);
    }
    const lastPublishedAt = Date.parse(String(this.readStoredPublishSettings().lastPublishedAt || ''));
    if (!(lastPublishedAt >= Date.parse(ring.updatedAt))) {
      throw new Error(`Publish once after closing "${ring.name}" so members learn it closed, then delete it.`);
    }
    this.transaction(() => {
      this.db.prepare('DELETE FROM ring_members WHERE ring_id = ?').run(ringId);
      this.db.prepare('DELETE FROM ring_bans WHERE ring_id = ?').run(ringId);
      this.db.prepare('DELETE FROM hosted_rings WHERE id = ?').run(ringId);
    });
  }

  private touchHostedRing(ringId: string): void {
    this.db
      .prepare('UPDATE hosted_rings SET updated_at = ? WHERE id = ?')
      .run(new Date().toISOString(), ringId);
  }

  public addRingMember(
    ringId: string,
    input: { siteUrl: string; displayName: string; did: string; keyFingerprint: string; joinedAt?: string }
  ): HostedRing {
    const siteUrl = normalizeSiteUrl(input.siteUrl);
    const next = this.db
      .prepare('SELECT COALESCE(MAX(position), 0) + 1 AS n FROM ring_members WHERE ring_id = ?')
      .get(ringId) as { n: number };
    this.db
      .prepare(
        `INSERT INTO ring_members (ring_id, site_url, display_name, did, key_fingerprint, position, joined_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(ring_id, site_url) DO UPDATE SET display_name = excluded.display_name,
           did = excluded.did, key_fingerprint = excluded.key_fingerprint`
      )
      .run(
        ringId,
        siteUrl,
        input.displayName.slice(0, 120),
        input.did,
        input.keyFingerprint,
        next.n,
        input.joinedAt || new Date().toISOString()
      );
    this.touchHostedRing(ringId);
    return this.getHostedRing(ringId);
  }

  public removeRingMember(ringId: string, siteUrl: string): HostedRing {
    this.db
      .prepare('DELETE FROM ring_members WHERE ring_id = ? AND site_url = ?')
      .run(ringId, normalizeSiteUrl(siteUrl));
    this.touchHostedRing(ringId);
    return this.getHostedRing(ringId);
  }

  public banRingMember(
    ringId: string,
    input: { siteUrl: string; did?: string; keyFingerprint?: string; reason?: string }
  ): HostedRing {
    const siteUrl = normalizeSiteUrl(input.siteUrl);
    const member = this.getHostedRing(ringId).members.find((m) => m.siteUrl === siteUrl);
    this.db
      .prepare(
        `INSERT OR REPLACE INTO ring_bans (ring_id, site_url, did, key_fingerprint, reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        ringId,
        siteUrl,
        input.did || member?.did || '',
        input.keyFingerprint || member?.keyFingerprint || '',
        input.reason || '',
        new Date().toISOString()
      );
    return this.removeRingMember(ringId, siteUrl);
  }

  public unbanRingMember(ringId: string, siteUrl: string): HostedRing {
    this.db
      .prepare('DELETE FROM ring_bans WHERE ring_id = ? AND site_url = ?')
      .run(ringId, normalizeSiteUrl(siteUrl));
    return this.getHostedRing(ringId);
  }

  /** A ban matches by site URL, DID or key, so moving to a new domain doesn't get around it. */
  public findRingBan(
    ringId: string,
    applicant: { siteUrl: string; did?: string; keyFingerprint?: string }
  ): HostedRingBan | undefined {
    const siteUrl = normalizeSiteUrl(applicant.siteUrl);
    return this.getHostedRing(ringId).bans.find(
      (b) =>
        b.siteUrl === siteUrl ||
        (Boolean(applicant.did) && b.did === applicant.did) ||
        (Boolean(applicant.keyFingerprint) && b.keyFingerprint === applicant.keyFingerprint)
    );
  }

  public setRingMemberHidden(ringId: string, siteUrl: string, hidden: boolean): HostedRing {
    this.db
      .prepare('UPDATE ring_members SET hidden = ? WHERE ring_id = ? AND site_url = ?')
      .run(hidden ? 1 : 0, ringId, normalizeSiteUrl(siteUrl));
    this.touchHostedRing(ringId);
    return this.getHostedRing(ringId);
  }

  public moveRingMember(ringId: string, siteUrl: string, direction: 'up' | 'down'): HostedRing {
    const members = this.getHostedRing(ringId).members;
    const idx = members.findIndex((m) => m.siteUrl === normalizeSiteUrl(siteUrl));
    const swapWith = direction === 'up' ? idx - 1 : idx + 1;
    if (idx === -1 || swapWith < 0 || swapWith >= members.length) {
      return this.getHostedRing(ringId);
    }
    const reordered = [...members];
    [reordered[idx], reordered[swapWith]] = [reordered[swapWith], reordered[idx]];
    this.transaction(() => {
      reordered.forEach((m, i) => {
        this.db
          .prepare('UPDATE ring_members SET position = ? WHERE ring_id = ? AND site_url = ?')
          .run(i + 1, ringId, m.siteUrl);
      });
    });
    this.touchHostedRing(ringId);
    return this.getHostedRing(ringId);
  }

  /** Records the outcome of a verified check of a member's own site. */
  public recordRingMemberCheck(
    ringId: string,
    siteUrl: string,
    result:
      | { ok: true; listsRing: boolean; displayName?: string; avatarUrl?: string; tagline?: string }
      | { ok: false }
  ): void {
    const normalized = normalizeSiteUrl(siteUrl);
    const now = new Date().toISOString();
    if (!result.ok) {
      this.db
        .prepare('UPDATE ring_members SET fail_count = fail_count + 1 WHERE ring_id = ? AND site_url = ?')
        .run(ringId, normalized);
      return;
    }
    this.db
      .prepare(
        `UPDATE ring_members SET fail_count = 0, last_verified_at = ?,
           confirmed_at = CASE WHEN ? THEN COALESCE(confirmed_at, ?) ELSE confirmed_at END,
           display_name = COALESCE(?, display_name),
           avatar_url = COALESCE(?, avatar_url), tagline = COALESCE(?, tagline)
         WHERE ring_id = ? AND site_url = ?`
      )
      .run(
        now,
        result.listsRing ? 1 : 0,
        now,
        result.displayName?.slice(0, 120) ?? null,
        result.avatarUrl?.slice(0, 2000) ?? null,
        result.tagline?.slice(0, 200) ?? null,
        ringId,
        normalized
      );
  }

  /**
   * Members as published in the hub: the maintainer first (when they're a member), then everyone
   * else in order. Hidden members stay listed but are skipped by navigation.
   */
  public hubMembersFor(ring: HostedRing): WebringHubDocument['members'] {
    if (ring.status === 'closed') return [];
    const profile = this.getProfile();
    const maintainer = ring.maintainerIsMember
      ? [
          {
            siteUrl: normalizeSiteUrl(profile.siteUrl),
            displayName: profile.displayName,
            did: siteUrlToDidWeb(profile.siteUrl),
            joinedAt: ring.createdAt,
            ...optionalText({
              avatarUrl: absoluteOnSite(profile.avatarUrl, normalizeSiteUrl(profile.siteUrl)),
              tagline: profile.tagline,
            }),
          },
        ]
      : [];
    return [
      ...maintainer,
      ...ring.members
        .filter((m) => m.siteUrl !== normalizeSiteUrl(profile.siteUrl))
        .map((m) => ({
          siteUrl: m.siteUrl,
          displayName: m.displayName,
          did: m.did || undefined,
          joinedAt: m.joinedAt,
          ...(m.hidden ? { inRotation: false } : {}),
          ...optionalText({ avatarUrl: m.avatarUrl, tagline: m.tagline }),
        })),
    ];
  }

  /**
   * Signed hub documents for every hosted ring. Closed rings are still published (with no
   * members) so members learn the ring closed, even on hosts where old files never get deleted.
   */
  public buildSignedHubDocuments(): Array<{ ring: HostedRing; doc: WebringHubDocument }> {
    const profile = this.getProfile();
    const siteUrl = normalizeSiteUrl(profile.siteUrl);
    const did = siteUrlToDidWeb(siteUrl);
    const rings = this.getHostedRings();
    if (rings.length === 0) return [];
    const { privateKeyPem } = this.getKeys();
    return rings.map((ring) => {
      const unsigned: WebringHubDocument = {
        schemaVersion: WEBRING_SCHEMA_VERSION,
        name: ring.name,
        description: ring.description,
        hubUrl: ring.hubUrl,
        maintainerUrl: siteUrl,
        maintainerDid: did,
        status: ring.status,
        directoryUrl: ring.directoryUrl,
        ...optionalText({
          tagline: ring.tagline,
          rules: ring.rules,
          bannerUrl: absoluteOnSite(ring.bannerUrl, siteUrl),
          accent: ring.accent,
        }),
        updatedAt: ring.updatedAt,
        members: this.hubMembersFor(ring),
      };
      return { ring, doc: signDocument(unsigned, did, privateKeyPem) };
    });
  }

  public getEndorsements(): EndorsementItem[] {
    const rows = this.db
      .prepare('SELECT * FROM endorsements ORDER BY created_at DESC')
      .all() as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      targetCanonicalUrl: String(r.target_canonical_url),
      authorSiteUrl: String(r.author_site_url),
      authorName: String(r.author_name),
      authorAvatarUrl: String(r.author_avatar_url || ''),
      type: (r.type as SharedItemType) || 'like',
      commentary: String(r.commentary || ''),
      sourceItemUrl: String(r.source_item_url),
      createdAt: String(r.created_at),
      verifiedSignature: Boolean(r.verified_signature),
    }));
  }

  public upsertEndorsement(input: Omit<EndorsementItem, 'id'>): void {
    // Rows are scoped per author, so another site can't take over this one. An unverified copy
    // never replaces a verified row.
    this.db
      .prepare(
        `INSERT INTO endorsements (
          id, target_canonical_url, author_site_url, author_name, author_avatar_url,
          type, commentary, source_item_url, created_at, verified_signature
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(author_site_url, source_item_url) DO UPDATE SET
          target_canonical_url = excluded.target_canonical_url,
          author_name = excluded.author_name,
          author_avatar_url = excluded.author_avatar_url,
          type = excluded.type,
          commentary = excluded.commentary,
          created_at = excluded.created_at,
          verified_signature = excluded.verified_signature
        WHERE excluded.verified_signature = 1 OR endorsements.verified_signature = 0`
      )
      .run(
        endorsementRowId(input.authorSiteUrl, input.sourceItemUrl),
        input.targetCanonicalUrl,
        input.authorSiteUrl,
        input.authorName,
        input.authorAvatarUrl || '',
        input.type,
        input.commentary || '',
        input.sourceItemUrl,
        input.createdAt,
        input.verifiedSignature ? 1 : 0
      );
  }

  /**
   * Resolves multi-level comment replies from `network_feed` into `endorsements` so threads
   * rooted at our own site's posts/items include replies-to-comments (e.g. Friend C replying to
   * Friend A's comment on our post), regardless of the order friends were crawled.
   */
  public resolveThreadEndorsements(maxDepth = 6): number {
    const mySiteUrl = normalizeSiteUrl(this.getProfile().siteUrl);
    if (!mySiteUrl) return 0;

    const existingComments = this.db
      .prepare("SELECT author_site_url, source_item_url FROM endorsements WHERE type = 'comment'")
      .all() as Array<{ author_site_url: string; source_item_url: string }>;

    const knownThreadUrls = new Set<string>();
    const existingKeys = new Set<string>();
    for (const row of existingComments) {
      if (row.source_item_url) knownThreadUrls.add(String(row.source_item_url));
      existingKeys.add(`${row.author_site_url}\0${row.source_item_url}`);
    }

    const feedComments = this.db
      .prepare(
        `SELECT friend_site_url, friend_name, friend_avatar_url, canonical_url, target_url,
                commentary, created_at, verified_signature
         FROM network_feed
         WHERE entry_type = 'comment' AND target_url != ''`
      )
      .all() as Array<{
      friend_site_url: string;
      friend_name: string;
      friend_avatar_url: string;
      canonical_url: string;
      target_url: string;
      commentary: string;
      created_at: string;
      verified_signature: number;
    }>;

    let added = 0;
    for (let depth = 0; depth < maxDepth; depth++) {
      let roundAdded = 0;
      for (const row of feedComments) {
        const targetUrl = String(row.target_url || '');
        const sourceUrl = String(row.canonical_url || '');
        const authorSiteUrl = String(row.friend_site_url || '');
        if (!targetUrl || !sourceUrl || targetUrl === sourceUrl) continue;
        if (!isUrlWithinSite(targetUrl, mySiteUrl) && !knownThreadUrls.has(targetUrl)) continue;

        const key = `${authorSiteUrl}\0${sourceUrl}`;
        if (!existingKeys.has(key)) {
          this.upsertEndorsement({
            targetCanonicalUrl: targetUrl,
            authorSiteUrl,
            authorName: String(row.friend_name || ''),
            authorAvatarUrl: String(row.friend_avatar_url || ''),
            type: 'comment',
            commentary: String(row.commentary || ''),
            sourceItemUrl: sourceUrl,
            createdAt: String(row.created_at || ''),
            verifiedSignature: Boolean(row.verified_signature),
          });
          existingKeys.add(key);
          added++;
          roundAdded++;
        }
        if (!knownThreadUrls.has(sourceUrl)) {
          knownThreadUrls.add(sourceUrl);
          roundAdded++;
        }
      }
      if (roundAdded === 0) break;
    }
    return added;
  }

  /** The main feed: posts, endorsements and album cards. An album's photos are in getFeedAlbumPhotos. */
  /** Local-only list of Neighborhood Feed canonicalUrls marked as Viewed by the user. */
  public getViewedFeedUrls(): string[] {
    const rows = this.db
      .prepare('SELECT canonical_url FROM feed_viewed_items ORDER BY viewed_at DESC')
      .all() as Array<{ canonical_url: string }>;
    return rows.map((r) => String(r.canonical_url));
  }

  /** Marks or unmarks a Neighborhood Feed item (post, comment, album, etc.) as viewed in SQLite. */
  public setFeedItemViewed(canonicalUrl: string, viewed: boolean): { canonicalUrl: string; viewed: boolean } {
    const key = String(canonicalUrl || '').trim();
    if (!key) return { canonicalUrl: '', viewed: false };
    if (viewed) {
      this.db
        .prepare(
          `INSERT INTO feed_viewed_items (canonical_url, viewed_at)
           VALUES (?, ?)
           ON CONFLICT(canonical_url) DO UPDATE SET viewed_at = excluded.viewed_at`
        )
        .run(key, new Date().toISOString());
      return { canonicalUrl: key, viewed: true };
    }
    this.db.prepare('DELETE FROM feed_viewed_items WHERE canonical_url = ?').run(key);
    return { canonicalUrl: key, viewed: false };
  }

  public getNetworkFeed(): NetworkFeedEntry[] {
    const rows = this.db
      .prepare("SELECT * FROM network_feed WHERE entry_type != 'photo' ORDER BY created_at DESC LIMIT 200")
      .all() as Array<Record<string, unknown>>;
    return rows.map(mapNetworkFeedRow);
  }

  /** A friend album's photos, in album order. */
  public getFeedAlbumPhotos(albumUrl: string): NetworkFeedEntry[] {
    const rows = this.db
      .prepare("SELECT * FROM network_feed WHERE album_url = ? AND entry_type = 'photo' ORDER BY created_at ASC")
      .all(albumUrl) as Array<Record<string, unknown>>;
    return rows.map(mapNetworkFeedRow);
  }

  /**
   * What sync needs to count an album's new photos: the stored album card's newCount (null if
   * there's no card yet) and the canonical URLs of the photos already stored for it.
   */
  public getFeedAlbumSyncState(albumUrl: string): { newCount: number | null; photoUrls: Set<string> } {
    const card = this.db
      .prepare("SELECT new_count FROM network_feed WHERE canonical_url = ? AND entry_type = 'album'")
      .get(albumUrl) as { new_count: number } | undefined;
    const photos = this.db
      .prepare("SELECT canonical_url FROM network_feed WHERE album_url = ? AND entry_type = 'photo'")
      .all(albumUrl) as Array<{ canonical_url: string }>;
    return { newCount: card ? Number(card.new_count) : null, photoUrls: new Set(photos.map((p) => p.canonical_url)) };
  }

  /** The user opened the album: its card no longer shows new photos. */
  public markFeedAlbumSeen(albumUrl: string): void {
    this.db.prepare("UPDATE network_feed SET new_count = 0 WHERE canonical_url = ? AND entry_type = 'album'").run(albumUrl);
  }

  // ---------------------------------------------------------------------------
  // Saved posts (private: never exported or published)

  /** Saves a copy of a feed entry; saving it again keeps the existing copy and note. */
  public saveFeedEntry(canonicalUrl: string, note = ''): SavedPost {
    const existing = this.getSavedPosts().find((s) => s.canonicalUrl === canonicalUrl);
    if (existing) return existing;
    const entry = this.db.prepare('SELECT * FROM network_feed WHERE canonical_url = ?').get(canonicalUrl) as
      | Record<string, unknown>
      | undefined;
    if (!entry) throw new Error('That post is no longer in your feed.');
    const id = `saved-${crypto.randomBytes(4).toString('hex')}`;
    this.db
      .prepare(
        `INSERT INTO saved_posts (id, canonical_url, friend_site_url, friend_name, friend_avatar_url, entry_type, title,
          commentary, target_url, media_url, tags_json, note, created_at, saved_at, verified_signature)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        canonicalUrl,
        String(entry.friend_site_url),
        String(entry.friend_name || ''),
        String(entry.friend_avatar_url || ''),
        String(entry.entry_type),
        String(entry.title || ''),
        String(entry.commentary || ''),
        String(entry.target_url || ''),
        String(entry.media_url || ''),
        String(entry.tags_json || '[]'),
        note.slice(0, 2000),
        String(entry.created_at),
        new Date().toISOString(),
        entry.verified_signature ? 1 : 0
      );
    return this.getSavedPosts().find((s) => s.id === id)!;
  }

  public getSavedPosts(): SavedPost[] {
    const rows = this.db.prepare('SELECT * FROM saved_posts ORDER BY saved_at DESC').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      canonicalUrl: String(r.canonical_url),
      friendSiteUrl: String(r.friend_site_url),
      friendName: String(r.friend_name || ''),
      friendAvatarUrl: String(r.friend_avatar_url || ''),
      entryType: r.entry_type as SavedPost['entryType'],
      title: String(r.title || ''),
      commentary: String(r.commentary || ''),
      targetUrl: String(r.target_url || ''),
      mediaUrl: String(r.media_url || ''),
      localMediaUrl: String(r.local_media_url || ''),
      tags: JSON.parse(String(r.tags_json || '[]')),
      note: String(r.note || ''),
      createdAt: String(r.created_at),
      savedAt: String(r.saved_at),
      verifiedSignature: Boolean(r.verified_signature),
    }));
  }

  public setSavedLocalMedia(savedId: string, localMediaUrl: string): void {
    this.db.prepare('UPDATE saved_posts SET local_media_url = ? WHERE id = ?').run(localMediaUrl, savedId);
  }

  public updateSavedNote(savedId: string, note: string): void {
    this.db.prepare('UPDATE saved_posts SET note = ? WHERE id = ?').run(String(note || '').slice(0, 2000), savedId);
  }

  public deleteSavedPost(savedId: string): void {
    this.db.prepare('DELETE FROM saved_posts WHERE id = ?').run(savedId);
  }

  /** Library files saved posts use; kept by clean-up but never published. */
  public getSavedMediaReferences(): Set<string> {
    const rows = this.db.prepare("SELECT local_media_url AS u FROM saved_posts WHERE local_media_url LIKE 'media/%'").all() as Array<{ u: string }>;
    return new Set(rows.map((r) => r.u));
  }

  /**
   * The feed as the user has curated it: muted and blocked sites removed. Unverified entries
   * stay (they're badged in the UI) but are counted so the user can see how many there are.
   */
  public getCuratedNetworkFeed(): CuratedView<NetworkFeedEntry> {
    const moderation = new Map(this.getModeration().map((m) => [canonicalBlockSiteKey(m.siteUrl), m.action]));
    const excluded: CuratedExclusions = { muted: 0, blocked: 0, unverified: 0 };
    const entries = this.getNetworkFeed().filter((entry) => {
      const action = moderation.get(canonicalBlockSiteKey(entry.friendSiteUrl));
      if (action === 'block') {
        excluded.blocked++;
        return false;
      }
      if (action === 'mute') {
        excluded.muted++;
        return false;
      }
      if (!entry.verifiedSignature) excluded.unverified++;
      return true;
    });
    return { entries, excluded };
  }

  /**
   * Endorsements with blocked sites removed. With `forExport`, unverified endorsements are
   * also dropped so the published site only carries signatures we could check. Muting is a
   * local-reading preference and doesn't affect what's published.
   */
  public getCuratedEndorsements(options: { forExport?: boolean } = {}): CuratedView<EndorsementItem> {
    const moderation = new Map(this.getModeration().map((m) => [m.siteUrl, m.action]));
    const excluded: CuratedExclusions = { muted: 0, blocked: 0, unverified: 0 };
    const entries = this.getEndorsements().filter((e) => {
      const action = moderation.get(normalizeSiteUrl(e.authorSiteUrl));
      if (action === 'block') {
        excluded.blocked++;
        return false;
      }
      if (action === 'mute' && !options.forExport) {
        excluded.muted++;
        return false;
      }
      if (options.forExport && !e.verifiedSignature) {
        excluded.unverified++;
        return false;
      }
      return true;
    });
    return { entries, excluded };
  }

  /**
   * Records a successful static-site generation without bumping the profile's `updated_at`
   * (which would make the profile look "changed since publish").
   */
  private getPublishedDocumentStamps(): Map<string, { contentHash: string; updatedAt: string }> {
    const rows = this.db.prepare('SELECT key, content_hash, updated_at FROM published_documents').all() as Array<{
      key: string;
      content_hash: string;
      updated_at: string;
    }>;
    return new Map(rows.map((r) => [r.key, { contentHash: r.content_hash, updatedAt: r.updated_at }]));
  }

  /** Remembers what each published document contained and when it changed (see `buildSignedSiteBundle`). */
  public recordPublishedDocuments(bundle: CompleteSiteBundle): void {
    const docs: Array<[string, Record<string, unknown> & { updatedAt: string }]> = [
      ['manifest', bundle.manifest],
      ['profile', bundle.profile],
      ['albums', bundle.albums],
      ['items', bundle.items],
      ['connections', bundle.connections],
    ];
    const upsert = this.db.prepare(
      `INSERT INTO published_documents (key, content_hash, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET content_hash = excluded.content_hash, updated_at = excluded.updated_at`
    );
    this.transaction(() => {
      for (const [key, doc] of docs) upsert.run(key, publishedContentHash(doc), doc.updatedAt);
    });
  }

  public recordPublished(publishedAt: string, counts: PublishedCounts, fingerprint?: string): void {
    const row = this.db.prepare('SELECT publish_settings_json FROM profile WHERE id = 1').get() as {
      publish_settings_json: string;
    };
    const stored = JSON.parse(String(row.publish_settings_json || '{}'));
    this.db
      .prepare('UPDATE profile SET publish_settings_json = ? WHERE id = 1')
      .run(
        JSON.stringify({
          ...stored,
          lastPublishedAt: publishedAt,
          lastPublishedCounts: counts,
          ...(fingerprint ? { lastPublishedFingerprint: fingerprint } : {}),
        })
      );
  }

  /**
   * How many of the user's own items, photos, albums and profile edits are newer than the last publish.
   */
  public countChangesSince(sinceIso: string | undefined): number {
    if (!sinceIso) return 0;
    const count = (sql: string, params = 1) =>
      (this.db.prepare(sql).get(...Array(params).fill(sinceIso)) as { n: number }).n;
    return (
      count('SELECT COUNT(*) AS n FROM items WHERE created_at > ? OR updated_at > ?', 2) +
      count('SELECT COUNT(*) AS n FROM photos WHERE created_at > ?') +
      count('SELECT COUNT(*) AS n FROM albums WHERE updated_at > ?') +
      count('SELECT COUNT(*) AS n FROM profile WHERE updated_at > ?') +
      count('SELECT COUNT(*) AS n FROM hosted_rings WHERE updated_at > ?')
    );
  }

  public upsertNetworkFeedEntry(entry: Omit<NetworkFeedEntry, 'id'>): void {
    // Rows are scoped per friend: two friends publishing the same URL get a row each. An
    // unverified copy never replaces a verified row.
    const id = feedRowId(entry.friendSiteUrl, entry.canonicalUrl);
    this.db
      .prepare(
        `INSERT INTO network_feed (
          id, friend_site_url, friend_name, friend_avatar_url, friend_did,
          entry_type, title, canonical_url, target_url, commentary,
          media_url, tags_json, created_at, verified_signature,
          album_url, photo_count, new_count, peek_json, audience
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(friend_site_url, canonical_url) DO UPDATE SET
          friend_name = excluded.friend_name,
          friend_avatar_url = excluded.friend_avatar_url,
          friend_did = excluded.friend_did,
          entry_type = excluded.entry_type,
          title = excluded.title,
          target_url = excluded.target_url,
          commentary = excluded.commentary,
          media_url = excluded.media_url,
          tags_json = excluded.tags_json,
          created_at = excluded.created_at,
          verified_signature = excluded.verified_signature,
          album_url = excluded.album_url,
          photo_count = excluded.photo_count,
          new_count = excluded.new_count,
          peek_json = excluded.peek_json,
          audience = excluded.audience
        WHERE excluded.verified_signature = 1 OR network_feed.verified_signature = 0`
      )
      .run(
        id,
        entry.friendSiteUrl,
        entry.friendName,
        entry.friendAvatarUrl,
        entry.friendDid,
        entry.entryType,
        entry.title,
        entry.canonicalUrl,
        entry.targetUrl,
        entry.commentary,
        entry.mediaUrl,
        JSON.stringify(entry.tags || []),
        entry.createdAt,
        entry.verifiedSignature ? 1 : 0,
        entry.albumUrl || '',
        entry.photoCount || 0,
        entry.newCount || 0,
        JSON.stringify(entry.peekUrls || []),
        entry.audience === 'friends' ? 'friends' : 'public'
      );
  }

  /**
   * The signed site. Studio uses it with all items; with `publish`, items.json holds only the
   * recent window and older items go to signed monthly archives (`bundle.archives`).
   */
  public buildSignedSiteBundle(options: { publish?: boolean } = {}): CompleteSiteBundle {
    const rawProfile = this.getProfile();
    const publishSettings = rawProfile.publishSettings;
    const { publicKeyPem, privateKeyPem } = this.getKeys();
    const siteUrl = normalizeSiteUrl(rawProfile.siteUrl);
    const did = siteUrlToDidWeb(siteUrl);
    const now = new Date().toISOString();
    // Each document keeps the time its content last changed, and is signed with it, so republishing
    // leaves unchanged files byte-identical: hosts keep their ETags and friends skip them
    const stamps = this.getPublishedDocumentStamps();
    const signStable = <T extends Record<string, unknown> & { updatedAt: string }>(key: string, unsigned: T) => {
      const previous = stamps.get(key);
      const updatedAt = previous?.contentHash === publishedContentHash(unsigned) ? previous.updatedAt : now;
      return signDocument({ ...unsigned, updatedAt }, did, privateKeyPem, updatedAt);
    };

    const keyRotations = this.getKeyRotations();
    const recoveryPolicy = this.getSocialRecoveryPolicy() ?? undefined;
    const x25519KeyAgreement = deriveX25519KeyPairFromEd25519(privateKeyPem);
    const didDocument = buildDidDocument(
      siteUrl,
      publicKeyPem,
      rawProfile.atprotoHandle || rawProfile.handle,
      publishSettings?.atprotoPdsUrl,
      keyRotations,
      recoveryPolicy,
      {
        publicKeyPem: x25519KeyAgreement.publicKeyPem,
        publicKeyBase64Url: x25519KeyAgreement.publicKeyBase64Url,
      }
    );

    const fallbackBase = (publishSettings?.fallbackRelayUrl || '').trim().replace(/\/+$/, '');
    const fallbackHandle = (publishSettings?.fallbackRelayHandle || '').trim().toLowerCase().replace(/^~+/, '');
    const configuredMirrors =
      fallbackBase && fallbackHandle ? [normalizeSiteUrl(`${fallbackBase}/${fallbackHandle}`)].filter((u) => u !== siteUrl) : [];
    if (configuredMirrors.length) {
      const existingAka = Array.isArray(didDocument.alsoKnownAs) ? didDocument.alsoKnownAs : [];
      didDocument.alsoKnownAs = Array.from(new Set([...existingAka, ...configuredMirrors]));
    }

    const profileUnsigned: ProfileDocument = {
      schemaVersion: WEBRING_SCHEMA_VERSION,
      did,
      siteUrl,
      handle: rawProfile.handle,
      displayName: rawProfile.displayName,
      tagline: rawProfile.tagline,
      bio: rawProfile.bio,
      location: rawProfile.location,
      avatarUrl: rawProfile.avatarUrl,
      bannerUrl: rawProfile.bannerUrl,
      mobileBannerUrl: rawProfile.mobileBannerUrl || '',
      interests: rawProfile.interests,
      ...(rawProfile.now ? { now: rawProfile.now } : {}),
      customLinks: rawProfile.customLinks,
      theme: rawProfile.theme,
      ...(rawProfile.appearance && Object.keys(rawProfile.appearance).length ? { appearance: rawProfile.appearance } : {}),
      ...(rawProfile.layout ? { layout: rawProfile.layout } : {}),
      atprotoHandle: rawProfile.atprotoHandle,
      ...(rawProfile.isAgent ? { isAgent: true } : {}),
      ...(configuredMirrors.length ? { mirrorUrls: configuredMirrors } : {}),
      ...(rawProfile.commentConfig ? { commentConfig: rawProfile.commentConfig } : {}),
      ...(rawProfile.analyticsAddon ? { analyticsAddon: rawProfile.analyticsAddon } : {}),
      ...(rawProfile.adsAddon ? { adsAddon: rawProfile.adsAddon } : {}),
      updatedAt: now,
    };
    const profile = signStable('profile', profileUnsigned);

    const albumList = this.getAlbums();
    const albumsUnsigned: AlbumsDocument = {
      schemaVersion: WEBRING_SCHEMA_VERSION,
      siteUrl,
      did,
      updatedAt: now,
      albums: albumList,
    };
    const albums = signStable('albums', albumsUnsigned);

    const allItems = this.getItems();
    // Strictly keep Friends-Only items out of public items.json, public HTML, and public archives.
    const rawItems = allItems.filter((item) => item.audience !== 'friends');
    const friendsOnlyItems = allItems.filter((item) => item.audience === 'friends');
    const exportedItems: SharedItem[] = publishSettings?.redactItemSourceAuthors
      ? rawItems.map((item) => ({
          ...item,
          targetAuthorUrl: undefined,
          targetAuthorName: undefined,
          viaUrl: undefined,
        }))
      : rawItems;

    const blockedSiteKeys = new Set(
      this.getModeration()
        .filter((m) => m.action === 'block')
        .map((m) => canonicalBlockSiteKey(m.siteUrl))
    );
    const allFriends = this.getFriends();

    // Build encrypted Friends-Only static envelope when private posts exist and non-blocked mutual friends have pinned X25519 keys
    let friendsFeedEnvelope: FriendsFeedEnvelope | undefined;
    if (friendsOnlyItems.length > 0) {
      const recipientX25519Keys = allFriends
        .filter(
          (f) =>
            f.connectionState === 'friend' &&
            f.x25519PublicKey &&
            !blockedSiteKeys.has(canonicalBlockSiteKey(f.siteUrl))
        )
        .map((f) => f.x25519PublicKey!);
      if (recipientX25519Keys.length > 0) {
        friendsFeedEnvelope = encryptFriendsFeed({
          did,
          siteUrl,
          ed25519PrivateKeyPem: privateKeyPem,
          recipientX25519Keys,
          payload: { items: friendsOnlyItems },
        });
      }
    }

    const { recent, archived } = options.publish
      ? splitItemsForPublishing(exportedItems, Date.now())
      : { recent: exportedItems, archived: [] as SharedItem[] };
    const archives: Array<{ path: string; doc: ItemsDocument }> = [];
    const byMonth = new Map<string, SharedItem[]>();
    for (const item of archived) {
      const month = item.createdAt.slice(0, 7);
      byMonth.set(month, [...(byMonth.get(month) || []), item]);
    }
    for (const [month, monthItems] of [...byMonth.entries()].sort((a, b) => b[0].localeCompare(a[0]))) {
      // Signed at the month's last change, so an unchanged month is byte-identical every publish
      const lastChange = monthItems.map((i) => i.updatedAt || i.createdAt).sort().pop()!;
      const doc: ItemsDocument = { schemaVersion: WEBRING_SCHEMA_VERSION, siteUrl, did, updatedAt: lastChange, items: monthItems };
      archives.push({ path: `api/archive/items-${month}.json`, doc: signDocument(doc, did, privateKeyPem, lastChange) });
    }

    const itemsUnsigned: ItemsDocument = {
      schemaVersion: WEBRING_SCHEMA_VERSION,
      siteUrl,
      did,
      updatedAt: now,
      items: recent,
      ...(archives.length
        ? {
            archive: {
              since: recent.length ? recent[recent.length - 1].createdAt : archived[0].createdAt,
              months: archives.map(({ path: archivePath, doc }) => ({
                month: archivePath.slice(-12, -5),
                url: `/${archivePath}`,
                count: doc.items.length,
                sha256: documentFingerprint(doc),
              })),
            },
          }
        : {}),
    };
    const items = signStable('items', itemsUnsigned);

    const exportedFriends: FriendConnection[] = publishSettings?.publishFriendsList
      ? allFriends
          .filter((f) => f.visibility === 'public' && !blockedSiteKeys.has(canonicalBlockSiteKey(f.siteUrl)))
          .map((f) => ({
            id: f.id,
            siteUrl: f.siteUrl,
            did: f.did,
            displayName: f.displayName,
            handle: f.handle,
            avatarUrl: f.avatarUrl,
            bio: f.bio,
            relationship: publishSettings?.stripRelationshipTags !== false ? [] : f.relationship,
            visibility: f.visibility,
            ...(f.isAgent ? { isAgent: true } : {}),
            addedAt: f.addedAt,
          }))
      : [];

    const webringList = this.getWebrings();
    const includeComments = Boolean(publishSettings?.publishComments || publishSettings?.publishEndorsements);
    const includeOtherEndorsements = Boolean(publishSettings?.publishEndorsements);
    const exportedEndorsements: EndorsementItem[] =
      includeComments || includeOtherEndorsements
        ? this.getCuratedEndorsements({ forExport: true }).entries.filter((e) =>
            e.type === 'comment' ? includeComments : includeOtherEndorsements
          )
        : [];

    const connectionsUnsigned: ConnectionsDocument = {
      schemaVersion: WEBRING_SCHEMA_VERSION,
      siteUrl,
      did,
      updatedAt: now,
      friends: exportedFriends,
      webrings: webringList,
      endorsements: exportedEndorsements,
    };
    const connections = signStable('connections', connectionsUnsigned);

    const totalPhotos = albumList.reduce((acc, a) => acc + a.photos.length, 0);
    const manifestUnsigned: WebringManifest = {
      schemaVersion: WEBRING_SCHEMA_VERSION,
      siteUrl,
      did,
      updatedAt: now,
      endpoints: {
        did: '/.well-known/did.json',
        profile: '/api/profile.json',
        albums: '/api/albums.json',
        items: '/api/items.json',
        connections: '/api/connections.json',
        ...(friendsFeedEnvelope ? { friendsFeed: '/api/friends-feed.enc.json' } : {}),
      },
      stats: {
        albumCount: albumList.length,
        photoCount: totalPhotos,
        itemCount: exportedItems.length,
        friendCount: exportedFriends.length,
        webringCount: webringList.length,
      },
      documents: {
        did: { sha256: documentFingerprint(didDocument) },
        profile: { sha256: documentFingerprint(profile) },
        albums: { sha256: documentFingerprint(albums) },
        items: { sha256: documentFingerprint(items) },
        connections: { sha256: documentFingerprint(connections) },
        ...(friendsFeedEnvelope
          ? { friendsFeed: { sha256: documentFingerprint(friendsFeedEnvelope as unknown as Record<string, unknown>) } }
          : {}),
      },
      ...(keyRotations.length > 0 ? { keyRotations } : {}),
    };
    const manifest = signStable('manifest', manifestUnsigned);

    return {
      didDocument,
      manifest,
      profile,
      albums,
      items,
      connections,
      ...(options.publish ? { archives } : {}),
      ...(friendsFeedEnvelope ? { friendsFeed: friendsFeedEnvelope as unknown as Record<string, unknown> } : {}),
    };
  }

  public getDatabaseDiagnostics(): {
    sqliteVersion: string;
    schemaVersion: number;
    fileSizeBytes: number;
    walSizeBytes: number;
    shmSizeBytes: number;
    totalSizeBytes: number;
    pageSize: number;
    pageCount: number;
    freelistCount: number;
  } {
    const versionRow = this.db.prepare('SELECT sqlite_version() AS v').get() as { v?: string } | undefined;
    const userVerRow = this.db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined;
    const pageSizeRow = this.db.prepare('PRAGMA page_size').get() as { page_size?: number } | undefined;
    const pageCountRow = this.db.prepare('PRAGMA page_count').get() as { page_count?: number } | undefined;
    const freelistRow = this.db.prepare('PRAGMA freelist_count').get() as { freelist_count?: number } | undefined;

    const safeSize = (p: string) => {
      try {
        return fs.existsSync(p) ? fs.statSync(p).size : 0;
      } catch {
        return 0;
      }
    };
    const fileSizeBytes = safeSize(this.dbPath);
    const walSizeBytes = safeSize(`${this.dbPath}-wal`);
    const shmSizeBytes = safeSize(`${this.dbPath}-shm`);
    return {
      sqliteVersion: String(versionRow?.v || 'unknown'),
      schemaVersion: Number(userVerRow?.user_version ?? 0),
      fileSizeBytes,
      walSizeBytes,
      shmSizeBytes,
      totalSizeBytes: fileSizeBytes + walSizeBytes + shmSizeBytes,
      pageSize: Number(pageSizeRow?.page_size ?? 4096),
      pageCount: Number(pageCountRow?.page_count ?? 0),
      freelistCount: Number(freelistRow?.freelist_count ?? 0),
    };
  }

  /** Creates an atomic, compacted, WAL-safe backup of this database at `destFilePath`. */
  public vacuumInto(destFilePath: string): void {
    fs.mkdirSync(path.dirname(destFilePath), { recursive: true });
    if (fs.existsSync(destFilePath)) {
      fs.rmSync(destFilePath, { force: true });
    }
    this.db.prepare('VACUUM INTO ?').run(destFilePath);
  }

  /** Truncates the WAL and runs VACUUM to reclaim unused disk space. */
  public compact(): { beforeBytes: number; afterBytes: number; freedBytes: number } {
    const beforeBytes = this.getDatabaseDiagnostics().totalSizeBytes;
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    this.db.exec('VACUUM');
    const afterBytes = this.getDatabaseDiagnostics().totalSizeBytes;
    return {
      beforeBytes,
      afterBytes,
      freedBytes: Math.max(0, beforeBytes - afterBytes),
    };
  }

  // ── Phase E1: Client-Side Bluesky (ATProto) Federation ───────────────────────────────────

  public getBlueskyFederationSettings(
    options: { includeSecret?: boolean } = {}
  ): BlueskyFederationSettings {
    const row = this.db
      .prepare("SELECT value FROM local_settings WHERE key = 'blueskyFederationJson'")
      .get() as { value: string } | undefined;
    const defaults: BlueskyFederationSettings = {
      enabled: false,
      handle: '',
      pdsUrl: 'https://bsky.social',
      did: '',
      defaultCrossPost: false,
      pullRepliesOnSync: true,
      hasAppPassword: false,
    };
    if (!row?.value) return defaults;
    try {
      const parsed = JSON.parse(row.value) as Record<string, unknown>;
      const rawSealed = typeof parsed.appPassword === 'string' ? parsed.appPassword : '';
      let unsealed = '';
      if (rawSealed) {
        try {
          unsealed = openSecret(rawSealed, this.keyCipher).trim();
        } catch {
          unsealed = '';
        }
      }
      return {
        enabled: Boolean(parsed.enabled),
        handle: typeof parsed.handle === 'string' ? parsed.handle : '',
        pdsUrl: typeof parsed.pdsUrl === 'string' && parsed.pdsUrl.trim() ? parsed.pdsUrl.trim() : 'https://bsky.social',
        did: typeof parsed.did === 'string' ? parsed.did : '',
        defaultCrossPost: Boolean(parsed.defaultCrossPost),
        pullRepliesOnSync: parsed.pullRepliesOnSync !== false,
        hasAppPassword: Boolean(rawSealed),
        ...(options.includeSecret ? { appPassword: unsealed } : {}),
      };
    } catch {
      return defaults;
    }
  }

  public saveBlueskyFederationSettings(
    patch: Partial<{
      enabled: boolean;
      handle: string;
      pdsUrl: string;
      did: string;
      defaultCrossPost: boolean;
      pullRepliesOnSync: boolean;
      appPassword: string;
    }>,
    options: { allowPlaintext?: boolean } = {}
  ): BlueskyFederationSettings {
    const existingRow = this.db
      .prepare("SELECT value FROM local_settings WHERE key = 'blueskyFederationJson'")
      .get() as { value: string } | undefined;
    let existingRaw: Record<string, unknown> = {};
    if (existingRow?.value) {
      try {
        existingRaw = JSON.parse(existingRow.value) as Record<string, unknown>;
      } catch {
        existingRaw = {};
      }
    }

    let nextSealedPassword = typeof existingRaw.appPassword === 'string' ? existingRaw.appPassword : '';
    if (patch.appPassword !== undefined && patch.appPassword !== STORED_SECRET_PLACEHOLDER) {
      const incoming = patch.appPassword.trim();
      if (incoming) {
        this.assertSecretCanBeStored(incoming, options);
        nextSealedPassword = sealSecret(incoming, this.keyCipher);
      } else {
        nextSealedPassword = '';
      }
    }

    const nextHandle =
      patch.handle !== undefined
        ? patch.handle.trim().replace(/^@/, '')
        : typeof existingRaw.handle === 'string'
          ? existingRaw.handle
          : '';
    const nextPds =
      patch.pdsUrl !== undefined
        ? patch.pdsUrl.trim().replace(/\/+$/, '') || 'https://bsky.social'
        : typeof existingRaw.pdsUrl === 'string' && existingRaw.pdsUrl
          ? existingRaw.pdsUrl
          : 'https://bsky.social';
    const nextDid =
      patch.did !== undefined ? patch.did.trim() : typeof existingRaw.did === 'string' ? existingRaw.did : '';
    const nextEnabled =
      patch.enabled !== undefined
        ? Boolean(patch.enabled)
        : Boolean(existingRaw.enabled || (nextHandle && nextSealedPassword));
    const nextDefaultCrossPost =
      patch.defaultCrossPost !== undefined
        ? Boolean(patch.defaultCrossPost)
        : Boolean(existingRaw.defaultCrossPost);
    const nextPullReplies =
      patch.pullRepliesOnSync !== undefined
        ? Boolean(patch.pullRepliesOnSync)
        : existingRaw.pullRepliesOnSync !== false;

    const stored = {
      enabled: nextEnabled,
      handle: nextHandle,
      pdsUrl: nextPds,
      did: nextDid,
      defaultCrossPost: nextDefaultCrossPost,
      pullRepliesOnSync: nextPullReplies,
      appPassword: nextSealedPassword,
    };

    this.db
      .prepare(
        "INSERT INTO local_settings (key, value) VALUES ('blueskyFederationJson', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      )
      .run(JSON.stringify(stored));

    return this.getBlueskyFederationSettings({ includeSecret: false });
  }

  public clearBlueskyFederationSettings(): void {
    this.db.prepare("DELETE FROM local_settings WHERE key = 'blueskyFederationJson'").run();
  }

  public deleteFederatedDataForItem(itemId: string): void {
    this.transaction(() => {
      this.db.prepare('DELETE FROM federated_syndications WHERE item_id = ?').run(itemId);
      this.db.prepare('DELETE FROM federated_replies WHERE item_id = ?').run(itemId);
    });
  }

  public recordFederatedSyndication(record: FederatedSyndicationRecord): void {
    this.db
      .prepare(
        `INSERT INTO federated_syndications (item_id, network, external_uri, external_cid, web_url, posted_at, last_error)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(item_id, network) DO UPDATE SET
           external_uri = excluded.external_uri,
           external_cid = excluded.external_cid,
           web_url = excluded.web_url,
           posted_at = excluded.posted_at,
           last_error = excluded.last_error`
      )
      .run(
        record.itemId,
        record.network,
        record.externalUri,
        record.externalCid,
        record.webUrl,
        record.postedAt,
        record.lastError
      );
  }

  public getFederatedSyndications(itemId?: string): FederatedSyndicationRecord[] {
    const rows = (
      itemId
        ? this.db
            .prepare('SELECT * FROM federated_syndications WHERE item_id = ? ORDER BY posted_at DESC')
            .all(itemId)
        : this.db.prepare('SELECT * FROM federated_syndications ORDER BY posted_at DESC').all()
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      itemId: String(r.item_id),
      network: (r.network === 'activitypub' ? 'activitypub' : 'bluesky') as 'bluesky' | 'activitypub',
      externalUri: String(r.external_uri || ''),
      externalCid: String(r.external_cid || ''),
      webUrl: String(r.web_url || ''),
      postedAt: String(r.posted_at || ''),
      lastError: String(r.last_error || ''),
    }));
  }

  public upsertFederatedReplies(replies: FederatedReplyRecord[]): void {
    if (replies.length === 0) return;
    const now = new Date().toISOString();
    const stmt = this.db.prepare(
      `INSERT INTO federated_replies
        (id, item_id, network, external_uri, external_cid, root_uri, root_cid, author_handle, author_name, author_avatar, body, web_url, created_at, fetched_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         author_handle = excluded.author_handle,
         author_name = excluded.author_name,
         author_avatar = excluded.author_avatar,
         body = excluded.body,
         web_url = excluded.web_url,
         fetched_at = excluded.fetched_at`
    );
    this.transaction(() => {
      for (const rep of replies) {
        stmt.run(
          rep.id,
          rep.itemId,
          rep.network,
          rep.externalUri,
          rep.externalCid,
          rep.rootUri,
          rep.rootCid,
          rep.authorHandle,
          rep.authorName,
          rep.authorAvatar,
          rep.body,
          rep.webUrl,
          rep.createdAt,
          rep.fetchedAt || now
        );
      }
    });
  }

  public getFederatedReplies(itemId?: string): FederatedReplyRecord[] {
    const rows = (
      itemId
        ? this.db
            .prepare('SELECT * FROM federated_replies WHERE item_id = ? ORDER BY created_at ASC')
            .all(itemId)
        : this.db.prepare('SELECT * FROM federated_replies ORDER BY created_at DESC LIMIT 200').all()
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      itemId: String(r.item_id),
      network: (r.network === 'activitypub' ? 'activitypub' : 'bluesky') as 'bluesky' | 'activitypub',
      externalUri: String(r.external_uri || ''),
      externalCid: String(r.external_cid || ''),
      rootUri: String(r.root_uri || ''),
      rootCid: String(r.root_cid || ''),
      authorHandle: String(r.author_handle || ''),
      authorName: String(r.author_name || ''),
      authorAvatar: String(r.author_avatar || ''),
      body: String(r.body || ''),
      webUrl: String(r.web_url || ''),
      createdAt: String(r.created_at || ''),
      fetchedAt: String(r.fetched_at || ''),
    }));
  }

  // ── Phase E2: Client-Side ActivityPub / Fediverse Federation ─────────────────────────────

  public getActivityPubFederationSettings(
    options: { includeSecret?: boolean } = {}
  ): ActivityPubFederationSettings {
    const row = this.db
      .prepare("SELECT value FROM local_settings WHERE key = 'activityPubFederationJson'")
      .get() as { value: string } | undefined;
    const defaults: ActivityPubFederationSettings = {
      enabled: false,
      handle: '',
      mailboxHubUrl: '',
      inboxUrl: '',
      defaultCrossPost: false,
      rsaPublicKeyPem: '',
      hasRsaPrivateKey: false,
    };
    if (!row?.value) return defaults;
    try {
      const parsed = JSON.parse(row.value) as Record<string, unknown>;
      const rawSealed = typeof parsed.rsaPrivateKeyPem === 'string' ? parsed.rsaPrivateKeyPem : '';
      let unsealed = '';
      if (rawSealed) {
        try {
          unsealed = openSecret(rawSealed, this.keyCipher).trim();
        } catch {
          unsealed = '';
        }
      }
      return {
        enabled: Boolean(parsed.enabled),
        handle: typeof parsed.handle === 'string' ? parsed.handle : '',
        mailboxHubUrl: typeof parsed.mailboxHubUrl === 'string' ? parsed.mailboxHubUrl : '',
        inboxUrl: typeof parsed.inboxUrl === 'string' ? parsed.inboxUrl : '',
        defaultCrossPost: Boolean(parsed.defaultCrossPost),
        rsaPublicKeyPem: typeof parsed.rsaPublicKeyPem === 'string' ? parsed.rsaPublicKeyPem : '',
        hasRsaPrivateKey: Boolean(rawSealed),
        ...(options.includeSecret ? { rsaPrivateKeyPem: unsealed } : {}),
      };
    } catch {
      return defaults;
    }
  }

  public saveActivityPubFederationSettings(
    patch: Partial<{
      enabled: boolean;
      handle: string;
      mailboxHubUrl: string;
      inboxUrl: string;
      defaultCrossPost: boolean;
      rsaPublicKeyPem: string;
      rsaPrivateKeyPem: string;
    }>,
    options: { allowPlaintext?: boolean } = {}
  ): ActivityPubFederationSettings {
    const existingRow = this.db
      .prepare("SELECT value FROM local_settings WHERE key = 'activityPubFederationJson'")
      .get() as { value: string } | undefined;
    let existingRaw: Record<string, unknown> = {};
    if (existingRow?.value) {
      try {
        existingRaw = JSON.parse(existingRow.value) as Record<string, unknown>;
      } catch {
        existingRaw = {};
      }
    }

    let nextPub =
      patch.rsaPublicKeyPem !== undefined
        ? patch.rsaPublicKeyPem.trim()
        : typeof existingRaw.rsaPublicKeyPem === 'string'
          ? existingRaw.rsaPublicKeyPem
          : '';
    let nextSealedPriv =
      typeof existingRaw.rsaPrivateKeyPem === 'string' ? existingRaw.rsaPrivateKeyPem : '';

    if (patch.rsaPrivateKeyPem !== undefined) {
      const incoming = patch.rsaPrivateKeyPem.trim();
      if (incoming) {
        this.assertSecretCanBeStored(incoming, options);
        nextSealedPriv = sealSecret(incoming, this.keyCipher);
      } else {
        nextSealedPriv = '';
      }
    }

    const nextEnabled =
      patch.enabled !== undefined ? Boolean(patch.enabled) : Boolean(existingRaw.enabled);

    // Auto-generate RSA-2048 HTTP-Signature keypair on first enable
    if (nextEnabled && (!nextPub || !nextSealedPriv)) {
      const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
        modulusLength: 2048,
        publicKeyEncoding: { type: 'spki', format: 'pem' },
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      });
      nextPub = publicKey;
      nextSealedPriv = sealSecret(privateKey, this.keyCipher);
    }

    const nextHandle =
      patch.handle !== undefined
        ? patch.handle.trim().toLowerCase().replace(/[^a-z0-9-]/g, '')
        : typeof existingRaw.handle === 'string'
          ? existingRaw.handle
          : '';
    const nextHub =
      patch.mailboxHubUrl !== undefined
        ? patch.mailboxHubUrl.trim().replace(/\/+$/, '')
        : typeof existingRaw.mailboxHubUrl === 'string'
          ? existingRaw.mailboxHubUrl
          : '';
    const nextInbox =
      patch.inboxUrl !== undefined
        ? patch.inboxUrl.trim()
        : typeof existingRaw.inboxUrl === 'string'
          ? existingRaw.inboxUrl
          : nextHub && nextHandle
            ? `${nextHub}/api/ext/ap-mailbox/v1/inbox/${nextHandle}`
            : '';

    const stored = {
      enabled: nextEnabled,
      handle: nextHandle,
      mailboxHubUrl: nextHub,
      inboxUrl: nextInbox,
      defaultCrossPost:
        patch.defaultCrossPost !== undefined
          ? Boolean(patch.defaultCrossPost)
          : Boolean(existingRaw.defaultCrossPost),
      rsaPublicKeyPem: nextPub,
      rsaPrivateKeyPem: nextSealedPriv,
    };

    this.db
      .prepare(
        "INSERT INTO local_settings (key, value) VALUES ('activityPubFederationJson', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      )
      .run(JSON.stringify(stored));

    return this.getActivityPubFederationSettings({ includeSecret: false });
  }

  public clearActivityPubFederationSettings(): void {
    this.db.prepare("DELETE FROM local_settings WHERE key = 'activityPubFederationJson'").run();
  }

  public upsertApFollower(follower: ActivityPubFollowerRecord): void {
    this.db
      .prepare(
        `INSERT INTO ap_followers (actor_id, inbox_url, handle, display_name, followed_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(actor_id) DO UPDATE SET
           inbox_url = excluded.inbox_url,
           handle = excluded.handle,
           display_name = excluded.display_name`
      )
      .run(
        follower.actorId,
        follower.inboxUrl,
        follower.handle,
        follower.displayName,
        follower.followedAt || new Date().toISOString()
      );
  }

  public removeApFollower(actorId: string): void {
    this.db.prepare('DELETE FROM ap_followers WHERE actor_id = ?').run(actorId);
  }

  public getApFollowers(): ActivityPubFollowerRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM ap_followers ORDER BY followed_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      actorId: String(r.actor_id),
      inboxUrl: String(r.inbox_url),
      handle: String(r.handle || ''),
      displayName: String(r.display_name || ''),
      followedAt: String(r.followed_at || ''),
    }));
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Toolsmith: Local-only sandboxed user/LLM tools (never exported)
  // ───────────────────────────────────────────────────────────────────────────

  private mapUserToolRow(row: Record<string, unknown>): UserToolRecord {
    let capabilities: ToolCapability[] = [];
    try {
      const parsed = JSON.parse(String(row.capabilities_json || '[]'));
      if (Array.isArray(parsed)) {
        capabilities = parsed.filter(isValidToolCapability);
      }
    } catch {
      capabilities = [];
    }
    return {
      id: String(row.id),
      name: String(row.name || ''),
      description: String(row.description || ''),
      code: String(row.code || ''),
      capabilities,
      createdAt: String(row.created_at || ''),
      updatedAt: String(row.updated_at || ''),
      ...(row.last_run_at ? { lastRunAt: String(row.last_run_at) } : {}),
    };
  }

  public listUserTools(): UserToolRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM user_tools ORDER BY updated_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapUserToolRow(r));
  }

  public getUserTool(id: string): UserToolRecord | undefined {
    const cleanId = String(id || '').trim();
    if (!cleanId) return undefined;
    const row = this.db
      .prepare('SELECT * FROM user_tools WHERE id = ?')
      .get(cleanId) as Record<string, unknown> | undefined;
    return row ? this.mapUserToolRow(row) : undefined;
  }

  public saveUserTool(input: {
    id?: string;
    name: string;
    description?: string;
    code: string;
    capabilities: ToolCapability[];
  }): UserToolRecord {
    const name = String(input.name || '').trim().slice(0, 120);
    if (!name) {
      throw new Error('Tool name is required.');
    }
    const code = String(input.code || '');
    if (!code.trim()) {
      throw new Error('Tool code is required.');
    }
    if (code.length > 100_000) {
      throw new Error('Tool code exceeds the 100 KB size limit.');
    }
    const description = String(input.description || '').trim().slice(0, 500);
    const rawCaps = Array.isArray(input.capabilities) ? input.capabilities : [];
    const capabilities: ToolCapability[] = [];
    for (const cap of rawCaps) {
      if (!isValidToolCapability(cap)) {
        throw new Error(`Invalid tool capability: "${String(cap)}".`);
      }
      if (!capabilities.includes(cap)) capabilities.push(cap);
    }
    if (capabilities.includes('read:friends-feed') && capabilities.includes('emit:static-block')) {
      throw new Error(
        'Tools cannot combine read:friends-feed with emit:static-block. Peer feed data may only emit private memory notes or drafts.'
      );
    }

    const now = new Date().toISOString();
    const existingId = input.id ? String(input.id).trim() : '';
    const existing = existingId ? this.getUserTool(existingId) : undefined;
    const id = existing ? existing.id : existingId || `tool-${crypto.randomBytes(6).toString('hex')}`;
    const createdAt = existing ? existing.createdAt : now;

    this.db
      .prepare(
        `INSERT INTO user_tools (id, name, description, code, capabilities_json, created_at, updated_at, last_run_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           description = excluded.description,
           code = excluded.code,
           capabilities_json = excluded.capabilities_json,
           updated_at = excluded.updated_at`
      )
      .run(
        id,
        name,
        description,
        code,
        JSON.stringify(capabilities),
        createdAt,
        now,
        existing?.lastRunAt ?? null
      );

    return this.getUserTool(id)!;
  }

  public deleteUserTool(id: string): boolean {
    const cleanId = String(id || '').trim();
    if (!cleanId) return false;
    const res = this.db.prepare('DELETE FROM user_tools WHERE id = ?').run(cleanId) as { changes?: number };
    return Number(res?.changes || 0) > 0;
  }

  public recordUserToolRun(id: string): void {
    const cleanId = String(id || '').trim();
    if (!cleanId) return;
    this.db
      .prepare('UPDATE user_tools SET last_run_at = ? WHERE id = ?')
      .run(new Date().toISOString(), cleanId);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Toolsmith Phase 2: Build-time static widgets & standalone Markdown pages
  // ───────────────────────────────────────────────────────────────────────────

  private mapToolPageRow(row: Record<string, unknown>): ToolPageRecord {
    return {
      slug: String(row.slug),
      title: String(row.title || ''),
      markdown: String(row.markdown || ''),
      ...(row.tool_id ? { toolId: String(row.tool_id) } : {}),
      updatedAt: String(row.updated_at || ''),
    };
  }

  public listToolPages(): ToolPageRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM tool_pages ORDER BY slug ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapToolPageRow(r));
  }

  public getToolPage(slug: string): ToolPageRecord | undefined {
    const cleanSlug = String(slug || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64);
    if (!cleanSlug) return undefined;
    const row = this.db
      .prepare('SELECT * FROM tool_pages WHERE slug = ?')
      .get(cleanSlug) as Record<string, unknown> | undefined;
    return row ? this.mapToolPageRow(row) : undefined;
  }

  public upsertToolPage(input: {
    slug: string;
    title: string;
    markdown: string;
    toolId?: string;
  }): ToolPageRecord {
    const cleanSlug = String(input.slug || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64);
    if (!cleanSlug) {
      throw new Error('Tool page slug is required.');
    }
    const title = String(input.title || cleanSlug).trim().slice(0, 120) || cleanSlug;
    const markdown = String(input.markdown || '').trim().slice(0, 10_000);
    if (!markdown) {
      throw new Error('Tool page markdown content is required.');
    }
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO tool_pages (slug, title, markdown, tool_id, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(slug) DO UPDATE SET
           title = excluded.title,
           markdown = excluded.markdown,
           tool_id = excluded.tool_id,
           updated_at = excluded.updated_at`
      )
      .run(cleanSlug, title, markdown, input.toolId ? String(input.toolId).trim() : null, now);
    return this.getToolPage(cleanSlug)!;
  }

  public deleteToolPage(slug: string): boolean {
    const cleanSlug = String(slug || '').trim().toLowerCase();
    if (!cleanSlug) return false;
    const res = this.db.prepare('DELETE FROM tool_pages WHERE slug = ?').run(cleanSlug) as {
      changes?: number;
    };
    return Number(res?.changes || 0) > 0;
  }

  /**
   * Upserts a safe Markdown `text` block into the persona's profile layout for a Toolsmith widget.
   * Returns the layout block ID (`tool-block-<slug>`).
   */
  public upsertToolLayoutBlock(input: { id: string; title: string; markdown: string }): string {
    const slug = String(input.id || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);
    if (!slug) {
      throw new Error('Static block ID is required.');
    }
    const blockId = `tool-block-${slug}`;
    const title = String(input.title || slug).trim().slice(0, 80) || slug;
    const markdown = String(input.markdown || '').trim().slice(0, 10_000);
    const currentLayout: LayoutBlock[] = this.getProfile().layout
      ? [...(this.getProfile().layout as LayoutBlock[])]
      : DEFAULT_LAYOUT.map((b) => ({ ...b }));

    const nextBlock: LayoutBlock = {
      id: blockId,
      type: 'text',
      title,
      visible: true,
      options: { markdown },
    };

    const idx = currentLayout.findIndex((b) => b.id === blockId);
    if (idx >= 0) {
      currentLayout[idx] = nextBlock;
    } else {
      if (currentLayout.length >= MAX_LAYOUT_BLOCKS) {
        throw new Error(`Layout already has the maximum of ${MAX_LAYOUT_BLOCKS} blocks.`);
      }
      currentLayout.push(nextBlock);
    }

    this.updateProfile({ layout: currentLayout });
    return blockId;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Mobile Companion Phase 2: Paired Devices & Master Ed25519 Payload Signing
  // ───────────────────────────────────────────────────────────────────────────

  /** Signs a canonical JSON payload with this persona's master Ed25519 key (base64url). */
  public signCanonicalPayload(payload: Record<string, unknown>): {
    signature: string;
    publicKeyPem: string;
    did: string;
    siteUrl: string;
  } {
    const profile = this.getProfile();
    const { publicKeyPem, privateKeyPem } = this.getKeys();
    const siteUrl = normalizeSiteUrl(profile.siteUrl);
    const did = siteUrlToDidWeb(siteUrl);
    const canonical = canonicalizeJson(payload);
    const sigBuf = crypto.sign(null, Buffer.from(canonical, 'utf8'), privateKeyPem);
    const signature = sigBuf
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');
    return { signature, publicKeyPem: publicKeyPem.trim(), did, siteUrl };
  }

  private mapPairedDeviceRow(row: Record<string, unknown>): PairedMobileDeviceRecord {
    return {
      deviceId: String(row.device_id),
      hubUrl: String(row.hub_url),
      deviceLabel: String(row.device_label || 'Mobile Device'),
      devicePublicKeyPem: String(row.device_public_key_pem || ''),
      hasBridgeKey: Boolean(row.bridge_key_sealed),
      allowAutoPublish: Number(row.allow_auto_publish || 0) === 1,
      status: String(row.status) === 'revoked' ? 'revoked' : 'active',
      createdAt: String(row.created_at || ''),
      updatedAt: String(row.updated_at || ''),
      ...(row.last_synced_at ? { lastSyncedAt: String(row.last_synced_at) } : {}),
    };
  }

  public listPairedMobileDevices(): PairedMobileDeviceRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM paired_mobile_devices ORDER BY created_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapPairedDeviceRow(r));
  }

  public getPairedMobileDevice(
    deviceId: string,
    opts: { includeBridgeKey?: boolean } = {}
  ): (PairedMobileDeviceRecord & { bridgeKeyBase64?: string }) | undefined {
    const cleanId = String(deviceId || '').trim();
    if (!cleanId) return undefined;
    const row = this.db
      .prepare('SELECT * FROM paired_mobile_devices WHERE device_id = ?')
      .get(cleanId) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    const mapped = this.mapPairedDeviceRow(row);
    if (opts.includeBridgeKey && row.bridge_key_sealed) {
      return {
        ...mapped,
        bridgeKeyBase64: openSecret(String(row.bridge_key_sealed), this.keyCipher),
      };
    }
    return mapped;
  }

  public savePairedMobileDevice(input: {
    deviceId: string;
    hubUrl: string;
    deviceLabel: string;
    devicePublicKeyPem: string;
    bridgeKeyBase64: string;
    allowAutoPublish: boolean;
  }): PairedMobileDeviceRecord {
    const deviceId = String(input.deviceId || '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 128);
    if (!deviceId) throw new Error('deviceId is required.');
    const hubUrl = String(input.hubUrl || '').trim().replace(/\/+$/, '');
    if (!hubUrl) throw new Error('hubUrl is required.');
    const deviceLabel = String(input.deviceLabel || 'Mobile Device').trim().slice(0, 120) || 'Mobile Device';
    const sealedKey = sealSecret(input.bridgeKeyBase64, this.keyCipher);
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO paired_mobile_devices (
           device_id, hub_url, device_label, device_public_key_pem, bridge_key_sealed,
           allow_auto_publish, status, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)
         ON CONFLICT(device_id) DO UPDATE SET
           hub_url = excluded.hub_url,
           device_label = excluded.device_label,
           device_public_key_pem = excluded.device_public_key_pem,
           bridge_key_sealed = excluded.bridge_key_sealed,
           allow_auto_publish = excluded.allow_auto_publish,
           status = 'active',
           updated_at = excluded.updated_at`
      )
      .run(
        deviceId,
        hubUrl,
        deviceLabel,
        input.devicePublicKeyPem.trim(),
        sealedKey,
        input.allowAutoPublish ? 1 : 0,
        now,
        now
      );

    this.enableHubFeaturesIfUnset();
    return this.getPairedMobileDevice(deviceId)!;
  }

  public revokePairedMobileDeviceLocal(deviceId: string): boolean {
    const cleanId = String(deviceId || '').trim();
    if (!cleanId) return false;
    const res = this.db
      .prepare("UPDATE paired_mobile_devices SET status = 'revoked', updated_at = ? WHERE device_id = ?")
      .run(new Date().toISOString(), cleanId) as { changes?: number };
    return Number(res?.changes || 0) > 0;
  }

  public touchPairedMobileDeviceSync(deviceId: string): void {
    const cleanId = String(deviceId || '').trim();
    if (!cleanId) return;
    this.db
      .prepare('UPDATE paired_mobile_devices SET last_synced_at = ? WHERE device_id = ?')
      .run(new Date().toISOString(), cleanId);
  }

  /** Runs SQLite PRAGMA integrity_check on this database. */
  public checkIntegrity(): { ok: boolean; messages: string[] } {
    const rows = this.db.prepare('PRAGMA integrity_check').all() as Array<Record<string, unknown>>;
    const messages = rows.map((r) => String(Object.values(r)[0] ?? '')).filter(Boolean);
    const ok = messages.length === 1 && messages[0].toLowerCase() === 'ok';
    return { ok, messages };
  }

  public close(): void {
    this.db.close();
  }
}

/** Validates an external SQLite file with PRAGMA integrity_check before restoring it. */
export function checkSqliteFileIntegrity(filePath: string): { ok: boolean; messages: string[] } {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return { ok: false, messages: ['Backup file does not exist.'] };
  }
  let adapter: ReturnType<typeof openSqliteAdapter> | null = null;
  try {
    adapter = openSqliteAdapter(filePath);
    const rows = adapter.prepare('PRAGMA integrity_check').all() as Array<Record<string, unknown>>;
    const messages = rows.map((r) => String(Object.values(r)[0] ?? '')).filter(Boolean);
    const ok = messages.length === 1 && messages[0].toLowerCase() === 'ok';
    return { ok, messages };
  } catch (err) {
    return { ok: false, messages: [err instanceof Error ? err.message : String(err)] };
  } finally {
    try {
      adapter?.close();
    } catch {
      // ignore close errors
    }
  }
}
