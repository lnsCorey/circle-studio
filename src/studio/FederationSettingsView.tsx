import React, { useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Globe,
  KeyRound,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { BridgeTrustDisclosureBanner, TrustBadge } from './TrustBadge';

export interface BlueskySettingsView {
  enabled: boolean;
  handle: string;
  pdsUrl: string;
  did: string;
  defaultCrossPost: boolean;
  pullRepliesOnSync: boolean;
  hasAppPassword: boolean;
}

export interface ActivityPubSettingsView {
  enabled: boolean;
  handle: string;
  mailboxHubUrl: string;
  inboxUrl: string;
  defaultCrossPost: boolean;
  rsaPublicKeyPem: string;
  hasRsaPrivateKey: boolean;
}

export interface ActivityPubFollowerView {
  actorId: string;
  inboxUrl: string;
  handle: string;
  displayName: string;
  followedAt: string;
}

export interface FederatedSyndicationView {
  itemId: string;
  network: 'bluesky' | 'activitypub';
  externalUri: string;
  externalCid: string;
  webUrl: string;
  postedAt: string;
  lastError: string;
}

export interface FederatedReplyView {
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
}

export interface FederationSettingsViewProps {
  settings: BlueskySettingsView;
  apSettings: ActivityPubSettingsView;
  apFollowers: ActivityPubFollowerView[];
  syndications: FederatedSyndicationView[];
  replies: FederatedReplyView[];
  onSave: (patch: {
    enabled?: boolean;
    handle?: string;
    pdsUrl?: string;
    defaultCrossPost?: boolean;
    pullRepliesOnSync?: boolean;
    appPassword?: string;
  }) => Promise<void>;
  onTest: (override: { handle: string; pdsUrl: string; appPassword?: string }) => Promise<{
    ok: boolean;
    did?: string;
    handle?: string;
    message: string;
  }>;
  onClear: () => Promise<void>;
  onPullReplies: () => Promise<void>;
  onOpenExternal: (url: string) => void;
  onReplyToBluesky: (params: {
    itemId: string;
    text: string;
    rootUri: string;
    rootCid: string;
    parentUri: string;
    parentCid: string;
  }) => Promise<boolean>;
  onSaveAp: (patch: {
    enabled?: boolean;
    handle?: string;
    mailboxHubUrl?: string;
    defaultCrossPost?: boolean;
  }) => Promise<void>;
  onRegisterApMailbox: (params: { mailboxHubUrl: string; handle: string }) => Promise<{
    ok: boolean;
    inboxUrl?: string;
    message: string;
  }>;
  onClearAp: () => Promise<void>;
  onPullApMailbox: () => Promise<{ ok: boolean; processed: number; newFollowers: number; newReplies: number; error?: string }>;
  onReplyToActivityPub: (params: { itemId: string; text: string; inReplyTo: string }) => Promise<boolean>;
}

const MASKED_PASS_PLACEHOLDER = '••••••••••••';

export const FederationSettingsView: React.FC<FederationSettingsViewProps> = ({
  settings,
  apSettings,
  apFollowers,
  syndications,
  replies,
  onSave,
  onTest,
  onClear,
  onPullReplies,
  onOpenExternal,
  onReplyToBluesky,
  onSaveAp,
  onRegisterApMailbox,
  onClearAp,
  onPullApMailbox,
  onReplyToActivityPub,
}) => {
  const [handle, setHandle] = useState(settings.handle || '');
  const [pdsUrl, setPdsUrl] = useState(settings.pdsUrl || 'https://bsky.social');
  const [appPassword, setAppPassword] = useState(settings.hasAppPassword ? MASKED_PASS_PLACEHOLDER : '');
  const [defaultCrossPost, setDefaultCrossPost] = useState(settings.defaultCrossPost);
  const [pullRepliesOnSync, setPullRepliesOnSync] = useState(settings.pullRepliesOnSync);
  // ActivityPub (Phase E2)
  const [apHandle, setApHandle] = useState(apSettings.handle || '');
  const [apHubUrl, setApHubUrl] = useState(apSettings.mailboxHubUrl || '');
  const [apDefaultCrossPost, setApDefaultCrossPost] = useState(apSettings.defaultCrossPost);
  const [busy, setBusy] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [replyTargetId, setReplyTargetId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState('');

  const isConnected = settings.enabled && settings.hasAppPassword && Boolean(settings.handle);
  const isApConnected = apSettings.enabled && apSettings.hasRsaPrivateKey && Boolean(apSettings.inboxUrl);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('save');
    setStatusNotice(null);
    try {
      await onSave({
        enabled: Boolean(handle.trim() && (appPassword.trim() || settings.hasAppPassword)),
        handle: handle.trim().replace(/^@/, ''),
        pdsUrl: pdsUrl.trim() || 'https://bsky.social',
        defaultCrossPost,
        pullRepliesOnSync,
        ...(appPassword && appPassword !== MASKED_PASS_PLACEHOLDER ? { appPassword: appPassword.trim() } : {}),
      });
      setStatusNotice({ kind: 'ok', text: 'Bluesky federation settings saved (App Password sealed in OS keychain).' });
    } catch (err) {
      setStatusNotice({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const handleTest = async () => {
    setBusy('test');
    setStatusNotice(null);
    try {
      const res = await onTest({
        handle: handle.trim().replace(/^@/, ''),
        pdsUrl: pdsUrl.trim() || 'https://bsky.social',
        ...(appPassword && appPassword !== MASKED_PASS_PLACEHOLDER ? { appPassword: appPassword.trim() } : {}),
      });
      setStatusNotice({ kind: res.ok ? 'ok' : 'error', text: res.message });
    } catch (err) {
      setStatusNotice({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const handleDisconnect = async () => {
    const ok = window.confirm('Disconnect Bluesky and erase the sealed App Password from this persona?');
    if (!ok) return;
    setBusy('clear');
    setStatusNotice(null);
    try {
      await onClear();
      setHandle('');
      setAppPassword('');
      setDefaultCrossPost(false);
      setStatusNotice({ kind: 'ok', text: 'Disconnected Bluesky and wiped sealed App Password.' });
    } finally {
      setBusy(null);
    }
  };

  const handlePull = async () => {
    setBusy('pull');
    setStatusNotice(null);
    try {
      await onPullReplies();
      setStatusNotice({ kind: 'ok', text: 'Checked Bluesky threads for new replies.' });
    } catch (err) {
      setStatusNotice({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const handleSendReply = async (rep: FederatedReplyView) => {
    if (!replyDraft.trim()) return;
    setBusy(`reply:${rep.id}`);
    try {
      const ok =
        rep.network === 'activitypub'
          ? await onReplyToActivityPub({
              itemId: rep.itemId,
              text: replyDraft.trim(),
              inReplyTo: rep.externalUri,
            })
          : await onReplyToBluesky({
              itemId: rep.itemId,
              text: replyDraft.trim(),
              rootUri: rep.rootUri,
              rootCid: rep.rootCid,
              parentUri: rep.externalUri,
              parentCid: rep.externalCid,
            });
      if (ok) {
        setReplyDraft('');
        setReplyTargetId(null);
        setStatusNotice({
          kind: 'ok',
          text: `Sent reply to @${rep.authorHandle} on ${rep.network === 'activitypub' ? 'Fediverse' : 'Bluesky'}.`,
        });
      }
    } finally {
      setBusy(null);
    }
  };

  const handleRegisterAp = async () => {
    setBusy('ap-register');
    setStatusNotice(null);
    try {
      const res = await onRegisterApMailbox({
        mailboxHubUrl: apHubUrl.trim(),
        handle: apHandle.trim().toLowerCase().replace(/[^a-z0-9-]/g, ''),
      });
      setStatusNotice({ kind: res.ok ? 'ok' : 'error', text: res.message });
    } catch (err) {
      setStatusNotice({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const handleSaveAp = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('ap-save');
    setStatusNotice(null);
    try {
      await onSaveAp({
        enabled: true,
        handle: apHandle.trim().toLowerCase().replace(/[^a-z0-9-]/g, ''),
        mailboxHubUrl: apHubUrl.trim().replace(/\/+$/, ''),
        defaultCrossPost: apDefaultCrossPost,
      });
      setStatusNotice({
        kind: 'ok',
        text: 'ActivityPub settings saved (RSA-2048 HTTP-Signature keypair sealed in OS keychain). Re-publish your site to update api/actor.json.',
      });
    } catch (err) {
      setStatusNotice({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const handlePullAp = async () => {
    setBusy('ap-pull');
    setStatusNotice(null);
    try {
      const res = await onPullApMailbox();
      setStatusNotice({
        kind: res.ok ? 'ok' : 'error',
        text: res.ok
          ? `Pulled ${res.processed} envelope(s) from Passive Mailbox (${res.newFollowers} new follower(s), ${res.newReplies} reply/replies).`
          : res.error || 'Mailbox pull failed.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleDisconnectAp = async () => {
    const ok = window.confirm('Disable ActivityPub and erase the sealed RSA-2048 HTTP-Signature key from this persona?');
    if (!ok) return;
    setBusy('ap-clear');
    try {
      await onClearAp();
      setApHandle('');
      setApHubUrl('');
      setApDefaultCrossPost(false);
      setStatusNotice({ kind: 'ok', text: 'ActivityPub disconnected and RSA key wiped.' });
    } finally {
      setBusy(null);
    }
  };

  const bskySyndications = syndications.filter((s) => s.network === 'bluesky' && s.externalUri);

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-12">
      <div className="rounded-2xl bg-indigo-500/10 border border-indigo-500/30 p-4 text-xs text-indigo-100 flex items-start gap-3">
        <ShieldCheck className="w-5 h-5 text-indigo-300 shrink-0 mt-0.5" />
        <div>
          <p className="font-semibold text-white">Client-Side Federation (Zero Hub Required for Bluesky)</p>
          <p className="text-indigo-100/85 mt-0.5">
            Your static Webring site stays your canonical home (POSSE). Circle Studio connects directly
            to your Bluesky PDS from this computer, keeping your App Password sealed in your OS keychain.
          </p>
        </div>
      </div>

      <BridgeTrustDisclosureBanner network="both" />

      {statusNotice && (
        <div
          className={`p-3 rounded-xl text-xs border ${
            statusNotice.kind === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
          }`}
        >
          {statusNotice.text}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Card 1: Bluesky (ATProto Direct) */}
        <form
          onSubmit={handleSave}
          className="rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-4"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <span aria-hidden="true">🦋</span> Bluesky (ATProto — Direct)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Cross-post new Webring posts with a canonical link card and pull replies into Studio.
              </p>
            </div>
            <span
              className={`text-[11px] px-2.5 py-0.5 rounded-full font-semibold border ${
                isConnected
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                  : 'bg-slate-800 border-slate-700 text-slate-400'
              }`}
            >
              {isConnected ? 'Connected' : 'Not connected'}
            </span>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Bluesky Handle</label>
              <input
                type="text"
                value={handle}
                onChange={(e) => setHandle(e.target.value)}
                placeholder="alex.bsky.social"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                ATProto PDS URL (leave default for bsky.social)
              </label>
              <input
                type="url"
                value={pdsUrl}
                onChange={(e) => setPdsUrl(e.target.value)}
                placeholder="https://bsky.social"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1 flex items-center gap-1.5">
                <KeyRound className="w-3 h-3 text-amber-400" />
                Bluesky App Password (Settings → App Passwords on bsky.app)
              </label>
              <input
                type="password"
                value={appPassword}
                onChange={(e) => setAppPassword(e.target.value)}
                placeholder="xxxx-xxxx-xxxx-xxxx"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-white"
              />
            </div>

            {settings.did && (
              <div className="text-[11px] text-slate-400 truncate">
                Verified ATProto DID: <code className="text-sky-300">{settings.did}</code>
              </div>
            )}

            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={defaultCrossPost}
                onChange={(e) => setDefaultCrossPost(e.target.checked)}
                className="accent-sky-500"
              />
              Check &ldquo;Also share to Bluesky&rdquo; by default on new posts
            </label>

            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={pullRepliesOnSync}
                onChange={(e) => setPullRepliesOnSync(e.target.checked)}
                className="accent-sky-500"
              />
              Pull Bluesky replies to cross-posted items
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2">
            <button
              type="button"
              disabled={busy !== null || !handle.trim()}
              onClick={() => void handleTest()}
              className="px-3.5 py-2 rounded-xl bg-sky-700 hover:bg-sky-600 text-white font-semibold text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {busy === 'test' ? 'Testing…' : 'Test & Connect'}
            </button>
            <button
              type="submit"
              disabled={busy !== null}
              className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs disabled:opacity-50"
            >
              {busy === 'save' ? 'Saving…' : 'Save Settings'}
            </button>
            {isConnected && (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void handleDisconnect()}
                className="px-3 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-200 text-xs font-semibold inline-flex items-center gap-1 ml-auto"
              >
                <Trash2 className="w-3.5 h-3.5" /> Disconnect
              </button>
            )}
          </div>
        </form>

        {/* Card 2: ActivityPub / Fediverse (Phase E2 — Client-Signed + Passive Hub Mailbox) */}
        <form
          onSubmit={handleSaveAp}
          className="rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-4"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <span aria-hidden="true">🐘</span> Fediverse (ActivityPub)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Client-signed RSA-SHA256 delivery + Passive Hub Mailbox (<code>ap-mailbox</code>) for Mastodon replies while offline.
              </p>
            </div>
            <span
              className={`text-[11px] px-2.5 py-0.5 rounded-full font-semibold border ${
                isApConnected
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                  : 'bg-slate-800 border-slate-700 text-slate-400'
              }`}
            >
              {isApConnected ? `Connected (${apFollowers.length} followers)` : 'Not connected'}
            </span>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Fediverse Handle (letters, numbers, hyphens)</label>
              <input
                type="text"
                value={apHandle}
                onChange={(e) => setApHandle(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                placeholder="alex"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Passive Mailbox Hub URL (any Webring Hub with <code>ap-mailbox</code> enabled)
              </label>
              <input
                type="url"
                value={apHubUrl}
                onChange={(e) => setApHubUrl(e.target.value)}
                placeholder="https://hub.example.com"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-white"
              />
            </div>

            {apSettings.inboxUrl && (
              <div className="text-[11px] text-slate-400 truncate">
                Passive Inbox: <code className="text-indigo-300">{apSettings.inboxUrl}</code>
              </div>
            )}

            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={apDefaultCrossPost}
                onChange={(e) => setApDefaultCrossPost(e.target.checked)}
                className="accent-indigo-500"
              />
              Check &ldquo;Also share to Fediverse&rdquo; by default on new posts
            </label>
            {apDefaultCrossPost && <BridgeTrustDisclosureBanner network="activitypub" compact />}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2">
            <button
              type="button"
              disabled={busy !== null || !apHubUrl.trim() || !apHandle.trim()}
              onClick={() => void handleRegisterAp()}
              className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Globe className="w-3.5 h-3.5" />
              {busy === 'ap-register' ? 'Connecting…' : 'Register / Connect Mailbox'}
            </button>
            <button
              type="submit"
              disabled={busy !== null || !apHandle.trim()}
              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-semibold text-xs disabled:opacity-50"
            >
              {busy === 'ap-save' ? 'Saving…' : 'Save'}
            </button>
            {isApConnected && (
              <>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void handlePullAp()}
                  className="px-3 py-2 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 text-emerald-200 text-xs font-semibold inline-flex items-center gap-1"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busy === 'ap-pull' ? 'animate-spin' : ''}`} />
                  Pull Mailbox
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void handleDisconnectAp()}
                  className="px-3 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-200 text-xs font-semibold inline-flex items-center gap-1 ml-auto"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Disconnect
                </button>
              </>
            )}
          </div>
        </form>
      </div>

      {/* Inbound Bluesky Replies Inbox */}
      <section className="rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-sky-400" />
              Federated Replies Inbox ({replies.length})
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Replies to your cross-posted Webring items, cached locally in SQLite. Reply directly from Studio.
            </p>
          </div>
          <button
            type="button"
            disabled={busy !== null || !isConnected || bskySyndications.length === 0}
            onClick={() => void handlePull()}
            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-100 inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy === 'pull' ? 'animate-spin' : ''}`} />
            {busy === 'pull' ? 'Pulling Replies…' : 'Pull Bluesky Replies Now'}
          </button>
        </div>

        {replies.length === 0 ? (
          <p className="text-xs text-slate-400">
            No federated replies cached yet. Cross-post an item to Bluesky (from Posts &amp; Shares or the New Post
            composer), then click <strong>Pull Bluesky Replies Now</strong>.
          </p>
        ) : (
          <div className="space-y-3">
            {replies.map((rep) => (
              <div
                key={rep.id}
                className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 border-l-2 border-l-amber-400/70 space-y-2"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0 flex-wrap">
                    <TrustBadge
                      level={rep.network === 'activitypub' ? 'bridge-activitypub' : 'bridge-atproto'}
                      compact
                    />
                    <span className="font-semibold text-white truncate">{rep.authorName}</span>
                    <span className="text-slate-400 truncate">@{rep.authorHandle}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {rep.webUrl && (
                      <button
                        type="button"
                        onClick={() => onOpenExternal(rep.webUrl)}
                        className="text-[11px] text-sky-300 hover:text-sky-200 inline-flex items-center gap-1"
                      >
                        View <ExternalLink className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setReplyTargetId(replyTargetId === rep.id ? null : rep.id);
                        setReplyDraft('');
                      }}
                      className="text-[11px] px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                    >
                      Reply
                    </button>
                  </div>
                </div>
                <p className="text-xs text-slate-200 whitespace-pre-wrap">{rep.body}</p>

                {replyTargetId === rep.id && (
                  <div className="pt-2 border-t border-slate-800 space-y-2">
                    <textarea
                      rows={2}
                      maxLength={300}
                      value={replyDraft}
                      onChange={(e) => setReplyDraft(e.target.value)}
                      placeholder={`Reply to @${rep.authorHandle} on Bluesky (max 300 chars)…`}
                      className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                    />
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-slate-400">{replyDraft.length} / 300</span>
                      <button
                        type="button"
                        disabled={busy !== null || !replyDraft.trim()}
                        onClick={() => void handleSendReply(rep)}
                        className="px-3 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-600 text-white text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                      >
                        <Send className="w-3 h-3" />
                        {busy === `reply:${rep.id}` ? 'Sending…' : 'Send Bluesky Reply'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
