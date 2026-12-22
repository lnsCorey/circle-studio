import React, { useState } from 'react';
import { renderMarkdown } from '../shared/markdown';
import {
  ChevronLeft,
  ChevronRight,
  Compass,
  ExternalLink,
  Globe,
  Loader2,
  RefreshCw,
  Search,
  Shuffle,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';

export interface CommunityHubView {
  url: string;
  title: string;
  addedAt: string;
  listMe: boolean;
  state: 'not-listed' | 'listed' | 'blocked' | 'key-changed' | 'error';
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
  lastError?: string;
  extensions?: Array<{ id: string; version: string; apiVersion: number }>;
}

export interface CommunityLookupView {
  url: string;
  title: string;
  description: string;
  bannerUrl: string;
  memberCount: number;
  hubCount: number;
  joinPolicy: 'approval' | 'open';
  publicDirectory: boolean;
  publicSearch: boolean;
  extensions: Array<{ id: string; version: string; apiVersion: number }>;
}

export interface CommunityMemberViewItem {
  did: string;
  siteUrl: string;
  entryType: 'member' | 'hub';
  handle: string;
  displayName: string;
  tagline: string;
  bio: string;
  location: string;
  avatarUrl: string;
  bannerUrl: string;
  interests: string[];
  visibility: string;
  webringOptIn: boolean;
  joinedAt: string;
}

interface CommunitiesPanelProps {
  communities: CommunityHubView[];
  sitePublished: boolean;
  friendSiteUrls: Set<string>;
  onLookup: (url: string) => Promise<CommunityLookupView>;
  onJoin: (
    url: string,
    opts: { visibility: 'private' | 'members' | 'public'; webringOptIn: boolean; message: string }
  ) => Promise<unknown>;
  onSetVisibility: (url: string, visibility: 'private' | 'members' | 'public', webringOptIn: boolean) => Promise<unknown>;
  onLeave: (url: string) => Promise<unknown>;
  onRemove: (url: string, options?: { force?: boolean }) => Promise<unknown>;
  onRefreshStatus: (url: string) => Promise<CommunityHubView | unknown>;
  onNavigate: (url: string, dir: 'next' | 'prev' | 'random', fromDid?: string) => Promise<{
    member: CommunityMemberViewItem;
    position: number;
    total: number;
  }>;
  onListMembers: (url: string, opts: { q?: string; type?: 'member' | 'hub' | 'all' }) => Promise<{
    total: number;
    members: CommunityMemberViewItem[];
  }>;
  onAddFriend: (member: CommunityMemberViewItem) => Promise<void>;
  onLaunchHub: (url: string, targetPath?: string) => void;
  onOpenExternal: (url: string) => void;
  onOpenHubFeed: (hubUrl: string) => void;
  onNotify: (msg: string) => void;
}

export const CommunitiesPanel: React.FC<CommunitiesPanelProps> = ({
  communities,
  sitePublished,
  friendSiteUrls,
  onLookup,
  onJoin,
  onSetVisibility,
  onLeave,
  onRemove,
  onRefreshStatus,
  onNavigate,
  onListMembers,
  onAddFriend,
  onLaunchHub,
  onOpenExternal,
  onOpenHubFeed,
  onNotify,
}) => {
  // Join form state
  const [joinUrl, setJoinUrl] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupInfo, setLookupInfo] = useState<CommunityLookupView | null>(null);
  const [lookupError, setLookupError] = useState('');
  const [joinVisibility, setJoinVisibility] = useState<'private' | 'members' | 'public'>('members');
  const [joinWebringOptIn, setJoinWebringOptIn] = useState(false);
  const [joinMessage, setJoinMessage] = useState('');
  const [joining, setJoining] = useState(false);

  // Per-community busy & browser state
  const [busyUrl, setBusyUrl] = useState<string | null>(null);
  const [browsingHub, setBrowsingHub] = useState<{
    url: string;
    title: string;
    member: CommunityMemberViewItem;
    position: number;
    total: number;
  } | null>(null);
  const [memberListModal, setMemberListModal] = useState<{
    url: string;
    title: string;
    query: string;
    type: 'member' | 'hub';
    loading: boolean;
    total: number;
    members: CommunityMemberViewItem[];
  } | null>(null);

  const handleLookup = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = joinUrl.trim();
    if (!trimmed) return;
    setLookingUp(true);
    setLookupError('');
    setLookupInfo(null);
    try {
      const info = await onLookup(trimmed);
      setLookupInfo(info);
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : String(err));
    } finally {
      setLookingUp(false);
    }
  };

  const handleJoinSubmit = async () => {
    if (!lookupInfo) return;
    setJoining(true);
    try {
      await onJoin(lookupInfo.url, {
        visibility: joinVisibility,
        webringOptIn: joinVisibility === 'private' ? false : joinWebringOptIn,
        message: joinMessage.trim(),
      });
      onNotify(
        lookupInfo.joinPolicy === 'open'
          ? `Joined ${lookupInfo.title}!`
          : `Sent join request to ${lookupInfo.title} (waiting for admin approval).`
      );
      setJoinUrl('');
      setLookupInfo(null);
      setJoinMessage('');
    } catch (err) {
      onNotify(`Could not join: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setJoining(false);
    }
  };

  const runNav = async (hubUrl: string, hubTitle: string, dir: 'next' | 'prev' | 'random', fromDid?: string) => {
    setBusyUrl(hubUrl);
    try {
      const res = await onNavigate(hubUrl, dir, fromDid);
      setBrowsingHub({
        url: hubUrl,
        title: hubTitle,
        member: res.member,
        position: res.position,
        total: res.total,
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyUrl(null);
    }
  };

  const openMembers = async (hubUrl: string, hubTitle: string, type: 'member' | 'hub' = 'member', query = '') => {
    setMemberListModal({ url: hubUrl, title: hubTitle, query, type, loading: true, total: 0, members: [] });
    try {
      const res = await onListMembers(hubUrl, { q: query || undefined, type });
      setMemberListModal({
        url: hubUrl,
        title: hubTitle,
        query,
        type,
        loading: false,
        total: res.total,
        members: res.members,
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err));
      setMemberListModal(null);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div>
        <h2 className="text-2xl font-bold flex items-center gap-2.5">
          <Compass className="w-6 h-6 text-indigo-400" />
          Webring Communities
        </h2>
        <p className="text-sm text-slate-400 mt-1">
          Join Webring Hub communities with signed Ed25519 requests, choose who can see you, browse
          members privately in Studio, or opt into a community's <strong>Webring Kiosk</strong> and
          script-free site bar.
        </p>
      </div>

      {/* Join a Community Card */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
        <h3 className="font-bold text-base">Join a Community</h3>
        <form onSubmit={handleLookup} className="flex flex-wrap gap-2">
          <input
            type="url"
            value={joinUrl}
            onChange={(e) => setJoinUrl(e.target.value)}
            placeholder="https://techhub.lines2code.com"
            className="flex-1 min-w-[240px] px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white"
            required
          />
          <button
            type="submit"
            disabled={lookingUp || !joinUrl.trim()}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
          >
            {lookingUp ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
            Look up
          </button>
        </form>

        {lookupError && (
          <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-500/40 text-xs text-rose-200">
            {lookupError}
          </div>
        )}

        {lookupInfo && (
          <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h4 className="font-bold text-base text-white">{lookupInfo.title}</h4>
                <p className="text-xs text-slate-400 mt-0.5">{lookupInfo.description}</p>
              </div>
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-200">
                  {lookupInfo.memberCount} member{lookupInfo.memberCount === 1 ? '' : 's'}
                </span>
                {lookupInfo.hubCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300">
                    {lookupInfo.hubCount} sister hub{lookupInfo.hubCount === 1 ? '' : 's'}
                  </span>
                )}
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300">
                  {lookupInfo.joinPolicy === 'open' ? 'Open join' : 'Approval required'}
                </span>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-300">Who can see you in this community</div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs">
                {(
                  [
                    ['members', 'Members (recommended)', 'Other members can find and browse your profile inside Studio.'],
                    ['public', 'Public', 'Also listed on the community public page and eligible for the open-web site bar.'],
                    ['private', 'Private', "Only the admin sees you. You're counted, but can't browse other members."],
                  ] as const
                ).map(([level, label, desc]) => (
                  <label
                    key={level}
                    className={`p-3 rounded-xl border cursor-pointer transition ${
                      joinVisibility === level
                        ? 'bg-indigo-600/15 border-indigo-500/60 text-white'
                        : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-semibold">
                      <input
                        type="radio"
                        name="joinVisibility"
                        checked={joinVisibility === level}
                        onChange={() => {
                          setJoinVisibility(level);
                          if (level === 'private') setJoinWebringOptIn(false);
                        }}
                      />
                      {label}
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">{desc}</p>
                  </label>
                ))}
              </div>
            </div>

            {joinVisibility !== 'private' && (
              <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={joinWebringOptIn}
                  onChange={(e) => setJoinWebringOptIn(e.target.checked)}
                  className="accent-indigo-500"
                />
                <span>
                  Opt into this community&apos;s <strong>Webring Kiosk</strong>
                  {joinVisibility === 'public' ? ' and show the script-free site bar on my published site' : ''}
                </span>
              </label>
            )}

            {lookupInfo.joinPolicy === 'approval' && (
              <div>
                <label className="block text-xs text-slate-300 mb-1">Optional note to the community admin</label>
                <input
                  type="text"
                  maxLength={500}
                  value={joinMessage}
                  onChange={(e) => setJoinMessage(e.target.value)}
                  placeholder="Hi! Excited to join the community…"
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              {!sitePublished && (
                <span className="text-xs text-amber-300">
                  Publish your site first — the community verifies your live signed profile.
                </span>
              )}
              <button
                type="button"
                disabled={!sitePublished || joining}
                onClick={() => void handleJoinSubmit()}
                className="ml-auto px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
              >
                {joining && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {lookupInfo.joinPolicy === 'open' ? 'Join Community' : 'Request to Join'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Joined & Saved Communities */}
      <div className="space-y-4">
        <h3 className="font-bold text-lg">Your Communities ({communities.length})</h3>
        {communities.length === 0 ? (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center text-xs text-slate-400">
            You haven&apos;t joined any Webring Communities yet. Look up a Hub address above to get started.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4">
            {communities.map((c) => {
              const status = c.membership || (c.listMe ? 'member' : 'none');
              const vis = c.visibility || 'members';
              const canBrowse = status === 'member' && vis !== 'private';
              const hasExt = (id: string) => Boolean(c.extensions?.some((e) => e.id === id));
              const isBusy = busyUrl === c.url;

              return (
                <div key={c.url} className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="font-bold text-base text-white">{c.title}</h4>
                        <span
                          className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                            status === 'member'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : status === 'pending'
                                ? 'bg-amber-500/20 text-amber-300'
                                : 'bg-slate-800 text-slate-400'
                          }`}
                        >
                          {status === 'member'
                            ? 'Member'
                            : status === 'pending'
                              ? 'Pending approval'
                              : status === 'rejected'
                                ? 'Declined'
                                : status === 'removed'
                                  ? 'Left'
                                  : 'Not joined'}
                        </span>
                        {typeof c.memberCount === 'number' && (
                          <span className="text-[11px] text-slate-400">
                            {c.memberCount} member{c.memberCount === 1 ? '' : 's'}
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-mono text-slate-400 mt-0.5">{c.url}</p>
                      {c.lastError && (
                        <p className="text-xs text-amber-300 mt-1 break-words">
                          {c.lastError}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={async () => {
                          setBusyUrl(c.url);
                          try {
                            const updated = (await onRefreshStatus(c.url)) as CommunityHubView | undefined;
                            if (updated?.lastError) {
                              onNotify(updated.lastError);
                            } else {
                              onNotify(`Refreshed ${c.title}.`);
                            }
                          } catch (err) {
                            onNotify(err instanceof Error ? err.message : String(err));
                          } finally {
                            setBusyUrl(null);
                          }
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs flex items-center gap-1"
                        title="Refresh membership status and community info"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} /> Refresh
                      </button>
                      {(status === 'member' || status === 'pending') && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            if (!window.confirm(`Leave ${c.title}? Your listing will be removed from this community.`)) return;
                            setBusyUrl(c.url);
                            try {
                              await onLeave(c.url);
                              onNotify(`Left ${c.title}.`);
                            } catch (err) {
                              const msg = err instanceof Error ? err.message : String(err);
                              if (
                                window.confirm(
                                  `Could not reach ${c.title} (${msg}).\n\nRemove this community from Studio locally anyway?`
                                )
                              ) {
                                await onRemove(c.url, { force: true });
                                onNotify(`Removed ${c.title} from Studio.`);
                              } else {
                                onNotify(msg);
                              }
                            } finally {
                              setBusyUrl(null);
                            }
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-rose-950/50 hover:bg-rose-900/60 border border-rose-500/30 text-rose-200 text-xs"
                        >
                          Leave
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={async () => {
                          const needsForce = status === 'member' || status === 'pending' || c.listMe;
                          if (
                            needsForce &&
                            !window.confirm(
                              `Remove ${c.title} from Studio without contacting the server?\n\nUse this if the community is offline or no longer exists.`
                            )
                          ) {
                            return;
                          }
                          setBusyUrl(c.url);
                          try {
                            await onRemove(c.url, { force: needsForce });
                            onNotify(`Removed ${c.title} from Studio.`);
                          } catch (err) {
                            onNotify(err instanceof Error ? err.message : String(err));
                          } finally {
                            setBusyUrl(null);
                          }
                        }}
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-950/60 text-slate-400 hover:text-rose-300"
                        title={
                          status === 'member' || status === 'pending'
                            ? 'Remove from Studio locally (use if server is offline)'
                            : 'Remove from list'
                        }
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Visibility & Webring opt-in controls */}
                  {(status === 'member' || status === 'pending') && (
                    <div className="flex flex-wrap items-center gap-3 p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs">
                      <label className="flex items-center gap-2 text-slate-300">
                        <span>Visibility:</span>
                        <select
                          value={vis}
                          disabled={isBusy}
                          onChange={async (e) => {
                            const nextVis = e.target.value as 'private' | 'members' | 'public';
                            setBusyUrl(c.url);
                            try {
                              await onSetVisibility(c.url, nextVis, nextVis === 'private' ? false : Boolean(c.webringOptIn));
                              onNotify(`Updated visibility on ${c.title} to ${nextVis}.`);
                            } catch (err) {
                              onNotify(err instanceof Error ? err.message : String(err));
                            } finally {
                              setBusyUrl(null);
                            }
                          }}
                          className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-white text-xs"
                        >
                          <option value="members">Members</option>
                          <option value="public">Public</option>
                          <option value="private">Private</option>
                        </select>
                      </label>

                      {vis !== 'private' && (
                        <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(c.webringOptIn)}
                            disabled={isBusy}
                            onChange={async (e) => {
                              setBusyUrl(c.url);
                              try {
                                await onSetVisibility(c.url, vis, e.target.checked);
                                onNotify(
                                  e.target.checked
                                    ? `Opted into ${c.title}'s Webring Kiosk${vis === 'public' ? ' & site bar' : ''}.`
                                    : `Opted out of ${c.title}'s Webring.`
                                );
                              } catch (err) {
                                onNotify(err instanceof Error ? err.message : String(err));
                              } finally {
                                setBusyUrl(null);
                              }
                            }}
                            className="accent-indigo-500"
                          />
                          <span>
                            Webring Kiosk{vis === 'public' ? ' + site bar' : ''}
                          </span>
                        </label>
                      )}
                    </div>
                  )}

                  {/* Navigation & Extension Launchers */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={!canBrowse || isBusy}
                      title={
                        status !== 'member'
                          ? 'Waiting for membership approval'
                          : vis === 'private'
                            ? "Private members can't browse. Choose Members to browse this community."
                            : 'Browse previous member'
                      }
                      onClick={() => void runNav(c.url, c.title, 'prev', browsingHub?.url === c.url ? browsingHub.member.did : undefined)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold flex items-center gap-1 disabled:opacity-40"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" /> Prev
                    </button>
                    <button
                      type="button"
                      disabled={!canBrowse || isBusy}
                      onClick={() => void runNav(c.url, c.title, 'random', browsingHub?.url === c.url ? browsingHub.member.did : undefined)}
                      className="px-2.5 py-1.5 rounded-lg bg-teal-600/20 hover:bg-teal-600/35 border border-teal-500/40 text-teal-200 text-xs font-semibold flex items-center gap-1 disabled:opacity-40"
                    >
                      <Shuffle className="w-3.5 h-3.5" /> Random
                    </button>
                    <button
                      type="button"
                      disabled={!canBrowse || isBusy}
                      onClick={() => void runNav(c.url, c.title, 'next', browsingHub?.url === c.url ? browsingHub.member.did : undefined)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold flex items-center gap-1 disabled:opacity-40"
                    >
                      Next <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={!canBrowse || isBusy}
                      onClick={() => void openMembers(c.url, c.title, 'member')}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs flex items-center gap-1 disabled:opacity-40"
                    >
                      <Users className="w-3.5 h-3.5" /> Members
                    </button>
                    {canBrowse && (c.hubCount || 0) > 0 && (
                      <button
                        type="button"
                        onClick={() => void openMembers(c.url, c.title, 'hub')}
                        className="px-2.5 py-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/30 text-indigo-200 text-xs flex items-center gap-1"
                      >
                        <Globe className="w-3.5 h-3.5" /> Sister Communities ({c.hubCount})
                      </button>
                    )}

                    <div className="flex flex-wrap items-center gap-1.5 ml-auto">
                      {hasExt('webring') && (
                        <button
                          type="button"
                          onClick={() => onLaunchHub(c.url, '/ext/webring/')}
                          className="px-2.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold flex items-center gap-1"
                        >
                          Webring Kiosk ↗
                        </button>
                      )}
                      {hasExt('webhook-sync') && (
                        <button
                          type="button"
                          onClick={() => onOpenHubFeed(c.url)}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs"
                        >
                          Hub Feed
                        </button>
                      )}
                      {hasExt('social') && (
                        <button
                          type="button"
                          onClick={() => onLaunchHub(c.url, '/ext/social/')}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs"
                        >
                          Social ↗
                        </button>
                      )}
                      {hasExt('groups') && (
                        <button
                          type="button"
                          onClick={() => onLaunchHub(c.url, '/ext/groups/')}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs"
                        >
                          Groups ↗
                        </button>
                      )}
                      {hasExt('library') && (
                        <button
                          type="button"
                          onClick={() => onLaunchHub(c.url, '/ext/library/')}
                          className="px-2.5 py-1.5 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-500/30 text-indigo-200 text-xs font-semibold"
                        >
                          Library ↗
                        </button>
                      )}
                      {hasExt('news') && (
                        <button
                          type="button"
                          onClick={() => onLaunchHub(c.url, '/ext/news/')}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs"
                        >
                          News ↗
                        </button>
                      )}
                      {hasExt('music-lab') && (
                        <button
                          type="button"
                          onClick={() => onLaunchHub(c.url, '/ext/music-lab/')}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs"
                        >
                          Music Lab ↗
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Live Member Browser Card (shown below Your Communities so nav controls stay in place) */}
      {browsingHub && (
        <div className="bg-slate-900 border border-indigo-500/40 rounded-2xl p-5 space-y-4 shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-indigo-400">
                {browsingHub.title} · member {browsingHub.position} of {browsingHub.total}
              </div>
              <h3 className="text-lg font-bold text-white mt-0.5">{browsingHub.member.displayName}</h3>
              <p className="text-xs text-slate-400 font-mono">{browsingHub.member.siteUrl}</p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={busyUrl === browsingHub.url}
                onClick={() => void runNav(browsingHub.url, browsingHub.title, 'prev', browsingHub.member.did)}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold flex items-center gap-1"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> Prev
              </button>
              <button
                type="button"
                disabled={busyUrl === browsingHub.url}
                onClick={() => void runNav(browsingHub.url, browsingHub.title, 'random', browsingHub.member.did)}
                className="px-2.5 py-1.5 rounded-lg bg-teal-600/25 hover:bg-teal-600/40 border border-teal-500/40 text-teal-200 text-xs font-semibold flex items-center gap-1"
              >
                <Shuffle className="w-3.5 h-3.5" /> Random
              </button>
              <button
                type="button"
                disabled={busyUrl === browsingHub.url}
                onClick={() => void runNav(browsingHub.url, browsingHub.title, 'next', browsingHub.member.did)}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold flex items-center gap-1"
              >
                Next <ChevronRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setBrowsingHub(null)}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-400"
              >
                Close
              </button>
            </div>
          </div>

          {browsingHub.member.tagline && (
            <p className="text-sm font-medium text-slate-200">{browsingHub.member.tagline}</p>
          )}
          {browsingHub.member.bio && (
            <div
              className="studio-prose text-xs text-slate-300 leading-relaxed"
              dangerouslySetInnerHTML={{ __html: renderMarkdown(browsingHub.member.bio) }}
            />
          )}
          {browsingHub.member.interests?.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {browsingHub.member.interests.map((tag) => (
                <span key={tag} className="px-2 py-0.5 rounded-full bg-slate-800 text-[11px] text-indigo-300">
                  #{tag}
                </span>
              ))}
            </div>
          )}

          <div className="flex flex-wrap gap-2 pt-1">
            {friendSiteUrls.has(browsingHub.member.siteUrl.replace(/\/+$/, '').toLowerCase()) ? (
              <span className="px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-semibold">
                Following ✓
              </span>
            ) : (
              <button
                type="button"
                onClick={() => void onAddFriend(browsingHub.member)}
                className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <UserPlus className="w-3.5 h-3.5" /> Follow
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenExternal(browsingHub.member.siteUrl)}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium flex items-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5" /> Visit Site
            </button>
          </div>
        </div>
      )}

      {/* Member / Sister Communities Directory Modal */}
      {memberListModal && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onKeyDown={(e) => { if (e.key === 'Escape') setMemberListModal(null); }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="member-list-modal-title"
            className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden"
          >
            <div className="p-4 border-b border-slate-800 flex items-center justify-between gap-2">
              <h3 id="member-list-modal-title" className="font-bold text-base text-white">
                {memberListModal.title} —{' '}
                {memberListModal.type === 'hub' ? 'Sister Communities' : `Members (${memberListModal.total})`}
              </h3>
              <button
                type="button"
                onClick={() => setMemberListModal(null)}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300"
              >
                Close ✕
              </button>
            </div>
            <div className="p-4 border-b border-slate-800 flex gap-2">
              <input
                type="search"
                aria-label="Search members by name, handle, or interest"
                value={memberListModal.query}
                onChange={(e) => setMemberListModal({ ...memberListModal, query: e.target.value })}
                placeholder="Search by name, handle, or interest…"
                className="flex-1 px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
              />
              <button
                type="button"
                onClick={() =>
                  void openMembers(memberListModal.url, memberListModal.title, memberListModal.type, memberListModal.query)
                }
                className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
              >
                Search
              </button>
            </div>
            <div className="p-4 overflow-y-auto space-y-2 text-xs">
              {memberListModal.loading ? (
                <div className="py-6 text-center text-slate-400">Loading…</div>
              ) : memberListModal.members.length === 0 ? (
                <div className="py-6 text-center text-slate-400">No results found.</div>
              ) : (
                memberListModal.members.map((m) => (
                  <div
                    key={m.did}
                    className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-white truncate">{m.displayName}</div>
                      <div className="text-[11px] font-mono text-slate-400 truncate">{m.siteUrl}</div>
                      {m.tagline && <div className="text-[11px] text-slate-400 mt-0.5">{m.tagline}</div>}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {m.entryType === 'hub' ? (
                        <button
                          type="button"
                          onClick={() => {
                            setJoinUrl(m.siteUrl);
                            setMemberListModal(null);
                            void onLookup(m.siteUrl).then(setLookupInfo).catch(() => undefined);
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
                        >
                          Look up &amp; Join
                        </button>
                      ) : friendSiteUrls.has(m.siteUrl.replace(/\/+$/, '').toLowerCase()) ? (
                        <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-300 text-[11px]">
                          Friend ✓
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void onAddFriend(m)}
                          className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
                        >
                          + Add Friend
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenExternal(m.siteUrl)}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs"
                      >
                        Visit ↗
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
