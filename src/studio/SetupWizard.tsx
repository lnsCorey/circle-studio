import React, { useEffect, useRef, useState } from 'react';
import { copyToClipboard } from './clipboard';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Circle,
  Cloud,
  Copy,
  ExternalLink,
  Globe,
  Info,
  KeyRound,
  Laptop,
  Loader2,
  RefreshCw,
  Server,
  UploadCloud,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import {
  ConfigureSiteResult,
  githubPagesSiteUrl,
  LiveSiteCheck,
  SetupDeployMethod,
  SetupStatus,
  SetupStepId,
} from '../shared/setup';
import { siteUrlToDidWeb } from '../shared/schema';
import { getGuildPreset, GUILD_PRESETS, GuildPresetId } from '../shared/guildPresets';

export interface KeyBackupStatusView {
  seedPhraseBackedUpAt?: string;
  lastVaultExportAt?: string;
  hasSocialGuardians: boolean;
  dismissedReminder?: boolean;
  guardianQuorumStatus?: 'none' | 'healthy' | 'degraded' | 'broken';
  guardianHealthyCount?: number;
  guardianThreshold?: number;
}

export const DEFAULT_COMMUNITY_RELAYS: Array<{ label: string; url: string }> = [
  { label: 'Tech Hub Relay', url: 'https://techhub.lines2code.com' },
];

/** The engine calls the wizard uses (see electron/preload.ts). */
export interface SetupApi {
  getSetupStatus: (options?: { checkGitHub?: boolean }) => Promise<SetupStatus>;
  githubLoginAvailable: () => Promise<boolean>;
  githubLoginStart: () => Promise<{ loginId: string; userCode: string; verificationUri: string; expiresAt: string; intervalSeconds: number }>;
  githubLoginPoll: (
    loginId: string
  ) => Promise<{ status: 'pending'; intervalSeconds: number } | { status: 'approved'; login: string } | { status: 'expired' | 'denied' | 'error'; message: string }>;
  githubConnectToken: (token: string) => Promise<{ login: string }>;
  setupConfigureSite: (options?: {
    owner?: string;
    repoName?: string;
    branch?: string;
    allowAddressChange?: boolean;
    allowExistingRepo?: boolean;
  }) => Promise<ConfigureSiteResult>;
  setupPublish: () => Promise<{ success: boolean; message: string }>;
  setupCheckLive: () => Promise<LiveSiteCheck>;
  setupDismiss: (dismissed: boolean) => Promise<unknown>;
  openExternal: (url: string) => Promise<unknown>;
  probeRelay?: (relayUrl: string) => Promise<{
    ok: boolean;
    baseUrl?: string;
    requireInviteCode?: boolean;
    maxSlotBytes?: number;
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
    message?: string;
  }>;
  rotateKeyToSeedPhrase?: (wordCount?: 12 | 24) => Promise<{
    phrase: string;
    publicKeyFingerprint: string;
    rotationCount: number;
  }>;
  copyText?: (text: string) => Promise<unknown>;
  applyGuildPreset?: (input: {
    presetId: GuildPresetId;
    createWorkspace?: boolean;
    workspaceName?: string;
    createCompanionPersonas?: boolean;
  }) => Promise<{
    presetId: GuildPresetId;
    presetName: string;
    publishLlmsTxt: boolean;
    tagsAdded: string[];
    workspaceId?: string;
    workspaceName?: string;
    createdPersonas: Array<{ id: string; label: string; displayName: string }>;
  }>;
}

type Screen = 'welcome' | SetupStepId | 'next';
const SCREENS: Screen[] = ['welcome', 'profile', 'github', 'site', 'published', 'live', 'next'];
const STEP_LABELS: Record<SetupStepId, string> = {
  profile: 'Your name',
  github: 'GitHub',
  site: 'Address',
  published: 'Publish',
  live: 'Live',
};

const fieldClass =
  'w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm focus:border-indigo-500 focus:outline-none';
const primaryButton =
  'inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-semibold';
const secondaryButton =
  'inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 text-sm';

const message = (err: unknown) =>
  (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

function StepIcon({ state }: { state: 'done' | 'todo' | 'attention' }) {
  if (state === 'done') return <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />;
  if (state === 'attention') return <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />;
  return <Circle className="w-4 h-4 text-slate-600 shrink-0" />;
}

/** A small picture of the two halves: the app on your computer and your public site. */
function HowItWorksDiagram() {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] items-center gap-3 text-xs">
      <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-1.5">
        <div className="flex items-center gap-2 font-semibold text-indigo-300">
          <Laptop className="w-4 h-4" /> On your computer
        </div>
        <p className="text-slate-400 leading-relaxed">
          Circle Studio keeps your posts, photos, private memory notes, friends, and signing key in a local database.
          You own your memory — and can share it selectively with AI agents over local MCP.
        </p>
      </div>
      <div className="flex sm:flex-col items-center justify-center gap-1 text-slate-400">
        <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 font-semibold">Publish →</span>
        <span className="px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-300 font-semibold">← Sync</span>
      </div>
      <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-1.5">
        <div className="flex items-center gap-2 font-semibold text-emerald-300">
          <Globe className="w-4 h-4" /> Your public site
        </div>
        <p className="text-slate-400 leading-relaxed">
          Plain web pages and signed files, hosted on a Community Relay, free on GitHub Pages, or your own web host.
          Anyone can visit, and friends&apos; copies of Studio read it.
        </p>
      </div>
    </div>
  );
}

/**
 * The first-run setup wizard: from a new persona to a live, verified site using Community Relay
 * (Easy), GitHub Pages (Intermediate), or a Personal Web Host (Advanced).
 */
