import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  Bell,
  Bookmark,
  Bot,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Compass,
  Database,
  ExternalLink,
  Globe,
  HardDrive,
  Lock,
  MessageSquare,
  PenSquare,
  Radio,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  UploadCloud,
  UserPlus,
  Users,
} from 'lucide-react';
import type { FriendConnection, ProfileDocument } from '../shared/schema';
import type { DatabaseStatusView } from './DataSettingsView';
import {
  buildFriendSyncRows,
  computeDashboardKpis,
  DASHBOARD_PANELS_STORAGE_KEY,
  DashboardFriendFilter,
  DashboardFriendSortDir,
  DashboardFriendSortKey,
  DashboardRightPanelId,
  DEFAULT_DASHBOARD_RIGHT_PANELS,
  filterAndSortFriendSyncRows,
  formatScheduleCountdown,
  FriendHealthStatus,
} from './dashboardHelpers';

export interface DashboardFriendNotice {
  siteUrl: string;
  displayName: string;
  handle?: string;
  source: string;
  receivedAt: string;
}

export interface DashboardSyncNotice {
  siteUrl: string;
  friendName: string;
  kind: string;
  doc: string;
}

export interface DashboardFeedEntry {
  id: string;
  canonicalUrl: string;
  entryType: string;
  friendName: string;
  title: string;
  commentary: string;
  createdAt: string;
}

export interface DashboardMcpSummary {
  running: boolean;
  readOnlyMode: boolean;
  toolCount: number;
  pendingApprovals: number;
  heldAgentChanges: number;
}

export interface DashboardScheduleSummary {
  paused: boolean;
  syncEnabled: boolean;
  nextSyncAt: string | null;
  syncDescription: string;
  publishEnabled: boolean;
  nextPublishAt: string | null;
  runningJob: 'sync' | 'publish' | null;
}

export interface DashboardViewProps {
  profile: ProfileDocument;
  allFriends: FriendConnection[];
  mutualFriendUrls: string[];
  friendNotices: DashboardFriendNotice[];
  friendSyncNotices: DashboardSyncNotice[];
  networkFeed: DashboardFeedEntry[];
  viewedFeedUrls: Set<string>;
  savedPostsCount: number;
  hostedRingCount: number;
  joinedRingCount: number;
  hubCount: number;
  lastPublishedAt?: string;
  hasUnpublishedChanges: boolean;
  isCrawling: boolean;
  isPublishing: boolean;
  crawlingFriendId: string | null;
  dbStatus: DatabaseStatusView | null;
  dbLimitLevel: 'ok' | 'warning' | 'critical';
  scheduleSummary: DashboardScheduleSummary | null;
  mcpSummary: DashboardMcpSummary | null;
  formatRelativeTime: (iso: string) => string;
  formatFullLocalTime: (iso?: string) => string;
  formatBytes: (bytes: number) => string;
  onSyncAllFriends: () => void;
  onSyncFriend: (friend: FriendConnection) => void;
  onToggleFriendVisibility: (friend: FriendConnection, nextVisibility: 'public' | 'private') => Promise<void>;
  onAddFriendBack: (notice: DashboardFriendNotice) => void;
  onSetNow: (text: string | null) => Promise<void>;
  onOpenExternalUrl: (url: string) => void;
  onNavigate: (
    tab:
      | 'feed'
      | 'profile'
      | 'albums'
      | 'items'
      | 'friends'
      | 'communities'
      | 'preview'
      | 'publish'
      | 'mcp'
      | 'data',
    subAction?: 'new-post' | 'add-friend' | 'notices' | 'schedule' | 'saved'
  ) => void;
}

