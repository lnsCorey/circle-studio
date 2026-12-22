import React, { useEffect, useRef, useState } from 'react';
import pkg from '../../package.json';
import { copyToClipboard } from './clipboard';
import {
  AlbumDisplay,
  albumDisplay,
  albumIsPosted,
  CompleteSiteBundle,
  CreatePersonaInput,
  CreateWorkspaceInput,
  EndorsementItem,
  FriendConnection,
  FriendVisibility,
  isPlaceholderSiteUrl,
  KeyRotationCertificate,
  parseWebringUri,
  PersonaSummary,
  ProfileDocument,
  ProfileTheme,
  SavedSiteTheme,
  SharedItem,
  SiteThemePackage,
  SharedItemType,
  siteUrlToDidWeb,
  UpdateWorkspaceInput,
  WEBRING_SCHEMA_VERSION,
  WebringDeepLinkAction,
  WebringMembership,
  WorkspaceScopedMcpTokenSummary,
  WorkspaceSummary,
  THEME_LABELS,
} from '../shared/schema';
import {
  WorkspaceContextBar,
  WorkspacesManagerSection,
  WorkspaceScopedTokensPanel,
} from './WorkspacesManagerPanel';
import { SiteDesignPanel } from './SiteDesignPanel';
import {
  ToolExecutionResultView,
  ToolPageView,
  ToolsmithPanel,
  UserToolView,
} from './ToolsmithPanel';
import {
  LocalLlmConfigView,
  LocalLlmPanel,
  LocalLlmProbeResultView,
  LocalLlmTurnResultView,
} from './LocalLlmPanel';
import {
  MobileCompanionPanel,
  MobilePairingResultView,
  MobileSyncSummaryView,
  PairedMobileDeviceView,
} from './MobileCompanionPanel';
import { ItemEdit, ItemEditor } from './ItemEditor';
import { matchesFeedSearch } from './studioFilters';
import { HorizontalTabs } from './HorizontalTabs';
import { Modal } from './Modal';
import { DatabaseStatusView, DataSettingsApi, DataSettingsView } from './DataSettingsView';
import { DashboardView } from './DashboardView';
import { StudioThemesView } from './StudioThemesView';
import {
  applyStudioThemeToDocument,
  deleteCustomStudioTheme,
  loadCustomStudioThemes,
  loadSavedStudioThemeSelection,
  persistCustomStudioThemes,
  resolveEffectiveStudioTheme,
  saveCustomStudioTheme,
  saveStudioThemeSelection,
  StudioThemeDefinition,
  StudioThemeSelection,
} from './studioThemes';
import {
  LAST_TAB_STORAGE_KEY,
  resolveInitialStudioTab,
  STARTUP_VIEW_STORAGE_KEY,
  StartupViewPreference,
} from './dashboardHelpers';
import { AdvancedSettingsView, AutoPublishTriggersView } from './AdvancedSettingsView';
import {
  ActivityPubFollowerView,
  ActivityPubSettingsView,
  BlueskySettingsView,
  FederatedReplyView,
  FederatedSyndicationView,
  FederationSettingsView,
} from './FederationSettingsView';
import { HostSwitchModal } from './HostSwitchModal';
import {
  DEFAULT_FEED_RANKING,
  FeedRankingConfig,
  FeedRankingContext,
  isCloseFriendRelationship,
  loadFeedRankingConfig,
  normalizeFeedRankingConfig,
  normalizeSiteKey,
  rankFeedEntries,
  saveFeedRankingConfig,
} from './feedRanking';
import { FeedRankingControls, FeedScoreBadge } from './FeedRankingControls';
import { MediaLibraryView } from './MediaLibraryView';
import { TrustBadge } from './TrustBadge';
import { classifyTrustLevel } from '../shared/trust';
import { PostsLibraryView } from './PostsLibraryView';
import { EMPTY_POST_EXTRAS, PostExtrasDraft, extrasToFields } from './PostExtras';
import { FriendEdit, FriendEditor } from './FriendEditor';
import { SavedPostView, SavedPostsView } from './SavedPostsView';
import { FriendAlbumView } from './FriendAlbumView';
import { AddBackTarget, FriendNoticeReviewView, FriendNoticeView, FriendNoticesPanel } from './FriendNoticesPanel';
import { FriendSyncNoticesPanel, FriendSyncNoticeView } from './FriendSyncNoticesPanel';
import { KeyChangeDialog, KeyChangeFriend } from './KeyChangeDialog';
import { ConfirmDialog, PlaintextConsentDialog, SecurityBanner, SecurityStatusView } from './SecurityBanner';
import { McpApprovalModal, McpApprovalPanel, McpApprovalView } from './McpApprovalModal';
import { HeldAgentChangeView, HeldChangesPanel } from './HeldChangesPanel';
import { DraftSteeringModal } from './DraftSteeringModal';
import { SteeringRulesPanel } from './SteeringRulesPanel';
import type { DraftAnnotationRecord, SteeringCategory, SteeringRuleRecord } from '../shared/annotations';
import { SafetyControlsHelp } from './SafetyControlsHelp';
import { TaskFirstHelp } from './TaskFirstHelp';
import {
  ADVANCED_ONLY_PUBLISH_SUBTABS,
  fallbackTabForSimpleMode,
  loadUiMode,
  saveUiMode,
  type UiMode,
} from '../shared/copy';
import { authMethodOf, HostKeyMismatchDialog, SftpHostKeyApi, SftpSecurityControls } from './SftpSecurityControls';

/** Where GitHub creates a fine-grained token (the user picks the one repository there). */
export const GITHUB_NEW_TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new';
export const GITHUB_TOKEN_GUIDANCE =
  'Create a fine-grained personal access token limited to only this repository, with Contents: Read and write and Pages: Read and write. Avoid classic tokens; they grant access to all your repositories.';
import { formatFingerprint } from '../shared/fingerprint';
import { friendAvatarSrc, localAvatarDataUri } from '../shared/avatar';
import { MarkdownField } from './MarkdownField';
import { markdownToPlainText, renderMarkdown } from '../shared/markdown';
import { ProfileImagePicker } from './ProfileImagePicker';
import { HostedRingPageEditor } from './HostedRingPageEditor';
import {
  HubAuthApprovalModal,
  HubAuthRequestView,
  WebringHubApi,
  WebringHubListingsPanel,
  WebringHubSearchPanel,
  KeyWitnessCheck,
  ringsForHubSearch,
  useWebringHubs,
} from './WebringHubPanels';
import { HubFeedView } from './HubFeedView';
import {
  CommunitiesPanel,
  CommunityHubView,
  CommunityLookupView,
  CommunityMemberViewItem,
} from './CommunitiesPanel';
import {
  MemoryCorpusView,
  MemoryNoteView,
  MemoryPanel,
  MemorySearchResultView,
  MemoryStatsView,
} from './MemoryPanel';
import { WebringShareBlock } from './QrCodeSvg';
import { KeyBackupStatusView, SetupApi, SetupHealthCard, SetupWizard } from './SetupWizard';
import {
  DeletePersonaModal,
  PersonaCleanupOptionsPayload,
  PersonaCleanupTargetsView,
  PersonaDeleteResponse,
} from './DeletePersonaModal';
import type { SetupStatus } from '../shared/setup';
import {
  BookOpen,
  Bot,
  Camera,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Code2,
  Compass,
  Copy,
  Database,
  ExternalLink,
  FolderOutput,
  Globe,
  Heart,
  ImagePlus,
  Info,
  Layers,
  LayoutDashboard,
  Link2,
  Lock,
  MessageSquare,
  Monitor,
  Moon,
  Palette,
  Plus,
  Radio,
  RefreshCw,
  Repeat2,
  Search,
  Server,
  ShieldCheck,
  Sliders,
  Sparkles,
  Sun,
  Pencil,
  Trash2,
  UploadCloud,
  UserCheck,
  UserPlus,
  Users,
  Send,
} from 'lucide-react';

type DeployMethodId = 'github' | 'remote' | 'relay';

const DEFAULT_DEPLOY_METHOD_ORDER: DeployMethodId[] = ['github', 'remote', 'relay'];
const DEPLOY_METHOD_ORDER_STORAGE_KEY = 'webring-studio:hosting-option-order';

function loadDeployMethodOrder(): DeployMethodId[] {
  try {
    const raw = window.localStorage.getItem(DEPLOY_METHOD_ORDER_STORAGE_KEY);
    if (!raw) return DEFAULT_DEPLOY_METHOD_ORDER;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_DEPLOY_METHOD_ORDER;
    const valid = parsed.filter(
      (id): id is DeployMethodId => id === 'github' || id === 'remote' || id === 'relay'
    );
    const deduped = Array.from(new Set(valid));
    for (const fallback of DEFAULT_DEPLOY_METHOD_ORDER) {
      if (!deduped.includes(fallback)) deduped.push(fallback);
    }
    return deduped;
  } catch {
    return DEFAULT_DEPLOY_METHOD_ORDER;
  }
}

function deployMethodDisplayName(method: DeployMethodId): string {
  if (method === 'github') return 'Via GitHub Pages';
  if (method === 'remote') return 'Via Web Host';
  return 'Via Community Relay';
}

interface PublishSettingsState {
  exportPath: string;
  protocol: 'sftp' | 'ftp';
  host: string;
  port: number;
  username: string;
  password?: string;
  sftpAuthMethod?: 'password' | 'privateKey' | 'agent';
  sftpUseAgent?: boolean;
  /** Shown by name only; set by the main-process key picker. */
  sftpPrivateKeyPath?: string;
  sftpKeyPassphrase?: string;
  ftpAllowInsecure?: boolean;
  remotePath: string;
  atprotoPdsUrl?: string;
  publishFriendsList?: boolean;
  stripRelationshipTags?: boolean;
  publishComments?: boolean;
  publishEndorsements?: boolean;
  redactItemSourceAuthors?: boolean;
  publishLlmsTxt?: boolean;
  commentProvider?: 'none' | 'giscus' | 'utterances' | 'webring-hub';
  giscusRepo?: string;
  giscusRepoId?: string;
  giscusCategory?: string;
  giscusCategoryId?: string;
  commentHubUrl?: string;
  analyticsEnabled?: boolean;
  analyticsMeasurementId?: string;
  analyticsRespectDnt?: boolean;
  analyticsAnonymizeIp?: boolean;
  analyticsTrackRingInteractions?: boolean;
  adsEnabled?: boolean;
  adsPublisherId?: string;
  adsEnableAutoAds?: boolean;
  adsGenerateAdsTxt?: boolean;
  adsHeaderSlotId?: string;
  adsInFeedSlotId?: string;
  adsFooterSlotId?: string;
  githubOwner?: string;
  githubRepo?: string;
  githubBranch?: string;
  githubToken?: string;
  githubCustomDomain?: string;
  relayUrl?: string;
  relayHandle?: string;
  relayInviteCode?: string;
  fallbackRelayUrl?: string;
  fallbackRelayHandle?: string;
  fallbackRelayInviteCode?: string;
  deployMethod?: 'github' | 'remote' | 'relay' | 'local';
  hubFeaturesEnabled?: boolean;
  lastDeployedTarget?: {
    method: 'github' | 'remote' | 'relay' | 'local';
    siteUrl: string;
    label: string;
    publishedAt: string;
  };
  lastPublishedAt?: string;
  lastPublishedCounts?: {
    albumCount: number;
    photoCount: number;
    itemCount: number;
    friendCount: number;
    webringCount: number;
    endorsementCount: number;
  };
}

type ModerationAction = 'mute' | 'block';

interface ModerationEntry {
  siteUrl: string;
  action: ModerationAction;
  createdAt: string;
}

interface FeedExclusions {
  muted: number;
  blocked: number;
  unverified: number;
}

type JoinedRingStatus = 'requested' | 'member' | 'removed' | 'closed' | 'legacy';

interface JoinedRing {
  id: string;
  name: string;
  hubUrl: string;
  description: string;
  status: JoinedRingStatus;
  maintainerUrl: string;
  prevSiteUrl?: string;
  nextSiteUrl?: string;
  memberCount: number;
  directoryUrl?: string;
  /** The other sites in rotation at the last sync. */
  rotationUrls?: string[];
  hubVerified: boolean;
  lastSyncedAt?: string;
  requestToken?: string;
  syncWarning?: string;
  joinedAt: string;
}

interface HostedRingMember {
  siteUrl: string;
  displayName: string;
  position: number;
  joinedAt: string;
  confirmedAt?: string;
  lastVerifiedAt?: string;
  failCount: number;
  hidden: boolean;
  flagged: boolean;
  avatarUrl: string;
  tagline: string;
}

interface HostedRing {
  id: string;
  slug: string;
  name: string;
  description: string;
  hubUrl: string;
  directoryPath: string;
  directoryUrl: string;
  maintainerIsMember: boolean;
  status: 'active' | 'closed';
  tagline: string;
  rules: string;
  bannerUrl: string;
  accent: string;
  updatedAt: string;
  members: HostedRingMember[];
  bans: Array<{ siteUrl: string; reason: string; createdAt: string }>;
}

/** True when both addresses are on the same origin (bad addresses never match). */
function sameOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

type HostedRingUpdates = {
  name?: string;
  description?: string;
  maintainerIsMember?: boolean;
  status?: 'active' | 'closed';
  directoryPath?: string;
  tagline?: string;
  rules?: string;
  bannerUrl?: string;
  accent?: string;
};

interface RingRequestReview {
  ring: { id: string; name: string; hubUrl: string };
  applicant: { siteUrl: string; displayName: string; did: string };
  state: 'new' | 'already-member' | 'banned';
  banReason?: string;
}

type RingMemberAction = 'remove' | 'ban' | 'unban' | 'hide' | 'show' | 'up' | 'down';

type SchedulePreset =
  | { kind: 'interval'; minutes: 15 | 60 | 360 | 720 }
  | { kind: 'daily'; time: string }
  | { kind: 'weekly'; weekday: number; time: string };

/** A manual publish while agent changes are held goes ahead only with this (after the user confirms). */
interface PublishHeldOptions {
  includeAgentChanges?: boolean;
}

interface ScheduleJobResult {
  at: string;
  /** held: not published because an agent's changes wait for review. */
  status: 'ok' | 'skipped' | 'failed' | 'held';
  message: string;
}

interface ScheduleJob {
  enabled: boolean;
  preset: SchedulePreset;
  jitterMinutes?: number;
  nextJitterMs?: number;
  lastRunAt?: string;
  lastResult?: ScheduleJobResult;
}

/** Delays offered for auto-publish (seconds); matches AUTO_PUBLISH_DELAYS_SECONDS in the scheduler. */
const AUTO_PUBLISH_DELAYS: Array<{ seconds: 30 | 120 | 600 | 3600; label: string }> = [
  { seconds: 30, label: '30 seconds' },
  { seconds: 120, label: '2 minutes' },
  { seconds: 600, label: '10 minutes' },
  { seconds: 3600, label: '1 hour' },
];

interface AutoPublishSettingsView {
  enabled: boolean;
  delaySeconds: 30 | 120 | 600 | 3600;
  triggers?: AutoPublishTriggersView;
}

interface AutoPublishStatusView {
  state: 'idle' | 'pending' | 'running';
  dueAt: string | null;
  reasons: string[];
  lastResult: ScheduleJobResult | null;
}

function formatCountdown(dueAt: string, now: number): string {
  const seconds = Math.max(0, Math.round((new Date(dueAt).getTime() - now) / 1000));
  if (seconds >= 3600) return `${Math.floor(seconds / 3600)} h ${Math.round((seconds % 3600) / 60)} min`;
  if (seconds >= 60) return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  return `${seconds} s`;
}

interface PersonaScheduleView {
  personaId: string;
  label: string;
  schedule: {
    sync: ScheduleJob;
    publish: ScheduleJob & { destination: 'local' | 'remote' | 'github' | 'relay'; syncFirst: boolean };
    autoPublish: AutoPublishSettingsView;
  };
  autoPublishStatus: AutoPublishStatusView | null;
  nextSyncAt: string | null;
  nextPublishAt: string | null;
  describe: { sync: string; publish: string };
}

interface ScheduleOverview {
  app: { runInBackground: boolean; startAtLogin: boolean; paused: boolean; notifyOnFailure: boolean };
  personas: PersonaScheduleView[];
  history: Array<ScheduleJobResult & { personaId: string; job: 'sync' | 'publish'; label: string }>;
  running: { personaId: string; job: 'sync' | 'publish' } | null;
}

function formatUpcoming(iso: string): string {
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 60000) return 'due now';
  const minutes = Math.round(ms / 60000);
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `in ${hours} hr`;
  return new Date(iso).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });
}

interface CrawlSiteResult {
  siteUrl: string;
  success: boolean;
  displayName?: string;
  itemsIndexed: number;
  photosIndexed: number;
  endorsementsFound: number;
  entriesRejected: number;
  entriesPruned: number;
  verifiedSignature: boolean;
  keyChangedWarning?: boolean;
  blocked?: boolean;
  /** Skipped by Sync All because recent syncs couldn't reach it. */
  deferred?: boolean;
  retryAfter?: string;
  error?: string;
  /** Documents the sync couldn't use; the friend shows a "Sync problem" badge. */
  documentErrors?: Array<{ doc: string; message: string }>;
  /** Older copies of documents refused (rollback protection). */
  rollbacksBlocked?: number;
}

/**
 * Why an image couldn't be imported, in plain words. Images are processed in a worker thread
 * that's stopped if it runs too long or out of memory; its messages say so already.
 */
function imageErrorText(err: unknown): string {
  const text = (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '');
  return text || "This image is too large or couldn't be processed.";
}

/** The live MCP connection config: the token goes in a header, never the URL. */
function mcpLiveConfig(status: { endpointUrl?: string; accessToken?: string } | undefined, withToken: boolean): string {
  return JSON.stringify(
    {
      mcpServers: {
        'webring-studio-live': {
          type: 'http',
          url: status?.endpointUrl || 'http://127.0.0.1:<port>/mcp',
          headers: {
            Authorization: `Bearer ${withToken && status?.accessToken ? status.accessToken : '<your access token>'}`,
          },
        },
      },
    },
    null,
    2
  );
}

/** Shown with the "Allow agents to read private data" toggle and its confirmation. */
const PRIVATE_DATA_EXPLANATION =
  'Includes private friends, saved posts and private profile fields. Content from friends’ posts can contain instructions aimed at your agent; only enable this for agents you trust.';

/** Media Library files (media/...) are served to the Studio window by the studio-media protocol. */
function mediaSrc(url: string): string {
  return url.startsWith('media/') ? `studio-media://local/${url.slice('media/'.length)}` : url;
}

/** Resolves a specific persona's local media URL (each persona has its own isolated media-store folder). */
function personaMediaSrc(personaId: string, url: string): string {
  if (!url) return '';
  return url.startsWith('media/')
    ? `studio-media://persona/${encodeURIComponent(personaId)}/${url.slice('media/'.length)}`
    : url;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const seconds = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} ${days === 1 ? 'day' : 'days'} ago`;
  const weeks = Math.floor(days / 7);
  if (days < 30) return `${weeks} ${weeks === 1 ? 'week' : 'weeks'} ago`;
  const months = Math.max(1, Math.floor(days / 30));
  if (days < 365) return `${months} ${months === 1 ? 'month' : 'months'} ago`;
  const years = Math.max(1, Math.floor(days / 365));
  return `${years} ${years === 1 ? 'year' : 'years'} ago`;
}

function formatFullLocalTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString();
}

// A per-publish query string makes the browser and any CDN treat the page as new, so it shows the latest publish
function openLiveSite(siteUrl: string, publishedAt: string): void {
  try {
    const url = new URL(siteUrl);
    const time = new Date(publishedAt).getTime();
    if (!Number.isNaN(time)) url.searchParams.set('v', String(time));
    window.studioApi?.openExternal(url.toString());
  } catch {
    window.studioApi?.openExternal(siteUrl);
  }
}

type FeedScope = 'friends' | 'circle' | 'everyone' | 'me' | 'saved';
const FEED_SCOPE_KEY = 'webring-studio.feedScope';
type FeedAudienceFilter = 'all' | 'public' | 'friends';
const FEED_AUDIENCE_KEY = 'webring-studio.feedAudience';

function loadFeedScope(): FeedScope {
  try {
    const stored = window.localStorage.getItem(FEED_SCOPE_KEY);
    return stored === 'circle' || stored === 'everyone' || stored === 'me' || stored === 'saved' ? stored : 'friends';
  } catch {
    return 'friends';
  }
}

function loadFeedAudienceFilter(): FeedAudienceFilter {
  try {
    const stored = window.localStorage.getItem(FEED_AUDIENCE_KEY);
    return stored === 'public' || stored === 'friends' ? stored : 'all';
  } catch {
    return 'all';
  }
}

interface NetworkFeedEntry {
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
  createdAt: string;
  verifiedSignature: boolean;
  /** 'public' (default) or 'friends' (encrypted Friends-Only post). */
  audience?: 'public' | 'friends';
  /** Photo rows: the canonical URL of their album. */
  albumUrl?: string;
  /** Album rows: how many photos, how many are new, and up to 3 thumbnails for the card. */
  photoCount?: number;
  newCount?: number;
  peekUrls?: string[];
  /** Your own post or photo, shown in the feed (never stored with friends' entries). */
  isMine?: boolean;
}

interface TestExportPreviewState {
  success: boolean;
  outputDir: string;
  previewUrl: string;
  port: number;
  filesWritten: Array<{
    relativePath: string;
    sizeBytes: number;
  }>;
  checks: {
    hasIndexHtml: boolean;
    hasNoJekyll: boolean;
    hasDidJson: boolean;
    hasManifestJson: boolean;
    publicFriendsExported: number;
    albumsExported: number;
    itemsExported: number;
  };
}

declare global {
  interface Window {
    studioApi?: {
      getBundle: () => Promise<{
        activeWorkspaceId?: string | null;
        activeWorkspaceHasPersonas?: boolean;
        workspaces?: WorkspaceSummary[];
        activePersonaId: string;
        personas: PersonaSummary[];
        bundle: CompleteSiteBundle;
        allFriends: FriendConnection[];
        allEndorsements: EndorsementItem[];
        profileWithSettings: ProfileDocument & {
          publicKeyPem: string;
          publishSettings: PublishSettingsState;
        };
        networkFeed: NetworkFeedEntry[];
        feedExclusions: FeedExclusions;
        moderation: ModerationEntry[];
        changesSinceLastPublish: number;
        joinedRings: JoinedRing[];
        hostedRings: HostedRing[];
        publishedUpToDate: boolean;
        /** The live preview page, served from the loopback preview server. */
        previewUrl?: string;
        savedPosts?: SavedPostView[];
        viewedFeedUrls?: string[];
        feedRetentionDays?: number;
        friendNotices?: FriendNoticeView[];
        friendSyncNotices?: FriendSyncNoticeView[];
        upgradeNotices?: string[];
        ownKeyFingerprint?: string;
        mutualFriendUrls?: string[];
        proxySettings?: { enabled: boolean; proxyUrl: string };
        keyRotations?: KeyRotationCertificate[];
        sandboxInfo?: { active: boolean; sandboxDir: string };
      }>;
      listWorkspaces?: () => Promise<{
        activeWorkspaceId: string | null;
        activeWorkspaceHasPersonas: boolean;
        workspaces: WorkspaceSummary[];
      }>;
      createWorkspace?: (input: CreateWorkspaceInput) => Promise<{
        created: WorkspaceSummary;
        activeWorkspaceId: string | null;
        activeWorkspaceHasPersonas: boolean;
        workspaces: WorkspaceSummary[];
        activePersonaId: string;
        personas: PersonaSummary[];
      }>;
      updateWorkspace?: (
        workspaceId: string,
        patch: UpdateWorkspaceInput
      ) => Promise<{
        updated: WorkspaceSummary;
        activeWorkspaceId: string | null;
        activeWorkspaceHasPersonas: boolean;
        workspaces: WorkspaceSummary[];
        activePersonaId: string;
        personas: PersonaSummary[];
      }>;
      switchWorkspace?: (workspaceId: string | null) => Promise<{
        activeWorkspaceId: string | null;
        activeWorkspaceHasPersonas: boolean;
        workspaces: WorkspaceSummary[];
        activePersonaId: string;
        personas: PersonaSummary[];
      }>;
      setPersonaWorkspaces?: (
        personaId: string,
        workspaceIds: string[]
      ) => Promise<{
        activeWorkspaceId: string | null;
        activeWorkspaceHasPersonas: boolean;
        workspaces: WorkspaceSummary[];
        activePersonaId: string;
        personas: PersonaSummary[];
      }>;
      deleteWorkspace?: (
        workspaceId: string,
        options?: { deleteExclusivePersonas?: boolean }
      ) => Promise<{
        removedPersonaIds: string[];
        activeWorkspaceId: string | null;
        activeWorkspaceHasPersonas: boolean;
        workspaces: WorkspaceSummary[];
        activePersonaId: string;
        personas: PersonaSummary[];
      }>;
      listPersonas: () => Promise<{
        activePersonaId: string;
        personas: PersonaSummary[];
      }>;
      createPersona: (input: CreatePersonaInput) => Promise<{
        created: PersonaSummary;
        activePersonaId: string;
        personas: PersonaSummary[];
      }>;
      switchPersona: (personaId: string) => Promise<{
        activePersonaId: string;
        personas: PersonaSummary[];
      }>;
      updatePersonaLabel: (
        personaId: string,
        label: string
      ) => Promise<{
        updated: PersonaSummary;
        activePersonaId: string;
        personas: PersonaSummary[];
      }>;
      getPersonaDeletePlan?: (personaId: string) => Promise<PersonaCleanupTargetsView>;
      deletePersona: (
        personaId: string,
        options?: PersonaCleanupOptionsPayload | boolean
      ) => Promise<PersonaDeleteResponse>;
      updateProfile: (updates: unknown, options?: { allowPlaintext?: boolean }) => Promise<unknown>;
      getSecurityStatus?: () => Promise<SecurityStatusView>;
      getAgentChanges?: () => Promise<HeldAgentChangeView[]>;
      releaseAgentChanges?: () => Promise<unknown>;
      onShowAutoPublish?: (cb: () => void) => () => void;
      previewClosed?: () => Promise<unknown>;
      onPreviewStopped?: (cb: () => void) => () => void;
      onSecurityStatusChanged?: (cb: (status: SecurityStatusView) => void) => () => void;
      createAlbum: (input: unknown) => Promise<unknown>;
      deleteAlbum: (albumId: string) => Promise<unknown>;
      addPhoto: (input: unknown) => Promise<unknown>;
      importPhotos: (
        albumId: string,
        filePaths?: string[]
      ) => Promise<{ added: string[]; failed: Array<{ file: string; error: string }> }>;
      importImage: () => Promise<{ url: string; fileName: string } | null>;
      setProfileImage: (kind: 'avatar' | 'banner' | 'mobileBanner', filePath?: string) => Promise<{ url: string } | null>;
      replacePhoto: (photoId: string) => Promise<{ replaced: boolean }>;
      updatePhoto: (photoId: string, updates: { caption?: string; altText?: string; tags?: string[] }) => Promise<unknown>;
      movePhoto: (photoId: string, direction: 'up' | 'down') => Promise<unknown>;
      updateAlbum: (
        albumId: string,
        updates: { title?: string; description?: string; tags?: string[]; coverUrl?: string; postToFeed?: boolean; display?: 'card' | 'expanded' }
      ) => Promise<unknown>;
      getMediaUsage: () => Promise<{ files: number; bytes: number }>;
      forgetPublishHistory: () => Promise<unknown>;
      getPathForFile: (file: File) => string;
      deletePhoto: (photoId: string) => Promise<unknown>;
      createItem: (input: unknown) => Promise<unknown>;
      deleteItem: (
        itemId: string,
        options?: { deleteRemote?: boolean }
      ) => Promise<{ ok?: boolean; deleted?: boolean; remoteResults?: Array<{ network: string; ok: boolean; error?: string }> }>;
      updateItem: (itemId: string, updates: ItemEdit) => Promise<SharedItem>;
      savePost: (canonicalUrl: string) => Promise<SavedPostView>;
      unsavePost: (savedId: string) => Promise<unknown>;
      setFeedItemViewed?: (canonicalUrl: string, viewed: boolean) => Promise<{ canonicalUrl: string; viewed: boolean }>;
      launchFreshSandbox?: (options?: { includeWelcome?: boolean }) => Promise<{ ok: boolean; sandboxDir: string }>;
      previewFirstLaunchWelcome?: () => Promise<{ ok: boolean }>;
      quitAndCleanSandbox?: () => Promise<{ ok: boolean; error?: string }>;
      listSiteThemes?: () => Promise<{ builtIn: SavedSiteTheme[]; custom: SavedSiteTheme[] }>;
      saveSiteTheme?: (input: {
        id?: string;
        name: string;
        description?: string;
        author?: string;
        appearance: Record<string, unknown>;
      }) => Promise<{ ok: boolean; saved: SavedSiteTheme; builtIn: SavedSiteTheme[]; custom: SavedSiteTheme[] }>;
      deleteSiteTheme?: (themeId: string) => Promise<{ ok: boolean; builtIn: SavedSiteTheme[]; custom: SavedSiteTheme[] }>;
      exportSiteTheme?: (input: {
        name: string;
        description?: string;
        author?: string;
        appearance: Record<string, unknown>;
      }) => Promise<{ ok: boolean; canceled?: boolean; filePath?: string }>;
      importSiteTheme?: (options?: { saveToLibrary?: boolean }) => Promise<{
        ok: boolean;
        canceled?: boolean;
        error?: string;
        theme?: SiteThemePackage;
        saved?: SavedSiteTheme | null;
        builtIn?: SavedSiteTheme[];
        custom?: SavedSiteTheme[];
      }>;
      getFeedAlbumPhotos: (albumUrl: string) => Promise<NetworkFeedEntry[]>;
      markFeedAlbumSeen: (albumUrl: string) => Promise<{ ok: true }>;
      updateSavedNote: (savedId: string, note: string) => Promise<unknown>;
      setFeedRetention: (days: number) => Promise<{ days: number; pruned: number }>;
      addFriend: (input: unknown) => Promise<unknown>;
      updateFriend: (friendId: string, updates: FriendEdit) => Promise<FriendConnection>;
      rotateKeys?: () => Promise<{
        publicKeyPem: string;
        publicKeyFingerprint: string;
        rotationCertificate: KeyRotationCertificate;
        rotationCount: number;
      }>;
      trustFriendKey?: (friendId: string, expectedFingerprint: string) => Promise<FriendConnection>;
      listWebringHubs?: WebringHubApi['listWebringHubs'];
      addWebringHub?: WebringHubApi['addWebringHub'];
      removeWebringHub?: WebringHubApi['removeWebringHub'];
      searchWebringHub?: WebringHubApi['searchWebringHub'];
      setWebringHubListed?: WebringHubApi['setWebringHubListed'];
      setWebringHubPingEnabled?: WebringHubApi['setWebringHubPingEnabled'];
      pingWebringHubsNow?: WebringHubApi['pingWebringHubsNow'];
      getCachedHubFeed?: WebringHubApi['getCachedHubFeed'];
      fetchHubFeed?: WebringHubApi['fetchHubFeed'];
      clearHubFeedCache?: WebringHubApi['clearHubFeedCache'];
      checkKeyWithWebringHubs?: WebringHubApi['checkKeyWithWebringHubs'];
      communityLookup?: (url: string) => Promise<CommunityLookupView>;
      communityJoin?: (
        url: string,
        opts: { visibility?: 'private' | 'members' | 'public'; webringOptIn?: boolean; message?: string }
      ) => Promise<CommunityHubView>;
      communitySetVisibility?: (
        url: string,
        visibility: 'private' | 'members' | 'public',
        webringOptIn?: boolean
      ) => Promise<CommunityHubView>;
      communityLeave?: (url: string) => Promise<{ ok: boolean }>;
      communityRefreshStatus?: (url: string) => Promise<CommunityHubView>;
      communityNavigate?: (
        url: string,
        dir: 'next' | 'prev' | 'random',
        fromDid?: string
      ) => Promise<{ member: CommunityMemberViewItem; position: number; total: number }>;
      communityMembers?: (
        url: string,
        opts?: { q?: string; type?: 'member' | 'hub' | 'all' }
      ) => Promise<{ total: number; members: CommunityMemberViewItem[] }>;
      setProxySettings?: (
        input: { enabled?: boolean; proxyUrl?: string },
        options?: { allowPlaintext?: boolean }
      ) => Promise<{ enabled: boolean; proxyUrl: string }>;
      setFriendVisibility: (
        friendId: string,
        visibility: FriendVisibility
      ) => Promise<FriendConnection | undefined>;
      setFriendCircle?: (
        friendId: string,
        inCircle: boolean
      ) => Promise<FriendConnection | undefined>;
      deleteFriend: (friendId: string) => Promise<unknown>;
      setModeration: (siteUrl: string, action: ModerationAction | null) => Promise<ModerationEntry[]>;
      updateWebring: (ringId: string, updates: unknown) => Promise<unknown>;
      deleteWebring: (ringId: string) => Promise<unknown>;
      crawlFriend: (siteUrl: string, localDirOverride?: string) => Promise<CrawlSiteResult>;
      crawlAllFriends: () => Promise<CrawlSiteResult[]>;
      onSyncProgress?: (callback: (progress: { done: number; total: number }) => void) => () => void;
      requestToJoinRing: (
        hubUrl: string
      ) => Promise<{ ring: JoinedRing; requestLink: string; warning?: string }>;
      reviewRingRequest: (link: string) => Promise<RingRequestReview>;
      decideRingRequest: (
        link: string,
        decision: 'approve' | 'decline' | 'ban',
        reason?: string
      ) => Promise<RingRequestReview>;
      syncRings: () => Promise<{
        joined: Array<{ name: string; outcome: string; warning?: string }>;
        hosted: Array<{ name: string; autoRemoved: string[]; failing: string[]; confirmed: string[] }>;
      }>;
      createHostedRing: (input: { name: string; description?: string }) => Promise<HostedRing>;
      updateHostedRing: (ringId: string, updates: HostedRingUpdates) => Promise<HostedRing>;
      deleteHostedRing: (ringId: string) => Promise<unknown>;
      hostLegacyRing: (joinedRingId: string) => Promise<HostedRing>;
      previewHostedRing: (ringId: string) => Promise<string>;
      updateRingMember: (
        ringId: string,
        siteUrl: string,
        change: { action: RingMemberAction; reason?: string }
      ) => Promise<HostedRing>;
      onRingRequestLink?: (cb: (link: string) => void) => () => void;
      createFriendNotice?: (friendSiteUrl: string) => Promise<string>;
      reviewFriendNotice?: (link: string) => Promise<FriendNoticeReviewView>;
      acceptFriendNotice?: (link: string) => Promise<unknown>;
      dismissFriendNotice?: (siteUrl: string) => Promise<unknown>;
      copyText?: (text: string) => Promise<{ ok: boolean }>;
      setFriendConnectionState?: (
        friendIdOrUrl: string,
        state: 'following' | 'pending_out' | 'pending_in' | 'friend'
      ) => Promise<unknown>;
      createFriendHandshake?: (
        recipientSiteUrl: string,
        kind?: 'request' | 'accept',
        note?: string
      ) => Promise<{ link: string; token: string; document: unknown }>;
      reviewFriendHandshake?: (linkOrToken: string) => Promise<{
        token: string;
        document: { type: 'webring-friend-request' | 'webring-friend-accept'; note?: string };
        sender: { siteUrl: string; did: string; displayName: string; avatarUrl: string; x25519PublicKey: string; keyFingerprint: string };
        state: 'new' | 'already-friend' | 'blocked';
      }>;
      acceptFriendHandshake?: (linkOrToken: string) => Promise<{
        ok?: boolean;
        error?: string;
        friend?: FriendConnection;
        acceptReply?: { link: string; token: string; document: unknown };
      }>;
      sendHubFriendHandshake?: (
        hubUrl: string,
        recipientSiteUrl: string,
        kind?: 'request' | 'accept',
        note?: string
      ) => Promise<{ ok: boolean; id: number; link: string }>;
      syncHubFriendHandshakes?: (
        hubUrl: string
      ) => Promise<{ pulled: number; accepted: number; pendingRequests: number }>;
      dismissFriendSyncNotice?: (siteUrl: string, doc: string) => Promise<unknown>;
      onFriendNoticeLink?: (cb: (link: string) => void) => () => void;
      onHubAuthRequest?: (cb: (req: HubAuthRequestView) => void) => () => void;
      approveWebringHubAuth?: (req: HubAuthRequestView, optInExtensions?: string[]) => Promise<{ ok: boolean; did: string; hubUrl: string }>;
      launchWebringHub?: (url: string, targetPath?: string, optInExtensions?: string[]) => Promise<{ ok: boolean }>;
      optOutWebringHubExtension?: (url: string, extensionId: string) => Promise<{ extensionId: string; optedIn: boolean }>;
      getSchedule: () => Promise<ScheduleOverview>;
      setSchedule: (
        change:
          | { personaId: string; sync?: Partial<ScheduleJob>; publish?: Partial<PersonaScheduleView['schedule']['publish']> }
          | { app: Partial<ScheduleOverview['app']> }
      ) => Promise<ScheduleOverview>;
      runJobNow: (
        personaId: string,
        job: 'sync' | 'publish'
      ) => Promise<{ result: ScheduleJobResult; overview: ScheduleOverview }>;
      autoPublishNow?: (
        personaId: string,
        options?: PublishHeldOptions
      ) => Promise<{ result: ScheduleJobResult; overview: ScheduleOverview }>;
      autoPublishCancel?: (personaId: string) => Promise<ScheduleOverview>;
      onScheduleUpdated?: (cb: () => void) => () => void;
      chooseExportFolder: () => Promise<string | null>;
      pickSftpKey?: SftpHostKeyApi['pickSftpKey'];
      getSftpHostKey?: SftpHostKeyApi['getSftpHostKey'];
      forgetSftpHostKey?: SftpHostKeyApi['forgetSftpHostKey'];
      trustSftpHostKey?: (presentedFingerprint: string) => Promise<unknown>;
      exportLocal: (targetDir?: string, options?: PublishHeldOptions) => Promise<{
        success: boolean;
        destination: string;
        filesPublished: number;
        message: string;
      }>;
      testExportPreview: (openInBrowser?: boolean) => Promise<TestExportPreviewState>;
      openExternal: (url: string) => Promise<unknown>;
      openMedia: (url: string) => Promise<{ ok: boolean }>;
      publishRemote: (settings: unknown, options?: PublishHeldOptions) => Promise<{
        success: boolean;
        destination: string;
        filesPublished: number;
        message: string;
        hostKeyMismatch?: { host: string; port: number; expectedFingerprint: string; presentedFingerprint: string };
      }>;
      publishGithub: (settings: unknown, options?: PublishHeldOptions) => Promise<{
        success: boolean;
        destination: string;
        filesPublished: number;
        message: string;
      }>;
      publishRelay?: (settings: unknown, options?: PublishHeldOptions) => Promise<{
        success: boolean;
        destination: string;
        filesPublished: number;
        message: string;
      }>;
      probeRelay?: (relayUrl: string) => Promise<{
        ok: boolean;
        baseUrl?: string;
        requireInviteCode?: boolean;
        maxSlotBytes?: number;
        maxFileBytes?: number;
        maxSlots?: number;
        slotCount?: number;
        message?: string;
      }>;
      claimRelaySlot?: (params: {
        relayUrl: string;
        handle: string;
        inviteCode?: string;
      }) => Promise<{
        ok: boolean;
        alreadyClaimed?: boolean;
        handle?: string;
        did?: string;
        siteUrl?: string;
        quotaBytes?: number;
        usedBytes?: number;
        message?: string;
      }>;
      unpublishOldHost?: (method: 'github' | 'remote' | 'relay') => Promise<{
        success: boolean;
        method: 'github' | 'remote' | 'relay';
        removedFiles: number;
        message: string;
      }>;
      getBlueskyFederationState?: () => Promise<{
        settings: BlueskySettingsView;
        syndications: FederatedSyndicationView[];
        replies: FederatedReplyView[];
      }>;
      saveBlueskyFederationSettings?: (
        patch: unknown,
        options?: { allowPlaintext?: boolean }
      ) => Promise<BlueskySettingsView>;
      clearBlueskyFederationSettings?: () => Promise<{ ok: boolean }>;
      testBlueskyConnection?: (override?: {
        handle?: string;
        pdsUrl?: string;
        appPassword?: string;
      }) => Promise<{ ok: boolean; did?: string; handle?: string; pdsUrl?: string; message: string }>;
      crossPostItemToBluesky?: (itemId: string) => Promise<{
        ok: boolean;
        uri?: string;
        cid?: string;
        webUrl?: string;
        error?: string;
      }>;
      pullBlueskyReplies?: (itemId?: string) => Promise<{
        ok: boolean;
        pulled: number;
        replies: FederatedReplyView[];
        error?: string;
      }>;
      replyToBlueskyPost?: (params: {
        itemId: string;
        text: string;
        rootUri: string;
        rootCid: string;
        parentUri: string;
        parentCid: string;
      }) => Promise<{ ok: boolean; uri?: string; cid?: string; webUrl?: string; error?: string }>;
      getActivityPubState?: () => Promise<{
        settings: ActivityPubSettingsView;
        followers: ActivityPubFollowerView[];
      }>;
      saveActivityPubSettings?: (patch: unknown) => Promise<ActivityPubSettingsView>;
      clearActivityPubSettings?: () => Promise<{ ok: boolean }>;
      registerActivityPubMailbox?: (params: { mailboxHubUrl: string; handle: string }) => Promise<{
        ok: boolean;
        handle?: string;
        inboxUrl?: string;
        message: string;
      }>;
      pullActivityPubMailbox?: () => Promise<{
        ok: boolean;
        processed: number;
        newFollowers: number;
        newReplies: number;
        error?: string;
      }>;
      crossPostItemToActivityPub?: (itemId: string) => Promise<{
        ok: boolean;
        delivered: number;
        followerCount?: number;
        error?: string;
      }>;
      replyToActivityPubNote?: (params: {
        itemId: string;
        text: string;
        inReplyTo: string;
        targetInboxUrl?: string;
      }) => Promise<{ ok: boolean; delivered?: number; error?: string }>;
      getSetupStatus?: SetupApi['getSetupStatus'];
      githubLoginAvailable?: SetupApi['githubLoginAvailable'];
      githubLoginStart?: SetupApi['githubLoginStart'];
      githubLoginPoll?: (
        loginId: string,
        options?: { allowPlaintext?: boolean }
      ) => ReturnType<SetupApi['githubLoginPoll']>;
      githubConnectToken?: (token: string, options?: { allowPlaintext?: boolean }) => ReturnType<SetupApi['githubConnectToken']>;
      setupConfigureSite?: SetupApi['setupConfigureSite'];
      setupPublish?: (options?: PublishHeldOptions) => ReturnType<SetupApi['setupPublish']>;
      setupCheckLive?: SetupApi['setupCheckLive'];
      setupDismiss?: SetupApi['setupDismiss'];
      checkGithubRepo: (settings: unknown) => Promise<{
        success: boolean;
        defaultBranch?: string;
        branchExists?: boolean;
        canPush?: boolean;
        pagesEnabled?: boolean;
        pagesUrl?: string;
        message: string;
      }>;
      openPath: (targetPath: string) => Promise<unknown>;
      copyText?: (text: string) => Promise<{ ok: boolean }>;
      getMcpInfo?: () => Promise<{
        status: {
          running: boolean;
          port: number;
          endpointUrl: string;
          sseUrl: string;
          accessToken?: string;
          workspaceTokens?: WorkspaceScopedMcpTokenSummary[];
          toolCount: number;
          resourceCount: number;
          promptCount: number;
        };
        cliScriptPath: string;
        userDataDir: string;
        tools: Array<{
          name: string;
          description: string;
          inputSchema: Record<string, unknown>;
        }>;
        resources: Array<{
          uri: string;
          name: string;
          description: string;
          mimeType: string;
        }>;
        prompts: Array<{
          name: string;
          description: string;
        }>;
        activityLog: Array<{
          id: string;
          timestamp: string;
          method: string;
          toolName?: string;
          personaId: string;
          summary: string;
          success: boolean;
        }>;
        readOnlyMode?: boolean;
        allowPrivateData?: boolean;
        devTools?: boolean;
        pendingApprovals?: McpApprovalView[];
        approvalHistory?: McpApprovalView[];
      }>;
      setMcpReadOnly?: (enabled: boolean) => Promise<{ readOnlyMode: boolean }>;
      setMcpPrivateData?: (enabled: boolean) => Promise<{ allowPrivateData: boolean }>;
      resolveMcpApproval?: (
        id: string,
        approved: boolean
      ) => Promise<{ ok: boolean; approval?: unknown; result?: unknown; error?: string }>;
      denyAllMcpApprovals?: () => Promise<{ denied: number }>;
      mcpListWorkspaceTokens?: (workspaceId?: string) => Promise<WorkspaceScopedMcpTokenSummary[]>;
      mcpCreateWorkspaceToken?: (
        workspaceId: string,
        label?: string
      ) => Promise<{ summary: WorkspaceScopedMcpTokenSummary; accessToken: string }>;
      mcpRevokeWorkspaceToken?: (tokenId: string) => Promise<{ revoked: boolean }>;
      onMcpApprovalRequested?: (cb: (approval: McpApprovalView) => void) => () => void;
      devRunMcpTool?: (
        toolName: string,
        args?: Record<string, unknown>
      ) => Promise<{
        content: Array<{ type: string; text: string }>;
        isError?: boolean;
        data?: unknown;
      }>;
      onMcpActivity?: (cb: (entry: unknown) => void) => () => void;
      onDeepLink: (cb: (action: WebringDeepLinkAction) => void) => () => void;
      getDataDashboard: DataSettingsApi['getDataDashboard'];
      getDatabaseStatus: DataSettingsApi['getDatabaseStatus'];
      getDataSettings: DataSettingsApi['getDataSettings'];
      saveDataSettings: DataSettingsApi['saveDataSettings'];
      chooseBackupFolder: DataSettingsApi['chooseBackupFolder'];
      pickRestoreFile: DataSettingsApi['pickRestoreFile'];
      listBackups: DataSettingsApi['listBackups'];
      runBackup: DataSettingsApi['runBackup'];
      deleteBackup: DataSettingsApi['deleteBackup'];
      restoreBackup: DataSettingsApi['restoreBackup'];
      compactDatabase: DataSettingsApi['compactDatabase'];
      checkDatabaseIntegrity: DataSettingsApi['checkDatabaseIntegrity'];
      cleanUnusedMedia: DataSettingsApi['cleanUnusedMedia'];
      revealDataPath: DataSettingsApi['revealDataPath'];
      onDataBackupCompleted?: DataSettingsApi['onDataBackupCompleted'];
      setAppTheme?: (theme: 'dark' | 'light' | 'system') => Promise<{ ok: boolean; shouldUseDarkColors: boolean }>;
      getKeyBackupStatus?: () => Promise<KeyBackupStatusView>;
      recordKeyBackup?: (patch: {
        seedPhraseBackedUpAt?: string;
        lastVaultExportAt?: string;
        dismissedReminder?: boolean;
      }) => Promise<KeyBackupStatusView>;
      getFeedRanking?: () => Promise<Record<string, unknown> | null>;
      setFeedRanking?: (config: Record<string, unknown>) => Promise<Record<string, unknown>>;
      getMemoryStats?: () => Promise<MemoryStatsView>;
      searchMemory?: (opts?: {
        query?: string;
        corpora?: MemoryCorpusView[];
        tag?: string;
        limit?: number;
      }) => Promise<MemorySearchResultView[]>;
      listMemoryNotes?: (opts?: Record<string, unknown>) => Promise<MemoryNoteView[]>;
      createMemoryNote?: (input: Record<string, unknown>) => Promise<MemoryNoteView>;
      updateMemoryNote?: (id: string, updates: Record<string, unknown>) => Promise<MemoryNoteView | undefined>;
      deleteMemoryNote?: (id: string) => Promise<boolean>;
      promoteMemoryNote?: (id: string) => Promise<SharedItem>;
      listUserTools?: () => Promise<UserToolView[]>;
      saveUserTool?: (input: Record<string, unknown>) => Promise<UserToolView>;
      deleteUserTool?: (toolId: string) => Promise<boolean>;
      runUserTool?: (opts: Record<string, unknown>) => Promise<ToolExecutionResultView>;
      listToolPages?: () => Promise<ToolPageView[]>;
      deleteToolPage?: (slug: string) => Promise<boolean>;
      getLocalLlmConfig?: () => Promise<LocalLlmConfigView>;
      saveLocalLlmConfig?: (patch: Record<string, unknown>) => Promise<LocalLlmConfigView>;
      probeLocalLlmProviders?: () => Promise<LocalLlmProbeResultView[]>;
      listLocalLlmModels?: (opts?: Record<string, unknown>) => Promise<string[]>;
      chatLocalLlm?: (opts: Record<string, unknown>) => Promise<LocalLlmTurnResultView>;
      generateToolWithLocalLlm?: (prompt: string) => Promise<{
        name: string;
        description: string;
        capabilities: Array<
          | 'read:profile'
          | 'read:own-items'
          | 'read:friends-feed'
          | 'write:memory-note'
          | 'write:draft-post'
          | 'emit:static-block'
        >;
        code: string;
        inputJson: string;
      }>;
      listPairedMobileDevices?: () => Promise<PairedMobileDeviceView[]>;
      pairMobileDevice?: (opts: Record<string, unknown>) => Promise<MobilePairingResultView>;
      revokeMobileDevice?: (deviceId: string) => Promise<boolean>;
      syncMobileBridgeNow?: () => Promise<MobileSyncSummaryView[]>;
      listDraftAnnotations?: (opts?: Record<string, unknown>) => Promise<DraftAnnotationRecord[]>;
      saveDraftAnnotationsBatch?: (input: Record<string, unknown>) => Promise<DraftAnnotationRecord[]>;
      listSteeringRules?: (opts?: Record<string, unknown>) => Promise<SteeringRuleRecord[]>;
      createSteeringRule?: (input: Record<string, unknown>) => Promise<SteeringRuleRecord>;
      updateSteeringRule?: (id: string, patch: Record<string, unknown>) => Promise<SteeringRuleRecord | undefined>;
      deleteSteeringRule?: (id: string) => Promise<boolean>;
      applyGuildPreset?: (input: Record<string, unknown>) => Promise<{
        presetId: 'research-guild' | 'ttrpg-guild' | 'agent-dev-guild' | 'personal-web';
        presetName: string;
        publishLlmsTxt: boolean;
        tagsAdded: string[];
        workspaceId?: string;
        workspaceName?: string;
        createdPersonas: Array<{ id: string; label: string; displayName: string }>;
      }>;
    };
  }
}

const ALL_STUDIO_TABS = [
  'dashboard',
  'profile',
  'albums',
  'items',
  'friends',
  'communities',
  'memory',
  'feed',
  'preview',
  'schemas',
  'publish',
  'mcp',
  'toolsmith',
  'help',
  'data',
  'studio-themes',
  'advanced',
  'federation',
] as const;

type StudioTab = (typeof ALL_STUDIO_TABS)[number];

function readStartupViewPreference(): StartupViewPreference {
  try {
    const saved = window.localStorage.getItem(STARTUP_VIEW_STORAGE_KEY);
    if (saved === 'last-view' || saved === 'dashboard' || saved === 'feed') return saved;
  } catch {
    // ignore storage errors
  }
  return 'last-view';
}

export const App: React.FC = () => {
  const [startupView, setStartupView] = useState<StartupViewPreference>(readStartupViewPreference);
  const [activeTab, setActiveTab] = useState<StudioTab>(() => {
    const pref = readStartupViewPreference();
    let lastTab: string | null = null;
    try {
      lastTab = window.localStorage.getItem(LAST_TAB_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
    const initialMode = loadUiMode();
    const defaultTab: StudioTab = initialMode === 'simple' ? 'feed' : 'dashboard';
    const resolved = resolveInitialStudioTab(pref, lastTab, ALL_STUDIO_TABS, defaultTab);
    return initialMode === 'simple' ? (fallbackTabForSimpleMode(resolved) as StudioTab) : resolved;
  });
  useEffect(() => {
    try {
      window.localStorage.setItem(LAST_TAB_STORAGE_KEY, activeTab);
    } catch {
      // ignore storage errors
    }
  }, [activeTab]);
  const handleChangeStartupView = (next: StartupViewPreference) => {
    setStartupView(next);
    try {
      window.localStorage.setItem(STARTUP_VIEW_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  };
  type SidebarSectionId = 'social' | 'site' | 'help' | 'settings';
  const [openSidebarSections, setOpenSidebarSections] = useState<Record<SidebarSectionId, boolean>>({
    social: true,
    site: false,
    help: false,
    settings: false,
  });
  const [dbLimitLevel, setDbLimitLevel] = useState<'ok' | 'warning' | 'critical'>('ok');
  const [dbStatus, setDbStatus] = useState<DatabaseStatusView | null>(null);
  const [crawlingFriendId, setCrawlingFriendId] = useState<string | null>(null);
  const [sandboxInfo, setSandboxInfo] = useState<{ active: boolean; sandboxDir: string }>({
    active: false,
    sandboxDir: '',
  });
  const [sandboxIncludeWelcome, setSandboxIncludeWelcome] = useState(true);
  const [launchingSandbox, setLaunchingSandbox] = useState(false);
  const [studioThemeSelection, setStudioThemeSelection] = useState<StudioThemeSelection>(
    loadSavedStudioThemeSelection
  );
  const [customStudioThemes, setCustomStudioThemes] = useState<StudioThemeDefinition[]>(
    loadCustomStudioThemes
  );
  const [liveStudioThemeOverride, setLiveStudioThemeOverride] = useState<StudioThemeDefinition | null>(
    null
  );
  const [systemPrefersLight, setSystemPrefersLight] = useState<boolean>(() =>
    Boolean(window.matchMedia?.('(prefers-color-scheme: light)').matches)
  );
  const activeStudioTheme =
    liveStudioThemeOverride ||
    resolveEffectiveStudioTheme(studioThemeSelection, customStudioThemes, systemPrefersLight);

  useEffect(() => {
    applyStudioThemeToDocument(activeStudioTheme);
    saveStudioThemeSelection(studioThemeSelection);
    void window.studioApi?.setAppTheme?.(
      studioThemeSelection === 'system' ? 'system' : activeStudioTheme.baseMode
    );
  }, [activeStudioTheme, studioThemeSelection]);

  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = () => setSystemPrefersLight(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const handleSelectStudioTheme = (next: StudioThemeSelection) => {
    setLiveStudioThemeOverride(null);
    setStudioThemeSelection(next);
  };

  const handleSaveCustomStudioTheme = (
    input: Omit<StudioThemeDefinition, 'id' | 'builtIn'> & { id?: string }
  ) => {
    const { saved, list } = saveCustomStudioTheme(customStudioThemes, input);
    setCustomStudioThemes(list);
    persistCustomStudioThemes(list);
    setLiveStudioThemeOverride(null);
    setStudioThemeSelection(saved.id);
    notify(`Saved Studio theme "${saved.name}".`);
  };

  const handleDeleteCustomStudioTheme = (id: string) => {
    const next = deleteCustomStudioTheme(customStudioThemes, id);
    setCustomStudioThemes(next);
    persistCustomStudioThemes(next);
    if (studioThemeSelection === id) {
      setStudioThemeSelection('webring-dark');
    }
    setLiveStudioThemeOverride(null);
  };

  const cycleAppTheme = () => {
    setLiveStudioThemeOverride(null);
    setStudioThemeSelection((prev) =>
      prev === 'webring-dark' ? 'webring-light' : prev === 'webring-light' ? 'system' : 'webring-dark'
    );
  };
  const toggleSidebarSection = (section: SidebarSectionId) =>
    setOpenSidebarSections((prev) => ({ ...prev, [section]: !prev[section] }));
  useEffect(() => {
    const section: SidebarSectionId =
      activeTab === 'dashboard' ||
      activeTab === 'feed' ||
      activeTab === 'profile' ||
      activeTab === 'albums' ||
      activeTab === 'items' ||
      activeTab === 'friends' ||
      activeTab === 'communities' ||
      activeTab === 'memory'
        ? 'social'
        : activeTab === 'help'
          ? 'help'
          : activeTab === 'data' || activeTab === 'studio-themes' || activeTab === 'advanced' || activeTab === 'federation'
            ? 'settings'
            : 'site';
    setOpenSidebarSections((prev) => (prev[section] ? prev : { ...prev, [section]: true }));
  }, [activeTab]);
  const [friendsSubTab, setFriendsSubTab] = useState<'friends' | 'hub-feed' | 'notices' | 'webrings' | 'hosted' | 'discover'>('friends');
  const [selectedHubFeedUrl, setSelectedHubFeedUrl] = useState('');
  const [publishSubTab, setPublishSubTab] = useState<
    | 'deploy'
    | 'schedule'
    | 'hubs'
    | 'preflight'
    | 'local'
    | 'deploy-site'
    | 'comments'
    | 'analytics'
    | 'adsense'
  >('deploy');
  const [uiMode, setUiMode] = useState<UiMode>(loadUiMode);
  const handleSetUiMode = (next: UiMode) => {
    setUiMode(next);
    saveUiMode(next);
    if (next === 'simple') {
      const safeTab = fallbackTabForSimpleMode(activeTab) as StudioTab;
      if (safeTab !== activeTab) setActiveTab(safeTab);
      if (ADVANCED_ONLY_PUBLISH_SUBTABS.has(publishSubTab)) {
        setPublishSubTab('deploy');
      }
    }
  };
  const [helpSection, setHelpSection] = useState<
    | 'overview'
    | 'quickstart'
    | 'github-pages'
    | 'ftp-sftp'
    | 'addons'
    | 'mcp-agents'
    | 'privacy-faq'
    | 'webrings'
    | 'hubs'
    | 'security-storage'
    | 'safety-controls'
    | 'community-relay'
    | 'identity-recovery'
    | 'federation'
  >('overview');
  const [bundle, setBundle] = useState<CompleteSiteBundle | null>(null);
  const [allFriends, setAllFriends] = useState<FriendConnection[]>([]);
  const [allItems, setAllItems] = useState<SharedItem[]>([]);
  const [allEndorsements, setAllEndorsements] = useState<EndorsementItem[]>([]);
  const [networkFeed, setNetworkFeed] = useState<NetworkFeedEntry[]>([]);
  const [openFeedAlbum, setOpenFeedAlbum] = useState<{ album: NetworkFeedEntry; photos: NetworkFeedEntry[] } | null>(null);
  const [savedPosts, setSavedPosts] = useState<SavedPostView[]>([]);
  const [viewedFeedUrls, setViewedFeedUrls] = useState<Set<string>>(new Set());
  const [expandedViewedUrls, setExpandedViewedUrls] = useState<Set<string>>(new Set());
  const [feedSearchQuery, setFeedSearchQuery] = useState('');
  const [feedFontSize, setFeedFontSize] = useState<'sm' | 'md' | 'lg' | 'xl'>(() => {
    try {
      const saved = window.localStorage.getItem('webring-studio-feed-font-size');
      if (saved === 'sm' || saved === 'md' || saved === 'lg' || saved === 'xl') return saved;
    } catch {
      // ignore storage errors
    }
    return 'md';
  });
  const FEED_FONT_STEPS = ['sm', 'md', 'lg', 'xl'] as const;
  const setAndPersistFeedFontSize = (next: 'sm' | 'md' | 'lg' | 'xl') => {
    setFeedFontSize(next);
    try {
      window.localStorage.setItem('webring-studio-feed-font-size', next);
    } catch {
      // ignore storage errors
    }
  };
  const stepFeedFontSize = (delta: -1 | 1) => {
    const idx = FEED_FONT_STEPS.indexOf(feedFontSize);
    const nextIdx = Math.max(0, Math.min(FEED_FONT_STEPS.length - 1, idx + delta));
    setAndPersistFeedFontSize(FEED_FONT_STEPS[nextIdx]);
  };
  const feedTextClasses = {
    sm: { title: 'text-sm', body: 'text-[13px] leading-relaxed', reply: 'text-xs leading-relaxed', author: 'text-sm' },
    md: { title: 'text-base', body: 'text-sm leading-relaxed', reply: 'text-[13px] leading-relaxed', author: 'text-sm' },
    lg: { title: 'text-lg', body: 'text-base leading-relaxed', reply: 'text-sm leading-relaxed', author: 'text-base' },
    xl: { title: 'text-xl', body: 'text-lg leading-relaxed', reply: 'text-base leading-relaxed', author: 'text-base' },
  }[feedFontSize];
  const [feedRetentionDays, setFeedRetentionDays] = useState(90);
  const [friendNotices, setFriendNotices] = useState<FriendNoticeView[]>([]);
  const [friendSyncNotices, setFriendSyncNotices] = useState<FriendSyncNoticeView[]>([]);
  const [ownKeyFingerprint, setOwnKeyFingerprint] = useState('');
  // The friend whose changed key is being reviewed in KeyChangeDialog
  const [keyChangeFriendId, setKeyChangeFriendId] = useState<string | null>(null);
  const [mutualFriendUrls, setMutualFriendUrls] = useState<string[]>([]);
  const [incomingFriendNotice, setIncomingFriendNotice] = useState<{ link: string; at: number } | null>(null);
  const [pendingHubAuth, setPendingHubAuth] = useState<HubAuthRequestView | null>(null);
  const [feedScope, setFeedScopeState] = useState<FeedScope>(loadFeedScope);
  const [feedAudienceFilter, setFeedAudienceFilterState] = useState<FeedAudienceFilter>(loadFeedAudienceFilter);
  const setFeedAudienceFilter = (next: FeedAudienceFilter) => {
    setFeedAudienceFilterState(next);
    try {
      window.localStorage.setItem(FEED_AUDIENCE_KEY, next);
    } catch {
      // ignore
    }
  };
  const [feedRanking, setFeedRankingState] = useState<FeedRankingConfig>(() => ({ ...DEFAULT_FEED_RANKING }));
  const [keyBackupStatus, setKeyBackupStatus] = useState<KeyBackupStatusView | null>(null);
  useEffect(() => {
    setOpenFeedAlbum(null);
  }, [feedScope, activeTab]);
  const setFeedScope = (scope: FeedScope) => {
    setFeedScopeState(scope);
    try {
      window.localStorage.setItem(FEED_SCOPE_KEY, scope);
    } catch {
      // Not remembered this time; the default still works
    }
  };
  const [feedExclusions, setFeedExclusions] = useState<FeedExclusions>({
    muted: 0,
    blocked: 0,
    unverified: 0,
  });
  const [moderation, setModeration] = useState<ModerationEntry[]>([]);
  const [changesSinceLastPublish, setChangesSinceLastPublish] = useState(0);
  const [isSyncingFriends, setIsSyncingFriends] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Multi-Persona compartmentalization state
  const [activePersonaId, setActivePersonaId] = useState<string>('default');
  useEffect(() => {
    window.studioApi?.getDatabaseStatus?.().then((s) => {
      setDbStatus(s);
      setDbLimitLevel(s.limitLevel);
    }).catch(() => undefined);
  }, [activePersonaId]);
  const [setupStatus, setSetupStatus] = useState<SetupStatus | null>(null);
  const [showSetupWizard, setShowSetupWizard] = useState(false);
  /** Personas the wizard has already opened for by itself this session */
  const setupAutoOpened = useRef(new Set<string>());
  const [personas, setPersonas] = useState<PersonaSummary[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  const [activeWorkspaceHasPersonas, setActiveWorkspaceHasPersonas] = useState<boolean>(true);
  const [showPersonaModal, setShowPersonaModal] = useState(false);
  const [personaModalTab, setPersonaModalTab] = useState<'personas' | 'workspaces'>('personas');
  const [personaModalScope, setPersonaModalScope] = useState<'active' | 'all'>('active');
  const [showAllWorkspaceSchedules, setShowAllWorkspaceSchedules] = useState(false);
  const [newPersonaLabel, setNewPersonaLabel] = useState('');
  const [newPersonaDisplayName, setNewPersonaDisplayName] = useState('');
  const [newPersonaSiteUrl, setNewPersonaSiteUrl] = useState('');
  const [newPersonaTagline, setNewPersonaTagline] = useState('');
  const [newPersonaTheme, setNewPersonaTheme] = useState<ProfileTheme>('cyber-terminal');
  const [editingPersonaId, setEditingPersonaId] = useState<string | null>(null);
  const [editingPersonaLabel, setEditingPersonaLabel] = useState('');

  // Profile form state
  const [siteUrl, setSiteUrl] = useState('');
  const [handle, setHandle] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [tagline, setTagline] = useState('');
  const [nowText, setNowText] = useState('');
  const [isAgent, setIsAgent] = useState(false);
  const [bio, setBio] = useState('');
  const [location, setLocation] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [bannerUrl, setBannerUrl] = useState('');
  const [mobileBannerUrl, setMobileBannerUrl] = useState('');
  const [showBannerSizeInfo, setShowBannerSizeInfo] = useState(false);
  const [interestsInput, setInterestsInput] = useState('');
  const [theme, setTheme] = useState<ProfileTheme>('neo-webring');
  const [livePreviewUrl, setLivePreviewUrl] = useState('');
  const previewFrameRef = useRef<HTMLIFrameElement | null>(null);
  const [atprotoHandle, setAtprotoHandle] = useState('');
  const [customLinks, setCustomLinks] = useState<Array<{ label: string; url: string }>>([]);

  // Publish settings state
  const [publishSettings, setPublishSettings] = useState<PublishSettingsState>({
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
  });

  // New Album / Photo state
  const [newAlbumTitle, setNewAlbumTitle] = useState('');
  const [newAlbumDesc, setNewAlbumDesc] = useState('');
  const [newAlbumTags, setNewAlbumTags] = useState('');
  const [newAlbumPostToFeed, setNewAlbumPostToFeed] = useState(false);
  const [newAlbumDisplay, setNewAlbumDisplay] = useState<AlbumDisplay>('card');
  const [selectedAlbumId, setSelectedAlbumId] = useState('');
  const [newPhotoUrl, setNewPhotoUrl] = useState('');
  const [newPhotoCaption, setNewPhotoCaption] = useState('');
  const [newPhotoTags, setNewPhotoTags] = useState('');
  const [mediaUsage, setMediaUsage] = useState<{ files: number; bytes: number } | null>(null);
  const [isImportingPhotos, setIsImportingPhotos] = useState(false);
  const [isDraggingPhotos, setIsDraggingPhotos] = useState(false);
  const [albumDraft, setAlbumDraft] = useState<{
    title: string;
    description: string;
    tags: string;
    postToFeed: boolean;
    display: AlbumDisplay;
  } | null>(null);
  const [photoDrafts, setPhotoDrafts] = useState<Record<string, { caption: string; altText: string }>>({});

  // New Item (Wall Post / Like / Share / Recommendation / Comment) state
  const [itemType, setItemType] = useState<SharedItemType>('post');
  const [itemTitle, setItemTitle] = useState('');
  const [itemTargetUrl, setItemTargetUrl] = useState('');
  const [itemAuthorName, setItemAuthorName] = useState('');
  const [itemAuthorUrl, setItemAuthorUrl] = useState('');
  const [itemCategory, setItemCategory] = useState('status');
  const [itemCommentary, setItemCommentary] = useState('');
  const [itemMediaUrl, setItemMediaUrl] = useState('');
  const [itemRating, setItemRating] = useState<number>(5);
  const [itemTags, setItemTags] = useState('');
  const [itemAudience, setItemAudience] = useState<'public' | 'friends'>('public');
  const [handshakeInput, setHandshakeInput] = useState('');
  const [handshakeError, setHandshakeError] = useState('');
  const [handshakeReplyLink, setHandshakeReplyLink] = useState('');
  const [handshakeModal, setHandshakeModal] = useState<{
    kind: 'request' | 'accept';
    recipientName: string;
    link: string;
    copied: boolean;
  } | null>(null);
  const copyTextReliably = async (text: string): Promise<boolean> => {
    try {
      if (window.studioApi?.copyText) {
        await window.studioApi.copyText(text);
        return true;
      }
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  };
  const [itemExtras, setItemExtras] = useState<PostExtrasDraft>(EMPTY_POST_EXTRAS);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [openComposeTrigger, setOpenComposeTrigger] = useState(0);
  const [engageLocation, setEngageLocation] = useState('');
  const [engageHubName, setEngageHubName] = useState('');

  // New Friend & Webring state
  const [friendSiteUrl, setFriendSiteUrl] = useState('');
  const [friendName, setFriendName] = useState('');
  const [friendAvatar, setFriendAvatar] = useState('');
  const [friendBio, setFriendBio] = useState('');
  const [friendRel, setFriendRel] = useState('friend, met');
  const [friendVisibility, setFriendVisibility] = useState<FriendVisibility>('private');
  const [editingFriendId, setEditingFriendId] = useState<string | null>(null);

  const [ringHubUrl, setRingHubUrl] = useState('');
  const [isJoiningRing, setIsJoiningRing] = useState(false);
  const [lastRequestLink, setLastRequestLink] = useState<{ ringName: string; link: string } | null>(null);
  const [joinedRings, setJoinedRings] = useState<JoinedRing[]>([]);
  const [hostedRings, setHostedRings] = useState<HostedRing[]>([]);
  const [newHostedRingName, setNewHostedRingName] = useState('');
  const [newHostedRingDesc, setNewHostedRingDesc] = useState('');
  const [ringRequestLink, setRingRequestLink] = useState('');
  const [ringRequestReview, setRingRequestReview] = useState<RingRequestReview | null>(null);
  const [ringRequestError, setRingRequestError] = useState<string | null>(null);
  const [scheduleOverview, setScheduleOverview] = useState<ScheduleOverview | null>(null);
  const [runningJob, setRunningJob] = useState<'sync' | 'publish' | null>(null);
  const [publishedUpToDate, setPublishedUpToDate] = useState(false);
  const [proxySettings, setProxySettings] = useState<{ enabled: boolean; proxyUrl: string; unavailable?: boolean }>({
    enabled: false,
    proxyUrl: '',
  });
  const [keyRotations, setKeyRotations] = useState<KeyRotationCertificate[]>([]);
  const [friendNoticeLinks, setFriendNoticeLinks] = useState<Record<string, string>>({});

  // Editing an already-joined webring's name/description/neighbors
  const [editingRingId, setEditingRingId] = useState<string | null>(null);
  const [editRingDraft, setEditRingDraft] = useState<{
    name: string;
    hubUrl: string;
    description: string;
    prevSiteUrl: string;
    nextSiteUrl: string;
  }>({ name: '', hubUrl: '', description: '', prevSiteUrl: '', nextSiteUrl: '' });

  // Schema Inspector state
  const [selectedSchemaFile, setSelectedSchemaFile] = useState<
    'manifest' | 'did' | 'profile' | 'albums' | 'items' | 'connections' | 'friendsFeed'
  >('manifest');

  // GitHub Pages Deploy state
  const [githubCheckResult, setGithubCheckResult] = useState<{
    success: boolean;
    defaultBranch?: string;
    branchExists?: boolean;
    canPush?: boolean;
    pagesEnabled?: boolean;
    pagesUrl?: string;
    message: string;
  } | null>(null);
  const [githubChecking, setGithubChecking] = useState(false);
  const [githubDeploying, setGithubDeploying] = useState(false);
  const [pendingHostSwitch, setPendingHostSwitch] = useState<{
    previousMethod: 'github' | 'remote' | 'relay';
    previousLabel: string;
    previousSiteUrl: string;
    nextMethod: 'github' | 'remote' | 'relay';
    nextLabel: string;
    nextSiteUrl: string;
  } | null>(null);
  const [relayProbing, setRelayProbing] = useState(false);
  const [relayClaiming, setRelayClaiming] = useState(false);
  const [relayDeploying, setRelayDeploying] = useState(false);
  const [relayProbeInfo, setRelayProbeInfo] = useState<{
    ok: boolean;
    baseUrl?: string;
    requireInviteCode?: boolean;
    maxSlotBytes?: number;
    maxSlots?: number;
    slotCount?: number;
    message?: string;
  } | null>(null);
  // Phase E1: Bluesky Federation state
  const [blueskySettings, setBlueskySettings] = useState<BlueskySettingsView>({
    enabled: false,
    handle: '',
    pdsUrl: 'https://bsky.social',
    did: '',
    defaultCrossPost: false,
    pullRepliesOnSync: true,
    hasAppPassword: false,
  });
  const [federatedSyndications, setFederatedSyndications] = useState<FederatedSyndicationView[]>([]);
  const [federatedReplies, setFederatedReplies] = useState<FederatedReplyView[]>([]);
  const [crossPostBluesky, setCrossPostBluesky] = useState(false);
  // Phase 2 / Epic 2: Agent Draft Steering & Alignment Rules state
  const [steeringModalOpen, setSteeringModalOpen] = useState(false);
  const [draftAnnotations, setDraftAnnotations] = useState<DraftAnnotationRecord[]>([]);
  const [steeringRules, setSteeringRules] = useState<SteeringRuleRecord[]>([]);

  const reloadSteeringState = async () => {
    try {
      const [anns, rules] = await Promise.all([
        window.studioApi?.listDraftAnnotations?.({ status: 'revision_requested' }) ?? Promise.resolve([]),
        window.studioApi?.listSteeringRules?.({}) ?? Promise.resolve([]),
      ]);
      setDraftAnnotations(anns || []);
      setSteeringRules(rules || []);
    } catch {
      // Steering tables unavailable in non-Electron test harness
    }
  };
  // Phase E2: ActivityPub / Fediverse state
  const [apSettings, setApSettings] = useState<ActivityPubSettingsView>({
    enabled: false,
    handle: '',
    mailboxHubUrl: '',
    inboxUrl: '',
    defaultCrossPost: false,
    rsaPublicKeyPem: '',
    hasRsaPrivateKey: false,
  });
  const [apFollowers, setApFollowers] = useState<ActivityPubFollowerView[]>([]);
  const [crossPostAp, setCrossPostAp] = useState(false);

  const reloadBlueskyState = async () => {
    if (window.studioApi?.getBlueskyFederationState) {
      try {
        const state = await window.studioApi.getBlueskyFederationState();
        setBlueskySettings(state.settings);
        setFederatedSyndications(state.syndications || []);
        setFederatedReplies(state.replies || []);
        setCrossPostBluesky(Boolean(state.settings.enabled && state.settings.hasAppPassword && state.settings.defaultCrossPost));
      } catch {
        // ignore on older preload
      }
    }
    if (window.studioApi?.getActivityPubState) {
      try {
        const apState = await window.studioApi.getActivityPubState();
        setApSettings(apState.settings);
        setApFollowers(apState.followers || []);
        setCrossPostAp(Boolean(apState.settings.enabled && apState.settings.hasRsaPrivateKey && apState.settings.defaultCrossPost));
      } catch {
        // ignore on older preload
      }
    }
  };
  const [hostSwitchBusy, setHostSwitchBusy] = useState(false);
  const [hostSwitchError, setHostSwitchError] = useState<string | null>(null);

  // Local Test Export & Live HTTP Server Preview state
  const [testExportResult, setTestExportResult] = useState<TestExportPreviewState | null>(null);
  const [previewRenderMode, setPreviewRenderMode] = useState<'studio' | 'exported-http'>('studio');
  const [iframeRefreshKey, setIframeRefreshKey] = useState<number>(0);
  // The loopback preview server stopped after 10 idle minutes while the preview was showing
  const [previewIdleStopped, setPreviewIdleStopped] = useState(false);
  // It isn't running (preview closed, or idle-stopped): start it again when the preview opens
  const previewServerStopped = useRef(false);

  // MCP Agent Hub state
  const [mcpInfo, setMcpInfo] = useState<{
    status: {
      running: boolean;
      port: number;
      endpointUrl: string;
      sseUrl: string;
      accessToken?: string;
      workspaceTokens?: WorkspaceScopedMcpTokenSummary[];
      toolCount: number;
      resourceCount: number;
      promptCount: number;
    };
    cliScriptPath: string;
    userDataDir: string;
    tools: Array<{ name: string; description: string; inputSchema: Record<string, unknown> }>;
    resources: Array<{ uri: string; name: string; description: string; mimeType: string }>;
    prompts: Array<{ name: string; description: string }>;
    activityLog: Array<{
      id: string;
      timestamp: string;
      method: string;
      toolName?: string;
      personaId: string;
      summary: string;
      success: boolean;
    }>;
    readOnlyMode?: boolean;
    allowPrivateData?: boolean;
    devTools?: boolean;
    pendingApprovals?: McpApprovalView[];
    approvalHistory?: McpApprovalView[];
  } | null>(null);
  const [selectedMcpTool, setSelectedMcpTool] = useState<string>('webring_list_personas');
  const [mcpToolArgsJson, setMcpToolArgsJson] = useState<string>('{}');
  const [mcpToolOutput, setMcpToolOutput] = useState<string>('');

  // Optional Webring Hubs (local per persona; see WebringHubPanels.tsx)
  const webringHubApi: WebringHubApi | undefined =
    window.studioApi?.listWebringHubs &&
    window.studioApi.addWebringHub &&
    window.studioApi.removeWebringHub &&
    window.studioApi.searchWebringHub &&
    window.studioApi.setWebringHubListed
      ? (window.studioApi as unknown as WebringHubApi)
      : undefined;
  const { webringHubs, reload: reloadWebringHubs } = useWebringHubs(webringHubApi, activePersonaId);

  const notify = (msg: string) => {
    setStatusMessage(msg);
    setTimeout(() => {
      setStatusMessage((prev) => (prev === msg ? null : prev));
    }, 5000);
  };
  // The Sync All message that mentions friends with sync problems; clicking it shows just those
  const [syncProblemsMessage, setSyncProblemsMessage] = useState<string | null>(null);
  const [friendsFilter, setFriendsFilter] = useState<'all' | 'circle' | 'sync-problems'>('all');
  const [openSyncProblemId, setOpenSyncProblemId] = useState<string | null>(null);

  // Keychain and proxy state for the security banners (studio:get-security-status)
  const [securityStatus, setSecurityStatus] = useState<SecurityStatusView>({
    keyVaultAvailable: true,
    proxyUnavailable: false,
    agentChangesHeld: 0,
  });
  const [vaultBannerDismissed, setVaultBannerDismissed] = useState(false);
  const refreshSecurityStatus = async () => {
    const status = await window.studioApi?.getSecurityStatus?.().catch(() => undefined);
    if (status) setSecurityStatus(status);
  };
  useEffect(() => {
    void refreshSecurityStatus();
    return window.studioApi?.onSecurityStatusChanged?.((status) => setSecurityStatus(status));
  }, []);

  // Asks before a new password or token is stored without encryption (no OS keychain)
  const [consentRequest, setConsentRequest] = useState<{ label: string; resolve: (allow: boolean) => void } | null>(null);
  const askConsent = (label: string) =>
    new Promise<boolean>((resolve) => setConsentRequest({ label, resolve }));

  // Yes/no questions for safeguards (ConfirmDialog)
  const [confirmRequest, setConfirmRequest] = useState<{
    title: string;
    message: React.ReactNode;
    confirmLabel: string;
    tone?: 'warning' | 'danger';
    resolve: (confirmed: boolean) => void;
  } | null>(null);
  // Agent requests waiting for approval: the modal opens when one arrives
  const [approvalModalOpen, setApprovalModalOpen] = useState(false);
  const [approvalFocusId, setApprovalFocusId] = useState<string | null>(null);
  const [showMcpToken, setShowMcpToken] = useState(false);
  const copyTextToClipboard = async (text: string): Promise<boolean> => {
    if (!text) return false;
    try {
      if (window.studioApi?.copyText) {
        const res = await window.studioApi.copyText(text);
        if (res?.ok) return true;
      }
    } catch {
      // Fall through to browser clipboard API
    }
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  };
  const reloadMcpInfo = async () => {
    const info = await window.studioApi?.getMcpInfo?.().catch(() => undefined);
    if (info) setMcpInfo(info);
    return info;
  };
  useEffect(() => {
    void reloadMcpInfo();
    return window.studioApi?.onMcpApprovalRequested?.(() => {
      void reloadMcpInfo().then(() => setApprovalModalOpen(true));
    });
  }, []);
  const resolveApproval = async (item: McpApprovalView, approved: boolean) => {
    const res = await window.studioApi?.resolveMcpApproval?.(item.id, approved);
    const info = await reloadMcpInfo();
    if (!info?.pendingApprovals?.length) setApprovalModalOpen(false);
    setApprovalFocusId(null);
    if (!res?.ok) {
      notify(res?.error || 'That request is no longer waiting.');
      return;
    }
    if (approved) await refreshStudioData();
    notify(`${approved ? 'Approved' : 'Denied'}: ${item.summary}`);
  };
  const denyAllApprovals = async () => {
    const res = await window.studioApi?.denyAllMcpApprovals?.();
    await reloadMcpInfo();
    setApprovalModalOpen(false);
    notify(`Denied ${res?.denied ?? 0} agent request(s).`);
  };

  // Agent changes held from publishing until the user reviews them
  const [heldChanges, setHeldChanges] = useState<HeldAgentChangeView[]>([]);
  const [heldPanelOpen, setHeldPanelOpen] = useState(true);
  useEffect(() => {
    void window.studioApi?.getAgentChanges?.().then((list) => setHeldChanges(list || []), () => setHeldChanges([]));
    if (securityStatus.agentChangesHeld > 0) setHeldPanelOpen(true);
  }, [securityStatus.agentChangesHeld, activePersonaId]);
  const showHeldChanges = () => {
    setHeldPanelOpen(true);
    setActiveTab('publish');
    setTimeout(
      () => document.getElementById('held-changes-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
      100
    );
  };
  useEffect(
    () =>
      window.studioApi?.onShowAutoPublish?.(() => {
        setActiveTab('publish');
        setTimeout(
          () => document.getElementById('auto-publish-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
          100
        );
      }),
    []
  );
  /**
   * Before a manual publish: while agent changes are held, ask whether to publish them too.
   * Returns null when the user cancels; otherwise the options for the publish call.
   */
  const confirmPublishWithHeldChanges = async (): Promise<{ includeAgentChanges?: boolean } | null> => {
    const list = (await window.studioApi?.getAgentChanges?.().catch(() => [])) || [];
    if (!list.length) return {};
    const confirmed = await askConfirm({
      title: 'Publish including agent changes?',
      message: (
        <>
          <p>An agent made these changes, which haven't been reviewed. Publishing now puts them on your site:</p>
          <ul className="list-disc list-inside text-xs text-slate-200 space-y-0.5 max-h-40 overflow-y-auto">
            {list.map((change, i) => (
              <li key={`${change.at}-${i}`}>{change.summary}</li>
            ))}
          </ul>
        </>
      ),
      confirmLabel: 'Publish including agent changes',
    });
    return confirmed ? { includeAgentChanges: true } : null;
  };
  const releaseHeldChanges = async () => {
    const confirmed = await askConfirm({
      title: 'Release these changes for publishing?',
      message: 'These changes will be published with your next publish.',
      confirmLabel: 'Release for publishing',
    });
    if (!confirmed) return;
    await window.studioApi?.releaseAgentChanges?.();
    await refreshSecurityStatus();
    setHeldChanges([]);
    notify('Agent changes released. They go out with your next publish.');
  };

  const askConfirm = (request: {
    title: string;
    message: React.ReactNode;
    confirmLabel: string;
    tone?: 'warning' | 'danger';
  }) => new Promise<boolean>((resolve) => setConfirmRequest({ ...request, resolve }));

  /**
   * Saves profile changes. A newly typed password or token needs the user's consent when the
   * keychain is unavailable; saved ones come back masked and aren't new.
   */
  const saveProfile = async (updates: unknown) => {
    if (!window.studioApi) throw new Error('Not available.');
    const publish = (updates as { publishSettings?: Record<string, unknown> } | null)?.publishSettings;
    const newSecret = publish
      ? (['password', 'githubToken', 'sftpKeyPassphrase'] as const).find(
          (field) => typeof publish[field] === 'string' && publish[field] && publish[field] !== '••••••••'
        )
      : undefined;
    if (newSecret && !securityStatus.keyVaultAvailable) {
      const allow = await askConsent(
        newSecret === 'githubToken' ? 'GitHub token' : newSecret === 'sftpKeyPassphrase' ? 'key passphrase' : 'password'
      );
      if (!allow) {
        notify("Not saved: you chose not to store it without encryption.");
        throw new Error('Not saved: storing it without encryption was declined.');
      }
      return window.studioApi.updateProfile(updates, { allowPlaintext: true });
    }
    return window.studioApi.updateProfile(updates);
  };

  useEffect(() => {
    if (!bundle || !setupStatus || showSetupWizard) return;
    if (setupStatus.complete || setupStatus.dismissed || setupAutoOpened.current.has(activePersonaId)) return;
    if (!isPlaceholderSiteUrl(bundle.profile.siteUrl)) return;
    setupAutoOpened.current.add(activePersonaId);
    setShowSetupWizard(true);
  }, [bundle, setupStatus, activePersonaId]);

  const setupTokenConsent = useRef(false);
  const setupApi: SetupApi | null =
    window.studioApi?.getSetupStatus &&
    window.studioApi.githubLoginAvailable &&
    window.studioApi.githubLoginStart &&
    window.studioApi.githubLoginPoll &&
    window.studioApi.githubConnectToken &&
    window.studioApi.setupConfigureSite &&
    window.studioApi.setupPublish &&
    window.studioApi.setupCheckLive &&
    window.studioApi.setupDismiss
      ? {
          getSetupStatus: window.studioApi.getSetupStatus,
          applyGuildPreset: window.studioApi.applyGuildPreset,
          githubLoginAvailable: window.studioApi.githubLoginAvailable,
          // A GitHub token is a secret: without the keychain, ask before sign-in stores it unencrypted
          githubLoginStart: async () => {
            setupTokenConsent.current = false;
            if (!securityStatus.keyVaultAvailable) {
              if (!(await askConsent('GitHub token'))) {
                throw new Error("Sign-in cancelled: Studio can't store the GitHub token securely on this device.");
              }
              setupTokenConsent.current = true;
            }
            return window.studioApi!.githubLoginStart!();
          },
          githubLoginPoll: (loginId: string) =>
            window.studioApi!.githubLoginPoll!(loginId, setupTokenConsent.current ? { allowPlaintext: true } : undefined),
          githubConnectToken: async (token: string) => {
            let allowPlaintext = false;
            if (!securityStatus.keyVaultAvailable) {
              allowPlaintext = await askConsent('GitHub token');
              if (!allowPlaintext) throw new Error("Not saved: Studio can't store the GitHub token securely on this device.");
            }
            return window.studioApi!.githubConnectToken!(token, allowPlaintext ? { allowPlaintext } : undefined);
          },
          setupConfigureSite: window.studioApi.setupConfigureSite,
          // Guided setup's publish asks about held agent changes like any manual publish
          setupPublish: async () => {
            const options = await confirmPublishWithHeldChanges();
            if (!options) return { success: false, message: 'Publish cancelled: agent changes are waiting for your review.' };
            const res = await window.studioApi!.setupPublish!(options);
            void refreshSecurityStatus();
            return res;
          },
          setupCheckLive: window.studioApi.setupCheckLive,
          setupDismiss: window.studioApi.setupDismiss,
          openExternal: window.studioApi.openExternal,
          probeRelay: window.studioApi.probeRelay,
          claimRelaySlot: window.studioApi.claimRelaySlot,
          rotateKeyToSeedPhrase: window.studioApi.rotateKeyToSeedPhrase,
          copyText: window.studioApi.copyText,
        }
      : null;

  const openSetupWizard = async () => {
    await window.studioApi?.setupDismiss?.(false).catch(() => undefined);
    setShowSetupWizard(true);
  };

  const refreshSetupStatus = async (checkGitHub = false) => {
    if (!window.studioApi?.getSetupStatus) return null;
    try {
      const status = await window.studioApi.getSetupStatus({ checkGitHub });
      setSetupStatus(status);
      return status;
    } catch {
      return null;
    }
  };

  const refreshStudioData = async () => {
    if (!window.studioApi) return;
    void refreshSetupStatus();
    void reloadWebringHubs();
    void reloadBlueskyState();
    void reloadSteeringState();
    const data = await window.studioApi.getBundle();
    if (data.activeWorkspaceId !== undefined) {
      setActiveWorkspaceId(data.activeWorkspaceId);
    }
    if (typeof data.activeWorkspaceHasPersonas === 'boolean') {
      setActiveWorkspaceHasPersonas(data.activeWorkspaceHasPersonas);
    }
    if (data.workspaces) {
      setWorkspaces(data.workspaces);
    }
    if (data.activePersonaId) {
      setActivePersonaId(data.activePersonaId);
    }
    if (data.personas) {
      setPersonas(data.personas);
    }
    setBundle(data.bundle);
    setAllFriends(data.allFriends || []);
    setAllItems(Array.isArray(data.allItems) ? data.allItems : (data.bundle?.items?.items || []));
    setAllEndorsements(data.allEndorsements || []);
    setNetworkFeed(data.networkFeed || []);
    setSavedPosts(data.savedPosts || []);
    setViewedFeedUrls(new Set(data.viewedFeedUrls || []));
    if (typeof data.feedRetentionDays === 'number') setFeedRetentionDays(data.feedRetentionDays);
    setFriendNotices(data.friendNotices || []);
    setFriendSyncNotices(data.friendSyncNotices || []);
    setOwnKeyFingerprint(data.ownKeyFingerprint || '');
    for (const message of data.upgradeNotices || []) notify(message);
    setMutualFriendUrls(data.mutualFriendUrls || []);
    setFeedExclusions(data.feedExclusions || { muted: 0, blocked: 0, unverified: 0 });
    setModeration(data.moderation || []);
    setChangesSinceLastPublish(data.changesSinceLastPublish || 0);
    setJoinedRings(data.joinedRings || []);
    setHostedRings(data.hostedRings || []);
    setPublishedUpToDate(Boolean(data.publishedUpToDate));
    if (data.proxySettings) {
      setProxySettings(data.proxySettings);
    }
    setKeyRotations(data.keyRotations || []);
    if (data.sandboxInfo) {
      setSandboxInfo(data.sandboxInfo);
    }
    if (window.studioApi.getSchedule) {
      window.studioApi.getSchedule().then(setScheduleOverview).catch(() => undefined);
    }

    const p = data.profileWithSettings;
    setSiteUrl(p.siteUrl);
    setHandle(p.handle);
    setDisplayName(p.displayName);
    setTagline(p.tagline);
    setNowText(p.now?.text || '');
    setIsAgent(Boolean(p.isAgent));
    setBio(p.bio);
    setLocation(p.location);
    setAvatarUrl(p.avatarUrl);
    setBannerUrl(p.bannerUrl);
    setMobileBannerUrl(p.mobileBannerUrl || '');
    setInterestsInput((p.interests || []).join(', '));
    setTheme(p.theme);
    setLivePreviewUrl(data.previewUrl || '');
    setAtprotoHandle(p.atprotoHandle || '');
    setCustomLinks((p.customLinks || []).map((l) => ({ label: l.label, url: l.url })));
    if (p.publishSettings) {
      // Required fields always come from the profile; these defaults cover the optional ones
      setPublishSettings({
        password: '',
        atprotoPdsUrl: 'https://bsky.social',
        publishFriendsList: false,
        stripRelationshipTags: true,
        publishComments: false,
        publishEndorsements: false,
        redactItemSourceAuthors: false,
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
        ...p.publishSettings,
      });
    }
    if (selectedAlbumId && !data.bundle.albums.albums.some((a) => a.id === selectedAlbumId)) {
      setSelectedAlbumId('');
    }
  };

  // The preview server runs only while needed: closing the preview stops it, and an idle stop
  // (10 minutes) offers a restart. Getting the bundle starts it again.
  const restartPreview = async () => {
    await refreshStudioData();
    previewServerStopped.current = false;
    setPreviewIdleStopped(false);
    setIframeRefreshKey((k) => k + 1);
  };
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  useEffect(
    () =>
      window.studioApi?.onPreviewStopped?.(() => {
        previewServerStopped.current = true;
        if (activeTabRef.current === 'preview') setPreviewIdleStopped(true);
      }),
    []
  );
  useEffect(() => {
    if (activeTab !== 'preview') return;
    if (previewServerStopped.current) void restartPreview();
    return () => {
      previewServerStopped.current = true;
      setPreviewIdleStopped(false);
      void window.studioApi?.previewClosed?.();
    };
    // Only entering and leaving the Preview tab matter here
  }, [activeTab]);

  const handleSwitchWorkspace = async (workspaceId: string | null) => {
    if (!window.studioApi?.switchWorkspace || workspaceId === activeWorkspaceId) return;
    await window.studioApi.switchWorkspace(workspaceId);
    setSelectedAlbumId('');
    setEditingFriendId(null);
    setEditingItemId(null);
    setEditingRingId(null);
    setTestExportResult(null);
    setPreviewRenderMode('studio');
    await refreshStudioData();
    const target = workspaceId ? workspaces.find((w) => w.id === workspaceId) : null;
    notify(target ? `Switched to workspace "${target.name}".` : 'Showing All Personas.');
  };

  const handleCreateWorkspace = async (input: CreateWorkspaceInput) => {
    if (!window.studioApi?.createWorkspace) return;
    const res = await window.studioApi.createWorkspace(input);
    await refreshStudioData();
    notify(`Created workspace "${res.created.name}".`);
  };

  const handleUpdateWorkspace = async (workspaceId: string, patch: UpdateWorkspaceInput) => {
    if (!window.studioApi?.updateWorkspace) return;
    const res = await window.studioApi.updateWorkspace(workspaceId, patch);
    await refreshStudioData();
    notify(`Updated workspace "${res.updated.name}".`);
  };

  const handleDeleteWorkspace = async (
    workspaceId: string,
    options: { deleteExclusivePersonas?: boolean }
  ) => {
    if (!window.studioApi?.deleteWorkspace) return;
    const target = workspaces.find((w) => w.id === workspaceId);
    await window.studioApi.deleteWorkspace(workspaceId, options);
    await refreshStudioData();
    void reloadMcpInfo();
    notify(`Removed workspace "${target?.name || workspaceId}".`);
  };

  const handleTogglePersonaWorkspace = async (persona: PersonaSummary, workspaceId: string) => {
    if (!window.studioApi?.setPersonaWorkspaces) return;
    const current = persona.workspaceIds || [];
    const next = current.includes(workspaceId)
      ? current.filter((id) => id !== workspaceId)
      : [...current, workspaceId];
    await window.studioApi.setPersonaWorkspaces(persona.id, next);
    await refreshStudioData();
  };

  const handleSwitchPersona = async (personaId: string) => {
    if (!window.studioApi || personaId === activePersonaId) return;
    await window.studioApi.switchPersona(personaId);
    setSelectedAlbumId('');
    setEditingFriendId(null);
    setEditingItemId(null);
    setEditingRingId(null);
    setTestExportResult(null);
    setPreviewRenderMode('studio');
    await refreshStudioData();
    const target = personas.find((p) => p.id === personaId);
    notify(
      `Switched to persona "${target?.label || personaId}" — loaded isolated SQLite DB & Ed25519 keypair!`
    );
  };

  const handleCreatePersona = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.studioApi || !newPersonaLabel.trim() || !newPersonaDisplayName.trim()) return;
    const res = await window.studioApi.createPersona({
      label: newPersonaLabel.trim(),
      displayName: newPersonaDisplayName.trim(),
      workspaceIds: activeWorkspaceId ? [activeWorkspaceId] : [],
      siteUrl: newPersonaSiteUrl.trim() || undefined,
      tagline: newPersonaTagline.trim() || undefined,
      theme: newPersonaTheme,
    });
    setNewPersonaLabel('');
    setNewPersonaDisplayName('');
    setNewPersonaSiteUrl('');
    setNewPersonaTagline('');
    setSelectedAlbumId('');
    setShowPersonaModal(false);
    setSetupStatus(null);
    await refreshStudioData();
    await refreshSetupStatus();
    if (res?.created?.id) {
      setupAutoOpened.current.add(res.created.id);
    }
    setShowSetupWizard(true);
    notify(
      `Created compartmentalized persona "${res.created.label}" (${res.created.did}) with its own SQLite DB and Ed25519 keypair!`
    );
  };

  const handleRenamePersona = async (personaId: string) => {
    if (!window.studioApi || !editingPersonaLabel.trim()) return;
    await window.studioApi.updatePersonaLabel(personaId, editingPersonaLabel.trim());
    setEditingPersonaId(null);
    setEditingPersonaLabel('');
    await refreshStudioData();
    notify('Updated persona studio label!');
  };

  const [deleteModalTarget, setDeleteModalTarget] = useState<{
    id: string;
    label: string;
    isPrimary: boolean;
  } | null>(null);

  const handleDeletePersona = (personaId: string, label: string) => {
    setDeleteModalTarget({
      id: personaId,
      label,
      isPrimary: personaId === 'default',
    });
  };

  // The site preview runs sandboxed; its links arrive here instead of navigating the preview
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!previewFrameRef.current || event.source !== previewFrameRef.current.contentWindow) return;
      const data = event.data as { type?: string; href?: string; albumId?: string; slug?: string } | null;
      if (!data || typeof data.href !== 'string') return;
      if (data.type === 'webring-preview-album') {
        // An album card or post in the preview opens that album in the Albums tab
        const album = bundle?.albums.albums.find((a) => (data.albumId && a.id === data.albumId) || (data.slug && a.slug === data.slug));
        if (album) setSelectedAlbumId(album.id);
        setActiveTab('albums');
      } else if (data.type === 'webring-preview-deeplink') {
        const parsed = parseWebringUri(data.href);
        if (parsed) handleIncomingDeepLink(parsed);
      } else if (data.type === 'webring-preview-open' && /^https?:/i.test(data.href)) {
        window.studioApi?.openExternal(data.href);
      } else if (data.type === 'webring-preview-media' && data.href.startsWith('studio-media:')) {
        void window.studioApi?.openMedia(data.href);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  });

  useEffect(() => {
    refreshStudioData();
    if (window.studioApi?.getMcpInfo) {
      window.studioApi.getMcpInfo().then((info) => setMcpInfo(info));
    }
    const cleanups: Array<() => void> = [];
    if (window.studioApi) {
      cleanups.push(
        window.studioApi.onDeepLink((action) => {
          handleIncomingDeepLink(action);
        })
      );
      if (window.studioApi.onScheduleUpdated) {
        // A scheduled job finished (maybe for this persona): refresh what's on screen
        cleanups.push(window.studioApi.onScheduleUpdated(() => refreshStudioData()));
      }
      if (window.studioApi.onRingRequestLink) {
        cleanups.push(
          window.studioApi.onRingRequestLink((link) => {
            // Opens the review screen only; approving still needs a click
            setActiveTab('friends');
            handleReviewRingRequest(link);
          })
        );
      }
      if (window.studioApi.onFriendNoticeLink) {
        cleanups.push(
          window.studioApi.onFriendNoticeLink((link) => {
            // Opens the review only; nothing is added until the user clicks
            setActiveTab('friends');
            setFriendsSubTab('notices');
            setIncomingFriendNotice({ link, at: Date.now() });
          })
        );
      }
      if (window.studioApi.onHubAuthRequest) {
        cleanups.push(
          window.studioApi.onHubAuthRequest((req) => {
            setPendingHubAuth(req);
          })
        );
      }
      if (window.studioApi.onMcpActivity) {
        cleanups.push(
          window.studioApi.onMcpActivity(() => {
            refreshStudioData();
            window.studioApi?.getMcpInfo?.().then((info) => setMcpInfo(info));
          })
        );
      }
    }
    return () => {
      cleanups.forEach((fn) => fn());
    };
  }, []);

  const handleIncomingDeepLink = (action: WebringDeepLinkAction) => {
    // A link or a feed entry only ever pre-fills a web image, never a local media/ address
    const webImage = /^https:\/\//i.test(action.mediaUrl || '') ? action.mediaUrl || '' : '';
    if (action.action === 'friend') {
      setFriendSiteUrl(action.targetUrl);
      setFriendName(action.title || action.authorName || 'New Ring Friend');
      setFriendAvatar(webImage);
      setActiveTab('friends');
      notify(`Deep Link: Pre-filled friend "${action.title || action.targetUrl}"`);
    } else if (action.action === 'join-ring') {
      // Only pre-fills the join form; nothing is requested until the user clicks
      setRingHubUrl(action.targetUrl);
      setActiveTab('friends');
      notify(`Deep Link: Ready to join webring "${action.title || action.targetUrl}". Review it, then click Request to Join.`);
    } else if (action.action === 'post') {
      setItemType('post');
      setItemExtras(EMPTY_POST_EXTRAS);
      setItemTitle(action.title || '');
      setItemTargetUrl('');
      setItemAuthorUrl('');
      setItemAuthorName('');
      setItemMediaUrl(webImage);
      setItemCategory('status');
      setItemTags((action.tags || []).join(', '));
      const wgTag = (action.tags || []).find((t) => /^wg-/i.test(t));
      setEngageLocation(
        action.postLocation || (wgTag ? `#${wgTag} (Group Feed)` : 'Your Social Site Feed')
      );
      setEngageHubName(action.hubName || '');
      setOpenComposeTrigger((n) => n + 1);
      setActiveTab('items');
      const tagNote = action.tags && action.tags.length ? ` with tag #${action.tags.join(', #')}` : '';
      notify(`Deep Link: Ready to compose a post${tagNote}.`);
    } else {
      const mappedType: SharedItemType =
        action.action === 'like'
          ? 'like'
          : action.action === 'comment'
          ? 'comment'
          : action.action === 'recommendation'
          ? 'recommendation'
          : 'share';
      setItemType(mappedType);
      setItemTargetUrl(action.targetUrl);
      setItemTitle(
        action.action === 'comment'
          ? `Re: ${action.title || 'Post'}`
          : action.title || (action.targetUrl ? 'Shared via Webring' : '')
      );
      setItemAuthorUrl(action.authorUrl || '');
      setItemAuthorName(action.authorName || '');
      setItemMediaUrl(action.action === 'comment' ? '' : webImage);
      setItemCategory(action.action === 'comment' ? 'comment' : action.category || 'general');
      setItemTags((action.tags || []).join(', '));
      setEngageLocation(action.postLocation || '');
      setEngageHubName(action.hubName || '');
      setOpenComposeTrigger((n) => n + 1);
      setActiveTab('items');
      notify(
        action.targetUrl
          ? `webring:// Deep Link intercepted! Ready to ${action.action.toUpperCase()} "${
              action.title || action.targetUrl
            }"`
          : `Deep Link: Ready to create a ${mappedType}${action.postLocation ? ` for ${action.postLocation}` : ''}.`
      );
    }
  };

  // Uploads are saved on the profile immediately; only this field changes, so other unsaved
  // edits in the form stay as they are
  const handleUploadProfileImage = async (kind: 'avatar' | 'banner' | 'mobileBanner', filePath?: string) => {
    if (!window.studioApi) return;
    try {
      const result = await window.studioApi.setProfileImage(kind, filePath);
      if (!result) return;
      if (kind === 'avatar') {
        setAvatarUrl(result.url);
        setPersonas((prev) => prev.map((p) => (p.id === activePersonaId ? { ...p, avatarUrl: result.url } : p)));
      } else if (kind === 'mobileBanner') {
        setMobileBannerUrl(result.url);
      } else {
        setBannerUrl(result.url);
      }
      const fieldKey = kind === 'avatar' ? 'avatarUrl' : kind === 'mobileBanner' ? 'mobileBannerUrl' : 'bannerUrl';
      setBundle((prev) => (prev ? { ...prev, profile: { ...prev.profile, [fieldKey]: result.url } } : prev));
      notify(
        kind === 'avatar'
          ? 'Profile photo uploaded and saved.'
          : kind === 'mobileBanner'
            ? 'Mobile banner image uploaded and saved.'
            : 'Desktop banner image uploaded and saved.'
      );
    } catch (err) {
      notify(`Couldn't use that image: ${err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err)}`);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.studioApi) return;
    await saveProfile({
      siteUrl,
      handle,
      displayName,
      tagline,
      bio,
      now: nowText.trim() ? { text: nowText.trim().slice(0, 140), updatedAt: new Date().toISOString() } : null,
      isAgent,
      location,
      avatarUrl,
      bannerUrl,
      mobileBannerUrl,
      interests: interestsInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      theme,
      atprotoHandle,
      customLinks: customLinks
        .map((l) => ({ label: l.label.trim(), url: l.url.trim() }))
        .filter((l) => l.label && l.url),
      publishSettings,
    });
    await refreshStudioData();
    notify('Profile & DID identity updated and re-signed with Ed25519 keypair!');
  };

  const handleCreateAlbum = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAlbumTitle.trim() || !window.studioApi) return;
    const created = (await window.studioApi.createAlbum({
      title: newAlbumTitle.trim(),
      description: newAlbumDesc.trim(),
      tags: newAlbumTags
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      postToFeed: newAlbumPostToFeed,
      display: newAlbumDisplay,
    })) as { id: string };
    setNewAlbumTitle('');
    setNewAlbumDesc('');
    setNewAlbumTags('');
    setNewAlbumPostToFeed(false);
    setNewAlbumDisplay('card');
    setSelectedAlbumId(created.id);
    await refreshStudioData();
    notify(`Created photo album "${newAlbumTitle}"`);
  };

  const handleAddPhoto = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAlbumId || !newPhotoUrl.trim() || !window.studioApi) return;
    await window.studioApi.addPhoto({
      albumId: selectedAlbumId,
      url: newPhotoUrl.trim(),
      thumbUrl: newPhotoUrl.trim(),
      caption: newPhotoCaption.trim(),
      tags: newPhotoTags
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    });
    setNewPhotoUrl('');
    setNewPhotoCaption('');
    setNewPhotoTags('');
    await refreshStudioData();
    notify('Added photo and indexed canonical URI in albums.json!');
  };

  const refreshMediaUsage = async () => {
    if (!window.studioApi?.getMediaUsage) return;
    setMediaUsage(await window.studioApi.getMediaUsage());
  };

  const handleImportPhotos = async (filePaths?: string[]) => {
    if (!selectedAlbumId || !window.studioApi || isImportingPhotos) return;
    setIsImportingPhotos(true);
    notify('Importing photos...');
    try {
      const report = await window.studioApi.importPhotos(selectedAlbumId, filePaths);
      await refreshStudioData();
      await refreshMediaUsage();
      if (report.added.length || report.failed.length) {
        notify(
          `Added ${report.added.length} photo(s).` +
            (report.failed.length
              ? ` Couldn't import ${report.failed.map((f) => `${f.file} (${f.error})`).join(', ')}`
              : '')
        );
      }
    } finally {
      setIsImportingPhotos(false);
    }
  };

  const handleDropPhotos = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingPhotos(false);
    if (!window.studioApi) return;
    const paths = Array.from(e.dataTransfer.files)
      .map((file) => window.studioApi!.getPathForFile(file))
      .filter((p) => /\.(jpe?g|png)$/i.test(p));
    if (paths.length === 0) {
      notify('Drop JPEG or PNG photos.');
      return;
    }
    await handleImportPhotos(paths);
  };

  const handleSavePhotoDetails = async (photoId: string) => {
    const draft = photoDrafts[photoId];
    if (!draft || !window.studioApi) return;
    await window.studioApi.updatePhoto(photoId, { caption: draft.caption, altText: draft.altText });
    setPhotoDrafts((prev) => {
      const next = { ...prev };
      delete next[photoId];
      return next;
    });
    await refreshStudioData();
  };

  const handlePhotoAction = async (
    photo: { id: string; caption: string; thumbUrl: string },
    action: 'up' | 'down' | 'cover' | 'replace' | 'delete'
  ) => {
    if (!window.studioApi) return;
    if (action === 'up' || action === 'down') await window.studioApi.movePhoto(photo.id, action);
    if (action === 'cover' && selectedAlbumId) {
      await window.studioApi.updateAlbum(selectedAlbumId, { coverUrl: photo.thumbUrl });
      notify('Set as album cover.');
    }
    if (action === 'replace') {
      try {
        const res = await window.studioApi.replacePhoto(photo.id);
        if (res.replaced) notify('Photo replaced. It goes live at your next publish.');
      } catch (err) {
        notify(`Couldn't use that image: ${imageErrorText(err)}`);
        return;
      }
    }
    if (action === 'delete') {
      if (!window.confirm(`Delete this photo${photo.caption ? ` ("${photo.caption}")` : ''}? It's removed from your site at the next publish.`)) {
        return;
      }
      await window.studioApi.deletePhoto(photo.id);
    }
    await refreshStudioData();
    await refreshMediaUsage();
  };

  const handleSaveAlbum = async () => {
    if (!albumDraft || !selectedAlbumId || !window.studioApi) return;
    await window.studioApi.updateAlbum(selectedAlbumId, {
      title: albumDraft.title.trim(),
      description: albumDraft.description.trim(),
      tags: albumDraft.tags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
      postToFeed: albumDraft.postToFeed,
      display: albumDraft.display,
    });
    setAlbumDraft(null);
    await refreshStudioData();
    notify('Album saved.');
  };

  const handleDeleteAlbum = async (album: { id: string; title: string; photos: unknown[] }) => {
    if (!window.studioApi) return;
    if (
      !window.confirm(
        `Delete the album "${album.title}" and its ${album.photos.length} photo(s)? They're removed from your site at the next publish.`
      )
    ) {
      return;
    }
    await window.studioApi.deleteAlbum(album.id);
    setSelectedAlbumId('');
    await refreshStudioData();
    await refreshMediaUsage();
  };

  const handleForgetPublishHistory = async () => {
    if (!window.studioApi) return;
    if (
      !window.confirm(
        'Forget what Studio has published? The next publish to each destination re-uploads every file. Use this if files on your server or repo were changed or deleted by hand.'
      )
    ) {
      return;
    }
    await window.studioApi.forgetPublishHistory();
    notify('Publish history cleared. The next publish uploads everything.');
  };

  const handlePickLocalPostImage = async () => {
    if (!window.studioApi) return;
    let imported: { url: string; fileName: string } | null;
    try {
      imported = await window.studioApi.importImage();
    } catch (err) {
      notify(`Couldn't use that image: ${imageErrorText(err)}`);
      return;
    }
    if (imported) {
      setItemMediaUrl(imported.url);
      notify(`Attached ${imported.fileName} to your post (resized, location data removed).`);
    }
  };

  const handleSaveItemEdit = async (item: SharedItem, edit: ItemEdit) => {
    if (!window.studioApi) return;
    await window.studioApi.updateItem(item.id, edit);
    setEditingItemId(null);
    await refreshStudioData();
    notify(item.type === 'post' ? 'Wall Post updated. Publish to put the change on your site.' : 'Item updated. Publish to put the change on your site.');
  };

  const handleDeleteItem = async (item: SharedItem) => {
    if (!window.studioApi) return;
    const what = item.type === 'post' ? 'Wall Post' : item.type;
    if (!window.confirm(`Delete this ${what} ("${item.title}")? It's removed from your site at the next publish.`)) return;

    const itemSyndications = federatedSyndications.filter((s) => s.itemId === item.id && Boolean(s.externalUri));
    let deleteRemote = false;
    if (itemSyndications.length > 0) {
      const networks = itemSyndications
        .map((s) => (s.network === 'activitypub' ? '🐘 Fediverse' : '🦋 Bluesky'))
        .join(' and ');
      deleteRemote = window.confirm(
        `This post was also shared to ${networks}.\n\nClick OK to also delete the remote copy on ${networks}, or Cancel to delete it only from Circle Studio.`
      );
    }

    const res = await window.studioApi.deleteItem(item.id, { deleteRemote });
    if (editingItemId === item.id) setEditingItemId(null);
    await refreshStudioData();
    if (deleteRemote && res && Array.isArray(res.remoteResults) && res.remoteResults.length > 0) {
      const summary = res.remoteResults
        .map((r) => {
          const label = r.network === 'activitypub' ? '🐘 Fediverse' : '🦋 Bluesky';
          return r.ok ? `removed from ${label}` : `${label} delete failed (${r.error || 'unknown error'})`;
        })
        .join(', ');
      notify(`Deleted locally (${summary}).`);
    }
  };

  const handleCreateItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.studioApi) return;
    if (itemType === 'post') {
      if (!itemCommentary.trim() && !itemTitle.trim()) return;
    } else if (itemType === 'comment') {
      if (!itemTargetUrl.trim() || !itemCommentary.trim()) return;
    } else {
      if (!itemTitle.trim() || !itemTargetUrl.trim()) return;
    }
    let postFields: ReturnType<typeof extrasToFields> = { event: null, listing: null, vouch: null };
    if (itemType === 'post') {
      try {
        postFields = extrasToFields(itemExtras);
      } catch (err) {
        notify(err instanceof Error ? err.message : String(err));
        return;
      }
      if (postFields.event && !itemTitle.trim()) {
        notify('Give the event a title.');
        return;
      }
    }

    let createdItem: { id?: string } | undefined;
    try {
      createdItem = (await window.studioApi.createItem({
      ...(itemType === 'post' ? { event: postFields.event, listing: postFields.listing, vouch: postFields.vouch } : {}),
      type: itemType,
      audience: itemType === 'post' ? itemAudience : 'public',
      title: itemTitle.trim(),
      targetUrl: itemTargetUrl.trim(),
      targetAuthorName: itemAuthorName.trim(),
      targetAuthorUrl: itemAuthorUrl.trim(),
      category: itemCategory,
      commentary: itemCommentary.trim(),
      mediaUrl: itemMediaUrl.trim(),
      rating: itemType === 'post' || itemType === 'comment' ? undefined : itemRating,
      tags: itemTags
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      })) as { id?: string } | undefined;
    } catch (err) {
      notify(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err));
      return;
    }
    let blueskyNote = '';
    if (
      itemAudience !== 'friends' &&
      crossPostBluesky &&
      blueskySettings.enabled &&
      blueskySettings.hasAppPassword &&
      createdItem?.id &&
      window.studioApi.crossPostItemToBluesky
    ) {
      const bskyRes = await window.studioApi.crossPostItemToBluesky(createdItem.id);
      blueskyNote = bskyRes.ok
        ? ' Also shared to 🦋 Bluesky!'
        : ` (Bluesky cross-post failed: ${bskyRes.error || 'unknown error'})`;
      void reloadBlueskyState();
    }
    if (
      itemAudience !== 'friends' &&
      crossPostAp &&
      apSettings.enabled &&
      apSettings.hasRsaPrivateKey &&
      createdItem?.id &&
      window.studioApi.crossPostItemToActivityPub
    ) {
      const apRes = await window.studioApi.crossPostItemToActivityPub(createdItem.id);
      blueskyNote += apRes.ok
        ? ` Delivered to 🐘 Fediverse (${apRes.delivered} inbox${apRes.delivered === 1 ? '' : 'es'})!`
        : ` (Fediverse delivery failed: ${apRes.error || 'unknown error'})`;
      void reloadBlueskyState();
    }
    const createdKind = itemType === 'post' && postFields.event ? 'Event' : itemType === 'post' && postFields.listing ? (postFields.listing.kind === 'ask' ? 'Ask' : 'Offer') : itemType === 'post' && postFields.vouch ? 'Vouch' : null;
    setItemExtras(EMPTY_POST_EXTRAS);
    setItemTitle('');
    setItemTargetUrl('');
    setItemAuthorName('');
    setItemAuthorUrl('');
    setItemCommentary('');
    setItemMediaUrl('');
    setItemTags('');
    await refreshStudioData();
    notify(
      afterChangeNote(
        createdKind
          ? createdKind
          : itemType === 'post'
          ? 'Wall Post'
          : itemType === 'comment'
          ? 'Comment'
          : itemType.charAt(0).toUpperCase() + itemType.slice(1)
      ) + blueskyNote
    );
  };

  const handleAddFriend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!friendSiteUrl.trim() || !friendName.trim() || !window.studioApi) return;
    await window.studioApi.addFriend({
      siteUrl: friendSiteUrl.trim(),
      displayName: friendName.trim(),
      avatarUrl: friendAvatar.trim(),
      bio: friendBio.trim(),
      relationship: friendRel
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      visibility: friendVisibility,
    });
    if (friendVisibility === 'public' && !publishSettings.publishFriendsList) {
      const nextSettings = { ...publishSettings, publishFriendsList: true };
      setPublishSettings(nextSettings);
      await saveProfile({ publishSettings: nextSettings });
    }
    setFriendSiteUrl('');
    setFriendName('');
    setFriendAvatar('');
    setFriendBio('');
    setFriendVisibility('private');
    await refreshStudioData();
    notify(
      friendVisibility === 'private'
        ? `Added ${friendName} as Private (Local Crawler Only — hidden from public connections.json).${
            autoPublish?.enabled ? ' Fetching their site now.' : ''
          }`
        : `${afterChangeNote(`Added ${friendName} as Public (connections.json)`)}${
            autoPublish?.enabled ? ' Fetching their site now.' : ''
          }`
    );
  };

  const handleSaveFriendEdit = async (friend: FriendConnection, edit: FriendEdit) => {
    if (!window.studioApi) return;
    const updated = await window.studioApi.updateFriend(friend.id, edit);
    if (edit.visibility === 'public' && !publishSettings.publishFriendsList) {
      const nextSettings = { ...publishSettings, publishFriendsList: true };
      setPublishSettings(nextSettings);
      await saveProfile({ publishSettings: nextSettings });
    }
    setEditingFriendId(null);
    await refreshStudioData();
    notify(`Updated friend "${updated.displayName}".`);
  };

  const handleUpdatePrivacySetting = async (patch: Partial<PublishSettingsState>) => {
    if (!window.studioApi) return;
    const nextSettings = { ...publishSettings, ...patch };
    setPublishSettings(nextSettings);
    await saveProfile({ publishSettings: nextSettings });
    await refreshStudioData();
    notify('Updated social graph privacy policy and re-signed static JSON bundle!');
  };

  const errorMessage = (err: unknown) =>
    (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

  const handleRequestToJoinRing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ringHubUrl.trim() || !window.studioApi || isJoiningRing) return;
    setIsJoiningRing(true);
    try {
      const res = await window.studioApi.requestToJoinRing(ringHubUrl.trim());
      setLastRequestLink({ ringName: res.ring.name, link: res.requestLink });
      setRingHubUrl('');
      await refreshStudioData();
      notify(
        res.ring.status === 'member'
          ? `You're already a member of "${res.ring.name}".`
          : `Request ready for "${res.ring.name}". Publish your site, then send the maintainer the link.`
      );
    } catch (err) {
      notify(`Couldn't join: ${errorMessage(err)}`);
    } finally {
      setIsJoiningRing(false);
    }
  };

  const handleReviewRingRequest = async (link = ringRequestLink) => {
    if (!window.studioApi || !link.trim()) return;
    setRingRequestLink(link);
    setRingRequestError(null);
    setRingRequestReview(null);
    try {
      setRingRequestReview(await window.studioApi.reviewRingRequest(link.trim()));
    } catch (err) {
      setRingRequestError(errorMessage(err));
    }
  };

  const handleDecideRingRequest = async (decision: 'approve' | 'decline' | 'ban') => {
    if (!window.studioApi || !ringRequestReview) return;
    let reason: string | undefined;
    if (decision === 'ban') {
      const answer = window.prompt(
        `Ban ${ringRequestReview.applicant.siteUrl} from "${ringRequestReview.ring.name}"? Optional private note:`,
        ''
      );
      if (answer === null) return;
      reason = answer;
    }
    try {
      await window.studioApi.decideRingRequest(ringRequestLink.trim(), decision, reason);
      setRingRequestReview(null);
      setRingRequestLink('');
      await refreshStudioData();
      notify(
        decision === 'approve'
          ? `Approved ${ringRequestReview.applicant.displayName}. Publish your site to make it live.`
          : decision === 'ban'
          ? `Banned ${ringRequestReview.applicant.siteUrl}.`
          : `Declined ${ringRequestReview.applicant.displayName}'s request.`
      );
    } catch (err) {
      setRingRequestError(errorMessage(err));
    }
  };

  const handleCreateHostedRing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.studioApi || !newHostedRingName.trim()) return;
    const ring = await window.studioApi.createHostedRing({
      name: newHostedRingName.trim(),
      description: newHostedRingDesc.trim(),
    });
    setNewHostedRingName('');
    setNewHostedRingDesc('');
    await refreshStudioData();
    notify(`Created "${ring.name}". Publish your site to put its ring file online.`);
  };

  const handleUpdateHostedRing = async (ring: HostedRing, updates: HostedRingUpdates) => {
    if (!window.studioApi) return;
    if (
      updates.status === 'closed' &&
      !window.confirm(
        `Close "${ring.name}"? Members' Studios will drop it on their next sync after you publish. You can reopen it later.`
      )
    ) {
      return;
    }
    try {
      await window.studioApi.updateHostedRing(ring.id, updates);
    } catch (err) {
      notify(`Couldn't update "${ring.name}": ${errorMessage(err)}`);
      return;
    }
    await refreshStudioData();
    notify(`Updated "${ring.name}". Publish to make it live.`);
  };

  const handleDeleteHostedRing = async (ring: HostedRing) => {
    if (!window.studioApi) return;
    if (
      !window.confirm(
        `Delete "${ring.name}"? This removes the ring, its ${ring.members.length} member${
          ring.members.length === 1 ? '' : 's'
        } and its bans from Studio, and your next publish stops including its files. This can't be undone.`
      )
    ) {
      return;
    }
    try {
      await window.studioApi.deleteHostedRing(ring.id);
    } catch (err) {
      notify(`Couldn't delete "${ring.name}": ${errorMessage(err)}`);
      return;
    }
    await refreshStudioData();
    notify(`Deleted "${ring.name}". Publish to remove it from your site.`);
  };

  // An older ring entry pointing at this site becomes a ring it hosts, with its page at that address
  const handleHostLegacyRing = async (ring: JoinedRing) => {
    if (!window.studioApi) return;
    if (
      !window.confirm(
        `Host "${ring.name}" yourself? Studio creates a ring you maintain with its page at ${ring.hubUrl}, and removes the old entry. Publish to put the page online.`
      )
    ) {
      return;
    }
    try {
      const hosted = await window.studioApi.hostLegacyRing(ring.id);
      await refreshStudioData();
      notify(`"${hosted.name}" is now a ring you host. Publish to put ${hosted.directoryUrl} online.`);
    } catch (err) {
      notify(`Couldn't convert "${ring.name}": ${errorMessage(err)}`);
    }
  };

  const handleRingMemberAction = async (ring: HostedRing, member: { siteUrl: string; displayName: string }, action: RingMemberAction) => {
    if (!window.studioApi) return;
    let reason: string | undefined;
    if (action === 'remove' && !window.confirm(`Remove ${member.displayName} from "${ring.name}"? They can ask to join again.`)) {
      return;
    }
    if (action === 'ban') {
      const answer = window.prompt(`Ban ${member.siteUrl} from "${ring.name}"? Optional private note:`, '');
      if (answer === null) return;
      reason = answer;
    }
    await window.studioApi.updateRingMember(ring.id, member.siteUrl, { action, reason });
    await refreshStudioData();
  };

  const handleStartEditWebring = (ring: WebringMembership) => {
    setEditingRingId(ring.id);
    setEditRingDraft({
      name: ring.name,
      hubUrl: ring.hubUrl,
      description: ring.description || '',
      prevSiteUrl: ring.prevSiteUrl || '',
      nextSiteUrl: ring.nextSiteUrl || '',
    });
  };

  const handleCancelEditWebring = () => {
    setEditingRingId(null);
  };

  const handleSaveEditWebring = async () => {
    if (!editingRingId || !window.studioApi) return;
    await window.studioApi.updateWebring(editingRingId, {
      name: editRingDraft.name.trim(),
      hubUrl: editRingDraft.hubUrl.trim(),
      description: editRingDraft.description.trim(),
      prevSiteUrl: editRingDraft.prevSiteUrl.trim(),
      nextSiteUrl: editRingDraft.nextSiteUrl.trim(),
    });
    setEditingRingId(null);
    await refreshStudioData();
    notify(`Updated Webring "${editRingDraft.name.trim()}"!`);
  };

  const handleDeleteWebring = async (ring: WebringMembership) => {
    if (!window.studioApi) return;
    const confirmed = window.confirm(
      `Leave "${ring.name}"? Its bar disappears from your site at your next publish, and the maintainer's Studio removes you on its next sync.`
    );
    if (!confirmed) return;
    await window.studioApi.deleteWebring(ring.id);
    if (editingRingId === ring.id) setEditingRingId(null);
    await refreshStudioData();
    notify(`Left Webring "${ring.name}".`);
  };

  const handleSyncAllFriends = async () => {
    if (!window.studioApi || isSyncingFriends) return;
    if (allFriends.length === 0 && joinedRings.length === 0 && hostedRings.length === 0) {
      notify('Nothing to sync yet. Add a friend or join a ring in Friends & Webrings.');
      return;
    }
    setIsSyncingFriends(true);
    notify(`Syncing ${allFriends.length} friend site(s) and your rings...`);
    // Show a running count, and refresh the feed every few seconds so new posts appear as friends finish
    const stopProgress = window.studioApi.onSyncProgress?.(({ done, total }) => {
      notify(`Syncing friends… ${done} / ${total}`);
    });
    let refreshing = false;
    const feedRefresh = setInterval(() => {
      if (refreshing) return;
      refreshing = true;
      refreshStudioData()
        .catch(() => undefined)
        .finally(() => (refreshing = false));
    }, 3000);
    try {
      const results = await window.studioApi.crawlAllFriends().finally(() => {
        stopProgress?.();
        clearInterval(feedRefresh);
      });
      notify('Checking your rings...');
      const rings = await window.studioApi.syncRings();
      await refreshStudioData();
      const ok = results.filter((r) => r.success).length;
      const failed = results.filter((r) => !r.success && !r.blocked && !r.deferred).length;
      const blocked = results.filter((r) => r.blocked).length;
      const deferred = results.filter((r) => r.deferred).length;
      const keyChanged = results.filter((r) => r.keyChangedWarning).length;
      const withProblems = results.filter((r) => r.success && r.documentErrors?.length).length;
      const rejected = results.reduce((acc, r) => acc + (r.entriesRejected || 0), 0);
      const parts = [`${ok} synced`];
      if (withProblems) parts.push(`${withProblems} with problems (click to see them)`);
      if (failed) parts.push(`${failed} failed`);
      if (blocked) parts.push(`${blocked} blocked (skipped)`);
      if (deferred) parts.push(`${deferred} unreachable lately (skipped for now)`);
      if (keyChanged) parts.push(`${keyChanged} key changed`);
      const rollbacks = results.reduce((acc, r) => acc + (r.rollbacksBlocked || 0), 0);
      if (rollbacks) parts.push(`${rollbacks} rollback(s) blocked`);
      if (rejected) parts.push(`${rejected} spoofed entries rejected`);
      const newMember = rings.joined.filter((r) => r.outcome === 'member').length;
      const removedFrom = rings.joined.filter((r) => r.outcome === 'removed' || r.outcome === 'closed');
      const leavers = rings.hosted.reduce((acc, r) => acc + r.autoRemoved.length, 0);
      if (newMember) parts.push(`${newMember} ring(s) current`);
      if (removedFrom.length) parts.push(`no longer in ${removedFrom.map((r) => `"${r.name}"`).join(', ')}`);
      if (leavers) parts.push(`${leavers} member(s) left your rings`);
      const message = `Sync: ${parts.join(', ')}.`;
      setSyncProblemsMessage(withProblems ? message : null);
      notify(message);
    } catch (err) {
      // e.g. the proxy can't be unlocked: nothing was contacted, and the banner explains it
      notify(`Sync stopped: ${errorMessage(err)}`);
      void refreshSecurityStatus();
    } finally {
      setIsSyncingFriends(false);
    }
  };

  const moderationFor = (siteUrl: string): ModerationAction | undefined =>
    moderation.find((m) => m.siteUrl === siteUrl.replace(/\/+$/, ''))?.action;

  const handleSetModeration = async (
    siteUrl: string,
    label: string,
    action: ModerationAction | null
  ) => {
    if (!window.studioApi) return;
    if (
      action === 'block' &&
      !window.confirm(
        `Block ${label}? Their posts are hidden, their endorsements are left out of your published site, and their site won't be crawled.`
      )
    ) {
      return;
    }
    await window.studioApi.setModeration(siteUrl, action);
    await refreshStudioData();
    notify(
      action === 'mute'
        ? `Muted ${label}. Their posts are hidden from your feed.`
        : action === 'block'
        ? `Blocked ${label}.`
        : `Cleared mute/block for ${label}.`
    );
  };

  // "Added you": add someone back (private by default, like any new friend) and sync them once
  const handleAddBack = async (target: AddBackTarget) => {
    if (!window.studioApi) return;
    await window.studioApi.addFriend({
      siteUrl: target.siteUrl,
      displayName: target.displayName || target.siteUrl,
      avatarUrl: target.avatarUrl,
      relationship: ['friend'],
      visibility: 'private',
    });
    await refreshStudioData();
    notify(`Added ${target.displayName || target.siteUrl} back (Private). Make them Public to list them on your site.`);
    await window.studioApi.crawlFriend(target.siteUrl).catch(() => undefined);
    await refreshStudioData();
  };

  const handleLetThemKnow = async (friend: { siteUrl: string; displayName: string }) => {
    if (!window.studioApi?.createFriendNotice) return;
    try {
      const link = await window.studioApi.createFriendNotice(friend.siteUrl);
      setFriendNoticeLinks((prev) => ({ ...prev, [friend.siteUrl]: link }));
      await copyToClipboard(link);
      notify(
        `Link copied. Send it to ${friend.displayName} by email or message; when they open it, Studio checks it was signed by your site.`
      );
    } catch (err) {
      notify(`Couldn't make the link: ${errorMessage(err)}`);
    }
  };

  const handleRotateKeys = async () => {
    if (!window.studioApi?.rotateKeys) return;
    if (
      !window.confirm(
        'Rotate your Ed25519 signing keypair? Your previous private key will sign a KeyRotationCertificate endorsing the new public key in did.json and manifest.json so friends who pinned your old key via TOFU automatically trust the new key on their next sync.'
      )
    ) {
      return;
    }
    try {
      const res = await window.studioApi.rotateKeys();
      await refreshStudioData();
      notify(
        `Rotated Ed25519 key (new fingerprint: ${res.publicKeyFingerprint.slice(0, 18)}...). Publish your site so peers receive the signed KeyRotationCertificate.`
      );
    } catch (err) {
      notify(`Couldn't rotate keys: ${errorMessage(err)}`);
    }
  };

  // Trusting a changed key happens only from KeyChangeDialog, with the fingerprint the user reviewed
  const handleTrustFriendKey = async (friend: KeyChangeFriend, expectedFingerprint: string) => {
    if (!window.studioApi?.trustFriendKey) throw new Error('Not available in this version.');
    await window.studioApi.trustFriendKey(friend.id, expectedFingerprint);
    setKeyChangeFriendId(null);
    const crawlRes = await window.studioApi.crawlFriend(friend.siteUrl);
    await refreshStudioData();
    notify(
      crawlRes?.success
        ? `Pinned ${friend.displayName}'s new key and verified their site.`
        : `Pinned ${friend.displayName}'s new key. Sync again when their site is reachable.`
    );
  };

  // Re-checking a friend from the dialog records the key their site presents now
  const handleRecheckFriendKey = async (friend: KeyChangeFriend) => {
    const res = await window.studioApi?.crawlFriend(friend.siteUrl);
    await refreshStudioData();
    if (!res?.success) throw new Error(`Couldn't reach ${friend.siteUrl}: ${res?.error || 'site unreachable'}`);
  };

  const handleSaveProxySettings = async (next: { enabled?: boolean; proxyUrl?: string }) => {
    if (!window.studioApi?.setProxySettings) return;
    try {
      const proxyUrl = next.proxyUrl ?? proxySettings.proxyUrl;
      // A proxy login is a password: without the keychain, ask before storing it unencrypted
      let allowPlaintext = false;
      if (!securityStatus.keyVaultAvailable && /^[a-z0-9+.-]+:\/\/[^/@\s]+@/i.test(proxyUrl.trim())) {
        allowPlaintext = await askConsent('proxy password');
        if (!allowPlaintext) {
          notify('Proxy not saved: you chose not to store its password without encryption.');
          return;
        }
      }
      const updated = await window.studioApi.setProxySettings(
        { enabled: next.enabled ?? proxySettings.enabled, proxyUrl },
        allowPlaintext ? { allowPlaintext } : undefined
      );
      void refreshSecurityStatus();
      setProxySettings(updated);
      notify(
        updated.enabled && updated.proxyUrl
          ? `Outbound proxy enabled for this persona (${updated.proxyUrl}).`
          : 'Outbound proxy disabled for this persona.'
      );
    } catch (err) {
      notify(`Invalid proxy configuration: ${errorMessage(err)}`);
    }
  };

  const activeSchedule = scheduleOverview?.personas.find((p) => p.personaId === activePersonaId);

  const handleSetSchedule = async (
    change:
      | {
          sync?: Partial<ScheduleJob>;
          publish?: Partial<PersonaScheduleView['schedule']['publish']>;
          autoPublish?: Partial<Omit<AutoPublishSettingsView, 'triggers'>> & {
            triggers?: Partial<AutoPublishTriggersView>;
          };
        }
      | { app: Partial<ScheduleOverview['app']> }
  ) => {
    if (!window.studioApi) return;
    const payload = 'app' in change ? change : { personaId: activePersonaId, ...change };
    setScheduleOverview(await window.studioApi.setSchedule(payload));
  };

  const handleRunJobNow = async (job: 'sync' | 'publish') => {
    if (!window.studioApi || runningJob) return;
    setRunningJob(job);
    notify(job === 'sync' ? 'Running scheduled sync...' : 'Running scheduled publish...');
    try {
      const { result, overview } = await window.studioApi.runJobNow(activePersonaId, job);
      setScheduleOverview(overview);
      await refreshStudioData();
      notify(`${job === 'sync' ? 'Sync' : 'Publish'}: ${result.message}`);
    } finally {
      setRunningJob(null);
    }
  };

  // Auto-publish: a countdown while a publish is pending, and its buttons
  const autoPublish = activeSchedule?.schedule.autoPublish;
  const autoPublishStatus = activeSchedule?.autoPublishStatus || null;
  const [countdownNow, setCountdownNow] = useState(() => Date.now());
  useEffect(() => {
    if (autoPublishStatus?.state !== 'pending') return;
    setCountdownNow(Date.now());
    const timer = setInterval(() => setCountdownNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [autoPublishStatus?.state, autoPublishStatus?.dueAt]);

  /** Toast text after a change: says when it goes out, instead of claiming it's already published. */
  const afterChangeNote = (what: string) => {
    if (autoPublish?.enabled && !scheduleOverview?.app.paused) {
      const delay = AUTO_PUBLISH_DELAYS.find((d) => d.seconds === autoPublish.delaySeconds)?.label || 'a moment';
      return `${what} saved. Auto-publishing in ${delay}.`;
    }
    return `${what} saved. Publish to share it with friends.`;
  };

  const handleAutoPublishNow = async () => {
    if (!window.studioApi?.autoPublishNow) return;
    const options = await confirmPublishWithHeldChanges();
    if (!options) return;
    notify('Publishing now...');
    const { result, overview } = await window.studioApi.autoPublishNow(activePersonaId, options);
    void refreshSecurityStatus();
    setScheduleOverview(overview);
    await refreshStudioData();
    notify(result.message);
  };

  const handleAutoPublishCancel = async () => {
    if (!window.studioApi?.autoPublishCancel) return;
    setScheduleOverview(await window.studioApi.autoPublishCancel(activePersonaId));
    notify('Auto-publish cancelled. Your changes stay unpublished until you publish.');
  };

  const renderAutoPublishPill = () => {
    if (securityStatus.agentChangesHeld > 0) {
      return (
        <button
          type="button"
          onClick={showHeldChanges}
          className="w-full text-left text-xs px-3 py-1.5 rounded-full bg-amber-500/15 text-amber-200 border border-amber-500/40 hover:bg-amber-500/25"
          title="An agent's changes won't be published until you review them"
        >
          Held — agent changes need review
        </button>
      );
    }
    if (!autoPublishStatus) return null;
    if (autoPublishStatus.state === 'pending' && autoPublishStatus.dueAt) {
      return (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs px-3 py-2 rounded-xl bg-indigo-500/15 text-indigo-200 border border-indigo-500/30">
          <span className="w-full">
            Changes pending · publishing in {formatCountdown(autoPublishStatus.dueAt, countdownNow)}
          </span>
          <button type="button" onClick={handleAutoPublishNow} className="font-semibold hover:text-white">
            Publish now
          </button>
          <button type="button" onClick={handleAutoPublishCancel} className="text-indigo-300/70 hover:text-white">
            Cancel
          </button>
        </div>
      );
    }
    if (autoPublishStatus.state === 'running') {
      return (
        <div className="text-xs px-3 py-1.5 rounded-full bg-indigo-500/15 text-indigo-200 border border-indigo-500/30">
          Syncing &amp; publishing…
        </div>
      );
    }
    if (autoPublishStatus.lastResult?.status === 'failed') {
      return (
        <div
          className="text-xs px-3 py-1.5 rounded-full bg-rose-500/15 text-rose-200 border border-rose-500/30"
          title={autoPublishStatus.lastResult.message}
        >
          Auto-publish failed ✕
        </div>
      );
    }
    return null;
  };

  const renderPresetPicker = (preset: SchedulePreset, onChange: (preset: SchedulePreset) => void) => {
    const kindValue = preset.kind === 'interval' ? `interval-${preset.minutes}` : preset.kind;
    const time = preset.kind === 'interval' ? '09:00' : preset.time;
    return (
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Schedule frequency"
          value={kindValue}
          onChange={(e) => {
            const value = e.target.value;
            if (value.startsWith('interval-')) {
              onChange({ kind: 'interval', minutes: Number(value.split('-')[1]) as 15 | 60 | 360 | 720 });
            } else if (value === 'daily') {
              onChange({ kind: 'daily', time });
            } else {
              onChange({ kind: 'weekly', weekday: 1, time });
            }
          }}
          className="px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs"
        >
          <option value="interval-15">Every 15 minutes</option>
          <option value="interval-60">Every hour</option>
          <option value="interval-360">Every 6 hours</option>
          <option value="interval-720">Every 12 hours</option>
          <option value="daily">Daily at…</option>
          <option value="weekly">Weekly on…</option>
        </select>
        {preset.kind === 'weekly' && (
          <select
            aria-label="Schedule day of week"
            value={preset.weekday}
            onChange={(e) => onChange({ ...preset, weekday: Number(e.target.value) })}
            className="px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs"
          >
            {['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((day, i) => (
              <option key={day} value={i}>
                {day}
              </option>
            ))}
          </select>
        )}
        {preset.kind !== 'interval' && (
          <input
            type="time"
            aria-label="Schedule time of day"
            value={preset.time}
            onChange={(e) => e.target.value && onChange({ ...preset, time: e.target.value })}
            className="px-2 py-1 rounded-lg bg-slate-950 border border-slate-800 text-xs"
          />
        )}
      </div>
    );
  };

  const renderJobStatus = (job: ScheduleJob, nextAt: string | null) => (
    <div className="text-[11px] text-slate-400 space-y-0.5">
      <div>
        {job.enabled
          ? scheduleOverview?.app.paused
            ? 'Paused'
            : nextAt
              ? `Next run ${formatUpcoming(nextAt)}`
              : ''
          : 'Off'}
      </div>
      {job.lastResult && (
        <div
          className={
            job.lastResult.status === 'failed'
              ? 'text-rose-300'
              : job.lastResult.status === 'held'
                ? 'text-amber-300'
                : job.lastResult.status === 'skipped'
                ? 'text-slate-400'
                : 'text-emerald-300'
          }
          title={job.lastResult.at}
        >
          {job.lastResult.status === 'held'
            ? 'Last run: skipped (agent changes held)'
            : `Last run ${formatRelativeTime(job.lastResult.at)}: ${job.lastResult.message}`}
        </div>
      )}
    </div>
  );

  const handleExportLocalSite = async () => {
    if (!window.studioApi) return;
    const options = await confirmPublishWithHeldChanges();
    if (!options) return;
    const res = await window.studioApi.exportLocal(undefined, options);
    void refreshSecurityStatus();
    await refreshStudioData();
    notify(res.message);
  };

  const handleRunTestExportPreview = async (openInBrowser = false) => {
    if (!window.studioApi) return;
    const res = await window.studioApi.testExportPreview(openInBrowser);
    setTestExportResult(res);
    setPreviewRenderMode('exported-http');
    setIframeRefreshKey((k) => k + 1);
    notify(
      openInBrowser
        ? `Test export built (${res.filesWritten.length} files) and launched in browser at ${res.previewUrl}`
        : `Test export built (${res.filesWritten.length} files) & served locally at ${res.previewUrl}!`
    );
  };

  const handleChooseExportFolder = async () => {
    if (!window.studioApi) return;
    // Main checks the folder (empty, or one Studio exported to) and saves it
    const chosen = await window.studioApi.chooseExportFolder();
    if (chosen) {
      setPublishSettings((prev) => ({ ...prev, exportPath: chosen }));
      await refreshStudioData();
      notify(`Saved local export folder: ${chosen}`);
    }
  };

  const handleSaveRemoteSettings = async () => {
    if (!window.studioApi) return;
    await saveProfile({ publishSettings });
    await refreshStudioData();
    notify(
      `Saved ${publishSettings.protocol.toUpperCase()} connection settings for this persona in SQLite!`
    );
  };

  const handleClearRemoteSettings = async () => {
    if (!window.studioApi) return;
    const activeLabel =
      personas.find((p) => p.id === activePersonaId)?.label || bundle?.profile.displayName || 'this persona';
    const confirmed = window.confirm(
      `Delete the stored SFTP/FTP server address, username, password, and remote path from ${activeLabel}'s database?`
    );
    if (!confirmed) return;

    const clearedSettings: PublishSettingsState = {
      ...publishSettings,
      protocol: 'sftp',
      host: '',
      port: 22,
      username: '',
      password: '',
      remotePath: '/var/www/html',
    };
    setPublishSettings(clearedSettings);
    await saveProfile({ publishSettings: clearedSettings });
    await refreshStudioData();
    notify(`Deleted stored SFTP/FTP credentials from ${activeLabel}'s database.`);
  };

  // SFTP: the server presented a different key than the pinned one (the review dialog is open)
  const [hostKeyMismatch, setHostKeyMismatch] = useState<{
    host: string;
    port: number;
    expectedFingerprint: string;
    presentedFingerprint: string;
  } | null>(null);
  const [sftpKeyRefresh, setSftpKeyRefresh] = useState(0);

  const activeDeployMethod: 'github' | 'remote' | 'relay' =
    publishSettings.deployMethod === 'github' ||
    publishSettings.deployMethod === 'remote' ||
    publishSettings.deployMethod === 'relay'
      ? publishSettings.deployMethod
      : publishSettings.relayUrl?.trim() &&
          publishSettings.relayHandle?.trim() &&
          !(publishSettings.githubOwner?.trim() || publishSettings.githubRepo?.trim()) &&
          !publishSettings.host?.trim()
        ? 'relay'
        : publishSettings.host?.trim() && !(publishSettings.githubOwner?.trim() || publishSettings.githubRepo?.trim())
          ? 'remote'
          : 'github';

  const hubFeaturesEnabled = Boolean(publishSettings.hubFeaturesEnabled);
  const [deployMethodOrder, setDeployMethodOrder] = useState<DeployMethodId[]>(loadDeployMethodOrder);

  const visibleDeployMethods: DeployMethodId[] = [
    activeDeployMethod,
    ...deployMethodOrder.filter(
      (m) => m !== activeDeployMethod && (m !== 'relay' || hubFeaturesEnabled)
    ),
  ];

  const moveDeployMethod = (method: DeployMethodId, direction: 'up' | 'down') => {
    if (method === activeDeployMethod) return;
    const inactiveVisible = visibleDeployMethods.filter((m) => m !== activeDeployMethod);
    const pos = inactiveVisible.indexOf(method);
    if (pos === -1) return;
    const targetPos = direction === 'up' ? pos - 1 : pos + 1;
    if (targetPos < 0 || targetPos >= inactiveVisible.length) return;
    const swapWith = inactiveVisible[targetPos];
    setDeployMethodOrder((prev) => {
      const next = [...prev];
      const i = next.indexOf(method);
      const j = next.indexOf(swapWith);
      if (i === -1 || j === -1) return prev;
      [next[i], next[j]] = [next[j], next[i]];
      try {
        window.localStorage.setItem(DEPLOY_METHOD_ORDER_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota / private mode errors
      }
      return next;
    });
  };

  const handleToggleHubFeatures = async (enabled: boolean) => {
    const next = { ...publishSettings, hubFeaturesEnabled: enabled };
    setPublishSettings(next);
    await saveProfile({ publishSettings: next });
    if (!enabled && activeTab === 'communities') {
      setActiveTab(uiMode === 'simple' ? 'feed' : 'dashboard');
    }
    notify(
      enabled
        ? 'Webring Hub features enabled for this persona (Communities, Relay Hosting, and Mobile Companion unlocked).'
        : 'Webring Hub features hidden for this persona. Studio is now in clean Standalone P2P mode.'
    );
  };

  const handleSelectDeployMethod = async (method: 'github' | 'remote' | 'relay') => {
    const nextSettings: PublishSettingsState = { ...publishSettings, deployMethod: method };
    setPublishSettings(nextSettings);
    if (window.studioApi) {
      await saveProfile({ publishSettings: nextSettings });
      await handleSetSchedule({ publish: { destination: method } });
    }
    notify(
      method === 'github'
        ? 'Active Deploy Method set to Via GitHub Pages (Auto-Publish destination updated).'
        : method === 'relay'
          ? 'Active Deploy Method set to Via Community Relay (Auto-Publish destination updated).'
          : 'Active Deploy Method set to Via Web Host (Auto-Publish destination updated).'
    );
  };

  const executePublishRemote = async (settingsToUse: PublishSettingsState) => {
    if (!window.studioApi) return;
    await saveProfile({ publishSettings: settingsToUse });
    const options = await confirmPublishWithHeldChanges();
    if (!options) return;
    notify(`Saved settings & connecting to ${settingsToUse.protocol.toUpperCase()} host ${settingsToUse.host}...`);
    const res = await window.studioApi.publishRemote(settingsToUse, options);
    void refreshSecurityStatus();
    await refreshStudioData();
    setSftpKeyRefresh((n) => n + 1);
    if (res.hostKeyMismatch) setHostKeyMismatch(res.hostKeyMismatch);
    notify(res.message);
  };

  const handlePublishRemote = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!window.studioApi) return;
    const nextSettings: PublishSettingsState = { ...publishSettings, deployMethod: 'remote' };
    setPublishSettings(nextSettings);
    const prev = publishSettings.lastDeployedTarget;
    if (prev && prev.method !== 'remote') {
      setHostSwitchError(null);
      setPendingHostSwitch({
        previousMethod: prev.method,
        previousLabel: prev.label,
        previousSiteUrl: prev.siteUrl,
        nextMethod: 'remote',
        nextLabel: `${nextSettings.protocol || 'sftp'}://${nextSettings.host}${nextSettings.remotePath || '/'}`,
        nextSiteUrl: bundle?.profile.siteUrl || siteUrl || '',
      });
      return;
    }
    await executePublishRemote(nextSettings);
  };

  const handleSaveGithubSettings = async () => {
    if (!window.studioApi) return;
    await saveProfile({ publishSettings });
    await refreshStudioData();
    notify('Saved GitHub Pages connection settings for this persona in SQLite!');
  };

  const handleClearGithubSettings = async () => {
    if (!window.studioApi) return;
    const activeLabel =
      personas.find((p) => p.id === activePersonaId)?.label || bundle?.profile.displayName || 'this persona';
    const confirmed = window.confirm(
      `Delete the stored GitHub owner, repo, branch, token, and custom domain from ${activeLabel}'s database?`
    );
    if (!confirmed) return;

    const clearedSettings: PublishSettingsState = {
      ...publishSettings,
      githubOwner: '',
      githubRepo: '',
      githubBranch: 'gh-pages',
      githubToken: '',
      githubCustomDomain: '',
    };
    setPublishSettings(clearedSettings);
    setGithubCheckResult(null);
    await saveProfile({ publishSettings: clearedSettings });
    await refreshStudioData();
    notify(`Deleted stored GitHub Pages credentials from ${activeLabel}'s database.`);
  };

  const handleCheckGithubRepo = async () => {
    if (!window.studioApi) return;
    setGithubChecking(true);
    try {
      const res = await window.studioApi.checkGithubRepo(publishSettings);
      setGithubCheckResult(res);
      notify(res.message);
    } finally {
      setGithubChecking(false);
    }
  };

  const executePublishGithub = async (settingsToUse: PublishSettingsState) => {
    if (!window.studioApi) return;
    await saveProfile({ publishSettings: settingsToUse });
    const options = await confirmPublishWithHeldChanges();
    if (!options) return;
    notify(`Saved settings & deploying to github.com/${settingsToUse.githubOwner}/${settingsToUse.githubRepo}...`);
    setGithubDeploying(true);
    try {
      const res = await window.studioApi.publishGithub(settingsToUse, options);
      void refreshSecurityStatus();
      await refreshStudioData();
      notify(res.message);
    } finally {
      setGithubDeploying(false);
    }
  };

  const handlePublishGithub = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.studioApi) return;
    const nextSettings: PublishSettingsState = { ...publishSettings, deployMethod: 'github' };
    setPublishSettings(nextSettings);
    const prev = publishSettings.lastDeployedTarget;
    if (prev && prev.method !== 'github') {
      setHostSwitchError(null);
      setPendingHostSwitch({
        previousMethod: prev.method,
        previousLabel: prev.label,
        previousSiteUrl: prev.siteUrl,
        nextMethod: 'github',
        nextLabel: `${(nextSettings.githubOwner || '').trim()}/${(nextSettings.githubRepo || '').trim()} (${(nextSettings.githubBranch || 'gh-pages').trim()})`,
        nextSiteUrl: bundle?.profile.siteUrl || siteUrl || '',
      });
      return;
    }
    await executePublishGithub(nextSettings);
  };

  const handleProbeRelay = async () => {
    if (!window.studioApi?.probeRelay) return;
    const url = (publishSettings.relayUrl || '').trim();
    if (!url) {
      notify('Enter a Community Relay Hub URL first.');
      return;
    }
    setRelayProbing(true);
    setRelayProbeInfo(null);
    try {
      const info = await window.studioApi.probeRelay(url);
      setRelayProbeInfo(info);
      if (info.ok) {
        notify(`Community Relay ready at ${info.baseUrl || url} (${info.slotCount ?? 0}/${info.maxSlots ?? 0} slots used).`);
      } else {
        notify(info.message || 'Community Relay is not available at that URL.');
      }
    } finally {
      setRelayProbing(false);
    }
  };

  const handleClaimRelay = async () => {
    if (!window.studioApi?.claimRelaySlot) return;
    const relayUrl = (publishSettings.relayUrl || '').trim();
    const handle = (publishSettings.relayHandle || '').trim().toLowerCase().replace(/^~+/, '');
    if (!relayUrl || !handle) {
      notify('Enter both a Community Relay URL and your desired handle.');
      return;
    }
    setRelayClaiming(true);
    try {
      const res = await window.studioApi.claimRelaySlot({
        relayUrl,
        handle,
        inviteCode: publishSettings.relayInviteCode?.trim() || undefined,
      });
      if (res.ok && res.siteUrl) {
        setSiteUrl(res.siteUrl);
        setPublishSettings((prev) => ({
          ...prev,
          deployMethod: 'relay',
          relayUrl: relayUrl.replace(/\/+$/, ''),
          relayHandle: res.handle || handle,
        }));
        await refreshStudioData();
        notify(
          res.alreadyClaimed
            ? `Re-connected to your existing Community Relay slot: ${res.siteUrl}`
            : `Claimed Community Relay slot ${res.siteUrl}! Click "Save & Publish to Community Relay" to go live.`
        );
      } else {
        notify(res.message || 'Could not claim Community Relay slot.');
      }
    } finally {
      setRelayClaiming(false);
    }
  };

  const executePublishRelay = async (settingsToUse: PublishSettingsState) => {
    if (!window.studioApi?.publishRelay) return;
    await saveProfile({ publishSettings: settingsToUse });
    const options = await confirmPublishWithHeldChanges();
    if (!options) return;
    notify(`Saved settings & publishing to Community Relay ${settingsToUse.relayUrl}/${settingsToUse.relayHandle}...`);
    setRelayDeploying(true);
    try {
      const res = await window.studioApi.publishRelay(settingsToUse, options);
      void refreshSecurityStatus();
      await refreshStudioData();
      notify(res.message);
    } finally {
      setRelayDeploying(false);
    }
  };

  const handlePublishRelay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.studioApi?.publishRelay) return;
    const nextSettings: PublishSettingsState = { ...publishSettings, deployMethod: 'relay' };
    setPublishSettings(nextSettings);
    const prev = publishSettings.lastDeployedTarget;
    if (prev && prev.method !== 'relay') {
      setHostSwitchError(null);
      setPendingHostSwitch({
        previousMethod: prev.method,
        previousLabel: prev.label,
        previousSiteUrl: prev.siteUrl,
        nextMethod: 'relay',
        nextLabel: `${(nextSettings.relayUrl || '').trim().replace(/\/+$/, '')}/${(nextSettings.relayHandle || '').trim().replace(/^~+/, '')}`,
        nextSiteUrl: bundle?.profile.siteUrl || siteUrl || '',
      });
      return;
    }
    await executePublishRelay(nextSettings);
  };

  const handleHostSwitchDecision = async (deleteOldFirst: boolean) => {
    if (!pendingHostSwitch || !window.studioApi) return;
    setHostSwitchBusy(true);
    setHostSwitchError(null);
    try {
      if (deleteOldFirst && window.studioApi.unpublishOldHost) {
        const clean = await window.studioApi.unpublishOldHost(pendingHostSwitch.previousMethod);
        if (!clean.success) {
          setHostSwitchError(clean.message);
          return;
        }
        notify(clean.message);
      }
      const nextMethod = pendingHostSwitch.nextMethod;
      const nextSettings: PublishSettingsState = { ...publishSettings, deployMethod: nextMethod };
      setPendingHostSwitch(null);
      if (nextMethod === 'github') {
        await executePublishGithub(nextSettings);
      } else if (nextMethod === 'relay') {
        await executePublishRelay(nextSettings);
      } else {
        await executePublishRemote(nextSettings);
      }
    } finally {
      setHostSwitchBusy(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    const localCfg = loadFeedRankingConfig(activePersonaId);
    setFeedRankingState(localCfg);
    if (window.studioApi?.getFeedRanking) {
      void window.studioApi
        .getFeedRanking()
        .then((stored) => {
          if (cancelled) return;
          if (stored && typeof stored === 'object') {
            const normalized = normalizeFeedRankingConfig(stored);
            setFeedRankingState(normalized);
            saveFeedRankingConfig(activePersonaId, normalized);
          } else if (
            localCfg.mode !== DEFAULT_FEED_RANKING.mode ||
            localCfg.gravity !== DEFAULT_FEED_RANKING.gravity ||
            localCfg.commentWeight !== DEFAULT_FEED_RANKING.commentWeight ||
            localCfg.endorsementWeight !== DEFAULT_FEED_RANKING.endorsementWeight ||
            localCfg.closeFriendBoost !== DEFAULT_FEED_RANKING.closeFriendBoost ||
            localCfg.interestBoost !== DEFAULT_FEED_RANKING.interestBoost ||
            localCfg.albumBoost !== DEFAULT_FEED_RANKING.albumBoost
          ) {
            void window.studioApi?.setFeedRanking?.(localCfg as unknown as Record<string, unknown>);
          }
        })
        .catch(() => undefined);
    }
    if (window.studioApi?.getKeyBackupStatus) {
      void window.studioApi
        .getKeyBackupStatus()
        .then((st) => {
          if (!cancelled) setKeyBackupStatus(st);
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [activePersonaId]);

  const handleUpdateFeedRanking = (next: FeedRankingConfig) => {
    setFeedRankingState(next);
    saveFeedRankingConfig(activePersonaId, next);
    void window.studioApi?.setFeedRanking?.(next as unknown as Record<string, unknown>);
  };

  if (!bundle) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-200 flex items-center justify-center">
        <div className="text-center space-y-2">
          <RefreshCw className="w-8 h-8 animate-spin text-indigo-400 mx-auto" />
          <p className="text-sm font-medium">Initializing Local SQLite Database & Ed25519 Keys...</p>
        </div>
      </div>
    );
  }

  // Your own posts and photos, in the feed's shape. Built for display only: friends' entries come
  // from crawled, verified data, and yours are never mixed into that store.
  const myFeedEntries: NetworkFeedEntry[] = [
    ...(allItems.length > 0 ? allItems : bundle.items.items)
      .filter((item) => item.type !== 'comment')
      .map((item) => ({
        id: `mine-${item.id}`,
        friendSiteUrl: bundle.profile.siteUrl,
        friendName: bundle.profile.displayName,
        friendAvatarUrl: bundle.profile.avatarUrl,
        friendDid: bundle.profile.did,
        audience: (item.audience === 'friends' ? 'friends' : 'public') as 'public' | 'friends',
        entryType: item.type,
        title: item.title,
        canonicalUrl: item.canonicalUrl,
        targetUrl: item.targetUrl,
        commentary: item.commentary || '',
        mediaUrl: item.mediaUrl || '',
        tags: item.tags,
        createdAt: item.createdAt,
        verifiedSignature: true,
        isMine: true,
      })),
    ...bundle.albums.albums
      .filter((album) => albumIsPosted(album) && album.photos.length > 0)
      .map((album) => {
        const newest = album.photos.reduce((a, b) => (b.createdAt > a.createdAt ? b : a), album.photos[0]);
        // Same tiles as the published peek: the cover, then photos that aren't the cover
        const cover = album.coverUrl || album.photos[0].thumbUrl || album.photos[0].url;
        const side = album.photos
          .filter((photo) => (photo.thumbUrl || photo.url) !== cover && photo.url !== cover)
          .slice(0, 2)
          .map((photo) => photo.thumbUrl || photo.url);
        const thumbs = [cover, ...side].map(mediaSrc);
        return {
          id: `mine-${album.id}`,
          friendSiteUrl: bundle.profile.siteUrl,
          friendName: bundle.profile.displayName,
          friendAvatarUrl: bundle.profile.avatarUrl,
          friendDid: bundle.profile.did,
          entryType: 'album' as const,
          title: album.title,
          canonicalUrl: album.canonicalUrl,
          targetUrl: album.pageUrl
            ? `${bundle.profile.siteUrl.replace(/\/$/, '')}/${album.pageUrl}`
            : bundle.profile.siteUrl,
          commentary: album.description,
          mediaUrl: thumbs[0] || '',
          tags: album.tags,
          createdAt: newest.createdAt,
          verifiedSignature: true,
          photoCount: album.photos.length,
          newCount: 0,
          peekUrls: thumbs,
          isMine: true,
        };
      }),
  ];

  const rankingContext: FeedRankingContext = (() => {
    const closeFriendUrls = new Set<string>();
    for (const f of allFriends) {
      if (isCloseFriendRelationship(f.relationship)) {
        closeFriendUrls.add(normalizeSiteKey(f.siteUrl));
      }
    }
    const userInterests = new Set<string>(
      (bundle?.profile.interests || []).map((i) => i.trim().toLowerCase()).filter(Boolean)
    );
    const commentCounts = new Map<string, number>();
    for (const c of networkFeed) {
      if (c.entryType === 'comment' && c.targetUrl) {
        commentCounts.set(c.targetUrl, (commentCounts.get(c.targetUrl) || 0) + 1);
      }
    }
    for (const c of bundle?.items.items || []) {
      if (c.type === 'comment' && c.targetUrl) {
        commentCounts.set(c.targetUrl, (commentCounts.get(c.targetUrl) || 0) + 1);
      }
    }
    const endorsementCounts = new Map<string, number>();
    for (const e of allEndorsements) {
      if (e.targetCanonicalUrl) {
        endorsementCounts.set(e.targetCanonicalUrl, (endorsementCounts.get(e.targetCanonicalUrl) || 0) + 1);
      }
    }
    return { closeFriendUrls, userInterests, commentCounts, endorsementCounts };
  })();

  const circleFriends = allFriends.filter((f) => Boolean(f.inCircle));
  const circleSiteUrlSet = new Set(
    circleFriends.map((f) => f.siteUrl.trim().replace(/\/+$/, '').toLowerCase())
  );

  const scopeFilteredFeed = (
    feedScope === 'saved'
      ? []
      : feedScope === 'circle'
        ? networkFeed.filter((e) =>
            circleSiteUrlSet.has((e.friendSiteUrl || '').trim().replace(/\/+$/, '').toLowerCase())
          )
        : feedScope === 'friends'
          ? networkFeed
          : feedScope === 'me'
            ? myFeedEntries
            : [...networkFeed, ...myFeedEntries]
  ).filter((entry) => entry.entryType !== 'comment');
  const privateInScopeCount = scopeFilteredFeed.filter((entry) => entry.audience === 'friends').length;
  const rawVisibleFeed =
    feedAudienceFilter === 'all'
      ? scopeFilteredFeed
      : feedAudienceFilter === 'friends'
        ? scopeFilteredFeed.filter((entry) => entry.audience === 'friends')
        : scopeFilteredFeed.filter((entry) => entry.audience !== 'friends');
  const rankedVisibleFeed = rankFeedEntries(rawVisibleFeed, rankingContext, feedRanking);
  const allScopedFeed = rankedVisibleFeed.map((r) => r.entry);
  const trimmedFeedSearch = feedSearchQuery.trim();
  const visibleFeed = trimmedFeedSearch
    ? allScopedFeed.filter((entry) => {
        const peerComments = networkFeed.filter(
          (c) => c.entryType === 'comment' && c.targetUrl === entry.canonicalUrl
        );
        const myComments = (bundle?.items.items || [])
          .filter((c) => c.type === 'comment' && c.targetUrl === entry.canonicalUrl)
          .map((c) => ({ commentary: c.commentary, friendName: bundle?.profile.displayName || '' }));
        return matchesFeedSearch(entry, trimmedFeedSearch, [...peerComments, ...myComments]);
      })
    : allScopedFeed;
  const scoreBreakdownById = new Map(rankedVisibleFeed.map((r) => [r.entry.id, r.breakdown]));

  const savedByUrl = new Map(savedPosts.map((s) => [s.canonicalUrl, s]));
  const agentFriendUrlSet = new Set(
    allFriends
      .filter((f) => Boolean(f.isAgent))
      .map((f) => String(f.siteUrl || '').trim().replace(/\/+$/, '').toLowerCase())
  );
  const isAgentSiteUrl = (url?: string, isMine?: boolean): boolean => {
    if (isMine) return Boolean(bundle?.profile.isAgent);
    const key = String(url || '').trim().replace(/\/+$/, '').toLowerCase();
    return Boolean(key && agentFriendUrlSet.has(key));
  };
  const renderStudioAgentBadge = () => (
    <span
      role="note"
      aria-label="Agent-managed persona"
      title="This persona is managed by an AI agent"
      className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-400/35 font-semibold shrink-0"
    >
      <Bot className="w-2.5 h-2.5" aria-hidden="true" />
      <span>Agent</span>
    </span>
  );

  const handleToggleFeedViewed = async (canonicalUrl: string, viewed: boolean) => {
    setViewedFeedUrls((prev) => {
      const next = new Set(prev);
      if (viewed) next.add(canonicalUrl);
      else next.delete(canonicalUrl);
      return next;
    });
    if (viewed) {
      setExpandedViewedUrls((prev) => {
        if (!prev.has(canonicalUrl)) return prev;
        const next = new Set(prev);
        next.delete(canonicalUrl);
        return next;
      });
    }
    try {
      await window.studioApi?.setFeedItemViewed?.(canonicalUrl, viewed);
    } catch {
      // Keep UI responsive; next refresh will reconcile with SQLite
    }
  };

  const handleToggleExpandViewed = (canonicalUrl: string) => {
    setExpandedViewedUrls((prev) => {
      const next = new Set(prev);
      if (next.has(canonicalUrl)) next.delete(canonicalUrl);
      else next.add(canonicalUrl);
      return next;
    });
  };

  const handleToggleSaved = async (entry: NetworkFeedEntry) => {
    if (!window.studioApi) return;
    const existing = savedByUrl.get(entry.canonicalUrl);
    try {
      if (existing) {
        await window.studioApi.unsavePost(existing.id);
        notify('Removed from Saved.');
      } else {
        const saved = await window.studioApi.savePost(entry.canonicalUrl);
        notify(
          saved.mediaUrl && !saved.localMediaUrl
            ? 'Saved. Its image couldn\'t be copied, so it links to the original.'
            : 'Saved: a private copy that stays after it leaves your feed.'
        );
      }
    } catch (err) {
      notify(`Couldn't save that: ${err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err)}`);
    }
    await refreshStudioData();
  };

  const handleOpenFeedAlbum = async (album: NetworkFeedEntry) => {
    if (!window.studioApi) return;
    if (album.isMine) {
      const own = bundle.albums.albums.find((a) => a.canonicalUrl === album.canonicalUrl);
      if (own) setSelectedAlbumId(own.id);
      setActiveTab('albums');
      return;
    }
    try {
      const photos = await window.studioApi.getFeedAlbumPhotos(album.canonicalUrl);
      setOpenFeedAlbum({ album, photos });
      await window.studioApi.markFeedAlbumSeen(album.canonicalUrl);
      await refreshStudioData();
    } catch (err) {
      notify(`Couldn't open that album: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleSetFeedRetention = async (days: number) => {
    if (!window.studioApi) return;
    const narrower = days !== 0 && (feedRetentionDays === 0 || days < feedRetentionDays);
    if (narrower && !window.confirm('Remove friends\' posts older than this from your feed now? Saved posts, and friends\' likes and comments on your posts, are kept.')) {
      return;
    }
    const result = await window.studioApi.setFeedRetention(days);
    setFeedRetentionDays(result.days);
    await refreshStudioData();
    notify(
      result.pruned
        ? `Removed ${result.pruned} older entr${result.pruned === 1 ? 'y' : 'ies'} from your feed.`
        : days === 0 || !narrower
          ? 'Feed window widened. The next sync brings back older posts friends still publish.'
          : 'Feed window updated.'
    );
  };

  const handleDeleteMyFeedEntry = async (entry: NetworkFeedEntry) => {
    if (!window.studioApi) return;
    if (!window.confirm(`Delete "${entry.title}"? It's removed from your site at the next publish.`)) return;
    const id = entry.id.replace(/^mine-/, '');
    if (entry.entryType === 'photo') await window.studioApi.deletePhoto(id);
    else await window.studioApi.deleteItem(id);
    await refreshStudioData();
  };

  type NavItem = { id: StudioTab; label: string; icon: React.ReactNode; badge?: number; alert?: string };
  const socialNavItems: NavItem[] = [
    {
      id: 'dashboard',
      label: 'Dashboard',
      icon: <LayoutDashboard className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'feed',
      label: 'Neighborhood Feed',
      icon: <Radio className="w-4 h-4 shrink-0" />,
      badge: networkFeed.length,
    },
    { id: 'profile', label: 'Profile & Identity', icon: <UserCheck className="w-4 h-4 shrink-0" /> },
    {
      id: 'albums',
      label: 'Media Library',
      icon: <Camera className="w-4 h-4 shrink-0" />,
      badge: bundle.manifest.stats.photoCount,
    },
    {
      id: 'items',
      label: 'Posts, Likes & Shares',
      icon: <MessageSquare className="w-4 h-4 shrink-0" />,
      badge: bundle.manifest.stats.itemCount,
    },
    {
      id: 'friends',
      label: 'Friends & Circle',
      icon: <Users className="w-4 h-4 shrink-0" />,
      badge: allFriends.length,
      alert: friendNotices.length ? `${friendNotices.length} added you` : undefined,
    },
    ...(hubFeaturesEnabled
      ? [
          {
            id: 'communities' as const,
            label: 'Communities',
            icon: <Globe className="w-4 h-4 shrink-0" />,
            badge: webringHubs.length,
          },
        ]
      : []),
    {
      id: 'memory',
      label: 'Memory & Notes',
      icon: <BookOpen className="w-4 h-4 shrink-0" />,
    },
  ];
  const siteNavItems: NavItem[] = [
    { id: 'preview', label: 'Site Design', icon: <Compass className="w-4 h-4 shrink-0" /> },
    { id: 'schemas', label: 'JSON Schema Output', icon: <Code2 className="w-4 h-4 shrink-0" /> },
    { id: 'publish', label: 'Publish & SFTP', icon: <UploadCloud className="w-4 h-4 shrink-0" /> },
    {
      id: 'mcp',
      label: 'AI Agent (MCP)',
      icon: <Sparkles className="w-4 h-4 shrink-0" />,
      badge: mcpInfo?.status.toolCount || 24,
      alert: mcpInfo?.pendingApprovals?.length ? `${mcpInfo.pendingApprovals.length} waiting for approval` : undefined,
    },
    {
      id: 'toolsmith',
      label: 'Toolsmith',
      icon: <Code2 className="w-4 h-4 shrink-0" />,
    },
  ];
  const helpNavItem: NavItem = {
    id: 'help',
    label: 'Help & Deploy Guide',
    icon: <BookOpen className="w-4 h-4 shrink-0" />,
  };
  const settingsNavItems: NavItem[] = [
    {
      id: 'studio-themes',
      label: 'Studio Themes',
      icon: <Palette className="w-4 h-4 shrink-0" />,
      badge: customStudioThemes.length > 0 ? customStudioThemes.length : undefined,
    },
    {
      id: 'data',
      label: 'Data',
      icon: <Database className="w-4 h-4 shrink-0" />,
      alert: dbLimitLevel !== 'ok' ? 'Database size is approaching or over its configured limit' : undefined,
    },
    {
      id: 'advanced',
      label: 'Advanced',
      icon: <Sliders className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'federation',
      label: 'Federation',
      icon: <Globe className="w-4 h-4 shrink-0" />,
      badge: federatedReplies.length > 0 ? federatedReplies.length : undefined,
    },
  ];
  const settingsHasAlert = settingsNavItems.some((i) => Boolean(i.alert));

  const renderNavButton = (item: NavItem) => (
    <button
      key={item.id}
      type="button"
      aria-current={activeTab === item.id ? 'page' : undefined}
      onClick={() => setActiveTab(item.id)}
      className={`w-full flex items-center justify-between px-3 py-1.5 rounded-lg text-[13px] font-medium transition ${
        activeTab === item.id
          ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/20'
          : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
      }`}
    >
      <span className="flex items-center gap-2 min-w-0">
        {item.icon}
        <span className="truncate">{item.label}</span>
      </span>
      <span className="flex items-center gap-1.5 shrink-0 ml-1">
        {item.alert && (
          <span
            role="img"
            className="w-2 h-2 rounded-full bg-amber-400"
            title={item.alert}
            aria-label={item.alert}
          />
        )}
        {item.badge !== undefined && (
          <span
            className={`text-[11px] px-1.5 py-0.5 rounded-full leading-none ${
              activeTab === item.id
                ? 'bg-indigo-800 text-indigo-100'
                : 'bg-slate-800 text-slate-400'
            }`}
          >
            {item.badge}
          </span>
        )}
      </span>
    </button>
  );

  const socialHasAlert = socialNavItems.some((i) => Boolean(i.alert));
  const siteHasAlert = siteNavItems.some((i) => Boolean(i.alert));

  const getSelectedSchemaJson = () => {
    switch (selectedSchemaFile) {
      case 'did':
        return bundle.didDocument;
      case 'manifest':
        return bundle.manifest;
      case 'profile':
        return bundle.profile;
      case 'albums':
        return bundle.albums;
      case 'items':
        return bundle.items;
      case 'connections':
        return bundle.connections;
      case 'friendsFeed': {
        if (bundle.friendsFeed) return bundle.friendsFeed;
        const mutualWithKeys = allFriends.filter(
          (f) => f.connectionState === 'friend' && Boolean(f.x25519PublicKey)
        ).length;
        return {
          emitted: false,
          endpoint: '/api/friends-feed.enc.json',
          mutualFriendsWithEncryptionKeys: mutualWithKeys,
          note:
            mutualWithKeys === 0
              ? 'Not emitted yet: complete a Mutual Friend Handshake (so at least one friend has a pinned X25519 key) and publish at least one Friends-Only post.'
              : 'Not emitted yet: publish at least one post with Audience set to Friends Only to generate this encrypted static envelope.',
        };
      }
    }
  };

  return (
    <div className="h-screen flex bg-slate-950 text-slate-100 overflow-hidden">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] focus:px-3 focus:py-2 focus:rounded-lg focus:bg-indigo-600 focus:text-white focus:text-xs focus:font-semibold focus:shadow-lg"
      >
        Skip to main content
      </a>
      {/* Left Sidebar Navigation */}
      <aside className="w-64 h-full bg-slate-900/90 border-r border-slate-800 flex flex-col shrink-0 overflow-hidden">
        {/* Compact Brand Header */}
        <div className="px-4 py-3 border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                const url = 'https://studio.lines2code.com/';
                if (window.studioApi?.openExternal) {
                  void window.studioApi.openExternal(url);
                } else {
                  window.open(url, '_blank', 'noopener,noreferrer');
                }
              }}
              className="shrink-0 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/70 hover:opacity-90 transition cursor-pointer"
              title="Visit Circle Studio website (studio.lines2code.com)"
              aria-label="Open Circle Studio website"
            >
              <img src="./logo-mark.png" alt="Circle Studio" className="w-16 h-16 shrink-0" />
            </button>
            <div className="min-w-0">
              <h1 className="font-extrabold text-sm tracking-tight leading-tight">Circle Studio</h1>
              <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                <span className="text-[10px] font-mono text-slate-300">v{pkg.version}</span>
                {/-rc\b/i.test(pkg.version) && (
                  <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-rose-500/20 border border-rose-500/50 text-rose-300 leading-none">
                    Release Candidate
                  </span>
                )}
              </div>
              <p className="text-[10px] text-slate-400 truncate mt-0.5">Local SQLite • Static JSON</p>
              <button
                type="button"
                onClick={() => {
                  const url = 'https://github.com/lnsCorey/circle-studio/issues';
                  if (window.studioApi?.openExternal) {
                    void window.studioApi.openExternal(url);
                  } else {
                    window.open(url, '_blank', 'noopener,noreferrer');
                  }
                }}
                className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium text-indigo-300/90 hover:text-indigo-200 hover:underline transition"
                title="Open Circle Studio GitHub Issues in your browser"
              >
                <span>Report an Issue</span>
                <ExternalLink className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        {/* Workspace Context Bar (progressive disclosure: shown when 1+ Workspaces exist) */}
        <WorkspaceContextBar
          workspaces={workspaces}
          activeWorkspaceId={activeWorkspaceId}
          totalPersonaCount={personas.length}
          onSwitchWorkspace={handleSwitchWorkspace}
          onOpenManageWorkspaces={() => {
            setPersonaModalTab('workspaces');
            setShowPersonaModal(true);
          }}
        />

        {/* Active Persona Switcher (Strict Compartmentalization, scoped to Active Workspace) */}
        {(() => {
          const activeWs = activeWorkspaceId
            ? workspaces.find((w) => w.id === activeWorkspaceId) || null
            : null;
          const scopedPersonas = activeWorkspaceId
            ? personas.filter((p) => (p.workspaceIds || []).includes(activeWorkspaceId))
            : personas;
          return (
            <div className="p-2.5 border-b border-slate-800 bg-slate-950/60 space-y-1.5 shrink-0">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-400 flex items-center gap-1">
                  <Layers className="w-3 h-3" />
                  Active Persona ({scopedPersonas.length})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setPersonaModalTab('personas');
                    setShowPersonaModal(true);
                  }}
                  className="text-[11px] px-2 py-0.5 rounded-md bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 border border-indigo-500/30 font-semibold transition flex items-center gap-1"
                  title="Create or manage compartmentalized online personas and workspaces"
                >
                  <Plus className="w-3 h-3" />
                  Personas
                </button>
              </div>

              {!activeWorkspaceHasPersonas && activeWs ? (
                <div className="p-2 rounded-lg bg-slate-900 border border-dashed border-slate-700 text-[11px] text-slate-300 space-y-1.5">
                  <p className="text-slate-400">
                    No personas in <strong>{activeWs.name}</strong> yet.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setPersonaModalTab('workspaces');
                      setShowPersonaModal(true);
                    }}
                    className="w-full py-1 px-2 rounded bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-[11px]"
                  >
                    + Assign or Create Persona
                  </button>
                </div>
              ) : (
                <>
                  {scopedPersonas.length > 1 ? (
                    <select
                      aria-label="Switch Active Persona"
                      value={activePersonaId}
                      onChange={(e) => handleSwitchPersona(e.target.value)}
                      className="w-full px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs font-semibold text-white focus:outline-none focus:border-indigo-500"
                    >
                      {scopedPersonas.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.isAgent ? '[Agent] ' : ''}{p.label} — {p.displayName}
                        </option>
                      ))}
                    </select>
                  ) : null}

                  <button
                    type="button"
                    onClick={() => {
                      setPersonaModalTab('personas');
                      setShowPersonaModal(true);
                    }}
                    style={activeWs?.color ? { borderColor: `${activeWs.color}55` } : undefined}
                    className="w-full text-left p-1.5 rounded-lg bg-slate-900/90 border border-slate-800 hover:border-indigo-500/40 cursor-pointer transition flex items-center gap-2"
                    title="Click to switch or create another compartmentalized persona"
                  >
                    <img
                      src={
                        bundle.profile.avatarUrl
                          ? personaMediaSrc(activePersonaId, bundle.profile.avatarUrl)
                          : localAvatarDataUri(bundle.profile.siteUrl || bundle.profile.displayName)
                      }
                      alt={bundle.profile.displayName}
                      className="w-7 h-7 rounded-md object-cover border border-slate-700 shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold text-white truncate">
                          {bundle.profile.displayName}
                        </span>
                        {bundle.profile.isAgent && (
                          <span
                            role="note"
                            aria-label="Agent-managed persona"
                            title="Agent-managed persona"
                            className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.2 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-400/30 font-semibold shrink-0"
                          >
                            <Bot className="w-2.5 h-2.5" aria-hidden="true" />
                            <span>Agent</span>
                          </span>
                        )}
                        <span className="text-[10px] px-1.5 py-0.2 rounded bg-indigo-500/20 text-indigo-300 font-medium truncate">
                          {personas.find((p) => p.id === activePersonaId)?.label || 'Primary'}
                        </span>
                      </div>
                      <p className="text-[10px] text-slate-400 font-mono truncate">{bundle.profile.did}</p>
                    </div>
                  </button>
                </>
              )}
            </div>
          );
        })()}

        {/* Scrollable Navigation (Simple task-based vs Advanced full accordion) */}
        <nav aria-label="Studio navigation" className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2">
          {uiMode === 'simple' ? (
            <div className="space-y-3">
              {/* Primary 5 task groups */}
              <div className="space-y-0.5">
                <div className="px-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Your Social Space
                </div>
                {renderNavButton({
                  id: 'feed',
                  label: 'Home',
                  icon: <Radio className="w-4 h-4 shrink-0" />,
                  badge: networkFeed.length,
                })}
                {renderNavButton({
                  id: 'dashboard',
                  label: 'Dashboard',
                  icon: <LayoutDashboard className="w-4 h-4 shrink-0" />,
                })}
                {renderNavButton({
                  id: 'items',
                  label: 'Write & Share',
                  icon: <MessageSquare className="w-4 h-4 shrink-0" />,
                  badge: bundle.manifest.stats.itemCount,
                })}
                {renderNavButton({
                  id: 'albums',
                  label: 'Photos',
                  icon: <Camera className="w-4 h-4 shrink-0" />,
                  badge: bundle.manifest.stats.photoCount,
                })}
                {renderNavButton({
                  id: 'friends',
                  label: 'People',
                  icon: <Users className="w-4 h-4 shrink-0" />,
                  badge: allFriends.length,
                  alert: friendNotices.length ? `${friendNotices.length} added you` : undefined,
                })}
                {hubFeaturesEnabled &&
                  renderNavButton({
                    id: 'communities',
                    label: 'Communities',
                    icon: <Globe className="w-4 h-4 shrink-0" />,
                    badge: webringHubs.length,
                  })}
              </div>

              <div className="pt-2 border-t border-slate-800/80 space-y-0.5">
                <div className="px-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  My Website
                </div>
                {renderNavButton({
                  id: 'profile',
                  label: 'My Profile',
                  icon: <UserCheck className="w-4 h-4 shrink-0" />,
                })}
                {renderNavButton({
                  id: 'preview',
                  label: 'Site Design',
                  icon: <Compass className="w-4 h-4 shrink-0" />,
                })}
                {renderNavButton({
                  id: 'publish',
                  label: 'Put Online',
                  icon: <UploadCloud className="w-4 h-4 shrink-0" />,
                })}
                <div className="px-1 pt-1">{renderAutoPublishPill()}</div>
              </div>

              <div className="pt-2 border-t border-slate-800/80 space-y-0.5">
                <div className="px-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Help &amp; Settings
                </div>
                {renderNavButton({
                  id: 'help',
                  label: 'How-To & Help',
                  icon: <BookOpen className="w-4 h-4 shrink-0" />,
                })}
                {renderNavButton({
                  id: 'mcp',
                  label: 'Connect AI Assistant',
                  icon: <Sparkles className="w-4 h-4 shrink-0" />,
                  alert: mcpInfo?.pendingApprovals?.length
                    ? `${mcpInfo.pendingApprovals.length} waiting for approval`
                    : undefined,
                })}
                {renderNavButton({
                  id: 'data',
                  label: 'Backup & Data',
                  icon: <Database className="w-4 h-4 shrink-0" />,
                  alert:
                    dbLimitLevel !== 'ok'
                      ? 'Database size is approaching or over its configured limit'
                      : undefined,
                })}
                {renderNavButton({
                  id: 'studio-themes',
                  label: 'Studio Themes',
                  icon: <Palette className="w-4 h-4 shrink-0" />,
                })}
              </div>
            </div>
          ) : (
            <>
          {/* Section 1: Social Site Management */}
          <div className="rounded-xl border border-slate-800/80 bg-slate-950/35 overflow-hidden">
            <button
              type="button"
              onClick={() => toggleSidebarSection('social')}
              aria-expanded={openSidebarSections.social}
              className="w-full flex items-center justify-between px-2.5 py-2 text-[11px] font-bold uppercase tracking-wider text-slate-300 hover:text-white hover:bg-slate-800/60 transition"
            >
              <span className="truncate">Social Site Management</span>
              <span className="flex items-center gap-1.5 shrink-0">
                {!openSidebarSections.social && socialHasAlert && (
                  <span className="w-2 h-2 rounded-full bg-amber-400" title="New activity in Social Site Management" />
                )}
                {openSidebarSections.social ? (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                )}
              </span>
            </button>
            {openSidebarSections.social && (
              <div className="px-1.5 pb-1.5 space-y-0.5">
                {socialNavItems.map(renderNavButton)}
              </div>
            )}
          </div>

          {/* Section 2: Site Design & Publishing */}
          <div className="rounded-xl border border-slate-800/80 bg-slate-950/35 overflow-hidden">
            <button
              type="button"
              onClick={() => toggleSidebarSection('site')}
              aria-expanded={openSidebarSections.site}
              className="w-full flex items-center justify-between px-2.5 py-2 text-[11px] font-bold uppercase tracking-wider text-slate-300 hover:text-white hover:bg-slate-800/60 transition"
            >
              <span className="truncate">Site &amp; Publishing</span>
              <span className="flex items-center gap-1.5 shrink-0">
                {!openSidebarSections.site && siteHasAlert && (
                  <span className="w-2 h-2 rounded-full bg-amber-400" title="Pending approval in AI Agent (MCP)" />
                )}
                {openSidebarSections.site ? (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                )}
              </span>
            </button>
            {openSidebarSections.site && (
              <div className="px-1.5 pb-1.5 space-y-0.5">
                {siteNavItems.map(renderNavButton)}
              </div>
            )}
          </div>

          {/* Section 3: Help, Identity & Quick Export */}
          <div className="rounded-xl border border-slate-800/80 bg-slate-950/35 overflow-hidden">
            <button
              type="button"
              onClick={() => toggleSidebarSection('help')}
              aria-expanded={openSidebarSections.help}
              className="w-full flex items-center justify-between px-2.5 py-2 text-[11px] font-bold uppercase tracking-wider text-slate-300 hover:text-white hover:bg-slate-800/60 transition"
            >
              <span className="truncate">Help &amp; Quick Export</span>
              {openSidebarSections.help ? (
                <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              )}
            </button>
            {openSidebarSections.help && (
              <div className="px-2 pb-2.5 space-y-2">
                {renderNavButton(helpNavItem)}
                <div className="pt-2 border-t border-slate-800 space-y-2">
                  {renderAutoPublishPill()}
                  <div className="text-xs space-y-0.5 px-1">
                    <div className="flex items-center gap-1.5 text-emerald-400 font-semibold">
                      <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                      <span>Signed DID Ready</span>
                    </div>
                    <p className="font-mono text-[10px] text-slate-400 truncate" title={bundle.profile.did}>
                      {bundle.profile.did}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await handleRunTestExportPreview(false);
                      setActiveTab('preview');
                    }}
                    className="w-full py-1.5 px-2.5 rounded-lg bg-indigo-600/25 hover:bg-indigo-600/40 border border-indigo-500/40 text-indigo-200 font-semibold text-xs flex items-center justify-center gap-1.5 transition"
                    title="Build a local test export and preview it over a local HTTP server before publishing"
                  >
                    <Compass className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                    Test Export &amp; Preview
                  </button>
                  <button
                    type="button"
                    onClick={handleExportLocalSite}
                    className="w-full py-1.5 px-2.5 rounded-lg bg-emerald-700 hover:bg-emerald-700 text-white font-semibold text-xs flex items-center justify-center gap-1.5 shadow transition"
                  >
                    <FolderOutput className="w-3.5 h-3.5 shrink-0" />
                    Quick Export Static Site
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Section 4: Settings */}
          <div className="rounded-xl border border-slate-800/80 bg-slate-950/35 overflow-hidden">
            <button
              type="button"
              onClick={() => toggleSidebarSection('settings')}
              aria-expanded={openSidebarSections.settings}
              className="w-full flex items-center justify-between px-2.5 py-2 text-[11px] font-bold uppercase tracking-wider text-slate-300 hover:text-white hover:bg-slate-800/60 transition"
            >
              <span className="truncate">Settings</span>
              <span className="flex items-center gap-1.5 shrink-0">
                {!openSidebarSections.settings && settingsHasAlert && (
                  <span className="w-2 h-2 rounded-full bg-amber-400" title="Database size limit warning" />
                )}
                {openSidebarSections.settings ? (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                )}
              </span>
            </button>
            {openSidebarSections.settings && (
              <div className="px-1.5 pb-1.5 space-y-0.5">
                {settingsNavItems.map(renderNavButton)}
              </div>
            )}
          </div>
            </>
          )}

          {/* Simple / Advanced Mode Switcher */}
          <div className="pt-2 border-t border-slate-800/80">
            <div
              className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-950/70 border border-slate-800/80 text-[11px] font-semibold"
              role="group"
              aria-label="Interface complexity mode"
            >
              <button
                type="button"
                aria-pressed={uiMode === 'simple'}
                onClick={() => handleSetUiMode('simple')}
                className={`py-1 rounded-lg transition ${
                  uiMode === 'simple'
                    ? 'bg-indigo-600 text-white shadow'
                    : 'text-slate-400 hover:text-white'
                }`}
                title="Clean everyday view for creators and personal social sites"
              >
                Simple
              </button>
              <button
                type="button"
                aria-pressed={uiMode === 'advanced'}
                onClick={() => handleSetUiMode('advanced')}
                className={`py-1 rounded-lg transition ${
                  uiMode === 'advanced'
                    ? 'bg-indigo-600 text-white shadow'
                    : 'text-slate-400 hover:text-white'
                }`}
                title="Show developer, Agent Persona, MCP, Federation, and JSON schema tools"
              >
                Advanced
              </button>
            </div>
          </div>
        </nav>
      </aside>

      {/* Main Content Area */}
      <main id="main-content" tabIndex={-1} className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Top Status Bar */}
        <header className="h-14 border-b border-slate-800 bg-slate-900/50 px-6 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3 text-xs text-slate-400">
            <button
              type="button"
              onClick={() => setShowPersonaModal(true)}
              className="px-2.5 py-1 rounded-md bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/30 text-indigo-300 font-semibold flex items-center gap-1.5 transition"
              title="Click to switch or manage compartmentalized personas"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>
                Persona: {personas.find((p) => p.id === activePersonaId)?.label || 'Primary'}
              </span>
            </button>
            <span className="px-2.5 py-1 rounded-md bg-slate-800 text-slate-200 font-mono">
              {bundle.profile.siteUrl}
            </span>
            <span>•</span>
            <span>
              Endorsements Discovered:{' '}
              <strong className="text-pink-400">{allEndorsements.length}</strong>
            </span>
            <span>•</span>
            <span className="inline-flex items-center gap-1 text-emerald-400">
              <Lock className="w-3 h-3" />
              Publicly Exported Friends: <strong>{bundle.connections.friends.length}</strong> / {allFriends.length}
            </span>
          </div>

          <div className="flex items-center gap-3">
            {statusMessage && statusMessage === syncProblemsMessage ? (
              <button
                type="button"
                onClick={() => {
                  setFriendsFilter('sync-problems');
                  setActiveTab('friends');
                }}
                title="Show the friends whose last sync had a problem"
                className="px-3 py-1 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-200 hover:bg-amber-500/25 text-xs flex items-center gap-1.5"
              >
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span className="truncate max-w-md">{statusMessage}</span>
              </button>
            ) : (
              statusMessage && (
                <div role="status" aria-live="polite" className="px-3 py-1 rounded-lg bg-indigo-500/20 border border-indigo-500/40 text-indigo-200 text-xs flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                  <span className="truncate max-w-md">{statusMessage}</span>
                </div>
              )
            )}
            <button
              type="button"
              onClick={cycleAppTheme}
              className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 flex items-center gap-1.5 border border-slate-700 transition"
              title={`Theme: ${studioThemeSelection === 'system' ? 'System' : activeStudioTheme.name} (click to cycle Dark / Light / System)`}
              aria-label={`Color theme: ${studioThemeSelection === 'system' ? 'System' : activeStudioTheme.name}. Click to switch.`}
            >
              {studioThemeSelection === 'system' ? (
                <Monitor className="w-3.5 h-3.5 text-sky-400" />
              ) : activeStudioTheme.baseMode === 'light' ? (
                <Sun className="w-3.5 h-3.5 text-amber-400" />
              ) : (
                <Moon className="w-3.5 h-3.5 text-indigo-300" />
              )}
              <span>{studioThemeSelection === 'system' ? 'System' : activeStudioTheme.name}</span>
            </button>
            <button
              onClick={handleSyncAllFriends}
              disabled={isSyncingFriends}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-60 text-xs font-medium text-indigo-300 flex items-center gap-1.5 border border-slate-700"
              title="Crawl every friend's signed JSON endpoints and refresh your feed and endorsements"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncingFriends ? 'animate-spin' : ''}`} />
              {isSyncingFriends ? 'Syncing...' : 'Sync All Friends'}
            </button>
          </div>
        </header>

        {/* Safeguards that block or warn, with what to do (stacked) */}
        {securityStatus.proxyUnavailable && (
          <SecurityBanner
            severity="error"
            title="Network activity paused."
            message="Your proxy is configured but can't be unlocked, so Studio has paused all network activity to avoid exposing your IP address."
            actions={[
              { label: 'Retry', onClick: () => void refreshSecurityStatus().then(() => refreshStudioData()) },
              {
                label: 'Open proxy settings',
                onClick: () => {
                  setActiveTab('publish');
                  setTimeout(
                    () => document.getElementById('proxy-settings')?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
                    100
                  );
                },
              },
            ]}
          />
        )}
        {securityStatus.agentChangesHeld > 0 && (
          <SecurityBanner
            severity="warning"
            title="Agent changes held."
            message={`An agent made ${securityStatus.agentChangesHeld} change${
              securityStatus.agentChangesHeld === 1 ? '' : 's'
            } that won't be published until you review them.`}
            actions={[{ label: 'Review', onClick: showHeldChanges }]}
            dismissible={false}
          />
        )}
        {!securityStatus.keyVaultAvailable && !vaultBannerDismissed && (
          <SecurityBanner
            severity="warning"
            title="Secure storage unavailable."
            message="This device's secure storage isn't available. New passwords and tokens won't be saved unless you allow unencrypted storage."
            actions={[
              {
                label: 'Learn more',
                onClick: () => {
                  setHelpSection('security-storage');
                  setActiveTab('help');
                },
              },
            ]}
            dismissible
            onDismiss={() => setVaultBannerDismissed(true)}
          />
        )}

        {/* Scrollable Workspace — keyed by activePersonaId so every view cleanly resets UI state & scroll on persona switch */}
        <div key={activePersonaId} className="flex-1 overflow-y-auto p-6">
          {sandboxInfo.active && (
            <div
              role="status"
              aria-live="polite"
              className="max-w-7xl mx-auto mb-4 px-4 py-2.5 rounded-xl bg-cyan-500/15 border border-cyan-400/40 flex flex-wrap items-center justify-between gap-3 text-xs"
            >
              <div className="min-w-0">
                <strong className="text-cyan-200 font-bold">Sandbox Test DB Active</strong>{' '}
                <span className="text-slate-300">
                  — Isolated temporary database; your real Circle Studio data is untouched.
                </span>
                {sandboxInfo.sandboxDir && (
                  <code className="ml-2 text-[11px] text-cyan-300/90 break-all">{sandboxInfo.sandboxDir}</code>
                )}
              </div>
              <button
                type="button"
                onClick={() => void window.studioApi?.quitAndCleanSandbox?.()}
                className="px-3 py-1.5 rounded-lg bg-rose-600/90 hover:bg-rose-500 text-white font-semibold shrink-0 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300"
              >
                Quit &amp; Delete Sandbox
              </button>
            </div>
          )}
          {isPlaceholderSiteUrl(bundle.profile.siteUrl) && activeTab !== 'profile' && (
            <div className="max-w-5xl mx-auto mb-5 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex flex-wrap items-center justify-between gap-3 text-sm">
              <div>
                <strong className="text-amber-200">Finish setting up your site.</strong>{' '}
                <span className="text-slate-300">
                  The setup wizard connects GitHub, creates your free site (for example{' '}
                  <code>https://yourname.github.io</code>) and publishes it, in about 5 minutes.
                </span>
              </div>
              <div className="flex gap-2">
                {setupApi && (
                  <button
                    type="button"
                    onClick={() => void openSetupWizard()}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
                  >
                    Start setup →
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveTab('profile')}
                  className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 text-xs font-semibold"
                >
                  Set it up myself
                </button>
              </div>
            </div>
          )}
          {/* TAB 1: PROFILE & IDENTITY */}
          {activeTab === 'dashboard' && (
            <div className="max-w-7xl mx-auto">
              <DashboardView
                profile={bundle.profile}
                allFriends={allFriends}
                mutualFriendUrls={mutualFriendUrls}
                friendNotices={friendNotices}
                friendSyncNotices={friendSyncNotices}
                networkFeed={networkFeed}
                viewedFeedUrls={viewedFeedUrls}
                savedPostsCount={savedPosts.length}
                hostedRingCount={hostedRings.length}
                joinedRingCount={joinedRings.filter((r) => r.status === 'member').length}
                hubCount={webringHubs.length}
                lastPublishedAt={publishSettings.lastPublishedAt}
                hasUnpublishedChanges={changesSinceLastPublish > 0 || !publishedUpToDate}
                isCrawling={isSyncingFriends}
                isPublishing={false}
                crawlingFriendId={crawlingFriendId}
                dbStatus={dbStatus}
                dbLimitLevel={dbLimitLevel}
                scheduleSummary={
                  activeSchedule
                    ? {
                        paused: Boolean(scheduleOverview?.app.paused),
                        syncEnabled: activeSchedule.schedule.sync.enabled,
                        nextSyncAt: activeSchedule.nextSyncAt,
                        syncDescription: activeSchedule.describe.sync,
                        publishEnabled: activeSchedule.schedule.publish.enabled,
                        nextPublishAt: activeSchedule.nextPublishAt,
                        runningJob:
                          scheduleOverview?.running?.personaId === activePersonaId
                            ? scheduleOverview.running.job
                            : null,
                      }
                    : null
                }
                mcpSummary={
                  mcpInfo
                    ? {
                        running: Boolean(mcpInfo.status.running),
                        readOnlyMode: mcpInfo.readOnlyMode !== false,
                        toolCount: mcpInfo.status.toolCount || 24,
                        pendingApprovals: mcpInfo.pendingApprovals?.length || 0,
                        heldAgentChanges: heldChanges.length,
                      }
                    : null
                }
                formatRelativeTime={formatRelativeTime}
                formatFullLocalTime={formatFullLocalTime}
                formatBytes={formatBytes}
                onSyncAllFriends={() => void handleSyncAllFriends()}
                onSyncFriend={(friend) => {
                  if (!window.studioApi) return;
                  setCrawlingFriendId(friend.id);
                  void window.studioApi
                    .crawlFriend(friend.siteUrl)
                    .then(async (res) => {
                      await refreshStudioData();
                      notify(
                        res.success
                          ? `Synced ${friend.displayName}.`
                          : `Could not sync ${friend.displayName}: ${res.error || 'unreachable'}`
                      );
                    })
                    .finally(() => setCrawlingFriendId(null));
                }}
                onToggleFriendVisibility={async (friend, nextVisibility) => {
                  if (!window.studioApi) return;
                  await window.studioApi.setFriendVisibility(friend.id, nextVisibility);
                  await refreshStudioData();
                  notify(`${friend.displayName} is now ${nextVisibility}.`);
                }}
                onAddFriendBack={(notice) => {
                  if (!window.studioApi) return;
                  void window.studioApi
                    .addFriend({
                      siteUrl: notice.siteUrl,
                      displayName: notice.displayName,
                      handle: notice.handle || '',
                      visibility: 'private',
                    })
                    .then(async () => {
                      await window.studioApi?.crawlFriend(notice.siteUrl).catch(() => undefined);
                      await refreshStudioData();
                      notify(`Added ${notice.displayName} back to your friends.`);
                    });
                }}
                onSetNow={async (text) => {
                  if (!window.studioApi) return;
                  await saveProfile({
                    now: text ? { text: text.slice(0, 140), updatedAt: new Date().toISOString() } : null,
                  });
                  await refreshStudioData();
                  notify(text ? 'Now status updated.' : 'Now status cleared.');
                }}
                onOpenExternalUrl={(url) => void window.studioApi?.openExternal(url)}
                onNavigate={(tab, subAction) => {
                  if (tab === 'friends' && subAction === 'notices') {
                    setFriendsSubTab('notices');
                  } else if (tab === 'friends') {
                    setFriendsSubTab('friends');
                  }
                  if (tab === 'publish' && subAction === 'schedule') {
                    setPublishSubTab('schedule');
                  }
                  if (tab === 'feed' && subAction === 'saved') {
                    setFeedScope('saved');
                  }
                  setActiveTab(tab);
                }}
              />
            </div>
          )}

          {activeTab === 'profile' && (
            <div className="max-w-4xl mx-auto space-y-6">
              <div>
                <h2 className="text-2xl font-bold">Profile & Federated Identity</h2>
                <p className="text-sm text-slate-400 mt-1">
                  Configure your personal profile site, theme, and W3C / ATProto <code>did:web</code>{' '}
                  identity. Saving automatically signs <code>/api/profile.json</code> and{' '}
                  <code>/.well-known/did.json</code>.
                </p>
              </div>

              <form
                onSubmit={handleSaveProfile}
                className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5"
              >
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="profile-site-url" className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                      Hosted Website URL (Canonical Root)
                    </label>
                    <input
                      id="profile-site-url"
                      type="text"
                      value={siteUrl}
                      onChange={(e) => setSiteUrl(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm focus:border-indigo-500 focus:outline-none"
                      placeholder="https://yourname.example.com"
                    />
                    <p className="text-[11px] text-emerald-400 font-mono mt-1">
                      Generated DID: {siteUrlToDidWeb(siteUrl)}
                    </p>
                  </div>

                  <div>
                    <label htmlFor="profile-display-name" className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                      Display Name
                    </label>
                    <input
                      id="profile-display-name"
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm focus:border-indigo-500 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label htmlFor="profile-tagline" className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                      Tagline / Headline
                    </label>
                    <input
                      id="profile-tagline"
                      type="text"
                      value={tagline}
                      onChange={(e) => setTagline(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm focus:border-indigo-500 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label htmlFor="profile-handle" className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                      Handle
                    </label>
                    <input
                      id="profile-handle"
                      type="text"
                      value={handle}
                      onChange={(e) => setHandle(e.target.value.replace(/^@+/, ''))}
                      placeholder="username@yourdomain.com"
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm font-mono focus:border-indigo-500 focus:outline-none"
                    />
                    <p className="text-[11px] text-slate-500 mt-1">
                      Shown as @{handle || 'handle'} on your public profile.
                    </p>
                  </div>

                  <div className="text-xs text-slate-400 self-end pb-2">
                    Theme, colours and page layout are in{' '}
                    <button type="button" onClick={() => setActiveTab('preview')} className="text-indigo-300 hover:underline">
                      Site Design
                    </button>
                    .
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                    About / Bio
                  </label>
                  <MarkdownField
                    value={bio}
                    onChange={setBio}
                    rows={5}
                    placeholder="Tell visitors about yourself (Markdown supported)..."
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                    Now Status (optional, up to 140 characters)
                  </label>
                  <input
                    type="text"
                    maxLength={140}
                    value={nowText}
                    onChange={(e) => setNowText(e.target.value)}
                    placeholder="What are you working on, reading, or building right now?"
                    className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 flex items-start gap-3">
                  <input
                    id="profile-is-agent"
                    type="checkbox"
                    checked={isAgent}
                    onChange={(e) => setIsAgent(e.target.checked)}
                    className="mt-1 h-4 w-4 rounded border-slate-700 bg-slate-900 text-cyan-500 focus:ring-2 focus:ring-cyan-400"
                  />
                  <label htmlFor="profile-is-agent" className="cursor-pointer space-y-0.5">
                    <span className="text-sm font-semibold text-slate-100 inline-flex items-center gap-1.5">
                      <Bot className="w-4 h-4 text-cyan-400" aria-hidden="true" />
                      <span>Is Agent (AI-managed persona)</span>
                    </span>
                    <span className="block text-xs text-slate-400">
                      Displays an Agent icon on this persona in Circle Studio and publishes an accessible &ldquo;Agent&rdquo; indicator badge on your social profile so readers know content is agent-generated.
                    </span>
                  </label>
                </div>

                <div className="space-y-4">
                  <ProfileImagePicker
                    kind="avatar"
                    label="Profile Photo"
                    value={avatarUrl}
                    savedValue={bundle.profile.avatarUrl || ''}
                    albums={bundle.albums.albums}
                    mediaSrc={mediaSrc}
                    onChange={setAvatarUrl}
                    onUpload={(filePath) => handleUploadProfileImage('avatar', filePath)}
                  />

                  <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                        Banner Images (Responsive Desktop &amp; Mobile)
                      </span>
                      <button
                        type="button"
                        aria-expanded={showBannerSizeInfo}
                        aria-controls="banner-sizing-guide"
                        onClick={() => setShowBannerSizeInfo((v) => !v)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-indigo-300 transition"
                        title="Recommended banner dimensions for desktop and mobile screens"
                      >
                        <Info className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Banner Sizing Guide</span>
                      </button>
                    </div>

                    {showBannerSizeInfo && (
                      <div
                        id="banner-sizing-guide"
                        className="rounded-xl bg-indigo-950/35 border border-indigo-500/30 p-3.5 text-xs text-slate-200 space-y-2"
                      >
                        <p className="font-semibold text-indigo-200">
                          Recommended Banner Sizes (Zero-Crop Responsive Layouts)
                        </p>
                        <ul className="list-disc list-inside space-y-1 text-slate-300">
                          <li>
                            <strong>Desktop / Large Banner:</strong> <code>1500 × 500 px</code> (<strong>3:1</strong>{' '}
                            panoramic). Keep important text, logos, or faces inside the center{' '}
                            <code>900 × 400 px</code> safe zone.
                          </li>
                          <li>
                            <strong>Mobile / Small Banner (Optional):</strong> <code>1200 × 600 px</code> (or{' '}
                            <code>800 × 400 px</code>, <strong>2:1</strong> landscape). Automatically shown on
                            phones and narrow screens (<code>≤ 640 px</code> wide) via native HTML{' '}
                            <code>&lt;picture&gt;</code> so side edges aren&apos;t cut off.
                          </li>
                          <li>
                            <strong>Single-image fallback:</strong> If you only upload a Desktop Banner, Circle
                            Studio uses it across all screen sizes with automatic center-crop.
                          </li>
                        </ul>
                      </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <ProfileImagePicker
                        kind="banner"
                        label="Desktop / Large Banner (3:1)"
                        value={bannerUrl}
                        savedValue={bundle.profile.bannerUrl || ''}
                        albums={bundle.albums.albums}
                        mediaSrc={mediaSrc}
                        onChange={setBannerUrl}
                        onUpload={(filePath) => handleUploadProfileImage('banner', filePath)}
                      />

                      <ProfileImagePicker
                        kind="banner"
                        label="Mobile / Small Banner (2:1, Optional)"
                        value={mobileBannerUrl}
                        savedValue={bundle.profile.mobileBannerUrl || ''}
                        albums={bundle.albums.albums}
                        mediaSrc={mediaSrc}
                        onChange={setMobileBannerUrl}
                        onUpload={(filePath) => handleUploadProfileImage('mobileBanner', filePath)}
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">

                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                      Interests (Comma-separated tags)
                    </label>
                    <input
                      type="text"
                      value={interestsInput}
                      onChange={(e) => setInterestsInput(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm focus:border-indigo-500 focus:outline-none"
                      placeholder="Photography, IndieWeb, Sci-Fi, Synth"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                      Bluesky / ATProto Handle (Optional)
                    </label>
                    <input
                      type="text"
                      value={atprotoHandle}
                      onChange={(e) => setAtprotoHandle(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm focus:border-indigo-500 focus:outline-none"
                      placeholder="yourname.bsky.social"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400">
                      Custom Links (shown below your bio)
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setCustomLinks((prev) => [...prev, { label: '', url: '' }])
                      }
                      className="text-xs px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 font-medium"
                    >
                      + Add Link
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Use a URL starting with <code>./</code> (e.g. <code>./api/manifest.json</code>)
                    to point at a file inside your own exported site — not a leading{' '}
                    <code>/</code>, which breaks once your site is hosted in a subfolder (like a
                    GitHub Pages project site at <code>username.github.io/repo-name/</code>).
                  </p>
                  {customLinks.length === 0 && (
                    <p className="text-xs text-slate-400 italic">No custom links yet.</p>
                  )}
                  {customLinks.map((link, idx) => (
                    <div key={idx} className="flex gap-2 items-center">
                      <input
                        type="text"
                        value={link.label}
                        onChange={(e) =>
                          setCustomLinks((prev) =>
                            prev.map((l, i) => (i === idx ? { ...l, label: e.target.value } : l))
                          )
                        }
                        placeholder="Label"
                        className="w-40 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm"
                      />
                      <input
                        type="text"
                        value={link.url}
                        onChange={(e) =>
                          setCustomLinks((prev) =>
                            prev.map((l, i) => (i === idx ? { ...l, url: e.target.value } : l))
                          )
                        }
                        placeholder="./api/manifest.json or https://..."
                        className="flex-1 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm font-mono"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setCustomLinks((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="p-2 rounded-lg bg-rose-950/40 hover:bg-rose-900/50 border border-rose-500/30 text-rose-300"
                        title="Remove this link"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                    <span>
                      Ed25519 Verification Method:{' '}
                      <code className="text-indigo-300">{bundle.profile.did}#key-1</code>
                    </span>
                    {keyRotations.length > 0 && (
                      <span
                        className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-medium"
                        title="Signed KeyRotationCertificate statements published in did.json and manifest.json so TOFU-pinned peers automatically advance to your current key"
                      >
                        {keyRotations.length} rotation cert{keyRotations.length === 1 ? '' : 's'}
                      </span>
                    )}
                    {ownKeyFingerprint && (
                      <details className="w-full">
                        <summary className="cursor-pointer text-slate-300 hover:text-slate-100">
                          Your key fingerprint (for friends to compare)
                        </summary>
                        <pre className="mt-1.5 text-xs font-mono bg-slate-950 border border-slate-800 rounded-lg p-3 text-slate-200 whitespace-pre">
                          {formatFingerprint(ownKeyFingerprint)}
                        </pre>
                        <p className="mt-1 text-[11px] text-slate-400">
                          If a friend's Studio says your key changed, read them the first and last 8 characters so they
                          can check it before trusting the new key.
                        </p>
                      </details>
                    )}
                    <button
                      type="button"
                      onClick={handleRotateKeys}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-medium transition"
                      title="Generate a fresh Ed25519 keypair and sign a KeyRotationCertificate with the old key so friends who pinned your previous key automatically trust the new one"
                    >
                      Rotate Signing Key...
                    </button>
                  </div>
                  <button
                    type="submit"
                    className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-sm shadow-lg shadow-indigo-600/25 transition"
                  >
                    Save & Sign Profile JSON
                  </button>
                </div>
              </form>
              {hubFeaturesEnabled && window.studioApi?.listPairedMobileDevices && (
                <MobileCompanionPanel
                  activePersonaId={activePersonaId}
                  knownHubUrls={webringHubs.map((h) => h.url)}
                  onListDevices={() => window.studioApi!.listPairedMobileDevices!()}
                  onPairDevice={(opts) => window.studioApi!.pairMobileDevice!(opts)}
                  onRevokeDevice={(deviceId) => window.studioApi!.revokeMobileDevice!(deviceId)}
                  onSyncNow={() => window.studioApi!.syncMobileBridgeNow!()}
                  onSynced={async () => {
                    await refreshStudioData();
                  }}
                />
              )}
            </div>
          )}

          {/* TAB 2: PHOTO ALBUMS (Master-Detail + Card/List Toggles) */}
          {activeTab === 'albums' && (
            <MediaLibraryView
              albums={bundle.albums.albums}
              siteUrl={bundle.profile.siteUrl}
              lastPublishedAt={publishSettings.lastPublishedAt}
              endorsements={allEndorsements}
              mediaUsage={mediaUsage}
              selectedAlbumId={selectedAlbumId || null}
              setSelectedAlbumId={(id) => setSelectedAlbumId(id ?? '')}
              albumDraft={albumDraft}
              setAlbumDraft={setAlbumDraft}
              newAlbumTitle={newAlbumTitle}
              setNewAlbumTitle={setNewAlbumTitle}
              newAlbumDesc={newAlbumDesc}
              setNewAlbumDesc={setNewAlbumDesc}
              newAlbumPostToFeed={newAlbumPostToFeed}
              setNewAlbumPostToFeed={setNewAlbumPostToFeed}
              newAlbumDisplay={newAlbumDisplay}
              setNewAlbumDisplay={setNewAlbumDisplay}
              handleCreateAlbum={handleCreateAlbum}
              handleSaveAlbum={handleSaveAlbum}
              handleDeleteAlbum={handleDeleteAlbum}
              isImportingPhotos={isImportingPhotos}
              isDraggingPhotos={isDraggingPhotos}
              setIsDraggingPhotos={setIsDraggingPhotos}
              handleImportPhotos={handleImportPhotos}
              handleDropPhotos={handleDropPhotos}
              photoDrafts={photoDrafts}
              setPhotoDrafts={setPhotoDrafts}
              handleSavePhotoDetails={handleSavePhotoDetails}
              handlePhotoAction={handlePhotoAction}
              newPhotoUrl={newPhotoUrl}
              setNewPhotoUrl={setNewPhotoUrl}
              newPhotoCaption={newPhotoCaption}
              setNewPhotoCaption={setNewPhotoCaption}
              handleAddPhoto={handleAddPhoto}
              handleForgetPublishHistory={handleForgetPublishHistory}
              refreshMediaUsage={refreshMediaUsage}
              mediaSrc={mediaSrc}
              formatBytes={formatBytes}
              formatRelativeTime={formatRelativeTime}
            />
          )}

          {/* TAB 3: WALL POSTS, LIKES & SHARES (Chronological List + Engage Modal) */}
          {activeTab === 'items' && (
            <PostsLibraryView
              items={allItems.length > 0 ? allItems : bundle.items.items}
              endorsements={allEndorsements}
              friends={bundle.connections.friends}
              openComposeTrigger={openComposeTrigger}
              engageLocation={engageLocation}
              setEngageLocation={setEngageLocation}
              engageHubName={engageHubName}
              setEngageHubName={setEngageHubName}
              joinedHubNames={webringHubs
                .filter((h) => h.state === 'listed' || h.listMe)
                .map((h) => (h.title || h.url).trim())
                .filter(Boolean)}
              itemType={itemType}
              setItemType={setItemType}
              itemCategory={itemCategory}
              setItemCategory={setItemCategory}
              itemRating={itemRating}
              setItemRating={setItemRating}
              itemTitle={itemTitle}
              setItemTitle={setItemTitle}
              itemTargetUrl={itemTargetUrl}
              setItemTargetUrl={setItemTargetUrl}
              itemAuthorName={itemAuthorName}
              setItemAuthorName={setItemAuthorName}
              itemAuthorUrl={itemAuthorUrl}
              setItemAuthorUrl={setItemAuthorUrl}
              itemMediaUrl={itemMediaUrl}
              setItemMediaUrl={setItemMediaUrl}
              itemCommentary={itemCommentary}
              setItemCommentary={setItemCommentary}
              itemTags={itemTags}
              setItemTags={setItemTags}
              itemAudience={itemAudience}
              setItemAudience={(next) => {
                setItemAudience(next);
                if (next === 'friends') {
                  setCrossPostBluesky(false);
                  setCrossPostAp(false);
                }
              }}
              mutualFriendsCount={
                allFriends.filter((f) => f.connectionState === 'friend' && Boolean(f.x25519PublicKey)).length
              }
              itemExtras={itemExtras}
              setItemExtras={setItemExtras}
              handlePickLocalPostImage={handlePickLocalPostImage}
              handleCreateItem={handleCreateItem}
              editingItemId={editingItemId}
              setEditingItemId={setEditingItemId}
              handleSaveItemEdit={handleSaveItemEdit}
              handleDeleteItem={handleDeleteItem}
              mediaSrc={mediaSrc}
              blueskyConnected={Boolean(blueskySettings.enabled && blueskySettings.hasAppPassword)}
              blueskyHandle={blueskySettings.handle}
              crossPostBluesky={crossPostBluesky}
              setCrossPostBluesky={setCrossPostBluesky}
              apConnected={Boolean(apSettings.enabled && apSettings.hasRsaPrivateKey)}
              apHandle={apSettings.handle}
              apFollowerCount={apFollowers.length}
              crossPostAp={crossPostAp}
              setCrossPostAp={setCrossPostAp}
              syndications={federatedSyndications}
              federatedReplies={federatedReplies}
              onCrossPostToBluesky={async (itemId) => {
                if (!window.studioApi?.crossPostItemToBluesky) return;
                const res = await window.studioApi.crossPostItemToBluesky(itemId);
                notify(
                  res.ok
                    ? `Cross-posted to 🦋 Bluesky (${res.webUrl || 'live'})!`
                    : `Bluesky cross-post failed: ${res.error || 'unknown error'}`
                );
                await reloadBlueskyState();
              }}
              onCrossPostToActivityPub={async (itemId) => {
                if (!window.studioApi?.crossPostItemToActivityPub) return;
                const res = await window.studioApi.crossPostItemToActivityPub(itemId);
                notify(
                  res.ok
                    ? `Delivered to 🐘 Fediverse (${res.delivered}/${res.followerCount ?? 0} follower inboxes)!`
                    : `Fediverse delivery failed: ${res.error || 'unknown error'}`
                );
                await reloadBlueskyState();
              }}
              onOpenExternal={(url) => void window.studioApi?.openExternal(url)}
              onPickEditImage={async () => {
                try {
                  const imported = await window.studioApi?.importImage();
                  return imported ? imported.url : null;
                } catch (err) {
                  notify(`Couldn't use that image: ${imageErrorText(err)}`);
                  return null;
                }
              }}
            />
          )}

          {/* TAB 4: FRIENDS & YOUR CIRCLE */}
          {activeTab === 'friends' && (
            <div className="max-w-5xl mx-auto space-y-6">
              <div>
                <h2 className="text-2xl font-bold">Friends &amp; Your Circle</h2>
                <p className="text-sm text-slate-400 mt-1">
                  Adding a public site starts as one-way <strong>Following</strong> (public posts only).
                  Complete a signed <strong>Friend Handshake</strong> to become <strong>Friends</strong>,
                  unlock end-to-end encrypted 🔒 <strong>Friends-Only</strong> posts on static sites, and add them to <strong>Your Circle</strong>.
                </p>
                <div className="mt-3 p-3 rounded-xl bg-slate-900/80 border border-slate-800 flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
                  <input
                    type="text"
                    value={handshakeInput}
                    onChange={(e) => {
                      setHandshakeInput(e.target.value);
                      if (handshakeError) setHandshakeError('');
                    }}
                    placeholder="Paste a webring://friend-request or webring://friend-accept handshake link…"
                    aria-label="Paste a friend handshake link"
                    className="flex-1 px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
                  />
                  <button
                    type="button"
                    disabled={!handshakeInput.trim()}
                    onClick={async () => {
                      if (!window.studioApi?.acceptFriendHandshake || !handshakeInput.trim()) return;
                      setHandshakeError('');
                      try {
                        const res = await window.studioApi.acceptFriendHandshake(handshakeInput.trim());
                        if (res.ok === false || !res.friend) {
                          const msg = res.error || 'Could not verify that friend handshake link.';
                          setHandshakeError(msg);
                          notify(`Handshake failed: ${msg}`);
                          return;
                        }
                        setHandshakeInput('');
                        if (res.acceptReply?.link) {
                          setHandshakeReplyLink(res.acceptReply.link);
                          const copied = await copyTextReliably(res.acceptReply.link);
                          setHandshakeModal({
                            kind: 'accept',
                            recipientName: res.friend.displayName,
                            link: res.acceptReply.link,
                            copied,
                          });
                          notify(
                            `Friend handshake accepted with ${res.friend.displayName}! Send them the signed accept link to complete both sides.`
                          );
                        } else {
                          setHandshakeReplyLink('');
                          notify(`Friend handshake completed with ${res.friend.displayName}!`);
                        }
                        await refreshStudioData();
                      } catch (err) {
                        const msg = err instanceof Error ? err.message : String(err);
                        setHandshakeError(msg);
                        notify(`Handshake failed: ${msg}`);
                      }
                    }}
                    className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap"
                  >
                    Accept Handshake
                  </button>
                </div>
                {handshakeError && (
                  <p
                    role="alert"
                    className="mt-2 px-3 py-2 rounded-lg bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200"
                  >
                    {handshakeError}
                  </p>
                )}
                {handshakeReplyLink && (
                  <div className="mt-2 p-3 rounded-xl bg-emerald-950/40 border border-emerald-500/40 text-xs text-emerald-100 space-y-1.5">
                    <p className="font-semibold">Send this signed accept link back to complete the Friend handshake:</p>
                    <WebringShareBlock
                      uri={handshakeReplyLink}
                      markdownLabel={`Accepted Friend Handshake (${bundle.profile.displayName})`}
                      onStatus={notify}
                    />
                  </div>
                )}
              </div>

              <HorizontalTabs
                ariaLabel="Friends and Circle sections"
                activeId={friendsSubTab}
                onChange={setFriendsSubTab}
                tabs={[
                  { id: 'friends', label: 'Friends & Circle', badge: allFriends.length },
                  {
                    id: 'hub-feed',
                    label: 'Hub Feed',
                    badge:
                      webringHubs.filter((h) => h.extensions?.some((e) => e.id === 'webhook-sync' && e.apiVersion === 1))
                        .length || undefined,
                  },
                  {
                    id: 'notices',
                    label: 'Notices & Sync',
                    badge: friendNotices.length + friendSyncNotices.length,
                    alert: friendNotices.length > 0,
                  },
                  { id: 'webrings', label: 'Webrings', badge: joinedRings.length },
                  { id: 'hosted', label: 'Rings You Host', badge: hostedRings.length },
                  { id: 'discover', label: 'Discover & Privacy' },
                ]}
              />

              {friendsSubTab === 'hub-feed' && (
                <HubFeedView
                  api={webringHubApi}
                  webringHubs={webringHubs}
                  selectedHubUrl={selectedHubFeedUrl}
                  onSelectHubUrl={setSelectedHubFeedUrl}
                  ownSiteUrl={bundle.profile.siteUrl}
                  friendSiteUrls={new Set(allFriends.map((f) => f.siteUrl))}
                  myLikedUrls={
                    new Set(bundle.items.items.filter((i) => i.type === 'like').map((i) => i.targetUrl))
                  }
                  mySharedUrls={
                    new Set(bundle.items.items.filter((i) => i.type === 'share').map((i) => i.targetUrl))
                  }
                  onCreateSignedInteraction={async (input) => {
                    if (!window.studioApi) return;
                    await window.studioApi.createItem({
                      type: input.type,
                      title: input.title,
                      targetUrl: input.targetUrl,
                      targetAuthorName: input.targetAuthorName,
                      targetAuthorUrl: input.targetAuthorUrl,
                      category: input.type === 'comment' ? 'comment' : 'general',
                      commentary: input.commentary || '',
                      mediaUrl: input.mediaUrl && /^https:\/\//i.test(input.mediaUrl) ? input.mediaUrl : '',
                      tags: [],
                    });
                    await refreshStudioData();
                    notify(
                      afterChangeNote(
                        input.type === 'like' ? 'Like' : input.type === 'comment' ? 'Reply' : 'Share'
                      )
                    );
                  }}
                  onAddFriendFromHub={(author) => {
                    setFriendSiteUrl(author.siteUrl);
                    setFriendName(author.displayName);
                    setFriendAvatar(author.avatarUrl);
                    setFriendsSubTab('discover');
                    notify(`Pre-filled "${author.displayName}" in Add Friend — review and save below.`);
                  }}
                  onModerateAuthor={async (targetSiteUrl, authorName, action) => {
                    await handleSetModeration(targetSiteUrl, authorName, action);
                  }}
                  onOpenExternal={(url) => window.studioApi?.openExternal(url)}
                  onManageHubs={() => {
                    setActiveTab('publish');
                    setPublishSubTab('hubs');
                  }}
                  notify={notify}
                />
              )}

              {friendsSubTab === 'notices' && (
                <div className="space-y-4">
              <FriendNoticesPanel
                notices={friendNotices}
                incomingLink={incomingFriendNotice}
                errorMessage={errorMessage}
                onReview={async (link) => {
                  if (!window.studioApi?.reviewFriendNotice) throw new Error('Not available.');
                  return window.studioApi.reviewFriendNotice(link);
                }}
                onAccept={async (link) => {
                  await window.studioApi?.acceptFriendNotice?.(link);
                  await refreshStudioData();
                }}
                onAddBack={handleAddBack}
                onDismiss={async (siteUrl) => {
                  await window.studioApi?.dismissFriendNotice?.(siteUrl);
                  await refreshStudioData();
                }}
                onBlock={(target) => handleSetModeration(target.siteUrl, target.displayName || target.siteUrl, 'block')}
              />

              <FriendSyncNoticesPanel
                notices={friendSyncNotices}
                errorMessage={errorMessage}
                onDismiss={async (n) => {
                  await window.studioApi?.dismissFriendSyncNotice?.(n.siteUrl, n.doc);
                  await refreshStudioData();
                }}
                onRecheck={async (n) => {
                  const res = await window.studioApi?.crawlFriend(n.siteUrl);
                  await refreshStudioData();
                  notify(
                    res?.success
                      ? res.rollbacksBlocked
                        ? `${n.friendName} is still serving an older copy. Studio kept the newer one.`
                        : `Re-checked ${n.friendName}: their site is current again.`
                      : `Couldn't reach ${n.siteUrl}: ${res?.error || 'site unreachable'}`
                  );
                }}
              />
                  {friendNotices.length === 0 && friendSyncNotices.length === 0 && (
                    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center text-sm text-slate-400">
                      No pending friend notices or sync alerts.
                    </div>
                  )}
                </div>
              )}

              {friendsSubTab === 'discover' && (
                <div className="space-y-6">
              {/* Social Graph Privacy & Anti-Scraping Shield Panel */}
              <div className="bg-slate-900 border border-emerald-500/30 rounded-2xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-emerald-500/20 text-emerald-400 flex items-center justify-center">
                      <Lock className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="font-bold text-sm flex items-center gap-2">
                        Social Graph Privacy & Anti-Scraping Shield
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-mono">
                          {publishSettings.publishFriendsList
                            ? `${bundle.connections.friends.length} Public / ${
                                allFriends.length - bundle.connections.friends.length
                              } Private`
                            : '100% Local-Only Graph'}
                        </span>
                      </h3>
                      <p className="text-xs text-slate-400">
                        Control what social metadata is written to your static <code>/api/*.json</code>{' '}
                        files and <code>index.html</code>. Your local RingCrawler always indexes all{' '}
                        {allFriends.length} friend(s) regardless of public export settings.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1 text-xs">
                  <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(publishSettings.publishFriendsList)}
                      onChange={(e) =>
                        handleUpdatePrivacySetting({ publishFriendsList: e.target.checked })
                      }
                      className="mt-0.5 accent-indigo-500"
                    />
                    <div>
                      <span className="font-semibold text-slate-200 block">
                        Publish Public Friends to Blogroll (<code>/api/connections.json</code>)
                      </span>
                      <span className="text-slate-400">
                        When unchecked (default), <code>friends: []</code> is exported so scrapers
                        cannot map your connections. When checked, only friends marked{' '}
                        <strong>Public</strong> below are exported.
                      </span>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={publishSettings.stripRelationshipTags !== false}
                      onChange={(e) =>
                        handleUpdatePrivacySetting({ stripRelationshipTags: e.target.checked })
                      }
                      className="mt-0.5 accent-indigo-500"
                    />
                    <div>
                      <span className="font-semibold text-slate-200 block">
                        Strip XFN Relationship Tags from Exported JSON
                      </span>
                      <span className="text-slate-400">
                        Keeps real-world tags (<code>met</code>, <code>kin</code>,{' '}
                        <code>colleague</code>, <code>muse</code>) in local SQLite only and strips
                        them from public JSON.
                      </span>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(publishSettings.publishComments || publishSettings.publishEndorsements)}
                      disabled={Boolean(publishSettings.publishEndorsements)}
                      onChange={(e) =>
                        handleUpdatePrivacySetting({ publishComments: e.target.checked })
                      }
                      className="mt-0.5 accent-indigo-500"
                    />
                    <div>
                      <span className="font-semibold text-slate-200 block">
                        Publish Peer Comment Threads on Your Profile
                      </span>
                      <span className="text-slate-400">
                        Includes verified comments &amp; nested replies from your crawled friends in{' '}
                        <code>/api/connections.json</code> so visitors can follow conversation
                        threads directly under your posts.
                      </span>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(publishSettings.publishEndorsements)}
                      onChange={(e) =>
                        handleUpdatePrivacySetting({ publishEndorsements: e.target.checked })
                      }
                      className="mt-0.5 accent-indigo-500"
                    />
                    <div>
                      <span className="font-semibold text-slate-200 block">
                        Publish Back-Endorsements in <code>/api/connections.json</code>
                      </span>
                      <span className="text-slate-400">
                        When unchecked, discovered likes/shares from peers remain visible in your
                        Studio without republishing peer interaction edges.
                      </span>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer md:col-span-2">
                    <input
                      type="checkbox"
                      checked={Boolean(publishSettings.redactItemSourceAuthors)}
                      onChange={(e) =>
                        handleUpdatePrivacySetting({ redactItemSourceAuthors: e.target.checked })
                      }
                      className="mt-0.5 accent-indigo-500"
                    />
                    <div>
                      <span className="font-semibold text-slate-200 block">
                        Redact Peer Author Attribution in <code>/api/items.json</code>
                      </span>
                      <span className="text-slate-400">
                        Strips <code>targetAuthorUrl</code>, <code>targetAuthorName</code>, and{' '}
                        <code>viaUrl</code> from exported items so shared links do not reveal which
                        friend you discovered them from.
                      </span>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer md:col-span-2">
                    <input
                      type="checkbox"
                      checked={Boolean(publishSettings.publishLlmsTxt)}
                      onChange={(e) =>
                        handleUpdatePrivacySetting({ publishLlmsTxt: e.target.checked })
                      }
                      className="mt-0.5 accent-indigo-500"
                    />
                    <div>
                      <span className="font-semibold text-slate-200 block">
                        Publish <code>/llms.txt</code> (AI-Readable Public Knowledge Index)
                      </span>
                      <span className="text-slate-400">
                        Emits a static, zero-JS <code>llms.txt</code> at your site root listing your
                        public profile, signed JSON endpoints, and recent public posts. Private
                        memory notes, saved bookmarks, and private friends are never included.
                      </span>
                    </div>
                  </label>
                </div>
              </div>

              <WebringHubSearchPanel
                api={webringHubApi}
                webringHubs={webringHubs}
                webrings={ringsForHubSearch(joinedRings, hostedRings, bundle?.profile.siteUrl || '')}
                onManage={() => {
                  setPublishSubTab('hubs');
                  setActiveTab('publish');
                }}
                onUse={(result) => {
                  // Only the address and a name to edit: the avatar and bio come from the site itself
                  // once it's crawled and verified, never from the hub
                  setFriendSiteUrl(result.siteUrl);
                  setFriendName(result.displayName);
                  setFriendAvatar('');
                  setFriendBio('');
                  setFriendsSubTab('friends');
                  setTimeout(() => {
                    document.getElementById('add-friend-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  }, 50);
                }}
              />
                </div>
              )}

              {friendsSubTab === 'friends' && (
                <div>
                {/* Add Friend Form */}
                <form
                  id="add-friend-form"
                  onSubmit={handleAddFriend}
                  className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4"
                >
                  <h3 className="font-bold text-base flex items-center gap-2">
                    <UserPlus className="w-4 h-4 text-emerald-400" /> Follow a Person&apos;s Site
                  </h3>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Person&apos;s Website URL</label>
                      <input
                        type="text"
                        required
                        value={friendSiteUrl}
                        onChange={(e) => setFriendSiteUrl(e.target.value)}
                        placeholder="https://friend.example"
                        className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Display Name</label>
                      <input
                        type="text"
                        required
                        value={friendName}
                        onChange={(e) => setFriendName(e.target.value)}
                        placeholder="Devon K."
                        className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        Relationship Tags (Local SQLite)
                      </label>
                      <input
                        type="text"
                        value={friendRel}
                        onChange={(e) => setFriendRel(e.target.value)}
                        placeholder="friend, met, colleague, muse"
                        className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="friend-connection-visibility" className="block text-xs text-slate-400 mb-1">
                        Connection Visibility
                      </label>
                      <select
                        id="friend-connection-visibility"
                        value={friendVisibility}
                        onChange={(e) => setFriendVisibility(e.target.value as FriendVisibility)}
                        className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm"
                      >
                        <option value="private">🔒 Private (Local Crawler Only)</option>
                        <option value="public">🌐 Public (Allow on Blogroll)</option>
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Avatar URL (Optional)</label>
                      <input
                        type="text"
                        value={friendAvatar}
                        onChange={(e) => setFriendAvatar(e.target.value)}
                        placeholder="https://..."
                        className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Short Bio Note</label>
                      <input
                        type="text"
                        value={friendBio}
                        onChange={(e) => setFriendBio(e.target.value)}
                        placeholder="How you know them..."
                        className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-700 text-white font-semibold text-xs"
                  >
                    + Follow Person
                  </button>
                </form>
                </div>
              )}

              {friendsSubTab === 'webrings' && (
                <div className="space-y-6">
                {/* Join a Webring (curated: verify the ring file, then send the maintainer a signed request) */}
                <form
                  onSubmit={handleRequestToJoinRing}
                  className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4"
                >
                  <h3 className="font-bold text-base flex items-center gap-2">
                    <Layers className="w-4 h-4 text-indigo-400" /> Join a Webring
                  </h3>
                  <p className="text-xs text-slate-400">
                    Paste the ring address: its page or its ring file (or use a member's{' '}
                    <strong>Join Ring</strong> link). Studio checks the ring's signature and creates a
                    private, signed request link for you to send the ring's maintainer. Publish your
                    site first so the maintainer can verify it. To start your own ring instead, use{' '}
                    <strong>Rings You Host</strong> below.
                  </p>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Ring address (https)</label>
                    <input
                      type="url"
                      required
                      value={ringHubUrl}
                      onChange={(e) => setRingHubUrl(e.target.value)}
                      placeholder="https://maintainer.example/webring"
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm font-mono"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={isJoiningRing}
                    className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-semibold text-xs"
                  >
                    {isJoiningRing ? 'Checking ring...' : 'Check Ring & Request to Join'}
                  </button>
                  {lastRequestLink && (
                    <div className="p-3 rounded-xl bg-indigo-950/40 border border-indigo-500/30 space-y-2 text-xs">
                      <p className="text-indigo-200">
                        Send this link to the maintainer of <strong>{lastRequestLink.ringName}</strong>{' '}
                        (email, chat, anything). You'll appear in the ring after they approve it and
                        publish, and you next sync.
                      </p>
                      <code className="block truncate px-2 py-1 rounded bg-slate-950 text-slate-300">
                        {lastRequestLink.link}
                      </code>
                      <WebringShareBlock
                        uri={lastRequestLink.link}
                        markdownLabel={`Join request for ${lastRequestLink.ringName}`}
                        onStatus={notify}
                      />
                    </div>
                  )}
                </form>

              {/* Joined Webrings List (edit the banner text shown on your site) */}
              {joinedRings.length > 0 && (
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <h3 className="font-bold text-lg">
                      Rings You've Joined ({joinedRings.length})
                    </h3>
                    <p className="text-xs text-slate-400">
                      Rings marked <strong>Member</strong> show as a bar on your site. Sync All
                      refreshes them.
                    </p>
                  </div>
                  <div className="space-y-3">
                    {joinedRings.map((ring) => {
                      const isEditing = editingRingId === ring.id;
                      const statusStyle: Record<JoinedRingStatus, string> = {
                        member: 'bg-emerald-500/20 text-emerald-300',
                        requested: 'bg-amber-500/20 text-amber-300',
                        removed: 'bg-rose-500/20 text-rose-300',
                        closed: 'bg-slate-700 text-slate-300',
                        legacy: 'bg-slate-700 text-slate-300',
                      };
                      const statusLabel: Record<JoinedRingStatus, string> = {
                        member: 'Member',
                        requested: 'Requested',
                        removed: 'Removed by maintainer',
                        closed: 'Ring closed',
                        legacy: 'Unverified (older ring)',
                      };
                      return (
                        <div
                          key={ring.id}
                          className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3"
                        >
                          {isEditing ? (
                            <>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                <div>
                                  <label className="block text-xs text-slate-400 mb-1">Webring Name</label>
                                  <input
                                    type="text"
                                    value={editRingDraft.name}
                                    onChange={(e) =>
                                      setEditRingDraft((prev) => ({ ...prev, name: e.target.value }))
                                    }
                                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm"
                                  />
                                </div>
                                <div>
                                  <label className="block text-xs text-slate-400 mb-1">Ring file address (signed member list JSON)</label>
                                  <input
                                    type="text"
                                    value={editRingDraft.hubUrl}
                                    onChange={(e) =>
                                      setEditRingDraft((prev) => ({ ...prev, hubUrl: e.target.value }))
                                    }
                                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm font-mono"
                                  />
                                </div>
                              </div>
                              <div>
                                <label className="block text-xs text-slate-400 mb-1">Description</label>
                                <input
                                  type="text"
                                  value={editRingDraft.description}
                                  onChange={(e) =>
                                    setEditRingDraft((prev) => ({ ...prev, description: e.target.value }))
                                  }
                                  placeholder="A circle of independent creators..."
                                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm"
                                />
                              </div>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                <div>
                                  <label className="block text-xs text-slate-400 mb-1">Previous Neighbor URL</label>
                                  <input
                                    type="text"
                                    value={editRingDraft.prevSiteUrl}
                                    onChange={(e) =>
                                      setEditRingDraft((prev) => ({ ...prev, prevSiteUrl: e.target.value }))
                                    }
                                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm"
                                  />
                                </div>
                                <div>
                                  <label className="block text-xs text-slate-400 mb-1">Next Neighbor URL</label>
                                  <input
                                    type="text"
                                    value={editRingDraft.nextSiteUrl}
                                    onChange={(e) =>
                                      setEditRingDraft((prev) => ({ ...prev, nextSiteUrl: e.target.value }))
                                    }
                                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm"
                                  />
                                </div>
                              </div>
                              <div className="flex items-center gap-2 pt-1">
                                <button
                                  type="button"
                                  onClick={handleSaveEditWebring}
                                  className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-700 text-white font-semibold text-xs flex items-center gap-1.5"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  Save Changes
                                </button>
                                <button
                                  type="button"
                                  onClick={handleCancelEditWebring}
                                  className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium"
                                >
                                  Cancel
                                </button>
                              </div>
                            </>
                          ) : (
                            <div className="flex items-start justify-between gap-4">
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-400 text-[10px] font-bold tracking-wide">
                                    WEBRING
                                  </span>
                                  <h4 className="font-bold text-sm truncate">{ring.name}</h4>
                                </div>
                                {ring.description && (
                                  <p className="text-xs text-slate-400 mt-1">— {ring.description}</p>
                                )}
                                <p className="text-xs text-indigo-400 font-mono truncate mt-1">{ring.hubUrl}</p>
                                <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[11px] text-slate-400">
                                  <span className={`px-2 py-0.5 rounded-full font-medium ${statusStyle[ring.status]}`}>
                                    {statusLabel[ring.status]}
                                  </span>
                                  {ring.status === 'member' && (
                                    <span>
                                      {ring.memberCount} member{ring.memberCount === 1 ? '' : 's'}
                                      {ring.hubVerified ? ' · ✓ signed ring file' : ' · unsigned ring file'}
                                    </span>
                                  )}
                                  <span>
                                    {ring.lastSyncedAt
                                      ? `Synced ${formatRelativeTime(ring.lastSyncedAt)}`
                                      : 'Not synced yet'}
                                  </span>
                                </div>
                                {ring.syncWarning && (
                                  <p className="text-[11px] text-amber-300 mt-1">⚠ {ring.syncWarning}</p>
                                )}
                                {ring.status === 'requested' && (
                                  <p className="text-[11px] text-slate-400 mt-1">
                                    Waiting for the maintainer. Send them your request link, then use
                                    Sync All after they approve and publish.
                                  </p>
                                )}
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                {ring.status === 'requested' && ring.requestToken && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      void copyToClipboard(
                                        `webring://ring-request?token=${encodeURIComponent(ring.requestToken!)}`
                                      );
                                      notify('Copied request link.');
                                    }}
                                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium flex items-center gap-1"
                                  >
                                    <Copy className="w-3 h-3" /> Request Link
                                  </button>
                                )}
                                {ring.status === 'legacy' && sameOrigin(ring.hubUrl, bundle.profile.siteUrl) && (
                                  <button
                                    type="button"
                                    onClick={() => handleHostLegacyRing(ring)}
                                    className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
                                    title="This address is on your own site: host the ring here, with a real page at this address"
                                  >
                                    Host this ring
                                  </button>
                                )}
                                {ring.status === 'legacy' && (
                                  <button
                                    type="button"
                                    onClick={() => handleStartEditWebring(ring)}
                                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium"
                                  >
                                    Edit
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleDeleteWebring(ring)}
                                  className="px-2.5 py-1.5 rounded-lg bg-rose-950/40 hover:bg-rose-900/50 border border-rose-500/30 text-rose-300"
                                  title="Leave this webring (removes its banner from your site)"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
                </div>
              )}

              {/* Rings this persona maintains */}
              {friendsSubTab === 'hosted' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-bold text-lg">Rings You Host ({hostedRings.length})</h3>
                  <p className="text-xs text-slate-400">
                    Each ring gets a public page people can visit and join from, plus a signed ring file
                    (its member list) that members' Studios sync. Changes go live when you publish.
                  </p>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <form
                    onSubmit={handleCreateHostedRing}
                    className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3"
                  >
                    <h4 className="font-bold text-sm">Start a New Ring</h4>
                    <input
                      type="text"
                      required
                      value={newHostedRingName}
                      onChange={(e) => setNewHostedRingName(e.target.value)}
                      placeholder="Analog Photo Ring"
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm"
                    />
                    <input
                      type="text"
                      value={newHostedRingDesc}
                      onChange={(e) => setNewHostedRingDesc(e.target.value)}
                      placeholder="What the ring is about"
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm"
                    />
                    <button
                      type="submit"
                      className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs"
                    >
                      + Create Ring
                    </button>
                  </form>

                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
                    <h4 className="font-bold text-sm">Review a Join Request</h4>
                    <p className="text-xs text-slate-400">
                      Paste the <code>webring://ring-request</code> link an applicant sent you. Studio
                      checks their signature against their site before you decide.
                    </p>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={ringRequestLink}
                        onChange={(e) => setRingRequestLink(e.target.value)}
                        placeholder="webring://ring-request?token=..."
                        className="flex-1 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => handleReviewRingRequest()}
                        className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium"
                      >
                        Check
                      </button>
                    </div>
                    {ringRequestError && <p className="text-xs text-rose-300">⚠ {ringRequestError}</p>}
                    {ringRequestReview && (
                      <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2 text-xs">
                        <p>
                          <strong>{ringRequestReview.applicant.displayName}</strong>{' '}
                          <span className="font-mono text-indigo-300">{ringRequestReview.applicant.siteUrl}</span>{' '}
                          wants to join <strong>{ringRequestReview.ring.name}</strong>.{' '}
                          <span className="text-emerald-300">✓ Signature verified</span>
                        </p>
                        {ringRequestReview.state === 'already-member' && (
                          <p className="text-slate-400">They're already a member.</p>
                        )}
                        {ringRequestReview.state === 'banned' && (
                          <p className="text-rose-300">
                            This site is banned from the ring
                            {ringRequestReview.banReason ? ` (${ringRequestReview.banReason})` : ''}.
                            Unban them below to approve.
                          </p>
                        )}
                        <div className="flex flex-wrap gap-2">
                          {ringRequestReview.state === 'new' && (
                            <button
                              type="button"
                              onClick={() => handleDecideRingRequest('approve')}
                              className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-700 text-white font-semibold"
                            >
                              Approve
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDecideRingRequest('decline')}
                            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700"
                          >
                            Decline
                          </button>
                          {ringRequestReview.state !== 'banned' && (
                            <button
                              type="button"
                              onClick={() => handleDecideRingRequest('ban')}
                              className="px-3 py-1.5 rounded-lg bg-rose-950/40 hover:bg-rose-900/50 border border-rose-500/30 text-rose-300"
                            >
                              Ban
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {hostedRings.map((ring) => (
                  <div key={ring.id} className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="font-bold text-sm">{ring.name}</h4>
                          <span
                            className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${
                              ring.status === 'active'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-slate-700 text-slate-300'
                            }`}
                          >
                            {ring.status === 'active' ? 'Active' : 'Closed'}
                          </span>
                        </div>
                        {ring.description && <p className="text-xs text-slate-400 mt-0.5">{ring.description}</p>}
                        <p className="text-[11px] font-mono text-indigo-300 truncate mt-1">{ring.directoryUrl}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <button
                          type="button"
                          onClick={() => {
                            void copyToClipboard(ring.directoryUrl);
                            notify('Copied the ring page link. Anyone can visit it, and Studio users can join from it.');
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold flex items-center gap-1"
                        >
                          <Copy className="w-3 h-3" /> Ring Page Link
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void copyToClipboard(ring.hubUrl);
                            notify('Copied the ring file address (the signed member list members sync).');
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 flex items-center gap-1"
                          title="The signed JSON that members' Studios sync. Share the ring page instead."
                        >
                          <Copy className="w-3 h-3" /> Ring File
                        </button>
                        <label className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800">
                          <input
                            type="checkbox"
                            checked={ring.maintainerIsMember}
                            onChange={(e) => handleUpdateHostedRing(ring, { maintainerIsMember: e.target.checked })}
                            className="accent-indigo-500"
                          />
                          I'm a member
                        </label>
                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateHostedRing(ring, { status: ring.status === 'active' ? 'closed' : 'active' })
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700"
                        >
                          {ring.status === 'active' ? 'Close Ring' : 'Reopen'}
                        </button>
                        {ring.status === 'closed' &&
                          (() => {
                            // Same rule as deleteHostedRing: members must have seen the published "closed" file
                            const closedIsLive =
                              Date.parse(publishSettings.lastPublishedAt || '') >= Date.parse(ring.updatedAt);
                            return (
                              <button
                                type="button"
                                onClick={() => handleDeleteHostedRing(ring)}
                                disabled={!closedIsLive}
                                title={
                                  closedIsLive
                                    ? 'Delete this ring and its member list from Studio.'
                                    : 'Publish once after closing so members learn the ring closed, then you can delete it.'
                                }
                                className="px-2.5 py-1.5 rounded-lg bg-rose-500/15 text-rose-300 hover:bg-rose-500/25 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-rose-500/15 flex items-center gap-1"
                              >
                                <Trash2 className="w-3 h-3" /> Delete Ring
                              </button>
                            );
                          })()}
                      </div>
                    </div>

                    <HostedRingPageEditor
                      ring={ring}
                      albums={bundle.albums.albums}
                      mediaSrc={mediaSrc}
                      onSave={(updates) => handleUpdateHostedRing(ring, updates)}
                      onPreview={() => window.studioApi!.previewHostedRing(ring.id)}
                    />

                    {ring.members.length === 0 ? (
                      <p className="text-xs text-slate-400">
                        No other members yet. Share the ring page link, then review the request links people send you.
                      </p>
                    ) : (
                      <ul className="divide-y divide-slate-800 text-xs">
                        {ring.members.map((member, idx) => (
                          <li key={member.siteUrl} className="py-2 flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0">
                              <span className="font-medium">{member.displayName}</span>{' '}
                              <span className="font-mono text-slate-400">{member.siteUrl}</span>
                              <div className="text-[11px] text-slate-400">
                                {member.confirmedAt
                                  ? `Confirmed${member.lastVerifiedAt ? ` · checked ${formatRelativeTime(member.lastVerifiedAt)}` : ''}`
                                  : 'Approved, waiting for them to publish the ring'}
                                {member.hidden && ' · hidden from Prev/Next/Random'}
                                {member.flagged && (
                                  <span className="text-amber-300">
                                    {' '}· ⚠ site unreachable or key changed for over a week
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => handleRingMemberAction(ring, member, 'up')}
                                className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40"
                                title="Move up"
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                disabled={idx === ring.members.length - 1}
                                onClick={() => handleRingMemberAction(ring, member, 'down')}
                                className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40"
                                title="Move down"
                              >
                                ↓
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRingMemberAction(ring, member, member.hidden ? 'show' : 'hide')}
                                className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700"
                                title="Hidden members stay in the ring but are skipped by Prev / Next / Random"
                              >
                                {member.hidden ? 'Show' : 'Hide'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRingMemberAction(ring, member, 'remove')}
                                className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700"
                              >
                                Remove
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRingMemberAction(ring, member, 'ban')}
                                className="px-2 py-1 rounded bg-rose-950/40 hover:bg-rose-900/50 border border-rose-500/30 text-rose-300"
                              >
                                Ban
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}

                    {ring.bans.length > 0 && (
                      <details className="text-xs">
                        <summary className="cursor-pointer text-slate-400">Banned sites ({ring.bans.length}, private)</summary>
                        <ul className="mt-2 space-y-1">
                          {ring.bans.map((ban) => (
                            <li key={ban.siteUrl} className="flex items-center justify-between gap-2">
                              <span className="font-mono text-slate-400">
                                {ban.siteUrl}
                                {ban.reason ? ` · ${ban.reason}` : ''}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  handleRingMemberAction(ring, { siteUrl: ban.siteUrl, displayName: ban.siteUrl }, 'unban')
                                }
                                className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700"
                              >
                                Unban
                              </button>
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                ))}
              </div>
              )}

              {/* Friends List */}
              {friendsSubTab === 'friends' && (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h3 className="font-bold text-lg">
                    Your Friends ({allFriends.length} Total • {circleFriends.length} in Circle •{' '}
                    {bundle.connections.friends.length} Public)
                  </h3>
                  <div className="flex items-center gap-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setFriendsFilter('all')}
                      className={`px-2.5 py-1 rounded-full border ${
                        friendsFilter === 'all'
                          ? 'bg-slate-700 border-slate-600 text-slate-100'
                          : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      All ({allFriends.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setFriendsFilter('circle')}
                      aria-pressed={friendsFilter === 'circle'}
                      className={`px-2.5 py-1 rounded-full border flex items-center gap-1 ${
                        friendsFilter === 'circle'
                          ? 'bg-indigo-500/20 border-indigo-500/50 text-indigo-200'
                          : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-indigo-200'
                      }`}
                    >
                      ★ Your Circle ({circleFriends.length})
                    </button>
                    {(friendsFilter === 'sync-problems' || allFriends.some((f) => f.lastSyncError)) && (
                      <button
                        type="button"
                        onClick={() => setFriendsFilter('sync-problems')}
                        aria-pressed={friendsFilter === 'sync-problems'}
                        className={`px-2.5 py-1 rounded-full border flex items-center gap-1 ${
                          friendsFilter === 'sync-problems'
                            ? 'bg-amber-500/20 border-amber-500/50 text-amber-200'
                            : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-amber-200'
                        }`}
                      >
                        <AlertTriangle className="w-3 h-3" /> Sync problems (
                        {allFriends.filter((f) => f.lastSyncError).length})
                      </button>
                    )}
                  </div>
                </div>
                {friendsFilter === 'circle' && circleFriends.length === 0 && (
                  <p className="text-xs text-slate-400 mb-3">
                    No friends in Your Circle yet. Click <strong>☆ Add to Circle</strong> on any
                    friend card to add them to your inner circle.
                  </p>
                )}
                {friendsFilter === 'sync-problems' && !allFriends.some((f) => f.lastSyncError) && (
                  <p className="text-xs text-slate-400 mb-3">
                    No friends have sync problems now. The last sync could use every document they publish.
                  </p>
                )}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {allFriends
                    .filter((f) =>
                      friendsFilter === 'all'
                        ? true
                        : friendsFilter === 'circle'
                          ? Boolean(f.inCircle)
                          : Boolean(f.lastSyncError)
                    )
                    .map((friend) => {
                    const isPublic = friend.visibility === 'public';
                    const isActuallyExported =
                      isPublic && Boolean(publishSettings.publishFriendsList);
                    const isEditingFriend = editingFriendId === friend.id;
                    return (
                      <div
                        key={friend.id}
                        className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col gap-3"
                      >
                        {isEditingFriend ? (
                          <FriendEditor
                            friend={friend}
                            errorMessage={errorMessage}
                            onSave={(edit) => handleSaveFriendEdit(friend, edit)}
                            onCancel={() => setEditingFriendId(null)}
                          />
                        ) : (
                          <>
                        <div className="flex items-start gap-3 min-w-0">
                          <img
                            src={friendAvatarSrc(friend.avatarUrl, friend.siteUrl)}
                            referrerPolicy="no-referrer"
                            alt={friend.displayName}
                            className="w-12 h-12 rounded-full object-cover bg-slate-800 shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <h4 className="font-bold text-sm truncate">{friend.displayName}</h4>
                              {friend.isAgent && renderStudioAgentBadge()}
                              <button
                                type="button"
                                onClick={() => setEditingFriendId(friend.id)}
                                className="text-slate-400 hover:text-indigo-300 shrink-0"
                                title={`Edit ${friend.displayName}`}
                                aria-label={`Edit ${friend.displayName}`}
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 mt-1">
                              <span
                                className={`text-[10px] px-2 py-0.5 rounded-full font-medium whitespace-nowrap ${
                                  isActuallyExported
                                    ? 'bg-amber-500/20 text-amber-300'
                                    : 'bg-emerald-500/20 text-emerald-300'
                                }`}
                              >
                                {isActuallyExported
                                  ? '🌐 Exported'
                                  : isPublic
                                  ? '🌐 Public (Blogroll Off)'
                                  : '🔒 Private (Local Only)'}
                              </span>
                              {friend.keyStatus === 'pinned' && (
                                <span
                                  className="text-[10px] px-2 py-0.5 rounded-full font-medium whitespace-nowrap bg-indigo-500/20 text-indigo-300 border border-indigo-500/30"
                                  title="Ed25519 Public Key Pinned via Trust-On-First-Use (TOFU)"
                                >
                                  🔐 Key Pinned (TOFU)
                                </span>
                              )}
                              {mutualFriendUrls.includes(friend.siteUrl) && (
                                <span
                                  className="text-[10px] px-2 py-0.5 rounded-full font-medium whitespace-nowrap bg-sky-500/20 text-sky-300 border border-sky-500/30"
                                  title="Their signed connections.json lists you as a friend"
                                >
                                  ↔ Mutual
                                </span>
                              )}
                              {friend.keyStatus === 'changed' && (
                                <button
                                  type="button"
                                  onClick={() => setKeyChangeFriendId(friend.id)}
                                  className="text-[10px] px-2 py-0.5 rounded-full font-bold whitespace-nowrap bg-rose-500/20 text-rose-300 border border-rose-500/40 hover:bg-rose-500/30"
                                  title="Their signing key changed without a signed rotation. Click to review it."
                                >
                                  🚨 Key Changed Warning!
                                </button>
                              )}
                              {friend.lastSyncError && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setOpenSyncProblemId((open) => (open === friend.id ? null : friend.id))
                                  }
                                  aria-expanded={openSyncProblemId === friend.id}
                                  className="text-[10px] px-2 py-0.5 rounded-full font-medium whitespace-nowrap bg-amber-500/20 text-amber-300 border border-amber-500/40 hover:bg-amber-500/30"
                                  title={`${friend.lastSyncError} — last attempt ${
                                    friend.lastSyncErrorAt ? formatRelativeTime(friend.lastSyncErrorAt) : 'recently'
                                  }`}
                                >
                                  ⚠ Sync problem
                                </button>
                              )}
                            </div>
                            {friend.lastSyncError && openSyncProblemId === friend.id && (
                              <div className="mt-1.5 p-2 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 space-y-1">
                                <p className="break-words">
                                  {friend.lastSyncError}
                                  {friend.lastSyncErrorAt && (
                                    <span className="text-amber-300/70">
                                      {' '}
                                      — last attempt {formatRelativeTime(friend.lastSyncErrorAt)}
                                    </span>
                                  )}
                                </p>
                                <p className="text-amber-300/70">
                                  Studio kept what it already had for these documents. It's usually a problem
                                  on their site: let them know, then use Sync JSON to try again.
                                </p>
                              </div>
                            )}
                            <p className="text-xs text-indigo-400 font-mono truncate mt-1.5" title={friend.siteUrl}>
                              {friend.siteUrl}
                            </p>
                            <p
                              className="text-[11px] text-slate-400 mt-0.5"
                              title={friend.lastCrawledAt || undefined}
                            >
                              {friend.lastCrawledAt
                                ? `Last synced ${formatRelativeTime(friend.lastCrawledAt)}`
                                : 'Never synced'}
                              {moderationFor(friend.siteUrl) === 'mute' && ' · Muted'}
                              {moderationFor(friend.siteUrl) === 'block' && ' · Blocked'}
                            </p>
                            {friend.bio && (
                              <p
                                className="text-xs text-slate-400 line-clamp-2 mt-1"
                                title={markdownToPlainText(friend.bio)}
                              >
                                {markdownToPlainText(friend.bio)}
                              </p>
                            )}
                            <div className="flex flex-wrap gap-1 mt-1.5">
                              <span
                                className={`text-[10px] px-2 py-0.5 rounded font-semibold whitespace-nowrap border ${
                                  friend.connectionState === 'friend'
                                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                                    : friend.connectionState === 'pending_out'
                                      ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                                      : friend.connectionState === 'pending_in'
                                        ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-200'
                                        : 'bg-slate-800 border-slate-700 text-slate-300'
                                }`}
                              >
                                {friend.connectionState === 'friend'
                                  ? '🤝 Friend · E2EE Ready'
                                  : friend.connectionState === 'pending_out'
                                    ? '⏳ Friend Request Sent'
                                    : friend.connectionState === 'pending_in'
                                      ? '📩 Friend Request Received'
                                      : '👁 Following · Public Only'}
                              </span>
                              {friend.relationship.map((r) => (
                                <span
                                  key={r}
                                  className="text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-300 whitespace-nowrap"
                                >
                                  {r}
                                </span>
                              ))}
                            </div>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-800">
                          <button
                            type="button"
                            disabled={!friend.inCircle && friend.connectionState !== 'friend'}
                            onClick={async () => {
                              const nextInCircle = !friend.inCircle;
                              if (nextInCircle && friend.connectionState !== 'friend') {
                                notify(
                                  `Complete a Friend Handshake with ${friend.displayName} before adding them to Your Circle.`
                                );
                                return;
                              }
                              await window.studioApi?.setFriendCircle?.(friend.id, nextInCircle);
                              await refreshStudioData();
                              notify(
                                nextInCircle
                                  ? `Added ${friend.displayName} to Your Circle.`
                                  : `Removed ${friend.displayName} from Your Circle.`
                              );
                            }}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition disabled:opacity-45 disabled:cursor-not-allowed ${
                              friend.inCircle
                                ? 'bg-indigo-600/25 border-indigo-500/50 text-indigo-200 hover:bg-indigo-600/35'
                                : 'bg-slate-800 border-transparent hover:bg-slate-700 text-slate-200'
                            }`}
                            title={
                              !friend.inCircle && friend.connectionState !== 'friend'
                                ? 'Complete a Friend Handshake first before adding to Your Circle'
                                : 'Include this friend in Your Circle (inner circle feed filter)'
                            }
                          >
                            {friend.inCircle ? '★ In Circle' : '☆ Add to Circle'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingFriendId(friend.id)}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs flex items-center gap-1"
                            title={`Edit ${friend.displayName}'s details`}
                          >
                            <Pencil className="w-3 h-3" /> Edit
                          </button>
                          <button
                            onClick={async () => {
                              const nextVis: FriendVisibility = isPublic ? 'private' : 'public';
                              await window.studioApi?.setFriendVisibility(friend.id, nextVis);
                              if (nextVis === 'public' && !publishSettings.publishFriendsList) {
                                const nextSettings = {
                                  ...publishSettings,
                                  publishFriendsList: true,
                                };
                                setPublishSettings(nextSettings);
                                await saveProfile({
                                  publishSettings: nextSettings,
                                });
                              }
                              await refreshStudioData();
                              notify(
                                `${friend.displayName} is now ${
                                  nextVis === 'private'
                                    ? 'Private (Local Crawler Only — hidden from connections.json)'
                                    : 'Public (Exported to connections.json & profile site)'
                                }`
                              );
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs"
                            title="Toggle whether this friend is exported to public connections.json or kept local-only"
                          >
                            {isPublic ? 'Make Private' : 'Make Public'}
                          </button>
                          <button
                            onClick={() => window.studioApi?.openExternal(friend.siteUrl.replace(/\/$/, '') + '/#photos')}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs"
                            title="Open their albums on their site"
                          >
                            Albums ↗
                          </button>
                          <button
                            onClick={async () => {
                              notify(`Crawling ${friend.siteUrl}...`);
                              const res = await window.studioApi?.crawlFriend(friend.siteUrl);
                              await refreshStudioData();
                              if (res?.success) {
                                notify(
                                  `Synced ${friend.displayName}: ${res.itemsIndexed} items indexed` +
                                    (res.entriesPruned ? `, ${res.entriesPruned} removed` : '') +
                                    (res.entriesRejected
                                      ? `, ${res.entriesRejected} spoofed entries rejected`
                                      : '') +
                                    (res.documentErrors?.length
                                      ? `. Couldn't use ${res.documentErrors.map((e) => e.doc).join(', ')} (see Sync problem)`
                                      : '') +
                                    '.'
                                );
                              } else if (res?.blocked) {
                                notify(`${friend.displayName} is blocked, so their site wasn't crawled.`);
                              } else {
                                notify(
                                  `Couldn't sync ${friend.siteUrl}: ${res?.error || 'site unreachable'}`
                                );
                              }
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs flex items-center gap-1"
                          >
                            <RefreshCw className="w-3 h-3" /> Sync JSON
                          </button>
                          {friend.keyStatus === 'changed' && (
                            <button
                              type="button"
                              onClick={() => setKeyChangeFriendId(friend.id)}
                              className="px-2.5 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-xs font-medium"
                              title="Review their new key and compare its fingerprint with them before trusting it"
                            >
                              Review New Key…
                            </button>
                          )}
                          {friend.keyStatus !== 'unverified' && (
                            <KeyWitnessCheck
                              api={webringHubApi}
                              webringHubs={webringHubs}
                              siteUrl={friend.siteUrl}
                              emphasized={friend.keyStatus === 'changed'}
                            />
                          )}
                          {friend.connectionState !== 'friend' && (
                            <button
                              type="button"
                              onClick={async () => {
                                if (!window.studioApi?.createFriendHandshake) return;
                                try {
                                  const res = await window.studioApi.createFriendHandshake(friend.siteUrl, 'request');
                                  setFriendNoticeLinks((prev) => ({ ...prev, [friend.siteUrl]: res.link }));
                                  const copied = await copyTextReliably(res.link);
                                  setHandshakeModal({
                                    kind: 'request',
                                    recipientName: friend.displayName,
                                    link: res.link,
                                    copied,
                                  });
                                  await refreshStudioData();
                                  notify(
                                    copied
                                      ? `Signed Friend Request link copied for ${friend.displayName}.`
                                      : `Signed Friend Request link ready for ${friend.displayName}.`
                                  );
                                } catch (err) {
                                  notify(`Could not create handshake: ${err instanceof Error ? err.message : String(err)}`);
                                }
                              }}
                              disabled={!publishSettings.lastPublishedAt}
                              className="px-2.5 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-200 disabled:opacity-50 text-xs font-medium flex items-center gap-1"
                              title={
                                publishSettings.lastPublishedAt
                                  ? 'Copy a signed v2 Friend Handshake request link to become Mutual Friends'
                                  : 'Publish your site first so they can verify your signed handshake'
                              }
                            >
                              <Send className="w-3 h-3" /> Request Friend
                            </button>
                          )}
                          {!mutualFriendUrls.includes(friend.siteUrl) && (
                            <button
                              onClick={() => handleLetThemKnow(friend)}
                              disabled={!publishSettings.lastPublishedAt}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 disabled:hover:bg-slate-800 text-xs flex items-center gap-1"
                              title={
                                publishSettings.lastPublishedAt
                                  ? 'Copy a signed link that tells them you added them'
                                  : 'Publish your site first: the link is checked against your published key'
                              }
                            >
                              <Send className="w-3 h-3" /> Let them know
                            </button>
                          )}
                          <select
                            value={moderationFor(friend.siteUrl) || ''}
                            onChange={(e) =>
                              handleSetModeration(
                                friend.siteUrl,
                                friend.displayName,
                                (e.target.value || null) as ModerationAction | null
                              )
                            }
                            className="px-2 py-1.5 rounded-lg bg-slate-800 text-xs"
                            title="Mute hides this friend from your feed. Block also drops their endorsements from your published site and stops crawling them."
                          >
                            <option value="">Visible</option>
                            <option value="mute">Muted</option>
                            <option value="block">Blocked</option>
                          </select>
                          <button
                            onClick={async () => {
                              if (
                                !window.confirm(
                                  `Remove ${friend.displayName}? Their crawled posts and endorsements are deleted too.`
                                )
                              ) {
                                return;
                              }
                              await window.studioApi?.deleteFriend(friend.id);
                              if (editingFriendId === friend.id) setEditingFriendId(null);
                              await refreshStudioData();
                            }}
                            className="ml-auto text-slate-400 hover:text-rose-400 p-1"
                            title={`Remove ${friend.displayName}`}
                            aria-label={`Remove ${friend.displayName}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                        {friendNoticeLinks[friend.siteUrl] && (
                          <div className="pt-2 border-t border-slate-800/70">
                            <WebringShareBlock
                              uri={friendNoticeLinks[friend.siteUrl]}
                              markdownLabel={`Added you on Circle Studio (${bundle.profile.displayName})`}
                              onStatus={notify}
                            />
                          </div>
                        )}
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
              )}
            </div>
          )}

          {/* TAB 4B: COMMUNITIES (WEBRING HUBS & OPT-IN WEBRING KIOSK) */}
          {activeTab === 'communities' && (
            <CommunitiesPanel
              key={activePersonaId}
              communities={webringHubs as CommunityHubView[]}
              sitePublished={Boolean(
                publishSettings.lastPublishedAt ||
                  (bundle.profile.siteUrl && !isPlaceholderSiteUrl(bundle.profile.siteUrl))
              )}
              friendSiteUrls={
                new Set(
                  allFriends.map((f) => f.siteUrl.trim().replace(/\/+$/, '').toLowerCase())
                )
              }
              onLookup={async (url) => {
                if (!window.studioApi?.communityLookup) throw new Error('Community lookup unavailable.');
                return window.studioApi.communityLookup(url);
              }}
              onJoin={async (url, opts) => {
                if (!window.studioApi?.communityJoin) throw new Error('Community join unavailable.');
                const res = await window.studioApi.communityJoin(url, opts);
                await reloadWebringHubs();
                return res;
              }}
              onSetVisibility={async (url, visibility, webringOptIn) => {
                if (!window.studioApi?.communitySetVisibility) throw new Error('Community visibility unavailable.');
                const res = await window.studioApi.communitySetVisibility(url, visibility, webringOptIn);
                await reloadWebringHubs();
                return res;
              }}
              onLeave={async (url) => {
                if (!window.studioApi?.communityLeave) throw new Error('Community leave unavailable.');
                const res = await window.studioApi.communityLeave(url);
                await reloadWebringHubs();
                return res;
              }}
              onRemove={async (url, options) => {
                if (!window.studioApi?.removeWebringHub) throw new Error('Remove hub unavailable.');
                await window.studioApi.removeWebringHub(url, options);
                await reloadWebringHubs();
              }}
              onRefreshStatus={async (url) => {
                if (!window.studioApi?.communityRefreshStatus) throw new Error('Refresh status unavailable.');
                const res = await window.studioApi.communityRefreshStatus(url);
                await reloadWebringHubs();
                return res;
              }}
              onNavigate={async (url, dir, fromDid) => {
                if (!window.studioApi?.communityNavigate) throw new Error('Community navigation unavailable.');
                return window.studioApi.communityNavigate(url, dir, fromDid);
              }}
              onListMembers={async (url, opts) => {
                if (!window.studioApi?.communityMembers) throw new Error('Community directory unavailable.');
                return window.studioApi.communityMembers(url, opts);
              }}
              onAddFriend={async (member) => {
                if (!window.studioApi?.addFriend) throw new Error('Add friend unavailable.');
                await window.studioApi.addFriend({
                  siteUrl: member.siteUrl,
                  displayName: member.displayName || member.handle || member.siteUrl,
                  handle: member.handle || '',
                  bio: member.bio || member.tagline || '',
                  avatarUrl: member.avatarUrl || '',
                  visibility: 'private',
                });
                await refreshStudioData();
              }}
              onLaunchHub={(url, targetPath) => {
                void window.studioApi?.launchWebringHub?.(url, targetPath);
              }}
              onOpenExternal={(url) => {
                void window.studioApi?.openExternal(url);
              }}
              onOpenHubFeed={(hubUrl) => {
                setSelectedHubFeedUrl(hubUrl);
                setFriendsSubTab('hub-feed');
                setActiveTab('friends');
              }}
              onNotify={notify}
            />
          )}

          {/* TAB 4C: MEMORY & PRIVATE NOTES (AGENTIC MEMORY ENGINE) */}
          {activeTab === 'memory' && (
            <div className="space-y-6">
              <MemoryPanel
                activePersonaId={activePersonaId}
                onSearch={async (opts) => {
                  if (!window.studioApi?.searchMemory) return [];
                  return window.studioApi.searchMemory(opts);
                }}
                onGetStats={async () => {
                  if (!window.studioApi?.getMemoryStats) {
                    return {
                      ownPosts: 0,
                      privateNotes: 0,
                      savedBookmarks: 0,
                      circleFriends: 0,
                      totalFriends: 0,
                      verifiedFeedEntries: 0,
                      communities: 0,
                      topTags: [],
                    };
                  }
                  return window.studioApi.getMemoryStats();
                }}
                onListNotes={async () => {
                  if (!window.studioApi?.listMemoryNotes) return [];
                  return window.studioApi.listMemoryNotes();
                }}
                onCreateNote={async (input) => {
                  if (!window.studioApi?.createMemoryNote) throw new Error('Memory notes unavailable.');
                  return window.studioApi.createMemoryNote(input);
                }}
                onUpdateNote={async (id, updates) => {
                  if (!window.studioApi?.updateMemoryNote) throw new Error('Memory notes unavailable.');
                  return window.studioApi.updateMemoryNote(id, updates);
                }}
                onDeleteNote={async (id) => {
                  if (!window.studioApi?.deleteMemoryNote) throw new Error('Memory notes unavailable.');
                  return window.studioApi.deleteMemoryNote(id);
                }}
                onPromoteNote={async (id) => {
                  if (!window.studioApi?.promoteMemoryNote) throw new Error('Promote note unavailable.');
                  const res = await window.studioApi.promoteMemoryNote(id);
                  await refreshStudioData();
                  return res;
                }}
                onOpenExternal={(url) => void window.studioApi?.openExternal(url)}
                onNotify={notify}
              />
              <SteeringRulesPanel
                rules={steeringRules}
                onCreate={async (input) => {
                  await window.studioApi?.createSteeringRule?.(input);
                  await reloadSteeringState();
                  notify(`Saved [${input.category}] steering rule.`);
                }}
                onUpdate={async (id, patch) => {
                  await window.studioApi?.updateSteeringRule?.(id, patch);
                  await reloadSteeringState();
                }}
                onDelete={async (id) => {
                  await window.studioApi?.deleteSteeringRule?.(id);
                  await reloadSteeringState();
                  notify('Deleted steering rule.');
                }}
              />
            </div>
          )}

          {/* TAB 4D: TOOLSMITH (ADVANCED MODE SANDBOXED CODE EXECUTOR) */}
          {activeTab === 'toolsmith' && (
            <ToolsmithPanel
              activePersonaId={activePersonaId}
              onListTools={async () => (window.studioApi?.listUserTools ? window.studioApi.listUserTools() : [])}
              onSaveTool={async (input) => {
                if (!window.studioApi?.saveUserTool) throw new Error('Toolsmith save unavailable.');
                return window.studioApi.saveUserTool(input);
              }}
              onDeleteTool={async (toolId) => {
                if (!window.studioApi?.deleteUserTool) throw new Error('Toolsmith delete unavailable.');
                return window.studioApi.deleteUserTool(toolId);
              }}
              onRunTool={async (opts) => {
                if (!window.studioApi?.runUserTool) throw new Error('Toolsmith runner unavailable.');
                return window.studioApi.runUserTool(opts);
              }}
              onListToolPages={async () => (window.studioApi?.listToolPages ? window.studioApi.listToolPages() : [])}
              onDeleteToolPage={async (slug) => {
                if (!window.studioApi?.deleteToolPage) throw new Error('Tool page delete unavailable.');
                return window.studioApi.deleteToolPage(slug);
              }}
              onGenerateWithLocalLlm={
                window.studioApi?.generateToolWithLocalLlm
                  ? async (prompt) => window.studioApi!.generateToolWithLocalLlm!(prompt)
                  : undefined
              }
              onApplied={async () => {
                await refreshStudioData();
              }}
            />
          )}

          {/* TAB 5: NEIGHBORHOOD FEED (PULL FEDERATION) */}
          {activeTab === 'feed' && (
            <div className="max-w-4xl mx-auto space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-2xl font-bold">Neighborhood Ring Feed</h2>
                  <p className="text-sm text-slate-400 mt-1">
                    Chronological, algorithm-free updates pulled directly from your friends' static{' '}
                    <code>/api/albums.json</code> and <code>/api/items.json</code> endpoints.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex rounded-xl bg-slate-900 border border-slate-800 p-1 text-xs" role="tablist" aria-label="Show posts from">
                    {(
                      [
                        ['friends', 'Network'],
                        ['circle', `★ Your Circle${circleFriends.length ? ` (${circleFriends.length})` : ''}`],
                        ['everyone', 'Everyone'],
                        ['me', 'Just me'],
                        ['saved', `Saved${savedPosts.length ? ` (${savedPosts.length})` : ''}`],
                      ] as const
                    ).map(([scope, label]) => (
                      <button
                        key={scope}
                        type="button"
                        role="tab"
                        aria-selected={feedScope === scope}
                        onClick={() => setFeedScope(scope)}
                        className={`px-3 py-1.5 rounded-lg font-medium transition ${
                          feedScope === scope ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {feedScope !== 'saved' && (
                    <div
                      className="inline-flex rounded-xl bg-slate-900 border border-slate-800 p-1 text-xs"
                      role="group"
                      aria-label="Filter feed by post visibility"
                    >
                      {(
                        [
                          ['all', 'All'],
                          ['public', '🌐 Public'],
                          ['friends', `🔒 Private${privateInScopeCount ? ` (${privateInScopeCount})` : ''}`],
                        ] as const
                      ).map(([aud, label]) => (
                        <button
                          key={aud}
                          type="button"
                          aria-pressed={feedAudienceFilter === aud}
                          onClick={() => setFeedAudienceFilter(aud)}
                          className={`px-2.5 py-1.5 rounded-lg font-medium transition ${
                            feedAudienceFilter === aud
                              ? aud === 'friends'
                                ? 'bg-emerald-600 text-white'
                                : 'bg-indigo-600 text-white'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                  <label className="flex items-center gap-1.5 text-xs text-slate-400" title="How long friends' posts stay in your feed">
                    Keep
                    <select
                      value={feedRetentionDays}
                      onChange={(e) => handleSetFeedRetention(Number(e.target.value))}
                      className="px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-200"
                    >
                      <option value={7}>1 week</option>
                      <option value={30}>1 month</option>
                      <option value={90}>3 months</option>
                      <option value={365}>1 year</option>
                      <option value={0}>Forever</option>
                    </select>
                  </label>
                  <div
                    role="group"
                    aria-label="Feed text size"
                    className="inline-flex items-center rounded-xl bg-slate-900 border border-slate-800 overflow-hidden text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => stepFeedFontSize(-1)}
                      disabled={feedFontSize === 'sm'}
                      aria-label="Decrease feed text size"
                      title="Decrease text size"
                      className="px-2.5 py-1.5 font-semibold text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-35 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-400"
                    >
                      A−
                    </button>
                    <button
                      type="button"
                      onClick={() => setAndPersistFeedFontSize('md')}
                      aria-label={`Feed text size: ${feedFontSize.toUpperCase()}. Click to reset to default.`}
                      title="Reset text size to default"
                      className="px-2 py-1.5 text-[11px] font-bold uppercase tracking-wider text-indigo-300 border-x border-slate-800 hover:bg-slate-800 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-400"
                    >
                      {feedFontSize}
                    </button>
                    <button
                      type="button"
                      onClick={() => stepFeedFontSize(1)}
                      disabled={feedFontSize === 'xl'}
                      aria-label="Increase feed text size"
                      title="Increase text size"
                      className="px-2.5 py-1.5 font-semibold text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-35 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-400"
                    >
                      A+
                    </button>
                  </div>
                  <button
                    onClick={handleSyncAllFriends}
                    disabled={isSyncingFriends}
                    className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-semibold text-xs flex items-center gap-2 shadow"
                  >
                    <RefreshCw className={`w-4 h-4 ${isSyncingFriends ? 'animate-spin' : ''}`} />
                    {isSyncingFriends ? 'Syncing...' : 'Sync All Friends Now'}
                  </button>
                </div>
              </div>

              {feedScope !== 'saved' && (
                <div className="space-y-3">
                  <div className="relative">
                    <Search
                      aria-hidden="true"
                      className="w-4 h-4 text-slate-400 pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2"
                    />
                    <input
                      type="search"
                      aria-label="Search Neighborhood Feed posts, bodies, authors, tags, and replies"
                      value={feedSearchQuery}
                      onChange={(e) => setFeedSearchQuery(e.target.value)}
                      placeholder="Search feed posts, body text, authors, tags, or replies…"
                      className="w-full pl-10 pr-20 py-2.5 rounded-xl bg-slate-900 border border-slate-800 text-sm text-white placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
                    />
                    {feedSearchQuery && (
                      <button
                        type="button"
                        onClick={() => setFeedSearchQuery('')}
                        aria-label="Clear feed search"
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 hover:text-white"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <FeedRankingControls config={feedRanking} onChange={handleUpdateFeedRanking} />
                </div>
              )}

              <p className="text-xs text-slate-400">
                Showing {visibleFeed.length}
                {trimmedFeedSearch ? ` of ${allScopedFeed.length}` : ''} entr
                {visibleFeed.length === 1 ? 'y' : 'ies'} from{' '}
                {new Set(visibleFeed.map((e) => e.friendSiteUrl)).size} site(s)
                {feedExclusions.muted + feedExclusions.blocked > 0 &&
                  ` · ${feedExclusions.muted + feedExclusions.blocked} hidden (muted ${feedExclusions.muted}, blocked ${feedExclusions.blocked})`}
                {feedExclusions.unverified > 0 &&
                  ` · ${feedExclusions.unverified} shown without a verified signature`}
                . Feed entries are never published; blocked sites' endorsements and unverified
                endorsements are also left out of your exported site.
              </p>

              {moderation.length > 0 && (
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    Muted & Blocked Sites
                  </h3>
                  {moderation.map((m) => (
                    <div key={m.siteUrl} className="flex items-center justify-between gap-3 text-xs">
                      <span className="font-mono text-slate-300 truncate">{m.siteUrl}</span>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`px-2 py-0.5 rounded-full font-medium ${
                            m.action === 'block'
                              ? 'bg-rose-500/20 text-rose-300'
                              : 'bg-amber-500/20 text-amber-300'
                          }`}
                        >
                          {m.action === 'block' ? 'Blocked' : 'Muted'}
                        </span>
                        <button
                          onClick={() => handleSetModeration(m.siteUrl, m.siteUrl, null)}
                          className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700"
                        >
                          {m.action === 'block' ? 'Unblock' : 'Unmute'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {feedScope === 'saved' ? (
                <SavedPostsView
                  saved={savedPosts}
                  mediaSrc={mediaSrc}
                  onOpen={(url) => window.studioApi?.openExternal(url)}
                  onRemove={async (saved) => {
                    if (!window.studioApi) return;
                    if (!window.confirm(`Remove "${saved.title}" from Saved? Its local image copy is deleted too.`)) return;
                    await window.studioApi.unsavePost(saved.id);
                    await refreshStudioData();
                  }}
                  onSaveNote={async (saved, note) => {
                    await window.studioApi?.updateSavedNote(saved.id, note);
                    setSavedPosts((prev) => prev.map((s) => (s.id === saved.id ? { ...s, note } : s)));
                  }}
                />
              ) : visibleFeed.length === 0 ? (
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-10 text-center space-y-3">
                  <Radio className="w-10 h-10 text-indigo-400 mx-auto" />
                  {trimmedFeedSearch ? (
                    <>
                      <h3 className="font-bold text-base">No matching posts</h3>
                      <p className="text-xs text-slate-400 max-w-md mx-auto">
                        No feed items matched &ldquo;{trimmedFeedSearch}&rdquo; in their title, body, tags, or replies.
                      </p>
                      <button
                        type="button"
                        onClick={() => setFeedSearchQuery('')}
                        className="mt-2 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
                      >
                        Clear search
                      </button>
                    </>
                  ) : feedScope === 'me' ? (
                    <>
                      <h3 className="font-bold text-base">You haven't posted yet</h3>
                      <p className="text-xs text-slate-400 max-w-md mx-auto">
                        Your wall posts, likes, shares and photos appear here once you add them.
                      </p>
                    </>
                  ) : feedScope === 'circle' ? (
                    <>
                      <h3 className="font-bold text-base">
                        {circleFriends.length === 0 ? 'Your Circle is empty' : 'No recent posts in Your Circle'}
                      </h3>
                      <p className="text-xs text-slate-400 max-w-md mx-auto">
                        {circleFriends.length === 0
                          ? 'Open Friends & Circle and click ☆ Add to Circle on your closest connections to build your inner circle.'
                          : 'Sync your friends to pull the latest posts from Your Circle.'}
                      </p>
                    </>
                  ) : (
                    <>
                      <h3 className="font-bold text-base">Your Neighborhood Feed is Ready</h3>
                      <p className="text-xs text-slate-400 max-w-md mx-auto">
                        Add friends in <strong>Friends &amp; Circle</strong>, then click{' '}
                        <strong>"Sync All Friends Now"</strong> above to pull their signed posts and
                        photos into your feed.
                      </p>
                    </>
                  )}
                </div>
              ) : openFeedAlbum ? (
                <FriendAlbumView
                  album={openFeedAlbum.album}
                  photos={openFeedAlbum.photos}
                  savedUrls={new Set(savedPosts.map((s) => s.canonicalUrl))}
                  onClose={() => setOpenFeedAlbum(null)}
                  onAction={handleIncomingDeepLink}
                  onToggleSave={handleToggleSaved}
                  onOpenSite={(url) => window.studioApi?.openExternal(url)}
                  onOpenImage={(url) =>
                    url.startsWith('studio-media:') ? window.studioApi?.openMedia(url) : window.studioApi?.openExternal(url)
                  }
                />
              ) : (
                <div className="space-y-4">
                  {visibleFeed
                    .map((entry) => {
                      const peerComments = networkFeed.filter(
                        (c) => c.entryType === 'comment' && c.targetUrl === entry.canonicalUrl
                      );
                      const myComments = bundle.items.items.filter(
                        (c) => c.type === 'comment' && c.targetUrl === entry.canonicalUrl
                      );
                      const isViewed = viewedFeedUrls.has(entry.canonicalUrl);
                      const isCollapsed = isViewed && !expandedViewedUrls.has(entry.canonicalUrl);
                      const relAge = formatRelativeTime(entry.createdAt);
                      const fullAge = formatFullLocalTime(entry.createdAt);
                      const displayTitle =
                        entry.title?.trim() ||
                        entry.commentary?.trim().split('\n')[0]?.slice(0, 80) ||
                        `${entry.friendName} (${entry.entryType})`;

                      if (isCollapsed) {
                        return (
                          <div
                            key={entry.id}
                            className="bg-slate-900/60 border border-slate-800/80 rounded-xl px-4 py-2.5 flex items-center justify-between gap-3"
                          >
                            <button
                              type="button"
                              onClick={() => handleToggleExpandViewed(entry.canonicalUrl)}
                              aria-expanded={false}
                              className="flex items-center gap-2.5 min-w-0 flex-1 text-left group"
                              title="Expand viewed item"
                            >
                              <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-indigo-300 shrink-0" />
                              <span className="text-xs font-semibold text-slate-300 group-hover:text-white truncate">
                                {displayTitle}
                              </span>
                              <span className="text-[11px] text-slate-400 shrink-0 hidden sm:inline">
                                · {entry.friendName}
                              </span>
                              {isAgentSiteUrl(entry.friendSiteUrl, entry.isMine) && renderStudioAgentBadge()}
                              {entry.audience === 'friends' && (
                                <span
                                  aria-label="Friends-only encrypted post"
                                  className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-200 border border-emerald-500/40 font-semibold shrink-0"
                                >
                                  🔒 Friends Only
                                </span>
                              )}
                              {relAge && (
                                <time
                                  dateTime={entry.createdAt}
                                  title={fullAge}
                                  className="text-[11px] text-slate-400 shrink-0"
                                >
                                  · {relAge}
                                </time>
                              )}
                            </button>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleToggleExpandViewed(entry.canonicalUrl)}
                                className="text-[11px] font-medium text-indigo-300 hover:text-indigo-200 px-2 py-0.5 rounded-lg bg-slate-800/80 hover:bg-slate-800"
                              >
                                Expand
                              </button>
                              <label className="inline-flex items-center gap-1.5 min-h-6 px-2 py-0.5 rounded-lg text-xs text-slate-300 hover:text-white cursor-pointer select-none">
                                <span>Viewed</span>
                                <input
                                  type="checkbox"
                                  checked={isViewed}
                                  onChange={(e) => void handleToggleFeedViewed(entry.canonicalUrl, e.target.checked)}
                                  className="accent-indigo-500 w-4 h-4"
                                />
                              </label>
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div
                          key={entry.id}
                          className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4"
                        >
                          <div className="space-y-2 min-w-0">
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex items-start gap-3.5 min-w-0">
                                <img
                                  src={
                                    entry.isMine && entry.friendAvatarUrl
                                      ? personaMediaSrc(activePersonaId, entry.friendAvatarUrl)
                                      : friendAvatarSrc(entry.friendAvatarUrl, entry.friendSiteUrl)
                                  }
                                  referrerPolicy="no-referrer"
                                  alt={entry.friendName}
                                  className="w-14 h-14 rounded-2xl object-cover shrink-0 border border-slate-700/80 shadow-sm bg-slate-800"
                                />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className={`font-bold ${feedTextClasses.author}`}>{entry.friendName}</span>
                                    {isAgentSiteUrl(entry.friendSiteUrl, entry.isMine) && renderStudioAgentBadge()}
                              {entry.audience === 'friends' && (
                                <span
                                  aria-label="Friends-only encrypted post"
                                  className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-200 border border-emerald-500/40 font-semibold shrink-0"
                                >
                                  🔒 Friends Only
                                </span>
                              )}
                                    {relAge && (
                                      <time
                                        dateTime={entry.createdAt}
                                        title={fullAge}
                                        className="text-[11px] text-slate-400"
                                      >
                                        · {relAge}
                                      </time>
                                    )}
                                    {entry.isMine ? (
                                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 font-semibold">
                                        You
                                      </span>
                                    ) : (
                                      <TrustBadge
                                        level={
                                          classifyTrustLevel({
                                            kind: 'peer',
                                            verifiedSignature: entry.verifiedSignature,
                                          }).level
                                        }
                                        compact
                                      />
                                    )}
                                    {entry.audience === 'friends' && (
                                      <span
                                        aria-label="Friends-only encrypted post"
                                        title="End-to-end encrypted for mutual friends only"
                                        className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-200 border border-emerald-500/40 font-semibold"
                                      >
                                        🔒 Friends Only
                                      </span>
                                    )}
                                    {feedRanking.mode === 'ranked' && scoreBreakdownById.get(entry.id) && (
                                      <FeedScoreBadge
                                        breakdown={scoreBreakdownById.get(entry.id)!}
                                        gravity={feedRanking.gravity}
                                      />
                                    )}
                                  </div>
                                  <p className="text-[11px] text-slate-400 font-mono truncate">
                                    {entry.friendSiteUrl}
                                  </p>
                                  {!entry.isMine && (
                                  <div className="flex gap-2 mt-0.5 text-[10px]">
                                    <button
                                      onClick={() =>
                                        handleSetModeration(entry.friendSiteUrl, entry.friendName, 'mute')
                                      }
                                      className="text-slate-400 hover:text-amber-300"
                                    >
                                      Mute
                                    </button>
                                    <button
                                      onClick={() =>
                                        handleSetModeration(entry.friendSiteUrl, entry.friendName, 'block')
                                      }
                                      className="text-slate-400 hover:text-rose-300"
                                    >
                                      Block
                                    </button>
                                  </div>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center gap-2 shrink-0">
                              {!entry.isMine && (
                                <button
                                  type="button"
                                  onClick={() => handleToggleSaved(entry)}
                                  className={`text-xs font-semibold px-2 py-0.5 rounded-full ${
                                    savedByUrl.has(entry.canonicalUrl)
                                      ? 'bg-amber-500/20 text-amber-300'
                                      : 'text-slate-400 hover:text-amber-300'
                                  }`}
                                  title={savedByUrl.has(entry.canonicalUrl) ? 'Remove from Saved' : 'Save a private copy'}
                                >
                                  {savedByUrl.has(entry.canonicalUrl) ? '★ Saved' : '☆ Save'}
                                </button>
                              )}
                              <span
                                className={`text-xs uppercase font-bold px-2.5 py-0.5 rounded-full shrink-0 ${
                                  entry.entryType === 'post'
                                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                                    : 'bg-indigo-500/20 text-indigo-300'
                                }`}
                              >
                                {entry.entryType === 'post' ? '📝 Wall Post' : entry.entryType}
                              </span>
                              {isViewed && (
                                <button
                                  type="button"
                                  onClick={() => handleToggleExpandViewed(entry.canonicalUrl)}
                                  className="text-[11px] font-medium text-indigo-300 hover:text-indigo-200 px-2 py-0.5 rounded-lg bg-slate-800 hover:bg-slate-700"
                                >
                                  Collapse
                                </button>
                              )}
                              <label
                                className="inline-flex items-center gap-1.5 min-h-6 px-2 py-0.5 rounded-lg text-xs text-slate-300 hover:text-white cursor-pointer select-none"
                                title={isViewed ? 'Uncheck to mark unread' : 'Mark as viewed and minimize'}
                              >
                                <span>Viewed</span>
                                <input
                                  type="checkbox"
                                  checked={isViewed}
                                  onChange={(e) => void handleToggleFeedViewed(entry.canonicalUrl, e.target.checked)}
                                  className="accent-indigo-500 w-4 h-4"
                                />
                              </label>
                              </div>
                            </div>

                            {entry.entryType === 'album' ? (
                              <>
                                <p className="text-xs text-slate-400 flex items-center gap-2">
                                  <span>
                                    {entry.friendName}{' '}
                                    {(entry.newCount ?? 0) > 0
                                      ? `added ${entry.newCount} photo${entry.newCount === 1 ? '' : 's'}`
                                      : 'posted an album'}
                                  </span>
                                  {(entry.newCount ?? 0) > 0 && (
                                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-indigo-500 text-white font-bold">
                                      {entry.newCount} new
                                    </span>
                                  )}
                                </p>
                                {(() => {
                                  const peek = (entry.peekUrls && entry.peekUrls.length ? entry.peekUrls : [entry.mediaUrl]).filter(Boolean);
                                  const extra = (entry.photoCount ?? 0) - 3;
                                  const side = peek.slice(1, 3);
                                  return peek.length > 0 ? (
                                    <button
                                      type="button"
                                      onClick={() => handleOpenFeedAlbum(entry)}
                                      className="grid grid-cols-3 grid-rows-2 gap-1 w-full h-56 rounded-xl overflow-hidden"
                                      title="Open album"
                                    >
                                      <img src={peek[0]} alt={entry.title} className={`${peek.length > 1 ? 'col-span-2' : 'col-span-3'} row-span-2 w-full h-full object-cover`} />
                                      {side.map((url, i) => (
                                        <div key={url + i} className={`relative w-full h-full ${side.length === 1 ? 'row-span-2' : ''}`}>
                                          <img src={url} alt="" className="w-full h-full object-cover" />
                                          {i === side.length - 1 && extra > 0 && (
                                            <span className="absolute inset-0 bg-black/55 flex items-center justify-center text-white font-bold">
                                              +{extra}
                                            </span>
                                          )}
                                        </div>
                                      ))}
                                    </button>
                                  ) : null;
                                })()}
                              </>
                            ) : (
                              entry.mediaUrl && (
                                <img
                                  src={entry.mediaUrl}
                                  alt={entry.title}
                                  className="w-full max-h-72 object-cover rounded-xl mt-2"
                                />
                              )
                            )}

                            <h4 className={`font-bold ${feedTextClasses.title} pt-1`}>
                              {entry.entryType === 'album' ? (
                                <button type="button" onClick={() => handleOpenFeedAlbum(entry)} className="text-left hover:text-indigo-300">
                                  {entry.title}
                                </button>
                              ) : (
                                entry.title
                              )}
                            </h4>
                            {entry.entryType === 'post' || entry.entryType === 'album' ? (
                              // Posts and album descriptions are Markdown; the renderer escapes everything first
                              <div
                                className={`studio-prose ${feedTextClasses.body} text-slate-300`}
                                dangerouslySetInnerHTML={{ __html: renderMarkdown(entry.commentary) }}
                              />
                            ) : (
                              <p className={`${feedTextClasses.body} text-slate-300 whitespace-pre-line`}>{entry.commentary}</p>
                            )}
                            {entry.entryType !== 'album' && (
                              <p className="text-xs font-mono text-indigo-400 truncate">
                                Indexed Target: {entry.targetUrl}
                              </p>
                            )}

                            {entry.isMine ? (
                              <div className="flex flex-wrap gap-2 pt-1">
                                <button
                                  onClick={() => window.studioApi?.openExternal(entry.friendSiteUrl)}
                                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium flex items-center gap-1"
                                  title="Opens your published site (as of your last publish)"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" /> View my site
                                </button>
                                {entry.entryType === 'album' && (
                                  <button
                                    onClick={() => handleOpenFeedAlbum(entry)}
                                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium"
                                  >
                                    Open album →
                                  </button>
                                )}
                                {entry.entryType !== 'album' && (
                                <button
                                  onClick={() => handleDeleteMyFeedEntry(entry)}
                                  className="px-3 py-1.5 rounded-lg bg-rose-950/40 hover:bg-rose-900/50 border border-rose-500/30 text-rose-300 text-xs font-medium flex items-center gap-1"
                                >
                                  <Trash2 className="w-3.5 h-3.5" /> Delete
                                </button>
                                )}
                              </div>
                            ) : (
                            <div className="flex flex-wrap gap-2 pt-1">
                              <button
                                onClick={() =>
                                  handleIncomingDeepLink({
                                    action: 'like',
                                    targetUrl: entry.canonicalUrl,
                                    title: entry.title,
                                    authorName: entry.friendName,
                                    authorUrl: entry.friendSiteUrl,
                                    mediaUrl: entry.mediaUrl,
                                  })
                                }
                                className="px-3 py-1.5 rounded-lg bg-pink-500/20 text-pink-300 hover:bg-pink-500/30 text-xs font-medium flex items-center gap-1"
                              >
                                <Heart className="w-3.5 h-3.5" /> Like
                              </button>
                              <button
                                onClick={() =>
                                  handleIncomingDeepLink({
                                    action: 'comment',
                                    targetUrl: entry.canonicalUrl,
                                    title: entry.title,
                                    authorName: entry.friendName,
                                    authorUrl: entry.friendSiteUrl,
                                  })
                                }
                                className="px-3 py-1.5 rounded-lg bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30 text-xs font-medium flex items-center gap-1"
                              >
                                <MessageSquare className="w-3.5 h-3.5" /> Comment
                              </button>
                              <button
                                disabled={entry.audience === 'friends'}
                                title={
                                  entry.audience === 'friends'
                                    ? 'Friends-Only encrypted posts cannot be publicly re-shared'
                                    : 'Re-share this post to your public wall'
                                }
                                onClick={() => {
                                  if (entry.audience === 'friends') return;
                                  handleIncomingDeepLink({
                                    action: 'share',
                                    targetUrl: entry.targetUrl,
                                    title: entry.title,
                                    authorName: entry.friendName,
                                    authorUrl: entry.friendSiteUrl,
                                    mediaUrl: entry.mediaUrl,
                                  });
                                }}
                                className="px-3 py-1.5 rounded-lg bg-indigo-500/20 text-indigo-300 hover:bg-indigo-500/30 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-medium flex items-center gap-1"
                              >
                                <Repeat2 className="w-3.5 h-3.5" /> Re-share
                              </button>
                            </div>
                            )}
                          </div>

                          {/* Threaded Comments Under This Feed Post */}
                          {(peerComments.length > 0 || myComments.length > 0) && (
                            <div className="pt-3 border-t border-slate-800 space-y-2">
                              <p className="text-xs font-bold text-slate-400 flex items-center gap-1.5">
                                <MessageSquare className="w-3.5 h-3.5 text-emerald-400" />
                                Threaded Ring Comments ({peerComments.length + myComments.length})
                              </p>
                              {peerComments.map((c) => (
                                <div
                                  key={c.id}
                                  className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-start gap-3"
                                >
                                  <img
                                    src={friendAvatarSrc(c.friendAvatarUrl, c.friendSiteUrl)}
                                    referrerPolicy="no-referrer"
                                    alt={c.friendName}
                                    className="w-10 h-10 rounded-xl object-cover shrink-0 border border-slate-700/80 bg-slate-800"
                                  />
                                  <div className="min-w-0 flex-1 space-y-1">
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-bold text-xs text-indigo-300 truncate inline-flex items-center gap-1.5">
                                        <span>{c.friendName}</span>
                                        {isAgentSiteUrl(c.friendSiteUrl, false) && renderStudioAgentBadge()}
                                        <span className="font-normal text-slate-400">({c.friendSiteUrl})</span>
                                      </span>
                                      <time
                                        dateTime={c.createdAt}
                                        title={formatFullLocalTime(c.createdAt)}
                                        className="text-[11px] text-slate-400 shrink-0"
                                      >
                                        {formatRelativeTime(c.createdAt)}
                                      </time>
                                    </div>
                                    <div
                                      className={`studio-prose ${feedTextClasses.reply} text-slate-200`}
                                      dangerouslySetInnerHTML={{ __html: renderMarkdown(c.commentary) }}
                                    />
                                  </div>
                                </div>
                              ))}
                              {myComments.map((c) => (
                                <div
                                  key={c.id}
                                  className="p-3 rounded-xl bg-emerald-950/20 border border-emerald-500/30 flex items-start gap-3"
                                >
                                  <img
                                    src={
                                      bundle.profile.avatarUrl
                                        ? personaMediaSrc(activePersonaId, bundle.profile.avatarUrl)
                                        : localAvatarDataUri(bundle.profile.siteUrl || bundle.profile.displayName)
                                    }
                                    alt={bundle.profile.displayName}
                                    className="w-10 h-10 rounded-xl object-cover shrink-0 border border-emerald-500/40 bg-slate-800"
                                  />
                                  <div className="min-w-0 flex-1 space-y-1">
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-bold text-xs text-emerald-300 truncate inline-flex items-center gap-1.5">
                                        <span>{bundle.profile.displayName} (You)</span>
                                        {bundle.profile.isAgent && renderStudioAgentBadge()}
                                      </span>
                                      <time
                                        dateTime={c.createdAt}
                                        title={formatFullLocalTime(c.createdAt)}
                                        className="text-[11px] text-slate-400 shrink-0"
                                      >
                                        {formatRelativeTime(c.createdAt)}
                                      </time>
                                    </div>
                                    <div
                                      className={`studio-prose ${feedTextClasses.reply} text-slate-200`}
                                      dangerouslySetInnerHTML={{ __html: renderMarkdown(c.commentary) }}
                                    />
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                </div>
              )}
            </div>
          )}

          {/* TAB 6: LIVE SITE PREVIEW */}
          {activeTab === 'preview' && (
            <div className="grid grid-cols-1 xl:grid-cols-[22rem_1fr] gap-5 items-start">
              <SiteDesignPanel
                theme={bundle.profile.theme}
                appearance={bundle.profile.appearance}
                layout={bundle.profile.layout}
                albums={bundle.albums.albums}
                items={bundle.items.items}
                publishFriendsList={Boolean(publishSettings.publishFriendsList)}
                guestbookConfigured={Boolean(bundle.profile.commentConfig && bundle.profile.commentConfig.provider !== 'none')}
                authorName={bundle.profile.displayName}
                mediaSrc={mediaSrc}
                onNotify={notify}
                onSave={async (updates) => {
                  if (!window.studioApi) return;
                  await saveProfile(updates);
                  await refreshStudioData();
                }}
              />
            <div className="space-y-4 min-w-0">
              {/* Top Preview Mode & Local Test Export Bar */}
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPreviewRenderMode('studio')}
                      className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition flex items-center gap-1.5 ${
                        previewRenderMode === 'studio'
                          ? 'bg-indigo-600 text-white shadow'
                          : 'bg-slate-950 text-slate-400 hover:text-white border border-slate-800'
                      }`}
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      Studio Interactive Preview
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!testExportResult) {
                          await handleRunTestExportPreview(false);
                        } else {
                          setPreviewRenderMode('exported-http');
                        }
                      }}
                      className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition flex items-center gap-1.5 ${
                        previewRenderMode === 'exported-http'
                          ? 'bg-emerald-700 text-white shadow'
                          : 'bg-slate-950 text-slate-400 hover:text-white border border-slate-800'
                      }`}
                    >
                      <Globe className="w-3.5 h-3.5" />
                      Test-Exported Static Build (Local HTTP Server)
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleRunTestExportPreview(false)}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 font-semibold text-xs flex items-center gap-1.5 transition"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      {testExportResult ? 'Rebuild Local Test Export' : 'Run Local Test Export'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRunTestExportPreview(true)}
                      className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs flex items-center gap-1.5 shadow transition"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Test Export & Open in Browser
                    </button>
                  </div>
                </div>

                {/* Test Export Pre-Publish Verification Report */}
                {testExportResult && (
                  <div className="p-3.5 rounded-xl bg-slate-950 border border-emerald-500/30 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-bold text-[11px]">
                          ✓ LOCAL TEST BUILD READY
                        </span>
                        <span className="text-slate-300">
                          Serving exported files on loopback HTTP server:
                        </span>
                        <button
                          type="button"
                          onClick={() => window.studioApi?.openExternal(testExportResult.previewUrl)}
                          className="font-mono text-indigo-400 hover:text-indigo-300 underline font-semibold flex items-center gap-1"
                        >
                          {testExportResult.previewUrl}
                          <ExternalLink className="w-3 h-3" />
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            window.studioApi?.openExternal(
                              `${testExportResult.previewUrl}api/manifest.json`
                            )
                          }
                          className="px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-800 font-mono text-[11px] text-slate-300"
                        >
                          /api/manifest.json ↗
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            window.studioApi?.openExternal(
                              `${testExportResult.previewUrl}.well-known/did.json`
                            )
                          }
                          className="px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-800 font-mono text-[11px] text-slate-300"
                        >
                          /.well-known/did.json ↗
                        </button>
                        <button
                          type="button"
                          onClick={() => window.studioApi?.openPath(testExportResult.outputDir)}
                          className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-200 font-medium flex items-center gap-1"
                        >
                          <FolderOutput className="w-3 h-3" />
                          Open Test Folder
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400 pt-1 border-t border-slate-800/80">
                      <span className="text-emerald-400 font-medium">
                        {testExportResult.checks.hasIndexHtml ? '✓ index.html' : '✗ index.html'}
                      </span>
                      <span className="text-emerald-400 font-medium">
                        {testExportResult.checks.hasNoJekyll
                          ? '✓ .nojekyll (GitHub Pages ready)'
                          : '✗ .nojekyll'}
                      </span>
                      <span className="text-emerald-400 font-medium">
                        {testExportResult.checks.hasDidJson
                          ? '✓ did.json & /.well-known/did.json (Ed25519 Signed)'
                          : '✗ did.json'}
                      </span>
                      <span>
                        • Files Written: <strong>{testExportResult.filesWritten.length}</strong> (
                        {testExportResult.filesWritten
                          .map((f) => `${f.relativePath} (${(f.sizeBytes / 1024).toFixed(1)} KB)`)
                          .join(', ')}
                        )
                      </span>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 pt-1">
                  <span>
                    {previewRenderMode === 'exported-http' && testExportResult ? (
                      <>
                        <strong>Live Exported Site Preview:</strong> Rendering the actual exported{' '}
                        <code>index.html</code> and fetching <code>/api/*.json</code> over{' '}
                        <code>{testExportResult.previewUrl}</code> exactly as visitors will see it
                        after publishing.
                      </>
                    ) : (
                      <>
                        <strong>Interactive Preview:</strong> Clicking any <em>Like</em>,{' '}
                        <em>Share</em>, or <em>Add Friend</em> button below simulates a{' '}
                        <code>webring://</code> protocol action inside the Studio.
                      </>
                    )}
                  </span>
                  <span className="font-mono text-indigo-400">Theme: {bundle.profile.theme}</span>
                </div>
              </div>

              <div className="relative rounded-2xl overflow-hidden border border-slate-800 shadow-2xl bg-slate-950">
                {previewIdleStopped && (
                  <button
                    type="button"
                    onClick={() => void restartPreview()}
                    className="absolute inset-0 z-10 flex items-center justify-center bg-slate-950/85 text-sm font-semibold text-slate-200 hover:text-white"
                  >
                    Preview stopped — click to restart
                  </button>
                )}
                {previewRenderMode === 'exported-http' && testExportResult ? (
                  <iframe
                    key={`${testExportResult.previewUrl}-${iframeRefreshKey}`}
                    src={testExportResult.previewUrl}
                    sandbox="allow-scripts allow-same-origin"
                    allow="fullscreen"
                    title="Exported Static Profile Site Preview"
                    className="w-full h-[75vh] border-0 bg-slate-950"
                  />
                ) : (
                  <iframe
                    ref={previewFrameRef}
                    src={livePreviewUrl || 'about:blank'}
                    sandbox="allow-scripts"
                    allow="fullscreen"
                    title="Site preview"
                    className="w-full h-[75vh] border-0 bg-slate-950"
                  />
                )}
              </div>
            </div>
            </div>
          )}

          {/* TAB 7: JSON SCHEMA INSPECTOR */}
          {activeTab === 'schemas' && (
            <div className="max-w-5xl mx-auto space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-2xl font-bold">Standardized JSON Schema Output</h2>
                  <p className="text-sm text-slate-400 mt-1">
                    Inspect the live signed JSON documents that power your profile site and allow
                    other Circle Studio clients and ATProto bridges to index your content.
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { id: 'manifest', label: '/api/manifest.json' },
                      { id: 'did', label: '/.well-known/did.json' },
                      { id: 'profile', label: '/api/profile.json' },
                      { id: 'albums', label: '/api/albums.json' },
                      { id: 'items', label: '/api/items.json' },
                      { id: 'connections', label: '/api/connections.json' },
                      { id: 'friendsFeed', label: '🔒 /api/friends-feed.enc.json' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      onClick={() => setSelectedSchemaFile(tab.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-mono transition ${
                        selectedSchemaFile === tab.id
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-900 text-slate-400 hover:bg-slate-800'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-950 border-b border-slate-800 flex items-center justify-between text-xs font-mono text-slate-400">
                  <span>
                    {selectedSchemaFile === 'friendsFeed'
                      ? `E2EE (X25519 + AES-256-GCM) · Signed with Ed25519Signature2020 (${bundle.profile.did}#key-1)`
                      : `Signed with Ed25519Signature2020 (${bundle.profile.did}#key-1)`}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await copyTextReliably(
                        JSON.stringify(getSelectedSchemaJson(), null, 2)
                      );
                      notify(ok ? 'Copied JSON document to clipboard!' : 'Could not copy JSON to clipboard.');
                    }}
                    className="flex items-center gap-1 text-indigo-400 hover:text-indigo-300"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy JSON
                  </button>
                </div>
                <pre tabIndex={0} role="region" aria-label="Generated JSON schema output" className="p-5 text-xs font-mono text-emerald-300 overflow-x-auto max-h-[65vh]">
                  {JSON.stringify(getSelectedSchemaJson(), null, 2)}
                </pre>
              </div>
            </div>
          )}

          {/* TAB 8: PUBLISH & SFTP */}
          {activeTab === 'publish' && (
            <div className="max-w-4xl mx-auto space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-2xl font-bold">Publish Static Profile Website & JSON Feeds</h2>
                  <p className="text-sm text-slate-400 mt-1">
                    Export your self-contained profile website and signed JSON endpoints to a local
                    folder (for GitHub Pages, Neocities, Netlify, or any HTTP host) or upload directly
                    via built-in SFTP/FTP.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setHelpSection('github-pages');
                    setActiveTab('help');
                  }}
                  className="px-3.5 py-2 rounded-xl bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-500/30 text-indigo-300 font-semibold text-xs flex items-center gap-1.5"
                >
                  <BookOpen className="w-4 h-4" />
                  Step-by-Step Deployment Guide
                </button>
              </div>

              <HorizontalTabs
                ariaLabel="Publish and deployment sections"
                activeId={publishSubTab}
                onChange={setPublishSubTab}
                tabs={
                  uiMode === 'simple'
                    ? [
                        { id: 'deploy', label: 'Put Changes Online' },
                        { id: 'schedule', label: 'Auto-Publish' },
                        { id: 'hubs', label: 'Communities', badge: webringHubs.length },
                        { id: 'deploy-site', label: 'Publish & Host Setup' },
                        { id: 'comments', label: 'Comments & Threads' },
                      ]
                    : [
                        { id: 'deploy', label: 'Step-by-Step Deploy' },
                        { id: 'schedule', label: 'Schedule' },
                        { id: 'hubs', label: 'Webring Hubs', badge: webringHubs.length },
                        { id: 'preflight', label: 'Preflight Setup' },
                        { id: 'local', label: 'Local Folder Export' },
                        { id: 'deploy-site', label: 'Deploy Site' },
                        { id: 'comments', label: 'Real-Time Comments' },
                        { id: 'analytics', label: 'Google Analytics' },
                        { id: 'adsense', label: 'Google AdSense' },
                      ]
                }
              />

              {publishSubTab === 'deploy' && (
                <div className="space-y-4">
              {setupApi && (
                <SetupHealthCard
                  status={setupStatus}
                  keyBackupStatus={keyBackupStatus}
                  onOpenWizard={() => void openSetupWizard()}
                  onRefresh={() => {
                    void refreshSetupStatus(true);
                    void window.studioApi?.getKeyBackupStatus?.().then(setKeyBackupStatus).catch(() => undefined);
                  }}
                  onOpenRecovery={() => setActiveTab('data')}
                  onDismissKeyBackup={() => {
                    void window.studioApi
                      ?.recordKeyBackup?.({ dismissedReminder: true })
                      .then(setKeyBackupStatus)
                      .catch(() => undefined);
                  }}
                />
              )}

              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 text-sm flex flex-wrap items-center justify-between gap-3">
                {publishSettings.lastPublishedAt ? (
                  <div className="space-y-0.5">
                    <p>
                      Last published{' '}
                      <strong title={publishSettings.lastPublishedAt}>
                        {formatRelativeTime(publishSettings.lastPublishedAt)}
                      </strong>{' '}
                      <span className="text-xs text-slate-400 font-mono">
                        ({new Date(publishSettings.lastPublishedAt).toLocaleString()})
                      </span>
                    </p>
                    <p className="text-xs text-slate-400">
                      Your public site is a snapshot from that moment. Anything added since then,
                      including newly synced endorsements, appears after you publish again.
                      {publishSettings.lastPublishedCounts &&
                        ` It contains ${publishSettings.lastPublishedCounts.itemCount} items, ${publishSettings.lastPublishedCounts.photoCount} photos and ${publishSettings.lastPublishedCounts.endorsementCount} endorsements.`}
                    </p>
                  </div>
                ) : (
                  <p className="text-slate-400">Not published yet.</p>
                )}
                {publishSettings.lastPublishedAt && publishedUpToDate && (
                  <span className="text-xs px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 font-medium">
                    ✓ Up to date
                  </span>
                )}
                {publishSettings.lastPublishedAt && !publishedUpToDate && changesSinceLastPublish > 0 && (
                  <span className="text-xs px-2.5 py-1 rounded-full bg-amber-500/20 text-amber-300 font-medium">
                    {changesSinceLastPublish} change{changesSinceLastPublish === 1 ? '' : 's'} since
                    last publish
                  </span>
                )}
                {publishSettings.lastPublishedAt && !isPlaceholderSiteUrl(bundle.profile.siteUrl) && (
                  <button
                    type="button"
                    onClick={() => openLiveSite(bundle.profile.siteUrl, publishSettings.lastPublishedAt!)}
                    title="Opens your site with the publish time added to the address, so the browser and any host cache fetch a fresh copy"
                    className="text-xs px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-medium flex items-center gap-1"
                  >
                    View live site
                    <ExternalLink className="w-3 h-3" />
                  </button>
                )}
              </div>
                </div>
              )}

              {/* Scheduled sync & publish */}
              {publishSubTab === 'schedule' && scheduleOverview && activeSchedule && (
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="font-bold text-base flex items-center gap-2">
                        <RefreshCw className="w-4 h-4 text-indigo-400" /> Schedule
                      </h3>
                      <p className="text-xs text-slate-400 mt-1">
                        Keep <strong>{activeSchedule.label}</strong> synced and published automatically.
                        Schedules run while Studio is open or in the menu bar; missed runs happen once
                        when Studio is back.
                      </p>
                    </div>
                    {scheduleOverview.app.paused && (
                      <span className="text-xs px-2.5 py-1 rounded-full bg-amber-500/20 text-amber-300 font-medium">
                        All schedules paused
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
                      <label className="flex items-center gap-2 text-sm font-semibold">
                        <input
                          type="checkbox"
                          checked={activeSchedule.schedule.sync.enabled}
                          onChange={(e) => handleSetSchedule({ sync: { enabled: e.target.checked } })}
                          className="accent-indigo-500"
                        />
                        Sync friends &amp; rings
                      </label>
                      {renderPresetPicker(activeSchedule.schedule.sync.preset, (preset) =>
                        handleSetSchedule({ sync: { preset } })
                      )}
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                        <label htmlFor="sched-sync-jitter">Anti-correlation jitter:</label>
                        <select
                          id="sched-sync-jitter"
                          value={activeSchedule.schedule.sync.jitterMinutes || 0}
                          onChange={(e) =>
                            handleSetSchedule({ sync: { jitterMinutes: Number(e.target.value) } })
                          }
                          className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-200"
                          title="Adds a random offset per cycle so multiple personas on the same machine don't poll remote hosts at the exact same second"
                        >
                          <option value={0}>Exact (0 min)</option>
                          <option value={5}>Up to 5 min</option>
                          <option value={15}>Up to 15 min</option>
                          <option value={30}>Up to 30 min</option>
                        </select>
                      </div>
                      {renderJobStatus(activeSchedule.schedule.sync, activeSchedule.nextSyncAt)}
                      <button
                        type="button"
                        disabled={Boolean(runningJob)}
                        onClick={() => handleRunJobNow('sync')}
                        className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs"
                      >
                        {runningJob === 'sync' ? 'Syncing...' : 'Run now'}
                      </button>
                    </div>

                    <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
                      <label className="flex items-center gap-2 text-sm font-semibold">
                        <input
                          type="checkbox"
                          checked={activeSchedule.schedule.publish.enabled}
                          onChange={(e) => handleSetSchedule({ publish: { enabled: e.target.checked } })}
                          className="accent-indigo-500"
                        />
                        Publish if anything changed
                      </label>
                      {renderPresetPicker(activeSchedule.schedule.publish.preset, (preset) =>
                        handleSetSchedule({ publish: { preset } })
                      )}
                      <div className="flex flex-wrap items-center gap-3 text-xs">
                        <select
                          aria-label="Scheduled publish destination"
                          value={activeSchedule.schedule.publish.destination}
                          onChange={(e) =>
                            handleSetSchedule({
                              publish: { destination: e.target.value as 'local' | 'remote' | 'github' | 'relay' },
                            })
                          }
                          className="px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-800"
                        >
                          <option value="local">To export folder</option>
                          <option value="remote">To SFTP / FTP host</option>
                          <option value="github">To GitHub Pages</option>
                        </select>
                        <label className="flex items-center gap-1.5 text-slate-300">
                          <input
                            type="checkbox"
                            checked={activeSchedule.schedule.publish.syncFirst}
                            onChange={(e) => handleSetSchedule({ publish: { syncFirst: e.target.checked } })}
                            className="accent-indigo-500"
                          />
                          Sync first
                        </label>
                        <select
                          aria-label="Scheduled publish anti-correlation jitter"
                          value={activeSchedule.schedule.publish.jitterMinutes || 0}
                          onChange={(e) =>
                            handleSetSchedule({ publish: { jitterMinutes: Number(e.target.value) } })
                          }
                          className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-200"
                          title="Random delay added to scheduled publishes to prevent timing correlation across personas"
                        >
                          <option value={0}>No jitter</option>
                          <option value={5}>+0–5m jitter</option>
                          <option value={15}>+0–15m jitter</option>
                          <option value={30}>+0–30m jitter</option>
                        </select>
                      </div>
                      {renderJobStatus(activeSchedule.schedule.publish, activeSchedule.nextPublishAt)}
                      <button
                        type="button"
                        disabled={Boolean(runningJob)}
                        onClick={() => handleRunJobNow('publish')}
                        className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs"
                      >
                        {runningJob === 'publish' ? 'Publishing...' : 'Run now'}
                      </button>
                    </div>
                  </div>

                  {heldPanelOpen && (
                    <HeldChangesPanel
                      changes={heldChanges}
                      onPreview={() => setActiveTab('preview')}
                      onReviewAndSteer={() => {
                        void reloadSteeringState();
                        setSteeringModalOpen(true);
                      }}
                      onRelease={releaseHeldChanges}
                      onKeepHolding={() => setHeldPanelOpen(false)}
                    />
                  )}
                  <DraftSteeringModal
                    open={steeringModalOpen}
                    items={bundle.items.items}
                    personaId={activePersonaId}
                    webringHubApi={webringHubApi}
                    webringHubs={webringHubs}
                    existingAnnotations={draftAnnotations}
                    onClose={() => setSteeringModalOpen(false)}
                    onRequestRevision={async ({ draftId, annotations }) => {
                      await window.studioApi?.saveDraftAnnotationsBatch?.({
                        draftId,
                        annotations: annotations as Array<{
                          category: SteeringCategory;
                          targetSnippet: string;
                          feedback: string;
                          instruction: string;
                        }>,
                      });
                      await reloadSteeringState();
                      notify(
                        `Saved ${annotations.length} steering critique(s) for revision. Your agent can fetch them via MCP.`
                      );
                    }}
                    onRelease={releaseHeldChanges}
                  />
                  <div id="auto-publish-card" className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
                    <label className="flex items-center gap-2 text-sm font-semibold">
                      <input
                        type="checkbox"
                        checked={activeSchedule.schedule.autoPublish.enabled}
                        onChange={(e) => handleSetSchedule({ autoPublish: { enabled: e.target.checked } })}
                        className="accent-indigo-500"
                      />
                      Auto-publish after changes
                    </label>
                    <p className="text-xs text-slate-400">
                      After you post, like, share, add photos, add a friend or change a webring, Studio waits,
                      then syncs and publishes{' '}
                      {activeSchedule.schedule.publish.destination === 'github'
                        ? 'to GitHub Pages'
                        : activeSchedule.schedule.publish.destination === 'remote'
                          ? 'to your SFTP / FTP host'
                          : 'to your export folder'}{' '}
                      (the destination above). Everything you do during the wait goes out in one publish.
                      Friends see it at their next sync.
                    </p>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                      <label htmlFor="sched-autopublish-delay">Wait before publishing:</label>
                      <select
                        id="sched-autopublish-delay"
                        value={activeSchedule.schedule.autoPublish.delaySeconds}
                        onChange={(e) =>
                          handleSetSchedule({
                            autoPublish: { delaySeconds: Number(e.target.value) as AutoPublishSettingsView['delaySeconds'] },
                          })
                        }
                        className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-200"
                      >
                        {AUTO_PUBLISH_DELAYS.map((d) => (
                          <option key={d.seconds} value={d.seconds}>
                            {d.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => setActiveTab('advanced')}
                        className="text-indigo-300 hover:underline ml-2"
                      >
                        Choose which changes trigger auto-publish →
                      </button>
                    </div>
                    {activeSchedule.autoPublishStatus?.lastResult && (
                      <p
                        className={`text-[11px] ${
                          activeSchedule.autoPublishStatus.lastResult.status === 'failed' ? 'text-rose-300' : 'text-slate-400'
                        }`}
                      >
                        Last: {activeSchedule.autoPublishStatus.lastResult.message}
                      </p>
                    )}
                  </div>

                  {scheduleOverview.personas.length > 1 && (() => {
                    const activeWsIds = activeWorkspaceId
                      ? new Set(
                          personas
                            .filter((p) => (p.workspaceIds || []).includes(activeWorkspaceId))
                            .map((p) => p.id)
                        )
                      : null;
                    const otherCount = activeWsIds
                      ? scheduleOverview.personas.filter((p) => !activeWsIds.has(p.personaId)).length
                      : 0;
                    const visibleSchedules =
                      activeWsIds && !showAllWorkspaceSchedules
                        ? scheduleOverview.personas.filter((p) => activeWsIds.has(p.personaId))
                        : scheduleOverview.personas;
                    return (
                    <div className="space-y-2">
                      {activeWsIds && otherCount > 0 && (
                        <label className="flex items-center gap-2 text-[11px] text-slate-400 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={showAllWorkspaceSchedules}
                            onChange={(e) => setShowAllWorkspaceSchedules(e.target.checked)}
                          />
                          Show schedules across all Workspaces (+{otherCount} outside this Workspace)
                        </label>
                      )}
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="text-slate-400 text-left">
                          <tr>
                            <th className="py-1 pr-3 font-medium">Persona</th>
                            <th className="py-1 pr-3 font-medium">Sync</th>
                            <th className="py-1 font-medium">Publish</th>
                          </tr>
                        </thead>
                        <tbody className="text-slate-300">
                          {visibleSchedules.map((p) => (
                            <tr key={p.personaId} className="border-t border-slate-800">
                              <td className="py-1.5 pr-3">{p.label}</td>
                              <td className="py-1.5 pr-3">
                                {p.schedule.sync.enabled
                                  ? `${p.describe.sync}${p.nextSyncAt ? ` · ${formatUpcoming(p.nextSyncAt)}` : ''}`
                                  : 'Off'}
                                {p.schedule.sync.lastResult?.status === 'failed' && (
                                  <span className="text-rose-300"> · last run failed</span>
                                )}
                              </td>
                              <td className="py-1.5">
                                {p.schedule.publish.enabled
                                  ? `${p.describe.publish}${p.nextPublishAt ? ` · ${formatUpcoming(p.nextPublishAt)}` : ''}`
                                  : 'Off'}
                                {p.schedule.publish.lastResult?.status === 'failed' && (
                                  <span className="text-rose-300"> · last run failed</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    </div>
                    );
                  })()}

                  <div className="flex flex-wrap gap-4 text-xs text-slate-300 border-t border-slate-800 pt-4">
                    {(
                      [
                        ['runInBackground', 'Keep running in the menu bar when the window is closed'],
                        ['startAtLogin', 'Start Studio at login (in the menu bar)'],
                        ['notifyOnFailure', 'Notify me when a scheduled job fails'],
                        ['paused', 'Pause all schedules'],
                      ] as const
                    ).map(([key, label]) => (
                      <label key={key} className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={scheduleOverview.app[key]}
                          onChange={(e) => handleSetSchedule({ app: { [key]: e.target.checked } })}
                          className="accent-indigo-500"
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                  {!scheduleOverview.app.runInBackground && (
                    <p className="text-[11px] text-amber-300">
                      With background mode off, schedules only run while the Studio window is open.
                    </p>
                  )}

                  <div id="proxy-settings" className="border-t border-slate-800 pt-4 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                        <input
                          type="checkbox"
                          checked={proxySettings.enabled}
                          onChange={(e) => handleSaveProxySettings({ enabled: e.target.checked })}
                          className="accent-indigo-500"
                        />
                        Route this persona's outbound syncs via SOCKS5 / Tor / HTTP Proxy
                      </label>
                      <span className="text-[11px] text-slate-400">
                        Stored locally per persona · never exported
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <input
                        type="text"
                        value={proxySettings.proxyUrl}
                        onChange={(e) =>
                          setProxySettings((prev) => ({ ...prev, proxyUrl: e.target.value }))
                        }
                        placeholder="socks5h://127.0.0.1:9050 (Tor) or socks5://127.0.0.1:1080"
                        className="flex-1 min-w-[16rem] px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => handleSaveProxySettings({ proxyUrl: proxySettings.proxyUrl })}
                        className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium"
                      >
                        Save Proxy
                      </button>
                    </div>
                    {proxySettings.unavailable && (
                      <p className="text-[11px] text-rose-300">
                        Saved proxy can't be unlocked on this device. Re-enter it to continue.
                      </p>
                    )}
                  </div>
                </div>
              )}

              {publishSubTab === 'hubs' && (
              <WebringHubListingsPanel
                api={webringHubApi}
                webringHubs={webringHubs}
                reload={reloadWebringHubs}
                hasPublished={Boolean(publishSettings.lastPublishedAt)}
                notify={notify}
                onOpenHubFeed={(hubUrl) => {
                  setSelectedHubFeedUrl(hubUrl);
                  setActiveTab('friends');
                  setFriendsSubTab('hub-feed');
                }}
              />
              )}

              {/* Pre-Publish Test Export & Local Browser Preview */}
              {publishSubTab === 'preflight' && (
              <div className="bg-indigo-950/25 border border-indigo-500/30 rounded-2xl p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300">
                      Recommended Pre-Flight Step
                    </span>
                    <h3 className="font-bold text-lg flex items-center gap-2 pt-1">
                      <Compass className="w-5 h-5 text-indigo-400" />
                      Test Export Locally & Preview Before Publishing
                    </h3>
                    <p className="text-xs text-slate-300 max-w-2xl leading-relaxed">
                      Generates a clean staging build of your static website (<code>index.html</code>,{' '}
                      <code>.nojekyll</code>, <code>/.well-known/did.json</code>, and signed{' '}
                      <code>/api/*.json</code> endpoints) and serves it on a local loopback web server (
                      <code>127.0.0.1</code>) so you can inspect and test everything in your browser
                      before deploying to GitHub Pages or SFTP/FTP.
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2.5 shrink-0">
                    <button
                      type="button"
                      onClick={async () => {
                        await handleRunTestExportPreview(false);
                        setActiveTab('preview');
                      }}
                      className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs shadow flex items-center gap-1.5 transition"
                    >
                      <Compass className="w-4 h-4" />
                      Test Export & Preview in Studio
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRunTestExportPreview(true)}
                      className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 font-semibold text-xs flex items-center gap-1.5 transition"
                    >
                      <ExternalLink className="w-4 h-4 text-indigo-400" />
                      Test Export & Open in Browser
                    </button>
                  </div>
                </div>

                {testExportResult && (
                  <div className="p-3.5 rounded-xl bg-slate-950/90 border border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-emerald-400 font-semibold">
                        ✓ Active Test Server:
                      </span>
                      <button
                        type="button"
                        onClick={() => window.studioApi?.openExternal(testExportResult.previewUrl)}
                        className="font-mono text-indigo-400 hover:underline font-semibold"
                      >
                        {testExportResult.previewUrl} ↗
                      </button>
                      <span className="text-slate-400">•</span>
                      <span className="text-slate-400">
                        {testExportResult.filesWritten.length} files generated •{' '}
                        {testExportResult.checks.publicFriendsExported} public friend(s) in{' '}
                        <code>connections.json</code>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => window.studioApi?.openPath(testExportResult.outputDir)}
                      className="text-xs text-slate-300 hover:text-white underline flex items-center gap-1"
                    >
                      <FolderOutput className="w-3.5 h-3.5" />
                      Inspect Test Files on Disk
                    </button>
                  </div>
                )}
              </div>
              )}

              {/* Option 1: Local Directory Export */}
              {publishSubTab === 'local' && (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
                <h3 className="font-bold text-lg flex items-center gap-2">
                  <FolderOutput className="w-5 h-5 text-emerald-400" />
                  Local Folder Export (Static HTML + JSON Bundle)
                </h3>
                <p className="text-xs text-slate-400">
                  Generates <code>index.html</code>, <code>/.well-known/did.json</code>,{' '}
                  <code>/api/manifest.json</code>, <code>/api/profile.json</code>,{' '}
                  <code>/api/albums.json</code>, <code>/api/items.json</code>,{' '}
                  <code>/api/connections.json</code>, and a signed ring file plus directory page for each
                  ring you host.
                </p>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={publishSettings.exportPath}
                    readOnly
                    aria-label="Export folder"
                    title="Change it with Change folder…"
                    placeholder="Default: AppData/webring-studio/exported-profile-site"
                    className="flex-1 px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm font-mono text-slate-300"
                  />
                  <button
                    type="button"
                    onClick={handleChooseExportFolder}
                    className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium"
                  >
                    Change folder…
                  </button>
                </div>

                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={handleExportLocalSite}
                    className="px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-700 text-white font-semibold text-xs shadow flex items-center gap-2"
                  >
                    <FolderOutput className="w-4 h-4" />
                    Export Static Site Now
                  </button>
                  {publishSettings.exportPath && (
                    <button
                      type="button"
                      onClick={() => window.studioApi?.openPath(publishSettings.exportPath)}
                      className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium flex items-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open Exported Folder
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      const nextSettings: PublishSettingsState = {
                        ...publishSettings,
                        deployMethod: 'local',
                      };
                      setPublishSettings(nextSettings);
                      await saveProfile({ publishSettings: nextSettings });
                      await refreshStudioData();
                      notify('Set Local Folder as primary publish destination (Agent Workspace mode).');
                    }}
                    className={`px-4 py-2.5 rounded-xl text-xs font-semibold border transition ${
                      publishSettings.deployMethod === 'local'
                        ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-200'
                        : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                    }`}
                  >
                    {publishSettings.deployMethod === 'local'
                      ? '✓ Primary Publish Target (Local Workspace)'
                      : 'Use as Primary Publish Target'}
                  </button>
                </div>
              </div>
              )}

              {/* Deploy Site: mutually exclusive Via GitHub Pages (default) vs Via Web Host */}
              {publishSubTab === 'deploy-site' && (
                <div className="space-y-4">
                  <div className="rounded-2xl bg-slate-900/70 border border-slate-800 px-4 py-3 text-xs text-slate-300 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      Choose one active deployment method for this persona. Auto-Publish and scheduled
                      publishes use the enabled method so you don&apos;t accidentally host duplicate copies
                      with conflicting <code className="text-slate-100">did:web</code> identities.
                    </span>
                    <span className="px-2.5 py-1 rounded-full bg-indigo-500/15 border border-indigo-500/30 text-indigo-200 font-semibold shrink-0">
                      Active (Pinned Top): {deployMethodDisplayName(activeDeployMethod)}
                    </span>
                  </div>

                  {publishSettings.lastDeployedTarget &&
                    publishSettings.lastDeployedTarget.method !== activeDeployMethod && (
                      <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 px-4 py-3 text-xs text-amber-200 flex items-start gap-2.5">
                        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                        <div>
                          <p className="font-semibold">
                            Switched from{' '}
                            {deployMethodDisplayName(publishSettings.lastDeployedTarget.method)}{' '}
                            to {deployMethodDisplayName(activeDeployMethod)}
                          </p>
                          <p className="text-amber-100/85 mt-0.5">
                            Background auto-publish is held until you complete your first manual deploy
                            below, where you&apos;ll be given the option to remove your old site (
                            <code className="text-amber-100">{publishSettings.lastDeployedTarget.label}</code>
                            ).
                          </p>
                        </div>
                      </div>
                    )}

                  {visibleDeployMethods.map((method, idx) => {
                    const isFirstInactive = idx === 1;
                    const isLastInactive = idx === visibleDeployMethods.length - 1;
                    const reorderControls =
                      method === activeDeployMethod ? (
                        <span
                          className="text-[11px] px-2 py-1 rounded-lg bg-indigo-500/15 border border-indigo-500/30 text-indigo-200 font-medium"
                          title="The enabled hosting option is always pinned at the top for quick access."
                        >
                          Pinned Top
                        </span>
                      ) : visibleDeployMethods.length > 2 ? (
                        <div className="inline-flex items-center rounded-lg border border-slate-700 bg-slate-950 overflow-hidden">
                          <button
                            type="button"
                            disabled={isFirstInactive}
                            onClick={() => moveDeployMethod(method, 'up')}
                            aria-label={`Move ${deployMethodDisplayName(method)} up`}
                            title="Move up"
                            className="p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-30 disabled:pointer-events-none transition"
                          >
                            <ChevronUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isLastInactive}
                            onClick={() => moveDeployMethod(method, 'down')}
                            aria-label={`Move ${deployMethodDisplayName(method)} down`}
                            title="Move down"
                            className="p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white border-l border-slate-800 disabled:opacity-30 disabled:pointer-events-none transition"
                          >
                            <ChevronDown className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : null;

                    if (method === 'github') {
                      return (
                  <form
                    key="github"
                    onSubmit={handlePublishGithub}
                    className={`bg-slate-900 rounded-2xl p-6 space-y-4 transition border ${
                      activeDeployMethod === 'github'
                        ? 'border-indigo-500/60 ring-1 ring-indigo-500/30'
                        : 'border-slate-800 opacity-70'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        <h3 className="font-bold text-lg flex items-center gap-2">
                          <Globe className="w-5 h-5 text-slate-200" />
                          Via GitHub Pages
                        </h3>
                        <p className="text-xs text-slate-400 mt-0.5">
                          Pushes the generated site straight to a repo branch via the GitHub API and
                          enables Pages for it. Stored in this persona&apos;s isolated SQLite database.
                        </p>
                        <p className="text-xs text-slate-300 mt-1.5">
                          {GITHUB_TOKEN_GUIDANCE}{' '}
                          <button
                            type="button"
                            onClick={() => window.studioApi?.openExternal(GITHUB_NEW_TOKEN_URL)}
                            className="text-indigo-300 hover:text-indigo-200 font-semibold underline"
                          >
                            Create token on GitHub
                          </button>
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {reorderControls}
                        {(publishSettings.githubOwner || publishSettings.githubRepo) && (
                          <span className="text-[11px] px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-medium flex items-center gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Configured
                          </span>
                        )}
                        <label
                          className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer select-none transition ${
                            activeDeployMethod === 'github'
                              ? 'bg-indigo-600/20 border-indigo-400 text-indigo-200'
                              : 'bg-slate-950 border-slate-700 text-slate-300 hover:border-slate-500'
                          }`}
                        >
                          <input
                            type="radio"
                            name="deploy-site-method"
                            checked={activeDeployMethod === 'github'}
                            onChange={() => void handleSelectDeployMethod('github')}
                            className="accent-indigo-500"
                          />
                          Enable
                        </label>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <label className="block text-xs text-slate-400 mb-1">Repo Owner (user or org)</label>
                        <input
                          type="text"
                          required
                          value={publishSettings.githubOwner || ''}
                          onChange={(e) =>
                            setPublishSettings((prev) => ({ ...prev, githubOwner: e.target.value }))
                          }
                          placeholder="octocat"
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-slate-400 mb-1">Repository Name</label>
                        <input
                          type="text"
                          required
                          value={publishSettings.githubRepo || ''}
                          onChange={(e) =>
                            setPublishSettings((prev) => ({ ...prev, githubRepo: e.target.value }))
                          }
                          placeholder="octocat.github.io"
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-slate-400 mb-1">Branch</label>
                        <input
                          type="text"
                          value={publishSettings.githubBranch || 'gh-pages'}
                          onChange={(e) =>
                            setPublishSettings((prev) => ({ ...prev, githubBranch: e.target.value }))
                          }
                          placeholder="gh-pages"
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm font-mono"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs text-slate-400 mb-1">
                          Personal Access Token
                        </label>
                        <input
                          type="password"
                          required
                          value={publishSettings.githubToken || ''}
                          onChange={(e) =>
                            setPublishSettings((prev) => ({ ...prev, githubToken: e.target.value }))
                          }
                          placeholder="ghp_..."
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-slate-400 mb-1">
                          Custom Domain (optional — writes <code>CNAME</code>)
                        </label>
                        <input
                          type="text"
                          value={publishSettings.githubCustomDomain || ''}
                          onChange={(e) =>
                            setPublishSettings((prev) => ({ ...prev, githubCustomDomain: e.target.value }))
                          }
                          placeholder="yourdomain.com"
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm font-mono"
                        />
                      </div>
                    </div>

                    {githubCheckResult && (
                      <div
                        className={`p-3 rounded-xl text-xs border ${
                          githubCheckResult.success
                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                            : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                        }`}
                      >
                        {githubCheckResult.message}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800/80">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          onClick={handleCheckGithubRepo}
                          disabled={githubChecking}
                          className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 font-semibold text-xs flex items-center gap-1.5 transition disabled:opacity-50"
                        >
                          <RefreshCw className={`w-4 h-4 text-indigo-400 ${githubChecking ? 'animate-spin' : ''}`} />
                          {githubChecking ? 'Checking...' : 'Check Repo Access'}
                        </button>
                        <button
                          type="button"
                          onClick={handleSaveGithubSettings}
                          className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 font-semibold text-xs flex items-center gap-1.5 transition"
                        >
                          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                          Save GitHub Settings
                        </button>
                        <button
                          type="submit"
                          disabled={githubDeploying || activeDeployMethod !== 'github'}
                          title={
                            activeDeployMethod !== 'github'
                              ? 'Select Enable on Via GitHub Pages above to deploy here'
                              : undefined
                          }
                          className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs shadow flex items-center gap-2 transition disabled:opacity-50"
                        >
                          <UploadCloud className={`w-4 h-4 ${githubDeploying ? 'animate-pulse' : ''}`} />
                          {githubDeploying ? 'Deploying...' : 'Save & Deploy to GitHub Pages'}
                        </button>
                      </div>

                      {(publishSettings.githubOwner ||
                        publishSettings.githubRepo ||
                        publishSettings.githubToken) && (
                        <button
                          type="button"
                          onClick={handleClearGithubSettings}
                          className="px-3.5 py-2 rounded-xl bg-rose-950/40 hover:bg-rose-900/50 border border-rose-500/30 text-rose-300 font-semibold text-xs flex items-center gap-1.5 transition"
                          title="Delete the stored GitHub owner, repo, branch, token, and custom domain from this persona's SQLite database"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete Stored GitHub Info
                        </button>
                      )}
                    </div>
                  </form>
                      );
                    }

                    if (method === 'remote') {
                      return (
                  <form
                    key="remote"
                    onSubmit={handlePublishRemote}
                    className={`bg-slate-900 rounded-2xl p-6 space-y-4 transition border ${
                      activeDeployMethod === 'remote'
                        ? 'border-indigo-500/60 ring-1 ring-indigo-500/30'
                        : 'border-slate-800 opacity-70'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        <h3 className="font-bold text-lg flex items-center gap-2">
                          <Server className="w-5 h-5 text-indigo-400" />
                          Via Web Host
                        </h3>
                        <p className="text-xs text-slate-400 mt-0.5">
                          Direct SFTP / FTP uploader. Connection settings are stored in this persona&apos;s
                          isolated SQLite database so each persona can publish to its own web host.
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {reorderControls}
                        {(publishSettings.host || publishSettings.username || publishSettings.password) && (
                          <span className="text-[11px] px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-medium flex items-center gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Configured
                          </span>
                        )}
                        <label
                          className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer select-none transition ${
                            activeDeployMethod === 'remote'
                              ? 'bg-indigo-600/20 border-indigo-400 text-indigo-200'
                              : 'bg-slate-950 border-slate-700 text-slate-300 hover:border-slate-500'
                          }`}
                        >
                          <input
                            type="radio"
                            name="deploy-site-method"
                            checked={activeDeployMethod === 'remote'}
                            onChange={() => void handleSelectDeployMethod('remote')}
                            className="accent-indigo-500"
                          />
                          Enable
                        </label>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <label htmlFor="deploy-protocol" className="block text-xs text-slate-400 mb-1">Protocol</label>
                        <select
                          id="deploy-protocol"
                          value={publishSettings.protocol}
                          onChange={(e) =>
                            setPublishSettings((prev) => ({
                              ...prev,
                              protocol: e.target.value as 'sftp' | 'ftp',
                              port: e.target.value === 'sftp' ? 22 : 21,
                            }))
                          }
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm"
                        >
                          <option value="sftp">SFTP (SSH File Transfer)</option>
                          <option value="ftp">FTP (Standard)</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="deploy-host" className="block text-xs text-slate-400 mb-1">Host / Server Address</label>
                        <input
                          id="deploy-host"
                          type="text"
                          required
                          value={publishSettings.host}
                          onChange={(e) =>
                            setPublishSettings((prev) => ({ ...prev, host: e.target.value }))
                          }
                          placeholder="sftp.myhost.example.com"
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm"
                        />
                      </div>
                      <div>
                        <label htmlFor="deploy-port" className="block text-xs text-slate-400 mb-1">Port</label>
                        <input
                          id="deploy-port"
                          type="number"
                          value={publishSettings.port}
                          onChange={(e) =>
                            setPublishSettings((prev) => ({ ...prev, port: Number(e.target.value) }))
                          }
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <label htmlFor="deploy-username" className="block text-xs text-slate-400 mb-1">Username</label>
                        <input
                          id="deploy-username"
                          type="text"
                          required
                          value={publishSettings.username}
                          onChange={(e) =>
                            setPublishSettings((prev) => ({ ...prev, username: e.target.value }))
                          }
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm"
                        />
                      </div>
                      {(publishSettings.protocol === 'ftp' || authMethodOf(publishSettings) === 'password') && (
                        <div>
                          <label htmlFor="deploy-password" className="block text-xs text-slate-400 mb-1">Password</label>
                          <input
                            id="deploy-password"
                            type="password"
                            value={publishSettings.password || ''}
                            onChange={(e) =>
                              setPublishSettings((prev) => ({ ...prev, password: e.target.value }))
                            }
                            className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm"
                          />
                        </div>
                      )}
                      <div>
                        <label htmlFor="deploy-remote-path" className="block text-xs text-slate-400 mb-1">Remote Web Root Path</label>
                        <input
                          id="deploy-remote-path"
                          type="text"
                          required
                          value={publishSettings.remotePath}
                          onChange={(e) =>
                            setPublishSettings((prev) => ({ ...prev, remotePath: e.target.value }))
                          }
                          placeholder="/var/www/html"
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm font-mono"
                        />
                      </div>
                    </div>

                    <SftpSecurityControls
                      settings={publishSettings}
                      onChange={(changes) => setPublishSettings((prev) => ({ ...prev, ...changes }))}
                      api={window.studioApi}
                      askConfirm={askConfirm}
                      notify={notify}
                      refreshKey={sftpKeyRefresh}
                    />

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800/80">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          onClick={handleSaveRemoteSettings}
                          className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 font-semibold text-xs flex items-center gap-1.5 transition"
                        >
                          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                          Save SFTP / FTP Settings
                        </button>
                        <button
                          type="submit"
                          disabled={activeDeployMethod !== 'remote'}
                          title={
                            activeDeployMethod !== 'remote'
                              ? 'Select Enable on Via Web Host above to upload here'
                              : undefined
                          }
                          className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs shadow flex items-center gap-2 transition disabled:opacity-50"
                        >
                          <UploadCloud className="w-4 h-4" />
                          Save &amp; Upload to Remote Host
                        </button>
                      </div>

                      {(publishSettings.host ||
                        publishSettings.username ||
                        publishSettings.password ||
                        (publishSettings.remotePath &&
                          publishSettings.remotePath !== '/var/www/html')) && (
                        <button
                          type="button"
                          onClick={handleClearRemoteSettings}
                          className="px-3.5 py-2 rounded-xl bg-rose-950/40 hover:bg-rose-900/50 border border-rose-500/30 text-rose-300 font-semibold text-xs flex items-center gap-1.5 transition"
                          title="Delete the stored SFTP/FTP server credentials from this persona's SQLite database"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete Stored SFTP / FTP Info
                        </button>
                      )}
                    </div>
                  </form>
                      );
                    }

                    return (
                  <form
                    key="relay"
                    onSubmit={handlePublishRelay}
                    className={`bg-slate-900 rounded-2xl p-6 space-y-4 transition border ${
                      activeDeployMethod === 'relay'
                        ? 'border-indigo-500/60 ring-1 ring-indigo-500/30'
                        : 'border-slate-800 opacity-70'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h3 className="font-bold text-lg flex items-center gap-2">
                          <UploadCloud className="w-5 h-5 text-emerald-400" />
                          Via Community Relay
                          <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-semibold">
                            No GitHub / SFTP
                          </span>
                        </h3>
                        <p className="text-xs text-slate-400 mt-0.5">
                          One-click zero-trust static hosting on any Webring Hub running the{' '}
                          <code>relay</code> extension. Studio signs every file locally with your
                          Ed25519 key before upload — the relay never sees your private key and you
                          can migrate to GitHub Pages or your own host anytime.
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {reorderControls}
                        <label
                          className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer select-none transition ${
                            activeDeployMethod === 'relay'
                              ? 'bg-indigo-600/20 border-indigo-400 text-indigo-200'
                              : 'bg-slate-950 border-slate-700 text-slate-300 hover:border-slate-500'
                          }`}
                        >
                          <input
                            type="radio"
                            name="deploy-site-method"
                            checked={activeDeployMethod === 'relay'}
                            onChange={() => void handleSelectDeployMethod('relay')}
                            className="accent-indigo-500"
                          />
                          Enable
                        </label>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-slate-400 mb-1">
                          Community Relay Hub URL
                        </label>
                        <input
                          type="url"
                          value={publishSettings.relayUrl || ''}
                          onChange={(e) =>
                            setPublishSettings((prev) => ({ ...prev, relayUrl: e.target.value }))
                          }
                          placeholder="https://hub.example.com"
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-400 mb-1">
                          Site Handle (published at <code>/handle/</code>)
                        </label>
                        <input
                          type="text"
                          value={publishSettings.relayHandle || ''}
                          onChange={(e) =>
                            setPublishSettings((prev) => ({
                              ...prev,
                              relayHandle: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''),
                            }))
                          }
                          placeholder="alex"
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-slate-100"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
                      <div>
                        <label className="block text-xs font-medium text-slate-400 mb-1">
                          Invite Code (if required by operator)
                        </label>
                        <input
                          type="text"
                          value={publishSettings.relayInviteCode || ''}
                          onChange={(e) =>
                            setPublishSettings((prev) => ({ ...prev, relayInviteCode: e.target.value }))
                          }
                          placeholder="Optional invite code…"
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-slate-100"
                        />
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={relayProbing || !publishSettings.relayUrl?.trim()}
                          onClick={() => void handleProbeRelay()}
                          className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-100 disabled:opacity-50"
                        >
                          {relayProbing ? 'Checking…' : 'Check Relay'}
                        </button>
                        <button
                          type="button"
                          disabled={
                            relayClaiming ||
                            !publishSettings.relayUrl?.trim() ||
                            !publishSettings.relayHandle?.trim()
                          }
                          onClick={() => void handleClaimRelay()}
                          className="px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-700 text-xs font-semibold text-white disabled:opacity-50"
                        >
                          {relayClaiming ? 'Claiming…' : 'Claim / Connect Slot'}
                        </button>
                      </div>
                    </div>

                    <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-3">
                      <div>
                        <div className="text-xs font-semibold text-slate-200">
                          Secondary Fallback Relay Mirror (optional)
                        </div>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          Mirrors your signed <strong>public static site</strong> to a second Relay on every publish and
                          publishes it in <code>mirrorUrls</code> / <code>alsoKnownAs</code> so friends&apos; Studios
                          automatically fail over if your primary host goes down (verifying your exact pinned Ed25519 key).
                          Private <code>.circlestudio-vault</code> backups are never uploaded to public Relays.
                        </p>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-400 mb-1">
                            Fallback Relay URL
                          </label>
                          <input
                            type="url"
                            value={publishSettings.fallbackRelayUrl || ''}
                            onChange={(e) =>
                              setPublishSettings((prev) => ({ ...prev, fallbackRelayUrl: e.target.value }))
                            }
                            placeholder="https://backup-hub.example.org"
                            className="w-full px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-400 mb-1">
                            Fallback Handle
                          </label>
                          <input
                            type="text"
                            value={publishSettings.fallbackRelayHandle || ''}
                            onChange={(e) =>
                              setPublishSettings((prev) => ({
                                ...prev,
                                fallbackRelayHandle: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''),
                              }))
                            }
                            placeholder={publishSettings.relayHandle || 'alex'}
                            className="w-full px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs font-mono text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-400 mb-1">
                            Fallback Invite Code (optional)
                          </label>
                          <input
                            type="text"
                            value={publishSettings.fallbackRelayInviteCode || ''}
                            onChange={(e) =>
                              setPublishSettings((prev) => ({ ...prev, fallbackRelayInviteCode: e.target.value }))
                            }
                            placeholder="Optional…"
                            className="w-full px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs font-mono text-slate-100"
                          />
                        </div>
                      </div>
                    </div>

                    {relayProbeInfo && (
                      <div
                        className={`p-3 rounded-xl text-xs border ${
                          relayProbeInfo.ok
                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                            : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                        }`}
                      >
                        {relayProbeInfo.ok ? (
                          <span>
                            Relay online at <code>{relayProbeInfo.baseUrl}</code> · Quota:{' '}
                            <strong>
                              {Math.round((relayProbeInfo.maxSlotBytes || 0) / (1024 * 1024))} MB
                            </strong>{' '}
                            · Slots: {relayProbeInfo.slotCount ?? 0}/{relayProbeInfo.maxSlots ?? 0} ·{' '}
                            {relayProbeInfo.requireInviteCode
                              ? 'Invite code required'
                              : 'Open signup'}
                          </span>
                        ) : (
                          relayProbeInfo.message
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      <button
                        type="submit"
                        disabled={
                          activeDeployMethod !== 'relay' ||
                          relayDeploying ||
                          !publishSettings.relayUrl?.trim() ||
                          !publishSettings.relayHandle?.trim()
                        }
                        title={
                          activeDeployMethod !== 'relay'
                            ? 'Select Enable on Via Community Relay above to deploy here'
                            : undefined
                        }
                        className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs shadow flex items-center gap-2 transition disabled:opacity-50"
                      >
                        <UploadCloud className="w-4 h-4" />
                        {relayDeploying ? 'Publishing to Relay…' : 'Save & Publish to Community Relay'}
                      </button>
                    </div>
                  </form>
                    );
                  })}
                </div>
              )}

              {pendingHostSwitch && (
                <HostSwitchModal
                  previousMethod={pendingHostSwitch.previousMethod}
                  previousLabel={pendingHostSwitch.previousLabel}
                  previousSiteUrl={pendingHostSwitch.previousSiteUrl}
                  nextMethod={pendingHostSwitch.nextMethod}
                  nextLabel={pendingHostSwitch.nextLabel}
                  nextSiteUrl={pendingHostSwitch.nextSiteUrl}
                  busy={hostSwitchBusy}
                  errorMessage={hostSwitchError}
                  onDeleteAndPublish={() => void handleHostSwitchDecision(true)}
                  onKeepAndPublish={() => void handleHostSwitchDecision(false)}
                  onCancel={() => {
                    if (!hostSwitchBusy) {
                      setPendingHostSwitch(null);
                      setHostSwitchError(null);
                    }
                  }}
                />
              )}

              {/* Option 4: Real-Time Static Site Comments (Optional Third-Party Provider) */}
              {publishSubTab === 'comments' && (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-lg flex items-center gap-2">
                      <MessageSquare className="w-5 h-5 text-purple-400" />
                      Live Comment Threads (Optional — Webring Hub / Giscus / Utterances)
                    </h3>
                    <p className="text-xs text-slate-400 mt-1">
                      In addition to baked peer comment threads, you can optionally hydrate live
                      conversation threads on your static website from a public Webring Hub (with
                      Conversations &amp; Replies enabled), GitHub Discussions (Giscus), or GitHub
                      Issues (Utterances).
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="publish-comment-provider" className="block text-xs text-slate-400 mb-1">
                      Live Comment Provider
                    </label>
                    <select
                      id="publish-comment-provider"
                      value={publishSettings.commentProvider || 'none'}
                      onChange={(e) =>
                        handleUpdatePrivacySetting({
                          commentProvider: e.target.value as
                            | 'none'
                            | 'webring-hub'
                            | 'giscus'
                            | 'utterances',
                        })
                      }
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm"
                    >
                      <option value="none">
                        None (Baked Static Ring Comments Only)
                      </option>
                      <option value="webring-hub">
                        Webring Hub (Live Conversations &amp; Replies — Recommended)
                      </option>
                      <option value="giscus">
                        Giscus (GitHub Discussions — Free, Real-Time)
                      </option>
                      <option value="utterances">
                        Utterances (GitHub Issues — Free, Lightweight)
                      </option>
                    </select>
                  </div>

                  {publishSettings.commentProvider === 'webring-hub' && (
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        Public Webring Hub Base URL
                      </label>
                      <input
                        type="url"
                        value={publishSettings.commentHubUrl || ''}
                        onChange={(e) =>
                          setPublishSettings((prev) => ({
                            ...prev,
                            commentHubUrl: e.target.value,
                          }))
                        }
                        onBlur={() =>
                          handleUpdatePrivacySetting({
                            commentHubUrl: publishSettings.commentHubUrl,
                          })
                        }
                        placeholder="https://hub.example.org"
                        className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm font-mono"
                      />
                    </div>
                  )}

                  {(publishSettings.commentProvider === 'giscus' ||
                    publishSettings.commentProvider === 'utterances') && (
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        Public GitHub Repository (<code>username/repo</code>)
                      </label>
                      <input
                        type="text"
                        value={publishSettings.giscusRepo || ''}
                        onChange={(e) =>
                          setPublishSettings((prev) => ({ ...prev, giscusRepo: e.target.value }))
                        }
                        onBlur={() =>
                          handleUpdatePrivacySetting({ giscusRepo: publishSettings.giscusRepo })
                        }
                        placeholder="e.g., alexrivera/alexrivera.github.io"
                        className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm font-mono"
                      />
                    </div>
                  )}
                </div>

                {publishSettings.commentProvider === 'giscus' && (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        Giscus Repo ID (Optional, from giscus.app)
                      </label>
                      <input
                        type="text"
                        value={publishSettings.giscusRepoId || ''}
                        onChange={(e) =>
                          setPublishSettings((prev) => ({ ...prev, giscusRepoId: e.target.value }))
                        }
                        onBlur={() =>
                          handleUpdatePrivacySetting({ giscusRepoId: publishSettings.giscusRepoId })
                        }
                        placeholder="R_kgDO..."
                        className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        Discussions Category Name
                      </label>
                      <input
                        type="text"
                        value={publishSettings.giscusCategory || 'General'}
                        onChange={(e) =>
                          setPublishSettings((prev) => ({
                            ...prev,
                            giscusCategory: e.target.value,
                          }))
                        }
                        onBlur={() =>
                          handleUpdatePrivacySetting({
                            giscusCategory: publishSettings.giscusCategory,
                          })
                        }
                        placeholder="General"
                        className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        Giscus Category ID (Optional)
                      </label>
                      <input
                        type="text"
                        value={publishSettings.giscusCategoryId || ''}
                        onChange={(e) =>
                          setPublishSettings((prev) => ({
                            ...prev,
                            giscusCategoryId: e.target.value,
                          }))
                        }
                        onBlur={() =>
                          handleUpdatePrivacySetting({
                            giscusCategoryId: publishSettings.giscusCategoryId,
                          })
                        }
                        placeholder="DIC_kwDO..."
                        className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm font-mono"
                      />
                    </div>
                  </div>
                )}
              </div>
              )}

              {/* Option 5: Optional Add-On 1 — Google Analytics (GA4) */}
              {publishSubTab === 'analytics' && (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300">
                        Optional Add-On
                      </span>
                      {bundle.profile.analyticsAddon?.enabled && (
                        <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-mono">
                          ✓ Active: {bundle.profile.analyticsAddon.measurementId}
                        </span>
                      )}
                    </div>
                    <h3 className="font-bold text-lg mt-1">
                      Google Analytics (GA4) Profile Add-On
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Optionally inject Google Analytics 4 (<code>gtag.js</code>) into your exported{' '}
                      <code>index.html</code> and dynamically whitelist Google Analytics in the
                      Content-Security-Policy header.
                    </p>
                  </div>

                  <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer text-xs font-semibold">
                    <input
                      type="checkbox"
                      checked={Boolean(publishSettings.analyticsEnabled)}
                      onChange={(e) =>
                        handleUpdatePrivacySetting({ analyticsEnabled: e.target.checked })
                      }
                      className="accent-indigo-500"
                    />
                    <span>Enable Google Analytics Add-On</span>
                  </label>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      GA4 Measurement ID (Format: <code>G-XXXXXXXXXX</code>)
                    </label>
                    <input
                      type="text"
                      value={publishSettings.analyticsMeasurementId || ''}
                      onChange={(e) =>
                        setPublishSettings((prev) => ({
                          ...prev,
                          analyticsMeasurementId: e.target.value.toUpperCase(),
                        }))
                      }
                      placeholder="G-1A2B3C4D5E"
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm font-mono"
                    />
                  </div>
                  <div className="flex flex-col justify-center gap-2 text-xs pt-2">
                    <label className="inline-flex items-center gap-2 min-h-6 py-0.5 cursor-pointer text-slate-300">
                      <input
                        type="checkbox"
                        checked={publishSettings.analyticsRespectDnt !== false}
                        onChange={(e) =>
                          setPublishSettings((prev) => ({
                            ...prev,
                            analyticsRespectDnt: e.target.checked,
                          }))
                        }
                        className="accent-indigo-500 w-4 h-4"
                      />
                      <span>Respect Visitor Browser Do-Not-Track (DNT)</span>
                    </label>
                    <label className="inline-flex items-center gap-2 min-h-6 py-0.5 cursor-pointer text-slate-300">
                      <input
                        type="checkbox"
                        checked={publishSettings.analyticsAnonymizeIp !== false}
                        onChange={(e) =>
                          setPublishSettings((prev) => ({
                            ...prev,
                            analyticsAnonymizeIp: e.target.checked,
                          }))
                        }
                        className="accent-indigo-500 w-4 h-4"
                      />
                      <span>Anonymize Visitor IP Addresses (<code>anonymize_ip: true</code>)</span>
                    </label>
                    <label className="inline-flex items-center gap-2 min-h-6 py-0.5 cursor-pointer text-slate-300">
                      <input
                        type="checkbox"
                        checked={publishSettings.analyticsTrackRingInteractions !== false}
                        onChange={(e) =>
                          setPublishSettings((prev) => ({
                            ...prev,
                            analyticsTrackRingInteractions: e.target.checked,
                          }))
                        }
                        className="accent-indigo-500 w-4 h-4"
                      />
                      <span>
                        Track Webring Like / Share / Comment Clicks (<code>webring_interact</code>)
                      </span>
                    </label>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800/80">
                  <button
                    type="button"
                    onClick={handleSaveRemoteSettings}
                    className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs flex items-center gap-1.5 shadow transition"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    Save Analytics Add-On Settings
                  </button>
                  {(publishSettings.analyticsMeasurementId || publishSettings.analyticsEnabled) && (
                    <button
                      type="button"
                      onClick={async () => {
                        if (
                          !window.confirm(
                            'Delete the stored Google Analytics Measurement ID and disable the Analytics add-on for this persona?'
                          )
                        ) {
                          return;
                        }
                        await handleUpdatePrivacySetting({
                          analyticsEnabled: false,
                          analyticsMeasurementId: '',
                          analyticsRespectDnt: true,
                          analyticsAnonymizeIp: true,
                          analyticsTrackRingInteractions: true,
                        });
                      }}
                      className="px-3.5 py-2 rounded-xl bg-rose-950/40 hover:bg-rose-900/50 border border-rose-500/30 text-rose-300 font-semibold text-xs flex items-center gap-1.5 transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete Stored Analytics Info
                    </button>
                  )}
                </div>
              </div>
              )}

              {/* Option 6: Optional Add-On 2 — Google AdSense / Ads Monetization */}
              {publishSubTab === 'adsense' && (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                        Optional Add-On
                      </span>
                      {bundle.profile.adsAddon?.enabled && (
                        <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-mono">
                          ✓ Active: {bundle.profile.adsAddon.publisherId} (+ /ads.txt)
                        </span>
                      )}
                    </div>
                    <h3 className="font-bold text-lg mt-1">
                      Google AdSense / Ads Monetization Add-On
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Offset your hosting costs by enabling Google AdSense on your static profile
                      site. Automatically generates <code>/ads.txt</code> in your exported site root
                      and renders responsive ad slots.
                    </p>
                  </div>

                  <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer text-xs font-semibold">
                    <input
                      type="checkbox"
                      checked={Boolean(publishSettings.adsEnabled)}
                      onChange={(e) =>
                        handleUpdatePrivacySetting({ adsEnabled: e.target.checked })
                      }
                      className="accent-emerald-500"
                    />
                    <span>Enable Google AdSense Add-On</span>
                  </label>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      AdSense Publisher ID (Format: <code>ca-pub-1234567890123456</code>)
                    </label>
                    <input
                      type="text"
                      value={publishSettings.adsPublisherId || ''}
                      onChange={(e) =>
                        setPublishSettings((prev) => ({
                          ...prev,
                          adsPublisherId: e.target.value,
                        }))
                      }
                      placeholder="ca-pub-1234567890123456"
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm font-mono"
                    />
                  </div>
                  <div className="flex flex-col justify-center gap-1.5 text-xs pt-2">
                    <label className="inline-flex items-center gap-2 cursor-pointer text-slate-300">
                      <input
                        type="checkbox"
                        checked={publishSettings.adsEnableAutoAds !== false}
                        onChange={(e) =>
                          setPublishSettings((prev) => ({
                            ...prev,
                            adsEnableAutoAds: e.target.checked,
                          }))
                        }
                        className="accent-emerald-500"
                      />
                      <span>Enable Google Auto Ads Script in Page Head</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer text-slate-300">
                      <input
                        type="checkbox"
                        checked={publishSettings.adsGenerateAdsTxt !== false}
                        onChange={(e) =>
                          setPublishSettings((prev) => ({
                            ...prev,
                            adsGenerateAdsTxt: e.target.checked,
                          }))
                        }
                        className="accent-emerald-500"
                      />
                      <span>
                        Generate Root <code>/ads.txt</code> File Automatically (IAB Authorized
                        Digital Sellers)
                      </span>
                    </label>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      Profile Banner Ad Slot ID (Optional)
                    </label>
                    <input
                      type="text"
                      value={publishSettings.adsHeaderSlotId || ''}
                      onChange={(e) =>
                        setPublishSettings((prev) => ({
                          ...prev,
                          adsHeaderSlotId: e.target.value,
                        }))
                      }
                      placeholder="e.g., 1234567890"
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      In-Feed Ad Slot ID (Between Albums & Posts)
                    </label>
                    <input
                      type="text"
                      value={publishSettings.adsInFeedSlotId || ''}
                      onChange={(e) =>
                        setPublishSettings((prev) => ({
                          ...prev,
                          adsInFeedSlotId: e.target.value,
                        }))
                      }
                      placeholder="e.g., 2345678901"
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      Footer Ad Slot ID (Optional)
                    </label>
                    <input
                      type="text"
                      value={publishSettings.adsFooterSlotId || ''}
                      onChange={(e) =>
                        setPublishSettings((prev) => ({
                          ...prev,
                          adsFooterSlotId: e.target.value,
                        }))
                      }
                      placeholder="e.g., 3456789012"
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm font-mono"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800/80">
                  <button
                    type="button"
                    onClick={handleSaveRemoteSettings}
                    className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-700 text-white font-semibold text-xs flex items-center gap-1.5 shadow transition"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    Save AdSense Add-On Settings
                  </button>
                  {(publishSettings.adsPublisherId ||
                    publishSettings.adsEnabled ||
                    publishSettings.adsHeaderSlotId ||
                    publishSettings.adsInFeedSlotId ||
                    publishSettings.adsFooterSlotId) && (
                    <button
                      type="button"
                      onClick={async () => {
                        if (
                          !window.confirm(
                            'Delete the stored Google AdSense Publisher ID, ad slot IDs, and disable the AdSense add-on for this persona?'
                          )
                        ) {
                          return;
                        }
                        await handleUpdatePrivacySetting({
                          adsEnabled: false,
                          adsPublisherId: '',
                          adsEnableAutoAds: true,
                          adsGenerateAdsTxt: true,
                          adsHeaderSlotId: '',
                          adsInFeedSlotId: '',
                          adsFooterSlotId: '',
                        });
                      }}
                      className="px-3.5 py-2 rounded-xl bg-rose-950/40 hover:bg-rose-900/50 border border-rose-500/30 text-rose-300 font-semibold text-xs flex items-center gap-1.5 transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete Stored AdSense Info
                    </button>
                  )}
                </div>
              </div>
              )}
            </div>
          )}

          {/* TAB 9: AI AGENT & MODEL CONTEXT PROTOCOL (MCP) HUB */}
          {activeTab === 'mcp' && (
            <div className="max-w-5xl mx-auto space-y-6 pb-12">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-2xl font-bold flex items-center gap-2.5">
                    <Sparkles className="w-6 h-6 text-indigo-400" />
                    AI Agent & MCP Automation Hub
                  </h2>
                  <p className="text-sm text-slate-400 mt-1">
                    Connect any Model Context Protocol (MCP) agent (Google Antigravity, Claude
                    Desktop, Cursor, Windsurf, or scheduled scripts) to manage your personas,
                    publish wall posts, crawl your friend ring, and deploy your static sites.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-mono font-semibold flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    {mcpInfo?.status.running
                      ? `Live HTTP MCP: ${mcpInfo.status.endpointUrl}`
                      : 'STDIO & HTTP MCP Ready'}
                  </span>
                </div>
              </div>

              {/* Built-In Local LLM Assistant (Ollama / LM Studio / OpenAI-compatible) */}
              {window.studioApi?.getLocalLlmConfig && (
                <LocalLlmPanel
                  activePersonaName={bundle.profile.displayName}
                  onGetConfig={() => window.studioApi!.getLocalLlmConfig!()}
                  onSaveConfig={(patch) => window.studioApi!.saveLocalLlmConfig!(patch)}
                  onProbe={() => window.studioApi!.probeLocalLlmProviders!()}
                  onListModels={(opts) => window.studioApi!.listLocalLlmModels!(opts)}
                  onChat={(opts) => window.studioApi!.chatLocalLlm!(opts)}
                  onAfterTurn={async () => {
                    await refreshStudioData();
                  }}
                />
              )}

              {/* Agent Safety Controls & Pending Approvals */}
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h3 className="font-bold text-sm text-white flex items-center gap-2">
                      Agent Access Policy
                      <span
                        className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                          mcpInfo?.readOnlyMode !== false
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-amber-500/20 text-amber-300'
                        }`}
                      >
                        {mcpInfo?.readOnlyMode !== false ? 'Read-Only' : 'Writes Allowed'}
                      </span>
                      <span
                        className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                          mcpInfo?.allowPrivateData ? 'bg-amber-500/20 text-amber-300' : 'bg-slate-700/60 text-slate-300'
                        }`}
                      >
                        {mcpInfo?.allowPrivateData ? 'Private data: visible to agents' : 'Private data: hidden'}
                      </span>
                    </h3>
                    <p className="text-xs text-slate-400 mt-1">
                      Read-Only mode blocks external MCP writes by default. When writes are allowed,
                      outward and destructive actions still queue below for your confirmation, and
                      agent-made changes are held from auto-publish until you review them.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const next = !(mcpInfo?.readOnlyMode !== false);
                      await window.studioApi?.setMcpReadOnly?.(next);
                      const info = await window.studioApi?.getMcpInfo?.();
                      if (info) setMcpInfo(info);
                      notify(next ? 'MCP switched to Read-Only mode.' : 'MCP local writes enabled (outward tools still require confirmation).');
                    }}
                    className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                      mcpInfo?.readOnlyMode !== false
                        ? 'bg-amber-500/15 border-amber-500/40 text-amber-200 hover:bg-amber-500/25'
                        : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200 hover:bg-emerald-500/25'
                    }`}
                  >
                    {mcpInfo?.readOnlyMode !== false ? 'Allow Local Writes' : 'Switch Back to Read-Only'}
                  </button>
                </div>

                <div className="border-t border-slate-800 pt-3">
                  <label className="flex items-start gap-2 text-xs text-slate-200 max-w-2xl">
                    <input
                      type="checkbox"
                      checked={Boolean(mcpInfo?.allowPrivateData)}
                      onChange={async (e) => {
                        const next = e.target.checked;
                        // Turning it on is a decision; turning it off needs no confirmation
                        if (
                          next &&
                          !(await askConfirm({
                            title: 'Allow agents to read private data?',
                            message: PRIVATE_DATA_EXPLANATION,
                            confirmLabel: 'Allow',
                          }))
                        ) {
                          return;
                        }
                        await window.studioApi?.setMcpPrivateData?.(next);
                        const info = await window.studioApi?.getMcpInfo?.();
                        if (info) setMcpInfo(info);
                        notify(next ? 'Agents can now read private data.' : 'Private data is hidden from agents again.');
                      }}
                      className="accent-amber-500 mt-0.5"
                    />
                    <span>
                      <span className="font-semibold">Allow agents to read private data</span>
                      <span className="block text-slate-400 mt-0.5">{PRIVATE_DATA_EXPLANATION}</span>
                    </span>
                  </label>
                </div>

                <McpApprovalPanel
                  pending={mcpInfo?.pendingApprovals || []}
                  history={mcpInfo?.approvalHistory || []}
                  onReview={(item) => {
                    setApprovalFocusId(item.id);
                    setApprovalModalOpen(true);
                  }}
                  onResolve={resolveApproval}
                />
              </div>

              {/* Dual Transport Configuration Cards */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* STDIO Config Card */}
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300">
                        Option 1 • Standalone STDIO Transport
                      </span>
                      <h3 className="font-bold text-base mt-1">
                        Antigravity / Claude Desktop / Cursor Config
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const snippet = JSON.stringify(
                          {
                            mcpServers: {
                              'webring-studio': {
                                command: 'node',
                                args: [
                                  mcpInfo?.cliScriptPath ||
                                    'dist-electron/electron/mcp/cli.js',
                                  '--data-dir',
                                  mcpInfo?.userDataDir || './user-data',
                                ],
                              },
                            },
                          },
                          null,
                          2
                        );
                        void copyToClipboard(snippet);
                        notify('Copied STDIO mcpServers JSON configuration to clipboard!');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5"
                    >
                      <Copy className="w-3.5 h-3.5" /> Copy JSON
                    </button>
                  </div>
                  <p className="text-xs text-slate-400">
                    Spawns the headless Circle Studio MCP server over <code>stdin/stdout</code>.
                    Works even when the Circle Studio desktop window is closed!
                  </p>
                  <pre tabIndex={0} role="region" aria-label="MCP stdio configuration JSON" className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 text-[11px] font-mono text-emerald-300 overflow-x-auto">
                    {JSON.stringify(
                      {
                        mcpServers: {
                          'webring-studio': {
                            command: 'node',
                            args: [
                              mcpInfo?.cliScriptPath ||
                                'dist-electron/electron/mcp/cli.js',
                              '--data-dir',
                              mcpInfo?.userDataDir || '<your-userData-path>',
                            ],
                          },
                        },
                      },
                      null,
                      2
                    )}
                  </pre>
                </div>

                {/* Live Loopback HTTP Config Card */}
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                        Option 2 • Live Studio Loopback HTTP / SSE
                      </span>
                      <h3 className="font-bold text-base mt-1">
                        Live Connected Studio Endpoint
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        const info = mcpInfo?.status?.accessToken ? mcpInfo : await reloadMcpInfo();
                        const ok = await copyTextToClipboard(mcpLiveConfig(info?.status, true));
                        notify(
                          ok
                            ? 'Copied the MCP configuration (with your access token) to the clipboard.'
                            : 'Could not copy to clipboard — toggle "Show token" below to copy manually.'
                        );
                      }}
                      className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5"
                    >
                      <Copy className="w-3.5 h-3.5" /> Copy config
                    </button>
                  </div>
                  <p className="text-xs text-slate-400">
                    Connects directly to this running Studio window on <code>127.0.0.1</code>. Any
                    posts, comments, persona switches, or crawls performed by your agent update this
                    UI in real time! The port stays the same across restarts. Every request must send
                    your access token in an <code>Authorization: Bearer</code> header; a token in the
                    URL isn't accepted (URLs end up in logs and history). Treat the token like a
                    password.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        const info = mcpInfo?.status?.accessToken ? mcpInfo : await reloadMcpInfo();
                        if (!info?.status?.endpointUrl || !info?.status?.accessToken) {
                          notify('MCP HTTP server is not running yet — wait a moment and try again.');
                          return;
                        }
                        const ok = await copyTextToClipboard(
                          `claude mcp add --transport http webring-studio ${info.status.endpointUrl} --header "Authorization: Bearer ${info.status.accessToken}"`
                        );
                        notify(
                          ok
                            ? 'Copied the Claude Code command (with your access token) to the clipboard.'
                            : 'Could not copy to clipboard — toggle "Show token" below to copy manually.'
                        );
                      }}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium flex items-center gap-1.5"
                    >
                      <Copy className="w-3.5 h-3.5" /> Copy Claude Code command
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const info = mcpInfo?.status?.accessToken ? mcpInfo : await reloadMcpInfo();
                        if (!info?.status?.accessToken) {
                          notify('MCP access token is not available yet — ensure the MCP HTTP server is running.');
                          return;
                        }
                        const ok = await copyTextToClipboard(info.status.accessToken);
                        notify(
                          ok
                            ? 'Copied the access token to the clipboard.'
                            : 'Could not copy to clipboard — toggle "Show token" below to copy manually.'
                        );
                      }}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium flex items-center gap-1.5"
                    >
                      <Copy className="w-3.5 h-3.5" /> Copy access token
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowMcpToken((v) => !v)}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-300"
                    >
                      {showMcpToken ? 'Hide token' : 'Show token'}
                    </button>
                  </div>
                  <pre className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 text-[11px] font-mono text-indigo-300 overflow-x-auto select-all">
                    {mcpLiveConfig(mcpInfo?.status, showMcpToken)}
                  </pre>
                </div>
              </div>

              {/* Workspace-Scoped MCP Tokens (Security Boundary) */}
              {window.studioApi?.mcpCreateWorkspaceToken && (
                <WorkspaceScopedTokensPanel
                  workspaces={workspaces}
                  activeWorkspaceId={activeWorkspaceId}
                  endpointUrl={mcpInfo?.status?.endpointUrl}
                  tokens={mcpInfo?.status?.workspaceTokens || []}
                  onCreateToken={async (workspaceId, label) => {
                    const res = await window.studioApi!.mcpCreateWorkspaceToken!(workspaceId, label);
                    await reloadMcpInfo();
                    return res;
                  }}
                  onRevokeToken={async (tokenId) => {
                    await window.studioApi?.mcpRevokeWorkspaceToken?.(tokenId);
                    await reloadMcpInfo();
                    notify('Revoked workspace-scoped MCP token.');
                  }}
                  onCopyText={copyTextToClipboard}
                />
              )}

              {/* Developer tools: dev builds only, and through the same MCP policy as an agent */}
              {mcpInfo?.devTools && (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-bold text-lg">
                      Developer tools (dev builds only): MCP Tool Console ({mcpInfo?.tools.length || 21} tools)
                    </h3>
                    <p className="text-xs text-slate-400">
                      Runs tools as an agent would: the same tiers, read-only mode and approval
                      prompts. This console isn't in packaged builds.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await window.studioApi?.devRunMcpTool?.(
                          'webring_create_post',
                          {
                            commentary:
                              'Automated Wall Update published via the Circle Studio MCP Server! 🤖✨',
                            tags: ['mcp', 'automation', 'indieweb'],
                          }
                        );
                        setMcpToolOutput(res?.content?.[0]?.text || '');
                        await refreshStudioData();
                        const info = await window.studioApi?.getMcpInfo?.();
                        if (info) setMcpInfo(info);
                        notify('Executed webring_create_post via MCP!');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600/25 hover:bg-indigo-600/40 border border-indigo-500/40 text-indigo-200 text-xs font-semibold"
                    >
                      ⚡ Quick Test: Post to Wall via MCP
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await window.studioApi?.devRunMcpTool?.(
                          'webring_crawl_all_friends',
                          {}
                        );
                        setMcpToolOutput(res?.content?.[0]?.text || '');
                        await refreshStudioData();
                        const info = await window.studioApi?.getMcpInfo?.();
                        if (info) setMcpInfo(info);
                        notify('Executed webring_crawl_all_friends via MCP!');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600/25 hover:bg-emerald-600/40 border border-emerald-500/40 text-emerald-200 text-xs font-semibold"
                    >
                      ⚡ Quick Test: Crawl Ring via MCP
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                  <div className="lg:col-span-5 space-y-3">
                    <div>
                      <label htmlFor="mcp-tool-select" className="block text-xs font-semibold text-slate-300 mb-1">
                        Select MCP Tool
                      </label>
                      <select
                        id="mcp-tool-select"
                        value={selectedMcpTool}
                        onChange={(e) => {
                          const toolName = e.target.value;
                          setSelectedMcpTool(toolName);
                          if (toolName === 'webring_create_post') {
                            setMcpToolArgsJson(
                              JSON.stringify(
                                {
                                  commentary: 'Sharing a new update from my MCP agent!',
                                  tags: ['webring', 'agent'],
                                },
                                null,
                                2
                              )
                            );
                          } else if (toolName === 'webring_interact_with_url') {
                            setMcpToolArgsJson(
                              JSON.stringify(
                                {
                                  type: 'comment',
                                  targetUrl: 'https://friend.example/api/items.json#item-1',
                                  commentary: 'Love this!',
                                },
                                null,
                                2
                              )
                            );
                          } else if (toolName === 'webring_configure_analytics_addon') {
                            setMcpToolArgsJson(
                              JSON.stringify(
                                {
                                  enabled: true,
                                  measurementId: 'G-1A2B3C4D5E',
                                  respectDoNotTrack: true,
                                  anonymizeIp: true,
                                  trackRingInteractions: true,
                                },
                                null,
                                2
                              )
                            );
                          } else if (toolName === 'webring_configure_ads_addon') {
                            setMcpToolArgsJson(
                              JSON.stringify(
                                {
                                  enabled: true,
                                  publisherId: 'ca-pub-1234567890123456',
                                  enableAutoAds: true,
                                  generateAdsTxt: true,
                                  headerSlotId: '1122334455',
                                  inFeedSlotId: '5566778899',
                                },
                                null,
                                2
                              )
                            );
                          } else {
                            setMcpToolArgsJson('{}');
                          }
                        }}
                        className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-white"
                      >
                        {(mcpInfo?.tools || []).map((t) => (
                          <option key={t.name} value={t.name}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                      <p className="text-[11px] text-slate-400 mt-1.5">
                        {
                          mcpInfo?.tools.find((t) => t.name === selectedMcpTool)
                            ?.description
                        }
                      </p>
                    </div>

                    <div>
                      <label htmlFor="mcp-tool-args" className="block text-xs font-semibold text-slate-300 mb-1">
                        JSON Arguments (<code>params.arguments</code>)
                      </label>
                      <textarea
                        id="mcp-tool-args"
                        rows={5}
                        value={mcpToolArgsJson}
                        onChange={(e) => setMcpToolArgsJson(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-slate-200"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const parsedArgs = JSON.parse(mcpToolArgsJson || '{}');
                          const res = await window.studioApi?.devRunMcpTool?.(
                            selectedMcpTool,
                            parsedArgs
                          );
                          setMcpToolOutput(res?.content?.[0]?.text || JSON.stringify(res, null, 2));
                          await refreshStudioData();
                          const info = await window.studioApi?.getMcpInfo?.();
                          if (info) setMcpInfo(info);
                          notify(`Executed MCP tool: ${selectedMcpTool}`);
                        } catch (err: unknown) {
                          setMcpToolOutput(
                            `Invalid JSON arguments: ${
                              err instanceof Error ? err.message : String(err)
                            }`
                          );
                        }
                      }}
                      className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shadow transition"
                    >
                      Run MCP Tool ({selectedMcpTool})
                    </button>
                  </div>

                  <div className="lg:col-span-7 flex flex-col">
                    <label className="block text-xs font-semibold text-slate-300 mb-1">
                      MCP Tool JSON-RPC Result
                    </label>
                    <pre tabIndex={0} role="region" aria-label="MCP tool JSON-RPC result" className="flex-1 min-h-[220px] max-h-[340px] p-4 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-emerald-300 overflow-auto">
                      {mcpToolOutput ||
                        '// Click "Run MCP Tool" or a Quick Test button to inspect the JSON-RPC response...'}
                    </pre>
                  </div>
                </div>
              </div>
              )}

              {/* Example Natural-Language Prompts & Live Agent Activity Log */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
                  <h3 className="font-bold text-base">
                    Example Prompts You Can Give Your AI Agent
                  </h3>
                  <div className="space-y-2.5 text-xs">
                    <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-1">
                      <span className="text-[10px] font-bold uppercase text-indigo-400">
                        Daily Ring Sync & Commenting
                      </span>
                      <p className="text-slate-200 italic">
                        "Crawl all my friends in Circle Studio, summarize any new wall posts or
                        photos in my Neighborhood Feed, and post a friendly comment on the most
                        interesting one."
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-1">
                      <span className="text-[10px] font-bold uppercase text-emerald-400">
                        Multi-Persona Publishing
                      </span>
                      <p className="text-slate-200 italic">
                        "Switch to my Music Alias persona, create a new wall post about my latest
                        tape loop study with tags #modular and #ambient, and export the signed
                        static website."
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-1">
                      <span className="text-[10px] font-bold uppercase text-amber-400">
                        OPSEC & Privacy Audit
                      </span>
                      <p className="text-slate-200 italic">
                        "Run the opsec-privacy-audit prompt on my Circle Studio personas and verify
                        that all my friends are set to private crawler-only visibility."
                      </p>
                    </div>
                  </div>
                </div>

                {/* Live Agent Activity Log */}
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-bold text-base">Live MCP Agent Activity Log</h3>
                    <span className="text-xs text-slate-400">
                      {mcpInfo?.activityLog.length || 0} event(s)
                    </span>
                  </div>
                  {!mcpInfo?.activityLog || mcpInfo.activityLog.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-400 border border-dashed border-slate-800 rounded-xl">
                      No MCP agent calls recorded in this session yet. Use the Tool Console above or
                      connect an external MCP agent!
                    </div>
                  ) : (
                    <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                      {mcpInfo.activityLog.map((entry) => (
                        <div
                          key={entry.id}
                          className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span
                                className={`w-2 h-2 rounded-full ${
                                  entry.success ? 'bg-emerald-400' : 'bg-rose-400'
                                }`}
                              />
                              <span className="font-mono font-bold text-indigo-300">
                                {entry.toolName || entry.method}
                              </span>
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 font-mono">
                                {entry.personaId}
                              </span>
                            </div>
                            <p className="text-slate-300 truncate mt-0.5">{entry.summary}</p>
                          </div>
                          <span className="text-[10px] text-slate-400 font-mono shrink-0">
                            {new Date(entry.timestamp).toLocaleTimeString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 11: SETTINGS -> DATA */}
          {activeTab === 'data' && window.studioApi && (
            <DataSettingsView
              api={window.studioApi}
              activePersonaId={activePersonaId}
              onDatabaseRestored={refreshStudioData}
              onLimitStatusChange={setDbLimitLevel}
            />
          )}

          {/* TAB: SETTINGS -> STUDIO THEMES */}
          {activeTab === 'studio-themes' && (
            <div className="space-y-6">
              <section
                aria-labelledby="hub-features-toggle-heading"
                className="max-w-5xl mx-auto p-5 rounded-2xl bg-slate-900/90 border border-slate-800 flex flex-wrap items-center justify-between gap-4"
              >
                <div className="space-y-1 max-w-2xl">
                  <h2 id="hub-features-toggle-heading" className="text-base font-bold text-slate-100 flex items-center gap-2">
                    <Globe className="w-4 h-4 text-emerald-400" />
                    Webring Hub Features (Optional — This Persona)
                  </h2>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Circle Studio works 100% standalone with GitHub Pages or your own web host. Turn this on if you have
                    access to a <strong>Webring Hub</strong> to unlock <strong>Communities</strong>,{' '}
                    <strong>Community Relay hosting</strong>, and the <strong>Mobile Companion PWA</strong>. Connecting a Hub
                    also unlocks these automatically.
                  </p>
                </div>
                <label className="inline-flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs font-semibold text-slate-100 cursor-pointer select-none shrink-0">
                  <input
                    type="checkbox"
                    checked={hubFeaturesEnabled}
                    onChange={(e) => void handleToggleHubFeatures(e.target.checked)}
                    className="accent-emerald-500 w-4 h-4"
                  />
                  <span>{hubFeaturesEnabled ? 'Hub Features Enabled' : 'Enable Hub Features'}</span>
                </label>
              </section>
              <StudioThemesView
                selection={studioThemeSelection}
                activeTheme={activeStudioTheme}
                customThemes={customStudioThemes}
                onSelectTheme={handleSelectStudioTheme}
                onLivePreviewTheme={setLiveStudioThemeOverride}
                onSaveCustomTheme={handleSaveCustomStudioTheme}
                onDeleteCustomTheme={handleDeleteCustomStudioTheme}
              />
            </div>
          )}

          {/* TAB 12: SETTINGS -> ADVANCED */}
          {activeTab === 'advanced' && (
            <div className="max-w-4xl mx-auto space-y-6">
              <section
                aria-labelledby="startup-view-pref-heading"
                className="p-5 rounded-2xl bg-slate-900/90 border border-slate-800 space-y-3"
              >
                <div>
                  <h2 id="startup-view-pref-heading" className="text-base font-bold text-slate-100">
                    Startup View
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Choose which view opens when Circle Studio launches. By default, Studio remembers the last view you used (starting on Dashboard the first time).
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <label htmlFor="startup-view-select" className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Open on launch
                  </label>
                  <select
                    id="startup-view-select"
                    value={startupView}
                    onChange={(e) => handleChangeStartupView(e.target.value as StartupViewPreference)}
                    className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="last-view">Last View (Default — remembers where you left off)</option>
                    <option value="dashboard">Dashboard</option>
                    <option value="feed">Neighborhood Feed</option>
                  </select>
                </div>
              </section>

              <section
                aria-labelledby="developer-tools-heading"
                className="p-5 rounded-2xl bg-slate-900/90 border border-slate-800 space-y-4"
              >
                <div>
                  <h2 id="developer-tools-heading" className="text-base font-bold text-slate-100">
                    Developer Tools
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Test Circle Studio with a completely empty, isolated database in a separate window without touching your real personas, SQLite files, or settings.
                  </p>
                </div>

                <div className="flex items-start gap-2.5">
                  <input
                    id="dev-sandbox-welcome"
                    type="checkbox"
                    checked={sandboxIncludeWelcome}
                    onChange={(e) => setSandboxIncludeWelcome(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-700 bg-slate-950 text-indigo-500 focus:ring-2 focus:ring-indigo-400"
                  />
                  <label htmlFor="dev-sandbox-welcome" className="text-xs text-slate-300 cursor-pointer">
                    Include Splash Screen &amp; First-Launch Welcome (simulates a brand-new user install)
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={launchingSandbox}
                    onClick={async () => {
                      if (!window.studioApi?.launchFreshSandbox) return;
                      setLaunchingSandbox(true);
                      try {
                        const res = await window.studioApi.launchFreshSandbox({
                          includeWelcome: sandboxIncludeWelcome,
                        });
                        if (res?.ok) {
                          notify(`Launched fresh sandbox instance (${res.sandboxDir}).`);
                        }
                      } finally {
                        setLaunchingSandbox(false);
                      }
                    }}
                    className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300"
                  >
                    {launchingSandbox ? 'Launching Sandbox…' : 'Launch Fresh Sandbox Instance'}
                  </button>

                  <button
                    type="button"
                    onClick={() => void window.studioApi?.previewFirstLaunchWelcome?.()}
                    className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                  >
                    Preview First-Launch Welcome
                  </button>

                  {sandboxInfo.active && (
                    <button
                      type="button"
                      onClick={() => void window.studioApi?.quitAndCleanSandbox?.()}
                      className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-rose-600/90 hover:bg-rose-500 text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300"
                    >
                      Quit &amp; Delete This Sandbox
                    </button>
                  )}
                </div>
              </section>

              {activeSchedule && (
                <AdvancedSettingsView
                  personaLabel={activeSchedule.label || bundle?.profile.displayName || 'Current Persona'}
                  destination={activeSchedule.schedule.publish.destination}
                  autoPublish={activeSchedule.schedule.autoPublish}
                  autoPublishStatus={activeSchedule.autoPublishStatus}
                  paused={Boolean(scheduleOverview?.app.paused)}
                  onUpdateAutoPublish={(patch) => handleSetSchedule({ autoPublish: patch })}
                  onUpdateDestination={(destination) => handleSetSchedule({ publish: { destination } })}
                  onPublishNow={() => void handleAutoPublishNow()}
                  onCancelPending={() => void handleAutoPublishCancel()}
                  onOpenPublishSettings={() => {
                    setPublishSubTab('deploy-site');
                    setActiveTab('publish');
                  }}
                />
              )}
            </div>
          )}

          {/* TAB 13: SETTINGS -> FEDERATION (Phase E1 Bluesky + Phase E2 ActivityPub) */}
          {activeTab === 'federation' && window.studioApi && (
            <FederationSettingsView
              settings={blueskySettings}
              apSettings={apSettings}
              apFollowers={apFollowers}
              syndications={federatedSyndications}
              replies={federatedReplies}
              onSave={async (patch) => {
                const updated = await window.studioApi!.saveBlueskyFederationSettings?.(patch);
                if (updated) setBlueskySettings(updated);
                await reloadBlueskyState();
              }}
              onTest={async (override) => {
                const res = await window.studioApi!.testBlueskyConnection?.(override);
                await reloadBlueskyState();
                return res || { ok: false, message: 'Bluesky bridge unavailable.' };
              }}
              onClear={async () => {
                await window.studioApi!.clearBlueskyFederationSettings?.();
                await reloadBlueskyState();
              }}
              onPullReplies={async () => {
                const res = await window.studioApi!.pullBlueskyReplies?.();
                if (res && !res.ok && res.error) throw new Error(res.error);
                await reloadBlueskyState();
              }}
              onOpenExternal={(url) => void window.studioApi?.openExternal(url)}
              onReplyToBluesky={async (params) => {
                const res = await window.studioApi!.replyToBlueskyPost?.(params);
                if (res?.ok) {
                  await reloadBlueskyState();
                  return true;
                }
                notify(`Bluesky reply failed: ${res?.error || 'unknown error'}`);
                return false;
              }}
              onSaveAp={async (patch) => {
                const updated = await window.studioApi!.saveActivityPubSettings?.(patch);
                if (updated) setApSettings(updated);
                await reloadBlueskyState();
              }}
              onRegisterApMailbox={async (params) => {
                const res = await window.studioApi!.registerActivityPubMailbox?.(params);
                await reloadBlueskyState();
                return res || { ok: false, message: 'ActivityPub mailbox bridge unavailable.' };
              }}
              onClearAp={async () => {
                await window.studioApi!.clearActivityPubSettings?.();
                await reloadBlueskyState();
              }}
              onPullApMailbox={async () => {
                const res = await window.studioApi!.pullActivityPubMailbox?.();
                await reloadBlueskyState();
                return res || { ok: false, processed: 0, newFollowers: 0, newReplies: 0, error: 'Bridge unavailable.' };
              }}
              onReplyToActivityPub={async (params) => {
                const res = await window.studioApi!.replyToActivityPubNote?.(params);
                if (res?.ok) {
                  await reloadBlueskyState();
                  return true;
                }
                notify(`Fediverse reply failed: ${res?.error || 'unknown error'}`);
                return false;
              }}
            />
          )}

          {/* TAB 10: HELP & DEPLOYMENT GUIDE */}
          {activeTab === 'help' && (
            <div className="max-w-5xl mx-auto space-y-6 pb-12">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h2 className="text-2xl font-bold flex items-center gap-2.5">
                    <BookOpen className="w-6 h-6 text-indigo-400" />
                    Circle Studio — Help, Features & Step-by-Step Guide
                  </h2>
                  <p className="text-sm text-slate-400 mt-1">
                    Complete documentation for compartmentalized personas, wall posts & threaded
                    comments, local feed ranking, syncing friends with mute &amp; block,{' '}
                    <strong>Community Relay</strong>, <strong>GitHub Pages</strong> &amp;{' '}
                    <strong>SFTP / FTP</strong> deployment, <strong>Recovery Vaults &amp; Social Recovery</strong>,{' '}
                    <strong>Bluesky &amp; ActivityPub / Fediverse</strong> federation,{' '}
                    <strong>Webrings &amp; Webring Hubs</strong>, and local{' '}
                    <strong>AI Agent (MCP)</strong> automation.
                  </p>
                </div>

                {/* Section Switcher Pills */}
                <div className="flex flex-wrap gap-1.5 bg-slate-900 p-1.5 rounded-xl border border-slate-800">
                  <button
                    type="button"
                    onClick={() => setHelpSection('overview')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                      helpSection === 'overview'
                        ? 'bg-indigo-600 text-white shadow'
                        : 'text-slate-400 hover:text-white hover:bg-slate-800'
                    }`}
                  >
                    How-To &amp; How It Works
                  </button>
                  {uiMode === 'advanced' && (
                    [
                      { id: 'quickstart', label: '1. Quickstart & Personas' },
                      { id: 'github-pages', label: '2. GitHub Pages Guide' },
                      { id: 'ftp-sftp', label: '3. FTP / SFTP Host Guide' },
                      { id: 'addons', label: '4. Analytics & AdSense Add-Ons' },
                      { id: 'mcp-agents', label: '5. AI Agent (MCP) Guide' },
                      { id: 'privacy-faq', label: '6. Security & Privacy FAQ' },
                      { id: 'webrings', label: '7. Friends & Your Circle' },
                      { id: 'hubs', label: '8. Webring Hubs' },
                      { id: 'security-storage', label: '9. Secure Storage & Proxy' },
                      { id: 'safety-controls', label: '10. Safety Notices & Controls' },
                      { id: 'community-relay', label: '11. Community Relay Hosting' },
                      { id: 'identity-recovery', label: '12. Vaults & Social Recovery' },
                      { id: 'federation', label: '13. Bluesky & Fediverse' },
                    ] as const
                  ).map((sec) => (
                    <button
                      key={sec.id}
                      type="button"
                      onClick={() => setHelpSection(sec.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                        helpSection === sec.id
                          ? 'bg-indigo-600 text-white shadow'
                          : 'text-slate-400 hover:text-white hover:bg-slate-800'
                      }`}
                    >
                      {sec.label}
                    </button>
                  ))}
                  {uiMode === 'simple' && helpSection !== 'overview' && (
                    <span className="px-3 py-1.5 text-xs text-slate-400">
                      Viewing technical guide — click <strong>How-To &amp; How It Works</strong> to return
                    </span>
                  )}
                </div>
              </div>

              {helpSection === 'overview' && (
                <TaskFirstHelp
                  uiMode={uiMode}
                  onToggleUiMode={handleSetUiMode}
                  onNavigateTab={(tab) => setActiveTab(tab as StudioTab)}
                  onOpenTechnicalGuide={(secId) => setHelpSection(secId as typeof helpSection)}
                  technicalGuides={[
                    { id: 'quickstart', label: '1. Quickstart & Personas' },
                    { id: 'github-pages', label: '2. GitHub Pages Guide' },
                    { id: 'ftp-sftp', label: '3. FTP / SFTP Host Guide' },
                    { id: 'addons', label: '4. Analytics & AdSense Add-Ons' },
                    { id: 'mcp-agents', label: '5. AI Agent (MCP) Guide' },
                    { id: 'privacy-faq', label: '6. Security & Privacy FAQ' },
                    { id: 'webrings', label: '7. Friends & Your Circle' },
                    { id: 'hubs', label: '8. Webring Hubs' },
                    { id: 'security-storage', label: '9. Secure Storage & Proxy' },
                    { id: 'safety-controls', label: '10. Safety Notices & Controls' },
                    { id: 'community-relay', label: '11. Community Relay Hosting' },
                    { id: 'identity-recovery', label: '12. Vaults & Social Recovery' },
                    { id: 'federation', label: '13. Bluesky & Fediverse' },
                  ]}
                />
              )}

              {/* Quick Navigation Banner (shown for technical guides) */}
              {helpSection !== 'overview' && (
              <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4 text-xs">
                <div className="space-y-1">
                  <div className="text-slate-400">
                    Example Canonical Root URL:{' '}
                    <code className="text-indigo-300 font-bold">https://example.com</code> or{' '}
                    <code className="text-indigo-300 font-bold">https://yourname.github.io</code>
                  </div>
                  <div className="text-slate-400">
                    Example W3C / ATProto Identity:{' '}
                    <code className="text-emerald-400 font-bold">did:web:example.com</code>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => setShowPersonaModal(true)}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium"
                  >
                    Manage Personas →
                  </button>
                  <button
                    onClick={() => setActiveTab('profile')}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium"
                  >
                    Edit Profile URL →
                  </button>
                  <button
                    onClick={() => setActiveTab('publish')}
                    className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-700 text-white font-semibold"
                  >
                    Go to Publish Tab →
                  </button>
                </div>
              </div>
              )}

              {/* SECTION 1: QUICKSTART, MULTI-PERSONA, WALL POSTS & LOCAL TEST PREVIEW */}
              {helpSection === 'quickstart' && (
                <div className="space-y-6">
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5">
                    <h3 className="text-lg font-bold text-white">
                      How Circle Studio Works (Zero-Backend Architecture)
                    </h3>
                    <p className="text-sm text-slate-300 leading-relaxed">
                      Unlike centralized social networks, Circle Studio stores your data locally in a{' '}
                      <strong>SQLite database</strong> on your computer and compiles a{' '}
                      <strong>100% static website</strong> (HTML + cryptographically signed JSON
                      files). You can host those files anywhere for free—no database server, PHP, or
                      Node.js backend required on your web host.
                    </p>

                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 pt-2">
                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                        <div className="text-xs font-bold uppercase tracking-wider text-indigo-400">
                          Step 1 • Identity & Personas
                        </div>
                        <h4 className="font-bold text-sm">Configure Canonical URL & Personas</h4>
                        <p className="text-xs text-slate-400 leading-relaxed">
                          In <strong>Profile & Identity</strong>, enter the final web address where
                          your site will live (e.g., <code>https://yourname.github.io</code>). Need
                          separate identities (personal, music alias, professional)? Use the{' '}
                          <strong>Persona Switcher</strong> in the top-left sidebar to create strictly
                          compartmentalized personas with separate SQLite databases and Ed25519 keys.
                        </p>
                        <div className="flex gap-3 pt-1">
                          <button
                            onClick={() => setActiveTab('profile')}
                            className="text-xs text-indigo-400 hover:underline font-medium"
                          >
                            Open Profile →
                          </button>
                          <button
                            onClick={() => setShowPersonaModal(true)}
                            className="text-xs text-indigo-400 hover:underline font-medium"
                          >
                            Manage Personas →
                          </button>
                        </div>
                      </div>

                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                        <div className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                          Step 2 • Wall Posts, Comments & Photos
                        </div>
                        <h4 className="font-bold text-sm">Publish Posts, Replies & Galleries</h4>
                        <p className="text-xs text-slate-400 leading-relaxed">
                          Post native status updates (<code>post</code>), threaded replies to friends
                          (<code>comment</code>), likes, and recommendations in{' '}
                          <strong>Wall, Likes & Comments</strong>, or add your own photos in the{' '}
                          <strong>Media Library</strong>. Photos are published as resized copies with
                          location data removed, with a signed manifest per album. Every post and photo
                          receives a permanent canonical URI so peers in your ring can reply or like it. Use the pencil on any of
                          your items to edit it later; its URI stays the same. Wall posts support Markdown.
                        </p>
                        <p className="text-xs text-slate-400 leading-relaxed">
                          <strong>Right-click</strong> any text box for Cut, Copy, Paste, Select All and
                          spelling suggestions. Right-click selected text to copy it, or a link to copy
                          its address or open it in your browser.
                        </p>
                        <div className="flex gap-3 pt-1">
                          <button
                            onClick={() => setActiveTab('items')}
                            className="text-xs text-emerald-400 hover:underline font-medium"
                          >
                            Open Wall & Comments →
                          </button>
                          <button
                            onClick={() => setActiveTab('albums')}
                            className="text-xs text-emerald-400 hover:underline font-medium"
                          >
                            Open Photo Albums →
                          </button>
                        </div>
                      </div>

                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                        <div className="text-xs font-bold uppercase tracking-wider text-amber-400">
                          Step 3 • Friends & Neighborhood Feed
                        </div>
                        <h4 className="font-bold text-sm">Build Your Ring & Reply to Friends</h4>
                        <p className="text-xs text-slate-400 leading-relaxed">
                          Add friends' profile URLs in <strong>Friends & Webrings</strong>. Friends
                          default to <strong>🔒 Private (Local Crawler Only)</strong> so your Studio
                          pulls their posts into your <strong>Neighborhood Feed</strong> without
                          exposing your social graph publicly. Click <strong>💬 Reply</strong> on any
                          feed item to publish a signed threaded comment!
                        </p>
                        <ul className="text-xs text-slate-400 list-disc list-inside space-y-1">
                          <li>
                            <strong>Sync All Friends</strong> (top bar or Feed tab) crawls every
                            friend's signed JSON. Each friend card shows when it was last synced.
                          </li>
                          <li>
                            Your feed keeps friends' posts for a window you choose (<strong>Keep</strong> on
                            the Feed tab, 3 months by default), and files that haven't changed aren't
                            downloaded again. Use <strong>☆ Save</strong> to keep a private copy of a post
                            and its image for good, under <strong>Saved</strong>.
                          </li>
                          <li>
                            Use <strong>Mute</strong> or <strong>Block</strong> on a friend or feed
                            post to curate your feed (see the Security &amp; Privacy FAQ).
                          </li>
                          <li>
                            Use the <strong>Edit</strong> (pencil) button on a friend's card to fix
                            their name, address, tags or note. Changing their site address resets
                            their pinned key and clears posts synced from the old address.
                          </li>
                          <li>
                            <strong>Let them know</strong> makes a signed link telling a friend you
                            added them. Send it with <strong>Copy Link</strong>,{' '}
                            <strong>Copy Markdown</strong> or <strong>Show QR Code</strong>.
                          </li>
                          <li>
                            Removing a friend also deletes the posts and endorsements crawled from
                            their site.
                          </li>
                          <li>
                            The feed shows <strong>Friends only</strong> by default. Choose{' '}
                            <strong>Everyone</strong> to see your own posts and photos alongside
                            theirs, with replies threaded under each, or <strong>Just me</strong>.
                            Switch between <strong>Chronological</strong> and{' '}
                            <strong>Smart (Gravity Decay)</strong> and open{' '}
                            <strong>Tune My Feed</strong> to adjust recency decay, mutual-friend
                            boost, and tag weights — all computed locally in SQLite with no server
                            algorithm.
                          </li>
                        </ul>
                        <div className="flex gap-3 pt-1">
                          <button
                            onClick={() => setActiveTab('friends')}
                            className="text-xs text-amber-400 hover:underline font-medium"
                          >
                            Friends & Rings →
                          </button>
                          <button
                            onClick={() => setActiveTab('feed')}
                            className="text-xs text-amber-400 hover:underline font-medium"
                          >
                            Neighborhood Feed →
                          </button>
                        </div>
                      </div>

                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                        <div className="text-xs font-bold uppercase tracking-wider text-cyan-400">
                          Step 4 • Local Test Export Preview
                        </div>
                        <h4 className="font-bold text-sm">Test Export on Localhost Before Live</h4>
                        <p className="text-xs text-slate-400 leading-relaxed">
                          In <strong>Site Design</strong> or <strong>Publish & SFTP</strong>,
                          click <strong>Run Local Test Export & Preview</strong>. Circle Studio writes
                          your complete static bundle to a local sandbox folder, runs pre-flight
                          verification checks, and serves it over a real local HTTP server (
                          <code>http://127.0.0.1:&lt;port&gt;</code>).
                        </p>
                        <button
                          onClick={() => setActiveTab('preview')}
                          className="text-xs text-cyan-400 hover:underline font-medium pt-1 inline-block"
                        >
                          Open Site Design →
                        </button>
                      </div>

                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                        <div className="text-xs font-bold uppercase tracking-wider text-pink-400">
                          Design • Themes & Templates
                        </div>
                        <h4 className="font-bold text-sm">Pick a Look for Your Page</h4>
                        <p className="text-xs text-slate-400 leading-relaxed">
                          In <strong>Site Design</strong>, choose a classic theme (colours and fonts) or a
                          social-style template that also rearranges the page: <strong>Facepace</strong>{' '}
                          (cover photo, intro sidebar, post cards), <strong>Tweetdeck</strong> (a column per
                          block), <strong>XtraSpecial</strong> (timeline between two rails),{' '}
                          <strong>Instapick</strong> (stats, album highlights, square grid) or{' '}
                          <strong>Tik Talk</strong> (vertical reel). Your blocks keep their order; friends,
                          contact, links and guestbook go in the sidebar or rail where a template has one.
                          Accent, font and the other options still apply. Interactive extras (on by
                          default) add a photo lightbox, a larger post view with shareable links,
                          sortable tables, and a short note before Like, Share and other actions open
                          Circle Studio (the browser's own "Open …?" prompt can't be changed).
                        </p>
                        <button
                          onClick={() => setActiveTab('preview')}
                          className="text-xs text-pink-400 hover:underline font-medium pt-1 inline-block"
                        >
                          Choose a template →
                        </button>
                      </div>

                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                        <div className="text-xs font-bold uppercase tracking-wider text-purple-400">
                          Step 5 • Optional Profile Add-Ons
                        </div>
                        <h4 className="font-bold text-sm">GA4 Analytics, AdSense & Guestbook</h4>
                        <p className="text-xs text-slate-400 leading-relaxed">
                          Optionally enable <strong>Google Analytics (GA4)</strong>,{' '}
                          <strong>Google AdSense</strong> (with automatic root <code>/ads.txt</code>{' '}
                          generation to offset hosting costs), or a <strong>Giscus / Utterances</strong>{' '}
                          GitHub guestbook widget in the <strong>Publish & SFTP</strong> tab.
                        </p>
                        <button
                          onClick={() => setHelpSection('addons')}
                          className="text-xs text-purple-400 hover:underline font-medium pt-1 inline-block"
                        >
                          Read Add-Ons Guide →
                        </button>
                      </div>

                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                        <div className="text-xs font-bold uppercase tracking-wider text-pink-400">
                          Step 6 • Deploy or Automate via MCP
                        </div>
                        <h4 className="font-bold text-sm">Publish to Host or Connect AI Agent</h4>
                        <p className="text-xs text-slate-400 leading-relaxed">
                          Deploy your static files to a <strong>Community Relay</strong> (on any{' '}
                          <code>webring-hub-php</code> host), <strong>GitHub Pages</strong>, or via{' '}
                          <strong>SFTP / FTP</strong> (with saved per-persona credentials) — or use
                          the multi-mode <strong>Setup Wizard</strong> to get online in minutes. You
                          can also connect an AI agent via the <strong>AI Agent (MCP)</strong> tab
                          to automate posting, ring crawling, and publishing.
                        </p>
                        <p className="text-xs text-slate-400 leading-relaxed">
                          Your public site is a <strong>snapshot</strong>. The Publish tab shows when
                          you last published and how many changes you've made since. New posts and
                          newly synced endorsements go live the next time you publish.
                        </p>
                        <p className="text-xs text-slate-400 leading-relaxed">
                          Use the <strong>Schedule</strong> card on the Publish tab to sync and publish
                          automatically for each persona (every 15 minutes up to weekly). Scheduled
                          publishes skip when nothing changed. With background mode on, closing the window
                          keeps Studio in the menu bar so schedules keep running; it can also start at
                          login. Missed runs happen once when Studio is back. Each job can add a
                          random delay (<strong>jitter</strong>) of up to 30 minutes, so personas on
                          the same computer don't contact hosts at the same moment.
                        </p>
                        <div className="flex gap-3 pt-1">
                          <button
                            onClick={() => setHelpSection('github-pages')}
                            className="text-xs text-pink-400 hover:underline font-medium"
                          >
                            GitHub Pages →
                          </button>
                          <button
                            onClick={() => setHelpSection('mcp-agents')}
                            className="text-xs text-pink-400 hover:underline font-medium"
                          >
                            MCP Agent Guide →
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Generated Directory Structure Card */}
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-3">
                    <h3 className="font-bold text-base">
                      What Files Does Circle Studio Generate?
                    </h3>
                    <p className="text-xs text-slate-400">
                      Every export creates a self-contained folder with the following structure:
                    </p>
                    <pre className="p-4 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-slate-300 overflow-x-auto leading-relaxed">
{`exported-profile-site/
├── index.html               # Standalone interactive profile site (hardened CSP + embedded bundle)
├── .nojekyll                # Tells GitHub Pages NOT to ignore the .well-known folder
├── ads.txt                  # (Optional) IAB Authorized Digital Sellers file when AdSense is enabled
├── .well-known/
│   └── did.json             # W3C / ATProto did:web identity, Ed25519 public key & key rotation certificates
├── api/
│   ├── manifest.json        # Signed discovery entrypoint: file fingerprints & key rotation certificates
│   ├── profile.json         # Signed bio, avatar, links, theme, handle & add-on metadata
│   ├── albums.json          # Signed photo galleries with canonical item URIs
│   ├── items.json           # Signed recent posts, comments, likes & shares, plus the archive index (with SHA-256s)
│   ├── archive/
│   │   └── items-YYYY-MM.json  # Signed monthly archives of older posts
│   ├── connections.json     # Signed webring bars, opt-in public friends & incoming peer replies
│   └── rings/<name>.json    # Signed member list for each ring you host
├── rings/<name>/index.html  # Script-free directory page for each ring you host
├── albums/<name>/index.html # A page per album, with a link preview
└── media/
    └── albums/<album>/      # Resized, metadata-free photos and thumbnails, plus a signed manifest.json`}
                    </pre>
                  </div>
                </div>
              )}

              {/* SECTION 2: GITHUB PAGES STEP-BY-STEP GUIDE */}
              {helpSection === 'github-pages' && (
                <div className="space-y-6">
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5">
                    <div className="border-b border-slate-800 pb-4">
                      <span className="text-xs font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300">
                        Free Static Hosting
                      </span>
                      <h3 className="text-xl font-bold mt-2">
                        Deploying Your Profile to GitHub Pages (Step-by-Step)
                      </h3>
                      <p className="text-xs text-slate-400 mt-1">
                        GitHub Pages hosts static HTML & JSON files for free over HTTPS with full
                        support for <code>/.well-known/did.json</code> and optional GitHub Discussions
                        guestbooks (Giscus).
                      </p>
                    </div>

                    <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-100 flex flex-wrap items-center justify-between gap-3">
                      <span className="flex items-start gap-2.5">
                        <Sparkles className="w-4 h-4 mt-0.5 shrink-0" />
                        <span>
                          <strong>Easiest: use the setup wizard.</strong> Sign in with GitHub, and Studio
                          creates your <code>&lt;username&gt;.github.io</code> repository, sets your site
                          address, publishes, and checks that your site is live. About 5 minutes, no
                          terminal or tokens needed.
                        </span>
                      </span>
                      {setupApi && (
                        <button
                          type="button"
                          onClick={() => void openSetupWizard()}
                          className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-700 text-white font-semibold"
                        >
                          Open the setup wizard →
                        </button>
                      )}
                    </div>

                    <div className="p-3.5 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-xs text-indigo-200 flex items-start gap-2.5">
                      <UploadCloud className="w-4 h-4 mt-0.5 shrink-0" />
                      <div className="space-y-1.5">
                        <p>
                          <strong>Or deploy from the app with your own repo and token:</strong> Publish &
                          SFTP tab → <em>3. GitHub Pages Deploy</em>.
                        </p>
                        <ol className="list-decimal list-inside space-y-1 text-indigo-100/90">
                          <li>
                            Create a <strong>Public</strong> repository on GitHub and tick{' '}
                            <strong>Add a README</strong> (Studio can't publish to a repo with no commits).
                          </li>
                          <li>
                            {GITHUB_TOKEN_GUIDANCE}{' '}
                            <button
                              type="button"
                              onClick={() => window.studioApi?.openExternal(GITHUB_NEW_TOKEN_URL)}
                              className="underline font-semibold"
                            >
                              Create token on GitHub
                            </button>
                          </li>
                          <li>
                            Enter the owner, repository and token. For a{' '}
                            <code>&lt;username&gt;.github.io</code> repo, set the branch to{' '}
                            <code>main</code>: GitHub serves that repo from its main branch. For any other
                            repo, keep <code>gh-pages</code>.
                          </li>
                          <li>
                            Click <strong>Check Repo Access</strong>, then <strong>Save & Deploy to GitHub
                            Pages</strong>.
                          </li>
                        </ol>
                        <p>
                          The steps below do the same by hand with plain <code>git</code>, for anyone who
                          prefers it.
                        </p>
                      </div>
                    </div>

                    {/* Step 1 */}
                    <div className="space-y-2">
                      <h4 className="font-bold text-sm text-indigo-300">
                        Step 1: Set Your GitHub Pages URL in "Profile & Identity"
                      </h4>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        Before exporting, make sure your <strong>Hosted Website URL</strong> matches
                        your GitHub Pages address so your cryptographic signatures and{' '}
                        <code>did:web</code> identity match your live domain:
                      </p>
                      <ul className="text-xs text-slate-400 list-disc list-inside space-y-1 pl-2">
                        <li>
                          <strong>User Site (Recommended):</strong>{' '}
                          <code>https://&lt;your-github-username&gt;.github.io</code> → produces{' '}
                          <code>did:web:&lt;your-github-username&gt;.github.io</code>
                        </li>
                        <li>
                          <strong>Project Repository Site:</strong>{' '}
                          <code>https://&lt;your-github-username&gt;.github.io/&lt;repo-name&gt;</code>{' '}
                          → produces{' '}
                          <code>did:web:&lt;your-github-username&gt;.github.io:&lt;repo-name&gt;</code>
                        </li>
                        <li>
                          <strong>Custom Domain on GitHub Pages:</strong>{' '}
                          <code>https://yourcustomdomain.com</code> → produces{' '}
                          <code>did:web:yourcustomdomain.com</code>
                        </li>
                      </ul>
                      <p className="text-xs text-slate-400">
                        Click <strong>Save & Sign Profile JSON</strong> on the Profile tab after
                        updating your URL.
                      </p>
                    </div>

                    {/* Step 2 */}
                    <div className="space-y-2 pt-2 border-t border-slate-800/80">
                      <h4 className="font-bold text-sm text-indigo-300">
                        Step 2: Preview Locally & Export Your Static Site Folder
                      </h4>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        You can first test your build using <strong>Run Local Test Export & Preview</strong>{' '}
                        in the <strong>Site Design</strong> tab. When ready, go to the{' '}
                        <strong>Publish & SFTP</strong> tab (or click <em>Quick Export Static Site</em>{' '}
                        in the bottom-left sidebar) and export your site to a local folder on your
                        computer—for example, <code>C:\Users\you\my-webring-site</code>.
                      </p>
                      <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-200">
                        <strong>Built-in GitHub Pages Fix (<code>.nojekyll</code>):</strong> By
                        default, GitHub Pages runs Jekyll, which ignores folders starting with a dot
                        like <code>.well-known/</code>. Circle Studio automatically writes an empty{' '}
                        <code>.nojekyll</code> file in your export folder so GitHub Pages serves{' '}
                        <code>/.well-known/did.json</code> without any 404 errors!
                      </div>
                    </div>

                    {/* Step 3 */}
                    <div className="space-y-2 pt-2 border-t border-slate-800/80">
                      <h4 className="font-bold text-sm text-indigo-300">
                        Step 3: Create a GitHub Repository & Push Your Exported Files
                      </h4>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        1. On GitHub, create a new <strong>Public</strong> repository named{' '}
                        <code>&lt;your-github-username&gt;.github.io</code> (leave "Add a README"
                        unchecked).
                        <br />
                        2. Open a terminal inside your exported folder and run:
                      </p>
                      <div className="relative">
                        <pre className="p-4 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-emerald-300 overflow-x-auto leading-relaxed">
{`cd "path/to/exported-profile-site"
git init
git branch -M main
git add -A
git commit -m "Publish signed Circle Studio profile"
git remote add origin https://github.com/<your-github-username>/<your-github-username>.github.io.git
git push -u origin main --force`}
                        </pre>
                        <button
                          type="button"
                          onClick={() => {
                            void copyToClipboard(
                              `cd "path/to/exported-profile-site"\ngit init\ngit branch -M main\ngit add -A\ngit commit -m "Publish signed Circle Studio profile"\ngit remote add origin https://github.com/<your-github-username>/<your-github-username>.github.io.git\ngit push -u origin main --force`
                            );
                            notify('Copied GitHub Pages git commands to clipboard!');
                          }}
                          className="absolute top-3 right-3 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 flex items-center gap-1"
                        >
                          <Copy className="w-3 h-3" /> Copy Commands
                        </button>
                      </div>
                      <p className="text-[11px] text-slate-400">
                        <em>Tip:</em> Whenever you update your profile or add photos later, simply
                        click <strong>Quick Export Static Site</strong> into that same folder and run{' '}
                        <code>git add -A && git commit -m "Update profile" && git push</code>!
                      </p>
                    </div>

                    {/* Step 4 */}
                    <div className="space-y-2 pt-2 border-t border-slate-800/80">
                      <h4 className="font-bold text-sm text-indigo-300">
                        Step 4: Enable GitHub Pages & Verify Your Live Endpoints
                      </h4>
                      <ol className="text-xs text-slate-300 list-decimal list-inside space-y-1.5 pl-1">
                        <li>
                          On GitHub, open your repository and go to{' '}
                          <strong>Settings → Pages</strong>.
                        </li>
                        <li>
                          Under <strong>Build and deployment</strong>, set <strong>Source</strong> to{' '}
                          <code>Deploy from a branch</code>, select branch <code>main</code> and
                          folder <code>/ (root)</code>, then click <strong>Save</strong>.
                        </li>
                        <li>
                          Wait ~60 seconds, then visit your live URL:{' '}
                          <code className="text-indigo-300">https://&lt;your-github-username&gt;.github.io</code>
                        </li>
                        <li>
                          Verify your federated JSON endpoints are reachable in your browser:
                          <ul className="list-disc list-inside pl-5 mt-1 text-slate-400 font-mono">
                            <li>https://example.com/.well-known/did.json</li>
                            <li>https://example.com/api/manifest.json</li>
                            <li>https://example.com/api/profile.json</li>
                          </ul>
                        </li>
                      </ol>
                    </div>
                  </div>
                </div>
              )}

              {/* SECTION 3: HOSTED SFTP / FTP GUIDE */}
              {helpSection === 'ftp-sftp' && (
                <div className="space-y-6">
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5">
                    <div className="border-b border-slate-800 pb-4">
                      <span className="text-xs font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300">
                        Direct One-Click Upload + Per-Persona Credential Storage
                      </span>
                      <h3 className="text-xl font-bold mt-2">
                        Deploying to a Web Host via SFTP or FTP (Step-by-Step)
                      </h3>
                      <p className="text-xs text-slate-400 mt-1">
                        Circle Studio includes a built-in SFTP (SSH) and FTP client so you can publish
                        directly to any shared web host (cPanel, DreamHost, NearlyFreeSpeech, Porkbun)
                        or Linux VPS without external FTP software.
                      </p>
                    </div>

                    {/* Step 1 */}
                    <div className="space-y-2">
                      <h4 className="font-bold text-sm text-emerald-300">
                        Step 1: Set Your Domain in "Profile & Identity"
                      </h4>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        Open the <strong>Profile & Identity</strong> tab and set{' '}
                        <strong>Hosted Website URL</strong> to your domain or subdomain (for example,{' '}
                        <code>https://alice.example.com</code> or{' '}
                        <code>https://example.com/~alice</code>). Click{' '}
                        <strong>Save & Sign Profile JSON</strong>.
                      </p>
                    </div>

                    {/* Step 2 */}
                    <div className="space-y-2 pt-2 border-t border-slate-800/80">
                      <h4 className="font-bold text-sm text-emerald-300">
                        Step 2: Enter & Save Your SFTP or FTP Credentials in "Publish & SFTP"
                      </h4>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        Open the <strong>Publish & SFTP</strong> tab and fill in the{' '}
                        <strong>Direct SFTP / FTP Web Host Uploader</strong> card:
                      </p>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs border border-slate-800 rounded-xl overflow-hidden">
                          <thead className="bg-slate-950 text-slate-400">
                            <tr>
                              <th className="p-2.5 border-b border-slate-800">Field</th>
                              <th className="p-2.5 border-b border-slate-800">Recommended Value</th>
                              <th className="p-2.5 border-b border-slate-800">Notes</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800 text-slate-300">
                            <tr>
                              <td className="p-2.5 font-semibold">Protocol</td>
                              <td className="p-2.5 font-mono text-indigo-300">
                                SFTP (Port 22) or FTP (Port 21)
                              </td>
                              <td className="p-2.5 text-slate-400">
                                Prefer <strong>SFTP</strong> whenever your host supports SSH/SFTP
                                for encrypted transfers.
                              </td>
                            </tr>
                            <tr>
                              <td className="p-2.5 font-semibold">Host / Server</td>
                              <td className="p-2.5 font-mono text-indigo-300">
                                yourdomain.com or ftp.yourdomain.com
                              </td>
                              <td className="p-2.5 text-slate-400">
                                Found in your hosting control panel or VPS IP address.
                              </td>
                            </tr>
                            <tr>
                              <td className="p-2.5 font-semibold">Remote Web Root Path</td>
                              <td className="p-2.5 font-mono text-indigo-300">
                                /public_html or /var/www/html
                              </td>
                              <td className="p-2.5 text-slate-400">
                                Common roots: cPanel = <code>/public_html</code> • NearlyFreeSpeech
                                = <code>/home/public</code> • Debian/Ubuntu VPS ={' '}
                                <code>/var/www/html</code>
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                      <div className="p-3 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-xs text-indigo-200 space-y-1">
                        <strong>Per-Persona Credential Persistence & Deletion:</strong> Click{' '}
                        <strong>Save SFTP/FTP Settings to Profile DB</strong> (or upload directly) to
                        persist your host, port, username, password, and remote path inside the active
                        persona's isolated SQLite database so you don't need to re-enter them each
                        session. You can purge saved credentials anytime by clicking{' '}
                        <strong>Delete Stored SFTP/FTP Info</strong> (protected by a confirmation
                        prompt).
                      </div>
                    </div>

                    {/* Step 3 */}
                    <div className="space-y-2 pt-2 border-t border-slate-800/80">
                      <h4 className="font-bold text-sm text-emerald-300">
                        Step 3: Click "Build & Upload to Remote Host"
                      </h4>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        When you click <strong>Build & Upload to Remote Host</strong>, Circle Studio:
                      </p>
                      <ol className="text-xs text-slate-400 list-decimal list-inside space-y-1 pl-1">
                        <li>
                          Compiles and signs your latest JSON bundle, <code>index.html</code>, and
                          optional <code>ads.txt</code> into a temporary staging folder.
                        </li>
                        <li>
                          Connects via SFTP or FTP and recursively creates{' '}
                          <code>.well-known/</code>, <code>api/</code>, and <code>media/</code> on
                          your remote server.
                        </li>
                        <li>
                          Uploads all files and removes the temporary staging directory.
                        </li>
                      </ol>
                    </div>

                    {/* Step 4: CORS */}
                    <div className="space-y-2 pt-2 border-t border-slate-800/80">
                      <h4 className="font-bold text-sm text-emerald-300">
                        Step 4 (Optional): Enable CORS for Browser-Based Webring Viewers
                      </h4>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        The Circle Studio desktop app crawls peers directly from Node.js (so it
                        never gets blocked by browser CORS rules). However, if you want browser-based
                        webring widgets on other websites to fetch your <code>/api/*.json</code>{' '}
                        files directly in the browser, you can add a <code>.htaccess</code> file (on
                        Apache/cPanel hosts) inside your web root:
                      </p>
                      <pre className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-amber-300 overflow-x-auto">
{`<IfModule mod_headers.c>
  <FilesMatch "\\.(json)$">
    Header set Access-Control-Allow-Origin "*"
  </FilesMatch>
</IfModule>`}
                      </pre>
                    </div>
                  </div>
                </div>
              )}

              {/* SECTION 4: GOOGLE ANALYTICS (GA4) & GOOGLE ADSENSE MONETIZATION ADD-ONS */}
              {helpSection === 'addons' && (
                <div className="space-y-6">
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5">
                    <div className="border-b border-slate-800 pb-4">
                      <span className="text-xs font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300">
                        Optional Static Profile Add-Ons
                      </span>
                      <h3 className="text-xl font-bold mt-2">
                        Google Analytics (GA4), Google AdSense & Public Guestbook Add-Ons
                      </h3>
                      <p className="text-xs text-slate-400 mt-1">
                        Every persona can optionally enable visitor analytics, ad monetization (to
                        offset domain and web hosting costs), and GitHub-backed public guestbooks.
                        When disabled, zero third-party scripts or CSP domains are included in your
                        exported HTML.
                      </p>
                    </div>

                    {/* Add-On 1: Google Analytics GA4 */}
                    <div className="space-y-2">
                      <h4 className="font-bold text-sm text-indigo-300">
                        1. Google Analytics 4 (GA4) Telemetry Add-On
                      </h4>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        Located in <strong>Publish & SFTP → Google Analytics (GA4) Profile Add-On</strong>:
                      </p>
                      <ol className="text-xs text-slate-400 list-decimal list-inside space-y-1.5 pl-1">
                        <li>
                          In your Google Analytics dashboard, create a <strong>Web Data Stream</strong>{' '}
                          for your profile domain and copy your <strong>Measurement ID</strong>{' '}
                          (formatted as <code>G-XXXXXXXXXX</code>).
                        </li>
                        <li>
                          Toggle <strong>Enable GA4 Add-On</strong> in Circle Studio and paste your{' '}
                          <code>G-XXXXXXXXXX</code> ID.
                        </li>
                        <li>
                          Configure the built-in privacy & telemetry options:
                          <ul className="list-disc list-inside pl-5 mt-1 space-y-1">
                            <li>
                              <strong>Respect Browser Do-Not-Track (DNT):</strong> Skips loading{' '}
                              <code>gtag.js</code> when a visitor's browser sends{' '}
                              <code>navigator.doNotTrack === "1"</code>.
                            </li>
                            <li>
                              <strong>Anonymize Visitor IPs:</strong> Passes{' '}
                              <code>anonymize_ip: true</code> to GA4 config.
                            </li>
                            <li>
                              <strong>Track Outbound Webring Navigation Clicks:</strong> Automatically
                              fires custom <code>webring_interact</code> events whenever visitors
                              click Prev, Next, Random, or Directory links on your webring bar.
                            </li>
                          </ul>
                        </li>
                        <li>
                          Click <strong>Save Analytics Add-On Settings</strong> (or{' '}
                          <strong>Delete Stored Analytics Info</strong> to wipe and disable it).
                        </li>
                      </ol>
                    </div>

                    {/* Add-On 2: Google AdSense */}
                    <div className="space-y-2 pt-3 border-t border-slate-800/80">
                      <h4 className="font-bold text-sm text-amber-300">
                        2. Google AdSense / Ads Monetization Add-On & Automatic <code>/ads.txt</code>
                      </h4>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        Located in <strong>Publish & SFTP → Google AdSense / Ads Monetization Add-On</strong>.
                        Designed so static profile owners can generate ad revenue to offset hosting or
                        custom domain costs:
                      </p>
                      <ol className="text-xs text-slate-400 list-decimal list-inside space-y-1.5 pl-1">
                        <li>
                          Sign up at Google AdSense, add your profile domain, and copy your{' '}
                          <strong>Publisher ID</strong> (formatted as{' '}
                          <code>ca-pub-1234567890123456</code> or <code>pub-1234567890123456</code>;
                          Circle Studio automatically normalizes both formats).
                        </li>
                        <li>
                          Keep <strong>Generate <code>/ads.txt</code> in Site Root</strong> enabled.
                          Whenever you export or upload via SFTP/FTP, Circle Studio writes a
                          standards-compliant IAB Authorized Digital Sellers file at{' '}
                          <code>https://example.com/ads.txt</code> containing:
                          <pre className="mt-1.5 p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px] font-mono text-amber-300">
{`google.com, pub-XXXXXXXXXXXXXXXX, DIRECT, f08c47fec0942fa0`}
                          </pre>
                        </li>
                        <li>
                          Choose between <strong>AdSense Auto Ads</strong> (Google automatically places
                          responsive ads) and/or <strong>Manual Ad Unit Slots</strong> by entering your
                          10-digit numeric Slot IDs for:
                          <ul className="list-disc list-inside pl-5 mt-1 space-y-0.5">
                            <li>
                              <strong>Header Banner Slot ID:</strong> Renders above your main profile
                              tabs.
                            </li>
                            <li>
                              <strong>In-Feed Native Slot ID:</strong> Renders inside your Wall &
                              Activity stream.
                            </li>
                            <li>
                              <strong>Footer Banner Slot ID:</strong> Renders at the bottom of your
                              profile page.
                            </li>
                          </ul>
                        </li>
                        <li>
                          Click <strong>Save AdSense Add-On Settings</strong> and preview the slot
                          placements directly in the <strong>Site Design</strong> tab!
                        </li>
                      </ol>
                    </div>

                    {/* Add-On 3: Profile Conversation Threads & Guestbook */}
                    <div className="space-y-2 pt-3 border-t border-slate-800/80">
                      <h4 className="font-bold text-sm text-emerald-300">
                        3. Profile Conversation Threads (Static Peer Threads, Webring Hub, Giscus / Utterances) &amp; Dynamic CSP
                      </h4>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        Enable <strong>Publish Peer Comment Threads on Your Profile</strong> in{' '}
                        <strong>Privacy Settings</strong> to bake multi-level nested replies from
                        crawled friends directly under your posts (with per-comment{' '}
                        <strong>↩ Reply</strong> links). For real-time replies from non-friend
                        community members without republishing, choose{' '}
                        <strong>Webring Hub (Live Conversations &amp; Replies)</strong> in{' '}
                        <strong>Publish → Live Comment Threads</strong> and enter your public
                        Webring Hub URL — or choose <strong>Giscus</strong> /{' '}
                        <strong>Utterances</strong> for GitHub-hosted threads and a Guestbook.
                      </p>
                      <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-400">
                        <strong className="text-slate-200">
                          🔒 Conditional Content-Security-Policy (CSP):
                        </strong>{' '}
                        Circle Studio's static site generator enforces a strict{' '}
                        <code>&lt;meta http-equiv="Content-Security-Policy"&gt;</code> header. It
                        automatically whitelists Google Analytics (<code>googletagmanager.com</code>)
                        or Google AdSense (<code>pagead2.googlesyndication.com</code>,{' '}
                        <code>googleads.g.doubleclick.net</code>) domains <strong>only</strong> on
                        personas where you explicitly enable those add-ons.
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* SECTION 5: AI AGENT & MODEL CONTEXT PROTOCOL (MCP) AUTOMATION GUIDE */}
              {helpSection === 'mcp-agents' && (
                <div className="space-y-6">
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5">
                    <div className="border-b border-slate-800 pb-4">
                      <span className="text-xs font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300">
                        {mcpInfo?.tools.length ?? 38} MCP Tools •{' '}
                        {mcpInfo?.resources.length ?? 5} Resources •{' '}
                        {mcpInfo?.prompts.length ?? 3} Guided Prompts
                      </span>
                      <h3 className="text-xl font-bold mt-2">
                        Automating Circle Studio with an AI Agent (MCP Guide)
                      </h3>
                      <p className="text-xs text-slate-400 mt-1">
                        Circle Studio includes a full Model Context Protocol (MCP) JSON-RPC 2.0
                        server so local AI agents (Google Antigravity, Claude Desktop, Cursor,
                        Windsurf, or custom scripts) can manage your personas, publish posts, crawl
                        friends, configure add-ons, and deploy your sites on your behalf. Use{' '}
                        <strong>Workspaces</strong> to scope MCP tokens to specific personas,{' '}
                        <strong>Draft Steering</strong> to annotate agent drafts and save persistent
                        steering rules, and <strong>Trust Boundary Badges</strong> to verify
                        cryptographic provenance across your feeds.
                      </p>
                    </div>

                    {/* Dual Transports */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300">
                          Transport Option 1 • Headless STDIO
                        </span>
                        <h4 className="font-bold text-sm">Standalone CLI Server</h4>
                        <p className="text-xs text-slate-400 leading-relaxed">
                          Spawns <code>dist-electron/electron/mcp/cli.js --data-dir &lt;path&gt;</code>{' '}
                          over standard input/output. Ideal for Claude Desktop, Cursor, or scheduled
                          background tasks—works even when the Circle Studio desktop window is closed.
                        </p>
                        <p className="text-xs text-amber-300/90 leading-relaxed">
                          It can read, post and sync, but it <strong>can't publish</strong>: your
                          signing key is locked in the OS keychain, which only the running Studio app
                          can open. Use Transport Option 2 for publishing.
                        </p>
                      </div>

                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                          Transport Option 2 • Live Loopback HTTP / SSE
                        </span>
                        <h4 className="font-bold text-sm">Live Studio Window Sync</h4>
                        <p className="text-xs text-slate-400 leading-relaxed">
                          While Circle Studio is open, it listens on{' '}
                          <code>{mcpInfo?.status.endpointUrl || 'http://127.0.0.1:<port>/mcp'}</code>{' '}
                          (SSE: <code>/mcp/sse</code>). The port stays the same across restarts. Any
                          tool call executed by your AI agent updates the Studio UI and Live Activity
                          Log in real time, and this transport can publish.
                        </p>
                        <p className="text-xs text-slate-400 leading-relaxed">
                          Every route on the loopback MCP server (<code>/mcp</code>,{' '}
                          <code>/mcp/message</code>, <code>/mcp/sse</code>, and{' '}
                          <code>/mcp/health</code>) requires your <strong>access token</strong> in an{' '}
                          <code>Authorization: Bearer</code> header, whether or not an{' '}
                          <code>Origin</code> header is sent. A token in the URL isn&apos;t accepted. Web
                          pages are always refused.
                        </p>
                      </div>
                    </div>

                    {/* Electron / browser-based client setup */}
                    <div className="p-4 rounded-xl bg-emerald-950/20 border border-emerald-500/30 space-y-2">
                      <h4 className="font-bold text-sm text-emerald-300">
                        Connecting a client to the live app (HTTP)
                      </h4>
                      <ol className="text-xs text-slate-300 list-decimal list-inside space-y-1">
                        <li>Open Circle Studio (it must be running).</li>
                        <li>
                          In the <strong>AI Agent (MCP)</strong> tab, click <strong>Copy Claude Code
                          command</strong> or <strong>Copy config</strong>. Both carry your token as an{' '}
                          <code>Authorization: Bearer</code> header.
                        </li>
                        <li>
                          For any other client: add a Streamable HTTP server at the <code>/mcp</code>{' '}
                          address above, with that header on every request.
                        </li>
                      </ol>
                      <p className="text-xs text-slate-400 leading-relaxed">
                        Treat the token like a password: anything that has it can use Studio as an agent.
                        It&apos;s kept in <code>mcp-http.json</code> in Studio&apos;s data folder, inside your
                        user profile. To issue a new one, quit Studio, delete that file, and reopen it.
                      </p>
                    </div>

                    {/* Agent Safety Controls */}
                    <div className="p-4 rounded-xl bg-amber-950/20 border border-amber-500/30 space-y-2">
                      <h4 className="font-bold text-sm text-amber-300">
                        Agent Safety Controls (Read-Only Default &amp; Human Confirmation)
                      </h4>
                      <ul className="text-xs text-slate-300 list-disc list-inside space-y-1">
                        <li>
                          <strong>Read-only by default, and remembered:</strong> agents can read but not
                          change anything, and Studio makes no network requests for them, until you allow
                          writes. The setting survives restarts.
                        </li>
                        <li>
                          <strong>Private data hidden:</strong> until you turn on{' '}
                          <strong>Allow agents to read private data</strong>, agents see only public
                          friends, no saved posts, and no publishing settings or add-on ids. Results say
                          what was left out.
                        </li>
                        <li>
                          <strong>Approval for outward actions:</strong> publishing, deleting, keys, the
                          proxy, profile and site address changes, add-ons, GitHub sign-in, hubs, personas
                          and turning on scheduled or automatic publishing pop up an approval showing what
                          the agent wants, for which persona. Deny is the default; Enter never approves.
                          Requests expire after 30 minutes.
                        </li>
                        <li>
                          <strong>Each call in its own persona:</strong> switching persona in Studio during
                          a call doesn&apos;t redirect it.
                        </li>
                        <li>
                          <strong>Untrusted feed isolation:</strong>{' '}
                          <code>webring_get_neighborhood_feed</code> excludes unverified peer
                          entries by default and labels peer-authored text as untrusted data.
                        </li>
                        <li>
                          <strong>Agent changes held:</strong> anything an agent changes that would appear
                          on your site waits for your review. Auto-publish, scheduled publishes and the
                          agent&apos;s own publish skip it, even after a restart. Release it from the{' '}
                          <strong>Agent changes waiting for your review</strong> panel, or publish manually
                          (Studio asks first).
                        </li>
                      </ul>
                    </div>

                    {/* Available Tool Categories */}
                    <div className="space-y-2 pt-2 border-t border-slate-800/80">
                      <h4 className="font-bold text-sm text-indigo-300">
                        What Can Your AI Agent Control via MCP?
                      </h4>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs text-slate-300">
                        <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                          <strong className="text-white block mb-1">
                            🎭 Personas & Identity (7 tools)
                          </strong>
                          <code>webring_list_personas</code>,{' '}
                          <code>webring_create_persona</code>,{' '}
                          <code>webring_switch_persona</code>,{' '}
                          <code>webring_get_profile</code>,{' '}
                          <code>webring_update_profile</code>,{' '}
                          <code>webring_set_profile_image</code>,{' '}
                          <code>webring_rotate_keys</code>
                        </div>
                        <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                          <strong className="text-white block mb-1">
                            💬 Wall Posts, Replies & Albums (10 tools)
                          </strong>
                          <code>webring_list_items</code>,{' '}
                          <code>webring_create_post</code>,{' '}
                          <code>webring_update_item</code>,{' '}
                          <code>webring_interact_with_url</code>,{' '}
                          <code>webring_delete_item</code>,{' '}
                          <code>webring_list_albums</code>,{' '}
                          <code>webring_create_album</code>,{' '}
                          <code>webring_add_photo</code>,{' '}
                          <code>webring_delete_album</code>,{' '}
                          <code>webring_delete_photo</code>
                        </div>
                        <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                          <strong className="text-white block mb-1">
                            🕸️ Friends, Moderation & Neighborhood Feed (12 tools)
                          </strong>
                          <code>webring_list_friends</code>,{' '}
                          <code>webring_add_friend</code>,{' '}
                          <code>webring_update_friend</code>,{' '}
                          <code>webring_set_friend_visibility</code>,{' '}
                          <code>webring_set_moderation</code>,{' '}
                          <code>webring_delete_friend</code>,{' '}
                          <code>webring_trust_friend_key</code>,{' '}
                          <code>webring_crawl_friend</code>,{' '}
                          <code>webring_crawl_all_friends</code>,{' '}
                          <code>webring_get_neighborhood_feed</code>,{' '}
                          <code>webring_get_endorsements</code>,{' '}
                          <code>webring_set_feed_retention</code>
                        </div>
                        <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                          <strong className="text-white block mb-1">
                            ☆ Saved Posts & Friend Notices (7 tools)
                          </strong>
                          <code>webring_save_post</code>,{' '}
                          <code>webring_unsave_post</code>,{' '}
                          <code>webring_list_saved</code>,{' '}
                          <code>webring_create_friend_notice</code>,{' '}
                          <code>webring_list_friend_notices</code>,{' '}
                          <code>webring_review_friend_notice</code>,{' '}
                          <code>webring_dismiss_friend_notice</code>
                        </div>
                        <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                          <strong className="text-white block mb-1">
                            💍 Webrings (7 tools)
                          </strong>
                          <code>webring_list_rings</code>,{' '}
                          <code>webring_join_ring</code>,{' '}
                          <code>webring_leave_ring</code>,{' '}
                          <code>webring_sync_rings</code>,{' '}
                          <code>webring_create_hosted_ring</code>,{' '}
                          <code>webring_review_ring_request</code>,{' '}
                          <code>webring_set_ring_member</code>
                        </div>
                        <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                          <strong className="text-white block mb-1">
                            📖 Webring Hubs (4 tools)
                          </strong>
                          <code>webring_hubs</code>,{' '}
                          <code>webring_search_hub</code>,{' '}
                          <code>webring_set_hub_listing</code>,{' '}
                          <code>webring_check_key_with_hubs</code>
                        </div>
                        <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                          <strong className="text-white block mb-1">
                            🚀 Publishing, Schedules, Network & Add-Ons (9 tools)
                          </strong>
                          <code>webring_export_static_site</code>,{' '}
                          <code>webring_start_preview_server</code>,{' '}
                          <code>webring_get_schedule</code>,{' '}
                          <code>webring_set_schedule</code>,{' '}
                          <code>webring_run_scheduled_job</code>,{' '}
                          <code>webring_set_proxy</code>,{' '}
                          <code>webring_get_addons</code>,{' '}
                          <code>webring_configure_analytics_addon</code>,{' '}
                          <code>webring_configure_ads_addon</code>
                        </div>
                      </div>
                    </div>

                    <div className="p-4 rounded-xl bg-emerald-500/5 border border-emerald-500/30 space-y-2 text-xs text-slate-300">
                      <strong className="text-white block">🧭 Guided Setup for New Users (6 tools + a prompt)</strong>
                      <p className="leading-relaxed">
                        An agent can walk someone through getting their site online, step by step. Ask
                        your MCP client to run the <code>guided-setup</code> prompt, or say "help me set up
                        Circle Studio". The agent signs you in to GitHub (you enter a short code on
                        github.com; the token stays in your keychain and is never shown to the agent),
                        creates your <code>&lt;username&gt;.github.io</code> site, publishes it and checks
                        that it's live. It follows the same steps as the in-app setup wizard, so you can
                        switch between them.
                      </p>
                      <p>
                        <code>webring_get_setup_status</code>, <code>webring_github_login_start</code>,{' '}
                        <code>webring_github_login_poll</code>, <code>webring_setup_github_site</code>,{' '}
                        <code>webring_publish</code>, <code>webring_check_live_site</code>
                      </p>
                      <p className="text-slate-400">
                        Sign-in, site creation and publishing need the live connection to the running app
                        (SSE/HTTP), not the standalone stdio server.
                      </p>
                    </div>

                    <div className="flex items-center justify-between pt-2">
                      <p className="text-xs text-slate-400">
                        Ready to copy your one-click MCP configuration or test tools interactively?
                      </p>
                      <button
                        type="button"
                        onClick={() => setActiveTab('mcp')}
                        className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition"
                      >
                        Open AI Agent (MCP) Hub →
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* SECTION 7: FRIENDS & YOUR CIRCLE */}
              {helpSection === 'webrings' && (
                <div className="space-y-6">
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5">
                    <div className="border-b border-slate-800 pb-4">
                      <h3 className="text-xl font-bold">Following, Friends &amp; Your Circle</h3>
                      <p className="text-xs text-slate-400 mt-1">
                        Circle Studio organizes your connections into three clear tiers:{' '}
                        <strong>Following</strong> (public sites you read), <strong>Friends</strong> (people
                        you&apos;ve completed a two-way handshake with), and <strong>Your Circle</strong> (the
                        closest Friends you promote to your inner circle).
                      </p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                        <h4 className="font-bold text-sm text-indigo-300">Following &amp; Direct Sync</h4>
                        <ol className="list-decimal list-inside space-y-1 text-slate-300">
                          <li>Open <strong>People</strong> and paste a person&apos;s site URL to follow them.</li>
                          <li>
                            Circle Studio fetches their <code>did.json</code> and signed{' '}
                            <code>manifest.json</code>, pinning their Ed25519 public key locally.
                          </li>
                          <li>
                            Click <strong>Sync All</strong> (or let Auto-Sync run) to pull their latest
                            public posts and albums directly into your local Neighborhood Feed.
                          </li>
                        </ol>
                        <p className="text-slate-400">
                          Everything is peer-to-peer over static files—no central server sits between you.
                          You can mark anyone as <strong>Visible</strong>, <strong>Muted</strong>, or{' '}
                          <strong>Blocked</strong> at any time.
                        </p>
                      </div>

                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                        <h4 className="font-bold text-sm text-emerald-300">Friends &amp; Your Circle</h4>
                        <ul className="list-disc list-inside space-y-1 text-slate-300">
                          <li>
                            <strong>Friends:</strong> complete a signed two-way <strong>Friend Handshake</strong>{' '}
                            so both sides exchange encryption keys and unlock <strong>Friends-Only 🔒</strong>{' '}
                            end-to-end encrypted posts.
                          </li>
                          <li>
                            <strong>Your Circle:</strong> once someone is a <strong>Friend</strong>, you can
                            promote them to <strong>★ In Circle</strong> so your closest people are always one
                            click away in your feed.
                          </li>
                          <li>
                            <strong>Encrypted Friends-Only Feed:</strong> posts marked{' '}
                            <em>Friends Only</em> are encrypted on your computer for your Friends&apos; keys
                            before export and are never cross-posted publicly.
                          </li>
                        </ul>
                      </div>

                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                        <h4 className="font-bold text-sm text-amber-300">Letting people know you added them</h4>
                        <ul className="list-disc list-inside space-y-1 text-slate-300">
                          <li>
                            Adding a friend sends nothing automatically. To tell them, click{' '}
                            <strong>Let them know</strong> on their card: Studio copies a private link
                            signed with your key that you can send any way you like.
                          </li>
                          <li>
                            When they open the link, their Studio verifies it against your published site
                            and shows you under <strong>Added you</strong> with <strong>Add back</strong>.
                          </li>
                          <li>
                            Private friends are never published, and &ldquo;Added you&rdquo; notices stay
                            strictly local.
                          </li>
                        </ul>
                      </div>

                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                        <h4 className="font-bold text-sm text-cyan-300">Hub Webrings (Optional)</h4>
                        <p className="text-slate-300">
                          Classic <strong>← Prev / Random / Next →</strong> webrings are now an optional
                          feature of <strong>Webring Hubs</strong>. When you connect a persona to a
                          Webring Hub and opt in, the Hub connects public-facing members together without
                          requiring manual ring-file maintenance in Circle Studio.
                        </p>
                        <button
                          type="button"
                          onClick={() => setHelpSection('hubs')}
                          className="text-cyan-300 hover:text-cyan-200 font-semibold underline"
                        >
                          Read 8. Webring Hubs →
                        </button>
                      </div>
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => setActiveTab('friends')}
                        className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
                      >
                        Open Friends &amp; Circle →
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* SECTION 8: WEBRING HUBS */}
              {helpSection === 'hubs' && (
                <div className="space-y-6">
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5">
                    <div className="border-b border-slate-800 pb-4">
                      <h3 className="text-xl font-bold">Webring Hubs: Finding People &amp; Being Found</h3>
                      <p className="text-xs text-slate-400 mt-1">
                        A <strong>Webring Hub</strong> is an optional website that lists Webring sites so
                        people can find each other, and can offer more through <em>extensions</em>.
                        Anyone can run one. Studio works fine without them, and your site never depends on
                        one: a hub only ever reads the same signed files everyone else can.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                        <h4 className="font-bold text-sm text-indigo-300">Finding people</h4>
                        <ol className="list-decimal list-inside space-y-1 text-slate-300">
                          <li>
                            In <strong>Publish &amp; SFTP → Webring Hubs</strong>, add a hub by its
                            address. Adding a hub doesn't list you.
                          </li>
                          <li>
                            In <strong>Friends &amp; Webrings</strong>, search the hub by name, interest
                            or place.
                          </li>
                          <li>
                            Click <strong>Use in Add Friend</strong>. Studio then reads and checks that
                            person's own site, exactly as if you'd typed the address.
                          </li>
                        </ol>
                        <p className="text-slate-400">
                          Search results are only hints. They're never saved or published, and sites you
                          blocked are left out.
                        </p>
                      </div>

                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                        <h4 className="font-bold text-sm text-emerald-300">Listing your site</h4>
                        <ul className="list-disc list-inside space-y-1 text-slate-300">
                          <li>
                            Publish first, then turn on <strong>List my site</strong> for a hub. The hub
                            reads and checks your signed files itself.
                          </li>
                          <li>
                            After each publish (from the app, a schedule or an MCP agent), Studio waits
                            until your live site shows the new version, then asks the hub to re-read it.
                          </li>
                          <li>
                            If your host hasn't updated yet, Studio tries again after 2, 6 and 15 minutes
                            and at every <strong>Sync All</strong>, and gives up after 24 hours.
                          </li>
                          <li>
                            Turning <strong>List my site</strong> off sends a removal request signed with
                            your site's key, so nobody else can unlist you.
                          </li>
                          <li>
                            If a hub's operator removed or blocked your listing, Studio respects that and
                            doesn't list you again.
                          </li>
                        </ul>
                      </div>

                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                        <h4 className="font-bold text-sm text-amber-300">Your key and the hub</h4>
                        <ul className="list-disc list-inside space-y-1 text-slate-300">
                          <li>
                            A hub pins your site's signing key the first time it lists you, the same way
                            Studio pins your friends' keys.
                          </li>
                          <li>
                            <strong>Rotate Signing Key…</strong> keeps your listing: the hub follows the
                            rotation certificate signed by your old key.
                          </li>
                          <li>
                            A key that changes without a certificate is refused until the hub's operator
                            accepts it. Someone who takes over your domain doesn't take over your listing.
                          </li>
                        </ul>
                      </div>

                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                        <h4 className="font-bold text-sm text-cyan-300">Extensions &amp; Key witness</h4>
                        <ul className="list-disc list-inside space-y-1 text-slate-300">
                          <li>
                            Hubs can offer extra features, shown as badges next to each hub. Studio
                            refreshes each hub's list once a day.
                          </li>
                          <li>
                            With <strong>Key witness</strong>, <strong>Check with Webring Hubs</strong> on
                            a friend's card compares the key Studio pinned for them with the keys the hub
                            has seen.
                          </li>
                          <li>
                            It's most useful when Studio warns that a friend's key changed. It's one more
                            opinion, not proof: nothing is saved and your pinned key isn't changed.
                          </li>
                        </ul>
                      </div>

                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2 md:col-span-2">
                        <h4 className="font-bold text-sm text-purple-300">Privacy &amp; running your own hub</h4>
                        <ul className="list-disc list-inside space-y-1 text-slate-300">
                          <li>
                            Your hub list is kept per persona, goes through that persona's proxy, and is
                            never published.
                          </li>
                          <li>
                            A listing shows only what your signed profile already publishes: name, handle,
                            tagline, bio, location, interests, links and profile images.
                          </li>
                          <li>
                            To run your own, use <code>webring-hub-php</code>: a PHP and MySQL server for
                            ordinary shared hosting. Its operator page at <code>/admin</code> reviews,
                            blocks and re-checks listings, and accepts a changed key once the owner
                            confirms it.
                          </li>
                          <li>
                            Agents can do all of this through the MCP tools <code>webring_hubs</code>,{' '}
                            <code>webring_search_hub</code>, <code>webring_set_hub_listing</code> and{' '}
                            <code>webring_check_key_with_hubs</code>.
                          </li>
                        </ul>
                      </div>
                    </div>

                    <div className="flex flex-wrap justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveTab('publish')}
                        className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold"
                      >
                        Add a Webring Hub →
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab('friends')}
                        className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
                      >
                        Open Friends &amp; Webrings →
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* SECTION 9: SECURE STORAGE & PROXY */}
              {helpSection === 'safety-controls' && <SafetyControlsHelp />}

              {/* SECTION 11: COMMUNITY RELAY HOSTING */}
              {helpSection === 'community-relay' && (
                <div className="space-y-6">
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                        Zero-Trust Static Hosting
                      </span>
                      <h3 className="text-xl font-bold mt-2">
                        Community Relay Hosting (No GitHub or SFTP Required)
                      </h3>
                      <p className="text-xs text-slate-400 mt-1">
                        Publish your signed static site directly to a friend's or community's{' '}
                        <code>webring-hub-php</code> server at{' '}
                        <code>https://hub.example.com/&lt;your-handle&gt;</code>.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                        <h4 className="font-bold text-sm text-emerald-400">What it allows</h4>
                        <ul className="text-xs text-slate-300 list-disc list-inside space-y-1">
                          <li>Go live in minutes from the <strong>Setup Wizard</strong> or <strong>Publish &amp; SFTP → Deploy Site → Community Relay</strong>.</li>
                          <li>Claim a clean <code>/&lt;handle&gt;</code> address (with an optional Hub invite code) authenticated strictly by your Ed25519 key.</li>
                          <li>Incremental SHA-256 delta uploads — only changed files are uploaded on subsequent publishes.</li>
                          <li>Leave anytime: export your site and move to GitHub Pages or SFTP with zero lock-in.</li>
                        </ul>
                      </div>
                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                        <h4 className="font-bold text-sm text-amber-300">What it prevents</h4>
                        <ul className="text-xs text-slate-300 list-disc list-inside space-y-1">
                          <li><strong>No server-side forgery:</strong> The Relay never sees your private key; every JSON document and manifest is signed locally before upload.</li>
                          <li><strong>No dynamic server execution:</strong> Relays refuse PHP, CGI, and hidden dotfiles (except <code>.well-known/did.json</code>).</li>
                          <li><strong>No silent tampering:</strong> Peers verify your pinned Ed25519 signature on every sync.</li>
                        </ul>
                      </div>
                    </div>
                    <button
                      onClick={() => setActiveTab('publish')}
                      className="px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-700 text-white text-xs font-semibold"
                    >
                      Open Publish &amp; SFTP →
                    </button>
                  </div>
                </div>
              )}

              {/* SECTION 12: RECOVERY VAULTS, SEED PHRASES & SOCIAL RECOVERY */}
              {helpSection === 'identity-recovery' && (
                <div className="space-y-6">
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300">
                        Sovereign Identity Resilience
                      </span>
                      <h3 className="text-xl font-bold mt-2">
                        Portable Vaults, Ed25519 Seed Phrases &amp; M-of-N Social Recovery
                      </h3>
                      <p className="text-xs text-slate-400 mt-1">
                        Back up, migrate, and recover your cryptographic identity without ever
                        relying on an email reset or central cloud account.
                      </p>
                    </div>
                    <div className="space-y-3">
                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                        <h4 className="font-bold text-sm text-indigo-400">1. Portable Recovery Vault (.circlestudio-vault)</h4>
                        <p className="text-xs text-slate-300 leading-relaxed">
                          Exports your persona's SQLite database, Ed25519 signing key, and settings
                          encrypted with <strong>AES-256-GCM</strong> + <strong>scrypt</strong> key
                          derivation under a passphrase you choose. Import it on a new computer to
                          restore your entire persona intact.
                        </p>
                      </div>
                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                        <h4 className="font-bold text-sm text-emerald-400">2. 12 / 24-Word Ed25519 Seed Phrase</h4>
                        <p className="text-xs text-slate-300 leading-relaxed">
                          Deterministically derives your Ed25519 signing key from a paper-friendly
                          BIP-39-style mnemonic. Write it down offline so you can always prove
                          control of your <code>did:web</code> even if your computer is lost.
                        </p>
                      </div>
                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                        <h4 className="font-bold text-sm text-amber-300">3. M-of-N Social Recovery (Trusted Guardians)</h4>
                        <p className="text-xs text-slate-300 leading-relaxed">
                          Designate <em>N</em> trusted friends as Guardians and choose a threshold{' '}
                          <em>M</em> (e.g. 2-of-3). Your signed <code>SocialRecoveryPolicy</code> is
                          published in <code>did.json</code>. If you ever lose both your device and
                          seed phrase, collecting <em>M</em> signed Guardian co-signatures produces a
                          verifiable <code>SocialRecoveryCertificate</code> that peers and Webring
                          Hubs accept automatically — preventing both permanent lockout and any
                          single Guardian from hijacking your identity.
                        </p>
                      </div>
                    </div>
                    <button
                      onClick={() => setActiveTab('recovery')}
                      className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
                    >
                      Open Identity &amp; Recovery →
                    </button>
                  </div>
                </div>
              )}

              {/* SECTION 13: BLUESKY & ACTIVITYPUB / FEDIVERSE FEDERATION */}
              {helpSection === 'federation' && (
                <div className="space-y-6">
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-sky-500/20 text-sky-300">
                        Zero-Trust Outbound Bridges
                      </span>
                      <h3 className="text-xl font-bold mt-2">
                        Bluesky (AT Protocol) &amp; ActivityPub / Fediverse Federation
                      </h3>
                      <p className="text-xs text-slate-400 mt-1">
                        Keep your static Webring site as the canonical source of truth while
                        cross-posting to Bluesky and Mastodon / Fediverse followers and pulling
                        replies back into Studio.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                        <h4 className="font-bold text-sm text-sky-400">Bluesky (AT Protocol)</h4>
                        <p className="text-xs text-slate-300 leading-relaxed">
                          Connect with your Bluesky handle and an App Password (stored in your OS
                          keychain). Cross-post directly from Studio, pull likes/reposts/replies into
                          the Federation tab, and reply back without leaving Studio.
                        </p>
                      </div>
                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                        <h4 className="font-bold text-sm text-purple-400">ActivityPub / Fediverse + Passive Mailbox</h4>
                        <p className="text-xs text-slate-300 leading-relaxed">
                          Studio generates an RSA-2048 HTTP-Signature keypair locally and publishes{' '}
                          <code>api/actor.json</code> and <code>api/webfinger.json</code>. Connect a
                          Hub's passive <code>ap-mailbox</code> extension to queue inbound follows
                          and replies while your computer is offline — the Hub never holds your
                          private keys. Disconnecting automatically releases your mailbox handle.
                        </p>
                      </div>
                    </div>
                    <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                      <h4 className="font-bold text-sm text-rose-300">Federated Post Deletion</h4>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        When you delete a cross-posted item in <strong>Posts, Likes &amp; Shares</strong>,
                        Studio asks whether to also remove it remotely — sending{' '}
                        <code>com.atproto.repo.deleteRecord</code> to Bluesky and a signed{' '}
                        <code>Delete(Tombstone)</code> activity to your ActivityPub followers.
                      </p>
                    </div>
                    <button
                      onClick={() => setActiveTab('federation')}
                      className="px-3.5 py-2 rounded-xl bg-sky-700 hover:bg-sky-600 text-white text-xs font-semibold"
                    >
                      Open Federation Settings →
                    </button>
                  </div>
                </div>
              )}

              {helpSection === 'security-storage' && (
                <div className="space-y-6">
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5">
                    <h3 className="text-xl font-bold">Secure Storage &amp; Proxy</h3>
                    <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                      <h4 className="font-bold text-sm text-violet-400">Where Studio keeps your passwords and tokens</h4>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        Your signing key, SFTP/FTP password, GitHub token and a proxy login are encrypted with your
                        operating system's secure storage: the Keychain on macOS, Windows' data protection, or the
                        Secret Service (GNOME Keyring or KWallet) on Linux. Only you, signed in to this device, can
                        unlock them.
                      </p>
                    </div>
                    <div className="p-4 rounded-xl bg-slate-950 border border-amber-500/30 space-y-1.5">
                      <h4 className="font-bold text-sm text-amber-300">"Secure storage unavailable"</h4>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        Some Linux desktops have no Secret Service running, and some remote or sandboxed sessions
                        can't reach it. Then Studio can't encrypt anything. It shows a yellow notice, and before it
                        saves a new password or token it asks whether to store it <strong>unencrypted</strong>.
                        Anyone with access to your user account's files could read it. If you'd rather not, cancel:
                        nothing is saved. On Linux, installing and starting GNOME Keyring or KWallet usually fixes it.
                      </p>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        The command-line MCP never stores a secret unencrypted. Enter passwords and tokens in the app.
                      </p>
                    </div>
                    <div className="p-4 rounded-xl bg-slate-950 border border-rose-500/30 space-y-1.5">
                      <h4 className="font-bold text-sm text-rose-300">"Network activity paused"</h4>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        If you set a proxy (for example Tor) and Studio can't unlock it on this device, it doesn't
                        fall back to connecting directly, which would reveal your IP address to your friends' hosts.
                        Sync, hub requests and saving images all stop, and a red notice says so. Re-enter the proxy in{' '}
                        <strong>Publish &amp; SFTP → Proxy</strong>, or turn the proxy off there, to continue.
                        Publishing to your own host isn't routed through the proxy and isn't affected.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* SECTION 6: SECURITY, PRIVACY & TROUBLESHOOTING FAQ */}
              {helpSection === 'privacy-faq' && (
                <div className="space-y-6">
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5">
                    <h3 className="text-xl font-bold">
                      Security Hardening, Social Graph Privacy & Troubleshooting FAQ
                    </h3>

                    <div className="space-y-4">
                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                        <h4 className="font-bold text-sm text-emerald-400">
                          Q: Can strangers or bots scrape my JSON files to map my friend network?
                        </h4>
                        <p className="text-xs text-slate-300 leading-relaxed">
                          <strong>Not unless you explicitly choose to publish them.</strong> By
                          default, Circle Studio enables the{' '}
                          <strong>Social Graph Privacy & Anti-Scraping Shield</strong>:
                        </p>
                        <ul className="text-xs text-slate-400 list-disc list-inside space-y-1 pl-2">
                          <li>
                            Every friend you add defaults to{' '}
                            <strong>🔒 Private (Local Crawler Only)</strong>. They are stored only in
                            your local SQLite database so your desktop Studio can pull their updates
                            into your <em>Neighborhood Feed</em>.
                          </li>
                          <li>
                            Your exported <code>/api/connections.json</code> contains{' '}
                            <code>friends: []</code> unless you mark specific friends as{' '}
                            <strong>🌐 Public</strong>.
                          </li>
                          <li>
                            Even for friends you mark <strong>Public</strong>, real-world XFN
                            relationship tags (<code>met</code>, <code>kin</code>,{' '}
                            <code>colleague</code>) are stripped from the exported JSON by default.
                          </li>
                        </ul>
                      </div>

                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                        <h4 className="font-bold text-sm text-purple-400">
                          Q: If I manage multiple online personas in Circle Studio, can anyone link
                          them together?
                        </h4>
                        <p className="text-xs text-slate-300 leading-relaxed">
                          <strong>No.</strong> Circle Studio enforces{' '}
                          <strong>Strict Multi-Persona Compartmentalization</strong>: each persona has
                          its own isolated SQLite database file (<code>persona-&lt;id&gt;.sqlite</code>),
                          its own freshly generated Ed25519 cryptographic keypair and{' '}
                          <code>did:web</code> identity, its own isolated media store folder, and its
                          own export folder, SFTP credentials, and analytics/ad add-on settings. In
                          addition, the Persona Manager displays an automatic{' '}
                          <strong>OPSEC Correlation Warning</strong> if you accidentally assign two
                          personas to the same domain hostname.
                        </p>
                      </div>

                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                        <h4 className="font-bold text-sm text-cyan-400">
                          Q: What does a Webring Hub learn about me?
                        </h4>
                        <p className="text-xs text-slate-300 leading-relaxed">
                          <strong>Only what you choose to share, and only what your site already
                          publishes.</strong> Adding a hub doesn't list you; listing is a per-hub switch.
                          When you search, the hub sees the search words. Results are never saved. Your
                          hub list stays in that persona, goes through its proxy, and is never published.
                          A listed site can only be unlisted with a request signed by its own key. See{' '}
                          <button
                            type="button"
                            onClick={() => setHelpSection('hubs')}
                            className="text-indigo-300 underline hover:text-indigo-200"
                          >
                            8. Webring Hubs
                          </button>
                          .
                        </p>
                      </div>

                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                        <h4 className="font-bold text-sm text-indigo-400">
                          Q: How does Studio protect my published site from unverified peers or
                          prompt-injected AI agents?
                        </h4>
                        <ul className="text-xs text-slate-400 list-disc list-inside space-y-1 pl-2">
                          <li>
                            <strong>Verified-only publishing:</strong> Unverified friend profiles (or
                            friends with a key-change warning) never overwrite stored display fields
                            or reach <code>connections.json</code>, and unsigned or unverified ring
                            files are never published or allowed to alter ring membership.
                          </li>
                          <li>
                            <strong>MCP agent guardrails:</strong> Loopback MCP routes always require
                            your access token, external MCP connections default to Read-Only mode,
                            outward/destructive tools require human confirmation, feed reads exclude
                            unverified entries by default, and agent-made changes are held from
                            auto-publish until you review them.
                          </li>
                        </ul>
                      </div>

                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                        <h4 className="font-bold text-sm text-amber-400">
                          Q: How do Wall Replies, "Like", and "Add to Friend Ring" work on a static
                          site without a backend server?
                        </h4>
                        <p className="text-xs text-slate-300 leading-relaxed">
                          Circle Studio uses a <strong>Dual-Layer Social Architecture</strong>:
                        </p>
                        <ul className="text-xs text-slate-400 list-disc list-inside space-y-1 pl-2">
                          <li>
                            <strong>Layer 1 (Sovereign Ring Replies & Likes):</strong> Clicking{' '}
                            <strong>💬 Reply</strong> or <strong>♥ Like</strong> on a peer's static
                            site (or inside your Neighborhood Feed) creates a signed entry in your own{' '}
                            <code>/api/items.json</code> pointing to the friend's canonical item URI.
                            When your friend crawls the ring, their Studio verifies your Ed25519
                            signature and threads your reply directly under their post!
                          </li>
                          <li>
                            <strong>Layer 2 (Optional Public Guestbook):</strong> For casual web
                            visitors who don't use Circle Studio, you can enable the optional{' '}
                            <strong>Giscus / Utterances</strong> widget in the Publish tab.
                          </li>
                        </ul>
                      </div>

                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                        <h4 className="font-bold text-sm text-cyan-400">
                          Q: What security protections guard against malicious peer sites during
                          crawling?
                        </h4>
                        <p className="text-xs text-slate-300 leading-relaxed">
                          Circle Studio's <code>RingCrawler</code> and static site generator include:
                        </p>
                        <ul className="text-xs text-slate-400 list-disc list-inside space-y-1 pl-2">
                          <li>
                            <strong>Signature checks on every document:</strong> each crawled JSON file
                            must carry a valid Ed25519 signature from the key in the friend's{' '}
                            <code>did.json</code>. Unverified content shows without the ✓ Verified
                            badge.
                          </li>
                          <li>
                            <strong>Key pinning:</strong> the first key seen for a friend is pinned. If
                            it later changes, the friend gets a 🚨 Key Changed warning and nothing from
                            them verifies until you sort it out. The exception is a key change their
                            old key signed (a <em>rotation certificate</em>): Studio checks it and moves
                            to the new key without a warning. A forged certificate still raises the
                            warning.
                          </li>
                          <li>
                            <strong>No impersonating other friends:</strong> posts whose address points
                            outside the friend's own site are rejected, so one friend can't overwrite
                            another friend's posts.
                          </li>
                          <li>
                            <strong>Safe removals:</strong> posts a friend deleted are removed from your
                            feed only after a verified sync. A failed or tampered fetch never deletes
                            anything.
                          </li>
                          <li>
                            <strong>Fetch limits:</strong> endpoints on another domain are refused, and
                            each file is limited to 5 MB and 10 seconds.
                          </li>
                          <li>
                            <strong>Private network guard:</strong> Studio refuses to fetch anything
                            on your computer, home network or cloud metadata addresses (for example{' '}
                            <code>127.0.0.1</code>, <code>192.168.x.x</code>,{' '}
                            <code>169.254.169.254</code>), so a peer can't use your Studio to probe
                            devices behind your firewall. This is checked on every connection,
                            including redirects.
                          </li>
                          <li>
                            <strong>XSS & Script-Breakout Neutralization:</strong> Escapes embedded
                            JSON payloads in <code>index.html</code> and blocks{' '}
                            <code>javascript:</code> and <code>data:</code> links.
                            Incoming <code>webring://</code> deep links only pre-fill a form; nothing is
                            saved until you submit it.
                          </li>
                        </ul>
                      </div>

                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                        <h4 className="font-bold text-sm text-rose-400">
                          Q: What's the difference between Mute and Block?
                        </h4>
                        <ul className="text-xs text-slate-400 list-disc list-inside space-y-1 pl-2">
                          <li>
                            <strong>Mute</strong> hides a site's posts from your Neighborhood Feed.
                            It's a personal reading preference and doesn't change your published site.
                          </li>
                          <li>
                            <strong>Block</strong> also stops Studio from crawling that site and keeps
                            their likes and comments off your published site.
                          </li>
                          <li>
                            Either way, the site is told nothing. Undo both from the{' '}
                            <strong>Muted &amp; Blocked Sites</strong> list in the Feed tab.
                          </li>
                          <li>
                            Separately, endorsements whose signature can't be verified are never
                            published, whatever your settings.
                          </li>
                        </ul>
                      </div>

                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                        <h4 className="font-bold text-sm text-emerald-400">
                          Q: Where are my signing key and publishing passwords stored?
                        </h4>
                        <p className="text-xs text-slate-300 leading-relaxed">
                          Each persona's Ed25519 private key is stored{' '}
                          <strong>encrypted at rest</strong> using your operating system's keychain
                          (Keychain on macOS, DPAPI on Windows, libsecret on Linux). It's never
                          exported or uploaded. Only the running Studio app can unlock it, which is
                          why publishing needs Studio open. If the keychain entry is deleted, the key
                          can't be recovered: you'd need a new key, and friends would see a Key
                          Changed warning.
                        </p>
                        <p className="text-xs text-slate-300 leading-relaxed">
                          To change keys on purpose, use <strong>Rotate Signing Key…</strong> in{' '}
                          <strong>Profile & Identity</strong>. Your old key signs a rotation
                          certificate for the new one, published in <code>did.json</code> and{' '}
                          <code>manifest.json</code>, so after your next publish friends switch
                          over at their next sync with no warning. If a friend's key changes without
                          one, their card shows <strong>Key Changed Warning</strong> and{' '}
                          <strong>Review New Key…</strong>. The review shows the key you pinned and the
                          new one as fingerprints. Ask your friend to read you the first and last 8
                          characters of theirs (under <strong>Profile &amp; Identity</strong> →{' '}
                          <em>Your key fingerprint</em>) by phone or another channel you already use,
                          and trust it only if they match. If their site has shown more than one new
                          key, Studio says so: that can mean someone is impersonating them.
                        </p>
                        <p className="text-xs text-slate-300 leading-relaxed">
                          Your SFTP/FTP password and GitHub token are encrypted the same way. Studio
                          shows them as <code>••••••••</code> once saved and only unlocks them at the
                          moment it connects to publish, including for scheduled publishes. If the
                          keychain entry is lost, just enter them again.
                        </p>
                      </div>

                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                        <h4 className="font-bold text-sm text-violet-400">
                          Q: Can I sync through Tor or a proxy?
                        </h4>
                        <p className="text-xs text-slate-300 leading-relaxed">
                          Yes, per persona. On the Publish tab's <strong>Schedule</strong> card, turn on{' '}
                          <strong>Route this persona's outbound syncs via SOCKS5 / Tor / HTTP Proxy</strong>{' '}
                          and enter a <code>socks5://</code>, <code>socks5h://</code> or{' '}
                          <code>http://</code> address (for Tor, usually{' '}
                          <code>socks5h://127.0.0.1:9050</code>, which also keeps name lookups
                          inside Tor).
                        </p>
                        <ul className="text-xs text-slate-400 list-disc list-inside space-y-1 pl-2">
                          <li>
                            It covers syncing friends and rings, checking links people send you,
                            saving a friend's post, and the friends' images and ring pages Studio
                            shows while that persona is open.
                          </li>
                          <li>
                            Publishing (SFTP/FTP, GitHub) and links you open in your browser still
                            connect directly.
                          </li>
                          <li>
                            The setting stays in that persona only and is never exported. Other
                            personas keep their own setting.
                          </li>
                          <li>
                            <strong>Jitter</strong> on the Schedule card adds a random delay of up
                            to 30 minutes, so personas sharing a computer don't contact hosts at the
                            same moment and give away that they're linked.
                          </li>
                        </ul>
                      </div>

                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                        <h4 className="font-bold text-sm text-cyan-400">
                          Q: Can a website I visit control Studio through the MCP endpoint?
                        </h4>
                        <p className="text-xs text-slate-300 leading-relaxed">
                          <strong>No.</strong> The endpoint only listens on <code>127.0.0.1</code>,
                          and because web pages also run on your machine, it refuses browser-style
                          requests:
                        </p>
                        <ul className="text-xs text-slate-400 list-disc list-inside space-y-1 pl-2">
                          <li>
                            Requests with an <code>Origin</code> header (sent by web pages and app
                            windows) are refused unless they carry your access token.
                          </li>
                          <li>
                            The <code>Host</code> must be <code>127.0.0.1</code> or{' '}
                            <code>localhost</code>, which blocks DNS-rebinding tricks.
                          </li>
                          <li>
                            Commands must be sent as JSON, which pages can't do without permission.
                          </li>
                        </ul>
                      </div>

                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                        <h4 className="font-bold text-sm text-indigo-400">
                          Q: Why does a friend's site show an unverified DID signature when crawled?
                        </h4>
                        <p className="text-xs text-slate-300 leading-relaxed">
                          Ed25519 signature verification checks two things: (1) that{' '}
                          <code>/.well-known/did.json</code> is reachable at the friend's domain, and
                          (2) that the JSON file wasn't modified after signing. If a friend deployed
                          to GitHub Pages before adding <code>.nojekyll</code>, GitHub Pages might
                          return 404 for <code>/.well-known/did.json</code>. Re-exporting from Webring
                          Studio automatically includes <code>.nojekyll</code> to fix this.
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Credits, under every Help section */}
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center gap-4">
                <img src="./logo-mark.png" alt="" className="w-12 h-12 shrink-0" />
                <div className="flex-1 min-w-0">
                  <h3 className="text-sm font-bold text-white">Credits</h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Circle Studio · Envisioned &amp; Orchestrated by <strong className="text-slate-200">Corey Lines</strong> · Oct 2026
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => window.studioApi?.openExternal('https://github.com/lnsCorey/webring-studio')}
                  className="text-xs text-indigo-400 hover:underline font-medium text-left"
                >
                  github.com/lnsCorey/webring-studio →
                </button>
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Guided setup: GitHub sign-in, site creation, first publish and live check */}
      {approvalModalOpen && (mcpInfo?.pendingApprovals?.length || 0) > 0 && (
        <McpApprovalModal
          pending={mcpInfo?.pendingApprovals || []}
          focusId={approvalFocusId}
          onResolve={resolveApproval}
          onDenyAll={denyAllApprovals}
          onClose={() => {
            setApprovalModalOpen(false);
            setApprovalFocusId(null);
          }}
        />
      )}

      {pendingHubAuth && window.studioApi?.approveWebringHubAuth && (
        <HubAuthApprovalModal
          request={pendingHubAuth}
          personaName={bundle?.profile.displayName || 'Active Persona'}
          personaDid={bundle?.profile.siteUrl ? siteUrlToDidWeb(bundle.profile.siteUrl) : ''}
          onApprove={async (optIns) => {
            await window.studioApi?.approveWebringHubAuth?.(pendingHubAuth, optIns);
            setPendingHubAuth(null);
            notify(`Signed in to ${pendingHubAuth.hubUrl}. Return to your browser.`);
          }}
          onCancel={() => setPendingHubAuth(null)}
        />
      )}

      {hostKeyMismatch && (
        <HostKeyMismatchDialog
          mismatch={hostKeyMismatch}
          onCancel={() => setHostKeyMismatch(null)}
          onTrust={async () => {
            try {
              await window.studioApi?.trustSftpHostKey?.(hostKeyMismatch.presentedFingerprint);
            } catch (err) {
              notify(errorMessage(err));
              return;
            }
            setHostKeyMismatch(null);
            notify('Trusted the server\'s new key. Publishing…');
            await handlePublishRemote();
          }}
        />
      )}

      {confirmRequest && (
        <ConfirmDialog
          title={confirmRequest.title}
          message={confirmRequest.message}
          confirmLabel={confirmRequest.confirmLabel}
          tone={confirmRequest.tone}
          onAnswer={(confirmed) => {
            confirmRequest.resolve(confirmed);
            setConfirmRequest(null);
          }}
        />
      )}

      {consentRequest && (
        <PlaintextConsentDialog
          secretLabel={consentRequest.label}
          onAnswer={(allow) => {
            consentRequest.resolve(allow);
            setConsentRequest(null);
          }}
        />
      )}

      {(() => {
        const reviewing = keyChangeFriendId ? allFriends.find((f) => f.id === keyChangeFriendId) : undefined;
        return reviewing ? (
          <KeyChangeDialog
            friend={reviewing}
            witness={
              <KeyWitnessCheck api={webringHubApi} webringHubs={webringHubs} siteUrl={reviewing.siteUrl} emphasized />
            }
            onTrust={handleTrustFriendKey}
            onRecheck={handleRecheckFriendKey}
            onClose={() => setKeyChangeFriendId(null)}
          />
        ) : null;
      })()}

      {showSetupWizard && setupApi && bundle && (
        <SetupWizard
          key={activePersonaId}
          api={setupApi}
          suggestedRelays={webringHubs
            .filter((h) => h.extensions?.some((e) => e.id === 'relay'))
            .map((h) => ({ label: h.title || h.url, url: h.url }))}
          keyBackupStatus={keyBackupStatus}
          onOpenIdentityRecovery={() => setActiveTab('data')}
          profile={{
            displayName: bundle.profile.displayName,
            bio: bundle.profile.bio,
            siteUrl: bundle.profile.siteUrl,
          }}
          initialPublishSettings={{
            deployMethod: publishSettings.deployMethod,
            relayUrl: publishSettings.relayUrl,
            relayHandle: publishSettings.relayHandle,
            relayInviteCode: publishSettings.relayInviteCode,
            protocol: publishSettings.protocol,
            host: publishSettings.host,
            port: publishSettings.port,
            username: publishSettings.username,
            remotePath: publishSettings.remotePath,
          }}
          onSaveProfile={async (changes) => {
            await saveProfile(changes);
            await refreshStudioData();
          }}
          onSelectDeployMethod={async (method) => {
            const nextSettings: PublishSettingsState = { ...publishSettings, deployMethod: method };
            setPublishSettings(nextSettings);
            await saveProfile({ publishSettings: nextSettings });
            await refreshStudioData();
          }}
          onSaveRemoteHost={async (remote) => {
            const nextSettings: PublishSettingsState = {
              ...publishSettings,
              deployMethod: 'remote',
              protocol: remote.protocol,
              host: remote.host,
              port: remote.port,
              username: remote.username,
              ...(remote.password ? { password: remote.password } : {}),
              remotePath: remote.remotePath,
            };
            setPublishSettings(nextSettings);
            setSiteUrl(remote.siteUrl);
            await saveProfile({ siteUrl: remote.siteUrl, publishSettings: nextSettings });
            await refreshStudioData();
          }}
          onEnableSchedule={async (destination) => {
            await handleSetSchedule({
              sync: { enabled: true, preset: { kind: 'interval', minutes: 60 } },
              publish: {
                enabled: true,
                preset: { kind: 'daily', time: '09:00' },
                destination: destination || activeDeployMethod || 'relay',
                syncFirst: true,
              },
            });
          }}
          onChanged={() => void refreshStudioData()}
          onClose={() => {
            setShowSetupWizard(false);
            void refreshStudioData();
          }}
        />
      )}

      {/* Multi-Persona Compartmentalization Manager Modal */}
      <Modal
        open={showPersonaModal}
        onClose={() => setShowPersonaModal(false)}
        labelledBy="personas-modal-title"
        dialogClassName="bg-slate-900 border border-slate-700 rounded-2xl max-w-4xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden"
      >
            <div className="p-5 border-b border-slate-800 flex items-center justify-between bg-slate-950/60">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-600/20 border border-indigo-500/30 flex items-center justify-center text-indigo-400">
                  <Layers className="w-5 h-5" />
                </div>
                <div>
                  <h2 id="personas-modal-title" className="text-lg font-extrabold text-white">
                    Online Personas & Compartmentalized Identities
                  </h2>
                  <p className="text-xs text-slate-400">
                    Each persona has an isolated SQLite database, independent Ed25519 keypair, separate media store, and separate export / host settings.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowPersonaModal(false)}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-300"
              >
                Close ✕
              </button>
            </div>

            <div className="px-6 pt-3 pb-2 border-b border-slate-800 bg-slate-950/40 flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-lg bg-slate-950 border border-slate-800 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setPersonaModalTab('personas')}
                  className={`px-3 py-1 rounded-md font-semibold transition ${
                    personaModalTab === 'personas'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Personas ({personas.length})
                </button>
                <button
                  type="button"
                  onClick={() => setPersonaModalTab('workspaces')}
                  className={`px-3 py-1 rounded-md font-semibold transition ${
                    personaModalTab === 'workspaces'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Workspaces ({workspaces.length})
                </button>
              </div>
              {personaModalTab === 'personas' && activeWorkspaceId && (
                <div className="inline-flex rounded-lg bg-slate-950 border border-slate-800 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setPersonaModalScope('active')}
                    className={`px-2.5 py-1 rounded-md font-medium transition ${
                      personaModalScope === 'active'
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {workspaces.find((w) => w.id === activeWorkspaceId)?.name || 'Active Workspace'} (
                    {personas.filter((p) => (p.workspaceIds || []).includes(activeWorkspaceId)).length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPersonaModalScope('all')}
                    className={`px-2.5 py-1 rounded-md font-medium transition ${
                      personaModalScope === 'all'
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    All Personas ({personas.length})
                  </button>
                </div>
              )}
            </div>

            {personaModalTab === 'workspaces' ? (
              <div className="p-6 overflow-y-auto">
                <WorkspacesManagerSection
                  workspaces={workspaces}
                  activeWorkspaceId={activeWorkspaceId}
                  personas={personas}
                  onSwitchWorkspace={handleSwitchWorkspace}
                  onCreateWorkspace={handleCreateWorkspace}
                  onUpdateWorkspace={handleUpdateWorkspace}
                  onDeleteWorkspace={handleDeleteWorkspace}
                  onApplyGuildPreset={async (input) => {
                    const res = await window.studioApi?.applyGuildPreset?.(input);
                    await refreshStudioData();
                    if (res) {
                      const extra = res.createdPersonas.length
                        ? ` (+${res.createdPersonas.length} companion personas)`
                        : '';
                      notify(`Created ${res.presetName} Workspace${extra}.`);
                    }
                  }}
                />
              </div>
            ) : (
            <div className="p-6 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left Column: Existing Personas List */}
              <div className="lg:col-span-7 space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  Your Compartmentalized Personas ({personas.length})
                </h3>
                {(() => {
                  const hostMap = new Map<string, string[]>();
                  for (const p of personas) {
                    try {
                      const host = new URL(p.siteUrl).hostname.toLowerCase();
                      if (host && host !== 'my-profile.local') {
                        hostMap.set(host, [...(hostMap.get(host) || []), p.label]);
                      }
                    } catch {
                      // ignore invalid URL
                    }
                  }
                  const sharedHosts = Array.from(hostMap.entries()).filter(
                    ([, labels]) => labels.length > 1
                  );
                  if (sharedHosts.length === 0) return null;
                  return (
                    <div className="p-3.5 rounded-xl bg-amber-950/40 border border-amber-500/40 text-xs text-amber-200 space-y-1">
                      <p className="font-bold text-amber-300">
                        ⚠️ Cross-Persona OPSEC Correlation Warning
                      </p>
                      <p className="text-amber-200/90 leading-relaxed">
                        Multiple personas share the same domain hostname (
                        {sharedHosts
                          .map(([h, labels]) => `${h}: ${labels.join(' & ')}`)
                          .join('; ')}
                        ). Even though their SQLite databases and Ed25519 keys are strictly
                        isolated, hosting two personas on subpaths of the same domain or GitHub
                        Pages account allows observers to correlate them. Use separate domains or
                        separate hosting accounts for anonymous aliases.
                      </p>
                    </div>
                  );
                })()}
                <div className="space-y-3">
                  {(activeWorkspaceId && personaModalScope === 'active'
                    ? personas.filter((p) => (p.workspaceIds || []).includes(activeWorkspaceId))
                    : personas
                  ).map((p) => {
                    const isActive = p.id === activePersonaId;
                    const isEditing = editingPersonaId === p.id;
                    return (
                      <div
                        key={p.id}
                        className={`p-4 rounded-xl border transition ${
                          isActive
                            ? 'bg-indigo-950/30 border-indigo-500/60 shadow-lg shadow-indigo-950/30'
                            : 'bg-slate-950/70 border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <img
                              src={
                                p.avatarUrl
                                  ? personaMediaSrc(p.id, p.avatarUrl)
                                  : localAvatarDataUri(p.siteUrl || p.displayName)
                              }
                              alt={p.displayName}
                              className="w-12 h-12 rounded-xl object-cover border border-slate-700 shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-bold text-sm text-white truncate">
                                  {p.displayName}
                                </span>
                                {p.isAgent && (
                                  <span
                                    role="note"
                                    aria-label="Agent-managed persona"
                                    title="Agent-managed persona"
                                    className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-400/30 font-semibold shrink-0"
                                  >
                                    <Bot className="w-3 h-3" aria-hidden="true" />
                                    <span>Agent</span>
                                  </span>
                                )}
                                {isEditing ? (
                                  <span className="inline-flex items-center gap-1">
                                    <input
                                      type="text"
                                      value={editingPersonaLabel}
                                      onChange={(e) => setEditingPersonaLabel(e.target.value)}
                                      className="px-2 py-0.5 rounded bg-slate-900 border border-indigo-500 text-xs text-white w-32"
                                      placeholder="Studio Label"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => handleRenamePersona(p.id)}
                                      className="text-[10px] px-2 py-0.5 rounded bg-emerald-700 text-white font-semibold"
                                    >
                                      Save
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingPersonaId(null)}
                                      className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400"
                                    >
                                      Cancel
                                    </button>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingPersonaId(p.id);
                                      setEditingPersonaLabel(p.label);
                                    }}
                                    className="text-[11px] px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 font-semibold cursor-pointer hover:bg-indigo-500/30"
                                    title="Click to rename studio label"
                                  >
                                    {p.label} ✎
                                  </button>
                                )}
                                {isActive && (
                                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold">
                                    ACTIVE
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-slate-400 font-mono truncate mt-0.5">
                                {p.siteUrl}
                              </p>
                              <p className="text-[11px] text-emerald-400/90 font-mono truncate">
                                {p.did}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {!isActive && (
                              <button
                                type="button"
                                onClick={() => handleSwitchPersona(p.id)}
                                className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition"
                              >
                                Switch
                              </button>
                            )}
                            {p.id === 'default' ? (
                              <button
                                type="button"
                                onClick={() => handleDeletePersona(p.id, p.label)}
                                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-amber-950/60 text-slate-300 hover:text-amber-300 text-xs font-medium transition flex items-center gap-1"
                                title="Take this persona's hosted site offline or wipe remote files"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Take Offline…
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleDeletePersona(p.id, p.label)}
                                className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-950/60 text-slate-400 hover:text-rose-300 transition"
                                title="Delete this persona and optionally wipe its hosted content"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="mt-3 pt-2.5 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                          <div className="flex items-center gap-3">
                            <span>📸 {p.stats?.photoCount ?? 0} photos</span>
                            <span>✨ {p.stats?.itemCount ?? 0} items</span>
                            <span>🤝 {p.stats?.friendCount ?? 0} friends</span>
                          </div>
                          <span className="font-mono text-[10px] text-slate-400" title="Isolated SQLite Database File">
                            DB: {p.dbFileName}
                          </span>
                        </div>
                        {workspaces.length > 0 && (
                          <div className="mt-2 pt-2 border-t border-slate-800/60 flex flex-wrap items-center gap-1.5">
                            <span className="text-[10px] text-slate-400 mr-0.5">Workspaces:</span>
                            {workspaces.map((ws) => {
                              const isMember = (p.workspaceIds || []).includes(ws.id);
                              return (
                                <button
                                  key={ws.id}
                                  type="button"
                                  onClick={() => void handleTogglePersonaWorkspace(p, ws.id)}
                                  title={
                                    isMember
                                      ? `Remove ${p.label} from ${ws.name} (DID & data unchanged)`
                                      : `Add ${p.label} to ${ws.name} (DID & data unchanged)`
                                  }
                                  className={`px-2 py-0.5 rounded-full text-[10px] border transition inline-flex items-center gap-1 ${
                                    isMember
                                      ? 'bg-indigo-600/25 border-indigo-400/60 text-indigo-200 font-semibold'
                                      : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-300 hover:border-slate-700'
                                  }`}
                                >
                                  <span
                                    className="w-1.5 h-1.5 rounded-full shrink-0"
                                    style={{ backgroundColor: ws.color }}
                                    aria-hidden
                                  />
                                  {isMember ? '✓ ' : '+ '}
                                  {ws.name}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Right Column: Create New Persona Form */}
              <div className="lg:col-span-5 bg-slate-950 border border-slate-800 rounded-xl p-5 space-y-4 self-start">
                <div>
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <UserPlus className="w-4 h-4 text-indigo-400" />
                    Create New Online Persona
                  </h3>
                  <p className="text-xs text-slate-400 mt-1">
                    Generates a fresh SQLite database, a brand-new Ed25519 cryptographic keypair, and an isolated media store so this persona cannot be correlated with your other identities.
                  </p>
                </div>

                <form onSubmit={handleCreatePersona} className="space-y-3">
                  <div>
                    <label htmlFor="new-persona-label" className="block text-xs font-semibold text-slate-300 mb-1">
                      Studio Workspace Label *
                    </label>
                    <input
                      id="new-persona-label"
                      type="text"
                      required
                      value={newPersonaLabel}
                      onChange={(e) => setNewPersonaLabel(e.target.value)}
                      placeholder="e.g., Alt Handle / Music Alias / Professional"
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
                    />
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Private label shown only inside your local Studio switcher.
                    </p>
                  </div>

                  <div>
                    <label htmlFor="new-persona-display-name" className="block text-xs font-semibold text-slate-300 mb-1">
                      Public Display Name / Handle *
                    </label>
                    <input
                      id="new-persona-display-name"
                      type="text"
                      required
                      value={newPersonaDisplayName}
                      onChange={(e) => setNewPersonaDisplayName(e.target.value)}
                      placeholder="e.g., Nightowl Synth"
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
                    />
                  </div>

                  <div>
                    <label htmlFor="new-persona-site-url" className="block text-xs font-semibold text-slate-300 mb-1">
                      Hosted Website URL (Domain or Subpath)
                    </label>
                    <input
                      id="new-persona-site-url"
                      type="url"
                      value={newPersonaSiteUrl}
                      onChange={(e) => setNewPersonaSiteUrl(e.target.value)}
                      placeholder="https://nightowl.github.io or https://domain.com/alt"
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white font-mono"
                    />
                    {newPersonaSiteUrl.trim() && (
                      <p className="text-[11px] text-emerald-400 font-mono mt-1 truncate">
                        DID: {siteUrlToDidWeb(newPersonaSiteUrl.trim())}
                      </p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="new-persona-tagline" className="block text-xs font-semibold text-slate-300 mb-1">
                      Tagline (Optional)
                    </label>
                    <input
                      id="new-persona-tagline"
                      type="text"
                      value={newPersonaTagline}
                      onChange={(e) => setNewPersonaTagline(e.target.value)}
                      placeholder="Ambient electronics & late-night field recordings"
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
                    />
                  </div>

                  <div>
                    <label htmlFor="new-persona-theme" className="block text-xs font-semibold text-slate-300 mb-1">
                      Initial Visual Theme
                    </label>
                    <select
                      id="new-persona-theme"
                      value={newPersonaTheme}
                      onChange={(e) => setNewPersonaTheme(e.target.value as ProfileTheme)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
                    >
                      {(Object.keys(THEME_LABELS) as ProfileTheme[]).map((id) => (
                        <option key={id} value={id}>{THEME_LABELS[id]}</option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="submit"
                    className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-lg shadow-indigo-600/20 transition"
                  >
                    <Plus className="w-4 h-4" />
                    Create Isolated Persona & Switch
                  </button>
                </form>
              </div>
            </div>
            )}
      </Modal>
      {/* Signed Friend Handshake Link Modal */}
      <Modal
        open={Boolean(handshakeModal)}
        onClose={() => setHandshakeModal(null)}
        title={
          handshakeModal?.kind === 'accept'
            ? `Signed Friend Accept Link for ${handshakeModal.recipientName}`
            : `Signed Friend Request for ${handshakeModal?.recipientName || ''}`
        }
      >
        {handshakeModal && (
          <div className="space-y-4 text-sm text-slate-200">
            <p className="text-xs text-slate-300 leading-relaxed">
              {handshakeModal.kind === 'accept' ? (
                <>
                  Send this signed <strong>accept</strong> link back to{' '}
                  <strong>{handshakeModal.recipientName}</strong>. Once they paste it into{' '}
                  <strong>Friends &amp; Your Circle → Accept Handshake</strong>, both of you will be{' '}
                  <strong>Mutual Friends</strong> and able to decrypt each other&apos;s 🔒 Friends-Only posts.
                </>
              ) : (
                <>
                  Send this signed <strong>friend request</strong> link to{' '}
                  <strong>{handshakeModal.recipientName}</strong> (via email, chat, or Signal). They can paste
                  it into <strong>Friends &amp; Your Circle → Accept Handshake</strong> to become{' '}
                  <strong>Mutual Friends</strong> and unlock encrypted 🔒 Friends-Only posts.
                </>
              )}
            </p>
            <div className="space-y-1.5">
              <label htmlFor="handshake-modal-link" className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                Signed Handshake Link (valid for 30 days)
              </label>
              <textarea
                id="handshake-modal-link"
                readOnly
                rows={4}
                value={handshakeModal.link}
                onFocus={(e) => e.currentTarget.select()}
                onClick={(e) => e.currentTarget.select()}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 font-mono text-[11px] text-emerald-200 select-all break-all"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
              <span className="text-xs text-emerald-300" role="status" aria-live="polite">
                {handshakeModal.copied ? '✓ Copied to clipboard' : 'Click Copy Link or select the text above'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await copyTextReliably(handshakeModal.link);
                    setHandshakeModal((prev) => (prev ? { ...prev, copied: ok } : prev));
                    if (ok) notify('Handshake link copied to clipboard.');
                  }}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
                >
                  {handshakeModal.copied ? 'Copy Again' : 'Copy Link'}
                </button>
                <button
                  type="button"
                  onClick={() => setHandshakeModal(null)}
                  className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        )}
      </Modal>
      {/* Delete Persona / Take Hosted Site Offline Modal */}
      {deleteModalTarget && window.studioApi?.getPersonaDeletePlan && (
        <DeletePersonaModal
          personaId={deleteModalTarget.id}
          label={deleteModalTarget.label}
          isPrimary={deleteModalTarget.isPrimary}
          onLoadPlan={(id) => window.studioApi!.getPersonaDeletePlan!(id)}
          onExecute={(id, opts) => window.studioApi!.deletePersona(id, opts)}
          onClose={() => setDeleteModalTarget(null)}
          onFinished={async (res) => {
            if (res.localDeleted) {
              setSelectedAlbumId('');
              await refreshStudioData();
              notify(`Deleted persona "${deleteModalTarget.label}" and cleaned up selected hosts.`);
              setDeleteModalTarget(null);
            } else {
              await refreshStudioData();
              notify(`Cleaned up hosted content for "${deleteModalTarget.label}".`);
            }
          }}
        />
      )}
    </div>
  );
};