export function SetupWizard(props: {
  api: SetupApi;
  profile: { displayName: string; bio: string; siteUrl: string };
  initialPublishSettings?: {
    deployMethod?: SetupDeployMethod;
    relayUrl?: string;
    relayHandle?: string;
    relayInviteCode?: string;
    protocol?: 'sftp' | 'ftp';
    host?: string;
    port?: number;
    username?: string;
    remotePath?: string;
  };
  onSaveProfile: (changes: { displayName: string; bio: string }) => Promise<void>;
  onSelectDeployMethod?: (method: SetupDeployMethod) => Promise<void>;
  onSaveRemoteHost?: (settings: {
    siteUrl: string;
    protocol: 'sftp' | 'ftp';
    host: string;
    port: number;
    username: string;
    password?: string;
    remotePath: string;
  }) => Promise<void>;
  onEnableSchedule: (destination?: SetupDeployMethod) => Promise<void>;
  suggestedRelays?: Array<{ label: string; url: string }>;
  keyBackupStatus?: KeyBackupStatusView | null;
  onOpenIdentityRecovery?: () => void;
  onChanged: () => void;
  onClose: () => void;
}) {
  const { api } = props;
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [screen, setScreen] = useState<Screen>('welcome');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [onboardingPhrase, setOnboardingPhrase] = useState<string | null>(null);
  const [copiedPhrase, setCopiedPhrase] = useState(false);

  // Publishing mode (defaults to GitHub Pages for standalone P2P installs)
  const [selectedMode, setSelectedMode] = useState<SetupDeployMethod>(
    props.initialPublishSettings?.deployMethod || 'github'
  );
  const [showHubOption, setShowHubOption] = useState(
    Boolean(props.initialPublishSettings?.deployMethod === 'relay' || props.initialPublishSettings?.relayUrl)
  );

  // Community Relay (Easy)
  const [relayUrl, setRelayUrl] = useState(props.initialPublishSettings?.relayUrl || '');
  const [relayHandle, setRelayHandle] = useState(props.initialPublishSettings?.relayHandle || '');
  const [relayInviteCode, setRelayInviteCode] = useState(props.initialPublishSettings?.relayInviteCode || '');
  const [selectedPresetId, setSelectedPresetId] = useState<GuildPresetId | null>(null);
  const [createCompanionPersonas, setCreateCompanionPersonas] = useState(true);
  const [appliedPresetSummary, setAppliedPresetSummary] = useState<string>('');
  const [relayProbe, setRelayProbe] = useState<{
    ok: boolean;
    baseUrl?: string;
    requireInviteCode?: boolean;
    maxSlotBytes?: number;
    message?: string;
  } | null>(null);

  // Personal Web Host (Advanced)
  const [remoteSiteUrl, setRemoteSiteUrl] = useState(
    props.profile.siteUrl && !props.profile.siteUrl.includes('example.com') ? props.profile.siteUrl : ''
  );
  const [remoteProtocol, setRemoteProtocol] = useState<'sftp' | 'ftp'>(
    props.initialPublishSettings?.protocol || 'sftp'
  );
  const [remoteHost, setRemoteHost] = useState(props.initialPublishSettings?.host || '');
  const [remotePort, setRemotePort] = useState(String(props.initialPublishSettings?.port || 22));
  const [remoteUser, setRemoteUser] = useState(props.initialPublishSettings?.username || '');
  const [remotePass, setRemotePass] = useState('');
  const [remotePath, setRemotePath] = useState(props.initialPublishSettings?.remotePath || '/public_html');

  // Profile
  const [name, setName] = useState(props.profile.displayName === 'Your Name' ? '' : props.profile.displayName);
  const [bio, setBio] = useState(props.profile.bio);

  // GitHub
  const [deviceAvailable, setDeviceAvailable] = useState(true);
  const [login, setLogin] = useState<{ loginId: string; userCode: string; verificationUri: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [showToken, setShowToken] = useState(false);
  const [token, setToken] = useState('');
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Site
  const [customOwner, setCustomOwner] = useState('');
  const [customRepo, setCustomRepo] = useState('');
  const [customBranch, setCustomBranch] = useState('');
  const [repoInitialized, setRepoInitialized] = useState(false);
  const [needsAddressConfirm, setNeedsAddressConfirm] = useState(false);
  const [needsExistingRepoConfirm, setNeedsExistingRepoConfirm] = useState(false);
  const [siteResult, setSiteResult] = useState<ConfigureSiteResult | null>(null);

  // Publish and live
  const [publishMessage, setPublishMessage] = useState('');
  const [live, setLive] = useState<LiveSiteCheck | null>(null);
  const liveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const liveTries = useRef(0);
  const [scheduleOn, setScheduleOn] = useState(false);

  const refresh = async (checkGitHub = false) => {
    const next = await api.getSetupStatus({ checkGitHub });
    setStatus(next);
    if (next.deployMethod) {
      setSelectedMode(next.deployMethod);
    }
    return next;
  };

  useEffect(() => {
    void (async () => {
      setDeviceAvailable(await api.githubLoginAvailable().catch(() => false));
      const first = await refresh(true);
      // Resume where the user left off; never land on a screen outside the active deploy mode's flow.
      const mode = first.deployMethod || selectedMode;
      const validScreens: Screen[] =
        mode === 'github' ? SCREENS : SCREENS.filter((s) => s !== 'site');
      const doneCount = first.steps.filter((s) => s.state === 'done').length;
      if (first.complete) {
        setScreen('next');
      } else if (doneCount === 0) {
        setScreen('welcome');
      } else {
        const candidate = (first.nextStep as Screen) || 'github';
        setScreen(validScreens.includes(candidate) ? candidate : 'github');
      }
    })();
    return () => {
      if (pollTimer.current) clearTimeout(pollTimer.current);
      if (liveTimer.current) clearTimeout(liveTimer.current);
    };
  }, []);

  const go = (next: Screen) => {
    setError('');
    setScreen(next);
  };
  const activeScreens: Screen[] =
    selectedMode === 'github' ? SCREENS : SCREENS.filter((s) => s !== 'site');
  const advance = () => {
    const idx = activeScreens.indexOf(screen);
    go(activeScreens[Math.min(activeScreens.length - 1, Math.max(0, idx) + 1)]);
  };
  const back = () => {
    const idx = activeScreens.indexOf(screen);
    go(activeScreens[Math.max(0, (idx === -1 ? 1 : idx) - 1)]);
  };
  const stepState = (id: SetupStepId) => status?.steps.find((s) => s.id === id)?.state || 'todo';
  const stepDetail = (id: SetupStepId) => status?.steps.find((s) => s.id === id)?.detail || '';

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await task();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const finishLater = async () => {
    if (status && !status.complete) await api.setupDismiss(true).catch(() => undefined);
    props.onClose();
  };

  // --- Profile
  const saveProfile = () =>
    run(async () => {
      if (!name.trim()) throw new Error('Enter the name you want people to see.');
      await props.onSaveProfile({ displayName: name.trim(), bio: bio.trim() });
      await refresh();
      props.onChanged();
      advance();
    });

  // --- GitHub sign-in
  const schedulePoll = (loginId: string, seconds: number) => {
    if (pollTimer.current) clearTimeout(pollTimer.current);
    pollTimer.current = setTimeout(async () => {
      try {
        const res = await api.githubLoginPoll(loginId);
        if (res.status === 'pending') {
          schedulePoll(loginId, res.intervalSeconds);
        } else if (res.status === 'approved') {
          setLogin(null);
          await refresh(true);
          props.onChanged();
          go('site');
        } else {
          setLogin(null);
          setError(res.message);
        }
      } catch (err) {
        setLogin(null);
        setError(message(err));
      }
    }, seconds * 1000);
  };

  const startSignIn = () =>
    run(async () => {
      const started = await api.githubLoginStart();
      setLogin(started);
      setCopied(false);
      await api.openExternal(started.verificationUri);
      schedulePoll(started.loginId, started.intervalSeconds);
    });

  const cancelSignIn = () => {
    if (pollTimer.current) clearTimeout(pollTimer.current);
    setLogin(null);
  };

  const connectToken = () =>
    run(async () => {
      await api.githubConnectToken(token.trim());
      setToken('');
      setSelectedMode('github');
      await refresh(true);
      props.onChanged();
      go('site');
    });

  // --- Site
  const githubLogin = status?.githubLogin || (selectedMode === 'github' && stepState('github') === 'done' ? status?.githubOwner || '' : '');
  useEffect(() => {
    if (!status || repoInitialized) return;
    if (status.githubOwner) setCustomOwner(status.githubOwner);
    if (status.githubRepo) setCustomRepo(status.githubRepo);
    else if (status.suggestedRepoName) setCustomRepo(status.suggestedRepoName);
    if (status.githubBranch) setCustomBranch(status.githubBranch);
    setRepoInitialized(true);
  }, [status, repoInitialized]);

  const plannedOwner = customOwner.trim() || githubLogin;
  const plannedRepo = customRepo.trim() || (plannedOwner ? `${plannedOwner}.github.io` : '');
  const plannedUrl = plannedOwner && plannedRepo ? githubPagesSiteUrl(plannedOwner, plannedRepo) : '';

  const createSite = (opts: { allowAddressChange?: boolean; allowExistingRepo?: boolean } = {}) =>
    run(async () => {
      try {
        const res = await api.setupConfigureSite({
          owner: customOwner.trim() || undefined,
          repoName: customRepo.trim() || undefined,
          branch: customBranch.trim() || undefined,
          allowAddressChange: opts.allowAddressChange === true,
          allowExistingRepo: opts.allowExistingRepo === true,
        });
        setSiteResult(res);
        setNeedsAddressConfirm(false);
        setNeedsExistingRepoConfirm(false);
        await refresh();
        props.onChanged();
      } catch (err) {
        const text = message(err);
        if (/changes its identity/.test(text)) setNeedsAddressConfirm(true);
        if (/won't overwrite/.test(text)) setNeedsExistingRepoConfirm(true);
        throw err;
      }
    });

  // --- Publish
  const publish = () =>
    run(async () => {
      setPublishMessage('');
      const res = await api.setupPublish();
      if (!res.success) throw new Error(res.message);
      setPublishMessage(res.message);
      await refresh();
      props.onChanged();
      liveTries.current = 0;
      go('live');
    });

  // --- Live check: polls while GitHub is still building or serving the previous copy
  const checkLive = async () => {
    if (liveTimer.current) clearTimeout(liveTimer.current);
    try {
      const res = await api.setupCheckLive();
      setLive(res);
      await refresh();
      if ((res.state === 'building' || res.state === 'stale') && liveTries.current < 30) {
        liveTries.current += 1;
        liveTimer.current = setTimeout(() => void checkLive(), 15_000);
      }
    } catch (err) {
      setError(message(err));
    }
  };

  useEffect(() => {
    if (screen === 'live') void checkLive();
    return () => {
      if (liveTimer.current) clearTimeout(liveTimer.current);
    };
  }, [screen]);

  const enableSchedule = () =>
    run(async () => {
      await props.onEnableSchedule(selectedMode);
      setScheduleOn(true);
    });

  const handleChooseMode = (mode: SetupDeployMethod) =>
    run(async () => {
      setSelectedMode(mode);
      if (props.onSelectDeployMethod) {
        await props.onSelectDeployMethod(mode);
        await refresh(mode === 'github');
      }
    });

  const handleProbeRelay = () =>
    run(async () => {
      if (!api.probeRelay) return;
      const url = relayUrl.trim();
      if (!url) throw new Error('Enter a Webring Hub URL first.');
      const res = await api.probeRelay(url);
      setRelayProbe(res);
      if (!res.ok) throw new Error(res.message || 'Community Relay is not enabled on that Hub.');
    });

  const handleClaimRelay = () =>
    run(async () => {
      if (!api.claimRelaySlot) throw new Error('Community Relay API unavailable.');
      const url = relayUrl.trim();
      const handle = relayHandle.trim().toLowerCase().replace(/^~+/, '');
      if (!url || !handle) throw new Error('Enter both a Webring Hub URL and your desired handle.');
      const res = await api.claimRelaySlot({
        relayUrl: url,
        handle,
        inviteCode: relayInviteCode.trim() || undefined,
      });
      if (!res.ok) throw new Error(res.message || 'Could not claim Community Relay slot.');
      props.onChanged();
      await refresh(false);
      go('published');
    });

  const handleSaveRemoteHost = () =>
    run(async () => {
      if (!props.onSaveRemoteHost) throw new Error('Web Host configuration handler unavailable.');
      if (!remoteSiteUrl.trim() || !/^https?:\/\//i.test(remoteSiteUrl.trim())) {
        throw new Error('Enter your site’s public URL (starting with https://).');
      }
      if (!remoteHost.trim() || !remoteUser.trim()) {
        throw new Error('Enter both your SFTP/FTP host and username.');
      }
      await props.onSaveRemoteHost({
        siteUrl: remoteSiteUrl.trim().replace(/\/+$/, ''),
        protocol: remoteProtocol,
        host: remoteHost.trim(),
        port: Number(remotePort) || (remoteProtocol === 'ftp' ? 21 : 22),
        username: remoteUser.trim(),
        ...(remotePass ? { password: remotePass } : {}),
        remotePath: remotePath.trim() || '/public_html',
      });
      props.onChanged();
      await refresh(false);
      go('published');
    });

  const dynamicStepLabel = (id: SetupStepId): string => {
    if (id === 'github') {
      if (stepState('github') !== 'done' && screen !== 'site') return 'Hosting';
      if (selectedMode === 'relay') return 'Relay';
      if (selectedMode === 'remote') return 'Web Host';
      if (selectedMode === 'local') return 'Local Folder';
      return 'GitHub';
    }
    return STEP_LABELS[id];
  };

  const progress = (['profile', 'github', 'site', 'published', 'live'] as SetupStepId[])
    .filter((id) => !(id === 'site' && selectedMode !== 'github'))
    .map((id) => (
      <button
        key={id}
        type="button"
        onClick={() => go(id)}
        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold transition ${
          screen === id ? 'bg-indigo-600/30 text-white' : 'text-slate-400 hover:text-white hover:bg-slate-800'
        }`}
      >
        <StepIcon state={stepState(id)} />
        {dynamicStepLabel(id)}
      </button>
    ));

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="setup-wizard-title"
        className="w-full max-w-3xl max-h-[92vh] overflow-y-auto bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4 p-6 pb-3">
          <div>
            <h2 id="setup-wizard-title" className="text-xl font-bold flex items-center gap-2">
              <Wand2 className="w-5 h-5 text-indigo-400" /> Set up your site
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              About 5 minutes. You can stop at any point and pick up where you left off.
            </p>
          </div>
          <button type="button" onClick={finishLater} className={secondaryButton} title="Close and finish later">
            <X className="w-4 h-4" /> Finish later
          </button>
        </div>
        <div className="px-6 flex flex-wrap gap-1">{progress}</div>

        <div className="p-6 space-y-5">
          {screen === 'welcome' && (
            <>
              <div className="space-y-1">
                <h3 className="text-lg font-semibold">What are you building with Circle Studio?</h3>
                <p className="text-xs text-slate-400">
                  Pick a workflow starter preset for sensible defaults (tags, layout, and optional{' '}
                  <code>/llms.txt</code> or campaign personas), or continue blank.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {GUILD_PRESETS.map((preset) => {
                  const selected = selectedPresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setSelectedPresetId(selected ? null : preset.id)}
                      className={`text-left p-3.5 rounded-2xl border transition space-y-1.5 ${
                        selected
                          ? 'bg-indigo-600/15 border-indigo-400 ring-1 ring-indigo-400/30'
                          : 'bg-slate-950 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-xs text-white">{preset.name}</span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-indigo-300 font-semibold">
                          {preset.badge}
                        </span>
                      </div>
                      <p className="text-[11px] font-medium text-indigo-200/90 leading-snug">
                        {preset.tagline}
                      </p>
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {preset.starterTags.map((t) => (
                          <span
                            key={t}
                            className="text-[10px] px-1.5 py-0.5 rounded bg-slate-900 text-slate-400 font-mono"
                          >
                            #{t}
                          </span>
                        ))}
                        {preset.publishLlmsTxt && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-mono">
                            /llms.txt
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              {selectedPresetId === 'ttrpg-guild' && (
                <label className="flex items-center gap-2 text-xs text-slate-300 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={createCompanionPersonas}
                    onChange={(e) => setCreateCompanionPersonas(e.target.checked)}
                    className="accent-indigo-500"
                  />
                  Also scaffold <code>@gamemaster</code> &amp; <code>@lorekeeper</code> companion personas in the campaign Workspace
                </label>
              )}

              {selectedPresetId && api.applyGuildPreset && (
                <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-xs">
                  <span className="text-indigo-100">
                    Ready to apply <strong>{getGuildPreset(selectedPresetId)?.name}</strong> defaults.
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const res = await api.applyGuildPreset!({
                          presetId: selectedPresetId,
                          createWorkspace: selectedPresetId !== 'personal-web',
                          createCompanionPersonas:
                            selectedPresetId === 'ttrpg-guild' && createCompanionPersonas,
                        });
                        const parts = [
                          res.presetName,
                          res.publishLlmsTxt ? '/llms.txt enabled' : null,
                          res.tagsAdded.length ? res.tagsAdded.map((t) => `#${t}`).join(' ') : null,
                          res.createdPersonas.length
                            ? `+${res.createdPersonas.length} companion personas`
                            : null,
                        ].filter(Boolean);
                        setAppliedPresetSummary(parts.join(' · '));
                        props.onChanged();
                        go('profile');
                      })
                    }
                    className={primaryButton}
                  >
                    Apply Preset &amp; Continue <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <HowItWorksDiagram />
              <ul className="text-sm text-slate-300 space-y-2 list-disc list-inside">
                <li>
                  <strong>Nothing is public until you publish.</strong> Draft posts, research notes, and campaign lore
                  locally first.
                </li>
                <li>
                  <strong>Publish</strong> exports your cryptographically signed static site. <strong>Sync</strong>{' '}
                  verifies and pulls peers directly into your feed.
                </li>
                <li>
                  Host on a <strong>Community Relay (Easy)</strong>, free on <strong>GitHub Pages</strong>, or your own{' '}
                  <strong>Personal Web Host</strong> — switch anytime without losing your identity.
                </li>
              </ul>
            </>
          )}

          {screen === 'profile' && (
            <>
              <h3 className="text-lg font-semibold">What should people call you?</h3>
              {appliedPresetSummary && (
                <div className="px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-200">
                  ✓ Applied preset: <strong>{appliedPresetSummary}</strong>
                </div>
              )}
              <p className="text-sm text-slate-400">
                This is shown at the top of your site. You can change it, and add a photo and links, any time in{' '}
                <strong>Profile &amp; Identity</strong>.
              </p>
              <div className="space-y-3">
                <label className="block text-xs text-slate-400">
                  Your name
                  <input className={`${fieldClass} mt-1`} value={name} onChange={(e) => setName(e.target.value)} placeholder="Devon K." autoFocus />
                </label>
                <label className="block text-xs text-slate-400">
                  A line about you (optional)
                  <input
                    className={`${fieldClass} mt-1`}
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    placeholder={
                      (selectedPresetId && getGuildPreset(selectedPresetId)?.bioPlaceholder) ||
                      'Gardener, film photographer, tinkerer.'
                    }
                  />
                </label>
              </div>
            </>
          )}

          {screen === 'github' && (
            <>
              <div className="space-y-1">
                <h3 className="text-lg font-semibold">Choose how to publish your site</h3>
                <p className="text-sm text-slate-400">
                  Your signing key and database always stay on your computer — pick the hosting option that fits best.
                </p>
              </div>

              {/* Standalone-first Mode Selector (GitHub Pages + Personal Webhost; optional Hub Relay) */}
              {(() => {
                const hubVisible = showHubOption || Boolean(status?.hubFeaturesEnabled) || selectedMode === 'relay';
                return (
                  <div className="space-y-3">
                    <div className={`grid grid-cols-1 ${hubVisible ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-2.5`}>
                      <button
                        type="button"
                        onClick={() => handleChooseMode('github')}
                        className={`text-left p-3.5 rounded-2xl border transition space-y-1.5 ${
                          selectedMode === 'github'
                            ? 'bg-indigo-500/10 border-indigo-400/70 ring-1 ring-indigo-400/30'
                            : 'bg-slate-950 border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-bold text-xs text-white flex items-center gap-1.5">
                            <Globe className="w-4 h-4 text-indigo-400 shrink-0" /> GitHub Pages
                          </span>
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300">
                            Standalone
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-400 leading-snug">
                          Free static hosting on your own GitHub account (<code>you.github.io</code>). No Hub needed.
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleChooseMode('remote')}
                        className={`text-left p-3.5 rounded-2xl border transition space-y-1.5 ${
                          selectedMode === 'remote'
                            ? 'bg-amber-500/10 border-amber-400/70 ring-1 ring-amber-400/30'
                            : 'bg-slate-950 border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-bold text-xs text-white flex items-center gap-1.5">
                            <Server className="w-4 h-4 text-amber-400 shrink-0" /> Personal Webhost
                          </span>
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300">
                            SFTP / FTP
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-400 leading-snug">
                          Direct SFTP / FTP upload to your own web host and custom domain.
                        </p>
                      </button>

                      {hubVisible && (
                        <button
                          type="button"
                          onClick={() => handleChooseMode('relay')}
                          className={`text-left p-3.5 rounded-2xl border transition space-y-1.5 ${
                            selectedMode === 'relay'
                              ? 'bg-emerald-500/10 border-emerald-400/70 ring-1 ring-emerald-400/30'
                              : 'bg-slate-950 border-slate-800 hover:border-slate-700'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-bold text-xs text-white flex items-center gap-1.5">
                              <Cloud className="w-4 h-4 text-emerald-400 shrink-0" /> Webring Hub Relay
                            </span>
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300">
                              Hub
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-400 leading-snug">
                            One-click zero-trust hosting on a Webring Hub. Unlocks Communities &amp; Mobile Companion.
                          </p>
                        </button>
                      )}
                    </div>

                    {!hubVisible && (
                      <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-slate-400">
                          <strong className="text-slate-200">Have a Webring Hub invite?</strong> Connect a Hub to unlock
                          free Relay hosting, Communities, and the Mobile Companion PWA.
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setShowHubOption(true);
                            handleChooseMode('relay');
                          }}
                          className="px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 font-semibold transition shrink-0"
                        >
                          Connect a Webring Hub
                        </button>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Mode 1: Community Relay (Easy — Default) */}
              {selectedMode === 'relay' && (
                <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-3.5">
                  <div className="p-3 rounded-xl bg-sky-500/10 border border-sky-500/30 text-xs text-sky-100 flex items-start gap-2">
                    <Info className="w-4 h-4 text-sky-300 shrink-0 mt-0.5" />
                    <span>
                      <strong>Note:</strong> You will need access to a <strong>Webring Hub</strong> that has the
                      Community Relay extension enabled (ask your friend or Hub operator for the Hub URL and an
                      invite code if required). Don&apos;t have a Hub yet? Choose{' '}
                      <button
                        type="button"
                        onClick={() => handleChooseMode('github')}
                        className="underline text-sky-200 hover:text-white font-semibold"
                      >
                        GitHub Pages
                      </button>{' '}
                      above instead.
                    </span>
                  </div>

                  {stepState('github') === 'done' && status?.relayUrl && status?.relayHandle && (
                    <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-200 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      Connected to{' '}
                      <code>
                        {status.relayUrl.replace(/\/+$/, '')}/{status.relayHandle}
                      </code>
                    </div>
                  )}

                  {(() => {
                    const seen = new Set<string>();
                    const relays = [...(props.suggestedRelays || []), ...DEFAULT_COMMUNITY_RELAYS].filter((r) => {
                      const norm = r.url.trim().replace(/\/+$/, '').toLowerCase();
                      if (!norm || seen.has(norm)) return false;
                      seen.add(norm);
                      return true;
                    });
                    if (!relays.length) return null;
                    return (
                      <div className="space-y-1.5">
                        <div className="text-[11px] text-slate-400">Quick-pick a Community Relay:</div>
                        <div className="flex flex-wrap gap-1.5">
                          {relays.map((r) => {
                            const selected =
                              relayUrl.trim().replace(/\/+$/, '').toLowerCase() ===
                              r.url.trim().replace(/\/+$/, '').toLowerCase();
                            return (
                              <button
                                key={r.url}
                                type="button"
                                disabled={busy}
                                onClick={async () => {
                                  setRelayUrl(r.url);
                                  if (!api.probeRelay) return;
                                  setBusy(true);
                                  setError('');
                                  try {
                                    const res = await api.probeRelay(r.url);
                                    setRelayProbe(res);
                                    if (!res.ok) setError(res.message || 'Community Relay is not enabled on that Hub.');
                                  } catch (err) {
                                    setError(message(err));
                                  } finally {
                                    setBusy(false);
                                  }
                                }}
                                className={`px-2.5 py-1 rounded-lg text-xs border transition ${
                                  selected
                                    ? 'bg-indigo-600/20 border-indigo-500 text-indigo-200'
                                    : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500'
                                }`}
                              >
                                {r.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block text-xs text-slate-400">
                      Webring Hub URL
                      <input
                        type="url"
                        className={`${fieldClass} mt-1`}
                        value={relayUrl}
                        onChange={(e) => setRelayUrl(e.target.value)}
                        placeholder="https://hub.example.com"
                      />
                    </label>
                    <label className="block text-xs text-slate-400">
                      Your handle (3–32 letters/numbers/hyphens)
                      <input
                        type="text"
                        className={`${fieldClass} mt-1 font-mono`}
                        value={relayHandle}
                        onChange={(e) =>
                          setRelayHandle(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))
                        }
                        placeholder="alex"
                      />
                    </label>
                  </div>

                  {relayUrl.trim() && relayHandle.trim() && (
                    <div className="text-[11px] text-slate-400">
                      Your site address will be:{' '}
                      <code className="text-emerald-300">
                        {relayUrl.trim().replace(/\/+$/, '')}/{relayHandle.trim()}
                      </code>
                    </div>
                  )}

                  <label className="block text-xs text-slate-400">
                    Invite code {relayProbe?.requireInviteCode ? '(required by this Hub)' : '(optional — if required by Hub)'}
                    <input
                      type="text"
                      className={`${fieldClass} mt-1 font-mono`}
                      value={relayInviteCode}
                      onChange={(e) => setRelayInviteCode(e.target.value)}
                      placeholder="Optional invite code…"
                    />
                  </label>

                  {relayProbe?.ok && (
                    <div className="text-xs text-emerald-300">
                      ✓ Relay online at <code>{relayProbe.baseUrl}</code>
                      {relayProbe.requireInviteCode ? ' · Invite code required' : ' · Open signup'}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      className={secondaryButton}
                      disabled={busy || !relayUrl.trim()}
                      onClick={handleProbeRelay}
                    >
                      Check Relay
                    </button>
                    <button
                      type="button"
                      className={primaryButton}
                      disabled={busy || !relayUrl.trim() || !relayHandle.trim()}
                      onClick={handleClaimRelay}
                    >
                      {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Cloud className="w-4 h-4" />}
                      Claim &amp; Connect Slot
                    </button>
                  </div>
                </div>
              )}

              {/* Mode 3: Personal Web Host (Advanced) */}
              {selectedMode === 'remote' && (
                <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
                  <p className="text-xs text-slate-400">
                    Enter your SFTP/FTP server details and public domain. Your password is sealed in this computer&apos;s
                    OS keychain and never published.
                  </p>
                  <label className="block text-xs text-slate-400">
                    Public Site URL
                    <input
                      type="url"
                      className={`${fieldClass} mt-1`}
                      value={remoteSiteUrl}
                      onChange={(e) => setRemoteSiteUrl(e.target.value)}
                      placeholder="https://yourdomain.com"
                    />
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <label className="block text-xs text-slate-400">
                      Protocol
                      <select
                        className={`${fieldClass} mt-1`}
                        value={remoteProtocol}
                        onChange={(e) => {
                          const p = e.target.value === 'ftp' ? 'ftp' : 'sftp';
                          setRemoteProtocol(p);
                          if (remotePort === '22' || remotePort === '21') setRemotePort(p === 'ftp' ? '21' : '22');
                        }}
                      >
                        <option value="sftp">SFTP (Recommended)</option>
                        <option value="ftp">FTP</option>
                      </select>
                    </label>
                    <label className="block text-xs text-slate-400">
                      Host
                      <input
                        type="text"
                        className={`${fieldClass} mt-1`}
                        value={remoteHost}
                        onChange={(e) => setRemoteHost(e.target.value)}
                        placeholder="sftp.yourdomain.com"
                      />
                    </label>
                    <label className="block text-xs text-slate-400">
                      Port
                      <input
                        type="number"
                        className={`${fieldClass} mt-1`}
                        value={remotePort}
                        onChange={(e) => setRemotePort(e.target.value)}
                      />
                    </label>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <label className="block text-xs text-slate-400">
                      Username
                      <input
                        type="text"
                        className={`${fieldClass} mt-1`}
                        value={remoteUser}
                        onChange={(e) => setRemoteUser(e.target.value)}
                      />
                    </label>
                    <label className="block text-xs text-slate-400">
                      Password (or configure SSH key later)
                      <input
                        type="password"
                        className={`${fieldClass} mt-1`}
                        value={remotePass}
                        onChange={(e) => setRemotePass(e.target.value)}
                        placeholder="••••••••"
                      />
                    </label>
                    <label className="block text-xs text-slate-400">
                      Remote Path
                      <input
                        type="text"
                        className={`${fieldClass} mt-1 font-mono`}
                        value={remotePath}
                        onChange={(e) => setRemotePath(e.target.value)}
                        placeholder="/public_html"
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    className={primaryButton}
                    disabled={busy || !remoteSiteUrl.trim() || !remoteHost.trim() || !remoteUser.trim()}
                    onClick={handleSaveRemoteHost}
                  >
                    {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Server className="w-4 h-4" />}
                    Save Web Host &amp; Continue
                  </button>
                </div>
              )}

              {/* Mode 2: GitHub Pages (Intermediate) */}
              {selectedMode === 'github' && (
                <>
                  <p className="text-sm text-slate-400">
                    Studio uses GitHub to host your site for free. It will only create and update the repository that holds
                    your public site. Your sign-in is kept in your computer&apos;s keychain and is never published.
                  </p>
                  {stepState('github') === 'done' && status?.githubLogin ? (
                <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-sm text-emerald-200 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4" /> Signed in as <strong>{status.githubLogin}</strong>.
                </div>
              ) : login ? (
                <div className="p-5 rounded-2xl bg-slate-950 border border-indigo-500/40 space-y-3 text-center">
                  <p className="text-sm text-slate-300">
                    A GitHub page has opened in your browser. Enter this code there and click <strong>Authorize</strong>:
                  </p>
                  <div className="text-3xl font-mono font-bold tracking-[0.3em] text-white select-all">{login.userCode}</div>
                  <div className="flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      className={secondaryButton}
                      onClick={() => {
                        void copyToClipboard(login.userCode);
                        setCopied(true);
                      }}
                    >
                      <Copy className="w-4 h-4" /> {copied ? 'Copied' : 'Copy code'}
                    </button>
                    <button type="button" className={secondaryButton} onClick={() => void api.openExternal(login.verificationUri)}>
                      <ExternalLink className="w-4 h-4" /> Open the GitHub page again
                    </button>
                    <button type="button" className={secondaryButton} onClick={cancelSignIn}>
                      Cancel
                    </button>
                  </div>
                  <p className="text-xs text-slate-400 flex items-center justify-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Waiting for you to approve it on GitHub…
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {stepState('github') === 'attention' && (
                    <p className="text-sm text-amber-300">{stepDetail('github')}</p>
                  )}
                  {deviceAvailable ? (
                    <button type="button" className={primaryButton} disabled={busy} onClick={startSignIn}>
                      {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />} Sign in with GitHub
                    </button>
                  ) : (
                    <p className="text-sm text-slate-400">Sign in with GitHub isn't available in this build, so connect with an access token below.</p>
                  )}
                  <p className="text-xs text-slate-400">
                    No GitHub account?{' '}
                    <button type="button" className="text-indigo-300 hover:underline" onClick={() => void api.openExternal('https://github.com/signup')}>
                      Create one for free
                    </button>
                    , then come back here.
                  </p>
                  <div className="pt-1">
                    <button type="button" className="text-xs text-slate-400 hover:text-white underline" onClick={() => setShowToken((v) => !v || !deviceAvailable)}>
                      {showToken || !deviceAvailable ? 'Connect with an access token' : 'Use an access token instead (advanced)'}
                    </button>
                    {(showToken || !deviceAvailable) && (
                      <div className="mt-3 p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-2 text-xs text-slate-300">
                        <ol className="list-decimal list-inside space-y-1">
                          <li>
                            <button
                              type="button"
                              className="text-indigo-300 hover:underline"
                              onClick={() =>
                                void api.openExternal('https://github.com/settings/tokens/new?scopes=public_repo&description=Webring%20Studio')
                              }
                            >
                              Open GitHub's token page
                            </button>{' '}
                            (the name and the <code>public_repo</code> permission are filled in for you).
                          </li>
                          <li>Choose an expiration (a year is fine), scroll down and click <strong>Generate token</strong>.</li>
                          <li>Copy the token (it starts with <code>ghp_</code>) and paste it here:</li>
                        </ol>
                        <div className="flex gap-2">
                          <input
                            type="password"
                            className={fieldClass}
                            value={token}
                            onChange={(e) => setToken(e.target.value)}
                            placeholder="ghp_…"
                            autoComplete="off"
                          />
                          <button type="button" className={primaryButton} disabled={busy || !token.trim()} onClick={connectToken}>
                            Connect
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
                </>
              )}
            </>
          )}

          {screen === 'site' && (
            <>
              <h3 className="text-lg font-semibold">Create your site</h3>
              {!githubLogin ? (
                <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-3">
                  <p className="text-sm text-amber-200">
                    Connect a hosting destination first (Free Community Relay, GitHub Pages, or your own web host) before setting your site address.
                  </p>
                  <button type="button" onClick={() => go('github')} className={primaryButton}>
                    Choose Hosting Destination <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              ) : siteResult || stepState('site') === 'done' ? (
                <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-sm text-emerald-200 space-y-1">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4" /> {siteResult?.message || stepDetail('site')}
                  </div>
                </div>
              ) : (
                <>
                  <p className="text-sm text-slate-400">
                    Choose the GitHub repository that will hold this persona&apos;s site (Studio will create it if it
                    doesn&apos;t exist yet, or connect to an existing one).
                    {status?.isSecondaryPersona
                      ? ' Since this is an additional persona, a dedicated project repository is suggested so it does not collide with your root .github.io site.'
                      : ''}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block text-xs text-slate-400">
                      GitHub Owner / Organization
                      <input
                        className={`${fieldClass} mt-1 font-mono`}
                        value={customOwner}
                        onChange={(e) => {
                          setCustomOwner(e.target.value);
                          setNeedsExistingRepoConfirm(false);
                        }}
                        placeholder={githubLogin || 'username'}
                      />
                    </label>
                    <label className="block text-xs text-slate-400">
                      Repository Name
                      <input
                        className={`${fieldClass} mt-1 font-mono`}
                        value={customRepo}
                        onChange={(e) => {
                          setCustomRepo(e.target.value);
                          setNeedsExistingRepoConfirm(false);
                        }}
                        placeholder={status?.suggestedRepoName || `${plannedOwner || 'username'}.github.io`}
                      />
                    </label>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                    <div className="flex flex-wrap gap-2">
                      {plannedOwner && (
                        <button
                          type="button"
                          className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
                          onClick={() => {
                            setCustomRepo(`${plannedOwner}.github.io`);
                            setNeedsExistingRepoConfirm(false);
                          }}
                        >
                          Root site ({plannedOwner}.github.io)
                        </button>
                      )}
                      {status?.suggestedRepoName && (
                        <button
                          type="button"
                          className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
                          onClick={() => {
                            setCustomRepo(status.suggestedRepoName || '');
                            setNeedsExistingRepoConfirm(false);
                          }}
                        >
                          Persona repo ({status.suggestedRepoName})
                        </button>
                      )}
                    </div>
                    <label className="flex items-center gap-1.5">
                      <span>Branch (optional):</span>
                      <input
                        className="w-28 px-2 py-1 rounded-lg bg-slate-950 border border-slate-700 text-xs font-mono text-white"
                        value={customBranch}
                        onChange={(e) => setCustomBranch(e.target.value)}
                        placeholder={plannedRepo.toLowerCase() === `${plannedOwner.toLowerCase()}.github.io` ? 'main' : 'gh-pages'}
                      />
                    </label>
                  </div>
                  <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-1">
                    <div className="text-xs text-slate-400">
                      Repository: <code className="text-slate-200">{plannedOwner}/{plannedRepo}</code>
                    </div>
                    <div className="text-lg font-mono text-white break-all">{plannedUrl}</div>
                    <div className="text-xs text-slate-400 break-all">
                      Your identity: <code>{plannedUrl ? siteUrlToDidWeb(plannedUrl) : ''}</code>
                    </div>
                  </div>
                  <p className="text-xs text-slate-400">
                    This address is how friends find you, and Studio signs everything you publish with it, so it&apos;s best
                    not to change it later. You can add your own domain name afterwards.
                  </p>
                  {needsAddressConfirm ? (
                    <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-2 text-sm text-amber-100">
                      <p>
                        This persona already uses <strong>{props.profile.siteUrl}</strong>. Moving it changes your identity, and
                        friends will need to update their link to you.
                      </p>
                      <button
                        type="button"
                        className={primaryButton}
                        disabled={busy}
                        onClick={() => createSite({ allowAddressChange: true, allowExistingRepo: needsExistingRepoConfirm })}
                      >
                        Yes, move my site to {plannedUrl}
                      </button>
                    </div>
                  ) : needsExistingRepoConfirm ? (
                    <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-2 text-sm text-amber-100">
                      <p>
                        <strong>{plannedOwner}/{plannedRepo}</strong> already exists and contains files.
                        {plannedRepo.toLowerCase() !== `${plannedOwner.toLowerCase()}.github.io`
                          ? ` Studio will publish to the "${customBranch.trim() || 'gh-pages'}" branch.`
                          : ' Publishing will update the site files on its default branch.'}
                      </p>
                      <button
                        type="button"
                        className={primaryButton}
                        disabled={busy}
                        onClick={() => createSite({ allowAddressChange: needsAddressConfirm, allowExistingRepo: true })}
                      >
                        Yes, use existing {plannedOwner}/{plannedRepo}
                      </button>
                    </div>
                  ) : (
                    <button type="button" className={primaryButton} disabled={busy || !plannedOwner || !plannedRepo} onClick={() => createSite()}>
                      {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Globe className="w-4 h-4" />} Configure &amp; create site
                    </button>
                  )}
                </>
              )}
            </>
          )}

          {screen === 'published' && (
            <>
              <h3 className="text-lg font-semibold">Publish your site</h3>
              <p className="text-sm text-slate-400">
                Studio builds your site from what&apos;s on your computer, signs it with your key, and uploads it to{' '}
                {selectedMode === 'relay'
                  ? 'your Community Relay'
                  : selectedMode === 'remote'
                    ? 'your Personal Web Host'
                    : 'GitHub Pages'}
                . Later, only what changed is uploaded. Publish again whenever you want your changes to go public.
              </p>
              {stepState('published') === 'done' && !publishMessage && (
                <p className="text-sm text-emerald-300 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4" /> {stepDetail('published')}
                </p>
              )}
              {publishMessage && <p className="text-sm text-emerald-300">{publishMessage}</p>}
              <button type="button" className={primaryButton} disabled={busy || stepState('site') !== 'done'} onClick={publish}>
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <UploadCloud className="w-4 h-4" />}{' '}
                {busy ? 'Publishing…' : stepState('published') === 'done' ? 'Publish again' : 'Publish my site'}
              </button>
              {stepState('site') !== 'done' && <p className="text-xs text-amber-300">Create your site first.</p>}
            </>
          )}

          {screen === 'live' && (
            <>
              <h3 className="text-lg font-semibold">Going live</h3>
              <p className="text-sm text-slate-400">
                {selectedMode === 'github'
                  ? 'GitHub usually takes a minute or two to put a new site online, and may show the previous version for up to 10 minutes after later publishes. Studio checks that your site is reachable and signed with your key.'
                  : 'Studio checks that your site is reachable right away and signed with your Ed25519 key.'}
              </p>
              <div
                className={`p-4 rounded-2xl border text-sm flex items-start gap-2 ${
                  live?.state === 'live'
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                    : live && ['building', 'stale', 'not-published'].includes(live.state)
                      ? 'bg-slate-950 border-slate-800 text-slate-300'
                      : live
                        ? 'bg-amber-500/10 border-amber-500/30 text-amber-100'
                        : 'bg-slate-950 border-slate-800 text-slate-300'
                }`}
              >
                {live?.state === 'live' ? (
                  <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
                ) : live && !['building', 'stale'].includes(live.state) ? (
                  <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                ) : (
                  <Loader2 className="w-4 h-4 mt-0.5 shrink-0 animate-spin" />
                )}
                <span>{live?.message || 'Checking your site…'}</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={secondaryButton} onClick={() => { liveTries.current = 0; void checkLive(); }}>
                  <RefreshCw className="w-4 h-4" /> Check again
                </button>
                {live?.state === 'live' && (
                  <button type="button" className={primaryButton} onClick={() => void api.openExternal(`${live.siteUrl}/?v=${Date.now()}`)}>
                    <ExternalLink className="w-4 h-4" /> View my site
                  </button>
                )}
              </div>
            </>
          )}

          {screen === 'next' && (
            <>
              <h3 className="text-lg font-semibold">
                {status?.complete ? "You're online! What's next" : "What's next"}
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-1.5">
                  <div className="font-semibold text-emerald-300 flex items-center gap-2">
                    <UploadCloud className="w-4 h-4" /> Publish after changes
                  </div>
                  <p className="text-slate-400">
                    New posts, photos and profile edits stay on your computer until you publish. The Publish tab shows
                    what's changed since last time.
                  </p>
                </div>
                <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-1.5">
                  <div className="font-semibold text-sky-300 flex items-center gap-2">
                    <RefreshCw className="w-4 h-4" /> Sync to see friends
                  </div>
                  <p className="text-slate-400">
                    Sync reads your friends' public sites and builds your feed here. Their likes and comments on your posts
                    arrive the same way.
                  </p>
                </div>
                <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-1.5">
                  <div className="font-semibold text-amber-300 flex items-center gap-2">
                    <Users className="w-4 h-4" /> Add a friend
                  </div>
                  <p className="text-slate-400">
                    In <strong>Friends &amp; Circle</strong>, paste a friend&apos;s site address, or open{' '}
                    <strong>Communities</strong> to join a Hub and browse members.
                  </p>
                </div>
                <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-2">
                  <div className="font-semibold text-indigo-300 flex items-center gap-2">
                    <Wand2 className="w-4 h-4" /> Put it on autopilot
                  </div>
                  <p className="text-slate-400">
                    Studio can sync every hour and publish once a day when something changed, while it&apos;s running in the
                    menu bar.
                  </p>
                  <button
                    type="button"
                    className={secondaryButton}
                    disabled={busy || scheduleOn || stepState('site') !== 'done'}
                    onClick={enableSchedule}
                  >
                    {scheduleOn ? (
                      <>
                        <CheckCircle2 className="w-4 h-4 text-emerald-400" /> Schedule on
                      </>
                    ) : (
                      'Turn on the schedule'
                    )}
                  </button>
                </div>
                <div className="sm:col-span-2 p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-emerald-300 flex items-center gap-2">
                      <KeyRound className="w-4 h-4" /> Protect your identity key (optional)
                    </div>
                    {(onboardingPhrase ||
                      props.keyBackupStatus?.seedPhraseBackedUpAt ||
                      props.keyBackupStatus?.lastVaultExportAt ||
                      props.keyBackupStatus?.hasSocialGuardians) && (
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300">
                        ✓ Backed up
                      </span>
                    )}
                  </div>
                  <p className="text-slate-400">
                    Your Ed25519 signing key lives only on this computer. Create a 12-word recovery phrase or export an
                    encrypted <code>.circlestudio-vault</code> so a lost laptop never costs you your identity.
                  </p>
                  {onboardingPhrase ? (
                    <div className="p-3 rounded-xl bg-slate-900 border border-emerald-500/30 space-y-2">
                      <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 font-mono text-[11px] text-emerald-200">
                        {onboardingPhrase.split(/\s+/).map((word, idx) => (
                          <div key={idx} className="px-2 py-1 rounded bg-slate-950 border border-slate-800">
                            <span className="text-slate-400 mr-1">{idx + 1}.</span>
                            {word}
                          </div>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          className={secondaryButton}
                          onClick={async () => {
                            if (api.copyText) {
                              await api.copyText(onboardingPhrase);
                            } else {
                              await navigator.clipboard?.writeText(onboardingPhrase);
                            }
                            setCopiedPhrase(true);
                          }}
                        >
                          <Copy className="w-3.5 h-3.5" /> {copiedPhrase ? 'Copied!' : 'Copy phrase'}
                        </button>
                        <span className="text-[11px] text-amber-300">
                          Write these 12 words down offline — they won&apos;t be shown again. Publish once to update your
                          rotation certificate.
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      {api.rotateKeyToSeedPhrase && (
                        <button
                          type="button"
                          className={secondaryButton}
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            setError('');
                            try {
                              const res = await api.rotateKeyToSeedPhrase!(12);
                              setOnboardingPhrase(res.phrase);
                              props.onChanged();
                            } catch (err) {
                              setError(message(err));
                            } finally {
                              setBusy(false);
                            }
                          }}
                        >
                          <KeyRound className="w-3.5 h-3.5" /> Generate 12-word recovery phrase
                        </button>
                      )}
                      {props.onOpenIdentityRecovery && (
                        <button
                          type="button"
                          className={secondaryButton}
                          onClick={() => {
                            props.onClose();
                            props.onOpenIdentityRecovery!();
                          }}
                        >
                          Open Recovery Vault &amp; Guardians
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-sm text-rose-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 px-6 pb-6">
          <button type="button" className={secondaryButton} onClick={back} disabled={screen === 'welcome' || busy}>
            <ArrowLeft className="w-4 h-4" /> Back
          </button>
          {screen === 'profile' ? (
            <button type="button" className={primaryButton} disabled={busy} onClick={saveProfile}>
              Save and continue <ArrowRight className="w-4 h-4" />
            </button>
          ) : screen === 'next' ? (
            <button type="button" className={primaryButton} onClick={props.onClose}>
              Done
            </button>
          ) : (
            <button
              type="button"
              className={screen === 'welcome' ? primaryButton : secondaryButton}
              disabled={busy}
              onClick={advance}
            >
              {screen === 'welcome' ? "Let's start" : stepState(screen as SetupStepId) === 'done' ? 'Continue' : 'Skip for now'}
              <ArrowRight className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** The Setup & Health checklist on the Publish tab: stays useful after setup (revoked sign-in, mismatched address, site down). */
export function SetupHealthCard(props: {
  status: SetupStatus | null;
  keyBackupStatus?: KeyBackupStatusView | null;
  onOpenWizard: () => void;
  onRefresh: () => void;
  onOpenRecovery?: () => void;
  onDismissKeyBackup?: () => void;
}) {
  const { status, keyBackupStatus } = props;
  if (!status) return null;
  const needsKeyBackup = Boolean(
    keyBackupStatus &&
      !keyBackupStatus.seedPhraseBackedUpAt &&
      !keyBackupStatus.lastVaultExportAt &&
      !keyBackupStatus.hasSocialGuardians &&
      !keyBackupStatus.dismissedReminder
  );
  const guardianQuorumIssue = Boolean(
    keyBackupStatus &&
      (keyBackupStatus.guardianQuorumStatus === 'broken' || keyBackupStatus.guardianQuorumStatus === 'degraded')
  );
  const needsAttention = status.steps.some((s) => s.state === 'attention') || needsKeyBackup || guardianQuorumIssue;
  return (
    <div
      className={`rounded-2xl p-5 border space-y-3 ${
        needsAttention ? 'bg-amber-500/5 border-amber-500/30' : 'bg-slate-900 border-slate-800'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold text-sm flex items-center gap-2">
          <Wand2 className="w-4 h-4 text-indigo-400" /> Setup &amp; Health
          {status.complete && !needsAttention && (
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300">All good</span>
          )}
        </h3>
        <div className="flex gap-2">
          <button type="button" onClick={props.onRefresh} className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200" title="Check again, including GitHub">
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          <button type="button" onClick={props.onOpenWizard} className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white">
            {status.complete ? 'Open setup' : 'Continue setup'}
          </button>
        </div>
      </div>
      <ul className="space-y-1.5">
        {status.steps.map((step) => (
          <li key={step.id} className="flex items-start gap-2 text-xs">
            <StepIcon state={step.state} />
            <span>
              <strong className="text-slate-200">{step.title}:</strong>{' '}
              <span className={step.state === 'attention' ? 'text-amber-200' : 'text-slate-400'}>{step.detail}</span>
            </span>
          </li>
        ))}
        {needsKeyBackup && (
          <li className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
            <span className="flex items-start gap-2">
              <StepIcon state="attention" />
              <span>
                <strong className="text-slate-200">Identity Key Backup:</strong>{' '}
                <span className="text-amber-200">
                  No recovery phrase, encrypted vault, or Social Guardians configured yet.
                </span>
              </span>
            </span>
            <span className="flex items-center gap-1.5">
              {props.onOpenRecovery && (
                <button
                  type="button"
                  onClick={props.onOpenRecovery}
                  className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-[11px] font-semibold"
                >
                  Back up key
                </button>
              )}
              {props.onDismissKeyBackup && (
                <button
                  type="button"
                  onClick={props.onDismissKeyBackup}
                  className="px-2 py-1 rounded-lg text-slate-400 hover:text-slate-200 text-[11px]"
                >
                  Dismiss
                </button>
              )}
            </span>
          </li>
        )}
        {guardianQuorumIssue && keyBackupStatus && (
          <li className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
            <span className="flex items-start gap-2">
              <StepIcon state="attention" />
              <span>
                <strong className="text-slate-200">Recovery Guardians:</strong>{' '}
                <span className="text-amber-200">
                  {keyBackupStatus.guardianQuorumStatus === 'broken'
                    ? `Quorum broken (${keyBackupStatus.guardianHealthyCount ?? 0} healthy, need ${keyBackupStatus.guardianThreshold ?? 1}) — rotate guardians now.`
                    : `Low guardian redundancy (${keyBackupStatus.guardianHealthyCount ?? 0} healthy, threshold ${keyBackupStatus.guardianThreshold ?? 1}).`}
                </span>
              </span>
            </span>
            {props.onOpenRecovery && (
              <button
                type="button"
                onClick={props.onOpenRecovery}
                className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-[11px] font-semibold"
              >
                Review guardians
              </button>
            )}
          </li>
        )}
      </ul>
    </div>
  );
}