function loadRightPanelPrefs(): Record<DashboardRightPanelId, boolean> {
  try {
    const raw = window.localStorage.getItem(DASHBOARD_PANELS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Record<DashboardRightPanelId, unknown>>;
      return {
        'quick-actions': typeof parsed['quick-actions'] === 'boolean' ? parsed['quick-actions'] : DEFAULT_DASHBOARD_RIGHT_PANELS['quick-actions'],
        activity: typeof parsed.activity === 'boolean' ? parsed.activity : DEFAULT_DASHBOARD_RIGHT_PANELS.activity,
        schedule: typeof parsed.schedule === 'boolean' ? parsed.schedule : DEFAULT_DASHBOARD_RIGHT_PANELS.schedule,
        storage: typeof parsed.storage === 'boolean' ? parsed.storage : DEFAULT_DASHBOARD_RIGHT_PANELS.storage,
        mcp: typeof parsed.mcp === 'boolean' ? parsed.mcp : DEFAULT_DASHBOARD_RIGHT_PANELS.mcp,
      };
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_DASHBOARD_RIGHT_PANELS };
}

function healthBadgeMeta(health: FriendHealthStatus): { label: string; className: string; icon: React.ReactNode } {
  switch (health) {
    case 'verified':
      return {
        label: 'Verified',
        className: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
        icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
      };
    case 'error':
      return {
        label: 'Sync Failed',
        className: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
        icon: <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
      };
    case 'key-changed':
      return {
        label: 'Key Changed',
        className: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
        icon: <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
      };
    case 'rollback':
      return {
        label: 'Rollback Blocked',
        className: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
        icon: <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
      };
    default:
      return {
        label: 'Unverified',
        className: 'bg-slate-700/60 text-slate-300 border-slate-600/50',
        icon: <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
      };
  }
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  profile,
  allFriends,
  mutualFriendUrls,
  friendNotices,
  friendSyncNotices,
  networkFeed,
  viewedFeedUrls,
  savedPostsCount,
  hostedRingCount,
  joinedRingCount,
  hubCount,
  lastPublishedAt,
  hasUnpublishedChanges,
  isCrawling,
  isPublishing,
  crawlingFriendId,
  dbStatus,
  dbLimitLevel,
  scheduleSummary,
  mcpSummary,
  formatRelativeTime,
  formatFullLocalTime,
  formatBytes,
  onSyncAllFriends,
  onSyncFriend,
  onToggleFriendVisibility,
  onAddFriendBack,
  onSetNow,
  onOpenExternalUrl,
  onNavigate,
}) => {
  const [friendFilter, setFriendFilter] = useState<DashboardFriendFilter>('all');
  const [friendSearch, setFriendSearch] = useState('');
  const [sortKey, setSortKey] = useState<DashboardFriendSortKey>('lastPublished');
  const [sortDir, setSortDir] = useState<DashboardFriendSortDir>('desc');
  const [togglingVisibilityId, setTogglingVisibilityId] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');

  const [nowDraft, setNowDraft] = useState(profile.now?.text || '');
  const [savingNow, setSavingNow] = useState(false);

  const [openPanels, setOpenPanels] = useState<Record<DashboardRightPanelId, boolean>>(loadRightPanelPrefs);
  const [nowTick, setNowTick] = useState(() => Date.now());

  useEffect(() => {
    setNowDraft(profile.now?.text || '');
  }, [profile.now?.text]);

  // Keep scheduled sync countdown fresh every 30s
  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const togglePanel = (panelId: DashboardRightPanelId) => {
    setOpenPanels((prev) => {
      const next = { ...prev, [panelId]: !prev[panelId] };
      try {
        window.localStorage.setItem(DASHBOARD_PANELS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const rollbackUrls = useMemo(
    () => friendSyncNotices.map((n) => n.siteUrl),
    [friendSyncNotices]
  );

  const friendRows = useMemo(
    () => buildFriendSyncRows(allFriends, mutualFriendUrls, rollbackUrls),
    [allFriends, mutualFriendUrls, rollbackUrls]
  );

  const visibleRows = useMemo(
    () => filterAndSortFriendSyncRows(friendRows, friendFilter, friendSearch, sortKey, sortDir),
    [friendRows, friendFilter, friendSearch, sortKey, sortDir]
  );

  const kpis = useMemo(
    () =>
      computeDashboardKpis({
        networkFeed,
        viewedFeedUrls,
        friendRows,
        hostedRingCount,
        joinedRingCount,
        hubCount,
        friendNoticeCount: friendNotices.length,
        syncNoticeCount: friendSyncNotices.length,
        mcpPendingApprovalCount: mcpSummary?.pendingApprovals || 0,
        heldAgentChangeCount: mcpSummary?.heldAgentChanges || 0,
        dbLimitLevel,
      }),
    [
      networkFeed,
      viewedFeedUrls,
      friendRows,
      hostedRingCount,
      joinedRingCount,
      hubCount,
      friendNotices.length,
      friendSyncNotices.length,
      mcpSummary?.pendingApprovals,
      mcpSummary?.heldAgentChanges,
      dbLimitLevel,
    ]
  );

  const recentComments = useMemo(
    () => networkFeed.filter((e) => e.entryType === 'comment').slice(0, 3),
    [networkFeed]
  );

  const handleSortToggle = (key: DashboardFriendSortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'name' ? 'asc' : 'desc');
    }
  };

  const handleInlineVisibility = async (friend: FriendConnection) => {
    const nextVis: 'public' | 'private' = friend.visibility === 'public' ? 'private' : 'public';
    setTogglingVisibilityId(friend.id);
    try {
      await onToggleFriendVisibility(friend, nextVis);
      setLiveAnnouncement(`${friend.displayName} visibility set to ${nextVis}.`);
    } finally {
      setTogglingVisibilityId(null);
    }
  };

  const handleSaveNow = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingNow(true);
    try {
      const trimmed = nowDraft.trim();
      await onSetNow(trimmed || null);
      setLiveAnnouncement(trimmed ? 'Now status updated.' : 'Now status cleared.');
    } finally {
      setSavingNow(false);
    }
  };

  const handlePendingAttentionClick = () => {
    if (friendNotices.length > 0) {
      onNavigate('friends', 'notices');
    } else if ((mcpSummary?.pendingApprovals || 0) > 0 || (mcpSummary?.heldAgentChanges || 0) > 0) {
      onNavigate('mcp');
    } else if (friendSyncNotices.length > 0) {
      onNavigate('friends');
    } else if (dbLimitLevel !== 'ok') {
      onNavigate('data');
    } else {
      onNavigate('friends');
    }
  };

  const siteHostname = useMemo(() => {
    try {
      const u = new URL(profile.siteUrl);
      return `${u.hostname}${u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, '')}`;
    } catch {
      return profile.siteUrl;
    }
  }, [profile.siteUrl]);

  const firstName = (profile.displayName || 'there').trim().split(/\s+/)[0];

  const filterChips: Array<{ id: DashboardFriendFilter; label: string; count: number }> = [
    { id: 'all', label: 'All', count: kpis.totalFriends },
    { id: 'mutual', label: 'Friends', count: kpis.mutualFriends },
    { id: 'public', label: 'Public', count: kpis.publicFriends },
    { id: 'private', label: 'Private', count: kpis.privateFriends },
    { id: 'circle', label: 'Circle', count: friendRows.filter((r) => r.inCircle).length },
    { id: 'attention', label: 'Needs Attention', count: kpis.attentionFriends },
  ];

  const renderCollapsiblePanel = (
    id: DashboardRightPanelId,
    title: string,
    icon: React.ReactNode,
    badge: React.ReactNode,
    children: React.ReactNode
  ) => {
    const isOpen = openPanels[id];
    const bodyId = `dashboard-panel-${id}`;
    return (
      <section
        aria-labelledby={`dashboard-panel-heading-${id}`}
        className="rounded-2xl border border-slate-800/90 bg-slate-900/80 backdrop-blur-sm shadow-lg overflow-hidden"
      >
        <h2 id={`dashboard-panel-heading-${id}`} className="m-0">
          <button
            type="button"
            aria-expanded={isOpen}
            aria-controls={bodyId}
            onClick={() => togglePanel(id)}
            className="w-full flex items-center justify-between gap-2 px-4 py-3 text-left text-sm font-semibold text-slate-100 hover:bg-slate-800/50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-400"
          >
            <span className="flex items-center gap-2 min-w-0">
              {icon}
              <span className="truncate">{title}</span>
            </span>
            <span className="flex items-center gap-2 shrink-0">
              {badge}
              {isOpen ? (
                <ChevronDown className="w-4 h-4 text-slate-400" aria-hidden="true" />
              ) : (
                <ChevronRight className="w-4 h-4 text-slate-400" aria-hidden="true" />
              )}
            </span>
          </button>
        </h2>
        {isOpen && (
          <div id={bodyId} className="px-4 pb-4 pt-1 border-t border-slate-800/70">
            {children}
          </div>
        )}
      </section>
    );
  };

  return (
    <div className="relative min-h-full isolate">
      {/* Screen-reader live region for inline Dashboard actions */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      {/* Centered faded Circle Studio Logo Watermark (strictly decorative) */}
      <div
        aria-hidden="true"
        className="pointer-events-none select-none fixed inset-0 flex items-center justify-center overflow-hidden -z-10"
      >
        <img
          src="./logo-mark.png"
          alt=""
          className="w-[460px] h-[460px] max-w-[65vw] max-h-[65vh] object-contain opacity-[0.06] blur-[0.5px]"
        />
      </div>

      <div className="relative z-10 space-y-5">
        {/* Top Header Bar */}
        <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-bold tracking-tight text-slate-100">
                Welcome back, {firstName}
              </h1>
              {profile.isAgent && (
                <span
                  role="note"
                  aria-label="Agent-managed persona"
                  title="This persona is marked as an AI Agent"
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-cyan-500/15 text-cyan-300 border border-cyan-400/40"
                >
                  <Bot className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Agent Persona</span>
                </span>
              )}
              <button
                type="button"
                onClick={() => onOpenExternalUrl(profile.siteUrl)}
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-800/80 text-slate-300 border border-slate-700/80 hover:border-indigo-500/60 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                title={`Open ${profile.siteUrl}`}
              >
                <span className="truncate max-w-[220px]">{siteHostname}</span>
                <ExternalLink className="w-3 h-3 shrink-0 opacity-75" aria-hidden="true" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-400 flex flex-wrap items-center gap-2">
              <span
                className={`inline-block w-2 h-2 rounded-full ${
                  hasUnpublishedChanges ? 'bg-amber-400' : lastPublishedAt ? 'bg-emerald-400' : 'bg-slate-500'
                }`}
                aria-hidden="true"
              />
              <span title={lastPublishedAt ? formatFullLocalTime(lastPublishedAt) : undefined}>
                {lastPublishedAt ? `Published ${formatRelativeTime(lastPublishedAt)}` : 'Not published yet'}
              </span>
              {hasUnpublishedChanges && (
                <span className="text-amber-300 font-medium">· Unpublished changes ready</span>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onSyncAllFriends}
              disabled={isCrawling || allFriends.length === 0}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-800/90 hover:bg-slate-700/90 text-slate-100 border border-slate-700/80 disabled:opacity-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isCrawling ? 'animate-spin motion-reduce:animate-none' : ''}`} aria-hidden="true" />
              <span>{isCrawling ? 'Syncing Friends…' : 'Sync All Friends'}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('items', 'new-post')}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow-md shadow-indigo-600/20 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300"
            >
              <PenSquare className="w-3.5 h-3.5" aria-hidden="true" />
              <span>New Post</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('publish')}
              disabled={isPublishing}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-md shadow-emerald-600/20 disabled:opacity-60 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
            >
              <UploadCloud className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isPublishing ? 'Publishing…' : 'Publish Site'}</span>
            </button>
          </div>
        </header>

        {/* Row 1 — 4 KPI / Shortcut Stat Cards */}
        <section aria-label="Workspace overview metrics" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
          <button
            type="button"
            onClick={() => onNavigate('feed')}
            className="text-left rounded-2xl border border-slate-800/90 bg-slate-900/80 backdrop-blur-sm p-4 hover:border-indigo-500/60 hover:bg-slate-900/95 transition shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-400">Unread Feed</span>
              <span className="p-1.5 rounded-lg bg-cyan-500/15 text-cyan-300">
                <Radio className="w-4 h-4" aria-hidden="true" />
              </span>
            </div>
            <p className="mt-2 text-2xl font-bold text-slate-100">
              {kpis.unreadFeedCount} <span className="text-sm font-medium text-slate-400">new</span>
            </p>
            <p className="mt-1 text-xs text-slate-400">
              {kpis.unreadCommentsCount} comment{kpis.unreadCommentsCount === 1 ? '' : 's'} · {kpis.unreadAlbumsCount}{' '}
              album{kpis.unreadAlbumsCount === 1 ? '' : 's'}
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('friends')}
            className="text-left rounded-2xl border border-slate-800/90 bg-slate-900/80 backdrop-blur-sm p-4 hover:border-emerald-500/60 hover:bg-slate-900/95 transition shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-400">Friends Synced</span>
              <span className="p-1.5 rounded-lg bg-emerald-500/15 text-emerald-300">
                <Users className="w-4 h-4" aria-hidden="true" />
              </span>
            </div>
            <p className="mt-2 text-2xl font-bold text-slate-100">
              {kpis.healthyFriends} / {kpis.totalFriends}{' '}
              <span className="text-sm font-medium text-slate-400">healthy</span>
            </p>
            <p className="mt-1 text-xs text-slate-400">
              {kpis.mutualFriends} mutual ·{' '}
              {kpis.attentionFriends > 0 ? (
                <span className="text-amber-300 font-medium">{kpis.attentionFriends} need attention</span>
              ) : (
                'All clear'
              )}
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('communities')}
            className="text-left rounded-2xl border border-slate-800/90 bg-slate-900/80 backdrop-blur-sm p-4 hover:border-violet-500/60 hover:bg-slate-900/95 transition shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-400">Communities &amp; Rings</span>
              <span className="p-1.5 rounded-lg bg-violet-500/15 text-violet-300">
                <Globe className="w-4 h-4" aria-hidden="true" />
              </span>
            </div>
            <p className="mt-2 text-2xl font-bold text-slate-100">
              {kpis.totalCommunitiesAndRings}{' '}
              <span className="text-sm font-medium text-slate-400">active</span>
            </p>
            <p className="mt-1 text-xs text-slate-400">
              {hostedRingCount} hosted · {joinedRingCount} joined · {hubCount} hub{hubCount === 1 ? '' : 's'}
            </p>
          </button>

          <button
            type="button"
            onClick={handlePendingAttentionClick}
            className="text-left rounded-2xl border border-slate-800/90 bg-slate-900/80 backdrop-blur-sm p-4 hover:border-amber-500/60 hover:bg-slate-900/95 transition shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-400">Pending Attention</span>
              <span
                className={`p-1.5 rounded-lg ${
                  kpis.pendingAttentionTotal > 0
                    ? 'bg-amber-500/15 text-amber-300'
                    : 'bg-slate-800 text-slate-400'
                }`}
              >
                <Bell className="w-4 h-4" aria-hidden="true" />
              </span>
            </div>
            <p className="mt-2 text-2xl font-bold text-slate-100">
              {kpis.pendingAttentionTotal}{' '}
              <span className="text-sm font-medium text-slate-400">
                item{kpis.pendingAttentionTotal === 1 ? '' : 's'}
              </span>
            </p>
            <p className="mt-1 text-xs text-slate-400">
              {friendNotices.length} Added You · {mcpSummary?.pendingApprovals || 0} Agent Approval
              {(mcpSummary?.pendingApprovals || 0) === 1 ? '' : 's'}
            </p>
          </button>
        </section>

        {/* Row 2 — Main 2-column grid */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Primary Left Panel: Friends Sync & Status Matrix */}
          <section
            aria-labelledby="dashboard-friends-matrix-heading"
            className="xl:col-span-8 rounded-2xl border border-slate-800/90 bg-slate-900/80 backdrop-blur-sm shadow-lg overflow-hidden"
          >
            <div className="p-4 sm:p-5 border-b border-slate-800/80 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 id="dashboard-friends-matrix-heading" className="text-base font-bold text-slate-100">
                    Friends Sync &amp; Status Matrix
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Track when each friend last published, when you last synced, and toggle public/private visibility inline.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('friends', 'add-friend')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700/80 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                >
                  <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Add Friend</span>
                </button>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter friends">
                  {filterChips.map((chip) => {
                    const active = friendFilter === chip.id;
                    return (
                      <button
                        key={chip.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setFriendFilter(chip.id)}
                        className={`px-2.5 py-1 rounded-full text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                          active
                            ? 'bg-indigo-600 text-white shadow-sm'
                            : 'bg-slate-800/80 text-slate-300 hover:bg-slate-700/80 hover:text-white border border-slate-700/60'
                        }`}
                      >
                        {chip.label} ({chip.count})
                      </button>
                    );
                  })}
                </div>

                <div className="relative w-full sm:w-52 shrink-0">
                  <Search
                    className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={friendSearch}
                    onChange={(e) => setFriendSearch(e.target.value)}
                    placeholder="Search friends…"
                    aria-label="Search friends in sync matrix"
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg text-xs bg-slate-950/70 border border-slate-700/80 text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>
            </div>

            {allFriends.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <Users className="w-8 h-8 text-slate-500 mx-auto" aria-hidden="true" />
                <p className="text-sm font-semibold text-slate-200">No friends added yet</p>
                <p className="text-xs text-slate-400 max-w-md mx-auto">
                  Add a friend's Webring site URL to start syncing their posts, verifying their Ed25519 identity, and building your neighborhood.
                </p>
                <div className="flex flex-wrap justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onNavigate('friends', 'add-friend')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300"
                  >
                    <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Add Your First Friend</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('communities')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                  >
                    <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Explore Communities</span>
                  </button>
                </div>
              </div>
            ) : visibleRows.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <p className="text-sm font-medium text-slate-300">No friends match your current filter.</p>
                <button
                  type="button"
                  onClick={() => {
                    setFriendFilter('all');
                    setFriendSearch('');
                  }}
                  className="text-xs font-semibold text-indigo-400 hover:text-indigo-300 underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 rounded"
                >
                  Reset filters
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-800/80 text-[11px] uppercase tracking-wider text-slate-400 bg-slate-950/40">
                      <th
                        scope="col"
                        className="py-2.5 pl-4 pr-3 font-semibold"
                        aria-sort={sortKey === 'name' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                      >
                        <button
                          type="button"
                          onClick={() => handleSortToggle('name')}
                          className="inline-flex items-center gap-1 hover:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 rounded"
                        >
                          <span>Friend</span>
                          <ArrowUpDown className="w-3 h-3 opacity-60" aria-hidden="true" />
                        </button>
                      </th>
                      <th
                        scope="col"
                        className="py-2.5 px-3 font-semibold whitespace-nowrap"
                        aria-sort={sortKey === 'lastPublished' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                      >
                        <button
                          type="button"
                          onClick={() => handleSortToggle('lastPublished')}
                          className="inline-flex items-center gap-1 hover:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 rounded"
                        >
                          <span>Last Publish</span>
                          <ArrowUpDown className="w-3 h-3 opacity-60" aria-hidden="true" />
                        </button>
                      </th>
                      <th
                        scope="col"
                        className="py-2.5 px-3 font-semibold whitespace-nowrap"
                        aria-sort={sortKey === 'lastSynced' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                      >
                        <button
                          type="button"
                          onClick={() => handleSortToggle('lastSynced')}
                          className="inline-flex items-center gap-1 hover:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 rounded"
                        >
                          <span>Your Last Sync</span>
                          <ArrowUpDown className="w-3 h-3 opacity-60" aria-hidden="true" />
                        </button>
                      </th>
                      <th scope="col" className="py-2.5 px-3 font-semibold whitespace-nowrap">
                        Relationship
                      </th>
                      <th scope="col" className="py-2.5 px-3 font-semibold whitespace-nowrap">
                        Visibility
                      </th>
                      <th scope="col" className="py-2.5 px-3 font-semibold whitespace-nowrap">
                        Status
                      </th>
                      <th scope="col" className="py-2.5 pl-2 pr-4 font-semibold text-right">
                        <span className="sr-only">Sync</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70 text-xs">
                    {visibleRows.map((row) => {
                      const { friend } = row;
                      const badge = healthBadgeMeta(row.health);
                      const isRowSyncing = crawlingFriendId === friend.id;
                      const isRowToggling = togglingVisibilityId === friend.id;
                      const nextVisibilityLabel = row.isPublic ? 'private' : 'public';
                      const initials = (friend.displayName || '?').slice(0, 2).toUpperCase();

                      return (
                        <tr key={friend.id} className="hover:bg-slate-800/35 transition">
                          <td className="py-3 pl-4 pr-3">
                            <div className="flex items-center gap-2.5 min-w-0">
                              {friend.avatarUrl ? (
                                <img
                                  src={friend.avatarUrl}
                                  alt=""
                                  className="w-8 h-8 rounded-full object-cover bg-slate-800 shrink-0 border border-slate-700/70"
                                />
                              ) : (
                                <span
                                  aria-hidden="true"
                                  className="w-8 h-8 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 flex items-center justify-center text-[11px] font-bold shrink-0"
                                >
                                  {initials}
                                </span>
                              )}
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => onOpenExternalUrl(friend.siteUrl)}
                                    className="font-semibold text-slate-100 hover:text-indigo-300 truncate max-w-[160px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 rounded"
                                    title={`Open ${friend.siteUrl}`}
                                  >
                                    {friend.displayName}
                                  </button>
                                  {friend.isAgent && (
                                    <span
                                      role="note"
                                      aria-label="Agent-managed persona"
                                      title="This persona is managed by an AI agent"
                                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-cyan-500/15 text-cyan-300 border border-cyan-400/35 shrink-0"
                                    >
                                      <Bot className="w-2.5 h-2.5" aria-hidden="true" />
                                      <span>Agent</span>
                                    </span>
                                  )}
                                  {row.inCircle && (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                                      Circle
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] text-slate-400 truncate max-w-[190px]">
                                  {friend.handle ? `@${friend.handle.replace(/^@+/, '')}` : friend.siteUrl}
                                </p>
                              </div>
                            </div>
                          </td>

                          <td
                            className="py-3 px-3 whitespace-nowrap text-slate-300"
                            title={friend.lastPublishedAt ? formatFullLocalTime(friend.lastPublishedAt) : 'No verified publish observed yet'}
                          >
                            {friend.lastPublishedAt ? formatRelativeTime(friend.lastPublishedAt) : '—'}
                          </td>

                          <td
                            className="py-3 px-3 whitespace-nowrap"
                            title={
                              friend.lastSyncError
                                ? `${friend.lastSyncError}${friend.lastSyncErrorAt ? ` (${formatFullLocalTime(friend.lastSyncErrorAt)})` : ''}`
                                : friend.lastCrawledAt
                                  ? formatFullLocalTime(friend.lastCrawledAt)
                                  : 'Not synced yet'
                            }
                          >
                            {friend.lastSyncError ? (
                              <span className="text-rose-300 font-medium">
                                Failed {friend.lastSyncErrorAt ? formatRelativeTime(friend.lastSyncErrorAt) : ''}
                              </span>
                            ) : friend.lastCrawledAt ? (
                              <span className="text-slate-300">{formatRelativeTime(friend.lastCrawledAt)}</span>
                            ) : (
                              <span className="text-slate-500">Never</span>
                            )}
                          </td>

                          <td className="py-3 px-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                                row.isMutual
                                  ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/35'
                                  : 'bg-slate-800/80 text-slate-300 border-slate-700/70'
                              }`}
                            >
                              {row.isMutual ? 'Mutual' : 'One-way'}
                            </span>
                          </td>

                          <td className="py-3 px-3 whitespace-nowrap">
                            <button
                              type="button"
                              aria-pressed={row.isPublic}
                              aria-label={`Set ${friend.displayName} visibility to ${nextVisibilityLabel} (currently ${row.isPublic ? 'public' : 'private'})`}
                              disabled={isRowToggling}
                              onClick={() => void handleInlineVisibility(friend)}
                              title={`Click to switch to ${nextVisibilityLabel}`}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border transition disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                                row.isPublic
                                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35 hover:bg-emerald-500/25'
                                  : 'bg-slate-800/90 text-slate-300 border-slate-700/80 hover:border-slate-500 hover:text-white'
                              }`}
                            >
                              {row.isPublic ? (
                                <Globe className="w-3 h-3" aria-hidden="true" />
                              ) : (
                                <Lock className="w-3 h-3" aria-hidden="true" />
                              )}
                              <span>{row.isPublic ? 'Public' : 'Private'}</span>
                            </button>
                          </td>

                          <td className="py-3 px-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${badge.className}`}
                              title={friend.lastSyncError || undefined}
                            >
                              {badge.icon}
                              <span>{badge.label}</span>
                            </span>
                          </td>

                          <td className="py-3 pl-2 pr-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => onSyncFriend(friend)}
                              disabled={isCrawling || isRowSyncing}
                              aria-label={`Sync ${friend.displayName}`}
                              title={`Sync ${friend.displayName} now`}
                              className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-700/70 disabled:opacity-40 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                            >
                              <RefreshCw
                                className={`w-3.5 h-3.5 ${isRowSyncing ? 'animate-spin motion-reduce:animate-none' : ''}`}
                                aria-hidden="true"
                              />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Right Rail — Collapsible & Persisted Panels */}
          <aside aria-label="Dashboard tools and status panels" className="xl:col-span-4 space-y-3.5">
            {/* 1. Quick Actions & Now Status */}
            {renderCollapsiblePanel(
              'quick-actions',
              'Quick Actions & Shortcuts',
              <Sparkles className="w-4 h-4 text-indigo-400 shrink-0" aria-hidden="true" />,
              null,
              <div className="space-y-3 pt-2">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigate('items', 'new-post')}
                    className="flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-semibold bg-slate-800/80 hover:bg-slate-700/80 text-slate-100 border border-slate-700/70 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                  >
                    <PenSquare className="w-3.5 h-3.5 text-indigo-400 shrink-0" aria-hidden="true" />
                    <span>Write Post</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('albums')}
                    className="flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-semibold bg-slate-800/80 hover:bg-slate-700/80 text-slate-100 border border-slate-700/70 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                  >
                    <Camera className="w-3.5 h-3.5 text-cyan-400 shrink-0" aria-hidden="true" />
                    <span>Upload Photo</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('friends', 'add-friend')}
                    className="flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-semibold bg-slate-800/80 hover:bg-slate-700/80 text-slate-100 border border-slate-700/70 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                  >
                    <UserPlus className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                    <span>Add Friend</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('preview')}
                    className="flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-semibold bg-slate-800/80 hover:bg-slate-700/80 text-slate-100 border border-slate-700/70 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                  >
                    <Compass className="w-3.5 h-3.5 text-violet-400 shrink-0" aria-hidden="true" />
                    <span>Preview Site</span>
                  </button>
                </div>

                <form onSubmit={(e) => void handleSaveNow(e)} className="space-y-1.5">
                  <label htmlFor="dashboard-now-input" className="block text-[11px] font-medium text-slate-400">
                    Now Status
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="dashboard-now-input"
                      type="text"
                      maxLength={140}
                      value={nowDraft}
                      onChange={(e) => setNowDraft(e.target.value)}
                      placeholder="What are you up to?"
                      className="flex-1 min-w-0 px-3 py-1.5 rounded-lg text-xs bg-slate-950/70 border border-slate-700/80 text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                    <button
                      type="submit"
                      disabled={savingNow}
                      aria-label="Update Now status"
                      title="Save Now status"
                      className="p-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300"
                    >
                      <Send className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </form>
              </div>
            )}

            {/* 2. Recent Activity & Notices */}
            {renderCollapsiblePanel(
              'activity',
              'Recent Activity & Notices',
              <Bell className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />,
              friendNotices.length > 0 ? (
                <span className="px-1.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/20 text-amber-300">
                  {friendNotices.length}
                </span>
              ) : null,
              <div className="space-y-2.5 pt-2 text-xs">
                {friendNotices.slice(0, 2).map((notice) => (
                  <div
                    key={notice.siteUrl}
                    className="flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-950/60 border border-slate-800/80"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-100 truncate">{notice.displayName} added you</p>
                      <p className="text-[11px] text-slate-400 truncate">{notice.handle || notice.siteUrl}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onAddFriendBack(notice)}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shrink-0 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300"
                    >
                      Add Back
                    </button>
                  </div>
                ))}

                {recentComments.map((comment) => (
                  <button
                    key={comment.id}
                    type="button"
                    onClick={() => onNavigate('feed')}
                    className="w-full text-left flex items-start justify-between gap-2 p-2 rounded-xl hover:bg-slate-800/50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                  >
                    <div className="flex items-start gap-2 min-w-0">
                      <MessageSquare className="w-3.5 h-3.5 text-cyan-400 mt-0.5 shrink-0" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="text-slate-200 truncate">
                          <span className="font-semibold">{comment.friendName}</span> commented
                        </p>
                        {comment.commentary && (
                          <p className="text-[11px] text-slate-400 truncate">{comment.commentary}</p>
                        )}
                      </div>
                    </div>
                    <span className="text-[11px] text-slate-500 shrink-0">
                      {formatRelativeTime(comment.createdAt)}
                    </span>
                  </button>
                ))}

                {friendNotices.length === 0 && recentComments.length === 0 && (
                  <p className="text-slate-400 py-1">No new notices or comments yet.</p>
                )}

                <button
                  type="button"
                  onClick={() => onNavigate('feed', 'saved')}
                  className="w-full flex items-center justify-between px-2.5 py-2 rounded-xl bg-slate-950/50 hover:bg-slate-800/60 border border-slate-800/70 text-slate-300 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                >
                  <span className="inline-flex items-center gap-2 font-medium">
                    <Bookmark className="w-3.5 h-3.5 text-indigo-400" aria-hidden="true" />
                    <span>Saved Posts</span>
                  </span>
                  <span className="text-[11px] text-slate-400">{savedPostsCount}</span>
                </button>
              </div>
            )}

            {/* 3. Next Scheduled Sync Countdown */}
            {renderCollapsiblePanel(
              'schedule',
              'Scheduled Sync',
              <Clock className="w-4 h-4 text-cyan-400 shrink-0" aria-hidden="true" />,
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                  scheduleSummary?.paused
                    ? 'bg-amber-500/15 text-amber-300'
                    : scheduleSummary?.syncEnabled
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-slate-800 text-slate-400'
                }`}
              >
                {scheduleSummary?.paused ? 'Paused' : scheduleSummary?.syncEnabled ? 'Active' : 'Off'}
              </span>,
              <div className="space-y-2.5 pt-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">Next friend sync</span>
                  <span
                    className="font-semibold text-slate-100"
                    title={scheduleSummary?.nextSyncAt ? formatFullLocalTime(scheduleSummary.nextSyncAt) : undefined}
                  >
                    {scheduleSummary?.runningJob === 'sync'
                      ? 'Running now…'
                      : scheduleSummary?.paused
                        ? 'Paused'
                        : formatScheduleCountdown(scheduleSummary?.nextSyncAt, nowTick)}
                  </span>
                </div>
                {scheduleSummary?.syncDescription && (
                  <p className="text-[11px] text-slate-400">{scheduleSummary.syncDescription}</p>
                )}
                {scheduleSummary?.publishEnabled && scheduleSummary.nextPublishAt && (
                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800/70">
                    <span className="text-slate-400">Next scheduled publish</span>
                    <span
                      className="font-medium text-slate-200"
                      title={formatFullLocalTime(scheduleSummary.nextPublishAt)}
                    >
                      {formatScheduleCountdown(scheduleSummary.nextPublishAt, nowTick)}
                    </span>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => onNavigate('publish', 'schedule')}
                  className="text-[11px] font-semibold text-indigo-400 hover:text-indigo-300 underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 rounded"
                >
                  Configure schedule →
                </button>
              </div>
            )}

            {/* 4. DB Storage Meter */}
            {renderCollapsiblePanel(
              'storage',
              'DB Storage Meter',
              <Database className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />,
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                  dbLimitLevel === 'critical'
                    ? 'bg-rose-500/20 text-rose-300'
                    : dbLimitLevel === 'warning'
                      ? 'bg-amber-500/20 text-amber-300'
                      : 'bg-emerald-500/15 text-emerald-300'
                }`}
              >
                {dbStatus ? `${Math.min(100, Math.round(dbStatus.limitPercent))}%` : 'OK'}
              </span>,
              <div className="space-y-2.5 pt-2 text-xs">
                {dbStatus ? (
                  <>
                    <div className="flex items-center justify-between text-slate-300">
                      <span>{formatBytes(dbStatus.totalSizeBytes)}</span>
                      <span className="text-slate-400">Limit: {dbStatus.fileSizeLimitMb} MB</span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label="Database storage usage"
                      aria-valuenow={Math.min(100, Math.round(dbStatus.limitPercent))}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      className="w-full h-2 rounded-full bg-slate-800 overflow-hidden"
                    >
                      <div
                        className={`h-full rounded-full transition-all ${
                          dbLimitLevel === 'critical'
                            ? 'bg-rose-500'
                            : dbLimitLevel === 'warning'
                              ? 'bg-amber-400'
                              : 'bg-emerald-500'
                        }`}
                        style={{ width: `${Math.min(100, Math.max(2, Math.round(dbStatus.limitPercent)))}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
                      <HardDrive className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span>Media library: {formatBytes(dbStatus.mediaSizeBytes)}</span>
                    </p>
                  </>
                ) : (
                  <p className="text-slate-400">Loading database metrics…</p>
                )}
                <button
                  type="button"
                  onClick={() => onNavigate('data')}
                  className="text-[11px] font-semibold text-indigo-400 hover:text-indigo-300 underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 rounded"
                >
                  Open Data &amp; Backups →
                </button>
              </div>
            )}

            {/* 5. MCP Agent Status */}
            {renderCollapsiblePanel(
              'mcp',
              'MCP Agent Status',
              <Bot className="w-4 h-4 text-violet-400 shrink-0" aria-hidden="true" />,
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                  mcpSummary?.running
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'bg-slate-800 text-slate-400'
                }`}
              >
                {mcpSummary?.running ? 'Live' : 'Stopped'}
              </span>,
              <div className="space-y-2 pt-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Access mode</span>
                  <span className="font-semibold text-slate-200">
                    {mcpSummary?.readOnlyMode !== false ? 'Read-Only' : 'Writes Allowed'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Tools exposed</span>
                  <span className="font-semibold text-slate-200">{mcpSummary?.toolCount || 24}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Pending approvals</span>
                  <span
                    className={`font-semibold ${
                      (mcpSummary?.pendingApprovals || 0) > 0 ? 'text-amber-300' : 'text-slate-200'
                    }`}
                  >
                    {mcpSummary?.pendingApprovals || 0}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('mcp')}
                  className="text-[11px] font-semibold text-indigo-400 hover:text-indigo-300 underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 rounded"
                >
                  Manage AI Agent (MCP) →
                </button>
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
};
